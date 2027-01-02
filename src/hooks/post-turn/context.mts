/** Keep bounded Stop input, scanner-owned state and neutral results separate from launcher recovery. */
import { createHash } from "node:crypto";
import { lstatSync, realpathSync } from "node:fs";
import { extname, join } from "node:path";

/** The code, message and repository target retained for Stop feedback. */
export interface PostTurnFinding {
  code: string;
  message: string;
  target: string;
}

/** The first file with a possible credential and the number of files that have one. */
export interface CredentialFiles {
  target: string;
  files: number;
}

/** The live and staging paths for one scanner-owned replay record. */
export interface PostTurnStatePaths {
  relativeDirectory: string;
  directory: string;
  path: string;
  tempPath: string;
}

/** Request-scoped Stop identity, coverage, and findings shared by the scanner and its result adapter. */
export interface PostTurnContext {
  environment: NodeJS.ProcessEnv;
  startedAt: number;
  hookVersion: string;
  managedResultMode: boolean;
  findings: PostTurnFinding[];
  detectedFindings: number;
  incomplete: boolean;
  coverageGap: boolean;
  recordError: boolean;
  boundedReentryEnded: boolean;
  // Present only after all applicable copies have been checked in this invocation.
  binaryFilesChecked?: number;
  unmergedFiles?: number;
  credentials?: CredentialFiles;
  infrastructureFailure: boolean;
  detail: string;
  reasonOverride: string;
  stopPayloadPresent: boolean;
  sessionFingerprint: string;
  stopHookActive: boolean;
  stopPayloadError: string;
  statePaths: PostTurnStatePaths | null;
}

/**
 * Retain the first twenty model-visible findings; the scanner owns the total detected count.
 *
 * @param context - current Stop request, including managed mode and retained findings
 * @param code - stable finding code used by the result consumer
 * @param message - reader-facing explanation
 * @param target - relative path or named scan target
 * @param isFirst - true puts the finding ahead of earlier ones, so a full list cannot drop it
 * @returns nothing; adds the finding in managed mode when there is room
 */
export function recordPostTurnResultFinding(
  context: PostTurnContext,
  code: string,
  message: string,
  target: string,
  isFirst = false,
): void {
  if (!context.managedResultMode) return;
  const finding = { code, message, target };
  if (isFirst) context.findings.unshift(finding);
  else context.findings.push(finding);
  context.findings.splice(20);
}

/**
 * Invariant: extensions label diagnostics only. They never decide which bytes get checked.
 *
 * @param context - current Stop to receive the full count and, in managed mode, a bounded diagnostic
 * @param paths - distinct paths checked in this repository
 * @returns nothing, recording at most eight types and a notice if others were omitted
 */
