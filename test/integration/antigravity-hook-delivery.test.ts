/** Replay the exact AGY registration in a disposable Git project, including both halves of deferred Gruff feedback. */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { agentHookSpawnDescriptor } from "../../src/cli/hook-spawn-descriptor.js";
import { verifyManagedConfiguredHook } from "../../src/cli/hooks-configured-runtime-evidence.js";
import {
  applyHookState,
  readAllHookStates,
} from "../../src/cli/server/hook-registrar.js";
import { hookSupportGateAfterLocalProof } from "../../src/cli/server/hook-runtime-proof.js";

// Writes an empty registration file and spawns the shipped bootstrap with cached arguments.
it("ignores only the cached Antigravity reminder when its registration is gone", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "goat-retired-AGY-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, ".agents");
  mkdirSync(directory);
  writeFileSync(join(directory, "hooks.json"), "{}");
  const hooks = join(import.meta.dirname, "../../workflow/hooks");
  for (const [script, mode, silent] of [
    ["milestone-timing", "timing-antigravity", true],
    ["milestone-timing", "timing-codex", false],
    ["deny-dangerous", "timing-antigravity", false],
    ["deny-git-mutations", "timing-antigravity", false],
  ] as const) {
    const args = [
      join(hooks, "antigravity-hook-bootstrap.cjs"),
      `.goat-flow/hooks/${script}.mjs`,
      mode,
      "CLAUDE_PROJECT_DIR",
      ".agents/hooks.json",
      ".goat-flow/hooks/run-hook.mjs",
    ];
    const result = spawnSync(process.execPath, args, {
      cwd: directory,
      env: { ...process.env, CLAUDE_PROJECT_DIR: root },
      input: "{}",
      encoding: "utf8",
      timeout: 5000,
    });
    const context = `${script} / ${mode}`;
    assert.equal(result.status, 0, `${context} — ${result.stderr}`);
    assert.equal(result.stderr, "", context);
    // Antigravity reports an unavailable guard as a JSON denial with exit status zero.
    if (silent) assert.equal(result.stdout, "", context);
    else assert.equal(JSON.parse(result.stdout).decision, "deny", context);
  }
});

