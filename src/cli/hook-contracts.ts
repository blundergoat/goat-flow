/**
 * Defines the hook evidence and result contracts used by CLI and dashboard surfaces.
 *
 * Use before a screen claims provider support or an adapter translates a hook result.
 * Keep documentation, live delivery, installed state and scenario proof separate so unavailable or incomplete coverage never appears clean.
 */
import type { AgentId } from "./types.js";

export const HOOK_PROVIDER_EVIDENCE_SCHEMA =
  "goat-flow.hook-provider-evidence.v1";
export const HOOK_RESULT_SCHEMA = "goat-flow.hook-result.v1";
export const HOOK_RESULT_FINDING_LIMIT = 20; // Cap: matches both shipped hook limits across agent UIs.
export const HOOK_RESULT_OUTPUT_LIMIT_BYTES = 10_000; // Cap: fits Copilot's smallest documented feedback channel.
export const HOOK_RESULT_ENVELOPE_LIMIT_BYTES = 65_536; // Cap: retains scan findings before provider presentation is condensed.
const HOOK_STDERR_RETENTION_LIMIT_BYTES = 4096; // Cap: retains useful diagnostics without a second copy of the scan.
const HOOK_STDERR_FLOOD_LIMIT_BYTES = 1_048_576; // Cap: ordinary excess is drained; a flood ends the child.
const STOP_RECOVERY_FAILURE_CODE_LIMIT = 64; // Cap: leaves room for the recovery explanation inside the user's provider reply.

/** Provider-neutral lifecycle points shown consistently across hook screens. */
export type HookLifecycleEvent = "pre-tool" | "post-tool" | "turn-stop";

/** Dated official documentation that may describe support without proving delivery. */
export interface HookProviderDocumentationEvidence {
  sourceUrl: string;
  checkedAt: string;
  isSupportDeclared: boolean;
}

/** Provider channels a later capture can observe without retaining raw payload values. */
export type HookProviderResponseChannel =
  "stdout-json" | "stderr" | "exit-code" | "provider-ui" | "model-context";

/** One live provider capture for an exact version, mode, source, event, and trust state. */
export interface HookProviderCaptureEvidence {
  providerVersion: string;
  providerMode: string;
  hookVersion: string;
  adapterVersion: string;
  configurationSource: "managed" | "user" | "project" | "plugin" | "session";
  trustState: "trusted" | "untrusted" | "unknown";
  capturedAt: string;
  supportOutcome: "supported" | "unsupported" | "inconclusive";
  observedPayloadFields: string[];
  responseChannels: HookProviderResponseChannel[];
  resultDelivery: "delivered" | "not-delivered" | "not-tested";
  timeoutBehavior: "completed" | "timed-out" | "not-tested";
  continuationBehavior:
    "continued" | "stopped" | "not-applicable" | "not-tested";
  modelResultVisibility:
    "visible" | "not-visible" | "not-applicable" | "not-tested";
}

/** Hashes bind a host receipt to its original runtime and capture inputs. */
interface HookProviderHostCapture extends HookProviderCaptureEvidence {
  configurationPath: string;
  nodeVersion: string;
  artifactSha256: string;
  approvalPacketSha256: string;
  producer: string;
  reviewSha256?: string;
  /** SHA256 values keyed by paths relative to workflow/hooks; retained as captured. */
  runtimeSha256: Readonly<Record<string, string>>;
}

/** Host-specific delivery observations retained separately from effective support gates. */
export interface HookProviderHostEvidence {
  caseId: string;
  host: "windows" | "wsl";
  provider: AgentId;
  canonicalEvent: HookLifecycleEvent;
  providerEventName: string;
  verification: "verified" | "incomplete" | "security-hold";
  summary: string;
  limitations: readonly string[];
  /** Absent when no current-runtime capture is available; never infer delivery from the row. */
  capture?: HookProviderHostCapture;
  /** Most recent earlier delivery, used when no current capture is available. */
  historicalCapture?: HookProviderHostCapture;
  /** Original observation when a later capture is itself historical. Retained for provenance only. */
  originalCapture?: HookProviderHostCapture;
}

