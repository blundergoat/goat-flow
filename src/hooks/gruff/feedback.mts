/** Preserve analyzer findings, coverage failures and direct-call diagnostics as separate outcomes. */
import { relative, resolve } from "node:path";
import { HOOK_STDERR_RETENTION_LIMIT_BYTES } from "../hook-output.mjs";
import {
  analyzerTarget,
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
  discoverAnalyzer,
  invokeAnalyzer,
  parseReply,
  rerunAnalyzer,
  timeoutSeconds,
  type AnalyzerCommand,
  type AnalyzerDiscovery,
  type AnalyzerReply,
  type Capabilities,
} from "./analyzer.mjs";

export interface Finding {
  code: string;
  message: string;
  target: string;
}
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
interface FileContext {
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
interface DisplayFinding {
  severity: string;
  rank: number;
  file: string;
  line: number | null;
  code: string;
  message: string;
  structural: boolean;
}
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

function rows(value: unknown): JsonObject[] {
  return Array.isArray(value) ? value.map(object) : [];
}
function isRecord(value: unknown): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function rank(value: string): number {
  return value === "error" ? 3 : value === "warning" ? 2 : 1;
}
function normalize(value: string): string {
  return value.replaceAll("\\", "/").replace(/^\.\//u, "");
}
function sameFile(
  path: string,
  relativePath: string,
  absolute: string,
): boolean {
  const value = normalize(path);
  const rel = normalize(relativePath);
  return (
    value === rel || value === normalize(absolute) || value.endsWith("/" + rel)
  );
}
function inRanges(start: number, end: number, ranges: string): boolean {
  return ranges
    .split(",")
    .filter(Boolean)
    .some((range) => {
      const [first, last] = range.split("-").map(Number);
      return start <= (last ?? first ?? 0) && end >= (first ?? 0);
    });
}

function first(...values: unknown[]): unknown {
  return values.find((value) => value !== undefined && value !== null);
}
function lineNumber(value: unknown): number | null {
  return value === undefined ||
    value === null ||
    !Number.isFinite(Number(value))
    ? null
    : Number(value);
}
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

function compareFindings(left: DisplayFinding, right: DisplayFinding): number {
  return (
    right.rank - left.rank ||
    (left.file < right.file ? -1 : left.file > right.file ? 1 : 0) ||
    (left.line ?? 0) - (right.line ?? 0) ||
    left.code.localeCompare(right.code)
  );
}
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

function reportResult(
  output: JsonObject,
  ctx: FileContext,
  native = false,
): FileResult {
  const report = reportFor(output, ctx, native);
  renderReport(report, ctx);
  const hasFindings = report.visible.length > 0;
  const value = result(
    hasFindings ? 20 : 0,
    hasFindings ? "advisory" : "pass",
    hasFindings ? "findings-reported" : "completed-clean",
    undefined,
    1,
    true,
  );
  value.binary = ctx.binary;
  value.findings = report.visible.slice(0, 20).map((finding) => ({
    code: finding.code,
    message: `[${finding.severity}] ${finding.message}`,
    target:
      finding.line !== null && finding.line > 0
        ? `${ctx.path}:${finding.line}`
        : ctx.path,
  }));
  value.omittedFindings = report.aboveFloor - value.findings.length;
  return value;
}

function diagnosticMessage(row: JsonObject): string {
  return text(row.message ?? row.detail ?? row.reason ?? row.error);
}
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

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}
function ignoreDetail(value: unknown): string {
  const row = object(value);
  return text(first(row.pattern, row.source, row.reason));
}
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

function ignoredResult(ctx: FileContext, reason: string): FileResult {
  const value = result(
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
  value.binary = ctx.binary;
  (ctx.managed ? process.stderr : process.stdout).write(
    `gruff-code-quality: skipped ${ctx.binary} ${ctx.path} - ignored by ${reason}; out of scope\n`,
  );
  return value;
}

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
      `${ctx.binary} exceeded ${timeoutSeconds(ctx.binary)}s while checking this edit`,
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

function contractConfigError(output: JsonObject, version: string): string {
  if (version !== "gruff.hook.v2" || object(output.config).schemaOk === false)
    return configError(output);
  return diagnosticMessage(
    rows(output.diagnostics).find(
      (row) => row.severity === "fatal" && text(row.type).includes("config"),
    ) ?? {},
  );
}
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
function addDiagnostics(
  value: FileResult,
  output: JsonObject,
  ctx: FileContext,
): void {
  for (const row of rows(output.diagnostics)) {
    if (!["warning", "info"].includes(text(row.severity))) continue;
    (ctx.managed ? process.stderr : process.stdout).write(
      `gruff-code-quality: ${ctx.binary} diagnostic [${row.severity}] ${text(row.type) || "diagnostic"}: ${text(row.message)}\n`,
    );
    if (row.severity !== "warning") continue;
    value.findings.push({
      code: "analyzer-diagnostic",
      message: `[warning] ${text(row.type) || "diagnostic"}: ${text(row.message)}`,
      target: ctx.path,
    });
    value.priority = 20;
    value.outcome = "advisory";
    value.reason = "findings-reported";
  }
  value.omittedFindings += Math.max(0, value.findings.length - 20);
  value.findings = value.findings.slice(0, 20);
}
async function contractResult(
  ctx: FileContext,
  version: string,
  changedRangesFlag?: string,
): Promise<FileResult> {
  const args = ["hook", "--format", "json"];
  if (changedRangesFlag) args.push(changedRangesFlag, ctx.ranges);
  args.push(ctx.operand);
  const reply = await invokeAnalyzer(ctx.command, args, ctx.target, ctx.binary);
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
  const value = reportResult(output, ctx, Boolean(changedRangesFlag));
  if (version === "gruff.hook.v2") addDiagnostics(value, output, ctx);
  return value;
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

function prepareFile(
  root: string,
  path: string,
):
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
  if (!target)
    return setupFailure(
      path,
      owner,
      "analyzer-config-missing",
      `No .${binary}.yaml or .${binary}.yml config owns this edited file. Add .${binary}.yaml in the analyzer's project, or opt this folder out in its nested .goat-flow/config.yaml with hooks.gruff-code-quality.enabled: false.`,
    );
  if ("ambiguousRoot" in target)
    return setupFailure(
      path,
      target.ambiguousRoot,
      "analyzer-config-ambiguous",
      `Both .${binary}.yaml and .${binary}.yml exist in ${relative(root, target.ambiguousRoot) || "."}. Keep a single analyzer config there.`,
    );
  const found = discoverAnalyzer(root, owner, target.root, binary);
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

/** Validate the cached probe for each edit. Two languages can select the same command in one project. */
function checkCapabilities(
  ctx: FileContext,
  caps: Capabilities,
  setting: string | undefined,
): FileResult | Extract<Capabilities, { version: string }> {
  if ("error" in caps) {
    if (caps.error === "analyzer-timeout")
      return failure(ctx, caps.error, caps.message, "execution-timeout", 70);
    if (caps.error === "analyzer-capability-unsupported")
      return setupFailure(ctx.path, ctx.target, caps.error, caps.message);
    return failure(ctx, caps.error, caps.message);
  }
  if (!caps.analyzerName || caps.analyzerName === ctx.binary) return caps;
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

/** A proven empty edit needs no analyzer. For uncertain scope, preserve actionable setup failures. */
export async function inspectFile(
  request: EditRequest,
  root: string,
  path: string,
  count: number,
  allowCached: boolean,
  managed: boolean,
  cache: Map<string, Capabilities>,
): Promise<FileResult> {
  const ranges = changedRanges(request, root, path, count, allowCached);
  const unscanned = unscannedResult(ranges, path);
  if (unscanned?.outcome === "pass") return unscanned;
  const selected = prepareFile(root, path);
  if ("outcome" in selected) return selected;
  const { binary, target, command } = selected;
  if (unscanned) return unscanned;
  if (ranges.status === "whole-file")
    process.stderr.write(
      `gruff-code-quality: ${path} is in no Git repository; analysing the whole file\n`,
    );
  const ctx: FileContext = {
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
  const probe = await capabilities(command, target.root, binary, cache);
  const caps = checkCapabilities(ctx, probe, selected.setting);
  if ("outcome" in caps) return caps;
  return contractResult(
    ctx,
    caps.version,
    ranges.fromClaudeEvent ? caps.changedRangesFlag : undefined,
  );
}

/** Direct callers receive legacy prose without turning missing analysis into a clean result. */
export function renderDirectFailure(value: FileResult, path: string): void {
  if (value.completed || !value.findings[0]) return;
  const finding = value.findings[0];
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
  if (
    finding.code.startsWith("git-scope") ||
    finding.code === "analysis-not-applicable"
  )
    message = `no changed lines detected for ${path}; skipping gruff output`;
  process.stderr.write(`gruff-code-quality: ${message}\n`);
}
