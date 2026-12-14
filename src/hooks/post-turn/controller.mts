/**
 * Coordinates post-turn safety checks from a selected project that contains separate Git roots.
 *
 * Use when the agent ends a turn and the user has configured explicit scan roots.
 * The agent receives the combined result for those roots within one time budget.
 */
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { detachHookHelper } from "../process-tree.mjs";
import { binaryCheckWarning, type PostTurnContext } from "./context.mjs";
import type * as NativeHookSupervisor from "../hook-supervisor.mjs";
import { clearStopReentryState } from "./recovery.mjs";

const resultSchema = "goat-flow.hook-result.v1";
const allowedOutcomes = new Set<unknown>([
  "pass",
  "block",
  "advisory",
  "incomplete",
  "unavailable",
]);
const allowedCoverage = new Set<unknown>(["complete", "partial", "none"]);
const terminalReasons = ["bounded-reentry-ended", "binary-checks-completed"];

/** Identity that every accepted child result must share with its parent Stop. */
interface ControllerIdentity {
  provider: string;
  hookVersion: string;
  adapterVersion: string;
}

/** Child stream sizes and evidence of truncation or incomplete capture. */
interface OutputMeasurement {
  stdoutBytes: number;
  stderrBytes: number;
  areByteCountsExact: boolean;
  isStderrTruncated: boolean;
}

/** An individual child finding before its target is attributed to the configured root. */
interface ChildFinding {
  code: string;
  message: string;
  target?: string;
}

/** The scanner result schema accepted from a child, including coverage and retained diagnostics. */
interface ChildResult {
  schema: string;
  hookId: string;
  event: string;
  outcome: string;
  coverage: {
    status: string;
    attemptedUnits: number;
    completedUnits: number;
    skippedUnits: number;
  };
  reasonCode: string;
  binaryFilesChecked?: number;
  findings: ChildFinding[];
  summary?: { detectedFindings?: number; envelopeOmittedFindings?: number };
  execution: Record<string, unknown> & {
    failureClass?: string;
    output?: OutputMeasurement;
  };
}

/** Child process evidence kept separate from a validated scanner verdict. */
interface ChildExecution {
  status: number | null;
  stdout?: string;
  stderr?: string;
  error?: NodeJS.ErrnoException | undefined;
  launchError?: unknown;
  timedOut?: boolean;
  hasExceededOutputLimit?: boolean;
  hasInvalidUtf8Output?: boolean;
  output?: OutputMeasurement | undefined;
}

/** Shared result compaction and byte-budget constants for a managed controller. */
interface ManagedRuntime {
  compactHookResultEnvelope(result: unknown): unknown;
  HOOK_RESULT_ENVELOPE_LIMIT_BYTES: number;
  HOOK_STDERR_RETENTION_LIMIT_BYTES: number;
  HOOK_STDERR_FLOOD_LIMIT_BYTES: number;
  HOOK_RESULT_OUTPUT_LIMIT_BYTES: number;
}

/** Resolved per-turn scanner, provider identity and total deadline shared by all children. */
interface ControllerSettings {
  identity: ControllerIdentity;
  environment: NodeJS.ProcessEnv;
  scannerScript: string;
  startedAt: number;
  maximumMilliseconds: number;
  childPayload: string;
  managed: {
    runtime: ManagedRuntime;
    supervisor: typeof NativeHookSupervisor;
  } | null;
}

/** One validated repository root paired with its configured display name. */
interface ScanUnit {
  name: string;
  root: string;
}

/** Child result paired with the name that identifies its findings in the aggregate. */
interface NamedResult {
  name: string;
  result: ChildResult;
}

/** Controller exit status and any provider stdout. */
interface ControllerRun {
  status: number;
  stdout: string;
}

/** Verified Stop context and selected controller workspace supplied by the caller. */
export interface ControllerOptions {
  controllerRoot: string;
  parentMigrated: boolean;
  sessionFingerprint: string;
  stopHookActive: boolean;
  hookVersion: string;
  environment: NodeJS.ProcessEnv;
}

/** Require an object before reading result fields that support the child scanner's findings and coverage. */
function isRecord(
  candidateRecord: unknown,
): candidateRecord is Record<string, unknown> {
  return (
    candidateRecord !== null &&
    typeof candidateRecord === "object" &&
    !Array.isArray(candidateRecord)
  );
}

