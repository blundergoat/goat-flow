/**
 * Real Node evaluator fixtures protect final native replies, buffered policy decisions and failure recovery.
 *
 * They cover what each provider receives: adapted findings, quiet clean results, and refusals of malformed or flooded output.
 * Run it after changing how a hook result is adapted to a provider's reply format.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";

const hooks = new URL("../../workflow/hooks/", import.meta.url);
const launchUrl = new URL("hook-launch.mjs", hooks).href;
/** Long enough for Node to start and print before a hung hook is stopped. A busy macOS runner needed more than 400 ms. */
const hangLimitMs = 1_500;
const codexStop = "codex:post-turn:goat-flow.hook-result.v1:turn-stop:1:75000";
const antigravityPolicy =
  "antigravity:policy:goat-flow.hook-result.v1:pre-tool:1:25000";

/**
 * Own the selected root and every evaluator/recovery file until the case finishes.
 * It writes the project folder to the filesystem and removes it when the test ends.
 */
function projectFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "goat-native-result-"));
  mkdirSync(join(root, ".goat-flow"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

/** Produce a complete neutral fixture with findings only when its outcome needs them. */
function resultEnvelope(mode: string, outcome = "block", adapterVersion = "1") {
  const [provider, kind, , event] = mode.split(":");
  return {
    schema: "goat-flow.hook-result.v1",
    hookId:
      kind === "policy"
        ? "deny-dangerous"
        : kind === "gruff"
          ? "gruff-code-quality"
          : "post-turn-safety",
    event,
    outcome,
    coverage: {
      status: "complete",
      attemptedUnits: 1,
      completedUnits: 1,
      skippedUnits: 0,
    },
    reasonCode: outcome === "pass" ? "completed-clean" : "findings-reported",
    findings:
      outcome === "pass"
        ? []
        : [{ code: "fixture-finding", message: "Review the changed file" }],
    execution: {
      hookVersion: "1.18.0",
      provider,
      providerMode: "managed",
      adapterName: `${provider}-${event}`,
      adapterVersion,
      durationMs: 12,
    },
  };
}

/**
 * Send the fixture through real native execution and rendering with no shell on PATH.
 * It writes the fixture script and spawns it through Node.
 */
function execute(
  root: string,
  mode: string,
  body: string,
  active = false,
  timeout = 5000,
  missingRoot = false,
) {
  const script = join(root, "evaluator.mjs");
  writeFileSync(script, body);
  const probe = `
    const native = await import(${JSON.stringify(launchUrl)});
    const [root, mode, script, timeout, missingRoot] = process.argv.slice(1);
    const prepared = await native.prepareHookLaunchRuntime(mode,process.env);
    if (prepared.failureReason !== null) throw new Error(prepared.failureReason);
    const context = mode === ${JSON.stringify(codexStop)} ? await native.readNativeManagedStopContext(mode,root) : null;
    const capture = prepared.providerAdapterRuntime !== null || ["policy","antigravity","copilot"].includes(mode);
    const execution = await native.runNativeHookProcessUntilDeadline(script,missingRoot === "true" ? root+"/missing" : root,
      prepared.hookEnvironment,Number(timeout),process.platform,
      {shouldCaptureResult:capture,acceptedStopInput:context?.acceptedInput??Buffer.alloc(0)});
    process.exitCode = await native.renderNativeHookExecutionResult(mode,prepared.providerAdapterRuntime,
      prepared.launchContract,execution,Number(timeout),"deny-dangerous",context);
  `;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      probe,
      root,
      mode,
      script,
      String(timeout),
      String(missingRoot),
    ],
    {
      cwd: root,
      env: { ...process.env, PATH: "" },
      input: JSON.stringify({
        hook_event_name: "Stop",
        session_id: "fixture-session",
        turn_id: "fixture-turn",
        stop_hook_active: active,
      }),
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  return result;
}

/** Emit one neutral fixture and an independent child diagnostic. */
function emit(envelope: ReturnType<typeof resultEnvelope>) {
  return `process.stderr.write("child diagnostic\\n");process.stdout.write(${JSON.stringify(JSON.stringify(envelope))});`;
}

test("native completed results adapt real findings across provider reply shapes", (t) => {
  const root = projectFixture(t);
  for (const [mode, outcome] of [
    ["claude:gruff:goat-flow.hook-result.v1:post-tool:1:75000", "advisory"],
    ["codex:gruff:goat-flow.hook-result.v1:post-tool:1:75000", "advisory"],
    ["copilot:gruff:goat-flow.hook-result.v1:post-tool:1:75000", "advisory"],
    [codexStop, "block"],
    ["copilot:policy:goat-flow.hook-result.v1:pre-tool:1:25000", "block"],
    [antigravityPolicy, "block"],
  ]) {
    const result = execute(root, mode, emit(resultEnvelope(mode, outcome)));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "child diagnostic\n");
    const response = JSON.parse(result.stdout);
    if (mode.includes(":gruff:") && !mode.startsWith("copilot:")) {
      assert.equal(response.hookSpecificOutput.hookEventName, "PostToolUse");
      assert.match(
        response.hookSpecificOutput.additionalContext,
        /Review the changed file/u,
      );
    }
    if (mode.startsWith("copilot:gruff:"))
      assert.match(response.additionalContext, /Review the changed file/u);
    if (mode === codexStop) assert.equal(response.decision, "block");
    if (mode.startsWith("copilot:policy:"))
      assert.equal(response.permissionDecision, "deny");
    if (mode === antigravityPolicy) assert.equal(response.decision, "deny");
    assert.match(result.stdout, /Review the changed file/u);
    assert.equal(response.schema, undefined);
  }
});

test("native clean results keep quiet replies and Antigravity explicit allow", (t) => {
  const root = projectFixture(t);
  for (const mode of [
    "claude:gruff:goat-flow.hook-result.v1:post-tool:1:75000",
    "codex:gruff:goat-flow.hook-result.v1:post-tool:1:75000",
    "copilot:gruff:goat-flow.hook-result.v1:post-tool:1:75000",
    codexStop,
    "copilot:policy:goat-flow.hook-result.v1:pre-tool:1:25000",
    antigravityPolicy,
  ]) {
    const result = execute(root, mode, emit(resultEnvelope(mode, "pass")));
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "child diagnostic\n");
    assert.equal(
      result.stdout,
      mode === antigravityPolicy ? '{"decision":"allow"}\n' : "",
    );
  }
});