it("delivers AGY feedback once per conversation, bounds Stop and verifies each installed handler", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "goat-AGY-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  const directory = join(root, ".agents");
  mkdirSync(directory);
  writeFileSync(join(directory, "hooks.json"), "{}");
  const hooks = ["gruff-code-quality", "post-turn-safety"];
  for (const id of hooks) applyHookState(id, true, root);
  const config = JSON.parse(
    readFileSync(join(directory, "hooks.json"), "utf8"),
  );

  /**
   * Run the registered handler in a child process with arbitrary raw stdin bytes.
   * Keep an empty stdout stream as null so the test can distinguish silence from Gruff's required {} acknowledgement.
   * Only tool events store their command inside a matcher group.
   * Side effects: spawns the configured hook command, which reads and writes disposable files inside `root`.
   */
  function invokeRaw(id: string, event: string, rawInput: string) {
    const entry = config[id][event][0];
    const command =
      event === "PostToolUse" ? entry.hooks[0].command : entry.command;
    assert.equal(typeof command, "string");
    const probe = agentHookSpawnDescriptor({ form: "shell", command });
    const result = spawnSync(probe.command, probe.args, {
      cwd: directory,
      windowsVerbatimArguments: probe.windowsVerbatimArguments,
      input: rawInput,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return {
      reply: result.stdout === "" ? null : JSON.parse(result.stdout),
      stderr: result.stderr,
    };
  }

  /** Run the registered handler with one JSON hook event for the disposable project. */
  function invoke(
    id: string,
    event: string,
    extra: Record<string, unknown> = {},
  ) {
    return invokeRaw(
      id,
      event,
      JSON.stringify({
        hookEventName: event,
        conversationId: "test-one",
        cwd: root,
        ...extra,
      }),
    );
  }
  /** Consume pending edits for one conversation and return its model feedback. */
  const gruff = (conversationId: string) =>
    invoke("gruff-code-quality", "PreInvocation", { conversationId }).reply;
  for (const tool of ["edit_file", "write_file"]) {
    const update = invoke("gruff-code-quality", "PostToolUse", {
      toolCall: {
        name: tool,
        args: { Path: join(root, tool + ".ts"), Replacement: "do not persist" },
      },
    });
    assert.deepEqual(update.reply, {});
  }
  const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
  const pending = readdirSync(queue);
  assert.doesNotMatch(pending.join(" "), /test-one/u);
  assert.deepEqual(
    pending.map((name) => readFileSync(join(queue, name), "utf8")).sort(),
    [
      JSON.stringify([join(root, "edit_file.ts")]),
      JSON.stringify([join(root, "write_file.ts")]),
    ],
  );
  assert.deepEqual(gruff("test-two"), {});
  const report = gruff("test-one").injectSteps[0].systemMessage.systemMessage;
  // Either queued edit can be the example for the shared TypeScript repair.
  assert.equal(report.match(/(?:edit|write)_file\.ts/gu)?.length, 1, report);
  assert.equal(
    report.match(/\[analyzer-config-missing\]/gu)?.length,
    1,
    report,
  );
  assert.match(report, /2 files unchecked.*Add \.gruff-ts\.yaml/u);
  assert.match(report, /0\/2 completed; 2 skipped/u);
  assert.doesNotMatch(report, /do not persist|omitted/u);
  assert.deepEqual(gruff("test-one"), {});
  assert.deepEqual(readdirSync(queue), []);

  // A Git fallback would pick up this untracked file even though neither conversation edited it.
  writeFileSync(join(root, "unrelated.ts"), "export const unrelated = true;\n");

  // Distinct language repairs keep both surviving paths visible whichever marker gets corrupted.
  for (const name of ["first.py", "second.go", "third.php"]) {
    invoke("gruff-code-quality", "PostToolUse", {
      toolCall: { name: "edit_file", args: { Path: join(root, name) } },
    });
  }
  const queued = readdirSync(queue);
  assert.equal(queued.length, 3);
  const survivingFiles = [queued[0], queued[2]].map(
    (file) => JSON.parse(readFileSync(join(queue, file), "utf8"))[0],
  );
  writeFileSync(join(queue, queued[1]), "{");
  const partial = gruff("test-one").injectSteps[0].systemMessage.systemMessage;
  for (const file of survivingFiles) {
    assert.ok(
      partial.includes(basename(file)),
      file + " missing from " + partial,
    );
  }
  assert.match(partial, /incomplete-edit-queue/u);
  assert.doesNotMatch(partial, /unrelated\.ts/u);
  assert.deepEqual(gruff("test-one"), {});

  // Even when Gruff cannot retain a path, only the originating conversation gets the warning, and it gets it once.
  const incompleteEdits = [
    { label: "missing tool", toolCall: {} },
    { label: "missing path", toolCall: { name: "edit_file", args: {} } },
    {
      label: "oversized path",
      toolCall: { name: "edit_file", args: { Path: "x".repeat(16_385) } },
    },
  ];
  for (const { label, toolCall } of incompleteEdits) {
    const ack = invoke("gruff-code-quality", "PostToolUse", { toolCall });
    assert.deepEqual(ack, { reply: {}, stderr: "" }, label);
    assert.deepEqual(gruff("test-two"), {}, label);
    const incomplete =
      gruff("test-one").injectSteps[0].systemMessage.systemMessage;
    assert.match(incomplete, /incomplete-edit-queue/u, label);
    assert.doesNotMatch(incomplete, /unrelated\.ts/u, label);
    assert.deepEqual(gruff("test-one"), {}, label);
  }

  assertAntigravityGruffExpiryOutcomes(root, queue, invoke, gruff);

  // A file in place of the queue blocks both writing and reading. Neither failure means the tool event was malformed.
  rmSync(queue, { recursive: true });
  writeFileSync(queue, "unrelated file");
  const missed = invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "edit_file.ts") } },
  });
  assert.match(missed.stderr, /could not queue this edit/u);
  const unavailable =
    gruff("test-one").injectSteps[0].systemMessage.systemMessage;
  assert.match(unavailable, /incomplete-edit-queue/u);
  assert.doesNotMatch(unavailable, /input-invalid/u);
  assert.equal(readFileSync(queue, "utf8"), "unrelated file");
  rmSync(queue);

  assertAntigravityStopOutcomes(root, invoke, invokeRaw);
  assertInstalledHookProof(root, hooks);
});

/**
 * Verify 10-minute expiry behaviour across both sweep orders, expired plus fresh edits, empty queues and notice retention bounds.
 *
 * Side effects: writes, ages and consumes queue markers and expiry notices inside `queue`.
 */
