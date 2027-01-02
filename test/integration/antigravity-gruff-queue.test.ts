/**
 * Check what Antigravity reports when a conversation resumes after an interrupted edit.
 *
 * Use the shipped queue to verify expiry, recovery and large batches across worker restarts.
 * Each test writes to a temporary checkout so the developer's pending edits stay untouched.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs, {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { it, type TestContext } from "node:test";
import { antigravityEdit } from "../../workflow/hooks/gruff/antigravity.mjs";
import {
  parseEditRequest,
  selectedPaths,
} from "../../workflow/hooks/gruff/scope.mjs";

const owner = createHash("sha256").update("owner").digest("hex");

/** Create a disposable queue for one conversation.
 * Writes the fixture folders to the filesystem and removes them after the test.
 */
function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "goat-queue-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const queue = join(root, ".goat-flow", "state", "gruff-antigravity");
  mkdirSync(queue, { recursive: true });
  /** Claim the conversation's queued edits through the installed PreInvocation entry point. */
  const take = (conversationId: string) =>
    antigravityEdit(root, {
      payload: { hookEventName: "PreInvocation", conversationId },
    });
  return { root, queue, take };
}

/** Stop a disposable worker between publishing a claim or notice and retiring its first input.
 * Spawns a child that writes queue files in the disposable checkout.
 *
 * @param root - temporary checkout
 * @param conversationId - conversation sweeping the queue
 * @returns nothing after checking that cleanup was interrupted
 */
