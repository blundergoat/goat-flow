/**
 * Upgrade contracts for moving install records and write claims from the legacy `.goat-flow/install-state` and
 * `.goat-flow/write-claims` folders into `.goat-flow/state`, and for the pre-upgrade backup of those records.
 *
 * Each case builds real directories in a disposable project and calls the migration and backup functions, not the installer.
 * A failure means an upgrade could lose, overwrite or mislabel install records, or admit a write past an unmigrated claim.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  backUpInstallState,
  migrateLegacyLocalState,
  stageLegacyInstallBackup,
} from "../../src/cli/local-state-migration.js";
import { readManagedInstallStateFacade } from "../../src/cli/managed-setup-state.js";
import {
  acquirePathWriteClaims,
  inspectPathWriteClaim,
  PathWriteClaimError,
  releasePathWriteClaims,
  removeConfirmedAbandonedPathWriteClaim,
} from "../../src/cli/path-write-claim.js";
import {
  makeTempProject,
  PROJECT_ROOT,
  symlinkDirectoryOrSkip,
} from "./setup-install.helpers.js";

/** Writes disposable legacy directories and opaque records to exercise byte-preserving relocation. */
function legacyProject(): string {
  const root = makeTempProject();
  mkdirSync(join(root, ".goat-flow/install-state"), { recursive: true });
  mkdirSync(join(root, ".goat-flow/write-claims"));
  writeFileSync(
    join(root, ".goat-flow/install-state/managed.json"),
    "preserved evidence\n",
  );
  return root;
}

