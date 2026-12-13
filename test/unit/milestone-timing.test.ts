/**
 * Check the reminder an agent receives before working on its selected milestone.
 *
 * Repeated tool calls share one reminder until the receipt changes.
 * Other sessions and nested checkouts keep their own timing state.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { applyPlanTimeTransition } from "../../src/cli/plans-time.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import { runPlansCommand } from "./plans-check.helpers.js";

it("offers opt-in timing for Claude, Codex and Antigravity", () => {
  const hook = getHookSpec("milestone-timing");
  assert.ok(hook, "the opt-in timing hook must be available to the installer");
  assert.equal(hook.event, "PreToolUse");
  assert.equal(hook.defaultEnabled, false);
  assert.deepEqual(Object.keys(hook.unsupportedAgents ?? {}).sort(), [
    "copilot",
  ]);
});

// The fixture writes a milestone, follows its clock through pause and release, and checks that a second checkout receives no reminder.
it("reminds a bound session once per missing or paused receipt episode", async (t) => {
  const { selectTimingMilestone, preToolTimingAdvice, releaseTimingMilestone } =
    await import("../../src/hooks/milestone-timing-state.mjs");
  const root = mkdtempSync(join(tmpdir(), "goat-flow-timing-advice-"));
  const other = mkdtempSync(join(tmpdir(), "goat-flow-timing-other-"));
  t.after(() => {
    rmSync(root, { recursive: true, force: true });
    rmSync(other, { recursive: true, force: true });
  });
  const milestone = join(
    root,
    ".goat-flow",
    "plans",
    "example",
    "M01-clock.md",
  );
  mkdirSync(dirname(milestone), { recursive: true });
  writeFileSync(
    milestone,
    "# M01: Clock\n\n**Status:** in-progress\n**Effort estimate:** ~1 min agent-time (1 product / 0 proof / 0 other)\n**Actual:** _\n\n## Objective\n\nUse one clock.\n",
  );
  const invocation = {
    hookEventName: "PreInvocation",
    cwd: root,
    conversationId: "session-a",
  };
  selectTimingMilestone(
    root,
    "antigravity",
    invocation.conversationId,
    milestone,
  );
  /**
   * Probe the bound session's reminder or override one event field to check its isolation.
   *
   * @param event - event to deliver; the default belongs to the bound session
   * @returns the reminder for this receipt episode, or null when the hook stays quiet
   */
  const remind = (event = invocation) =>
    preToolTimingAdvice(root, "antigravity", event);
  assert.equal(remind({ ...invocation, cwd: other }), null);
  assert.equal(remind({ ...invocation, conversationId: "session-b" }), null);
  assert.equal(remind({ ...invocation, hookEventName: "PreToolUse" }), null);
  assert.match(remind() ?? "", /M01-clock/u);
  assert.equal(remind(), null);
  releaseTimingMilestone(root, "antigravity", invocation.conversationId);
  assert.equal(remind(), null);
  const payload = {
    cwd: root,
    session_id: "session-a",
    hook_event_name: "PreToolUse",
    tool_name: "Read",
    tool_input: { file_path: join(root, "work.txt") },
  };
  /** Read the reminder for this session's next file read. Null means work continues without a prompt. */
  const nextReminder = () => preToolTimingAdvice(root, "claude", payload);
  assert.equal(nextReminder(), null);
  selectTimingMilestone(root, "claude", payload.session_id, milestone);
  assert.equal(
    preToolTimingAdvice(other, "claude", { ...payload, cwd: other }),
    null,
  );
  assert.equal(
    preToolTimingAdvice(root, "claude", {
      ...payload,
      session_id: "session-b",
    }),
    null,
  );
  assert.equal(
    preToolTimingAdvice(root, "claude", {
      ...payload,
      tool_name: "Bash",
      tool_input: { command: "goat-flow plans time status M01-clock.md" },
    }),
    null,
  );
  assert.equal(
    preToolTimingAdvice(root, "claude", {
      ...payload,
      tool_name: "Bash",
      tool_input: { command: "date" },
    }),
    null,
  );
  assert.equal(
    preToolTimingAdvice(root, "claude", {
      ...payload,
      tool_input: { file_path: join(other, "unrelated.txt") },
    }),
    null,
  );
  const nested = join(root, "nested");
  mkdirSync(nested);
  execFileSync("git", ["init", "--quiet", nested]);
  const childFile = join(nested, "ordinary.txt");
  writeFileSync(childFile, "child checkout");
  // A read aimed at the nested checkout must leave the parent's reminder available from either working directory.
  for (const cwd of [nested, root]) {
    assert.equal(
      preToolTimingAdvice(root, "claude", {
        ...payload,
        cwd,
        tool_input: { file_path: childFile },
      }),
      null,
      `a child checkout cannot consume the parent reminder (working directory: ${cwd})`,
    );
  }
  const cleanMilestone = readFileSync(milestone, "utf8");
  writeFileSync(
    milestone,
    cleanMilestone + "\n## Timing Receipt\n\n**Receipt state:** invalid\n",
  );
  assert.equal(nextReminder(), null);
  writeFileSync(milestone, cleanMilestone);
  assert.match(nextReminder() ?? "", /plans time start/u);
  assert.equal(nextReminder(), null);
  applyPlanTimeTransition(milestone, { action: "start", category: "product" });
  assert.equal(nextReminder(), null);
  applyPlanTimeTransition(milestone, {
    action: "stop",
    finalize: false,
    discardOpen: false,
    confirmLongSpan: false,
  });
  assert.match(nextReminder() ?? "", /plans time start/u);
  assert.equal(nextReminder(), null);
  applyPlanTimeTransition(milestone, { action: "start", category: "proof" });
  applyPlanTimeTransition(milestone, {
    action: "stop",
    finalize: true,
    discardOpen: false,
    confirmLongSpan: false,
  });
  assert.equal(nextReminder(), null);
  const finalized = readFileSync(milestone, "utf8");
  releaseTimingMilestone(root, "claude", payload.session_id);
  assert.equal(nextReminder(), null);
  assert.equal(readFileSync(milestone, "utf8"), finalized);
});

