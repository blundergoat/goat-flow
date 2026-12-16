/**
 * Read the fields `security compare` needs from Markdown files in `.goat-flow/logs/security/`.
 * The folder also holds assessments and notes. Files that lack the report structure or fail validation appear in `skipped` with a reason.
 *
 * A saved report can be edited. Check the fields used for comparison and leave unrelated prose out of the result.
 */
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { scrubDurableText } from "../evidence/redaction.js";
import { readProjectTextFile } from "../project-file.js";
import {
  isScanTime,
  leadFingerprint,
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
  /^(`[^`]*`(?: \(escaped\))?), lines (\d{1,15}|not known) to (\d{1,15}|not known)$/u;
const IDENTITY =
  /^`([a-f0-9]{64})`(, shared by several matches in this file)?$/u;

/** Where a reviewer left a lead when the report was saved. */
export type ReviewStatus = keyof typeof REPORT_SECTIONS;

/**
 * One lead read from a saved report.
 * Invariant: `id` was derived again from the rule, path and commit, so a report that changed one of them but not its identity is refused.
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

/** A refusal whose fixed text is safe to show; every other error becomes one general reason. */
class ReportFormatError extends Error {}

/**
 * Collect `- Label: value` lines, and refuse a repeated label because either value could be the edited one.
 *
 * @throws {ReportFormatError} when a label appears twice
 */
function labelledValues(lines: readonly string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of lines) {
    const match = FIELD_LINE.exec(line);
    if (match === null) continue;
    const [, label = "", value = ""] = match;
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
  if (match === null)
    throw new ReportFormatError("The report has a field in another format.");
  const shown = match[1] ?? "";
  const original =
    match[2] === undefined
      ? shown
      : shown.replace(/\\u([0-9a-f]{4})/gu, (_, code: string) =>
          String.fromCharCode(Number.parseInt(code, 16)),
        );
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
  if (!pattern.test(shown))
    throw new ReportFormatError("The report has a value that is not allowed.");
  return shown;
}

/**
 * Read a file or folder path; its length is capped because any other character can be part of a real name.
 *
 * @throws {ReportFormatError} when the path is too long or is not a code span
 */
function pathValue(written: string): { shown: string; original: string } {
  const path = codeValue(written);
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
  return written === NOT_KNOWN ? null : patternValue(written, pattern);
}

/**
 * Read a count; null means the report says it is not known.
 *
 * @throws {ReportFormatError} when the value is not a whole number
 */
function countValue(written: string): number | null {
  if (written === NOT_KNOWN) return null;
  if (!/^\d{1,15}$/u.test(written))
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
  if (match === undefined)
    throw new ReportFormatError("The report has a value that is not allowed.");
  return match;
}

/**
 * Read the saved identity and check it against the identity derived again from the lead's own fields.
 *
 * @throws {ReportFormatError} when the two differ, because the lead can then not be matched with other reports
 */
function readIdentity(
  written: string,
  derived: string,
): { ambiguous: boolean } {
  const identity = IDENTITY.exec(written);
  if (identity?.[1] !== derived)
    throw new ReportFormatError(
      "A lead's identity does not match its rule, path and commit.",
    );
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
  for (const [, label, allowed] of REVIEW_FIELDS[status]) {
    const { original } = codeValue(fieldValue(values, label));
    if (!original.trim())
      throw new ReportFormatError("A required review field is empty.");
    if (allowed) choice(original, allowed);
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
  if (location === null)
    throw new ReportFormatError("The report has a field in another format.");
  const path = pathValue(location[1] ?? "");
  const commit = values.has("Commit")
    ? patternValue(fieldValue(values, "Commit"), COMMIT)
    : undefined;
  const id = leadFingerprint(scanner, rule, path.original, commit);
  if (status === "verified" && !/^S-\d{2,3}$/u.test(heading))
    throw new ReportFormatError("A verified finding has no S-NN id.");
  checkReviewFields(values, status);
  return {
    id,
    rule,
    path: path.shown,
    commit,
    startLine: countValue(location[2] ?? ""),
    endLine: countValue(location[3] ?? ""),
    ...readIdentity(fieldValue(values, "Lead identity"), id),
    status,
    findingId: status === "verified" ? heading : null,
  };
}

/**
 * Read every lead below one section heading; the heading decides the review status.
 *
 * @throws {ReportFormatError} when the heading is unknown or a lead cannot be read
 */
function readSection(section: string, scanner: ScannerName): SavedLead[] {
  const [title = "", ...blocks] = section.split("\n### ");
  const heading = title.split("\n", 1)[0] ?? "";
  const status = (Object.keys(REPORT_SECTIONS) as ReviewStatus[]).find(
    (candidate) => REPORT_SECTIONS[candidate] === heading,
  );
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
  if (mode === "history" && written === HISTORY_SCOPE) return [];
  if (written === NOT_KNOWN && (mode === "files" || origin === "imported"))
    return [];
  // A stray path outside a code span must not disappear and make two different scopes look identical.
  const spans = written.match(/`[^`]+`(?: \(escaped\))?/gu);
  if (mode !== "files" || !spans || spans.join(", ") !== written)
    throw new ReportFormatError("The report has a malformed scope.");
  return spans.map((span) => pathValue(span).shown);
}

