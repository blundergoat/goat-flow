/**
 * Queue successful Antigravity edits for a Gruff scan before the model runs again.
 *
 * A conversation collects its own paths and warnings, even if another conversation cleans up the queue.
 * Recover interrupted batches so an edit can still be checked or reported as missed.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import {
  namedEdits,
  isEdit,
  isTypeScriptModule,
  supported,
  type EditRequest,
} from "./scope.mjs";

const expiryMs = 10 * 60_000;
const claimLeaseMs = 2 * 60_000;
const expiredNoticeRetentionMs = 24 * 60 * 60_000;
const maxMarkerBytes = 16_384;
const maxExpiredNoticeCount = 1000;
const maxNoticeFilesPerOwner = 20;
const pendingMarker = /^([a-f0-9]{64})-[a-f0-9-]{36}\.json$/u;
const activeClaim = /^([a-f0-9]{64})-([0-9]+)-([a-f0-9-]{36})\.claim\.json$/u;
const claimingMarker =
  /^([a-f0-9]{64})-([0-9]+)(?:-([0-9]{10,16}))?-[a-f0-9-]{36}(?:\.notice)?(?:\.([a-f0-9-]{36}))?\.claiming$/u;
const expiredNotice = /^([a-f0-9]{64})(?:-([a-f0-9-]{36}))?\.expired\.json$/u;
const stagingTemp = /^[a-f0-9-]{36}\.tmp$/u;

type TimedPathEntry = {
  path: string;
  createdAt: number;
};

// Edits retired in one sweep share a timestamp. Keep distinct sweeps separate across crashes and compaction.
type ExpiryGroup = [updatedAt: number, count: number];
type ExpiryOffset = [elapsedMs: number, count: number];

type ClaimRecord = {
  v: 1;
  pid: number;
  createdAt: number;
  paths: string[];
  entries?: TimedPathEntry[];
  missedEdits: number;
  expiredEdits: number;
  expiredNoticeUpdatedAt?: number;
  expiryOffsets?: ExpiryOffset[];
};

type ExpiredNoticeRecord = {
  v: 1;
  count: number;
  updatedAt: number;
  expiryOffsets?: ExpiryOffset[];
};

type BatchCollection = {
  pathTimes: Map<string, number>;
  missedEdits: number;
  expiries: ExpiryGroup[];
  claimedFiles: string[];
};

type SweepContext = {
  directory: string;
  myHash: string;
  batchId: string;
  now: number;
  batch: BatchCollection;
};

type AbandonedClaimEntry = {
  filePath: string;
  mtimeMs: number;
  leaseStartMs: number;
  ownerHash: string;
  ownerPid: number;
  isClaimJson: boolean;
};

type PartitionedClaim = {
  freshEntries: TimedPathEntry[];
  expiredPathCount: number;
  expiries: ExpiryGroup[];
};

type PublishedClaim = {
  paths: string[];
  missedEdits: number;
  expiredEdits: number;
  claimPath: string;
};

/**
 * Writes missing queue directories in the selected checkout when Antigravity saves or collects edits.
 *
 * @param root - checkout whose portable queue records successful edits
 * @returns the physical local queue path
 * @throws when the root cannot be resolved or a queue component cannot be created or is not a directory
 */
function queueDirectory(root: string): string {
  let path = realpathSync(root);
  // Create one level at a time so a redirected parent cannot send edit records outside this checkout.
  for (const part of [".goat-flow", "state", "gruff-antigravity"]) {
    path = join(path, part);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const entry = lstatSync(path);
    // A link in place of a queue folder makes this checkout unsafe for saving edits.
    if (!entry.isDirectory()) throw new Error("Invalid Gruff queue directory");
  }
  return path;
}

/** Identify files the queue can safely claim or remove. A null result leaves the entry untouched. */
function singleRegularFile(path: string): Stats | null {
  const info = lstatSync(path, { throwIfNoEntry: false });
  // Leave missing, linked or shared files out of the scan and its cleanup.
  if (!info?.isFile() || info.nlink !== 1) return null;
  return info;
}

/**
 * Remove a private queue file after its edits have been accounted for, even if another worker finished cleanup first.
 *
 * @param path - queue file to remove
 * @throws when unlinking fails for a reason other than `ENOENT`
 */