describe("local operational-state directory migration", () => {
  for (const file of ["codex.json", "managed.json"]) {
    it(`reports malformed legacy ${file} at its existing location`, () => {
      const root = makeTempProject();
      mkdirSync(join(root, ".goat-flow/install-state"), { recursive: true });
      const path = `.goat-flow/install-state/${file}`;
      writeFileSync(join(root, path), "invalid JSON\n");
      const result = readManagedInstallStateFacade(root);
      assert.equal(result.status, "malformed-blocking");
      assert.deepEqual(result.affectedPaths, [path]);
      assert.equal(existsSync(join(root, ".goat-flow/state")), false);
    });
  }

  it("reads a legacy v1 baseline before migration and preserves it at the new path", () => {
    const root = makeTempProject();
    mkdirSync(join(root, ".goat-flow/install-state"), { recursive: true });
    const bytes = `${JSON.stringify({ schemaVersion: "goat-flow.install-state.v1", agent: "codex", goatFlowVersion: "1.16.0", files: [] }, null, 2)}\n`;
    writeFileSync(join(root, ".goat-flow/install-state/codex.json"), bytes);
    const before = readManagedInstallStateFacade(root);
    assert.equal(before.status, "loaded", before.error ?? "");
    assert.equal(before.source, "legacy-bootstrap");
    assert.equal(existsSync(join(root, ".goat-flow/state")), false);
    assert.equal(migrateLegacyLocalState(root), true);
    assert.deepEqual(readManagedInstallStateFacade(root), before);
    assert.equal(
      readFileSync(join(root, ".goat-flow/state/install/codex.json"), "utf8"),
      bytes,
    );
    assert.equal(existsSync(join(root, ".goat-flow/install-state")), false);
  });

  it("moves complete installation records byte-for-byte and removes both old paths", () => {
    const root = legacyProject();
    writeFileSync(
      join(root, ".goat-flow/install-state/codex.json"),
      "cutover marker bytes\n",
    );
    assert.equal(migrateLegacyLocalState(root), true);
    assert.equal(
      readFileSync(join(root, ".goat-flow/state/install/managed.json"), "utf8"),
      "preserved evidence\n",
    );
    assert.equal(
      readFileSync(join(root, ".goat-flow/state/install/codex.json"), "utf8"),
      "cutover marker bytes\n",
    );
    assert.equal(existsSync(join(root, ".goat-flow/install-state")), false);
    assert.equal(existsSync(join(root, ".goat-flow/write-claims")), false);
    assert.deepEqual(readdirSync(join(root, ".goat-flow/state/locks")), []);
    assert.equal(migrateLegacyLocalState(root), false);
  });

  for (const directory of [
    ".goat-flow/write-claims",
    ".goat-flow/state/locks",
  ]) {
    it(`refuses outstanding claims in ${directory} before moving any installation evidence`, () => {
      const root = legacyProject();
      // The new namespace can exist after an interrupted migration of another directory.
      if (directory.endsWith("state/locks")) {
        mkdirSync(join(root, ".goat-flow/state"));
        renameSync(
          join(root, ".goat-flow/write-claims"),
          join(root, directory),
        );
      }
      const marker = join(root, directory, "outstanding.claim");
      writeFileSync(marker, "owner evidence\n");
      assert.throws(
        () => migrateLegacyLocalState(root),
        /outstanding write claims/u,
      );
      assert.equal(readFileSync(marker, "utf8"), "owner evidence\n");
      assert.equal(existsSync(join(root, ".goat-flow/state/install")), false);
      assert.equal(
        readFileSync(
          join(root, ".goat-flow/install-state/managed.json"),
          "utf8",
        ),
        "preserved evidence\n",
      );
    });
  }

  it("refuses two installation directories instead of selecting or overwriting a baseline", () => {
    const root = legacyProject();
    mkdirSync(join(root, ".goat-flow/state/install"), { recursive: true });
    writeFileSync(
      join(root, ".goat-flow/state/install/managed.json"),
      "other evidence\n",
    );
    assert.throws(() => migrateLegacyLocalState(root), /Both .* exist/u);
    assert.equal(
      readManagedInstallStateFacade(root).status,
      "malformed-blocking",
    );
    assert.equal(
      readFileSync(join(root, ".goat-flow/state/install/managed.json"), "utf8"),
      "other evidence\n",
    );
    assert.equal(
      readFileSync(join(root, ".goat-flow/install-state/managed.json"), "utf8"),
      "preserved evidence\n",
    );
  });

  it("resumes after the installation directory moved but before the empty locks directory moved", () => {
    const root = legacyProject();
    mkdirSync(join(root, ".goat-flow/state"));
    renameSync(
      join(root, ".goat-flow/install-state"),
      join(root, ".goat-flow/state/install"),
    );
    assert.equal(migrateLegacyLocalState(root), true);
    assert.equal(existsSync(join(root, ".goat-flow/write-claims")), false);
    assert.equal(
      readFileSync(join(root, ".goat-flow/state/install/managed.json"), "utf8"),
      "preserved evidence\n",
    );
  });

  // Writes a legacy project, then moves and rewrites its records the way a failed first upgrade attempt can before retrying.
  it("keeps the first attempt's pre-upgrade copy when the same upgrade is retried", () => {
    const root = legacyProject();
    const backup = ".goat-flow/state/install-before-upgrade";
    assert.deepEqual(backUpInstallState(root, "1.16.0"), {
      backup,
      source: ".goat-flow/install-state",
      isFromEarlierAttempt: false,
    });
    assert.equal(migrateLegacyLocalState(root), true);
    writeFileSync(
      join(root, ".goat-flow/state/install/managed.json"),
      "converted evidence\n",
    );

    assert.deepEqual(backUpInstallState(root, "1.16.0"), {
      backup,
      source: ".goat-flow/install-state",
      isFromEarlierAttempt: true,
    });
    assert.equal(
      readFileSync(join(root, backup, "managed.json"), "utf8"),
      "preserved evidence\n",
    );

    // An upgrade from a different release replaces the copy.
    assert.deepEqual(backUpInstallState(root, "1.19.0"), {
      backup,
      source: ".goat-flow/state/install",
      isFromEarlierAttempt: false,
    });
    assert.equal(
      readFileSync(join(root, backup, "managed.json"), "utf8"),
      "converted evidence\n",
    );
  });

  it("preserves the previous install backup when staging the next copy fails", (t) => {
    const root = legacyProject();
    const backup = backUpInstallState(root, "1.16.0");
    assert.ok(backup);
    const record = join(root, `${backup.backup}.json`);
    const savedRecord = readFileSync(record);
    assert.equal(migrateLegacyLocalState(root), true);
    t.mock.method(fs, "cpSync", () => {
      throw new Error("injected backup copy failure");
    });
    syncBuiltinESMExports();
    try {
      assert.throws(
        () => backUpInstallState(root, "1.19.0"),
        /injected backup copy failure/u,
      );
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.deepEqual(readFileSync(record), savedRecord);
    assert.equal(
      readFileSync(join(root, backup.backup, "managed.json"), "utf8"),
      "preserved evidence\n",
    );
  });

  // The backup holds install bookkeeping only, so a damaged receipt must not stop an upgrade: the new copy replaces it.
  for (const receiptState of ["missing", "malformed"] as const) {
    it(`replaces a backup whose identifying receipt is ${receiptState}`, () => {
      const root = legacyProject();
      const original = backUpInstallState(root, "1.15.0");
      assert.ok(original);
      writeFileSync(
        join(root, ".goat-flow/install-state/managed.json"),
        "next release\n",
      );
      stageLegacyInstallBackup(root, "1.16.0");
      const receipt = join(root, original.backup + ".json");
      if (receiptState === "missing") unlinkSync(receipt);
      else writeFileSync(receipt, "not a receipt\n");

      const saved = backUpInstallState(root, "1.16.0");
      assert.ok(saved);
      assert.equal(
        readFileSync(join(root, saved.backup, "managed.json"), "utf8"),
        "next release\n",
      );
      assert.deepEqual(JSON.parse(readFileSync(receipt, "utf8")), {
        from: "1.16.0",
        source: ".goat-flow/install-state",
      });
      assert.equal(
        existsSync(join(root, ".goat-flow/state/.install-backup-pending")),
        false,
      );
    });
  }

  it("publishes the staged legacy records and original restore path after migration", () => {
    const root = legacyProject();
    stageLegacyInstallBackup(root, "1.16.0");
    assert.equal(
      existsSync(join(root, ".goat-flow/state/install-before-upgrade")),
      false,
    );
    migrateLegacyLocalState(root);
    const saved = backUpInstallState(root, "1.16.0");
    assert.ok(saved);
    assert.equal(saved.source, ".goat-flow/install-state");
    assert.equal(
      readFileSync(join(root, saved.backup, "managed.json"), "utf8"),
      "preserved evidence\n",
    );
    assert.deepEqual(
      JSON.parse(readFileSync(join(root, saved.backup + ".json"), "utf8")),
      {
        from: "1.16.0",
        source: ".goat-flow/install-state",
      },
    );
  });

  it("preserves the published receipt when an incomplete replacement belongs to another release", () => {
    const root = legacyProject();
    const original = backUpInstallState(root, "1.15.0");
    assert.ok(original);
    const receipt = join(root, original.backup + ".json");
    const originalReceipt = readFileSync(receipt);
    writeFileSync(
      join(root, ".goat-flow/install-state/managed.json"),
      "next release\n",
    );
    stageLegacyInstallBackup(root, "1.16.0");
    migrateLegacyLocalState(root);
    const copy = join(root, ".goat-flow/state/.install-backup-pending/copy");
    const saved = join(root, "saved-separately");
    renameSync(copy, saved);
    assert.throws(
      () => backUpInstallState(root, "1.16.0"),
      /published receipt does not match/u,
    );
    assert.deepEqual(readFileSync(receipt), originalReceipt);
    assert.equal(
      readFileSync(join(root, original.backup, "managed.json"), "utf8"),
      "preserved evidence\n",
    );

    renameSync(saved, copy);
    backUpInstallState(root, "1.16.0");
    assert.equal(
      readFileSync(join(root, original.backup, "managed.json"), "utf8"),
      "next release\n",
    );
    assert.deepEqual(JSON.parse(readFileSync(receipt, "utf8")), {
      from: "1.16.0",
      source: ".goat-flow/install-state",
    });
  });

  it("finishes publishing the staged bytes and receipt after an interrupted replacement", () => {
    const root = legacyProject();
    const first = backUpInstallState(root, "1.16.0");
    assert.ok(first);
    migrateLegacyLocalState(root);
    const source = join(root, ".goat-flow/state/install/managed.json");
    writeFileSync(source, "original pre-upgrade records\n");
    const receipt = join(root, first.backup + ".json");
    // Exit the child at the receipt rename so no catch or finally can repair this boundary.
    const interrupted = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "-e",
        `
      import fs from "node:fs";
      import { syncBuiltinESMExports } from "node:module";
      import { backUpInstallState } from "./src/cli/local-state-migration.ts";
      const [project, receipt] = process.argv.slice(1);
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (to === receipt) process.exit(86);
        return rename(from, to);
      };
      syncBuiltinESMExports();
      backUpInstallState(project, "1.18.0");
    `,
        root,
        receipt,
      ],
      { cwd: PROJECT_ROOT, encoding: "utf8", timeout: 30_000 },
    );
    assert.equal(interrupted.status, 86, interrupted.stderr);
    assert.equal(
      existsSync(receipt),
      false,
      "the old receipt must never label new bytes",
    );
    writeFileSync(source, "live records changed before retry\n");
    backUpInstallState(root, "1.18.0");
    assert.equal(
      readFileSync(join(root, first.backup, "managed.json"), "utf8"),
      "original pre-upgrade records\n",
    );
    assert.deepEqual(JSON.parse(readFileSync(receipt, "utf8")), {
      from: "1.18.0",
      source: ".goat-flow/state/install",
    });
  });

  it("refuses a linked state ancestor without writing outside the project", (context) => {
    const root = legacyProject();
    const outside = makeTempProject();
    if (
      !symlinkDirectoryOrSkip(context, outside, join(root, ".goat-flow/state"))
    )
      return;
    assert.throws(
      () => migrateLegacyLocalState(root),
      /state must be a project-local directory/u,
    );
    assert.deepEqual(readdirSync(outside), []);
    assert.equal(
      existsSync(join(root, ".goat-flow/install-state/managed.json")),
      true,
    );
  });

  it("blocks legacy write admission while retaining explicit claim inspection and recovery", () => {
    const root = makeTempProject();
    const requests = [
      { targetPath: "notes.md", expectedIdentity: { state: "missing" } },
    ] as const;
    const batch = acquirePathWriteClaims(root, requests);
    const inspection = inspectPathWriteClaim(root, "notes.md");
    assert.ok(inspection);
    const bytes = readFileSync(inspection.markerPath);
    releasePathWriteClaims(batch);
    renameSync(
      join(root, ".goat-flow/state/locks"),
      join(root, ".goat-flow/write-claims"),
    );
    writeFileSync(
      join(
        root,
        ".goat-flow/write-claims",
        inspection.markerPath.split(/[\\/]/u).at(-1)!,
      ),
      bytes,
    );
    assert.throws(
      () => acquirePathWriteClaims(root, requests),
      (error: unknown) =>
        error instanceof PathWriteClaimError &&
        error.reason === "migration-required",
    );
    assert.equal(existsSync(join(root, ".goat-flow/state/locks")), false);
    const legacy = inspectPathWriteClaim(root, "notes.md");
    assert.ok(legacy);
    assert.equal(removeConfirmedAbandonedPathWriteClaim(legacy), "removed");
    assert.equal(migrateLegacyLocalState(root), true);
    const nextBatch = acquirePathWriteClaims(root, requests);
    assert.equal(releasePathWriteClaims(nextBatch)[0]?.status, "released");
  });
});
