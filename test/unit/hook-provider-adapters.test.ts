/**
 * Check how each provider translates a hook result into an exit status, a message and a decision about continuing the turn.
 * A provider can show a warning for a limited check without reporting complete coverage or overriding another hook's block.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HOOK_RESULT_ADAPTER_VERSION,
  HOOK_RESULT_FINDING_LIMIT as RUNTIME_FINDING_LIMIT,
  HOOK_RESULT_OUTPUT_LIMIT_BYTES as RUNTIME_OUTPUT_LIMIT_BYTES,
  HOOK_RESULT_ENVELOPE_LIMIT_BYTES,
  HOOK_RESULT_SCHEMA as RUNTIME_RESULT_SCHEMA,
  adaptHookResultForProvider,
  decodeHookResultOutput,
} from "../../workflow/hooks/hook-provider-adapters.mjs";
import {
  HOOK_RESULT_FINDING_LIMIT,
  HOOK_RESULT_OUTPUT_LIMIT_BYTES,
  HOOK_RESULT_SCHEMA,
  validateHookResultEnvelope,
  type HookLifecycleEvent,
  type HookResultEnvelope,
  type HookResultOutcome,
} from "../../src/cli/hook-contracts.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import type { AgentId } from "../../src/cli/types.js";

/**
 * Build a provider-neutral fixture with no findings so the adapter must use the reason code for feedback.
 *
 * @param providerIdentifier - host whose adapter will receive the result
 * @param hookEvent - lifecycle event that determines how the host can respond
 * @param hookOutcome - only a pass gives this fixture complete coverage
 * @returns a result with a reason code and no individual findings
 */
function providerHookResult(
  providerIdentifier: AgentId,
  hookEvent: HookLifecycleEvent,
  hookOutcome: HookResultOutcome,
): HookResultEnvelope {
  const isCompleteResult = hookOutcome === "pass";
  return {
    schema: HOOK_RESULT_SCHEMA,
    hookId: "fixture-hook",
    event: hookEvent,
    outcome: hookOutcome,
    coverage: {
      status: isCompleteResult ? "complete" : "partial",
      attemptedUnits: 2,
      completedUnits: isCompleteResult ? 2 : 1,
      skippedUnits: isCompleteResult ? 0 : 1,
    },
    reasonCode:
      hookOutcome === "pass" ? "completed-clean" : "coverage-incomplete",
    // Empty findings make these fixtures prove the reason-code fallback shown to the user.
    findings: [],
    execution: {
      hookVersion: "1.15.1",
      provider: providerIdentifier,
      providerMode: "fixture",
      adapterName: `${providerIdentifier}-${hookEvent}`,
      adapterVersion: HOOK_RESULT_ADAPTER_VERSION,
      durationMs: 12,
    },
  };
}

/**
 * Decode a typed fixture through the same string boundary used by a child hook.
 * Use before adapter assertions so tests cannot bypass runtime JSON validation.
 * Error behavior: throws the parser reason when a supposedly valid fixture is rejected.
 *
 * @param hookResult - complete fixture; null or malformed values belong in rejection tests
 * @returns decoded result object; a rejection fails the fixture with its user-facing reason
 * @throws {Error} carrying the decoder's reason when the result is not valid
 */
function decodeFixtureResult(hookResult: HookResultEnvelope) {
  const decodedResult = decodeHookResultOutput(JSON.stringify(hookResult));
  assert.equal(decodedResult.state, "valid");
  // A valid state always carries the decoded object; an empty result would be a parser defect.
  if (decodedResult.state !== "valid") {
    throw new Error(decodedResult.reason);
  }
  return decodedResult.result;
}

/**
 * Build the exact envelope a Gruff post-tool run emits when no configured analyzer can inspect the edited path.
 * Use to prove the compact rendering is gated on every field rather than on the hook name alone.
 *
 * @param overrides - fields to vary so one axis at a time can be pushed off the compact path
 * @returns complete Gruff advisory envelope for the requested variation
 */
function gruffNonApplicableResult(
  overrides: Partial<HookResultEnvelope> = {},
): HookResultEnvelope {
  return {
    schema: HOOK_RESULT_SCHEMA,
    hookId: "gruff-code-quality",
    event: "post-tool",
    outcome: "advisory",
    coverage: {
      status: "complete",
      attemptedUnits: 0,
      completedUnits: 0,
      skippedUnits: 0,
    },
    reasonCode: "findings-reported",
    findings: [
      {
        code: "analysis-not-applicable",
        target: "project",
        message:
          "The completed edit did not target a supported Gruff source file",
      },
    ],
    execution: {
      hookVersion: "1.15.1",
      provider: "claude",
      providerMode: "fixture",
      adapterName: "claude-post-tool",
      adapterVersion: HOOK_RESULT_ADAPTER_VERSION,
      durationMs: 12,
    },
    ...overrides,
  };
}

