/**
 * Turn a reviewed scan result into one Markdown report under `.goat-flow/logs/security/`.
 *
 * The report quotes and escapes free text so project paths and review notes stay inside their Markdown fields.
 * A verified finding needs every S-NN field, CONFIRMED confidence and OBSERVED evidence.
 */
import { relative, resolve, sep } from "node:path";

import { writeCreateOnlyFile } from "../evidence/create-only-file.js";
import { scrubDurableText } from "../evidence/redaction.js";
import {
  asRecord,
  isScanTime,
  leadFingerprint,
  SCAN_LIMITS,
  SCAN_SCHEMA,
} from "./contract.js";

/** First line of every saved report; a comparison lists any file without it as skipped. */
export const REPORT_TITLE = "# Local scanner review";
/** Names the exact line layout that a comparison reads back, so a later layout is never misread as this one. */
export const REPORT_FORMAT = "goat-flow.security-report.v1";
/** Section headings by review status; a saved lead's status is the section that holds it. */
export const REPORT_SECTIONS = {
  verified: "Verified findings",
  refuted: "Refuted leads",
  unresolved: "Unresolved leads",
} as const;
/** Text shown where goat-flow does not know a value. */
export const NOT_KNOWN = "not known";
/** The reader and writer share a limit on the final Markdown, including the trailing newline. */
export const REPORT_BYTES = 2 * 1024 * 1024;
/** Maximum length of a path before Markdown escaping, shared with the comparison reader. */
export const REPORT_PATH_CHARACTERS = 1_024;
/** Scope label for an executed history scan. An imported history report has unknown coverage. */
export const HISTORY_SCOPE =
  "every commit reachable from the repository's refs";

const MAX_FIELD_CHARACTERS = 2_000;
const REPORT_PATH =
  /^\.goat-flow\/logs\/security\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.md$/u;
const SCANNERS = ["semgrep", "gitleaks"];
const MODES = ["files", "history"];
const COMMIT = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
/** States a result can have, in the words a saved report uses. */
export const REPORT_STATES = [
  "complete",
  "partial",
  "unavailable",
  "unsupported",
  "withheld",
  "failed",
  "malformed",
  "timed-out",
  "cancelled",
  "truncated",
];

// Backticks end a code span; backslashes make escapes ambiguous; the rest can hide, reorder or split displayed text.
const ACTIVE_CHARACTER = /[`\\\p{C}\p{Zl}\p{Zp}]|[^\S ]/gu;

type ReviewFields = ReadonlyArray<
  readonly [name: string, label: string, allowed: readonly string[] | null]
>;

const FINDING_FIELDS: ReviewFields = [
  ["anchor", "Anchor", null],
  ["authority", "Authority", null],
  ["asset", "Asset", null],
  ["entryToSink", "Entry to sink", null],
  ["trustBoundary", "Trust boundary", null],
  ["preconditions", "Preconditions", null],
  // Both the writer and the comparison reader must keep uncertain leads out of Verified findings.
  ["confidence", "Confidence", ["CONFIRMED"]],
  ["evidenceStatus", "Evidence status", ["OBSERVED"]],
  [
    "exploitStatus",
    "Exploit status",
    ["DEMONSTRATED", "REACHABLE", "UNPROVEN", "NOT-APPLICABLE"],
  ],
  [
    "findingType",
    "Finding type",
    ["VULNERABILITY", "MISCONFIGURATION", "CONTROL-GAP"],
  ],
  [
    "riskDisposition",
    "Risk disposition",
    ["OPEN", "ACCEPTED-RISK", "NEEDS-DECISION"],
  ],
  ["severity", "Severity", ["Critical", "High", "Medium", "Low"]],
  [
    "proofClass",
    "Proof class",
    ["RUNTIME", "CONTRACT-GREP", "STATIC", "NOT-REPRODUCED"],
  ],
  ["evidenceNeeded", "Evidence needed", null],
  ["blastRadius", "Blast radius", null],
  ["remediation", "Recommended remediation", null],
  ["proofOfFix", "Proof of fix", null],
  ["exceptionAuthority", "Exception authority", null],
];

/** Both saving and reading a review require these fields in its section. A null list allows free text. */
export const REVIEW_FIELDS: Record<keyof typeof REPORT_SECTIONS, ReviewFields> =
  {
    verified: FINDING_FIELDS,
    refuted: [
      ["reason", "Reason", null],
      ["anchor", "Anchor", null],
    ],
    // A reviewer can leave a lead open without supplying a finding or a reason for dismissal.
    unresolved: [],
  };

/** One validated lead, ready to render in the section its reviewer chose. */
interface ReviewedLead {
  status: "verified" | "refuted" | "unresolved";
  lines: string[];
  findingId: string | null;
}

/**
 * Escape every character that could end a code span or hide, reorder or split displayed text.
 *
 * @param text - scrubbed text from a project, a scanner or a reviewer
 * @returns one line whose only backslashes start JSON string escapes
 */
export function escapeActive(text: string): string {
  return text.replace(ACTIVE_CHARACTER, (character) =>
    // Characters outside the basic range take two escapes, exactly as JSON writes them.
    Array.from(
      { length: character.length },
      (_, index) =>
        `\\u${character.charCodeAt(index).toString(16).padStart(4, "0")}`,
    ).join(""),
  );
}

/**
 * Show untrusted text as one inert code span.
 *
 * Credentials are removed before escaping, because an escaped character could hide one from the scrubber.
 *
 * @param text - validated field text
 * @returns code span on one line, marked when its characters were escaped
 */
function inertCode(text: string): string {
  const scrubbed = scrubDurableText(text);
  const escaped = escapeActive(scrubbed);
  return escaped === scrubbed ? `\`${escaped}\`` : `\`${escaped}\` (escaped)`;
}