// Each fixture child prints one kind of bad result: broken JSON, invalid UTF-8, a wrong adapter version, a failed status or too much output.
test("native invalid results refuse malformed bytes, stale identity, failed status and output floods", (t) => {
  const root = projectFixture(t);
  for (const [body, reason, diagnostic] of [
    [
      'process.stderr.write("child diagnostic\\n");process.stdout.write("{");',
      /adapter-delivery-failed/u,
      true,
    ],
    [
      'process.stderr.write("child diagnostic\\n");process.stdout.write(Buffer.from([0xff]));',
      /not valid UTF-8/u,
      true,
    ],
    [
      emit(resultEnvelope(antigravityPolicy, "block", "2")),
      /adapter version does not match/u,
      true,
    ],
    [
      emit(resultEnvelope(antigravityPolicy)) + "process.exitCode=7;",
      /without a complete result envelope/u,
      true,
    ],
    [
      "process.stdout.write(Buffer.alloc(65537,0x61));",
      /envelope.*limit/u,
      false,
    ],
  ] as const) {
    const result = execute(root, antigravityPolicy, body);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).decision, "deny");
    assert.match(JSON.parse(result.stdout).reason, reason);
    if (diagnostic) assert.equal(result.stderr, "child diagnostic\n");
  }
});

test("native legacy policies retain valid decisions and withhold untrusted child output", (t) => {
  const root = projectFixture(t);
  for (const mode of ["policy", "copilot", "antigravity"]) {
    const allowed = execute(
      root,
      mode,
      'process.stdout.write("accepted\\n");process.stderr.write("diagnostic\\n");',
    );
    assert.equal(allowed.status, 0, `${mode}: ${allowed.stderr}`);
    assert.equal(allowed.stdout, "accepted\n", `${mode}`);
    assert.equal(allowed.stderr, "diagnostic\n", `${mode}`);
    const failed = execute(
      root,
      mode,
      'process.stdout.write("untrusted child output");process.exitCode=7;',
    );
    assert.equal(failed.status, mode === "policy" ? 2 : 0, `${mode}`);
    assert.doesNotMatch(failed.stdout, /untrusted child output/u, `${mode}`);
    assert.match(
      failed.stdout + failed.stderr,
      /policy exited with status 7 without a decision/u,
      `${mode}`,
    );
  }
  const denied = execute(
    root,
    "policy",
    'process.stdout.write("denied\\n");process.stderr.write("blocked\\n");process.exitCode=2;',
  );
  assert.equal(denied.status, 2);
  assert.equal(denied.stdout, "denied\n");
  assert.equal(denied.stderr, "blocked\n");
  const flooded = execute(
    root,
    "policy",
    "process.stdout.write(Buffer.alloc(10001,0x61));",
  );
  assert.equal(flooded.status, 2);
  assert.equal(flooded.stdout, "");
  assert.match(flooded.stderr, /policy output exceeded the result limit/u);
});

test("native legacy feedback retains relayed streams and the evaluator status", (t) => {
  const root = projectFixture(t);
  for (const [mode, status] of [
    ["gruff", 7],
    ["post-turn", 2],
  ] as const) {
    const result = execute(
      root,
      mode,
      `process.stdout.write("feedback\\n");process.stderr.write("diagnostic\\n");process.exitCode=${status};`,
    );
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, "feedback\n");
    assert.equal(result.stderr, "diagnostic\n");
  }
});

test("native deadline and launch errors use managed Stop recovery without a clean-scan claim", (t) => {
  const root = projectFixture(t);
  const body =
    'process.stderr.write("ready\\n");process.stdout.write("{");setInterval(()=>{},1000);';
  const initial = execute(root, codexStop, body, false, 3000);
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(initial.stderr, "ready\n");
  assert.equal(JSON.parse(initial.stdout).decision, "block");
  assert.match(JSON.parse(initial.stdout).reason, /execution-timeout/u);
  const repeated = execute(root, codexStop, body, true, 3000);
  assert.equal(repeated.status, 0, repeated.stderr);
  const warning = JSON.parse(repeated.stdout);
  assert.equal(warning.decision, undefined);
  assert.equal(warning.continue, undefined);
  assert.match(
    warning.systemMessage,
    /bounded-reentry-ended.*no clean scan was recorded; coverage none/u,
  );
  const unavailable = execute(
    projectFixture(t),
    codexStop,
    "",
    false,
    5000,
    true,
  );
  assert.equal(unavailable.status, 0, unavailable.stderr);
  assert.equal(JSON.parse(unavailable.stdout).decision, "block");
  assert.match(JSON.parse(unavailable.stdout).reason, /Node could not start/u);
});

