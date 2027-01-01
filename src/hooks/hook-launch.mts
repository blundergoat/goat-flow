/**
 * Starts an installed hook in the project selected by the agent or CLI.
 *
 * Use after validating the hook path and the agent's event input.
 * The launcher passes through the event and delivers the result in the format the agent expects.
 */
import { spawn } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, writeSync } from "node:fs";
import { basename, isAbsolute, relative, resolve, win32 } from "node:path";
import type { HookOutputMeasurement } from "./hook-output.mjs";
import {
  captureHookProcessUntilDeadline,
  type CapturedHookProcessResult,
} from "./hook-supervisor.mjs";

/** Detect the existing parent-escape and absolute-path forms; callers decide whether empty paths are allowed. */
function isHookPathOutsideProject(relativeHookPath: string): boolean {
  return (
    relativeHookPath === ".." ||
    relativeHookPath.startsWith(`..${win32.sep}`) ||
    relativeHookPath.startsWith("../") ||
    relativeHookPath.startsWith("..\\") ||
    isAbsolute(relativeHookPath)
  );
}

/**
 * Reject an escaped script while accepting a symlinked spelling of the selected root.
 * Filesystem lookup failures recover through lexical containment; the caller still reports missing files.
 *
 * @param projectRoot - selected checkout whose physical root is allowed
 * @param hookScriptPath - candidate hook entry point after path resolution
 * @returns a refusal reason when the path escapes the checkout, or null when it is contained
 */
export function hookScriptContainmentFailure(
  projectRoot: string,
  hookScriptPath: string,
): string | null {
  let containmentProjectRoot;
  let containmentHookScriptPath;
  try {
    containmentProjectRoot = realpathSync(projectRoot);
    containmentHookScriptPath = realpathSync(hookScriptPath);
  } catch {
    // Sync can replace the file mid-check; unresolved paths still need the lexical escape check.
    containmentProjectRoot = resolve(projectRoot);
    containmentHookScriptPath = resolve(hookScriptPath);
  }
  const projectRelativeHookPath = relative(
    containmentProjectRoot,
    containmentHookScriptPath,
  );
  if (
    projectRelativeHookPath.length === 0 ||
    isHookPathOutsideProject(projectRelativeHookPath)
  ) {
    return "hook script path escaped the project root";
  }
  return null;
}

/** An empty script also exits successfully. For these hooks the agent could mistake silence for permission or a clean scan. */
const SILENT_SUCCESS_HOOKS = new Set([
  "deny-dangerous.mjs",
  "deny-git-mutations.mjs",
  "post-turn-safety.mjs",
]);

/** Check for the exit assignment used by current and older native hooks. Damage elsewhere in the script can still go undetected. */
function hookScriptContentFailure(hookScriptPath: string): string | null {
  if (!SILENT_SUCCESS_HOOKS.has(basename(hookScriptPath))) return null;
  let hookScriptText;
  try {
    hookScriptText = readFileSync(hookScriptPath, "utf8");
  } catch {
    // An unreadable guard cannot establish a decision.
    return "hook script could not be read";
  }
  // A commented-out assignment or a quoted example leaves Node free to exit successfully without a decision.
  const code = hookScriptText.replace(
    /\/\/[^\r\n\u2028\u2029]*|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/gsu,
    " ",
  );
  return /(?:^|[;{}])[ \t]*process\.exitCode = await /mu.test(code)
    ? null
    : "hook script is empty or incomplete. Do not retry. Ask the user to run `goat-flow hooks list . --format text` in their own terminal, from the project root, to see repair options";
}

/**
 * Refuse linked, cut-off or non-file scripts before the caller starts an evaluator.
 * Reports the existing repair reason on filesystem races instead of throwing.
 *
 * @param projectRoot - selected checkout used to check each path component
 * @param hookScriptPath - candidate native evaluator
 * @returns the refusal reason, or null when the file passed the path checks and any required exit marker was present
 */
export function hookScriptShapeFailure(
  projectRoot: string,
  hookScriptPath: string,
): string | null {
  let stats;
  try {
    stats = lstatSync(hookScriptPath);
  } catch {
    // Reinstallation can remove the reviewed file between lookup and this check.
    return "hook script was not found";
  }
  if (stats.isSymbolicLink())
    return "hook script is a symlink; managed hooks must be regular files";
  if (!stats.isFile()) return "hook script is not a regular file";
  if (stats.nlink > 1) return "hook script has multiple hard links";
  let resolvedHookScriptPath;
  let resolvedProjectRoot;
  try {
    resolvedHookScriptPath = realpathSync(hookScriptPath);
    resolvedProjectRoot = realpathSync(projectRoot);
  } catch {
    // A replaced parent directory cannot establish the reviewed script's physical identity.
    return "hook script was not found";
  }
  const resolvedRelativeHookPath = relative(
    resolvedProjectRoot,
    resolvedHookScriptPath,
  );
  // A linked parent can redirect a contained-looking path outside the selected project.
  if (isHookPathOutsideProject(resolvedRelativeHookPath)) {
    return "hook script path escaped the project root";
  }
  return hookScriptContentFailure(resolvedHookScriptPath);
}

