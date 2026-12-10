/**
 * Audit evidence inside generated quality prompts: the effective-hook chain, audit limits and failures, and the cache-miss note.
 * Each mode's audit, stats, Git and snapshot commands must name the project that mode owns.
 *
 * Audit-evidence cases go here so this file and `quality-report-contract.test.ts` both stay inside the 1000-substantive-line file budget.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { getPackageVersion } from "../../src/cli/paths.js";
import { composeQuality } from "../../src/cli/prompt/compose-quality.js";
import type { LearningLoopEntryFact } from "../../src/cli/types.js";
import { makeSharedFacts } from "../fixtures/projects/index.js";
import {
  renderDegradedNote,
  type QualityInput,
} from "../../src/cli/prompt/compose-quality-common.js";

const HOOK_REPAIR_COMMAND = "npx @blundergoat/goat-flow install .";
const HOOK_REPAIR_SUMMARY =
  "Hook script is installed but no agent registration invokes it.";

/**
 * Build one quality request for a mode under test.
 *
 * @param qualityMode - mode whose prompt is composed
 * @returns request carrying a fixed project path and run date so prompt text stays comparable between runs
 */
function makeInput(qualityMode: QualityInput["qualityMode"]): QualityInput {
  return {
    agent: "claude",
    projectPath: "/tmp/example-project",
    auditReport: null,
    auditUnavailableReason: "audit-failed",
    priorReport: null,
    qualityMode,
    runDate: "2026-07-03",
  };
}

/**
 * Build one agent's hook link.
 *
 * @param state - effective, advisory-only, or dangerous link state rendered in the prompt
 * @returns per-agent hook state carrying the effective label, repair summary, and repair command
 */
function makeHookAgentState(state: "effective" | "warning" | "danger") {
  const isEffective = state === "effective";
  const isDanger = state === "danger";
  return {
    supported: true,
    installed: isEffective || isDanger,
    isRegistered: isEffective || isDanger,
    isCurrentVersionInstalled: isEffective || isDanger,
    isTrusted: isEffective,
    registrationIssue: null,
    installationIssue: null,
    effectiveState: isEffective
      ? { status: "effective" as const, severity: "success" as const }
      : isDanger
        ? { status: "runtime-untrusted" as const, severity: "danger" as const }
        : { status: "not-registered" as const, severity: "warning" as const },
    effectiveStateLabel: isEffective
      ? "effective"
      : isDanger
        ? "runtime untrusted"
        : "not registered",
    evidenceIdentity: null,
    repairCommand: isEffective || isDanger ? null : HOOK_REPAIR_COMMAND,
    repairSummary: isEffective
      ? "Hook is registered and current."
      : isDanger
        ? "Managed hook runtime is untrusted."
        : HOOK_REPAIR_SUMMARY,
    scriptPath: ".goat-flow/hooks/deny-dangerous.sh",
    configPath: ".claude/settings.json",
  };
}

/**
 * Build a coverage chain whose one required surface is warning-only or dangerous for the selected agent.
 *
 * @param severity - row severity whose aggregate label and prompt rendering are under test
 * @returns non-green coverage naming a single required ineffective surface for claude while other agents stay healthy
 */
function makeIneffectiveHookCoverage(
  severity: "warning" | "danger" = "warning",
): NonNullable<QualityInput["auditReport"]>["hookCoverage"] {
  return {
    status: severity === "warning" ? "warning" : "fail",
    selectedAgents: ["claude"],
    summary: {
      selectedSurfaces: 1,
      requiredSurfaces: 1,
      requiredIneffective: 1,
      effective: 0,
      verifiedEarlier: 0,
      warning: severity === "warning" ? 1 : 0,
      danger: severity === "danger" ? 1 : 0,
      disabled: 0,
    },
    hooks: [
      {
        id: "deny-dangerous",
        name: "Deny dangerous commands",
        description: "Blocks destructive shell commands before they run.",
        defaultEnabled: true,
        requiresConfirmDialog: false,
        togglable: false,
        enabled: true,
        scanRoots: null,
        agents: {
          claude: makeHookAgentState(severity),
          codex: makeHookAgentState("effective"),
          antigravity: makeHookAgentState("effective"),
          copilot: makeHookAgentState("effective"),
        },
      },
    ],
  };
}

