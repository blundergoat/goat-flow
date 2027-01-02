/**
 * Keep recovery state for repeated infrastructure failures only.
 * Launcher-managed infrastructure failures stay blocked at this layer.
 * On POSIX, use private temporary files for staged blobs and clean up copies left by terminated scans.
 */
import {
  spawn,
  spawnSync,
  type SpawnSyncOptionsWithBufferEncoding,
} from "node:child_process";
import { once } from "node:events";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  readStopStateMode,
  resolveStopReentryRootWithoutGit,
  setStopStatePaths,
  type PostTurnContext,
} from "./context.mjs";

// Windows has no uid, so ownership is not compared there; any other host without getuid rejects every existing state file.
const ownerId =
  process.getuid?.() ?? (process.platform === "win32" ? null : undefined);
// Dedicated private staging root inside OS temp storage; legacy top-level folders are never scanned.
const STAGED_COPY_ROOT_PREFIX = "goat-flow-post-turn-staged-v1";
const STAGED_COPY_ENTRY_PREFIX = "copy-";
const STAGED_COPY_OWNER_FILE = "owner.json";
const STAGED_COPY_BLOB_FILE = "blob";
const STAGED_COPY_SCHEMA = "goat-flow.staged-blob-copy.v1";
const STAGED_COPY_OWNER_MAX_BYTES = 512;
// A staged copy must be at least this old to be treated as left by a killed Stop, since a live scan normally finishes within its budget.
const STALE_STAGED_COPY_MS = 3_600_000;
const STATE_UNAVAILABLE_MESSAGE =
  "post-turn-safety: repeated-Stop state unavailable; keeping the turn blocked.\n";

/**
 * Require an owned regular record before reading or replacing replay state.
 *
 * @param path - live or temporary scanner state file
 * @param mayBeMissing - whether an absent file is safe for the pending operation
 * @returns true only for an owned regular file or an expressly allowed missing path
 */
