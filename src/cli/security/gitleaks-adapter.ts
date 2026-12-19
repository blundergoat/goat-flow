/**
 * Prepare Gitleaks arguments for an approved scan and turn its JSON report into leads for review.
 *
 * A Gitleaks report can include secret text, the matched line and personal details about the commit author. Keep those out of the review.
 * Only a validated rule name, path, line range and, for history, the commit id become a lead.
 */
import { SANDBOX_PATHS } from "./containment.js";
import {
  asRecord,
  emptyCoverage,
  importedPath,
  leadFingerprint,
  markRepeats,
  RULE_NAME,
  SCAN_LIMITS,
  type GitleaksMode,
  type ParsedScan,
  type ScanCoverage,
  type ScannerLead,
  type ScanState,
} from "./contract.js";

/** Exit status the arguments ask Gitleaks to use when it finds a leak; 0 means none and anything else is an error. */
const LEAKS_FOUND = 3;
const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
// A path that exists nowhere in the sandbox, so Gitleaks finds no ignore list to load.
const NO_IGNORE_FILE = "/scan/none";

/** What a run expects from the scanner, taken from the approved preview. */
interface GitleaksExpectations {
  /** Scanner exit status; null when the process ended without one. */
  exitCode: number | null;
  mode: GitleaksMode;
  /** Files copied for a files scan; null for a history scan, whose paths come from commits. */
  selectedPaths: ReadonlySet<string> | null;
}

/**
 * Request redacted JSON using the program's built-in rules. Skip local settings, ignore files and `gitleaks:allow` comments.
 *
 * No size limit is passed either. File selection already excludes large files, and a scanner limit could silently skip large changes in history.
 *
 * @param mode - `files` scans the copied files and `history` follows commits reachable from the copied refs and HEAD
 * @returns arguments that follow the scanner program
 */
export function gitleaksArguments(mode: GitleaksMode): string[] {
  return [
    mode === "files" ? "dir" : "git",
    // Compare merges with their first parent while walking all branches.
    // Lowercase diff filters exclude change types. Keep type changes so a link replaced by a regular file contributes its new contents.
    ...(mode === "history"
      ? [
          "--log-opts=--full-history --all --diff-filter=uxdb --diff-merges=first-parent",
        ]
      : []),
    "--no-banner",
    "--no-color",
    "--log-level=error",
    "--report-format=json",
    "--report-path=-",
    `--exit-code=${LEAKS_FOUND}`,
    "--redact=100",
    "--ignore-gitleaks-allow",
    "--max-decode-depth=5",
    "--max-archive-depth=0",
    `--gitleaks-ignore-path=${NO_IGNORE_FILE}`,
    SANDBOX_PATHS.source,
  ];
}

/** Keep only positive line numbers that a reviewer can use without rounding. Null rules out the match. */
function lineNumber(candidate: unknown): number | null {
  return typeof candidate === "number" &&
    Number.isSafeInteger(candidate) &&
    candidate > 0
    ? candidate
    : null;
}

/** Keep a line range the reviewer can follow. Return null when the match has no usable range. */
function lineRange(
  entry: Record<string, unknown>,
): { startLine: number; endLine: number } | null {
  const startLine = lineNumber(entry.StartLine);
  const endLine = lineNumber(entry.EndLine);
  // A missing or reversed range would send the reviewer to the wrong lines.
  if (startLine === null || endLine === null || endLine < startLine)
    return null;
  return { startLine, endLine };
}

/** How one caller validates a finding's path and commit. Invariant: both must reject any text that may not be shown. */
interface LeadRules {
  /** Return the project path to show, or null to drop the finding. */
  acceptPath: (path: string) => string | null;
  /** A commit ties the lead to a revision. Undefined keeps a file-only lead, including in a mixed import. Null rejects the match. */
  acceptCommit: (commit: string) => string | undefined | null;
}

/**
 * A missing commit becomes an empty string so the caller can apply its mode rules.
 * Return null for an invalid rule name, a missing path or a non-string field.
 */
