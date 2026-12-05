/**
 * Release gate that stops reviewed Gruff warning debt from growing unnoticed.
 * Run from `bash scripts/preflight-checks.sh` before accepting risky work or tagging a release, and
 * from the weekly and manual Windows Node 22 CI job. This file owns launching the analyzer and reporting
 * the verdict; gruff-warning-ratchet-checks.mjs owns the rules for what counts as a regression, and
 * ratchet-failure-report.mjs collects the failure lines. A
 * maintainer reads one summary line on pass, or a short bounded list of what regressed on fail.
 * Exit codes: 0 debt unchanged or reduced, 1 policy or manifest failure, 2 analyzer could not run.
 */
import { existsSync, readFileSync } from "node:fs";
import { captureCommand } from "./capture-command.mjs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import {
  compareScanAgainstAcceptedDebt,
  loadReviewedDebtManifest,
  REPO_ROOT,
  RULE_CONFIG_PATH,
  defaultSeveritiesByRule,
  splitFindingsBySeverity,
  validateRulePolicy,
  validateScanShape,
} from "./gruff-warning-ratchet-checks.mjs";
import { RatchetFailureReport } from "./ratchet-failure-report.mjs";

/**
 * Work out how to start the analyzer as separate arguments, never as a shell string.
 * Used before every scan so the gate runs the project's own installed analyzer, not one a hostile
 * config could substitute.
 *
 * @returns executable and prefix arguments for the installed analyzer's TypeScript CLI or a Node test fixture
 * @throws when gruff-ts, its CLI or tsx cannot be found; the caller reports it as an analyzer resolution failure
 */
function resolveAnalyzerLaunchCommand() {
  const fixtureAnalyzerPath = process.env.GOAT_FLOW_GRUFF_RATCHET_ANALYZER_BIN;
  // A test is replaying a scripted analyzer result, so run that fixture through Node instead.
  if (fixtureAnalyzerPath) {
    return { command: process.execPath, prefixArgs: [fixtureAnalyzerPath] };
  }
  const require = createRequire(import.meta.url);
  const analyzerPackagePath =
    require.resolve("@blundergoat/gruff-ts/package.json");
  // The package's bin is a sh shim that hands tsx's absolute path to `node --import`. Windows Node reads that path's
  // drive letter as a URL scheme, so start the CLI the shim runs directly and pass tsx as a file URL.
  const analyzerCli = join(dirname(analyzerPackagePath), "src", "cli.ts");
  if (!existsSync(analyzerCli)) {
    throw new Error(
      `${analyzerCli} is missing; the installed gruff-ts layout changed`,
    );
  }
  const tsxLoader = createRequire(analyzerPackagePath).resolve("tsx");
  return {
    command: process.execPath,
    prefixArgs: ["--import", pathToFileURL(tsxLoader).href, analyzerCli],
  };
}

// `--fail-on none`: ordinary findings are what this gate measures, so they must not look like the analyzer failing.
// `--min-severity advisory`: a display floor set in the config cannot hide warnings from the gate.
const SCAN_ARGUMENTS = [
  "analyse",
  "--format=json",
  "--fail-on",
  "none",
  "--min-severity",
  "advisory",
];
// The rule list supplies each rule's default severity, so the policy check can refuse a config that lowers one.
const RULE_LIST_ARGUMENTS = ["list-rules", "--format=json"];

/**
 * Run the installed analyzer once at the repository root and hand back its parsed JSON output.
 * Side effect: starts one analyzer child process.
 *
 * @param analyzerArguments - the analyzer subcommand and flags, such as SCAN_ARGUMENTS
 * @returns `{ json }` with the parsed output, or `{ failure }` when the analyzer could not produce it, so the maintainer
 *   sees an analyzer problem rather than a debt verdict
 * @throws never; a missing analyzer, a non-zero exit or unreadable output comes back as a `failure` line, so the gate
 *   exits through one path
 */
async function runAnalyzerForJson(analyzerArguments) {
  let launchCommand;
  try {
    launchCommand = resolveAnalyzerLaunchCommand();
  } catch (error) {
    return {
      failure: `analyzer failure: resolution failed (${error.message})`,
    };
  }
  const { command, prefixArgs } = launchCommand;
  let analyzerRun;
  try {
    analyzerRun = await captureCommand(
      [command, ...prefixArgs, ...analyzerArguments],
      { cwd: REPO_ROOT, maxBuffer: 64 * 1024 * 1024 },
    );
  } catch (error) {
    return {
      failure: `analyzer failure: output capture failed (${error.message})`,
    };
  }
  // EPERM can accompany a completed child; every other launch error remains fatal.
  const completed =
    typeof analyzerRun.status === "number" && analyzerRun.signal === null;
  if (!completed || (analyzerRun.error && analyzerRun.error.code !== "EPERM")) {
    return {
      failure: `analyzer failure: spawn failed (${analyzerRun.error?.message ?? analyzerRun.signal ?? "no exit status"})`,
    };
  }
  // The analyzer ran but gave up, so its own first line explains more than a debt diff would.
  if (analyzerRun.status !== 0) {
    const firstStderrLine =
      (analyzerRun.stderr ?? "").toString().trim().split("\n")[0] ?? "";
    return {
      failure: `analyzer failure: exit ${analyzerRun.status} (${firstStderrLine})`,
    };
  }
  try {
    return { json: JSON.parse(analyzerRun.stdout.toString("utf8")) };
  } catch (error) {
    // Output was not JSON - for example a plugin printed a banner onto stdout ahead of the report.
    const outputStart = (analyzerRun.stdout ?? "")
      .toString()
      .slice(0, 120)
      .replaceAll("\n", " ");
    return {
      failure: `malformed analyzer output: ${error.message} (starts: ${outputStart})`,
    };
  }
}

