/**
 * Exercise deferred Gruff delivery in a disposable launcher process.
 * The caller owns the temporary project. No provider or production queue is involved.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { readdirSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { Readable, Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import {
  prepareHookLaunchRuntime,
  readNativeAntigravityGruffContext,
  renderNativeHookExecutionResult,
  runNativeHookProcessUntilDeadline,
} from "../../workflow/hooks/hook-launch.mjs";

const [root, mode, scenario] = process.argv.slice(2);
// Gruff resolves its Git root before touching the queue. Verify the disposable root first.
assert.equal(dirname(realpathSync.native(root)), realpathSync.native(tmpdir()));
assert.deepEqual(readdirSync(root), [".goat-flow"]);
assert.deepEqual(readdirSync(join(root, ".goat-flow")), []);
for (const key of [
  "GIT_DIR",
  "GIT_COMMON_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
])
  delete process.env[key];
execFileSync("git", ["init", "-q", root]);
const top = execFileSync("git", ["-C", root, "rev-parse", "--show-toplevel"], {
  encoding: "utf8",
});
assert.equal(realpathSync.native(top.trim()), realpathSync.native(root));
const script = new URL(
  "../../workflow/hooks/gruff-code-quality.mjs",
  import.meta.url,
);
const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
const ready = await prepareHookLaunchRuntime(mode, process.env);
assert.equal(ready.failureReason, null);
const { hookEnvironment, launchContract, providerAdapterRuntime } = ready;

/** Spawns the managed child on validated bytes. Writes a one-use interruption script only for the pre-emission failure. */
async function runChild(hookEventName: string, interrupt = false) {
  const input = JSON.stringify({
    hookEventName,
    conversationId: "handoff",
    cwd: root,
  });
  const context = await readNativeAntigravityGruffContext(
    mode,
    Readable.from([Buffer.from(input)]),
  );
  assert.ok(context?.acceptedInput);
  let path = fileURLToPath(script);
  if (interrupt) {
    // Stop at the first child write, after it has saved its claim and before a byte leaves the process.
    path = join(root, "interrupt-child.mjs");
    writeFileSync(
      path,
      `process.stdout.write = () => process.exit(42); await import(${JSON.stringify(script.href)});`,
      { flag: "wx" },
    );
  }
  const execution = await runNativeHookProcessUntilDeadline(
    path,
    root,
    hookEnvironment,
    5000,
    process.platform,
    { shouldCaptureResult: true, acceptedStopInput: context.acceptedInput },
  );
  return { context, execution };
}

/**
 * Capture the adapted reply separately from the child's envelope. A stream can
 * report a failure after accepting the write and before delivering any bytes.
 */
async function render(
  { context, execution }: Awaited<ReturnType<typeof runChild>>,
  rejectVersion = false,
  interruptOutput = false,
) {
  let attempted = "";
  let delivered = "";
  const sink = new Writable({
    // Writes accepted chunks to the local buffer unless the stream fails before delivery.
    write(chunk, _encoding, callback) {
      attempted += chunk.toString();
      if (interruptOutput) {
        setImmediate(() => callback(new Error("launcher stream interrupted")));
        return;
      }
      delivered += chunk.toString();
      callback();
    },
  });
  const failed = interruptOutput ? once(sink, "error") : null;
  const original = process.stdout.write;
  process.stdout.write = sink.write.bind(sink);
  try {
    // Keep the actual v2 launcher and failure channel. Only the child's reported version is stale.
    if (rejectVersion) {
      const stale = JSON.parse(execution.stdout);
      stale.execution.adapterVersion = "1";
      execution = { ...execution, stdout: JSON.stringify(stale) };
    }
    const status = await renderNativeHookExecutionResult(
      mode,
      providerAdapterRuntime,
      launchContract,
      execution,
      5000,
      "gruff-code-quality",
      context,
    );
    assert.equal(status, 0);
    if (failed) {
      assert.equal(
        sink.errored,
        null,
        "launcher returned before the stream error",
      );
      assert.match(attempted, /incomplete-edit-queue/u);
      const [error] = await failed;
      assert.equal(error.message, "launcher stream interrupted");
    }
    return delivered;
  } finally {
    process.stdout.write = original;
  }
}

// A missing tool name creates one missed check. PostToolUse can only acknowledge it.
assert.deepEqual(JSON.parse(await render(await runChild("PostToolUse"))), {});
assert.equal(readdirSync(queue).length, 1);
const stopped = scenario === "before-emission";
const first = await runChild("PreInvocation", stopped);
const claims = readdirSync(queue);
if (stopped) {
  assert.equal(first.execution.status, 42);
  assert.equal(first.execution.stdout.length, 0);
  assert.equal(claims.length, 1);
  assert.match(claims[0], /\.claim\.json$/u);
} else {
  assert.equal(first.execution.status, 0);
  const envelope = JSON.parse(first.execution.stdout);
  assert.equal(envelope.coverage.skippedUnits, 1);
  assert.equal(envelope.findings[0].code, "incomplete-edit-queue");
  assert.deepEqual(claims, []);
}

const reply = await render(
  first,
  scenario === "adapter-rejection",
  scenario === "output-error",
);
const next = await runChild("PreInvocation");
assert.equal(next.execution.status, 0);
const repeat = JSON.parse(next.execution.stdout);
const nextReply = await render(next);
assert.deepEqual(readdirSync(queue), []);
if (stopped) {
  assert.match(
    reply,
    /adapter-delivery-failed.*without a complete result envelope/u,
  );
  assert.equal(repeat.coverage.attemptedUnits, 1);
  assert.match(nextReply, /incomplete-edit-queue/u);
} else {
  assert.equal(repeat.coverage.attemptedUnits, 0);
  assert.deepEqual(JSON.parse(nextReply), {});
  if (scenario === "adapter-rejection") {
    assert.match(
      reply,
      /adapter-delivery-failed.*adapter version does not match/u,
    );
    assert.doesNotMatch(reply, /incomplete-edit-queue/u);
  } else if (scenario === "output-error") {
    assert.equal(reply, "");
  } else {
    assert.equal(scenario, "success");
    assert.match(reply, /incomplete-edit-queue/u);
  }
}

console.log(
  JSON.stringify({
    scenario,
    claims: claims.length,
    reply,
    next: repeat.coverage.attemptedUnits,
    nextReply,
  }),
);