/**
 * Build an audit whose every scope passes, so hook severity cannot be mistaken for an ordinary scope failure.
 *
 * @param severity - required hook row severity attached to the otherwise passing audit
 * @returns passing audit report with a non-green hook chain attached
 */
function makePassingAuditWithHookGap(
  severity: "warning" | "danger" = "warning",
): NonNullable<QualityInput["auditReport"]> {
  const passingScope = {
    status: "pass" as const,
    checks: [],
    failures: [],
    summary: {},
  };
  return {
    command: "audit",
    status: "pass",
    target: "/tmp/example-project",
    harness: true,
    scopes: { setup: passingScope, agent: passingScope, harness: passingScope },
    concerns: null,
    enforcement: [],
    hookCoverage: makeIneffectiveHookCoverage(severity),
    drift: null,
    content: null,
    overall: { status: "pass" },
  };
}

/**
 * Assert one mode discloses the non-green chain without rewriting the audit's own verdict.
 *
 * @param qualityMode - mode whose composed prompt is inspected
 * @param auditReport - passing audit carrying an ineffective hook chain
 * @param aggregateLabel - aggregate coverage label the prompt must render
 * @param rowLabel - strongest required row label the prompt must retain
 */
function assertDisclosesIneffectiveHook(
  qualityMode: "agent-setup" | "harness",
  auditReport: NonNullable<QualityInput["auditReport"]>,
  aggregateLabel: "WARNING" | "FAIL",
  rowLabel: "WARNING" | "DANGER",
): void {
  const prompt = composeQuality({
    ...makeInput(qualityMode),
    auditReport,
  }).prompt;
  for (const expected of [
    "Effective Hook Coverage",
    `**: ${aggregateLabel}`,
    "1 required surface(s) ineffective",
    "deny-dangerous/claude",
    rowLabel,
  ]) {
    assert.ok(
      prompt.includes(expected),
      `${qualityMode}: prompt omits ${expected}`,
    );
  }
  if (aggregateLabel === "WARNING") {
    assert.ok(prompt.includes(HOOK_REPAIR_SUMMARY));
    assert.ok(prompt.includes(HOOK_REPAIR_COMMAND));
  }
  // Hook coverage is advisory to the audit verdict, so disclosing it must not rewrite the top-level status.
  assert.ok(
    prompt.includes("**Overall: PASS**") || prompt.includes("**Audit: PASS**"),
    `${qualityMode}: disclosing hook coverage changed the top-level audit status`,
  );
}

/**
 * Assert one focused mode grounds its commands in the project it owns rather than the runner's working directory.
 *
 * @param qualityMode - focused mode whose grounding commands are inspected
 * @param owningPath - project this request owns; callers resolve mode ownership before composing
 * @param selectedPath - separately selected target, which never displaces the owning root
 */
function assertGroundsInOwningProject(
  qualityMode: "process" | "harness",
  owningPath: string,
  selectedPath: string,
): void {
  const prompt = composeQuality({
    ...makeInput(qualityMode),
    projectPath: owningPath,
    selectedProjectPath: selectedPath,
  }).prompt;
  assert.ok(
    prompt.includes(`audit '${owningPath}' --agent claude --harness`),
    `${qualityMode}: grounding audit does not name the owning project`,
  );
  assert.ok(
    prompt.includes(`stats '${owningPath}' --check`),
    `${qualityMode}: grounding stats does not name the owning project`,
  );
  if (qualityMode === "process")
    assert.ok(
      prompt.includes(`audit '${owningPath}' --check-content --format json`),
    );
  // A bare dot leaves the audited root to whatever directory the runner happens to start in.
  assert.equal(
    prompt.includes("cli.ts audit . "),
    false,
    `${qualityMode}: grounding audit still uses an ambiguous '.' root`,
  );
  assert.equal(
    prompt.includes("cli.ts stats . --check"),
    false,
    `${qualityMode}: grounding stats still uses an ambiguous '.' root`,
  );
}

