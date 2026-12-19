/**
 * Read saved reports for `security compare` from `.goat-flow/logs/security/`.
 *
 * Notes, assessments and reports that fail validation appear in `skipped` with a reason.
 * A saved report can be edited. Check the fields used for comparison and leave unrelated prose out of the result.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { scrubDurableText } from "../evidence/redaction.js";
import { readProjectTextFile } from "../project-file.js";
import {
  isScanTime,
  leadFingerprint,
  markRepeats,
  RULE_NAME,
  type ScanMode,
  type ScannerName,
} from "./contract.js";
import {
  escapeActive,
  HISTORY_SCOPE,
  REPORT_BYTES,
  NOT_KNOWN,
  REPORT_FORMAT,
  REPORT_PATH_CHARACTERS,
  REPORT_SECTIONS,
  REPORT_STATES,
  REPORT_TITLE,
  REVIEW_FIELDS,
} from "./security-report.js";

const REPORT_FOLDER = [".goat-flow", "logs", "security"];
const MAX_REPORTS = 200;

const DIGEST = /^[a-f0-9]{64}$/u;
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
const REVISION = /^(?:[a-f0-9]{40}|[a-f0-9]{64}|unresolved)$/u;
const VERSION = /^\d[0-9A-Za-z.+-]{0,39}$/u;
const SCAN_TIME = /^[0-9TZ:.-]{24}$/u;
const FIELD_LINE = /^- ([A-Z][A-Za-z -]*): (.*)$/u;
// The writer escapes every backtick inside a value, so a value never holds the character that ends it.
const CODE = /^`([^`]*)`( \(escaped\))?$/u;
const LOCATION =
  /^(`[^`]*`(?: \(escaped\))?), lines (\d{1,16}|not known) to (\d{1,16}|not known)$/u;
const IDENTITY =
  /^`([a-f0-9]{64})`(, shared by several matches in this file)?$/u;

/** Where a reviewer left a lead when the report was saved. */
export type ReviewStatus = keyof typeof REPORT_SECTIONS;

/**
 * One lead read from a saved report.
 * Invariant: the saved ID must match the scanner, rule, original path and optional commit.
 * Comparison displays the escaped path but checks the ID against the path before Markdown escaping.
 */
export interface SavedLead {
  id: string;
  rule: string;
  /** Path as the report shows it, with active characters still escaped. */
  path: string;
  commit: string | undefined;
  startLine: number | null;
  endLine: number | null;
  ambiguous: boolean;
  status: ReviewStatus;
  /** S-NN id of a verified finding; null for every other status. */
  findingId: string | null;
}

/** One saved scan with the facts that decide what it can be compared with; null means the report does not know the value. */
export interface SavedReport {
  file: string;
  origin: "executed" | "imported";
  provenance: "AUTHORIZED-PREVIEW" | "UNVERIFIED";
  state: string;
  scanner: ScannerName;
  version: string | null;
  mode: ScanMode;
  scope: string[];
  scannedAt: string | null;
  revision: string | null;
  previewDigest: string | null;
  snapshotDigest: string | null;
  rulesDigest: string | null;
  limitsDigest: string | null;
  selectedFiles: number | null;
  scannedFiles: number | null;
  unscannedFiles: number | null;
  droppedEntries: number | null;
  leads: SavedLead[];
}

/** A file that could not be used, with a reason that quotes nothing from inside it. */
interface SkippedFile {
  file: string;
  reason: string;
}

/**
 * Use this error for a report problem the comparison can explain directly.
 *
 * The skipped file list shows this fixed message alongside the file name.
 * Other failures get a general reason so local paths and report text stay private.
 */
class ReportFormatError extends Error {}

/**
 * Collect `- Label: value` lines, and refuse a repeated label because either value could be the edited one.
 *
 * @throws {ReportFormatError} when a label appears twice
 */
function labelledValues(lines: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  // Read the summary or a single lead separately so labels can recur in other leads.
  for (const line of lines) {
    const match = FIELD_LINE.exec(line);
    // A reviewer can add prose without turning it into a field used for comparison.
    if (match === null) continue;
    const [, label = "", value = ""] = match;
    // If an edit left two values for the same field, skip the report instead of guessing which to trust.
    if (values.has(label))
      throw new ReportFormatError("The report repeats a field.");
    values.set(label, value);
  }
  return values;
}

