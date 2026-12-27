#!/usr/bin/env node
/** Native launcher API and CLI join selected-root validation, saved choices, execution and provider delivery. */
import { existsSync, realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  hookScriptContainmentFailure,
  hookScriptShapeFailure,
  policyChoiceBeforeNativeLaunch,
  prepareHookLaunchRuntime,
  readNativeAntigravityGruffContext,
  readNativeManagedStopContext,
  renderNativeHookExecutionResult,
  reportNativeLauncherUnavailable,
  runNativeHookProcessUntilDeadline,
  type AntigravityGruffContext,
  type ManagedStopContext,
  type PreparedHookLaunchRuntime,
} from "./hook-launch.mjs";

/** Per-invocation state keeps imported calls independent of CLI arguments and earlier launches. */
interface NativeHookInvocation {
  root: string;
  mode: string;
  hookIdentifier: string;
  stopContext: ManagedStopContext | null;
  gruffContext: AntigravityGruffContext | null;
  runtime: PreparedHookLaunchRuntime | null;
}

/** Supply the verified Codex Stop contract fallback when the adapter module did not load. */
function codexStopFallbackContract(stopContext: ManagedStopContext | null) {
  if (stopContext === null) return null;
  return {
    providerIdentifier: "codex",
    responseKind: "post-turn",
    hookEvent: "turn-stop",
    resultProtocol: "goat-flow.hook-result.v1",
    adapterVersion: "1",
    launcherDeadlineMs: 75000,
  };
}

/** Extract prepared adapter and contract fields when runtime preparation succeeded. */
function preparedDeliveryTarget(
  runtime: PreparedHookLaunchRuntime | null,
  stopContext: ManagedStopContext | null,
) {
  if (runtime?.failureReason === null) {
    return {
      adapter: runtime.providerAdapterRuntime,
      contract: runtime.launchContract,
    };
  }
  return {
    adapter: null,
    contract: codexStopFallbackContract(stopContext),
  };
}

/** Deliver a startup refusal using verified Stop recovery, deferred Gruff phase, or the existing host fallback. */
async function reportStartupFailure(
  invocation: NativeHookInvocation,
  reason: string,
  code = "hook-unavailable",
): Promise<number> {
  const { mode, root, hookIdentifier, stopContext, gruffContext, runtime } =
    invocation;
  const target = preparedDeliveryTarget(runtime, stopContext);
  const context =
    mode === "post-turn"
      ? await readNativeManagedStopContext(mode, root)
      : stopContext;
  return reportNativeLauncherUnavailable(
    mode,
    target.adapter,
    target.contract,
    hookIdentifier,
    {
      unavailableReasonCode: code,
      userFacingReason: reason,
      stopContext: context,
      antigravityGruffPhase: gruffContext?.phase ?? null,
    },
  );
}

/** Build the child environment, forwarded stdin bytes and remaining deadline for one validated launch. */
function buildExecutionSettings(
  invocation: NativeHookInvocation,
  ready: Extract<PreparedHookLaunchRuntime, { failureReason: null }>,
) {
  const { mode, stopContext, gruffContext } = invocation;
  const environment = { ...ready.hookEnvironment };
  delete environment.GOAT_FLOW_STOP_RECOVERY_OWNER;
  if (stopContext?.state === "valid")
    environment.GOAT_FLOW_STOP_RECOVERY_OWNER = "launcher";
  const activeContext = stopContext ?? gruffContext;
  const deadlineAt = activeContext?.deadlineAt ?? Infinity;
  return {
    environment,
    timeout: Math.min(ready.launchTimeout, deadlineAt - Date.now()),
    shouldCaptureResult:
      ready.providerAdapterRuntime !== null ||
      ["policy", "antigravity", "copilot"].includes(mode),
    acceptedStopInput: activeContext?.acceptedInput ?? null,
    invocationContext: activeContext,
  };
}

/** Start one validated evaluator within the original deadline and return its translated status. */
async function executeHook(
  invocation: NativeHookInvocation,
  ready: Extract<PreparedHookLaunchRuntime, { failureReason: null }>,
  script: string,
): Promise<number> {
  const { root, mode, hookIdentifier } = invocation;
  const settings = buildExecutionSettings(invocation, ready);
  if (settings.timeout <= 0)
    return reportStartupFailure(
      invocation,
      "hook exceeded its deadline before the scanner could start",
      "execution-timeout",
    );
  const execution = await runNativeHookProcessUntilDeadline(
    script,
    root,
    settings.environment,
    settings.timeout,
    process.platform,
    {
      shouldCaptureResult: settings.shouldCaptureResult,
      acceptedStopInput: settings.acceptedStopInput,
    },
  );
  return renderNativeHookExecutionResult(
    mode,
    ready.providerAdapterRuntime,
    ready.launchContract,
    execution,
    settings.timeout,
    hookIdentifier,
    settings.invocationContext,
  );
}