const PROJECT_VALIDATION_LIMIT =
  "This audit inspected verification guidance and hook configuration; it did not execute project build, test, lint, typecheck, or format commands.";
const RECOVERY_RESUMABILITY_LIMIT =
  "Recovery storage is available, but this audit did not validate the current objective, completed work, last verification, next action, or end-to-end resumability.";
const RED_FLAGS_METRIC_LIMIT =
  "Instruction-file evidence-before-claims red-flags coverage is metric-only; gaps lower the Verification score but do not fail audit status.";
const FAST_CACHE_AUDIT_PLACEHOLDER =
  'The pre-filled `audit_status: "unavailable"` is a placeholder superseded by any live audit completed during this assessment.';
const QUALITY_MODES = ["agent-setup", "process", "harness", "skills"] as const;
const FOCUSED_QUALITY_MODES = ["process", "harness", "skills"] as const;

const DRIFT_EVIDENCE = [
  ".agents/skills/goat/SKILL.md",
  "installed dispatcher differs",
  "README.md:8 [removed-command-scan]",
  "documentation teaches a removed command",
] as const;

/**
 * Assert a focused prompt and its summary preserve every observed audit failure.
 * Use when a user launches from failed drift or content evidence so neither visible representation hides the problem.
 */
function assertCarriesAuditEvidence(
  surface: string,
  payload: ReturnType<typeof composeQuality>,
): void {
  // Every observed failure must reach both the readable prompt and the compact audit summary the UI can display.
  for (const evidence of DRIFT_EVIDENCE) {
    assert.ok(
      payload.prompt.includes(evidence),
      `${surface}: prompt omitted ${evidence}`,
    );
    assert.ok(
      payload.auditSummary.includes(evidence),
      `${surface}: auditSummary omitted ${evidence}`,
    );
  }
}

/**
 * Build one passing audit concern so tests can vary only the evidence limits users need to see.
 *
 * @param limits - evidence limits disclosed for this concern; empty means the run hid no unverified behaviour
 * @returns a passing concern carrying the supplied limits
 */
function makePassingAuditConcern(limits: string[] = []) {
  return {
    status: "pass" as const,
    score: 100,
    findings: [],
    limits,
    recommendations: [],
    howToFix: [],
    integrityPass: 1,
    integrityFail: 0,
    advisoryPass: 0,
    advisoryFail: 0,
    advisoryAcknowledged: 0,
    metrics: 0,
  };
}

/**
 * Build the passing audit a user sees when structural scores still carry explicit evidence limits.
 *
 * @returns a passing report whose concerns disclose the verification, red-flags, and recovery limits
 */
function makeLimitedAuditReport(): NonNullable<QualityInput["auditReport"]> {
  const emptyScope = {
    status: "pass" as const,
    checks: [],
    failures: [],
    summary: {},
  };
  return {
    command: "audit",
    status: "pass",
    target: "/tmp/example-project",
    harness: true,
    scopes: { setup: emptyScope, agent: emptyScope, harness: emptyScope },
    concerns: {
      context: makePassingAuditConcern(),
      constraints: makePassingAuditConcern(),
      verification: makePassingAuditConcern([
        PROJECT_VALIDATION_LIMIT,
        RED_FLAGS_METRIC_LIMIT,
      ]),
      recovery: makePassingAuditConcern([RECOVERY_RESUMABILITY_LIMIT]),
      feedback_loop: makePassingAuditConcern(),
    },
    enforcement: [],
    hookCoverage: {
      status: "pass",
      selectedAgents: [],
      summary: {
        selectedSurfaces: 0,
        requiredSurfaces: 0,
        requiredIneffective: 0,
        effective: 0,
        verifiedEarlier: 0,
        warning: 0,
        danger: 0,
        disabled: 0,
      },
      hooks: [],
    },
    drift: null,
    content: null,
    overall: { status: "pass" },
  };
}