/**
 * Return one field's written value, or refuse a report without it.
 *
 * @throws {ReportFormatError} when the report does not have the field
 */
function fieldValue(values: Map<string, string>, label: string): string {
  const written = values.get(label);
  // A missing label causes comparison to skip the report. Optional fields must explicitly say `not known`.
  if (written === undefined)
    throw new ReportFormatError("The report is missing a field.");
  return written;
}

/**
 * Keep the escaped text for display and undo the writer's escapes for identity checks. This cannot recover text removed by redaction.
 *
 * @throws {ReportFormatError} when the field is not one code span written by `security report`
 */
function codeValue(written: string): { shown: string; original: string } {
  const match = CODE.exec(written);
  // Refuse free text where the writer would have isolated a field in a Markdown code span.
  if (match === null)
    throw new ReportFormatError("The report has a field in another format.");
  const shown = match[1] ?? "";
  // Decode only text marked as escaped so a literal sequence in a path keeps its original meaning.
  const original =
    match[2] === undefined
      ? shown
      : shown.replace(/\\u([0-9a-f]{4})/gu, (_, code: string) =>
          String.fromCharCode(Number.parseInt(code, 16)),
        );
  // An edit that bypassed the writer's escaping could change how the review displays.
  if (escapeActive(original) !== shown)
    throw new ReportFormatError("The report has text that was not escaped.");
  return { shown, original };
}

/**
 * Read a code field whose whole value must match one fixed form.
 *
 * @throws {ReportFormatError} when the value has another form
 */
function patternValue(written: string, pattern: RegExp): string {
  const { shown } = codeValue(written);
  // If a saved digest or rule changed format, the comparison cannot rely on it to match leads.
  if (!pattern.test(shown))
    throw new ReportFormatError("The report has a value that is not allowed.");
  return shown;
}

/**
 * Check the length of the decoded path against the writer's limit. Escaping a character can make the displayed name longer.
 *
 * @throws {ReportFormatError} when the path is too long or is not a code span
 */
function pathValue(written: string): { shown: string; original: string } {
  const path = codeValue(written);
  // Skip a report with a longer path than the report writer can produce.
  if (path.original.length > REPORT_PATH_CHARACTERS)
    throw new ReportFormatError("The report has a value that is not allowed.");
  return path;
}

/**
 * Read an optional field with one fixed form; null means the report says the value is not known.
 *
 * @throws {ReportFormatError} when the field is missing or has another form
 */
function optionalValue(
  values: Map<string, string>,
  label: string,
  pattern: RegExp,
): string | null {
  const written = fieldValue(values, label);
  // Preserve an explicit unknown so an import cannot acquire approval details it never recorded.
  return written === NOT_KNOWN ? null : patternValue(written, pattern);
}

/**
 * Read a count; null means the report says it is not known.
 *
 * @throws {ReportFormatError} when the value is not a whole number
 */
function countValue(written: string): number | null {
  // A missing measurement must stay distinct from a scan that read zero files.
  if (written === NOT_KNOWN) return null;
  // A rounded line number could send a reviewer to the wrong source location.
  if (!/^\d{1,16}$/u.test(written) || !Number.isSafeInteger(Number(written)))
    throw new ReportFormatError("The report has a field in another format.");
  return Number(written);
}

/**
 * Read a field that allows only the listed values.
 *
 * @throws {ReportFormatError} when the value is not in the list
 */
function choice<Value extends string>(
  written: string,
  allowed: readonly Value[],
): Value {
  const match = allowed.find((candidate) => candidate === written);
  // A hand-edited status or mode must not put this report in the wrong comparison group.
  if (match === undefined)
    throw new ReportFormatError("The report has a value that is not allowed.");
  return match;
}

/**
 * Read the saved identity and check it against the identity derived again from the lead's own fields.
 *
 * @throws {ReportFormatError} when the saved ID would link this lead to a different identity or has an invalid format
 */
