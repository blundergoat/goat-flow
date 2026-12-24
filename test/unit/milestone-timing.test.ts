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
import { release, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { applyPlanTimeTransition } from "../../src/cli/plans-time.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import {
  applyHookState,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";
import { runGit, withTempProject } from "./hook-registrar.helpers.js";
import { CLI_PATH, runPlansCommand } from "./plans-check.helpers.js";

// Writes a selection and marker in a temporary checkout. Neither disabled timing nor a delegated retry may replace them.
it("keeps an explicit selection when current-session ownership is ambiguous", async () => {
  const { preToolTimingAdvice } =
    await import("../../src/hooks/milestone-timing-state.mjs");
  withTempProject((dir) => {
    const root = realpathSync(dir);
    const plan = join(root, ".goat-flow", "plans", "demo");
    mkdirSync(plan, { recursive: true });
    const file = join(plan, "M01-clock.md");
    const source = "# M01: Clock\n\n**Status:** in-progress\n**Actual:** _\n";
    writeFileSync(file, source);
    const event = {
      cwd: root,
      session_id: "synthetic-owner",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "cat colour.txt" },
    };
    const explicit = runPlansCommand(
      "time",
      "select",
      file,
      "--agent",
      "codex",
      "--session-id",
      event.session_id,
    );
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.match(preToolTimingAdvice(root, "codex", event) ?? "", /M01-clock/u);
    const state = join(root, ".goat-flow", "state", "milestone-timing");
    /** Return both the generation and marker bytes so a silent replacement also fails the test. */
    const snapshot = () =>
      readdirSync(state)
        .sort()
        .map((name) => [name, readFileSync(join(state, name), "utf8")]);
    const before = snapshot();
    /** Spawns the CLI and returns its JSON response. A successful owner selection can write to the fixture's state directory. */
    const select = (overrides: NodeJS.ProcessEnv = {}, target = file) =>
      execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          CLI_PATH,
          "plans",
          "time",
          "select",
          target,
          "--current-session",
        ],
        {
          encoding: "utf8",
          env: {
            PATH: process.env.PATH,
            SystemRoot: process.env.SystemRoot,
            GOAT_FLOW_CODEX_MODE: "interactive",
            CODEX_VERSION: "0.179.0",
            CODEX_SESSION_ID: event.session_id,
            CODEX_THREAD_ID: event.session_id,
            ...overrides,
          },
        },
      );
    assert.equal(JSON.parse(select()).outcome, "disabled");
    const config = join(root, ".goat-flow", "config.yaml");
    writeFileSync(config, "hooks: {milestone-timing: {enabled: false}}\n");
    assert.equal(JSON.parse(select()).outcome, "disabled");
    for (const invalid of [
      "hooks: [",
      "hooks: {milestone-timing: {enabled: maybe}}",
    ]) {
      writeFileSync(config, invalid);
      const response = JSON.parse(select());
      assert.equal(response.outcome, "manual-fallback", invalid);
      assert.match(
        response.message,
        /config\.yaml.*milestone-timing.*enabled/u,
      );
      assert.doesNotMatch(response.message, /synthetic-owner|maybe/u);
      assert.deepEqual(snapshot(), before);
    }
    writeFileSync(config, "hooks:\n  milestone-timing:\n    enabled: true\n");
    for (const overrides of [
      { CODEX_THREAD_ID: "synthetic-child" },
      { CODEX_THREAD_ID: undefined },
      { CODEX_SESSION_ID: undefined },
      { CODEX_VERSION: "unknown" },
      { GOAT_FLOW_CODEX_MODE: undefined },
      { GOAT_FLOW_CODEX_MODE: "exec" },
      { CLAUDE_CODE_SESSION_ID: "conflict" },
      { ANTIGRAVITY_CONVERSATION_ID: "conflict" },
      { CODEX_SESSION_ID: "bad/id", CODEX_THREAD_ID: "bad/id" },
    ]) {
      const fallback = select(overrides);
      assert.equal(
        JSON.parse(fallback).outcome,
        "manual-fallback",
        Object.keys(overrides).join(","),
      );
      assert.doesNotMatch(fallback, /synthetic-owner|synthetic-child|bad\/id/u);
      assert.match(fallback, /--session-id/u);
      assert.deepEqual(snapshot(), before);
    }
    const qualified =
      process.platform === "linux" &&
      process.arch === "x64" &&
      release().includes("microsoft-standard-WSL2");
    assert.equal(
      JSON.parse(select()).outcome,
      qualified ? "unchanged" : "manual-fallback",
    );
    assert.deepEqual(snapshot(), before);
    assert.equal(preToolTimingAdvice(root, "codex", event), null);
    const next = join(plan, "M02-next.md");
    writeFileSync(next, "Status: complete\n");
    assert.equal(JSON.parse(select({}, next)).outcome, "manual-fallback");
    assert.deepEqual(snapshot(), before);
    if (qualified) {
      writeFileSync(next, "Status: testing-gate\n");
      const selected = select({}, next);
      assert.equal(JSON.parse(selected).outcome, "selected");
      assert.doesNotMatch(selected, /synthetic-owner/u);
      assert.match(
        preToolTimingAdvice(root, "codex", event) ?? "",
        /M02-next/u,
      );
    }
    assert.equal(readFileSync(file, "utf8"), source);
  });
});