/**
 * Decode post-tool feedback from the host field the model reads.
 * Error behavior: throws on failed adaptation, malformed JSON, or missing feedback text.
 *
 * @param providerOutput - adapter result for one host
 * @returns feedback text with real line breaks, not JSON escape sequences
 * @throws {Error} when adaptation fails, the JSON is malformed, or the feedback text is missing
 */
function providerFeedbackText(
  providerOutput: ReturnType<typeof adaptHookResultForProvider>,
): string {
  assert.equal(providerOutput.state, "adapted");
  // Failed adaptation cannot supply the user feedback this fixture is checking.
  if (providerOutput.state !== "adapted") {
    throw new Error(providerOutput.reason);
  }
  assert.equal(providerOutput.exitCode, 0);
  assert.equal(providerOutput.stderr, "");
  const response = JSON.parse(providerOutput.stdout);
  const feedback =
    response.hookSpecificOutput?.additionalContext ??
    response.additionalContext;
  assert.equal(typeof feedback, "string");
  return feedback;
}

/**
 * Require the detailed rendering for every envelope that sits one field away from the compact predicate.
 * Each case keeps its own label so a failure names the exact variation that wrongly compacted.
 *
 * @param detailedCases - labelled envelopes that need a separate header and findings
 */
function assertForEachDetailedCase(
  detailedCases: ReadonlyArray<[string, HookResultEnvelope]>,
): void {
  for (const [caseLabel, hookResult] of detailedCases) {
    const rendered = providerFeedbackText(
      adaptHookResultForProvider(
        decodeFixtureResult(hookResult),
        "claude",
        "post-tool",
      ),
    );
    assert.equal(
      rendered.split("\n")[0],
      `${hookResult.hookId}: ADVISORY`,
      caseLabel,
    );
  }
}

