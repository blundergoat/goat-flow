/**
 * Exercise the setup and agent checks behind `goat-flow audit`.
 * Most cases isolate one setup condition. Hook repair cases run Sync against disposable projects.
 * Cases cover `.goat-flow` gitignore rules, agent deny guardrails, skill-docs routing, version skew, and hook dispatcher and policy-file currency.
 */
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { linkSync, readFileSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { checkDrift } from "../../src/cli/audit/check-drift.js";
import { loadConfig } from "../../src/cli/config/reader.js";
import { createFS } from "../../src/cli/facts/fs.js";
import {
  createManagedInstallStateRow,
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { syncHookStates } from "../../src/cli/server/hook-registrar.js";
import { withTempRepo, writeFile } from "./post-turn-safety-hook.helpers.js";
import { makeTempProject } from "./setup-install.helpers.js";
import { join, resolve } from "node:path";
import { assertExists } from "../helpers/assert-exists.ts";
import { createRequire, syncBuiltinESMExports } from "node:module";
import {
  REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS,
  SETUP_CHECKS,
} from "../../src/cli/audit/check-goat-flow.js";
import { AGENT_CHECKS } from "../../src/cli/audit/check-agent-setup.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";

const BUILD_CHECKS = [...SETUP_CHECKS, ...AGENT_CHECKS];
import {
  makeCtx,
  stubAgentFacts,
  stubConfig,
  stubFS,
} from "../fixtures/projects/index.js";

const FUTURE_GOAT_FLOW_VERSION = "999.0.0";

const skillDocsCheck = SETUP_CHECKS.find(
  (check) => check.id === "instruction-file-skill-docs-pointer",
);
assertExists(skillDocsCheck);
const goatFlowGitignoreCheck = SETUP_CHECKS.find(
  (check) => check.id === "goat-flow-gitignore",
);
assertExists(goatFlowGitignoreCheck);

const requiredSkillDocsFiles = [
  // Meta references
  ".goat-flow/skill-docs/README.md",
  ".goat-flow/skill-docs/skill-preamble.md",
  ".goat-flow/skill-docs/skill-conventions.md",
  // Standalone playbooks
  ".goat-flow/skill-docs/playbooks/README.md",
  ".goat-flow/skill-docs/playbooks/ai-image-creation.md",
  ".goat-flow/skill-docs/playbooks/answering-review-comments.md",
  ".goat-flow/skill-docs/playbooks/manual-test-gif.md",
  ".goat-flow/skill-docs/playbooks/browser-use.md",
  ".goat-flow/skill-docs/playbooks/changelog.md",
  ".goat-flow/skill-docs/playbooks/code-comments.md",
  ".goat-flow/skill-docs/playbooks/github-bug-issues.md",
  ".goat-flow/skill-docs/playbooks/ticket-notes.md",
  ".goat-flow/skill-docs/playbooks/gruff-code-quality.md",
  ".goat-flow/skill-docs/playbooks/hook-policy-testing.md",
  ".goat-flow/skill-docs/playbooks/naming-and-placement.md",
  ".goat-flow/skill-docs/playbooks/observability.md",
  ".goat-flow/skill-docs/playbooks/page-capture.md",
  ".goat-flow/skill-docs/playbooks/cypress.md",
  ".goat-flow/skill-docs/playbooks/release-notes.md",
  ".goat-flow/skill-docs/playbooks/semgrep.md",
  ".goat-flow/skill-docs/playbooks/gitleaks.md",
  ".goat-flow/skill-docs/playbooks/security-regression-testing.md",
  ".goat-flow/skill-docs/playbooks/passive-runtime-evidence.md",
  ".goat-flow/skill-docs/playbooks/dependabot.md",
  ".goat-flow/skill-docs/playbooks/vulnerability-report-triage.md",
  ".goat-flow/skill-docs/playbooks/security-incident-handoff.md",
  ".goat-flow/skill-docs/playbooks/actionlint.md",
  ".goat-flow/skill-docs/playbooks/test-selection.md",
  ".goat-flow/skill-docs/playbooks/ui-ux-design.md",
  ".goat-flow/skill-docs/playbooks/agent-instruction-files.md",
  ".goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md",
  ".goat-flow/skill-docs/playbooks/writing-fidelity-audit.md",
  ".goat-flow/skill-docs/playbooks/writing-diagnostics.md",
  ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
  ".goat-flow/skill-docs/skill-quality-testing/README.md",
  ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
  ".goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md",
  ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
];

const webUiRoute =
  "Before planning, designing, building, changing, reviewing or testing a web UI, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md`. Include labels, controls, layouts and flows. Skip capture-only requests.";

/** Produce a minimal instruction file with a replaceable web UI rule. */
function compliantSkillDocsInstruction(uiRule = webUiRoute): string {
  return `# CLAUDE.md

## Execution Loop: READ -> SCOPE -> ACT -> VERIFY

### READ
Before declaring any tool or capability unavailable, read the matching playbook in .goat-flow/skill-docs/playbooks/ and run that doc's "Availability Check" section verbatim.
${uiRule}

### SCOPE

### ACT

### VERIFY

## Router Table

| Resource | Path |
|----------|------|
| Skill playbooks | .goat-flow/skill-docs/playbooks/ |
`;
}

// Build an audit context whose skill-docs tree is present or missing exactly as the case under test needs.
function makeSkillDocsCtx(options: {
  dirPresent: boolean;
  readmePresent?: boolean;
  instructionContent?: string;
  instructionFiles?: Record<string, string>;
}) {
  const present = new Set<string>();
  const healthyFilesystem = stubFS();
  const instructionFiles = options.instructionFiles ?? {
    "CLAUDE.md": options.instructionContent ?? "",
  };
  if (options.dirPresent) {
    present.add(".goat-flow/skill-docs");
    for (const file of requiredSkillDocsFiles) {
      if (
        file !== ".goat-flow/skill-docs/README.md" ||
        options.readmePresent !== false
      ) {
        present.add(file);
      }
    }
  }
  for (const path of Object.keys(instructionFiles)) {
    present.add(path);
  }

  return makeCtx({
    fs: stubFS({
      exists: (path) => present.has(path),
      readFile: (path) =>
        instructionFiles[path] ??
        healthyFilesystem.readFile(path) ??
        "# Stub\n",
    }),
    structure: {
      ...makeCtx().structure,
      agents: {
        claude: {
          instruction_file: "CLAUDE.md",
          skills_dir: ".claude/skills",
        },
        codex: {
          instruction_file: "AGENTS.md",
          skills_dir: ".agents/skills",
        },
        antigravity: {
          instruction_file: "AGENTS.md",
          skills_dir: ".agents/skills",
        },
        copilot: {
          instruction_file: ".github/copilot-instructions.md",
          skills_dir: ".github/skills",
        },
      },
    },
  });
}

const require = createRequire(import.meta.url);
const childProcess =
  require("node:child_process") as typeof import("node:child_process");
const originalExecFileSync = childProcess.execFileSync;

afterEach(() => {
  childProcess.execFileSync = originalExecFileSync;
  syncBuiltinESMExports();
});

/** Assert every build check passes against the supplied audit context. */
function assertBuildChecksPass(ctx: ReturnType<typeof makeCtx>): void {
  for (const check of BUILD_CHECKS) {
    const result = check.run(ctx);
    assert.equal(
      result,
      null,
      `Check ${check.id} should pass but got: ${result?.message}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Both scopes pass when project is well-configured
// ---------------------------------------------------------------------------
describe("audit build: all scopes pass on healthy project", () => {
  it("no failures when all checks pass", () => {
    assertBuildChecksPass(makeCtx());
  });
});

describe("audit build: goat-flow gitignore exceptions", () => {
  for (const state of ["missing", "stale"]) {
    it(`previews a ${state} gitignore before advising an approved repair`, () => {
      const result = goatFlowGitignoreCheck.run(
        makeCtx({
          fs: stubFS({
            exists: () => state === "stale",
            readFile: () => (state === "stale" ? "*\n" : null),
          }),
        }),
      );
      assertExists(result);
      const advice = result.howToFix ?? "";
      assert.ok(
        advice.includes(
          `npx @blundergoat/goat-flow@${AUDIT_VERSION} install . --agent <id> --dry-run`,
        ),
        advice,
      );
      assert.match(advice, /approval.*--force-path \.goat-flow\/\.gitignore/u);
      assert.doesNotMatch(advice, /overwrites|git add|--force-managed/u);
      if (state === "stale") assert.match(advice, /local-preserved/u);
    });
  }

  it("fails when committed log directories and README anchors stay ignored", () => {
    const result = goatFlowGitignoreCheck.run(
      makeCtx({
        fs: stubFS({
          readFile: (path) =>
            path === ".goat-flow/.gitignore"
              ? [
                  "*",
                  "!.gitignore",
                  "!learning-loop/",
                  "!learning-loop/**",
                  "!skill-docs/",
                  "!skill-docs/**",
                  "!hooks/",
                  "!hooks/**",
                  "!plans/",
                  "!plans/**",
                  "!logs/sessions/",
                  "!logs/sessions/README.md",
                ].join("\n")
              : null,
        }),
      }),
    );

    assertExists(result);
    assert.match(result.message, /!logs\//u);
    assert.match(result.message, /!\*\*\/logs\/quality\/README\.md/u);
    assert.match(result.message, /!\*\*\/logs\/events\/README\.md/u);
    assert.match(result.message, /!\*\*\/logs\/security\/README\.md/u);
  });

  it("fails when required gitignore entries have unsafe last-match order", () => {
    const configuredPatterns = [...REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS];
    const readmeInclude = "!**/logs/quality/README.md";
    configuredPatterns.splice(configuredPatterns.indexOf(readmeInclude), 1);
    configuredPatterns.splice(
      configuredPatterns.indexOf("**/logs/quality/*.md"),
      0,
      readmeInclude,
    );

    const result = goatFlowGitignoreCheck.run(
      makeCtx({
        fs: stubFS({
          readFile: (path) =>
            path === ".goat-flow/.gitignore"
              ? configuredPatterns.join("\n")
              : null,
        }),
      }),
    );

    assertExists(result);
    assert.match(result.message, /required order|last-match/u);
  });

  // Compare against the shipped template so adding a rule there also requires the audit to check it in the same order.
  it("requires exactly the shipped template's effective gitignore lines", () => {
    const templatePath = join(
      resolve(import.meta.dirname, "..", ".."),
      "workflow/setup/reference/goat-flow-gitignore",
    );
    const templateLines = readFileSync(templatePath, "utf-8")
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));

    assert.deepEqual(
      [...REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS],
      templateLines,
      "REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS must match workflow/setup/reference/goat-flow-gitignore",
    );
  });

  // Ignore-aware search tools mis-anchor slash-containing rules, so every one must carry the `**/` prefix and the logs guard must be present;
  // an unprefixed rule would silently hide a committed subtree from Claude Code's grep shim again.
  it("keeps every slash-containing rule **/-prefixed and carries the logs subdirectory guard", () => {
    const unprefixed = REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.filter(
      (pattern) => {
        const body = pattern.startsWith("!") ? pattern.slice(1) : pattern;
        return (
          body.replace(/\/$/u, "").includes("/") && !body.startsWith("**/")
        );
      },
    );
    assert.deepEqual(
      unprefixed,
      [],
      "slash-containing gitignore rules must start with **/",
    );
    assert.ok(
      REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.includes("**/logs/*/*/"),
      "the **/logs/*/*/ guard keeps **/ re-includes from reaching nested collision directories",
    );
  });

  // A consumer still carrying the pre-M56 anchored spelling must be told which patterns are missing, so `goat-flow upgrade` has a reason.
  it("reports the pre-M56 anchored spelling as a stale install", () => {
    const anchoredSpelling = REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.filter(
      (pattern) => pattern !== "**/logs/*/*/",
    )
      .map((pattern) => pattern.replace(/^(!?)\*\*\//u, "$1"))
      .join("\n");
    const ctx = makeCtx({
      fs: stubFS({
        exists: (path) => path === ".goat-flow/.gitignore",
        readFile: (path) =>
          path === ".goat-flow/.gitignore" ? anchoredSpelling : null,
      }),
    });
    const finding = goatFlowGitignoreCheck.run(ctx);
    assertExists(finding);
    assert.match(finding.message, /is missing required entries: /u);
    assert.match(finding.message, /\*\*\/logs\/\*\/\*\//u);
    assert.match(finding.message, /\*\*\/learning-loop\/\*\*/u);
  });
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Agent guardrails and summary mode
// ---------------------------------------------------------------------------
describe("audit build: harness scope fails on missing deny", () => {
  it("agent-guardrails check fails when no deny configured", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-guardrails");
    assertExists(check);
    const ctx = makeCtx({
      agentFilter: "claude",
      agents: [
        stubAgentFacts({
          settings: {
            exists: true,
            valid: true,
            parsed: {},
            hasDenyPatterns: false,
          },
          hooks: {
            ...stubAgentFacts().hooks,
            denyExists: false,
          },
        }),
      ],
    });
    const result = check.run(ctx);
    assertExists(result, "Should fail when no deny patterns");
    assert.equal(check.scope, "agent");
    assert.ok(result.howToFix, "Should include howToFix");
  });

  it("agent-guardrails summary mode stops at presence without shelling out", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-guardrails");
    assertExists(check);
    let execCalls = 0;
    childProcess.execFileSync = (() => {
      execCalls += 1;
      throw new Error("summary mode should not execute runtime hook probes");
    }) as typeof childProcess.execFileSync;
    syncBuiltinESMExports();

    const ctx = makeCtx({
      agentFilter: "claude",
      denyMechanismEvidenceLevel: "present-only",
    });

    const result = check.run(ctx);
    assert.equal(result, null, "Presence-only summary mode should pass");
    assert.equal(
      execCalls,
      0,
      "Presence-only summary mode should not shell out",
    );
  });
});

describe("audit build: skill-docs discoverability", () => {
  it("fails when skill-docs exists but an instruction file lacks the required routing", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      instructionContent: "# CLAUDE.md\n",
    });

    assert.equal(skillDocsCheck.skip, undefined);
    const result = skillDocsCheck.run(ctx);

    assertExists(result);
    assert.match(result.message, /CLAUDE\.md/);
    assert.match(result.message, /READ rule/);
    assert.match(result.message, /Router Table pointer/);
    assert.match(result.howToFix ?? "", /Before declaring any tool/);
  });

  it("fails when the path appears outside the READ rule and Router Table", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      instructionContent:
        "# CLAUDE.md\n\n## Ask First\n\nBoundary: .goat-flow/skill-docs/\n",
    });

    assert.equal(skillDocsCheck.skip, undefined);
    const result = skillDocsCheck.run(ctx);

    assertExists(result);
    assert.match(result.message, /READ rule/);
    assert.match(result.message, /Router Table pointer/);
  });

  it("gives a focused repair when a single agent lacks the web UI rule", () => {
    const result = skillDocsCheck.run(
      makeSkillDocsCtx({
        dirPresent: true,
        instructionFiles: { "AGENTS.md": compliantSkillDocsInstruction("") },
      }),
    );
    assertExists(result);
    assert.match(result.message, /AGENTS\.md \(web UI READ rule\)/);
    assert.ok(result.howToFix?.includes(webUiRoute));
    assert.doesNotMatch(
      result.howToFix,
      /Before declaring any tool|Router Table/,
    );
  });

  it("explains why a web UI rule with one extra comma fails", () => {
    const reworded = webUiRoute.replace("reviewing or", "reviewing, or");
    const result = skillDocsCheck.run(
      makeSkillDocsCtx({
        dirPresent: true,
        instructionContent: compliantSkillDocsInstruction(reworded),
      }),
    );
    assertExists(result);
    assert.match(result.message, /web UI READ rule/);
    assert.match(result.howToFix ?? "", /exact wording and punctuation/);
  });

  it("requires a general playbook route that the web UI path cannot satisfy", () => {
    /** Audit READ with a different destination in its tool-availability rule. */
    const auditWithRoute = (route: string) =>
      skillDocsCheck.run(
        makeSkillDocsCtx({
          dirPresent: true,
          instructionContent: compliantSkillDocsInstruction().replace(
            "read the matching playbook in .goat-flow/skill-docs/playbooks/ and ",
            route,
          ),
        }),
      );
    const missingRoute = auditWithRoute("");
    assertExists(missingRoute);
    assert.match(missingRoute.message, /CLAUDE\.md \(READ rule\)/);
    assert.equal(
      auditWithRoute("read .goat-flow/skill-docs/playbooks/README.md and "),
      null,
    );
  });

  it("names every affected file when all agents lack the web UI rule", () => {
    const missing = compliantSkillDocsInstruction("");
    const result = skillDocsCheck.run(
      makeSkillDocsCtx({
        dirPresent: true,
        instructionFiles: {
          "AGENTS.md": missing,
          "CLAUDE.md": missing,
          ".github/copilot-instructions.md": missing,
        },
      }),
    );
    assertExists(result);
    assert.match(result.message, /AGENTS\.md \(web UI READ rule\)/);
    assert.match(result.message, /CLAUDE\.md \(web UI READ rule\)/);
    assert.match(
      result.message,
      /copilot-instructions\.md \(web UI READ rule\)/,
    );
    assert.equal(result.howToFix?.split(webUiRoute).length, 2);
  });

  it("requires an affirmative web UI rule in READ, even with a valid peer", () => {
    const inverted = webUiRoute.replace(", read ", ", never read ");
    const result = skillDocsCheck.run(
      makeSkillDocsCtx({
        dirPresent: true,
        instructionFiles: {
          "AGENTS.md": compliantSkillDocsInstruction(),
          "CLAUDE.md": compliantSkillDocsInstruction(inverted) + webUiRoute,
        },
      }),
    );
    assertExists(result);
    assert.match(result.message, /CLAUDE\.md.*web UI/);
    assert.doesNotMatch(result.message, /AGENTS\.md/);
  });

  it("passes when present instruction files contain both READ rules and the Router Table pointer", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      instructionContent: compliantSkillDocsInstruction(),
    });

    assert.equal(skillDocsCheck.skip, undefined);
    assert.equal(skillDocsCheck.run(ctx), null);
  });

  it("accepts a wrapped web UI rule with a plain path in a compact READ step", () => {
    const wrapped = webUiRoute
      .replaceAll("`", "")
      .replace(", read ", ",\n  read ");
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      instructionContent: compliantSkillDocsInstruction(wrapped).replace(
        "### READ",
        "**READ**",
      ),
    });
    assert.equal(skillDocsCheck.run(ctx), null);
  });

  it("fails when the project has no shared reference/playbook pack", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: false,
      instructionContent: "# CLAUDE.md\n",
    });

    assert.equal(skillDocsCheck.skip, undefined);
    const result = skillDocsCheck.run(ctx);

    assertExists(result);
    assert.match(result.message, /Shared reference\/playbook pack/);
    assert.match(result.message, /\.goat-flow\/skill-docs\/README\.md/);
    assert.equal(result.evidence, ".goat-flow/skill-docs/README.md");
  });

  it("fails when the skill-docs directory has no README index", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      readmePresent: false,
      instructionContent: compliantSkillDocsInstruction(),
    });

    const result = skillDocsCheck.run(ctx);

    assertExists(result);
    assert.match(result.message, /Shared reference\/playbook pack/);
    assert.match(result.message, /README\.md/);
    assert.equal(result.evidence, ".goat-flow/skill-docs/README.md");
  });

  it("reports only present instruction files that dropped the pointer", () => {
    const ctx = makeSkillDocsCtx({
      dirPresent: true,
      instructionFiles: {
        "CLAUDE.md": compliantSkillDocsInstruction(),
        "AGENTS.md": "# AGENTS.md\n",
      },
    });

    const result = skillDocsCheck.run(ctx);

    assertExists(result);
    assert.doesNotMatch(result.message, /CLAUDE\.md/);
    assert.match(result.message, /AGENTS\.md/);
  });
});