function textFields(
  entry: Record<string, unknown>,
): { rule: string; path: string; commit: string } | null {
  const { RuleID: rule, File: path, Commit: commit = "" } = entry;
  // A report can omit the commit for a files match. Other missing or non-text fields disqualify the entry.
  if (
    typeof rule !== "string" ||
    typeof path !== "string" ||
    typeof commit !== "string"
  )
    return null;
  // An invalid rule label must never be copied into a saved report.
  return RULE_NAME.test(rule) ? { rule, path, commit } : null;
}

/**
 * Turn one Gitleaks finding into a lead, or return null when any field fails validation.
 *
 * @param candidate - one entry of the report list
 * @param rules - checks that decide which paths and commits may be shown
 * @returns a lead without secret text or author details, or null to count the entry as dropped
 */
function readLead(candidate: unknown, rules: LeadRules): ScannerLead | null {
  const entry = asRecord(candidate);
  // Only a structured entry can identify a rule and path. Other values count toward incomplete coverage.
  const fields = entry === null ? null : textFields(entry);
  // A bad entry should not hide other usable leads in the same scan.
  if (entry === null || fields === null) return null;
  const { rule } = fields;
  const path = rules.acceptPath(fields.path);
  const commit = rules.acceptCommit(fields.commit);
  const lines = lineRange(entry);
  // A reviewer needs a safe path and a usable range, plus a commit for an executed history scan.
  if (path === null || commit === null || lines === null) return null;
  return {
    id: leadFingerprint("gitleaks", rule, path, commit),
    rule,
    path,
    ...lines,
    // Gitleaks rules carry no severity, so none is invented.
    severity: "UNKNOWN",
    ambiguous: false,
    status: "unresolved",
    // Only history matches with a known revision give the reviewer a commit to inspect.
    ...(commit === undefined ? {} : { commit }),
  };
}

/** Read the report list; null means the bytes are not one complete JSON list. */
function readReport(bytes: Buffer): readonly unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    // An interrupted export can end midway through a match. Report malformed JSON without showing the original text.
    return null;
  }
}

/** Validate all entries before inferring an import's mode or limiting the displayed leads. */
function acceptedLeads(
  report: readonly unknown[],
  rules: LeadRules,
): ScannerLead[] {
  const leads: ScannerLead[] = [];
  // Validate each match independently so a single broken entry cannot hide the rest of the report.
  for (const candidate of report) {
    const lead = readLead(candidate, rules);
    // Rejected entries count toward coverage gaps but never reach the review list.
    if (lead !== null) leads.push(lead);
  }
  return leads;
}

/**
 * Rejected matches make coverage partial. Exceeding the lead limit takes precedence and marks the result truncated.
 * Both reasons survive when the same report has invalid entries and too many valid leads.
 */
function summarizeReport(
  entryCount: number,
  leads: ScannerLead[],
  selectedFiles: number | null,
): ParsedScan {
  const coverage: ScanCoverage = {
    ...emptyCoverage(selectedFiles),
    scannedFiles: null,
    unscannedFiles: null,
    droppedEntries: entryCount - leads.length,
  };
  const reasons =
    coverage.droppedEntries > 0
      ? [
          `${coverage.droppedEntries} entries failed validation and were dropped.`,
        ]
      : [];
  const isCutShort = leads.length > SCAN_LIMITS.leads;
  // Warn when the visible list leaves out matches, even if every entry was valid.
  if (isCutShort)
    reasons.push(`Only the first ${SCAN_LIMITS.leads} leads are listed.`);
  // An empty list is complete only when the scanner actually reported zero matches.
  const state = reasons.length === 0 ? "complete" : "partial";
  return {
    state: isCutShort ? "truncated" : state,
    reasons,
    coverage,
    leads: markRepeats(leads).slice(0, SCAN_LIMITS.leads),
  };
}

