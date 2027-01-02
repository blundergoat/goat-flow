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
import {
  addMergeNoticeToBinaryFinding,
  binaryCheckWarning,
  findingOwnershipAdvice,
  ownerCredentialReply,
  unmergedFileWarning,
  type CredentialFiles,
  type PostTurnContext,
} from "./context.mjs";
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
  unmergedFiles?: number;
  credentials?: CredentialFiles;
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
  /** Fit the combined findings into the provider's response limit before returning them to the agent. */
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
  directoryId: string;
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
    // A missing scan result cannot supply any coverage evidence.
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

/** Each finding must have a code and message. A supplied path must also be readable in the combined Stop feedback. */
function isValidChildFinding(finding: unknown): boolean {
  return (
    isRecord(finding) &&
    isNonEmptyText(finding.code) &&
    isNonEmptyText(finding.message) &&
    // The root name identifies project-wide findings. A supplied path must tell the reader where to look.
    (finding.target === undefined || isNonEmptyText(finding.target))
  );
}

// Only a blocked child can report credential files. A malformed report must not reach the owner's warning.
function isValidChildCredentials(child: Record<string, unknown>): boolean {
  const { credentials } = child;
  if (credentials === undefined) return true;
  return (
    child.outcome === "block" &&
    isRecord(credentials) &&
    isNonEmptyText(credentials.target) &&
    Number.isSafeInteger(credentials.files) &&
    (credentials.files as number) > 0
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
    // A missing file count cannot support a warning that says binary checks finished.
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

// Complete text coverage can support either a clean result or one attested Git merge notice.
function hasCompleteChildScan(child: ChildResult): boolean {
  if (
    child.coverage.status !== "complete" ||
    child.coverage.completedUnits !== 1 ||
    child.binaryFilesChecked !== undefined
  )
    return false;
  if (child.outcome === "pass")
    return (
      child.reasonCode === "completed-clean" &&
      child.findings.length === 0 &&
      child.unmergedFiles === undefined
    );
  // The caller found the merge diagnostic. Its being the sole finding rules out another hazard or gap.
  return (
    child.reasonCode === "findings-reported" &&
    child.unmergedFiles !== undefined &&
    child.findings.length === 1
  );
}

// A skipped diagnostic or interrupted capture cannot certify a warning-only child result.
function hasChildWarningEvidence(child: ChildResult): boolean {
  const count = child.unmergedFiles;
  return (
    child.summary === undefined &&
    !hasChildFailure(child) &&
    (count === undefined || (Number.isSafeInteger(count) && count > 0))
  );
}

// A contradictory child result must not let another root's warning end the whole workspace's Stop.
function childDecisionIsConsistent(child: ChildResult): boolean {
  const limited = child.reasonCode === "binary-checks-completed";
  const merge =
    child.outcome === "advisory" &&
    child.findings.some((finding) => finding.code === "unmerged-files");
  if (!limited && !merge && child.outcome !== "pass")
    return (
      child.binaryFilesChecked === undefined &&
      child.unmergedFiles === undefined
    );
  if (!hasChildWarningEvidence(child)) return false;
  return limited
    ? hasCompletedBinaryChecks(child)
    : hasCompleteChildScan(child);
}

// Accept only the expected scanner contract before a child can contribute coverage or findings.
function isValidChildResult(
  childReply: unknown,
  identity: ControllerIdentity,
): childReply is ChildResult {
  // Empty or non-object output cannot describe a completed repository scan.
  if (!isRecord(childReply) || !isThisHookDecision(childReply)) return false;
  const findings = childReply.findings;
  // Reject a missing or oversized list before its findings reach the provider.
  if (!Array.isArray(findings) || findings.length > 20) return false;
  const execution = childReply.execution;
  return (
    isValidChildCoverage(childReply.coverage) &&
    isValidChildCredentials(childReply) &&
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

/**
 * Attribute a finding to its configured root.
 * Invariant: all 20 binary warnings fit the 64 KiB provider limit after JSON escaping.
 * Dropping a row would leave the adapter unable to confirm the checked roots.
 */
function controllerFinding(
  childName: string,
  rootIndex: number,
  finding: ChildFinding,
) {
  const row = {
    code: finding.code,
    message: finding.message,
    target: prefixTarget(childName, finding.target),
  };
  if (
    row.code === "binary-checked" &&
    Buffer.byteLength(JSON.stringify(row)) > 2048
  ) {
    return {
      code: row.code,
      message: "Binary checks completed. Full text coverage unavailable.",
      target: `scan root ${rootIndex + 1}`,
    };
  }
  return row;
}

// Read the saved root list with the same YAML semantics as the CLI config reader.
function configuredScanRoots(
  controllerRoot: string,
  yaml: {
    /** Read the root list from the same YAML settings the user edits in this checkout. */
    load(text: string): unknown;
  },
): string[] | null {
  try {
    const config = yaml.load(
      readFileSync(join(controllerRoot, ".goat-flow", "config.yaml"), "utf8"),
    ) as {
      hooks?: Record<string, { "scan-roots"?: unknown } | undefined>;
    } | null;
    const roots = config?.hooks?.["post-turn-safety"]?.["scan-roots"];
    // A missing, empty or partially invalid list cannot identify the set of repositories the user expects Stop to check.
    return Array.isArray(roots) &&
      roots.length > 0 &&
      roots.every((root) => isNonEmptyText(root))
      ? (roots as string[])
      : null;
  } catch {
    // A missing config file or a YAML typo can hide the user's root list. Let the caller handle unresolved coverage.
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
  // A failed Git lookup leaves no repository root to match.
  if (left === null) return false;
  // Equivalent path spellings should count as one repository even when Git uses different letter case.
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
    // If a directory disappears while Stop is running, its alias can no longer establish coverage for that root.
    return false;
  }
}

/**
 * Starts Git to locate the physical repository root within the scan deadline. Null leaves this directory unverified.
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
  // Blank Git output must never send a scan to the current directory by default.
  if (rootLookup.stdout.trim().length === 0) return null;
  try {
    return realpathSync(rootLookup.stdout.trim());
  } catch {
    // A repository moved after Git lookup cannot establish a verified root for this scan.
    return null;
  }
}

// Use the real path on filesystems without stable file IDs, including some Windows volumes.
function directoryIdentity(path: string): string | null {
  const directory = statSync(path, { bigint: true });
  // A file listed by mistake cannot serve as a repository root.
  if (!directory.isDirectory()) return null;
  return directory.ino === 0n ? path : `${directory.dev}:${directory.ino}`;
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
  // Reject a relative path that climbs outside the workspace before opening it.
  if (!staysInside(relative(controllerRoot, childPath))) return null;
  let childRealPath: string;
  let directoryId: string | null;
  try {
    childRealPath = realpathSync(childPath);
    directoryId = directoryIdentity(childRealPath);
    // A listed file cannot stand in for a repository directory.
    if (directoryId === null) return null;
  } catch {
    // A user may have moved a repository listed in the config. Reject the selection before scanning any roots.
    return null;
  }
  const physicalRelative = relative(controllerRoot, childRealPath);
  // Linked paths must also remain physically inside the selected workspace.
  if (!staysInside(physicalRelative)) return null;
  // A subfolder of a Git checkout cannot stand in for a separately configured repository.
  if (
    !samePhysicalDirectory(
      gitTopLevel(childRealPath, maximumMilliseconds),
      childRealPath,
    )
  )
    return null;
  return {
    name: physicalRelative.split(sep).join("/"),
    root: childRealPath,
    directoryId,
  };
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
  // An empty provider setting defaults to Claude. An empty time limit allows one minute for the workspace.
  const provider = environment.GOAT_FLOW_HOOK_PROVIDER || "claude";
  const configuredSeconds = Number(
    environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS || "60",
  );
  // Only managed runs need the supervisor and the provider's response limits.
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
    // Invalid time settings give all repositories the same shared one-minute budget as the default.
    maximumMilliseconds:
      Number.isInteger(configuredSeconds) && configuredSeconds > 0
        ? configuredSeconds * 1000
        : 60_000,
    // Without a session fingerprint there is no Stop identity to pass to a child.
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
  // A timeout tells the operator that this root ran out of the shared budget.
  if (reasonCode === "execution-timeout")
    message = "Child safety scan exceeded the controller deadline";
  // Excess output can prevent a complete reply even when the scanner started normally.
  else if (hasOutputOverflow)
    message = "Child safety scan exceeded its output limit";
  return syntheticResult(identity, reasonCode, message);
}

/**
 * Treat empty or partial JSON as an unavailable scanner reply.
 *
 * @param stdout - one scanner's structured output. Missing or empty output leaves this repository without a verdict.
 * @returns decoded output for schema validation, or null when no readable envelope exists
 */
function parseChildResult(stdout: string | undefined): unknown {
  try {
    // A missing stream and a blank reply both leave this repository without a verdict.
    return JSON.parse((stdout ?? "").trim());
  } catch {
    // If the child stops partway through writing JSON, let the caller report one unavailable scan for this repository.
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
  // A partial reply from an interrupted process cannot certify coverage, even when it contains readable JSON.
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
 * @param pending - roots still needing attention. An empty list leaves only clean scans and validated warnings.
 * @param binaryFilesChecked - total files with completed binary checks. Zero means there is no binary warning to show.
 * @param unmergedFiles - distinct unmerged paths across roots whose checks finished
 * @returns the combined outcome and the most specific reason supported by all relevant children
 */
function aggregateDecision(
  pending: NamedResult[],
  binaryFilesChecked: number,
  unmergedFiles: number,
) {
  // When every root passed or finished its binary checks, any binary warning keeps the overall result incomplete.
  if (pending.length === 0) {
    if (binaryFilesChecked > 0)
      return { outcome: "incomplete", reasonCode: "binary-checks-completed" };
    if (unmergedFiles > 0)
      return { outcome: "advisory", reasonCode: "findings-reported" };
    return { outcome: "pass", reasonCode: "completed-clean" };
  }
  const outcomes = pending.map((child) => child.result.outcome);
  // A genuine child finding determines the controller block even when another root was unavailable.
  if (outcomes.includes("block"))
    return { outcome: "block", reasonCode: "policy-blocked" };
  // An unavailable child prevents a clean aggregate even when the other declared repositories passed.
  if (outcomes.includes("unavailable"))
    return { outcome: "unavailable", reasonCode: "hook-unavailable" };
  // End the repeated Stop only when every remaining gap has already reached its retry limit.
  if (
    pending.every(
      ({ result }) =>
        result.outcome === "incomplete" &&
        result.reasonCode === "bounded-reentry-ended",
    )
  )
    return { outcome: "incomplete", reasonCode: "bounded-reentry-ended" };
  return outcomes.includes("incomplete") || binaryFilesChecked > 0
    ? { outcome: "incomplete", reasonCode: "coverage-incomplete" }
    : { outcome: "advisory", reasonCode: "findings-reported" };
}

/** Summarize output sizes and truncation for managed scans. Null means the provider receives no byte totals. */
function childOutputSummary(
  childResults: NamedResult[],
  runtime: ManagedRuntime | undefined,
) {
  // A repository without recorded output contributes no measurements to the displayed totals.
  const measurements = childResults
    .map((child) => child.result.execution.output)
    .filter((output): output is OutputMeasurement => output !== undefined);
  // Direct runs and scans with no capture data must omit output totals so readers can tell that measurements are unavailable.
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
 * Show each root's first credential, then the other findings that explain the decision, then the rest.
 * Keep the configured repository order stable within each group.
 * Track omitted findings so a short response still accounts for everything the children reported.
 */
function aggregateFindings(
  childResults: NamedResult[],
  outcome: string,
  binaryWarning = false,
) {
  const collected = childResults.flatMap((child, rootIndex) =>
    child.result.findings
      .filter((finding) => !binaryWarning || finding.code === "binary-checked")
      .map((finding, index) => ({
        // The scanner puts its first credential at the front of a child's list.
        isFirstCredential:
          child.result.credentials !== undefined && index === 0,
        // A blocking root can also report coverage gaps. Keep hazards from every root ahead of those gaps.
        isDecisive:
          child.result.outcome === outcome &&
          finding.code !== "binary-checked" &&
          (outcome !== "block" || finding.code !== "coverage-gap"),
        finding: controllerFinding(child.name, rootIndex, finding),
      })),
  );
  const others = collected.filter((entry) => !entry.isFirstCredential);
  const findings = [
    ...collected.filter((entry) => entry.isFirstCredential),
    ...others.filter((entry) => entry.isDecisive),
    ...others.filter((entry) => !entry.isDecisive),
  ]
    .slice(0, 20)
    .map((entry) => entry.finding);
  // If a child gave no totals, count its visible findings without assuming it omitted any more.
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

// Credit only repositories whose complete text scan finished. Limited binary checks still count as skipped units.
function controllerCoverage(childResults: NamedResult[]) {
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
  // A scan that finished no repositories has no complete coverage to report.
  let coverageStatus = coverage.completedUnits === 0 ? "none" : "partial";
  // Every attempted root must finish without skips before the user sees complete coverage.
  if (
    coverage.completedUnits === coverage.attemptedUnits &&
    coverage.skippedUnits === 0
  )
    coverageStatus = "complete";
  return { status: coverageStatus, ...coverage };
}

// Combine the findings that explain the workspace decision, then attach one merge notice when all roots are accounted for.
function controllerFindings(
  childResults: NamedResult[],
  pending: NamedResult[],
  outcome: string,
  reasonCode: string,
  unmergedFiles: number,
) {
  // A known merge in one root cannot explain an unrecognized advisory from another, even if the other root sent no details.
  const findingRoots =
    outcome === "advisory" && pending.length > 0 ? pending : childResults;
  const { findings, summary } = aggregateFindings(
    findingRoots,
    outcome,
    reasonCode === "binary-checks-completed",
  );
  if (pending.length === 0 && unmergedFiles > 0) {
    if (reasonCode === "binary-checks-completed")
      addMergeNoticeToBinaryFinding(findings, unmergedFiles);
    else
      findings.splice(0, findings.length, {
        code: "unmerged-files",
        message: unmergedFileWarning(unmergedFiles),
        target: "project",
      });
  }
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
  // Verified merge and binary warnings contribute their counts without holding other repositories open.
  const pending = childResults.filter(
    ({ result }) =>
      result.outcome !== "pass" &&
      result.reasonCode !== "binary-checks-completed" &&
      result.unmergedFiles === undefined,
  );
  // A completed binary check in another root must not prevent recovery from a scanner failure.
  const infrastructureOnly =
    pending.length > 0 &&
    pending.every(
      (child) =>
        ["incomplete", "unavailable"].includes(child.result.outcome) &&
        child.result.execution.failureClass === "infrastructure",
    );
  // Only children that report a checked-file count contribute to the binary warning.
  const binaryFilesChecked = childResults.reduce(
    (total, child) => total + (child.result.binaryFilesChecked ?? 0),
    0,
  );
  const unmergedFiles = childResults.reduce(
    (total, child) => total + (child.result.unmergedFiles ?? 0),
    0,
  );
  const { outcome, reasonCode } = aggregateDecision(
    pending,
    binaryFilesChecked,
    unmergedFiles,
  );
  const { findings, summary } = controllerFindings(
    childResults,
    pending,
    outcome,
    reasonCode,
    unmergedFiles,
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
    coverage: controllerCoverage(childResults),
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
      ...(infrastructureOnly ? { failureClass: "infrastructure" } : {}),
      // Omit the measurement section when no child output was measured.
      ...(childOutput === null ? {} : { childOutput }),
    },
  };
}

// On a direct run the controller writes the same single notice that a managed provider would deliver.
function directStopWarning(
  result: ReturnType<typeof aggregateResult>,
): string | undefined {
  const first = result.findings[0];
  if (result.binaryFilesChecked !== undefined) {
    const mergeNotice = first?.message.split("\n")[1];
    return [binaryCheckWarning(result.binaryFilesChecked), mergeNotice]
      .filter(Boolean)
      .join(" ");
  }
  if (
    result.outcome === "advisory" &&
    result.findings.length === 1 &&
    first?.code === "unmerged-files"
  )
    return first.message;
  return undefined;
}

/**
 * Direct runs must print findings to stderr and return the status that tells the terminal whether the turn can finish.
 */
function reportDirectResult(
  result: ReturnType<typeof aggregateResult>,
): number {
  const { outcome, reasonCode, findings } = result;
  // Complete clean legacy coverage ends without a terminal warning.
  if (outcome === "pass") return 0;
  const warning = directStopWarning(result);
  if (warning !== undefined) {
    process.stderr.write(`post-turn-safety: ${warning}\n`);
    return 0;
  }
  // Include the repository name so the user can distinguish the same relative path in different checkouts.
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
      ? `post-turn-safety: ${findingOwnershipAdvice}\n`
      : "post-turn-safety: controller scan incomplete.\n",
  );
  return 2;
}

/** Name the first child file with a possible credential and count every file. Undefined means no child reported one. */
function workspaceCredentials(
  childResults: NamedResult[],
): CredentialFiles | undefined {
  const found = childResults.flatMap(({ name, result }) =>
    result.credentials ? [{ name, ...result.credentials }] : [],
  );
  const [first] = found;
  if (first === undefined) return undefined;
  return {
    target: prefixTarget(first.name, first.target),
    files: found.reduce((total, { files }) => total + files, 0),
  };
}

/**
 * Validate the entire configured root list before scanning. Return status 3 without scanning if any root is unusable.
 *
 * @param options - selected controller root, starting environment and validated Stop identity
 * @returns The status and provider reply. A direct Stop puts only a credential warning on stdout. Terminal runs and unresolved root lists leave it empty.
 */
export async function runControllerProgram(
  options: ControllerOptions,
): Promise<ControllerRun> {
  const settings = await controllerSettings(options);
  const yaml = createRequire(import.meta.url)("../vendor/js-yaml.cjs") as {
    /** Parse the selected project's settings before accepting any child repository for this Stop. */
    load(text: string): unknown;
  };
  const configuredRoots = configuredScanRoots(options.controllerRoot, yaml);
  // Missing or empty roots leave the caller responsible for Git-root recovery.
  if (configuredRoots === null) return { status: 3, stdout: "" };
  const scanUnits: ScanUnit[] = [];
  const directories = new Set<string>();
  // Validate the entire selection before scanning, so a bad path cannot silently reduce coverage.
  for (const configuredRoot of configuredRoots) {
    const scanUnit = resolveScanUnit(
      options.controllerRoot,
      configuredRoot,
      settings.maximumMilliseconds,
    );
    // One invalid root refuses the whole list rather than partially scanning the approved set.
    if (scanUnit === null) return { status: 3, stdout: "" };
    // For example, listing both a repository and its `./` alias must not double the file count.
    if (directories.has(scanUnit.directoryId)) continue;
    directories.add(scanUnit.directoryId);
    scanUnits.push(scanUnit);
  }
  const childResults: NamedResult[] = [];
  // Every Stop loads this controller, so load the scanner only here. A broken scanner must still fail as a scan.
  const { findingTarget } = await import("./scanner.mjs");
  // Preserve declared repository order while giving every root a result or coverage failure.
  for (const scanUnit of scanUnits)
    childResults.push({
      // A repository folder name can hold a credential, so show it as carefully as any other path.
      name: findingTarget(scanUnit.name),
      result: await scanControllerChild(settings, scanUnit),
    });
  const aggregate = aggregateResult(childResults, settings);
  // Managed callers receive one structured aggregate for the provider adapter.
  if (settings.managed !== null)
    return {
      status: 0,
      stdout: `${JSON.stringify(settings.managed.runtime.compactHookResultEnvelope(aggregate))}\n`,
    };
  const credentials = workspaceCredentials(childResults);
  return {
    status: reportDirectResult(aggregate),
    // Only a validated Stop has a session, so a terminal run gets no provider reply.
    stdout:
      credentials && options.sessionFingerprint !== ""
        ? ownerCredentialReply(credentials)
        : "",
  };
}

/**
 * Compare physical paths so a linked working directory still counts as its repository's top level.
 *
 * @param root - Git's reported root. An empty path cannot verify the current directory.
 * @returns true when both paths resolve to the same repository directory
 */
export function isGitTopLevel(root: string): boolean {
  // No Git root was reported, so this directory cannot be treated as a verified checkout.
  if (root === "") return false;
  try {
    return samePhysicalDirectory(
      realpathSync(process.cwd()),
      realpathSync(root),
    );
  } catch {
    // If a user moves the checkout during Stop, the hook can no longer confirm that it is running at the repository root.
    return false;
  }
}

/**
 * Scan the repositories selected in a non-Git workspace. Status 3 returns control to the caller's Git-root recovery step.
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
    // If the user removes the workspace during a turn, return to Git-root recovery without claiming any child coverage.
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
    // An incomplete hook installation can prevent a required module from loading. Report the failure and keep Stop blocked.
    process.stderr.write(
      "post-turn-safety: controller scan could not complete.\n",
    );
    run = { status: 2, stdout: "" };
  }
  // An unresolved root list leaves the caller responsible for Git-root recovery.
  if (run.status === 3) return 3;
  // Once child scope is established, stale single-root failure state cannot affect this topology.
  clearStopReentryState(context, controllerRoot);
  // Forward a reply only when there is one. Direct runs have already reported findings on stderr.
  if (run.stdout !== "") process.stdout.write(run.stdout);
  return run.status;
}