/**
 * Run the verified hook after the caller has checked its paths and saved policy choices.
 * Use capture for replies the launcher must validate before delivery, or relay legacy feedback directly.
 *
 * Spawns Node for the verified hook and closes it through the shared process supervisor.
 *
 * @param hookScriptPath - native script validated by the caller
 * @param projectRoot - selected checkout and child working directory
 * @param hookEnvironment - validated provider mode and identity for the child
 * @param launchTimeout - maximum runtime in milliseconds
 * @param hostPlatform - host used for process supervision
 * @param options - Capture choice and accepted Stop input. A null or omitted buffer leaves the input stream inherited.
 * @returns The finished hook result. Startup errors are reported in it, and synchronous spawn errors reach the caller.
 */
export function runNativeHookProcessUntilDeadline(
  hookScriptPath: string,
  projectRoot: string,
  hookEnvironment: NodeJS.ProcessEnv,
  launchTimeout: number,
  hostPlatform: NodeJS.Platform,
  {
    shouldCaptureResult,
    acceptedStopInput = null,
  }: { shouldCaptureResult: boolean; acceptedStopInput?: Buffer | null },
): Promise<CapturedHookProcessResult> {
  const hookProcess = spawn(
    process.execPath,
    [hookScriptPath, "--root", projectRoot],
    {
      cwd: projectRoot,
      detached: hostPlatform !== "win32",
      env: { ...hookEnvironment, GOAT_FLOW_HOOK_OWNS_PROCESS_GROUP: "1" },
      shell: false,
      // When the launcher has read a Stop event, give the hook a pipe to receive those same bytes.
      stdio: [acceptedStopInput === null ? "inherit" : "pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );
  // Replay the Stop event consumed by validation so the scanner sees the original turn context.
  if (acceptedStopInput !== null && hookProcess.stdin !== null) {
    hookProcess.stdin.on("error", () => {
      // For example, the scanner may exit after rejecting its configuration before it reads the event.
    });
    hookProcess.stdin.end(acceptedStopInput);
  }
  // Legacy feedback goes straight to the caller so its normal output stays visible during the check.
  if (!shouldCaptureResult && hookProcess.stdout && hookProcess.stderr) {
    hookProcess.stdout.pipe(process.stdout, { end: false });
    hookProcess.stderr.pipe(process.stderr, { end: false });
  }
  return captureHookProcessUntilDeadline(
    hookProcess,
    hookEnvironment,
    launchTimeout,
    hostPlatform,
    shouldCaptureResult,
    { handleCancellation: true },
  );
}

/** Provider identity and deadline validated by the existing shared adapter. */
export interface HookLaunchContract {
  providerIdentifier: string;
  responseKind: string;
  resultProtocol: string;
  hookEvent: string;
  adapterVersion: string;
  launcherDeadlineMs: number;
}

/** The existing provider module owns contract/result decoding and failure presentation. */
export interface HookProviderAdapterRuntime {
  /**
   * Resolve both legacy and versioned launcher registrations.
   *
   * @param mode - response mode from the hook registration
   * @returns the provider, event, protocol and deadline, or null for an invalid mode
   */
  decodeHookLaunchContract(mode: string): HookLaunchContract | null;
  /**
   * Require exactly one result within the launcher's byte limit.
   *
   * @param output - complete child stdout
   * @returns the validated envelope or a reason the launcher cannot use it
   */
  decodeHookResultOutput(
    output: string,
  ):
    | { state: "valid"; result: Record<string, unknown> }
    | { state: "invalid"; reason: string };
  /**
   * Check the envelope against the registration before translating it for the host.
   *
   * @param result - decoded provider-neutral envelope
   * @param provider - registered host identifier
   * @param event - expected hook event
   * @returns the host response or a reason the result is invalid or unsupported
   */
  adaptHookResultForProvider(
    result: Record<string, unknown>,
    provider: string,
    event: string,
  ):
    | { state: "adapted"; exitCode: number; stdout: string; stderr: string }
    | { state: "invalid" | "unsupported"; reason: string };
  /**
   * Prepare one response without writing to the launcher's streams.
   *
   * @param execution - captured child status, output and stream limits
   * @param contract - registration used to verify the child's adapter identity
   * @param stopContext - verified Stop cycle when the launcher owns recovery
   * @returns the output to deliver or a diagnostic when delivery is unavailable
   */
  prepareProviderHookResultDelivery(
    execution: CapturedHookProcessResult,
    contract: HookLaunchContract | null,
    stopContext: ManagedStopContext | null,
  ): NativeHookDelivery;
}

/** Resolved adapter, environment and deadline, or the startup error that prevents launching the hook. */
export type PreparedHookLaunchRuntime =
  | { failureReason: string }
  | {
      failureReason: null;
      hookEnvironment: NodeJS.ProcessEnv;
      launchContract: HookLaunchContract | null;
      providerAdapterRuntime: HookProviderAdapterRuntime | null;
      launchTimeout: number;
    };

const LEGACY_HOOK_DEADLINES_MS = new Map([
  ["policy", 25_000],
  ["antigravity", 25_000],
  ["copilot", 25_000],
  ["gruff", 75_000],
  ["post-turn", 75_000],
]);

/** Select the registered ceiling or a shorter decimal override; returns null for unusable settings. */
function resolveHookLaunchTimeoutMs(
  timeoutCeiling: number,
  hookEnvironment: NodeJS.ProcessEnv,
): number | null {
  const configured = hookEnvironment.GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS;
  if (configured === undefined || configured === "") return timeoutCeiling;
  if (!/^[0-9]+$/u.test(configured)) return null;
  const milliseconds = Number(configured);
  if (milliseconds < 1) return null;
  return Math.min(milliseconds, timeoutCeiling);
}

/** Explain a rejected override so the user can repair the named setting. */
function describeInvalidHookLaunchTimeout(
  timeoutCeiling: number,
  hookEnvironment: NodeJS.ProcessEnv,
): string {
  const configured = hookEnvironment.GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS ?? "";
  return `hook timeout configuration is invalid: GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS=${JSON.stringify(configured)} must be a whole number of milliseconds from 1 to ${timeoutCeiling}`;
}

/**
 * Validate startup mode and deadline before the native evaluator receives provider identity.
 * Reports invalid settings or an unavailable adapter without starting a hook.
 *
 * @param hookResponseMode - selected legacy response mode or managed launch contract
 * @param initialHookEnvironment - launcher's original environment, including timeout settings
 * @returns the validated launch settings or their startup failure reason
 */
export async function prepareHookLaunchRuntime(
  hookResponseMode: string,
  initialHookEnvironment: NodeJS.ProcessEnv,
): Promise<PreparedHookLaunchRuntime> {
  const legacyDeadline = LEGACY_HOOK_DEADLINES_MS.get(hookResponseMode);
  if (legacyDeadline !== undefined) {
    const launchTimeout = resolveHookLaunchTimeoutMs(
      legacyDeadline,
      initialHookEnvironment,
    );
    if (launchTimeout === null) {
      return {
        failureReason: describeInvalidHookLaunchTimeout(
          legacyDeadline,
          initialHookEnvironment,
        ),
      };
    }
    return {
      failureReason: null,
      hookEnvironment: initialHookEnvironment,
      launchContract: null,
      providerAdapterRuntime: null,
      launchTimeout,
    };
  }
  if (!hookResponseMode.includes(":")) {
    return { failureReason: "hook launch contract is invalid" };
  }
  let providerAdapterRuntime: HookProviderAdapterRuntime;
  let launchContract: HookLaunchContract | null;
  try {
    // The packaged JavaScript adapter owns this decoder contract; URL loading preserves missing-module recovery.
    providerAdapterRuntime = (await import(
      new URL("./hook-provider-adapters.mjs", import.meta.url).href
    )) as HookProviderAdapterRuntime;
    launchContract =
      providerAdapterRuntime.decodeHookLaunchContract(hookResponseMode);
  } catch {
    return { failureReason: "hook provider adapter could not load" };
  }
  if (launchContract === null) {
    return { failureReason: "hook launch contract is invalid" };
  }
  const hookEnvironment = {
    ...initialHookEnvironment,
    GOAT_FLOW_HOOK_PROVIDER: launchContract.providerIdentifier,
    GOAT_FLOW_HOOK_EVENT: launchContract.hookEvent,
    GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
    GOAT_FLOW_HOOK_ADAPTER_VERSION: launchContract.adapterVersion,
    GOAT_FLOW_HOOK_RESULT_PROTOCOL: launchContract.resultProtocol,
  };
  const launchTimeout = resolveHookLaunchTimeoutMs(
    launchContract.launcherDeadlineMs,
    hookEnvironment,
  );
  if (launchTimeout === null) {
    return {
      failureReason: describeInvalidHookLaunchTimeout(
        launchContract.launcherDeadlineMs,
        hookEnvironment,
      ),
    };
  }
  return {
    failureReason: null,
    hookEnvironment,
    launchContract,
    providerAdapterRuntime,
    launchTimeout,
  };
}

/** Write the existing provider denial JSON; returns null when the host uses a shell status instead. */
function reportProviderPolicyUnavailable(
  provider: string,
  reason: string,
): number | null {
  if (provider === "antigravity") {
    process.stdout.write(JSON.stringify({ decision: "deny", reason }) + "\n");
    return 0;
  }
  if (provider === "copilot") {
    process.stdout.write(
      JSON.stringify({
        permissionDecision: "deny",
        permissionDecisionReason: reason,
      }) + "\n",
    );
    return 0;
  }
  return null;
}

/** Report the existing policy refusal, blocking post-turn failure or advisory Gruff skip; returns the host status. */
function reportNativeHookUnavailable(
  mode: string,
  reason: string,
  hookIdentifier: string,
): number {
  const parts = mode.split(":");
  const provider = ["antigravity", "copilot"].includes(mode)
    ? mode
    : parts[0] || "unknown";
  const responseKind = ["gruff", "post-turn"].includes(mode)
    ? mode
    : parts[1] || "policy";
  const policyReason =
    "Policy hook unavailable: " + hookIdentifier + ": " + reason + ".";
  const providerStatus =
    responseKind === "policy"
      ? reportProviderPolicyUnavailable(provider, policyReason)
      : null;
  if (providerStatus !== null) return providerStatus;
  if (responseKind === "gruff") {
    process.stderr.write(
      "gruff-code-quality: hook unavailable: " + reason + "; skipped.\n",
    );
    return 0;
  }
  if (responseKind === "post-turn") {
    process.stderr.write(
      "post-turn-safety: hook unavailable: " + reason + ".\n",
    );
    return 2;
  }
  process.stderr.write("BLOCKED: " + policyReason + "\n");
  return 2;
}

/**
 * Honor a saved policy choice after script-path validation and before evaluator launch.
 * Returns null to continue, or writes the existing allow/repair response and returns its host status.
 *
 * @param projectRoot - physical project scope used to read saved choices
 * @param hookIdentifier - registered hook identifier associated with the selected script
 * @param mode - provider channel used if startup must be refused
 * @returns the exit status of a disabled or unavailable policy, or null to proceed
 */
export async function policyChoiceBeforeNativeLaunch(
  projectRoot: string,
  hookIdentifier: string,
  mode: string,
): Promise<number | null> {
  if (
    hookIdentifier !== "deny-dangerous" &&
    hookIdentifier !== "deny-git-mutations"
  ) {
    return null;
  }
  if (!["policy", "antigravity", "copilot"].includes(mode)) {
    return reportNativeHookUnavailable(
      mode,
      "unsupported policy response mode",
      hookIdentifier,
    );
  }
  try {
    // The installed CJS reader owns YAML validation; URL loading preserves interrupted-install recovery.
    const { default: policyState } = (await import(
      new URL("./hook-policy-state.cjs", import.meta.url).href
    )) as {
      default: {
        /**
         * Read explicit hook choices before starting a policy process.
         *
         * @param root - selected project whose configuration controls the hook
         * @returns saved choices by hook ID, with absent entries left at their defaults
         * @throws {Error} when the config is invalid or cannot be read safely
         */
        readPolicyChoices(root: string): Record<string, boolean | undefined>;
      };
    };
    if (policyState.readPolicyChoices(projectRoot)[hookIdentifier] === false) {
      if (mode === "antigravity") {
        process.stdout.write(JSON.stringify({ decision: "allow" }) + "\n");
      }
      return 0;
    }
  } catch {
    return reportNativeHookUnavailable(
      mode,
      "policy configuration or reader is unavailable",
      hookIdentifier,
    );
  }
  return null;
}

/** Context validated by the shared Stop owner; fields differ between Claude, Codex, Antigravity and invalid input. */
export interface ManagedStopContext {
  state: "valid" | "invalid";
  provider?: "claude" | "antigravity";
  isContinuation?: boolean;
  suppressContinuation?: boolean;
  suppressionReason?:
    "user-canceled" | "host-error" | "continuation-limit-reached";
  acceptedInput?: Buffer;
  projectRoot?: string;
  cycleKey?: string;
  deadlineAt?: number;
}

/** Verified Antigravity Gruff lifecycle phase identified once from host stdin. */
export type AntigravityGruffPhase = "pre-invocation" | "post-tool" | "unknown";

/** Single-read Antigravity Gruff input context passed forward to child execution and failure delivery. */
export interface AntigravityGruffContext {
  state: AntigravityGruffPhase;
  phase: AntigravityGruffPhase;
  acceptedInput: Buffer;
  deadlineAt: number;
  readFailure?: { code: string; reason: string } | null;
}

/** Launcher-owned failure facts; absent child detail means startup ended before useful scanning. */
export interface NativeLauncherFailure {
  unavailableReasonCode: string;
  userFacingReason: string;
  childStandardError?: string;
  launcherDurationMs?: number;
  stopContext?: ManagedStopContext | null;
  antigravityGruffPhase?: AntigravityGruffPhase | null;
  outputMeasurement?: HookOutputMeasurement | undefined;
}

type NativeHookDelivery =
  | { state: "delivered"; exitCode: number; stdout: string; stderr: string }
  | { state: "unavailable"; reason: string; stdout: ""; stderr: string };

/** The launcher must preserve the registered provider and event even when hook startup fails. */
interface SharedHookLaunchRuntime {
  /**
   * Identify the Stop cycle even if the scanner cannot start.
   *
   * @param mode - registered response mode that determines who owns stdin
   * @param root - project used to identify the active cycle
   * @param input - bounded provider input, read from stdin by default
   * @returns valid or invalid Stop context, or null for modes that leave input untouched
   */
  readManagedStopContext(
    mode: string,
    root: string,
    input?: NodeJS.ReadableStream,
  ): Promise<ManagedStopContext | null>;
  /** Classify the Antigravity Gruff event phase once from host stdin with a bounded read deadline. */
  readAntigravityGruffContext(
    mode: string,
    input?: NodeJS.ReadableStream,
    timeoutMs?: number,
  ): Promise<AntigravityGruffContext | null>;
  /**
   * Translate a launcher failure into a response the registered host can handle.
   *
   * @param adapter - loaded adapter, or null if startup failed before it loaded
   * @param contract - provider and event selected by the registration
   * @param code - stable failure identifier
   * @param reason - explanation for the person running the hook
   * @param options - hook identity, event context and any captured child diagnostics
   * @returns a provider response or the reason delivery itself failed
   */
  prepareProviderLauncherUnavailableDelivery(
    adapter: HookProviderAdapterRuntime | null,
    contract: HookLaunchContract,
    code: string,
    reason: string,
    options: NativeLauncherFailure & {
      registeredHookIdentifier: string;
      stopContext: ManagedStopContext | null;
      antigravityGruffPhase: AntigravityGruffPhase | null;
    },
  ): NativeHookDelivery;
}

/** Load the existing validator/recovery owner; throws if its installed module cannot load. */
async function loadSharedHookLaunchRuntime(): Promise<SharedHookLaunchRuntime> {
  // The packaged JavaScript module owns these APIs; URL loading preserves its installed relative dependencies.
  return (await import(
    new URL("./hook-launch-runtime.mjs", import.meta.url).href
  )) as SharedHookLaunchRuntime;
}

/**
 * Preserve shared Stop validation and original accepted bytes; unverified modes retain stdin.
 * Input/read failures recover as invalid context; throws if the installed shared runtime cannot load.
 *
 * @param mode - launch response mode used to identify managed Stop
 * @param projectRoot - selected checkout whose Stop context will be verified
 * @param input - optional stream supplying the original provider payload
 * @returns managed Stop validation when available, or null when it does not apply
 */
export async function readNativeManagedStopContext(
  mode: string,
  projectRoot: string,
  input: NodeJS.ReadableStream = process.stdin,
): Promise<ManagedStopContext | null> {
  const runtime = await loadSharedHookLaunchRuntime();
  return runtime.readManagedStopContext(mode, projectRoot, input);
}

/**
 * Read the Antigravity Gruff event once so launcher failures know whether PreInvocation context is permitted.
 * Non-Gruff modes return null immediately without touching stdin.
 *
 * @param mode - launch response mode used to select the v2 deferred Antigravity Gruff contract
 * @param input - optional stream supplying the original host payload
 * @param environment - launcher environment used to respect any configured timeout override
 * @returns verified phase plus original bytes, or null when this mode does not use deferred Gruff delivery
 */
export async function readNativeAntigravityGruffContext(
  mode: string,
  input: NodeJS.ReadableStream = process.stdin,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<AntigravityGruffContext | null> {
  if (mode !== "antigravity:gruff:goat-flow.hook-result.v1:post-tool:2:75000")
    return null;
  const timeoutMs = resolveHookLaunchTimeoutMs(75_000, environment) ?? 75_000;
  const runtime = await loadSharedHookLaunchRuntime();
  return runtime.readAntigravityGruffContext(mode, input, timeoutMs);
}

/** Recognize the verified Claude continuation that ends only a launcher startup failure. */
function isRepeatedClaudeStop(
  mode: string,
  context: ManagedStopContext | null,
): boolean {
  return (
    mode === "post-turn" &&
    context?.state === "valid" &&
    context.provider === "claude" &&
    context.isContinuation === true
  );
}

/** Name why Antigravity ends Stop without requesting another continuation, keeping cancellation, host error and retry limits distinct. */
function antigravityStopSuppressionLine(
  suppressionReason: ManagedStopContext["suppressionReason"],
): string {
  if (suppressionReason === "user-canceled")
    return "post-turn-safety: ending Stop after user cancellation (USER_CANCELED) with unresolved result; no clean scan was recorded.";
  if (suppressionReason === "host-error")
    return "post-turn-safety: ending Stop after host error (ERROR) with unresolved result; no clean scan was recorded.";
  return "post-turn-safety: ending Stop after continuation limit reached with unresolved result; no clean scan was recorded.";
}

/** Request one retry only after valid initial Stop input; keep invalid input, cancellation, host error and spent retries distinct. */
function antigravityStopFailure(failure: NativeLauncherFailure): number {
  if (failure.childStandardError && failure.childStandardError.length > 0)
    process.stderr.write(failure.childStandardError);
  const detail =
    "post-turn-safety: UNAVAILABLE [" +
    failure.unavailableReasonCode +
    "] " +
    failure.userFacingReason +
    ".";
  const context = failure.stopContext;
  if (context?.state !== "valid")
    return endAntigravityStop(
      detail +
        " Ending Stop without a retry because initial Stop input could not be validated; no clean scan was recorded.",
    );
  if (context.suppressContinuation)
    return endAntigravityStop(
      antigravityStopSuppressionLine(context.suppressionReason) +
        "\n" +
        detail +
        " No clean scan was recorded.",
    );
  process.stdout.write(
    JSON.stringify({
      decision: "continue",
      reason: detail + " No clean scan was recorded.",
    }) + "\n",
  );
  return 0;
}

/** Preserve the unresolved diagnostic on stderr while ending the Antigravity Stop loop with a documented allow decision. */
function endAntigravityStop(reason: string): number {
  process.stderr.write(reason + "\n");
  process.stdout.write('{"decision":"allow"}\n');
  return 0;
}

/** Write one translated provider reply and return its host status, preserving unresolved Antigravity Stop results when continuation is suppressed. */
function writeDeliveredHookOutput(
  delivery: Extract<NativeHookDelivery, { state: "delivered" }>,
  context: ManagedStopContext | null = null,
): number {
  // A completed binary check already carries an allow reply and its only warning on stderr.
  // Only a requested continuation needs the cancellation, error or retry-limit explanation.
  if (delivery.stderr.length > 0) process.stderr.write(delivery.stderr);
  if (context?.provider === "antigravity" && context.suppressContinuation) {
    const reply = JSON.parse(delivery.stdout) as {
      decision: string;
      reason?: string;
    };
    if (reply.decision === "continue") {
      const header = antigravityStopSuppressionLine(context.suppressionReason);
      const detail =
        typeof reply.reason === "string" && reply.reason.length > 0
          ? header + "\n" + reply.reason
          : header;
      return endAntigravityStop(detail);
    }
  }
  if (delivery.stdout.length > 0) process.stdout.write(delivery.stdout);
  return delivery.exitCode;
}

/**
 * Preserve bounded Antigravity Gruff phase behaviour when a startup failure happens before the provider adapter loads.
 * Writes phase-appropriate stdout and stderr and returns host status 0.
 */
function reportAntigravityGruffWithoutAdapter(
  mode: string,
  hookIdentifier: string,
  phase: AntigravityGruffPhase,
  failure: NativeLauncherFailure,
): number {
  if (failure.childStandardError && failure.childStandardError.length > 0)
    process.stderr.write(failure.childStandardError);
  const reason = failure.userFacingReason.slice(0, 1024);
  if (phase === "pre-invocation") {
    const message =
      "gruff-code-quality: UNAVAILABLE\nCoverage: none (0 of 1 completed, 1 skipped).\n- [" +
      failure.unavailableReasonCode +
      "] " +
      reason;
    process.stdout.write(
      JSON.stringify({
        injectSteps: [{ systemMessage: { systemMessage: message } }],
      }) + "\n",
    );
    return 0;
  }
  if (phase === "post-tool") {
    process.stderr.write(
      "gruff-code-quality: hook unavailable [" +
        failure.unavailableReasonCode +
        "]: " +
        reason +
        "; PostToolUse acknowledged without model feedback.\n",
    );
    process.stdout.write("{}\n");
    return 0;
  }
  return reportNativeHookUnavailable(
    mode,
    "[" +
      failure.unavailableReasonCode +
      "] " +
      reason +
      " (Antigravity event phase unavailable; cannot deliver model feedback)",
    hookIdentifier,
  );
}

/** Route a startup failure when no provider adapter or contract is available, preserving Antigravity Gruff phase rules. */
function reportUnavailableWithoutAdapter(
  mode: string,
  hookIdentifier: string,
  phase: AntigravityGruffPhase | null,
  failure: NativeLauncherFailure,
): number {
  if (phase !== null)
    return reportAntigravityGruffWithoutAdapter(
      mode,
      hookIdentifier,
      phase,
      failure,
    );
  return reportNativeHookUnavailable(
    mode,
    failure.userFacingReason,
    hookIdentifier,
  );
}

/** Give a timed-out policy the same retry advice whether its evaluator started or missed the startup deadline. */
function policyTimeoutAdvice(
  hookIdentifier: string,
  failure: NativeLauncherFailure,
): NativeLauncherFailure {
  if (
    failure.unavailableReasonCode !== "execution-timeout" ||
    !["deny-dangerous", "deny-git-mutations"].includes(hookIdentifier)
  )
    return failure;
  return {
    ...failure,
    userFacingReason:
      "The policy check timed out before it finished. The proposed command did not run. Retry the same command",
  };
}

/**
 * Report one launcher failure through existing provider recovery or the legacy fallback.
 * Returns the host status; shared-runtime loading errors propagate to the caller.
 *
 * @param mode - response mode selected before launch
 * @param adapter - resolved provider adapter when one was available
 * @param contract - validated managed launch contract when present
 * @param hookIdentifier - registered hook that could not run
 * @param launchFailure - startup failure and any Stop or Antigravity Gruff phase context needed for delivery
 * @returns the exit status after the failure is delivered through the selected channel
 */
export async function reportNativeLauncherUnavailable(
  mode: string,
  adapter: HookProviderAdapterRuntime | null,
  contract: HookLaunchContract | null,
  hookIdentifier: string,
  launchFailure: NativeLauncherFailure,
): Promise<number> {
  const failure = policyTimeoutAdvice(hookIdentifier, launchFailure);
  const stopContext = failure.stopContext ?? null;
  const antigravityGruffPhase = failure.antigravityGruffPhase ?? null;
  if (mode.startsWith("antigravity:post-turn:"))
    return antigravityStopFailure(failure);
  if (isRepeatedClaudeStop(mode, stopContext)) {
    process.stderr.write(
      "post-turn-safety: hook unavailable: " +
        failure.userFacingReason +
        ".\n" +
        "post-turn-safety: ending repeated Stop after launcher infrastructure failure; no clean scan was recorded.\n",
    );
    return 0;
  }
  if (contract === null || (adapter === null && stopContext === null))
    return reportUnavailableWithoutAdapter(
      mode,
      hookIdentifier,
      antigravityGruffPhase,
      failure,
    );
  const runtime = await loadSharedHookLaunchRuntime();
  const delivery = runtime.prepareProviderLauncherUnavailableDelivery(
    adapter,
    contract,
    failure.unavailableReasonCode,
    failure.userFacingReason,
    {
      ...failure,
      stopContext,
      antigravityGruffPhase,
      registeredHookIdentifier: hookIdentifier,
    },
  );
  if (delivery.state === "delivered") return writeDeliveredHookOutput(delivery);
  if (delivery.stderr.length > 0) process.stderr.write(delivery.stderr);
  return reportNativeHookUnavailable(mode, delivery.reason, hookIdentifier);
}

/**
 * Deliver a legacy policy decision once its output and exit code are safe to use.
 *
 * @param execution - Policy result. A null status means the caller receives an unavailable reply.
 * @returns Host exit code for the decision or unavailable reply.
 */
function renderNativeLegacyPolicyExecution(
  mode: string,
  execution: CapturedHookProcessResult,
  hookIdentifier: string,
): number {
  // Oversized output cannot supply a complete decision, so the agent receives an unavailable result.
  if (execution.hasExceededOutputLimit) {
    return reportNativeHookUnavailable(
      mode,
      "policy output exceeded the result limit",
      hookIdentifier,
    );
  }
  // A success exit still needs readable output before the agent can act on it.
  if (execution.hasInvalidUtf8Output) {
    return reportNativeHookUnavailable(
      mode,
      "policy output was not valid UTF-8",
      hookIdentifier,
    );
  }
  const status = execution.status;
  // Only a successful exit or the legacy policy's explicit deny code carries a decision.
  if (status !== 0 && !(mode === "policy" && status === 2)) {
    return reportNativeHookUnavailable(
      mode,
      `policy exited with status ${status} without a decision`,
      hookIdentifier,
    );
  }
  const claudeStatus = registeredClaudePolicyStatus(
    mode,
    execution,
    hookIdentifier,
  );
  if (claudeStatus !== null) return claudeStatus;
  // An empty reply adds nothing to the caller's output.
  if (execution.stdout.length > 0) process.stdout.write(execution.stdout);
  // Forward any diagnostics that explain the decision.
  if (execution.stderr.length > 0) process.stderr.write(execution.stderr);
  return status;
}

/** Use the saved Claude operands because other hosts can inherit CLAUDE_PROJECT_DIR. */
function registeredClaudePolicyStatus(
  mode: string,
  execution: CapturedHookProcessResult,
  hookIdentifier: string,
): number | null {
  if (
    mode !== "policy" ||
    process.argv[3] !== "CLAUDE_PROJECT_DIR" ||
    process.argv[4] !== ".claude/settings.json"
  )
    return null;
  if (execution.status === 0) {
    // Claude reads stdout as the hook's reply, so an allow must leave it empty. Node writes start-up notices such as
    // `Debugger listening` to stderr. They carry no decision, so the caller passes them on.
    if (execution.stdout === "") return null;
    return reportNativeHookUnavailable(
      mode,
      "policy returned unexpected output for an allow",
      hookIdentifier,
    );
  }
  return writeRegisteredClaudeRefusal(execution) ? 0 : null;
}

/** The bootstrap exits immediately. A refusal needs a complete synchronous write to survive that exit. */
function writeRegisteredClaudeRefusal(
  execution: CapturedHookProcessResult,
): boolean {
  if (
    execution.stdout !== "" ||
    execution.stderr.includes("Policy hook unavailable:")
  )
    return false;
  const match =
    /^BLOCKED: (Policy (?:destructive|repository|secret|unchecked|deny-dangerous|deny-git-mutations): [^\r\n]+)\n$/u.exec(
      execution.stderr,
    );
  if (!match || match[0] !== execution.stderr) return false;
  const bytes = Buffer.from(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: match[1],
      },
    }) + "\n",
  );
  try {
    return writeSync(1, bytes) === bytes.length;
  } catch {
    // The caller retains the original exit-2 refusal if stdout is closed.
    return false;
  }
}

/** Distinguish an Antigravity Gruff phase context from a managed Stop context. */
function isAntigravityGruffContext(
  context: ManagedStopContext | AntigravityGruffContext | null,
): context is AntigravityGruffContext {
  return context !== null && "phase" in context;
}

/** Deliver legacy policy decisions or raw child exit status when no managed provider adapter applies. */
function renderLegacyOrRawExecution(
  mode: string,
  execution: CapturedHookProcessResult,
  hookIdentifier: string,
): number {
  if (["policy", "antigravity", "copilot"].includes(mode))
    return renderNativeLegacyPolicyExecution(mode, execution, hookIdentifier);
  if (execution.status !== null && Number.isInteger(execution.status))
    return execution.status;
  return reportNativeHookUnavailable(
    mode,
    "Node ended without an exit status",
    hookIdentifier,
  );
}

/** Split a unified invocation context into Stop recovery state and any verified Antigravity Gruff phase. */
function splitInvocationContext(
  invocationContext: ManagedStopContext | AntigravityGruffContext | null,
): {
  stopContext: ManagedStopContext | null;
  antigravityGruffPhase: AntigravityGruffPhase | null;
} {
  if (isAntigravityGruffContext(invocationContext))
    return {
      stopContext: null,
      antigravityGruffPhase: invocationContext.phase,
    };
  return { stopContext: invocationContext, antigravityGruffPhase: null };
}

/** Map a child timeout or process launch error to its launcher-owned failure fields, or null when the child finished. */
function launcherFailureForProcessError(
  execution: CapturedHookProcessResult,
  launchTimeout: number,
): Pick<
  NativeLauncherFailure,
  "unavailableReasonCode" | "userFacingReason" | "launcherDurationMs"
> | null {
  if (execution.timedOut) {
    return {
      unavailableReasonCode: "execution-timeout",
      userFacingReason:
        "hook exceeded its deadline; process-tree termination was requested",
      launcherDurationMs: launchTimeout,
    };
  }
  if (execution.launchError) {
    return {
      unavailableReasonCode: "hook-unavailable",
      userFacingReason: "Node could not start",
    };
  }
  return null;
}

/**
 * Deliver one native execution through its existing provider or legacy response contract.
 * Keep the prepared adapter/contract paired; legacy feedback is already relayed during execution.
 * Writes captured provider/policy output and returns host status; shared-runtime errors propagate.
 *
 * @param mode - provider or legacy response channel
 * @param adapter - prepared provider adapter for this contract
 * @param contract - managed launch contract used for delivery
 * @param execution - bounded child status, output, and failure evidence
 * @param launchTimeout - milliseconds allowed for this child, shown in timeout feedback
 * @param hookIdentifier - registration whose output is being delivered
 * @param invocationContext - validated Stop context or verified deferred Antigravity Gruff phase context
 * @returns the host-facing status after the result or failure has been delivered
 */
export async function renderNativeHookExecutionResult(
  mode: string,
  adapter: HookProviderAdapterRuntime | null,
  contract: HookLaunchContract | null,
  execution: CapturedHookProcessResult,
  launchTimeout: number,
  hookIdentifier: string,
  invocationContext: ManagedStopContext | AntigravityGruffContext | null = null,
): Promise<number> {
  const { stopContext, antigravityGruffPhase } =
    splitInvocationContext(invocationContext);
  const processError = launcherFailureForProcessError(execution, launchTimeout);
  if (processError !== null) {
    return reportNativeLauncherUnavailable(
      mode,
      adapter,
      contract,
      hookIdentifier,
      {
        ...processError,
        childStandardError: execution.stderr,
        stopContext,
        antigravityGruffPhase,
        outputMeasurement: execution.output,
      },
    );
  }
  if (adapter !== null) {
    const delivery = adapter.prepareProviderHookResultDelivery(
      execution,
      contract,
      stopContext,
    );
    if (delivery.state === "delivered")
      return writeDeliveredHookOutput(delivery, stopContext);
    return reportNativeLauncherUnavailable(
      mode,
      adapter,
      contract,
      hookIdentifier,
      {
        unavailableReasonCode: "adapter-delivery-failed",
        userFacingReason: delivery.reason,
        childStandardError: delivery.stderr,
        stopContext,
        antigravityGruffPhase,
        outputMeasurement: execution.output,
      },
    );
  }
  return renderLegacyOrRawExecution(mode, execution, hookIdentifier);
}