/** Reject blank finding fields and blank root paths so Stop feedback describes a real finding or scan target. */
function isNonEmptyText(candidateText: unknown): boolean {
  return typeof candidateText === "string" && candidateText.trim().length > 0;
}

// Represent a declared repository that could not be scanned, preserving unavailable coverage for the user.
function syntheticResult(
  identity: ControllerIdentity,
  reasonCode: string,
  message: string,
): ChildResult {
  const isInfrastructure =
    reasonCode === "hook-unavailable" || reasonCode === "execution-timeout";
  return {
    schema: resultSchema,
    hookId: "post-turn-safety",
    event: "turn-stop",
    outcome: isInfrastructure ? "unavailable" : "incomplete",
    coverage: {
      status: "none",
      attemptedUnits: 1,
      completedUnits: 0,
      skippedUnits: 1,
    },
    reasonCode,
    // Whole-child scope uses the same target a real child reports, so aggregation prefixes it once.
    findings: [{ code: reasonCode, message, target: "project" }],
    execution: {
      hookVersion: identity.hookVersion,
      provider: identity.provider,
      providerMode: "controller-child",
      adapterName: `${identity.provider}-turn-stop`,
      adapterVersion: identity.adapterVersion,
      durationMs: 0,
      ...(isInfrastructure ? { failureClass: "infrastructure" } : {}),
    },
  };
}

// Coverage must use the user's complete, partial or unavailable states for exactly one whole repository.
function isValidChildCoverage(coverage: unknown): boolean {
  // Missing coverage facts cannot turn an unscanned repository into completed work.
  if (!isRecord(coverage) || !allowedCoverage.has(coverage.status))
    return false;
  const { attemptedUnits, completedUnits, skippedUnits } = coverage;
  // Repository counts must describe whole scan units, not fractional or missing work.
  if (![attemptedUnits, completedUnits, skippedUnits].every(Number.isInteger))
    return false;
  const completed = completedUnits as number;
  const skipped = skippedUnits as number;
  // This child owns one repository and cannot claim negative work or more than that repository.
  return (
    attemptedUnits === 1 &&
    completed >= 0 &&
    skipped >= 0 &&
    completed + skipped <= 1
  );
}

/**
 * Each retained finding needs a readable code, message and any supplied target.
 *
 * The result schema requires a nonempty code and message, and a nonempty target when present.
 */
function isValidChildFinding(finding: unknown): boolean {
  return (
    isRecord(finding) &&
    isNonEmptyText(finding.code) &&
    isNonEmptyText(finding.message) &&
    (finding.target === undefined || isNonEmptyText(finding.target))
  );
}

// A response from another hook or event, or without a known decision and reason, cannot explain this repository's result.
function isThisHookDecision(decision: Record<string, unknown>): boolean {
  return (
    decision.schema === resultSchema &&
    decision.hookId === "post-turn-safety" &&
    decision.event === "turn-stop" &&
    allowedOutcomes.has(decision.outcome) &&
    typeof decision.reasonCode === "string"
  );
}

// A limited child accounts for exactly one repository, regardless of how many paths it checked.
function hasCompletedBinaryChecks(child: ChildResult): boolean {
  return (
    child.outcome === "incomplete" &&
    child.coverage.status === "none" &&
    child.coverage.skippedUnits === 1 &&
    Number.isSafeInteger(child.binaryFilesChecked) &&
    (child.binaryFilesChecked ?? 0) > 0 &&
    child.findings.length === 1 &&
    child.findings[0]?.code === "binary-checked"
  );
}

// A child with a failed capture or recovery state cannot certify a completed check.
function hasChildFailure(child: ChildResult): boolean {
  const { execution } = child;
  return (
    execution.failureClass !== undefined ||
    execution.recovery !== undefined ||
    (isRecord(execution.output) &&
      execution.output.failureStage !== undefined) ||
    (isRecord(execution.childOutput) &&
      execution.childOutput.failureStage !== undefined)
  );
}