describe("hook provider adapters", () => {
  // Runtime and TypeScript constants must stay identical for installed and dashboard users.
  it("keeps runtime result limits aligned with the typed contract", () => {
    assert.equal(RUNTIME_RESULT_SCHEMA, HOOK_RESULT_SCHEMA);
    assert.equal(RUNTIME_FINDING_LIMIT, HOOK_RESULT_FINDING_LIMIT);
    assert.equal(RUNTIME_OUTPUT_LIMIT_BYTES, HOOK_RESULT_OUTPUT_LIMIT_BYTES);
  });

  /**
   * Proves the launcher can report adapter failure before each coding-agent host times out.
   * Invariant: missing registry metadata fails the bound instead of hiding an unsafe wait.
   */
  it("keeps launcher deadlines below host timeouts", () => {
    const denySpec = getHookSpec("deny-dangerous");
    const gruffSpec = getHookSpec("gruff-code-quality");
    assert.ok(denySpec);
    assert.ok(gruffSpec);
    // Missing deny-hook metadata maps to a failed comparison, not false deadline proof.
    assert.ok(
      (denySpec.deliveryContract?.launcherDeadlineMs ?? Infinity) <
        (denySpec.timeoutSec ?? 0) * 1_000,
    );
    // Missing Gruff metadata likewise fails before users receive an unbounded registration.
    assert.ok(
      (gruffSpec.deliveryContract?.launcherDeadlineMs ?? Infinity) <
        (gruffSpec.timeoutSec ?? 0) * 1_000,
    );
  });

  // A complete clean envelope is the only child output that may become a pass.
  it("decodes one complete bounded result", () => {
    const decodedResult = decodeHookResultOutput(
      JSON.stringify(providerHookResult("claude", "post-tool", "pass")),
    );

    assert.equal(decodedResult.state, "valid");
  });

  // Plain legacy text, concatenated objects, and blank output are ambiguous during migration.
  it("rejects legacy, multiple, and empty child output", () => {
    assert.deepEqual(decodeHookResultOutput("legacy finding"), {
      state: "invalid",
      reason: "result output is not one JSON object",
    });
    assert.deepEqual(decodeHookResultOutput("{}\n{}"), {
      state: "invalid",
      reason: "result output is not one JSON object",
    });
    assert.deepEqual(decodeHookResultOutput(""), {
      state: "invalid",
      reason: "result output is empty",
    });
  });

  // Oversized child output is rejected before JSON parsing can consume the host channel.
  it("rejects child output beyond the envelope byte limit", () => {
    const oversizedChildOutput = "x".repeat(
      HOOK_RESULT_ENVELOPE_LIMIT_BYTES + 1,
    );

    assert.deepEqual(decodeHookResultOutput(oversizedChildOutput), {
      state: "invalid",
      reason: `result output exceeds the ${HOOK_RESULT_ENVELOPE_LIMIT_BYTES}-byte limit`,
    });
  });

  // Partial coverage cannot produce the clean state the user relies on.
  it("rejects pass when declared coverage is incomplete", () => {
    const incompletePass = providerHookResult("claude", "post-tool", "pass");
    incompletePass.coverage = {
      status: "partial",
      attemptedUnits: 2,
      completedUnits: 1,
      skippedUnits: 1,
    };

    assert.deepEqual(decodeHookResultOutput(JSON.stringify(incompletePass)), {
      state: "invalid",
      reason: "pass requires complete coverage",
    });
  });

  // Fixture covers the documented deny shape for incomplete policy work in each active host.
  it("preserves pre-tool blocking across provider schemas", () => {
    const claudeOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("claude", "pre-tool", "incomplete"),
      ),
      "claude",
      "pre-tool",
    );
    const codexOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("codex", "pre-tool", "incomplete"),
      ),
      "codex",
      "pre-tool",
    );
    const antigravityOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("antigravity", "pre-tool", "incomplete"),
      ),
      "antigravity",
      "pre-tool",
    );
    const copilotOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("copilot", "pre-tool", "incomplete"),
      ),
      "copilot",
      "pre-tool",
    );

    assert.equal(claudeOutput.state, "adapted");
    assert.match(claudeOutput.stdout ?? "", /"permissionDecision":"deny"/u);
    assert.equal(codexOutput.state, "adapted");
    assert.match(codexOutput.stdout ?? "", /"permissionDecision":"deny"/u);
    assert.equal(antigravityOutput.state, "adapted");
    assert.match(antigravityOutput.stdout ?? "", /"decision":"deny"/u);
    assert.equal(copilotOutput.state, "adapted");
    assert.match(copilotOutput.stdout ?? "", /"permissionDecision":"deny"/u);
  });

  // Fixture covers feedback-bearing host shapes without guessing Antigravity delivery.
  it("adapts post-tool feedback only where the host can deliver it", () => {
    const claudeOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("claude", "post-tool", "advisory"),
      ),
      "claude",
      "post-tool",
    );
    const codexOutput = adaptHookResultForProvider(
      decodeFixtureResult(providerHookResult("codex", "post-tool", "advisory")),
      "codex",
      "post-tool",
    );
    const copilotOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("copilot", "post-tool", "advisory"),
      ),
      "copilot",
      "post-tool",
    );
    const antigravityOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("antigravity", "post-tool", "advisory"),
      ),
      "antigravity",
      "post-tool",
    );

    assert.equal(claudeOutput.state, "adapted");
    assert.match(claudeOutput.stdout ?? "", /"additionalContext"/u);
    assert.equal(codexOutput.state, "adapted");
    assert.match(codexOutput.stdout ?? "", /"additionalContext"/u);
    assert.equal(copilotOutput.state, "adapted");
    assert.match(copilotOutput.stdout ?? "", /^\{"additionalContext"/u);
    assert.deepEqual(antigravityOutput, {
      state: "unsupported",
      reason: "Antigravity PostToolUse cannot deliver hook feedback",
    });
  });

  // A post-tool block stays unsupported when the host offers context but no enforcement field.
  it("does not demote a Copilot post-tool block to advisory context", () => {
    const providerOutput = adaptHookResultForProvider(
      decodeFixtureResult(providerHookResult("copilot", "post-tool", "block")),
      "copilot",
      "post-tool",
    );

    assert.deepEqual(providerOutput, {
      state: "unsupported",
      reason: "Copilot postToolUse cannot preserve a blocking hook result",
    });
  });

  // Fixture covers unavailable stop results in each provider's continuation vocabulary.
  it("preserves blocking stop behavior across provider schemas", () => {
    const claudeOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("claude", "turn-stop", "unavailable"),
      ),
      "claude",
      "turn-stop",
    );
    const antigravityOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("antigravity", "turn-stop", "unavailable"),
      ),
      "antigravity",
      "turn-stop",
    );
    const copilotOutput = adaptHookResultForProvider(
      decodeFixtureResult(
        providerHookResult("copilot", "turn-stop", "unavailable"),
      ),
      "copilot",
      "turn-stop",
    );

    assert.equal(claudeOutput.state, "adapted");
    assert.match(claudeOutput.stdout ?? "", /"decision":"block"/u);
    assert.equal(antigravityOutput.state, "adapted");
    assert.match(antigravityOutput.stdout ?? "", /"decision":"continue"/u);
    assert.equal(copilotOutput.state, "adapted");
    assert.match(copilotOutput.stdout ?? "", /"decision":"block"/u);
  });

  // One exact repeated infrastructure failure may end the user's provider loop without becoming a clean scan.
  // Antigravity retains continue at the adapter boundary so the launcher emits an explicit incomplete diagnostic on stderr.
  it("ends a bounded Stop re-entry while retaining its incomplete result", () => {
    for (const [providerIdentifier, expectedStdout] of [
      ["codex", ""],
      ["claude", ""],
      ["copilot", '{"decision":"allow"}\n'],
    ] as const) {
      const boundedReentryResult: HookResultEnvelope = {
        ...providerHookResult(providerIdentifier, "turn-stop", "incomplete"),
        reasonCode: "bounded-reentry-ended",
      };
      const providerOutput = adaptHookResultForProvider(
        decodeFixtureResult(boundedReentryResult),
        providerIdentifier,
        "turn-stop",
      );

      assert.equal(providerOutput.state, "adapted", providerIdentifier);
      assert.equal(providerOutput.stdout, expectedStdout, providerIdentifier);
    }

    const antigravityBounded: HookResultEnvelope = {
      ...providerHookResult("antigravity", "turn-stop", "incomplete"),
      reasonCode: "bounded-reentry-ended",
    };
    const antigravityOutput = adaptHookResultForProvider(
      decodeFixtureResult(antigravityBounded),
      "antigravity",
      "turn-stop",
    );
    assert.equal(antigravityOutput.state, "adapted");
    const parsed = JSON.parse(antigravityOutput.stdout ?? "");
    assert.equal(parsed.decision, "continue");
    assert.match(parsed.reason, /fixture-hook: INCOMPLETE/u);
    assert.match(parsed.reason, /bounded reentry ended/u);
  });

  // Vary one field of a valid Stop at a time so contradictory evidence cannot release a block.
  it("warns only for confirmed binary checks without overriding sibling hooks", () => {
    const limited: HookResultEnvelope = {
      ...providerHookResult("codex", "turn-stop", "incomplete"),
      hookId: "post-turn-safety",
      reasonCode: "binary-checks-completed",
      binaryFilesChecked: 25,
      findings: [
        { code: "binary-checked", message: "25 WebP", target: "assets" },
      ],
    };
    for (const provider of ["codex", "claude"] as const) {
      const result = {
        ...limited,
        execution: { ...limited.execution, provider },
      };
      const reply = adaptHookResultForProvider(
        decodeFixtureResult(result),
        provider,
        "turn-stop",
      );
      assert.equal(reply.state, "adapted", provider);
      assert.equal(reply.exitCode, 0, provider);
      assert.deepEqual(
        JSON.parse(reply.stdout ?? ""),
        {
          systemMessage:
            "25 binary files checked for embedded secrets. No findings. Full text coverage unavailable. No action required.",
        },
        provider,
      );
    }
    assert.deepEqual(validateHookResultEnvelope(limited), []);
    // A controller can have more limited roots than it can list. The verified count still covers every file.
    const capped = {
      ...limited,
      coverage: { ...limited.coverage, attemptedUnits: 22, skippedUnits: 21 },
      findings: Array.from(
        { length: HOOK_RESULT_FINDING_LIMIT },
        (_, index) => ({
          code: "binary-checked",
          message: "Checked for embedded secrets",
          target: `assets-${index}`,
        }),
      ),
    };
    const warning = adaptHookResultForProvider(
      decodeFixtureResult(capped),
      "codex",
      "turn-stop",
    );
    assert.equal(warning.state, "adapted");
    assert.equal(warning.exitCode, 0);
    assert.match(
      JSON.parse(warning.stdout ?? "").systemMessage,
      /^25 binary files checked/u,
    );
    assert.deepEqual(validateHookResultEnvelope(capped), []);
    for (const [label, changes] of [
      ["missing count", { binaryFilesChecked: undefined }],
      ["zero", { binaryFilesChecked: 0 }],
      ["fewer files than limited roots", { ...capped, binaryFilesChecked: 20 }],
      ["wrong event", { event: "pre-tool" }],
      ["other hook", { hookId: "other" }],
      ["other result", { reasonCode: "coverage-incomplete" }],
      ["pass", { outcome: "pass" }],
      [
        "negative completed repository count",
        {
          coverage: {
            ...limited.coverage,
            attemptedUnits: 0,
            completedUnits: -1,
          },
        },
      ],
      [
        "complete",
        {
          coverage: {
            status: "complete",
            attemptedUnits: 1,
            completedUnits: 1,
            skippedUnits: 0,
          },
        },
      ],
      ["hazard", { findings: [{ code: "safety-hazard", message: "blocked" }] }],
      ["missing evidence", { findings: [] }],
      [
        "omitted finding",
        {
          summary: {
            detectedFindings: 2,
            envelopeOmittedFindings: 1,
            presentationOmittedFindings: 0,
          },
        },
      ],
      [
        "infrastructure",
        { execution: { ...limited.execution, failureClass: "infrastructure" } },
      ],
    ] as const) {
      const invalid = { ...limited, ...changes } as HookResultEnvelope;
      assert.equal(
        decodeHookResultOutput(JSON.stringify(invalid)).state,
        "invalid",
        label,
      );
      assert.ok(validateHookResultEnvelope(invalid).length > 0, label);
      assert.equal(
        adaptHookResultForProvider(invalid, "codex", "turn-stop").state,
        "invalid",
        label,
      );
    }
  });

  // Vary one field of a completed Stop to distinguish a Git merge notice from another hook's result or unfinished coverage.
  it("delivers a completed merge advisory and keeps incomplete or mixed advisories from ending Stop", () => {
    const valid: HookResultEnvelope = {
      ...providerHookResult("codex", "turn-stop", "pass"),
      hookId: "post-turn-safety",
      outcome: "advisory",
      reasonCode: "findings-reported",
      findings: [
        {
          code: "unmerged-files",
          message:
            "Git reports 1 unmerged file. Leave the conflict markers for the user to resolve.",
          target: "project",
        },
      ],
    };
    // Decode the child's response before making the registered Codex decision.
    const adapt = (result: HookResultEnvelope) =>
      adaptHookResultForProvider(
        decodeFixtureResult(result),
        "codex",
        "turn-stop",
      );
    assert.deepEqual(validateHookResultEnvelope(valid), []);
    assert.deepEqual(JSON.parse(adapt(valid).stdout ?? ""), {
      systemMessage: valid.findings[0].message,
    });
    for (const change of [
      { hookId: "another-hook" },
      { reasonCode: "coverage-incomplete" },
      {
        findings: [
          { code: "unmerged-files", message: "Unexpected scanner output" },
        ],
      },
      {
        coverage: {
          status: "partial",
          attemptedUnits: 2,
          completedUnits: 1,
          skippedUnits: 1,
        },
      },
      {
        findings: [
          ...valid.findings,
          { code: "safety-hazard", message: "Blocked a finding" },
        ],
      },
      { execution: { ...valid.execution, failureClass: "infrastructure" } },
    ] as const) {
      assert.equal(
        adapt({ ...valid, ...change } as HookResultEnvelope).state,
        "unsupported",
      );
    }
    const block = adapt({
      ...valid,
      outcome: "block",
      reasonCode: "policy-blocked",
    });
    const reply = JSON.parse(block.stdout ?? "");
    assert.equal(reply.decision, "block");
    assert.ok(
      reply.reason.includes(
        "Fix findings you introduced. If the change predates your work, belongs to someone else or appears intentional, preserve it and ask the user how to proceed.",
      ),
    );
  });

  // A legacy replay warning must remain visible and leave other hooks free to block.
  it("delivers the coverage-gap terminal warning as a Codex system message without continue false", () => {
    const gapFinding = {
      code: "coverage-gap",
      message: "binary untracked path not scanned",
      target: "a.glb",
    };
    for (const providerIdentifier of ["codex", "claude"] as const) {
      const result: HookResultEnvelope = {
        ...providerHookResult(providerIdentifier, "turn-stop", "incomplete"),
        coverage: {
          status: "none",
          attemptedUnits: 1,
          completedUnits: 0,
          skippedUnits: 1,
        },
        reasonCode: "coverage-gap-reentry-ended",
        findings: [gapFinding, { ...gapFinding, target: "b.glb" }],
      };
      const providerOutput = adaptHookResultForProvider(
        decodeFixtureResult(result),
        providerIdentifier,
        "turn-stop",
      );
      assert.equal(providerOutput.state, "adapted", `${providerIdentifier}`);
      assert.equal(providerOutput.exitCode, 0, `${providerIdentifier}`);
      assert.deepEqual(
        JSON.parse(providerOutput.stdout ?? ""),
        {
          systemMessage:
            "Full text coverage unavailable for 2 binary files. This check remains incomplete.",
        },
        `${providerIdentifier}`,
      );
      assert.deepEqual(
        decodeHookResultOutput(JSON.stringify({ ...result, outcome: "block" })),
        {
          state: "invalid",
          reason:
            "coverage-gap-reentry-ended requires an incomplete result without infrastructure recovery",
        },
        `${providerIdentifier}`,
      );
    }
  });

  // Earlier scanners reported one row per file and did not transmit a total beyond the cap.
  it("qualifies the file count when a legacy binary replay fills the diagnostic limit", () => {
    const result: HookResultEnvelope = {
      ...providerHookResult("codex", "turn-stop", "incomplete"),
      hookId: "post-turn-safety",
      reasonCode: "coverage-gap-reentry-ended",
      findings: Array.from(
        { length: HOOK_RESULT_FINDING_LIMIT },
        (_, index) => ({
          code: "coverage-gap",
          message: "binary changed path not scanned",
          target: `asset-${index}.webp`,
        }),
      ),
    };
    const reply = adaptHookResultForProvider(
      decodeFixtureResult(result),
      "codex",
      "turn-stop",
    );
    assert.match(
      JSON.parse(reply.stdout ?? "").systemMessage,
      /at least 20 binary files/u,
    );
  });

  // Hosts without a Stop registration keep the ordinary block, so no support claim changes.
  it("keeps Antigravity and Copilot coverage-gap results blocking", () => {
    for (const [providerIdentifier, decision] of [
      ["antigravity", "continue"],
      ["copilot", "block"],
    ] as const) {
      const result: HookResultEnvelope = {
        ...providerHookResult(providerIdentifier, "turn-stop", "incomplete"),
        reasonCode: "coverage-gap-reentry-ended",
      };
      const providerOutput = adaptHookResultForProvider(
        decodeFixtureResult(result),
        providerIdentifier,
        "turn-stop",
      );
      assert.equal(providerOutput.state, "adapted");
      assert.equal(JSON.parse(providerOutput.stdout ?? "").decision, decision);
    }
  });

  // A fixture cannot claim one host while being delivered through another user's config.
  it("rejects provider and lifecycle mismatches", () => {
    const claudeResult = decodeFixtureResult(
      providerHookResult("claude", "post-tool", "advisory"),
    );

    assert.deepEqual(
      adaptHookResultForProvider(claudeResult, "codex", "post-tool"),
      {
        state: "invalid",
        reason: "result provider does not match the registered host",
      },
    );
    assert.deepEqual(
      adaptHookResultForProvider(claudeResult, "claude", "turn-stop"),
      {
        state: "invalid",
        reason: "result event does not match the registered hook",
      },
    );
  });

  // HK-NA: Show one line when Gruff confirms the edit touched no supported source files.
  for (const provider of ["claude", "codex", "copilot"] as const) {
    it(`compacts only the verified non-source Gruff advisory for ${provider}`, () => {
      const fixture = gruffNonApplicableResult();
      fixture.execution.provider = provider;
      fixture.execution.adapterName = `${provider}-post-tool`;
      const compact = providerFeedbackText(
        adaptHookResultForProvider(
          decodeFixtureResult(fixture),
          provider,
          "post-tool",
        ),
      );

      // Decode before counting: JSON.stringify would hide a newline as two escaped characters.
      assert.equal(compact.split(/\r\n|[\r\n]/u).length, 1, provider);
      assert.equal(
        compact,
        "gruff-code-quality: ADVISORY - [analysis-not-applicable] project The completed edit did not target a supported Gruff source file",
        provider,
      );
    });
  }

  // HK-CONTROLS: Keep the detailed message when the result differs from the verified non-source advisory.
  it("keeps the detailed path for every envelope near the compact predicate", () => {
    const detailedCases: ReadonlyArray<[string, HookResultEnvelope]> = [
      [
        "analyzer-confirmed ignore reports one attempted unit",
        gruffNonApplicableResult({
          coverage: {
            status: "complete",
            attemptedUnits: 1,
            completedUnits: 1,
            skippedUnits: 0,
          },
          findings: [
            {
              code: "analysis-not-applicable",
              target: "src/generated.ts",
              message: "This file is ignored by .gruff-ts.yaml",
            },
          ],
        }),
      ],
      [
        "incomplete coverage",
        gruffNonApplicableResult({
          coverage: {
            status: "partial",
            attemptedUnits: 0,
            completedUnits: 0,
            skippedUnits: 0,
          },
        }),
      ],
      [
        "a real finding alongside the not-applicable code",
        gruffNonApplicableResult({
          findings: [
            {
              code: "analysis-not-applicable",
              target: "project",
              message:
                "The completed edit did not target a supported Gruff source file",
            },
            {
              code: "docs.missing-internal-function-doc",
              target: "src/cli/thing.ts",
              message: "Internal function is missing a maintainer comment",
            },
          ],
        }),
      ],
      [
        "a different finding code",
        gruffNonApplicableResult({
          findings: [
            {
              code: "analysis-unavailable",
              target: "project",
              message: "The configured analyzer could not be started",
            },
          ],
        }),
      ],
      [
        "a different reason code",
        gruffNonApplicableResult({ reasonCode: "coverage-incomplete" }),
      ],
      [
        "another hook reusing the same finding code",
        gruffNonApplicableResult({ hookId: "deny-dangerous" }),
      ],
    ];

    assertForEachDetailedCase(detailedCases);
  });

  // A line break inside the preserved text would be silently lost by a single-line summary.
  it("keeps the detailed path when the preserved text spans lines", () => {
    const multiline = providerFeedbackText(
      adaptHookResultForProvider(
        decodeFixtureResult(
          gruffNonApplicableResult({
            findings: [
              {
                code: "analysis-not-applicable",
                target: "project",
                message:
                  "No analyzer supports this file type.\nRun setup to configure one.",
              },
            ],
          }),
        ),
        "claude",
        "post-tool",
      ),
    );

    assert.equal(
      multiline,
      "gruff-code-quality: ADVISORY\n- [analysis-not-applicable] project No analyzer supports this file type.\nRun setup to configure one.",
    );
  });
});