/** Versioned evidence record for one provider, mode, event, and canonical tool combination. */
export interface HookProviderEvidenceRecord {
  schema: typeof HOOK_PROVIDER_EVIDENCE_SCHEMA;
  provider: AgentId;
  canonicalEvent: HookLifecycleEvent;
  providerEventName: string;
  canonicalToolName?: string;
  documentation?: HookProviderDocumentationEvidence;
  capture?: HookProviderCaptureEvidence;
}

/** Documentation state shown before live provider support is considered. */
export type HookProviderDocumentationState =
  "absent" | "fresh-supported" | "fresh-unsupported" | "stale";

/** Live-capture state that gates whether a provider capability can be used. */
export type HookProviderCaptureState =
  | "absent"
  | "fresh-supported"
  | "fresh-unsupported"
  | "stale"
  | "earlier-supported"
  | "untrusted"
  | "inconclusive";

/** Provider evidence assessment consumed by setup, audit, and dashboard state. */
export interface HookProviderEvidenceAssessment {
  documentation: HookProviderDocumentationState;
  capture: HookProviderCaptureState;
}

/**
 * State the counts a reader acts on in a hook coverage headline: surfaces that are not working, then surfaces resting on earlier-build proof.
 * Audit text, audit Markdown and the quality prompt share this wording, so the same result reads the same wherever it is shown.
 *
 * @param counts - coverage summary; a report saved before the earlier-build count existed has none and reads as zero
 * @returns the ineffective count, followed by the earlier-build count only when it is above zero
 */
export function hookCoverageCountsText(counts: {
  requiredIneffective: number;
  verifiedEarlier?: number;
}): string {
  const ineffective = `${counts.requiredIneffective} required surface(s) ineffective`;
  const verifiedEarlier = counts.verifiedEarlier ?? 0;
  // With nothing resting on earlier-build proof, the headline leaves out that clause instead of printing a zero.
  if (verifiedEarlier === 0) return ineffective;
  return `${ineffective}; ${verifiedEarlier} verified on an earlier build`;
}

/**
 * Reject malformed or future observations before they back a support label.
 * Use before documentation or capture advances a hook toward effective coverage.
 *
 * @param observedAt - ISO date the record was checked or captured; empty or invalid text is stale
 * @param currentDate - time of the support check; an invalid date cannot establish fresh evidence
 * @returns `true` for invalid or not-yet-observed evidence; elapsed time never invalidates an observation
 */
function hookEvidenceObservationIsInvalid(
  observedAt: string,
  currentDate: Date,
): boolean {
  const observedMilliseconds = Date.parse(observedAt);
  const currentMilliseconds = currentDate.getTime();

  // Invalid dates cannot justify a fresh support badge for the user.
  if (Number.isNaN(observedMilliseconds) || Number.isNaN(currentMilliseconds)) {
    return true;
  }

  // Evidence recorded in the future cannot describe an observation the user can trust.
  return observedMilliseconds > currentMilliseconds;
}

/**
 * Classify current provider documentation without treating it as runtime delivery.
 * Use when a support screen explains whether an event is documented, absent, or stale.
 *
 * @param documentation - official-source record; `undefined` means no provider claim is available to users
 * @param currentDate - time of the support check; an invalid value makes the record stale
 * @returns documentation state; `absent` means the UI must not infer provider support
 */
function classifyProviderDocumentation(
  documentation: HookProviderDocumentationEvidence | undefined,
  currentDate: Date,
): HookProviderDocumentationState {
  // No official record means the UI can only show that support is unverified.
  if (!documentation) return "absent";

  // Invalid or future observations cannot establish documented support.
  if (hookEvidenceObservationIsInvalid(documentation.checkedAt, currentDate)) {
    return "stale";
  }

  // A current provider statement can describe support without proving the hook fired.
  if (documentation.isSupportDeclared) return "fresh-supported";

  // Current documentation that denies support keeps the event unavailable.
  return "fresh-unsupported";
}

/**
 * Classify live capture while keeping trust, observation, and delivery failures visible.
 * Use before setup or audit treats a provider event as live-supported.
 *
 * @param capture - exact provider capture; `undefined` means no runtime proof exists for this combination
 * @param currentDate - time of the support check; an invalid value makes the capture stale
 * @returns capture state; only `fresh-supported` may advance toward effective coverage
 */
