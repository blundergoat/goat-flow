/**
 * Moves legacy operational state to its current place, and backs up install state before a version-changing install.
 *
 * It runs only during a quiet install, after every writer is upgraded, so no other process is writing the old folders.
 * The backup is taken before a version-changing install first writes the state, so the user's previous state stays recoverable.
 */
import {
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { join } from "node:path";
import {
  installerDestination,
  writeInstallerFile,
} from "./installer/atomic-files.js";

const LEGACY_INSTALL = ".goat-flow/install-state";
const LEGACY_LOCKS = ".goat-flow/write-claims";
const STATE_DIRECTORY = ".goat-flow/state";
const INSTALL_DIRECTORY = `${STATE_DIRECTORY}/install`;
const LOCK_DIRECTORY = `${STATE_DIRECTORY}/locks`;

/**
 * Inspect without following links; only missing paths return null.
 * @throws Error for inaccessible, linked or non-directory paths
 */
function directoryStats(
  projectPath: string,
  relativePath: string,
): Stats | null {
  let stats: Stats;
  try {
    stats = lstatSync(join(projectPath, relativePath));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error(
      `Could not inspect ${relativePath} before local-state migration.`,
    );
  }
  if (!stats.isDirectory() || stats.isSymbolicLink()) {
    throw new Error(`${relativePath} must be a project-local directory.`);
  }
  return stats;
}

/** Validate existing ancestors before inspecting either storage generation. */
function inspectParents(projectPath: string): void {
  directoryStats(projectPath, ".goat-flow");
  directoryStats(projectPath, STATE_DIRECTORY);
}

/**
 * Read old installation evidence until apply moves it; never select between two baselines.
 *
 * @param projectPath - selected project root whose local evidence is being read
 * @returns the existing legacy directory or the canonical directory for current and fresh projects
 * @throws Error for unsafe ancestors or two competing installation directories
 */
export function installStateRelativeDirectory(projectPath: string): string {
  inspectParents(projectPath);
  const legacy = directoryStats(projectPath, LEGACY_INSTALL);
  const current = directoryStats(projectPath, INSTALL_DIRECTORY);
  if (legacy && current) {
    throw new Error(
      `Both ${LEGACY_INSTALL} and ${INSTALL_DIRECTORY} exist. Resolve the two directories before installing; neither was overwritten.`,
    );
  }
  return legacy ? LEGACY_INSTALL : INSTALL_DIRECTORY;
}

/**
 * Detect legacy storage before new writers allocate any claims.
 *
 * @param projectPath - selected project root whose old namespace must be absent
 * @returns whether either legacy directory still requires migration
 * @throws Error when an existing ancestor or legacy path cannot be safely inspected
 */
export function hasLegacyLocalState(projectPath: string): boolean {
  inspectParents(projectPath);
  return (
    directoryStats(projectPath, LEGACY_INSTALL) !== null ||
    directoryStats(projectPath, LEGACY_LOCKS) !== null
  );
}

/**
 * Select the existing namespace for explicit claim inspection and recovery without writing.
 *
 * @param projectPath - selected project root containing the operator's claim evidence
 * @returns the sole existing namespace, or the canonical path when neither exists
 * @throws Error for unsafe paths or ambiguous simultaneous namespaces
 */
export function claimInspectionDirectory(projectPath: string): string {
  inspectParents(projectPath);
  const legacy = directoryStats(projectPath, LEGACY_LOCKS);
  const current = directoryStats(projectPath, LOCK_DIRECTORY);
  if (legacy && current) {
    throw new Error(
      `Both ${LEGACY_LOCKS} and ${LOCK_DIRECTORY} exist. Inspect and resolve both directories before migration.`,
    );
  }
  return legacy ? LEGACY_LOCKS : LOCK_DIRECTORY;
}

/**
 * Keep recovery separate from migration, including for unknown or abandoned markers.
 * @throws Error when lock storage is unsafe, unreadable or nonempty
 */
function assertEmptyLocks(projectPath: string, relativePath: string): void {
  if (directoryStats(projectPath, relativePath) === null) return;
  if (readdirSync(join(projectPath, relativePath)).length !== 0) {
    throw new Error(
      `${relativePath} contains outstanding write claims. Stop all writers and explicitly recover abandoned claims before running goat-flow install.`,
    );
  }
}

/**
 * Move complete directories without rewriting their records or merging destinations.
 * Requires all writers stopped and upgraded. Concurrent old-version execution after cutover is unsupported.
 * Each rename preserves its directory; interruption between moves is safely resumed by another install.
 * Side effects: creates the private state parent and renames legacy directories into it.
 *
 * @param projectPath - selected real project root with quiescent legacy storage
 * @param beforeMove - lets the public upgrade stage legacy records after admission and before either directory moves
 * @returns true when legacy storage was moved; false for fresh or already migrated projects
 * @throws Error when paths are unsafe, destinations are occupied, claims remain, or filesystem operations fail
 */
export function migrateLegacyLocalState(
  projectPath: string,
  beforeMove?: () => void,
): boolean {
  inspectParents(projectPath);
  const moves = [
    { from: LEGACY_INSTALL, to: INSTALL_DIRECTORY },
    { from: LEGACY_LOCKS, to: LOCK_DIRECTORY },
  ].filter(({ from }) => directoryStats(projectPath, from) !== null);
  if (moves.length === 0) return false;
  for (const { from, to } of moves) {
    if (directoryStats(projectPath, to) !== null) {
      throw new Error(
        `Both ${from} and ${to} exist. Resolve the two directories before installing; neither was overwritten.`,
      );
    }
  }
  assertEmptyLocks(projectPath, LEGACY_LOCKS);
  assertEmptyLocks(projectPath, LOCK_DIRECTORY);
  beforeMove?.();
  mkdirSync(join(projectPath, STATE_DIRECTORY), {
    recursive: true,
    mode: 0o700,
  });
  for (const { from, to } of moves) {
    // Recheck after creating the parent: no occupied destination is admitted for replacement.
    directoryStats(projectPath, from);
    if (directoryStats(projectPath, to) !== null) {
      throw new Error(
        `${to} appeared during migration. Stop all writers before retrying.`,
      );
    }
    assertEmptyLocks(projectPath, LEGACY_LOCKS);
    assertEmptyLocks(projectPath, LOCK_DIRECTORY);
    // Validate the unlinked parents last so no other check widens the gap before the rename. Node has no renameat,
    // so a parent swapped inside that gap stays out of reach; the quiescent-writer precondition above covers it.
    inspectParents(projectPath);
    renameSync(join(projectPath, from), join(projectPath, to));
  }
  return true;
}

const INSTALL_BACKUP = `${STATE_DIRECTORY}/install-before-upgrade`;
/** Names the release and folder the copy came from; it sits beside the copy, so restoring the copy never carries it back. */
const INSTALL_BACKUP_RECORD = `${INSTALL_BACKUP}.json`;

/** The saved copy of install state, the folder it was copied from, and whether an earlier attempt of the same upgrade took it. */
export interface InstallStateBackup {
  backup: string;
  source: string;
  isFromEarlierAttempt: boolean;
}

// A complete staged directory is discoverable on retry, even between the two public renames.
const PENDING_BACKUP = `${STATE_DIRECTORY}/.install-backup-pending`;
type BackupRecord = { from: string | null; source: string };

/**
 * Read a backup's identity without following links. A missing or malformed record identifies no release.
 * @throws Error when the receipt path is unsafe or its bytes cannot be read
 */
function readBackupRecord(project: string, path: string): BackupRecord | null {
  const file = installerDestination(project, path);
  if (!lstatSync(file, { throwIfNoEntry: false })) return null;
  try {
    const record = JSON.parse(
      readFileSync(file, "utf8"),
    ) as Partial<BackupRecord> | null;
    if (
      record &&
      (record.from === null || typeof record.from === "string") &&
      (record.source === INSTALL_DIRECTORY || record.source === LEGACY_INSTALL)
    ) {
      return { from: record.from, source: record.source };
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  return null;
}

/**
 * Stage the install records together with their source and release.
 * Side effects: creates a private directory, copies the records into it, writes their identifying record.json and renames the directory to the
 * pending path.
 */
function stageInstallBackup(project: string, record: BackupRecord): void {
  const state = join(project, STATE_DIRECTORY);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const staging = mkdtempSync(join(state, ".install-backup-"));
  try {
    cpSync(join(project, record.source), join(staging, "copy"), {
      recursive: true,
      errorOnExist: true,
      force: false,
      verbatimSymlinks: true,
    });
    writeFileSync(join(staging, "record.json"), JSON.stringify(record) + "\n", {
      mode: 0o600,
      flag: "wx",
    });
    renameSync(staging, join(project, PENDING_BACKUP));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/**
 * Save legacy bytes before migration moves their source directory.
 * @param project - project whose old install and claim directories are quiescent
 * @param fromVersion - release identified by its config before migration
 * @returns once a rollback copy is available or no legacy install directory exists
 * @throws Error if an incompatible pending backup, an outstanding claim or a filesystem error prevents staging
 */
export function stageLegacyInstallBackup(
  project: string,
  fromVersion: string | null,
): void {
  if (installStateRelativeDirectory(project) !== LEGACY_INSTALL) return;
  if (directoryStats(project, PENDING_BACKUP)) {
    const record = readBackupRecord(project, `${PENDING_BACKUP}/record.json`);
    if (
      record?.source === LEGACY_INSTALL &&
      record.from === fromVersion &&
      directoryStats(project, `${PENDING_BACKUP}/copy`)
    )
      return;
    throw new Error(
      `${PENDING_BACKUP} does not contain a staged copy of ${LEGACY_INSTALL} for ${fromVersion ?? "the unknown release"}. Move the entire pending directory to a separate location before retrying. Legacy records are still in place.`,
    );
  }
  if (earlierAttemptBackup(project, fromVersion)) return;
  assertEmptyLocks(project, LEGACY_LOCKS);
  assertEmptyLocks(project, LOCK_DIRECTORY);
  stageInstallBackup(project, { from: fromVersion, source: LEGACY_INSTALL });
}

/** Find the first published backup for this release, including backups made by earlier CLI versions. */
function earlierAttemptBackup(
  project: string,
  version: string | null,
): InstallStateBackup | null {
  if (version === null || !directoryStats(project, INSTALL_BACKUP)) return null;
  const record = readBackupRecord(project, INSTALL_BACKUP_RECORD);
  return record?.from === version
    ? {
        backup: INSTALL_BACKUP,
        source: record.source,
        isFromEarlierAttempt: true,
      }
    : null;
}

/** Check the recovery case where the staged copy has already moved to the public path.
 * @throws Error if there is no published directory or its existing receipt identifies a different backup
 */
function verifyPublishedBackup(
  project: string,
  record: BackupRecord,
  receipt: string,
): void {
  if (!directoryStats(project, INSTALL_BACKUP))
    throw new Error(
      "Pending install backup is missing both the staged and published copy.",
    );
  // Between the directory and receipt renames the new directory legitimately has no public receipt yet.
  if (!lstatSync(receipt, { throwIfNoEntry: false })) return;
  const published = readBackupRecord(project, INSTALL_BACKUP_RECORD);
  if (published?.source !== record.source || published.from !== record.from)
    throw new Error(
      "Pending install backup is missing its staged copy and the published receipt does not match. Inspect both backups before retrying.",
    );
}

/**
 * Refuse to retire an existing backup unless its receipt survived in a public or pending location.
 * @throws Error when prior backup bytes have no valid identifying receipt
 */
function assertIdentifiedPreviousBackup(
  project: string,
  hasPublicBackup: boolean,
): void {
  const hasPendingBackup =
    directoryStats(project, `${PENDING_BACKUP}/previous`) !== null;
  if (!hasPublicBackup && !hasPendingBackup) return;
  const recordPath = lstatSync(
    installerDestination(project, INSTALL_BACKUP_RECORD),
    { throwIfNoEntry: false },
  )
    ? INSTALL_BACKUP_RECORD
    : `${PENDING_BACKUP}/previous.json`;
  if (!readBackupRecord(project, recordPath)) {
    throw new Error(
      "Existing install backup has no valid identifying receipt. Preserve both backups and inspect them before retrying.",
    );
  }
}

/**
 * Publish a staged backup under the install claims, or finish the same publication after interruption.
 * Side effects: moves the copy to its public path, writes its receipt, then removes the finished transaction and prior backup.
 * @throws Error if the pending record, staged directories or public destination cannot be validated or published
 */
function publishPendingBackup(project: string): BackupRecord {
  const record = readBackupRecord(project, `${PENDING_BACKUP}/record.json`);
  if (!record)
    throw new Error("Pending install backup has no valid identifying record.");
  // Refuse an unsafe receipt before moving either directory.
  const receipt = installerDestination(project, INSTALL_BACKUP_RECORD);
  const backup = join(project, INSTALL_BACKUP);
  const pending = join(project, PENDING_BACKUP);
  if (
    readdirSync(pending).some(
      (name) =>
        !["record.json", "copy", "previous", "previous.json"].includes(name),
    )
  )
    throw new Error(
      "Pending install backup contains unexpected files. Inspect it before retrying.",
    );
  const hasCopy = directoryStats(project, `${PENDING_BACKUP}/copy`) !== null;
  if (hasCopy) {
    const hasBackup = directoryStats(project, INSTALL_BACKUP) !== null;
    assertIdentifiedPreviousBackup(project, hasBackup);
    // Retire the old receipt first, so it can never identify the incoming directory as the previous release.
    if (lstatSync(receipt, { throwIfNoEntry: false }))
      renameSync(receipt, join(pending, "previous.json"));
    if (hasBackup) renameSync(backup, join(pending, "previous"));
    renameSync(join(pending, "copy"), backup);
  } else {
    verifyPublishedBackup(project, record, receipt);
  }
  writeInstallerFile(
    project,
    INSTALL_BACKUP_RECORD,
    JSON.stringify(record) + "\n",
    { mode: 0o600 },
  );
  // Detach the finished transaction before cleanup. An interrupted cleanup cannot look like an unfinished publication.
  const cleanup = mkdtempSync(
    join(project, STATE_DIRECTORY, ".install-backup-"),
  );
  renameSync(pending, join(cleanup, "finished"));
  rmSync(cleanup, { recursive: true, force: true });
  return record;
}

/**
 * Preserve a version-changing install's original state until the next release.
 * The public installer holds the common managed-state claim from before this call through the first state write.
 * Recovery finishes any complete staged generation before it considers taking another snapshot.
 * @param project - selected project containing the install state and backup
 * @param fromVersion - release that owns the live records
 * @returns the saved copy and its restore path, or null when there are no records to copy
 */
export function backUpInstallState(
  project: string,
  fromVersion: string | null,
): InstallStateBackup | null {
  const source = installStateRelativeDirectory(project);
  if (directoryStats(project, PENDING_BACKUP)) {
    const recovered = publishPendingBackup(project);
    if (recovered.from === fromVersion)
      return {
        backup: INSTALL_BACKUP,
        source: recovered.source,
        isFromEarlierAttempt: true,
      };
  }
  const earlier = earlierAttemptBackup(project, fromVersion);
  if (earlier || !directoryStats(project, source)) return earlier;
  stageInstallBackup(project, { from: fromVersion, source });
  publishPendingBackup(project);
  return { backup: INSTALL_BACKUP, source, isFromEarlierAttempt: false };
}
