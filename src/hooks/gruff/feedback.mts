/**
 * Run the selected Gruff analyzer for one edited file and turn its reply into hook feedback.
 * Check that the reported findings belong to the edit before choosing what to show.
 * Keep verified coverage, setup failures and direct-call diagnostics distinct.
 */
import { relative, resolve } from "node:path";
import { HOOK_STDERR_RETENTION_LIMIT_BYTES } from "../hook-output.mjs";
import {
  analyzerTarget,
  isTypeScriptModule,
  object,
  ownerRoot,
  ownerSettings,
  variant,
  type EditRequest,
  type AnalyzerTarget,
  type JsonObject,
} from "./scope.mjs";
import { changedRanges, type EditRanges } from "./ranges.mjs";
import {
  capabilities,
  capabilityKey,
  discoverAnalyzer,
  invokeAnalyzer,
  parseReply,
  rerunAnalyzer,
  scanCapabilities,
  timeoutSeconds,
  type AnalyzerCommand,
  type AnalyzerDiscovery,
  type AnalyzerReply,
  type Capabilities,
} from "./analyzer.mjs";

/** A result-schema row identifying the affected target by a stable rule or diagnostic code. */
export interface Finding {
  code: string;
  message: string;
  target: string;
}
/** The file-level result contract keeps checked coverage, analyzer verification, and visible findings distinct. */
export interface FileResult {
  priority: number;
  outcome: "pass" | "advisory" | "incomplete" | "unavailable";
  reason: string;
  findings: Finding[];
  omittedFindings: number;
  completed: number;
  verified: boolean;
  binary: string;
  setupRoot?: string;
}
/** Resolved file, analyzer and changed ranges for one invocation under a specific configuration. */
interface FileContext {
  deadlineMs: number;
  root: string;
  path: string;
  absolute: string;
  binary: string;
  target: string;
  operand: string;
  command: AnalyzerCommand;
  ranges: string;
  managed: boolean;
}
/** One finished scan and the line flag it sent, so the same request never starts twice. */
interface Scan {
  args: string[];
  changedRangesFlag: string | undefined;
  reply: AnalyzerReply;
}
/** An analyzer row normalized for changed-range attribution and display. */
interface DisplayFinding {
  severity: string;
  rank: number;
  file: string;
  line: number | null;
  code: string;
  message: string;
  structural: boolean;
}
/** Display contract for attributable rows and the subset still visible after the floor and cap. */
interface Report {
  rows: DisplayFinding[];
  visible: DisplayFinding[];
  aboveFloor: number;
  suppressed: number;
}

/** Last line of a findings report, pointing the agent at the triage playbook. */
export const footer =
  "For triage: consult .goat-flow/skill-docs/playbooks/gruff-code-quality.md";

/**
 * Build one file's hook outcome with at most one finding.
 *
 * The result contract keeps coverage and analyzer verification separate.
 *
 * @param priority - rank of this result; when several files are checked, the hook reports the highest-priority one
 * @param outcome - verdict for this file; incomplete and unavailable mean Gruff could not finish checking it
 * @param reason - machine-readable cause, such as `completed-clean` or `hook-unavailable`
 * @param finding - the single finding to report; omitted when there is none yet
 * @param completed - 1 when this file's check is finished, including a proven no-change; 0 leaves it unfinished
 * @param verified - true only when an analyzer ran and returned a valid result
 * @returns a result with no analyzer name; callers set `binary` after an analyzer runs
 */
export function result(
  priority: number,
  outcome: FileResult["outcome"],
  reason: string,
  finding?: Finding,
  completed = 0,
  verified = false,
): FileResult {
  return {
    priority,
    outcome,
    reason,
    findings: finding ? [finding] : [],
    omittedFindings: 0,
    completed,
    verified,
    binary: "",
  };
}

/**
 * Build a file-specific diagnostic without claiming that the analyzer checked the file.
 *
 * @param ctx - current file and analyzer context
 * @param code - diagnostic code used for triage
 * @param message - reason the scan could not finish
 * @param reason - machine-readable hook outcome reason
 * @param priority - relative priority used when several files fail
 * @returns an unavailable or incomplete file outcome
 */
function failure(
  ctx: Pick<FileContext, "path">,
  code: string,
  message: string,
  reason = "hook-unavailable",
  priority = 80,
): FileResult {
  return result(
    priority,
    priority === 80 ? "unavailable" : "incomplete",
    reason,
    { code: code, message: message, target: ctx.path },
  );
}