/**
 * Validate the saved timestamp even for imports. Return null for imports and unknown times so comparison cannot infer the order of those scans.
 *
 * @throws {ReportFormatError} when the time is not one goat-flow writes
 */
function readScanTime(
  values: Map<string, string>,
  origin: SavedReport["origin"],
): string | null {
  const time = optionalValue(values, "Scanned at", SCAN_TIME);
  if (time !== null && !isScanTime(time))
    throw new ReportFormatError(
      "The report has a scan time in another format.",
    );
  return origin === "imported" ? null : time;
}

/**
 * Read the summary and review sections together. Section headings supply the review status for each lead.
 *
 * @param file - file name to show for this report
 * @param text - complete Markdown text
 * @returns the scan facts and leads the report records
 * @throws {ReportFormatError} with a fixed reason when the format, required fields, lead count or identities fail validation
 */
function readReport(file: string, text: string): SavedReport {
  if (text.split("\n", 1)[0] !== REPORT_TITLE)
    throw new ReportFormatError(
      "Not a saved scanner report, such as an assessment or a note.",
    );
  const [summary = "", ...sections] = text.split("\n## ");
  const values = labelledValues(summary.split("\n"));
  if (values.get("Report format") !== `\`${REPORT_FORMAT}\``)
    throw new ReportFormatError("The report uses another format version.");
  const scannerLine = /^(semgrep|gitleaks), version (.+)$/u.exec(
    fieldValue(values, "Scanner"),
  );
  const scanner = choice(scannerLine?.[1] ?? "", ["semgrep", "gitleaks"]);
  const version = scannerLine?.[2] ?? NOT_KNOWN;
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
  return {
    file,
    origin,
    provenance: named("Provenance", ["AUTHORIZED-PREVIEW", "UNVERIFIED"]),
    state: named("State", REPORT_STATES),
    scanner,
    version: version === NOT_KNOWN ? null : patternValue(version, VERSION),
    mode,
    scope: readScope(fieldValue(values, "Scope"), mode, origin),
    scannedAt: readScanTime(values, origin),
    revision: optionalValue(values, "Revision", REVISION),
    previewDigest: optionalValue(values, "Approved preview", DIGEST),
    snapshotDigest: optionalValue(values, "Source digest", DIGEST),
    rulesDigest: optionalValue(values, "Rules digest", DIGEST),
    limitsDigest: optionalValue(values, "Limits digest", DIGEST),
    selectedFiles: countValue(fieldValue(values, "Files selected")),
    scannedFiles: countValue(fieldValue(values, "Files scanned")),
    unscannedFiles: countValue(fieldValue(values, "Files not scanned")),
    droppedEntries: countValue(fieldValue(values, "Entries dropped")),
    leads,
  };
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
  for (const name of REPORT_FOLDER) {
    folder = join(folder, name);
    const stats = lstatSync(folder, { throwIfNoEntry: false });
    if (stats === undefined) return [];
    if (!stats.isDirectory())
      throw new Error(
        `${REPORT_FOLDER.join("/")} must be an ordinary folder, not a link or a file.`,
      );
  }
  const names = readdirSync(folder)
    .filter((name) => name.endsWith(".md") && name !== "README.md")
    .sort();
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
 * @returns readable reports, and the files that could not be used
 * @throws {Error} when the folder is linked or holds too many files
 */
export function loadSavedReports(projectRoot: string): {
  reports: SavedReport[];
  skipped: SkippedFile[];
} {
  const reports: SavedReport[] = [];
  const skipped: SkippedFile[] = [];
  for (const name of reportNames(projectRoot)) {
    const file = escapeActive(scrubDurableText(name));
    try {
      const path = join(projectRoot, ...REPORT_FOLDER, name);
      reports.push(
        readReport(file, readProjectTextFile(projectRoot, path, REPORT_BYTES)),
      );
    } catch (error) {
      const reason =
        error instanceof ReportFormatError
          ? error.message
          : "Not a regular file of at most 2 MiB that can be read.";
      skipped.push({ file, reason });
    }
  }
  return { reports, skipped };
}