export function recordBinaryChecks(
  context: PostTurnContext,
  paths: Set<string>,
): void {
  context.binaryFilesChecked = paths.size;
  if (!context.managedResultMode) return;
  const counts = new Map<string, number>();
  for (const path of paths) {
    const extension = extname(path).slice(1).toUpperCase();
    const label = /^[A-Z0-9]{1,12}$/u.test(extension) ? extension : "other";
    const type = label === "WEBP" ? "WebP" : label;
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  const groups = [...counts].sort((a, b) => b[1] - a[1]);
  const labels = groups.slice(0, 8).map(([type, count]) => `${count} ${type}`);
  if (groups.length > 8) labels.push("additional types omitted");
  recordPostTurnResultFinding(
    context,
    "binary-checked",
    `Checked for embedded secrets (${labels.join(", ")}). Full text coverage unavailable.`,
    "project",
  );
}

/**
 * Explain the limited check when a direct Stop ends without a clean result.
 *
 * @param count - distinct paths checked across all repositories
 * @returns one warning with no per-file noise
 */
export function binaryCheckWarning(count: number): string {
  return `${count} binary file${count === 1 ? "" : "s"} checked for embedded secrets. No findings. Full text coverage unavailable. No action required.`;
}

export const findingOwnershipAdvice =
  "Fix findings you introduced. If the change predates your work, belongs to someone else or appears intentional, preserve it and ask the user how to proceed.";

export const rotationAdvice =
  "If genuine, revoke or rotate it immediately. Do not share its value.";

/**
 * Build the reply that shows Claude's owner a credential warning. Claude sends stderr to the model only.
 *
 * @param credentials - first affected file and the number of files, already safe to display
 * @returns one line of JSON for stdout
 */
export function ownerCredentialReply({
  target,
  files,
}: CredentialFiles): string {
  const others =
    files > 1 ? ` and ${files - 1} other file${files === 2 ? "" : "s"}` : "";
  const systemMessage = `Possible credential in ${target}${others}. ${rotationAdvice}`;
  return `${JSON.stringify({ systemMessage })}\n`;
}

/** Summarize Git's unfinished merges in one Stop warning.
 * @param count - distinct unmerged paths across the checked repositories
 * @returns the notice that lets the user keep the merge in progress
 */
export function unmergedFileWarning(count: number): string {
  return `Git reports ${count} unmerged file${count === 1 ? "" : "s"}. Leave the conflict markers for the user to resolve.`;
}

/** Keep a completed binary check and its merge notice in one provider reply.
 * @param findings - standard result findings. The first binary diagnostic keeps its extension breakdown on the first line.
 * @param count - distinct unmerged paths to report once across the workspace
 * @returns nothing. Appends the notice to the binary diagnostic when present.
 */
export function addMergeNoticeToBinaryFinding(
  findings: { code: string; message: string }[],
  count: number,
): void {
  const first = findings[0];
  if (first?.code === "binary-checked")
    first.message += `\n${unmergedFileWarning(count)}`;
}

/**
 * Translate the scanner status and recovery flags into provider-visible coverage and disposition.
 *
 * @param context - current Stop request with scanner evidence
 * @param scannerStatus - exit status returned by the scanner
 * @returns the decision and coverage fields for the managed envelope
 */
function resolvePostTurnOutcome(
  context: PostTurnContext,
  scannerStatus: number,
) {
  let outcome = "incomplete";
  let reasonCode = "coverage-incomplete";
  let coverageStatus = "none";
  let detail = context.detail;
  if (context.recordError) {
    [outcome, reasonCode] =
      context.detectedFindings > 0
        ? ["block", "policy-blocked"]
        : ["unavailable", "hook-unavailable"];
    detail = "Hook result details could not be retained for provider delivery";
  } else if (context.detectedFindings > 0) {
    outcome = "block";
    reasonCode = "policy-blocked";
    coverageStatus =
      context.incomplete || context.coverageGap ? "partial" : "complete";
  } else if (context.boundedReentryEnded) {
    reasonCode = "bounded-reentry-ended";
    detail =
      "The unchanged infrastructure failure ended its bounded provider re-entry; no clean scan was recorded";
  } else if (context.binaryFilesChecked !== undefined) {
    reasonCode = "binary-checks-completed";
  } else if (scannerStatus === 0) {
    [outcome, reasonCode] =
      context.unmergedFiles === undefined
        ? ["pass", "completed-clean"]
        : ["advisory", "findings-reported"];
    coverageStatus = "complete";
  }
  const completedUnits = Number(coverageStatus === "complete");
  return { outcome, reasonCode, coverageStatus, completedUnits, detail };
}

/**
 * Identify the provider, adapter and hook version that produced the Stop result.
 *
 * @param context - Stop state carrying environment metadata and the hook version
 * @returns execution identity and elapsed time for the managed envelope
 */
function postTurnExecution(context: PostTurnContext) {
  const provider = context.environment.GOAT_FLOW_HOOK_PROVIDER ?? "claude";
  const event = context.environment.GOAT_FLOW_HOOK_EVENT ?? "turn-stop";
  return {
    hookVersion: context.hookVersion,
    provider,
    providerMode: context.environment.GOAT_FLOW_HOOK_PROVIDER_MODE ?? "managed",
    adapterName: `${provider}-${event}`,
    adapterVersion: context.environment.GOAT_FLOW_HOOK_ADAPTER_VERSION ?? "1",
    durationMs: Math.max(
      0,
      Math.floor((performance.now() - context.startedAt) / 1000) * 1000,
    ),
    ...(context.infrastructureFailure
      ? { failureClass: "infrastructure" }
      : {}),
  };
}

// Controller children pass their merge and credential counts to the parent. A provider receives the finished notice in one standard finding.
function postTurnFindingDetails(
  context: PostTurnContext,
  outcome: string,
  reasonCode: string,
  detail: string,
) {
  const findings = context.findings.slice(0, 20);
  const isControllerChild =
    context.environment.GOAT_FLOW_POST_TURN_CONTROLLER_CHILD === "1";
  if (isControllerChild && context.credentials)
    return { findings, credentials: context.credentials };
  if (context.unmergedFiles !== undefined) {
    if (isControllerChild)
      return { findings, unmergedFiles: context.unmergedFiles };
    addMergeNoticeToBinaryFinding(findings, context.unmergedFiles);
  }
  if (outcome !== "pass" && findings.length === 0)
    findings.push({
      code: reasonCode,
      message: detail || "The changed-content safety scan did not complete",
      target: "project",
    });
  return { findings };
}

/**
 * Emit the existing neutral Stop contract without promoting missing coverage to a clean result.
 *
 * @param context - managed Stop state with coverage and retained findings
 * @param scannerStatus - scanner status to translate to the neutral result
 * @returns the exit status used after emitting the managed result
 */
export async function emitPostTurnHookResult(
  context: PostTurnContext,
  scannerStatus: number,
): Promise<number> {
  const state = resolvePostTurnOutcome(context, scannerStatus);
  const { outcome, coverageStatus, completedUnits } = state;
  const reasonCode = context.reasonOverride || state.reasonCode;
  const details = postTurnFindingDetails(
    context,
    outcome,
    reasonCode,
    state.detail,
  );
  const event = context.environment.GOAT_FLOW_HOOK_EVENT ?? "turn-stop";
  const runtime = (await import(
    new URL("../hook-launch-runtime.mjs", import.meta.url).href
  )) as {
    /**
     * Fit finding details to the launcher budget while preserving the Stop decision.
     *
     * @param result - safety scan outcome with coverage and findings
     * @returns the delivery envelope with any prior omissions included in the count
     */
    compactHookResultEnvelope(
      result: Record<string, unknown>,
    ): Record<string, unknown>;
  };
  const result = {
    schema: "goat-flow.hook-result.v1",
    hookId: "post-turn-safety",
    event,
    outcome,
    coverage: {
      status: coverageStatus,
      attemptedUnits: 1,
      completedUnits,
      skippedUnits: completedUnits === 1 ? 0 : 1,
    },
    reasonCode,
    ...details,
    ...(reasonCode === "binary-checks-completed"
      ? { binaryFilesChecked: context.binaryFilesChecked }
      : {}),
    ...(context.detectedFindings > 0
      ? {
          summary: {
            detectedFindings: Math.max(
              context.detectedFindings,
              details.findings.length,
            ),
            envelopeOmittedFindings: Math.max(
              0,
              context.detectedFindings - details.findings.length,
            ),
            presentationOmittedFindings: 0,
          },
        }
      : {}),
    execution: postTurnExecution(context),
  };
  process.stdout.write(
    `${JSON.stringify(runtime.compactHookResultEnvelope(result))}\n`,
  );
  return 0;
}

/**
 * Preserve direct scanner status; managed callers receive one neutral result and transport success.
 *
 * @param context - Stop state used to decide whether a managed envelope is due
 * @param scanner - callback that runs the actual scan and reports a status
 * @returns the direct status or the managed response's transport status
 */
export async function finishPostTurnScan(
  context: PostTurnContext,
  scanner: (context: PostTurnContext) => number | Promise<number>,
): Promise<number> {
  const status = await scanner(context);
  return context.managedResultMode
    ? emitPostTurnHookResult(context, status)
    : status;
}

/**
 * Refuse unsupported options before reading provider input or scanning a project.
 *
 * @returns nothing after writing valid invocation options to stderr
 */
export function printPostTurnUsage(): void {
  process.stderr.write("Usage: post-turn-safety.mjs [--self-test]\n");
}

const stopPayloadLimitExceeded = new Error("payload exceeds 1048576 bytes");
const invalidStopPayload = "JSON or required Stop fields are invalid";

/**
 * Collect original provider input under the Stop payload limit.
 *
 * @param input - stream carrying the Stop event
 * @returns decoded input, or an empty string for a direct invocation without a payload
 * @throws when the stream fails or the payload exceeds the byte limit
 */
async function readStopPayload(input: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of input) {
    const chunkBytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += chunkBytes.length;
    if (bytes > 1048576) {
      throw stopPayloadLimitExceeded;
    }
    chunks.push(chunkBytes);
  }
  const text = new TextDecoder("utf-8", {
    fatal: true,
    ignoreBOM: true,
  }).decode(Buffer.concat(chunks));
  let payload = "";
  for (const line of text.split("\n"))
    payload += `${payload === "" ? "" : "\n"}${line}`;
  return payload;
}

