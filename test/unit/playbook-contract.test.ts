/**
 * Check how goat-flow audit reports malformed playbooks in an installed project.
 * The fixtures isolate one defect at a time and expect no finding for a valid installation.
 *
 * Other tests check the shipped instructions and browser installers.
 * Both policy hooks classify Bash examples from top-level playbooks without executing the examples.
 */
import { describe, it } from "node:test";
import {
  playbookFiles,
  standalonePlaybooks,
} from "../helpers/playbook-inventory.js";
import {
  runPolicyHook,
  type PolicyGuard,
} from "../../workflow/hooks/policy-evaluation.mjs";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SETUP_CHECKS } from "../../src/cli/audit/check-goat-flow.js";
import { STANDALONE_PLAYBOOK_FILES } from "../../src/cli/audit/skill-docs-contract.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";
import { readMarkdownSection } from "../contract/skill-hardening.helpers.js";
import { makeCtx, stubFS } from "../fixtures/projects/index.js";
import { assertExists } from "../helpers/assert-exists.js";

const BROWSER_TOOLS_UNSAFE_TARGET_EXIT = 4;

const standalonePlaybookPaths = standalonePlaybooks.map(
  (name) => `.goat-flow/skill-docs/playbooks/${name}`,
);

const hookPolicyPlaybookPaths = [
  "workflow/skills/playbooks/hook-policy-testing.md",
  ".goat-flow/skill-docs/playbooks/hook-policy-testing.md",
] as const;

const agentFacingInstructionScopePaths = [
  "workflow/setup/03-install-skills.md",
  "workflow/manifest.json",
  ".goat-flow/code-map.md",
  "src/cli/prompt/compose-quality-agent-setup.ts",
  ".goat-flow/skill-docs/skill-conventions.md",
  "workflow/skills/reference/skill-conventions.md",
  ".goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md",
  "workflow/skills/playbooks/writing-agent-facing-instructions.md",
] as const;

/** The one copyable command a reader runs when a provider denies the quoted `--check` operand first. */
const HOOK_STDIN_PROBE_COMMAND =
  "node .goat-flow/hooks/deny-dangerous.mjs < .goat-flow/scratchpad/payload.json";

/** Guidance that keeps the stdin fallback runnable and tells a reader when the direct examples apply. */
const HOOK_PROBE_REQUIRED_PHRASES = [
  HOOK_STDIN_PROBE_COMMAND,
  "where the provider admits the quoted operand",
  "route the same shapes through the stdin probe above",
] as const;

/** Copilot and Antigravity report denials in JSON and exit successfully. Claude signals denial with exit code 2. */
const HOOK_PROVIDER_ATTRIBUTION_ROWS = [
  "| Claude | `tool_name` | exits `2`, `BLOCKED:` message on stderr |",
  "| Copilot | `toolName` | exits `0`, deny JSON on stdout |",
  "| Antigravity | `toolCall` | exits `0`, deny JSON on stdout |",
] as const;

/**
 * Observable registration result shown to a user running the playbook command.
 * Output may be empty when the project has no matching registration pointer.
 */
interface RegistrationCommandResult {
  exitStatus: number;
  standardOutput: string;
  standardError: string;
}

const playbookContractCheck = SETUP_CHECKS.find(
  (check) => check.id === "instruction-file-skill-docs-pointer",
);
assertExists(playbookContractCheck);

/** Provide the READ rule and router pointer expected in every agent instruction file. */
function compliantInstructionText(): string {
  return `# Agent instructions

## READ
Before declaring any tool or capability unavailable, read .goat-flow/skill-docs/playbooks/ and run its Availability Check.

## Router Table
| Skill playbooks | .goat-flow/skill-docs/playbooks/ |
`;
}

/** Build one valid reference playbook users can discover and load on demand. */
function compliantPlaybookText(title: string): string {
  return `---
goat-flow-reference-version: "${AUDIT_VERSION}"
---
# ${title}

## Availability Check

Load this documentary reference when its named authoring task begins.
`;
}

/** Render the installed README, with an optional omission to isolate a missing discovery row. */
function compliantPlaybookReadme(
  playbookPaths: readonly string[] = standalonePlaybookPaths,
): string {
  const tableRows = playbookPaths.map((playbookPath) => {
    const filename = playbookPath.split("/").at(-1) ?? playbookPath;
    return `| [\`${filename}\`](./${filename}) | Contract fixture | n/a |`;
  });
  return `---
goat-flow-reference-version: "${AUDIT_VERSION}"
---
# Skill Playbooks

## Available playbooks

| Playbook | When to use | Tool / capability |
|---|---|---|
${tableRows.join("\n")}
`;
}

/**
 * Extract the Bash command from the hook registration instructions so the test runs what readers copy.
 *
 * @param playbookPath - path to the source or installed hook policy playbook
 * @returns the command text, which must be present and nonempty
 */
function readRegistrationCommand(playbookPath: string): string {
  const playbookText = readFileSync(join(process.cwd(), playbookPath), "utf8");
  const registrationCommandMatch = playbookText.match(
    /### 5\. Verify agent registration[\s\S]*?```bash\n([\s\S]*?)\n```/u,
  );

  // Missing or empty command text means users have no executable registration proof.
  assert.ok(
    registrationCommandMatch?.[1],
    `${playbookPath}: missing registration command`,
  );
  return registrationCommandMatch[1];
}

/**
 * Writes the supplied files to a temporary project and spawns Bash there to check the documented registration command.
 * The temporary project is removed even if the command fails.
 *
 * @param playbookPath - playbook whose command runs in the temporary project
 * @param registrationFiles - paths and contents to create, or an empty object to test a project without supported files
 * @returns the exit status and both output streams, either of which may be empty
 */
