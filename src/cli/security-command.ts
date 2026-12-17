/**
 * Runs the six `goat-flow security` actions for Semgrep and Gitleaks and prints their JSON.
 *
 * Only `run` starts a scanner. Use `report` to save a reviewed result in the project.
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
  ProgramCopyError,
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
import { assertReadableReport } from "./security/saved-reports.js";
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

/** Stopped scans have no usable output. An `exited` scan still needs the scanner's parser to decide its state. */
const STOPPED: Readonly<
  Record<
    Exclude<ScanEnding, "exited">,
    readonly [state: ScanState, reason: string]
  >
> = {
  "not-started": ["failed", "The sandbox program could not start."],
  "monitoring-failed": [
    "failed",
    "The scan stopped because its resource use could not be measured.",
  ],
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
  // With `--history`, the approval covers a Git snapshot instead of the files in the working tree.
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
      // An empty list means the required tools are present. `run` still checks that the host can create the sandbox.
      state: missing.length === 0 ? "present" : "missing",
      problems: missing,
      note: "A run tests the sandbox before it starts the scanner.",
    },
  });
}

/**
 * Record the time of every run request, including one refused before the scanner started.
 *
 * A matching digest still identifies the approval when another scan holds the lock.
 * Only a matching preview with trusted rules can earn `AUTHORIZED-PREVIEW`.
 *
 * @param preview - preview rebuilt for this run
 * @param outcome - parsed evidence, or the reason none was produced
 * @param details - null error count when no scanner output was measured, plus any earlier copies the workspace found
 * @param digestMatches - whether this run can cite the approved preview digest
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
      // A null digest tells the reviewer that this run could not use the supplied approval.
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
 * Errors can hide unread files. In history mode, a shallow clone also leaves older commits unchecked.
 */