/** Read optional analyzer rows as records. An absent or malformed list supplies no rows. */
function rows(candidateRows: unknown): JsonObject[] {
  return Array.isArray(candidateRows) ? candidateRows.map(object) : [];
}
/** Check that the reply has named fields before using it to report what Gruff found. */
function isRecord(candidateRecord: unknown): candidateRecord is JsonObject {
  return (
    candidateRecord !== null &&
    typeof candidateRecord === "object" &&
    !Array.isArray(candidateRecord)
  );
}
/** Use analyzer text as written. Missing or non-text fields leave room for the caller's fallback message. */
function text(candidateText: unknown): string {
  return typeof candidateText === "string" ? candidateText : "";
}
/** Put errors ahead of warnings and advisories when applying the feedback threshold. Unknown severities use advisory priority. */
function rank(severity: string): number {
  return severity === "error" ? 3 : severity === "warning" ? 2 : 1;
}
/** Match feedback to the requested file even when Gruff uses Windows separators or adds a leading `./`. */
function normalize(candidatePath: string): string {
  return candidatePath.replaceAll("\\", "/").replace(/^\.\//u, "");
}
/**
 * Accept the common project-relative and absolute spellings emitted by the analyzer.
 *
 * @param path - filename from one analysis row
 * @param relativePath - requested source path relative to its config
 * @param absolute - physical scan target spelling
 * @returns true when the reported path matches one accepted spelling of the target
 */
function sameFile(
  path: string,
  relativePath: string,
  absolute: string,
): boolean {
  const normalizedPath = normalize(path);
  const rel = normalize(relativePath);
  return (
    normalizedPath === rel ||
    normalizedPath === normalize(absolute) ||
    normalizedPath.endsWith("/" + rel)
  );
}
/**
 * Test whether an analyzer range intersects any changed new-side lines.
 *
 * @param start - first line in the finding range
 * @param end - last line in the finding range
 * @param ranges - comma-separated changed ranges passed to the hook
 * @returns true when the finding overlaps a changed range
 */
function inRanges(start: number, end: number, ranges: string): boolean {
  return ranges
    .split(",")
    .filter(Boolean)
    .some((range) => {
      const [first, last] = range.split("-").map(Number);
      return start <= (last ?? first ?? 0) && end >= (first ?? 0);
    });
}

/** Choose the first supplied field across Gruff reply formats, preserving an explicitly empty value. */
function first(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null);
}
/**
 * Retain numeric location spellings without inventing a line for absent or unreadable output.
 *
 * @param candidateLine - location supplied by the analyzer
 * @returns the finite numeric location, or null when none can be read
 */
function lineNumber(candidateLine: unknown): number | null {
  return candidateLine === undefined ||
    candidateLine === null ||
    !Number.isFinite(Number(candidateLine))
    ? null
    : Number(candidateLine);
}
/**
 * Normalize protocol fields and fallbacks before selecting what to show.
 *
 * @param row - one raw analyzer finding with optional location and scope
 * @returns display fields; file-wide and project-wide rows get no line number
 */
function displayFinding(row: JsonObject): DisplayFinding {
  const structural = ["file", "project"].includes(text(row.scope));
  const severity = text(row.severity).toLowerCase() || "advisory";
  const file = first(row.file, row.filePath, row.path);
  return {
    severity,
    rank: rank(severity),
    file: text(file),
    line: structural ? null : lineNumber(row.line),
    code: text(row.ruleId) || "unknown-rule",
    message: text(row.message),
    structural,
  };
}
/**
 * Keep structural findings even when no individual changed line owns them.
 *
 * The attribution contract treats a structural finding as attributable without a line range.
 *
 * @param row - raw finding carrying its ending line when supplied
 * @param finding - normalized display fields including scope
 * @param ctx - requested file and changed-range context
 * @returns true when the finding is structural or overlaps a changed line
 */
function attributable(
  row: JsonObject,
  finding: DisplayFinding,
  ctx: FileContext,
): boolean {
  // File- and project-scope findings have no single line, so any edit to the file surfaces them.
  if (finding.structural) return true;
  if (finding.line === null) return false;
  const end = Math.max(finding.line, Number(row.endLine) || finding.line);
  return inRanges(finding.line, end, ctx.ranges);
}

/**
 * Keep the most severe findings first when the provider has to truncate feedback.
 *
 * @param left - one normalized finding
 * @param right - another finding in the same report
 * @returns a comparison by descending severity, then path, line and rule code
 */
function compareFindings(left: DisplayFinding, right: DisplayFinding): number {
  return (
    right.rank - left.rank ||
    (left.file < right.file ? -1 : left.file > right.file ? 1 : 0) ||
    (left.line ?? 0) - (right.line ?? 0) ||
    left.code.localeCompare(right.code)
  );
}
/**
 * Apply local change attribution only when the analyzer did not receive the edited ranges.
 *
 * @param output - decoded analyzer envelope with its raw findings
 * @param ctx - file whose changed ranges define local scope
 * @param native - whether the analyzer already scoped findings to the edit
 * @returns eligible rows in stable display order and the count excluded by local attribution
 */
function selectFindings(output: JsonObject, ctx: FileContext, native: boolean) {
  const eligible: DisplayFinding[] = [];
  let locallySuppressed = 0;
  for (const row of rows(output.findings)) {
    const finding = displayFinding(row);
    // An analyzer given the edit's ranges has already scoped its findings; otherwise findings off the changed lines count as suppressed.
    if (native || attributable(row, finding, ctx)) eligible.push(finding);
    else locallySuppressed++;
  }
  eligible.sort(compareFindings);
  return { eligible, locallySuppressed };
}
/**
 * Read the hook's feedback severity and row cap without changing analysis coverage.
 *
 * @returns minimum display rank and number of rows allowed in the immediate report
 */
function displaySettings(): { floor: number; max: number } {
  const floor = rank(
    (process.env.GRUFF_CODE_QUALITY_MIN_SEVERITY ?? "advisory").toLowerCase(),
  );
  const configured = process.env.GRUFF_CODE_QUALITY_MAX_FINDINGS ?? "20";
  const max =
    /^[0-9]+$/u.test(configured) && Number(configured) >= 1
      ? Number(configured)
      : 20;
  return { floor, max };
}
/**
 * Apply the severity floor and row cap after scope attribution.
 *
 * The display contract preserves complete attribution counts even when rows fall below the floor.
 *
 * @param output - analyzer envelope including any reported suppressed rows
 * @param ctx - file-specific config and edit context
 * @param native - whether the analyzer already handled changed-range attribution
 * @returns all attributable rows, visible rows, and the omitted-count inputs
 */