function classifyProviderCapture(
  capture: HookProviderCaptureEvidence | undefined,
  currentDate: Date,
): HookProviderCaptureState {
  // Without a capture, documented support remains an unverified user-facing claim.
  if (!capture) return "absent";

  // Unreviewed checkout or provider config cannot establish trusted hook behavior.
  if (capture.trustState !== "trusted") return "untrusted";

  // A malformed or future capture cannot establish an observed provider result.
  if (hookEvidenceObservationIsInvalid(capture.capturedAt, currentDate)) {
    return "stale";
  }

  // A supported capture counts only when the intended result reached its destination.
  if (
    capture.supportOutcome === "supported" &&
    capture.resultDelivery === "delivered"
  ) {
    return "fresh-supported";
  }

  // A current negative capture keeps the provider unavailable without looking broken.
  if (capture.supportOutcome === "unsupported") return "fresh-unsupported";

  // Any other live result lacks enough delivery proof for a support claim.
  return "inconclusive";
}

/**
 * Assess documentation and live capture as independent provider-evidence layers.
 * Use when a user opens setup, audit, or hook status after provider metadata changes.
 *
 * @param evidenceRecord - versioned provider record; missing optional evidence keeps that layer `absent`
 * @param currentDate - time used to reject future observations; invalid dates make present evidence stale
 * @returns separate documentation and capture states; neither field is empty
 */
export function assessHookProviderEvidence(
  evidenceRecord: HookProviderEvidenceRecord,
  currentDate: Date,
): HookProviderEvidenceAssessment {
  return {
    documentation: classifyProviderDocumentation(
      evidenceRecord.documentation,
      currentDate,
    ),
    capture: classifyProviderCapture(evidenceRecord.capture, currentDate),
  };
}

/** Facts that move one selected hook from desired configuration to verified user coverage. */
export interface HookEffectiveStateFacts {
  isDesired: boolean;
  providerDocumentation: HookProviderDocumentationState;
  providerCapture: HookProviderCaptureState;
  isRegistered: boolean;
  isCurrentVersionInstalled: boolean;
  isTrusted: boolean;
  hasObservedRun: boolean;
  hasDeliveredResult: boolean;
  isScenarioVerified: boolean;
}

/** Status and severity rendered for one hook/provider combination. */
export interface HookEffectiveState {
  status:
    | "disabled"
    | "provider-undocumented"
    | "provider-documentation-stale"
    | "provider-documented-unsupported"
    | "provider-capture-absent"
    | "provider-capture-stale"
    | "provider-capture-earlier-build"
    | "provider-capture-untrusted"
    | "provider-capture-inconclusive"
    | "provider-live-unsupported"
    | "not-registered"
    | "installation-stale"
    | "runtime-untrusted"
    | "not-observed"
    | "result-undelivered"
    | "scenario-unverified"
    | "effective";
  severity: "neutral" | "warning" | "danger" | "success";
}

/**
 * Choose the first provider-evidence warning a hook status screen must explain.
 * Use after install checks, so a fixable local gap stays visible, and before runtime checks, so documentation never replaces a live result.
 *
 * @param stateFacts - current provider facts; absent or stale layers keep support unverified
 * @returns provider status, or `undefined` when the UI may continue to runtime checks; an earlier-build capture returns its own neutral status
 */
function classifyProviderEvidenceState(
  stateFacts: HookEffectiveStateFacts,
): HookEffectiveState | undefined {
  // Missing provider documentation leaves desired support unverified.
  if (stateFacts.providerDocumentation === "absent") {
    return { status: "provider-undocumented", severity: "warning" };
  }

  // Invalidated provider documentation asks for a source re-check before setup proceeds.
  if (stateFacts.providerDocumentation === "stale") {
    return { status: "provider-documentation-stale", severity: "warning" };
  }

  // A current provider statement that excludes the event keeps the hook unavailable.
  if (stateFacts.providerDocumentation === "fresh-unsupported") {
    return { status: "provider-documented-unsupported", severity: "warning" };
  }

  // Documentation without a live capture cannot become an effective support claim.
  if (stateFacts.providerCapture === "absent") {
    return { status: "provider-capture-absent", severity: "warning" };
  }

  // Invalidated capture evidence asks the user to re-verify the exact provider combination.
  if (stateFacts.providerCapture === "stale") {
    return { status: "provider-capture-stale", severity: "warning" };
  }

  // Delivery was proven on every recorded host before the hook files last changed. Nothing is known to be broken, so this is not a warning.
  if (stateFacts.providerCapture === "earlier-supported") {
    return { status: "provider-capture-earlier-build", severity: "neutral" };
  }

  // A capture that did not prove delivery remains explicitly inconclusive.
  if (stateFacts.providerCapture === "inconclusive") {
    return { status: "provider-capture-inconclusive", severity: "warning" };
  }

  // A current negative capture prevents registration from implying support.
  if (stateFacts.providerCapture === "fresh-unsupported") {
    return { status: "provider-live-unsupported", severity: "warning" };
  }

  // No provider gap means the UI can continue to runtime checks.
  return undefined;
}