function stopStateIsSafe(path: string, mayBeMissing = false): boolean {
  try {
    const state = lstatSync(path);
    return state.isFile() && (ownerId === null || state.uid === ownerId);
  } catch (error) {
    return mayBeMissing && (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * Clear only this session's regular owned record; unsafe state remains untouched.
 *
 * Mutates the filesystem only for the scoped recovery record.
 *
 * @param context - Stop identity whose recovery record may be removed
 * @param root - checkout that owns that record
 * @returns true when no state remains to clear or the scoped removal succeeds
 */
export function clearStopReentryState(
  context: PostTurnContext,
  root: string,
): boolean {
  if (!context.stopPayloadPresent) return true;
  const paths = setStopStatePaths(context, root);
  if (!stopStateIsSafe(paths.path, true)) return false;
  try {
    rmSync(paths.path, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * Hash the Bash here-string bytes, including its final newline, without retaining the failure text.
 *
 * @param identity - stable failure evidence before producing the saved digest
 * @returns the hexadecimal identity digest, or null when hashing cannot complete
 */
export function hashStopFailure(identity: string): string | null {
  try {
    return createHash("sha256").update(`${identity}\n`).digest("hex");
  } catch {
    return null;
  }
}

/**
 * Persist only session/failure hashes through exclusive creation and atomic replacement.
 *
 * Writes session and failure hashes to a temporary file before renaming it into place.
 *
 * @param context - validated Stop identity that scopes the replay record
 * @param root - checkout whose scratchpad owns the state
 * @param failure - digest of the failure the next replay must match
 * @returns true after replacing the scoped record, or false when safe persistence cannot be established
 */
export function writeStopReentryState(
  context: PostTurnContext,
  root: string,
  failure: string,
): boolean {
  const paths = setStopStatePaths(context, root);
  try {
    for (const directory of [join(root, ".goat-flow"), paths.directory]) {
      if (lstatSync(directory, { throwIfNoEntry: false })?.isSymbolicLink())
        return false;
    }
    mkdirSync(paths.directory, { recursive: true, mode: 0o700 });
    if (
      !stopStateIsSafe(paths.path, true) ||
      !stopStateIsSafe(paths.tempPath, true)
    )
      return false;
    rmSync(paths.tempPath, { force: true });
    writeFileSync(
      paths.tempPath,
      `v1 ${context.sessionFingerprint} ${failure}\n`,
      { flag: "wx", mode: 0o600 },
    );
    chmodSync(paths.tempPath, 0o600);
    renameSync(paths.tempPath, paths.path);
    return true;
  } catch {
    try {
      if (stopStateIsSafe(paths.tempPath)) rmSync(paths.tempPath);
    } catch {
      /* Failed cleanup leaves recovery unavailable. */
    }
    return false;
  }
}

/**
 * Require the exact saved session/failure and host-appropriate ownership before ending one replay.
 *
 * @param context - Stop identity to compare against the stored record
 * @param root - checkout that owns the replay state
 * @param failure - fresh digest that must agree with the stored one
 * @returns true only when the record is owned, readable and matches this session and failure
 */
export function stopReentryStateMatches(
  context: PostTurnContext,
  root: string,
  failure: string,
): boolean {
  const paths = setStopStatePaths(context, root);
  if (!stopStateIsSafe(paths.path)) return false;
  if (process.platform !== "win32" && readStopStateMode(paths.path) !== "600")
    return false;
  try {
    const descriptor = openSync(paths.path, "r");
    let record: string;
    try {
      // Written records are 133 bytes; a first line that does not end within 512 bytes never matches, so the caller blocks and rewrites it.
      const bytes = Buffer.alloc(512);
      record = bytes
        .subarray(0, readSync(descriptor, bytes, 0, bytes.length, 0))
        .toString("utf8");
    } finally {
      closeSync(descriptor);
    }
    const newline = record.indexOf("\n");
    if (newline < 0) return false;
    const fields = record
      .slice(0, newline)
      .replace(/^ +| +$/gu, "")
      .split(/ +/u);
    return (
      fields.length === 3 &&
      fields[0] === "v1" &&
      fields[1] === context.sessionFingerprint &&
      fields[2] === failure
    );
  } catch {
    return false;
  }
}

/**
 * Block fresh or changed infrastructure failures; only an exact active legacy replay may end incomplete.
 *
 * @param context - Stop state including whether recovery belongs to the scanner or launcher
 * @param root - root that owns any scanner recovery record
 * @param identity - unchanged failure evidence used to derive the recovery digest
 * @returns zero when the exact active replay can end incomplete, or two to keep the turn blocked
 */
export function finishInfrastructureFailure(
  context: PostTurnContext,
  root: string,
  identity: string,
): number {
  context.infrastructureFailure = true;
  if (context.environment.GOAT_FLOW_STOP_RECOVERY_OWNER === "launcher")
    return 2;
  if (!context.stopPayloadPresent || context.sessionFingerprint === "")
    return 2;
  const failure = hashStopFailure(identity);
  if (failure === null) {
    process.stderr.write(STATE_UNAVAILABLE_MESSAGE);
    return 2;
  }
  if (
    context.stopHookActive &&
    stopReentryStateMatches(context, root, failure)
  ) {
    context.boundedReentryEnded = true;
    clearStopReentryState(context, root);
    process.stderr.write(
      "post-turn-safety: ending repeated Stop after unchanged infrastructure failure; no clean scan was recorded.\n",
    );
    return 0;
  }
  if (!writeStopReentryState(context, root, failure))
    process.stderr.write(STATE_UNAVAILABLE_MESSAGE);
  return 2;
}

/**
 * An unavailable Git root may use exact-repeat state only under a verified managed installation.
 *
 * @param context - Stop state used to resolve recovery without a trusted Git root
 * @param identity - current repository-root failure evidence
 * @returns zero only when an eligible unchanged replay can end; otherwise two
 */
export function finishRepositoryRootFailure(
  context: PostTurnContext,
  identity: string,
): number {
  const root = resolveStopReentryRootWithoutGit(context);
  return root === null
    ? 2
    : finishInfrastructureFailure(context, root, identity);
}

/**
 * Explain Git's root refusal without exposing arbitrary child diagnostics or changing trust configuration.
 *
 * @param context - Stop state that will receive the safe user-facing detail
 * @param gitError - captured Git diagnostic used only to recognize a known trust refusal
 * @returns nothing after writing the generic or ownership-specific diagnostic
 */
export function reportRepositoryRootFailure(
  context: PostTurnContext,
  gitError: string,
): void {
  context.detail = "The selected Git repository root could not be opened";
  process.stderr.write(
    "post-turn-safety: scan incomplete (git repository root unavailable).\n",
  );
  if (gitError.includes("dubious ownership")) {
    context.detail =
      "Git refused this repository for dubious ownership; the user must add it to Git safe.directory before the scan can run";
    process.stderr.write(`post-turn-safety: ${context.detail}.\n`);
  }
}

/** Ownership metadata written exclusively inside each staged-copy allocation. */
interface StagedCopyOwnerMarker {
  schema: string;
  pid: number;
  createdAt: number;
  ownerUid: number;
}

/** Return the per-user private staging root path inside the active OS temp directory. */
function stagedCopyRootPath(uid: number): string {
  return join(tmpdir(), `${STAGED_COPY_ROOT_PREFIX}-${uid}`);
}

/** Return whether an already-inspected lstat entry is an owned non-symlink directory with private POSIX bits. */
function isSafeOwnedDirectory(
  stats: Stats | undefined,
  requirePrivateMode: boolean,
): stats is Stats {
  if (stats === undefined || !stats.isDirectory()) return false;
  if (stats.uid !== ownerId) return false;
  return !requirePrivateMode || (stats.mode & 0o077) === 0;
}

/** Return whether already-inspected stats belong to an owned, regular, non-hard-linked file. */
function isOwnedSingleLinkStats(stats: Stats | undefined): stats is Stats {
  if (stats === undefined || !stats.isFile() || stats.nlink > 1) return false;
  return stats.uid === ownerId;
}

/** Return lstat metadata only for a regular, non-hard-linked, non-symlink file owned by the current host user. */
function inspectOwnedSingleLinkFile(path: string): Stats | null {
  const stats = lstatSync(path, { throwIfNoEntry: false });
  return isOwnedSingleLinkStats(stats) ? stats : null;
}

/** Return whether inspected file stats describe a non-empty bounded owned metadata file. */
function isBoundedOwnerStats(stats: Stats | undefined): stats is Stats {
  return (
    isOwnedSingleLinkStats(stats) &&
    stats.size > 0 &&
    stats.size <= STAGED_COPY_OWNER_MAX_BYTES
  );
}

/**
 * Create or verify the private staging root inside OS temp storage before allocating a staged copy.
 *
 * Creates the staging root directory and updates its filesystem permissions to `0o700` when absent or broader.
 *
 * @param root - primary or fallback per-user staging directory
 * @throws {Error} when the staging root is redirected, belongs to another user or cannot be made private
 */
function ensurePrivateStagingRoot(root: string): void {
  const existing = lstatSync(root, { throwIfNoEntry: false });
  if (existing === undefined) {
    try {
      mkdirSync(root, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  const verified = lstatSync(root, { throwIfNoEntry: false });
  if (!isSafeOwnedDirectory(verified, false)) {
    throw new Error("Private staged copy root is unsafe or redirected.");
  }
  if ((verified.mode & 0o777) !== 0o700) {
    chmodSync(root, 0o700);
    const tightened = lstatSync(root, { throwIfNoEntry: false });
    if (!isSafeOwnedDirectory(tightened, true)) {
      throw new Error(
        "Private staged copy root permissions could not be secured.",
      );
    }
  }
}

/** Parse a JSON text payload only when it decodes to a plain object record. */
function parseJsonRecord(rawText: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null;
  }
  return parsed as Record<string, unknown>;
}

/** Return whether an unknown field is a positive integer process identifier. */
function isPositiveInteger(candidate: unknown): candidate is number {
  return (
    typeof candidate === "number" &&
    Number.isInteger(candidate) &&
    candidate > 0
  );
}

/** Validate a decoded ownership record against the exact v1 schema and active host owner. */
function parseOwnerMarker(rawText: string): StagedCopyOwnerMarker | null {
  if (typeof ownerId !== "number") return null;
  const record = parseJsonRecord(rawText);
  if (record === null) return null;
  if (
    Object.keys(record).sort().join(",") !== "createdAt,ownerUid,pid,schema"
  ) {
    return null;
  }
  const { schema, pid, createdAt, ownerUid } = record;
  if (
    schema !== STAGED_COPY_SCHEMA ||
    !isPositiveInteger(pid) ||
    typeof createdAt !== "number" ||
    !Number.isFinite(createdAt) ||
    createdAt <= 0 ||
    ownerUid !== ownerId
  ) {
    return null;
  }
  return { schema, pid, createdAt, ownerUid: ownerId };
}

/** Parse and validate bounded JSON ownership metadata from an owned single-link `owner.json` file. */
function readValidatedOwnerMarker(
  ownerPath: string,
): { marker: StagedCopyOwnerMarker; stats: Stats } | null {
  const pathStats = lstatSync(ownerPath, { throwIfNoEntry: false });
  if (!isBoundedOwnerStats(pathStats)) return null;
  const descriptor = openSync(ownerPath, "r");
  let openStats: Stats;
  let rawText: string;
  try {
    openStats = fstatSync(descriptor);
    if (!isBoundedOwnerStats(openStats)) return null;
    const buffer = Buffer.alloc(STAGED_COPY_OWNER_MAX_BYTES);
    const bytesRead = readSync(descriptor, buffer, 0, buffer.length, 0);
    rawText = buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    closeSync(descriptor);
  }
  const marker = parseOwnerMarker(rawText);
  return marker === null ? null : { marker, stats: openStats };
}

/** Return true only when the recorded owner PID is definitively no longer running (`ESRCH`). */
function isProcessConfirmedGone(pid: number): boolean {
  if (pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Verify that a staging folder holds only expected regular files (`owner.json` and optional `blob`). */
function hasOnlyExpectedStagedFiles(folder: string): {
  hasOwner: boolean;
  hasBlob: boolean;
} | null {
  const entries = readdirSync(folder, { withFileTypes: true });
  if (entries.length === 0 || entries.length > 2) return null;
  let hasOwner = false;
  let hasBlob = false;
  for (const entry of entries) {
    if (!entry.isFile()) return null;
    if (entry.name === STAGED_COPY_OWNER_FILE) hasOwner = true;
    else if (entry.name === STAGED_COPY_BLOB_FILE) hasBlob = true;
    else return null;
  }
  return hasOwner ? { hasOwner, hasBlob } : null;
}

/**
 * Determine whether one candidate inside the private staging root is a proven abandoned allocation.
 * Invariant: uncertain entries, unexpected files, live processes, and young copies always return false.
 */
function isProvenAbandonedStagedCopy(
  folder: string,
  staleAfterMs: number,
): boolean {
  const dirStats = lstatSync(folder, { throwIfNoEntry: false });
  if (!isSafeOwnedDirectory(dirStats, true)) return false;
  const layout = hasOnlyExpectedStagedFiles(folder);
  if (layout === null) return false;
  const owner = readValidatedOwnerMarker(join(folder, STAGED_COPY_OWNER_FILE));
  if (owner === null) return false;
  let blobMtimeMs = 0;
  if (layout.hasBlob) {
    const blobStats = inspectOwnedSingleLinkFile(
      join(folder, STAGED_COPY_BLOB_FILE),
    );
    if (blobStats === null) return false;
    blobMtimeMs = blobStats.mtimeMs;
  }
  if (!isProcessConfirmedGone(owner.marker.pid)) return false;
  const latestActivityMs = Math.max(
    owner.marker.createdAt,
    dirStats.mtimeMs,
    owner.stats.mtimeMs,
    blobMtimeMs,
  );
  return Date.now() - latestActivityMs > staleAfterMs;
}

/**
 * Delete proven abandoned staged copies inside the dedicated private staging root.
 * Legacy or unrelated top-level temp folders, unexpected files, and live processes are always preserved.
 * Side effects: unlinks verified abandoned staged copy files and removes their empty directories.
 *
 * @param stagingRoot - per-user root to inspect without creating it
 * @param maxSeconds - scan budget in seconds, used to bound stale age thresholds
 * @returns nothing after checking every candidate inside the private staging root
 */
function removeStaleStagedCopies(
  stagingRoot: string,
  maxSeconds: number,
): void {
  const staleAfterMs = Math.max(STALE_STAGED_COPY_MS, maxSeconds * 2000);
  let names: string[];
  try {
    const stats = lstatSync(stagingRoot, { throwIfNoEntry: false });
    if (!isSafeOwnedDirectory(stats, true)) return;
    names = readdirSync(stagingRoot);
  } catch {
    return;
  }
  // Check only owned allocation prefixes inside the private staging root; preserve uncertain entries.
  for (const name of names) {
    if (!name.startsWith(STAGED_COPY_ENTRY_PREFIX)) continue;
    const folder = join(stagingRoot, name);
    let abandoned = false;
    try {
      abandoned = isProvenAbandonedStagedCopy(folder, staleAfterMs);
    } catch {
      abandoned = false;
    }
    if (abandoned) removeOwnedStagedCopy(folder);
  }
}

/**
 * Unlink one expected owned single-link file inside a staged copy directory when present.
 * Side effects: removes the file on disk when it is verified regular and owned.
 */
function unlinkExpectedStagedFile(path: string): boolean {
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing === undefined) return true;
  if (!isOwnedSingleLinkStats(existing)) return false;
  unlinkSync(path);
  return true;
}

/**
 * Remove one owned staged-copy directory using bounded non-recursive cleanup (`unlinkSync` + `rmdirSync`).
 * Never uses recursive deletion; if unexpected contents or locks block removal, warns on stderr and keeps the original scan outcome.
 * Side effects: unlinks `blob` and `owner.json`, removes the empty allocation directory, or writes a stderr warning.
 *
 * @param directory - allocation directory inside the private staging root
 * @returns nothing; cleanup failures never throw
 */
function removeOwnedStagedCopy(directory: string): void {
  try {
    const dirStats = lstatSync(directory, { throwIfNoEntry: false });
    if (dirStats === undefined) return;
    if (
      isSafeOwnedDirectory(dirStats, true) &&
      unlinkExpectedStagedFile(join(directory, STAGED_COPY_BLOB_FILE)) &&
      unlinkExpectedStagedFile(join(directory, STAGED_COPY_OWNER_FILE))
    ) {
      rmdirSync(directory);
      return;
    }
  } catch (error) {
    // Another sweeper may have already removed the entire allocation.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      try {
        if (lstatSync(directory, { throwIfNoEntry: false }) === undefined)
          return;
      } catch {
        // If the directory cannot be inspected, report the cleanup failure.
      }
    }
  }
  // Example: antivirus briefly locks the file on Windows or unexpected contents appeared; keep the scan result and warn safely.
  process.stderr.write(
    `post-turn-safety: could not remove the temporary staged copy in ${directory}; inspect it and remove only staged-copy files (blob, owner.json) while preserving any unrelated files.\n`,
  );
}

/**
 * Sweep both private roots so an interrupted fallback is recoverable even after the primary root becomes usable.
 * Warn on fallback and create only one private allocation for this scan.
 *
 * @param maxSeconds - scan budget in seconds, used to age abandoned copies
 * @returns allocated private directory path and active host owner identity
 * @throws {Error} when host user identity is unavailable or neither the primary root nor temp fallback can be created
 */
function allocatePrivateStagedDirectory(maxSeconds: number): {
  directory: string;
  ownerUid: number;
} {
  // Windows scans a pipe. Without a POSIX owner, never open or sweep either staging root.
  if (typeof ownerId !== "number") {
    throw new Error("Host user identity is unavailable for staged copy root.");
  }
  const primary = stagedCopyRootPath(ownerId);
  const fallback = primary + "-fallback";
  removeStaleStagedCopies(primary, maxSeconds);
  removeStaleStagedCopies(fallback, maxSeconds);
  let directory: string;
  try {
    ensurePrivateStagingRoot(primary);
    directory = mkdtempSync(join(primary, STAGED_COPY_ENTRY_PREFIX));
  } catch {
    process.stderr.write(
      `post-turn-safety: private staged copy root ${primary} is unavailable or unsafe. Using a separate private staging root.\n`,
    );
    ensurePrivateStagingRoot(fallback);
    directory = mkdtempSync(join(fallback, STAGED_COPY_ENTRY_PREFIX));
  }
  chmodSync(directory, 0o700);
  return { directory, ownerUid: ownerId };
}

/**
 * Run a staged blob scan inside the dedicated private staging root with exclusive ownership metadata
 * and private file descriptors, removing the allocation via bounded cleanup afterward.
 *
 * Mutates the filesystem by sweeping proven abandoned copies, writing private `owner.json` and `blob` files,
 * and deleting them before returning.
 *
 * @param maxSeconds - scan budget in seconds, used to age abandoned copies left by terminated scans
 * @param scan - callback that copies and inspects the blob while the private descriptor is open
 * @returns the callback's scan result after closing and removing the private copy
 * @throws {Error} when the private staging root cannot be secured or the staged file cannot be opened, scanned, or closed
 */
export function withStagedCopy(
  maxSeconds: number,
  scan: (descriptor: number) => boolean | "timeout",
): boolean | "timeout" {
  const { directory, ownerUid } = allocatePrivateStagedDirectory(maxSeconds);
  try {
    const ownerPath = join(directory, STAGED_COPY_OWNER_FILE);
    const marker: StagedCopyOwnerMarker = {
      schema: STAGED_COPY_SCHEMA,
      pid: process.pid,
      createdAt: Date.now(),
      ownerUid,
    };
    writeFileSync(ownerPath, `${JSON.stringify(marker)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    chmodSync(ownerPath, 0o600);
    const blobPath = join(directory, STAGED_COPY_BLOB_FILE);
    const descriptor = openSync(blobPath, "wx+", 0o600);
    try {
      chmodSync(blobPath, 0o600);
      return scan(descriptor);
    } finally {
      closeSync(descriptor);
    }
  } finally {
    removeOwnedStagedCopy(directory);
  }
}

// Git would interpret a file named `:!a.md` as an instruction to exclude a.md.
// Force literal paths for scan subprocesses and clear the inherited glob and case-folding options that conflict with literal matching.
const LITERAL_PATHS = {
  GIT_LITERAL_PATHSPECS: "1",
  GIT_GLOB_PATHSPECS: "0",
  GIT_ICASE_PATHSPECS: "0",
};

/** Every Git query shares the start time of the Stop request, including earlier inventory work. */
interface ScanBudget {
  context: PostTurnContext;
  maxSeconds: number;
}

/**
 * Return whole milliseconds left for this scan. A subprocess needs at least one.
 * @returns time left, capped at the largest supported Node timer delay
 */
export function remainingScanMs({ context, maxSeconds }: ScanBudget): number {
  const elapsed = performance.now() - context.startedAt;
  return Math.min(2_147_483_647, Math.floor(maxSeconds * 1000 - elapsed));
}

/**
 * Run one synchronous Git query within the remaining scan budget.
 * Spawns Git only while a whole millisecond remains. Discard output that arrives after expiry.
 *
 * @param budget - original scan start and configured duration
 * @param args - Git arguments for the selected repository
 * @param options - output limit or file descriptors for this query
 * @returns null on timeout, otherwise the Git result including ordinary failures
 */
export function runScanGit(
  budget: ScanBudget,
  args: string[],
  options: SpawnSyncOptionsWithBufferEncoding,
) {
  const timeout = remainingScanMs(budget);
  // Node treats a zero timeout as unlimited. Do not start work we cannot finish.
  if (timeout <= 0) return null;
  const result = spawnSync("git", args, {
    ...options,
    env: { ...process.env, ...LITERAL_PATHS },
    timeout,
    windowsHide: true,
  });
  const { error } = result;
  if (error && "code" in error && error.code === "ETIMEDOUT") return null;
  if (remainingScanMs(budget) <= 0) return null;
  return result;
}

const BINARY_CHUNK_BYTES = 1_048_576;
type CheckBlock = (bytes: Buffer) => boolean;

/**
 * Read consecutive blocks from an open file without holding the entire asset in memory.
 *
 * @param descriptor - open working file or private POSIX copy, read from the start
 * @param check - inspects each block before the buffer is reused and returns false to stop
 * @returns byte count and NUL detection at EOF, or null when the checker stopped early
 */
export function readBinaryBlocks(descriptor: number, check: CheckBlock) {
  const buffer = Buffer.allocUnsafe(BINARY_CHUNK_BYTES);
  let total = 0;
  let hasNulByte = false;
  for (;;) {
    const count = readSync(descriptor, buffer, 0, buffer.length, total);
    if (count === 0) return { total, hasNulByte };
    const bytes = buffer.subarray(0, count);
    if (!check(bytes)) return null;
    hasNulByte ||= bytes.includes(0);
    total += count;
  }
}

/** Git can split a program header across pipe reads. Send complete blocks to the same checker that reads working files. */
async function readPipeBlocks(
  source: AsyncIterable<Buffer>,
  check: CheckBlock,
): Promise<boolean> {
  const block = Buffer.allocUnsafe(BINARY_CHUNK_BYTES);
  let used = 0;
  for await (const bytes of source) {
    let offset = 0;
    while (offset < bytes.length) {
      const count = bytes.copy(block, used, offset);
      offset += count;
      used += count;
      if (used === block.length) {
        if (!check(block)) return false;
        used = 0;
      }
    }
  }
  return used === 0 || check(block.subarray(0, used));
}

/**
 * Spawn Git with an anonymous pipe so Windows never writes staged bytes to a potentially shared temp folder.
 * Error behavior: a partial read, timeout or failed Git exit cannot establish coverage.
 */
async function readWindowsBlob(
  blob: string,
  timeout: number,
  check: CheckBlock,
): Promise<boolean> {
  const git = spawn("git", ["cat-file", "blob", blob], {
    stdio: ["ignore", "pipe", "ignore"],
    timeout,
    windowsHide: true,
  });
  // Listen before reading. A missing Git executable emits an error before the pipe closes.
  const completed = once(git, "close").then(
    ([code]) => code === 0,
    () => false,
  );
  try {
    if (!(await readPipeBlocks(git.stdout, check))) return false;
    return await completed;
  } finally {
    // If a scan stops before EOF, Git may still be waiting for a reader.
    if (git.exitCode === null && git.signalCode === null) git.kill();
  }
}

/**
 * Check one staged version without loading a large asset into memory.
 * Side effects: starts Git and writes a private temporary copy only on POSIX. Windows reads a pipe and leaves old staging directories alone.
 *
 * @param budget - time shared with the index and working file checks
 * @param blob - object ID Git reported for the staged path
 * @param check - inspects each consecutive block before its buffer is reused
 * @returns "timeout" on expiry, false on a failed or partial read, true after a complete check
 * @throws when the pipe breaks or the private file cannot be opened or read
 */
export async function readStagedBlob(
  budget: ScanBudget,
  blob: string,
  check: CheckBlock,
): Promise<boolean | "timeout"> {
  if (process.platform === "win32") {
    const timeout = remainingScanMs(budget);
    if (timeout <= 0) return "timeout";
    const complete = await readWindowsBlob(blob, timeout, check);
    return remainingScanMs(budget) <= 0 ? "timeout" : complete;
  }
  return withStagedCopy(budget.maxSeconds, (descriptor) => {
    // Private storage setup can use the last of the budget before Git starts.
    const copied = runScanGit(budget, ["cat-file", "blob", blob], {
      stdio: ["ignore", descriptor, "pipe"],
    });
    if (!copied) return "timeout";
    if (copied.error || copied.status !== 0) return false;
    const result = readBinaryBlocks(descriptor, check);
    return result !== null && result.total === fstatSync(descriptor).size;
  });
}

/** Keep the mode with the object ID so a submodule commit stays part of the index comparison. */
export type IndexStages = Map<number, { mode: string; id: string }>;

/**
 * Read Git's stage numbers the same way for the initial conflict list and subsequent checks.
 * Stage 0 is a resolved file. A conflict can have a base (1), our version (2) and their version (3).
 *
 * @param records - NUL-separated index entries already split at record boundaries
 * @param paths - receives each path's staged versions
 * @returns false if an entry is malformed or contradicts an earlier entry for that path
 */
export function collectIndexStages(
  records: string[],
  paths: Map<string, IndexStages>,
): boolean {
  for (const record of records) {
    if (record === "") continue;
    // Only the first tab separates metadata from the path. A filename can contain more tabs and newlines.
    const fields = record.match(/^([0-7]+) ([0-9a-f]+) ([0-3])\t(.+)$/su);
    if (!fields) return false;
    const mode = fields[1] as string;
    const id = fields[2] as string;
    const stage = Number(fields[3]);
    const path = fields[4] as string;
    const versions: IndexStages = paths.get(path) ?? new Map();
    if (
      versions.has(stage) ||
      versions.has(0) ||
      (stage === 0 && versions.size > 0)
    )
      return false;
    versions.set(stage, { mode, id });
    paths.set(path, versions);
  }
  return true;
}

/**
 * Read index stages so Stop can verify the same versions after scanning.
 *
 * Spawns an index query for each bounded path batch.
 *
 * @param budget - time shared with the working and staged content checks
 * @param pathBatches - Git-relative paths split to fit the host's command-line budget
 * @param maxBufferBytes - maximum bytes retained for each index lookup
 * @returns versions by path and stage, "timeout" on expiry, or null for a failed lookup or malformed entry
 */
export function readIndexStages(
  budget: ScanBudget,
  pathBatches: string[][],
  maxBufferBytes: number,
): Map<string, IndexStages> | null | "timeout" {
  const paths = new Map<string, IndexStages>();
  for (const chunk of pathBatches) {
    const result = runScanGit(
      budget,
      ["ls-files", "-s", "-z", "--", ...chunk],
      { maxBuffer: maxBufferBytes },
    );
    if (!result) return "timeout";
    if (result.error || result.status !== 0) return null;
    if (!collectIndexStages(result.stdout.toString("utf8").split("\0"), paths))
      return null;
  }
  return paths;
}