/** Keep a history commit id and drop a finding without one; a files finding must name no commit. */
function commitRule(mode: GitleaksMode): LeadRules["acceptCommit"] {
  // An approved files scan reads the working copy, so a match claiming a commit belongs to a different kind of evidence.
  if (mode === "files") return (commit) => (commit === "" ? undefined : null);
  return (commit) => (OBJECT_ID.test(commit) ? commit : null);
}

/**
 * Parse the output of a Gitleaks scan that goat-flow ran itself.
 *
 * A files path must name a selected file. A history finding must name a commit id, and its path must pass the same check as an imported one.
 *
 * @param output - complete standard output from the sandbox
 * @param expected - exit status, scan mode and the approved files
 * @returns leads and coverage, or no leads when the exit status is missing, unexpected or inconsistent with the report
 */
export function parseGitleaksOutput(
  output: Buffer,
  expected: GitleaksExpectations,
): ParsedScan {
  // History approvals name a repository snapshot, so the number of selected files stays unknown.
  const selectedFiles = expected.selectedPaths?.size ?? null;
  /** Return an incomplete result without leads, because nothing in the output can be trusted. */
  const unusable = (state: ScanState, reason: string): ParsedScan => ({
    state,
    reasons: [reason],
    coverage: { ...emptyCoverage(selectedFiles), scannedFiles: null },
    leads: [],
  });
  // Only the two expected exit codes let a run report evidence, even if the output happens to parse.
  if (expected.exitCode !== 0 && expected.exitCode !== LEAKS_FOUND)
    return unusable(
      "failed",
      `The scanner exited with status ${expected.exitCode ?? "unknown"}.`,
    );
  const report = readReport(output);
  // Only an actual empty list can represent a scan with zero matches. Missing output is malformed.
  if (report === null)
    return unusable("malformed", "The scanner output was not a JSON list.");
  // The exit status reflects every match Gitleaks reported, including entries that fail validation below.
  if (report.length > 0 !== (expected.exitCode === LEAKS_FOUND))
    return unusable(
      "malformed",
      "The scanner's exit status does not match its report.",
    );
  const prefix = `${SANDBOX_PATHS.source}/`;
  const selected = expected.selectedPaths;
  const leads = acceptedLeads(report, {
    // History can name files removed from the working tree. A files scan must stay within the copied selection.
    acceptPath:
      selected === null
        ? importedPath
        : (path) => {
            // Strip only the private copy's prefix so reviewers see the project path they approved.
            const name = path.startsWith(prefix)
              ? path.slice(prefix.length)
              : null;
            // A match outside the approved copy cannot appear in the review list.
            return name !== null && selected.has(name) ? name : null;
          },
    acceptCommit: commitRule(expected.mode),
  });
  return summarizeReport(report.length, leads, selectedFiles);
}

/**
 * Parse a Gitleaks report a person produced elsewhere.
 *
 * Paths must be plain and project-relative. Each lead keeps its own commit when supplied, so one import can contain leads with and without commits.
 *
 * @param bytes - complete supplied report. Supply `[]` for zero matches. An empty file is malformed.
 * @returns the mode inferred from all valid entries, with a bounded review list and unknown selection
 */
export function parseGitleaksReport(
  bytes: Buffer,
): ParsedScan & { mode: GitleaksMode } {
  const report = readReport(bytes);
  // A blank or truncated export must not appear to be a successful import with no matches.
  if (report === null)
    return {
      mode: "files",
      state: "malformed",
      reasons: ["The report is not a Gitleaks JSON list."],
      coverage: { ...emptyCoverage(null), scannedFiles: null },
      leads: [],
    };
  const leads = acceptedLeads(report, {
    acceptPath: importedPath,
    /** Preserve valid revisions in a mixed import without requiring them on every match. */
    acceptCommit: (commit) => {
      // An empty commit leaves this lead tied to its file alone, even if another match names a commit.
      if (commit === "") return undefined;
      return OBJECT_ID.test(commit) ? commit : null;
    },
  });
  return {
    mode: leads.some((lead) => lead.commit !== undefined) ? "history" : "files",
    ...summarizeReport(report.length, leads, null),
  };
}