describe("hook reply diagnostics", () => {
  const exactOutput = {
    envelopeLimitBytes: 65536,
    stderrRetentionLimitBytes: 4096,
    stderrFloodLimitBytes: 1048576,
    providerLimitBytes: 10000,
    stdoutBytes: 500,
    stderrBytes: 100,
    areByteCountsExact: true,
    isStderrTruncated: false,
  };
  const shortenedStderr = {
    ...exactOutput,
    stderrBytes: 4977,
    isStderrTruncated: true,
  };

  // Exact counts and complete coverage explain no missing output, and an advisory keeps its findings when stderr is shortened.
  for (const [label, outcome, streams] of [
    ["exact advisory", "advisory", { output: exactOutput }],
    ["exact block", "block", { output: exactOutput }],
    ["exact child counts on a block", "block", { childOutput: exactOutput }],
    ["advisory with long stderr", "advisory", { output: shortenedStderr }],
  ] as const) {
    it(`omits routine diagnostic lines for ${label}`, () => {
      const result = providerHookResult("claude", "post-tool", outcome);
      result.coverage = {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      };
      result.reasonCode =
        outcome === "block" ? "policy-blocked" : "findings-reported";
      Object.assign(result.execution, streams);
      const text = providerFeedbackText(
        adaptHookResultForProvider(
          decodeFixtureResult(result),
          "claude",
          "post-tool",
        ),
      );
      assert.deepEqual(text.split("\n"), [
        `fixture-hook: ${outcome.toUpperCase()}`,
        `- ${result.reasonCode.replaceAll("-", " ")}`,
      ]);
    });
  }

  // Inexact counts, a failure stage, partial coverage, or shortened stderr outside a pass or advisory each add a status line to the reply.
  for (const [label, outcome, streams, expected] of [
    [
      "inexact byte counts",
      "advisory",
      { output: { ...exactOutput, areByteCountsExact: false } },
      /^Output: at least 500 stdout/mu,
    ],
    [
      "shortened stderr on an incomplete check",
      "incomplete",
      { output: shortenedStderr },
      /^Output: exact 500 stdout \/ 4977 stderr/mu,
    ],
    [
      "partial coverage",
      "incomplete",
      {},
      /^Coverage: 1\/2 completed; 1 skipped \(partial\)\./mu,
    ],
    [
      "a child failure stage",
      "block",
      { childOutput: { ...exactOutput, failureStage: "envelope" } },
      /^Child output: exact 500 stdout/mu,
    ],
  ] as const) {
    it(`reports ${label}`, () => {
      const result = providerHookResult("claude", "post-tool", outcome);
      Object.assign(result.execution, streams);
      const text = providerFeedbackText(
        adaptHookResultForProvider(
          decodeFixtureResult(result),
          "claude",
          "post-tool",
        ),
      );
      assert.match(text, expected);
    });
  }
});