function assertAntigravityGruffExpiryOutcomes(
  root: string,
  queue: string,
  invoke: (
    id: string,
    event: string,
    extra?: Record<string, unknown>,
  ) => { reply: Record<string, unknown> | null; stderr: string },
  gruff: (conversationId: string) => Record<string, unknown>,
) {
  const elevenMinutesAgo = new Date(Date.now() - 11 * 60_000);

  // 1. Owner sweeps its own expired edit first: stale paths are retired, owner receives one INCOMPLETE notice.
  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "expired.ts") } },
  });
  utimesSync(
    join(queue, readdirSync(queue)[0]!),
    elevenMinutesAgo,
    elevenMinutesAgo,
  );
  const ownerExpiredText = systemMessage(gruff("test-one"));
  assert.match(ownerExpiredText, /gruff-code-quality: INCOMPLETE/u);
  assert.match(ownerExpiredText, /expired-edit-queue/u);
  assert.doesNotMatch(ownerExpiredText, /expired\.ts|unrelated\.ts/u);
  assert.deepEqual(readdirSync(queue), []);
  assert.deepEqual(gruff("test-one"), {});

  // 2. Sibling conversation sweeps first: sibling stays quiet without disclosure; owner still receives its one notice.
  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: {
      name: "edit_file",
      args: { Path: join(root, "expired-sibling.ts") },
    },
  });
  utimesSync(
    join(queue, readdirSync(queue)[0]!),
    elevenMinutesAgo,
    elevenMinutesAgo,
  );
  assert.deepEqual(gruff("test-two"), {});
  const noticeFiles = readdirSync(queue);
  assert.equal(noticeFiles.length, 1);
  assert.match(
    noticeFiles[0]!,
    /^[a-f0-9]{64}(?:-[a-f0-9-]{36})?\.expired\.json$/u,
  );
  const noticeText = readFileSync(join(queue, noticeFiles[0]!), "utf8");
  assert.doesNotMatch(noticeText, /test-one|expired-sibling\.ts/u);
  const ownerAfterSiblingText = systemMessage(gruff("test-one"));
  assert.match(ownerAfterSiblingText, /gruff-code-quality: INCOMPLETE/u);
  assert.match(ownerAfterSiblingText, /expired-edit-queue/u);
  assert.doesNotMatch(
    ownerAfterSiblingText,
    /expired-sibling\.ts|unrelated\.ts/u,
  );
  assert.deepEqual(readdirSync(queue), []);
  assert.deepEqual(gruff("test-one"), {});

  // 3. Expired and fresh edits together: owner gets both the expiry warning and the fresh path without unrelated edits.
  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "stale.ts") } },
  });
  utimesSync(
    join(queue, readdirSync(queue)[0]!),
    elevenMinutesAgo,
    elevenMinutesAgo,
  );
  // This conversation already heard that TypeScript has no config, so a Rust file shows that the fresh path arrived.
  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "fresh.rs") } },
  });
  const combinedText = systemMessage(gruff("test-one"));
  assert.equal(combinedText.match(/expired-edit-queue/gu)?.length, 1);
  assert.match(combinedText, /fresh\.rs/u);
  assert.doesNotMatch(combinedText, /stale\.ts|unrelated\.ts/u);
  assert.deepEqual(readdirSync(queue), []);

  // 4. Actually empty queue stays quiet for every conversation, and >24h uncollected notices are pruned.
  assert.deepEqual(gruff("test-one"), {});
  assert.deepEqual(gruff("test-two"), {});
  const oldNoticeHash = createHash("sha256")
    .update("abandoned-conv")
    .digest("hex");
  const oldNoticePath = join(queue, `${oldNoticeHash}.expired.json`);
  writeFileSync(
    oldNoticePath,
    JSON.stringify({
      v: 1,
      count: 1,
      updatedAt: Date.now() - 25 * 60 * 60_000,
    }),
  );
  const twentyFiveHoursAgo = new Date(Date.now() - 25 * 60 * 60_000);
  utimesSync(oldNoticePath, twentyFiveHoursAgo, twentyFiveHoursAgo);
  assert.deepEqual(gruff("test-two"), {});
  assert.deepEqual(readdirSync(queue), []);
}

/**
 * Create a controllable fake gruff-ts analyzer under `root/node_modules/.bin` that pauses or returns findings.
 *
 * Writes `gruff-driver.mjs` and executable `gruff-ts` wrapper scripts inside `root` and updates their file mode.
 *
 * @param root - disposable fixture checkout where the fake analyzer is installed
 * @param controlFile - JSON control file path read by the fake analyzer on each hook invocation
 * @returns nothing once the executable scripts have been written
 */