function interpretGitleaks(
  plan: GitleaksPlan,
  outcome: SupervisedOutcome,
): ParsedScan {
  const { source } = plan;
  const parsed = parseGitleaksOutput(outcome.stdout, {
    exitCode: outcome.exitCode,
    mode: source.mode,
    // A history match can refer to a file the user deleted long before this run.
    selectedPaths:
      source.mode === "files"
        ? new Set(source.selection.files.map((file) => file.path))
        : null,
  });
  // Keep the original failure when the output itself was unusable.
  if (!["complete", "partial", "truncated"].includes(parsed.state))
    return parsed;
  const gaps = [
    // A clean run at error level writes nothing to stderr. Gitleaks logs a failed Git or file read there and still exits normally.
    ...(outcome.stderrBytes > 0
      ? [
          "Gitleaks reported errors, so some files or commits may not have been read.",
        ]
      : []),
    // A shallow clone can omit older changes even when Git reports no errors.
    ...(source.mode === "history" && source.history.shallow
      ? [
          "The repository is a shallow clone, so commits before its boundary were not scanned.",
        ]
      : []),
  ];
  // With no new gaps, keep the parser's verdict and any limits it already reported.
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
  // A limit or interruption can leave a plausible fragment of JSON. Report why the scan stopped and discard the fragment.
  if (outcome.ending !== "exited") {
    const [state, reason] = STOPPED[outcome.ending];
    return withoutEvidence(preview, state, [reason]);
  }
  // Gitleaks can finish normally with matches, so its exit status needs a different interpretation from Semgrep's.
  if (plan.scanner === "gitleaks") return interpretGitleaks(plan, outcome);
  return parseSemgrepOutput(outcome.stdout, {
    exitCode: outcome.exitCode,
    // A missing preview version cannot confirm a version reported by Semgrep.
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
function prepareScan(
  plan: ScanPlan,
  workspace: string,
  preview: ScanPreview,
): SandboxCommand {
  const copyRoot = join(workspace, "src");
  const programDigests = preview.scanner.programDigests;
  // A Semgrep approval covers both the selected files and the rules that will read them.
  if (plan.scanner === "semgrep") {
    const rulesPath = join(workspace, "rules.yml");
    writeFileSync(rulesPath, plan.rules.content, { flag: "wx", mode: 0o600 });
    copyScanSelection(plan.targetRoot, plan.selection, copyRoot);
    return sandboxCommand({
      programDigests,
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
  // Only a history approval lets Gitleaks read the copied Git objects.
  if (source.mode === "history")
    copyHistory(plan.targetRoot, source.history, copyRoot);
  else copyScanSelection(plan.targetRoot, source.selection, copyRoot);
  return gitleaksSandboxCommand({
    programDigests,
    history: source.mode === "history",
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
 * @returns parsed evidence and discarded scanner error bytes, or a null count if the self-test stopped the scan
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
  // A failed sandbox check withholds the scan even if `security tools` found every required program.
  if (selfTest.ending !== "exited" || selfTest.exitCode !== 0)
    return {
      scan: withoutEvidence(preview, "withheld", [
        "This host could not create the sandbox, so the scanner was not started.",
      ]),
      discardedErrorBytes: null,
    };
  const outcome = await superviseScan(
    prepareScan(plan, workspace, preview),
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
  // If a second terminal starts a scan in the same cache, it gets a busy result without creating a copy.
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
  // Ctrl+C and a closed terminal both need the same cleanup as a normal exit.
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
    } catch (error) {
      // If a package update interrupted the copy, ask for fresh approval. Other failures need their own error messages.
      if (!(error instanceof ProgramCopyError)) throw error;
      return executedResult(
        preview,
        withoutEvidence(preview, "withheld", [error.message]),
        { discardedErrorBytes: null, leftoverCopies: workspace.leftovers },
        false,
      );
    } finally {
      workspace.remove();
    }
  } finally {
    lock.release();
    // Later commands in the same process must no longer send interruptions to this scan.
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
  // Editing a selected file after preview is enough to require fresh approval.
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
async function saveReport(options: ParsedCLI, input: string): Promise<void> {
  // An omitted destination must fail validation before the command reads any review data.
  const outputPath = options.output ?? "";
  assertReportDestination(options.projectPath, outputPath);
  const bytes = await readSuppliedBytes(options.projectPath, input, "report");
  let reviewed: unknown;
  try {
    reviewed = JSON.parse(bytes.toString("utf8"));
  } catch {
    // If a piped review ends halfway through a record, reject it before writing a report.
    throw new Error("The report input is not complete JSON.");
  }
  const report = renderSecurityReport(reviewed);
  assertReadableReport(report);
  writeSecurityReport(options.projectPath, outputPath, report);
  printJson({ saved: outputPath });
}

/**
 * Import one supplied report with the parser of the scanner the person named.
 *
 * @throws {Error} when the input cannot be read within the import rules
 */
async function importReport(
  projectPath: string,
  request: SecurityRequest,
): Promise<SecurityScanResult> {
  const bytes = await readSuppliedBytes(
    projectPath,
    // Only an explicit `-` requests standard input. A missing path must fail the project file check.
    request.input ?? "",
    "import",
  );
  return request.scanner === "gitleaks"
    ? importGitleaksReport(bytes)
    : importSemgrepReport(bytes);
}

/** Dispatch one action. For `run` and `import`, the state determines the exit status a script receives. */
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
      // As with import, omitting the input must never start reading from the terminal.
      await saveReport(options, request.input ?? "");
      return;
    case "compare":
      printJson(compareSavedReports(resolveTargetRoot(options.projectPath)));
      return;
    case "run":
    case "import": {
      const result =
        request.action === "run"
          ? await runScan(options.projectPath, request)
          : await importReport(options.projectPath, request);
      printJson(result);
      process.exitCode = exitCodeForState(result.state);
    }
  }
}

/**
 * Handle one parsed `goat-flow security` request.
 *
 * @param options - parsed command line. A missing security request triggers a usage error
 * @returns after printing the action's result and setting any scan or import exit status
 * @throws {CLIError} with exit code 2 when the project, scope, input or destination is refused
 */
export async function handleSecurityCommand(options: ParsedCLI): Promise<void> {
  // A caller that skipped the security parser gets usage guidance before any action starts.
  if (options.securityRequest === null)
    throw new CLIError("Usage: goat-flow security <action> [path] [flags]", 2);
  try {
    await dispatch(options, options.securityRequest);
  } catch (error) {
    // Keep explicit CLI errors intact. A failed report write, such as a permission denial, takes the safe message path below.
    if (error instanceof CLIError) throw error;
    // A filesystem error can name a project file, so characters that could restyle the terminal are removed first.
    const reason = error instanceof Error ? error.message : "unknown error";
    const message = Array.from(reason)
      .filter((character) => !UNSAFE_SINGLE_LINE_CHARACTER.test(character))
      .join("");
    throw new CLIError(`security: ${message}`, 2);
  }
}