/**
 * Choose the first local install or trust gap, shown before any provider-evidence warning.
 * Use when setup explains why a hook is not ready in this checkout.
 *
 * @param stateFacts - current project facts; false values identify the first local gap
 * @returns install status, or `undefined` when the UI may continue to provider-evidence checks
 */
function classifyInstalledHookState(
  stateFacts: HookEffectiveStateFacts,
): HookEffectiveState | undefined {
  // A supported provider event still needs a registration in the selected project.
  if (!stateFacts.isRegistered) {
    return { status: "not-registered", severity: "warning" };
  }

  // An outdated or incomplete install cannot run the hook version the UI describes.
  if (!stateFacts.isCurrentVersionInstalled) {
    return { status: "installation-stale", severity: "warning" };
  }

  // Untrusted installed code is a danger state even when its configuration is current.
  if (!stateFacts.isTrusted) {
    return { status: "runtime-untrusted", severity: "danger" };
  }

  // No install gap means the UI can continue to provider-evidence checks.
  return undefined;
}

/**
 * Choose the first runtime or delivery gap shown after a trusted hook is installed.
 * Use when audit explains whether the selected project received verified protection.
 *
 * @param stateFacts - observed runtime facts; false values identify missing user coverage
 * @returns runtime status, or `undefined` when every remaining user gate is proven
 */
function classifyObservedHookState(
  stateFacts: HookEffectiveStateFacts,
): HookEffectiveState | undefined {
  // A current registration without an observed run remains unverified for this project.
  if (!stateFacts.hasObservedRun) {
    return { status: "not-observed", severity: "warning" };
  }

  // A running hook whose result never reached its destination gives false assurance.
  if (!stateFacts.hasDeliveredResult) {
    return { status: "result-undelivered", severity: "danger" };
  }

  // Delivery without the expected allow, block, or feedback scenario still needs proof.
  if (!stateFacts.isScenarioVerified) {
    return { status: "scenario-unverified", severity: "warning" };
  }

  // No runtime gap means the UI can show the complete effective state.
  return undefined;
}

/**
 * Choose the first unmet support gate and the severity a user should see.
 * Use across setup, audit, and dashboard views so no surface skips a proof layer.
 *
 * @param stateFacts - desired and observed hook facts; false values keep users at the first unmet gate
 * @returns actionable status and severity; `effective` is returned only when every gate is satisfied, and delivery proven only on an earlier
 *   build stays apart from it as `provider-capture-earlier-build`
 */
export function classifyHookEffectiveState(
  stateFacts: HookEffectiveStateFacts,
): HookEffectiveState {
  // A user-disabled hook is neutral because no coverage was requested.
  if (!stateFacts.isDesired) return { status: "disabled", severity: "neutral" };

  // An untrusted live capture is dangerous because its result cannot justify execution, whatever the local state.
  if (stateFacts.providerCapture === "untrusted") {
    return { status: "provider-capture-untrusted", severity: "danger" };
  }

  const installedHookState = classifyInstalledHookState(stateFacts);

  // A missing, outdated or untrusted local install is fixable in this checkout, so it is shown before a provider warning.
  if (installedHookState) return installedHookState;

  const providerEvidenceState = classifyProviderEvidenceState(stateFacts);

  // A provider gap keeps a current local install from claiming coverage.
  if (providerEvidenceState) return providerEvidenceState;

  const observedHookState = classifyObservedHookState(stateFacts);

  // A runtime gap prevents the UI from showing a complete protection state.
  if (observedHookState) return observedHookState;

  // Every provider, install, trust, delivery, and scenario gate is proven.
  return { status: "effective", severity: "success" };
}

/** Provider-independent outcome produced before the final host adapter runs. */
export type HookResultOutcome =
  "pass" | "block" | "advisory" | "incomplete" | "unavailable";