function readIdentity(
  written: string,
  derived: string,
): { ambiguous: boolean } {
  const identity = IDENTITY.exec(written);
  // Changing a path by hand can leave the lead ID pointing to the original file.
  if (identity?.[1] !== derived)
    throw new ReportFormatError(
      "A lead's identity does not match its rule, path and commit.",
    );
  // The saved marker preserves ambiguity even when the report includes just one of several matches.
  return { ambiguous: identity[2] !== undefined };
}

/**
 * A report cut off after the last lead identity can still have the right lead count. Check that the review survived too.
 *
 * @throws {ReportFormatError} when the section lacks the evidence its status requires
 */
function checkReviewFields(
  values: Map<string, string>,
  status: ReviewStatus,
): void {
  // Check the evidence required for this decision. An unresolved lead needs no justification yet.
  for (const [, label, allowed] of REVIEW_FIELDS[status]) {
    const { original } = codeValue(fieldValue(values, label));
    // An empty reason cannot support a reviewer's decision to refute a lead.
    if (!original.trim())
      throw new ReportFormatError("A required review field is empty.");
    // Explain how to correct the review without quoting the edited report.
    if (allowed && !allowed.includes(original))
      throw new ReportFormatError(
        `A verified finding requires ${label} to be ${allowed.join(" or ")}. Leave uncertain leads unresolved.`,
      );
  }
}

/**
 * Read one lead block and derive its identity again from what it shows.
 *
 * @throws {ReportFormatError} when a field is missing or the saved identity does not match it
 */
function readLead(
  heading: string,
  lines: readonly string[],
  scanner: ScannerName,
  status: ReviewStatus,
): SavedLead {
  const values = labelledValues(lines);
  const rule = patternValue(fieldValue(values, "Rule"), RULE_NAME);
  const location = LOCATION.exec(fieldValue(values, "Location"));
  // A damaged location line leaves the reviewer without a reliable way to find the match.
  if (location === null)
    throw new ReportFormatError("The report has a field in another format.");
  const path = pathValue(location[1] ?? "");
  // A files match can be tracked without a commit. Keep any supplied revision as part of its identity.
  const commit = values.has("Commit")
    ? patternValue(fieldValue(values, "Commit"), COMMIT)
    : undefined;
  const id = leadFingerprint(scanner, rule, path.original, commit);
  // Only a verified finding needs a stable S-NN label for later reference.
  if (status === "verified" && !/^S-\d{2,3}$/u.test(heading))
    throw new ReportFormatError("A verified finding has no S-NN id.");
  checkReviewFields(values, status);
  return {
    id,
    rule,
    path: path.shown,
    commit,
    // Keep unknown line numbers distinct from actual source positions when showing the latest sighting.
    startLine: countValue(location[2] ?? ""),
    endLine: countValue(location[3] ?? ""),
    ...readIdentity(fieldValue(values, "Lead identity"), id),
    status,
    // Refuted and unresolved leads stay visible without receiving a finding number.
    findingId: status === "verified" ? heading : null,
  };
}

/**
 * Read every lead below one section heading; the heading decides the review status.
 *
 * @throws {ReportFormatError} when the heading is unknown or a lead cannot be read
 */
function readSection(section: string, scanner: ScannerName): SavedLead[] {
  // An empty heading cannot tell the reader whether a lead was verified, refuted or left open.
  const [title = "", ...blocks] = section.split("\n### ");
  const heading = title.split("\n", 1)[0] ?? "";
  const status = (Object.keys(REPORT_SECTIONS) as ReviewStatus[]).find(
    (candidate) => REPORT_SECTIONS[candidate] === heading,
  );
  // A renamed section could silently change how the report classifies every lead beneath it.
  if (status === undefined)
    throw new ReportFormatError("The report has an unknown section.");
  return blocks.map((block) => {
    const [name = "", ...lines] = block.split("\n");
    return readLead(name, lines, scanner, status);
  });
}

/**
 * An empty list means either a history scan with no file paths or an unknown scope. The mode and origin distinguish these cases.
 * Older history imports used the same scope label as executed scans.
 *
 * @throws {ReportFormatError} when any part of the scope differs from the format for that mode
 */
