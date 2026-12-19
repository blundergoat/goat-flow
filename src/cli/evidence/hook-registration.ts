/**
 * Read-only registration-row comparison and best-effort event recording for `hook.registration`.
 *
 * Tracks admitted provider hook config files from admission through claim release and emits one
 * metadata-only `EvidenceEnvelope` after verification and cleanup settle.
 */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { readPathWriteTargetIdentity } from "../path-write-claim.js";
import {
  commandEntryReferencesSpec,
  isAgentHookJsonObject,
  type AgentHookJsonObject,
} from "../server/agent-hook-command.js";
import {
  listHookSpecs,
  REMOVED_HOOK_TOMBSTONES,
  type HookSpec,
} from "../server/hooks-registry.js";
import type { AgentId } from "../types.js";
import {
  recordEvidenceEvent,
  type AppendEvidenceEnvelopeResult,
  type EvidencePayload,
} from "./envelope.js";
import {
  agentForHookConfigPath,
  HOOK_REGISTRATION_PRODUCER,
  KNOWN_HOOK_REGISTRATION_FIELDS,
  MAX_HOOK_REGISTRATION_CHANGES_PER_FILE,
  type HookRegistrationAction,
  type HookRegistrationEntryPoint,
  type HookRegistrationFieldName,
  type HookRegistrationFileObservation,
  type HookRegistrationFileState,
  type HookRegistrationOutcome,
  type HookRegistrationRowChange,
} from "./hook-registration-schema.js";

export type { HookRegistrationContext } from "./hook-registration-schema.js";
export { agentForHookConfigPath } from "./hook-registration-schema.js";