/** Stable user-facing reasons shared by blocking, advisory, and diagnostic hooks. */
export type HookResultReasonCode =
  | "completed-clean"
  | "bounded-reentry-ended"
  | "coverage-gap-reentry-ended"
  | "binary-checks-completed"
  | "policy-blocked"
  | "findings-reported"
  | "coverage-incomplete"
  | "hook-disabled"
  | "provider-unsupported"
  | "hook-unavailable"
  | "execution-timeout"
  | "input-invalid"
  | "output-invalid"
  | "adapter-delivery-failed";

/** Counted coverage that distinguishes a full clean run from skipped user content. */
export interface HookResultCoverage {
  status: "complete" | "partial" | "none";
  attemptedUnits: number;
  completedUnits: number;
  skippedUnits: number;
}

/** One bounded finding shown to a user or translated into provider feedback. */
export interface HookResultFinding {
  code: string;
  message: string;
  target?: string;
}

/** Execution metadata needed to explain which hook and adapter produced the result. */
export interface HookResultExecution {
  hookVersion: string;
  provider: AgentId;
  providerMode: string;
  adapterName: string;
  adapterVersion: string;
  durationMs: number;
  failureClass?: "infrastructure";
  recovery?: HookStopRecovery;
  output?: HookOutputMeasurement;
  /** Aggregate child bytes; absent means no managed child measurement. The listed limits apply to each child. */
  childOutput?: HookOutputMeasurement;
}

/** Recovery metadata for the verified explicit user turn.
 *
 * Use to explain why infrastructure requested one retry or ended with incomplete coverage.
 */
interface HookStopRecovery {
  state: "retry-scheduled" | "exhausted" | "state-unavailable";
  failureCode: string;
}

/** Raw-byte measurements at the launcher boundary.
 *
 * Use exact totals after normal EOF; forced shutdown counts only bytes already observed.
 */
interface HookOutputMeasurement {
  envelopeLimitBytes: number;
  stderrRetentionLimitBytes: number;
  stderrFloodLimitBytes: number;
  providerLimitBytes: number;
  stdoutBytes: number;
  stderrBytes: number;
  areByteCountsExact: boolean;
  isStderrTruncated: boolean;
  failureStage?: "envelope" | "diagnostic-flood";
}

/** Finding counts retained or omitted at each output stage.
 *
 * Use these counts for a condensed reply; skipped files remain coverage gaps.
 */
interface HookFindingSummary {
  detectedFindings: number;
  envelopeOmittedFindings: number;
  presentationOmittedFindings: number;
  areDetailsShortened?: boolean;
}

/** Versioned provider-neutral result passed to one final provider adapter. */
export interface HookResultEnvelope {
  schema: typeof HOOK_RESULT_SCHEMA;
  hookId: string;
  event: HookLifecycleEvent;
  outcome: HookResultOutcome;
  coverage: HookResultCoverage;
  reasonCode: HookResultReasonCode;
  findings: HookResultFinding[];
  execution: HookResultExecution;
  summary?: HookFindingSummary;
  /** Distinct checked paths across repositories, counted before truncating the diagnostic list. */
  binaryFilesChecked?: number;
}

/**
 * Confirm coverage counts can describe real units of user content.
 * Use before an adapter displays scanned, completed, or skipped totals.
 *
 * @param coverage - counted hook work; fractional or negative values cannot describe UI totals
 * @returns `true` when every count is a non-negative integer; no count may be empty
 */
function hookCoverageCountsAreValid(coverage: HookResultCoverage): boolean {
  const userContentCounts = [
    coverage.attemptedUnits,
    coverage.completedUnits,
    coverage.skippedUnits,
  ];

  return userContentCounts.every(
    (userContentCount) =>
      Number.isInteger(userContentCount) && userContentCount >= 0,
  );
}

/**
 * Confirm a complete label agrees with the counts a user can inspect.
 * Use before a clean result reaches a provider adapter or dashboard badge.
 *
 * @param coverage - declared and counted work; partial or no coverage needs no complete-count check
 * @returns `true` when the label and counts agree, including non-complete user states
 */
function hookCompleteCoverageMatchesCounts(
  coverage: HookResultCoverage,
): boolean {
  // Partial or absent coverage is validated by its outcome instead of complete-count rules.
  if (coverage.status !== "complete") return true;

  return (
    coverage.completedUnits === coverage.attemptedUnits &&
    coverage.skippedUnits === 0
  );
}

