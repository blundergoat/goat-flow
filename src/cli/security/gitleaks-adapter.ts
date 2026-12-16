/**
 * Everything that is specific to Gitleaks: its fixed arguments and how its JSON report becomes leads.
 *
 * A Gitleaks finding carries the secret, the matched line, the commit author, e-mail, date and message. None of them leaves this file.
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
 * Build the one argument list goat-flow ever gives Gitleaks.
 *
 * The flags print JSON to standard output with every secret replaced, ignore `gitleaks:allow` comments and load no ignore list.
 * No `--config` is passed and neither the copy nor the sandbox supplies a Gitleaks setting, so only the program's built-in rules apply.
 * No size limit is passed either: a files selection already leaves out large files, and in history Gitleaks would skip large changes silently.
 *
 * @param mode - `files` scans the copied files; `history` scans every commit in the copied repository
 * @returns arguments that follow the scanner program
 */
export function gitleaksArguments(mode: GitleaksMode): string[] {
  return [
    mode === "files" ? "dir" : "git",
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

/** Read a positive whole line number; null means the value is unusable. */
function lineNumber(candidate: unknown): number | null {
  return typeof candidate === "number" &&
    Number.isSafeInteger(candidate) &&
    candidate > 0
    ? candidate
    : null;
}

/** Read a first and last line that make sense together; null means the range is unusable. */
function lineRange(
  entry: Record<string, unknown>,
): { startLine: number; endLine: number } | null {
  const startLine = lineNumber(entry.StartLine);
  const endLine = lineNumber(entry.EndLine);
  if (startLine === null || endLine === null || endLine < startLine)
    return null;
  return { startLine, endLine };
}

/** How one caller validates a finding's path and commit. Invariant: both must reject any text that may not be shown. */
interface LeadRules {
  /** Return the project path to show, or null to drop the finding. */
  acceptPath: (path: string) => string | null;
  /** Return the commit to keep, undefined for a files finding, or null to drop the finding. */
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
  if (
    typeof rule !== "string" ||
    typeof path !== "string" ||
    typeof commit !== "string"
  )
    return null;
  return RULE_NAME.test(rule) ? { rule, path, commit } : null;
}

/**
 * Turn one Gitleaks finding into a lead, or return null when any field fails validation.
 *
 * @param candidate - one entry of the report list
 * @param rules - checks that decide which paths and commits may be shown
 * @returns unresolved lead without the secret, match, author, e-mail, date or message
 */
function readLead(candidate: unknown, rules: LeadRules): ScannerLead | null {
  const entry = asRecord(candidate);
  const fields = entry === null ? null : textFields(entry);
  if (entry === null || fields === null) return null;
  const { rule } = fields;
  const path = rules.acceptPath(fields.path);
  const commit = rules.acceptCommit(fields.commit);
  const lines = lineRange(entry);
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
    ...(commit === undefined ? {} : { commit }),
  };
}

/** Read the report list; null means the bytes are not one complete JSON list. */
function readReport(bytes: Buffer): readonly unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(bytes.toString("utf8"));
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Turn a readable report into leads, coverage and an honest state.
 *
 * Gitleaks lists no files it read, so the scanned count stays unknown and only dropped findings make the result partial.
 */
function summarizeReport(
  report: readonly unknown[],
  rules: LeadRules,
  selectedFiles: number | null,
): ParsedScan {
  const leads: ScannerLead[] = [];
  for (const candidate of report) {
    const lead = readLead(candidate, rules);
    if (lead !== null) leads.push(lead);
  }
  const coverage: ScanCoverage = {
    ...emptyCoverage(selectedFiles),
    scannedFiles: null,
    unscannedFiles: null,
    droppedEntries: report.length - leads.length,
  };
  const reasons =
    coverage.droppedEntries > 0
      ? [
          `${coverage.droppedEntries} entries failed validation and were dropped.`,
        ]
      : [];
  const isCutShort = leads.length > SCAN_LIMITS.leads;
  if (isCutShort)
    reasons.push(`Only the first ${SCAN_LIMITS.leads} leads are listed.`);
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
 * @returns leads and coverage; any other exit, or a status that contradicts the report, returns no leads
 */
export function parseGitleaksOutput(
  output: Buffer,
  expected: GitleaksExpectations,
): ParsedScan {
  const selectedFiles = expected.selectedPaths?.size ?? null;
  /** Return an incomplete result without leads, because nothing in the output can be trusted. */
  const unusable = (state: ScanState, reason: string): ParsedScan => ({
    state,
    reasons: [reason],
    coverage: { ...emptyCoverage(selectedFiles), scannedFiles: null },
    leads: [],
  });
  if (expected.exitCode !== 0 && expected.exitCode !== LEAKS_FOUND)
    return unusable(
      "failed",
      `The scanner exited with status ${expected.exitCode ?? "unknown"}.`,
    );
  const report = readReport(output);
  if (report === null)
    return unusable("malformed", "The scanner output was not a JSON list.");
  // Gitleaks exits 3 exactly when it reports a leak, so a mismatch means the output is not what it printed for this scan.
  if (report.length > 0 !== (expected.exitCode === LEAKS_FOUND))
    return unusable(
      "malformed",
      "The scanner's exit status does not match its report.",
    );
  const prefix = `${SANDBOX_PATHS.source}/`;
  const selected = expected.selectedPaths;
  return summarizeReport(
    report,
    {
      acceptPath:
        selected === null
          ? importedPath
          : (path) => {
              const name = path.startsWith(prefix)
                ? path.slice(prefix.length)
                : null;
              return name !== null && selected.has(name) ? name : null;
            },
      acceptCommit: commitRule(expected.mode),
    },
    selectedFiles,
  );
}

/**
 * Parse a Gitleaks report a person produced elsewhere.
 *
 * Paths must be plain and project-relative. Each lead keeps its own commit when supplied, so one import can contain leads with and without commits.
 *
 * @param bytes - complete supplied report
 * @returns leads and coverage with no selection, or a malformed result without leads
 */
export function parseGitleaksReport(bytes: Buffer): ParsedScan {
  const report = readReport(bytes);
  if (report === null)
    return {
      state: "malformed",
      reasons: ["The report is not a Gitleaks JSON list."],
      coverage: { ...emptyCoverage(null), scannedFiles: null },
      leads: [],
    };
  return summarizeReport(
    report,
    {
      acceptPath: importedPath,
      acceptCommit: (commit) => {
        if (commit === "") return undefined;
        return OBJECT_ID.test(commit) ? commit : null;
      },
    },
    null,
  );
}
