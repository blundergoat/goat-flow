/**
 * Verifies the consumer journey from goat-flow installation to a saved quality report.
 *
 * - Use when setup, audit, harness, quality-prompt, or report-schema behavior changes.
 * - The public CLI runs from the controlling workspace but acts on a disposable consumer, so framework files are never mistaken for target evidence.
 * - Cleanup checks preserve a pre-existing user marker on both successful and failed scenarios.
 */
import { getQualityRubricId } from "../../src/cli/quality/rubric.js";
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { stripVTControlCharacters } from "node:util";

import { getAgentProfiles } from "../../src/cli/agents/registry.js";
import {
  STANDALONE_PLAYBOOK_FILES,
  WEB_UI_READ_RULE,
} from "../../src/cli/audit/skill-docs-contract.js";
import { getPackageVersion } from "../../src/cli/paths.js";
import type { QualityMode } from "../../src/cli/quality/schema-types.js";
import { KNOWN_AGENT_IDS } from "../../src/cli/types.js";
import { makeQualityScoreRationale } from "../fixtures/quality-score-rationale.js";

const CONTROLLING_WORKSPACE = resolve(import.meta.dirname, "..", "..");
const CLI_ENTRY_PATH = join(CONTROLLING_WORKSPACE, "src", "cli", "cli.ts");
const QUALITY_REPORT_IDENTIFIER = "2026-07-12-0101-codex-abc12";
const USER_OWNED_MARKER = "user-owned fixture content\n";
// Process and skills assess the goat-flow checkout itself and refuse a consumer folder, so only these two modes run here.
type ConsumerQualityMode = Extract<QualityMode, "agent-setup" | "harness">;
const CONSUMER_QUALITY_MODES: readonly ConsumerQualityMode[] = [
  "agent-setup",
  "harness",
];

/** Audit fields the consumer lifecycle needs to distinguish target, agent, harness, and drift results. */
interface ConsumerAuditResult {
  status: string;
  target: string;
  harness: boolean;
  scopes: {
    setup: { status: string };
    agent: { status: string };
    harness: { status: string };
  };
  drift: { status: string };
}

/** Quality payload returned by the public CLI; an empty prompt is never useful to the selected agent. */
interface ConsumerQualityPayload {
  prompt: string;
  auditStatus: string;
}

/**
 * Spawns one public CLI action from the controlling workspace against an explicit target.
 * Use this instead of importing internals so the test covers the entry point users execute.
 *
 * @param commandArguments - CLI words after `cli.ts`; empty means show the default help path
 * @returns completed process output; null status means the CLI was killed before it could answer
 */
function runPublicCli(
  commandArguments: readonly string[],
): SpawnSyncReturns<string> {
  // The fixed source entry keeps the controlling workspace separate from the target path in argv.
  return spawnSync(
    "node",
    ["--import", "tsx", CLI_ENTRY_PATH, ...commandArguments],
    {
      cwd: CONTROLLING_WORKSPACE,
      encoding: "utf-8",
      timeout: 30_000,
    },
  );
}

/**
 * Require one CLI action to finish successfully before its output is trusted as user evidence.
 * Use after setup, audit, prompt, and validation calls so failures show their real diagnostics.
 *
 * @param result - public CLI result; null status means no usable answer reached the user
 * @param userAction - non-empty action name shown when the assertion fails
 * @returns no value; an assertion error reports stderr or stdout when the action failed
 */
function assertCliSucceeded(
  result: SpawnSyncReturns<string>,
  userAction: string,
): void {
  assert.equal(
    result.status,
    0,
    `${userAction} failed:\n${result.stderr || result.stdout}`,
  );
}

/**
 * Parse one JSON CLI response after its process succeeds.
 * Use for audit and quality payloads; it throws when empty or malformed output cannot drive the UI.
 *
 * @param result - successful CLI result whose stdout must contain one JSON document
 * @returns parsed object; never null because malformed or empty output throws
 */
function parseCliJson<ResultShape>(
  result: SpawnSyncReturns<string>,
): ResultShape {
  return JSON.parse(result.stdout) as ResultShape;
}