// ---------------------------------------------------------------------------
// Skill references goat-flow does not ship
// ---------------------------------------------------------------------------
describe("audit build: unlisted skill references", () => {
  // This fixture writes team files and a hard link into an incomplete install. The deletion warning must come before advice to reinstall.
  it("warns about unlisted skill references under build and directs users to preview blocked paths", () => {
    const check = AGENT_CHECKS.find(
      (candidate) => candidate.id === "agent-skills",
    );
    assertExists(check);
    const projectPath = makeTempProject();
    const references = ".claude/skills/goat-review/references";
    writeFile(projectPath, `${references}/build/our-rules.md`, "# Keep\n");
    writeFile(
      projectPath,
      `${references}/folder.md/notes.txt`,
      "Not Markdown\n",
    );
    writeFile(projectPath, "team.md", "# Shared\n");
    linkSync(
      join(projectPath, "team.md"),
      join(projectPath, references, "linked.md"),
    );

    const result = check.run(
      makeCtx({
        agentFilter: "claude",
        projectPath,
        fs: createFS(projectPath),
      }),
    );

    assertExists(result);
    assert.match(
      result.message,
      /claude:goat-review:references\/build\/our-rules\.md/u,
    );
    assert.match(result.message, /references\/linked\.md/u);
    assert.doesNotMatch(result.message, /folder\.md|install deletes them/u);
    // Following the fix as written must not lose the file, so the move comes before the install command.
    assert.match(
      result.howToFix ?? "",
      /docs\/coding-standards\/.*install \. --agent <id> --dry-run.*block/su,
    );
  });

  // This fixture writes a file where a references folder belongs. Naming the folder alone left users guessing why it was refused.
  it("says what to look for when a references folder cannot be inspected", () => {
    const check = AGENT_CHECKS.find(
      (candidate) => candidate.id === "agent-skills",
    );
    assertExists(check);
    const projectPath = makeTempProject();
    const references = ".claude/skills/goat/references";
    writeFile(projectPath, references, "Not a folder\n");

    const result = check.run(
      makeCtx({
        agentFilter: "claude",
        projectPath,
        fs: createFS(projectPath),
      }),
    );

    assertExists(result);
    assert.ok(result.message.includes(references), result.message);
    assert.match(
      result.message,
      /link.*file in place of a folder.*permissions/u,
    );
  });
});