/**
 * Validate the minimum result invariants before an adapter can show or enforce them.
 * Use when a hook finishes so incomplete work cannot be presented to users as a pass.
 *
 * @param hookResult - provider-neutral result; an empty findings list means no bounded detail is shown
 * @returns validation messages; an empty list means the result is safe to hand to an adapter
 */
export function validateHookResultEnvelope(
  hookResult: HookResultEnvelope,
): string[] {
  const validationMessages: string[] = [];

  // A pass badge is truthful only when every declared unit completed.
  if (
    hookResult.outcome === "pass" &&
    hookResult.coverage.status !== "complete"
  ) {
    validationMessages.push("pass requires complete coverage");
  }

  // The shared 20-item cap keeps hook feedback readable in every supported UI.
  if (hookResult.findings.length > HOOK_RESULT_FINDING_LIMIT) {
    validationMessages.push(
      `findings exceed the ${HOOK_RESULT_FINDING_LIMIT}-item limit`,
    );
  }

  // Oversized envelopes may be dropped by the host instead of reaching the user's agent.
  if (
    Buffer.byteLength(JSON.stringify(hookResult), "utf8") >
    HOOK_RESULT_ENVELOPE_LIMIT_BYTES
  ) {
    validationMessages.push(
      `result exceeds the ${HOOK_RESULT_ENVELOPE_LIMIT_BYTES}-byte limit`,
    );
  }

  // Negative or fractional counts cannot explain scanned and skipped user content.
  if (!hookCoverageCountsAreValid(hookResult.coverage)) {
    validationMessages.push("coverage counts must be non-negative integers");
  }

  // Completed and skipped work cannot exceed what the hook told the user it attempted.
  if (
    hookResult.coverage.completedUnits + hookResult.coverage.skippedUnits >
    hookResult.coverage.attemptedUnits
  ) {
    validationMessages.push("coverage counts exceed attempted units");
  }

  // Complete coverage means every attempted unit finished and none were skipped.
  if (!hookCompleteCoverageMatchesCounts(hookResult.coverage)) {
    validationMessages.push(
      "complete coverage must finish every attempted unit",
    );
  }
  const metadataReason = hookResultMetadataFailureReason(hookResult);
  // Invalid optional facts cannot authorize release or misstate omitted findings.
  if (metadataReason !== null) validationMessages.push(metadataReason);

  const reentryReason = coverageGapReentryFailureReason(hookResult);
  // A misused binary-gap terminal reason could present a block or an infrastructure retry as an ended replay.
  if (reentryReason !== null) validationMessages.push(reentryReason);

  // An empty list lets the final adapter preserve this result for the user.
  return validationMessages;
}

/** Invariant: one diagnostic per limited repository up to the cap, with at least one file per repository.
 *
 * @param result - result with validated coverage and findings
 * @returns true when every limited repository has a diagnostic, up to the shared cap
 */
function hasBinaryCheckEvidence(result: HookResultEnvelope): boolean {
  const { binaryFilesChecked, coverage, findings } = result;
  return (
    typeof binaryFilesChecked === "number" &&
    Number.isSafeInteger(binaryFilesChecked) &&
    binaryFilesChecked >= coverage.skippedUnits &&
    coverage.skippedUnits > 0 &&
    coverage.completedUnits + coverage.skippedUnits ===
      coverage.attemptedUnits &&
    coverage.status === (coverage.completedUnits === 0 ? "none" : "partial") &&
    findings.length ===
      Math.min(coverage.skippedUnits, HOOK_RESULT_FINDING_LIMIT) &&
    findings.every((finding) => finding.code === "binary-checked")
  );
}

// A failed capture or recovery attempt cannot establish a completed binary check.
function hasUnfinishedExecution(execution: HookResultExecution): boolean {
  return (
    execution.failureClass !== undefined ||
    execution.recovery !== undefined ||
    execution.output?.failureStage !== undefined ||
    execution.childOutput?.failureStage !== undefined
  );
}

/** Refuse limited delivery when a failure, omitted hazard or another hook contradicts the check.
 *
 * @param result - neutral hook result including any binary completion evidence
 * @returns a diagnostic for contradictory evidence, otherwise null
 */