/**
 * Write the project-owned outputs that the setup prompt normally asks a coding agent to author.
 * Use only in this external-agent-free fixture after the real installer and setup prompt have run.
 * It writes four selected-target documents and never changes the controlling workspace.
 *
 * @param consumerTargetPath - selected consumer receiving adapted docs; empty is never valid
 * @returns no value after the instruction, architecture, code map, and glossary are present
 */
function writeCompletedConsumerSetupFixture(consumerTargetPath: string): void {
  // This fixture represents a user who completed the setup prompt before running their first audit.
  writeFileSync(
    join(consumerTargetPath, "AGENTS.md"),
    `# AGENTS.md - v1.13.1 (2026-07-12)

Consumer lifecycle fixture for setup, audit, and quality command integration.

## Truth Order

User instructions > AGENTS.md > .goat-flow/architecture.md > skills.

## Autonomy Tiers

Always read and verify. Ask before protected changes. Never commit or push.

## Hard Rules

Keep the controlling goat-flow workspace separate from this selected target project.
Use target files for project evidence and controlling-workspace files only for framework behavior.

## Commit Messages

Follow docs/coding-standards/git-commit-message.md.

## Key Resources

Architecture, code map, glossary, skills, hooks, and learning-loop paths live under .goat-flow/.

## Essential Commands

Run goat-flow audit . --agent codex --harness --check-drift before trusting setup.

## Execution Loop: READ -> SCOPE -> ACT -> VERIFY

### READ

Read target evidence before making claims.
Before declaring any tool unavailable, read its playbook in \`.goat-flow/skill-docs/playbooks/\`
and run the documented Availability Check.
${WEB_UI_READ_RULE} Skip capture-only requests.

### SCOPE

Name the selected target and allowed files.

### ACT

Make only approved target changes.
Run \`goat-flow plans time start <milestone-file> --category product\` before editing.
Run \`goat-flow plans time stop <milestone-file>\` at human gates and with \`--finalize\` at exit.
Tick completed milestone tasks \`- [x]\` before starting the next task.

### VERIFY

Run the command that reproduces the user-visible behavior.

Hallucination red-flags:
1. Checks passed: quote a fresh literal result.
2. Completion: list files changed in this turn.
3. Fix verification: rerun the original reproduction.
4. Hedged claims: mark missing proof unverified.

Apply the Rationalisations to reject table in .goat-flow/skill-docs/skill-preamble.md.

## Definition of Done

Confirm focused checks, path integrity, working notes, and no unapproved boundary change.

## Artifact Routing

Route lessons and footguns to their matching .goat-flow/learning-loop/ directories.

## Router Table

| Resource | Path |
|---|---|
| Architecture | .goat-flow/architecture.md |
| Code map | .goat-flow/code-map.md |
| Security policy | .goat-flow/security-policy.md |
| Glossary | .goat-flow/glossary.md |
| Skills | .agents/skills/ |
| Skill playbooks (tools) | \`.goat-flow/skill-docs/playbooks/\` (README.md index) |
| Footguns | .goat-flow/learning-loop/footguns/ |
| Lessons | .goat-flow/learning-loop/lessons/ |
| Plans | .goat-flow/plans/ |
`,
  );
  writeFileSync(
    join(consumerTargetPath, ".goat-flow", "architecture.md"),
    `# Consumer Fixture Architecture

This selected consumer contains a Codex instruction file, installed goat-flow skills, hooks,
and local learning-loop storage. The controlling goat-flow workspace supplies the CLI and
templates; audit and quality commands read project evidence from this consumer target.
`,
  );
  writeFileSync(
    join(consumerTargetPath, ".goat-flow", "code-map.md"),
    `# Consumer Fixture Code Map

- Agent instructions: AGENTS.md
- Harness configuration: .goat-flow/config.yaml
- Optional security policy: .goat-flow/security-policy.md
- Installed skills: .agents/skills/
- Local quality history: .goat-flow/logs/quality/
`,
  );
  writeFileSync(
    join(consumerTargetPath, ".goat-flow", "glossary.md"),
    `# Consumer Fixture Glossary

- Controlling workspace: the goat-flow checkout that runs the CLI and owns framework templates.
- Selected target: this disposable consumer whose setup, audit, and quality evidence is assessed.
`,
  );
}

