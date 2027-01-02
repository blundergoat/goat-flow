#!/usr/bin/env node
/**
 * Runs Gruff checks on source files an agent edited.
 *
 * Use from PostToolUse after a write, edit, or terminal action changes project files.
 * The agent receives findings and coverage gaps in a reply sized for its provider.
 */
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  lstatSync,
  unlinkSync,
  rmSync,
  writeFileSync,
  chmodSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { HOOK_RESULT_ENVELOPE_LIMIT_BYTES } from "./hook-output.mjs";
import { reportNativeLauncherUnavailable } from "./hook-launch.mjs";
import {
  analysisDeadline,
  AnalyzerBudgetExceeded,
  entryRoot,
  isEdit,
  parseEditRequest,
  selectedPaths,
  unattributedPaths,
  type EditRequest,
  type PathSelection,
} from "./gruff/scope.mjs";
import {
  inspectFile,
  renderDirectFailure,
  result,
  type FileResult,
  type Finding,
} from "./gruff/feedback.mjs";
import { antigravityEdit } from "./gruff/antigravity.mjs";
import type { Capabilities } from "./gruff/analyzer.mjs";

const version =
  readFileSync(fileURLToPath(import.meta.url), "utf8").match(
    /^\/\/ goat-flow-hook-version: ([^\r\n ]+)$/mu,
  )?.[1] ?? "";
const managed = [
  "GOAT_FLOW_HOOK_PROVIDER",
  "GOAT_FLOW_HOOK_EVENT",
  "GOAT_FLOW_HOOK_PROVIDER_MODE",
  "GOAT_FLOW_HOOK_ADAPTER_VERSION",
].every((key) => Boolean(process.env[key]));
// Antigravity adapter v2 queues edits until the next PreInvocation can deliver the findings to the model.
const deferAntigravityEdits =
  managed &&
  process.env.GOAT_FLOW_HOOK_PROVIDER === "antigravity" &&
  process.env.GOAT_FLOW_HOOK_ADAPTER_VERSION === "2";
const started = performance.now();
const MAX_REPLY_FINDINGS = 20;

/** Keep the POSIX checksum identity so a runtime migration does not repeat today's health notice. */
function checksum(text: string): number {
  const bytes = Buffer.from(text);
  let crc = 0;
  /**
   * Fold the next byte into the checksum used to name the session health marker.
   *
   * @param byte - one input byte from the already encoded marker identity
   * @returns nothing; advances the checksum by eight bits
   */
  const step = (byte: number) => {
    crc = (crc ^ (byte << 24)) >>> 0;
    for (let bit = 0; bit < 8; bit += 1)
      crc = ((crc << 1) ^ (crc & 0x80000000 ? 0x04c11db7 : 0)) >>> 0;
  };
  for (const byte of bytes) step(byte);
  for (let length = bytes.length; length > 0; length = Math.floor(length / 256))
    step(length & 255);
  return ~crc >>> 0;
}

/** Remove expired checksum-named markers inside this install's own events directory. */
function pruneMarkers(root: string, directory: string, names: RegExp): void {
  const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
  try {
    if (
      realpathSync(directory) !==
      join(realpathSync(root), ".goat-flow/logs/events")
    )
      return;
    for (const name of readdirSync(directory)) {
      if (!names.test(name)) continue;
      const path = join(directory, name);
      const info = lstatSync(path);
      if (info.isFile() && info.nlink === 1 && info.mtimeMs < cutoff)
        unlinkSync(path);
    }
  } catch {
    // A concurrent removal or inaccessible directory leaves the remaining markers for the next exchange.
  }
}

/**
 * Writes missing marker directories one at a time so a linked parent cannot redirect the next write.
 *
 * @param root - selected project
 * @returns the verified events directory
 * @throws when a folder cannot be created or a link replaces a directory
 */
function markerDirectory(root: string): string {
  let directory = realpathSync(root);
  for (const part of [".goat-flow", "logs", "events"]) {
    directory = join(directory, part);
    mkdirSync(directory, { recursive: true });
    if (!lstatSync(directory).isDirectory())
      throw new Error("Invalid Gruff marker directory");
  }
  return directory;
}