function binaryCheckFailureReason(result: HookResultEnvelope): string | null {
  if (result.reasonCode !== "binary-checks-completed")
    return result.binaryFilesChecked === undefined
      ? null
      : "unexpected binary check count";
  return result.hookId === "post-turn-safety" &&
    result.event === "turn-stop" &&
    result.outcome === "incomplete" &&
    result.summary === undefined &&
    !hasUnfinishedExecution(result.execution) &&
    hasBinaryCheckEvidence(result)
    ? null
    : "binary checks require a verified incomplete Stop without findings or recovery";
}

/** Keep an ended binary-gap replay incomplete and outside the infrastructure allowance, as the runtime decoder does.
 *
 * @param hookResult - Neutral result; any other reason code passes this check unchanged.
 * @returns Rejection reason, or null when the reason is absent or used as an incomplete result.
 */
function coverageGapReentryFailureReason(
  hookResult: HookResultEnvelope,
): string | null {
  if (hookResult.reasonCode !== "coverage-gap-reentry-ended") return null;
  const execution = hookResult.execution;
  return hookResult.outcome === "incomplete" &&
    execution.failureClass === undefined &&
    execution.recovery === undefined
    ? null
    : "coverage-gap-reentry-ended requires an incomplete result without infrastructure recovery";
}

/** Validate supplied output and recovery facts with the same meaning as the managed runtime.
 *
 * @param hookResult - Neutral result; missing optional metadata keeps legacy validation.
 * @returns Rejection reason, or null when byte counts, omissions and recovery outcomes agree.
 */
function hookResultMetadataFailureReason(
  hookResult: HookResultEnvelope,
): string | null {
  const failureClass: unknown = hookResult.execution.failureClass;
  // Only a fixed infrastructure label qualifies incomplete Stop recovery.
  if (failureClass !== undefined && failureClass !== "infrastructure")
    return "execution failure class is invalid";
  return (
    stopRecoveryMetadataFailureReason(hookResult) ??
    hookOutputMetadataFailureReason(hookResult) ??
    findingSummaryFailureReason(hookResult) ??
    binaryCheckFailureReason(hookResult)
  );
}

/** Reject recovery facts that could release a genuine finding or misstate an exhausted turn.
 *
 * @param hookResult - Neutral result; absent optional facts preserve the legacy contract.
 * @returns Rejection reason, or null when supplied facts agree.
 */
function stopRecoveryMetadataFailureReason(
  hookResult: HookResultEnvelope,
): string | null {
  const execution = hookResult.execution;
  const recovery: unknown = execution.recovery;
  // Older results carry no recovery facts and retain their existing outcome.
  if (recovery === undefined) return null;
  // Recovery cannot release a genuine block, another event or an unverified provider.
  if (
    !stopRecoveryShapeIsValid(recovery) ||
    execution.failureClass !== "infrastructure" ||
    execution.provider !== "codex" ||
    hookResult.event !== "turn-stop" ||
    !["unavailable", "incomplete"].includes(hookResult.outcome)
  )
    return "execution recovery metadata is invalid";
  return stopRecoveryOutcomeFailureReason(hookResult, recovery);
}

/** Keep an exhausted or inaccessible retry distinct from a clean safety scan.
 *
 * @param hookResult - Neutral Stop result whose recovery shape has already been checked.
 * @param recovery - Validated retry state; retry-scheduled has no terminal-outcome constraint.
 * @returns Rejection reason, or null when the visible outcome matches that retry state.
 */
function stopRecoveryOutcomeFailureReason(
  hookResult: HookResultEnvelope,
  recovery: HookStopRecovery,
): string | null {
  // A spent allowance ends with incomplete coverage and its explicit terminal reason.
  if (
    recovery.state === "exhausted" &&
    (hookResult.outcome !== "incomplete" ||
      hookResult.reasonCode !== "bounded-reentry-ended")
  )
    return "execution recovery outcome is invalid";
  // Inaccessible state cannot claim exhaustion or a successful scan.
  if (
    recovery.state === "state-unavailable" &&
    hookResult.outcome !== "unavailable"
  )
    return "execution recovery outcome is invalid";
  return null;
}

/** Check the small recovery record before its state can affect the user's Stop outcome.
 *
 * @param recovery - Untrusted optional record; null or non-object values cannot describe a retry.
 * @returns True when the state and fixed failure code have the supported shape.
 */