/** Prepare independent invocation state while preserving the existing Stop, deferred Gruff and startup ordering. */
async function prepareNativeHookInvocation(
  scriptArgument: string,
  responseMode: string | undefined,
  options: { root?: string | undefined } | undefined,
): Promise<NativeHookInvocation> {
  const mode = responseMode ?? "policy";
  const root = options?.root ?? process.cwd();
  const hookIdentifier = basename(scriptArgument.replaceAll("\\", "/"), ".mjs");
  // Healthy legacy Claude scans retain stdin; only a startup failure reads their Stop context.
  const stopContext =
    mode === "post-turn"
      ? null
      : await readNativeManagedStopContext(mode, root);
  const gruffContext = await readNativeAntigravityGruffContext(mode);
  return {
    root,
    mode,
    hookIdentifier,
    stopContext,
    gruffContext,
    runtime:
      stopContext === null && gruffContext === null
        ? null
        : await prepareHookLaunchRuntime(mode, process.env),
  };
}

/** Return a pre-launch stdin validation failure when Stop or deferred Gruff input cannot be forwarded safely. */
function preLaunchInputFailure(
  invocation: NativeHookInvocation,
): { code: string; reason: string } | null {
  if (invocation.stopContext?.state === "invalid") {
    return {
      code: "input-invalid",
      reason: "Stop context is missing, oversized or invalid",
    };
  }
  return invocation.gruffContext?.readFailure ?? null;
}

/** A provider can retain this exact registration after an upgrade removes the reminder. */
function isRetiredReminder(scriptArgument: string, mode: string): boolean {
  return (
    scriptArgument === ".goat-flow/hooks/milestone-timing.mjs" &&
    ["timing-codex", "timing-claude", "timing-antigravity"].includes(mode)
  );
}

/**
 * Run one native hook for a caller-selected project and return its provider status.
 * Importing this module never launches a hook; registered bootstraps pass their validated root.
 * Throws unexpected runtime errors to the bootstrap's unavailable handler.
 *
 * @param scriptArgument - repository-relative native hook path registered for this provider
 * @param responseMode - requested legacy or managed response route
 * @param options - caller-selected checkout root when one was verified
 * @returns the exit status delivered by the chosen provider or startup failure route
 */
export async function runHookNative(
  scriptArgument: string,
  responseMode?: string,
  options?: { root?: string | undefined },
): Promise<number> {
  const invocation = await prepareNativeHookInvocation(
    scriptArgument,
    responseMode,
    options,
  );
  const { root, mode, hookIdentifier } = invocation;
  const inputFailure = preLaunchInputFailure(invocation);
  if (inputFailure !== null)
    return reportStartupFailure(
      invocation,
      inputFailure.reason,
      inputFailure.code,
    );
  const script = resolve(root, scriptArgument);
  const containmentFailure = hookScriptContainmentFailure(root, script);
  if (containmentFailure !== null)
    return reportStartupFailure(invocation, containmentFailure);
  const present = existsSync(script);
  if (present) {
    const shapeFailure = hookScriptShapeFailure(root, script);
    if (shapeFailure !== null)
      return reportStartupFailure(invocation, shapeFailure);
  }
  // Never run a retired script, including an edited copy that install preserved.
  if (isRetiredReminder(scriptArgument, mode)) return 0;
  if (!present)
    return reportStartupFailure(invocation, "hook script was not found");
  const choice = await policyChoiceBeforeNativeLaunch(
    root,
    hookIdentifier,
    mode,
  );
  if (choice !== null) return choice;
  invocation.runtime ??= await prepareHookLaunchRuntime(mode, process.env);
  if (invocation.runtime.failureReason !== null)
    return reportStartupFailure(invocation, invocation.runtime.failureReason);
  return executeHook(invocation, invocation.runtime, script);
}

const launchedModuleArgument = process.argv[1];
let launchedModulePath = "";
if (launchedModuleArgument) {
  const resolvedLaunchPath = resolve(launchedModuleArgument);
  try {
    launchedModulePath = realpathSync(resolvedLaunchPath);
  } catch {
    // An upgrade can replace the loaded path; retain the lexical spelling for import detection.
    launchedModulePath = resolvedLaunchPath;
  }
}
const currentModulePath = realpathSync(fileURLToPath(import.meta.url));
// Match the existing launcher's physical-path and Windows case-insensitive entry detection.
const launchedAsProgram =
  process.platform === "win32"
    ? launchedModulePath.toLowerCase() === currentModulePath.toLowerCase()
    : launchedModulePath === currentModulePath;
if (launchedAsProgram) {
  process.exitCode = await runHookNative(
    process.argv[2] ?? "",
    process.argv[3] ?? "policy",
  );
}