/**
 * Read one required text field.
 *
 * @throws {Error} when the field is missing, blank, too long or outside the allowed values
 */
function requiredField(
  record: Record<string, unknown> | null,
  name: string,
  allowed: readonly string[] | null = null,
): string {
  const text = record?.[name];
  // A blank answer leaves the review incomplete, just like an omitted field.
  if (typeof text !== "string" || text.trim() === "")
    throw new Error(`The report input is missing ${name}.`);
  // Ask the reviewer to shorten the field rather than silently cutting off evidence.
  if (text.length > MAX_FIELD_CHARACTERS)
    throw new Error(
      `The report input field ${name} exceeds ${MAX_FIELD_CHARACTERS} characters.`,
    );
  // Fields such as severity use a fixed vocabulary. A free-text explanation belongs in the supporting evidence.
  if (allowed !== null && !allowed.includes(text))
    throw new Error(`${name} must be one of: ${allowed.join(", ")}.`);
  return text;
}

/** Show a digest or other optional text, or say plainly that goat-flow does not know it. */
function optionalField(
  record: Record<string, unknown> | null,
  name: string,
): string {
  // A missing value appears as unknown. A supplied value still has to pass the field checks.
  return record?.[name] === null || record?.[name] === undefined
    ? NOT_KNOWN
    : inertCode(requiredField(record, name));
}

/**
 * Show the recorded result time, or `not known` when the input omits it. Saving a review never supplies a new scan time.
 *
 * @throws {Error} when the time is not in the form goat-flow writes
 */
function scanTimeField(run: Record<string, unknown> | null): string {
  const shown = optionalField(run, "scannedAt");
  // An edited timestamp could make an older report appear to supersede a newer scan.
  if (shown !== NOT_KNOWN && !isScanTime(requiredField(run, "scannedAt")))
    throw new Error(
      "scannedAt must be a UTC time such as 2026-12-16T05:00:00.000Z.",
    );
  return shown;
}

/** Show a count from the result, or say that it is not known. */
function countField(
  record: Record<string, unknown> | null,
  name: string,
): string {
  const count = record?.[name];
  // A missing or unusable count must not look like a measured zero.
  return typeof count === "number" && Number.isSafeInteger(count) && count >= 0
    ? String(count)
    : NOT_KNOWN;
}

/**
 * Render the evidence supporting a finding or a refutation.
 *
 * @throws {Error} when a review field is missing or invalid, including uncertain evidence for a verified finding
 */
function reviewLines(
  status: "verified" | "refuted",
  review: Record<string, unknown> | null,
): string[] {
  return REVIEW_FIELDS[status].map(
    ([name, label, allowed]) =>
      `- ${label}: ${inertCode(requiredField(review, name, allowed))}`,
  );
}

/**
 * An executed history scan must identify the commit for every lead.
 * File scans and imported reports can include leads without a commit, in which case this returns undefined.
 *
 * @throws {Error} when a required commit is missing or a supplied ID is not 40 or 64 lowercase hexadecimal characters
 */
function leadCommit(
  lead: Record<string, unknown> | null,
  required: boolean,
): string | undefined {
  if (!required && lead?.commit === undefined) return undefined;
  const commit = requiredField(lead, "commit");
  // A branch name or abbreviated commit would leave reviewers unsure which revision to inspect.
  if (!COMMIT.test(commit))
    throw new Error("A lead's commit must be a 40- or 64-character id.");
  return commit;
}

