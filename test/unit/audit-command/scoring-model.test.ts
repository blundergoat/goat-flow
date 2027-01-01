/**
 * Audit scoring model: how acknowledged vs unacknowledged failures affect the operator-facing audit result.
 * It protects concern scores, machine-readable evidence limits, and structured check details consumed by the
 * CLI and dashboard. Renderer checks keep the same evidence usable in JSON without changing legacy output.
 */
import {
  INSTRUCTION_FILES,
  PROFILES,
  RATIONALISATIONS_PREAMBLE,
  assert,
  assertExists,
  completeInstruction,
  computeHarness,
  describe,
  getRepoAudit,
  it,
  makeCtx,
  makeReportWithDetails,
  parseCLIArgs,
  renderAuditJson,
  renderAuditMarkdown,
  renderAuditSarif,
  renderAuditText,
  stubAgentFacts,
  stubConfig,
  stubFS,
} from "./helpers.js";
import type { AgentFacts } from "../../src.js";

const FULL_CONCERN_SCORE = 100;
const MASKED_VALIDATION_SCORE = 75;

/**
 * Confirm every concern heading appears in the rendered audit before slicing by offset.
 * Use ahead of any section comparison: a heading the renderer dropped would otherwise slice
 * an empty range and let the real assertions pass on nothing.
 *
 * @param headingOffsets - label to found-at offset; -1 means that heading never rendered,
 *   which is the case that would silently hollow out the checks that follow
 */
function assertConcernHeadingsRendered(
  headingOffsets: Record<string, number>,
): void {
  // Named per heading so a failure says which one vanished, not just which offset.
  for (const [headingLabel, offset] of Object.entries(headingOffsets)) {
    assert.ok(offset >= 0, `missing concern heading in audit: ${headingLabel}`);
  }
}

/**
 * Confirm each evidence limit renders inside its own concern block in both formats.
 * Use to prove a user reading one concern sees its limits there, rather than the limit
 * merely existing somewhere else in the report.
 *
 * @param evidenceLimits - limits the concern reported; empty means the concern had none
 *   and the check passes vacuously, which the caller's fixture avoids
 * @param terminalSection - terminal output sliced to this concern
 * @param markdownSection - Markdown output sliced to this concern
 * @param concernLabel - concern name reported on failure
 */
function assertLimitsRenderInsideConcern(
  evidenceLimits: readonly string[],
  terminalSection: string,
  markdownSection: string,
  concernLabel: string,
): void {
  // Each format keeps a limit inside its owning concern rather than merely somewhere in the report.
  for (const evidenceLimit of evidenceLimits) {
    assert.ok(
      terminalSection.includes(`Limit: ${evidenceLimit}`),
      `${concernLabel} terminal output must carry limit: ${evidenceLimit}`,
    );
    assert.ok(
      markdownSection.includes(`*Limit:* ${evidenceLimit}`),
      `${concernLabel} Markdown output must carry limit: ${evidenceLimit}`,
    );
  }
}

describe("Audit scoring model", () => {
  it("acknowledge silences exactly the listed id, not other advisories", () => {
    // Craft a scenario where two advisory checks fail and acknowledge only one.
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      config: stubConfig({
        harness: { acknowledge: ["deny-blocks-pipe-to-shell"] },
        instruction_file_line_target: 40,
        instruction_file_line_limit: 45,
      }),
      agents: [stubAgentFacts({ hooks })],
    });
    const { concerns } = computeHarness(ctx);
    // constraints fail is acknowledged → pass. instruction-line-count (advisory
    // under context) will also fail because the stub instruction file is 50
    // lines vs a 45-line limit - NOT acknowledged → context.status fail.
    assert.equal(concerns.constraints.status, "pass");
    assert.equal(concerns.constraints.advisoryAcknowledged, 1);
    assert.equal(concerns.context.status, "fail");
    assert.ok(concerns.context.advisoryFail >= 1);
  });
});

describe("Audit scoring model", () => {
  it("acknowledged advisory does not add to scope.failures", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      config: stubConfig({
        harness: { acknowledge: ["deny-blocks-pipe-to-shell"] },
      }),
      agents: [stubAgentFacts({ hooks })],
    });
    const { scope } = computeHarness(ctx);
    assert.ok(
      !scope.failures.some((f) =>
        f.check.toLowerCase().includes("pipe-to-shell"),
      ),
      `Acknowledged advisory should not appear in scope.failures: ${JSON.stringify(scope.failures)}`,
    );
  });
});

