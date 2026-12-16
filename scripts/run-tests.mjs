#!/usr/bin/env node
// Runs the goat-flow test suite a developer or CI job asks for, such as `npm test`, `npm run test:slow` or `npm run test:slow:ci -- --shard=2/5`.
// It collects every .test.ts file under test/, keeps the ones the chosen mode needs, and hands them to `node --test`, exiting with its result.
//
// What each mode, and the --shard flag, gives the developer:
// - fast (the default, behind `npm test`) skips the slow suite so ordinary local verification stays short.
// - preflight runs the same files as fast; it is the suite `npm run test:preflight` gives scripts/preflight-checks.sh.
// - coverage runs the same files as fast and adds Node's experimental coverage report.
// - slow runs costly integration, installer, dashboard and audit tests one at a time; they share repo state such as .goat-flow/dashboard-state.json.
// - --shard=<index>/<total> splits the chosen mode across separate CI machines; CI uses it to spread the slow suite over parallel jobs.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { availableParallelism } from "node:os";

// Only the first argument picks the mode, e.g. `node scripts/run-tests.mjs slow`; with none, the developer gets the fast suite.
// Other arguments except --shard are ignored, so `npm test -- <file>` still runs the whole fast suite and `slow --help` starts the slow suite.
const mode = process.argv[2] ?? "fast";

/**
 * Rewrite a discovered test path with `/` separators while the runner lists test files.
 * The slow-suite list and shard timings below use `/`, so a developer on Windows gets the same fast/slow split as Linux and CI.
 *
 * @param path - A path that may use the platform separator (`\` on Windows).
 * @returns The same path with every separator replaced by `/`.
 */
function toPosixPath(path) {
  return path.split(sep).join("/");
}

/**
 * Collect every runnable test file under test/; each run lists files here, after reading --shard and before the chosen mode filters the list.
 * Walking only test/ keeps stale checkout copies in .goat-flow/scratchpad/ or _temp/stryker-tmp/ out of `npm test`, and sorting keeps a stable order.
 *
 * @param dir - Folder to read, `test` under the current directory by default; started from a folder with no test/, the run throws ENOENT here.
 * @returns sorted POSIX-style test paths; an empty list makes the selected mode fail with a no-tests diagnostic
 */
function listTestFiles(dir = "test") {
  const files = [];
  // Discover nested tests as well as direct children so adding a test folder does not silently exclude it from verification.
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    // Subfolders are searched too; only regular files ending in .test.ts run, so helper and fixture files without that suffix never start as tests.
    if (entry.isDirectory()) {
      files.push(...listTestFiles(path));
    } else if (entry.isFile() && path.endsWith(".test.ts")) {
      files.push(toPosixPath(path));
    }
  }
  return files.sort((left, right) => left.localeCompare(right));
}

/**
 * Decide whether a test belongs to the slow suite, which `npm run test:slow` and the sharded CI jobs run one file at a time.
 * Fast and coverage runs skip these costly integration, installer, dashboard and audit tests to keep local feedback short.
 *
 * @param path - Posix-style test file path to classify.
 * @returns `true` when the file belongs to the slow suite.
 */
