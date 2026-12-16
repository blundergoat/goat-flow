/**
 * Everything that is specific to Semgrep: its packaged rules, its fixed arguments and how its JSON becomes leads.
 *
 * Semgrep's messages, matched lines, variables and fixes can all contain source text, so none of them leaves this file.
 * Only a validated rule name, path, line range and severity become a lead.
 */
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";

import { getTemplatePath } from "../paths.js";
import { readProjectFileBytes } from "../project-file.js";
import {
  asRecord,
  emptyCoverage,
  leadFingerprint,
  markRepeats,
  SCAN_LIMITS,
  type ParsedScan,
  type ScanCoverage,
  type ScannerLead,
  type ScanState,
} from "./contract.js";
import { SANDBOX_PATHS } from "./containment.js";
import { isInside } from "./tool-discovery.js";

const MAX_RULE_BYTES = 256 * 1024;
const SEVERITY = /^[A-Z]{1,20}$/u;

/**
 * Packaged rules after their digest was checked.
 * `UNVERIFIED` means the goat-flow package sits inside the scanned project, which could have changed both the rules and the digest.
 */
export interface TrustedRules {
  /** Exact bytes whose digest was checked; the run mounts a copy of these, never the packaged file. */
  content: Buffer;
  source: string;
  version: string;
  license: string;
  sha256: string;
  ruleIds: string[];
  languages: string[];
  trust: "PACKAGED" | "UNVERIFIED";
}

/** What a run expects from the scanner, taken from the approved preview. */
export interface SemgrepExpectations {
  /** Scanner exit status; null when the process ended without one. */
  exitCode: number | null;
  expectedVersion: string;
  selectedPaths: ReadonlySet<string>;
  ruleIds: ReadonlySet<string>;
}