function readScope(
  written: string,
  mode: ScanMode,
  origin: SavedReport["origin"],
): string[] {
  // The whole-history label identifies a Git scan without naming a list of files.
  if (mode === "history" && written === HISTORY_SCOPE) return [];
  // Imports cannot vouch for the original selection. A files report with unknown scope also lacks comparable paths.
  if (written === NOT_KNOWN && (mode === "files" || origin === "imported"))
    return [];
  // Read only paths written as code spans, keeping the escaped names the reviewer saw.
  const spans = written.match(/`[^`]+`(?: \(escaped\))?/gu);
  // Stray text between paths could hide a difference between two selections.
  if (mode !== "files" || !spans || spans.join(", ") !== written)
    throw new ReportFormatError("The report has a malformed scope.");
  return spans.map((span) => pathValue(span).shown);
}

/**
 * Validate the saved timestamp even for imports. An explicitly unknown time returns null.
 *
 * @throws {ReportFormatError} when the time is not one goat-flow writes
 */
function readScanTime(values: Map<string, string>): string | null {
  const time = optionalValue(values, "Scanned at", SCAN_TIME);
  // Reject an edited or impossible date before it can change the order of saved scans.
  if (time !== null && !isScanTime(time))
    throw new ReportFormatError(
      "The report has a scan time in another format.",
    );
  return time;
}

/**
 * Read the scanner and version from the same summary line. Imports can omit the version, which comparison records as null.
 * Reject a malformed scanner name so an edited report cannot default to the wrong tool.
 */
function readScanner(values: Map<string, string>) {
  const line = /^(semgrep|gitleaks), version (.+)$/u.exec(
    fieldValue(values, "Scanner"),
  );
  const scanner = choice(line?.[1] ?? "", ["semgrep", "gitleaks"]);
  const version = line?.[2] ?? NOT_KNOWN;
  return {
    scanner,
    version: version === NOT_KNOWN ? null : patternValue(version, VERSION),
  };
}

/**
 * Read the summary and review sections together. Section headings supply the review status for each lead.
 *
 * @param file - name shown in the comparison, or empty when checking the report before saving it
 * @param text - complete Markdown text
 * @returns the scan facts and leads the report records
 * @throws {ReportFormatError} with a fixed reason when the format, required fields, lead count or identities fail validation
 */
function readReport(file: string, text: string): SavedReport {
  // Normalize Windows line endings before matching the report title and splitting Markdown sections.
  text = text.replaceAll("\r\n", "\n");
  // A note in the same folder belongs on the skipped list, even if it mentions scanner fields.
  if (text.split("\n", 1)[0] !== REPORT_TITLE)
    throw new ReportFormatError(
      "Not a saved scanner report, such as an assessment or a note.",
    );
  const [summary = "", ...sections] = text.split("\n## ");
  const values = labelledValues(summary.split("\n"));
  // A different report version may give the same labels a different meaning.
  if (values.get("Report format") !== `\`${REPORT_FORMAT}\``)
    throw new ReportFormatError("The report uses another format version.");
  const { scanner, version } = readScanner(values);
  /** Read one field that is always a code span and allows only the listed values. */
  const named = <Value extends string>(
    label: string,
    allowed: readonly Value[],
  ): Value => choice(codeValue(fieldValue(values, label)).shown, allowed);
  const leads = sections.flatMap((section) => readSection(section, scanner));
  // A report that was cut short would otherwise show its missing leads as no longer reported.
  if (countValue(fieldValue(values, "Leads")) !== leads.length)
    throw new ReportFormatError(
      "The report does not hold every lead it counts.",
    );
  const origin = named("Evidence", ["executed", "imported"]);
  const mode = named("Mode", ["files", "history"]);
  // A history import can mix file and commit matches. An executed history scan always identifies the commit.
  if (
    origin === "executed" &&
    mode === "history" &&
    leads.some((lead) => lead.commit === undefined)
  )
    throw new ReportFormatError(
      "Each lead from an executed history scan needs a commit.",
    );
  const report: SavedReport = {
    file,
    origin,
    provenance: named("Provenance", ["AUTHORIZED-PREVIEW", "UNVERIFIED"]),
    state: named("State", REPORT_STATES),
    scanner,
    version,
    mode,
    scope: readScope(fieldValue(values, "Scope"), mode, origin),
    scannedAt: readScanTime(values),
    revision: optionalValue(values, "Revision", REVISION),
    previewDigest: optionalValue(values, "Approved preview", DIGEST),
    snapshotDigest: optionalValue(values, "Source digest", DIGEST),
    rulesDigest: optionalValue(values, "Rules digest", DIGEST),
    limitsDigest: optionalValue(values, "Limits digest", DIGEST),
    selectedFiles: countValue(fieldValue(values, "Files selected")),
    scannedFiles: countValue(fieldValue(values, "Files scanned")),
    unscannedFiles: countValue(fieldValue(values, "Files not scanned")),
    droppedEntries: countValue(fieldValue(values, "Entries dropped")),
    // Check the entire report across review sections, even if a reviewer removed the shared-identity label.
    leads: markRepeats(leads),
  };
  // Validate every field first. Even well-formed edits cannot establish a local run for an import.
  if (origin === "imported") {
    report.provenance = "UNVERIFIED";
    report.scope = [];
    report.scannedAt = null;
    report.revision = null;
    report.previewDigest = null;
    report.snapshotDigest = null;
    report.rulesDigest = null;
    report.limitsDigest = null;
  }
  return report;
}