const antigravityStop =
  "antigravity:post-turn:goat-flow.hook-result.v1:turn-stop:1:75000";

/**
 * Run an Antigravity Stop fixture script through the real native launcher and return its raw streams.
 * Side effects: writes `ag-stop-evaluator.mjs` inside `root` and spawns a child Node process.
 */
function executeAntigravityStop(
  root: string,
  body: string,
  rawInput: string,
  timeout = 5000,
) {
  const script = join(root, "ag-stop-evaluator.mjs");
  writeFileSync(script, body);
  const probe = `
    const native = await import(${JSON.stringify(launchUrl)});
    const [root, mode, script, timeout] = process.argv.slice(1);
    const context = await native.readNativeManagedStopContext(mode, root);
    const prepared = await native.prepareHookLaunchRuntime(mode, process.env);
    if (context?.state === "invalid") {
      process.exitCode = await native.reportNativeLauncherUnavailable(
        mode, prepared.providerAdapterRuntime, prepared.launchContract, "post-turn-safety",
        { unavailableReasonCode: "input-invalid", userFacingReason: "Stop context is missing, oversized or invalid", stopContext: context },
      );
    } else {
      const execution = await native.runNativeHookProcessUntilDeadline(
        script, root, prepared.hookEnvironment, Number(timeout), process.platform,
        { shouldCaptureResult: true, acceptedStopInput: context?.acceptedInput ?? Buffer.alloc(0) },
      );
      process.exitCode = await native.renderNativeHookExecutionResult(
        mode, prepared.providerAdapterRuntime, prepared.launchContract, execution, Number(timeout), "post-turn-safety", context,
      );
    }
  `;
  const result = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      probe,
      root,
      antigravityStop,
      script,
      String(timeout),
    ],
    {
      cwd: root,
      env: { ...process.env, PATH: "" },
      input: rawInput,
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  return result;
}

// Fixture purpose: exercise Antigravity Stop launcher recovery across invalid input, timeout, bounded-reentry-ended, cancellation and error without live hosts.
test("Antigravity Stop preserves invalid input, bounded-reentry-ended, launcher timeout, and cancellation distinctions", (t) => {
  const root = projectFixture(t);
  const validInitial = JSON.stringify({
    hookEventName: "Stop",
    conversationId: "ag-fixture",
    executionNum: 0,
    continuationActive: false,
    terminationReason: "NO_TOOL_CALL",
  });
  const validRetry = JSON.stringify({
    hookEventName: "Stop",
    conversationId: "ag-fixture",
    executionNum: 1,
    continuationActive: true,
    terminationReason: "NO_TOOL_CALL",
  });

  // Invalid initial input stays unavailable on stderr without claiming cancellation or a spent retry.
  const invalid = executeAntigravityStop(root, "", "{");
  assert.equal(invalid.status, 0);
  assert.deepEqual(JSON.parse(invalid.stdout), { decision: "allow" });
  assert.match(
    invalid.stderr,
    /post-turn-safety: UNAVAILABLE \[input-invalid\].*initial Stop input could not be validated; no clean scan was recorded\./u,
  );
  assert.doesNotMatch(
    invalid.stderr,
    /USER_CANCELED|host error|continuation limit reached/u,
  );

  // Valid initial launcher timeout requests one continuation and preserves child diagnostics.
  const hangBody =
    'process.stderr.write("child-timeout-diag\\n");setInterval(()=>{},1000);';
  const initialTimeout = executeAntigravityStop(
    root,
    hangBody,
    validInitial,
    hangLimitMs,
  );
  assert.equal(initialTimeout.status, 0);
  assert.equal(initialTimeout.stderr, "child-timeout-diag\n");
  const initialReply = JSON.parse(initialTimeout.stdout);
  assert.equal(initialReply.decision, "continue");
  assert.match(
    initialReply.reason,
    /post-turn-safety: UNAVAILABLE \[execution-timeout\]/u,
  );

  // Suppressed retry launcher timeout ends with allow + continuation-limit-reached + UNAVAILABLE.
  const retryTimeout = executeAntigravityStop(
    root,
    hangBody,
    validRetry,
    hangLimitMs,
  );
  assert.equal(retryTimeout.status, 0);
  assert.deepEqual(JSON.parse(retryTimeout.stdout), { decision: "allow" });
  assert.match(retryTimeout.stderr, /child-timeout-diag/u);
  assert.match(
    retryTimeout.stderr,
    /ending Stop after continuation limit reached with unresolved result; no clean scan was recorded\./u,
  );
  assert.match(
    retryTimeout.stderr,
    /post-turn-safety: UNAVAILABLE \[execution-timeout\]/u,
  );

  // Bounded-reentry-ended incomplete envelope on Antigravity retry never degrades to silent allow.
  const boundedEnvelope = {
    ...resultEnvelope(antigravityStop, "incomplete"),
    coverage: {
      status: "none",
      attemptedUnits: 1,
      completedUnits: 0,
      skippedUnits: 1,
    },
    reasonCode: "bounded-reentry-ended",
    findings: [
      {
        code: "bounded-reentry-ended",
        message: "Repeated infrastructure failure ended replay",
      },
    ],
  };
  const boundedRetry = executeAntigravityStop(
    root,
    emit(boundedEnvelope),
    validRetry,
  );
  assert.equal(boundedRetry.status, 0);
  assert.deepEqual(JSON.parse(boundedRetry.stdout), { decision: "allow" });
  assert.match(
    boundedRetry.stderr,
    /ending Stop after continuation limit reached with unresolved result; no clean scan was recorded\./u,
  );
  assert.match(boundedRetry.stderr, /post-turn-safety: INCOMPLETE/u);
  assert.match(
    boundedRetry.stderr,
    /Repeated infrastructure failure ended replay/u,
  );

  // Cancellation and host error preserve distinct causes on launcher timeout and delivered findings.
  for (const [reason, expected] of [
    ["USER_CANCELED", /user cancellation \(USER_CANCELED\)/u],
    ["ERROR", /host error \(ERROR\)/u],
  ] as const) {
    const input = JSON.stringify({
      hookEventName: "Stop",
      conversationId: "ag-fixture",
      executionNum: 0,
      continuationActive: false,
      terminationReason: reason,
    });
    const ended = executeAntigravityStop(
      root,
      emit(resultEnvelope(antigravityStop, "block")),
      input,
    );
    assert.equal(ended.status, 0);
    assert.deepEqual(JSON.parse(ended.stdout), { decision: "allow" });
    assert.match(ended.stderr, expected);
    assert.match(ended.stderr, /post-turn-safety: BLOCK/u);
  }
});