// Write two independent selections. A retry, rejected switch or late finalize must leave the current owner's generation intact.
it("preserves automatic reminder episodes across retries, rejected switches and delayed closes", async () => {
  const { selectTimingMilestone, preToolTimingAdvice } =
    await import("../../src/hooks/milestone-timing-state.mjs");
  withTempProject((dir) => {
    const root = realpathSync(dir);
    const plan = join(root, ".goat-flow", "plans", "demo");
    mkdirSync(plan, { recursive: true });
    const first = join(plan, "M01-clock.md");
    const second = join(plan, "M02-clock.md");
    const source =
      "# M01: Clock\n\n**Status:** in-progress\n**Effort estimate:** ~1 min agent-time (1 product / 0 proof / 0 other)\n**Actual:** _\n\n## Objective\n\nRead a file.\n";
    writeFileSync(first, source);
    /** Save the requested path for a synthetic owner and report whether its binding changed. */
    const activate = (file: string, session = "one") =>
      selectTimingMilestone(root, "codex", session, file, "automatic");
    /** Deliver the next local read. A prompt writes the episode's only marker. */
    const read = (session = "one") =>
      preToolTimingAdvice(root, "codex", {
        cwd: root,
        session_id: session,
        hook_event_name: "PreToolUse",
        tool_name: "Read",
        tool_input: { file_path: first },
      });
    assert.equal(activate(first), "selected");
    assert.equal(activate(first, "two"), "selected");
    assert.match(read() ?? "", /M01-clock/u);
    assert.equal(activate(first), "unchanged");
    assert.equal(read(), null);
    for (const status of [
      "complete",
      "human-verification-pending",
      "in-progress\nStatus: testing-gate",
    ]) {
      writeFileSync(second, "# M02: Other\n\nStatus: " + status + "\n");
      assert.throws(() => activate(second), /active milestone status/u, status);
      assert.equal(activate(first), "unchanged");
    }
    applyPlanTimeTransition(first, { action: "start", category: "product" });
    applyPlanTimeTransition(first, {
      action: "stop",
      finalize: false,
      discardOpen: false,
    });
    assert.equal(activate(first), "unchanged");
    assert.match(read() ?? "", /M01-clock/u);
    assert.equal(read(), null);
    assert.match(read("two") ?? "", /M01-clock/u);
    writeFileSync(
      second,
      "# M02: Other\n\nStatus: testing-gate\n\n~~~\nStatus: complete\n~~~\n",
    );
    assert.equal(activate(second), "selected");
    applyPlanTimeTransition(first, {
      action: "stop",
      finalize: true,
      discardOpen: false,
    });
    assert.equal(read("two"), null);
    assert.match(read() ?? "", /M02-clock/u);
    assert.equal(activate(second), "unchanged");
    assert.equal(read(), null);
    selectTimingMilestone(root, "codex", "one", second);
    assert.match(read() ?? "", /M02-clock/u);
  });
});