describe("Audit scoring model", () => {
  it("acknowledged advisory fail does NOT flip the owning concern's status", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      config: stubConfig({
        harness: { acknowledge: ["deny-blocks-pipe-to-shell"] },
      }),
      agents: [stubAgentFacts({ hooks })],
    });
    const { concerns } = computeHarness(ctx);
    assert.equal(concerns.constraints.status, "pass");
    assert.equal(concerns.constraints.advisoryFail, 0);
    assert.equal(concerns.constraints.advisoryAcknowledged, 1);
  });
});

describe("Audit scoring model", () => {
  it("advisory failure emits WHY-not-integrity evidence with the check id", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({ agents: [stubAgentFacts({ hooks })] });
    const { scope } = computeHarness(ctx);
    const advisory = scope.checks.find(
      (c) => c.id === "deny-blocks-pipe-to-shell",
    )!;
    assertExists(
      advisory.failure,
      "advisory failure should have a failure obj",
    );
    assert.ok(
      advisory.failure.evidence?.includes("Advisory"),
      `evidence should explain advisory framing: ${advisory.failure.evidence}`,
    );
    assert.ok(
      advisory.failure.evidence?.includes("deny-blocks-pipe-to-shell"),
      `evidence should reference the check id: ${advisory.failure.evidence}`,
    );
  });
});

describe("Audit scoring model", () => {
  it("keeps the stale settings-rule advisory score-only without acknowledgement", () => {
    const baseAgent = stubAgentFacts();
    const ctx = makeCtx({
      agents: [
        stubAgentFacts({
          settings: {
            ...baseAgent.settings,
            parsed: {
              permissions: { deny: ["Write(**/.env)"] },
            },
          },
          hooks: {
            ...baseAgent.hooks,
            denyBlocksPipeToShell: true,
          },
        }),
      ],
    });

    const { scope, concerns } = computeHarness(ctx);
    const settingsRules = scope.checks.find(
      (check) => check.id === "settings-rules-matched",
    );

    assert.ok(settingsRules, "settings-rules-matched check should be present");
    assert.equal(settingsRules.status, "fail");
    assert.equal(settingsRules.type, "advisory");
    assert.equal(settingsRules.displayStatus, "warn");
    assert.equal(settingsRules.impact, "score-only");
    assert.equal(settingsRules.provenance.normative_level, "BEST_PRACTICE");
    assert.equal(concerns.constraints.status, "pass");
    assert.ok(concerns.constraints.score < FULL_CONCERN_SCORE);
    assert.equal(
      scope.failures.some(
        (failure) => failure.check === settingsRules.failure?.check,
      ),
      false,
    );
  });
});

describe("Audit scoring model", () => {
  it("skips the JSON permission-rule check for an agent without JSON settings", () => {
    const { agent } = stubAgentFacts();
    /**
     * Audits one agent that uses the given settings file.
     *
     * @param settingsFile - project path of the agent's settings, or null when it has none
     * @returns the permission-rule check's status, or undefined when the audit left the check out
     */
    const statusFor = (settingsFile: string | null) =>
      computeHarness(
        makeCtx({
          agents: [stubAgentFacts({ agent: { ...agent, settingsFile } })],
        }),
      ).scope.checks.find((check) => check.id === "settings-rules-matched")
        ?.status;

    assert.equal(statusFor(".codex/config.toml"), "skipped");
    assert.equal(statusFor(null), "skipped");
    assert.equal(statusFor(".claude/settings.json"), "pass");
  });
});

describe("Audit scoring model", () => {
  it("audit details flag defaults on and can strip structured payloads", () => {
    const parsed = parseCLIArgs(["audit", ".", "--no-audit-details"]);
    assert.equal(parsed.includeAuditDetails, false);
    assert.throws(
      () => parseCLIArgs(["quality", ".", "--no-audit-details"]),
      /--no-audit-details is only valid for the audit command/,
    );
  });
});