/** Keep only text entries from an untrusted value; anything else becomes an empty list. */
function textList(candidate: unknown): string[] {
  return Array.isArray(candidate)
    ? candidate.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/**
 * Read one required text field from the packaged provenance record.
 *
 * @throws {Error} when the field is absent, empty or not text
 */
function requiredText(record: Record<string, unknown>, name: string): string {
  const text = record[name];
  if (typeof text !== "string" || text === "")
    throw new Error(`The packaged rule record has no ${name}.`);
  return text;
}

/**
 * Load the rules that ship with goat-flow and refuse them when their digest does not match.
 *
 * Use the packaged rules because the scanned project controls both its own configuration and its `.goat-flow/` folder.
 *
 * @param targetRoot - real path of the scanned project, used only to decide how far the package can be trusted
 * @param folder - packaged rule folder; tests pass another one to check the digest refusal
 * @returns rule details for the preview and the run
 * @throws {Error} when a packaged file is missing, unreadable or does not match its recorded digest
 */
export function loadTrustedRules(
  targetRoot: string,
  folder = getTemplatePath("workflow/security/semgrep"),
): TrustedRules {
  const rules = readProjectFileBytes(folder, "rules.yml", MAX_RULE_BYTES);
  const record = asRecord(
    JSON.parse(
      readProjectFileBytes(folder, "provenance.json", MAX_RULE_BYTES).toString(
        "utf8",
      ),
    ),
  );
  if (record === null) throw new Error("The packaged rule record is invalid.");
  const sha256 = createHash("sha256").update(rules).digest("hex");
  if (requiredText(record, "sha256") !== sha256)
    throw new Error("The packaged rules do not match their recorded digest.");
  return {
    content: rules,
    source: requiredText(record, "source"),
    version: requiredText(record, "version"),
    license: requiredText(record, "license"),
    sha256,
    ruleIds: textList(record.ruleIds),
    languages: textList(record.languages),
    trust: isInside(targetRoot, realpathSync(folder))
      ? "UNVERIFIED"
      : "PACKAGED",
  };
}

/**
 * Build the one argument list goat-flow ever gives Semgrep.
 *
 * The flags turn off what Semgrep does by default or could take from its environment - uploads, version checks, fixes, Git and `nosemgrep` comments.
 * The rest fix the output format, worker count and limits.
 *
 * @param rulesPath - rules as seen inside the sandbox
 * @param sourcePath - copied source as seen inside the sandbox
 * @returns arguments that follow the scanner program
 */
export function semgrepArguments(
  rulesPath: string,
  sourcePath: string,
): string[] {
  return [
    "scan",
    "--config",
    rulesPath,
    "--json",
    "--metrics=off",
    "--disable-version-check",
    "--oss-only",
    "--no-autofix",
    "--no-git-ignore",
    "--disable-nosem",
    "--no-rewrite-rule-ids",
    "--jobs=1",
    "--timeout=30",
    "--timeout-threshold=0",
    `--max-memory=${SCAN_LIMITS.memoryBytes / (1024 * 1024)}`,
    `--max-target-bytes=${SCAN_LIMITS.fileBytes}`,
    "--project-root",
    sourcePath,
    sourcePath,
  ];
}

/** Read a positive line number from a scanner position; null means the position is unusable. */
function lineNumber(position: unknown): number | null {
  const line = asRecord(position)?.line;
  return typeof line === "number" && Number.isSafeInteger(line) && line > 0
    ? line
    : null;
}

/** Read a first and last line that make sense together; null means the range is unusable. */
function lineRange(
  entry: Record<string, unknown>,
): { startLine: number; endLine: number } | null {
  const startLine = lineNumber(entry.start);
  const endLine = lineNumber(entry.end);
  if (startLine === null || endLine === null || endLine < startLine)
    return null;
  return { startLine, endLine };
}

/** Keep a plain severity word; anything else could carry text that nobody validated. */
function severityWord(entry: Record<string, unknown>): string {
  const severity = asRecord(entry.extra)?.severity;
  return typeof severity === "string" && SEVERITY.test(severity)
    ? severity
    : "UNKNOWN";
}

/**
 * Turn one scanner result into a lead, or return null when any field fails validation.
 *
 * @param candidate - one entry from the scanner's `results`
 * @param rules - checks that decide which rule names and paths may be shown
 * @returns unresolved lead without any message, matched line, variable or fix
 */
function readLead(candidate: unknown, rules: LeadRules): ScannerLead | null {
  const entry = asRecord(candidate);
  if (entry === null) return null;
  const { check_id: rule, path: rawPath } = entry;
  if (typeof rule !== "string" || typeof rawPath !== "string") return null;
  const path = rules.acceptPath(rawPath);
  const lines = lineRange(entry);
  if (path === null || lines === null || !rules.acceptRule(rule)) return null;
  return {
    id: leadFingerprint("semgrep", rule, path),
    rule,
    path,
    ...lines,
    severity: severityWord(entry),
    ambiguous: false,
    status: "unresolved",
  };
}

/** Count scanner problems by level without keeping their messages, which can quote source or host paths. */
function countErrors(errors: readonly unknown[]): {
  error: number;
  warn: number;
  info: number;
} {
  const counts = { error: 0, warn: 0, info: 0 };
  for (const candidate of errors) {
    const level = asRecord(candidate)?.level;
    if (level === "info") counts.info += 1;
    else if (level === "warn") counts.warn += 1;
    // An unknown level is treated as serious, so a new scanner release cannot hide a problem.
    else counts.error += 1;
  }
  return counts;
}

/** Validated lists from one scanner document. */
interface SemgrepDocument {
  version: unknown;
  results: readonly unknown[];
  errors: readonly unknown[];
  scanned: readonly unknown[];
}

/**
 * Read the four fields goat-flow understands and ignore every other one.
 *
 * @param bytes - complete scanner output or supplied report
 * @returns document lists, or null when the JSON is incomplete or has another shape
 */
export function readSemgrepDocument(bytes: Buffer): SemgrepDocument | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const document = asRecord(parsed);
  const scanned = asRecord(document?.paths)?.scanned;
  if (
    document === null ||
    !Array.isArray(document.results) ||
    !Array.isArray(document.errors) ||
    !Array.isArray(scanned)
  ) {
    return null;
  }
  return {
    version: document.version,
    results: document.results,
    errors: document.errors,
    scanned,
  };
}

/**
 * How one caller validates names, and how many files it expected to be scanned.
 * Invariant: a displayed lead must pass both the rule and path checks. Coverage-only paths never appear in the result.
 */
interface LeadRules {
  acceptRule: (rule: string) => boolean;
  acceptPath: (path: string) => string | null;
  /** Imports count filenames that would not be safe to display. Executed scans must match the approved selection in both lists. */
  acceptScannedPath?: (path: string) => string | null;
  /** Files chosen for the scan; null when an imported report cannot say. */
  selectedFiles: number | null;
}