function reportFor(
  output: JsonObject,
  ctx: FileContext,
  native: boolean,
): Report {
  const { eligible, locallySuppressed } = selectFindings(output, ctx, native);
  const { floor, max } = displaySettings();
  const suppressed =
    (Number(object(output.suppressed).count) || 0) + locallySuppressed;
  const aboveFloor = eligible.filter((finding) => finding.rank >= floor);
  return {
    rows: eligible,
    visible: aboveFloor.slice(0, max),
    aboveFloor: aboveFloor.length,
    suppressed,
  };
}

/**
 * Point the reader to the playbook that owns recurring classes of findings.
 * Stable rule codes select the guidance independently of the message text or severity.
 *
 * @param findings - findings that will be shown in the current reply
 * @returns guidance lines for rule families actually present in the reply
 */
function reviewGuidance(findings: DisplayFinding[]): string[] {
  const messages: string[] = [];
  if (findings.some((finding) => finding.code.startsWith("docs.")))
    messages.push(
      "gruff-code-quality: docs findings want a real contract, not a marker word - say what it does, when a reader reaches it, and what null/empty means for them (code-comments.md tiers 1 and 4).",
    );
  if (findings.some((finding) => finding.code.startsWith("naming.")))
    messages.push(
      "gruff-code-quality: naming findings require responsibility-first placement and verified identifier claims before edits (naming-and-placement.md).",
    );
  if (
    findings.some(
      (finding) =>
        finding.code.startsWith("size.") ||
        finding.code === "design.circular-import",
    )
  )
    messages.push(
      "gruff-code-quality: structural findings are review cost - split along the concern a reader follows, then re-run `goat-flow stats --check`, because moving a symbol breaks learning-loop anchors that no compiler can see.",
    );
  return messages;
}

/**
 * Keep output limits visible when attributable findings are omitted.
 *
 * @param report - attributed report with its suppression and visible rows
 * @param more - findings excluded by the row cap
 * @param floored - findings omitted by the configured severity floor
 * @returns reader-facing counts and guidance to append after the displayed findings
 */
function reportTail(report: Report, more: number, floored: number): string[] {
  const lines: string[] = [];
  if (more > 0)
    lines.push(
      `gruff-code-quality: ${more} more attributable finding(s) were capped`,
    );
  if (floored > 0)
    lines.push(
      `gruff-code-quality: ${floored} attributable finding(s) below the configured floor`,
    );
  if (report.suppressed > 0)
    lines.push(
      `gruff-code-quality: suppressed ${report.suppressed} finding(s) outside the changed scope`,
    );
  if (report.visible.length > 0)
    lines.push(...reviewGuidance(report.visible), footer);
  return lines;
}

/**
 * Write findings to diagnostics in managed mode so stdout remains available for the result envelope.
 *
 * The display contract reports omitted counts separately from the visible findings.
 *
 * @param report - findings already scoped and bounded for the current edit
 * @param ctx - file, analyzer, and provider output mode
 * @returns nothing after writing a nonempty report
 */
function renderReport(report: Report, ctx: FileContext): void {
  const all = report.rows;
  const surfaced = report.aboveFloor;
  const floored = all.length - surfaced;
  const more = surfaced - report.visible.length;
  const lines: string[] = [];
  if (all.length > 0 || report.suppressed > 0) {
    const structural = all.filter((finding) => finding.structural).length;
    lines.push(
      `gruff-code-quality: ${ctx.binary} ${ctx.path} edit-ranges=${ctx.ranges}; ${all.length} attributable finding(s) (edit=${all.length - structural}, file/project=${structural}): ${all.filter((finding) => finding.rank === 3).length} error, ${all.filter((finding) => finding.rank === 2).length} warning, ${all.filter((finding) => finding.rank === 1).length} advisory`,
    );
  }
  lines.push(
    ...report.visible.map(
      (finding) =>
        `- [${finding.severity}] ${finding.file}${finding.line === null ? "" : `:${finding.line}`} ${finding.code} - ${finding.message}`,
    ),
  );
  lines.push(...reportTail(report, more, floored));
  const stream = ctx.managed ? process.stderr : process.stdout;
  if (lines.length) stream.write(lines.join("\n") + "\n");
}

/**
 * Deliver human-readable findings and retain the corresponding bounded managed result.
 *
 * The managed result contract caps retained rows independently of the direct display.
 *
 * @param output - validated analyzer response for this file
 * @param ctx - file and output channel used for the report
 * @param native - whether the analyzer received the current edit's ranges
 * @returns verified coverage and the retained subset of attributable findings
 */