function isSlowTest(path) {
  // A new costly test leaves the fast suite by being listed here or by matching a name pattern below.
  const exactPaths = [
    "test/integration/hook-native-audit-direct.test.ts",
    "test/integration/hook-native-audit-configured.test.ts",
    "test/integration/hook-native-audit-discovery.test.ts",
    "test/integration/hook-native-audit-mechanism.test.ts",
    "test/integration/hook-direct-native-probe.test.ts",
    "test/integration/cli-manifest-drift.test.ts",
    "test/integration/main-guard.test.ts",
    "test/integration/audit-quality.test.ts",
    "test/integration/packaged-hook-install.test.ts",
    "test/integration/quality-constraint-isolation.test.ts",
    "test/integration/hook-effective-state.test.ts",
    "test/integration/deny-dangerous-policy.test.ts",
    "test/integration/deny-native-shells.test.ts",
    "test/integration/deny-dangerous-operands.test.ts",
    "test/integration/deny-git-graphql.test.ts",
    "test/integration/setup-quality-lifecycle.test.ts",
    "test/integration/post-turn-safety-binary-gap.test.ts",
    "test/integration/hook-command-spawn-matrix.test.ts",
    "test/integration/deny-reviewed-protections.test.ts",
    "test/integration/review-validate-authority.test.ts",
    "test/integration/security-packaged-consumer.test.ts",
    // These suites run real sandbox processes. Each uses a separate cache so the scans never compete for a lock.
    "test/integration/security-command.test.ts",
    "test/integration/security-gitleaks-command.test.ts",
    "test/integration/review-validate-large-tree.test.ts",
    "test/unit/audit-harness/check-evidence-before-claims.test.ts",
  ];
  const patterns = [
    /^test\/integration\/audit-drift[^/]*\.test\.ts$/u,
    /^test\/integration\/dashboard[^/]*\.test\.ts$/u,
    /^test\/integration\/setup-install[^/]*\.test\.ts$/u,
    /^test\/unit\/dashboard-terminal-launch\/[^/]*\.test\.ts$/u,
  ];
  return (
    exactPaths.includes(path) || patterns.some((pattern) => pattern.test(path))
  );
}

/**
 * Keep only the tests the developer's chosen mode runs, before any --shard split.
 * An unknown mode writes the valid choices to stderr and exits with code 2 instead of running an unintended suite.
 *
 * @param allFiles - Every discovered test file (from {@link listTestFiles}).
 * @returns tests selected for this mode; an empty list produces the no-tests failure at launch
 */
function filesForMode(allFiles) {
  switch (mode) {
    // Fast, preflight and coverage select the same files; coverage only adds the coverage report when the tests launch.
    case "fast":
    case "preflight":
    case "coverage":
      return allFiles.filter((path) => !isSlowTest(path));
    case "slow":
      return allFiles.filter(isSlowTest);
    // A typo such as `slwo`, or a flag typed first such as `node scripts/run-tests.mjs --shard=1/5`, lands here.
    default:
      console.error(
        `Unknown test mode "${mode}". Expected fast, preflight, coverage, or slow.`,
      );
      process.exit(2);
  }
}

// Measured seconds per slow test file; --shard uses them so each CI machine gets a similar share of the slow suite.
//
// Existing weighted files: rounded-up sums of serial top-level TAP suites in PR run 43635398440 (Node 20).
// Values guide scheduling; they exclude file loading and job setup, and are not job-duration predictions.
// Refresh values from the slow CI jobs' TAP duration_ms, which run one file at a time; never copy fast-suite durations, which include CPU waiting.
// A file missing here counts as DEFAULT_FILE_SECONDS, so a developer's new test is still assigned to a shard and runs.
const SLOW_FILE_SECONDS = {
  "test/integration/setup-install-agent-matrix.test.ts": 22,
  "test/integration/setup-install-upgrade-1150.test.ts": 30,
  "test/integration/setup-install-shared-state.test.ts": 19,
  "test/integration/setup-install-decisions-readme.test.ts": 22,
  "test/integration/setup-install.test.ts": 10,
  "test/integration/setup-install-preview.test.ts": 18,
  "test/integration/setup-install-migrations.test.ts": 25,
  "test/integration/setup-install-upgrade-summary.test.ts": 9,
  "test/integration/setup-install-permission-convergence.test.ts": 9,
  "test/integration/setup-install-force-authority.test.ts": 10,
  "test/integration/setup-install-codex-config-migration.test.ts": 2,
  "test/integration/setup-install-write-set.test.ts": 10,
  "test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts": 23,
  "test/integration/setup-install-deny-reconciliation.test.ts": 13,
  "test/integration/deny-native-shells.test.ts": 17,
  "test/integration/dashboard-audit-api.test.ts": 43,
  "test/integration/setup-install-atomic-staging.test.ts": 1,
  "test/integration/setup-install-safety-regressions.test.ts": 6,
  "test/integration/setup-install-preflight.test.ts": 14,
  "test/integration/deny-dangerous-policy.test.ts": 16,
  "test/integration/dashboard-server-dashboard-api-quality.test.ts": 16,
  "test/integration/deny-git-graphql.test.ts": 8,
  "test/integration/setup-quality-lifecycle.test.ts": 9,
  "test/integration/deny-dangerous-operands.test.ts": 7,
  "test/integration/dashboard-server-dashboard-api-setup.test.ts": 25,
  "test/integration/hook-effective-state.test.ts": 17,
  "test/integration/quality-constraint-isolation.test.ts": 8,
  "test/integration/packaged-hook-install.test.ts": 14,
  "test/integration/audit-quality.test.ts": 9,
  "test/integration/setup-install-renamed-playbooks.test.ts": 2,
  "test/integration/post-turn-safety-binary-gap.test.ts": 49,
  "test/integration/hook-command-spawn-matrix.test.ts": 22,
  "test/integration/deny-reviewed-protections.test.ts": 17,
  "test/integration/review-validate-authority.test.ts": 18,
};