describe("Audit scoring model", () => {
  it("CheckResult carries type, acknowledged, and provenance fields", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      config: stubConfig({
        harness: { acknowledge: ["deny-blocks-pipe-to-shell"] },
      }),
      agents: [stubAgentFacts({ hooks })],
    });
    const { scope } = computeHarness(ctx);
    const advisory = scope.checks.find(
      (c) => c.id === "deny-blocks-pipe-to-shell",
    )!;
    assert.equal(advisory.type, "advisory");
    assert.equal(advisory.acknowledged, true);
    assert.equal(advisory.displayStatus, "warn");
    assert.equal(advisory.impact, "score-only");
    assert.equal(advisory.provenance.normative_level, "SHOULD");
    const docs = scope.checks.find((c) => c.id === "doc-paths-resolve")!;
    assert.equal(docs.type, "integrity");
    assert.equal(docs.acknowledged, undefined);
    assert.equal(docs.displayStatus, "pass");
    assert.equal(docs.impact, "none");
    assert.equal(docs.evidenceKind, "structural");
    assert.equal(docs.provenance.normative_level, "MUST");
    assert.ok(
      docs.provenance.framework_evidence_paths?.includes(
        "docs/harness-audit.md",
      ),
      "framework evidence paths should be labelled separately from target paths",
    );
  });
});

describe("Audit scoring model", () => {
  it("deny-covers-secrets fails when settings Read deny is present but Bash hook lacks direct literal secret-path blocking", () => {
    // Models the settings-deny gap: settings.json has Read(**/.env*) etc., but the Bash
    // deny hook still allows `cat .env` / `source .env`. The harness must fail
    // on this even though the old check classified the agent as "covered".
    const hooks = {
      ...stubAgentFacts().hooks,
      readDenyCoversSecrets: true,
      bashDenyCoversSecrets: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({ agents: [stubAgentFacts({ hooks })] });
    const { scope } = computeHarness(ctx);
    const secrets = scope.checks.find((c) => c.id === "deny-covers-secrets");
    assert.ok(secrets, "deny-covers-secrets check should be present");
    assert.equal(
      secrets.status,
      "fail",
      "deny-covers-secrets must fail when Bash hook has no direct literal secret-path blocking",
    );
  });
});

describe("Audit scoring model", () => {
  it("deny-covers-secrets passes when both settings Read deny and Bash hook block direct literal secret paths", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      readDenyCoversSecrets: true,
      bashDenyCoversSecrets: true,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({ agents: [stubAgentFacts({ hooks })] });
    const { scope } = computeHarness(ctx);
    const secrets = scope.checks.find((c) => c.id === "deny-covers-secrets");
    assert.equal(secrets?.status, "pass");
  });
});

describe("Audit scoring model", () => {
  it("doc-paths-resolve does not fail on absent gitignored local-state paths", () => {
    const ctx = makeCtx({
      fs: stubFS({
        readFile: (path) => {
          if (path === ".goat-flow/glossary.md") {
            return [
              "Local marker `.goat-flow/plans/.active`.",
              "Local quality report `.goat-flow/logs/quality/example.json`.",
              "Local scratch note `.goat-flow/scratchpad/notes.md`.",
              "Local project identity `.goat-flow/project-id`.",
              "Local dashboard state `.goat-flow/dashboard-state.json`.",
              "Local path claim `.goat-flow/state/locks/example.claim`.",
            ].join("\n");
          }
          return null;
        },
        exists: (path) =>
          ![
            ".goat-flow/plans/.active",
            ".goat-flow/logs/quality/example.json",
            ".goat-flow/scratchpad/notes.md",
            ".goat-flow/project-id",
            ".goat-flow/dashboard-state.json",
            ".goat-flow/state/locks/example.claim",
          ].includes(path),
      }),
    });
    const { scope } = computeHarness(ctx);
    const docs = scope.checks.find((c) => c.id === "doc-paths-resolve")!;

    assert.equal(docs.status, "pass");
    assert.deepEqual(docs.details?.docPaths, {
      totalPaths: 6,
      resolvedCount: 6,
      unresolved: [],
    });
  });

  it("harness check results carry structured details for dashboard consumers", () => {
    const ctx = makeCtx();
    const { scope } = computeHarness(ctx);
    const checksWithoutDetails = scope.checks
      .filter((check) => check.details === undefined)
      .map((check) => check.id);

    assert.deepEqual(checksWithoutDetails, []);

    const docs = scope.checks.find((c) => c.id === "doc-paths-resolve")!;
    assert.deepEqual(docs.details?.docPaths, {
      totalPaths: 0,
      resolvedCount: 0,
      unresolved: [],
    });

    const lineCounts = scope.checks.find(
      (c) => c.id === "instruction-line-count",
    )!;
    assert.deepEqual(lineCounts.details?.lineCounts, [
      {
        agent: "claude",
        actual: 100,
        target: 125,
        hardLimit: 150,
      },
    ]);

    const denySecrets = scope.checks.find(
      (c) => c.id === "deny-covers-secrets",
    )!;
    assert.deepEqual(denySecrets.details?.denyMatrix?.[0], {
      agent: "claude",
      missingPatterns: [],
      extraPatterns: [],
      hookRegistered: true,
    });

    const hooks = scope.checks.find((c) => c.id === "hooks-registered")!;
    assert.deepEqual(hooks.details?.verification?.[0], {
      agent: "claude",
      reason: "post-turn hook registration and file presence match",
      expected: "post-turn registration and file presence match",
      actual: "neither registered nor present",
    });

    const recovery = scope.checks.find((c) => c.id === "session-logs")!;
    assert.deepEqual(recovery.details?.recovery?.[0], {
      agent: "claude",
      dir: ".goat-flow/logs/sessions",
      fileCount: 0,
    });

    const feedback = scope.checks.find((c) => c.id === "feedback-loop-active")!;
    assert.deepEqual(feedback.details?.freshness?.[0], {
      agent: "claude",
      fresh: 0,
      aging: 0,
      stale: 0,
      staleBuckets: [],
    });

    const parsed = JSON.parse(renderAuditJson(makeReportWithDetails(scope)));
    assert.equal(
      parsed.scopes.harness.checks.some(
        (check: { details?: unknown }) => check.details !== undefined,
      ),
      true,
    );
  });
});