/**
 * macOS temp folders and linked project folders reach a checkout through a link. The CLI must save the selection in the physical checkout.
 * This case writes a temp checkout and a link to it, then spawns the CLI to select and release.
 *
 * @throws the symlink error for anything but EPERM, which skips the test
 */
it("selects and releases a milestone in a checkout reached through a linked parent folder", (t) => {
  const parent = realpathSync(
    mkdtempSync(join(tmpdir(), "goat-flow-timing-linked-")),
  );
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const milestone = join(
    "checkout",
    ".goat-flow",
    "plans",
    "example",
    "M01-clock.md",
  );
  mkdirSync(dirname(join(parent, "real", milestone)), { recursive: true });
  writeFileSync(
    join(parent, "real", milestone),
    "# M01: Clock\n\n**Status:** in-progress\n**Actual:** _\n",
  );
  try {
    symlinkSync(join(parent, "real"), join(parent, "link"), "dir");
  } catch (error) {
    // Windows without Developer Mode refuses the link this case needs; any other failure is a real fault.
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    t.skip("Skipped: host blocks unprivileged symlinks");
    return;
  }
  const savedSelections = join(
    parent,
    "real",
    "checkout",
    ".goat-flow",
    "state",
    "milestone-timing",
  );
  const session = ["--agent", "codex", "--session-id", "linked-parent"];
  const selected = runPlansCommand(
    "time",
    "select",
    join(parent, "link", milestone),
    ...session,
  );
  assert.equal(selected.status, 0, selected.stderr);
  assert.equal(readdirSync(savedSelections).length, 1);
  const released = runPlansCommand(
    "time",
    "release",
    join(parent, "link", "checkout"),
    ...session,
  );
  assert.equal(released.status, 0, released.stderr);
  assert.deepEqual(readdirSync(savedSelections), []);
});
