#!/usr/bin/env node
// Run the suite selected by the developer or CI job and return Node's test result.
//
// - `npm test` and `npm run test:preflight` run the fast suite. Coverage adds Node's experimental coverage report to that selection.
// - Slow tests share checkout state, so each worker runs one file at a time.
// - Use `npm run test:slow:ci -- --shard=2/5` to run the second of five shares of the slow suite.
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join, sep } from "node:path";
import { availableParallelism } from "node:os";

// With no arguments the fast suite runs. Only the first argument selects the mode.
// Extra arguments other than --shard= are ignored, so `slow --help` starts the slow suite and `npm test -- <file>` still runs every fast test.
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
 * Find tests under test/ in a stable order before selecting a suite and dividing it across CI jobs.
 * Limiting discovery to this folder keeps stale copies in _temp/stryker-tmp/ and other working directories out of `npm test`.
 *
 * @param dir - Start in test/ by default. A missing directory stops discovery with ENOENT.
 * @returns Sorted POSIX-style paths. A final selection with no files fails at launch.
 */
function listTestFiles(dir = "test") {
  const files = [];
  // Search every test folder so contributors can add a suite without registering its directory.
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    // Descend into subfolders, but only run regular .test.ts files so helpers and fixtures stay out of the suite.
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
    // The HTTP parity test also starts a dashboard and reads dist/dashboard/index.html.
    "test/integration/hook-interface-outcomes.test.ts",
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
    // These modes cover the same files. Only coverage adds the report at launch.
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

// Measured seconds per slow test file help CI split the work evenly.
//
// - Weights round up the sum of serial top-level TAP suite times in PR run 43635398440 on Node 20. They exclude file loading and job setup.
// - Refresh from slow jobs' TAP duration_ms. Fast jobs include time waiting for other tests to release the CPU.
// - Files without timings still run with the default weight.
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
  "test/integration/hook-interface-outcomes.test.ts": 16,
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

/** Allow roughly one process start and a short suite for new files with no timing data. */
const DEFAULT_FILE_SECONDS = 5;

/**
 * Read the one-based CI job number and total from --shard=<index>/<total>.
 * Invalid values stop the run with exit 2 and a diagnostic on stderr.
 *
 * @returns `{ index, total }` for a valid request, or `null` when no shard was requested and this machine runs the mode's whole selection.
 */
function parseShard() {
  const flag = process.argv.find((argument) => argument.startsWith("--shard="));
  // A developer who omits --shard runs the mode's complete selection on this machine.
  if (!flag) return null;
  // Require two whole numbers. parseInt alone would accept the first digit of a typo such as 1x/5, so the check below rejects malformed input.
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
 * Assign each selected file to exactly one CI job, starting with the longest tests.
 * Print the requested job's estimated workload to stderr and return its files in their original order.
 *
 * @param allFiles - the mode's full file selection, in deterministic sorted order.
 * @param shard - the requested `{ index, total }` split.
 * @returns This job's files in stable order. An empty selection fails at launch.
 */
function filesForShard(allFiles, shard) {
  // Each job starts with zero estimated seconds, even when the developer requests more jobs than files.
  const shardWorkloads = Array.from({ length: shard.total }, () => ({
    seconds: 0,
    files: new Set(),
  }));
  // Schedule expensive tests first so short files can balance the remaining work.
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
    // A new test with no recorded time still contributes to the workload shown in the CI log.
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
// Without --shard, this machine runs the whole selected suite.
const testFilesToRun = shard
  ? filesForShard(modeTestFiles, shard)
  : modeTestFiles;
// Asking for more shards than files can leave a job empty. Exit 1 so the log cannot count that job as successful verification.
if (testFilesToRun.length === 0) {
  console.error(`No ${mode} test files found.`);
  process.exit(1);
}

/**
 * Choose how many test files run at once, so `npm test` uses the machine's CPUs while slow tests that share repo state run alone.
 *
 * @param selectedMode - The requested suite. Slow tests always run one file at a time.
 * @param availableCpus - CPUs available to this process. Values below one still allow a single test file and values above 16 use the cap.
 * @returns The --test-concurrency value passed to `node --test`, always at least one.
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
// Pass individual files because `node --test test/unit/` can try to import test/unit/index.json and fail with ERR_MODULE_NOT_FOUND.
testRunnerArguments.push(...testFilesToRun);

// Run the tests in a child Node process whose output streams straight to the developer's terminal or CI log.
const testRunResult = spawnSync(process.execPath, testRunnerArguments, {
  env: process.env,
  stdio: "inherit",
});

// If the OS refuses to start Node, the terminal shows the launch error and the job fails.
if (testRunResult.error) {
  console.error(testRunResult.error);
  process.exit(1);
}
// A signal can interrupt a run after several passing tests. Report the signal and fail the incomplete run.
if (testRunResult.signal) {
  console.error(`Test runner terminated by signal ${testRunResult.signal}.`);
  process.exit(1);
}
// Return the runner's result to the shell or CI job. A missing exit status counts as a failure.
process.exit(testRunResult.status ?? 1);