/** Name the session's marker for one repair. Different analyzers can share a failure code, so the exact text counts. */
function setupMarker(
  session: string,
  finding: Finding,
  setupRoot: string,
): string {
  const identity = JSON.stringify([
    session,
    setupRoot,
    finding.code,
    finding.message,
  ]);
  const digest = createHash("sha256").update(identity).digest("hex");
  return ".gruff-hook-setup." + digest;
}

/**
 * Skip a repeated missing-config notice before counting coverage. Edits in configured languages still contribute findings.
 * Without a session ID or an earlier notice for this project and language, the caller reports the gap in full.
 */
function isKnownConfigGap(
  root: string,
  session: string,
  { findings: [finding], setupRoot }: FileResult,
): boolean {
  if (!session || !setupRoot || finding?.code !== "analyzer-config-missing")
    return false;
  const name = setupMarker(session, finding, setupRoot);
  try {
    return lstatSync(join(root, ".goat-flow/logs/events", name)).isFile();
  } catch {
    // A first edit or an expired marker leaves no record of a previous notice.
    return false;
  }
}

/**
 * Shorten identical repairs within a session and root.
 *
 * Writes an exclusive marker keyed by a fingerprint of session, config root and the exact repair.
 */
function shortenRepeatedSetup(
  root: string,
  session: string,
  finding: Finding,
  setupRoot: string,
): void {
  // Markers are kept per session, so a reply without a session id always carries the full repair.
  if (!session) return;
  try {
    const directory = markerDirectory(root);
    const marker = join(directory, setupMarker(session, finding, setupRoot));
    try {
      writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
    } catch (error) {
      // An existing marker means this session already showed the same repair in full; any other write failure keeps the full text.
      if (
        (error as NodeJS.ErrnoException).code === "EEXIST" &&
        lstatSync(marker).isFile()
      )
        finding.message = "Setup issue already reported this session.";
      return;
    }
    pruneMarkers(root, directory, /^\.gruff-hook-setup\.[a-f0-9]{64}$/u);
  } catch {
    // Without a trustworthy marker, repeat the full repair instructions.
  }
}

/**
 * Health persistence is optional and never suppresses findings or weakens the analyzer outcome.
 *
 * Writes the successful exchange marker and reports its status on stderr.
 */
function announceHealth(
  root: string,
  request: EditRequest,
  binary: string,
): void {
  // A batch of excluded modules has no verified analyzer to announce.
  if (!binary) return;
  if (!request.session) {
    process.stderr.write(
      `gruff-code-quality: verified analyzer exchange (${binary}); session id unavailable, so health will be announced again.\n`,
    );
    return;
  }
  const day =
    process.env.GRUFF_CODE_QUALITY_HEALTH_DAY ??
    new Date().toISOString().slice(0, 10);
  const expected = `schema=gruff-hook-health.v1\nsession=${request.session}\nproject=${root}\nhookVersion=${version}\nday=${day}\nbinary=${binary}\n`;
  const identity = `${request.session}|${root}|${binary}|${version}|${day}`;
  try {
    const directory = markerDirectory(root);
    const path = join(directory, `.gruff-hook-health.${checksum(identity)}`);
    const prior = lstatSync(path, { throwIfNoEntry: false });
    if (prior) {
      if (!prior.isFile() || prior.nlink !== 1)
        throw new Error("Invalid Gruff health marker");
      if (readFileSync(path, "utf8") === expected) return;
      // Replace a malformed private marker without writing through a link that appeared since the check.
      unlinkSync(path);
    }
    writeFileSync(path, expected, { flag: "wx", mode: 0o600 });
    pruneMarkers(root, directory, /^\.gruff-hook-health\.[0-9]+$/u);
    process.stderr.write(
      `gruff-code-quality: verified analyzer exchange (${binary}); health is current for this session.\n`,
    );
  } catch {
    process.stderr.write(
      `gruff-code-quality: verified analyzer exchange (${binary}); health marker could not be stored.\n`,
    );
  }
}