// ---------------------------------------------------------------------------
// Version skew direction
// ---------------------------------------------------------------------------
const configVersionCheck = SETUP_CHECKS.find(
  (check) => check.id === "config-version",
);
assertExists(configVersionCheck);

describe("audit build: version skew direction", () => {
  it("identifies the CLI as stale without prescribing a project downgrade", () => {
    const result = configVersionCheck.run(
      makeCtx({
        config: stubConfig({ version: FUTURE_GOAT_FLOW_VERSION }),
      }),
    );

    assertExists(result);
    assert.match(result.message, /newer than this CLI/u);
    assert.match(result.howToFix ?? "", /source checkout/u);
    assert.doesNotMatch(result.howToFix ?? "", /update-config-version/u);
  });

  it("skips template-relative agent checks when the target is newer", () => {
    const ctx = makeCtx({
      agentFilter: "codex",
      config: stubConfig({ version: FUTURE_GOAT_FLOW_VERSION }),
    });

    for (const id of ["agent-skills", "agent-guardrails"]) {
      const check = AGENT_CHECKS.find((candidate) => candidate.id === id);
      assertExists(check);
      assert.equal(check.skip?.(ctx), true, `${id} should be skipped`);
    }
  });
});

// ---------------------------------------------------------------------------
// Hook version currency
// ---------------------------------------------------------------------------
const hookVersionCheck = SETUP_CHECKS.find((c) => c.id === "hook-version");
assertExists(hookVersionCheck);