const antigravityGruff =
  "antigravity:gruff:goat-flow.hook-result.v1:post-tool:2:75000";

for (const scenario of [
  "before-emission",
  "success",
  "adapter-rejection",
  "output-error",
]) {
  test(`Antigravity Gruff checks the next invocation after ${scenario}`, (t) => {
    // Run each stream failure in a separate launcher process so it cannot intercept the test runner's output.
    const probe = fileURLToPath(
      new URL("./hook-result-delivery.helpers.ts", import.meta.url),
    );
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", probe, projectFixture(t), antigravityGruff, scenario],
      { encoding: "utf8", timeout: 20_000 },
    );
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    assert.equal(JSON.parse(result.stdout).scenario, scenario);
  });
}

/**
 * Run an Antigravity Gruff script through `runHookNative` with bounded timeout and return raw stdout, stderr and exit status.
 *
 * Writes the fixture script under `root` when `body` is non-null and spawns Node with an empty PATH.
 */
function executeAntigravityGruffViaLauncher(
  root: string,
  scriptName: string,
  body: string | null,
  rawInput: string,
  timeoutMs = 5000,
) {
  const scriptPath = join(root, scriptName);
  if (body !== null) writeFileSync(scriptPath, body);
  const runHookUrl = new URL("run-hook.mjs", hooks).href;
  const probe = `
    const { runHookNative } = await import(${JSON.stringify(runHookUrl)});
    const [root, scriptName, mode] = process.argv.slice(1);
    process.exitCode = await runHookNative(scriptName, mode, { root });
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", probe, root, scriptName, antigravityGruff],
    {
      cwd: root,
      env: {
        ...process.env,
        PATH: "",
        GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: String(timeoutMs),
      },
      input: rawInput,
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  return result;
}

/**
 * Run an Antigravity Gruff launch-error fixture (`missingRoot`) through the shared launcher API and return raw streams.
 *
 * Writes `ag-gruff-launch-error.mjs` inside `root` and spawns Node against a nonexistent child cwd.
 */
function executeAntigravityGruffLaunchFailure(root: string, rawInput: string) {
  const script = join(root, "ag-gruff-launch-error.mjs");
  writeFileSync(script, "");
  const probe = `
    const native = await import(${JSON.stringify(launchUrl)});
    const [root, mode, script] = process.argv.slice(1);
    const gruffContext = await native.readNativeAntigravityGruffContext(mode);
    const prepared = await native.prepareHookLaunchRuntime(mode, process.env);
    if (prepared.failureReason !== null) throw new Error(prepared.failureReason);
    const execution = await native.runNativeHookProcessUntilDeadline(
      script, root + "/missing", prepared.hookEnvironment, 5000, process.platform,
      { shouldCaptureResult: true, acceptedStopInput: gruffContext?.acceptedInput ?? null },
    );
    process.exitCode = await native.renderNativeHookExecutionResult(
      mode, prepared.providerAdapterRuntime, prepared.launchContract, execution,
      5000, "gruff-code-quality", gruffContext,
    );
  `;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", probe, root, antigravityGruff, script],
    {
      cwd: root,
      env: { ...process.env, PATH: "" },
      input: rawInput,
      encoding: "utf8",
      timeout: 15000,
    },
  );
  assert.equal(result.error, undefined);
  return result;
}

/**
 * Fixture purpose: compare paired PreInvocation, PostToolUse and unknown-phase failures across timeout, startup failure, launch error and stdin forwarding.
 *
 * Creates temporary scripts under `root` and spawns Node launcher child processes without touching live provider hosts.
 */
test("Antigravity Gruff preserves original failure causes on PreInvocation while keeping PostToolUse and unknown phases distinct", (t) => {
  const root = projectFixture(t);
  const preInvocationInput = JSON.stringify({
    hookEventName: "PreInvocation",
    conversationId: "ag-gruff-fixture",
    cwd: root,
  });
  const postToolInput = JSON.stringify({
    hookEventName: "PostToolUse",
    conversationId: "ag-gruff-fixture",
    cwd: root,
    toolCall: { name: "edit_file", args: { Path: join(root, "demo.ts") } },
  });
  const hangBody =
    'process.stderr.write("child-timeout-diag\\n");setInterval(()=>{},1000);';

  // 1. Timeout on verified PreInvocation injects bounded UNAVAILABLE context with original cause.
  const preTimeout = executeAntigravityGruffViaLauncher(
    root,
    "hang-pre.mjs",
    hangBody,
    preInvocationInput,
    hangLimitMs,
  );
  assert.equal(preTimeout.status, 0);
  const preTimeoutMsg =
    JSON.parse(preTimeout.stdout).injectSteps?.[0]?.systemMessage
      ?.systemMessage ?? "";
  assert.match(preTimeoutMsg, /gruff-code-quality: UNAVAILABLE/u);
  assert.match(preTimeoutMsg, /execution-timeout/u);
  assert.match(preTimeoutMsg, /hook exceeded its deadline/u);
  assert.doesNotMatch(preTimeoutMsg, /Antigravity PostToolUse cannot deliver/u);
  assert.equal(preTimeout.stderr, "child-timeout-diag\n");

  // 2. Timeout on verified PostToolUse retains {} acknowledgement and original cause on stderr.
  const postTimeout = executeAntigravityGruffViaLauncher(
    root,
    "hang-post.mjs",
    hangBody,
    postToolInput,
    hangLimitMs,
  );
  assert.equal(postTimeout.status, 0);
  assert.deepEqual(JSON.parse(postTimeout.stdout), {});
  assert.match(postTimeout.stderr, /child-timeout-diag/u);
  assert.match(
    postTimeout.stderr,
    /gruff-code-quality: hook unavailable \[execution-timeout\]: hook exceeded its deadline/u,
  );
  assert.doesNotMatch(
    postTimeout.stderr,
    /Antigravity PostToolUse cannot deliver/u,
  );

  // 3. Timeout on unknown or malformed phase never injects model feedback or a PostToolUse acknowledgement.
  for (const [label, badInput] of [
    ["malformed JSON", "{"],
    ["empty stdin", ""],
    ["unexpected event", JSON.stringify({ hookEventName: "Stop" })],
  ] as const) {
    const unknownTimeout = executeAntigravityGruffViaLauncher(
      root,
      "hang-unknown.mjs",
      hangBody,
      badInput,
      hangLimitMs,
    );
    assert.equal(unknownTimeout.status, 0, label);
    assert.equal(unknownTimeout.stdout, "", label);
    assert.match(unknownTimeout.stderr, /child-timeout-diag/u, label);
    assert.match(
      unknownTimeout.stderr,
      /\[execution-timeout\].*hook exceeded its deadline/u,
      label,
    );
    assert.match(unknownTimeout.stderr, /event phase unavailable/u, label);
    assert.doesNotMatch(
      unknownTimeout.stderr,
      /Antigravity PostToolUse cannot deliver/u,
      label,
    );
  }

  // 4. Launch failure ("Node could not start") preserves original cause across all three phases.
  const preLaunch = executeAntigravityGruffLaunchFailure(
    root,
    preInvocationInput,
  );
  assert.equal(preLaunch.status, 0);
  assert.match(
    JSON.parse(preLaunch.stdout).injectSteps?.[0]?.systemMessage
      ?.systemMessage ?? "",
    /\[hook-unavailable\].*Node could not start/u,
  );
  const postLaunch = executeAntigravityGruffLaunchFailure(root, postToolInput);
  assert.equal(postLaunch.status, 0);
  assert.deepEqual(JSON.parse(postLaunch.stdout), {});
  assert.match(
    postLaunch.stderr,
    /\[hook-unavailable\]: Node could not start/u,
  );
  const unknownLaunch = executeAntigravityGruffLaunchFailure(root, "{");
  assert.equal(unknownLaunch.status, 0);
  assert.equal(unknownLaunch.stdout, "");
  assert.match(
    unknownLaunch.stderr,
    /\[hook-unavailable\].*Node could not start.*event phase unavailable/u,
  );

  // 5. Missing script startup failure preserves original cause across PreInvocation, PostToolUse and unknown phase.
  const preMissing = executeAntigravityGruffViaLauncher(
    root,
    "missing-script.mjs",
    null,
    preInvocationInput,
  );
  assert.equal(preMissing.status, 0);
  assert.match(
    JSON.parse(preMissing.stdout).injectSteps?.[0]?.systemMessage
      ?.systemMessage ?? "",
    /\[hook-unavailable\].*hook script was not found/u,
  );
  const postMissing = executeAntigravityGruffViaLauncher(
    root,
    "missing-script.mjs",
    null,
    postToolInput,
  );
  assert.equal(postMissing.status, 0);
  assert.deepEqual(JSON.parse(postMissing.stdout), {});
  assert.match(
    postMissing.stderr,
    /\[hook-unavailable\]: hook script was not found/u,
  );
  const unknownMissing = executeAntigravityGruffViaLauncher(
    root,
    "missing-script.mjs",
    null,
    "{",
  );
  assert.equal(unknownMissing.status, 0);
  assert.equal(unknownMissing.stdout, "");
  assert.match(
    unknownMissing.stderr,
    /\[hook-unavailable\].*hook script was not found.*event phase unavailable/u,
  );

  // 6. Single stdin read forwards exact original bytes unchanged to a healthy child.
  const echoScript = `
    import { readFileSync } from "node:fs";
    const raw = readFileSync(0, "utf8");
    const envelope = ${JSON.stringify({ ...resultEnvelope(antigravityGruff, "pass", "2"), hookId: "gruff-code-quality" })};
    process.stderr.write("echoed:" + raw);
    process.stdout.write(JSON.stringify(envelope) + "\\n");
  `;
  const forwarded = executeAntigravityGruffViaLauncher(
    root,
    "echo-stdin.mjs",
    echoScript,
    postToolInput,
  );
  assert.equal(forwarded.status, 0, forwarded.stderr);
  assert.deepEqual(JSON.parse(forwarded.stdout), {});
  assert.equal(forwarded.stderr, "echoed:" + postToolInput);
});

/**
 * Create a disposable fake `gruff-ts` binary under `root/node_modules/.bin` that emits a requested count of warning findings.
 *
 * Side effects: writes executable scripts inside `root/node_modules/.bin`.
 *
 * @param root - disposable fixture repository root
 * @param findingCount - number of warning findings emitted on each `hook` invocation
 * @param targetFile - relative filename attributed to each emitted finding
 * @returns nothing once the executable wrapper scripts are written
 */
function writeBulkFindingGruffBin(
  root: string,
  findingCount: number,
  targetFile: string,
): void {
  const binDir = join(root, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  const driver = join(binDir, "gruff-driver.mjs");
  const driverSource = `
const args = process.argv.slice(2);
if (args[0] === "hook" && args.includes("--capabilities")) {
  process.stdout.write(JSON.stringify({ contractVersion: "gruff.hook.v1", flags: {}, supports: {} }) + "\\n");
  process.exit(0);
}
if (args[0] !== "hook") process.exit(2);
const findings = Array.from({ length: ${findingCount} }, (_, index) => ({
  ruleId: "docs.missing-exported-function-doc",
  severity: "warning",
  message: "Synthetic warning #" + (index + 1),
  file: ${JSON.stringify(targetFile)},
  line: index + 1,
}));
process.stdout.write(JSON.stringify({ contractVersion: "gruff.hook.v1", findings }) + "\\n");
`;
  writeFileSync(driver, driverSource);
  const posixBin = join(binDir, "gruff-ts");
  writeFileSync(
    posixBin,
    `#!/usr/bin/env node\nimport("./gruff-driver.mjs").catch((error) => { console.error(error); process.exitCode = 1; });\n`,
  );
  chmodSync(posixBin, 0o755);
  if (process.platform === "win32") {
    writeFileSync(
      join(binDir, "gruff-ts.cmd"),
      `@echo off\r\n"${process.execPath}" "${driver}" %*\r\n`,
    );
  }
}

