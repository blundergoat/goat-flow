/**
 * Share the limits, result states and lead identities used by previews, runs, imports and saved reports.
 *
 * A completed scan can return no leads. Its exit status alone cannot tell you whether the project is safe.
 * Only a reviewer who checks a lead in the code can turn it into a finding.
 */
import { createHash } from "node:crypto";

import { UNSAFE_SINGLE_LINE_CHARACTER } from "../terminal-safe-text.js";

/** Fixed ceilings shown in every preview. A change here changes the preview digest, so an older approval stops working. */
export const SCAN_LIMITS = {
  wallClockSeconds: 300,
  cpuSeconds: 600,
  stdoutBytes: 16 * 1024 * 1024,
  stderrBytes: 256 * 1024,
  // The directory limit includes excluded entries. The file and byte limits apply only to selected files.
  directoryEntries: 100_000,
  files: 5_000,
  totalBytes: 64 * 1024 * 1024,
  fileBytes: 1_000_000,
  memoryBytes: 4 * 1024 * 1024 * 1024,
  processes: 64,
  scratchBytes: 256 * 1024 * 1024,
  leads: 1_000,
} as const;

/** Limits in force for one scan; tests tighten single values to reach a ceiling quickly. */
export type ScanLimits = Readonly<Record<keyof typeof SCAN_LIMITS, number>>;

/** Identifies the run and import results that `security report` can read. */
export const SCAN_SCHEMA = "goat-flow.security-scan.v1";

/** Scanners goat-flow knows how to preview, run and import. */
export type ScannerName = "semgrep" | "gitleaks";

/** A scan reads selected files or the Git history reachable from the repository's refs and HEAD. */
export type ScanMode = "files" | "history";

/** Gitleaks supports both scan modes. */
export type GitleaksMode = ScanMode;

/** Rule names a lead may carry: letters, digits, dots, dashes and underscores, so a name cannot hold prose or markup. */
export const RULE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u;

// Letters, digits and the few symbols common in source paths. Everything else could carry prose, markup or a second path style.
const PATH_SEGMENT = /^[A-Za-z0-9_.@+$()[\]-]+$/u;
const MAX_PATH_CHARACTERS = 512;

/** Largest report a person may supply instead of running a scan, equal to the output ceiling of a real run. */
export const IMPORT_BYTES = SCAN_LIMITS.stdoutBytes;

/** How far the evidence got. Only `complete` exits 0, and even that says nothing about whether the code is safe. */
export type ScanState =
  | "complete"
  | "partial"
  | "unavailable"
  | "unsupported"
  | "withheld"
  | "failed"
  | "malformed"
  | "timed-out"
  | "cancelled"
  | "truncated";

/**
 * One scanner match with the location a reviewer needs to check it.
 * Invariant: every lead starts unresolved. Only a reviewer can verify or refute it in a saved report.
 */
export interface ScannerLead {
  id: string;
  rule: string;
  path: string;
  startLine: number;
  endLine: number;
  severity: string;
  /** True when several matches share this identity, so one cannot be tracked apart from the others. */
  ambiguous: boolean;
  status: "unresolved";
  /** Commit attached to this match when known. An imported history report can also include matches without a commit. */
  commit?: string;
}

/**
 * What the evidence covered.
 * A null count means the measurement is unknown. Imports and history scans have no selected file count.
 * Gitleaks reports matches without listing the files it read.
 */
export interface ScanCoverage {
  selectedFiles: number | null;
  scannedFiles: number | null;
  unscannedFiles: number | null;
  scannerErrors: { error: number; warn: number; info: number };
  /** Rejected matches and, for Semgrep, invalid entries in the list of scanned paths. */
  droppedEntries: number;
}

/** Evidence read from one scanner document, before run details are added. */
export interface ParsedScan {
  state: ScanState;
  reasons: string[];
  coverage: ScanCoverage;
  leads: ScannerLead[];
}

/**
 * Identity of one scan.
 *
 * Imports have no scan time or digests because goat-flow did not observe the scan.
 * A digest mismatch or a failed program copy leaves `previewDigest` null even when the preview details are known.
 */
interface ScanRunIdentity {
  scanner: ScannerName;
  mode: ScanMode;
  version: string | null;
  scope: readonly string[];
  snapshotDigest: string | null;
  rulesDigest: string | null;
  limitsDigest: string | null;
  previewDigest: string | null;
  revision: string;
  /** UTC time goat-flow recorded the result, which orders saved reports; null for an import, whose scan time is unknown. */
  scannedAt: string | null;
  provenance: "AUTHORIZED-PREVIEW" | "UNVERIFIED";
}

/**
 * Complete machine-readable result of `security run` or `security import`.
 * Invariant: no field holds scanner text, source text or a value that failed validation.
 */
export interface SecurityScanResult extends ParsedScan {
  schemaVersion: typeof SCAN_SCHEMA;
  evidenceUse: "lead-only";
  /** `executed` identifies the run command, including attempts withheld before the scanner started. */
  origin: "executed" | "imported";
  /** Number of leads retained after validation and truncation. The reviewer must account for each one when saving the report. */
  leadCount: number;
  run: ScanRunIdentity;
  /** Bytes of scanner error text discarded by this command. Null means the command recorded no scanner error count, as with an import. */
  discardedErrorBytes: number | null;
  /** Earlier private copies found when opening the workspace. An empty list can also mean this command never opened one. */
  leftoverCopies: readonly string[];
}