function writeControllableGruffAnalyzer(
  root: string,
  controlFile: string,
): void {
  const binDir = join(root, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  const driver = join(binDir, "gruff-driver.mjs");
  const source = `
import { appendFileSync, chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (args[0] === "hook" && args.includes("--capabilities")) {
  process.stdout.write(JSON.stringify({ contractVersion: "gruff.hook.v1", flags: {}, supports: {} }) + "\\n");
  process.exit(0);
}
if (args[0] !== "hook") process.exit(2);
const control = JSON.parse(readFileSync(${JSON.stringify(controlFile)}, "utf8"));
appendFileSync(control.callsLog, "call\\n");
if (control.mode === "pause") {
  const readyTmp = control.readyFile + "." + process.pid + ".tmp";
  writeFileSync(readyTmp, String(process.pid));
  renameSync(readyTmp, control.readyFile);
  setInterval(() => {}, 1000);
} else {
  if (control.lockQueueDir) chmodSync(control.lockQueueDir, 0o500);
  process.stdout.write(JSON.stringify({
    contractVersion: "gruff.hook.v1",
    findings: [{
      ruleId: "docs.missing-exported-function-doc",
      severity: "warning",
      message: "Exported function is missing documentation",
      file: control.targetFile,
      line: 1
    }]
  }) + "\\n");
  process.exit(0);
}
`;
  writeFileSync(driver, source);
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

/**
 * Parse a strictly positive integer PID or fail the test immediately so cleanup never signals PID 0 or negative process groups.
 */
function parsePositivePid(raw: string | number, label: string): number {
  const pid = typeof raw === "number" ? raw : Number(raw.trim());
  assert.ok(Number.isSafeInteger(pid) && pid > 0, `invalid ${label}: ${raw}`);
  return pid;
}

/**
 * Wait briefly for killed test child PIDs to be reaped and remove them from `trackedPids` so teardown never signals a recycled PID.
 */
async function reapKilledPids(
  pids: readonly number[],
  trackedPids: Set<number>,
): Promise<void> {
  for (const pid of pids) {
    const reapDeadline = Date.now() + 2000;
    while (Date.now() < reapDeadline) {
      try {
        process.kill(pid, 0);
        await delay(25);
      } catch {
        break;
      }
    }
    trackedPids.delete(pid);
  }
}

/**
 * Fixture purpose: pause an active Antigravity Gruff claim mid-analysis, test live overlap, SIGKILL recovery, legacy markers and finalisation failures.
 *
 * Creates a disposable Git fixture, spawns and terminates hook child processes, writes and removes queue records, and toggles queue directory permissions during finalisation testing.
 */
it("recovers interrupted Antigravity Gruff claims without duplicating a live owner and preserves legacy markers", async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "goat-AGY-claim-")));
  const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
  const trackedPids = new Set<number>();
  let pausedChildRef: ReturnType<typeof spawn> | null = null;
  t.after(() => {
    for (const pid of trackedPids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* process already exited */
      }
    }
    try {
      pausedChildRef?.kill("SIGKILL");
    } catch {
      /* process already exited */
    }
    try {
      chmodSync(queue, 0o700);
    } catch {
      /* queue may already be removed or not created */
    }
    rmSync(root, { recursive: true, force: true });
  });
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
  const tracked = join(root, "tracked.ts");
  writeFileSync(tracked, "export function demo() { return 1; }\n");
  const directory = join(root, ".agents");
  mkdirSync(directory);
  writeFileSync(join(directory, "hooks.json"), "{}");
  applyHookState("gruff-code-quality", true, root);
  const config = JSON.parse(
    readFileSync(join(directory, "hooks.json"), "utf8"),
  );
  const controlFile = join(root, "analyzer-control.json");
  const readyFile = join(root, "analyzer-ready.flag");
  const callsLog = join(root, "analyzer-calls.log");
  writeControllableGruffAnalyzer(root, controlFile);

  /** Build a spawn descriptor for the registered Antigravity Gruff event command. */
  const probeFor = (event: "PostToolUse" | "PreInvocation") => {
    const entry = config["gruff-code-quality"][event][0];
    const command: string =
      event === "PostToolUse" ? entry.hooks[0].command : entry.command;
    return agentHookSpawnDescriptor({ form: "shell", command });
  };
  /**
   * Run one registered Gruff hook event synchronously and return its parsed stdout reply and stderr.
   * Side effects: spawns the hook command against `root`, mutating the disposable queue.
   */
  const invokeSync = (
    event: "PostToolUse" | "PreInvocation",
    extra: Record<string, unknown>,
    envExtra?: Record<string, string>,
  ) => {
    const probe = probeFor(event);
    const result = spawnSync(probe.command, probe.args, {
      cwd: directory,
      windowsVerbatimArguments: probe.windowsVerbatimArguments,
      env: envExtra ? { ...process.env, ...envExtra } : process.env,
      input: JSON.stringify({ hookEventName: event, cwd: root, ...extra }),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return {
      reply: result.stdout === "" ? null : JSON.parse(result.stdout),
      stderr: result.stderr,
    };
  };

  // 1. Enqueue tracked.ts; verify freshly written marker keeps rollback-compatible legacy format.
  assert.deepEqual(
    invokeSync("PostToolUse", {
      conversationId: "conv-live",
      toolCall: { name: "edit_file", args: { Path: tracked } },
    }).reply,
    {},
  );
  const pendingFiles = readdirSync(queue);
  assert.equal(pendingFiles.length, 1);
  assert.match(pendingFiles[0]!, /^[a-f0-9]{64}-[a-f0-9-]{36}\.json$/u);
  assert.deepEqual(
    JSON.parse(readFileSync(join(queue, pendingFiles[0]!), "utf8")),
    [tracked],
  );

  // 2. Start PreInvocation #1 in pause mode so it holds an active claim while analysis runs.
  writeFileSync(
    controlFile,
    JSON.stringify({
      mode: "pause",
      readyFile,
      callsLog,
      targetFile: "tracked.ts",
    }),
  );
  const preProbe = probeFor("PreInvocation");
  const pausedChild = spawn(preProbe.command, preProbe.args, {
    cwd: directory,
    windowsVerbatimArguments: preProbe.windowsVerbatimArguments,
    stdio: ["pipe", "pipe", "pipe"],
  });
  pausedChildRef = pausedChild;
  pausedChild.stdin.end(
    JSON.stringify({
      hookEventName: "PreInvocation",
      conversationId: "conv-live",
      cwd: root,
    }),
  );
  const deadline = Date.now() + 8000;
  while (!existsSync(readyFile) && Date.now() < deadline) await delay(50);
  assert.ok(existsSync(readyFile), "paused analyzer never started");
  const pausedAnalyzerPid = parsePositivePid(
    readFileSync(readyFile, "utf8"),
    "paused analyzer PID",
  );
  trackedPids.add(pausedAnalyzerPid);

  // Inspect active claim on disk while owner #1 is alive: unique, bounded, no raw ID or edit content.
  const activeFiles = readdirSync(queue);
  assert.equal(activeFiles.length, 1);
  const activeMatch =
    /^([a-f0-9]{64})-([0-9]+)-[a-f0-9-]{36}\.claim\.json$/u.exec(
      activeFiles[0]!,
    );
  assert.ok(activeMatch, `unexpected active claim name: ${activeFiles[0]}`);
  const claimOwnerPid = parsePositivePid(activeMatch[2]!, "claim owner PID");
  trackedPids.add(claimOwnerPid);
  const activeClaimText = readFileSync(join(queue, activeFiles[0]!), "utf8");
  assert.doesNotMatch(activeClaimText, /conv-live|export function demo/u);

  // 3. Overlapping PreInvocation #2 while owner #1 is alive must NOT duplicate analysis.
  assert.deepEqual(
    invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
    {},
  );
  assert.equal(
    readFileSync(callsLog, "utf8").trim().split("\n").length,
    1,
    "live overlap must not invoke analyzer a second time",
  );

  // 4. Interrupt claim owner #1 directly with SIGKILL before emit() / finalisation, then stop its paused analyzer.
  const childClosed = new Promise<void>((resolveClose) =>
    pausedChild.once("close", () => resolveClose()),
  );
  try {
    process.kill(claimOwnerPid, "SIGKILL");
  } catch {
    /* already exited */
  }
  try {
    process.kill(pausedAnalyzerPid, "SIGKILL");
  } catch {
    /* already exited */
  }
  await childClosed;
  await reapKilledPids([claimOwnerPid, pausedAnalyzerPid], trackedPids);
  pausedChildRef = null;
  assert.ok(
    existsSync(join(queue, activeFiles[0]!)),
    "interrupted claim must remain on disk for recovery",
  );
  // A sibling conversation must stay quiet and leave the fresh abandoned claim untouched for its owner.
  assert.deepEqual(
    invokeSync("PreInvocation", { conversationId: "conv-other" }).reply,
    {},
  );
  assert.ok(
    existsSync(join(queue, activeFiles[0]!)),
    "sibling invocation must not steal another conversation's fresh dead claim",
  );

  // 5. Next PreInvocation #3 recovers the abandoned claim, delivers the finding and clears the queue.
  writeFileSync(
    controlFile,
    JSON.stringify({
      mode: "finding",
      readyFile,
      callsLog,
      targetFile: "tracked.ts",
    }),
  );
  const recovered = invokeSync("PreInvocation", {
    conversationId: "conv-live",
  });
  const recoveredMsg =
    recovered.reply.injectSteps?.[0]?.systemMessage?.systemMessage ?? "";
  assert.match(recoveredMsg, /docs\.missing-exported-function-doc/u);
  assert.equal(readFileSync(callsLog, "utf8").trim().split("\n").length, 2);
  assert.deepEqual(readdirSync(queue), []);
  // Single delivery after recovery: repeat stays quiet.
  assert.deepEqual(
    invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
    {},
  );

  const fixture = {
    queue,
    tracked,
    controlFile,
    readyFile,
    callsLog,
    invokeSync,
  };
  assertManagedCoverage(root, fixture);
  assertInstalledGruffLauncherFailures(fixture);
  assertQueueRecoveryEdgeCases(fixture);
});

