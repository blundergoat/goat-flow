/** POSIX private staged-copy cleanup checks, registered by the binary-gap suite. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  BINARY_GLB_HEADER,
  TEST_API_TOKEN,
  expectedPrivateStagingRoot,
  runGit,
  runBinaryStop as runStop,
  withTempRepo,
  writeFile,
} from "./post-turn-safety-hook.helpers.js";

const GENERATED_RECOVERY_MODULE_URL = pathToFileURL(
  join(process.cwd(), "workflow/hooks/post-turn/recovery.mjs"),
).href;

/**
 * Age a staged-copy directory and its owner metadata timestamps back by two hours.
 *
 * Writes the backdated `owner.json` marker and updates file and directory timestamps on disk.
 */
function ageOwnedStagedCopy(copyDir: string, agedTimestamp: Date): void {
  const ownerPath = join(copyDir, "owner.json");
  const marker = JSON.parse(readFileSync(ownerPath, "utf8")) as {
    schema: string;
    pid: number;
    createdAt: number;
    ownerUid: number | null;
  };
  marker.createdAt = agedTimestamp.getTime();
  writeFileSync(ownerPath, `${JSON.stringify(marker)}\n`, { mode: 0o600 });
  utimesSync(ownerPath, agedTimestamp, agedTimestamp);
  const blobPath = join(copyDir, "blob");
  // An interruption can leave just the owner record. Age the staged bytes only if the worker wrote them.
  if (existsSync(blobPath)) {
    utimesSync(blobPath, agedTimestamp, agedTimestamp);
  }
  utimesSync(copyDir, agedTimestamp, agedTimestamp);
}

/**
 * Create an owned staged-copy control fixture inside the private staging root.
 *
 * Creates the control directory, writes `owner.json`, `blob`, and any extra sibling file on disk, and sets their timestamps.
 */
function seedOwnedControlCopy(
  stagingRoot: string,
  name: string,
  ownerPid: number,
  agedTimestamp: Date,
  extraFileName?: string,
): string {
  const copyDir = join(stagingRoot, name);
  mkdirSync(copyDir, { mode: 0o700 });
  const ownerPath = join(copyDir, "owner.json");
  const blobPath = join(copyDir, "blob");
  // A null owner ID reproduces the marker on hosts without a numeric user ID.
  const ownerUid = process.getuid?.() ?? null;
  writeFileSync(
    ownerPath,
    `${JSON.stringify({
      schema: "goat-flow.staged-blob-copy.v1",
      pid: ownerPid,
      createdAt: agedTimestamp.getTime(),
      ownerUid,
    })}\n`,
    { mode: 0o600 },
  );
  writeFileSync(blobPath, "control staged copy\n", { mode: 0o600 });
  utimesSync(ownerPath, agedTimestamp, agedTimestamp);
  utimesSync(blobPath, agedTimestamp, agedTimestamp);
  // An unexpected sibling file must prevent cleanup from treating the entire folder as disposable.
  if (extraFileName !== undefined) {
    const extraPath = join(copyDir, extraFileName);
    writeFileSync(extraPath, "unexpected sibling file\n");
    utimesSync(extraPath, agedTimestamp, agedTimestamp);
  }
  utimesSync(copyDir, agedTimestamp, agedTimestamp);
  return copyDir;
}