/** Cost assumed for a file with no measurement: roughly one process start plus a short suite. */
const DEFAULT_FILE_SECONDS = 5;

/**
 * Read the developer's or CI job's --shard=<index>/<total> choice, e.g. `npm run test:slow:ci -- --shard=2/5`, numbered from 1 like the CI matrix.
 *
 * An invalid choice writes a diagnostic to stderr and exits with code 2 instead of widening the requested run to the whole suite.
 *
 * @returns `{ index, total }` for a valid request, or `null` when no shard was requested and this machine runs the mode's whole selection.
 */
function parseShard() {
  const flag = process.argv.find((argument) => argument.startsWith("--shard="));
  // A developer who omits --shard runs the mode's complete selection on this machine.
  if (!flag) return null;
  // Require whole integers: parseInt alone would turn a mistyped shard such as 1x/5 or 1.5/5 into a different request.
  // A value that does not match leaves index and total as NaN; the check below rejects it with exit 2 before either number is used.
  const match = /^(\d+)\/(\d+)$/u.exec(flag.slice("--shard=".length));
  const index = match ? Number.parseInt(match[1], 10) : Number.NaN;
  const total = match ? Number.parseInt(match[2], 10) : Number.NaN;
  // A malformed or out-of-range shard such as 0/5 or 6/5 stops with exit 2, so a typo never runs a different share and reports it as passed.
  if (match === null || total < 1 || index < 1 || index > total) {
    console.error(
      `Invalid --shard value "${flag}". Expected --shard=<index>/<total> with 1 <= index <= total.`,
    );
    process.exit(2);
  }
  return { index, total };
}

/**
 * Pick this CI machine's share of the selected tests for --shard; each file goes to exactly one shard, so together the shards run every file.
 * Assigns the longest measured tests first, writes a one-line summary to stderr, and returns this shard's files in their original stable order.
 *
 * @param allFiles - the mode's full file selection, in deterministic sorted order.
 * @param shard - the requested `{ index, total }` split.
 * @returns this shard's files in stable order; an empty shard fails at launch rather than claiming test coverage
 */