/**
 * Report coverage for evidence that never reached a scanner document.
 *
 * @param selectedFiles - files chosen for the scan, or null when no selection exists
 * @returns zero scanned files, with the unscanned count left unknown if no file count was supplied
 */
export function emptyCoverage(selectedFiles: number | null): ScanCoverage {
  return {
    selectedFiles,
    scannedFiles: 0,
    unscannedFiles: selectedFiles,
    scannerErrors: { error: 0, warn: 0, info: 0 },
    droppedEntries: 0,
  };
}

/**
 * Hash one value whose key order is fixed by the code that builds it.
 *
 * @param boundFields - JSON-compatible record or list; callers build it in a constant order so equal inputs give equal digests
 * @returns lowercase SHA-256 hex digest
 */
export function canonicalDigest(boundFields: unknown): string {
  return createHash("sha256").update(JSON.stringify(boundFields)).digest("hex");
}

/**
 * Check whether a scanner or saved report supplied an object whose fields the caller can validate.
 *
 * @param candidate - any parsed value
 * @returns the object to inspect, or null when the caller must reject this value as a record
 */
export function asRecord(candidate: unknown): Record<string, unknown> | null {
  return typeof candidate === "object" &&
    candidate !== null &&
    !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : null;
}

/**
 * Normalize a reported path before counting scanned files or checking whether it can identify a lead.
 * Paths with spaces or non-ASCII characters count toward Semgrep coverage even when the stricter lead check rejects them.
 *
 * @param path - scanner path, including any leading `./`. An empty name cannot identify a scanned file.
 * @returns a relative name for the coverage count, or null to exclude an unusable entry
 */
export function importedCoveragePath(path: string): string | null {
  const name = path.startsWith("./") ? path.slice(2) : path;
  // A path with control characters or ambiguous separators cannot count as a distinct project file.
  if (
    name.length > MAX_PATH_CHARACTERS ||
    UNSAFE_SINGLE_LINE_CHARACTER.test(name) ||
    /[\\:]/u.test(name)
  )
    return null;
  // Reject missing names and directory shortcuts so the same file cannot inflate coverage through alternate spellings.
  return name
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..")
    ? name
    : null;
}

/**
 * Accept a plain project-relative path from an untrusted report or a history scan.
 *
 * @param path - path exactly as the report wrote it
 * @returns the path without a leading `./`, or null to drop a match whose path cannot be shown safely
 */
export function importedPath(path: string): string | null {
  const name = importedCoveragePath(path);
  // A name that cannot count toward coverage also cannot identify a lead for review.
  if (name === null) return null;
  const isPlain = name
    .split("/")
    .every((segment) => PATH_SEGMENT.test(segment));
  // `[text](target)` is made of allowed characters but is also a Markdown link, so that pairing is refused.
  return isPlain && !name.includes("](") ? name : null;
}

/**
 * Mark every lead that shares its identity with another one in the same result.
 * Both parsers do this before limiting the list. A lead still has an ambiguous identity if its only duplicate falls beyond the limit.
 *
 * @param leads - validated leads in scanner order, possibly empty if the scan found no usable matches
 * @returns the same leads in order, marking every repeated identity as ambiguous
 */
export function markRepeats<Lead extends Pick<ScannerLead, "id" | "ambiguous">>(
  leads: readonly Lead[],
): Lead[] {
  const counts = new Map<string, number>();
  // Count all matches before the display limit hides any duplicates.
  for (const lead of leads) counts.set(lead.id, (counts.get(lead.id) ?? 0) + 1);
  return leads.map((lead) => ({
    ...lead,
    // Keep an earlier ambiguity warning even when only one match remains in this list.
    ambiguous: lead.ambiguous || (counts.get(lead.id) ?? 0) > 1,
  }));
}

/**
 * Give one lead an identity that survives moved lines and changed source.
 *
 * The identity includes the scanner, rule and path. Moving a match to another line preserves its identity, while renaming the file changes it.
 * A commit, when supplied, distinguishes matches of the same rule in the same file across revisions.
 *
 * @param scanner - scanner that reported the match
 * @param rule - rule name after validation
 * @param path - project-relative path after validation
 * @param commit - commit attached to a history match, omitted for file scans and imports that lack it
 * @returns lowercase SHA-256 hex identity
 */
export function leadFingerprint(
  scanner: string,
  rule: string,
  path: string,
  commit?: string,
): string {
  // Without a commit, reviewers can follow a match across revisions by scanner, rule and file.
  return canonicalDigest(
    commit === undefined
      ? [scanner, rule, path]
      : [scanner, rule, path, commit],
  );
}

/**
 * Accept only the exact UTC form goat-flow writes, so text order is also time order.
 *
 * @param text - scan time from a result or a saved report
 * @returns true for a real moment written like `2026-12-16T05:00:00.000Z`
 */
export function isScanTime(text: string): boolean {
  const moment = new Date(text);
  return !Number.isNaN(moment.getTime()) && moment.toISOString() === text;
}

/**
 * Map a result to the exit status a script checks.
 *
 * @param state - how far the evidence got
 * @returns 0 for complete evidence, 2 for a refusal and 1 for every other incomplete result
 */
export function exitCodeForState(state: ScanState): number {
  // A complete scan exits successfully even when the reviewer still has leads to check.
  if (state === "complete") return 0;
  return state === "withheld" ? 2 : 1;
}