/** Shared controls for the registered launcher and interrupted queue cases. */
type GruffFixture = {
  queue: string;
  tracked: string;
  controlFile: string;
  readyFile: string;
  callsLog: string;
  invokeSync: (
    event: "PostToolUse" | "PreInvocation",
    extra: Record<string, unknown>,
    envExtra?: Record<string, string>,
  ) => { reply: Record<string, unknown> | null; stderr: string };
};

/** Extract the first injected Antigravity system message string from a hook reply. */
const systemMessage = (reply: Record<string, unknown> | null) =>
  (
    reply?.injectSteps as
      Array<{ systemMessage?: { systemMessage?: string } }> | undefined
  )?.[0]?.systemMessage?.systemMessage ?? "";

/**
 * Check a fresh file alongside the 21 expired edits. Spawns the managed child and drains its disposable queue.
 */
function assertManagedCoverage(root: string, fixture: GruffFixture) {
  const { tracked, queue, invokeSync } = fixture;
  const conversationId = "count-owner";
  const hash = createHash("sha256").update(conversationId).digest("hex");
  for (let i = 0; i < 20; i++) {
    const notice = hash + "-" + randomUUID() + ".expired.json";
    writeFileSync(join(queue, notice), "{", { mode: 0o600 });
  }
  const pending = join(queue, hash + "-" + randomUUID() + ".json");
  const old = new Date(Date.now() - 11 * 60_000);
  writeFileSync(pending, "[]", { mode: 0o600 });
  utimesSync(pending, old, old);
  assert.deepEqual(
    invokeSync("PreInvocation", { conversationId: "other" }).reply,
    {},
  );
  const toolCall = { name: "edit_file", args: { Path: tracked } };
  assert.deepEqual(
    invokeSync("PostToolUse", { conversationId, toolCall }).reply,
    {},
  );

  const script = join(process.cwd(), "workflow/hooks/gruff-code-quality.mjs");
  const scan = spawnSync(process.execPath, [script], {
    cwd: root,
    env: {
      ...process.env,
      GOAT_FLOW_HOOK_PROVIDER: "antigravity",
      GOAT_FLOW_HOOK_PROVIDER_MODE: "pre-invocation",
      GOAT_FLOW_HOOK_ADAPTER_VERSION: "2",
      GOAT_FLOW_HOOK_EVENT: "post-tool",
    },
    input: JSON.stringify({
      hookEventName: "PreInvocation",
      cwd: root,
      conversationId,
    }),
    encoding: "utf8",
  });
  assert.equal(scan.status, 0, scan.stderr);
  const result = JSON.parse(scan.stdout);
  assert.deepEqual(result.coverage, {
    status: "partial",
    attemptedUnits: 22,
    completedUnits: 1,
    skippedUnits: 21,
  });
  const codes = result.findings.map((item: { code: string }) => item.code);
  assert.equal(
    codes.filter((code: string) => code === "expired-edit-queue").length,
    1,
  );
  assert.ok(codes.includes("docs.missing-exported-function-doc"));
  assert.deepEqual(invokeSync("PreInvocation", { conversationId }).reply, {});
}