/** The provider fields needed to identify the Stop session and whether it is a re-entry. */
interface StopPayload {
  session_id: string;
  stop_hook_active: boolean;
  hook_event_name?: "Stop";
}

/**
 * Require the identity and re-entry fields needed for bounded scanner recovery.
 *
 * @param candidatePayload - decoded provider input before any session identity is retained
 * @returns true when a bounded session ID and Stop continuation flag are present
 */
function isStopPayload(
  candidatePayload: unknown,
): candidatePayload is StopPayload {
  if (candidatePayload === null || typeof candidatePayload !== "object")
    return false;
  const fields = candidatePayload as Record<string, unknown>;
  return (
    typeof fields.session_id === "string" &&
    fields.session_id.length >= 1 &&
    fields.session_id.length <= 512 &&
    typeof fields.stop_hook_active === "boolean" &&
    (fields.hook_event_name === undefined || fields.hook_event_name === "Stop")
  );
}

/**
 * Validate bounded Stop bytes and retain only a session fingerprint and continuation flag.
 *
 * @param context - Stop state that will receive the validated session facts or a safe failure reason
 * @param input - provider stream, defaulting to the hook's stdin
 * @param onStopFields - optional receiver for the three fields the launcher checks on a startup failure
 * @returns true for valid input or a direct invocation with no payload; false for invalid or oversized input
 */