function reportResult(
  output: JsonObject,
  ctx: FileContext,
  native = false,
): FileResult {
  const report = reportFor(output, ctx, native);
  renderReport(report, ctx);
  const hasFindings = report.visible.length > 0;
  const reportOutcome = result(
    hasFindings ? 20 : 0,
    hasFindings ? "advisory" : "pass",
    hasFindings ? "findings-reported" : "completed-clean",
    undefined,
    1,
    true,
  );
  reportOutcome.binary = ctx.binary;
  reportOutcome.findings = report.visible.slice(0, 20).map((finding) => ({
    code: finding.code,
    message: `[${finding.severity}] ${finding.message}`,
    target:
      finding.line !== null && finding.line > 0
        ? `${ctx.path}:${finding.line}`
        : ctx.path,
  }));
  reportOutcome.omittedFindings =
    report.aboveFloor - reportOutcome.findings.length;
  return reportOutcome;
}

/** Read the first supplied diagnostic field. An absent or non-text value leaves the message empty for the caller. */
function diagnosticMessage(row: JsonObject): string {
  return text(row.message ?? row.detail ?? row.reason ?? row.error);
}
/**
 * Find the analyzer's project configuration failure across supported reply shapes.
 *
 * @param output - decoded analyzer reply containing configuration and diagnostics
 * @returns the specific configuration error text, or an empty string
 */
function configError(output: JsonObject): string {
  const config = object(output.config);
  if (config.schemaOk === false)
    return (
      text(config.error) ||
      text(object(config.error).message) ||
      "project gruff config rejected"
    );
  const diagnostics = rows(output.diagnostics);
  const configDiagnostic = diagnostics.find((row) =>
    /config[-_ ]?error|config/u.test(
      text(row.type ?? row.code ?? row.kind ?? row.category).toLowerCase(),
    ),
  );
  if (configDiagnostic) return diagnosticMessage(configDiagnostic);
  return "";
}

/** Treat an absent or malformed ignore list as supplying no evidence that Gruff skipped this file. */
function array(candidateEntries: unknown): unknown[] {
  return Array.isArray(candidateEntries) ? candidateEntries : [];
}
/** Read the first supplied ignore detail so the caller can prefer an entry that explains why the file was skipped. */
function ignoreDetail(ignoreEntry: unknown): string {
  const row = object(ignoreEntry);
  return text(first(row.pattern, row.source, row.reason));
}
/**
 * Attribute an ignore record to the file requested by this hook.
 *
 * @param output - decoded analyzer reply that may include ignored paths
 * @param ctx - relative and absolute target spellings used for matching
 * @returns the reason for this file's ignore status, or an empty string
 */
function ignoredBy(output: JsonObject, ctx: FileContext): string {
  const values = array(object(output.ignored).paths);
  const matches = values.filter((value) =>
    sameFile(
      typeof value === "string"
        ? value
        : text(first(object(value).path, object(value).file)),
      ctx.operand,
      ctx.absolute,
    ),
  );
  const match =
    matches.find((value) => ignoreDetail(value) !== "") ?? matches[0];
  if (match === undefined) return "";
  const row = object(match);
  return `${text(row.source) || "config"}${row.pattern ? " " + text(row.pattern) : ""}`;
}

/**
 * Explain a scoped-out file without treating it as a failed analyzer invocation.
 *
 * @param ctx - ignored file and analyzer used for the query
 * @param reason - matched ignore rule or fallback explanation
 * @returns completed coverage with an analysis-not-applicable notice
 */
function ignoredResult(ctx: FileContext, reason: string): FileResult {
  const ignoredOutcome = result(
    20,
    "advisory",
    "findings-reported",
    {
      code: "analysis-not-applicable",
      message: `This file is ignored by ${reason}, so Gruff did not request changes`,
      target: ctx.path,
    },
    1,
    true,
  );
  ignoredOutcome.binary = ctx.binary;
  (ctx.managed ? process.stderr : process.stdout).write(
    `gruff-code-quality: skipped ${ctx.binary} ${ctx.path} - ignored by ${reason}; out of scope\n`,
  );
  return ignoredOutcome;
}

/**
 * Require the negotiated result shape before using the analyzer's outcome.
 *
 * @param output - decoded analyzer response, or null for unreadable output
 * @param version - protocol version selected during capability discovery
 * @param status - child process exit status reported alongside the reply
 * @returns true when this version and status admit the reply shape
 */
function validateContract(
  output: JsonObject | null,
  version: string,
  status: number | null,
): boolean {
  if (!output || output.contractVersion !== version) return false;
  if (version === "gruff.hook.v1")
    return (
      Array.isArray(output.findings) ||
      isRecord(output.config) ||
      isRecord(output.ignored)
    );
  if (status === 2)
    return Array.isArray(output.findings) || isRecord(output.config);
  return validV2Result(output);
}

/**
 * Require v2 coverage and diagnostics before a completed result can be accepted.
 *
 * @param output - candidate v2 reply envelope
 * @returns true when findings, diagnostics, configuration and analysis count have the expected types
 */
function validV2Result(output: JsonObject): boolean {
  const count = object(output.run).analysedFiles;
  return (
    Array.isArray(output.findings) &&
    Array.isArray(output.diagnostics) &&
    typeof object(output.config).schemaOk === "boolean" &&
    typeof count === "number" &&
    Number.isInteger(count) &&
    count >= 0
  );
}