/**
 * Run a scenario in a disposable consumer that this helper writes and then removes, so content outside the selected target is preserved.
 * Use for success and failure paths so users never lose neighboring files during test cleanup.
 *
 * @param scenario - consumer action sequence; a rejection is rethrown after cleanup
 * @returns no value after the target and its temporary parent have been removed
 */
async function withTemporaryConsumerTarget(
  scenario: (consumerTargetPath: string) => Promise<void>,
): Promise<void> {
  const fixtureWorkspace = mkdtempSync(
    join(tmpdir(), "goat-flow-quality-lifecycle-"),
  );
  const userMarkerPath = join(fixtureWorkspace, "user-owned.txt");
  const consumerTargetPath = join(fixtureWorkspace, "selected-consumer");
  writeFileSync(userMarkerPath, USER_OWNED_MARKER);
  mkdirSync(consumerTargetPath);
  // The passing lifecycle needs Git's implicit post-turn scan root; non-Git installation has its own fixture.
  const gitInitialization = spawnSync("git", ["init", "--quiet"], {
    cwd: consumerTargetPath,
    encoding: "utf-8",
  });
  assert.equal(
    gitInitialization.status,
    0,
    gitInitialization.stderr || gitInitialization.stdout,
  );

  try {
    await scenario(consumerTargetPath);
  } finally {
    // The selected target is test-owned, so cleanup removes its installed files after either outcome.
    let hasRemovedConsumerTarget = false;
    let preservedUserMarker = "";
    try {
      rmSync(consumerTargetPath, { recursive: true, force: true });
      hasRemovedConsumerTarget = !existsSync(consumerTargetPath);
      preservedUserMarker = readFileSync(userMarkerPath, "utf-8");
    } finally {
      // The temporary parent is no longer needed after preservation evidence has been captured.
      rmSync(fixtureWorkspace, { recursive: true, force: true });
    }
    assert.equal(
      hasRemovedConsumerTarget,
      true,
      "temporary consumer target was not removed",
    );
    assert.equal(preservedUserMarker, USER_OWNED_MARKER);
  }
}

/**
 * Build the smallest current-shaped prior report needed to exercise prompt history and validation.
 * Use after setup to prove the selected consumer owns its local quality history. The report satisfies every
 * current-report rule, so `quality validate` returns its unqualified receipt rather than the legacy label.
 *
 * @param consumerTargetPath - installed target recorded in report history; empty is never valid
 * @returns schema-valid current report with no findings; an empty findings list means this fixture found no defects
 */
function consumerQualityReport(consumerTargetPath: string): object {
  return {
    report_kind: "goat-flow-quality-report",
    goat_flow_version: getPackageVersion(),
    agent: "codex",
    project_path: consumerTargetPath,
    run_date: "2026-07-12",
    audit_status: "pass",
    scope: "consumer",
    rubric_version: getQualityRubricId("agent-setup"),
    quality_mode: "agent-setup",
    prior_report_id: null,
    assessment_context: {
      project_revision: null,
      working_tree_state: "clean",
      grounding_status: "complete",
      unverified_probes: [],
      score_confidence: "high",
      workspace_snapshot: {
        start: `review-v1:sha256:${"a".repeat(64)}`,
        end: `review-v1:sha256:${"a".repeat(64)}`,
      },
    },
    scores: {
      setup: {
        total: 100,
        accuracy: 25,
        relevance: 25,
        completeness: 25,
        friction: 25,
      },
      system: {
        total: 100,
        usefulness: 25,
        signal_to_noise: 25,
        adaptability: 25,
        learnability: 25,
      },
    },
    score_rationale: makeQualityScoreRationale(),
    findings: [],
    refuted_candidates: [],
    improvements: [],
  };
}

/** Per-mode prompt patterns a Quality-page choice must still satisfy after switching mode. */
interface QualityModeExpectations {
  scopeContextByMode: Record<ConsumerQualityMode, RegExp>;
  agentContextByMode: Record<ConsumerQualityMode, RegExp>;
  priorContextByMode: Record<ConsumerQualityMode, RegExp>;
  priorIdentifierByMode: Record<ConsumerQualityMode, RegExp>;
  deltaContractByMode: Record<ConsumerQualityMode, RegExp>;
}