describe("output budgets", () => {
  // A forged recovery label must not create a warning too large for the user's provider to receive.
  it("rejects oversized recovery labels in typed and runtime validation", () => {
    const result = providerHookResult("codex", "turn-stop", "incomplete");
    result.reasonCode = "bounded-reentry-ended";
    result.execution.failureClass = "infrastructure";
    result.execution.recovery = {
      state: "exhausted",
      failureCode: "a".repeat(11_000),
    };
    assert.deepEqual(validateHookResultEnvelope(result), [
      "execution recovery metadata is invalid",
    ]);
    assert.deepEqual(decodeHookResultOutput(JSON.stringify(result)), {
      state: "invalid",
      reason: "execution recovery metadata is invalid",
    });
  });

  it("keeps child-byte validation consistent in typed screens and runtime delivery", () => {
    const result = providerHookResult("codex", "turn-stop", "block");
    result.execution.childOutput = {
      envelopeLimitBytes: 65536,
      stderrRetentionLimitBytes: 4096,
      stderrFloodLimitBytes: 1048576,
      providerLimitBytes: 10000,
      stdoutBytes: 500,
      stderrBytes: 70000,
      areByteCountsExact: true,
      isStderrTruncated: true,
    };
    assert.deepEqual(validateHookResultEnvelope(result), []);
    assert.equal(decodeHookResultOutput(JSON.stringify(result)).state, "valid");
    result.execution.childOutput.stderrBytes = -1;
    assert.deepEqual(validateHookResultEnvelope(result), [
      "execution output metadata is invalid",
    ]);
    assert.deepEqual(decodeHookResultOutput(JSON.stringify(result)), {
      state: "invalid",
      reason: "execution output metadata is invalid",
    });
  });
  it("keeps typed and runtime envelope ceilings aligned with the larger capture stage", () => {
    assert.equal(HOOK_RESULT_ENVELOPE_LIMIT_BYTES, 65_536);
    const result = providerHookResult("codex", "turn-stop", "block");
    result.findings = [
      { code: "safety-hazard", message: 'Quoted "text" 漢字 '.repeat(1800) },
    ];
    const decoded = decodeHookResultOutput(JSON.stringify(result));
    assert.equal(decoded.state, "valid");
    const delivery = adaptHookResultForProvider(result, "codex", "turn-stop");
    assert.equal(delivery.state, "adapted");
    assert.equal(JSON.parse(delivery.stdout).decision, "block");
    assert.match(JSON.parse(delivery.stdout).reason, /safety-hazard/);
    assert.ok(
      Buffer.byteLength(delivery.stdout) <= HOOK_RESULT_OUTPUT_LIMIT_BYTES,
    );
  });

  it("rejects contradictory omissions instead of counting skipped scope as hidden findings", () => {
    const result = providerHookResult("codex", "turn-stop", "block");
    result.findings = [
      {
        code: "safety-hazard",
        message: "A changed file has a confirmed hazard",
      },
    ];
    result.summary = {
      detectedFindings: 2,
      envelopeOmittedFindings: 1,
      presentationOmittedFindings: 1,
    };
    assert.deepEqual(decodeHookResultOutput(JSON.stringify(result)), {
      state: "invalid",
      reason: "result summary metadata is invalid",
    });
  });

  it("rejects recovery metadata on a genuine finding so a forged terminal label cannot release it", () => {
    const result = providerHookResult("codex", "turn-stop", "block");
    result.execution.failureClass = "infrastructure";
    result.execution.recovery = {
      state: "exhausted",
      failureCode: "hook-unavailable",
    };
    assert.deepEqual(decodeHookResultOutput(JSON.stringify(result)), {
      state: "invalid",
      reason: "execution recovery metadata is invalid",
    });
  });
});