/**
 * Compare installed PreInvocation, PostToolUse and unknown-event launcher failure replies, including post-timeout M13 claim recovery.
 *
 * Writes analyzer control state and spawns the installed Antigravity Gruff hook commands against the disposable queue.
 */
function assertInstalledGruffLauncherFailures(options: GruffFixture): void {
  const { queue, tracked, controlFile, readyFile, callsLog, invokeSync } =
    options;

  // Real installed launcher timeout during analysis delivers UNAVAILABLE [execution-timeout] and leaves M13 claim recoverable.
  assert.deepEqual(
    invokeSync("PostToolUse", {
      conversationId: "conv-timeout",
      toolCall: { name: "edit_file", args: { Path: tracked } },
    }).reply,
    {},
  );
  writeFileSync(
    controlFile,
    JSON.stringify({
      mode: "pause",
      readyFile: readyFile + ".timeout",
      callsLog,
      targetFile: "tracked.ts",
    }),
  );
  const timedOut = invokeSync(
    "PreInvocation",
    { conversationId: "conv-timeout" },
    { GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "3000" },
  );
  assert.ok(
    existsSync(readyFile + ".timeout"),
    "deadline fired before analysis started",
  );
  const timedOutMsg = systemMessage(timedOut.reply);
  assert.match(timedOutMsg, /gruff-code-quality: UNAVAILABLE/u);
  assert.match(timedOutMsg, /execution-timeout/u);
  assert.match(timedOutMsg, /hook exceeded its deadline/u);
  assert.doesNotMatch(timedOutMsg, /Antigravity PostToolUse cannot deliver/u);
  const leftClaims = readdirSync(queue);
  assert.equal(leftClaims.length, 1);
  assert.match(
    leftClaims[0]!,
    /^[a-f0-9]{64}-[0-9]+-[a-f0-9-]{36}\.claim\.json$/u,
  );

  // Subsequent PreInvocation recovers the claim left by the timed-out invocation and delivers the real finding.
  writeFileSync(
    controlFile,
    JSON.stringify({
      mode: "finding",
      readyFile,
      callsLog,
      targetFile: "tracked.ts",
    }),
  );
  const afterTimeout = invokeSync("PreInvocation", {
    conversationId: "conv-timeout",
  });
  assert.match(
    systemMessage(afterTimeout.reply),
    /docs\.missing-exported-function-doc/u,
  );
  assert.deepEqual(readdirSync(queue), []);

  // Paired installed startup failure separates PreInvocation model context, PostToolUse {} ack, and unknown-phase silence.
  const badTimeoutEnv = { GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "invalid" };
  const preFail = invokeSync(
    "PreInvocation",
    { conversationId: "conv-timeout" },
    badTimeoutEnv,
  );
  assert.match(
    systemMessage(preFail.reply),
    /gruff-code-quality: UNAVAILABLE.*hook timeout configuration is invalid/su,
  );
  const postFail = invokeSync(
    "PostToolUse",
    {
      conversationId: "conv-timeout",
      toolCall: { name: "edit_file", args: { Path: tracked } },
    },
    badTimeoutEnv,
  );
  assert.deepEqual(postFail.reply, {});
  assert.match(
    postFail.stderr,
    /hook unavailable \[hook-unavailable\]: hook timeout configuration is invalid/u,
  );
  assert.doesNotMatch(
    postFail.stderr,
    /Antigravity PostToolUse cannot deliver/u,
  );
  const unknownFail = invokeSync(
    "PreInvocation",
    { hookEventName: "Other", conversationId: "conv-timeout" },
    badTimeoutEnv,
  );
  assert.equal(unknownFail.reply, null);
  assert.match(
    unknownFail.stderr,
    /hook timeout configuration is invalid.*event phase unavailable/u,
  );
}

/**
 * Exercise damaged claims, expired createdAt records, abandoned staging files, legacy pending markers and finalisation failures.
 *
 * Writes synthetic queue files, updates control settings, temporarily locks queue permissions on POSIX, and invokes the hook command.
 */
