/**
 * Preserve the scanner's evidence for ending an unchanged Stop replay.
 * Launcher-managed infrastructure failures stay blocked at this layer.
 * Use private temporary files when checking staged blobs, and clean up copies left by terminated scans.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  closeSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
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
// Temp-folder prefix for private staged copies, also used to find copies a killed Stop left behind.
const STAGED_COPY_PREFIX = "goat-flow-staged-blob-";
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

/** Block a new or changed binary-only coverage gap; the same session's active replay of unchanged bytes ends incomplete.
 *
 * The record stays after a release, so duplicate callbacks in the cycle also end; a fresh turn rewrites it and blocks again.
 * Side effects: writes the session record under `.goat-flow/scratchpad/` and prints the release or unavailable-state warning.
 *
 * @param context - Stop context; without a payload session nothing is recorded and the turn blocks
 * @param root - scanned repository root that owns the record
 * @param identity - builds the gap identity on demand; null means the bytes could not be identified, so the turn blocks
 * @returns 0 when the unchanged replay ends, otherwise 2 to keep the turn blocked
 */
export function finishCoverageGap(
  context: PostTurnContext,
  root: string,
  identity: () => string | null,
): number {
  if (!context.stopPayloadPresent || context.sessionFingerprint === "")
    return 2;
  const gapIdentity = identity();
  if (gapIdentity === null) {
    clearStopReentryState(context, root);
    context.detail = "Binary coverage-gap identity unavailable";
    process.stderr.write(
      "post-turn-safety: binary coverage-gap identity unavailable; keeping the turn blocked.\n",
    );
    return 2;
  }
  const failure = hashStopFailure(gapIdentity);
  if (failure === null) {
    process.stderr.write(STATE_UNAVAILABLE_MESSAGE);
    return 2;
  }
  if (
    context.stopHookActive &&
    stopReentryStateMatches(context, root, failure)
  ) {
    context.coverageGapReentryEnded = true;
    process.stderr.write(
      "post-turn-safety: ending repeated Stop after unchanged coverage gap; no clean scan was recorded.\n",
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

/**
 * Delete private staged copies that an earlier Stop left behind when it was killed mid-scan, for example by a provider timeout.
 *
 * A copy counts as stale only when it is at least an hour old and older than twice this session's scan budget.
 * A parallel session's live copy is therefore left alone unless that session runs with a far longer budget.
 *
 * Mutates the filesystem by removing only expired staging directories.
 *
 * @param maxSeconds - scan budget in seconds, used to distinguish live copies
 * @returns nothing after checking every candidate
 * @throws when the temp directory or a candidate cannot be inspected
 */
function removeStaleStagedCopies(maxSeconds: number): void {
  const staleAfterMs = Math.max(STALE_STAGED_COPY_MS, maxSeconds * 2000);
  // Every leftover copy folder in the temp directory is checked; other files are ignored.
  for (const name of readdirSync(tmpdir())) {
    // Only folders this hook created are candidates.
    if (!name.startsWith(STAGED_COPY_PREFIX)) continue;
    const folder = join(tmpdir(), name);
    const stats = lstatSync(folder, { throwIfNoEntry: false });
    // A folder already removed by another Stop, or still young enough to be a live scan, is left alone.
    if (stats?.isDirectory() && Date.now() - stats.mtimeMs > staleAfterMs)
      removeStagedCopy(folder);
  }
}

/**
 * Delete one private staged-copy folder, whether just scanned or left by an earlier Stop; if that fails, warn the user on stderr where it was left.
 * Writes the remaining path to stderr when filesystem cleanup fails.
 *
 * @param directory - temp folder made for one staged blob; never empty
 * @returns nothing; failed removal is reported on stderr
 */
function removeStagedCopy(directory: string): void {
  try {
    rmSync(directory, { recursive: true, force: true });
  } catch {
    // Example: antivirus briefly locks the file on Windows; the scan result stands, but the user is told where the copy remains.
    process.stderr.write(
      `post-turn-safety: could not remove the temporary staged copy in ${directory}; delete it manually.\n`,
    );
  }
}

/**
 * Run a staged blob scan with a private temporary descriptor and remove it afterward.
 *
 * @param maxSeconds - scan budget in seconds, used to age copies left by killed runs
 * @param scan - callback that copies and inspects the blob while the descriptor is open
 * @returns whether the callback finished checking the staged blob
 * @throws when temp storage cannot be inspected, opened, scanned, or closed
 */
export function withStagedCopy(
  maxSeconds: number,
  scan: (descriptor: number) => boolean,
): boolean {
  removeStaleStagedCopies(maxSeconds);
  const directory = mkdtempSync(join(tmpdir(), STAGED_COPY_PREFIX));
  try {
    const descriptor = openSync(join(directory, "blob"), "w+", 0o600);
    try {
      return scan(descriptor);
    } finally {
      closeSync(descriptor);
    }
  } finally {
    removeStagedCopy(directory);
  }
}

/**
 * Set the process deadline for copying one staged blob under the remaining scan budget.
 *
 * @param context - Stop request whose start time already includes earlier scan work
 * @param maxSeconds - configured budget for the whole scan
 * @returns remaining milliseconds, floored at one so the subprocess still has a deadline
 */
export function stagedCopyTimeoutMs(
  context: PostTurnContext,
  maxSeconds: number,
): number {
  const elapsedMs = performance.now() - context.startedAt;
  return Math.max(1, Math.floor(maxSeconds * 1000 - elapsedMs));
}

/**
 * Map each gap path to its staged blob id, one Git call per batch; null means the index was unreadable or a path is unmerged.
 *
 * Spawns an index query for each bounded path batch.
 *
 * @param pathBatches - Git-relative paths split to fit the host's command-line budget
 * @param maxBufferBytes - maximum bytes retained for each index lookup
 * @returns staged blob IDs by path, or null if a lookup fails or an index entry is unmerged
 */
export function stagedBlobIds(
  pathBatches: string[][],
  maxBufferBytes: number,
): Map<string, string> | null {
  const blobs = new Map<string, string>();
  for (const chunk of pathBatches) {
    const result = spawnSync(
      "git",
      ["--literal-pathspecs", "ls-files", "-s", "-z", "--", ...chunk],
      { maxBuffer: maxBufferBytes, windowsHide: true },
    );
    if (result.error || result.status !== 0) return null;
    for (const record of result.stdout.toString("utf8").split("\0")) {
      if (record === "") continue;
      // Example record: "100644 <blob> 0\tmodels/a.glb"; a conflict stage leaves the staged bytes ambiguous.
      const fields = record.match(/^[0-7]+ ([0-9a-f]+) ([0-3])\t(.*)$/su);
      if (fields === null || fields[2] !== "0") return null;
      blobs.set(fields[3] as string, fields[1] as string);
    }
  }
  return blobs;
}