describe("Audit scoring model", () => {
  it("no post-turn hook metric lowers verification score without failing the concern", () => {
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [INSTRUCTION_FILES.claude]: completeInstruction("CLAUDE.md"),
    };
    const ctx = makeCtx({
      facts: {
        ...baseFacts,
        shared: {
          ...baseFacts.shared,
          gitCommitInstructions: {
            exists: true,
            path: "docs/coding-standards/git-commit-message.md",
            requiredPath: "docs/coding-standards/git-commit-message.md",
            misplacedPaths: [],
          },
        },
      },
      fs: stubFS({
        readFile: (path) => evidenceFiles[path] ?? null,
      }),
    });
    const { scope, concerns } = computeHarness(ctx);
    const metric = scope.checks.find(
      (c) => c.id === "post-turn-hook-integrity",
    )!;
    const expectedVerificationMetricCount = 2;
    const expectedScoreOnlyVerificationScore = 75;
    assert.equal(metric.status, "fail");
    assert.equal(metric.displayStatus, "warn");
    assert.equal(metric.impact, "score-only");
    assert.equal(
      metric.details?.verification?.[0]?.expected,
      "universal safety guard or meaningful validation",
    );
    assert.match(metric.failure?.evidence ?? "", /Metric/);
    assert.equal(
      concerns.verification.metrics,
      expectedVerificationMetricCount,
    );
    assert.equal(concerns.verification.advisoryFail, 0);
    assert.equal(concerns.verification.status, "pass");
    assert.equal(
      concerns.verification.score,
      expectedScoreOnlyVerificationScore,
    );
    assert.ok(
      concerns.verification.limits.some((limit) =>
        limit.includes("No post-turn safety or validation hooks installed"),
      ),
      JSON.stringify(concerns.verification.limits),
    );
    assert.ok(
      concerns.verification.recommendations.some((recommendation) =>
        recommendation.includes("post-turn safety guard"),
      ),
      JSON.stringify(concerns.verification.recommendations),
    );
  });

  it("skips post-turn hook integrity when post-turn safety is explicitly disabled", () => {
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [INSTRUCTION_FILES.claude]: completeInstruction("CLAUDE.md"),
    };
    const ctx = makeCtx({
      config: stubConfig({
        hooks: { "post-turn-safety": { enabled: false } },
      }),
      facts: {
        ...baseFacts,
        shared: {
          ...baseFacts.shared,
          gitCommitInstructions: {
            exists: true,
            path: "docs/coding-standards/git-commit-message.md",
            requiredPath: "docs/coding-standards/git-commit-message.md",
            misplacedPaths: [],
          },
        },
      },
      fs: stubFS({
        readFile: (path) => evidenceFiles[path] ?? null,
      }),
    });

    const { scope, concerns } = computeHarness(ctx);
    const metric = scope.checks.find(
      (check) => check.id === "post-turn-hook-integrity",
    )!;

    assert.equal(metric.status, "skipped");
    assert.equal(metric.displayStatus, "skipped");
    assert.equal(metric.impact, "none");
    assert.equal(concerns.verification.score, FULL_CONCERN_SCORE);
    assert.equal(
      concerns.verification.limits.some((limit) =>
        limit.includes("No post-turn safety or validation hooks installed"),
      ),
      false,
    );
  });
});