/**
 * Check the lead id against the scanner, rule, path and optional commit before saving the review.
 *
 * @throws {Error} when a field is missing or malformed, or the id does not match
 */
function leadIdentity(
  lead: Record<string, unknown> | null,
  scanner: string,
  requireCommit: boolean,
) {
  const rule = requiredField(lead, "rule");
  const path = requiredField(lead, "path");
  // A clipped path could attach a review to the wrong file. Refuse it instead of shortening it.
  if (path.length > REPORT_PATH_CHARACTERS)
    throw new Error("The lead path is too long for a saved report.");
  // Comparison recomputes the id from the saved fields. Redacting either value would make the report unreadable on the next comparison.
  if (scrubDurableText(path) !== path || scrubDurableText(rule) !== rule)
    throw new Error(
      "Redaction would change a lead's rule or path. The report could not preserve its identity.",
    );
  const id = requiredField(lead, "id");
  const commit = leadCommit(lead, requireCommit);
  // Changing a path during review could attach the decision to a different match.
  if (id !== leadFingerprint(scanner, rule, path, commit))
    throw new Error("A lead's id does not match its rule, path and commit.");
  return { rule, path, id, commit };
}

/**
 * Validate one lead and render it for the section its status selects.
 * Invariant: a lead never becomes a finding through its status alone; every S-NN field must be present.
 *
 * @throws {Error} when the identity, status or required review fields are invalid
 */
function reviewLead(
  candidate: unknown,
  scanner: string,
  requireCommit: boolean,
): ReviewedLead {
  // Treat a missing lead record as missing required fields so the review cannot silently lose a match.
  const lead = asRecord(candidate) ?? {};
  const { rule, path, id, commit } = leadIdentity(lead, scanner, requireCommit);
  const status = requiredField(lead, "status", [
    "verified",
    "refuted",
    "unresolved",
  ]) as ReviewedLead["status"];
  const lines = [
    `- Rule: ${inertCode(rule)}`,
    `- Location: ${inertCode(path)}, lines ${countField(lead, "startLine")} to ${countField(lead, "endLine")}`,
    // Omit the commit line for a lead with no known revision.
    ...(commit === undefined ? [] : [`- Commit: \`${commit}\``]),
    `- Scanner severity: ${optionalField(lead, "severity")}`,
    `- Lead identity: \`${id}\`${lead.ambiguous === true ? ", shared by several matches in this file" : ""}`,
  ];
  // An open lead stays in the report with its scanner details and no reviewer verdict.
  if (status === "unresolved") return { status, lines, findingId: null };
  const review = asRecord(
    status === "verified" ? lead.finding : lead.refutation,
  );
  // A refutation needs a reason and an anchor. Only a verified finding gets a numbered heading.
  const findingId = status === "verified" ? requiredField(review, "id") : null;
  // Reject a label the comparison reader would not recognize as a finding.
  if (findingId !== null && !/^S-\d{2,3}$/u.test(findingId))
    throw new Error("A finding id must look like S-01.");
  return {
    status,
    findingId,
    lines: [...lines, ...reviewLines(status, review)],
  };
}

/** Render one review section, or nothing when no lead belongs in it. */
function leadSection(
  title: string,
  note: string,
  leads: readonly ReviewedLead[],
): string[] {
  // Show only sections with evidence so an empty heading cannot suggest a review took place.
  if (leads.length === 0) return [];
  return [
    "",
    `## ${title}`,
    "",
    note,
    ...leads.flatMap((lead, index) => [
      "",
      // Open and refuted leads use their position within this section, leaving S-NN labels for verified findings.
      `### ${lead.findingId ?? `Lead ${index + 1}`}`,
      "",
      ...lead.lines,
    ]),
  ];
}

/**
 * Separate scanner details from the scope, time and approval of a local run.
 * An import can name the scanner and version. Only an executed history scan requires a commit on every lead.
 */
function reportSource(document: Record<string, unknown>) {
  const run = asRecord(document.run);
  const scanner = requiredField(run, "scanner", SCANNERS);
  const origin = requiredField(document, "origin", ["executed", "imported"]);
  const mode = requiredField(run, "mode", MODES);
  // Reviewed JSON can be edited. An import never establishes a local execution or approval.
  const execution = origin === "executed" ? run : null;
  const provenance = execution
    ? requiredField(execution, "provenance", [
        "AUTHORIZED-PREVIEW",
        "UNVERIFIED",
      ])
    : "UNVERIFIED";
  return {
    scanner,
    run,
    origin,
    mode,
    execution,
    provenance,
    requireCommit: origin === "executed" && mode === "history",
  };
}

