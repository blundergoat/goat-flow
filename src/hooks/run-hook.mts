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
  readNativeManagedStopContext,
  renderNativeHookExecutionResult,
  reportNativeLauncherUnavailable,
  runNativeHookProcessUntilDeadline,
  type ManagedStopContext,
  type PreparedHookLaunchRuntime,
} from "./hook-launch.mjs";

/** Per-invocation state keeps imported calls independent of CLI arguments and earlier launches. */
interface NativeHookInvocation {
  root: string;
  mode: string;
  hookIdentifier: string;
  stopContext: ManagedStopContext | null;
  runtime: PreparedHookLaunchRuntime | null;
}

/** Deliver a startup refusal using verified Stop recovery or the existing host fallback. */
async function reportStartupFailure(
  invocation: NativeHookInvocation,
  reason: string,
  code = "hook-unavailable",
): Promise<number> {
  const { mode, root, hookIdentifier, stopContext, runtime } = invocation;
  const ready = runtime?.failureReason === null ? runtime : null;
  const fallback =
    stopContext === null
      ? null
      : {
          providerIdentifier: "codex",
          responseKind: "post-turn",
          hookEvent: "turn-stop",
          resultProtocol: "goat-flow.hook-result.v1",
          adapterVersion: "1",
          launcherDeadlineMs: 75000,
        };
  const context =
    mode === "post-turn"
      ? await readNativeManagedStopContext(mode, root)
      : stopContext;
  return reportNativeLauncherUnavailable(
    mode,
    ready?.providerAdapterRuntime ?? null,
    ready?.launchContract ?? fallback,
    hookIdentifier,
    {
      unavailableReasonCode: code,
      userFacingReason: reason,
      stopContext: context,
    },
  );
}

/** Start one validated evaluator within the original Stop deadline and return its translated status. */
async function executeHook(
  invocation: NativeHookInvocation,
  ready: Extract<PreparedHookLaunchRuntime, { failureReason: null }>,
  script: string,
): Promise<number> {
  const { root, mode, stopContext, hookIdentifier } = invocation;
  const environment = { ...ready.hookEnvironment };
  delete environment.GOAT_FLOW_STOP_RECOVERY_OWNER;
  if (stopContext?.state === "valid")
    environment.GOAT_FLOW_STOP_RECOVERY_OWNER = "launcher";
  const timeout = Math.min(
    ready.launchTimeout,
    (stopContext?.deadlineAt ?? Infinity) - Date.now(),
  );
  if (timeout <= 0)
    return reportStartupFailure(
      invocation,
      "hook exceeded its deadline before the scanner could start",
      "execution-timeout",
    );
  const execution = await runNativeHookProcessUntilDeadline(
    script,
    root,
    environment,
    timeout,
    process.platform,
    {
      shouldCaptureResult:
        ready.providerAdapterRuntime !== null ||
        ["policy", "antigravity", "copilot"].includes(mode),
      acceptedStopInput: stopContext?.acceptedInput ?? null,
    },
  );
  return renderNativeHookExecutionResult(
    mode,
    ready.providerAdapterRuntime,
    ready.launchContract,
    execution,
    timeout,
    hookIdentifier,
    stopContext,
  );
}

/** Prepare independent invocation state while preserving the existing Stop and startup ordering. */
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
  return {
    root,
    mode,
    hookIdentifier,
    stopContext,
    runtime:
      stopContext === null
        ? null
        : await prepareHookLaunchRuntime(mode, process.env),
  };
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
  const { root, mode, stopContext, hookIdentifier } = invocation;
  if (stopContext?.state === "invalid")
    return reportStartupFailure(
      invocation,
      "Stop context is missing, oversized or invalid",
      "input-invalid",
    );
  const script = resolve(root, scriptArgument);
  const pathFailure =
    hookScriptContainmentFailure(root, script) ??
    (!existsSync(script)
      ? "hook script was not found"
      : hookScriptShapeFailure(root, script));
  if (pathFailure !== null)
    return reportStartupFailure(invocation, pathFailure);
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