function filesForShard(allFiles, shard) {
  // Each shard starts empty; its seconds total estimates how long that CI machine will spend on its files.
  const shardWorkloads = Array.from({ length: shard.total }, () => ({
    seconds: 0,
    files: new Set(),
  }));
  // Longest tests are placed first so shorter ones fill the gaps; an unmeasured file counts as DEFAULT_FILE_SECONDS so the totals stay comparable.
  const byCostDescending = [...allFiles].sort(
    (left, right) =>
      (SLOW_FILE_SECONDS[right] ?? DEFAULT_FILE_SECONDS) -
      (SLOW_FILE_SECONDS[left] ?? DEFAULT_FILE_SECONDS),
  );
  // Give the next costly test to the least-loaded shard so developers spend less time waiting for one final CI machine.
  for (const file of byCostDescending) {
    const leastLoadedShard = shardWorkloads.reduce((lightest, workload) =>
      workload.seconds < lightest.seconds ? workload : lightest,
    );
    leastLoadedShard.files.add(file);
    leastLoadedShard.seconds += SLOW_FILE_SECONDS[file] ?? DEFAULT_FILE_SECONDS;
  }
  // Shard numbers start at 1, so `--shard=2/5` takes the second workload.
  const requestedShard = shardWorkloads[shard.index - 1];
  // The terminal or CI log shows a line such as `slow shard 2/5: <n> file(s), ~<seconds>s of measured work` before the tests start.
  console.error(
    `${mode} shard ${shard.index}/${shard.total}: ${requestedShard.files.size} file(s), ~${requestedShard.seconds}s of measured work`,
  );
  return allFiles.filter((file) => requestedShard.files.has(file));
}

// Check --shard before the mode: a bad shard value is reported first, which the shard-grammar probes in preflight-progress.test.ts rely on.
const shard = parseShard();
const modeTestFiles = filesForMode(listTestFiles());
// No --shard runs the mode's whole selection on this machine; with one, only this shard's assigned files run.
const testFilesToRun = shard
  ? filesForShard(modeTestFiles, shard)
  : modeTestFiles;
// Nothing to run cannot verify the developer's change, so exit 1 instead of reporting success.
// For example, a --shard total larger than the number of files the mode selected leaves some shards empty.
if (testFilesToRun.length === 0) {
  console.error(`No ${mode} test files found.`);
  process.exit(1);
}

/**
 * Choose how many test files run at once, so `npm test` uses the machine's CPUs while slow tests that share repo state run alone.
 *
 * @param selectedMode - the mode the developer asked for; `slow` always gets 1
 * @param availableCpus - CPUs this process may use; 0 or fewer still runs one file at a time, and more than 16 is capped at 16
 * @returns the `--test-concurrency` value passed to `node --test`; never below 1
 */
function testConcurrencyForMode(selectedMode, availableCpus) {
  return selectedMode === "slow" ? 1 : Math.min(16, Math.max(1, availableCpus));
}

// Keep the CLI preload: Node 20 needs it to load the TypeScript test files.
const testRunnerArguments = [
  "--import",
  "tsx",
  "--test",
  "--test-reporter=tap",
  "--test-concurrency",
  String(testConcurrencyForMode(mode, availableParallelism())),
];
// Coverage mode records the actual Node runtime so developers can reproduce a version-specific reporter failure.
if (mode === "coverage") {
  console.error(
    `Coverage runtime: Node ${process.version} (${process.execPath})`,
  );
  testRunnerArguments.push("--experimental-test-coverage");
}
// Pass explicit file paths, never folders: `node --test test/unit/` tries to import test/unit/index.json and fails with ERR_MODULE_NOT_FOUND.
testRunnerArguments.push(...testFilesToRun);

// Run the tests in a child Node process whose output streams straight to the developer's terminal or CI log.
const testRunResult = spawnSync(process.execPath, testRunnerArguments, {
  env: process.env,
  stdio: "inherit",
});

// The test process never started, e.g. the operating system refused to spawn another Node process, so no result exists: show why and exit 1.
if (testRunResult.error) {
  console.error(testRunResult.error);
  process.exit(1);
}
// The test process was stopped part-way, e.g. someone ran `kill <pid>` on it, so verification is incomplete even if some tests passed: exit 1.
if (testRunResult.signal) {
  console.error(`Test runner terminated by signal ${testRunResult.signal}.`);
  process.exit(1);
}
// The developer's command or CI step passes or fails with the test process's own exit status; a missing status counts as failure, never a clean run.
process.exit(testRunResult.status ?? 1);