describe("POSIX staging", { skip: process.platform === "win32" }, () => {
  // A child process writes a staged copy and dies before cleanup. The next Stop must reclaim only copies it can prove were abandoned.
  it("removes staged copies left behind by a killed earlier Stop", () => {
    withTempRepo((root) => {
      const scratch = mkdtempSync(join(tmpdir(), "goat-flow-staged-sweep-"));
      try {
        const environment = { TMPDIR: scratch, TMP: scratch, TEMP: scratch };
        const twoHoursAgo = new Date(Date.now() - 2 * 3_600_000);

        // Allocate a real staged copy via the generated runtime and kill the child mid-scan.
        const killedChild = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import { writeSync } from "node:fs";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};
withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "abandoned staged blob\\n");
  process.kill(process.pid, "SIGKILL");
  return true;
});`,
          ],
          { env: { ...process.env, ...environment }, encoding: "utf8" },
        );
        assert.equal(killedChild.signal, "SIGKILL", killedChild.stderr);

        const stagingRoot = expectedPrivateStagingRoot(scratch);
        assert.equal(
          existsSync(stagingRoot),
          true,
          "killed scan must leave the dedicated private staging root",
        );
        const createdCopies = readdirSync(stagingRoot);
        assert.equal(createdCopies.length, 1);
        const abandonedName = createdCopies[0] as string;
        assert.match(abandonedName, /^copy-/u);
        const abandonedCopy = join(stagingRoot, abandonedName);
        const abandonedOwner = join(abandonedCopy, "owner.json");
        const abandonedBlob = join(abandonedCopy, "blob");
        assert.deepEqual(readdirSync(abandonedCopy).sort(), [
          "blob",
          "owner.json",
        ]);
        assert.equal(statSync(stagingRoot).mode & 0o777, 0o700);
        assert.equal(statSync(abandonedCopy).mode & 0o777, 0o700);
        assert.equal(statSync(abandonedOwner).mode & 0o777, 0o600);
        assert.equal(statSync(abandonedBlob).mode & 0o777, 0o600);
        const deadPid = (
          JSON.parse(readFileSync(abandonedOwner, "utf8")) as { pid: number }
        ).pid;

        // Negative controls: unrelated temp dir, legacy folder, live owner, unexpected extra file, and corrupt marker.
        const unrelated = join(scratch, "goat-flow-staged-blob-unrelated");
        const unrelatedFile = join(unrelated, "user-notes.txt");
        mkdirSync(unrelated);
        writeFileSync(unrelatedFile, "unrelated tool data\n");
        utimesSync(unrelated, twoHoursAgo, twoHoursAgo);

        const legacyStale = join(scratch, "goat-flow-staged-blob-stale");
        mkdirSync(legacyStale);
        writeFileSync(join(legacyStale, "blob"), "legacy staged copy\n");
        utimesSync(legacyStale, twoHoursAgo, twoHoursAgo);

        const liveCopy = seedOwnedControlCopy(
          stagingRoot,
          "copy-live-owner",
          process.pid,
          twoHoursAgo,
        );
        const unexpectedCopy = seedOwnedControlCopy(
          stagingRoot,
          "copy-unexpected-extra",
          deadPid,
          twoHoursAgo,
          "extra.txt",
        );
        const corruptCopy = join(stagingRoot, "copy-corrupt-marker");
        mkdirSync(corruptCopy, { mode: 0o700 });
        const corruptOwner = join(corruptCopy, "owner.json");
        writeFileSync(corruptOwner, "{not valid json\n", { mode: 0o600 });
        utimesSync(corruptOwner, twoHoursAgo, twoHoursAgo);
        utimesSync(corruptCopy, twoHoursAgo, twoHoursAgo);

        // Non-positive createdAt must be rejected as an invalid marker and preserved.
        const zeroCreatedCopy = join(stagingRoot, "copy-zero-created-at");
        mkdirSync(zeroCreatedCopy, { mode: 0o700 });
        const zeroCreatedOwner = join(zeroCreatedCopy, "owner.json");
        writeFileSync(
          zeroCreatedOwner,
          `${JSON.stringify({
            schema: "goat-flow.staged-blob-copy.v1",
            pid: deadPid,
            createdAt: 0,
            // Keep the platform's normal owner marker so the invalid timestamp alone decides whether cleanup is safe.
            ownerUid: process.getuid?.() ?? null,
          })}\n`,
          { mode: 0o600 },
        );
        utimesSync(zeroCreatedOwner, twoHoursAgo, twoHoursAgo);
        utimesSync(zeroCreatedCopy, twoHoursAgo, twoHoursAgo);

        // Before aging, the dead-PID allocation is still young and must stay untouched.
        writeFile(root, "scene.glb", BINARY_GLB_HEADER);
        runGit(root, ["add", "scene.glb"]);
        assert.equal(runStop(root, false, environment).status, 0);
        assert.equal(
          existsSync(abandonedCopy),
          true,
          "young abandoned copy must stay until stale age elapses",
        );

        // Once aged past the stale limit, a real Stop reclaims only the proven abandoned copy while scanning staged content.
        ageOwnedStagedCopy(abandonedCopy, twoHoursAgo);
        writeFile(root, "staged-secret.bin", `API_KEY=${TEST_API_TOKEN}\0\n`);
        runGit(root, ["add", "staged-secret.bin"]);
        const secretStop = runStop(root, false, environment);
        assert.equal(secretStop.status, 2, secretStop.stderr);
        assert.match(String(secretStop.stderr), /blocked API token/u);
        assert.equal(
          existsSync(abandonedCopy),
          false,
          "aged abandoned owned copy must be reclaimed",
        );
        assert.equal(
          existsSync(unrelated),
          true,
          "unrelated directory must survive staged-copy cleanup",
        );
        assert.equal(existsSync(unrelatedFile), true);
        assert.equal(
          existsSync(legacyStale),
          true,
          "legacy unowned folder must survive staged-copy cleanup",
        );
        assert.equal(
          existsSync(liveCopy),
          true,
          "aged allocation owned by a live process must survive cleanup",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "extra.txt")),
          true,
          "aged allocation containing unexpected files must survive cleanup",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "blob")),
          true,
          "staged blob inside unexpected-content allocation must remain intact",
        );
        assert.equal(
          existsSync(join(unexpectedCopy, "owner.json")),
          true,
          "owner marker inside unexpected-content allocation must remain intact",
        );
        assert.equal(
          existsSync(corruptOwner),
          true,
          "aged allocation with corrupt owner metadata must survive cleanup",
        );
        assert.equal(
          existsSync(zeroCreatedOwner),
          true,
          "aged allocation with non-positive createdAt must survive cleanup",
        );
        assert.deepEqual(
          readdirSync(stagingRoot).sort(),
          [
            "copy-corrupt-marker",
            "copy-live-owner",
            "copy-unexpected-extra",
            "copy-zero-created-at",
          ],
          "completed Stop must remove its own staged copy immediately",
        );

        // Replacing the staged binary with clean bytes still cleans up immediately without another Stop.
        writeFile(root, "staged-secret.bin", BINARY_GLB_HEADER);
        runGit(root, ["add", "staged-secret.bin"]);
        const cleanFirst = runStop(root, false, environment);
        assert.equal(cleanFirst.status, 0, cleanFirst.stderr);
        assert.doesNotMatch(String(cleanFirst.stderr), /blocked API token/u);
        assert.equal(runStop(root, true, environment).status, 0);
        assert.deepEqual(readdirSync(stagingRoot).sort(), [
          "copy-corrupt-marker",
          "copy-live-owner",
          "copy-unexpected-extra",
          "copy-zero-created-at",
        ]);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    });
  });

  // Isolate descriptor and cleanup failures in a child process so the next scan inherits the original environment.
  it("closes descriptors on failed scans and keeps scan outcome when cleanup fails", () => {
    const scratch = mkdtempSync(join(tmpdir(), "goat-flow-staged-lifecycle-"));
    try {
      const environment = { TMPDIR: scratch, TMP: scratch, TEMP: scratch };
      const stagingRoot = expectedPrivateStagingRoot(scratch);
      const child = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `import assert from "node:assert/strict";
import { closeSync, existsSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};

const stagingRoot = ${JSON.stringify(stagingRoot)};

// Failed scan: descriptor is closed and own allocation is removed before the error propagates.
let failedDescriptor = -1;
assert.throws(
  () =>
    withStagedCopy(30, (descriptor) => {
      failedDescriptor = descriptor;
      writeSync(descriptor, "failed staged scan\\n");
      throw new Error("simulated staged scan failure");
    }),
  /simulated staged scan failure/u,
);
assert.throws(() => closeSync(failedDescriptor), { code: "EBADF" });
assert.deepEqual(readdirSync(stagingRoot), []);

// Simulate another sweeper completing first on a host that permits unlinking open files.
withStagedCopy(30, () => {
  rmSync(join(stagingRoot, readdirSync(stagingRoot)[0]), { recursive: true });
  return true;
});

// Cleanup failure: unexpected sibling blocks rmdirSync, yet the scan outcome stays true and extra.txt survives.
let blockedCopyDir = "";
const outcome = withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "retained scan outcome\\n");
  const entries = readdirSync(stagingRoot);
  assert.equal(entries.length, 1);
  blockedCopyDir = join(stagingRoot, entries[0]);
  writeFileSync(join(blockedCopyDir, "extra.txt"), "keep me\\n");
  return true;
});
assert.equal(outcome, true);
assert.equal(existsSync(join(blockedCopyDir, "blob")), false);
assert.equal(existsSync(join(blockedCopyDir, "owner.json")), false);
assert.equal(existsSync(join(blockedCopyDir, "extra.txt")), true);`,
        ],
        { env: { ...process.env, ...environment }, encoding: "utf8" },
      );
      assert.equal(child.status, 0, child.stderr);
      assert.match(
        String(child.stderr),
        /inspect it and remove only staged-copy files \(blob, owner\.json\) while preserving any unrelated files/u,
      );
      assert.doesNotMatch(String(child.stderr), /delete it manually/u);
      assert.equal(
        child.stderr.match(/could not remove the temporary staged copy/gu)
          ?.length,
        1,
      );

      // An interrupted fallback allocation stays recoverable when the primary root is blocked.
      const blockedScratch = mkdtempSync(
        join(tmpdir(), "goat-flow-staged-fallback-"),
      );
      try {
        const blockedRoot = expectedPrivateStagingRoot(blockedScratch);
        writeFileSync(blockedRoot, "pre-existing blocker file\n");
        const fallbackEnv = {
          TMPDIR: blockedScratch,
          TMP: blockedScratch,
          TEMP: blockedScratch,
        };
        const fallbackRoot = blockedRoot + "-fallback";
        const interrupted = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            "import { withStagedCopy } from " +
              JSON.stringify(GENERATED_RECOVERY_MODULE_URL) +
              "; withStagedCopy(30, () => process.exit(3));",
          ],
          { env: { ...process.env, ...fallbackEnv }, encoding: "utf8" },
        );
        assert.equal(interrupted.status, 3, interrupted.stderr);
        const [abandoned] = readdirSync(fallbackRoot);
        assert.ok(abandoned);
        ageOwnedStagedCopy(
          join(fallbackRoot, abandoned),
          new Date(Date.now() - 2 * 3_600_000),
        );
        const fallbackChild = spawnSync(
          process.execPath,
          [
            "--input-type=module",
            "-e",
            `import assert from "node:assert/strict";
import { writeSync } from "node:fs";
import { withStagedCopy } from ${JSON.stringify(GENERATED_RECOVERY_MODULE_URL)};
const ok = withStagedCopy(30, (descriptor) => {
  writeSync(descriptor, "fallback staged blob\\n");
  return true;
});
assert.equal(ok, true);`,
          ],
          { env: { ...process.env, ...fallbackEnv }, encoding: "utf8" },
        );
        assert.equal(fallbackChild.status, 0, fallbackChild.stderr);
        assert.match(
          String(fallbackChild.stderr),
          /Using a separate private staging root/u,
        );
        assert.equal(existsSync(blockedRoot), true);
        assert.deepEqual(readdirSync(fallbackRoot), []);
        assert.equal(readdirSync(blockedScratch).length, 2);
      } finally {
        rmSync(blockedScratch, { recursive: true, force: true });
      }
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