/**
 * Attach the provider, adapter and installed hook version to a managed result.
 *
 * @param provider - provider identity selected by the launcher
 * @param event - normalized lifecycle event delivering the result
 * @returns the execution metadata accompanying coverage and findings
 */
function executionIdentity(provider: string, event: string) {
  return {
    hookVersion: version,
    provider,
    providerMode: process.env.GOAT_FLOW_HOOK_PROVIDER_MODE ?? "managed",
    adapterName: `${provider}-${event}`,
    adapterVersion: process.env.GOAT_FLOW_HOOK_ADAPTER_VERSION ?? "1",
    durationMs: Math.floor(performance.now() - started),
  };
}

/**
 * Report incomplete work even when an attempted-file count happens to match.
 *
 * @param attempted - number of files considered for the edit
 * @param completed - number with complete scope or analyzer evidence
 * @param forceNone - whether request failure makes checked coverage unavailable
 * @returns complete, partial, or none for the managed result
 */
function coverageStatus(
  attempted: number,
  completed: number,
  forceNone: boolean,
): string {
  if (forceNone) return "none";
  return attempted === completed
    ? "complete"
    : completed > 0
      ? "partial"
      : "none";
}

/**
 * Write one managed edit result while retaining coverage and bounded finding counts.
 *
 * @param fileResult - highest-priority disposition for the edit
 * @param attempted - number of selected files that counted toward coverage
 * @param completed - number of selected files whose check completed
 * @param findings - findings eligible to relay to the provider
 * @param forceNone - whether the top-level result requires no coverage
 * @param alreadyOmitted - findings dropped before combining results
 * @returns nothing after writing the managed envelope, or immediately in direct mode
 */
async function emit(
  fileResult: FileResult,
  attempted = 0,
  completed = 0,
  findings = fileResult.findings,
  forceNone = false,
  alreadyOmitted = 0,
): Promise<void> {
  if (!managed) return;
  const provider = process.env.GOAT_FLOW_HOOK_PROVIDER ?? "claude";
  const event = process.env.GOAT_FLOW_HOOK_EVENT ?? "post-tool";
  const delivered = findings.slice(0, MAX_REPLY_FINDINGS);
  const omitted = alreadyOmitted + findings.length - delivered.length;
  const summary = {
    detectedFindings: delivered.length + omitted,
    envelopeOmittedFindings: omitted,
    presentationOmittedFindings: 0,
  };
  const envelope = {
    schema: "goat-flow.hook-result.v1",
    hookId: "gruff-code-quality",
    event,
    outcome: fileResult.outcome,
    coverage: {
      status: coverageStatus(attempted, completed, forceNone),
      attemptedUnits: attempted,
      completedUnits: completed,
      skippedUnits: attempted - completed,
    },
    reasonCode: fileResult.reason,
    findings: delivered,
    summary: omitted > 0 ? summary : undefined,
    execution: executionIdentity(provider, event),
  };
  await writeGruffEnvelope(envelope, summary);
}

/** Write one complete envelope to stdout and await its callback before callers finalize claims. */
function writeStdout(text: string): Promise<void> {
  return new Promise((resolveWrite, rejectWrite) => {
    process.stdout.write(text, (error) => {
      if (error) rejectWrite(error);
      else resolveWrite();
    });
  });
}

/** Write one managed hook result, retaining finding counts when a large batch needs shorter detail. */
async function writeGruffEnvelope(
  envelope: object,
  summary: Record<string, number>,
): Promise<void> {
  const output = JSON.stringify(envelope) + "\n";
  if (Buffer.byteLength(output) <= HOOK_RESULT_ENVELOPE_LIMIT_BYTES) {
    await writeStdout(output);
    return;
  }
  // Compact the complete batch before the launcher decodes it. The provider has a separate reply limit.
  const runtime = (await import(
    new URL("./hook-launch-runtime.mjs", import.meta.url).href
  )) as {
    /**
     * Shorten oversized Gruff output while preserving the total finding count.
     *
     * @param result - complete scan result with its summary
     * @returns the delivery envelope with omitted findings counted separately
     */
    compactHookResultEnvelope(result: object): object;
  };
  await writeStdout(
    JSON.stringify(
      runtime.compactHookResultEnvelope({ ...envelope, summary }),
    ) + "\n",
  );
}