// A contradictory pass must not let another root's binary warning end the whole workspace's Stop.
function childDecisionIsConsistent(child: ChildResult): boolean {
  const limited = child.reasonCode === "binary-checks-completed";
  if (!limited && child.outcome !== "pass")
    return child.binaryFilesChecked === undefined;
  if (child.summary !== undefined || hasChildFailure(child)) return false;
  if (limited) return hasCompletedBinaryChecks(child);
  return (
    child.reasonCode === "completed-clean" &&
    child.coverage.status === "complete" &&
    child.coverage.completedUnits === 1 &&
    child.findings.length === 0 &&
    child.binaryFilesChecked === undefined
  );
}

// Accept only the expected scanner contract before a child can contribute coverage or findings.
function isValidChildResult(
  childReply: unknown,
  identity: ControllerIdentity,
): childReply is ChildResult {
  // Empty or non-object output cannot describe a completed repository scan.
  if (!isRecord(childReply) || !isThisHookDecision(childReply)) return false;
  // The child must supply a bounded finding list before its details reach provider feedback.
  const findings = childReply.findings;
  if (!Array.isArray(findings) || findings.length > 20) return false;
  const execution = childReply.execution;
  return (
    isValidChildCoverage(childReply.coverage) &&
    findings.every(isValidChildFinding) &&
    isRecord(execution) &&
    execution.provider === identity.provider &&
    execution.hookVersion === identity.hookVersion
  );
}

// Name the declared repository beside each finding so the user knows which project needs repair.
function prefixTarget(childName: string, target: string | undefined): string {
  // A project-level finding needs only its declared repository name.
  if (typeof target !== "string" || target === "project") return childName;
  return `${childName}/${target}`;
}

// Read the saved root list with the same YAML semantics as the CLI config reader.
function configuredScanRoots(
  controllerRoot: string,
  yaml: { load(text: string): unknown },
): string[] | null {
  try {
    const config = yaml.load(
      readFileSync(join(controllerRoot, ".goat-flow", "config.yaml"), "utf8"),
    ) as {
      hooks?: Record<string, { "scan-roots"?: unknown } | undefined>;
    } | null;
    const roots = config?.hooks?.["post-turn-safety"]?.["scan-roots"];
    return Array.isArray(roots) &&
      roots.length > 0 &&
      roots.every((root) => isNonEmptyText(root))
      ? (roots as string[])
      : null;
  } catch {
    // Invalid YAML after a user edits config cannot establish scan roots; leave controller coverage unavailable.
    return null;
  }
}

// Parent traversal and other drives cannot widen the user-approved repository set.
function staysInside(relativePath: string): boolean {
  return !(
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    isAbsolute(relativePath)
  );
}

/** Recognize Windows short-path aliases only when both resolved paths identify one directory. */
function samePhysicalDirectory(left: string | null, right: string): boolean {
  if (left === null) return false;
  if (relative(left, right) === "" && relative(right, left) === "") return true;
  try {
    const leftIdentity = statSync(left, { bigint: true });
    const rightIdentity = statSync(right, { bigint: true });
    return (
      leftIdentity.isDirectory() &&
      rightIdentity.isDirectory() &&
      leftIdentity.ino !== 0n &&
      leftIdentity.dev === rightIdentity.dev &&
      leftIdentity.ino === rightIdentity.ino
    );
  } catch {
    // Missing or unreadable identities cannot establish that two aliases name the same directory.
    return false;
  }
}

/**
 * Each root must name a whole Git repository rather than part of a different checkout.
 *
 * Spawns a bounded Git root query and resolves the resulting directory's physical path.
 */
function gitTopLevel(directory: string, maximumMilliseconds: number) {
  const rootLookup = spawnSync(
    "git",
    ["-C", directory, "rev-parse", "--show-toplevel"],
    {
      encoding: "utf8",
      timeout: Math.min(maximumMilliseconds, 5000),
      windowsHide: true,
    },
  );
  // Failed Git lookup cannot establish scanned coverage for this configured root.
  if (rootLookup.error || rootLookup.status !== 0) return null;
  if (rootLookup.stdout.trim().length === 0) return null;
  try {
    return realpathSync(rootLookup.stdout.trim());
  } catch {
    // A repository moved after Git lookup cannot establish a verified root for this scan.
    return null;
  }
}