/** Keep the entries that pass a check and count the ones that do not. */
function keepAccepted<Kept>(
  candidates: readonly unknown[],
  accept: (candidate: unknown) => Kept | null,
): { kept: Kept[]; dropped: number } {
  const kept: Kept[] = [];
  for (const candidate of candidates) {
    const accepted = accept(candidate);
    if (accepted !== null) kept.push(accepted);
  }
  return { kept, dropped: candidates.length - kept.length };
}

/**
 * An empty list means Semgrep listed files with no warnings, errors or dropped entries.
 * Only a local run can also show that Semgrep read every selected file.
 */
function coverageGaps(coverage: ScanCoverage): string[] {
  const { scannedFiles, unscannedFiles, scannerErrors, droppedEntries } =
    coverage;
  const gaps: string[] = [];
  if (scannedFiles === 0) gaps.push("The scanner read no files.");
  if (unscannedFiles !== null && unscannedFiles > 0)
    gaps.push(`${unscannedFiles} selected files were not scanned.`);
  if (scannerErrors.error + scannerErrors.warn > 0)
    gaps.push("The scanner reported warnings or errors.");
  if (droppedEntries > 0)
    gaps.push(`${droppedEntries} entries failed validation and were dropped.`);
  return gaps;
}

/**
 * Turn one readable document into leads, coverage and an honest state.
 *
 * Zero scanned files is never complete, because a scan that read nothing proves nothing.
 *
 * @param document - lists read from the scanner document
 * @param rules - validation for this caller
 * @returns leads that passed validation, with everything left out counted
 */
export function summarizeDocument(
  document: SemgrepDocument,
  rules: LeadRules,
): ParsedScan {
  const leads = keepAccepted(document.results, (entry) =>
    readLead(entry, rules),
  );
  const countPath = rules.acceptScannedPath ?? rules.acceptPath;
  const paths = keepAccepted(document.scanned, (entry) =>
    typeof entry === "string" ? countPath(entry) : null,
  );
  const scannedFiles = new Set(paths.kept).size;
  const coverage: ScanCoverage = {
    selectedFiles: rules.selectedFiles,
    scannedFiles,
    unscannedFiles:
      rules.selectedFiles === null ? null : rules.selectedFiles - scannedFiles,
    scannerErrors: countErrors(document.errors),
    droppedEntries: leads.dropped + paths.dropped,
  };
  const reasons = coverageGaps(coverage);
  const isCutShort = leads.kept.length > SCAN_LIMITS.leads;
  if (isCutShort)
    reasons.push(`Only the first ${SCAN_LIMITS.leads} leads are listed.`);
  const state = reasons.length === 0 ? "complete" : "partial";
  return {
    state: isCutShort ? "truncated" : state,
    reasons,
    coverage,
    leads: markRepeats(leads.kept).slice(0, SCAN_LIMITS.leads),
  };
}

/**
 * Parse the output of a scan that goat-flow ran itself.
 *
 * A path must name a selected file and a rule must come from the packaged set, so hostile output cannot introduce new text.
 *
 * @param output - complete standard output from the sandbox
 * @param expected - exit status and the approved version, files and rules
 * @returns leads and coverage; any other exit, shape or version returns no leads
 */
export function parseSemgrepOutput(
  output: Buffer,
  expected: SemgrepExpectations,
): ParsedScan {
  /** Return an incomplete result without leads, because nothing in the output can be trusted. */
  const unusable = (state: ScanState, reason: string): ParsedScan => ({
    state,
    reasons: [reason],
    coverage: emptyCoverage(expected.selectedPaths.size),
    leads: [],
  });
  if (expected.exitCode !== 0)
    return unusable(
      "failed",
      `The scanner exited with status ${expected.exitCode ?? "unknown"}.`,
    );
  const document = readSemgrepDocument(output);
  if (document === null)
    return unusable("malformed", "The scanner output was not complete JSON.");
  if (document.version !== expected.expectedVersion)
    return unusable(
      "malformed",
      "The scanner reported a version that differs from its installation.",
    );
  const prefix = `${SANDBOX_PATHS.source}/`;
  return summarizeDocument(document, {
    acceptRule: (rule) => expected.ruleIds.has(rule),
    acceptPath: (path) => {
      const name = path.startsWith(prefix) ? path.slice(prefix.length) : path;
      return expected.selectedPaths.has(name) ? name : null;
    },
    selectedFiles: expected.selectedPaths.size,
  });
}