/** Put the retry command first so provider truncation can shorten the diagnostic safely. */
function failedAnalysis(
  ctx: FileContext,
  detail: string,
  args: string[],
): FileResult {
  const lines = detail.trim().split(/\r?\n/u, 3).join("\n");
  const bytes = Buffer.from(lines);
  // JSON diagnostics arrive on stdout and can be much larger than the hook's result envelope.
  // A streaming decode holds back a character split by the cut, so the excerpt never ends in a replacement mark.
  const excerpt =
    bytes.length <= HOOK_STDERR_RETENTION_LIMIT_BYTES
      ? lines
      : new TextDecoder().decode(
          bytes.subarray(0, HOOK_STDERR_RETENTION_LIMIT_BYTES - 3),
          { stream: true },
        ) + "…";
  return failure(
    ctx,
    "analyzer-failed",
    `${rerunAnalyzer(ctx.command, args, ctx.target)}\n${excerpt}`,
  );
}

/** Say how long the analyzer had before the hook stopped its scan. */
function scanTimeoutMessage(binary: string): string {
  return `${binary} exceeded ${timeoutSeconds(binary)}s while checking this edit`;
}

/**
 * Choose the process failure before reading diagnostic fields from the result.
 *
 * @param reply - captured analyzer process status and streams
 * @param output - decoded payload when available
 * @param ctx - file and analyzer context for feedback
 * @param version - protocol revision that defines accepted process statuses
 * @param args - arguments needed for a reproducible retry instruction
 * @returns the process or protocol failure, or null to validate reply contents
 */
function contractFailure(
  reply: AnalyzerReply,
  output: JsonObject | null,
  ctx: FileContext,
  version: string,
  args: string[],
): FileResult | null {
  if (reply.timedOut)
    return failure(
      ctx,
      "analyzer-timeout",
      scanTimeoutMessage(ctx.binary),
      "execution-timeout",
      70,
    );
  const statuses = version === "gruff.hook.v1" ? [0] : [0, 1, 2];
  if (!statuses.includes(reply.status ?? -1))
    return failedAnalysis(
      ctx,
      reply.stderr ||
        `${ctx.binary} exited ${reply.status} without a complete result`,
      args,
    );
  if (reply.invalid || !validateContract(output, version, reply.status))
    return invalidContractReply(reply, ctx, args);
  return null;
}
/**
 * Distinguish analyzer exit with a diagnostic from an unreadable success response.
 *
 * @param reply - captured result that failed protocol validation
 * @param ctx - current file and analyzer context
 * @param args - invocation arguments retained for retry guidance
 * @returns the incomplete or unavailable result supported by the process evidence
 */
function invalidContractReply(
  reply: AnalyzerReply,
  ctx: FileContext,
  args: string[],
): FileResult {
  if (reply.status === 2)
    return failedAnalysis(
      ctx,
      reply.stderr || `${ctx.binary} exited 2 without a readable result`,
      args,
    );
  return failure(
    ctx,
    "analyzer-response-invalid",
    `${ctx.binary} returned malformed or unsupported result JSON`,
    "output-invalid",
    60,
  );
}

/**
 * Prefer the fatal config diagnostic exposed by the negotiated version.
 *
 * @param output - decoded analyzer reply with its configuration evidence
 * @param version - protocol revision selected for this exchange
 * @returns config error text or an empty string when none applies
 */
function contractConfigError(output: JsonObject, version: string): string {
  if (version !== "gruff.hook.v2" || object(output.config).schemaOk === false)
    return configError(output);
  return diagnosticMessage(
    rows(output.diagnostics).find(
      (row) => row.severity === "fatal" && text(row.type).includes("config"),
    ) ?? {},
  );
}
/**
 * Reject a reply that cannot establish file coverage even if its envelope is readable.
 *
 * @param output - validated analyzer reply envelope
 * @param reply - process status and diagnostic stream associated with the envelope
 * @param ctx - file and analyzer whose coverage is being decided
 * @param version - negotiated protocol revision
 * @param args - arguments that can be shown for a retry
 * @returns an incomplete or unavailable result, or null when findings can be reported
 */
function contractContentFailure(
  output: JsonObject,
  reply: AnalyzerReply,
  ctx: FileContext,
  version: string,
  args: string[],
): FileResult | null {
  const config = contractConfigError(output, version);
  if (config) return failure(ctx, "analyzer-config-invalid", config);
  if (version !== "gruff.hook.v2") return null;
  const fatal = diagnosticMessage(
    rows(output.diagnostics).find((row) => row.severity === "fatal") ?? {},
  );
  if (reply.status === 2 || fatal)
    return failedAnalysis(
      ctx,
      fatal || reply.stderr || `${ctx.binary} could not run for this edit`,
      args,
    );
  return null;
}
/**
 * Relay nonfatal v2 diagnostics after the file outcome has been selected.
 *
 * @param fileResult - decided file outcome to which diagnostics may be attributed
 * @param output - decoded analyzer response with diagnostic rows
 * @param ctx - file, analyzer and mode-specific diagnostic channel
 * @returns nothing after relaying diagnostics and retaining eligible rows
 */
