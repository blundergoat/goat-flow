/** Antigravity accepts only {} after an edit. Defer the scan to its next model invocation. */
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
import { join } from "node:path";
import { isEdit, type EditRequest } from "./scope.mjs";

const expiryMs = 10 * 60_000;
const claimLeaseMs = 2 * 60_000;
const expiredNoticeRetentionMs = 24 * 60 * 60_000;
const maxMarkerBytes = 16_384;
const maxExpiredNoticeCount = 1000;
const maxNoticeFilesPerOwner = 20;
const pendingMarker = /^([a-f0-9]{64})-[a-f0-9-]{36}\.json$/u;
const activeClaim = /^([a-f0-9]{64})-([0-9]+)-[a-f0-9-]{36}\.claim\.json$/u;
const claimingMarker =
  /^([a-f0-9]{64})-([0-9]+)(?:-([0-9]{10,16}))?-[a-f0-9-]{36}(?:\.([a-f0-9-]{36}))?\.claiming$/u;
const expiredNotice = /^([a-f0-9]{64})(?:-[a-f0-9-]{36})?\.expired\.json$/u;
const stagingTemp = /^[a-f0-9-]{36}\.tmp$/u;

type TimedPathEntry = {
  path: string;
  createdAt: number;
};

type ClaimRecord = {
  v: 1;
  pid: number;
  createdAt: number;
  paths: string[];
  entries?: TimedPathEntry[];
  missedEdits: number;
  expiredEdits: number;
  expiredNoticeUpdatedAt?: number;
};

type ExpiredNoticeRecord = {
  v: 1;
  count: number;
  updatedAt: number;
};

type BatchCollection = {
  pathTimes: Map<string, number>;
  missedEdits: number;
  expiredEdits: number;
  expiredNoticeUpdatedAt: number | null;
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
  survivingExpiredEdits: number;
  survivingNoticeAt: number | undefined;
};

type PublishedClaim = {
  paths: string[];
  missedEdits: number;
  expiredEdits: number;
  claimPath: string;
};

/**
 * Create the queue inside this checkout, refusing redirected parents before descending into them.
 *
 * Writes any missing queue directories under the resolved checkout.
 *
 * @param root - checkout whose portable queue records successful edits
 * @returns the physical local queue path
 * @throws when the root cannot be resolved or a queue component cannot be created or is not a directory
 */
function queueDirectory(root: string): string {
  let path = realpathSync(root);
  for (const part of [".goat-flow", "state", "gruff-antigravity"]) {
    path = join(path, part);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const entry = lstatSync(path);
    if (!entry.isDirectory()) throw new Error("Invalid Gruff queue directory");
  }
  return path;
}

/** Return lstat metadata only when path is a single-link regular file; otherwise null. */
function singleRegularFile(path: string): Stats | null {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1) return null;
  return info;
}

/**
 * Remove a single-link regular queue file without throwing if another worker removed it first.
 *
 * Deletes `path` from the filesystem when present.
 *
 * @param path - queue file to remove
 * @throws when unlinking fails for a reason other than `ENOENT`
 */
function safeUnlink(path: string): void {
  try {
    if (!singleRegularFile(path)) return;
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
}

/** Check whether a numeric process ID currently exists on this host. */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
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
 * Atomically publish one private queue file through an exclusive temp file and rename.
 *
 * Writes a temporary `0o600` file in `directory` and renames it to `targetName`.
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
    try {
      safeUnlink(stagingPath);
    } catch {
      /* Preserve the original rename failure; stale temp cleanup covers leftovers. */
    }
    throw error;
  }
  return targetPath;
}

/**
 * Claim one queue entry by atomic rename, encoding acquisition time so live staging leases do not inherit old edit timestamps.
 *
 * Mutates the filesystem by moving `filePath` to a new owner-preserving `.claiming` file inside `directory`.
 *
 * @param context - sweep whose own inputs share a publication ID
 * @param filePath - existing queue file to take ownership of
 * @param ownerHash - SHA-256 conversation hash preserved in the claimed filename
 * @returns the renamed `.claiming` path, or null if another invocation claimed it first
 * @throws when rename fails for a reason other than `ENOENT`
 */
