/**
 * Runs the six `goat-flow security` actions for Semgrep and Gitleaks and prints their JSON.
 *
 * Only `run` starts a program, only `report` writes a project file, and neither can be reached from another action.
 * A refusal exits 2 and incomplete evidence exits 1, so a script cannot mistake either for a finished scan.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { CLIError } from "./cli-error.js";
import type { ParsedCLI, SecurityRequest } from "./cli-types.js";
import {
  acquireScanLock,
  gitleaksSandboxCommand,
  missingControls,
  openScanWorkspace,
  SANDBOX_PATHS,
  sandboxCommand,
  sandboxSelfTest,
  type SandboxCommand,
} from "./security/containment.js";
import {
  canonicalDigest,
  emptyCoverage,
  exitCodeForState,
  SCAN_LIMITS,
  SCAN_SCHEMA,
  type ParsedScan,
  type ScanState,
  type SecurityScanResult,
} from "./security/contract.js";
import {
  importGitleaksReport,
  importSemgrepReport,
  readSuppliedBytes,
} from "./security/evidence-import.js";
import { copyHistory } from "./security/git-history.js";
import {
  gitleaksArguments,
  parseGitleaksOutput,
} from "./security/gitleaks-adapter.js";
import { discoverGitleaks } from "./security/gitleaks-discovery.js";
import {
  buildGitleaksPreview,
  type GitleaksPlan,
} from "./security/gitleaks-preview.js";
import { compareSavedReports } from "./security/report-comparison.js";
import {
  buildScanPreview,
  resolveTargetRoot,
  type PreviewRequest,
  type PreviewResult,
  type ScanPreview,
  type SemgrepPlan,
} from "./security/scan-preview.js";
import { copyScanSelection } from "./security/scan-snapshot.js";
import {
  superviseScan,
  type ScanEnding,
  type SupervisedOutcome,
} from "./security/scan-supervisor.js";
import {
  assertReportDestination,
  renderSecurityReport,
  writeSecurityReport,
} from "./security/security-report.js";
import {
  parseSemgrepOutput,
  semgrepArguments,
} from "./security/semgrep-adapter.js";
import { discoverSemgrep } from "./security/tool-discovery.js";
import { UNSAFE_SINGLE_LINE_CHARACTER } from "./terminal-safe-text.js";

const INTERRUPTS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** Trusted inputs for one approved scan, whichever scanner it uses. */
type ScanPlan = SemgrepPlan | GitleaksPlan;

/** How a stopped scan is reported; `exited` is absent because its output still has to be parsed. */
const STOPPED: Readonly<
  Record<
    Exclude<ScanEnding, "exited">,
    readonly [state: ScanState, reason: string]
  >
> = {
  "not-started": ["failed", "The sandbox program could not start."],
  "timed-out": ["timed-out", "The scan reached its time limit."],
  cancelled: ["cancelled", "The scan was interrupted."],
  truncated: ["truncated", "The scanner printed more than the output limit."],
  "memory-limit": ["truncated", "The scan reached its memory limit."],
  "process-limit": ["truncated", "The scan reached its process limit."],
};