/**
 * Refuse to save reviewed input when comparison would skip it.
 *
 * @param text - rendered Markdown before the create-only write
 * @returns nothing when the report can be read
 * @throws {ReportFormatError} when the rendered fields cannot be read back
 */
export function assertReadableReport(text: string): void {
  // There is no saved file name yet. Check that comparison can read the rendered fields before creating the file.
  readReport("", text);
}

/**
 * Count all `.md` entries except `README.md` before parsing, including notes that will appear in `skipped`.
 * Invariant: refuse an oversized folder as a whole so the comparison never silently omits reports beyond the limit.
 *
 * @returns names in file name order, or an empty list if the folder is absent or has no candidates
 * @throws {Error} when a folder on the way is a link, or the folder holds more files than one comparison reads
 */
function reportNames(projectRoot: string): string[] {
  let folder = projectRoot;
  // Inspect each parent before reading the next so a link cannot redirect the search outside this project.
  for (const name of REPORT_FOLDER) {
    folder = join(folder, name);
    const stats = lstatSync(folder, { throwIfNoEntry: false });
    // A project that has never saved a report can legitimately have an empty history.
    if (stats === undefined) return [];
    // A link or file in place of a folder stops comparison before any reports are read.
    if (!stats.isDirectory())
      throw new Error(
        `${REPORT_FOLDER.join("/")} must be an ordinary folder, not a link or a file.`,
      );
  }
  const names = readdirSync(folder)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort();
  // A partial history could omit the most recent scan, so too many files stop comparison entirely.
  if (names.length > MAX_REPORTS)
    throw new Error(
      `${REPORT_FOLDER.join("/")} holds ${names.length} Markdown files. A comparison reads at most ${MAX_REPORTS}, so move older ones elsewhere and try again.`,
    );
  return names;
}

/**
 * Read every saved scanner report in one project.
 * Error behavior: a file that cannot be used is returned under `skipped` with a reason, and never stops the others.
 *
 * @param projectRoot - real path of the selected project
 * @returns readable reports and skipped files. An empty reports list can mean every candidate was skipped.
 * @throws {Error} when the report folder cannot be read, a path component is a link or a file, or there are too many Markdown entries
 */
export function loadSavedReports(projectRoot: string): {
  reports: SavedReport[];
  skipped: SkippedFile[];
} {
  const reports: SavedReport[] = [];
  const skipped: SkippedFile[] = [];
  // Handle each file independently so one damaged review cannot hide a different scan.
  for (const name of reportNames(projectRoot)) {
    const file = escapeActive(scrubDurableText(name));
    try {
      const path = join(projectRoot, ...REPORT_FOLDER, name);
      reports.push(
        readReport(file, readProjectTextFile(projectRoot, path, REPORT_BYTES)),
      );
    } catch (error) {
      // A reviewer may have removed a required field or moved a file mid-read. List the reason once under `skipped`.
      const reason =
        error instanceof ReportFormatError
          ? error.message
          : "Not a regular file of at most 2 MiB that can be read.";
      skipped.push({ file, reason });
    }
  }
  return { reports, skipped };
}