test("Antigravity Gruff launcher rejects oversized and errored stdin before spawning child", async (t) => {
  const root = projectFixture(t);
  const marker = join(root, "child-ran.flag");
  const childBody = `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran");`;
  const oversizedPrefix = '{"hookEventName":"PostToolUse","pad":"';
  const oversizedInput =
    oversizedPrefix + "x".repeat(4 * 1024 * 1024 + 64) + '"}';

  const oversized = executeAntigravityGruffViaLauncher(
    root,
    "should-not-run.mjs",
    childBody,
    oversizedInput,
  );
  assert.equal(oversized.status, 0);
  assert.equal(oversized.stdout, "");
  assert.match(oversized.stderr, /\[input-invalid\]/u);
  assert.match(oversized.stderr, /4 MiB/u);
  assert.doesNotMatch(
    oversized.stderr,
    /Antigravity PostToolUse cannot deliver/u,
  );
  assert.equal(
    existsSync(marker),
    false,
    "oversized stdin must never spawn child",
  );

  const runtimeUrl = new URL("hook-launch-runtime.mjs", hooks).href;
  const runtime = (await import(runtimeUrl)) as {
    readAntigravityGruffContext: (
      mode: string,
      stream: NodeJS.ReadableStream,
      timeoutMs: number,
    ) => Promise<{
      phase: string;
      readFailure: { code: string; reason: string } | null;
    } | null>;
  };
  const failingStream = new Readable({
    /** Destroy the synthetic stdin stream with an error so `readAntigravityGruffContext` exercises its error path; returns void. */
    read() {
      this.destroy(new Error("synthetic stdin read error"));
    },
  });
  const readContext = await runtime.readAntigravityGruffContext(
    antigravityGruff,
    failingStream,
    2000,
  );
  assert.equal(readContext?.phase, "unknown");
  assert.equal(readContext?.readFailure?.code, "input-invalid");
  assert.match(readContext?.readFailure?.reason ?? "", /could not be read/u);
});

