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
import { join } from "node:path";
import { it } from "node:test";
import { agentHookSpawnDescriptor } from "../../src/cli/hook-spawn-descriptor.js";
import { verifyManagedConfiguredHook } from "../../src/cli/hooks-configured-runtime-evidence.js";
import {
  applyHookState,
  readAllHookStates,
} from "../../src/cli/server/hook-registrar.js";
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
   * Return the registered handler's reply. Only tool events accept matcher groups.
   * Side effects: runs a child process that reads and writes the disposable project.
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
    return { reply: JSON.parse(result.stdout || "{}"), stderr: result.stderr };
  }
  /** Read the reminder for the bound conversation, or an empty reply. */
  const timing = () => invoke("milestone-timing", "PreInvocation").reply;
  assert.deepEqual(timing(), {});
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
  assert.deepEqual(timing(), {});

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

  invoke("gruff-code-quality", "PostToolUse", {
    toolCall: { name: "edit_file", args: { Path: join(root, "expired.ts") } },
  });
  const expired = new Date(Date.now() - 11 * 60_000);
  utimesSync(join(queue, readdirSync(queue)[0]), expired, expired);
  assert.deepEqual(gruff("test-one"), {});
  assert.deepEqual(readdirSync(queue), []);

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
  }
  for (const state of readAllHookStates(root).filter((h) =>
    hooks.includes(h.id),
  ))
    assert.equal(
      state.agents.antigravity.effectiveState.status,
      "effective",
      state.id,
    );
});