/**
 * Preserve an unreadable edit as incomplete with no claimed coverage.
 *
 * @returns completion of the managed invalid-input response
 */
function emitInvalid(): Promise<void> {
  const invalidResult = result(60, "incomplete", "input-invalid", {
    code: "unsupported-tool-payload",
    message: "The completed tool did not identify a supported source edit",
    target: "project",
  });
  return emit(invalidResult, 0, 0, invalidResult.findings, true);
}

/**
 * Exercise the installed evaluator against an isolated source file and Node analyzer.
 *
 * Writes an isolated fixture, runs its analyzer, and removes the fixture afterward.
 *
 * @returns zero after a verified scan, or two when setup or analysis fails
 * @throws when the temporary fixture cannot be created or removed
 */
async function selfTest(): Promise<number> {
  const root = mkdtempSync(join(tmpdir(), "goat-gruff-self-test-"));
  try {
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "sample.ts"), "const sample = 1;\n");
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    const binary = join(root, "bin/gruff-ts");
    writeFileSync(
      binary,
      '#!/usr/bin/env node\nif (process.argv[2] !== "hook") process.exit(2);\nconst result = process.argv.includes("--capabilities") ? { flags: {}, supports: {} } : { findings: [] };\nconsole.log(JSON.stringify({ contractVersion: "gruff.hook.v1", ...result }));\n',
    );
    chmodSync(binary, 0o755);
    const request = parseEditRequest(
      Buffer.from(
        JSON.stringify({
          tool_name: "Edit",
          tool_input: {
            file_path: "sample.ts",
            changed_ranges: [{ start: 1, end: 1 }],
          },
        }),
      ),
    );
    const outcome = await inspectFile(
      request,
      root,
      "sample.ts",
      1,
      false,
      true,
      { cache: new Map(), deadlineMs: analysisDeadline },
    );
    if (outcome?.outcome !== "pass" || !outcome.verified)
      throw new Error(
        outcome?.findings[0]?.message ?? "analyzer did not complete",
      );
    process.stdout.write("gruff-code-quality self-test: ok\n");
    return 0;
  } catch (error) {
    process.stderr.write(
      `gruff-code-quality self-test: ${error instanceof Error ? error.message : "failed"}\n`,
    );
    return 2;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Name a few unchecked files without letting unusually long paths crowd out the completed findings. */
function timeoutMessage(paths: string[], processed: number): string {
  const unchecked = paths.length - processed;
  const sample = paths
    .slice(processed, processed + 3)
    .map((path) =>
      JSON.stringify(path.length > 120 ? `…${path.slice(-119)}` : path),
    )
    .join(", ");
  return `${unchecked} ${unchecked === 1 ? "file" : "files"} unchecked. Gruff ran out of time. Run Gruff directly on ${sample}${unchecked > 3 ? " and the other unchecked files" : ""}.`;
}

/**
 * Put the decisive failure first so it represents its repair group even at the reply limit.
 * Contract: grouping setup advice changes the displayed findings but preserves the file counts.
 */
function prepareReplyFindings(
  root: string,
  session: string,
  overallResult: FileResult,
  findings: Finding[],
  setupRoots: Map<Finding, string>,
): Finding[] {
  if (!managed) return findings;
  const decisive = overallResult.findings[0];
  if (decisive && overallResult.priority >= 60) {
    const index = findings.indexOf(decisive);
    findings.splice(index, 1);
    findings.unshift(decisive);
  }
  if (!setupRoots.size) return findings;
  const repairs = new Map<
    string,
    { finding: Finding; setupRoot: string; count: number }
  >();
  const grouped = findings.filter((finding) => {
    const setupRoot = setupRoots.get(finding);
    if (!setupRoot) return true;
    const key = JSON.stringify([setupRoot, finding.code, finding.message]);
    const repair = repairs.get(key);
    if (repair) {
      repair.count += 1;
      return false;
    }
    repairs.set(key, { finding, setupRoot, count: 1 });
    return true;
  });
  // Omitted repairs still need full instructions the first time they reach the envelope.
  const delivered = new Set(grouped.slice(0, MAX_REPLY_FINDINGS));
  for (const { finding, setupRoot, count } of repairs.values()) {
    if (!delivered.has(finding)) continue;
    // Fingerprint the original repair before adding this batch's file count.
    shortenRepeatedSetup(root, session, finding, setupRoot);
    if (count > 1) {
      const owner =
        relative(root, setupRoot).replaceAll("\\", "/") || "the project root";
      finding.message = `${count} files unchecked in ${owner}. ${finding.message}`;
    }
  }
  return grouped;
}

/**
 * Build bounded coverage-gap findings from outside-project paths, missing queue records, and expired edits.
 *
 * The ordering contract caps outside-project targets at 20 and places missing-queue and expired-queue notices ahead of per-path gaps so at least one queue gap always survives reply truncation.
 *
 * @param unscannedPaths - files outside this install's coverage boundary
 * @param missedEdits - queued edits whose path scope could not be read
 * @param expiredEdits - queued edits retired after the 10-minute expiry window
 * @returns the ordered coverage findings and count of outside-project paths omitted by the 20-item cap
 */
function buildCoverageFindings(
  unscannedPaths: string[],
  missedEdits: number,
  expiredEdits: number,
): {
  coverageFindings: Finding[];
  omittedCoverage: number;
  leadingCoverageCount: number;
} {
  const coverageFindings: Finding[] = unscannedPaths
    .slice(0, MAX_REPLY_FINDINGS)
    .map((target) => ({
      code: "edited-path-outside-project",
      message:
        "The edited source file is outside the selected project, so Gruff did not analyse it",
      target: target.replaceAll("\\", "/"),
    }));
  const omittedCoverage = unscannedPaths.length - coverageFindings.length;
  let queueWarnings = 0;
  if (expiredEdits) {
    queueWarnings += 1;
    coverageFindings.unshift({
      code: "expired-edit-queue",
      message:
        "Queued edits expired after 10 minutes before Gruff checked them. Run Gruff directly to cover missed edits.",
      target: "project",
    });
  }
  if (missedEdits) {
    queueWarnings += 1;
    coverageFindings.unshift({
      code: "incomplete-edit-queue",
      message:
        "Gruff could not read all edited paths. Run the project checks to cover the missing edits.",
      target: "project",
    });
  }
  return {
    coverageFindings,
    omittedCoverage,
    leadingCoverageCount: Math.max(1, queueWarnings),
  };
}

/**
 * Check the files this install can reach and report any remaining coverage gaps in the same reply.
 *
 * Contract: excluded modules contribute no coverage units. A failed Git lookup still counts as an attempt.
 *
 * @param selection - Candidate files and any failures from Git's ignore checks.
 * @param unscannedPaths - Files in the agent's project that this install could not reach. An empty list adds no coverage warning.
 * @param missedEdits - Queued edits with no usable path information. Count each once alongside the known files.
 * @param expiredEdits - Queued edits retired after the 10-minute expiry window before Gruff checked them.
 * @throws when an unexpected analyzer or delivery failure needs the launcher's unavailable reply
 */
async function inspectSelectedFiles(
  root: string,
  request: EditRequest,
  selection: PathSelection,
  unscannedPaths: string[],
  missedEdits: number,
  expiredEdits = 0,
): Promise<void> {
  const { paths, namedCount, gitFailures } = selection;
  const batch = {
    cache: new Map<string, Capabilities>(),
    deadlineMs: analysisDeadline,
  };
  const skipped = unscannedPaths.length + missedEdits + expiredEdits;
  let overallResult = skipped
    ? result(60, "incomplete", "coverage-incomplete")
    : result(-1, "pass", "completed-clean");
  let attemptedFiles = skipped;
  let completedFiles = 0;
  // Only a verified analyzer run can confirm that Gruff is working for this project.
  let lastVerifiedAnalyzer = "";
  const { coverageFindings, omittedCoverage, leadingCoverageCount } =
    buildCoverageFindings(unscannedPaths, missedEdits, expiredEdits);
  let omitted = omittedCoverage;
  // Keep both queue-level warnings (missing and expired edits) ahead of analyzer findings so neither is lost to the 20-item cap.
  const findings = coverageFindings.slice(0, leadingCoverageCount);
  const setupRoots = new Map<Finding, string>();
  // A failed ignore check leaves this file unscanned even when the agent supplied ranges.
  function inspectPath(path: string): FileResult | Promise<FileResult | null> {
    if (gitFailures?.has(path))
      return result(60, "incomplete", "coverage-incomplete", {
        code: "git-scope-failed",
        message: "Git could not determine whether this edited file is ignored",
        target: path,
      });
    // A pathless edit in a repo with no first commit can use staged ranges when there are no unstaged changes.
    return inspectFile(
      request,
      root,
      path,
      namedCount ?? paths.length,
      request.paths.length === 0,
      managed,
      batch,
    );
  }

  // Collect each result immediately so a later timeout can still return finished findings.
  function recordFile(path: string, fileResult: FileResult): void {
    if (isKnownConfigGap(root, request.session, fileResult)) return;
    attemptedFiles++;
    if (!managed) renderDirectFailure(fileResult, path);
    if (fileResult.setupRoot && fileResult.findings[0])
      setupRoots.set(fileResult.findings[0], fileResult.setupRoot);
    completedFiles += fileResult.completed;
    findings.push(...fileResult.findings);
    omitted += fileResult.omittedFindings;
    if (fileResult.priority > overallResult.priority)
      overallResult = fileResult;
    if (fileResult.verified) lastVerifiedAnalyzer = fileResult.binary;
  }

  // Track the position separately from coverage. A module excluded by its analyzer consumes no coverage unit.
  let processed = 0;
  try {
    for (const path of paths) {
      if (performance.now() >= analysisDeadline)
        throw new AnalyzerBudgetExceeded();
      const fileResult = await inspectPath(path);
      processed++;
      if (fileResult) recordFile(path, fileResult);
    }
  } catch (error) {
    if (!(error instanceof AnalyzerBudgetExceeded)) throw error;
    attemptedFiles += paths.length - processed;
    const message = timeoutMessage(paths, processed);
    const timeout = result(60, "incomplete", "coverage-incomplete", {
      code: "analysis-budget-exhausted",
      message,
      target: "project",
    });
    if (timeout.priority >= overallResult.priority) overallResult = timeout;
    findings.unshift(...timeout.findings);
    if (!managed) process.stdout.write(`gruff-code-quality: ${message}\n`);
  }
  // Publish a health signal only when this edit verified an analyzer.
  announceHealth(root, request, lastVerifiedAnalyzer);
  findings.push(...coverageFindings.slice(leadingCoverageCount));
  const replyFindings = prepareReplyFindings(
    root,
    request.session,
    overallResult,
    findings,
    setupRoots,
  );
  await emit(
    overallResult,
    attemptedFiles,
    completedFiles,
    replyFindings,
    false,
    omitted,
  );
}

/**
 * Read the agent's tool event and decide whether to run Gruff, report incomplete input, or finish quietly.
 *
 * Reads provider stdin, writes diagnostics, and publishes a managed result when required.
 */
async function evaluate(): Promise<void> {
  let request: EditRequest;
  let missedEdits = 0;
  let expiredEdits = 0;
  let completeClaim: (() => void) | undefined;
  try {
    request = parseEditRequest(readFileSync(0));
  } catch {
    // For example, a manual replay with truncated JSON cannot identify which edit to check.
    return emitInvalid();
  }
  if (deferAntigravityEdits) {
    const isInvocation = request.payload.hookEventName === "PreInvocation";
    if (isInvocation)
      process.env.GOAT_FLOW_HOOK_PROVIDER_MODE = "pre-invocation";
    // PostToolUse queues successful edits. PreInvocation collects this conversation's paths for one scan.
    // A null result means no scan is due, including when an edit was just queued.
    let scanRequest;
    try {
      scanRequest = antigravityEdit(entryRoot(), request);
    } catch {
      // A read-only state directory can prevent queuing. PostToolUse cannot deliver model feedback, so report the lost edit on stderr.
      const message = isInvocation
        ? "Gruff could not access the edit queue. Run the project checks to cover pending edits."
        : "Gruff could not queue this edit. Run the project checks to cover it.";
      if (!isInvocation) process.stderr.write(message + "\n");
      const queueFailure = result(60, "incomplete", "coverage-incomplete", {
        code: "incomplete-edit-queue",
        message,
        target: "project",
      });
      return emit(queueFailure, 0, 0, queueFailure.findings, true);
    }
    if (scanRequest === "invalid-event") return emitInvalid();
    if (!scanRequest) return emit(result(0, "pass", "completed-clean"));
    request = scanRequest;
    missedEdits = scanRequest.missedEdits;
    expiredEdits = scanRequest.expiredEdits;
    completeClaim = scanRequest.completeClaim;
  }
  // Keep the active Antigravity claim on disk until emit() finishes so an interruption stays recoverable.
  await inspectEdit(request, missedEdits, expiredEdits);
  completeClaim?.();
}

/**
 * Check one edit or a queued batch. If Git runs out of time during selection, report that no scan could start.
 *
 * @throws Unexpected selection or delivery errors so the launcher can report the hook as unavailable.
 */
async function inspectEdit(
  request: EditRequest,
  missedEdits: number,
  expiredEdits = 0,
): Promise<void> {
  // An event without a tool name cannot tell Gruff whether the agent made an edit.
  if (!request.tool) {
    return emitInvalid();
  }
  // Non-edit actions can finish quietly because there is no changed source to review.
  if (!isEdit(request)) {
    await emit(result(0, "pass", "completed-clean"));
    return;
  }
  const root = entryRoot();
  // A missing or expired queue entry cannot identify this conversation's files. Do not fall back to all dirty files in the checkout.
  if (missedEdits + expiredEdits > 0 && !request.paths.length)
    return inspectSelectedFiles(
      root,
      request,
      { paths: [], failed: false },
      [],
      missedEdits,
      expiredEdits,
    );
  let selection: PathSelection;
  try {
    selection = selectedPaths(root, request);
  } catch (error) {
    if (!(error instanceof AnalyzerBudgetExceeded)) throw error;
    const timeout = result(60, "incomplete", "coverage-incomplete", {
      code: "analysis-budget-exhausted",
      message:
        "Gruff ran out of time identifying edited files. Run Gruff directly on the project.",
      target: "project",
    });
    if (!managed) renderDirectFailure(timeout, "project");
    return emit(
      timeout,
      request.paths.length + missedEdits + expiredEdits,
      0,
      timeout.findings,
      true,
    );
  }
  // A failed Git lookup leaves coverage unknown, even if Gruff found no file to scan.
  if (selection.failed) {
    const scopeFailure = result(60, "incomplete", "coverage-incomplete", {
      code: "git-scope-failed",
      message: "Git could not identify source files changed by this edit",
      target: "project",
    });
    await emit(scopeFailure, 0, 0, scopeFailure.findings, true);
    return;
  }
  await inspectSelectedFiles(
    root,
    request,
    selection,
    unattributedPaths(root, request),
    missedEdits,
    expiredEdits,
  );
}

try {
  const args = process.argv.slice(2);
  if (args[0] === "--root" && args[1]) {
    process.chdir(args[1]);
    args.splice(0, 2);
  }
  if (
    args.length === 1 &&
    ["--self-test", "--self-test=smoke"].includes(args[0] ?? "")
  )
    process.exitCode = await selfTest();
  else if (args.length > 0) {
    process.stderr.write(
      "Usage: gruff-code-quality.mjs [--self-test|--self-test=smoke]\n",
    );
    process.exitCode = 2;
  } else await evaluate();
} catch (error) {
  process.exitCode = await reportNativeLauncherUnavailable(
    "gruff",
    null,
    null,
    "gruff-code-quality",
    {
      unavailableReasonCode: "hook-unavailable",
      userFacingReason:
        error instanceof Error ? error.message : "Gruff evaluation failed",
    },
  );
}