/**
 * Fixture purpose: exercise Antigravity Gruff queue lease safety (R-001), partial dead-claim recovery (R-002), immutable notices (R-005/R-009), dual warning preservation (R-006), and broken-stdout claim retention (R-003).
 * Invariant: active claiming leases, fresh paths in partial dead claims, concurrent expiry notices, both queue warnings under truncation, and unemitted claims on broken stdout are preserved without disclosure.
 * Side effects: creates disposable Git and queue files under `root`, installs a fake `gruff-ts` binary, and spawns child hook processes.
 */
test("Antigravity Gruff queue preserves live claiming leases, partial dead claims, concurrent notices and both queue warnings", async (t) => {
  const { antigravityEdit } = (await import(
    new URL("gruff/antigravity.mjs", hooks).href
  )) as {
    antigravityEdit: (
      root: string,
      request: {
        payload: Record<string, unknown>;
        tool: string | null;
        session: string;
        paths: string[];
        patches: unknown[];
      },
    ) =>
      | {
          paths: string[];
          missedEdits: number;
          expiredEdits: number;
          completeClaim: () => void;
        }
      | "invalid-event"
      | null;
  };
  const root = projectFixture(t);
  const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
  mkdirSync(queue, { recursive: true });
  /** Build one minimal Antigravity PreInvocation edit request for `conversationId`. */
  const preReq = (conversationId: string) => ({
    payload: { hookEventName: "PreInvocation", conversationId, cwd: root },
    tool: null,
    session: conversationId,
    paths: [],
    patches: [],
  });
  /** Compute the hashed queue prefix for one conversation ID. */
  const hashOf = (id: string) => createHash("sha256").update(id).digest("hex");
  const now = Date.now();

  // R-001: a live .claiming file whose edit mtime is 3 minutes old but acquisition timestamp is fresh must not be stolen.
  const r1Hash = hashOf("conv-r1");
  const claimingPath = join(
    queue,
    `${r1Hash}-${process.pid}-${now}-11111111-1111-1111-1111-111111111111.claiming`,
  );
  writeFileSync(claimingPath, JSON.stringify([join(root, "r1.ts")]));
  const threeMinutesAgo = new Date(now - 3 * 60_000);
  utimesSync(claimingPath, threeMinutesAgo, threeMinutesAgo);
  assert.equal(antigravityEdit(root, preReq("conv-r1")), null);
  assert.equal(
    existsSync(claimingPath),
    true,
    "live .claiming lease must survive",
  );
  rmSync(claimingPath);

  // R-002: dead .claim.json with one expired + one fresh path and a 23h notice sweeps only the expired path for a sibling.
  const r2Hash = hashOf("conv-r2");
  const freshPath = join(root, "fresh-r2.ts");
  writeFileSync(
    join(
      queue,
      `${r2Hash}-999999-22222222-2222-2222-2222-222222222222.claim.json`,
    ),
    JSON.stringify({
      v: 1,
      pid: 999999,
      createdAt: now - 11 * 60_000,
      paths: [join(root, "stale-r2.ts"), freshPath],
      entries: [
        { path: join(root, "stale-r2.ts"), createdAt: now - 11 * 60_000 },
        { path: freshPath, createdAt: now - 60_000 },
      ],
      missedEdits: 0,
      expiredEdits: 1,
      expiredNoticeUpdatedAt: now - 23 * 60 * 60_000,
    }),
  );
  assert.equal(antigravityEdit(root, preReq("conv-sibling")), null);
  const recoveredR2 = antigravityEdit(root, preReq("conv-r2"));
  assert.ok(recoveredR2 && recoveredR2 !== "invalid-event");
  assert.deepEqual(recoveredR2.paths, [freshPath]);
  assert.equal(recoveredR2.expiredEdits, 2);
  recoveredR2.completeClaim();
  assert.deepEqual(readdirSync(queue), []);

  // Dead claim carrying only an >24h expired notice drops cleanly without renewing the notice timestamp.
  writeFileSync(
    join(
      queue,
      `${r2Hash}-999999-33333333-3333-3333-3333-333333333333.claim.json`,
    ),
    JSON.stringify({
      v: 1,
      pid: 999999,
      createdAt: now - 25 * 60 * 60_000,
      paths: [],
      entries: [],
      missedEdits: 0,
      expiredEdits: 1,
      expiredNoticeUpdatedAt: now - 25 * 60 * 60_000,
    }),
  );
  assert.equal(antigravityEdit(root, preReq("conv-r2")), null);
  assert.deepEqual(readdirSync(queue), []);

  // R-005 & R-009: sibling sweep writes immutable per-event notices without clobbering and prunes >24h legacy notices.
  const r5Hash = hashOf("conv-r5");
  const elevenMinutesAgo = new Date(now - 11 * 60_000);
  for (const suffix of [
    "44444444-4444-4444-4444-444444444444",
    "55555555-5555-5555-5555-555555555555",
  ]) {
    const markerPath = join(queue, `${r5Hash}-${suffix}.json`);
    writeFileSync(markerPath, JSON.stringify([join(root, `${suffix}.ts`)]));
    utimesSync(markerPath, elevenMinutesAgo, elevenMinutesAgo);
  }
  const legacyOldNotice = join(queue, `${hashOf("conv-old")}.expired.json`);
  writeFileSync(
    legacyOldNotice,
    JSON.stringify({ v: 1, count: 1, updatedAt: now - 25 * 60 * 60_000 }),
  );
  const twentyFiveHoursAgo = new Date(now - 25 * 60 * 60_000);
  utimesSync(legacyOldNotice, twentyFiveHoursAgo, twentyFiveHoursAgo);
  assert.equal(antigravityEdit(root, preReq("conv-sibling")), null);
  assert.equal(existsSync(legacyOldNotice), false);
  assert.equal(readdirSync(queue).length, 2);
  const recoveredR5 = antigravityEdit(root, preReq("conv-r5"));
  assert.ok(recoveredR5 && recoveredR5 !== "invalid-event");
  assert.equal(recoveredR5.expiredEdits, 2);
  recoveredR5.completeClaim();
  assert.deepEqual(readdirSync(queue), []);
});