/**
 * Confirm both consumer Quality-page modes keep the same selected target, agent, and destination.
 * Use after a consumer install: a user switching mode on the Quality page must not silently
 * repoint the prompt at the controlling workspace or lose their prior-report context.
 *
 * @param consumerTargetPath - selected consumer project every mode must keep naming; the
 *   saved report has to land in this project's own .goat-flow/logs/quality/
 * @param expectations - per-mode patterns the rendered prompt must match
 */
function assertEveryQualityModeStaysScoped(
  consumerTargetPath: string,
  expectations: QualityModeExpectations,
): void {
  // Each Quality-page choice must retain the same selected target, agent, destination, and mode scope.
  for (const qualityMode of CONSUMER_QUALITY_MODES) {
    const qualityResult = runPublicCli([
      "quality",
      consumerTargetPath,
      "--agent",
      "codex",
      "--mode",
      qualityMode,
      "--format",
      "json",
    ]);
    assertCliSucceeded(qualityResult, `${qualityMode} quality prompt`);
    const qualityPayload = parseCliJson<ConsumerQualityPayload>(qualityResult);
    assert.equal(qualityPayload.auditStatus, "pass");
    assert.ok(
      qualityPayload.prompt.includes(consumerTargetPath),
      `${qualityMode}: quality prompt must name the exact target path`,
    );
    assert.match(
      qualityPayload.prompt,
      expectations.agentContextByMode[qualityMode],
    );
    assert.match(
      qualityPayload.prompt,
      expectations.scopeContextByMode[qualityMode],
    );
    // The saver command must name the consumer's own project so the report lands in that project's .goat-flow/logs/quality/.
    // Plain includes() keeps the check safe for Windows paths that a RegExp would read as escapes.
    assert.ok(
      qualityPayload.prompt.includes(
        `goat-flow quality save '${consumerTargetPath}' <<'JSON'`,
      ),
      `${qualityMode}: prompt does not persist to the consumer project`,
    );
    assert.match(
      qualityPayload.prompt,
      new RegExp(`"quality_mode": "${qualityMode}"`, "u"),
    );
    assert.match(
      qualityPayload.prompt,
      expectations.priorContextByMode[qualityMode],
    );
    assert.match(
      qualityPayload.prompt,
      expectations.priorIdentifierByMode[qualityMode],
    );
    assert.match(
      qualityPayload.prompt,
      expectations.deltaContractByMode[qualityMode],
    );
  }
}