function addDiagnostics(
  fileResult: FileResult,
  output: JsonObject,
  ctx: FileContext,
): void {
  for (const row of rows(output.diagnostics)) {
    if (!["warning", "info"].includes(text(row.severity))) continue;
    (ctx.managed ? process.stderr : process.stdout).write(
      `gruff-code-quality: ${ctx.binary} diagnostic [${row.severity}] ${text(row.type) || "diagnostic"}: ${text(row.message)}\n`,
    );
    if (row.severity !== "warning") continue;
    fileResult.findings.push({
      code: "analyzer-diagnostic",
      message: `[warning] ${text(row.type) || "diagnostic"}: ${text(row.message)}`,
      target: ctx.path,
    });
    fileResult.priority = 20;
    fileResult.outcome = "advisory";
    fileResult.reason = "findings-reported";
  }
  fileResult.omittedFindings += Math.max(0, fileResult.findings.length - 20);
  fileResult.findings = fileResult.findings.slice(0, 20);
}
/** Start the analyzer on this file, sending the edited lines only when a flag is given. */
async function runScan(
  ctx: FileContext,
  changedRangesFlag?: string,
): Promise<Scan> {
  const args = ["hook", "--format", "json"];
  if (changedRangesFlag) args.push(changedRangesFlag, ctx.ranges);
  args.push(ctx.operand);
  const reply = await invokeAnalyzer(
    ctx.command,
    args,
    ctx.target,
    ctx.binary,
    ctx.deadlineMs,
  );
  return { args, changedRangesFlag, reply };
}
/**
 * Apply the negotiated hook contract and preserve failures that prevent trusting its findings.
 *
 * @param ctx - resolved analyzer, requested file and its scope
 * @param version - protocol revision advertised by the analyzer
 * @param changedRangesFlag - optional native flag for the current edit's changed lines
 * @param earlier - scan that already ran for this file, reused when it sent the same flag
 * @returns the verified file outcome or a diagnostic that explains missing coverage
 */
async function contractResult(
  ctx: FileContext,
  version: string,
  changedRangesFlag?: string,
  earlier?: Scan,
): Promise<FileResult> {
  const { args, reply } =
    earlier && earlier.changedRangesFlag === changedRangesFlag
      ? earlier
      : await runScan(ctx, changedRangesFlag);
  const output = parseReply(reply.stdout);
  const failed = contractFailure(reply, output, ctx, version, args);
  if (failed) return failed;
  if (!output)
    return failure(
      ctx,
      "analyzer-response-invalid",
      "No analyzer result",
      "output-invalid",
      60,
    );
  const contentFailure = contractContentFailure(
    output,
    reply,
    ctx,
    version,
    args,
  );
  if (contentFailure) return contentFailure;
  const ignored = ignoredBy(output, ctx);
  if (ignored) return ignoredResult(ctx, ignored);
  if (version === "gruff.hook.v2" && object(output.run).analysedFiles === 0)
    return failure(
      ctx,
      "analyzer-analysed-nothing",
      `${ctx.binary} analysed no file for this edit`,
      "coverage-incomplete",
      60,
    );
  const fileResult = reportResult(output, ctx, Boolean(changedRangesFlag));
  if (version === "gruff.hook.v2") addDiagnostics(fileResult, output, ctx);
  return fileResult;
}

/** Remember which config root owns the notice so another edit can shorten the same setup failure. */
function setupFailure(
  path: string,
  setupRoot: string,
  code: string,
  message: string,
): FileResult {
  return { ...failure({ path }, code, message), setupRoot };
}

/** Report the setting that ended discovery, including a configured path that escaped its install. */
function discoveryFailure(
  root: string,
  path: string,
  binary: string,
  target: AnalyzerTarget,
  found: AnalyzerDiscovery,
): FileResult {
  const setting = found.setting;
  if (found.reason === "invalid-config-path")
    return setupFailure(
      path,
      target.root,
      "invalid-config-path",
      `Set ${setting} to a relative executable path inside its owning install, without parent-directory segments.`,
    );
  if (found.reason === "outside")
    return setupFailure(
      path,
      target.root,
      "analyzer-binary-outside-project",
      `${setting} resolves outside the repository. Set it to an executable inside its owning install.`,
    );
  if (found.reason === "unsupported-wrapper")
    return setupFailure(
      path,
      target.root,
      "analyzer-wrapper-unsupported",
      setting === "hooks.gruff-code-quality.binaries.ts"
        ? `${setting} selects an unsupported wrapper. Set it to node_modules/.bin/gruff-ts or remove the override to use discovery.`
        : `${setting || binary} selects an unsupported wrapper. Use a standard npm shim or a directly launchable analyzer.`,
    );
  const lang = binary.slice(6);
  const message = setting
    ? `${setting} does not select an executable ${binary}. Set it to a usable executable path.`
    : `${relative(root, target.config).replaceAll("\\", "/")} present but ${binary} not found on search paths. Set hooks.gruff-code-quality.binaries.${lang} in .goat-flow/config.yaml or GRUFF_${lang.toUpperCase()}_BIN to an executable path.`;
  return setupFailure(path, target.root, "analyzer-binary-missing", message);
}

/**
 * Resolve the owning install, analyzer config and executable before launching any scan.
 *
 * @param root - project root accepting the edited file
 * @param path - eligible project-relative file selected for inspection
 * @returns a ready analyzer, a setup error, or null when an optional module lacks a config or binary
 */