// Verify one declared repository stays inside the selected controller workspace.
function resolveScanUnit(
  controllerRoot: string,
  configuredRoot: string,
  maximumMilliseconds: number,
): ScanUnit | null {
  // Empty or absolute paths cannot redirect this controller scan outside its selected workspace.
  if (
    configuredRoot.length === 0 ||
    isAbsolute(configuredRoot) ||
    /^[A-Za-z]:[\\/]/u.test(configuredRoot) ||
    /^\\\\/u.test(configuredRoot)
  )
    return null;
  const childPath = resolve(controllerRoot, configuredRoot);
  if (!staysInside(relative(controllerRoot, childPath))) return null;
  let childRealPath: string;
  try {
    childRealPath = realpathSync(childPath);
    // A listed file cannot stand in for a repository directory.
    if (!statSync(childRealPath).isDirectory()) return null;
  } catch {
    // A configured repository may have been removed or become unreadable before this Stop scan.
    return null;
  }
  const physicalRelative = relative(controllerRoot, childRealPath);
  // Linked paths must also remain physically inside the selected workspace.
  if (!staysInside(physicalRelative)) return null;
  if (
    !samePhysicalDirectory(
      gitTopLevel(childRealPath, maximumMilliseconds),
      childRealPath,
    )
  )
    return null;
  return { name: physicalRelative.split(sep).join("/"), root: childRealPath };
}

/**
 * Resolve the installed scanner, managed result channel and shared time budget once per turn.
 *
 * @param options - controller workspace, provider environment and validated Stop identity
 * @returns settings reused unchanged for each configured root
 */
async function controllerSettings(
  options: ControllerOptions,
): Promise<ControllerSettings> {
  const startedAt = Date.now();
  const environment = options.environment;
  // Empty settings fall back like unset ones, as in the Bash controller, so these defaults use || rather than ??.
  const provider = environment.GOAT_FLOW_HOOK_PROVIDER || "claude";
  const configuredSeconds = Number(
    environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS || "60",
  );
  const managed = options.parentMigrated
    ? {
        runtime: (await import(
          new URL("../hook-launch-runtime.mjs", import.meta.url).href
        )) as ManagedRuntime,
        supervisor: await import("../hook-supervisor.mjs"),
      }
    : null;
  return {
    identity: {
      provider,
      hookVersion: options.hookVersion || "unknown",
      adapterVersion: environment.GOAT_FLOW_HOOK_ADAPTER_VERSION || "1",
    },
    environment,
    // Each Node child derives its installed sibling modules from this entrypoint.
    scannerScript: fileURLToPath(
      new URL("../post-turn-safety.mjs", import.meta.url),
    ),
    startedAt,
    maximumMilliseconds:
      Number.isInteger(configuredSeconds) && configuredSeconds > 0
        ? configuredSeconds * 1000
        : 60_000,
    childPayload:
      options.sessionFingerprint.length > 0
        ? JSON.stringify({
            session_id: options.sessionFingerprint,
            hook_event_name: "Stop",
            stop_hook_active: options.stopHookActive,
          })
        : "",
    managed,
  };
}

/**
 * Run the Stop safety scan for one configured Git root before the turn's remaining time expires.
 *
 * Spawns the Stop scanner at the configured root and sends it the bounded child payload.
 *
 * @returns The scan result and diagnostics. A null status means no normal exit, and empty streams give no report or diagnostic text.
 */