function stopRecoveryShapeIsValid(
  recovery: unknown,
): recovery is HookStopRecovery {
  // Damaged metadata cannot authorize the agent to end its safety retry.
  if (recovery === null || typeof recovery !== "object") return false;
  const fields = recovery as Record<string, unknown>;
  return (
    typeof fields.state === "string" &&
    ["retry-scheduled", "exhausted", "state-unavailable"].includes(
      fields.state,
    ) &&
    typeof fields.failureCode === "string" &&
    fields.failureCode.length <= STOP_RECOVERY_FAILURE_CODE_LIMIT &&
    /^[a-z]+(?:-[a-z]+)*$/u.test(fields.failureCode)
  );
}

/** Check raw-byte facts before the user sees an exact or lower-bound output summary.
 *
 * @param hookResult - Neutral result; absent optional facts preserve the legacy contract.
 * @returns Rejection reason, or null when supplied facts agree.
 */
function hookOutputMetadataFailureReason(
  hookResult: HookResultEnvelope,
): string | null {
  // Outer and aggregate child measurements name their own byte stage; either may be absent for older hooks.
  for (const output of [
    hookResult.execution.output,
    hookResult.execution.childOutput,
  ]) {
    // Raw byte totals describe what arrived, with exactness only after normal stream completion.
    if (output !== undefined && !hookOutputShapeIsValid(output))
      return "execution output metadata is invalid";
  }
  return null;
}

/** Check measured byte facts before a reply describes output as exact, shortened or interrupted.
 *
 * @param output - Untrusted measurement; null cannot describe a completed child stream.
 * @returns True when counts, stage and limits match the managed capture contract.
 */
function hookOutputShapeIsValid(output: unknown): boolean {
  // Missing stream facts cannot justify byte counts shown beside a user's safety result.
  if (output === null || typeof output !== "object") return false;
  const fields = output as Record<string, unknown>;
  const expectedLimits = {
    envelopeLimitBytes: HOOK_RESULT_ENVELOPE_LIMIT_BYTES,
    stderrRetentionLimitBytes: HOOK_STDERR_RETENTION_LIMIT_BYTES,
    stderrFloodLimitBytes: HOOK_STDERR_FLOOD_LIMIT_BYTES,
    providerLimitBytes: HOOK_RESULT_OUTPUT_LIMIT_BYTES,
  };
  return (
    Object.entries(expectedLimits).every(
      ([name, limit]) => fields[name] === limit,
    ) &&
    [fields.stdoutBytes, fields.stderrBytes].every(
      (count) =>
        typeof count === "number" && Number.isSafeInteger(count) && count >= 0,
    ) &&
    typeof fields.areByteCountsExact === "boolean" &&
    typeof fields.isStderrTruncated === "boolean" &&
    (fields.failureStage === undefined ||
      (typeof fields.failureStage === "string" &&
        ["envelope", "diagnostic-flood"].includes(fields.failureStage)))
  );
}

/** Keep omitted findings distinct from skipped coverage and count each omission once.
 *
 * @param hookResult - Neutral result; absent optional facts preserve the legacy contract.
 * @returns Rejection reason, or null when supplied facts agree.
 */
function findingSummaryFailureReason(
  hookResult: HookResultEnvelope,
): string | null {
  const summary: unknown = hookResult.summary;
  // Older results omit the summary and retain their original finding list.
  if (summary === undefined) return null;
  // A damaged summary cannot explain how many findings were omitted from the user's reply.
  if (summary === null || typeof summary !== "object")
    return "result summary metadata is invalid";
  const fields = summary as Record<string, unknown>;
  // Each omitted finding belongs to one stage; a skipped file cannot inflate this count.
  if (
    ![
      fields.detectedFindings,
      fields.envelopeOmittedFindings,
      fields.presentationOmittedFindings,
    ].every(
      (count) =>
        typeof count === "number" && Number.isSafeInteger(count) && count >= 0,
    ) ||
    fields.detectedFindings !==
      hookResult.findings.length +
        (fields.envelopeOmittedFindings as number) +
        (fields.presentationOmittedFindings as number) ||
    (fields.areDetailsShortened !== undefined &&
      typeof fields.areDetailsShortened !== "boolean")
  )
    return "result summary metadata is invalid";
  return null;
}