describe("Audit scoring model", () => {
  it("skips post-turn hook integrity for agents without a post-turn hook event", () => {
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [PROFILES.copilot.instructionFile]: completeInstruction(
        PROFILES.copilot.instructionFile,
      ),
    };
    const ctx = makeCtx({
      facts: {
        ...baseFacts,
        shared: {
          ...baseFacts.shared,
          gitCommitInstructions: {
            exists: true,
            path: "docs/coding-standards/git-commit-message.md",
            requiredPath: "docs/coding-standards/git-commit-message.md",
            misplacedPaths: [],
          },
        },
      },
      fs: stubFS({
        readFile: (path) => evidenceFiles[path] ?? null,
      }),
      agents: [stubAgentFacts({ agent: PROFILES.copilot })],
    });

    const { scope, concerns } = computeHarness(ctx);
    const metric = scope.checks.find(
      (c) => c.id === "post-turn-hook-integrity",
    )!;
    const verificationCheckIds = new Set([
      "hooks-registered",
      "commit-guidance",
      "evidence-before-claims",
      "post-turn-hook-integrity",
    ]);
    const verificationChecks = scope.checks.filter((check) =>
      verificationCheckIds.has(check.id),
    );

    assert.equal(metric.status, "skipped");
    assert.equal(metric.displayStatus, "skipped");
    assert.equal(metric.impact, "none");
    assert.equal(metric.evidenceKind, "structural");
    assert.deepEqual(
      verificationChecks.map((check) => check.evidenceKind),
      ["structural", "structural", "structural", "structural"],
    );
    assert.equal(concerns.verification.status, "pass");
    assert.equal(concerns.verification.score, FULL_CONCERN_SCORE);
    assert.equal(concerns.verification.metrics, 1);
    assert.ok(
      concerns.verification.limits.includes(
        "This audit inspected verification guidance and hook configuration; it did not execute project build, test, lint, typecheck, or format commands.",
      ),
      JSON.stringify(concerns.verification.limits),
    );
    assert.equal(
      concerns.verification.limits.some((limit) =>
        limit.includes("No post-turn hooks installed"),
      ),
      false,
    );
  });

  it("treats safety-only post-turn hooks as guardrail evidence, not validation evidence", () => {
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [INSTRUCTION_FILES.claude]: completeInstruction("CLAUDE.md"),
    };
    const hooks = {
      ...stubAgentFacts().hooks,
      postTurnExists: true,
      postTurnRegistered: true,
      postTurnRegisteredPath: ".goat-flow/hooks/post-turn-safety.sh",
      postTurnExecutable: true,
      postTurnHasValidation: false,
      postTurnSwallowsFailures: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      facts: {
        ...baseFacts,
        shared: {
          ...baseFacts.shared,
          gitCommitInstructions: {
            exists: true,
            path: "docs/coding-standards/git-commit-message.md",
            requiredPath: "docs/coding-standards/git-commit-message.md",
            misplacedPaths: [],
          },
        },
      },
      fs: stubFS({
        readFile: (path) => evidenceFiles[path] ?? null,
      }),
      agents: [stubAgentFacts({ hooks })],
    });

    const { scope, concerns } = computeHarness(ctx);
    const metric = scope.checks.find(
      (c) => c.id === "post-turn-hook-integrity",
    )!;

    assert.equal(metric.status, "pass");
    assert.equal(concerns.verification.status, "pass");
    assert.equal(concerns.verification.score, FULL_CONCERN_SCORE);
    assert.ok(
      concerns.verification.findings.some((finding) =>
        finding.includes("post-turn safety guard installed"),
      ),
      JSON.stringify(concerns.verification.findings),
    );
    assert.ok(
      concerns.verification.limits.some((limit) =>
        limit.includes("it is a guardrail, not project validation"),
      ),
      JSON.stringify(concerns.verification.limits),
    );
    assert.ok(
      concerns.verification.limits.some((limit) =>
        limit.includes("did not execute project build, test, lint"),
      ),
      JSON.stringify(concerns.verification.limits),
    );
    assert.equal(
      concerns.verification.findings.some((finding) =>
        finding.includes("post-turn hook runs validation"),
      ),
      false,
    );
    assert.equal(
      concerns.verification.limits.filter((limit) =>
        limit.includes("did not execute project build, test, lint"),
      ).length,
      1,
    );
  });

  it("keeps the 25-point loss when a supported post-turn hook masks validation failures", () => {
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [INSTRUCTION_FILES.claude]: completeInstruction("CLAUDE.md"),
    };
    const hooks = {
      ...stubAgentFacts().hooks,
      postTurnExists: true,
      postTurnRegistered: true,
      postTurnRegisteredPath: ".goat-flow/hooks/custom-post-turn.sh",
      postTurnExecutable: true,
      postTurnHasValidation: true,
      postTurnSwallowsFailures: true,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      facts: {
        ...baseFacts,
        shared: {
          ...baseFacts.shared,
          gitCommitInstructions: {
            exists: true,
            path: "docs/coding-standards/git-commit-message.md",
            requiredPath: "docs/coding-standards/git-commit-message.md",
            misplacedPaths: [],
          },
        },
      },
      fs: stubFS({
        readFile: (path) => evidenceFiles[path] ?? null,
      }),
      agents: [stubAgentFacts({ hooks })],
    });

    const { scope, concerns } = computeHarness(ctx);
    const metric = scope.checks.find(
      (c) => c.id === "post-turn-hook-integrity",
    )!;

    assert.equal(metric.status, "fail");
    assert.equal(metric.displayStatus, "warn");
    assert.equal(metric.impact, "score-only");
    assert.equal(concerns.verification.status, "pass");
    assert.equal(concerns.verification.score, MASKED_VALIDATION_SCORE);
    assert.ok(
      concerns.verification.limits.some((limit) =>
        limit.includes("always exits 0"),
      ),
      JSON.stringify(concerns.verification.limits),
    );
  });
});