async function runControllerChild(
  settings: ControllerSettings,
  scanUnit: ScanUnit,
  remainingMilliseconds: number,
): Promise<ChildExecution> {
  const childEnvironment = {
    ...settings.environment,
    GOAT_FLOW_HOOK_PROVIDER: settings.identity.provider,
    GOAT_FLOW_HOOK_EVENT: "turn-stop",
    GOAT_FLOW_HOOK_PROVIDER_MODE: "controller-child",
    GOAT_FLOW_HOOK_ADAPTER_VERSION: settings.identity.adapterVersion,
    GOAT_FLOW_HOOK_RESULT_PROTOCOL: resultSchema,
    GOAT_FLOW_POST_TURN_CONTROLLER_CHILD: "1",
    GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS: String(
      Math.max(1, Math.ceil(remainingMilliseconds / 1000)),
    ),
  };
  // An installed hook accounts for each scan's output and can stop its workers if the turn runs out of time.
  if (settings.managed !== null) {
    const detached = detachHookHelper(childEnvironment);
    const child = spawn(
      process.execPath,
      [settings.scannerScript, "--root", scanUnit.root],
      {
        cwd: scanUnit.root,
        env: childEnvironment,
        detached,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      },
    );
    // For example, a root that became invalid after setup may be rejected before the scanner reads the turn event.
    child.stdin.on("error", () => undefined);
    child.stdin.end(settings.childPayload);
    const execution =
      await settings.managed.supervisor.captureHookProcessUntilDeadline(
        child,
        { ...childEnvironment, GOAT_FLOW_HOOK_PROVIDER_MODE: "managed" },
        remainingMilliseconds,
        process.platform,
        true,
        { ownsProcessGroup: detached },
      );
    // Relay any retained diagnostics that explain this root's scan result.
    if (execution.stderr) process.stderr.write(execution.stderr);
    return execution;
  }
  // A direct run still returns status, output, and startup errors for the scan, with no combined byte report.
  const { status, stdout, stderr, error } = spawnSync(
    process.execPath,
    [settings.scannerScript, "--root", scanUnit.root],
    {
      cwd: scanUnit.root,
      encoding: "utf8",
      input: settings.childPayload,
      env: childEnvironment,
      timeout: remainingMilliseconds,
      windowsHide: true,
      maxBuffer: 65_536,
    },
  );
  return { status, stdout, stderr, error };
}

// An unfinished, flooded or unstarted child has no complete result to aggregate, even if JSON appeared first.
function abortedChildResult(
  execution: ChildExecution,
  identity: ControllerIdentity,
): ChildResult {
  const reasonCode =
    execution.timedOut || execution.error?.code === "ETIMEDOUT"
      ? "execution-timeout"
      : "hook-unavailable";
  const hasOutputOverflow =
    execution.hasExceededOutputLimit || execution.error?.code === "ENOBUFS";
  let message = "Child safety scan could not start";
  if (reasonCode === "execution-timeout")
    message = "Child safety scan exceeded the controller deadline";
  else if (hasOutputOverflow)
    message = "Child safety scan exceeded its output limit";
  return syntheticResult(identity, reasonCode, message);
}

/**
 * Treat empty or partial JSON as an unavailable scanner reply.
 *
 * @param stdout - captured structured output from one scanner process
 * @returns decoded output for schema validation, or null when no readable envelope exists
 */
function parseChildResult(stdout: string | undefined): unknown {
  try {
    return JSON.parse((stdout ?? "").trim());
  } catch {
    // A child that emits empty or partial JSON cannot report a completed repository scan.
    return null;
  }
}

/**
 * Require successful execution and a matching result schema before counting child coverage.
 *
 * @param execution - bounded scanner process result and capture measurements
 * @param identity - provider and hook identity the result must match
 * @returns the validated scan result or a synthetic failure with any trusted output measurements
 */
function childResultFrom(
  execution: ChildExecution,
  identity: ControllerIdentity,
): ChildResult {
  let result: ChildResult;
  if (
    execution.error ||
    execution.launchError ||
    execution.timedOut ||
    execution.hasExceededOutputLimit
  ) {
    result = abortedChildResult(execution, identity);
  } else {
    const parsed = parseChildResult(execution.stdout);
    // A failed or malformed child cannot contribute a clean repository result.
    result =
      execution.status === 0 &&
      !execution.hasInvalidUtf8Output &&
      isValidChildResult(parsed, identity) &&
      childDecisionIsConsistent(parsed)
        ? parsed
        : syntheticResult(
            identity,
            "hook-unavailable",
            "Child safety scan did not return a valid result",
          );
  }
  // Retained byte counts disclose truncation; aborted counts are lower bounds and never become findings.
  if (execution.output) result.execution.output = execution.output;
  return result;
}

/**
 * Give each configured root the remainder of the controller's shared deadline.
 *
 * @param settings - controller settings anchored to the turn's original start time
 * @param scanUnit - validated root selected for this scan
 * @returns the child's result, or a timeout outcome for a root that could not start
 */
