/**
 * Share the limits, result states and lead identities used by previews, runs, imports and saved reports.
 * A result can contain zero or more leads. Only a reviewer who confirms a lead in code can turn it into a finding.
 */
import { createHash } from "node:crypto";

import { UNSAFE_SINGLE_LINE_CHARACTER } from "../terminal-safe-text.js";

/** Fixed ceilings shown in every preview. A change here changes the preview digest, so an older approval stops working. */
export const SCAN_LIMITS = {
  wallClockSeconds: 300,
  cpuSeconds: 600,
  stdoutBytes: 16 * 1024 * 1024,
  stderrBytes: 256 * 1024,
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

export const SCAN_SCHEMA = "goat-flow.security-scan.v1";

/** Scanners goat-flow knows how to preview, run and import. */
export type ScannerName = "semgrep" | "gitleaks";

/** A scan reads selected files or every commit reachable from the repository's refs. */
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
 * Null counts mean the number is not known: an import has no selection, a history scan selects commits, and Gitleaks lists no files it read.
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
 * Imports have no scan time or digests because goat-flow did not observe the scan.
 * A run with a mismatched approval keeps the rebuilt scan details but leaves `previewDigest` null.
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
  /** Leads the scan returned, so a saved report can show that its reviewer kept every one. */
  leadCount: number;
  run: ScanRunIdentity;
  /** Scanner error text that was counted and thrown away; null when nothing ran. */
  discardedErrorBytes: number | null;
  /** Private copies left by an earlier crash; empty when there is nothing to remove. */
  leftoverCopies: readonly string[];
}

/**
 * Report coverage for evidence that never reached a scanner document.
 *
 * @param selectedFiles - files chosen for the scan, or null when no selection exists
 * @returns coverage that counts every selected file as unscanned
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
 * Narrow untrusted JSON to a plain record.
 *
 * @param candidate - any parsed value
 * @returns the same value as a record, or null for a list, null or a primitive
 */
export function asRecord(candidate: unknown): Record<string, unknown> | null {
  return typeof candidate === "object" &&
    candidate !== null &&
    !Array.isArray(candidate)
    ? (candidate as Record<string, unknown>)
    : null;
}

/**
 * Normalise a path used only to count distinct files in an import. Ordinary spaces and non-English names count towards coverage.
 *
 * @param path - name listed by the scanner
 * @returns a relative name for counting, or null for an invalid path
 */
export function importedCoveragePath(path: string): string | null {
  const name = path.startsWith("./") ? path.slice(2) : path;
  if (
    name.length > MAX_PATH_CHARACTERS ||
    UNSAFE_SINGLE_LINE_CHARACTER.test(name) ||
    /[\\:]/u.test(name)
  )
    return null;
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
 * @returns the path without a leading `./`, or null when it is absolute, climbs out or uses other characters
 */
export function importedPath(path: string): string | null {
  const name = importedCoveragePath(path);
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
 * @param leads - validated leads in scanner order
 * @returns the same leads, with `ambiguous` set on each one whose identity repeats
 */
export function markRepeats(leads: readonly ScannerLead[]): ScannerLead[] {
  const counts = new Map<string, number>();
  for (const lead of leads) counts.set(lead.id, (counts.get(lead.id) ?? 0) + 1);
  return leads.map((lead) => ({
    ...lead,
    ambiguous: (counts.get(lead.id) ?? 0) > 1,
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
  if (state === "complete") return 0;
  return state === "withheld" ? 2 : 1;
}