function assertQueueRecoveryEdgeCases(options: GruffFixture): void {
  const { queue, tracked, controlFile, readyFile, callsLog, invokeSync } =
    options;

  // 6. Damaged abandoned claim, expired createdAt claim, and abandoned .claiming staging records behave safely.
  const convHash = createHash("sha256").update("conv-live").digest("hex");
  writeFileSync(
    join(
      queue,
      `${convHash}-999999-11111111-1111-1111-1111-111111111111.claim.json`,
    ),
    "{",
  );
  const damagedMsg = systemMessage(
    invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
  );
  assert.match(damagedMsg, /gruff-code-quality: INCOMPLETE/u);
  assert.match(damagedMsg, /incomplete-edit-queue/u);
  assert.deepEqual(readdirSync(queue), []);

  for (const entries of [
    [],
    [{ path: "unrelated.ts", createdAt: Date.now() }],
  ]) {
    writeFileSync(
      join(
        queue,
        convHash + "-999999-11111111-1111-1111-1111-111111111111.claim.json",
      ),
      JSON.stringify({
        v: 1,
        pid: 999999,
        createdAt: Date.now(),
        paths: [tracked],
        entries,
        missedEdits: 0,
        expiredEdits: 0,
      }),
    );
    const damaged = invokeSync("PreInvocation", {
      conversationId: "conv-live",
    });
    assert.match(systemMessage(damaged.reply), /incomplete-edit-queue/u);
    assert.deepEqual(readdirSync(queue), []);
  }

  // A dead claim whose internal createdAt exceeds 10 minutes retires its paths even if file mtime is fresh.
  writeFileSync(
    join(
      queue,
      `${convHash}-999999-33333333-3333-3333-3333-333333333333.claim.json`,
    ),
    JSON.stringify({
      v: 1,
      pid: 999999,
      createdAt: Date.now() - 11 * 60_000,
      paths: [tracked],
      missedEdits: 0,
      expiredEdits: 0,
    }),
  );
  const expiredClaimMsg = systemMessage(
    invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
  );
  assert.match(expiredClaimMsg, /gruff-code-quality: INCOMPLETE/u);
  assert.match(expiredClaimMsg, /expired-edit-queue/u);
  assert.doesNotMatch(expiredClaimMsg, /tracked\.ts/u);
  assert.deepEqual(readdirSync(queue), []);

  // An abandoned .claiming file left by a crash before .claim.json publication still recovers its paths.
  writeFileSync(
    join(
      queue,
      `${convHash}-999999-44444444-4444-4444-4444-444444444444.claiming`,
    ),
    JSON.stringify([tracked]),
  );
  assert.match(
    systemMessage(
      invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
    ),
    /docs\.missing-exported-function-doc/u,
  );
  assert.deepEqual(readdirSync(queue), []);

  // 7. Legacy pending marker written directly on disk works seamlessly.
  writeFileSync(
    join(queue, `${convHash}-22222222-2222-2222-2222-222222222222.json`),
    JSON.stringify([tracked]),
  );
  assert.match(
    systemMessage(
      invokeSync("PreInvocation", { conversationId: "conv-live" }).reply,
    ),
    /docs\.missing-exported-function-doc/u,
  );
  assert.deepEqual(readdirSync(queue), []);

  // 8. Finalisation failure (POSIX read-only queue during cleanup) preserves emitted findings and warns on stderr.
  if (process.platform !== "win32" && process.getuid?.() !== 0) {
    invokeSync("PostToolUse", {
      conversationId: "conv-live",
      toolCall: { name: "edit_file", args: { Path: tracked } },
    });
    writeFileSync(
      controlFile,
      JSON.stringify({
        mode: "finding",
        readyFile,
        callsLog,
        targetFile: "tracked.ts",
        lockQueueDir: queue,
      }),
    );
    try {
      const finFail = invokeSync("PreInvocation", {
        conversationId: "conv-live",
      });
      assert.match(
        systemMessage(finFail.reply),
        /docs\.missing-exported-function-doc/u,
      );
      assert.match(finFail.stderr, /could not finalize edit claim/u);
    } finally {
      chmodSync(queue, 0o700);
    }
    assert.equal(readdirSync(queue).length, 1);
  }
}

/**
 * Replay Stop events to verify initial, retry, invalid-input, changed-finding, incomplete-retry, error, cancellation and repair outcomes.
 *
 * Side effects: writes and removes temporary fixture files inside `root` while spawning the registered Stop hook.
 */