function prepareFile(
  root: string,
  path: string,
):
  | null
  | FileResult
  | {
      binary: string;
      target: { root: string; path: string; config: string };
      command: AnalyzerCommand;
      setting: string | undefined;
    } {
  const binary = variant(path);
  const owner = ownerRoot(root, path);
  if (ownerSettings(owner).choice === "invalid")
    return setupFailure(
      path,
      owner,
      "owner-config-invalid",
      `Set hooks.gruff-code-quality.enabled to true or false in ${relative(root, resolve(owner, ".goat-flow/config.yaml")).replaceAll("\\", "/")} and check its YAML.`,
    );
  const target = analyzerTarget(root, path, binary, owner);
  if (!target && isTypeScriptModule(path)) return null;
  if (!target)
    return setupFailure(
      path,
      owner,
      "analyzer-config-missing",
      `No .${binary}.yaml or .${binary}.yml config owns this edited file, so Gruff cannot check it. Add .${binary}.yaml in the analyzer's project to check this language. Later edits may not repeat this notice.`,
    );
  if ("ambiguousRoot" in target)
    return setupFailure(
      path,
      target.ambiguousRoot,
      "analyzer-config-ambiguous",
      `Both .${binary}.yaml and .${binary}.yml exist in ${relative(root, target.ambiguousRoot) || "."}. Keep a single analyzer config there.`,
    );
  const found = discoverAnalyzer(root, owner, target.root, binary);
  if (found.reason === "missing" && isTypeScriptModule(path)) return null;
  if (!found.command)
    return discoveryFailure(root, path, binary, target, found);
  return { binary, target, command: found.command, setting: found.setting };
}

/** Count a proven no-change as complete without recording a verified analyzer exchange. */
function unscannedResult(ranges: EditRanges, path: string): FileResult | null {
  if (ranges.status === "clean" || ranges.noneReason)
    return result(0, "pass", "completed-clean", undefined, 1);
  if (ranges.status === "none")
    return result(20, "advisory", "findings-reported", {
      code: "analysis-not-applicable",
      message: "This edit has no remaining source lines for Gruff to analyze",
      target: path,
    });
  if (ranges.status === "unreadable")
    return failure(
      { path },
      "edited-file-unreadable",
      "Gruff could not read this file. Check read access and rerun the analyzer.",
      "coverage-incomplete",
      60,
    );
  if (ranges.status === "failed")
    return failure(
      { path },
      "git-scope-failed",
      "Git could not derive trustworthy changed ranges for this edit",
      "coverage-incomplete",
      60,
    );
  if (!ranges.text)
    return failure(
      { path },
      "git-scope-unavailable",
      "No trustworthy changed ranges were available for this edited file",
      "coverage-incomplete",
      60,
    );
  return null;
}

/** An analyzer without a hook protocol cannot opt into module checks. Other probe failures still need attention. */
function probeFailure(
  ctx: FileContext,
  caps: Extract<Capabilities, { error: string }>,
): FileResult | null {
  if (caps.error === "analyzer-timeout")
    return failure(ctx, caps.error, caps.message, "execution-timeout", 70);
  if (caps.error === "analyzer-capability-unsupported")
    return isTypeScriptModule(ctx.path)
      ? null
      : setupFailure(ctx.path, ctx.target, caps.error, caps.message);
  return failure(ctx, caps.error, caps.message);
}

/** Validate the cached reply for each path. A module can be out of scope while a .ts sibling uses the same probe. */
function checkCapabilities(
  ctx: FileContext,
  caps: Capabilities,
  setting: string | undefined,
): FileResult | Extract<Capabilities, { version: string }> | null {
  const moduleCandidate = isTypeScriptModule(ctx.path);
  if ("error" in caps) return probeFailure(ctx, caps);
  if (!caps.analyzerName || caps.analyzerName === ctx.binary)
    return moduleCandidate && !supportsTypeScriptModules(caps) ? null : caps;
  const version = caps.analyzerVersion ? " " + caps.analyzerVersion : "";
  const selection = setting
    ? `${setting} selects ${ctx.command.path}, which`
    : ctx.command.path;
  return setupFailure(
    ctx.path,
    ctx.target,
    "analyzer-language-mismatch",
    `${selection} reports ${caps.analyzerName}${version}. Select ${ctx.binary} for ${ctx.path}.`,
  );
}

/** gruff-ts added both module suffixes in 0.7.0. The protocol has no extension flag. */
function supportsTypeScriptModules(
  caps: Extract<Capabilities, { version: string }>,
): boolean {
  if (caps.analyzerName !== "gruff-ts" || !caps.analyzerVersion) return false;
  // Accept release versions with optional build metadata. Prereleases have no proven support.
  const release =
    /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/u.exec(
      caps.analyzerVersion,
    );
  return !!release && (Number(release[1]) > 0 || Number(release[2]) >= 7);
}

/**
 * Try the first file before starting a separate capability probe. Later files share the result for this analyzer and config root.
 * A timeout consumes the file's budget. Probe only when the reply lacks information needed to trust the scan or decide module support.
 *
 * @param ctx - edited file and the analyzer selected for it
 * @param ranges - edited lines, sent only when Claude's own event supplied them
 * @param unscanned - pending range diagnostic, or null to scan now. Only a supported TypeScript module should report a pending diagnostic.
 * @param cache - answers already learned during this hook run
 * @returns the capabilities or failure, plus any completed scan the caller can reuse when its range flag matches
 */
