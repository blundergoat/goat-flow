/**
 * Verify the shipped Antigravity queue across process interruption, expiry and large batches.
 * Every test writes only inside its own temporary checkout.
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

// Fixture purpose: distinguish an interrupted publication from two independent missing edits.
// Side effects: writes a pending marker and spawns a child that exits before removing its claimed input.
it("counts a published edit once after interruption before input cleanup", (t) => {
  const { root, queue, take } = fixture(t);
  writeFileSync(join(queue, owner + "-" + randomUUID() + ".json"), "[]");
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
    antigravityEdit(process.cwd(), { payload: { hookEventName: "PreInvocation", conversationId: "owner" } });
  `,
    ],
    { cwd: root, encoding: "utf8" },
  );
  assert.equal(interrupted.status, 42, interrupted.stderr);
  const names = readdirSync(queue);
  assert.ok(names.some((name) => name.endsWith(".claim.json")));
  assert.ok(names.some((name) => name.endsWith(".claiming")));
  const once = take("owner");
  assert.equal(once.missedEdits, 1);
  once.completeClaim();
  assert.deepEqual(readdirSync(queue), []);
});

// Fixture purpose: stale notices must not hide fresh expiry warnings when a sibling sweeps first.
// Side effects: writes and backdates pending edits and notices in the disposable queue.
it("keeps all 21 missed edits when a sibling first encounters a full directory of stale notices", (t) => {
  const { queue, take } = fixture(t);
  const now = Date.now();
  const old = new Date(now - 25 * 3_600_000);
  for (let index = 0; index < 21; index++) {
    const path = join(queue, owner + "-" + randomUUID() + ".json");
    writeFileSync(path, "[]");
    utimesSync(path, old, old);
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