async function scanControllerChild(
  settings: ControllerSettings,
  scanUnit: ScanUnit,
): Promise<ChildResult> {
  const remainingMilliseconds =
    settings.maximumMilliseconds - (Date.now() - settings.startedAt);
  // The shared deadline leaves this repository unscanned and must remain visible as incomplete work.
  if (remainingMilliseconds <= 0)
    return syntheticResult(
      settings.identity,
      "execution-timeout",
      "Controller safety-scan budget expired before this child ran",
    );
  return childResultFrom(
    await runControllerChild(settings, scanUnit, remainingMilliseconds),
    settings.identity,
  );
}

/**
 * A blocked child determines the verdict before incomplete or unavailable coverage is considered.
 *
 * @param childResults - all root results in configured order
 * @returns the combined outcome and the most specific reason supported by all relevant children
 */
function aggregateDecision(childResults: NamedResult[]) {
  const outcomes = childResults.map((child) => child.result.outcome);
  const nonPassResults = childResults.filter(
    (child) => child.result.outcome !== "pass",
  );
  // A genuine child finding determines the controller block even when another root was unavailable.
  if (outcomes.includes("block"))
    return { outcome: "block", reasonCode: "policy-blocked" };
  // An unavailable child prevents a clean aggregate even when the other declared repositories passed.
  if (outcomes.includes("unavailable"))
    return { outcome: "unavailable", reasonCode: "hook-unavailable" };
  if (nonPassResults.length === 0)
    return { outcome: "pass", reasonCode: "completed-clean" };
  // Remaining incomplete or advisory children keep their non-clean outcome; a terminal reason survives only when every one shares it.
  const outcome = outcomes.includes("incomplete") ? "incomplete" : "advisory";
  const sharedTerminalReason = terminalReasons.find((terminalReason) =>
    nonPassResults.every(
      (child) =>
        child.result.outcome === "incomplete" &&
        child.result.reasonCode === terminalReason,
    ),
  );
  let reasonCode = "coverage-incomplete";
  if (sharedTerminalReason !== undefined) reasonCode = sharedTerminalReason;
  else if (outcome === "advisory") reasonCode = "findings-reported";
  return { outcome, reasonCode };
}

// Shared runtime limits keep a future budget change from invalidating every controller aggregate.
function childOutputSummary(
  childResults: NamedResult[],
  runtime: ManagedRuntime | undefined,
) {
  const measurements = childResults
    .map((child) => child.result.execution.output)
    .filter((output): output is OutputMeasurement => output !== undefined);
  if (runtime === undefined || measurements.length === 0) return null;
  return {
    envelopeLimitBytes: runtime.HOOK_RESULT_ENVELOPE_LIMIT_BYTES,
    stderrRetentionLimitBytes: runtime.HOOK_STDERR_RETENTION_LIMIT_BYTES,
    stderrFloodLimitBytes: runtime.HOOK_STDERR_FLOOD_LIMIT_BYTES,
    providerLimitBytes: runtime.HOOK_RESULT_OUTPUT_LIMIT_BYTES,
    stdoutBytes: measurements.reduce(
      (sum, output) => sum + output.stdoutBytes,
      0,
    ),
    stderrBytes: measurements.reduce(
      (sum, output) => sum + output.stderrBytes,
      0,
    ),
    areByteCountsExact:
      measurements.length === childResults.length &&
      measurements.every((output) => output.areByteCountsExact),
    isStderrTruncated: measurements.some((output) => output.isStderrTruncated),
  };
}

/**
 * Keep outcome-deciding findings first so the user sees why the aggregate blocks; preserve declared order for all remaining details.
 *
 * Stable ordering keeps outcome-deciding findings first and preserves the configured root order within each group.
 */