/**
 * Build one active footgun whose words overlap the fixture's unregistered deny-dangerous hook.
 *
 * @param title - footgun heading the prompt shows when the entry is selected
 * @param excerpt - entry body whose words decide whether the audit's hook signals match it
 * @param order - position in the learning loop, used to keep ties deterministic
 * @returns a learning-loop fact that a bounded quality prompt may select
 */
function makeHookFootgunFact(
  title: string,
  excerpt: string,
  order: number,
): LearningLoopEntryFact {
  return {
    sourcePath: `.goat-flow/learning-loop/footguns/hooks-${order}.md`,
    kind: "footgun",
    title,
    heading: `## Footgun: ${title}`,
    status: "active",
    created: "2026-05-01",
    updated: null,
    resolved: null,
    hasDecisionChangedGuidance: true,
    triggerPhase: null,
    caughtAt: null,
    incidentCount: null,
    latestOccurrence: null,
    excerpt,
    staleRefs: [],
    invalidLineRefs: [],
    hasValidAnchor: true,
    bucketSizeBytes: 1_000,
    order,
  };
}

describe("quality report contract: audit evidence", () => {
  it("treats a routed original as a valid outcome of setup", () => {
    const { prompt } = composeQuality(makeInput("agent-setup"));
    assert.match(
      prompt,
      /canonical `\.goat-flow\/` counterpart, did setup merge its content there and keep the original linked from the router table unless the user approved its removal/u,
    );
    assert.doesNotMatch(prompt, /Did setup create duplicate surfaces/u);
  });

  it("surfaces a warning-only effective-hook chain under a passing audit", () => {
    const auditReport = makePassingAuditWithHookGap("warning");
    assertDisclosesIneffectiveHook(
      "agent-setup",
      auditReport,
      "WARNING",
      "WARNING",
    );
    assertDisclosesIneffectiveHook(
      "harness",
      auditReport,
      "WARNING",
      "WARNING",
    );
  });

  it("surfaces a dangerous effective-hook chain under a passing audit", () => {
    const auditReport = makePassingAuditWithHookGap("danger");
    assertDisclosesIneffectiveHook(
      "agent-setup",
      auditReport,
      "FAIL",
      "DANGER",
    );
    assertDisclosesIneffectiveHook("harness", auditReport, "FAIL", "DANGER");
  });

  // A required hook that is not effective is the target's concrete problem, so its incidents must rank ahead of unrelated history.
  it("targets learnings from a required hook surface that is not effective", () => {
    const sharedFacts = makeSharedFacts();
    const matchingTitle = "Sync left the deny hook unregistered";
    const unrelatedTitle = "Dashboard terminal prompts can be dropped";
    sharedFacts.learningLoopEntries = [
      makeHookFootgunFact(unrelatedTitle, "Browser attachment races.", 1),
      makeHookFootgunFact(
        matchingTitle,
        "deny-dangerous was not registered for claude after sync.",
        2,
      ),
    ];
    const prompt = composeQuality({
      ...makeInput("harness"),
      auditReport: makePassingAuditWithHookGap("warning"),
      sharedFacts,
    }).prompt;

    assert.ok(prompt.indexOf(matchingTitle) < prompt.indexOf(unrelatedTitle));
    assert.match(prompt, /task_matches="1" task_zero_hit="false"/u);
    assert.match(prompt, /task match: deny, dangerous, claude, registered/u);

    // A fully effective chain names no problem, so selection keeps its original ranking.
    const effectiveAudit = makePassingAuditWithHookGap("warning");
    const effectiveHook = effectiveAudit.hookCoverage.hooks[0];
    assert.ok(effectiveHook);
    effectiveHook.agents.claude = makeHookAgentState("effective");
    const effectivePrompt = composeQuality({
      ...makeInput("harness"),
      auditReport: effectiveAudit,
      sharedFacts,
    }).prompt;
    assert.doesNotMatch(effectivePrompt, /task match:/u);
  });

  // A newer project's hooks are not judged by an older CLI, so the assessor must see why instead of a zero-count warning.
  it("states why hook coverage was skipped", () => {
    const reason =
      "the project's goat-flow 999.0.0 is newer than this CLI, whose hook registry cannot judge the installed hooks";
    const auditReport = {
      ...makePassingAuditWithHookGap("warning"),
      hookCoverage: {
        ...makeIneffectiveHookCoverage("warning"),
        selectedAgents: [],
        hooks: [],
        skipped: reason,
      },
    };
    const prompt = composeQuality({
      ...makeInput("harness"),
      auditReport,
    }).prompt;
    assert.ok(
      prompt.includes(`- **Effective Hook Coverage**: SKIP (${reason})`),
    );
    assert.doesNotMatch(prompt, /required surface\(s\) ineffective/u);
  });

  it("names the agents a coverage result covers", () => {
    // A one-agent audit and an all-agent audit render the same sentence, so the row must say which scope produced it.
    const narrowed = makePassingAuditWithHookGap();
    const narrowedPrompt = composeQuality({
      ...makeInput("process"),
      auditReport: narrowed,
    }).prompt;
    assert.ok(
      narrowedPrompt.includes("agents covered: claude"),
      "a claude-scoped coverage row does not name the agent it covers",
    );

    // A passing chain is the dangerous case: it reads as clean coverage for every shipped agent unless the scope is stated.
    const wideOpen = makePassingAuditWithHookGap();
    wideOpen.hookCoverage = {
      status: "pass",
      selectedAgents: ["claude", "codex", "antigravity", "copilot"],
      summary: {
        selectedSurfaces: 4,
        requiredSurfaces: 4,
        requiredIneffective: 0,
        effective: 4,
        verifiedEarlier: 0,
        warning: 0,
        danger: 0,
        disabled: 0,
      },
      hooks: [],
    };
    const widePrompt = composeQuality({
      ...makeInput("process"),
      auditReport: wideOpen,
    }).prompt;
    assert.ok(
      widePrompt.includes(
        "agents covered: claude, codex, antigravity, copilot",
      ),
      "an unscoped coverage row does not name the agents it covers",
    );

    // Selecting no agent surface is a real audit shape and must not read as covered.
    const none = makePassingAuditWithHookGap();
    none.hookCoverage = {
      status: "pass",
      selectedAgents: [],
      summary: {
        selectedSurfaces: 0,
        requiredSurfaces: 0,
        requiredIneffective: 0,
        effective: 0,
        verifiedEarlier: 0,
        warning: 0,
        danger: 0,
        disabled: 0,
      },
      hooks: [],
    };
    const nonePrompt = composeQuality({
      ...makeInput("process"),
      auditReport: none,
    }).prompt;
    assert.ok(
      nonePrompt.includes("no agent surface selected"),
      "a coverage row covering nothing does not say so",
    );
  });

  // The quality prompt carries the audit headline, so earlier-build proof must read there as it does in audit output.
  it("says how many hook surfaces rest on earlier-build proof", () => {
    const proven = makePassingAuditWithHookGap();
    proven.hookCoverage = {
      status: "pass",
      selectedAgents: ["claude"],
      summary: {
        selectedSurfaces: 2,
        requiredSurfaces: 2,
        requiredIneffective: 0,
        effective: 0,
        verifiedEarlier: 2,
        warning: 0,
        danger: 0,
        disabled: 0,
      },
      hooks: [],
    };
    const provenPrompt = composeQuality({
      ...makeInput("process"),
      auditReport: proven,
    }).prompt;
    assert.ok(
      provenPrompt.includes(
        "PASS (0 required surface(s) ineffective; 2 verified on an earlier build; offline status only; agents covered: claude)",
      ),
      "the coverage row does not say how many surfaces rest on earlier-build proof",
    );

    // A report saved before the count existed has no such field and keeps the headline it was saved with.
    const saved = makePassingAuditWithHookGap();
    const savedSummary: Record<string, number> = {
      ...proven.hookCoverage.summary,
    };
    delete savedSummary.verifiedEarlier;
    saved.hookCoverage = {
      ...proven.hookCoverage,
      summary: savedSummary as typeof proven.hookCoverage.summary,
    };
    const savedPrompt = composeQuality({
      ...makeInput("process"),
      auditReport: saved,
    }).prompt;
    assert.ok(
      savedPrompt.includes(
        "PASS (0 required surface(s) ineffective; offline status only; agents covered: claude)",
      ),
      "a report without the count does not keep its earlier headline",
    );
  });

  const controllerPath = "/tmp/controller workspace";
  const targetPath = "/tmp/selected project";

  it("prints a one-line Bash command for the assessed project's snapshot fingerprint", () => {
    const { prompt } = composeQuality({
      ...makeInput("harness"),
      projectPath: targetPath,
    });
    assert.ok(
      prompt.includes(
        `\`goat-flow review snapshot --project '${targetPath}' --expected-version ${getPackageVersion()} --fingerprint-only <<< '{"schema":"goat-review-request/v1","source":{"kind":"area","roots":["."],"sample":null}}'\``,
      ),
    );
  });

  it("quotes the owning project in every focused audit and stats command", () => {
    // Callers resolve mode ownership before the request, so `projectPath` is already the project whose evidence this mode owns.
    assertGroundsInOwningProject("process", controllerPath, targetPath);
    assertGroundsInOwningProject("harness", targetPath, targetPath);
  });

  for (const [mode, projectPath] of [
    ["process", controllerPath],
    ["harness", targetPath],
  ] as const) {
    it(`runs Git status against the assessed checkout in ${mode} mode`, () => {
      const { prompt } = composeQuality({
        ...makeInput(mode),
        projectPath,
        selectedProjectPath: targetPath,
      });
      assert.ok(
        prompt.includes(
          `git -C '${projectPath}' status --short --untracked-files=all`,
        ),
      );
    });
  }

  for (const mode of QUALITY_MODES) {
    it(`names the project and agent in the ${mode} cache-miss audit command`, () => {
      const projectPath =
        mode === "process" || mode === "skills" ? controllerPath : targetPath;
      const { prompt } = composeQuality({
        ...makeInput(mode),
        projectPath,
        selectedProjectPath: targetPath,
        agent: "codex",
        auditUnavailableReason: "fast-cache-only",
      });
      const note = prompt
        .split("\n")
        .find((line) => line.includes("for live audit status."));
      assert.ok(
        note?.includes(`audit '${projectPath}' --harness --agent codex\``),
      );
    });
  }

  it("quotes a project containing an apostrophe and omits an unknown agent", () => {
    const note = renderDegradedNote("fast-cache-only", "/tmp/owner's project");
    assert.ok(note.includes("audit '/tmp/owner'\\''s project' --harness`"));
    assert.doesNotMatch(note, /--agent/u);
  });

  it("keeps the selected target out of skills grounding commands", () => {
    // Skills reviews read shared workflow definitions, so the selected target is never their command root.
    const skillsPrompt = composeQuality({
      ...makeInput("skills"),
      projectPath: controllerPath,
      selectedProjectPath: targetPath,
    }).prompt;
    assert.equal(
      skillsPrompt.includes(`audit ${targetPath}`),
      false,
      "skills: selected target became an audit root",
    );
    assert.equal(
      skillsPrompt.includes(`stats ${targetPath}`),
      false,
      "skills: selected target became a stats root",
    );
  });
  for (const mode of ["agent-setup", "harness"] as const) {
    it(`requires a reason to suspect a claim before listing a passing check in ${mode}`, () => {
      const { prompt } = composeQuality(makeInput(mode));
      const section = prompt
        .split("### Refuted Candidates\n")[1]
        ?.split("\n\n")[0];
      assert.ok(
        section?.includes(
          "Use a passing check as evidence only when it rules out a claim you already had reason to suspect.",
        ),
      );
    });
  }

  // A user choosing any Quality mode must receive the same deterministic evidence boundaries.
  for (const qualityMode of QUALITY_MODES) {
    it(`embeds live Verification and Recovery limits in ${qualityMode} prompt and summary`, () => {
      const auditReport = makeLimitedAuditReport();
      const payload = composeQuality({
        ...makeInput(qualityMode),
        auditReport,
      });
      assert.ok(
        payload.prompt.includes(PROJECT_VALIDATION_LIMIT),
        `${qualityMode}: prompt omitted Verification limit`,
      );
      assert.ok(
        payload.prompt.includes(RECOVERY_RESUMABILITY_LIMIT),
        `${qualityMode}: prompt omitted Recovery limit`,
      );
      assert.ok(
        payload.prompt.includes(RED_FLAGS_METRIC_LIMIT),
        `${qualityMode}: prompt omitted red-flags metric limit`,
      );
      assert.ok(
        payload.auditSummary.includes(PROJECT_VALIDATION_LIMIT),
        `${qualityMode}: auditSummary omitted Verification limit`,
      );
      assert.ok(
        payload.auditSummary.includes(RECOVERY_RESUMABILITY_LIMIT),
        `${qualityMode}: auditSummary omitted Recovery limit`,
      );
      assert.ok(
        payload.auditSummary.includes(RED_FLAGS_METRIC_LIMIT),
        `${qualityMode}: auditSummary omitted red-flags metric limit`,
      );
    });
  }

  // A fast dashboard launch without cached evidence must disclose the gap instead of inventing limits.
  for (const qualityMode of FOCUSED_QUALITY_MODES) {
    it(`keeps the ${qualityMode} cache-miss contract when no audit report is available`, () => {
      const payload = composeQuality({
        ...makeInput(qualityMode),
        auditUnavailableReason: "fast-cache-only",
      });
      assert.match(
        payload.prompt,
        /Audit: NOT LOADED \(FAST CACHE-ONLY MODE\)/,
      );
      assert.match(payload.auditSummary, /fast cache-only mode/);
      assert.match(
        payload.prompt,
        /Audit data not loaded \(fast cache-only mode/u,
      );
      assert.ok(
        payload.prompt.includes(FAST_CACHE_AUDIT_PLACEHOLDER),
        `${qualityMode}: missing fast-cache audit placeholder precedence`,
      );
      assert.equal(payload.prompt.includes(PROJECT_VALIDATION_LIMIT), false);
      assert.equal(payload.prompt.includes(RECOVERY_RESUMABILITY_LIMIT), false);
    });
  }

  // Every focused mode must preserve drift and content failures in both prompt and summary views.
  for (const qualityMode of FOCUSED_QUALITY_MODES) {
    it(`embeds drift and content failures in ${qualityMode} prompts and summaries`, () => {
      const auditReport = makeLimitedAuditReport();
      auditReport.status = "fail";
      auditReport.overall.status = "fail";
      auditReport.drift = {
        status: "fail",
        checked: 12,
        findings: [
          {
            kind: "content",
            path: ".agents/skills/goat/SKILL.md",
            message: "installed dispatcher differs from its workflow source",
          },
        ],
      };
      auditReport.content = {
        status: "fail",
        warnings: 1,
        infos: 0,
        filesScanned: 4,
        findings: [
          {
            severity: "warning",
            rule: "removed-command-scan",
            path: "README.md",
            line: 8,
            message: "documentation teaches a removed command",
          },
        ],
      };
      const payload = composeQuality({
        ...makeInput(qualityMode),
        auditReport,
      });
      assertCarriesAuditEvidence(qualityMode, payload);
    });
  }
});