function safeUnlink(path: string): void {
  try {
    // Another tool may have replaced the queue entry with a link since the scan began.
    if (!singleRegularFile(path)) return;
    unlinkSync(path);
  } catch (error) {
    // Two invocations can finish cleanup together. Only a missing file means the other worker already did the job.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

/** Check whether a worker can still be scanning its claimed edits on this host. */
function isProcessAlive(pid: number): boolean {
  // A damaged process ID cannot reserve edits for a worker.
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // A worker that exited frees the claim. A permission denial can still mean another session is scanning.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Treat a claim as live only while its owner process is alive and within the active lease ceiling. */
function isLiveLease(
  leaseStartMs: number,
  now: number,
  ownerPid: number,
): boolean {
  return now - leaseStartMs <= claimLeaseMs && isProcessAlive(ownerPid);
}

/**
 * Writes a private `0o600` file in `directory` and renames it to `targetName` so other scans see only complete edits and warnings.
 *
 * @param directory - resolved queue directory
 * @param targetName - destination filename inside `directory`
 * @param content - serialized UTF-8 payload
 * @returns the published destination path
 * @throws when staging creation or atomic rename fails
 */
function writeAtomicFile(
  directory: string,
  targetName: string,
  content: string,
): string {
  const stagingPath = join(directory, randomUUID() + ".tmp");
  const targetPath = join(directory, targetName);
  writeFileSync(stagingPath, content, { mode: 0o600, flag: "wx" });
  try {
    renameSync(stagingPath, targetPath);
  } catch (error) {
    // If the queue becomes read-only before publication, try to discard the unfinished record.
    try {
      safeUnlink(stagingPath);
    } catch {
      // A read-only queue can block cleanup too. Keep the publication error and let a later sweep clear the leftover file.
    }
    throw error;
  }
  return targetPath;
}

/**
 * Retire any remaining inputs while their validated publication is still visible.
 * A sibling can publish after the sweep's initial listing. Never move a live worker's evidence.
 */
function canMovePublication(context: SweepContext, name: string): boolean {
  const match = expiredNotice.exec(name) ?? activeClaim.exec(name);
  const id = match?.at(-1);
  if (!match?.[1] || !id) return true;
  const validated = new Set<string>();
  for (const input of readdirSync(context.directory)) {
    if (
      !input.startsWith(match[1] + "-") ||
      !input.endsWith("." + id + ".claiming")
    )
      continue;
    if (removePublishedInput(context, input, validated) === "leased")
      return false;
  }
  return true;
}

/**
 * Claim an edit by renaming its file. The worker's lease starts now so an older edit cannot make an active scan look abandoned.
 *
 * @param context - sweep whose own inputs share a publication ID
 * @param filePath - existing queue file to take ownership of
 * @param ownerHash - SHA-256 conversation hash preserved in the claimed filename
 * @param publicationId - shared identifier when combining two inputs into one sibling notice
 * @returns the renamed `.claiming` path, or null if another invocation claimed it first
 * @throws when rename fails for a reason other than `ENOENT`
 */
function claimFile(
  context: SweepContext,
  filePath: string,
  ownerHash: string,
  publicationId: string = ownerHash === context.myHash
    ? context.batchId
    : randomUUID(),
): string | null {
  const name = basename(filePath);
  if (!canMovePublication(context, name)) return null;
  // Preserve the input kind in the first atomic rename, even if the worker dies before reading it.
  const marker =
    expiredNotice.test(name) || name.includes(".notice.") ? ".notice" : "";
  const claimedPath = join(
    context.directory,
    `${ownerHash}-${process.pid}-${Date.now()}-${randomUUID()}${marker}.${publicationId}.claiming`,
  );
  try {
    renameSync(filePath, claimedPath);
    return claimedPath;
  } catch (error) {
    // Another invocation may have taken the edit since the scan started. A missing input leaves this worker nothing to report.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Read a queue record for recovery. An unreadable or oversized record supplies no usable data. */
function readBoundedJson(filePath: string): unknown {
  try {
    const info = singleRegularFile(filePath);
    // An oversized or shared marker cannot supply trusted paths for feedback.
    if (!info || info.size > maxMarkerBytes) return undefined;
    return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch {
    // An interrupted write can leave broken JSON. Let the caller decide how to account for missing coverage.
    return undefined;
  }
}

/** Recognize a list of valid paths. An empty list records an edit whose paths were unavailable. */
function isNonEmptyStringArray(parsed: unknown): parsed is string[] {
  return (
    Array.isArray(parsed) &&
    parsed.every((item) => typeof item === "string" && item.length > 0)
  );
}

/** Reject invalid process IDs and edit counts before they can affect recovery. */
function isBoundedInteger(field: unknown, minimum: number): field is number {
  return (
    typeof field === "number" && Number.isInteger(field) && field >= minimum
  );
}

/** Return the named fields of a saved claim or warning, or null if the record has the wrong shape. */
function asRecordObject(parsed: unknown): Record<string, unknown> | null {
  // Only named fields can establish which edits or warnings to recover.
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return null;
  return parsed as Record<string, unknown>;
}

/** Check per-file edit times for recovery. Missing times allow older claims, while null rejects a damaged batch. */
function parseTimedEntries(
  raw: unknown,
  paths: readonly string[],
): TimedPathEntry[] | undefined | null {
  // Older claims without per-file times use one creation time for the whole batch.
  if (raw === undefined) return undefined;
  // A missing timestamp could make the wrong edit expire, so reject the claim.
  if (!Array.isArray(raw) || raw.length !== paths.length) return null;
  const entries: TimedPathEntry[] = [];
  // Match the saved time to the same path the scan will use.
  for (const rawEntry of raw) {
    const entry = asRecordObject(rawEntry);
    // An out-of-order path or unusable time makes the edit history unreliable.
    if (
      !entry ||
      typeof entry.path !== "string" ||
      entry.path !== paths[entries.length] ||
      typeof entry.createdAt !== "number" ||
      !Number.isFinite(entry.createdAt)
    )
      return null;
    entries.push({ path: entry.path, createdAt: entry.createdAt });
  }
  return entries;
}

/** Read the time used to retire a warning. Missing times allow a fallback, while null rejects the claim. */
function parseOptionalFiniteNumber(raw: unknown): number | undefined | null {
  // Without a separate notice time, recovery uses the claim's original age.
  if (raw === undefined) return undefined;
  // An invalid time cannot safely extend a warning's lifetime.
  if (typeof raw !== "number" || !Number.isFinite(raw)) return null;
  return raw;
}

/** Confirm the required numeric and path-array fields on a decoded claim record. */
function hasValidClaimCoreFields(candidate: Record<string, unknown>): boolean {
  return (
    isBoundedInteger(candidate.pid, 1) &&
    typeof candidate.createdAt === "number" &&
    Number.isFinite(candidate.createdAt) &&
    isNonEmptyStringArray(candidate.paths) &&
    isBoundedInteger(candidate.missedEdits, 0) &&
    isBoundedInteger(candidate.expiredEdits, 0)
  );
}

/** Check when groups of edits should drop out of a warning. Missing offsets mean one group, while null signals damaged data. */
function parseExpiryOffsets(
  raw: unknown,
  count: number,
): ExpiryOffset[] | undefined | null {
  // A notice without offsets ages as a single group.
  if (raw === undefined) return undefined;
  // Reject an unreadable schedule instead of renewing an old warning.
  if (!Array.isArray(raw)) return null;
  const groups: ExpiryOffset[] = [];
  // Each group identifies edits that must age out of the warning together.
  for (const pair of raw) {
    // A time before the first warning or a count below one would distort the missed-edit total.
    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      !Number.isFinite(pair[0]) ||
      pair[0] < 0 ||
      !isBoundedInteger(pair[1], 1)
    )
      return null;
    groups.push([pair[0], pair[1]]);
  }
  // A damaged breakdown must not replace the total shown to the conversation.
  return expiryCount(groups) === count ? groups : null;
}

/** Total number of missed edits represented by the retained groups. */
function expiryCount(groups: ExpiryGroup[]): number {
  return groups.reduce((sum, [, count]) => sum + count, 0);
}

/** Validate a persisted active batch claim record so damaged disk records fall back to explicit incomplete coverage. */
function parseClaimRecord(parsed: unknown): ClaimRecord | null {
  const candidate = asRecordObject(parsed);
  // An unknown format or invalid owner leaves no trustworthy batch to replay.
  if (!candidate || candidate.v !== 1 || !hasValidClaimCoreFields(candidate))
    return null;
  const paths = candidate.paths as string[];
  const entries = parseTimedEntries(candidate.entries, paths);
  const expiredNoticeUpdatedAt = parseOptionalFiniteNumber(
    candidate.expiredNoticeUpdatedAt,
  );
  const expiryOffsets = parseExpiryOffsets(
    candidate.expiryOffsets,
    candidate.expiredEdits as number,
  );
  // Missing optional fields allow older claims to load, but malformed ones make recovery unreliable.
  if (
    entries === null ||
    expiredNoticeUpdatedAt === null ||
    expiryOffsets === null
  )
    return null;
  return {
    v: 1,
    pid: candidate.pid as number,
    createdAt: candidate.createdAt as number,
    paths,
    // Older claims can omit per-file times. Recovery then uses the batch time for each edit.
    ...(entries !== undefined ? { entries } : {}),
    missedEdits: candidate.missedEdits as number,
    expiredEdits: candidate.expiredEdits as number,
    ...(expiryOffsets ? { expiryOffsets } : {}),
    // A claim without its own warning timestamp inherits the batch time when recovery checks for expiry.
    ...(expiredNoticeUpdatedAt !== undefined ? { expiredNoticeUpdatedAt } : {}),
  };
}

/** Read a saved warning for its owner. A null result means the count or its age cannot be trusted. */
function parseExpiredNotice(parsed: unknown): ExpiredNoticeRecord | null {
  const candidate = asRecordObject(parsed);
  // An unrecognized notice cannot supply a missed-edit count.
  if (!candidate || candidate.v !== 1) return null;
  // Recovery needs a positive count and a time it can check against the retention limit.
  if (
    !isBoundedInteger(candidate.count, 1) ||
    typeof candidate.updatedAt !== "number" ||
    !Number.isFinite(candidate.updatedAt)
  )
    return null;
  const count = Math.min(maxExpiredNoticeCount, candidate.count);
  const expiryOffsets = parseExpiryOffsets(candidate.expiryOffsets, count);
  // Discard inconsistent counts so the warning cannot double-count missed edits.
  if (expiryOffsets === null) return null;
  return {
    v: 1,
    count,
    ...(expiryOffsets ? { expiryOffsets } : {}),
    updatedAt: candidate.updatedAt,
  };
}

/** Add one path with its edit timestamp to the current batch, retaining the newest timestamp if edited again. */
function addBatchPath(
  batch: BatchCollection,
  path: string,
  createdAt: number,
): void {
  const existing = batch.pathTimes.get(path);
  // A second edit to the same file restarts its window for scanning.
  batch.pathTimes.set(
    path,
    existing === undefined ? createdAt : Math.max(existing, createdAt),
  );
}

/** Read legacy single-time records and prune each group against its own publication time. */
function liveExpiries(record: ExpiredNoticeRecord, now: number): ExpiryGroup[] {
  // A single timestamp on an older notice applies to every edit it reports.
  const offsets: ExpiryOffset[] = record.expiryOffsets ?? [[0, record.count]];
  return offsets
    .map<ExpiryGroup>(([offset, count]) => [record.updatedAt + offset, count])
    .filter(
      ([time, count]) => count > 0 && now - time <= expiredNoticeRetentionMs,
    );
}

/**
 * Keep warning times within the 16 KiB record limit when recovering several notices at once.
 * Date each merged pair at its earlier time so no edit stays in the warning beyond 24 hours.
 */
function boundedOffsets(groups: ExpiryGroup[], oldest: number): ExpiryOffset[] {
  let offsets = groups.map<ExpiryOffset>(([time, count]) => [
    time - oldest,
    count,
  ]);
  // Leave room for the rest of the claim so a long backlog remains recoverable.
  while (Buffer.byteLength(JSON.stringify(offsets)) > maxMarkerBytes - 512) {
    const pairs: ExpiryOffset[] = [];
    // Combine neighboring groups from newest to oldest to preserve the total.
    for (const [i, [time, count]] of offsets.entries()) {
      // The previous pair already includes this group of missed edits.
      if (i % 2 !== 0) continue;
      const earlier = offsets[i + 1];
      // An unpaired oldest group keeps its own time and count.
      pairs.push([earlier?.[0] ?? time, count + (earlier?.[1] ?? 0)]);
    }
    offsets = pairs;
  }
  return offsets;
}

/**
 * Build a warning record with a stable newest-first sort order so the most recent missed edits survive the count limit.
 * The oldest retained time anchors every offset, even if a later scan recovers the warning after an interruption.
 */
function expiryRecord(
  groups: ExpiryGroup[],
  limit = maxExpiredNoticeCount,
): ExpiredNoticeRecord {
  const counts = new Map<number, number>();
  // Edits retired together can share a single place in the warning history.
  for (const [time, count] of groups)
    counts.set(time, (counts.get(time) ?? 0) + count);
  const expiries: ExpiryGroup[] = [];
  let total = 0;
  // Give recent misses priority when the conversation has more warnings than one notice can hold.
  for (const [time, count] of [...counts].sort(([a], [b]) => b - a)) {
    // Older edits beyond the limit drop out of this notice.
    if (total >= limit) break;
    const kept = Math.min(limit - total, count);
    expiries.push([time, kept]);
    total += kept;
  }
  // An empty history has no warning time to save in the claim.
  const updatedAt = expiries.at(-1)?.[0] ?? 0;
  // Only warnings with different ages need a schedule for individual expiry.
  if (expiries.length > 1)
    return {
      v: 1,
      count: total,
      updatedAt,
      expiryOffsets: boundedOffsets(expiries, updatedAt),
    };
  return { v: 1, count: total, updatedAt };
}

/**
 * Count a damaged notice as one missed check. Renames preserve its original modification time
 * across retries, so leave its bytes untouched until publication succeeds.
 *
 * Side effects: restores the original file on disk if the claimed notice has no readable age.
 *
 * @throws when the notice lacks a usable modification time or restoration fails
 */
function readClaimedNotice(
  original: string,
  claimed: string,
): ExpiredNoticeRecord {
  const parsed = parseExpiredNotice(readBoundedJson(claimed));
  if (parsed) return parsed;
  try {
    const info = singleRegularFile(claimed);
    if (!info || !Number.isFinite(info.mtimeMs))
      throw new Error("Cannot determine the age of a Gruff expiry notice");
    return {
      v: 1,
      count: 1,
      updatedAt: Math.floor(info.mtimeMs),
    };
  } catch (error) {
    renameSync(claimed, original);
    throw error;
  }
}

/**
 * Count slots already held by this owner's notices or live publishers.
 * A merge temporarily moves a notice out of the directory listing. Its two
 * inputs reserve a single slot until the replacement appears under their ID.
 */
function noticeSlots(context: SweepContext, ownerHash: string, id: string) {
  const names: string[] = [];
  const occupied = new Set<string>();
  for (const name of readdirSync(context.directory)) {
    if (!name.startsWith(ownerHash)) continue;
    const notice = expiredNotice.exec(name);
    if (notice) {
      names.push(name);
      occupied.add(notice[2] ?? name);
      continue;
    }
    const input = claimingMarker.exec(name);
    if (
      input?.[4] &&
      input[4] !== id &&
      input[3] &&
      isLiveLease(Number(input[3]), context.now, Number(input[2]))
    )
      occupied.add(input[4]);
  }
  return { names, full: occupied.size >= maxNoticeFilesPerOwner };
}

/**
 * Write a missed-edit warning for another conversation. A replacement and its inputs share an ID so recovery can count the edits once.
 *
 * @throws When the publication ID is missing or the queue cannot be read, written or cleaned up.
 */
function recordExpiredNotice(
  context: SweepContext,
  ownerHash: string,
  claimedPath: string,
  groups: ExpiryGroup[],
): void {
  const { directory, now } = context;
  // An expired warning with no surviving edits can be removed without notifying its owner.
  if (groups.length === 0) {
    safeUnlink(claimedPath);
    return;
  }
  const id = claimingMarker.exec(basename(claimedPath))?.[4];
  // Recovery needs the same ID on the input and its replacement to avoid repeating a warning.
  if (!id) throw new Error("Missing expiry publication ID");
  const { names, full } = noticeSlots(context, ownerHash, id);
  let replaced: string | null = null;
  // When the owner's notice slots are full, try to merge one old notice into the new one.
  if (full) {
    // Look among this conversation's notices for one we can safely replace.
    for (const name of names) {
      const path = join(directory, name);
      // Leave links and shared files untouched during the merge.
      if (!singleRegularFile(path)) continue;
      replaced = claimFile(context, path, ownerHash, id);
      // A concurrent scan took this notice. Try another slot.
      if (!replaced) continue;
      const prior = readClaimedNotice(path, replaced);
      groups.push(...liveExpiries(prior, now));
      break;
    }
    // All slots may be leased. The input stays recoverable after this worker exits.
    if (!replaced) return;
  }
  writeAtomicFile(
    directory,
    ownerHash + "-" + id + ".expired.json",
    JSON.stringify(expiryRecord(groups)),
  );
  // Retire the old notice only after its replacement is available to the owner.
  if (replaced) safeUnlink(replaced);
  safeUnlink(claimedPath);
}

/** Separate paths still eligible for a scan from those due for a warning. Retain earlier warnings for up to 24 hours. */
function partitionClaimEntries(
  record: ClaimRecord,
  now: number,
): PartitionedClaim {
  // Older claims give every path the age of the batch.
  const timedEntries =
    record.entries ??
    record.paths.map((path) => ({ path, createdAt: record.createdAt }));
  const freshEntries: TimedPathEntry[] = [];
  let expiredPathCount = 0;
  // An interrupted scan may contain both recent edits and files too old to check.
  for (const entry of timedEntries) {
    // An edit older than ten minutes counts toward the warning instead of the next scan.
    if (now - entry.createdAt > expiryMs) expiredPathCount += 1;
    else freshEntries.push(entry);
  }
  // Without a separate warning time, the claim's age limits how long the warning survives.
  const expiries = liveExpiries(
    {
      v: 1,
      count: record.expiredEdits,
      updatedAt: record.expiredNoticeUpdatedAt ?? record.createdAt,
      ...(record.expiryOffsets ? { expiryOffsets: record.expiryOffsets } : {}),
    },
    now,
  );
  return { freshEntries, expiredPathCount, expiries };
}

/** Merge a recovered batch claim, expiring only individual paths past 10 minutes and notices past 24 hours. */
function mergeClaimRecord(
  batch: BatchCollection,
  record: ClaimRecord,
  now: number,
): void {
  const isEmpty =
    record.paths.length === 0 &&
    record.missedEdits === 0 &&
    record.expiredEdits === 0;
  // An empty claim indicates a gap in coverage, even though it names no file to check.
  if (isEmpty) {
    batch.missedEdits += 1;
    return;
  }
  const part = partitionClaimEntries(record, now);
  // Keep the original edit times when returning files to the scan after an interruption.
  for (const entry of part.freshEntries)
    addBatchPath(batch, entry.path, entry.createdAt);
  batch.missedEdits += record.missedEdits;
  batch.expiries.push(...part.expiries);
  // Report newly expired files together without refreshing older warnings.
  if (part.expiredPathCount > 0)
    batch.expiries.push([now, part.expiredPathCount]);
}

/** Preserve the legacy total and timestamp alongside any groups needed to recover individual lifetimes. */
function claimExpiryFields(groups: ExpiryGroup[]) {
  const record = expiryRecord(groups, Number.MAX_SAFE_INTEGER);
  return {
    expiredEdits: record.count,
    ...(record.count > 0 ? { expiredNoticeUpdatedAt: record.updatedAt } : {}),
    ...(record.expiryOffsets ? { expiryOffsets: record.expiryOffsets } : {}),
  };
}

/** Serialize one bounded claim record, spilling trailing paths into `missedEdits` if needed to stay under 16 KiB. */
function serializeBoundedClaim(
  pid: number,
  entries: readonly TimedPathEntry[],
  missedEdits: number,
  expiries: ExpiryGroup[],
  now: number,
): { serialized: string; keptPaths: string[]; boundedMissed: number } {
  const notices = claimExpiryFields(expiries);
  // Stop before serializing a prefix whose raw paths alone exceed the budget.
  let high = 0;
  let bytes = 0;
  // Each path appears twice in a claim, once by itself and once alongside its edit time.
  for (const entry of entries) {
    bytes += 2 * Buffer.byteLength(entry.path);
    // Even before adding timestamps, these paths would exceed the limit for a recoverable scan.
    if (bytes > maxMarkerBytes) break;
    high += 1;
  }
  let low = 0;
  let result = {
    serialized: "",
    keptPaths: [] as string[],
    boundedMissed: missedEdits,
  };
  // Try the whole batch when possible, then narrow the search to the longest list that fits.
  while (low <= high) {
    const count =
      low === 0 && high === entries.length
        ? high
        : Math.floor((low + high) / 2);
    const kept = entries.slice(0, count);
    // With no paths to date the claim, preserve the oldest retained warning time when available.
    const createdAt =
      count === 0
        ? (notices.expiredNoticeUpdatedAt ?? now)
        : Math.min(...kept.map((entry) => entry.createdAt));
    const payload: ClaimRecord = {
      v: 1,
      pid,
      createdAt,
      paths: kept.map((entry) => entry.path),
      entries: kept,
      missedEdits: missedEdits + entries.length - count,
      ...notices,
    };
    const serialized = JSON.stringify(payload);
    // Try fewer files and count the omitted ones as missed edits in the next attempt.
    if (Buffer.byteLength(serialized) > maxMarkerBytes) {
      high = count - 1;
    } else {
      result = {
        serialized,
        keptPaths: payload.paths,
        boundedMissed: payload.missedEdits,
      };
      low = count + 1;
    }
  }
  return result;
}

/**
 * Count a missed edit here or write a warning for the conversation that owns it.
 */
function retireExpiredEntry(
  context: SweepContext,
  claimedPath: string,
  ownerHash: string,
): void {
  // The current conversation can receive the warning in this scan. Other conversations need a saved notice.
  if (ownerHash === context.myHash) {
    context.batch.claimedFiles.push(claimedPath);
    context.batch.expiries.push([context.now, 1]);
    return;
  }
  recordExpiredNotice(context, ownerHash, claimedPath, [[context.now, 1]]);
}

/**
 * Claim a queued edit for this scan or warn its owner when the marker is more than ten minutes old.
 */
function consumePendingFile(
  context: SweepContext,
  filePath: string,
  mtimeMs: number,
  ownerHash: string,
): void {
  const expired = context.now - mtimeMs > expiryMs;
  // A different conversation can still collect its own recent edit.
  if (!expired && ownerHash !== context.myHash) return;
  const claimedPath = claimFile(context, filePath, ownerHash);
  // A worker that took the marker first owns the scan or warning for this edit.
  if (!claimedPath) return;
  // After ten minutes, warn the owner that this edit missed its scan.
  if (expired) {
    retireExpiredEntry(context, claimedPath, ownerHash);
    return;
  }
  context.batch.claimedFiles.push(claimedPath);
  const parsed = readBoundedJson(claimedPath);
  // A missing path list, including the marker for an oversized edit, leaves one edit unchecked.
  if (!isNonEmptyStringArray(parsed) || parsed.length === 0) {
    context.batch.missedEdits += 1;
    return;
  }
  const createdAt = Math.floor(mtimeMs);
  // One tool call can change several files at the same time.
  for (const path of parsed) addBatchPath(context.batch, path, createdAt);
}

/** Recover paths or a warning from a worker interrupted between claiming an input and publishing its batch. */
function mergeAbandonedStaging(
  batch: BatchCollection,
  parsed: unknown,
  mtimeMs: number,
  now: number,
): void {
  // An interrupted worker may have taken a path list before it published the scan batch.
  if (isNonEmptyStringArray(parsed)) {
    // An empty list still represents a successful edit whose files could not be queued.
    if (parsed.length === 0) {
      batch.missedEdits += 1;
      return;
    }
    const createdAt = Math.floor(mtimeMs);
    // Use the original marker time so recovery does not extend the scan window.
    for (const path of parsed) addBatchPath(batch, path, createdAt);
    return;
  }
  const notice = parseExpiredNotice(parsed);
  // A worker may have been collecting a warning when it stopped. Restore only the part still due.
  if (notice) {
    batch.expiries.push(...liveExpiries(notice, now));
    return;
  }
  batch.missedEdits += 1;
}

/** Check whether another conversation's interrupted batch needs cleanup before its owner returns. */
function siblingClaimNeedsSweep(
  record: ClaimRecord | null,
  mtimeExpired: boolean,
  now: number,
): boolean {
  // When the batch cannot be decoded, leave it for its owner until the file itself expires.
  if (!record) return mtimeExpired;
  const part = partitionClaimEntries(record, now);
  const droppedNotice = record.expiredEdits > expiryCount(part.expiries);
  return mtimeExpired || part.expiredPathCount > 0 || droppedNotice;
}

/**
 * Writes another conversation's recent edits under the original worker ID so its next turn can recover them.
 * When only expired edits remain, the owner gets a warning instead.
 */
function retireSiblingClaimRecord(
  context: SweepContext,
  ownerHash: string,
  claimedPath: string,
  record: ClaimRecord,
  mtimeExpired: boolean,
): void {
  const part = partitionClaimEntries(record, context.now);
  // Warn the owner about paths that grew too old while its scan was interrupted.
  if (part.expiredPathCount > 0)
    part.expiries.push([context.now, part.expiredPathCount]);
  // Keep a recoverable batch while any paths remain scannable or a recent coverage gap still needs reporting.
  if (
    part.freshEntries.length > 0 ||
    (record.missedEdits > 0 && !mtimeExpired)
  ) {
    const { serialized } = serializeBoundedClaim(
      record.pid,
      part.freshEntries,
      record.missedEdits,
      part.expiries,
      context.now,
    );
    // Replace our own staging record before moving it. A crash can leave only one recoverable copy.
    writeAtomicFile(context.directory, basename(claimedPath), serialized);
    renameSync(
      claimedPath,
      join(
        context.directory,
        `${ownerHash}-${record.pid}-${randomUUID()}.claim.json`,
      ),
    );
    return;
  }
  // Once the batch ages out, include any edits that had no usable paths in the saved warning.
  if (record.missedEdits > 0)
    part.expiries.push([context.now, record.missedEdits]);
  recordExpiredNotice(context, ownerHash, claimedPath, part.expiries);
}

/** Restore a warning after interrupted cleanup without extending its 24-hour lifetime. */
function handleExpiredClaimingNotice(
  context: SweepContext,
  claimedPath: string,
  ownerHash: string,
  notice: ExpiredNoticeRecord,
): void {
  const groups = liveExpiries(notice, context.now);
  // This conversation can receive its recovered warning now. Save another owner's warning for its next turn.
  if (ownerHash === context.myHash) {
    context.batch.claimedFiles.push(claimedPath);
    context.batch.expiries.push(...groups);
    return;
  }
  recordExpiredNotice(context, ownerHash, claimedPath, groups);
}

/** Recover stale work for another conversation using the age of each edit when available. */
function consumeSiblingDeadClaim(
  context: SweepContext,
  entry: AbandonedClaimEntry,
  mtimeExpired: boolean,
): void {
  // Only published batches need an early check for individual edit times.
  const peeked = entry.isClaimJson
    ? parseClaimRecord(readBoundedJson(entry.filePath))
    : null;
  // Leave another conversation's batch alone while all its edits and notices are current.
  if (
    entry.isClaimJson &&
    !siblingClaimNeedsSweep(peeked, mtimeExpired, context.now)
  )
    return;
  // An unfinished publication still within the edit window belongs to the original conversation.
  if (!entry.isClaimJson && !mtimeExpired) return;
  const claimedPath = claimFile(context, entry.filePath, entry.ownerHash);
  // A different worker has already taken responsibility for this recovery.
  if (!claimedPath) return;
  const parsed = readBoundedJson(claimedPath);
  const claimRecord = parseClaimRecord(parsed);
  // A readable batch can retain recent paths even when its oldest edit has expired.
  if (claimRecord) {
    retireSiblingClaimRecord(
      context,
      entry.ownerHash,
      claimedPath,
      claimRecord,
      mtimeExpired,
    );
    return;
  }
  // An unfinished publication may contain a warning instead of the original edit.
  const notice = !entry.isClaimJson ? parseExpiredNotice(parsed) : null;
  // Preserve the warning's original age so recovery cannot restart its retention period.
  if (notice) {
    handleExpiredClaimingNotice(context, claimedPath, entry.ownerHash, notice);
    return;
  }
  retireExpiredEntry(context, claimedPath, entry.ownerHash);
}

/**
 * Recover edits after a worker exits or its lease runs out. Save any warnings for the conversation that owns them.
 */
function consumeAbandonedClaim(
  context: SweepContext,
  entry: AbandonedClaimEntry,
): void {
  // An active worker still has time to publish feedback, so leave its files in place.
  if (isLiveLease(entry.leaseStartMs, context.now, entry.ownerPid)) return;
  // The previous worker can publish and exit between the directory listing and this lease check.
  const name = basename(entry.filePath);
  if (removePublishedInput(context, name, new Set())) return;
  // A damaged notice must keep its 24-hour lifetime, even during a sibling's merge.
  if (name.includes(".notice.")) {
    consumeExpiredNotice(context, entry.filePath, entry.ownerHash);
    return;
  }
  const mtimeExpired = context.now - entry.mtimeMs > expiryMs;
  // Only the owner can recover paths for scanning. Siblings may retire stale records.
  if (entry.ownerHash === context.myHash)
    consumeOwnDeadClaim(context, entry, mtimeExpired);
  else consumeSiblingDeadClaim(context, entry, mtimeExpired);
}

/** Restore this conversation's interrupted scan, including staging records from older hooks. */
function consumeOwnDeadClaim(
  context: SweepContext,
  entry: AbandonedClaimEntry,
  mtimeExpired: boolean,
): void {
  const claimedPath = claimFile(context, entry.filePath, entry.ownerHash);
  // Another worker claimed the abandoned input first and will account for it.
  if (!claimedPath) return;
  const parsed = readBoundedJson(claimedPath);
  const claimRecord = parseClaimRecord(parsed);
  // Restore an interrupted scan with its original edit times and missed-edit counts.
  if (claimRecord) {
    context.batch.claimedFiles.push(claimedPath);
    mergeClaimRecord(context.batch, claimRecord, context.now);
    return;
  }
  // Only a staging file can still hold a standalone warning.
  const notice = !entry.isClaimJson ? parseExpiredNotice(parsed) : null;
  // Returning to a conversation can recover a warning interrupted before delivery.
  if (notice) {
    handleExpiredClaimingNotice(context, claimedPath, entry.ownerHash, notice);
    return;
  }
  // A stale input without usable recovery data still counts as a missed edit.
  if (mtimeExpired) {
    retireExpiredEntry(context, claimedPath, entry.ownerHash);
    return;
  }
  context.batch.claimedFiles.push(claimedPath);
  // A worker interrupted before publication can leave a recent edit ready to check.
  if (!entry.isClaimJson) {
    mergeAbandonedStaging(context.batch, parsed, entry.mtimeMs, context.now);
    return;
  }
  context.batch.missedEdits += 1;
}

/**
 * Collect this conversation's warnings and clear old ones from the queue.
 * Recheck the claimed file so a recent replacement under the same name survives cleanup.
 */
function consumeExpiredNotice(
  context: SweepContext,
  filePath: string,
  ownerHash: string,
  publishedAt?: number,
): void {
  // Leave a sibling's published warnings in place. Abandoned inputs still need recovery.
  if (
    publishedAt !== undefined &&
    ownerHash !== context.myHash &&
    context.now - publishedAt <= expiredNoticeRetentionMs
  )
    return;
  const claimedPath = claimFile(context, filePath, ownerHash);
  // A concurrent invocation is already collecting this warning.
  if (!claimedPath) return;
  const notice = readClaimedNotice(filePath, claimedPath);
  handleExpiredClaimingNotice(context, claimedPath, ownerHash, notice);
}

/**
 * Publish one bounded active batch claim before unlinking its claimed inputs so crashes stay recoverable.
 *
 * Writes `<myHash>-<pid>-<uuid>.claim.json` atomically and deletes each claimed source file afterward.
 */
function publishBatchClaim(context: SweepContext): PublishedClaim {
  const entries: TimedPathEntry[] = [...context.batch.pathTimes.entries()].map(
    ([path, createdAt]) => ({ path, createdAt }),
  );
  const { serialized, keptPaths, boundedMissed } = serializeBoundedClaim(
    process.pid,
    entries,
    context.batch.missedEdits,
    context.batch.expiries,
    context.now,
  );
  const claimName = `${context.myHash}-${process.pid}-${context.batchId}.claim.json`;
  const claimPath = writeAtomicFile(context.directory, claimName, serialized);
  // The saved claim now accounts for each input, so a later turn must not scan those originals again.
  for (const claimedPath of context.batch.claimedFiles) safeUnlink(claimedPath);
  return {
    paths: keptPaths,
    missedEdits: boundedMissed,
    expiredEdits: expiryCount(context.batch.expiries),
    claimPath,
  };
}

/**
 * Delete the claim after sending feedback. Warn on stderr if the queue cannot be cleaned up.
 */
function finalizeClaim(claimPath: string): void {
  try {
    safeUnlink(claimPath);
  } catch {
    // If queue permissions change after emission, warn once on stderr and keep the feedback already sent.
    process.stderr.write(
      "gruff-code-quality: could not finalize edit claim; check queue permissions.\n",
    );
  }
}

/** Parse an active `.claim.json` or `.claiming` filename into an ownership descriptor, or null for other entries. */
function matchClaimEntry(
  name: string,
  filePath: string,
  mtimeMs: number,
): AbandonedClaimEntry | null {
  const claimMatch = activeClaim.exec(name);
  // A published batch reserves its edits from the time the claim file was written.
  if (claimMatch?.[1] && claimMatch[2]) {
    return {
      filePath,
      mtimeMs,
      leaseStartMs: mtimeMs,
      ownerHash: claimMatch[1],
      ownerPid: Number(claimMatch[2]),
      isClaimJson: true,
    };
  }
  const stagingMatch = claimingMarker.exec(name);
  // An unrelated filename cannot identify a worker whose edits need recovery.
  if (!stagingMatch?.[1] || !stagingMatch[2]) return null;
  // Older staging names lack a claim time, so recovery falls back to the file's age.
  const claimedAt = stagingMatch[3] ? Number(stagingMatch[3]) : NaN;
  return {
    filePath,
    mtimeMs,
    leaseStartMs:
      Number.isFinite(claimedAt) && claimedAt > 0 ? claimedAt : mtimeMs,
    ownerHash: stagingMatch[1],
    ownerPid: Number(stagingMatch[2]),
    isClaimJson: false,
  };
}

/**
 * Route one queue entry to the scan, recovery or cleanup step that handles it.
 */
function sweepQueueEntry(context: SweepContext, name: string): void {
  const filePath = join(context.directory, name);
  const info = singleRegularFile(filePath);
  // Skip entries that disappeared or became unsafe to claim during the sweep.
  if (!info) return;
  const pendingOwner = pendingMarker.exec(name)?.[1];
  // A saved tool event can supply paths for this turn or a warning for its owner.
  if (pendingOwner) {
    consumePendingFile(context, filePath, info.mtimeMs, pendingOwner);
    return;
  }
  const claimEntry = matchClaimEntry(name, filePath, info.mtimeMs);
  // A prior scan may still be running or may have stopped before it delivered feedback.
  if (claimEntry) {
    consumeAbandonedClaim(context, claimEntry);
    return;
  }
  const noticeOwner = expiredNotice.exec(name)?.[1];
  // Collect missed-edit warnings separately so they never become scan targets.
  if (noticeOwner) {
    consumeExpiredNotice(context, filePath, noticeOwner, info.mtimeMs);
    return;
  }
  // An abandoned temporary write never became a complete edit record.
  if (stagingTemp.test(name) && context.now - info.mtimeMs > expiryMs)
    safeUnlink(filePath);
}

/**
 * Remove an input left beside a published batch or warning after a crash.
 * Check the replacement before recovery renames it so the owner receives the missed-edit count just once.
 */
function removePublishedInput(
  context: SweepContext,
  name: string,
  validated: Set<string>,
): boolean | "leased" {
  const match = claimingMarker.exec(name);
  // Without a publication ID, recovery must treat the input as independent work.
  if (!match?.[1] || !match[2] || !match[4]) return false;
  const { directory, now } = context;
  if (match[3] && isLiveLease(Number(match[3]), now, Number(match[2])))
    return "leased";
  const claim = join(
    directory,
    match[1] + "-" + match[2] + "-" + match[4] + ".claim.json",
  );
  // Several inputs can share one replacement. Validate it once before removing any of them.
  if (!validated.has(claim)) {
    const notice = join(directory, match[1] + "-" + match[4] + ".expired.json");
    // Keep the original available for recovery until a complete batch or warning accounts for it.
    if (
      !parseClaimRecord(readBoundedJson(claim)) &&
      !parseExpiredNotice(readBoundedJson(notice))
    )
      return false;
    validated.add(claim);
  }
  safeUnlink(join(directory, name));
  return true;
}

/**
 * Collect this conversation's edits and missed checks into one recoverable batch.
 * Return null when nothing remains to scan or report after queue cleanup.
 */
function takePaths(directory: string, myHash: string): PublishedClaim | null {
  const now = Date.now();
  const context: SweepContext = {
    directory,
    myHash,
    batchId: randomUUID(),
    now,
    batch: {
      pathTimes: new Map<string, number>(),
      missedEdits: 0,
      expiries: [],
      claimedFiles: [],
    },
  };
  const names = readdirSync(directory);
  const validated = new Set<string>();
  // Discard inputs already covered by a saved result before a worker can move that result.
  for (const name of names) removePublishedInput(context, name, validated);
  // Reclaim stale notices before sibling edits compete for a limited number of slots.
  for (const name of names)
    // Only warnings can release a notice slot in this first pass.
    if (expiredNotice.test(name)) sweepQueueEntry(context, name);
  // Now collect the edits and interrupted scans that may need those slots.
  for (const name of names)
    // A warning already considered above must not count twice in this batch.
    if (!expiredNotice.test(name)) sweepQueueEntry(context, name);
  const { pathTimes, missedEdits, expiries, claimedFiles } = context.batch;
  // With no edits or warnings left, let the conversation continue without a Gruff scan.
  if (pathTimes.size + missedEdits + expiries.length === 0) {
    // Discard any claimed notices whose last warning aged out during recovery.
    for (const claimedPath of claimedFiles) safeUnlink(claimedPath);
    return null;
  }
  return publishBatchClaim(context);
}

/** Write paths relative to the project so a later PreInvocation can collect them from a different working folder. */
function queueEdit(root: string, key: string, request: EditRequest): void {
  const { directory, named, unresolved } = namedEdits(root, request);
  if (unresolved.length) {
    // Oversized edits still produce one gap instead of writing an unbounded number of queue files.
    if (Buffer.byteLength(JSON.stringify(request.paths)) > maxMarkerBytes) {
      recordEdit(root, key, []);
      return;
    }
    // Each empty marker accounts for one unresolved source edit. Absolute paths can still be checked at the next invocation.
    for (const path of unresolved) {
      if (supported(path) && !isTypeScriptModule(path))
        recordEdit(root, key, []);
    }
    if (!named.length) return;
  }
  if (directory === root) {
    recordEdit(root, key, named);
    return;
  }
  const prefix = relative(realpathSync.native(root), directory).replaceAll(
    "\\",
    "/",
  );
  // Keep traversal components visible to the same path checks as an immediate edit.
  const paths = named.map((path) =>
    isAbsolute(path) ? path : `${prefix}/${path}`,
  );
  recordEdit(root, key, paths);
}

/**
 * Save one complete tool event for the next scan by renaming a private file into place.
 *
 * @param root - owning checkout whose queue receives the record
 * @param key - hashed conversation prefix used by the next invocation
 * @param paths - files the tool edited. An empty or oversized list records a gap in coverage.
 * @returns nothing once the marker has been published
 * @throws when the queue or marker cannot be created or published
 */
function recordEdit(root: string, key: string, paths: string[]): void {
  const encodedPaths = JSON.stringify(paths);
  const directory = queueDirectory(root);
  // Keep a record of missed coverage even when the edited paths cannot fit in one marker.
  const content =
    Buffer.byteLength(encodedPaths) > maxMarkerBytes ? "[]" : encodedPaths;
  writeAtomicFile(directory, key + randomUUID() + ".json", content);
}

/**
 * Queue successful edits on `PostToolUse` and collect one recoverable batch on `PreInvocation`.
 * The queue omits prompts, file contents, analyzer output and raw conversation IDs.
 *
 * @returns A batch to finalize after feedback, null when no scan is due, or invalid-event for an unsupported event or invalid identity.
 * @throws Error if the local edit queue cannot be accessed safely
 * @param root - owning checkout containing the queue
 * @param request - normalized provider event and any edited paths
 */
export function antigravityEdit(
  root: string,
  request: EditRequest,
):
  | (EditRequest & {
      missedEdits: number;
      expiredEdits: number;
      completeClaim: () => void;
    })
  | "invalid-event"
  | null {
  const { hookEventName, conversationId, error } = request.payload;
  // Without a valid conversation ID the hook cannot deliver feedback to the right session.
  if (
    typeof conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(conversationId)
  )
    return "invalid-event";
  const myHash = createHash("sha256").update(conversationId).digest("hex");
  const key = myHash + "-";
  // Antigravity accepts only an acknowledgement after an edit, so queue any paths for the next invocation.
  if (hookEventName === "PostToolUse") {
    // A failed tool call provides no successful edit to check.
    if (error) return null;
    // When the event omits the tool name, preserve the missing scope as a coverage gap.
    if (!request.tool) recordEdit(root, key, []);
    // Only edit tools can add files to the next scan.
    else if (isEdit(request)) queueEdit(root, key, request);
    // The next model invocation collects any queued feedback.
    return null;
  }
  // Only the pre-invocation event can deliver the saved feedback.
  if (hookEventName !== "PreInvocation") return "invalid-event";
  // A read-only checkout can lose the edit before any marker exists. Verify the queue is usable before reporting an empty batch.
  const directory = queueDirectory(root);
  accessSync(directory, constants.W_OK);
  const claimed = takePaths(directory, myHash);
  // An empty queue needs no scan or missed-edit warning.
  if (!claimed) return null;
  return {
    ...request,
    cwd: "",
    tool: "edit_file",
    session: conversationId,
    paths: claimed.paths,
    missedEdits: claimed.missedEdits,
    expiredEdits: claimed.expiredEdits,
    patches: [],
    /** Call after sending feedback so an interrupted scan can still be recovered. */
    completeClaim: () => {
      finalizeClaim(claimed.claimPath);
    },
  };
}
