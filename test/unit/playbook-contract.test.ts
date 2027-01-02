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
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SETUP_CHECKS } from "../../src/cli/audit/check-goat-flow.js";
import {
  STANDALONE_PLAYBOOK_FILES,
  WEB_UI_READ_RULE,
} from "../../src/cli/audit/skill-docs-contract.js";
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

/** The one copyable command a reader runs when an agent's settings refuse a command line that contains the blocked text. */
const HOOK_STDIN_PROBE_COMMAND =
  "node .goat-flow/hooks/deny-dangerous.mjs < .goat-flow/scratchpad/payload.json";

const playbookContractCheck = SETUP_CHECKS.find(
  (check) => check.id === "instruction-file-skill-docs-pointer",
);
assertExists(playbookContractCheck);

/** Provide the READ rule and router pointer expected in every agent instruction file. */
function compliantInstructionText(): string {
  return `# Agent instructions

## Execution Loop

### READ
Before declaring any tool or capability unavailable, read .goat-flow/skill-docs/playbooks/ and run its Availability Check.
${WEB_UI_READ_RULE} Skip capture-only requests.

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

  it("separates a permission refusal from a hook block and gives a safe way to test it", () => {
    for (const playbookPath of hookPolicyPlaybookPaths) {
      const raw = readFileSync(join(process.cwd(), playbookPath), "utf8");
      const guidance = raw.replace(/\s+/gu, " ");
      for (const requiredPhrase of [
        "A goat-flow refusal names its rule, such as `Policy destructive:`",
        "Any other refusal came from the agent's own permission settings",
        "save the command to a gitignored file",
        "never turn a hook off, edit its files, or break up, encode or disguise blocked text",
      ]) {
        assert.ok(
          guidance.includes(requiredPhrase),
          `${playbookPath}: missing ${requiredPhrase}`,
        );
      }
      assert.ok(
        raw
          .split("```")
          .filter((_section, index) => index % 2 === 1)
          .some((section) => section.includes(HOOK_STDIN_PROBE_COMMAND)),
        `${playbookPath}: the file test must sit in a runnable code block`,
      );
      // Copilot and Antigravity exit 0 for a block, so a reader who checks only the exit code would call it allowed.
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
        guidance,
        /\.goat-flow\/learning-loop\/(?:footguns|lessons|patterns|decisions)\/[\w.-]+\.md/u,
        `${playbookPath}: shipped playbooks must not cite framework-only learning-loop files`,
      );
    }
  });

  /*
   * The guide shows one event and says what each exit code means.
   * This sends that event to the shipped hook with an allowed and a blocked command, so stale instructions fail here.
   */
  it("gets the documented answers from the documented event", () => {
    const guide = readFileSync(
      join(process.cwd(), hookPolicyPlaybookPaths[0]),
      "utf8",
    );
    const event = /```json\n\s*(\{[^\n]+\})\n/u.exec(guide)?.[1];
    assertExists(event);
    for (const [command, exitStatus, message, documented] of [
      ["git status", 0, /^$/u, "Exit `0` with no output means allowed."],
      [
        "rm -rf ./goat-flow-hook-check",
        2,
        /^BLOCKED: Policy destructive/u,
        "Exit `2` with a `BLOCKED:` line means blocked.",
      ],
    ] as const) {
      assert.ok(guide.includes(command), command);
      assert.ok(guide.includes(documented), documented);
      const payload = JSON.parse(event);
      payload.tool_input.command = command;
      const result = spawnSync(
        process.execPath,
        [".goat-flow/hooks/deny-dangerous.mjs"],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          input: JSON.stringify(payload),
        },
      );
      assert.equal(result.status, exitStatus, `${command}: ${result.stderr}`);
      assert.match(result.stderr, message, command);
    }
  });

  // The check once printed nothing and exited 0 when it could not read a heading or bullet, so agents reported that every entry fitted.
  // Each case runs the guide's own command on a one-entry changelog in a disposable folder.
  it("finds a long changelog entry for each common heading, bullet and line ending", () => {
    const guide = readFileSync(
      join(process.cwd(), "workflow/skills/playbooks/changelog.md"),
      "utf8",
    );
    const check = /```bash\n(awk -v section='Unreleased'[\s\S]*?)\n```/u.exec(
      guide,
    )?.[1];
    assertExists(check, "copyable changelog length check");
    const root = mkdtempSync(join(tmpdir(), "goat-flow-changelog-check-"));
    try {
      for (const [heading, section, bullet, newline, category] of [
        ["## [Unreleased]", "Unreleased", "-", "\n", "### Added"],
        [
          "## [1.2.2](https://example.com) (2025-12-01)",
          "1.2.2",
          "*",
          "\n",
          "### Added",
        ],
        ["## [1.2.1]", "1.2.1", "-", "\r\n", "### Added"],
        ["## Version 1.2.0", "1.2.0", "-", "\n", "### Added"],
        [
          "# [1.1.0](https://example.com) (2025-11-01)",
          "1.1.0",
          "*",
          "\n",
          "### Added",
        ],
        // Under a one-# version, the category takes two. Reading it as a new version once ended the check before the first bullet.
        ["# 1.0.0", "1.0.0", "-", "\n", "## Added"],
        ["# Unreleased", "Unreleased", "-", "\n", "## Added"],
        ["# [Unreleased]", "Unreleased", "-", "\r\n", "## Added"],
        ["# Version 1.2.0", "1.2.0", "-", "\n", "## Added"],
      ] as const) {
        writeFileSync(
          join(root, "CHANGELOG.md"),
          [heading, category, `${bullet} ${"x".repeat(200)}`, ""].join(newline),
        );
        const result = spawnSync(
          "bash",
          ["-c", check.replace("Unreleased", section)],
          { cwd: root, encoding: "utf8", timeout: 5_000 },
        );
        assert.equal(result.status, 0, `${heading}: ${result.stderr}`);
        assert.match(result.stdout, /^CHANGELOG\.md:3 \(20[23]\)/u, heading);
      }
      // Only the chosen section may be listed. Compared as numbers, 1.10 once matched 1.1 as well.
      for (const [section, other] of [
        ["Unreleased", "# Version 1.0.0"],
        ["1.10", "## 1.1"],
      ] as const) {
        const level = other.slice(0, other.indexOf(" "));
        writeFileSync(
          join(root, "CHANGELOG.md"),
          `${level} ${section}\n- short\n${other}\n- ${"x".repeat(200)}\n`,
        );
        const result = spawnSync(
          "bash",
          ["-c", check.replace("Unreleased", section)],
          { cwd: root, encoding: "utf8", timeout: 5_000 },
        );
        assert.equal(result.status, 0, `${section}: ${result.stderr}`);
        assert.equal(result.stdout, "", `${section} listed ${other}`);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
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

  it("registers writing-diagnostics.md for audit and discovery", () => {
    assert.ok(
      STANDALONE_PLAYBOOK_FILES.some((playbookPath) =>
        playbookPath.endsWith("/writing-diagnostics.md"),
      ),
      "writing-diagnostics.md must be registered before users can discover it",
    );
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

describe("browser playbooks and installers", () => {
  /** Protect capability selection and browser ownership in each shipped copy. */
  const assertBrowserUseContract = (playbookPath: string) => {
    const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
    assert.match(content, /"\$BROWSER_USE_CLI" --help/u, playbookPath);
    assert.match(content, /Python-stdin harness/u, playbookPath);
    assert.match(content, /Legacy command compatibility/u, playbookPath);
    assert.match(content, /"\$BROWSER_USE_CLI" <<'PY'/u, playbookPath);
    assert.match(content, /new_tab\(/u, playbookPath);
    assert.match(content, /page_info\(\)/u, playbookPath);
    assert.match(content, /capture_screenshot\(path\)/u, playbookPath);
    assert.match(content, /"\$BROWSER_USE_CLI" skill\b/u, playbookPath);
    assert.match(content, /"\$BROWSER_USE_CLI" doctor\b/u, playbookPath);
    assert.match(content, /BH_RECORD=0/u, playbookPath);
    assert.match(content, /os\.environ/u, playbookPath);
    assert.match(content, /wait_for_element/u, playbookPath);
    assert.match(content, /fresh bounded call/u, playbookPath);
    const legacy = content.split("## Legacy command compatibility");
    assert.equal(legacy.length, 2, playbookPath);
    assert.match(legacy[1], /"\$BROWSER_USE_CLI" open <url>/u, playbookPath);
    for (const command of ["text", "value", "attributes", "bbox"]) {
      assert.ok(
        legacy[1].includes(`"$BROWSER_USE_CLI" get ${command} <index>`),
        `${playbookPath}: legacy get ${command} requires an element index`,
      );
    }
    assert.doesNotMatch(
      legacy[0],
      /(?:browser-use|"\$BROWSER_USE_CLI") (?:open|state|input|click|screenshot|connect|sessions|switch|close-tab|close)\b/u,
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
    assert.match(content, /require\.resolve\('playwright'\)/u, playbookPath);
    assert.match(
      content,
      /require\.resolve\('@playwright\/test'\)/u,
      playbookPath,
    );
    assert.match(content, /"\$BROWSER_USE_PYTHON" -c/u, playbookPath);
    assert.doesNotMatch(
      content,
      /command -v (?:playwright|browser-use)\b/u,
      playbookPath,
    );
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

    // Minimal excerpts from published help. Later releases dropped the "Typical usage:" heading, so only the stdin line can identify them.
    const stdinHelp =
      "Typical usage:\n  browser-use <<'PY'\n  print(page_info())\n  PY";
    const currentStdinHelp =
      "Browser Use CLI: your coding agent drives a browser with Python piped on stdin.\n\n  browser-use <<'PY'\n  new_tab(\"https://example.com\")\n  PY\n\nCommands:\n  browser-use --doctor                check install, daemon and browser";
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
        name: "stdin without a usage heading",
        help: currentStdinHelp,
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
        name: "stdin without a usage heading takes precedence",
        help: `${currentStdinHelp}\n${legacyHelp}`,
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
            BROWSER_USE_CLI: "browser-use",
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

  // An agent's shell can start without the user's startup files, so the check must find each command on its own and
  // print an absolute path that works by itself in another fresh shell. The test writes stand-in commands to a
  // disposable home and spawns bash with no startup files.
  it(
    "discovers browser commands and reuses their absolute paths in fresh shells",
    { skip: process.platform === "win32" },
    () => {
      const [source, installed] = [
        "workflow/skills/playbooks/browser-use.md",
        ".goat-flow/skill-docs/playbooks/browser-use.md",
      ].map(
        (playbookPath) =>
          readFileSync(join(process.cwd(), playbookPath), "utf8").match(
            /<!-- browser-tools-discovery -->\n```bash\n([\s\S]*?)\n```/u,
          )?.[1],
      );
      assertExists(source, "copyable browser discovery check");
      assert.equal(installed, source);
      const browserUse = readFileSync(
        "workflow/skills/playbooks/browser-use.md",
        "utf8",
      );
      const selector = browserUse.match(
        /<!-- browser-interface-selection -->\n```bash\n([\s\S]*?)\n```/u,
      )?.[1];
      assertExists(selector, "copyable browser capability selector");
      const capture = readMarkdownSection(
        "workflow/skills/playbooks/page-capture.md",
        "Availability Check",
      );
      const captureHelp = capture.match(
        /\*\*Tier 4[^\n]*\n[\s\S]*?```bash\n([^\n]+)\n```/u,
      )?.[1];
      assertExists(captureHelp, "copyable page capture browser help probe");
      const root = mkdtempSync(join(tmpdir(), "goat discovery "));
      const home = join(root, "home");
      /** Writes a stand-in command, creating its folder, with the given mode. When run, it reports the path it ran from. */
      const tool = (folder: string, name: string, mode = 0o755) => {
        mkdirSync(folder, { recursive: true });
        writeFileSync(join(folder, name), '#!/bin/sh\necho "ran $0"\n');
        chmodSync(join(folder, name), mode);
      };
      /** Spawns a bash that reads no startup file and runs the script from a bare PATH and the fixture home. */
      const fresh = (script: string, env: Record<string, string> = {}) =>
        spawnSync("bash", ["--noprofile", "--norc", "-c", script], {
          encoding: "utf8",
          cwd: root,
          env: { HOME: home, PATH: "/usr/bin:/bin", ...env },
          timeout: 5_000,
        });
      const local = join(home, ".local", "bin");
      const personal = join(home, "bin");
      try {
        mkdirSync(home);
        assert.equal(
          fresh(source).stdout,
          "browser-use missing\nbrowser-use-python missing\n",
        );
        tool(local, "browser-use-python");
        tool(personal, "browser-use", 0o644);
        const python = join(local, "browser-use-python");
        assert.equal(
          fresh(source).stdout,
          `browser-use missing\nbrowser-use-python ${python} (folder not on PATH)\n`,
        );
        const used = fresh('"$TOOL" -c "print(1)"', { TOOL: python });
        assert.equal(used.stdout.trim(), `ran ${python}`, used.stderr);
        tool(personal, "browser-use");
        tool(local, "browser-use");
        assert.equal(
          fresh(source).stdout.split("\n")[0],
          `browser-use conflict: ${join(local, "browser-use")} ${join(personal, "browser-use")}`,
        );
        rmSync(join(personal, "browser-use"));
        const custom = join(root, "custom tools");
        const cli = join(custom, "browser-use");
        const help = "Typical usage:\n  browser-use <<'PY'";
        tool(custom, "browser-use");
        writeFileSync(
          cli,
          `#!/bin/sh\n[ "$1" = --help ] || exit 2\ncat <<'HELP'\n${help}\nHELP\n`,
        );
        assert.equal(
          fresh(source, { BROWSER_TOOLS_BIN_DIR: local }).stdout.split("\n")[0],
          `browser-use ${join(local, "browser-use")} (folder not on PATH)`,
        );
        assert.equal(
          fresh(source, { PATH: `${custom}:/usr/bin:/bin` }).stdout.split(
            "\n",
          )[0],
          `browser-use ${cli}`,
        );
        assert.equal(
          fresh(source, { PATH: "custom tools:/usr/bin:/bin" }).stdout.split(
            "\n",
          )[0],
          `browser-use ${cli}`,
        );
        const env = { BROWSER_USE_CLI: cli };
        const selection = fresh(selector, env);
        assert.equal(selection.status, 0, selection.stderr);
        assert.equal(selection.stdout.trim(), "python-stdin");
        const fallback = fresh(captureHelp, env);
        assert.equal(fallback.status, 0, fallback.stderr);
        assert.equal(fallback.stdout.trim(), help);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    },
  );

  it("keeps the source page-capture playbook version-matched", () => {
    assertPageCaptureContract("workflow/skills/playbooks/page-capture.md");
  });

  it("keeps the installed page-capture playbook version-matched", () => {
    assertPageCaptureContract(
      ".goat-flow/skill-docs/playbooks/page-capture.md",
    );
  });

  it("keeps both platform installers on the same browser-use and Playwright contract", () => {
    const helper = readFileSync(
      join(process.cwd(), "scripts/browser_tools.py"),
      "utf8",
    );
    for (const extension of ["sh", "ps1"]) {
      const installerPath = `scripts/install-browser-tools.${extension}`;
      const installer = readFileSync(
        join(process.cwd(), installerPath),
        "utf8",
      );
      assert.match(installer, /browser_tools\.py/u, installerPath);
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
      // Windows PowerShell 5.1 misreads non-ASCII text in BOM-less scripts.
      if (extension === "ps1")
        assert.doesNotMatch(installer, /[^\x00-\x7F]/u, installerPath);
    }
    assert.match(helper, /PINS = \("1\.0\.12", "1\.66\.1"\)/u);
    assert.match(
      helper,
      /"browser-use==" \+ versions\[0\], "playwright==" \+ versions\[1\]/u,
    );
    assert.match(helper, /goatflow-browser-tools-wrapper/u);
    assert.match(helper, /"playwright", "install", "chromium"/u);
    assert.doesNotMatch(helper, /browser_use\.skill_cli\.daemon/u);
  });

  it("smokes the installed CLI wrapper through isolated loopback CDP", () => {
    const helper = readFileSync(
      join(process.cwd(), "scripts/browser_tools.py"),
      "utf8",
    );
    assert.match(helper, /BU_CDP_URL=f"http:\/\/127\.0\.0\.1:/u);
    assert.match(helper, /--remote-debugging-port/u);
    assert.match(helper, /Runtime\.consoleAPICalled/u);
    assert.match(helper, /console_errors=1/u);
    assert.match(helper, /subprocess\.run\(\[cli\], input=code/u);
    assert.match(helper, /\[cli, "--reload"\]/u);
    assert.match(helper, /probe\(bindir \/ \(CLI \+ SUFFIX\)/u);
  });

  it("provisions and probes GIF recording through the shared implementation", () => {
    const helper = readFileSync(
      join(process.cwd(), "scripts/browser_tools.py"),
      "utf8",
    );
    assert.match(helper, /page\.screencast\.start\(on_frame=/u);
    assert.match(helper, /palettegen/u);
    assert.match(helper, /paletteuse/u);
    assert.match(helper, /"ffprobe", "-version"/u);
    assert.match(helper, /"gif,5"/u);
    assert.match(
      helper,
      /GIF recording: ready \(Playwright screencast, ffmpeg and ffprobe\)/u,
    );
    assert.match(helper, /GIF recording: unavailable - /u);
    assert.match(helper, /apt\("ffmpeg"\)/u);
    assert.match(helper, /"--id", "Gyan\.FFmpeg", "--exact"/u);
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
            PATH:
              process.platform === "win32" ? process.env.PATH : "/usr/bin:/bin",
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
});

describe("scanner report comparison guidance", () => {
  for (const name of ["semgrep.md", "gitleaks.md"])
    for (const playbookPath of [
      `workflow/skills/playbooks/${name}`,
      `.goat-flow/skill-docs/playbooks/${name}`,
    ]) {
      it(`never reads a missing lead as a fix in ${playbookPath}`, () => {
        const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
        assert.match(content, /goat-flow security compare \./u);
        assert.match(content, /`not-reported` is not proof of a fix/u);
        assert.match(content, /Keep every lead in the JSON/u);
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