/** Compute lowercase SHA-256 hex digest of UTF-8 text or raw bytes. */
function sha256(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

const ABSENT_ENABLED = Symbol("absent-enabled");

/** Normalized snapshot of one managed hook registration inside a provider JSON document. */
interface ExtractedManagedRow {
  hookId: string;
  event: string;
  matcher: string;
  rank: number;
  sectionName: string | undefined;
  grouped: boolean;
  sectionEnabled: unknown;
  row: AgentHookJsonObject;
}

/** Extract managed hook rows from one lifecycle event array while advancing relative managed rank for that event. */
function extractEventManagedRows(
  eventName: string,
  eventEntries: readonly unknown[],
  specs: readonly HookSpec[],
  rankByEvent: Map<string, number>,
  sectionName?: string,
  sectionEnabled: unknown = ABSENT_ENABLED,
): ExtractedManagedRow[] {
  const rows: ExtractedManagedRow[] = [];
  let managedRank = rankByEvent.get(eventName) ?? 0;
  for (const entry of eventEntries) {
    if (!isAgentHookJsonObject(entry)) continue;
    const matcher = typeof entry.matcher === "string" ? entry.matcher : "";
    const candidates = Array.isArray(entry.hooks) ? entry.hooks : [entry];
    for (const candidate of candidates) {
      if (!isAgentHookJsonObject(candidate)) continue;
      const matched = specs.find((spec) =>
        commandEntryReferencesSpec(candidate, spec),
      );
      if (!matched) continue;
      rows.push({
        hookId: matched.id,
        event: eventName,
        matcher,
        rank: managedRank,
        sectionName,
        grouped: Array.isArray(entry.hooks),
        sectionEnabled,
        row: candidate,
      });
      managedRank += 1;
    }
  }
  rankByEvent.set(eventName, managedRank);
  return rows;
}

/** Append extracted rows without argument-spread limits so large arrays never throw RangeError during freezeAfter. */
function appendRows(
  target: ExtractedManagedRow[],
  source: readonly ExtractedManagedRow[],
): void {
  for (const row of source) target.push(row);
}

/** Antigravity uses top-level definition IDs, so even a definition named "hooks" belongs to the document root. */
function providerHookRoot(
  agent: AgentId,
  parsed: unknown,
): AgentHookJsonObject | null {
  if (!isAgentHookJsonObject(parsed)) return null;
  if (agent !== "antigravity" && isAgentHookJsonObject(parsed.hooks))
    return parsed.hooks;
  return parsed;
}

/**
 * Extract managed hook rows from a parsed provider config JSON without modifying it.
 * Keep Antigravity definition names and wrapper shape because either can prevent delivery even when command bytes match.
 */
function extractManagedRows(
  agent: AgentId,
  parsed: unknown,
  specs: readonly HookSpec[],
): ExtractedManagedRow[] {
  const root = providerHookRoot(agent, parsed);
  if (!root) return [];
  const rankByEvent = new Map<string, number>();
  const rows: ExtractedManagedRow[] = [];
  // Inspect each lifecycle event array directly or inside an Antigravity named hook section.
  for (const [key, entry] of Object.entries(root)) {
    if (Array.isArray(entry)) {
      appendRows(rows, extractEventManagedRows(key, entry, specs, rankByEvent));
      continue;
    }
    if (!isAgentHookJsonObject(entry)) continue;
    // Preserve absent vs false on Antigravity hook definitions so enabled repairs are recorded as changes.
    const sectionEnabled = Object.hasOwn(entry, "enabled")
      ? entry.enabled
      : ABSENT_ENABLED;
    for (const [nestedEvent, nestedEntries] of Object.entries(entry)) {
      if (Array.isArray(nestedEntries)) {
        appendRows(
          rows,
          extractEventManagedRows(
            nestedEvent,
            nestedEntries,
            specs,
            rankByEvent,
            agent === "antigravity" ? key : undefined,
            sectionEnabled,
          ),
        );
      }
    }
  }
  return rows;
}

/** Group extracted rows by registry hook ID while preserving discovery order per hook. */
function groupRowsByHookId(
  rows: readonly ExtractedManagedRow[],
): Map<string, ExtractedManagedRow[]> {
  const byId = new Map<string, ExtractedManagedRow[]>();
  for (const row of rows) {
    const list = byId.get(row.hookId) ?? [];
    list.push(row);
    byId.set(row.hookId, list);
  }
  return byId;
}

/**
 * Compare two managed rows for the same hook and return sorted bounded field names that differ.
 * Invariant: unknown JSON keys collapse to `"other"`, so raw custom key names or command bytes never leak.
 */
function diffRowFields(
  before: ExtractedManagedRow,
  after: ExtractedManagedRow,
): HookRegistrationFieldName[] {
  const fields = new Set<HookRegistrationFieldName>();
  if (before.event !== after.event) fields.add("event");
  if (before.matcher !== after.matcher) fields.add("matcher");
  if (
    before.sectionName !== after.sectionName ||
    before.grouped !== after.grouped ||
    !isDeepStrictEqual(before.sectionEnabled, after.sectionEnabled)
  ) {
    fields.add("other");
  }
  const allKeys = new Set([
    ...Object.keys(before.row),
    ...Object.keys(after.row),
  ]);
  for (const key of allKeys) {
    if (!isDeepStrictEqual(before.row[key], after.row[key])) {
      fields.add(
        KNOWN_HOOK_REGISTRATION_FIELDS.has(key as HookRegistrationFieldName)
          ? (key as HookRegistrationFieldName)
          : "other",
      );
    }
  }
  return [...fields].sort();
}

/** Return whether two extracted rows for the same hook match in event, matcher, section enabled state, and row content. */
function isContentManagedRowMatch(
  left: ExtractedManagedRow,
  right: ExtractedManagedRow,
): boolean {
  return (
    left.event === right.event &&
    left.matcher === right.matcher &&
    left.sectionName === right.sectionName &&
    left.grouped === right.grouped &&
    isDeepStrictEqual(left.sectionEnabled, right.sectionEnabled) &&
    isDeepStrictEqual(left.row, right.row)
  );
}

/** Return whether two extracted rows for the same hook are identical in event, matcher, rank, enabled state, and fields. */
function isExactManagedRowMatch(
  left: ExtractedManagedRow,
  right: ExtractedManagedRow,
): boolean {
  return left.rank === right.rank && isContentManagedRowMatch(left, right);
}

/** Pair unmatched pre/post rows for one hook, preferring exact (event, matcher) matches before positional fallback. */
function pairUnmatchedManagedRows(
  prevRows: readonly ExtractedManagedRow[],
  nextRows: readonly ExtractedManagedRow[],
): Array<[ExtractedManagedRow, ExtractedManagedRow]> {
  const remainingNext = [...nextRows];
  const remainingPrev: ExtractedManagedRow[] = [];
  const pairs: Array<[ExtractedManagedRow, ExtractedManagedRow]> = [];
  for (const prevRow of prevRows) {
    const exactKeyIndex = remainingNext.findIndex(
      (candidate) =>
        candidate.event === prevRow.event &&
        candidate.matcher === prevRow.matcher,
    );
    if (exactKeyIndex >= 0) {
      const matched = remainingNext.splice(exactKeyIndex, 1)[0];
      if (matched) pairs.push([prevRow, matched]);
    } else {
      remainingPrev.push(prevRow);
    }
  }
  const fallbackCount = Math.min(remainingPrev.length, remainingNext.length);
  for (let index = 0; index < fallbackCount; index += 1) {
    const left = remainingPrev[index];
    const right = remainingNext[index];
    if (left && right) pairs.push([left, right]);
  }
  return pairs;
}

/** Remove rows from `unmatchedNext` that match `prevRows` by predicate, returning still-unmatched previous rows and match count. */
function consumeMatchingRows(
  prevRows: readonly ExtractedManagedRow[],
  unmatchedNext: ExtractedManagedRow[],
  matches: (left: ExtractedManagedRow, right: ExtractedManagedRow) => boolean,
): { remaining: ExtractedManagedRow[]; matchedCount: number } {
  const remaining: ExtractedManagedRow[] = [];
  let matchedCount = 0;
  for (const prevRow of prevRows) {
    const matchIndex = unmatchedNext.findIndex((candidate) =>
      matches(prevRow, candidate),
    );
    if (matchIndex >= 0) {
      unmatchedNext.splice(matchIndex, 1);
      matchedCount += 1;
    } else {
      remaining.push(prevRow);
    }
  }
  return { remaining, matchedCount };
}

/**
 * Compare all present pre/post managed rows for one hook ID, aggregating field edits and rank moves across every row.
 * Invariant: identical rows across every occurrence return null so formatting-only writes emit no change.
 */
function classifyMultiRowTransition(
  hookId: string,
  prev: readonly ExtractedManagedRow[],
  next: readonly ExtractedManagedRow[],
): HookRegistrationRowChange | null {
  const unmatchedNext = [...next];
  const afterExact = consumeMatchingRows(
    prev,
    unmatchedNext,
    isExactManagedRowMatch,
  );
  // Match unchanged command content within the same event/matcher even when a preceding removal shifted its rank.
  const afterShifted = consumeMatchingRows(
    afterExact.remaining,
    unmatchedNext,
    isContentManagedRowMatch,
  );
  let moved = afterShifted.matchedCount > 0;
  const fields = new Set<HookRegistrationFieldName>();
  for (const [prevRow, nextRow] of pairUnmatchedManagedRows(
    afterShifted.remaining,
    unmatchedNext,
  )) {
    for (const field of diffRowFields(prevRow, nextRow)) fields.add(field);
    if (prevRow.event === nextRow.event && prevRow.rank !== nextRow.rank) {
      moved = true;
    }
  }
  if (prev.length !== next.length) fields.add("other");
  if (fields.size > 0) {
    return {
      hook_id: hookId,
      change: "updated",
      fields: [...fields].sort(),
      moved,
    };
  }
  return moved
    ? { hook_id: hookId, change: "moved", fields: [], moved: true }
    : null;
}

/**
 * Classify one hook ID's transition between its pre-write and post-write row lists.
 * Invariant: identical managed rows at the same relative rank return null so formatting-only writes emit no change.
 */
function classifyHookTransition(
  hookId: string,
  prev: readonly ExtractedManagedRow[],
  next: readonly ExtractedManagedRow[],
): HookRegistrationRowChange | null {
  if (prev.length === 0 && next.length > 0) {
    return { hook_id: hookId, change: "added", fields: [], moved: false };
  }
  if (prev.length > 0 && next.length === 0) {
    return { hook_id: hookId, change: "removed", fields: [], moved: false };
  }
  return classifyMultiRowTransition(hookId, prev, next);
}

/**
 * Compare managed hook rows between two JSON snapshots of a provider hook config.
 * Invariant: pure JSON whitespace, key-ordering, or unrelated user-row differences yield an empty list;
 * unparseable JSON returns null so callers mark the comparison uncertain instead of guessing.
 *
 * @param agent - owner of the provider-specific settings layout
 * @param beforeText - settings text before the write, or null when absent
 * @param afterText - settings text after the write, or null when absent
 * @returns sorted bounded row changes, or null when either non-null snapshot cannot be parsed as JSON
 */
function diffProviderHookRegistrations(
  agent: AgentId,
  beforeText: string | null,
  afterText: string | null,
): HookRegistrationRowChange[] | null {
  let beforeParsed: unknown = {};
  let afterParsed: unknown = {};
  try {
    if (beforeText !== null) beforeParsed = JSON.parse(beforeText);
    if (afterText !== null) afterParsed = JSON.parse(afterText);
  } catch {
    return null;
  }
  // Include retired hook tombstones so pruning legacy rows is attributed cleanly in history.
  const specs = [...listHookSpecs(), ...REMOVED_HOOK_TOMBSTONES];
  const beforeById = groupRowsByHookId(
    extractManagedRows(agent, beforeParsed, specs),
  );
  const afterById = groupRowsByHookId(
    extractManagedRows(agent, afterParsed, specs),
  );
  const hookIds = [
    ...new Set([...beforeById.keys(), ...afterById.keys()]),
  ].sort();
  return hookIds
    .flatMap((hookId) => {
      const change = classifyHookTransition(
        hookId,
        beforeById.get(hookId) ?? [],
        afterById.get(hookId) ?? [],
      );
      return change ? [change] : [];
    })
    .slice(0, MAX_HOOK_REGISTRATION_CHANGES_PER_FILE);
}

/** Mutable tracking record held under claims for one provider hook config path. */
interface TrackedRegistrationFile {
  path: string;
  agent: AgentId;
  beforeState: HookRegistrationFileState;
  beforeSha256: string | null;
  beforeText: string | null;
  didWrite: boolean;
  writtenSha256: string | null;
  writeUncertain: boolean;
  frozen: HookRegistrationFileObservation | null;
}

/** Read one provider hook config safely without following symlinks; unreadable files become `unknown`. */
function readSafeSnapshot(
  projectPath: string,
  relativePath: string,
): {
  state: HookRegistrationFileState;
  sha256: string | null;
  text: string | null;
} {
  try {
    const identity = readPathWriteTargetIdentity(projectPath, relativePath);
    if (identity.state === "missing") {
      return { state: "missing", sha256: null, text: null };
    }
    const bytes = readFileSync(join(projectPath, relativePath));
    const digest = sha256(bytes);
    if (digest !== identity.sha256) {
      return { state: "unknown", sha256: null, text: null };
    }
    return {
      state: "present",
      sha256: digest,
      text: bytes.toString("utf-8"),
    };
  } catch {
    return { state: "unknown", sha256: null, text: null };
  }
}

/** Sanitize evidence-append warnings so host paths or raw error internals never leak to operators. */
function sanitizeLoggingWarning(rawMessage: string): string {
  const concise = rawMessage.includes("directory")
    ? "event log directory is unavailable or redirected"
    : rawMessage.includes("single-link regular file")
      ? "event log file is redirected or hard-linked"
      : "could not append local hook registration history";
  return `[hook-registration] Warning: ${concise}; the hook operation result is unchanged.`;
}

/** Return whether a written file's baseline or post-write state is interrupted, unreadable, or externally overwritten. */
function isWriteOutcomeUncertain(
  entry: TrackedRegistrationFile,
  after: ReturnType<typeof readSafeSnapshot>,
): boolean {
  return (
    entry.writeUncertain ||
    entry.beforeState === "unknown" ||
    after.state === "unknown" ||
    (entry.writtenSha256 !== null && after.sha256 !== entry.writtenSha256)
  );
}

/** Return whether a written file stayed present with identical pre/post SHA-256 digests. */
function isSameByteRewrite(
  entry: TrackedRegistrationFile,
  after: ReturnType<typeof readSafeSnapshot>,
): boolean {
  return (
    entry.beforeState === "present" &&
    after.state === "present" &&
    entry.beforeSha256 === after.sha256
  );
}

/** Resolve the frozen observation for one tracked file using pre-write, write-flag, and post-write snapshots. */
function buildFrozenObservation(
  entry: TrackedRegistrationFile,
  after: ReturnType<typeof readSafeSnapshot>,
): HookRegistrationFileObservation {
  const base = {
    path: entry.path,
    agent: entry.agent,
    before_state: entry.beforeState,
    after_state: after.state,
    before_sha256: entry.beforeSha256,
    after_sha256: after.sha256,
  };
  // Never attribute an external save to a file this operation did not write.
  if (!entry.didWrite && !entry.writeUncertain) {
    return { ...base, write_status: "not-written", changes: [] };
  }
  // An interrupted write, unreadable post-state, or intervening external edit leaves the write uncertain.
  if (isWriteOutcomeUncertain(entry, after)) {
    return { ...base, write_status: "unknown", changes: [] };
  }
  // Distinguish rewriting identical bytes from skipping the write or changing bytes.
  if (isSameByteRewrite(entry, after)) {
    return { ...base, write_status: "same-byte-rewrite", changes: [] };
  }
  const rowChanges = diffProviderHookRegistrations(
    entry.agent,
    entry.beforeText,
    after.text,
  );
  return {
    ...base,
    write_status: rowChanges === null ? "unknown" : "written",
    changes: rowChanges ?? [],
  };
}

/**
 * Tracks before/after observations for admitted provider hook config files across one
 * outer Sync, toggle, install, or reviewed-upgrade operation and appends one validated
 * `hook.registration` event after verification and claim release settle.
 */
export class HookRegistrationTracker {
  private readonly files = new Map<string, TrackedRegistrationFile>();
  private frozen = false;
  private recorded = false;
  readonly operationId = randomUUID();

  /**
   * Capture a provider hook config's pre-write state if it has not been captured yet.
   * Non-registration paths are ignored so shared callers can pass any admitted path safely.
   *
   * @param projectPath - selected project root
   * @param relativePath - project-relative destination path
   */
  captureBefore(projectPath: string, relativePath: string): void {
    const agent = agentForHookConfigPath(relativePath);
    if (!agent || this.files.has(relativePath)) return;
    const snap = readSafeSnapshot(projectPath, relativePath);
    this.files.set(relativePath, {
      path: relativePath,
      agent,
      beforeState: snap.state,
      beforeSha256: snap.sha256,
      beforeText: snap.text,
      didWrite: false,
      writtenSha256: null,
      writeUncertain: false,
      frozen: null,
    });
  }

  /**
   * Record that this operation wrote bytes to a tracked provider hook config file,
   * immediately after the atomic write succeeds and before verification or permissions can fail.
   * If no pre-write baseline was captured beforehand, records `beforeState: "unknown"` instead of reading post-write bytes.
   *
   * @param _projectPath - selected project root retained for caller symmetry
   * @param relativePath - project-relative destination path
   * @param writtenContent - exact bytes written by this operation
   */
  markWritten(
    _projectPath: string,
    relativePath: string,
    writtenContent: string | Uint8Array,
  ): void {
    const agent = agentForHookConfigPath(relativePath);
    if (!agent) return;
    let entry = this.files.get(relativePath);
    if (!entry) {
      // Never read the destination after writing as if it were the pre-write baseline.
      entry = {
        path: relativePath,
        agent,
        beforeState: "unknown",
        beforeSha256: null,
        beforeText: null,
        didWrite: true,
        writtenSha256: sha256(writtenContent),
        writeUncertain: false,
        frozen: null,
      };
      this.files.set(relativePath, entry);
      return;
    }
    entry.didWrite = true;
    entry.writtenSha256 = sha256(writtenContent);
  }

  /**
   * Mark a tracked provider hook config write as uncertain when the write itself threw.
   *
   * @param relativePath - project-relative destination path
   */
  markWriteUncertain(relativePath: string): void {
    const entry = this.files.get(relativePath);
    if (entry) entry.writeUncertain = true;
  }

  /**
   * Best-effort wrapper around `markWritten` for completed mutations; never throws and marks uncertain if bytes are unavailable.
   *
   * @param projectPath - selected project root
   * @param relativePath - project-relative destination path
   * @param writtenContent - exact written bytes, or null when pre-write observation could not read them
   */
  recordCompletedWrite(
    projectPath: string,
    relativePath: string,
    writtenContent: string | Uint8Array | null,
  ): void {
    try {
      if (writtenContent !== null) {
        this.markWritten(projectPath, relativePath, writtenContent);
      } else {
        this.markWriteUncertain(relativePath);
      }
    } catch {
      this.markWriteUncertain(relativePath);
    }
  }

  /** Return whether at least one provider hook config path is tracked by this operation. */
  hasTrackedFiles(): boolean {
    return this.files.size > 0;
  }

  /**
   * Freeze post-operation hashes and row diffs while claims are still held (including on failure).
   * External edits to files this operation never wrote are kept out of attributed changes.
   *
   * @param projectPath - selected project root
   */
  freezeAfter(projectPath: string): void {
    if (this.frozen) return;
    this.frozen = true;
    for (const entry of this.files.values()) {
      entry.frozen = buildFrozenObservation(
        entry,
        readSafeSnapshot(projectPath, entry.path),
      );
    }
  }

  /**
   * Append one validated `hook.registration` event using the frozen observations.
   * Invariant: emits at most once per operation, never throws, never retries the mutation,
   * and hashes any `reviewIdentity` into `review_digest` instead of persisting the reusable token.
   *
   * @param projectPath - selected project root owning `.goat-flow/logs/events`
   * @param options - caller-derived actor, entry point, action, failure flag, optional review identity, and warning sink
   * @returns append result, or null when nothing was tracked or the event was already finalized
   */
  finalizeAndRecord(
    projectPath: string,
    options: {
      actor: "cli" | "server";
      entryPoint: HookRegistrationEntryPoint;
      action: HookRegistrationAction;
      failed: boolean;
      hookId?: string;
      reviewIdentity?: string;
      onWarning?: (message: string) => void;
    },
  ): AppendEvidenceEnvelopeResult | null {
    if (this.recorded || !this.hasTrackedFiles()) return null;
    if (!this.frozen) this.freezeAfter(projectPath);
    this.recorded = true;

    const files = [...this.files.values()]
      .sort((left, right) => left.path.localeCompare(right.path))
      .flatMap((entry) => (entry.frozen ? [entry.frozen] : []));
    const hasUnknown = files.some(
      (file) =>
        file.write_status === "unknown" || file.after_state === "unknown",
    );
    const hasChange = files.some(
      (file) =>
        file.write_status === "written" ||
        file.write_status === "same-byte-rewrite" ||
        file.changes.length > 0,
    );
    const outcome: HookRegistrationOutcome =
      options.failed || hasUnknown
        ? "failed"
        : hasChange
          ? "changed"
          : "unchanged";

    const payload: EvidencePayload = {
      operation_id: this.operationId,
      entry_point: options.entryPoint,
      action: options.action,
      outcome,
      ...(options.reviewIdentity
        ? { review_digest: sha256(options.reviewIdentity) }
        : {}),
      ...(options.hookId ? { hook_id: options.hookId } : {}),
      files: files.map((file) => ({
        path: file.path,
        agent: file.agent,
        write_status: file.write_status,
        before_state: file.before_state,
        after_state: file.after_state,
        before_sha256: file.before_sha256,
        after_sha256: file.after_sha256,
        changes: file.changes.map((change) => ({
          hook_id: change.hook_id,
          change: change.change,
          fields: change.fields,
          moved: change.moved,
        })),
      })),
    };

    const warnSink = options.onWarning;
    return recordEvidenceEvent(
      {
        producer: HOOK_REGISTRATION_PRODUCER,
        eventType: "hook.registration",
        actor: options.actor,
        projectRoot: projectPath,
        payload,
      },
      {
        onWarning: (rawMessage) => {
          const safeMessage = sanitizeLoggingWarning(rawMessage);
          if (warnSink) warnSink(safeMessage);
          else console.warn(safeMessage);
        },
      },
    );
  }
}