/** Print one result for the person or script that asked for it. */
function printJson(result: unknown): void {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

/** Capture the host facts that a preview and its run must agree on. */
function previewRequest(
  projectPath: string,
  request: SecurityRequest,
): PreviewRequest {
  return {
    projectPath,
    scopes: request.scopes,
    searchPath: process.env.PATH,
    platform: process.platform,
    userId: process.getuid?.(),
  };
}

/**
 * Build the preview for the requested scanner and mode.
 * Gitleaks files and history have separate previews and each needs its own approval.
 */
function buildPreview(
  projectPath: string,
  request: SecurityRequest,
): PreviewResult<ScanPlan> {
  const host = previewRequest(projectPath, request);
  if (request.scanner === "gitleaks")
    return buildGitleaksPreview(host, request.history ? "history" : "files");
  return buildScanPreview(host);
}

/**
 * Describe both scanners and the sandbox controls.
 * Invariant: this reads files only, so it is safe to run before any approval.
 */
function showTools(projectPath: string): void {
  const host = {
    targetRoot: resolveTargetRoot(projectPath),
    searchPath: process.env.PATH,
    platform: process.platform,
    userId: process.getuid?.(),
  };
  const { program: _semgrepProgram, ...semgrep } = discoverSemgrep(host);
  const { program: _gitleaksProgram, ...gitleaks } = discoverGitleaks(host);
  const missing = missingControls(process.platform, process.getuid?.());
  printJson({
    schemaVersion: "goat-flow.security-tools.v1",
    scanners: [semgrep, gitleaks],
    sandbox: {
      state: missing.length === 0 ? "present" : "missing",
      problems: missing,
      note: "A run tests the sandbox before it starts the scanner.",
    },
  });
}

/**
 * Record the outcome of `security run`. Even a withheld run gets a result time, so check the state before assuming a scanner started.
 * Invariant: a matching digest identifies the preview, even if a busy lock later prevents the scan.
 * The result can claim `AUTHORIZED-PREVIEW` only when the project could not change the rules.
 *
 * @param preview - preview rebuilt for this run
 * @param outcome - parsed evidence, or the reason none was produced
 *
 * @param details - discarded error bytes and private copies left by earlier runs
 * @param digestMatches - whether the person's digest matched the rebuilt preview
 * @returns the run result in the shared scan schema
 */
function executedResult(
  preview: ScanPreview,
  outcome: ParsedScan,
  details: { discardedErrorBytes: number | null; leftoverCopies: string[] },
  digestMatches: boolean,
): SecurityScanResult {
  return {
    schemaVersion: SCAN_SCHEMA,
    evidenceUse: "lead-only",
    origin: "executed",
    ...outcome,
    leadCount: outcome.leads.length,
    run: {
      scanner: preview.scanner.name,
      mode: preview.target.mode,
      version: preview.scanner.version,
      scope: preview.target.scope,
      snapshotDigest: preview.target.snapshotDigest,
      rulesDigest: preview.rules.sha256,
      limitsDigest: canonicalDigest(preview.limits),
      previewDigest: digestMatches ? preview.previewDigest : null,
      revision: preview.target.revision,
      scannedAt: new Date().toISOString(),
      provenance:
        digestMatches && preview.rules.trust !== "UNVERIFIED"
          ? "AUTHORIZED-PREVIEW"
          : "UNVERIFIED",
    },
    ...details,
  };
}

/** Describe evidence that never reached the parser, with every selected file counted as unscanned. */
function withoutEvidence(
  preview: ScanPreview,
  state: ScanState,
  reasons: string[],
): ParsedScan {
  return {
    state,
    reasons,
    coverage: emptyCoverage(preview.target.files),
    leads: [],
  };
}

/**
 * Parse Gitleaks output for the approved mode.
 * A result is never complete after Gitleaks wrote errors, or for a shallow clone, which stops before its oldest commits.
 */
function interpretGitleaks(
  plan: GitleaksPlan,
  outcome: SupervisedOutcome,
): ParsedScan {
  const { source } = plan;
  const parsed = parseGitleaksOutput(outcome.stdout, {
    exitCode: outcome.exitCode,
    mode: source.mode,
    selectedPaths:
      source.mode === "files"
        ? new Set(source.selection.files.map((file) => file.path))
        : null,
  });
  if (!["complete", "partial", "truncated"].includes(parsed.state))
    return parsed;
  const gaps = [
    // A clean run at error level writes nothing to stderr. Gitleaks logs a failed Git or file read there and still exits normally.
    ...(outcome.stderrBytes > 0
      ? [
          "Gitleaks reported errors, so some files or commits may not have been read.",
        ]
      : []),
    ...(source.mode === "history" && source.history.shallow
      ? [
          "The repository is a shallow clone, so commits before its boundary were not scanned.",
        ]
      : []),
  ];
  if (gaps.length === 0) return parsed;
  return {
    ...parsed,
    state: parsed.state === "complete" ? "partial" : parsed.state,
    reasons: [...parsed.reasons, ...gaps],
  };
}

/** Turn a supervised ending into leads or an honest incomplete state. */
function interpretOutcome(
  preview: ScanPreview,
  plan: ScanPlan,
  outcome: SupervisedOutcome,
): ParsedScan {
  if (outcome.ending !== "exited") {
    const [state, reason] = STOPPED[outcome.ending];
    return withoutEvidence(preview, state, [reason]);
  }
  if (plan.scanner === "gitleaks") return interpretGitleaks(plan, outcome);
  return parseSemgrepOutput(outcome.stdout, {
    exitCode: outcome.exitCode,
    expectedVersion: preview.scanner.version ?? "",
    selectedPaths: new Set(plan.selection.files.map((file) => file.path)),
    ruleIds: new Set(plan.rules.ruleIds),
  });
}

/**
 * Write the private copy one scan reads and build the sealed command that reads it.
 * Side effects: writes the copied files or history, and for Semgrep its rules, into the private folder.
 *
 * @throws {Error} when a file, ref or object changed after the preview, or the copy cannot be written
 */
function prepareScan(plan: ScanPlan, workspace: string): SandboxCommand {
  const copyRoot = join(workspace, "src");
  if (plan.scanner === "semgrep") {
    const rulesPath = join(workspace, "rules.yml");
    writeFileSync(rulesPath, plan.rules.content, { flag: "wx", mode: 0o600 });
    copyScanSelection(plan.targetRoot, plan.selection, copyRoot);
    return sandboxCommand({
      program: plan.program,
      copyRoot,
      rulesPath,
      scannerArguments: semgrepArguments(
        SANDBOX_PATHS.rules,
        SANDBOX_PATHS.source,
      ),
      limits: SCAN_LIMITS,
    });
  }
  const { source } = plan;
  if (source.mode === "history")
    copyHistory(plan.targetRoot, source.history, copyRoot);
  else copyScanSelection(plan.targetRoot, source.selection, copyRoot);
  return gitleaksSandboxCommand({
    programPath: plan.programPath,
    copyRoot,
    scannerArguments: gitleaksArguments(source.mode),
    limits: SCAN_LIMITS,
  });
}

/**
 * Prove the sandbox works, then run the scanner once inside it.
 * Side effects: writes the private copy and starts two sandboxed processes, one after the other.
 *
 * @param preview - approved preview
 * @param plan - trusted programs and the files, history or rules from that same preview
 *
 * @param workspace - private folder created for this scan
 * @param signal - aborts when the person interrupts the command
 * @returns parsed evidence and the number of scanner error bytes discarded
 */
async function scanInWorkspace(
  preview: ScanPreview,
  plan: ScanPlan,
  workspace: string,
  signal: AbortSignal,
): Promise<{ scan: ParsedScan; discardedErrorBytes: number | null }> {
  const selfTest = await superviseScan(
    sandboxSelfTest(SCAN_LIMITS),
    SCAN_LIMITS,
    signal,
  );
  // An interruption during the self-test is the person's choice, not a missing control.
  if (selfTest.ending === "cancelled")
    return {
      scan: interpretOutcome(preview, plan, selfTest),
      discardedErrorBytes: null,
    };
  if (selfTest.ending !== "exited" || selfTest.exitCode !== 0)
    return {
      scan: withoutEvidence(preview, "withheld", [
        "This host could not create the sandbox, so the scanner was not started.",
      ]),
      discardedErrorBytes: null,
    };
  const outcome = await superviseScan(
    prepareScan(plan, workspace),
    SCAN_LIMITS,
    signal,
  );
  return {
    scan: interpretOutcome(preview, plan, outcome),
    discardedErrorBytes: outcome.stderrBytes,
  };
}

/**
 * Run one approved scan while holding the lock, and remove the private copy however it ends.
 * Side effects: holds the scan lock, listens for interrupts and creates then deletes one private folder.
 *
 * @param preview - approved preview
 * @param plan - trusted inputs from that same preview
 * @returns the scanner outcome or a withheld result when another scan is using this cache
 * @throws {Error} when the lock or private copy cannot be secured or cleaned up
 */
async function runApproved(
  preview: ScanPreview,
  plan: ScanPlan,
): Promise<SecurityScanResult> {
  const folder = preview.storage.privateCopy;
  const lock = acquireScanLock(plan.targetRoot, folder);
  if (lock === null) {
    return executedResult(
      preview,
      withoutEvidence(preview, "withheld", [
        "Another security scan is already running.",
      ]),
      { discardedErrorBytes: null, leftoverCopies: [] },
      true,
    );
  }
  const interruption = new AbortController();
  /** Stop the scan and let cleanup finish, instead of exiting with the private copy still on disk. */
  const interrupt = (): void => {
    interruption.abort();
  };
  for (const name of INTERRUPTS) process.on(name, interrupt);
  try {
    const workspace = openScanWorkspace(folder);
    try {
      const { scan, discardedErrorBytes } = await scanInWorkspace(
        preview,
        plan,
        workspace.path,
        interruption.signal,
      );
      return executedResult(
        preview,
        scan,
        { discardedErrorBytes, leftoverCopies: workspace.leftovers },
        true,
      );
    } finally {
      workspace.remove();
    }
  } finally {
    lock.release();
    for (const name of INTERRUPTS) process.off(name, interrupt);
  }
}

/**
 * Rebuild the preview, compare it with the approval and run only an exact match.
 *
 * @param projectPath - selected project
 * @param request - scanner, scopes or history, and the digest the person approved
 * @returns the scan result, the reason the rebuilt preview cannot run, or a withheld result if the approval no longer matches
 */
async function runScan(
  projectPath: string,
  request: SecurityRequest,
): Promise<SecurityScanResult> {
  const { preview, plan, blockedState } = buildPreview(projectPath, request);
  const unstarted = { discardedErrorBytes: null, leftoverCopies: [] };
  const digestMatches = preview.previewDigest === request.authorizedDigest;
  // Report the reason a scan cannot run first. A new approval alone cannot make an unavailable scanner usable.
  if (plan === null)
    return executedResult(
      preview,
      withoutEvidence(preview, blockedState, preview.decision.unmet),
      unstarted,
      digestMatches,
    );
  if (!digestMatches)
    return executedResult(
      preview,
      withoutEvidence(preview, "withheld", [
        "The source, history, scope, scanner, rules, limits or private scan folder differ from the approved preview. Preview and approve the scan again.",
      ]),
      unstarted,
      false,
    );
  return runApproved(preview, plan);
}

/**
 * Save one reviewed result as a new report and print its path.
 * Side effects: writes one private Markdown file to the project's security log folder.
 *
 * @throws {Error} when the destination, the input or a reviewer field is not valid
 */
function saveReport(options: ParsedCLI, input: string): void {
  const outputPath = options.output ?? "";
  assertReportDestination(options.projectPath, outputPath);
  const bytes = readSuppliedBytes(options.projectPath, input, "report");
  let reviewed: unknown;
  try {
    reviewed = JSON.parse(bytes.toString("utf8"));
  } catch {
    throw new Error("The report input is not complete JSON.");
  }
  writeSecurityReport(
    options.projectPath,
    outputPath,
    renderSecurityReport(reviewed),
  );
  printJson({ saved: outputPath });
}

/**
 * Import one supplied report with the parser of the scanner the person named.
 *
 * @throws {Error} when the input cannot be read within the import rules
 */
function importReport(
  projectPath: string,
  request: SecurityRequest,
): SecurityScanResult {
  const input = request.input ?? "";
  if (request.scanner === "gitleaks")
    return importGitleaksReport(projectPath, input);
  return importSemgrepReport(projectPath, input);
}

/** Run the selected action; `run` and `import` also set the exit status from their evidence state. */
async function dispatch(
  options: ParsedCLI,
  request: SecurityRequest,
): Promise<void> {
  switch (request.action) {
    case "tools":
      showTools(options.projectPath);
      return;
    case "preview":
      printJson(buildPreview(options.projectPath, request).preview);
      return;
    case "report":
      saveReport(options, request.input ?? "");
      return;
    case "compare":
      printJson(compareSavedReports(resolveTargetRoot(options.projectPath)));
      return;
    case "run":
    case "import": {
      const result =
        request.action === "run"
          ? await runScan(options.projectPath, request)
          : importReport(options.projectPath, request);
      printJson(result);
      process.exitCode = exitCodeForState(result.state);
    }
  }
}

/**
 * Handle one parsed `goat-flow security` request.
 *
 * @param options - parsed command line; a missing security request means a caller skipped the parser
 * @returns completion after the result is printed and the exit status is set
 * @throws {CLIError} with exit code 2 when the project, scope, input or destination is refused
 */
export async function handleSecurityCommand(options: ParsedCLI): Promise<void> {
  if (options.securityRequest === null)
    throw new CLIError("Usage: goat-flow security <action> [path] [flags]", 2);
  try {
    await dispatch(options, options.securityRequest);
  } catch (error) {
    if (error instanceof CLIError) throw error;
    // A filesystem error can name a project file, so characters that could restyle the terminal are removed first.
    const reason = error instanceof Error ? error.message : "unknown error";
    const message = Array.from(reason)
      .filter((character) => !UNSAFE_SINGLE_LINE_CHARACTER.test(character))
      .join("");
    throw new CLIError(`security: ${message}`, 2);
  }
}