function runRegistrationCommand(
  playbookPath: string,
  registrationFiles: Readonly<Record<string, string>>,
): RegistrationCommandResult {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "goat-flow-registration-"));

  try {
    // Each fixture file represents a registration surface present in the user's checkout.
    for (const [registrationPath, registrationText] of Object.entries(
      registrationFiles,
    )) {
      const registrationFilePath = join(fixtureRoot, registrationPath);
      mkdirSync(dirname(registrationFilePath), { recursive: true });
      writeFileSync(registrationFilePath, registrationText, "utf8");
    }

    const registrationRun = spawnSync(
      "bash",
      ["-c", readRegistrationCommand(playbookPath)],
      {
        cwd: fixtureRoot,
        encoding: "utf8",
      },
    );

    // If Bash fails to start or stops on a signal, -1 distinguishes a missing exit code from the expected exit 1 for missing files.
    const exitStatus = registrationRun.status ?? -1;
    return {
      exitStatus,
      standardOutput: registrationRun.stdout,
      standardError: registrationRun.stderr,
    };
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

/**
 * Check the same registration scenario against the source and installed copies of the hook policy playbook.
 *
 * @param registrationFiles - project files, or an empty object to test the missing configuration error
 * @param assertResult - checks each result and receives the playbook path for failure messages
 * @returns nothing. A failed assertion stops the check at the failing copy
 */
function assertRegistrationCommandForEachPlaybook(
  registrationFiles: Readonly<Record<string, string>>,
  assertResult: (
    registrationResult: RegistrationCommandResult,
    playbookPath: string,
  ) => void,
): void {
  for (const playbookPath of hookPolicyPlaybookPaths) {
    const registrationResult = runRegistrationCommand(
      playbookPath,
      registrationFiles,
    );
    assertResult(registrationResult, playbookPath);
  }
}

/**
 * Build a healthy audit context with optional file-content overrides.
 * Empty override text means the user has an empty, invalid installed file.
 */
function playbookContractContext(
  fileOverrides: Readonly<Record<string, string>> = {},
) {
  const instructionPaths = new Set([
    "CLAUDE.md",
    "AGENTS.md",
    ".github/copilot-instructions.md",
  ]);
  return makeCtx({
    fs: stubFS({
      readFile: (path) => {
        // A targeted fixture lets the user see the exact contract failure under test.
        if (Object.hasOwn(fileOverrides, path))
          return fileOverrides[path] ?? "";
        // Every present instruction file needs the same playbook discovery rule.
        if (instructionPaths.has(path)) return compliantInstructionText();
        // The README is the user-facing discovery surface for registered playbooks.
        if (path === ".goat-flow/skill-docs/playbooks/README.md") {
          return compliantPlaybookReadme();
        }
        // Registered playbooks default to valid so each negative test isolates one defect.
        if (standalonePlaybookPaths.includes(path)) {
          return compliantPlaybookText(path);
        }
        return "# Fixture\n";
      },
    }),
  });
}

describe("standalone playbook audit contract", () => {
  it("routes goat-debug and goat-plan to the installed GitHub bug issue playbook", () => {
    const playbookPath = ".goat-flow/skill-docs/playbooks/github-bug-issues.md";
    assert.ok(STANDALONE_PLAYBOOK_FILES.some((path) => path === playbookPath));
    for (const skill of ["goat-debug", "goat-plan"]) {
      const skillPath = join("workflow", "skills", skill, "SKILL.md");
      const guidance = readFileSync(skillPath, "utf8");
      assert.ok(guidance.includes(playbookPath), skillPath);
    }
  });

  it("registers ai-image-creation.md for audit and consumer discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (path) =>
          path === ".goat-flow/skill-docs/playbooks/ai-image-creation.md",
      ),
      "ai-image-creation.md must be registered before users can discover it",
    );
  });

  it("keeps agent-facing instruction scope complete across discovery surfaces", () => {
    for (const scopePath of agentFacingInstructionScopePaths) {
      const scopeText = readFileSync(join(process.cwd(), scopePath), "utf8");
      for (const requiredScope of [
        /skills?/u,
        /playbooks?/u,
        /preamble/u,
        /instruction files?/u,
        /hook messages?/u,
        /README discovery rows?/u,
      ]) {
        assert.match(
          scopeText,
          requiredScope,
          `${scopePath}: incomplete scope, missing ${requiredScope.source}`,
        );
      }
    }
  });

  it("registers hook-policy-testing.md for audit and consumer discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (playbookPath) =>
          playbookPath ===
          ".goat-flow/skill-docs/playbooks/hook-policy-testing.md",
      ),
      "hook-policy-testing.md must be registered before users can discover it",
    );
  });

  it("distinguishes settings-layer denials from hook classifier results", () => {
    for (const playbookPath of hookPolicyPlaybookPaths) {
      const guidance = readFileSync(
        join(process.cwd(), playbookPath),
        "utf8",
      ).replace(/\s+/gu, " ");
      for (const requiredPhrase of [
        "settings-layer denial",
        "no `BLOCKED:` policy output",
        "not a hook classifier result",
        "do not split or reconstruct guarded text",
        "JSON payload file",
        "keeps the guarded phrase in stdin",
        "not provider-matched command text",
      ]) {
        assert.ok(
          guidance.includes(requiredPhrase),
          `${playbookPath}: missing ${requiredPhrase}`,
        );
      }
      assert.doesNotMatch(
        guidance,
        /\.goat-flow\/learning-loop\/(?:footguns|lessons|patterns|decisions)\/[\w.-]+\.md/u,
        `${playbookPath}: shipped playbooks must not cite framework-only learning-loop files`,
      );
    }
  });

  it("supplies a runnable stdin probe and conditions the direct examples", () => {
    // Report missing probe instructions together across both copies. The troubleshooting checks fail on the first mismatch.
    const gaps = hookPolicyPlaybookPaths.flatMap((playbookPath) => {
      const raw = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const guidance = raw.replace(/\s+/gu, " ");
      const fencedSections = raw
        .split("```")
        .filter((_section, index) => index % 2 === 1);
      const troubleshooting = readMarkdownSection(
        playbookPath,
        "Troubleshooting",
      );
      assert.match(
        troubleshooting,
        /Copilot[^`|\n]*`permissionDecision`/u,
        playbookPath,
      );
      assert.match(
        troubleshooting,
        /Antigravity[^`|\n]*`decision`/u,
        playbookPath,
      );
      assert.doesNotMatch(
        troubleshooting,
        /\| Denied case exits `0`/u,
        playbookPath,
      );
      const hasFencedProbe = fencedSections.some((section) =>
        section.includes(HOOK_STDIN_PROBE_COMMAND),
      );
      return [
        ...HOOK_PROBE_REQUIRED_PHRASES.filter(
          (phrase) => !guidance.includes(phrase),
        ),
        ...HOOK_PROVIDER_ATTRIBUTION_ROWS.filter(
          (row) => !guidance.includes(row),
        ),
        ...(hasFencedProbe
          ? []
          : ["the stdin probe must sit in a runnable code block"]),
      ].map((detail) => `${playbookPath}: ${detail}`);
    });

    assert.deepEqual(gaps, []);
  });
  it("registers writing-human-facing-prose.md for audit and consumer discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (playbookPath) =>
          playbookPath ===
          ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
      ),
      "writing-human-facing-prose.md must be registered before users can discover it",
    );
  });

  it("registers the fidelity audit and receipt reference for consumer delivery", () => {
    const installedPath =
      ".goat-flow/skill-docs/playbooks/writing-fidelity-audit.md";
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some((path) => path === installedPath),
      "the fidelity audit must be discoverable independently of registry-driven checks",
    );
    const manifest = JSON.parse(readFileSync("workflow/manifest.json", "utf8"));
    assert.ok(manifest.required_files.includes(installedPath));
    assert.deepEqual(manifest.file_ownership[installedPath], {
      ownership: "system-owned",
      source: "workflow/skills/playbooks/writing-fidelity-audit.md",
    });
    assert.ok(
      manifest.skills.references["goat-clarity"].includes(
        "references/receipt-evidence.md",
      ),
    );
  });

  it("registers both routed writing diagnostics for audit and discovery", () => {
    for (const playbookFilename of [
      "writing-sentence-diagnostics.md",
      "writing-structure-diagnostics.md",
    ]) {
      assert.ok(
        STANDALONE_PLAYBOOK_FILES.some((playbookPath) =>
          playbookPath.endsWith(`/${playbookFilename}`),
        ),
        `${playbookFilename} must be registered before users can discover it`,
      );
    }
  });

  it("registers actionlint.md and routes both workflow extensions to it", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (playbookPath) =>
          playbookPath === ".goat-flow/skill-docs/playbooks/actionlint.md",
      ),
      "actionlint.md must be registered before users can discover it",
    );
    for (const indexPath of [
      "workflow/skills/playbooks/README.md",
      ".goat-flow/skill-docs/playbooks/README.md",
    ]) {
      const index = readFileSync(join(process.cwd(), indexPath), "utf8");
      const row = index
        .split("\n")
        .find((line) => line.startsWith("| [`actionlint.md`]"));
      assert.ok(row, `${indexPath}: no actionlint row`);
      assert.match(row, /\.github\/workflows\/\*\.yml/u, indexPath);
      assert.match(row, /\.github\/workflows\/\*\.yaml/u, indexPath);
      const optionalTools = /^## Optional tools\n([\s\S]*?)^## /mu.exec(index);
      assert.match(optionalTools?.[1] ?? "", /^\| actionlint \|/mu, indexPath);
    }
  });

  it("registers naming-and-placement.md for audit and consumer discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (playbookPath) =>
          playbookPath ===
          ".goat-flow/skill-docs/playbooks/naming-and-placement.md",
      ),
      "naming-and-placement.md must be registered before users can discover it",
    );
  });

  it("registers test-selection.md for audit and consumer discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some(
        (playbookPath) =>
          playbookPath === ".goat-flow/skill-docs/playbooks/test-selection.md",
      ),
      "test-selection.md must be registered before users can discover it",
    );
  });

  /*
   * A consumer project may register one agent without carrying framework source.
   * The copied command must still show the central hook path and exit cleanly.
   */
  it("runs the documented registration command in a consumer checkout", () => {
    assertRegistrationCommandForEachPlaybook(
      {
        ".claude/settings.json":
          '{"command":".goat-flow/hooks/deny-dangerous.mjs"}\n',
      },
      (registrationResult, playbookPath) => {
        assert.equal(
          registrationResult.exitStatus,
          0,
          `${playbookPath}: ${registrationResult.standardError}`,
        );
        assert.match(
          registrationResult.standardOutput,
          /\.claude\/settings\.json.*\.goat-flow\/hooks\/deny-dangerous\.mjs/u,
          playbookPath,
        );
      },
    );
  });

  /*
   * A framework maintainer has agent configs plus the workflow manifest.
   * The same copied command must inspect every present registration surface.
   */
  it("runs the documented registration command in a framework checkout", () => {
    // Each framework file proves one supported agent or packaging registration surface.
    const frameworkRegistrationFiles = Object.fromEntries(
      [
        ".claude/settings.json",
        ".codex/hooks.json",
        ".github/hooks/hooks.json",
        "workflow/manifest.json",
      ].map((registrationPath) => [
        registrationPath,
        '{"command":".goat-flow/hooks/deny-dangerous.mjs"}\n',
      ]),
    );

    assertRegistrationCommandForEachPlaybook(
      frameworkRegistrationFiles,
      (registrationResult, playbookPath) => {
        assert.equal(
          registrationResult.exitStatus,
          0,
          `${playbookPath}: ${registrationResult.standardError}`,
        );
        assert.match(
          registrationResult.standardOutput,
          /workflow\/manifest\.json/u,
          playbookPath,
        );
      },
    );
  });

  /*
   * A project with no supported config cannot prove that an agent loads the hook.
   * Users need an explicit failure instead of a misleading empty success.
   */
  it("fails the documented registration command when no supported file exists", () => {
    assertRegistrationCommandForEachPlaybook(
      {},
      (registrationResult, playbookPath) => {
        assert.equal(
          registrationResult.exitStatus,
          1,
          `${playbookPath}: expected empty-selection failure`,
        );
        assert.match(
          registrationResult.standardError,
          /No supported agent registration files found/u,
          playbookPath,
        );
      },
    );
  });

  it("fails when a registered playbook has no version frontmatter", () => {
    const result = playbookContractCheck.run(
      playbookContractContext({
        ".goat-flow/skill-docs/playbooks/browser-use.md":
          "# Browser\n\n## Availability Check\n",
      }),
    );

    assertExists(result);
    assert.match(result.message, /frontmatter/i);
    assert.match(result.message, /browser-use\.md/);
  });

  it("fails when Availability Check is not the first H2", () => {
    const result = playbookContractCheck.run(
      playbookContractContext({
        ".goat-flow/skill-docs/playbooks/browser-use.md": `---
goat-flow-reference-version: "${AUDIT_VERSION}"
---
# Browser

## Intent

Observe a page.

## Availability Check
`,
      }),
    );

    assertExists(result);
    assert.match(result.message, /first H2/i);
    assert.match(result.message, /browser-use\.md/);
  });

  it("fails when the README omits a registered playbook row", () => {
    const discoverablePlaybooks = standalonePlaybookPaths.filter(
      (playbookPath) => !playbookPath.endsWith("/browser-use.md"),
    );
    const result = playbookContractCheck.run(
      playbookContractContext({
        ".goat-flow/skill-docs/playbooks/README.md": compliantPlaybookReadme(
          discoverablePlaybooks,
        ),
      }),
    );

    assertExists(result);
    assert.match(result.message, /README/i);
    assert.match(result.message, /browser-use\.md/);
  });

  it("passes when every registered playbook satisfies the contract", () => {
    assert.equal(playbookContractCheck.run(playbookContractContext()), null);
  });
});