/**
 * Fixture purpose: verify dual queue warnings survive 20-finding truncation (R-006) and broken stdout preserves the active claim on disk (R-003).
 * Invariant: both `incomplete-edit-queue` and `expired-edit-queue` precede truncated analyzer warnings, and stdout write failures never finalize `.claim.json`.
 * Side effects: creates a disposable Git fixture, installs a fake `gruff-ts` binary, and spawns child hook processes.
 */
test("Antigravity Gruff preserves both queue warnings under truncation and retains claims on broken stdout", async (t) => {
  const root = projectFixture(t);
  const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
  mkdirSync(queue, { recursive: true });
  /** Compute the hashed queue prefix for one conversation ID. */
  const hashOf = (id: string) => createHash("sha256").update(id).digest("hex");
  const elevenMinutesAgo = new Date(Date.now() - 11 * 60_000);

  // R-006: both incomplete-edit-queue and expired-edit-queue survive 20-finding truncation ahead of analyzer warnings.
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
  const tracked = join(root, "tracked.ts");
  writeFileSync(
    tracked,
    Array.from({ length: 25 }, (_, i) => `export const v${i} = ${i};`).join(
      "\n",
    ) + "\n",
  );
  writeBulkFindingGruffBin(root, 25, "tracked.ts");
  const r6Hash = hashOf("conv-r6");
  writeFileSync(
    join(queue, `${r6Hash}-66666666-6666-6666-6666-666666666666.json`),
    "{",
  );
  const expiredMarker = join(
    queue,
    `${r6Hash}-77777777-7777-7777-7777-777777777777.json`,
  );
  writeFileSync(expiredMarker, JSON.stringify([join(root, "expired-r6.ts")]));
  utimesSync(expiredMarker, elevenMinutesAgo, elevenMinutesAgo);
  writeFileSync(
    join(queue, `${r6Hash}-88888888-8888-8888-8888-888888888888.json`),
    JSON.stringify([tracked]),
  );
  const hookScript = fileURLToPath(new URL("gruff-code-quality.mjs", hooks));
  const hookEnv = {
    ...process.env,
    GOAT_FLOW_HOOK_RESULT_CONTRACT: "goat-flow.hook-result.v1",
    GOAT_FLOW_HOOK_PROVIDER: "antigravity",
    GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
    GOAT_FLOW_HOOK_EVENT: "post-tool",
    GOAT_FLOW_HOOK_ADAPTER_VERSION: "2",
  };
  const r6Run = spawnSync(process.execPath, [hookScript], {
    cwd: root,
    env: hookEnv,
    input: JSON.stringify({
      hookEventName: "PreInvocation",
      conversationId: "conv-r6",
      cwd: root,
    }),
    encoding: "utf8",
    timeout: 15_000,
  });
  assert.equal(r6Run.status, 0, r6Run.stderr);
  const r6Envelope = JSON.parse(r6Run.stdout) as {
    outcome: string;
    findings: Array<{ code: string }>;
  };
  assert.equal(r6Envelope.outcome, "incomplete");
  assert.equal(r6Envelope.findings.length, 20);
  const r6Codes = r6Envelope.findings.map((finding) => finding.code);
  assert.ok(r6Codes.includes("incomplete-edit-queue"), r6Codes.join(","));
  assert.ok(r6Codes.includes("expired-edit-queue"), r6Codes.join(","));

  assert.equal(
    readdirSync(queue).some((name) => name.startsWith(r6Hash)),
    false,
  );

  // R-003: a broken stdout pipe prevents completeClaim() so the claimed batch stays recoverable on disk.
  const r3Hash = hashOf("conv-r3");
  writeFileSync(
    join(queue, `${r3Hash}-99999999-9999-9999-9999-999999999999.json`),
    JSON.stringify([tracked]),
  );
  const brokenStdoutChild = spawn(process.execPath, [hookScript], {
    cwd: root,
    env: hookEnv,
    stdio: ["pipe", "pipe", "pipe"],
  });
  brokenStdoutChild.stdout.destroy();
  brokenStdoutChild.stdin.end(
    JSON.stringify({
      hookEventName: "PreInvocation",
      conversationId: "conv-r3",
      cwd: root,
    }),
  );
  await new Promise<void>((resolveClose) =>
    brokenStdoutChild.once("close", () => resolveClose()),
  );
  assert.ok(
    readdirSync(queue).some(
      (name) => name.startsWith(r3Hash + "-") && name.endsWith(".claim.json"),
    ),
    "failed stdout emit must preserve .claim.json on disk for recovery",
  );
});