function claimFile(
  context: SweepContext,
  filePath: string,
  ownerHash: string,
): string | null {
  const batchSuffix = ownerHash === context.myHash ? "." + context.batchId : "";
  const claimedPath = join(
    context.directory,
    `${ownerHash}-${process.pid}-${Date.now()}-${randomUUID()}${batchSuffix}.claiming`,
  );
  try {
    renameSync(filePath, claimedPath);
    return claimedPath;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Read and JSON-parse a bounded regular queue file, returning undefined when damaged or oversized. */
function readBoundedJson(filePath: string): unknown {
  try {
    const info = singleRegularFile(filePath);
    if (!info || info.size > maxMarkerBytes) return undefined;
    return JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/** Confirm a JSON value is an array of non-empty path strings. */
function isNonEmptyStringArray(parsed: unknown): parsed is string[] {
  return (
    Array.isArray(parsed) &&
    parsed.every((item) => typeof item === "string" && item.length > 0)
  );
}

/** Check whether a decoded field is an integer meeting a lower bound. */
function isBoundedInteger(field: unknown, minimum: number): field is number {
  return (
    typeof field === "number" && Number.isInteger(field) && field >= minimum
  );
}

/** Return a plain object view of decoded JSON, or null for primitives and arrays. */
function asRecordObject(parsed: unknown): Record<string, unknown> | null {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return null;
  return parsed as Record<string, unknown>;
}

/** Validate optional per-path timestamp entries stored alongside `paths` in a claim record. */
function parseTimedEntries(
  raw: unknown,
  paths: readonly string[],
): TimedPathEntry[] | undefined | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw) || raw.length !== paths.length) return null;
  const entries: TimedPathEntry[] = [];
  for (const rawEntry of raw) {
    const entry = asRecordObject(rawEntry);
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

/** Validate optional expiry-notice retention timestamp carried inside a claim record. */
function parseOptionalFiniteNumber(raw: unknown): number | undefined | null {
  if (raw === undefined) return undefined;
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

/**
 * Validate a persisted active batch claim record so damaged disk records fall back to explicit incomplete coverage.
 */
function parseClaimRecord(parsed: unknown): ClaimRecord | null {
  const candidate = asRecordObject(parsed);
  if (!candidate || candidate.v !== 1 || !hasValidClaimCoreFields(candidate))
    return null;
  const paths = candidate.paths as string[];
  const entries = parseTimedEntries(candidate.entries, paths);
  const expiredNoticeUpdatedAt = parseOptionalFiniteNumber(
    candidate.expiredNoticeUpdatedAt,
  );
  if (entries === null || expiredNoticeUpdatedAt === null) return null;
  return {
    v: 1,
    pid: candidate.pid as number,
    createdAt: candidate.createdAt as number,
    paths,
    ...(entries !== undefined ? { entries } : {}),
    missedEdits: candidate.missedEdits as number,
    expiredEdits: candidate.expiredEdits as number,
    ...(expiredNoticeUpdatedAt !== undefined ? { expiredNoticeUpdatedAt } : {}),
  };
}

/** Validate a persisted hashed missed-coverage expiry notice. */
function parseExpiredNotice(parsed: unknown): ExpiredNoticeRecord | null {
  const candidate = asRecordObject(parsed);
  if (!candidate || candidate.v !== 1) return null;
  if (
    !isBoundedInteger(candidate.count, 1) ||
    typeof candidate.updatedAt !== "number" ||
    !Number.isFinite(candidate.updatedAt)
  )
    return null;
  return {
    v: 1,
    count: Math.min(maxExpiredNoticeCount, candidate.count),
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
  batch.pathTimes.set(
    path,
    existing === undefined ? createdAt : Math.max(existing, createdAt),
  );
}

/** Record an expired-edit count in the current batch while retaining its original expiry-notice timestamp. */
function addBatchExpired(
  batch: BatchCollection,
  count: number,
  updatedAt: number,
): void {
  if (count <= 0) return;
  batch.expiredEdits += count;
  batch.expiredNoticeUpdatedAt =
    batch.expiredNoticeUpdatedAt === null
      ? updatedAt
      : Math.max(batch.expiredNoticeUpdatedAt, updatedAt);
}

/**
 * At the file limit, take exclusive ownership of one notice before folding in the new count.
 * A concurrent reader may already have taken it. Never overwrite an unclaimed notice.
 */
function recordExpiredNotice(
  context: SweepContext,
  ownerHash: string,
  addedCount: number,
  updatedAt: number,
): void {
  const { directory, now } = context;
  if (addedCount <= 0 || now - updatedAt > expiredNoticeRetentionMs) return;
  const names = readdirSync(directory).filter(
    (name) => expiredNotice.exec(name)?.[1] === ownerHash,
  );
  const record: ExpiredNoticeRecord = {
    v: 1,
    count: Math.min(maxExpiredNoticeCount, addedCount),
    updatedAt,
  };
  let replaced: string | null = null;
  if (names.length >= maxNoticeFilesPerOwner) {
    for (const name of names) {
      const path = join(directory, name);
      if (!singleRegularFile(path)) continue;
      replaced = claimFile(context, path, ownerHash);
      if (!replaced) continue;
      const prior = parseExpiredNotice(readBoundedJson(replaced));
      if (prior && now - prior.updatedAt <= expiredNoticeRetentionMs) {
        record.count = Math.min(
          maxExpiredNoticeCount,
          record.count + prior.count,
        );
        record.updatedAt = Math.max(record.updatedAt, prior.updatedAt);
      }
      break;
    }
  }
  writeAtomicFile(
    directory,
    ownerHash + "-" + randomUUID() + ".expired.json",
    JSON.stringify(record),
  );
  if (replaced) safeUnlink(replaced);
}

/** Partition a claim's paths and notices against the 10-minute path expiry and 24-hour notice retention bounds. */
function partitionClaimEntries(
  record: ClaimRecord,
  now: number,
): PartitionedClaim {
  const timedEntries =
    record.entries ??
    record.paths.map((path) => ({ path, createdAt: record.createdAt }));
  const freshEntries: TimedPathEntry[] = [];
  let expiredPathCount = 0;
  for (const entry of timedEntries) {
    if (now - entry.createdAt > expiryMs) expiredPathCount += 1;
    else freshEntries.push(entry);
  }
  const noticeAt = record.expiredNoticeUpdatedAt ?? record.createdAt;
  const keepNotices =
    record.expiredEdits > 0 && now - noticeAt <= expiredNoticeRetentionMs;
  return {
    freshEntries,
    expiredPathCount,
    survivingExpiredEdits: keepNotices ? record.expiredEdits : 0,
    survivingNoticeAt: keepNotices ? noticeAt : undefined,
  };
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
  if (isEmpty) {
    batch.missedEdits += 1;
    return;
  }
  const part = partitionClaimEntries(record, now);
  for (const entry of part.freshEntries)
    addBatchPath(batch, entry.path, entry.createdAt);
  batch.missedEdits += record.missedEdits;
  if (part.survivingNoticeAt !== undefined) {
    addBatchExpired(batch, part.survivingExpiredEdits, part.survivingNoticeAt);
  }
  if (part.expiredPathCount > 0) {
    addBatchExpired(batch, part.expiredPathCount, now);
  }
}

/** Serialize one bounded claim record, spilling trailing paths into `missedEdits` if needed to stay under 16 KiB. */
function serializeBoundedClaim(
  pid: number,
  entries: readonly TimedPathEntry[],
  missedEdits: number,
  expiredEdits: number,
  expiredNoticeUpdatedAt: number | null,
  now: number,
): { serialized: string; keptPaths: string[]; boundedMissed: number } {
  // Stop before serializing a prefix whose raw paths alone exceed the budget.
  let high = 0;
  let bytes = 0;
  for (const entry of entries) {
    bytes += 2 * Buffer.byteLength(entry.path);
    if (bytes > maxMarkerBytes) break;
    high += 1;
  }
  let low = 0;
  let result = {
    serialized: "",
    keptPaths: [] as string[],
    boundedMissed: missedEdits,
  };
  while (low <= high) {
    const count =
      low === 0 && high === entries.length
        ? high
        : Math.floor((low + high) / 2);
    const kept = entries.slice(0, count);
    const createdAt =
      count === 0
        ? (expiredNoticeUpdatedAt ?? now)
        : Math.min(...kept.map((entry) => entry.createdAt));
    const payload: ClaimRecord = {
      v: 1,
      pid,
      createdAt,
      paths: kept.map((entry) => entry.path),
      entries: kept,
      missedEdits: missedEdits + entries.length - count,
      expiredEdits,
      ...(expiredNoticeUpdatedAt !== null ? { expiredNoticeUpdatedAt } : {}),
    };
    const serialized = JSON.stringify(payload);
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
 * Retire an expired file for its owner: track locally for the current conversation, or write a hashed notice for a sibling.
 *
 * Writes `<ownerHash>-<uuid>.expired.json` and deletes `claimedPath` when sweeping another conversation's expired record.
 */
function retireExpiredEntry(
  context: SweepContext,
  claimedPath: string,
  ownerHash: string,
): void {
  if (ownerHash === context.myHash) {
    context.batch.claimedFiles.push(claimedPath);
    addBatchExpired(context.batch, 1, context.now);
    return;
  }
  recordExpiredNotice(context, ownerHash, 1, context.now);
  safeUnlink(claimedPath);
}

/**
 * Claim a legacy pending edit marker or retire it once older than ten minutes.
 *
 * Renames claimed markers on disk and writes hashed expiry notices for expired sibling markers.
 */
function consumePendingFile(
  context: SweepContext,
  filePath: string,
  mtimeMs: number,
  ownerHash: string,
): void {
  const expired = context.now - mtimeMs > expiryMs;
  if (!expired && ownerHash !== context.myHash) return;
  const claimedPath = claimFile(context, filePath, ownerHash);
  if (!claimedPath) return;
  if (expired) {
    retireExpiredEntry(context, claimedPath, ownerHash);
    return;
  }
  context.batch.claimedFiles.push(claimedPath);
  const parsed = readBoundedJson(claimedPath);
  if (!isNonEmptyStringArray(parsed) || parsed.length === 0) {
    context.batch.missedEdits += 1;
    return;
  }
  const createdAt = Math.floor(mtimeMs);
  for (const path of parsed) addBatchPath(context.batch, path, createdAt);
}

/** Recover an abandoned `.claiming` staging file whose owner crashed before publishing `.claim.json`. */
function mergeAbandonedStaging(
  batch: BatchCollection,
  parsed: unknown,
  mtimeMs: number,
  now: number,
): void {
  if (isNonEmptyStringArray(parsed)) {
    if (parsed.length === 0) {
      batch.missedEdits += 1;
      return;
    }
    const createdAt = Math.floor(mtimeMs);
    for (const path of parsed) addBatchPath(batch, path, createdAt);
    return;
  }
  const notice = parseExpiredNotice(parsed);
  if (notice) {
    if (now - notice.updatedAt <= expiredNoticeRetentionMs) {
      addBatchExpired(batch, notice.count, notice.updatedAt);
    }
    return;
  }
  batch.missedEdits += 1;
}

/** Decide whether a dead sibling `.claim.json` holds any expired paths or retention-expired notices to sweep now. */
function siblingClaimNeedsSweep(
  record: ClaimRecord | null,
  mtimeExpired: boolean,
  now: number,
): boolean {
  if (!record) return mtimeExpired;
  const part = partitionClaimEntries(record, now);
  const droppedNotice =
    record.expiredEdits > 0 && part.survivingExpiredEdits === 0;
  return mtimeExpired || part.expiredPathCount > 0 || droppedNotice;
}

/**
 * Retire expired items inside a dead sibling `.claim.json` while preserving surviving fresh paths and original notice timestamps.
 *
 * Writes per-owner expiry notices, republishes surviving fresh entries under the original dead PID, and unlinks `claimedPath`.
 */
function retireSiblingClaimRecord(
  context: SweepContext,
  ownerHash: string,
  claimedPath: string,
  record: ClaimRecord,
  mtimeExpired: boolean,
): void {
  const part = partitionClaimEntries(record, context.now);
  if (part.expiredPathCount > 0) {
    recordExpiredNotice(context, ownerHash, part.expiredPathCount, context.now);
  }
  const hasFreshPaths = part.freshEntries.length > 0;
  const hasLiveMissed = record.missedEdits > 0 && !mtimeExpired;
  if (hasFreshPaths || hasLiveMissed) {
    const { serialized } = serializeBoundedClaim(
      record.pid,
      part.freshEntries,
      record.missedEdits,
      part.survivingExpiredEdits,
      part.survivingNoticeAt ?? null,
      context.now,
    );
    writeAtomicFile(
      context.directory,
      `${ownerHash}-${record.pid}-${randomUUID()}.claim.json`,
      serialized,
    );
    safeUnlink(claimedPath);
    return;
  }
  if (record.missedEdits > 0) {
    recordExpiredNotice(context, ownerHash, record.missedEdits, context.now);
  }
  if (part.survivingNoticeAt !== undefined) {
    recordExpiredNotice(
      context,
      ownerHash,
      part.survivingExpiredEdits,
      part.survivingNoticeAt,
    );
  }
  safeUnlink(claimedPath);
}

/** Retire an abandoned `.claiming` file that held an expiry notice without renewing past its 24-hour retention limit. */
function handleExpiredClaimingNotice(
  context: SweepContext,
  claimedPath: string,
  ownerHash: string,
  notice: ExpiredNoticeRecord,
): void {
  if (context.now - notice.updatedAt > expiredNoticeRetentionMs) {
    safeUnlink(claimedPath);
    return;
  }
  if (ownerHash === context.myHash) {
    context.batch.claimedFiles.push(claimedPath);
    addBatchExpired(context.batch, notice.count, notice.updatedAt);
    return;
  }
  recordExpiredNotice(context, ownerHash, notice.count, notice.updatedAt);
  safeUnlink(claimedPath);
}

/** Sweep a dead sibling's `.claim.json` or `.claiming` entry using entry-level timestamps rather than only claim mtime. */
function consumeSiblingDeadClaim(
  context: SweepContext,
  entry: AbandonedClaimEntry,
  mtimeExpired: boolean,
): void {
  const peeked = entry.isClaimJson
    ? parseClaimRecord(readBoundedJson(entry.filePath))
    : null;
  if (
    entry.isClaimJson &&
    !siblingClaimNeedsSweep(peeked, mtimeExpired, context.now)
  )
    return;
  if (!entry.isClaimJson && !mtimeExpired) return;
  const claimedPath = claimFile(context, entry.filePath, entry.ownerHash);
  if (!claimedPath) return;
  const parsed = readBoundedJson(claimedPath);
  const claimRecord = parseClaimRecord(parsed);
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
  const notice = !entry.isClaimJson ? parseExpiredNotice(parsed) : null;
  if (notice) {
    handleExpiredClaimingNotice(context, claimedPath, entry.ownerHash, notice);
    return;
  }
  retireExpiredEntry(context, claimedPath, entry.ownerHash);
}

/**
 * Skip claims still held by a live owner; recover or retire dead claims and abandoned staging files.
 *
 * Renames dead claim files on disk and writes hashed expiry notices when sweeping expired sibling claims.
 */
function consumeAbandonedClaim(
  context: SweepContext,
  entry: AbandonedClaimEntry,
): void {
  if (isLiveLease(entry.leaseStartMs, context.now, entry.ownerPid)) return;
  const mtimeExpired = context.now - entry.mtimeMs > expiryMs;
  if (entry.ownerHash !== context.myHash) {
    consumeSiblingDeadClaim(context, entry, mtimeExpired);
    return;
  }
  const claimedPath = claimFile(context, entry.filePath, entry.ownerHash);
  if (!claimedPath) return;
  const parsed = readBoundedJson(claimedPath);
  const claimRecord = parseClaimRecord(parsed);
  if (claimRecord) {
    context.batch.claimedFiles.push(claimedPath);
    mergeClaimRecord(context.batch, claimRecord, context.now);
    return;
  }
  const notice = !entry.isClaimJson ? parseExpiredNotice(parsed) : null;
  if (notice) {
    handleExpiredClaimingNotice(context, claimedPath, entry.ownerHash, notice);
    return;
  }
  if (mtimeExpired) {
    retireExpiredEntry(context, claimedPath, entry.ownerHash);
    return;
  }
  context.batch.claimedFiles.push(claimedPath);
  if (!entry.isClaimJson) {
    mergeAbandonedStaging(context.batch, parsed, entry.mtimeMs, context.now);
    return;
  }
  context.batch.missedEdits += 1;
}

/**
 * Consume the current conversation's bounded expiry notice or prune uncollected notices older than 24 hours.
 * Revalidates claimed records before deleting so a concurrent fresh replacement on a legacy filename is never lost.
 *
 * Renames matching notices into the current claim or deletes retention-expired notices from disk.
 */
function consumeExpiredNotice(
  context: SweepContext,
  filePath: string,
  mtimeMs: number,
  ownerHash: string,
): void {
  if (context.now - mtimeMs > expiredNoticeRetentionMs) {
    const claimedPath = claimFile(context, filePath, ownerHash);
    if (!claimedPath) return;
    const notice = parseExpiredNotice(readBoundedJson(claimedPath));
    if (notice && context.now - notice.updatedAt <= expiredNoticeRetentionMs) {
      recordExpiredNotice(context, ownerHash, notice.count, notice.updatedAt);
    }
    safeUnlink(claimedPath);
    return;
  }
  if (ownerHash !== context.myHash) return;
  const claimedPath = claimFile(context, filePath, ownerHash);
  if (!claimedPath) return;
  context.batch.claimedFiles.push(claimedPath);
  const notice = parseExpiredNotice(readBoundedJson(claimedPath));
  if (!notice) {
    addBatchExpired(context.batch, 1, context.now);
    return;
  }
  if (context.now - notice.updatedAt <= expiredNoticeRetentionMs) {
    addBatchExpired(context.batch, notice.count, notice.updatedAt);
  }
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
    context.batch.expiredEdits,
    context.batch.expiredNoticeUpdatedAt,
    context.now,
  );
  const claimName = `${context.myHash}-${process.pid}-${context.batchId}.claim.json`;
  const claimPath = writeAtomicFile(context.directory, claimName, serialized);
  for (const claimedPath of context.batch.claimedFiles) safeUnlink(claimedPath);
  return {
    paths: keptPaths,
    missedEdits: boundedMissed,
    expiredEdits: context.batch.expiredEdits,
    claimPath,
  };
}

/**
 * Remove the published active claim only after feedback has been emitted.
 * Finalisation failures warn on stderr without discarding already-emitted findings.
 *
 * Deletes `claimPath` or writes a diagnostic warning to `process.stderr`.
 */
function finalizeClaim(claimPath: string): void {
  try {
    safeUnlink(claimPath);
  } catch {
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
  if (!stagingMatch?.[1] || !stagingMatch[2]) return null;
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
 * Classify and sweep one regular file inside the queue directory.
 *
 * Mutates queue state by claiming, retiring, or pruning the named file.
 */
function sweepQueueEntry(context: SweepContext, name: string): void {
  const filePath = join(context.directory, name);
  const info = singleRegularFile(filePath);
  if (!info) return;
  const pendingOwner = pendingMarker.exec(name)?.[1];
  if (pendingOwner) {
    consumePendingFile(context, filePath, info.mtimeMs, pendingOwner);
    return;
  }
  const claimEntry = matchClaimEntry(name, filePath, info.mtimeMs);
  if (claimEntry) {
    consumeAbandonedClaim(context, claimEntry);
    return;
  }
  const noticeOwner = expiredNotice.exec(name)?.[1];
  if (noticeOwner) {
    consumeExpiredNotice(context, filePath, info.mtimeMs, noticeOwner);
    return;
  }
  if (stagingTemp.test(name) && context.now - info.mtimeMs > expiryMs)
    safeUnlink(filePath);
}

/**
 * A crash after publication can leave the inputs beside their complete claim.
 * Retire those inputs before any worker can rename the claim for recovery. Legacy staging
 * files have no batch ID and remain independently recoverable.
 */
function removePublishedInputs(
  directory: string,
  names: readonly string[],
): void {
  const validated = new Set<string>();
  for (const name of names) {
    const match = claimingMarker.exec(name);
    if (!match?.[1] || !match[2] || !match[4]) continue;
    const claim = join(
      directory,
      match[1] + "-" + match[2] + "-" + match[4] + ".claim.json",
    );
    if (!validated.has(claim)) {
      if (!parseClaimRecord(readBoundedJson(claim))) continue;
      validated.add(claim);
    }
    safeUnlink(join(directory, name));
  }
}

/**
 * Claim pending edits, recover dead claims, and collect expiry notices for this conversation into one active claim.
 *
 * Mutates queue records inside `directory` by renaming, publishing, and pruning files.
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
      expiredEdits: 0,
      expiredNoticeUpdatedAt: null,
      claimedFiles: [],
    },
  };
  const names = readdirSync(directory);
  removePublishedInputs(directory, names);
  // Reclaim stale notices before sibling edits compete for a limited number of slots.
  for (const name of names)
    if (expiredNotice.test(name)) sweepQueueEntry(context, name);
  for (const name of names)
    if (!expiredNotice.test(name)) sweepQueueEntry(context, name);
  const { pathTimes, missedEdits, expiredEdits, claimedFiles } = context.batch;
  if (pathTimes.size + missedEdits + expiredEdits === 0) {
    for (const claimedPath of claimedFiles) safeUnlink(claimedPath);
    return null;
  }
  return publishBatchClaim(context);
}

/**
 * Publish a complete path list, never a partially written tool event.
 *
 * Writes a private staging file and renames it to publish the rollback-compatible marker atomically.
 *
 * @param root - owning checkout whose queue receives the record
 * @param key - hashed conversation prefix used by the next invocation
 * @param paths - edited paths; an empty or oversized list is recorded as missing scope
 * @returns nothing once the marker has been published
 * @throws when the queue or marker cannot be created or published
 */
function recordEdit(root: string, key: string, paths: string[]): void {
  // PostToolUse can only acknowledge the edit. Queue an empty list when the paths are missing or too large to retain.
  const encodedPaths = JSON.stringify(paths);
  const directory = queueDirectory(root);
  const content =
    Buffer.byteLength(encodedPaths) > maxMarkerBytes ? "[]" : encodedPaths;
  writeAtomicFile(directory, key + randomUUID() + ".json", content);
}

/**
 * Save successful edits for this conversation or collect them under a recoverable active claim for one scan.
 * No prompt, file contents, analyzer output or raw conversation ID is persisted.
 *
 * Writes pending markers on `PostToolUse` and manages active claims and expiry notices on `PreInvocation`.
 *
 * @returns the claimed batch plus a finalizer to call after emit, null when no scan is due, or invalid-event for a missing identity or unsupported event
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
  if (
    typeof conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(conversationId)
  )
    return "invalid-event";
  const myHash = createHash("sha256").update(conversationId).digest("hex");
  const key = myHash + "-";
  if (hookEventName === "PostToolUse") {
    if (error) return null;
    if (!request.tool) recordEdit(root, key, []);
    else if (isEdit(request)) recordEdit(root, key, request.paths);
    return null;
  }
  if (hookEventName !== "PreInvocation") return "invalid-event";
  // A read-only checkout can lose the edit before any marker exists. Verify the queue is usable before reporting an empty batch.
  const directory = queueDirectory(root);
  accessSync(directory, constants.W_OK);
  const claimed = takePaths(directory, myHash);
  if (!claimed) return null;
  return {
    ...request,
    tool: "edit_file",
    session: conversationId,
    paths: claimed.paths,
    missedEdits: claimed.missedEdits,
    expiredEdits: claimed.expiredEdits,
    patches: [],
    completeClaim: () => {
      finalizeClaim(claimed.claimPath);
    },
  };
}