/**
 * Record the scope, approval and coverage that a later comparison uses to decide whether a missing lead means anything.
 *
 * @throws {Error} when a required scan field or a scope path cannot be represented in a saved report
 */
function summaryLines(
  document: Record<string, unknown>,
  source: ReturnType<typeof reportSource>,
): string[] {
  const { scanner, run, origin, mode, execution, provenance } = source;
  const coverage = asRecord(document.coverage);
  const state = requiredField(document, "state", REPORT_STATES);
  // Without a list of paths, a files report can show only an unknown scope.
  const scope = Array.isArray(execution?.scope) ? execution.scope : [];
  // A blank or oversized path would leave a later comparison without a reliable file selection.
  if (
    mode === "files" &&
    scope.some(
      (path) =>
        typeof path !== "string" ||
        !path ||
        path.length > REPORT_PATH_CHARACTERS,
    )
  )
    throw new Error(
      "The report scope needs non-empty paths of at most 1,024 characters.",
    );
  // A commit on an imported lead identifies that match alone. It cannot establish how much history the original scan covered.
  let scopeText = NOT_KNOWN;
  // Use scope details only for runs goat-flow prepared itself.
  if (origin === "executed") {
    // History covers reachable commits, so it has no list of selected working files.
    if (mode === "history") scopeText = HISTORY_SCOPE;
    // Keep a missing file list unknown instead of implying that the user selected the whole project.
    else if (scope.length > 0)
      scopeText = scope.map((path) => inertCode(String(path))).join(", ");
  }
  return [
    `- Report format: \`${REPORT_FORMAT}\``,
    `- Scanned at: ${scanTimeField(execution)}`,
    `- Evidence: \`${origin}\``,
    `- Provenance: \`${provenance}\``,
    `- State: \`${state}\``,
    `- Conclusion: ${state === "complete" ? "evidence only" : "`coverage-degraded`"}`,
    `- Scanner: ${scanner}, version ${optionalField(run, "version")}`,
    `- Mode: \`${mode}\``,
    `- Scope: ${scopeText}`,
    `- Revision: ${optionalField(execution, "revision")}`,
    `- Source digest: ${optionalField(execution, "snapshotDigest")}`,
    `- Rules digest: ${optionalField(execution, "rulesDigest")}`,
    `- Limits digest: ${optionalField(execution, "limitsDigest")}`,
    `- Approved preview: ${optionalField(execution, "previewDigest")}`,
    `- Files selected: ${countField(coverage, "selectedFiles")}`,
    `- Files scanned: ${countField(coverage, "scannedFiles")}`,
    `- Files not scanned: ${countField(coverage, "unscannedFiles")}`,
    `- Entries dropped: ${countField(coverage, "droppedEntries")}`,
    `- Leads: ${countField(document, "leadCount")}`,
  ];
}

/** Add the response steps that apply specifically to a confirmed credential exposure. */
function remediationLines(scanner: string): string[] {
  // A credential can remain usable after its file or commit disappears, so Gitleaks reviews put rotation first.
  if (scanner === "gitleaks")
    return [
      "",
      "Rotate or revoke every credential a confirmed lead shows before anything else, and treat it as exposed: it reached a file or a commit that others may have copied.",
      "Removing it from history is a separate decision for the repository's owner, because rewriting history changes every clone and does not withdraw copies already made.",
    ];
  // Other scanners keep the reviewer's own remediation guidance without a credential warning.
  return [];
}

/**
 * Render one reviewed result as Markdown without writing it.
 * Invariant: every lead in the scan must appear in the review, including any the reviewer refuted.
 *
 * @param candidate - JSON from `security run` or `security import`, with reviewer fields added to its leads
 * @returns complete report text without a trailing newline
 * @throws {Error} when the input or review is invalid, or the finished report exceeds the comparison reader's byte limit
 */