describe("skill playbook safety and evidence contracts", () => {
  /** Return the source and installed paths for one standalone playbook. */
  const pairedPlaybooks = (name: string) => [
    `workflow/skills/playbooks/${name}`,
    `.goat-flow/skill-docs/playbooks/${name}`,
  ];

  /** Protect capability selection and browser ownership in each shipped copy. */
  const assertBrowserUseContract = (playbookPath: string) => {
    const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
    assert.match(content, /browser-use --help/u, playbookPath);
    assert.match(content, /Python-stdin harness/u, playbookPath);
    assert.match(content, /Legacy command compatibility/u, playbookPath);
    assert.match(content, /browser-use <<'PY'/u, playbookPath);
    assert.match(content, /new_tab\(/u, playbookPath);
    assert.match(content, /page_info\(\)/u, playbookPath);
    assert.match(content, /capture_screenshot\(path\)/u, playbookPath);
    assert.match(content, /browser-use skill\b/u, playbookPath);
    assert.match(content, /browser-use doctor\b/u, playbookPath);
    assert.match(content, /BH_RECORD=0/u, playbookPath);
    assert.match(content, /os\.environ/u, playbookPath);
    assert.match(content, /wait_for_element/u, playbookPath);
    assert.match(content, /fresh bounded call/u, playbookPath);
    const legacy = content.split("## Legacy command compatibility");
    assert.equal(legacy.length, 2, playbookPath);
    assert.match(legacy[1], /browser-use open <url>/u, playbookPath);
    for (const command of ["text", "value", "attributes", "bbox"]) {
      assert.ok(
        legacy[1].includes(`browser-use get ${command} <index>`),
        `${playbookPath}: legacy get ${command} requires an element index`,
      );
    }
    assert.doesNotMatch(
      legacy[0],
      /browser-use (?:open|state|input|click|screenshot|connect|sessions|switch|close-tab|close)\b/u,
      playbookPath,
    );
    assert.match(
      content,
      /attaches to the user's running Chrome/u,
      playbookPath,
    );
    assert.match(
      content,
      /browser-use-python.*Playwright-managed Chromium/u,
      playbookPath,
    );
    assert.doesNotMatch(
      content,
      /browser-use profile list|browser-use skill show/u,
      playbookPath,
    );
  };

  /** Assert safe availability and capture rules for one page-capture playbook copy. */
  const assertPageCaptureContract = (playbookPath: string) => {
    const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
    assert.match(content, /command -v playwright/u, playbookPath);
    assert.doesNotMatch(
      content,
      /\bnpx\s+playwright\s+--version\b/u,
      playbookPath,
    );
    assert.match(content, /Python-stdin harness/u, playbookPath);
    assert.match(content, /Legacy commands/u, playbookPath);
    assert.match(
      content,
      /capture_screenshot\(\w+, full=True\)/u,
      playbookPath,
    );
    assert.doesNotMatch(content, /capture_screenshot\(\)/u, playbookPath);
    const fallback = readMarkdownSection(
      playbookPath,
      "Fallback When No Playwright Path Is Available",
    );
    assert.match(fallback, /console error count/iu, playbookPath);
    assert.doesNotMatch(fallback, /HAR export|Console export/u, playbookPath);
  };

  it("keeps the source browser playbook version-matched", () => {
    assertBrowserUseContract("workflow/skills/playbooks/browser-use.md");
  });

  it("keeps the installed browser playbook version-matched", () => {
    assertBrowserUseContract(".goat-flow/skill-docs/playbooks/browser-use.md");
  });

  it("selects the documented browser interface from help without controlling a browser", () => {
    const content = readFileSync(
      join(process.cwd(), "workflow/skills/playbooks/browser-use.md"),
      "utf8",
    );
    const selector = content.match(
      /<!-- browser-interface-selection -->\n```bash\n([\s\S]*?)\n```/u,
    )?.[1];
    assertExists(selector, "copyable browser capability selector");

    // Minimal excerpts from the published stdin usage and installed command help.
    const stdinHelp =
      "Typical usage:\n  browser-use <<'PY'\n  print(page_info())\n  PY";
    const legacyHelp =
      "positional arguments:\n    open    Navigate to URL\n    state   Get browser state\n    input   Type text into specific element\n    click   Click element by index or coordinates";
    const cases = [
      {
        name: "stdin",
        help: stdinHelp,
        helpStatus: 0,
        status: 0,
        output: "python-stdin",
      },
      {
        name: "legacy",
        help: legacyHelp,
        helpStatus: 0,
        status: 0,
        output: "legacy-commands",
      },
      {
        name: "stdin takes precedence",
        help: `${stdinHelp}\n${legacyHelp}`,
        helpStatus: 0,
        status: 0,
        output: "python-stdin",
      },
      {
        name: "version alone",
        help: "browser-use 0.1.9",
        helpStatus: 0,
        status: 2,
        output: "unsupported-interface",
      },
      {
        name: "prose is not command help",
        help: "Previous commands: open state input click",
        helpStatus: 0,
        status: 2,
        output: "unsupported-interface",
      },
      {
        name: "incomplete commands",
        help: legacyHelp.replace(/\n    click[^\n]*/u, ""),
        helpStatus: 0,
        status: 2,
        output: "unsupported-interface",
      },
      {
        name: "failed help",
        help: stdinHelp,
        helpStatus: 2,
        status: 2,
        output: "help-failed",
      },
    ];
    for (const fixture of cases) {
      const result = spawnSync(
        "bash",
        [
          "-c",
          `
browser-use() {
  if [[ "$*" != "--help" ]]; then return 99; fi
  printf '%s\\n' "$BROWSER_HELP_FIXTURE"
  return "$BROWSER_HELP_STATUS"
}
${selector}`,
        ],
        {
          encoding: "utf8",
          env: {
            ...process.env,
            BROWSER_HELP_FIXTURE: fixture.help,
            BROWSER_HELP_STATUS: String(fixture.helpStatus),
          },
          timeout: 5_000,
        },
      );
      assert.equal(result.status, fixture.status, fixture.name);
      assert.equal(result.stdout.trim(), fixture.output, fixture.name);
    }
  });

  it("keeps the source page-capture playbook version-matched", () => {
    assertPageCaptureContract("workflow/skills/playbooks/page-capture.md");
  });

  it("keeps the installed page-capture playbook version-matched", () => {
    assertPageCaptureContract(
      ".goat-flow/skill-docs/playbooks/page-capture.md",
    );
  });

  it("installs the current browser-use line and smokes it through isolated CDP", () => {
    const installerPath = "scripts/install-browser-tools.sh";
    const installer = readFileSync(join(process.cwd(), installerPath), "utf8");

    assert.match(installer, /browser-use~=0\.13\.8/u, installerPath);
    assert.match(installer, /BU_CDP_URL/u, installerPath);
    assert.match(installer, /--remote-debugging-port/u, installerPath);
    assert.match(installer, /Runtime\.consoleAPICalled/u, installerPath);
    assert.match(installer, /console_errors=1/u, installerPath);
    assert.match(installer, /"\$WRAPPER_BU" 2>&1 <<'PY'/u, installerPath);
    assert.match(installer, /"\$WRAPPER_BU" --reload/u, installerPath);
    assert.match(
      installer,
      /browser-use controls an approved user\/system Chrome or explicit CDP endpoint/u,
      installerPath,
    );
    assert.match(
      installer,
      /browser-use-python exposes Python Playwright and its managed Chromium/u,
      installerPath,
    );
    assert.doesNotMatch(
      installer,
      /browser_use\.skill_cli\.daemon/u,
      installerPath,
    );
    assert.doesNotMatch(
      installer,
      /pip install --upgrade --quiet browser-use playwright/u,
      installerPath,
    );
  });

  // The manual-test GIF playbook needs a Playwright screencast plus ffmpeg's palette filters and ffprobe.
  // Both installers must provision and probe them, and report a missing tool without failing the install.
  it("provisions and probes the GIF recording prerequisites in both installers", () => {
    for (const installerPath of [
      "scripts/install-browser-tools.sh",
      "scripts/install-browser-tools.ps1",
    ]) {
      const installer = readFileSync(
        join(process.cwd(), installerPath),
        "utf8",
      );

      assert.match(
        installer,
        /page\.screencast\.start\(on_frame=/u,
        installerPath,
      );
      assert.match(installer, /palettegen/u, installerPath);
      assert.match(installer, /paletteuse/u, installerPath);
      assert.match(installer, /ffprobe/u, installerPath);
      // The Bash summary wraps each part in colour codes, so allow text between the label and the status.
      assert.match(
        installer,
        /GIF recording:.*ready \(Playwright screencast, ffmpeg and ffprobe\)/u,
        installerPath,
      );
      assert.match(installer, /GIF recording:.*unavailable - /u, installerPath);
    }
    const bashInstaller = readFileSync(
      join(process.cwd(), "scripts/install-browser-tools.sh"),
      "utf8",
    );
    assert.match(bashInstaller, /apt-get install -y ffmpeg/u);
    const powershellInstaller = readFileSync(
      join(process.cwd(), "scripts/install-browser-tools.ps1"),
      "utf8",
    );
    assert.match(powershellInstaller, /'--id', 'Gyan\.FFmpeg', '--exact'/u);
  });

  it("keeps the PowerShell installer on the Bash installer's browser-use contract", () => {
    const installerPath = "scripts/install-browser-tools.ps1";
    const installer = readFileSync(join(process.cwd(), installerPath), "utf8");

    assert.match(installer, /'browser-use~=0\.13\.8'/u, installerPath);
    assert.match(
      installer,
      /'playwright', 'install', 'chromium'/u,
      installerPath,
    );
    assert.match(installer, /BU_CDP_URL/u, installerPath);
    assert.match(installer, /--remote-debugging-port/u, installerPath);
    assert.match(installer, /Runtime\.consoleAPICalled/u, installerPath);
    assert.match(installer, /console_errors=1/u, installerPath);
    assert.match(installer, /@\('--reload'\)/u, installerPath);
    assert.match(installer, /goatflow-browser-tools-wrapper/u, installerPath);
    assert.match(
      installer,
      /browser-use controls an approved user\/system Chrome or explicit CDP endpoint/u,
      installerPath,
    );
    assert.match(
      installer,
      /browser-use-python exposes Python Playwright and its managed Chromium/u,
      installerPath,
    );
    // Windows PowerShell 5.1 has no UTF-8 default for BOM-less scripts, so non-ASCII text would be misread.
    assert.doesNotMatch(installer, /[^\x00-\x7F]/u, installerPath);
  });

  /**
   * Fixture purpose: an ordinary sentinel directory must never be mistaken for the managed virtualenv.
   * Filesystem/process side effects: creates and removes one temp root, writes a sentinel, and spawns the installer once.
   */
  it("refuses to remove a venv path that is not a Python venv", () => {
    const fixtureRoot = mkdtempSync(join(tmpdir(), "goat-flow-browser-tools-"));
    const victimPath = join(fixtureRoot, "victim");
    const sentinelPath = join(victimPath, "keep.txt");
    mkdirSync(victimPath);
    writeFileSync(sentinelPath, "keep", "utf8");

    try {
      const result = spawnSync(
        "bash",
        ["scripts/install-browser-tools.sh", "--no-system-deps"],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          env: {
            ...process.env,
            BROWSER_TOOLS_BIN_DIR: join(fixtureRoot, "bin"),
            BROWSER_TOOLS_HOME: join(fixtureRoot, "install"),
            BROWSER_TOOLS_VENV: victimPath,
          },
        },
      );

      assert.equal(
        result.status,
        BROWSER_TOOLS_UNSAFE_TARGET_EXIT,
        result.stderr || result.stdout,
      );
      assert.match(
        `${result.stdout}${result.stderr}`,
        /not a recognizable Python venv/u,
      );
      assert.equal(readFileSync(sentinelPath, "utf8"), "keep");
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  it("keeps human-facing browser diagrams on the versioned playbook contract", () => {
    const docsPath = "docs/skills.md";
    const content = readFileSync(join(process.cwd(), docsPath), "utf8");

    assert.match(content, /version-matched browser-use playbook/u, docsPath);
    assert.doesNotMatch(
      content,
      /browser-use open\/state\/screenshot/u,
      docsPath,
    );
  });

  for (const playbookPath of pairedPlaybooks("page-capture.md")) {
    it(`makes failed page captures representable in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(content, /HTTP 4xx\/5xx/u, playbookPath);
      assert.match(content, /screenshot: not captured/u, playbookPath);
      assert.match(content, /project-defined failure predicate/u, playbookPath);
    });
  }

  for (const playbookName of [
    "README.md",
    "changelog.md",
    "release-notes.md",
    "observability.md",
  ]) {
    for (const playbookPath of pairedPlaybooks(playbookName)) {
      it(`labels generic examples as non-evidence in ${playbookPath}`, () => {
        const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
        assert.match(
          content,
          /Illustrative examples[^\n]+not incident evidence/u,
          playbookPath,
        );
      });
    }
  }

  for (const referencePath of [
    "workflow/skills/reference/README.md",
    ".goat-flow/skill-docs/README.md",
  ]) {
    it(`keeps the preamble owner accurate in ${referencePath}`, () => {
      const content = readFileSync(join(process.cwd(), referencePath), "utf8");
      const preambleRow = content
        .split("\n")
        .find((line) => line.includes("skill-preamble.md"));
      assert.ok(preambleRow, `${referencePath}: missing skill-preamble row`);
      assert.match(preambleRow, /Step 0 budget/u, referencePath);
      assert.doesNotMatch(preambleRow, /retry budget/u, referencePath);
    });
  }

  for (const playbookPath of pairedPlaybooks(
    "skill-playbook-authoring-sync.md",
  )) {
    it(`names the authoring-sync owner in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(
        content,
        /SHARED_ARTIFACT_MIRRORS[\s\S]{0,120}src\/cli\/audit\/artifact-templates\.ts/u,
        playbookPath,
      );
      assert.match(content, /byte-identical/u, playbookPath);
      assert.doesNotMatch(
        content,
        /SHARED_ARTIFACT_MIRRORS[\s\S]{0,120}check-artifact-integrity\.ts/u,
        playbookPath,
      );
    });
  }

  for (const playbookPath of pairedPlaybooks("gitleaks.md")) {
    it(`keeps separate history approval, metadata-only leads and rotation first in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [
        ...content.matchAll(/^\s*```bash\n([\s\S]*?)^\s*```$/gmu),
      ].map((match) => (match[1] ?? "").trim());
      // Following the playbook never starts Gitleaks directly, and files and history each get their own preview.
      assert.deepEqual(
        commands.map((command) => command.split(" ").slice(0, 3).join(" ")),
        [
          "tools",
          "preview",
          "preview",
          "run",
          "import",
          "report",
          "compare",
        ].map((action) => `goat-flow security ${action}`),
        playbookPath,
      );
      assert.match(commands[1] ?? "", /--scope/u, playbookPath);
      assert.match(commands[2] ?? "", /--history/u, playbookPath);
      for (const rule of [
        /Do not probe with `gitleaks version`/u,
        /does not prove that anyone approved the scan/u,
        /Never install or upgrade Gitleaks for the user/u,
        /Proportional Quick assessment never runs a scanner/u,
        /approving one never approves the other/u,
        /Imported evidence is always `UNVERIFIED`/u,
        /a clean result never clears code/u,
        /never save raw scanner output/u,
        /Never copy a credential into chat/u,
        /Never test whether a credential works/u,
        /Rotate or revoke the credential first/u,
        /Rewriting Git history is a separate decision/u,
      ])
        assert.match(content, rule, playbookPath);
      // A reader must learn the meaning of every result the command can print.
      for (const state of [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "untrusted",
        "withheld",
        "failed",
        "malformed",
        "timed-out",
        "cancelled",
        "truncated",
      ])
        assert.ok(
          content.includes(`\`${state}\``),
          `${playbookPath}: ${state}`,
        );
    });
  }

  for (const playbookPath of pairedPlaybooks("semgrep.md")) {
    it(`keeps approval, sandboxed runs and lead-only evidence in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [
        ...content.matchAll(/^\s*```bash\n([\s\S]*?)^\s*```$/gmu),
      ].map((match) => (match[1] ?? "").trim());
      // Every documented command stays inside the goat-flow actions, so following the playbook never starts Semgrep directly.
      assert.deepEqual(
        commands.map((command) => command.split(" ").slice(0, 3).join(" ")),
        ["tools", "preview", "run", "import", "report", "compare"].map(
          (action) => `goat-flow security ${action}`,
        ),
        playbookPath,
      );
      for (const rule of [
        /Do not probe with `semgrep --version`/u,
        /does not prove that anyone approved the scan/u,
        /Never install or upgrade Semgrep for the user/u,
        /Proportional Quick assessment never runs a scanner/u,
        /Imported evidence is always `UNVERIFIED`/u,
        /a clean result never clears code/u,
        /never save raw scanner output/u,
      ])
        assert.match(content, rule, playbookPath);
      // A reader must learn the meaning of every result the command can print.
      for (const state of [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "untrusted",
        "withheld",
        "failed",
        "malformed",
        "timed-out",
        "cancelled",
        "truncated",
      ])
        assert.ok(
          content.includes(`\`${state}\``),
          `${playbookPath}: ${state}`,
        );
    });
  }

  for (const playbookPath of pairedPlaybooks(
    "security-regression-testing.md",
  )) {
    it(`proves a fixed security control with synthetic permitted and denied cases in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // The playbook shapes a project test; it never runs a scanner or a goat-flow action itself.
      assert.doesNotMatch(content, /^\s*(?:```|~~~)/mu, playbookPath);
      for (const rule of [
        /test-selection\.md/u,
        /only when the user separately asks/u,
        /fails on the vulnerable code/u,
        /distinct roles and tenants/u,
        /permitted outcome and the denied outcome/u,
        /changed no state/u,
        /Never use a real credential/u,
        /proves the control, not an exploit/u,
        /cheapest trustworthy level/u,
        /A missing scanner lead is not a regression test/u,
        /Never stash, reset or check out files/u,
      ])
        assert.match(content, rule, playbookPath);
    });

    it(`keeps CI scanning opt-in, report-only and separate from a broken check in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const policy = /^## Opt-in CI checks\n([\s\S]*?)^## /mu.exec(
        content,
      )?.[1];
      assert.ok(policy, `${playbookPath}: no CI policy`);
      for (const rule of [
        /only when the user asks/u,
        /report-only/u,
        /read-only token/u,
        /full commit SHA/u,
        /untrusted pull request/iu,
        /no secrets/u,
        /trusted branch/u,
        /Never approve a goat-flow scan from CI/u,
        /separate decision/u,
        /broken check is not a clean scan/u,
      ])
        assert.match(policy, rule, playbookPath);
    });
  }

  for (const name of ["semgrep.md", "gitleaks.md"])
    for (const playbookPath of pairedPlaybooks(name)) {
      it(`never reads a missing lead as a fix in ${playbookPath}`, () => {
        const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
        assert.match(content, /goat-flow security compare \./u);
        assert.match(content, /`not-reported` is not proof of a fix/u);
        assert.match(content, /Keep every lead in the JSON/u);
      });
    }

  for (const playbookPath of pairedPlaybooks("passive-runtime-evidence.md")) {
    it(`reviews only captures the owner already produced and never starts traffic in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      // Reading a capture needs no command, and making one sends traffic to a target, so the playbook documents none.
      assert.doesNotMatch(content, /^\s*(?:```|~~~)/mu, playbookPath);
      for (const rule of [
        /ZAP baseline scan runs its own spider/u,
        /never starts a crawl, a ZAP scan, an active scan or a request replay/u,
        /Replaying a request is active testing/u,
        /Active-testing authorization gate/u,
        /already produced/u,
        /passive-read profile/u,
        /Never copy a cookie, token, `Authorization` header or request body into chat/u,
        /a lead until the code or configuration confirms it/u,
        /A clean capture never clears/u,
        /Proportional Quick reads no capture/u,
        /production credential or a long-lived key/u,
        /Security header values[^\n]+may be quoted/u,
        /Record an unknown answer as unknown/u,
      ])
        assert.match(content, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("actionlint.md")) {
    it(`checks only named workflow files with both helper programs off in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const commands = [...content.matchAll(/^```bash\n([\s\S]*?)^```$/gmu)]
        .flatMap((match) => (match[1] ?? "").split("\n"))
        .filter((line) => line.startsWith("actionlint "));
      const lintRuns = commands.filter(
        (line) => !/^actionlint -(?:version|help)$/u.test(line),
      );
      assert.ok(lintRuns.length > 0, `${playbookPath}: no lint command`);
      // A plain run starts ShellCheck and Pyflakes when they are on PATH, and one without a file checks the whole repository.
      for (const command of lintRuns)
        assert.match(
          command,
          /^actionlint -shellcheck= -pyflakes= \.github\/workflows\/\S+\.ya?ml$/u,
          playbookPath,
        );
      for (const rule of [
        /command -v actionlint/u,
        /Never install, update or remove actionlint/u,
        /Ask separately before turning on ShellCheck or Pyflakes/u,
        /\| 0 \|[^\n]*no problem/iu,
        /\| 1 \|[^\n]*problem/iu,
        /\| 2 \|[^\n]*no file was checked/iu,
        /\| 3 \|[^\n]*no complete result/iu,
        /\.github\/actionlint\.yaml/u,
        /ignore[^\n]*exit status 0/iu,
        /not a security clearance/u,
        /action\.yml/u,
      ])
        assert.match(content, rule, playbookPath);
    });

    it(`reviews workflows by hand when actionlint cannot run in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const manual = /^## Manual review\n([\s\S]*?)^## /mu.exec(content)?.[1];
      assert.ok(manual, `${playbookPath}: no manual review section`);
      for (const rule of [
        /missing, skipped or withheld/u,
        /Workflow keys/u,
        /Expressions/u,
        /Job dependencies/u,
        /Reusable workflow inputs/u,
        /Never report a lint result/u,
        /what remains unchecked/u,
      ])
        assert.match(manual, rule, playbookPath);
    });
  }

  for (const playbookPath of pairedPlaybooks("observability.md")) {
    it(`uses current OpenTelemetry semantics in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(content, /message creation contexts/u, playbookPath);
      assert.match(content, /http\.request\.method/u, playbookPath);
      assert.match(content, /`\{request\}`[^\n]+`\{thread\}`/u, playbookPath);
      assert.match(
        content,
        /Expected validation[^\n]+no log or `INFO`/u,
        playbookPath,
      );
      assert.match(
        content,
        /Raw exception messages require an approved, sanitized storage path/u,
        playbookPath,
      );
      assert.doesNotMatch(
        content,
        /must start their own root span|http_method|\{requests\}|\{threads\}|svc\.api\.requests\.duration/u,
        playbookPath,
      );
    });
  }

  for (const playbookPath of pairedPlaybooks("writing-human-facing-prose.md")) {
    it(`distinguishes evidence paths in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.match(
        content,
        /Committed evidence references[^\n]+fresh clone/u,
        playbookPath,
      );
      assert.match(
        content,
        /workflow-local paths[^\n]+never cited as committed evidence/u,
        playbookPath,
      );
      assert.doesNotMatch(content, /never a gitignored path/u, playbookPath);
    });
  }
});

describe("playbook shell blocks under the shipped policy hooks", () => {
  /**
   * Fixture purpose: an agent pastes each documented bash block as one command, so both policy hooks must accept it.
   *
   * A long heredoc can exceed the hooks' 50-segment inspection limit, and the hooks then refuse the whole command.
   * Filesystem/process side effects: creates and removes a temporary home and Git repository; the hooks classify without running anything.
   */
  it("lets both policy hooks accept every bash block in a shipped playbook", async () => {
    const home = mkdtempSync(join(tmpdir(), "goat-playbook-hooks-home-"));
    const repository = mkdtempSync(join(tmpdir(), "goat-playbook-hooks-repo-"));
    const guards: PolicyGuard[] = ["deny-dangerous", "deny-git-mutations"];
    const refusals: string[] = [];
    let checkedBlocks = 0;

    try {
      assert.equal(spawnSync("git", ["init", "--quiet", repository]).status, 0);
      for (const name of playbookFiles) {
        const playbookPath = `workflow/skills/playbooks/${name}`;
        const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
        const blocks = [
          ...content.matchAll(/^```bash\n([\s\S]*?)^```$/gmu),
        ].map((match) => match[1] ?? "");
        for (const [index, command] of blocks.entries()) {
          checkedBlocks += 1;
          const stdin = Buffer.from(
            JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
            "utf8",
          );
          for (const guard of guards) {
            const outcome = await runPolicyHook(
              {
                guard,
                directory: repository,
                deadlineAt: Date.now() + 10_000,
                homeDirectory: home,
                environment: {
                  ...process.env,
                  HOME: home,
                  GIT_CONFIG_GLOBAL: "/dev/null",
                  GIT_CONFIG_NOSYSTEM: "1",
                },
              },
              { argv: [], readStdin: () => stdin, stdinIsTerminal: false },
            );
            if (outcome.kind !== "response" || outcome.exitCode !== 0) {
              const reason =
                outcome.kind === "response"
                  ? outcome.stderr.trim()
                  : outcome.kind;
              refusals.push(
                `${playbookPath} bash block ${index + 1} ${guard}: ${reason}`,
              );
            }
          }
        }
      }
    } finally {
      rmSync(home, { recursive: true, force: true });
      rmSync(repository, { recursive: true, force: true });
    }

    assert.ok(playbookFiles.includes("manual-test-gif.md"));
    assert.ok(checkedBlocks > 0, "no bash blocks found in shipped playbooks");
    assert.deepEqual(refusals, []);
  });
});