/**
 * Print the one-line accepted-debt summary a maintainer sees when the gate passes.
 * Invariant: a green run still states every count - identities, occurrences, coverage floor, and
 * ungated advisories - so passing can never be read as "this repository has no debt".
 *
 * @param comparableWarnings - identity-bearing warnings from the scan; empty prints "none" for rules
 * @param acceptedEntriesByIdentity - reviewed entries keyed by identity
 * @param scan - the analyzer's parsed report, read for its analysed-file count
 * @param advisoryCount - advisory findings this gate never blocks on; zero means none were reported
 * @param minimumAnalysedFiles - reviewed coverage floor the scan had to meet
 * @returns nothing; the summary goes to stdout, which preflight shows as the row's detail
 */
function printAcceptedDebtSummary(
  comparableWarnings,
  acceptedEntriesByIdentity,
  scan,
  advisoryCount,
  minimumAnalysedFiles,
) {
  const occurrenceCountByRule = new Map();
  // Tally per rule so the summary says what kind of debt remains, not just how much.
  for (const finding of comparableWarnings) {
    occurrenceCountByRule.set(
      finding.ruleId,
      (occurrenceCountByRule.get(finding.ruleId) ?? 0) + 1,
    );
  }
  const ruleSummary = [...occurrenceCountByRule.keys()]
    .sort()
    .map((ruleId) => `${occurrenceCountByRule.get(ruleId)} ${ruleId}`)
    .join(", ");
  console.log(
    `gruff warning ratchet: ${acceptedEntriesByIdentity.size} accepted identities, ` +
      `${comparableWarnings.length} occurrences (${ruleSummary || "none"}); ` +
      `analysedFiles ${scan.paths.analysedFiles} >= floor ${minimumAnalysedFiles}; ` +
      `advisories: ${advisoryCount} (not gated)`,
  );
}

/**
 * Run the gate end to end and answer with the exit code preflight and CI act on.
 * This is the entry point: read the reviewed list, scan the repository, compare, then either print
 * the accepted-debt summary or the bounded list of what blocks the release.
 *
 * @returns 0 when debt is unchanged or reduced, 1 for a policy or manifest failure, 2 when the
 *   analyzer could not run at all
 */
async function main() {
  // e.g. a maintainer ran `bash scripts/preflight-checks.sh` before tagging a release, a pull request's checks job ran preflight,
  // or the weekly CI run started the Windows Node 22 ratchet job.
  const failures = new RatchetFailureReport();
  const manifest = loadReviewedDebtManifest(failures);
  // The reviewed list itself is unusable, so stop before implying the scan was approved.
  if (manifest === null) {
    for (const line of failures.renderReportLines()) console.error(line);
    return 1;
  }
  const ruleList = await runAnalyzerForJson(RULE_LIST_ARGUMENTS);
  // Without the rule list the policy cannot tell a lowered severity from a default one, so the analyzer counts as unusable.
  if (ruleList.failure) {
    console.error(ruleList.failure);
    return 2;
  }
  try {
    validateRulePolicy(
      readFileSync(RULE_CONFIG_PATH, "utf8"),
      failures,
      defaultSeveritiesByRule(ruleList.json),
    );
  } catch (error) {
    // For example, .gruff-ts.yaml was deleted or renamed; the analyzer would then scan on defaults that leave the required rules off.
    failures.addFailure("rule policy", error.message);
  }
  // A silenced or missing rule makes any scan result meaningless, so stop before scanning.
  if (failures.hasFailures()) {
    // Print every policy problem, so the developer can fix .gruff-ts.yaml in one pass before rerunning the gate.
    for (const line of failures.renderReportLines()) console.error(line);
    return 1;
  }
  const analyzerResult = await runAnalyzerForJson(SCAN_ARGUMENTS);
  // No usable scan means an operational problem to fix, told apart from a debt regression by exit 2.
  if (analyzerResult.failure) {
    console.error(analyzerResult.failure);
    return 2;
  }
  const scan = analyzerResult.json;
  validateScanShape(scan, manifest.minimumAnalysedFiles, failures);
  const findings = Array.isArray(scan.findings) ? scan.findings : [];
  const { comparableWarnings, advisoryCount } = splitFindingsBySeverity(
    findings,
    failures,
  );
  // Only compare debt when the scan itself is trustworthy, so drift is not reported as new warnings.
  if (!failures.hasFailures()) {
    compareScanAgainstAcceptedDebt(
      comparableWarnings,
      manifest.acceptedEntriesByIdentity,
      failures,
    );
  }
  // Something regressed, so print the bounded categories and fail the release gate.
  if (failures.hasFailures()) {
    for (const line of failures.renderReportLines()) console.error(line);
    return 1;
  }
  printAcceptedDebtSummary(
    comparableWarnings,
    manifest.acceptedEntriesByIdentity,
    scan,
    advisoryCount,
    manifest.minimumAnalysedFiles,
  );
  return 0;
}

process.exitCode = await main();