describe("Audit scoring model", () => {
  it("keeps empty recovery storage valid while disclosing that resumability was not demonstrated", () => {
    const ctx = makeCtx({
      fs: stubFS({
        listDir: () => [],
      }),
    });
    const { scope, concerns } = computeHarness(ctx);
    assert.equal(concerns.recovery.metrics, 1);
    const recoveryCheckIds = new Set(["milestone-tracking", "session-logs"]);
    const recoveryChecks = scope.checks.filter((check) =>
      recoveryCheckIds.has(check.id),
    );

    assert.equal(concerns.recovery.status, "pass");
    assert.equal(concerns.recovery.score, FULL_CONCERN_SCORE);
    assert.deepEqual(
      recoveryChecks.map((check) => check.evidenceKind),
      ["structural", "structural"],
    );
    assert.deepEqual(
      recoveryChecks.map((check) => check.assurance),
      ["limited", "limited"],
    );
    assert.ok(
      concerns.recovery.limits.includes(
        "Recovery storage is available, but this audit did not validate the current objective, completed work, last verification, next action, or end-to-end resumability.",
      ),
      JSON.stringify(concerns.recovery.limits),
    );
  });

  it("keeps unrelated concern scores, statuses, and limits unchanged", () => {
    const { concerns } = computeHarness(makeCtx());

    // Context passes 3 of 6 checks here: instruction-release-stamp passes on the fixture's unstamped "# Test" heading.
    assert.deepEqual(
      {
        status: concerns.context.status,
        score: concerns.context.score,
        limits: concerns.context.limits,
      },
      { status: "fail", score: 50, limits: [] },
    );
    assert.deepEqual(
      {
        status: concerns.constraints.status,
        score: concerns.constraints.score,
        limits: concerns.constraints.limits,
      },
      { status: "fail", score: 80, limits: [] },
    );
    assert.deepEqual(
      {
        status: concerns.feedback_loop.status,
        score: concerns.feedback_loop.score,
        limits: concerns.feedback_loop.limits,
      },
      { status: "pass", score: 100, limits: [] },
    );
  });
});

