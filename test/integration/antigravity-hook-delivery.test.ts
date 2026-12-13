/** Replay the exact AGY registration in a disposable Git project, including both halves of deferred Gruff feedback. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  realpathSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it } from "node:test";
import { agentHookSpawnDescriptor } from "../../src/cli/hook-spawn-descriptor.js";
import { verifyManagedConfiguredHook } from "../../src/cli/hooks-configured-runtime-evidence.js";
import {
  applyHookState,
  readAllHookStates,
} from "../../src/cli/server/hook-registrar.js";
import { hookSupportGateAfterLocalProof } from "../../src/cli/server/hook-runtime-proof.js";
import { selectTimingMilestone } from "../../src/hooks/milestone-timing-state.mjs";

it("delivers AGY feedback once per conversation, bounds Stop and verifies each installed handler", (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "goat-AGY-test-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.equal(spawnSync("git", ["init", "-q", root]).status, 0);
  const directory = join(root, ".agents");
  mkdirSync(directory);
  writeFileSync(join(directory, "hooks.json"), "{}");
  const hooks = ["gruff-code-quality", "milestone-timing", "post-turn-safety"];
  for (const id of hooks) applyHookState(id, true, root);
  const config = JSON.parse(
    readFileSync(join(directory, "hooks.json"), "utf8"),
  );

  /**
   * Run the registered handler in a child process that reads and writes the disposable project.
   * Keep an empty stdout stream as null so the test can distinguish silence from Gruff's required {} acknowledgement.
   * Only tool events store their command inside a matcher group.
   */
  function invoke(
    id: string,
    event: string,
    extra: Record<string, unknown> = {},
  ) {
    const entry = config[id][event][0];
    const command =
      event === "PostToolUse" ? entry.hooks[0].command : entry.command;
    assert.equal(typeof command, "string");
    const probe = agentHookSpawnDescriptor({ form: "shell", command });
    const result = spawnSync(probe.command, probe.args, {
      cwd: directory,
      windowsVerbatimArguments: probe.windowsVerbatimArguments,
      input: JSON.stringify({
        hookEventName: event,
        conversationId: "test-one",
        cwd: root,
        ...extra,
      }),
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    return {
      reply: result.stdout === "" ? null : JSON.parse(result.stdout),
      stderr: result.stderr,
    };
  }
  /** A quiet timing hook sends no bytes. Gruff must acknowledge an edit with a JSON object. */
  const timing = () => invoke("milestone-timing", "PreInvocation").reply;
  assert.equal(timing(), null);
  const plans = join(root, ".goat-flow", "plans", "trial");
  mkdirSync(plans, { recursive: true });
  const milestone = join(plans, "M01-clock.md");
  writeFileSync(
    milestone,
    "# M01: Clock\n\n**Status:** in-progress\n\n## Objective\n\nUse one clock.\n",
  );
  selectTimingMilestone(root, "antigravity", "test-one", milestone);
  assert.match(
    timing().injectSteps[0].systemMessage.systemMessage,
    /M01-clock\.md/u,
  );
  assert.equal(timing(), null);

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
  assert.match(report, /edit_file\.ts/u);
  assert.match(report, /write_file\.ts/u);
  assert.doesNotMatch(report, /do not persist/u);
  assert.deepEqual(gruff("test-one"), {});
  assert.deepEqual(readdirSync(queue), []);

  // A Git fallback would pick up this untracked file even though neither conversation edited it.
  writeFileSync(join(root, "unrelated.ts"), "export const unrelated = true;\n");

  // A corrupt marker must not discard valid edits on either side of it.
  for (const name of ["first", "second", "third"]) {
    invoke("gruff-code-quality", "PostToolUse", {
      toolCall: { name: "edit_file", args: { Path: join(root, name + ".ts") } },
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

  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "expired.ts") } },
  });
  const expired = new Date(Date.now() - 11 * 60_000);
  utimesSync(join(queue, readdirSync(queue)[0]), expired, expired);
  assert.deepEqual(gruff("test-one"), {});
  assert.deepEqual(readdirSync(queue), []);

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

  const path = join(root, "conflict.txt");
  writeFileSync(path, "<<<<<<< HEAD\nleft\n=======\nright\n>>>>>>> trial\n");
  /** Return the Stop decision and diagnostics for the initial call or a retry. */
  const stop = (executionNum: number) =>
    invoke("post-turn-safety", "Stop", {
      executionNum,
      continuationActive: executionNum > 0,
    });
  const warning = stop(0);
  assert.equal(warning.reply.decision, "continue");
  assert.match(warning.reply.reason, /conflict\.txt/u);
  const repeated = stop(1);
  assert.equal(repeated.reply.decision, "allow");
  assert.match(repeated.stderr, /conflict\.txt/u);
  for (const terminationReason of ["USER_CANCELED", "ERROR"]) {
    const cancelled = invoke("post-turn-safety", "Stop", {
      executionNum: 0,
      continuationActive: false,
      terminationReason,
    });
    assert.deepEqual(cancelled.reply, { decision: "allow" });
    assert.match(cancelled.stderr, /conflict\.txt/u);
  }
  writeFileSync(path, "left\nright\n");
  assert.deepEqual(stop(1), { reply: { decision: "allow" }, stderr: "" });

  assertInstalledHookProof(root, hooks);
});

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
  for (const scenarioGroup of [
    "timing-hook",
    "gruff-hook",
    "post-turn-hook",
  ] as const) {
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