export async function readStopContext(
  context: PostTurnContext,
  input: NodeJS.ReadableStream = process.stdin,
  onStopFields?: (fields: StopPayload) => void,
): Promise<boolean> {
  try {
    const payload = await readStopPayload(input);
    if (payload === "") return true;
    context.stopPayloadPresent = true;
    const parsedPayload: unknown = JSON.parse(payload);
    if (!isStopPayload(parsedPayload)) {
      context.stopPayloadError = invalidStopPayload;
      return false;
    }
    context.sessionFingerprint = createHash("sha256")
      .update(parsedPayload.session_id)
      .digest("hex");
    context.stopHookActive = parsedPayload.stop_hook_active;
    if (onStopFields && parsedPayload.hook_event_name === "Stop") {
      const { session_id, hook_event_name, stop_hook_active } = parsedPayload;
      onStopFields({ session_id, hook_event_name, stop_hook_active });
    }
    return true;
  } catch (error) {
    context.stopPayloadError =
      error === stopPayloadLimitExceeded
        ? stopPayloadLimitExceeded.message
        : invalidStopPayload;
    return false;
  }
}

/**
 * A non-Git root may own legacy scanner state only when its native managed installation is regular.
 *
 * @param context - Stop state that must already contain a valid session fingerprint
 * @returns the physical managed root if eligible for scanner recovery, or null
 */
export function resolveStopReentryRootWithoutGit(
  context: PostTurnContext,
): string | null {
  if (!context.stopPayloadPresent || context.sessionFingerprint === "")
    return null;
  try {
    const root = realpathSync(process.cwd());
    for (const path of [
      join(root, ".goat-flow"),
      join(root, ".goat-flow", "hooks"),
    ]) {
      const entry = lstatSync(path);
      if (!entry.isDirectory() || entry.isSymbolicLink()) return null;
    }
    const scanner = lstatSync(
      join(root, ".goat-flow", "hooks", "post-turn-safety.mjs"),
    );
    return scanner.isFile() && !scanner.isSymbolicLink() ? root : null;
  } catch {
    return null;
  }
}

/**
 * Keep scanner state in its existing ignored location, keyed by a bounded validated fingerprint.
 *
 * @param context - validated Stop identity whose scanner state paths will be set
 * @param root - project that owns the local scratchpad
 * @returns the live and staging paths installed in context
 */
export function setStopStatePaths(
  context: PostTurnContext,
  root: string,
): PostTurnStatePaths {
  const relativeDirectory = ".goat-flow/scratchpad";
  const directory = join(root, relativeDirectory);
  const key = context.sessionFingerprint.slice(0, 32) || "direct";
  const path = join(directory, `post-turn-safety-reentry-v1-${key}.state`);
  context.statePaths = {
    relativeDirectory,
    directory,
    path,
    tempPath: `${path}.tmp`,
  };
  return context.statePaths;
}

/**
 * Report the host's actual permission bits; unreadable state never grants a recovery allowance.
 *
 * @param path - scanner-owned record whose mode must be checked
 * @returns the octal permission bits, or null when the entry cannot be inspected
 */
export function readStopStateMode(path: string): string | null {
  try {
    return (lstatSync(path).mode & 0o777).toString(8);
  } catch {
    return null;
  }
}