function interruptCleanup(root: string, conversationId: string) {
  const moduleUrl = new URL(
    "../../workflow/hooks/gruff/antigravity.mjs",
    import.meta.url,
  );
  // Exit on the first cleanup attempt in this disposable process. No production crash switch is needed.
  const interrupted = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import fs from "node:fs";
    import { syncBuiltinESMExports } from "node:module";
    import { antigravityEdit } from ${JSON.stringify(moduleUrl.href)};
    fs.unlinkSync = () => process.exit(42);
    syncBuiltinESMExports();
    antigravityEdit(process.cwd(), { payload: { hookEventName: "PreInvocation", conversationId: ${JSON.stringify(conversationId)} } });
  `,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(interrupted.status, 42, interrupted.stderr);
}

/** Writes private owner notices and one backdated edit in the disposable queue. */
function seedQueue(
  queue: string,
  notices: number,
  damaged = false,
  age = 60_000,
) {
  const now = Date.now();
  for (let i = 0; i < notices; i++) {
    const path = join(queue, owner + "-" + randomUUID() + ".expired.json");
    const content = damaged
      ? "{"
      : JSON.stringify({ v: 1, count: 1, updatedAt: now - age });
    writeFileSync(path, content, { mode: 0o600, flag: "wx" });
    const date = new Date(now - age);
    utimesSync(path, date, date);
  }
  const pending = join(queue, owner + "-" + randomUUID() + ".json");
  writeFileSync(pending, "[]", { mode: 0o600, flag: "wx" });
  const old = new Date(now - 11 * 60_000);
  utimesSync(pending, old, old);
  return pending;
}

/** Verify the owner sees the complete count only once, including after all leases expire. */
function checkOnce(
  t: TestContext,
  { queue, take }: ReturnType<typeof fixture>,
  expected: number,
  start = Date.now(),
) {
  // One clock per case. Stacking Date.now mocks can leave the earlier mock active in the next test.
  let now = start;
  t.mock.method(Date, "now", () => now);
  const result = take("owner");
  assert.equal(result.expiredEdits, expected);
  result.completeClaim();
  now += 130_000;
  assert.equal(take("owner"), null);
  assert.deepEqual(readdirSync(queue), []);
}

for (const [count, damaged] of [
  [19, true],
  [20, true],
  [20, false],
] as const) {
  it(`counts a missed edit alongside ${count} ${damaged ? "damaged" : "valid"} notices`, (t) => {
    const run = fixture(t);
    seedQueue(run.queue, count, damaged);
    assert.equal(run.take("sibling"), null);
    assert.equal(readdirSync(run.queue).length, 20);
    checkOnce(t, run, count + 1);
  });
}

/** Use the scoped filesystem mocks in the shipped module, then restore the built-in exports. */
function withQueueFault(t: TestContext, sweep: () => void) {
  syncBuiltinESMExports();
  try {
    sweep();
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
}

for (const visible of [true, false]) {
  it(`counts 21 once when the first snapshot ${visible ? "includes" : "misses"} an interrupted publication`, (t) => {
    const run = fixture(t);
    const { root, queue, take } = run;
    seedQueue(queue, 19);
    const before = readdirSync(queue);
    interruptCleanup(root, "first");
    const publication = readdirSync(queue).find(
      (name) => name.endsWith(".expired.json") && !before.includes(name),
    );
    assert.ok(publication);
    const second = basename(seedQueue(queue, 0));
    // Replay a listing captured before cleanup. Select the interrupted publication first on the later merge.
    const read = fs.readdirSync;
    let initial = true;
    t.mock.method(fs, "readdirSync", (path: string) => {
      const names = read(path);
      if (initial) {
        initial = false;
        return visible ? names : [...before, second];
      }
      return names.sort(
        (a, b) => Number(b === publication) - Number(a === publication),
      );
    });
    withQueueFault(t, () => assert.equal(take("second"), null));
    checkOnce(t, run, 21);
  });
}

it("uses the claimed age when damaged notices are merged more than once", (t) => {
  const run = fixture(t);
  const { queue, take } = run;
  const now = Date.now();
  seedQueue(queue, 20, true, 23 * 3_600_000);
  assert.equal(take("other"), null);
  seedQueue(queue, 0);
  assert.equal(take("other"), null);
  seedQueue(queue, 0);
  assert.equal(take("other"), null);
  assert.equal(readdirSync(queue).length, 20);
  // Only the three new misses survive. None of the damaged notices gained a day.
  checkOnce(t, run, 3, now + 2 * 3_600_000);
});

it("keeps stale damaged notices out of the owner's warning", (t) => {
  const run = fixture(t);
  seedQueue(run.queue, 20, true, 25 * 3_600_000);
  checkOnce(t, run, 1);
});

for (const ageHours of [1, 23]) {
  // Interrupt the first rename in a disposable queue, before the worker reads the notice.
  it(`preserves the age of a damaged ${ageHours}h notice across an interrupted claim`, (t) => {
    const run = fixture(t);
    seedQueue(run.queue, 1, true, ageHours * 3_600_000);
    const rename = fs.renameSync;
    t.mock.method(fs, "renameSync", (from: string, to: string) => {
      rename(from, to);
      if (from.endsWith(".expired.json") && to.endsWith(".claiming"))
        throw new Error("interrupted claim");
    });
    withQueueFault(t, () =>
      assert.throws(() => run.take("owner"), /interrupted claim/u),
    );
    // The pending edit still needs a warning. Only the younger notice survives another two hours.
    checkOnce(t, run, ageHours === 1 ? 2 : 1, Date.now() + 2 * 3_600_000);
  });
}

it("keeps both inputs recoverable when publishing the merged notice fails", (t) => {
  const run = fixture(t);
  seedQueue(run.queue, 20, true);
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (from: string, to: string) => {
    if (to.endsWith(".expired.json")) throw new Error("publication failed");
    rename(from, to);
  });
  withQueueFault(t, () =>
    assert.throws(() => run.take("other"), /publication failed/u),
  );
  const names = readdirSync(run.queue);
  assert.equal(names.filter((n) => n.endsWith(".claiming")).length, 2);
  checkOnce(t, run, 21, Date.now() + 130_000);
});

it("preserves a private damaged notice when its claimed age cannot be read", (t) => {
  const run = fixture(t);
  seedQueue(run.queue, 1, true);
  const before = readdirSync(run.queue);
  const stat = fs.lstatSync;
  t.mock.method(fs, "lstatSync", (path: string, options: object) => {
    if (path.endsWith(".claiming")) throw new Error("metadata unavailable");
    return stat(path, options);
  });
  withQueueFault(t, () =>
    assert.throws(() => run.take("owner"), /metadata unavailable/u),
  );
  assert.deepEqual(readdirSync(run.queue), before);
  checkOnce(t, run, 2);
});

// Writes live inputs for all 20 slots so another edit must wait without opening a 21st slot.
it("leaves 20 live publications in place and recovers the deferred edit after the lease", (t) => {
  const run = fixture(t);
  const { queue, take } = run;
  const now = Date.now();
  seedQueue(queue, 20);
  for (const name of readdirSync(queue).filter((n) =>
    n.endsWith(".expired.json"),
  )) {
    const id = name.slice(owner.length + 1, -".expired.json".length);
    const claiming =
      owner +
      "-" +
      process.pid +
      "-" +
      now +
      "-" +
      randomUUID() +
      "." +
      id +
      ".claiming";
    writeFileSync(join(queue, claiming), "[]", { mode: 0o600 });
  }
  assert.equal(take("other"), null);
  const names = readdirSync(queue);
  assert.equal(names.filter((s) => s.endsWith(".expired.json")).length, 20);
  assert.equal(names.filter((s) => s.endsWith(".claiming")).length, 21);
  assert.equal(take("owner"), null);
  checkOnce(t, run, 21, now + 130_000);
});

for (const count of [19, 20]) {
  it(`reserves space for a second publisher with ${count} occupied slots`, (t) => {
    const run = fixture(t);
    const { queue, take } = run;
    seedQueue(queue, count);
    const rename = fs.renameSync;
    let interrupted = false;
    // Run a second conversation just before the first worker publishes to the last slot.
    t.mock.method(fs, "renameSync", (from: string, to: string) => {
      if (!interrupted && to.endsWith(".expired.json")) {
        interrupted = true;
        seedQueue(queue, 0);
        assert.equal(take("second"), null);
      }
      rename(from, to);
    });
    withQueueFault(t, () => assert.equal(take("first"), null));
    assert.ok(interrupted);
    assert.equal(readdirSync(queue).length, 20);
    checkOnce(t, run, count + 2);
  });
}

it("recovers the original paths when a replacement claim is malformed", (t) => {
  const { queue, take } = fixture(t);
  const id = randomUUID();
  const input = owner + "-999999-" + randomUUID() + "." + id + ".claiming";
  const broken = owner + "-999999-" + id + ".claim.json";
  writeFileSync(join(queue, input), JSON.stringify(["original.ts"]));
  writeFileSync(join(queue, broken), "{");
  // Reading the broken claim first must not discard its input or defer its warning to a second turn.
  t.mock.method(fs, "readdirSync", () => [broken, input], { times: 1 });
  withQueueFault(t, () => {
    const recovered = take("owner");
    assert.deepEqual(recovered.paths, ["original.ts"]);
    assert.equal(recovered.missedEdits, 1);
    recovered.completeClaim();
  });
  assert.equal(take("owner"), null);
  assert.deepEqual(readdirSync(queue), []);
});

it("collects a newly published warning once even when the owner's snapshot missed its input", (t) => {
  const run = fixture(t);
  seedQueue(run.queue, 0);
  interruptCleanup(run.root, "sibling");
  const read = fs.readdirSync;
  t.mock.method(
    fs,
    "readdirSync",
    (path: string) => read(path).filter((name) => !name.endsWith(".claiming")),
    { times: 1 },
  );
  withQueueFault(t, () => checkOnce(t, run, 1));
});

it("counts a published edit once after interruption before input cleanup", (t) => {
  const { root, queue, take } = fixture(t);
  writeFileSync(join(queue, owner + "-" + randomUUID() + ".json"), "[]");
  interruptCleanup(root, "owner");
  const names = readdirSync(queue);
  assert.ok(names.some((name) => name.endsWith(".claim.json")));
  assert.ok(names.some((name) => name.endsWith(".claiming")));
  const once = take("owner");
  assert.equal(once.missedEdits, 1);
  once.completeClaim();
  assert.deepEqual(readdirSync(queue), []);
});

// Sibling publication consumes either one pending input or that input plus a prior notice at the file limit.
for (const previous of [0, 20]) {
  it(`recovers an interrupted sibling publication once with ${previous} prior notices`, (t) => {
    const { root, queue, take } = fixture(t);
    const now = Date.now();
    const old = new Date(now - 11 * 60_000);
    const pending = join(queue, owner + "-" + randomUUID() + ".json");
    writeFileSync(pending, "[]");
    utimesSync(pending, old, old);
    // Fill the notice slots only for the case where the interrupted worker must merge a prior notice.
    for (let i = 0; i < previous; i++) {
      writeFileSync(
        join(queue, owner + "-" + randomUUID() + ".expired.json"),
        JSON.stringify({ v: 1, count: 1, updatedAt: now - 23 * 3_600_000 }),
      );
    }
    interruptCleanup(root, "sibling");
    assert.equal(
      readdirSync(queue).filter((name) => name.endsWith(".claiming")).length,
      previous ? 2 : 1,
    );
    const once = take("owner");
    assert.equal(once.expiredEdits, previous + 1);
    once.completeClaim();
    assert.deepEqual(readdirSync(queue), []);
  });
}

it("ages each notice separately after a sibling merges at the file limit", (t) => {
  const { queue, take } = fixture(t);
  const now = Date.now();
  // Fill the queue so the next missed edit has to share a notice with an older one.
  for (let i = 0; i < 20; i++) {
    writeFileSync(
      join(queue, owner + "-" + randomUUID() + ".expired.json"),
      JSON.stringify({ v: 1, count: 1, updatedAt: now - 23 * 3_600_000 }),
    );
  }
  const pending = join(queue, owner + "-" + randomUUID() + ".json");
  const old = new Date(now - 11 * 60_000);
  writeFileSync(pending, "[]");
  utimesSync(pending, old, old);
  assert.equal(take("sibling"), null);
  assert.equal(readdirSync(queue).length, 20);
  t.mock.method(Date, "now", () => now + 2 * 3_600_000);
  const result = take("owner");
  assert.equal(result.expiredEdits, 1);
  result.completeClaim();
  assert.deepEqual(readdirSync(queue), []);
});

// A single notice fits 1,000 timestamps. Recovery can combine more than that in a single claim.
for (const perNotice of [50, 100]) {
  // Side effects: writes notices in a disposable checkout and interrupts a child during cleanup.
  it(`retains the newer half of ${20 * perNotice} timestamps after a crash and the retention cutoff`, (t) => {
    const { root, queue, take } = fixture(t);
    const now = Date.now();
    // Put half the edits near expiry and half well inside the retention window to expose lost timestamps on recovery.
    for (let i = 0; i < 20; i++) {
      const updatedAt = now - (i < 10 ? 23 : 1) * 3_600_000 + i * perNotice;
      const expiryOffsets = Array.from({ length: perNotice }, (_, j) => [j, 1]);
      writeFileSync(
        join(queue, owner + "-" + randomUUID() + ".expired.json"),
        JSON.stringify({ v: 1, count: perNotice, updatedAt, expiryOffsets }),
      );
    }
    interruptCleanup(root, "owner");
    const claim = readdirSync(queue).find((name) =>
      name.endsWith(".claim.json"),
    );
    assert.ok(claim);
    const saved = readFileSync(join(queue, claim));
    assert.ok(saved.length <= 16_384);
    const record = JSON.parse(saved.toString());
    assert.equal(record.expiredEdits, 20 * perNotice);
    // At exactly 1,000 edits the claim still has room for every individual expiry time.
    if (perNotice === 50) assert.equal(record.expiryOffsets.length, 1000);
    t.mock.method(Date, "now", () => now + 2 * 3_600_000);
    const result = take("owner");
    assert.equal(result?.expiredEdits, 10 * perNotice);
    result.completeClaim();
    assert.deepEqual(readdirSync(queue), []);
  });
}

// Fixture purpose: stale notices must not hide fresh expiry warnings when a sibling sweeps first.
// Side effects: writes and backdates pending edits and notices in the disposable queue.
it("keeps all 21 missed edits when a sibling first encounters a full directory of stale notices", (t) => {
  const { queue, take } = fixture(t);
  const now = Date.now();
  const old = new Date(now - 25 * 3_600_000);
  // Queue one more missed edit than there are notice slots to check the total the owner sees.
  for (let index = 0; index < 21; index++) {
    const path = join(queue, owner + "-" + randomUUID() + ".json");
    writeFileSync(path, "[]");
    utimesSync(path, old, old);
    // Leave the last edit without a notice so the next conversation must recover it from the full queue.
    if (index === 20) continue;
    const notice = join(queue, owner + "-" + randomUUID() + ".expired.json");
    writeFileSync(
      notice,
      JSON.stringify({ v: 1, count: 1, updatedAt: old.getTime() }),
    );
    utimesSync(notice, old, old);
  }
  assert.equal(take("sibling"), null);
  assert.ok(readdirSync(queue).length <= 20);
  const expired = take("owner");
  assert.equal(expired.expiredEdits, 21);
  expired.completeClaim();

  assert.deepEqual(readdirSync(queue), []);
});

// The fixture writes an edit in one folder and claims it from another. The scan must use the edit's original location exactly once.
it("keeps the Antigravity edit folder across PreInvocation", (t) => {
  const { root } = fixture(t);
  const cwd = join(root, "pkg");
  mkdirSync(cwd);
  writeFileSync(join(cwd, "file.ts"), "export {};\n");
  // Decode the event with the working folder supplied at that stage of the conversation.
  const event = (hookEventName: string, folder: string) =>
    parseEditRequest(
      Buffer.from(
        JSON.stringify({
          hookEventName,
          cwd: folder,
          conversationId: "owner",
          toolCall: { name: "edit_file", args: { Path: "file.ts" } },
        }),
      ),
    );
  assert.equal(antigravityEdit(root, event("PostToolUse", cwd)), null);
  const batch = antigravityEdit(
    root,
    event("PreInvocation", join(root, ".goat-flow")),
  );
  assert.ok(batch && batch !== "invalid-event");
  assert.deepEqual(selectedPaths(root, batch).paths, ["pkg/file.ts"]);
  batch.completeClaim();
});

// Queue a mixed edit. The missing folder affects only the relative source paths, and the README needs no analyzer.
it("queues absolute edits and counts only unresolved source paths after the edit folder disappears", (t) => {
  const { root, take } = fixture(t);
  const absolute = join(root, "edited.ts");
  const paths = [absolute, "one.ts", "two.ts", "README.md"];
  const event = parseEditRequest(
    Buffer.from(
      JSON.stringify({
        hookEventName: "PostToolUse",
        cwd: join(root, "removed"),
        conversationId: "owner",
        toolCall: { name: "edit_file", args: { paths } },
      }),
    ),
  );
  antigravityEdit(root, event);
  const batch = take("owner");
  assert.ok(batch && batch !== "invalid-event");
  assert.deepEqual(batch.paths, [absolute]);
  assert.equal(batch.missedEdits, 2);
  batch.completeClaim();
});

it("keeps a bounded UTF-8 prefix and accounts for every omitted path", (t) => {
  const { queue, take } = fixture(t);
  const paths = Array.from({ length: 652 }, (_, index) => "é-" + index + ".ts");
  writeFileSync(
    join(queue, owner + "-" + randomUUID() + ".json"),
    JSON.stringify(paths),
  );
  const bounded = take("owner");
  assert.ok(bounded.paths.length > 0 && bounded.missedEdits > 0);
  assert.deepEqual(bounded.paths, paths.slice(0, bounded.paths.length));
  assert.equal(bounded.paths.length + bounded.missedEdits, paths.length);
  assert.ok(readFileSync(join(queue, readdirSync(queue)[0]!)).length <= 16_384);
  bounded.completeClaim();
  assert.deepEqual(readdirSync(queue), []);
});