function assertAntigravityStopOutcomes(
  root: string,
  invoke: (
    id: string,
    event: string,
    extra?: Record<string, unknown>,
  ) => { reply: Record<string, unknown> | null; stderr: string },
  invokeRaw: (
    id: string,
    event: string,
    rawInput: string,
  ) => { reply: Record<string, unknown> | null; stderr: string },
) {
  /** Return the Stop decision and diagnostics for the initial call or a retry. */
  const stop = (executionNum: number, extra: Record<string, unknown> = {}) =>
    invoke("post-turn-safety", "Stop", {
      executionNum,
      continuationActive: executionNum > 0,
      ...extra,
    });

  // Invalid initial Stop input must remain explicitly unavailable without assuming cancellation or a spent retry.
  for (const [label, invalid] of [
    ["malformed JSON", invokeRaw("post-turn-safety", "Stop", "{")],
    [
      "wrong hook event",
      invoke("post-turn-safety", "Stop", {
        hookEventName: "PostToolUse",
        executionNum: 0,
        continuationActive: false,
      }),
    ],
  ] as const) {
    assert.deepEqual(invalid.reply, { decision: "allow" }, label);
    assert.match(
      invalid.stderr,
      /post-turn-safety: UNAVAILABLE \[input-invalid\]/u,
      label,
    );
    assert.match(
      invalid.stderr,
      /initial Stop input could not be validated; no clean scan was recorded\./u,
      label,
    );
    assert.doesNotMatch(
      invalid.stderr,
      /USER_CANCELED|host error|continuation limit reached/u,
      label,
    );
  }

  const conflictPath = join(root, "conflict.txt");
  writeFileSync(
    conflictPath,
    "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> trial\n",
  );
  const warning = stop(0);
  assert.equal(warning.reply?.decision, "continue");
  assert.match(String(warning.reply?.reason ?? ""), /conflict\.txt/u);

  // Repeated finding on retry enforces the one-continuation ceiling while naming the unresolved finding.
  const repeated = stop(1);
  assert.deepEqual(repeated.reply, { decision: "allow" });
  assert.match(
    repeated.stderr,
    /ending Stop after continuation limit reached with unresolved result; no clean scan was recorded\./u,
  );
  assert.match(repeated.stderr, /post-turn-safety: BLOCK/u);
  assert.match(repeated.stderr, /conflict\.txt/u);
  assert.doesNotMatch(repeated.stderr, /USER_CANCELED|host error/u);

  // Cancellation and host error never resume the loop and stay distinguishable from retry exhaustion.
  for (const [terminationReason, expectedPhrase, forbiddenPhrase] of [
    [
      "USER_CANCELED",
      /ending Stop after user cancellation \(USER_CANCELED\) with unresolved result; no clean scan was recorded\./u,
      /host error|continuation limit reached/u,
    ],
    [
      "ERROR",
      /ending Stop after host error \(ERROR\) with unresolved result; no clean scan was recorded\./u,
      /user cancellation|continuation limit reached/u,
    ],
  ] as const) {
    const ended = stop(0, { terminationReason });
    assert.deepEqual(ended.reply, { decision: "allow" }, terminationReason);
    assert.match(ended.stderr, expectedPhrase, terminationReason);
    assert.match(ended.stderr, /conflict\.txt/u, terminationReason);
    assert.doesNotMatch(ended.stderr, forbiddenPhrase, terminationReason);
  }

  // A changed finding introduced during retry keeps the latest finding visible without a second continuation.
  writeFileSync(conflictPath, "left\nright\n");
  const secretPath = join(root, "leaked.env");
  writeFileSync(
    secretPath,
    "AWS_ACCESS_KEY_ID=" + "AKIA" + "1234567890ABCDEF\n",
  );
  const changed = stop(1);
  assert.deepEqual(changed.reply, { decision: "allow" });
  assert.match(
    changed.stderr,
    /ending Stop after continuation limit reached with unresolved result; no clean scan was recorded\./u,
  );
  assert.match(changed.stderr, /post-turn-safety: BLOCK/u);
  assert.match(changed.stderr, /leaked\.env/u);
  assert.doesNotMatch(changed.stderr, /conflict\.txt/u);
  rmSync(secretPath, { force: true });

  // A limited result ends with a diagnostic, even when the host would otherwise allow a continuation.
  const binaryPath = join(root, "checked.bin");
  writeFileSync(binaryPath, Buffer.from([0, 1, 2, 3, 255]));
  for (const [label, limited] of [
    ["initial", stop(0)],
    ["retry", stop(1)],
    ["cancelled", stop(0, { terminationReason: "USER_CANCELED" })],
    ["error", stop(0, { terminationReason: "ERROR" })],
  ] as const) {
    assert.deepEqual(limited.reply, { decision: "allow" }, label);
    assert.match(
      limited.stderr,
      /1 binary file checked for embedded secrets.*Full text coverage unavailable/u,
      label,
    );
    assert.doesNotMatch(
      limited.stderr,
      /unscanned|not scanned|reentry/u,
      label,
    );
  }
  rmSync(binaryPath, { force: true });

  // Clean retries and clean cancelled/errored turns stay completely quiet.
  assert.deepEqual(stop(1), { reply: { decision: "allow" }, stderr: "" });
  assert.deepEqual(stop(0, { terminationReason: "USER_CANCELED" }), {
    reply: { decision: "allow" },
    stderr: "",
  });
  assert.deepEqual(stop(0, { terminationReason: "ERROR" }), {
    reply: { decision: "allow" },
    stderr: "",
  });
}

/** Replay installed handlers and check saved proof independently of live delivery captures. */
function assertInstalledHookProof(root: string, hooks: readonly string[]) {
  /** Return the local verification status for this hook ID assuming delivery has been reviewed. */
  const localGate = (id: string) =>
    hookSupportGateAfterLocalProof(
      root,
      "antigravity",
      id,
      "scenario-unverified",
    );
  for (const id of hooks)
    assert.equal(localGate(id), "scenario-unverified", id);
  for (const scenarioGroup of ["gruff-hook", "post-turn-hook"] as const) {
    const proof = verifyManagedConfiguredHook({
      projectPath: root,
      agent: "antigravity",
      scenarioGroup,
      isTargetUntrusted: false,
    });
    assert.equal(proof.status, "pass", JSON.stringify(proof.scenarios));
    if (scenarioGroup === "gruff-hook")
      assert.deepEqual(
        proof.scenarios.map((scenario) => scenario.id),
        [
          "missing-conversation-identity",
          "non-source-edit",
          "source-dependency-result",
        ],
        scenarioGroup,
      );
  }
  const states = readAllHookStates(root);
  for (const id of hooks) {
    assert.equal(localGate(id), "effective", id);
    const state = states.find((hook) => hook.id === id);
    assert.equal(
      state?.agents.antigravity.effectiveState.status,
      "provider-capture-earlier-build",
      id,
    );
  }
}
