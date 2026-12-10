/**
 * Checks the install-record refresh that runs after a repository copies current templates into its own mirrors.
 *
 * A synced copy whose recorded hash is old must be re-recorded, so a later install can still remove it when it retires.
 * An edited copy must keep its recorded hash, so the installer still reports the edit.
 *
 * Each test writes a disposable project under the system temp folder and removes it afterwards.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { refreshSyncedManagedInstallRows } from "../../src/cli/managed-setup-refresh.js";
import {
  createManagedInstallStateRow,
  managedInstallStateV2Path,
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { getTemplatePath } from "../../src/cli/paths.js";

const SYNCED_PATH = ".goat-flow/skill-docs/skill-preamble.md";
const EDITED_PATH = ".goat-flow/skill-docs/skill-conventions.md";
/** A hash no current template has, standing in for the bytes an earlier release recorded. */
const OLD_HASH = createHash("sha256")
  .update("earlier release bytes")
  .digest("hex");

/**
 * Write a project holding one exact template copy and one edited copy, both recorded with the same old hash.
 * It writes the two files and a v2 schema `.goat-flow/state/install/managed.json` into a new temp folder.
 *
 * @returns absolute path of the disposable project; the caller removes it
 */
function createSyncedProject(): string {
  const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-record-refresh-"));
  mkdirSync(join(projectPath, ".goat-flow", "skill-docs"), { recursive: true });
  copyFileSync(
    getTemplatePath("workflow/skills/reference/skill-preamble.md"),
    join(projectPath, SYNCED_PATH),
  );
  writeFileSync(join(projectPath, EDITED_PATH), "# A local edit\n");
  writeManagedInstallStateV2(projectPath, {
    schemaVersion: "goat-flow.install-state.v2",
    files: [SYNCED_PATH, EDITED_PATH].map((path) =>
      createManagedInstallStateRow({
        path,
        expectedSha256: OLD_HASH,
        provenance: { kind: "verified-install", goatFlowVersion: "1.17.0" },
      }),
    ),
    receipts: [],
  });
  return projectPath;
}

describe("managed install record refresh", () => {
  // The refresh runs twice on a project this test writes: the first run writes the synced row, the second must leave the state file untouched.
  it("re-records a synced template copy and keeps an edited copy's history", () => {
    const projectPath = createSyncedProject();
    try {
      assert.deepEqual(refreshSyncedManagedInstallRows(projectPath), [
        SYNCED_PATH,
      ]);
      const hashes = readManagedInstallStateFacade(projectPath).expectedHashes;
      assert.equal(
        hashes.get(SYNCED_PATH),
        createHash("sha256")
          .update(readFileSync(join(projectPath, SYNCED_PATH)))
          .digest("hex"),
      );
      assert.equal(hashes.get(EDITED_PATH), OLD_HASH);

      // A repeat run finds nothing stale, so the state bytes stay exactly as the first run wrote them.
      const stateBytes = readFileSync(managedInstallStateV2Path(projectPath));
      assert.deepEqual(refreshSyncedManagedInstallRows(projectPath), []);
      assert.deepEqual(
        readFileSync(managedInstallStateV2Path(projectPath)),
        stateBytes,
      );
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
    }
  });

  // The test writes an empty temp folder; a checkout that was never installed has no state file, and the refresh must not create one.
  it("does nothing for a project without install state", () => {
    const projectPath = mkdtempSync(
      join(tmpdir(), "goat-flow-record-refresh-"),
    );
    try {
      assert.deepEqual(refreshSyncedManagedInstallRows(projectPath), []);
      assert.equal(
        readManagedInstallStateFacade(projectPath).status,
        "missing",
      );
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
    }
  });
});