// A blocked state directory or a redirected milestone must leave the saved selection and the original file untouched.
it("rejects redirected automatic targets and an unavailable selection store", async (t) => {
  const { selectTimingMilestone } =
    await import("../../src/hooks/milestone-timing-state.mjs");
  const root = realpathSync(mkdtempSync(join(tmpdir(), "goat-timing-write-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const plan = join(root, ".goat-flow", "plans", "demo");
  mkdirSync(plan, { recursive: true });
  const file = join(plan, "M01-clock.md");
  const bytes = "# M01: Clock\n\nStatus: in-progress\n";
  writeFileSync(file, bytes);
  const state = join(root, ".goat-flow", "state");
  writeFileSync(state, "unavailable");
  assert.throws(
    () => selectTimingMilestone(root, "codex", "owner", file, "automatic"),
    /unavailable/u,
  );
  assert.equal(readFileSync(state, "utf8"), "unavailable");
  rmSync(state);
  assert.equal(
    selectTimingMilestone(root, "codex", "owner", file, "automatic"),
    "selected",
  );
  const alias = join(plan, "M02-link.md");
  try {
    symlinkSync(file, alias);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") throw error;
    t.skip("Host prohibits symlinks");
    return;
  }
  assert.throws(
    () => selectTimingMilestone(root, "codex", "owner", alias, "automatic"),
    /Invalid timing file/u,
  );
  assert.equal(
    selectTimingMilestone(root, "codex", "owner", file, "automatic"),
    "unchanged",
  );
  assert.equal(readFileSync(file, "utf8"), bytes);
});

// Save one real binding and submit child events before the first eligible owner event.
it("leaves the owner's only reminder available after delegated Codex calls", async () => {
  const { preToolTimingAdvice, selectTimingMilestone } =
    await import("../../src/hooks/milestone-timing-state.mjs");
  withTempProject((dir) => {
    const root = realpathSync(dir);
    const path = join(root, ".goat-flow", "plans", "demo", "M01-clock.md");
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(
      path,
      "# M01: Clock\n\n**Status:** testing-gate\n**Actual:** _\n",
    );
    const owner = {
      cwd: root,
      session_id: "owner",
      hook_event_name: "PreToolUse",
      tool_name: "Bash",
      tool_input: { command: "cat colour.txt" },
    };
    selectTimingMilestone(root, "codex", owner.session_id, path);
    for (const [identity, child] of [
      ["delegated agent ID", { agent_id: "child" }],
      ["delegated agent type", { agent_type: "explorer" }],
    ] as const) {
      assert.equal(
        preToolTimingAdvice(root, "codex", { ...owner, ...child }),
        null,
        identity,
      );
    }
    assert.match(preToolTimingAdvice(root, "codex", owner) ?? "", /M01-clock/u);
    assert.equal(preToolTimingAdvice(root, "codex", owner), null);

    // A Claude owner started with --agent has a type. Its subagents also carry an ID.
    const namedOwner = { ...owner, agent_type: "reviewer" };
    selectTimingMilestone(root, "claude", owner.session_id, path);
    assert.equal(
      preToolTimingAdvice(root, "claude", { ...namedOwner, agent_id: "child" }),
      null,
    );
    assert.match(
      preToolTimingAdvice(root, "claude", namedOwner) ?? "",
      /M01-clock/u,
    );
    assert.equal(preToolTimingAdvice(root, "claude", namedOwner), null);
  });
});

it("offers opt-in timing for Claude, Codex and Antigravity", () => {
  const hook = getHookSpec("milestone-timing");
  assert.ok(hook, "the opt-in timing hook must be available to the installer");
  assert.equal(hook.event, "PreToolUse");
  assert.equal(hook.matcher, "Read|Edit|Write|Glob|Grep|Bash");
  assert.equal(hook.defaultEnabled, false);
  // An omitted exclusion list would offer timing to every agent, including Copilot.
  assert.deepEqual(Object.keys(hook.unsupportedAgents ?? {}).sort(), [
    "copilot",
  ]);
});

// Side effects: creates a disposable Claude project, writes a legacy timing group and runs Sync.
// The managed hook must appear once under the current matcher after an upgrade.
it("replaces the retired MultiEdit timing matcher on sync without duplicating the hook", () => {
  withTempProject((root) => {
    runGit(root, ["init", "-q"]);
    mkdirSync(join(root, ".claude"));
    const settings = join(root, ".claude", "settings.json");
    writeFileSync(settings, "{}");
    applyHookState("milestone-timing", true, root);
    const current = "Read|Edit|Write|Glob|Grep|Bash";
    const legacy = "Read|Edit|Write|MultiEdit|Glob|Grep|Bash";
    const installed = readFileSync(settings, "utf8");
    assert.ok(installed.includes(current));
    writeFileSync(settings, installed.replace(current, legacy));
    syncHookStates(root);
    const repaired = readFileSync(settings, "utf8");
    assert.ok(!repaired.includes(legacy));
    assert.equal(repaired.split(current).length - 1, 1);
  });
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
  // Unrelated calls must leave the first reminder available to the selected conversation.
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
  // Retired tools must leave the reminder for the next supported call.
  assert.equal(
    preToolTimingAdvice(root, "claude", { ...payload, tool_name: "MultiEdit" }),
    null,
  );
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
  // Once the malformed receipt is removed, the next eligible tool call must offer to start the clock.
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
  // Pausing starts a new reminder cycle even though the user already saw the initial prompt.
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

  assertAntigravityCheckoutIsolation({
    root,
    other,
    nested,
    milestone,
    cleanMilestone,
    selectTimingMilestone,
    preToolTimingAdvice,
    releaseTimingMilestone,
  });
});

/**
 * Check that Antigravity reserves each missing or paused reminder for the selected project.
 * Writes nested checkout and worktree fixtures, changes the timing receipt and reads the saved selection and reminder markers.
 */
function assertAntigravityCheckoutIsolation(options: {
  root: string;
  other: string;
  nested: string;
  milestone: string;
  cleanMilestone: string;
  selectTimingMilestone: (
    root: string,
    provider: "claude" | "codex" | "antigravity",
    session: string,
    milestone: string,
  ) => void;
  preToolTimingAdvice: (
    root: string,
    provider: "claude" | "codex" | "antigravity",
    input: { hookEventName?: string; cwd?: string; conversationId?: string },
  ) => string | null;
  releaseTimingMilestone: (
    root: string,
    provider: "claude" | "codex" | "antigravity",
    session: string,
  ) => void;
}): void {
  const {
    root,
    other,
    nested,
    milestone,
    cleanMilestone,
    selectTimingMilestone,
    preToolTimingAdvice,
    releaseTimingMilestone,
  } = options;
  const nestedSubdir = join(nested, "sub");
  mkdirSync(nestedSubdir, { recursive: true });
  const worktreeChild = join(root, "linked-worktree");
  const worktreeSubdir = join(worktreeChild, "pkg");
  mkdirSync(worktreeSubdir, { recursive: true });
  writeFileSync(
    join(worktreeChild, ".git"),
    "gitdir: ../.git/worktrees/linked-worktree\n",
  );
  const ordinarySubdir = join(root, "packages", "app");
  mkdirSync(ordinarySubdir, { recursive: true });

  writeFileSync(milestone, cleanMilestone);
  const conversationId = "antigravity-nested-scope";
  selectTimingMilestone(root, "antigravity", conversationId, milestone);
  const stateDir = join(root, ".goat-flow", "state", "milestone-timing");
  /** Count sent-reminder markers currently saved in the project timing state directory. */
  const sentMarkers = () =>
    readdirSync(stateDir).filter((name) => name.endsWith(".sent"));
  const beforeMarkers = sentMarkers().length;
  /** Invoke Antigravity PreInvocation advice for one working directory or conversation override. */
  const probe = (cwd: string, session = conversationId) =>
    preToolTimingAdvice(root, "antigravity", {
      hookEventName: "PreInvocation",
      cwd,
      conversationId: session,
    });

  // Calls from other checkouts, invalid folders or a different session must leave the parent's first reminder available.
  for (const blockedCwd of [
    nested,
    nestedSubdir,
    worktreeChild,
    worktreeSubdir,
    other,
    join(root, "missing-dir"),
    milestone,
  ]) {
    assert.equal(
      probe(blockedCwd),
      null,
      `directory must not spend parent reminder: ${blockedCwd}`,
    );
  }
  assert.equal(probe(root, "unrelated-session"), null);
  assert.equal(sentMarkers().length, beforeMarkers);

  // First eligible parent call in an ordinary subdirectory receives the missing-episode reminder once.
  const beforeMissingRead = readFileSync(milestone, "utf8");
  // A normal project subfolder shares the parent's reminder, so silence here would lose the prompt.
  assert.match(probe(ordinarySubdir) ?? "", /M01-clock/u);
  assert.equal(sentMarkers().length, beforeMarkers + 1);
  assert.equal(probe(root), null);
  assert.equal(readFileSync(milestone, "utf8"), beforeMissingRead);

  // Active clock stays quiet; paused episode again ignores nested repo and linked worktree before reminding parent once.
  applyPlanTimeTransition(milestone, { action: "start", category: "product" });
  assert.equal(probe(root), null);
  applyPlanTimeTransition(milestone, {
    action: "stop",
    finalize: false,
    discardOpen: false,
    confirmLongSpan: false,
  });
  const pausedBeforeRead = readFileSync(milestone, "utf8");
  assert.equal(probe(nested), null);
  assert.equal(probe(worktreeChild), null);
  assert.equal(sentMarkers().length, beforeMarkers + 1);
  // The paused reminder still belongs to the parent after calls in both nested checkouts.
  assert.match(probe(root) ?? "", /plans time start/u);
  assert.equal(sentMarkers().length, beforeMarkers + 2);
  assert.equal(probe(ordinarySubdir), null);
  assert.equal(readFileSync(milestone, "utf8"), pausedBeforeRead);

  releaseTimingMilestone(root, "antigravity", conversationId);
  assert.equal(probe(root), null);
}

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
    // Windows can refuse the link without Developer Mode. Skip only that host limitation and report other failures.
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