export function renderSecurityReport(candidate: unknown): string {
  const document = asRecord(candidate);
  // A raw scanner export needs `security import` before its leads can be reviewed and saved.
  if (document?.schemaVersion !== SCAN_SCHEMA)
    throw new Error(`The report input must use schema ${SCAN_SCHEMA}.`);
  const { leads } = document;
  // An explicit empty list can record a scan with no leads. A missing or oversized list prevents saving the review.
  if (!Array.isArray(leads) || leads.length > SCAN_LIMITS.leads)
    throw new Error(
      `The report input must list at most ${SCAN_LIMITS.leads} leads.`,
    );
  // A shorter list would save a report that says the scanner found less than it did, and a later comparison would trust it.
  if (document.leadCount !== leads.length)
    throw new Error(
      `The report input lists ${leads.length} leads, which does not match its leadCount. Keep every lead, and mark one that does not apply as refuted with its reason.`,
    );
  const source = reportSource(document);
  const { scanner, requireCommit } = source;
  const reviewed = leads.map((lead) =>
    reviewLead(lead, scanner, requireCommit),
  );
  // Only numbered findings can collide. Unresolved and refuted leads have no S-NN ID.
  const findingIds = reviewed.flatMap((lead) => lead.findingId ?? []);
  // Two findings sharing an ID would make a later reference to that decision ambiguous.
  if (new Set(findingIds).size !== findingIds.length)
    throw new Error("Each finding needs its own S-NN id.");
  /** Select the leads that a reviewer placed in one section. */
  const withStatus = (status: ReviewedLead["status"]): ReviewedLead[] =>
    reviewed.filter((lead) => lead.status === status);
  const report = [
    REPORT_TITLE,
    "",
    "A scanner lead is not a finding until a reviewer confirms it in code. This report does not clear the code.",
    "Text marked (escaped) uses JSON string escapes for characters that could change how this page displays.",
    "",
    ...summaryLines(document, source),
    ...remediationLines(scanner),
    // When there are no leads, tell readers whether the scan finished before they interpret the empty result.
    ...(reviewed.length === 0
      ? [
          "",
          document.state === "complete"
            ? "The scanner returned no leads. That does not show the code is safe."
            : "This incomplete result contains no leads. It cannot show what a complete scan would find.",
        ]
      : []),
    ...leadSection(
      REPORT_SECTIONS.verified,
      "A reviewer confirmed these leads in code.",
      withStatus("verified"),
    ),
    ...leadSection(
      REPORT_SECTIONS.refuted,
      "A reviewer showed that these leads do not apply.",
      withStatus("refuted"),
    ),
    ...leadSection(
      REPORT_SECTIONS.unresolved,
      "Nobody has confirmed or refuted these leads.",
      withStatus("unresolved"),
    ),
  ];
  // inertCode scrubs each free-text field before adding delimiters. A second scrub can consume a closing backtick.
  const markdown = report.join("\n");
  // The create-only writer adds one final newline. Count it after redaction and Markdown escaping have changed the byte length.
  if (Buffer.byteLength(markdown) + 1 > REPORT_BYTES)
    throw new Error(
      "The saved report would exceed 2 MiB. Shorten the review text or scan a narrower scope.",
    );
  return markdown;
}

/**
 * Refuse any destination except one Markdown file in the security log folder; the writer later refuses a file that already exists.
 *
 * @param projectPath - absolute project path
 * @param outputPath - requested report path. An empty path resolves to the working directory and fails the file check.
 * @returns nothing when the path is allowed. The writer still checks whether the file exists.
 * @throws {Error} when the destination is another folder, another file type or an unusual name
 */
export function assertReportDestination(
  projectPath: string,
  outputPath: string,
): void {
  const path = relative(resolve(projectPath), resolve(outputPath))
    .split(sep)
    .join("/");
  // Comparison skips the folder guide, so saving a report there would hide it from future reviews.
  if (path.endsWith("/README.md"))
    throw new Error(
      ".goat-flow/logs/security/README.md is reserved for the folder guide.",
    );
  // Restrict reports to names and locations the selected project's comparison can discover.
  if (!REPORT_PATH.test(path))
    throw new Error(
      "Security reports are saved only as .goat-flow/logs/security/<name>.md in the selected project.",
    );
}

/**
 * Save one rendered report as a new file.
 * Side effects: writes one private Markdown file and any missing parent folders to the filesystem.
 *
 * @param projectPath - absolute project path
 * @param outputPath - destination already accepted by `assertReportDestination`
 *
 * @param report - text from `renderSecurityReport`
 * @returns nothing once the new file exists
 * @throws {CLIError} when the file exists, a parent folder is linked or the write fails
 */
export function writeSecurityReport(
  projectPath: string,
  outputPath: string,
  report: string,
): void {
  writeCreateOnlyFile({
    label: "security report",
    projectPath,
    outputPath,
    text: report,
  });
}
