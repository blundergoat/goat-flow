#!/usr/bin/env node
/**
 * Check the selected project's hook file and saved settings before starting the evaluator.
 * Codex runs this file as a CLI. Other current bootstraps import runHookNative and exit as soon as it returns a status.
 * Both routes must finish writing the agent's reply before the process exits.
 */
import { existsSync, realpathSync, writeSync } from "node:fs";
import { basename, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  AntigravityGruffContext,
  ManagedStopContext,
  PreparedHookLaunchRuntime,
} from "./hook-launch.mjs";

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
// An import must leave stdin and the final exit status to the bootstrap. Compare physical paths so a linked CLI still runs.
const launchedAsProgram =
  process.platform === "win32"
    ? launchedModulePath.toLowerCase() === currentModulePath.toLowerCase()
    : launchedModulePath === currentModulePath;

/**
 * Give direct policy callers an explicit refusal even when the launcher's dependencies cannot load.
 * A generic process failure alone can leave the host free to run the command.
 *
 * @throws The original error for importers and feedback hooks.
 */
function refuseDamagedLaunch(error: unknown): never {
  const mode = process.argv[3] ?? "policy";
  if (
    !launchedAsProgram ||
    !["policy", "antigravity", "copilot"].includes(mode)
  )
    throw error;
  const reason = `Policy hook unavailable: ${basename(process.argv[2] ?? "", ".mjs")}: a hook launcher file is missing or damaged. Request refused. Do not retry. Ask the user to run \`goat-flow hooks list . --format text\` in their own terminal, from the project root, to see repair options.`;
  if (mode === "policy") {
    writeSync(2, `BLOCKED: ${reason}\n`);
    process.exit(2);
  }
  writeSync(
    1,
    `${JSON.stringify(
      mode === "copilot"
        ? { permissionDecision: "deny", permissionDecisionReason: reason }
        : { decision: "deny", reason },
    )}\n`,
  );
  process.exit(0);
}

// Loaded here rather than by a static import, so that a damaged file still gets a refusal.
const {
  hookScriptContainmentFailure,
  hookScriptShapeFailure,
  policyChoiceBeforeNativeLaunch,
  prepareHookLaunchRuntime,
  readNativeAntigravityGruffContext,
  readNativeManagedStopContext,
  renderNativeHookExecutionResult,
  reportNativeLauncherUnavailable,
  runNativeHookProcessUntilDeadline,
} = await import("./hook-launch.mjs").catch(refuseDamagedLaunch);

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

/** Check the script, the saved choice and the runtime in that order, then run the hook or report why it cannot run. */
async function launchNativeHook(
  scriptArgument: string,
  responseMode: string | undefined,
  options: { root?: string | undefined } | undefined,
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

/** Queue an empty write behind any pending output so a bootstrap cannot cut a JSON refusal short by exiting early. */
function replySent(stream: NodeJS.WriteStream): Promise<void> {
  if (stream.writableLength === 0) return Promise.resolve();
  return new Promise<void>((done) => {
    // A closed pipe ends the wait without changing the hook's exit status.
    const onError = () => {
      done();
    };
    stream.once("error", onError);
    stream.write("", (error) => {
      // A failed write emits its error after this callback. Successful calls can release the listener immediately.
      if (!error) stream.off("error", onError);
      done();
    });
  });
}

/**
 * Run one native hook and wait for both output streams before handing control back to the bootstrap.
 *
 * @param scriptArgument - repository-relative native hook path registered for this provider
 * @param responseMode - requested legacy or managed response route
 * @param options - caller-selected checkout root when one was verified
 * @returns the exit status delivered by the chosen provider or startup failure route
 * @throws unexpected runtime errors for the bootstrap to report as an unavailable hook
 */
export async function runHookNative(
  scriptArgument: string,
  responseMode?: string,
  options?: { root?: string | undefined },
): Promise<number> {
  const status = await launchNativeHook(scriptArgument, responseMode, options);
  await replySent(process.stdout);
  await replySent(process.stderr);
  return status;
}

if (launchedAsProgram) {
  process.exitCode = await runHookNative(
    process.argv[2] ?? "",
    process.argv[3] ?? "policy",
  ).catch(refuseDamagedLaunch);
}