describe("Audit scoring model", () => {
  it("non-json audit renderers ignore structured details", () => {
    const { scope } = computeHarness(makeCtx());
    const reportWithDetails = makeReportWithDetails(scope);
    const reportWithoutDetails = makeReportWithDetails({
      ...scope,
      checks: scope.checks.map((check) => {
        const next = { ...check };
        delete next.details;
        return next;
      }),
    });

    assert.equal(
      renderAuditMarkdown(reportWithDetails),
      renderAuditMarkdown(reportWithoutDetails),
    );
    assert.equal(
      renderAuditText(reportWithDetails),
      renderAuditText(reportWithoutDetails),
    );
    assert.equal(
      renderAuditSarif(reportWithDetails),
      renderAuditSarif(reportWithoutDetails),
    );
  });

  it("keeps evidence limits adjacent to passing concerns in terminal and Markdown output", () => {
    const report = getRepoAudit({ agentFilter: "codex", harness: true });
    assertExists(report.concerns);
    const terminalOutput = renderAuditText(report).replace(
      /\u001b\[[0-9;]*m/gu,
      "",
    );
    const markdownOutput = renderAuditMarkdown(report);
    const terminalVerificationStart =
      terminalOutput.indexOf("\n  Verification  ");
    const terminalRecoveryStart = terminalOutput.indexOf("\n  Recovery  ");
    const terminalFeedbackStart = terminalOutput.indexOf("\n  Feedback Loop  ");
    const markdownVerificationStart =
      markdownOutput.indexOf("### Verification:");
    const markdownRecoveryStart = markdownOutput.indexOf("### Recovery:");
    const markdownFeedbackStart = markdownOutput.indexOf("### Feedback Loop:");

    assertConcernHeadingsRendered({
      "terminal Verification": terminalVerificationStart,
      "terminal Recovery": terminalRecoveryStart,
      "terminal Feedback Loop": terminalFeedbackStart,
      "markdown Verification": markdownVerificationStart,
      "markdown Recovery": markdownRecoveryStart,
      "markdown Feedback Loop": markdownFeedbackStart,
    });

    const terminalVerification = terminalOutput.slice(
      terminalVerificationStart,
      terminalRecoveryStart,
    );
    const terminalRecovery = terminalOutput.slice(
      terminalRecoveryStart,
      terminalFeedbackStart,
    );
    const markdownVerification = markdownOutput.slice(
      markdownVerificationStart,
      markdownRecoveryStart,
    );
    const markdownRecovery = markdownOutput.slice(
      markdownRecoveryStart,
      markdownFeedbackStart,
    );

    assertLimitsRenderInsideConcern(
      report.concerns.verification.limits,
      terminalVerification,
      markdownVerification,
      "Verification",
    );
    assertLimitsRenderInsideConcern(
      report.concerns.recovery.limits,
      terminalRecovery,
      markdownRecovery,
      "Recovery",
    );
  });
});

describe("Audit scoring model", () => {
  it("old audit fixtures without details still render as json", () => {
    const { scope } = computeHarness(makeCtx());
    const reportWithoutDetails = makeReportWithDetails({
      ...scope,
      checks: scope.checks.map((check) => {
        const next = { ...check };
        delete next.details;
        return next;
      }),
    });
    const parsed = JSON.parse(renderAuditJson(reportWithoutDetails));

    assert.equal(
      parsed.scopes.harness.checks.some(
        (check: { details?: unknown }) => check.details !== undefined,
      ),
      false,
    );
  });
});

describe("Audit scoring model", () => {
  it("script-only secret coverage passes with limited assurance", () => {
    const baseHooks = stubAgentFacts().hooks;
    const hooks = {
      ...baseHooks,
      readDenyCoversSecrets: false,
      bashDenyCoversSecrets: true,
      denyBlocksPipeToShell: true,
      denyRegisteredPath: PROFILES.copilot.denyHookFile,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({
      agents: [stubAgentFacts({ agent: PROFILES.copilot, hooks })],
    });
    const { scope, concerns } = computeHarness(ctx);
    const secrets = scope.checks.find((c) => c.id === "deny-covers-secrets");
    const expectedFullConstraintScore = 100;

    assert.equal(secrets?.status, "pass");
    assert.equal(secrets?.displayStatus, "info");
    assert.equal(secrets?.impact, "none");
    assert.equal(secrets?.assurance, "limited");
    assert.equal(concerns.constraints.status, "pass");
    assert.equal(concerns.constraints.score, expectedFullConstraintScore);
    assert.ok(
      concerns.constraints.findings.some((finding) =>
        finding.includes("checks shell commands and file-tool requests"),
      ),
    );
  });
});

describe("Audit scoring model", () => {
  it("unacknowledged advisory fail flips concern.status to fail", () => {
    const hooks = {
      ...stubAgentFacts().hooks,
      denyBlocksPipeToShell: false,
    } satisfies AgentFacts["hooks"];
    const ctx = makeCtx({ agents: [stubAgentFacts({ hooks })] });
    const { concerns } = computeHarness(ctx);
    // deny-blocks-pipe-to-shell is advisory + constraints concern.
    assert.equal(concerns.constraints.status, "fail");
    assert.equal(concerns.constraints.advisoryFail, 1);
    assert.equal(concerns.constraints.advisoryAcknowledged, 0);
  });

  // Structural presence matrix: hooks-registered checks post-turn registration vs file presence only,
  // preserving check ID, integrity scoring, and both-absent success without claiming all hooks are in sync.
  it("evaluates all four post-turn presence combinations with scoped wording and preserved scoring", () => {
    const cases = [
      {
        label: "registered and present",
        postTurnRegistered: true,
        postTurnExists: true,
        expectedStatus: "pass" as const,
        expectedConcernStatus: "pass" as const,
        expectedActual: "registered and file present",
      },
      {
        label: "both absent",
        postTurnRegistered: false,
        postTurnExists: false,
        expectedStatus: "pass" as const,
        expectedConcernStatus: "pass" as const,
        expectedActual: "neither registered nor present",
      },
      {
        label: "registered without file",
        postTurnRegistered: true,
        postTurnExists: false,
        expectedStatus: "fail" as const,
        expectedConcernStatus: "fail" as const,
        expectedActual: "registered without file",
      },
      {
        label: "file present without registration",
        postTurnRegistered: false,
        postTurnExists: true,
        expectedStatus: "fail" as const,
        expectedConcernStatus: "fail" as const,
        expectedActual: "file present, registration missing",
      },
    ];
    const baseFacts = makeCtx().facts;
    const evidenceFiles: Record<string, string> = {
      ".goat-flow/skill-docs/skill-preamble.md": RATIONALISATIONS_PREAMBLE,
      [INSTRUCTION_FILES.claude]: completeInstruction("CLAUDE.md"),
    };

    for (const scenario of cases) {
      const hooks = {
        ...stubAgentFacts().hooks,
        postTurnRegistered: scenario.postTurnRegistered,
        postTurnExists: scenario.postTurnExists,
      } satisfies AgentFacts["hooks"];
      const ctx = makeCtx({
        agents: [stubAgentFacts({ hooks })],
        facts: {
          ...baseFacts,
          shared: {
            ...baseFacts.shared,
            gitCommitInstructions: {
              exists: true,
              path: "docs/coding-standards/git-commit-message.md",
              requiredPath: "docs/coding-standards/git-commit-message.md",
              misplacedPaths: [],
            },
          },
        },
        fs: stubFS({ readFile: (path) => evidenceFiles[path] ?? null }),
      });
      const { scope, concerns } = computeHarness(ctx);
      const check = scope.checks.find((c) => c.id === "hooks-registered");

      assert.ok(check, `missing hooks-registered check for ${scenario.label}`);
      assert.equal(check.id, "hooks-registered", scenario.label);
      assert.equal(check.type, "integrity", scenario.label);
      assert.equal(check.status, scenario.expectedStatus, scenario.label);
      assert.equal(
        concerns.verification.status,
        scenario.expectedConcernStatus,
        scenario.label,
      );
      assert.match(check.name, /post-turn/iu, scenario.label);
      assert.match(
        check.details?.verification?.[0]?.reason ?? "",
        /post-turn/iu,
        scenario.label,
      );
      assert.doesNotMatch(
        concerns.verification.findings.join("\n"),
        /Hook registrations and files are in sync/u,
        scenario.label,
      );
      assert.equal(
        check.details?.verification?.[0]?.actual,
        scenario.expectedActual,
        scenario.label,
      );
    }
  });
});