const CURRENT_HOOK_STAMP = `// goat-flow-hook-version: ${AUDIT_VERSION}\n`;
const REQUIRED_HOOKS = new Map([
  [".goat-flow/hooks/deny-dangerous.mjs", CURRENT_HOOK_STAMP],
  [".goat-flow/hooks/deny-git-mutations.mjs", CURRENT_HOOK_STAMP],
  [".goat-flow/hooks/policy-evaluation.mjs", CURRENT_HOOK_STAMP],
  [".goat-flow/hooks/post-turn-safety.mjs", CURRENT_HOOK_STAMP],
]);

/** Use an enabled Gruff hook for stamp checks. An older project may have no saved choice or installed copy. */
function hookVersionCtx(
  gruffHook: string | null,
  hookId = "gruff-code-quality",
) {
  return makeCtx({
    config: stubConfig({
      hooks: hookId ? { [hookId]: { enabled: true } } : {},
    }),
    fs: stubFS({
      readFile: (path) =>
        path === ".goat-flow/hooks/gruff-code-quality.mjs"
          ? gruffHook
          : (REQUIRED_HOOKS.get(path) ?? null),
    }),
  });
}

/** Build an audit context whose required hook content varies. */
function requiredHookVersionCtx(path: string, content: string | null) {
  return makeCtx({
    fs: stubFS({
      readFile: (candidate) =>
        candidate === path ? content : (REQUIRED_HOOKS.get(candidate) ?? null),
    }),
  });
}