async function identifyAnalyzer(
  ctx: FileContext,
  ranges: EditRanges,
  unscanned: FileResult | null,
  cache: Map<string, Capabilities>,
): Promise<{ probe: Capabilities; scan?: Scan }> {
  const { command, target, binary, deadlineMs } = ctx;
  const key = capabilityKey(command, target);
  let scan: Scan | undefined;
  if (!unscanned && !cache.has(key)) {
    const flag = ranges.fromClaudeEvent ? "--changed-ranges" : undefined;
    scan = await runScan(ctx, flag);
    // A hanging scan has used this file's time, so the analyzer is not started again.
    if (scan.reply.timedOut) {
      const message = scanTimeoutMessage(binary);
      return { probe: { error: "analyzer-timeout", message } };
    }
    const answer = scanCapabilities(scan.reply, flag);
    if (answer) {
      // A .ts edit can use a versionless scan, but caching it would silently exclude a later .mts or .cts file.
      if (answer.analyzerName !== "gruff-ts" || answer.analyzerVersion)
        cache.set(key, answer);
      else if (!isTypeScriptModule(ctx.path)) return { probe: answer, scan };
    }
  }
  const probe = await capabilities(command, target, binary, cache, deadlineMs);
  return scan ? { probe, scan } : { probe };
}

/** Explain a whole-file scan on stderr so clean edits leave provider replies quiet. */
function explainWholeFileScan(
  path: string,
  status: EditRanges["status"],
): void {
  if (status === "whole-file")
    process.stderr.write(
      `gruff-code-quality: ${path} is in no Git repository; analysing the whole file\n`,
    );
  if (status === "whole-file-move")
    process.stderr.write(
      `gruff-code-quality: ${path} moved without reliable line ranges. Analysing the whole file.\n`,
    );
}

/**
 * A proven empty edit needs no analyzer.
 * Contract: only a compatible module can contribute a range warning or a completed scan.
 *
 * @param request - normalized provider event that may carry edit-specific scope
 * @param root - project root used to resolve the edited path
 * @param path - one eligible relative source path
 * @param count - number of named files affecting attribution
 * @param allowCached - whether staged ranges can be used before the first commit
 * @param managed - whether provider feedback uses a managed reply
 * @param batch - capability cache and deadline shared by all probes and file checks in this edit
 * @returns a scan or failure result, or null for a module outside the analyzer's scope
 */
export async function inspectFile(
  request: EditRequest,
  root: string,
  path: string,
  count: number,
  allowCached: boolean,
  managed: boolean,
  batch: { cache: Map<string, Capabilities>; deadlineMs: number },
): Promise<FileResult | null> {
  const { cache, deadlineMs } = batch;
  const moduleCandidate = isTypeScriptModule(path);
  const ranges = changedRanges(request, root, path, count, allowCached);
  const unscanned = unscannedResult(ranges, path);
  if (unscanned?.outcome === "pass") return moduleCandidate ? null : unscanned;
  const selected = prepareFile(root, path);
  if (!selected || "outcome" in selected) return selected;
  const { binary, target, command } = selected;
  // A missing range is irrelevant if the probe will exclude this module.
  if (unscanned && !moduleCandidate) return unscanned;
  const ctx: FileContext = {
    deadlineMs,
    root,
    path,
    absolute: resolve(root, path),
    binary,
    target: target.root,
    operand: target.path,
    command,
    ranges: ranges.text,
    managed,
  };
  const { probe, scan } = await identifyAnalyzer(ctx, ranges, unscanned, cache);
  const caps = checkCapabilities(ctx, probe, selected.setting);
  if (!caps || "outcome" in caps) return caps;
  return scanEligibleFile(ctx, caps, ranges, unscanned, scan);
}

/** Contract: only eligible files report range failures. Label every verified finding from a whole-file move. */
async function scanEligibleFile(
  ctx: FileContext,
  caps: Extract<Capabilities, { version: string }>,
  ranges: EditRanges,
  unscanned: FileResult | null,
  scan?: Scan,
): Promise<FileResult> {
  if (unscanned) return unscanned;
  explainWholeFileScan(ctx.path, ranges.status);
  const checked = await contractResult(
    ctx,
    caps.version,
    ranges.fromClaudeEvent ? caps.changedRangesFlag : undefined,
    scan,
  );
  if (ranges.status === "whole-file-move" && checked.verified) {
    for (const finding of checked.findings)
      finding.message = `Whole-file scan after move. ${finding.message}`;
  }
  return checked;
}

/**
 * Direct callers receive legacy prose without turning missing analysis into a clean result.
 *
 * The delivery contract keeps an incomplete result distinct from a completed scan.
 *
 * @param fileResult - outcome from which the first actionable diagnostic is selected
 * @param path - edited path to name for a direct caller
 * @returns nothing after writing any applicable diagnostic
 */
export function renderDirectFailure(
  fileResult: FileResult,
  path: string,
): void {
  if (fileResult.completed || !fileResult.findings[0]) return;
  const finding = fileResult.findings[0];
  if (finding.code === "analyzer-config-missing") return;
  if (finding.code === "analyzer-config-invalid") {
    const binary = variant(path);
    process.stdout.write(
      `gruff-code-quality: ${binary} could not analyse ${path} - ${finding.message}\n`,
    );
    if (finding.message.includes("schemaVersion"))
      process.stdout.write(
        `Do not run ${binary} init --force in this project. Generate defaults in a fresh temporary directory, compare them with .${binary}.yaml, and merge the required fields.\n`,
      );
    return;
  }
  let message = finding.message;
  if (finding.code === "edited-file-unreadable")
    message = `${path}: ${message}`;
  if (
    finding.code.startsWith("git-scope") ||
    finding.code === "analysis-not-applicable"
  )
    message = `no changed lines detected for ${path}; skipping gruff output`;
  process.stderr.write(`gruff-code-quality: ${message}\n`);
}