describe("consumer setup to quality-report lifecycle", () => {
  it("reports an unconfigured target and offers fresh setup for each supported agent", async () => {
    await withTemporaryConsumerTarget(async (target) => {
      writeFileSync(
        join(target, "package.json"),
        '{"name":"fresh","scripts":{"start":"node ."}}',
      );
      const audit = runPublicCli(["audit", target, "--format", "text"]);
      assert.equal(audit.status, 1, audit.stderr || audit.stdout);
      const report = stripVTControlCharacters(audit.stdout);
      assert.ok(report.includes(`GOAT Flow Audit: ${target}`));
      assert.match(report, /GOAT Flow Setup:\s+FAIL/u);
      assert.match(report, /Missing: \.goat-flow\/architecture\.md/u);

      for (const agent of KNOWN_AGENT_IDS) {
        const setup = runPublicCli(["setup", target, "--agent", agent]);
        assertCliSucceeded(setup, `fresh ${agent} setup`);
        assert.ok(setup.stdout.includes(`install ${target} --agent ${agent}`));
        assert.ok(setup.stdout.includes(`workflow/setup/agents/${agent}.md`));
        assert.match(setup.stdout, /02-instruction-file\.md/u);
      }
      assert.equal(existsSync(join(target, ".goat-flow")), false);
    });
  });

  it("renders aggregate audit and harness results and scopes audit and existing setup to Claude", async () => {
    await withTemporaryConsumerTarget(async (target) => {
      for (const agent of KNOWN_AGENT_IDS) {
        const install = runPublicCli(["install", target, "--agent", agent]);
        assertCliSucceeded(install, `consumer ${agent} install`);
      }
      writeCompletedConsumerSetupFixture(target);
      const instructions = readFileSync(join(target, "AGENTS.md"), "utf8");
      // Codex and Antigravity share AGENTS.md. The other agents need their own instruction and skill paths.
      for (const profile of getAgentProfiles()) {
        if (profile.instructionFile === "AGENTS.md") continue;
        writeFileSync(
          join(target, profile.instructionFile),
          instructions
            .replaceAll("AGENTS.md", profile.instructionFile)
            .replaceAll(".agents/skills", profile.skillsDir)
            .replaceAll("--agent codex", `--agent ${profile.id}`),
        );
      }

      const audit = runPublicCli(["audit", target, "--format", "json"]);
      assertCliSucceeded(audit, "aggregate audit");
      const report = parseCliJson<{
        target: string;
        status: string;
        harness: boolean;
        hookCoverage: { selectedAgents: string[] };
      }>(audit);
      assert.equal(report.target, target);
      assert.equal(report.status, "pass");
      assert.equal(report.harness, false);
      assert.deepEqual(report.hookCoverage.selectedAgents, KNOWN_AGENT_IDS);

      const harness = runPublicCli([
        "audit",
        target,
        "--harness",
        "--format",
        "text",
      ]);
      assertCliSucceeded(harness, "aggregate harness audit");
      const summary = stripVTControlCharacters(harness.stdout);
      assert.match(summary, /AI Harness Completeness:\s+PASS/u);
      assert.match(summary, /Context\s+PASS/u);
      assert.match(summary, /Feedback Loop\s+PASS/u);

      const filtered = runPublicCli([
        "audit",
        target,
        "--agent",
        "claude",
        "--format",
        "text",
      ]);
      assertCliSucceeded(filtered, "Claude-only audit");
      assert.match(filtered.stdout, /\/claude:/u);
      assert.doesNotMatch(filtered.stdout, /\/(?:codex|antigravity|copilot):/u);

      const setup = runPublicCli(["setup", target, "--agent", "claude"]);
      assertCliSucceeded(setup, "existing Claude setup");
      assert.match(setup.stdout, /\*\*Installed:\*\*/u);
      assert.ok(
        setup.stdout.includes(`audit ${target} --agent claude --harness`),
      );
      assert.doesNotMatch(setup.stdout, /Step 1 - Install files/u);
    });
  });

  it("keeps setup, audit, prompts, and report history on the selected consumer", async () => {
    await withTemporaryConsumerTarget(async (consumerTargetPath) => {
      // A user runs install from goat-flow but chooses a different project as the setup target.
      const installResult = runPublicCli([
        "install",
        consumerTargetPath,
        "--agent",
        "codex",
      ]);
      assertCliSucceeded(installResult, "consumer install");
      // Every audited playbook must reach a fresh consumer with its canonical content.
      for (const installedPath of STANDALONE_PLAYBOOK_FILES) {
        const filename = basename(installedPath);
        assert.deepEqual(
          readFileSync(join(consumerTargetPath, installedPath)),
          readFileSync(
            join(CONTROLLING_WORKSPACE, "workflow/skills/playbooks", filename),
          ),
          `${filename} must reach a fresh consumer install`,
        );
      }

      for (const [installedPath, sourcePath] of [
        [
          ".agents/skills/goat-clarity/references/receipt-evidence.md",
          "workflow/skills/goat-clarity/references/receipt-evidence.md",
        ],
        // The four documents a consumer's agent follows to save a bug report from a fix plan.
        [
          ".agents/skills/goat-plan/SKILL.md",
          "workflow/skills/goat-plan/SKILL.md",
        ],
        [
          ".goat-flow/skill-docs/skill-preamble.md",
          "workflow/skills/reference/skill-preamble.md",
        ],
        [
          ".goat-flow/plans/README.md",
          "workflow/setup/reference/plans-readme.md",
        ],
        [
          ".goat-flow/skill-docs/playbooks/github-bug-issues.md",
          "workflow/skills/playbooks/github-bug-issues.md",
        ],
      ]) {
        assert.deepEqual(
          readFileSync(join(consumerTargetPath, installedPath)),
          readFileSync(join(CONTROLLING_WORKSPACE, sourcePath)),
          `${installedPath} must reach the consumer unchanged`,
        );
      }

      // Setup remains prompt-driven, so this verifies its target before the fixture supplies adapted outputs.
      const setupPromptResult = runPublicCli([
        "setup",
        consumerTargetPath,
        "--agent",
        "codex",
      ]);
      assertCliSucceeded(setupPromptResult, "consumer setup prompt");
      assert.ok(
        setupPromptResult.stdout.includes(consumerTargetPath),
        "consumer setup prompt must name the exact target path",
      );
      assert.match(setupPromptResult.stdout, /02-instruction-file\.md/u);
      writeCompletedConsumerSetupFixture(consumerTargetPath);

      // The follow-up audit must describe the selected consumer, not the controlling checkout.
      const auditResult = runPublicCli([
        "audit",
        consumerTargetPath,
        "--agent",
        "codex",
        "--harness",
        "--check-drift",
        "--format",
        "json",
      ]);
      assertCliSucceeded(auditResult, "consumer audit");
      const auditReport = parseCliJson<ConsumerAuditResult>(auditResult);
      assert.equal(auditReport.status, "pass");
      assert.equal(auditReport.target, consumerTargetPath);
      assert.equal(auditReport.harness, true);
      assert.equal(auditReport.scopes.setup.status, "pass");
      assert.equal(auditReport.scopes.agent.status, "pass");
      assert.equal(auditReport.scopes.harness.status, "pass");
      assert.equal(auditReport.drift.status, "pass");

      const qualityDirectory = join(
        consumerTargetPath,
        ".goat-flow",
        "logs",
        "quality",
      );
      const qualityReportPath = join(
        qualityDirectory,
        `${QUALITY_REPORT_IDENTIFIER}.json`,
      );
      writeFileSync(
        qualityReportPath,
        `${JSON.stringify(consumerQualityReport(consumerTargetPath), null, 2)}\n`,
      );

      // A current-shaped report validates without a legacy label, so it can enter the consumer's quality history.
      const validationResult = runPublicCli([
        "quality",
        "validate",
        qualityReportPath,
      ]);
      assertCliSucceeded(
        validationResult,
        "consumer quality report validation",
      );
      assert.ok(
        validationResult.stdout.includes(`OK ${qualityReportPath}`),
        "quality validation must confirm the exact report path",
      );
      const installedGitignore = readFileSync(
        join(consumerTargetPath, ".goat-flow", ".gitignore"),
        "utf-8",
      );
      assert.match(installedGitignore, /^\*\*\/logs\/quality\/\*\.json$/mu);

      const expectedScopeContextByMode: Record<ConsumerQualityMode, RegExp> = {
        "agent-setup": /"scope": "consumer"/u,
        harness:
          /Scope rule: selected target project harness, interpreted from the controlling workspace/u,
      };
      const expectedAgentContextByMode: Record<ConsumerQualityMode, RegExp> = {
        "agent-setup": /\*\*Agent:\*\* Codex/u,
        harness: /Selected quality target agent: codex/u,
      };
      const expectedPriorContextByMode: Record<ConsumerQualityMode, RegExp> = {
        "agent-setup": new RegExp(QUALITY_REPORT_IDENTIFIER, "u"),
        harness: /No prior same-agent harness quality report exists/u,
      };
      const expectedPriorIdentifierByMode: Record<ConsumerQualityMode, RegExp> =
        {
          "agent-setup": new RegExp(
            `"prior_report_id": "${QUALITY_REPORT_IDENTIFIER}"`,
            "u",
          ),
          harness: /"prior_report_id": null/u,
        };
      const expectedDeltaContractByMode: Record<ConsumerQualityMode, RegExp> = {
        "agent-setup": /"delta_tag": "new"/u,
        harness: /"delta_tag": null/u,
      };

      assertEveryQualityModeStaysScoped(consumerTargetPath, {
        scopeContextByMode: expectedScopeContextByMode,
        agentContextByMode: expectedAgentContextByMode,
        priorContextByMode: expectedPriorContextByMode,
        priorIdentifierByMode: expectedPriorIdentifierByMode,
        deltaContractByMode: expectedDeltaContractByMode,
      });
    });
  });

  it("keeps goat-review guidance portable in consumer installs", async () => {
    await withTemporaryConsumerTarget(async (consumerTargetPath) => {
      const installResult = runPublicCli([
        "install",
        consumerTargetPath,
        "--agent",
        "codex",
      ]);
      assertCliSucceeded(
        installResult,
        "consumer install for review portability",
      );

      const installedReviewDirectory = join(
        consumerTargetPath,
        ".agents",
        "skills",
        "goat-review",
      );
      const shippedReviewFiles = [
        join(installedReviewDirectory, "SKILL.md"),
        join(installedReviewDirectory, "references", "examples.md"),
        join(installedReviewDirectory, "references", "refuter-spec.md"),
        join(installedReviewDirectory, "references", "automated-review.md"),
        join(installedReviewDirectory, "references", "review-traps.md"),
      ];

      // A consumer install carries goat-flow's own incident evidence only as prose, never as a path it cannot resolve.
      const frameworkOnlyReference =
        /\.goat-flow\/learning-loop\/(?:footguns|lessons|patterns|decisions)\/|\.goat-flow\/plans\/|(?:^|[^\w/])src\/cli\/|(?:^|[^\w/])test\/(?:unit|contract|integration)\/|ADR-\d/mu;

      for (const shippedReviewFile of shippedReviewFiles) {
        assert.equal(
          existsSync(shippedReviewFile),
          true,
          `${shippedReviewFile} must reach a fresh consumer install`,
        );
        const shippedGuidance = readFileSync(shippedReviewFile, "utf8");
        assert.doesNotMatch(
          shippedGuidance,
          frameworkOnlyReference,
          `${shippedReviewFile} must not depend on a framework-only path a consumer never receives`,
        );
      }

      // The real incidents ship as self-contained traps, identified by title rather than by a dead file path.
      const installedTraps = readFileSync(
        join(installedReviewDirectory, "references", "review-traps.md"),
        "utf8",
      );
      for (const shippedTrapName of [
        "A finding that contradicts a passing test",
        "A passing test that never builds the suspected state",
        "A guard rewrite needs both builds run, not both sources read",
        "An addressed marker is not evidence the fix landed",
      ]) {
        assert.match(
          installedTraps,
          new RegExp(shippedTrapName, "u"),
          `${shippedTrapName} must ship to a consumer install`,
        );
      }

      // A first-time reviewer may have no matching tool, so the installed guide must offer it once without running untrusted copies.
      const installedExamples = readFileSync(
        join(installedReviewDirectory, "references", "examples.md"),
        "utf8",
      );
      for (const recoveryBoundary of [
        "npx --no --offline -- @blundergoat/goat-flow@<installed-skill-version> --version",
        "check where `goat-flow` and `npx` resolve",
        "Never run a copy that is inside the project or links into it",
        "offer once to download that exact version into the npm cache",
        "with `--yes` in place of `--no --offline`",
        "stop without a verdict and give them that download command to run before retrying",
        "Never download without consent, install globally or ask again",
      ]) {
        assert.ok(
          installedExamples.includes(recoveryBoundary),
          `the installed review guide lost its tool boundary: ${recoveryBoundary}`,
        );
      }

      // Target-project learning-loop discovery stays valid: the installer seeds those directories.
      for (const seededBucket of ["footguns", "lessons", "patterns"]) {
        assert.equal(
          existsSync(
            join(
              consumerTargetPath,
              ".goat-flow",
              "learning-loop",
              seededBucket,
            ),
          ),
          true,
          `${seededBucket} must exist so a consumer's own retrieval route resolves`,
        );
      }
    });
  });

  it("cleans the selected consumer after a failed lifecycle action", async () => {
    await assert.rejects(
      withTemporaryConsumerTarget(async (consumerTargetPath) => {
        writeFileSync(
          join(consumerTargetPath, "test-owned.txt"),
          "temporary\n",
        );
        throw new Error("deliberate lifecycle failure");
      }),
      /deliberate lifecycle failure/u,
    );
  });
});