describe("audit build: hook version currency", () => {
  for (const hookId of ["gruff-code-quality", "post-turn-safety"]) {
    it(`recommends Sync for ${hookId} only when it restores or updates the script`, () => {
      withTempRepo((root) => {
        const path = `.goat-flow/hooks/${hookId}.mjs`;
        const installed = join(root, path);
        const oldScript = "// goat-flow-hook-version: 1.20.0\n";
        writeFile(root, ".claude/settings.json", "{}\n");
        // Writes the fixture's config without running Sync so audit can inspect the previous release.
        const saveChoice = (enabled: boolean) =>
          writeFile(
            root,
            ".goat-flow/config.yaml",
            `hooks:\n  ${hookId}:\n    enabled: ${enabled}\n`,
          );
        saveChoice(false);
        syncHookStates(root);

        // Keep Sync's provider markers and replace only the verified script and its matching install record.
        const baseline = readManagedInstallStateFacade(root).state;
        assert.ok(baseline);
        const row = baseline.files.find((file) => file.path === path);
        assert.ok(row);
        writeFile(root, path, oldScript);
        Object.assign(
          row,
          createManagedInstallStateRow({
            path,
            expectedSha256: createHash("sha256")
              .update(oldScript)
              .digest("hex"),
            provenance: { kind: "verified-install", goatFlowVersion: "1.20.0" },
          }),
        );
        writeManagedInstallStateV2(root, baseline);

        // Both checks must recommend Sync for the expected repair and clear the finding afterwards.
        function checkRepair(expected: "content" | "missing" | null) {
          const fs = createFS(root);
          const warning = hookVersionCheck.run(
            makeCtx({ fs, config: loadConfig(root) }),
          );
          const drift = checkDrift({
            fs,
            projectPath: root,
            agentFilter: "claude",
          }).findings.find((finding) => finding.path === path);
          if (expected === null) {
            assert.equal(warning, null);
            assert.equal(drift, undefined);
            return;
          }
          assert.equal(warning?.evidence, path);
          assert.match(warning?.howToFix ?? "", /hooks sync/u);
          assert.equal(drift?.kind, expected);
          assert.match(drift?.message ?? "", /hooks sync/u);
        }

        syncHookStates(root);
        assert.equal(readFileSync(installed, "utf8"), oldScript);
        checkRepair(null);
        saveChoice(true);
        checkRepair("content");
        syncHookStates(root);
        checkRepair(null);

        saveChoice(false);
        rmSync(installed);
        checkRepair("missing");
        syncHookStates(root);
        checkRepair(null);
      });
    });
  }

  it("passes when the installed dispatcher carries the current stamp", () => {
    const ctx = hookVersionCtx(`// goat-flow-hook-version: ${AUDIT_VERSION}\n`);
    assert.equal(hookVersionCheck.run(ctx), null);
  });

  it("passes when the optional dispatcher is not installed", () => {
    assert.equal(hookVersionCheck.run(hookVersionCtx(null, "")), null);
  });

  it("ignores an older Gruff script by default and checks it when enabled under its legacy name", () => {
    const old = "// goat-flow-hook-version: 0.0.1\n";
    assert.equal(hookVersionCheck.run(hookVersionCtx(old, "")), null);
    assert.match(
      hookVersionCheck.run(hookVersionCtx(old, "gruff-on-change"))?.message ??
        "",
      /gruff-code-quality\.mjs/u,
    );
  });

  for (const alias of [
    "guard-destructive-shell",
    "guard-secret-paths",
    "guard-repository-writes",
  ]) {
    it(`honours ${alias} when checking a disabled guard's version`, () => {
      withTempRepo((root) => {
        const file = ".goat-flow/hooks/deny-dangerous.mjs";
        writeFile(root, file, "// goat-flow-hook-version: 0.0.1\n");
        for (const [path, stamp] of REQUIRED_HOOKS)
          if (path !== file) writeFile(root, path, stamp);
        writeFile(
          root,
          ".goat-flow/config.yaml",
          `hooks:\n  ${alias}: { enabled: false }\n  deny-git-mutations: { enabled: false }\n`,
        );
        const result = hookVersionCheck.run(
          makeCtx({ fs: createFS(root), config: loadConfig(root) }),
        );
        assert.equal(result, null);
      });
    });
  }

  it("checks shared policy code while either guard needs it", () => {
    const file = ".goat-flow/hooks/policy-evaluation.mjs";
    const ctx = requiredHookVersionCtx(
      file,
      "// goat-flow-hook-version: 0.0.1\n",
    );
    ctx.config.config.hooks["deny-dangerous"] = { enabled: false };
    assert.equal(hookVersionCheck.run(ctx)?.evidence, file);
    ctx.config.config.hooks["deny-git-mutations"] = { enabled: false };
    assert.equal(hookVersionCheck.run(ctx), null);
  });

  it("fails when the installed dispatcher stamp is behind the release", () => {
    const result = hookVersionCheck.run(
      hookVersionCtx("// goat-flow-hook-version: 0.0.1\n"),
    );
    assertExists(result);
    assert.match(
      result.message,
      /gruff-code-quality\.mjs is goat-flow-hook-version 0\.0\.1/,
    );
    assert.match(result.howToFix ?? "", /hooks sync/);
  });

  it("identifies a newer dispatcher without prescribing an older hooks sync", () => {
    const result = hookVersionCheck.run(
      hookVersionCtx(
        `// goat-flow-hook-version: ${FUTURE_GOAT_FLOW_VERSION}\n`,
      ),
    );

    assertExists(result);
    assert.match(result.message, /newer than this CLI/u);
    assert.match(result.howToFix ?? "", /source checkout/u);
    assert.match(result.howToFix ?? "", /do not run `hooks sync`/iu);
  });

  it("fails when the installed dispatcher has no version stamp", () => {
    const result = hookVersionCheck.run(hookVersionCtx("// (no stamp)\n"));
    assertExists(result);
    assert.match(result.message, /no goat-flow-hook-version stamp/);
  });

  it("fails when the mandatory deny-dangerous dispatcher stamp is behind the release", () => {
    const result = hookVersionCheck.run(
      requiredHookVersionCtx(
        ".goat-flow/hooks/deny-dangerous.mjs",
        "// goat-flow-hook-version: 0.0.1\n",
      ),
    );
    assertExists(result);
    assert.match(
      result.message,
      /deny-dangerous\.mjs is goat-flow-hook-version 0\.0\.1/,
    );
    assert.match(result.howToFix ?? "", /hooks sync/);
  });

  it("fails when the mandatory deny-dangerous dispatcher has no version stamp", () => {
    const result = hookVersionCheck.run(
      requiredHookVersionCtx(
        ".goat-flow/hooks/deny-dangerous.mjs",
        "// (no stamp)\n",
      ),
    );
    assertExists(result);
    assert.match(
      result.message,
      /deny-dangerous\.mjs has no goat-flow-hook-version stamp/,
    );
  });

  it("fails when a required Stop hook dispatcher is missing", () => {
    const result = hookVersionCheck.run(
      requiredHookVersionCtx(".goat-flow/hooks/post-turn-safety.mjs", null),
    );
    assertExists(result);
    assert.match(result.message, /post-turn-safety\.mjs is missing/u);
    assert.match(result.howToFix ?? "", /hooks sync/u);
  });

  for (const path of [
    ".goat-flow/hooks/deny-git-mutations.mjs",
    ".goat-flow/hooks/policy-evaluation.mjs",
  ]) {
    it(`fails when the required policy file ${path} is missing`, () => {
      const result = hookVersionCheck.run(requiredHookVersionCtx(path, null));
      assertExists(result);
      assert.ok(result.message.includes(`${path} is missing`));
      assert.match(result.howToFix ?? "", /hooks sync/u);
    });

    it(`fails when the required policy file ${path} is stale`, () => {
      const result = hookVersionCheck.run(
        requiredHookVersionCtx(path, "// goat-flow-hook-version: 0.0.1\n"),
      );
      assertExists(result);
      assert.ok(
        result.message.includes(`${path} is goat-flow-hook-version 0.0.1`),
      );
      assert.match(result.howToFix ?? "", /hooks sync/u);
    });
  }
});

// ---------------------------------------------------------------------------
// Build checks cover both scopes
// ---------------------------------------------------------------------------
describe("audit build: scope coverage", () => {
  it("build checks cover setup and agent scopes", () => {
    const scopes = new Set(BUILD_CHECKS.map((c) => c.scope));
    assert.ok(scopes.has("setup"), "Should have setup scope checks");
    assert.ok(scopes.has("agent"), "Should have agent scope checks");
  });
});