function aggregateFindings(childResults: NamedResult[], outcome: string) {
  const collected = childResults.flatMap((child) =>
    child.result.findings.map((finding) => ({
      // A blocking root can also report coverage gaps. Keep hazards from every root ahead of those gaps.
      isDecisive:
        child.result.outcome === outcome &&
        finding.code !== "binary-checked" &&
        (outcome !== "block" || finding.code !== "coverage-gap"),
      finding: {
        code: finding.code,
        message: finding.message,
        target: prefixTarget(child.name, finding.target),
      },
    })),
  );
  const findings = [
    ...collected.filter((entry) => entry.isDecisive),
    ...collected.filter((entry) => !entry.isDecisive),
  ]
    .slice(0, 20)
    .map((entry) => entry.finding);
  const summary = {
    detectedFindings: childResults.reduce(
      (total, child) =>
        total +
        (child.result.summary?.detectedFindings ??
          child.result.findings.length),
      0,
    ),
    envelopeOmittedFindings:
      childResults.reduce(
        (total, child) =>
          total + (child.result.summary?.envelopeOmittedFindings ?? 0),
        0,
      ) +
      collected.length -
      findings.length,
    presentationOmittedFindings: 0,
  };
  return { findings, summary };
}

/**
 * Combine child coverage and retained findings into one provider result for this turn.
 *
 * @param childResults - validated or synthetic results covering the configured roots
 * @param settings - controller identity, output budget, and shared start time
 * @returns the managed result envelope before the shared compaction step
 */
function aggregateResult(
  childResults: NamedResult[],
  settings: ControllerSettings,
) {
  const coverage = childResults.reduce(
    (total, child) => ({
      attemptedUnits:
        total.attemptedUnits + child.result.coverage.attemptedUnits,
      completedUnits:
        total.completedUnits + child.result.coverage.completedUnits,
      skippedUnits: total.skippedUnits + child.result.coverage.skippedUnits,
    }),
    { attemptedUnits: 0, completedUnits: 0, skippedUnits: 0 },
  );
  let coverageStatus = coverage.completedUnits === 0 ? "none" : "partial";
  if (
    coverage.completedUnits === coverage.attemptedUnits &&
    coverage.skippedUnits === 0
  )
    coverageStatus = "complete";
  const { outcome, reasonCode } = aggregateDecision(childResults);
  const nonPassResults = childResults.filter(
    (child) => child.result.outcome !== "pass",
  );
  const isEveryNonPassInfrastructure =
    nonPassResults.length > 0 &&
    nonPassResults.every(
      (child) =>
        ["incomplete", "unavailable"].includes(child.result.outcome) &&
        child.result.execution.failureClass === "infrastructure",
    );
  const { findings, summary } = aggregateFindings(childResults, outcome);
  const binaryFilesChecked = childResults.reduce(
    (total, child) => total + (child.result.binaryFilesChecked ?? 0),
    0,
  );
  const childOutput = childOutputSummary(
    childResults,
    settings.managed?.runtime,
  );
  return {
    schema: resultSchema,
    hookId: "post-turn-safety",
    event: "turn-stop",
    outcome,
    coverage: { status: coverageStatus, ...coverage },
    reasonCode,
    ...(reasonCode === "binary-checks-completed" ? { binaryFilesChecked } : {}),
    findings,
    ...(outcome === "block" ? { summary } : {}),
    execution: {
      hookVersion: settings.identity.hookVersion,
      provider: settings.identity.provider,
      providerMode: "managed-controller",
      adapterName: `${settings.identity.provider}-turn-stop`,
      adapterVersion: settings.identity.adapterVersion,
      durationMs: Date.now() - settings.startedAt,
      ...(isEveryNonPassInfrastructure
        ? { failureClass: "infrastructure" }
        : {}),
      ...(childOutput === null ? {} : { childOutput }),
    },
  };
}

/**
 * Direct terminal users receive each retained finding with its declared repository target.
 *
 * The direct-result contract prints each retained target and returns a status independent of provider encoding.
 */
function reportDirectResult(
  result: ReturnType<typeof aggregateResult>,
): number {
  const { outcome, reasonCode, findings, binaryFilesChecked } = result;
  // Complete clean legacy coverage ends without a terminal warning.
  if (outcome === "pass") return 0;
  if (binaryFilesChecked !== undefined) {
    process.stderr.write(
      `post-turn-safety: ${binaryCheckWarning(binaryFilesChecked)}\n`,
    );
    return 0;
  }
  for (const finding of findings)
    process.stderr.write(
      `post-turn-safety: ${finding.target}: ${finding.message}\n`,
    );
  // End a terminal replay here because this legacy host has no structured-result adapter.
  if (reasonCode === "bounded-reentry-ended") {
    process.stderr.write(
      `post-turn-safety: ending repeated Stop after unchanged infrastructure failure; no clean scan was recorded.\n`,
    );
    return 0;
  }
  // A known hazard needs content repair; other non-clean outcomes keep their incomplete-scan explanation.
  process.stderr.write(
    outcome === "block"
      ? "post-turn-safety: fix or remove the flagged changed content before stopping.\n"
      : "post-turn-safety: controller scan incomplete.\n",
  );
  return 2;
}

