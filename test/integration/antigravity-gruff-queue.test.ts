/**
 * Check what Antigravity reports when a conversation resumes after an interrupted edit.
 *
 * Use the shipped queue to verify expiry, recovery and large batches across worker restarts.
 * Each test writes to a temporary checkout so the developer's pending edits stay untouched.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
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
import { it, type TestContext } from "node:test";
import { antigravityEdit } from "../../workflow/hooks/gruff/antigravity.mjs";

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