/**
 * Run the configured-root controller; status 3 means no wholly valid root list exists and nothing was scanned.
 *
 * The coverage contract refuses the whole list before scanning if any declared root cannot be verified.
 *
 * @param options - selected controller root, starting environment and validated Stop identity
 * @returns the aggregate status and output
 */
export async function runControllerProgram(
  options: ControllerOptions,
): Promise<ControllerRun> {
  const settings = await controllerSettings(options);
  const yaml = createRequire(import.meta.url)("../vendor/js-yaml.cjs") as {
    load(text: string): unknown;
  };
  const configuredRoots = configuredScanRoots(options.controllerRoot, yaml);
  // Missing or empty roots leave controller coverage unavailable; the caller handles root recovery.
  if (configuredRoots === null) return { status: 3, stdout: "" };
  const scanUnits: ScanUnit[] = [];
  for (const configuredRoot of configuredRoots) {
    const scanUnit = resolveScanUnit(
      options.controllerRoot,
      configuredRoot,
      settings.maximumMilliseconds,
    );
    // One invalid root refuses the whole list rather than partially scanning the approved set.
    if (scanUnit === null) return { status: 3, stdout: "" };
    scanUnits.push(scanUnit);
  }
  const childResults: NamedResult[] = [];
  // Preserve declared repository order while giving every root a result or coverage failure.
  for (const scanUnit of scanUnits)
    childResults.push({
      name: scanUnit.name,
      result: await scanControllerChild(settings, scanUnit),
    });
  const aggregate = aggregateResult(childResults, settings);
  // Managed callers receive one structured aggregate for the provider adapter.
  if (settings.managed !== null)
    return {
      status: 0,
      stdout: `${JSON.stringify(settings.managed.runtime.compactHookResultEnvelope(aggregate))}\n`,
    };
  return {
    status: reportDirectResult(aggregate),
    stdout: "",
  };
}

/**
 * Compare physical paths so a linked working directory still counts as its repository's top level.
 *
 * @param root - Git's reported root to compare with the current directory
 * @returns true when both paths resolve to the same repository directory
 */
export function isGitTopLevel(root: string): boolean {
  if (root === "") return false;
  try {
    return samePhysicalDirectory(
      realpathSync(process.cwd()),
      realpathSync(root),
    );
  } catch {
    return false;
  }
}

/**
 * Scan a non-Git controller's configured roots; status 3 leaves bounded Git-root recovery authoritative.
 *
 * @param context - current Stop event, managed mode and recovery ownership
 * @returns the scanner aggregate status, or three when no complete root list can be checked
 */
export async function runControllerChildScans(
  context: PostTurnContext,
): Promise<number> {
  let controllerRoot: string;
  try {
    controllerRoot = realpathSync(process.cwd());
  } catch {
    // An inaccessible controller directory leaves its child scope unresolved.
    return 3;
  }
  let run: ControllerRun;
  try {
    run = await runControllerProgram({
      controllerRoot,
      parentMigrated: context.managedResultMode,
      sessionFingerprint: context.sessionFingerprint,
      stopHookActive: context.stopHookActive,
      hookVersion: context.hookVersion,
      environment: context.environment,
    });
  } catch {
    // A crashed controller would otherwise exit non-blocking, silently skipping every child.
    process.stderr.write(
      "post-turn-safety: controller scan could not complete.\n",
    );
    run = { status: 2, stdout: "" };
  }
  if (run.status === 3) return 3;
  // Once child scope is established, stale single-root failure state cannot affect this topology.
  clearStopReentryState(context, controllerRoot);
  if (run.stdout !== "") process.stdout.write(run.stdout);
  return run.status;
}
