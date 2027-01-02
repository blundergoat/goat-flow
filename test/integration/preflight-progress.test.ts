/**
 * Verify the progress and failure messages developers see while preflight runs commands.
 *
 * Use when changing timeout cleanup, output capture, shell syntax checks or test selection.
 * Fixtures launch harmless child processes; selection checks inspect the runner without executing the repository suite.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import type { Readable } from "node:stream";
import { afterEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";

const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PREFLIGHT_SCRIPT_PATH = join(
  PROJECT_ROOT,
  "scripts",
  "preflight-checks.sh",
);
const PREFLIGHT_RUNNER_PATH = join(
  PROJECT_ROOT,
  "scripts",
  "preflight-command-runner.mjs",
);
const TEST_RUNNER_PATH = join(PROJECT_ROOT, "scripts", "run-tests.mjs");
const SHELL_SYNTAX_HELPER = "scripts/maintenance/check-shell-syntax.sh";
const CHILD_FAILURE_STATUS = 7;
const PACKAGE_MANAGER_TIMEOUT_SECONDS = process.platform === "win32" ? 10 : 2;
const PROCESS_EXIT_GRACE_MS = process.platform === "win32" ? 5_000 : 1_500;
const fixtureProcessIds = new Set<number>();
const fixtureTemporaryDirectories = new Set<string>();

/** Captured runner evidence; empty streams mean that channel produced nothing for the user. */
interface PreflightRunnerResult {
  status: number | null;
  signal: NodeJS.Signals | null;
  capturedOutput: string;
  runnerErrorOutput: string;
  operatorProgress: string;
  firstProgressAfterMs: number | null;
  closedAfterMs: number;
}

/** Options for one harmless command-runner fixture used by the preflight progress tests. */
interface PreflightRunnerFixture {
  childSource?: string;
  childCommand?: string;
  childArguments?: string[];
  timeoutSeconds?: number;
  heartbeatSeconds?: number;
  progressLabel?: string;
  shouldExposeProgress?: boolean;
  parentStopAfterFile?: string;
  progressReadyFile?: string;
}

/**
 * Spawns the production preflight command runner and captures its three operator-visible channels.
 * Omitted fixture values select a short successful child; empty output means the child stayed silent.
 *
 * @param fixture - harmless child and timing choices; omitted progress uses a dedicated descriptor
 * @returns status, captured child output, runner errors, and progress timing; null status means signal exit
 */
function runPreflightRunnerFixture(
  fixture: PreflightRunnerFixture,
): Promise<PreflightRunnerResult> {
  // Omitted child input selects a harmless Node process, keeping every fixture local and deterministic.
  const childCommand = fixture.childCommand ?? process.execPath;
  // Explicit arguments exercise the requested command. Otherwise run the supplied script, with empty input for a silent child.
  const childArguments = fixture.childArguments ?? [
    "-e",
    fixture.childSource ?? "",
  ];

  // Omitted timing and labels use short test defaults; production keeps its separate ten-second constant.
  const runnerArguments = [
    PREFLIGHT_RUNNER_PATH,
    "--timeout-seconds",
    String(fixture.timeoutSeconds ?? 2),
    "--heartbeat-seconds",
    String(fixture.heartbeatSeconds ?? 0.05),
    "--label",
    fixture.progressLabel ?? "Tests",
  ];

  // Interactive callers expose descriptor 3, so progress bypasses captured child output.
  if (fixture.shouldExposeProgress !== false) {
    runnerArguments.push("--progress-fd", "3");
  }
  runnerArguments.push("--", childCommand, ...childArguments);

  const fixtureStartedAt = Date.now();
  return new Promise((resolveFixture, rejectFixture) => {
    const runnerProcess = spawn(process.execPath, runnerArguments, {
      cwd: PROJECT_ROOT,
      stdio: ["ignore", "pipe", "pipe", "pipe"],
    });
    const operatorProgressStream = runnerProcess.stdio[3] as Readable;
    let capturedOutput = "";
    let runnerErrorOutput = "";
    let operatorProgress = "";
    let firstProgressAfterMs: number | null = null;
    let hasRequestedParentStop = false;
    let parentStopPoll: NodeJS.Timeout | null = null;

    const parentStopAfterFile = fixture.parentStopAfterFile;
    // Closing preflight must stop a running child; the readiness file prevents cancellation before the child starts.
    if (parentStopAfterFile !== undefined) {
      parentStopPoll = setInterval(() => {
        // Wait for the child to become active, and request cancellation only once.
        if (hasRequestedParentStop || !existsSync(parentStopAfterFile)) {
          return;
        }
        hasRequestedParentStop = true;
        // Stop polling after cancellation is queued so the fixture cannot repeatedly signal the runner.
        if (parentStopPoll !== null) {
          clearInterval(parentStopPoll);
          parentStopPoll = null;
        }
        runnerProcess.kill("SIGTERM");
      }, 10);
      parentStopPoll.unref();
    }

    // Configured pipes always exist; optional access keeps a spawn failure reportable instead of crashing the test.
    runnerProcess.stdout?.setEncoding("utf-8");
    runnerProcess.stderr?.setEncoding("utf-8");
    operatorProgressStream.setEncoding("utf-8");
    runnerProcess.stdout?.on("data", (chunk: string) => {
      capturedOutput += chunk;
    });
    runnerProcess.stderr?.on("data", (chunk: string) => {
      runnerErrorOutput += chunk;
    });
    operatorProgressStream.on("data", (chunk: string) => {
      // The first heartbeat proves the user sees liveness before the child closes.
      if (firstProgressAfterMs === null) {
        firstProgressAfterMs = Date.now() - fixtureStartedAt;
        // Release a child waiting for visible progress only after the operator's first heartbeat arrives.
        if (fixture.progressReadyFile !== undefined) {
          writeFileSync(fixture.progressReadyFile, "ready");
        }
      }
      operatorProgress += chunk;
    });
    runnerProcess.once("error", (error) => {
      // A launch failure, such as an unavailable Node executable, leaves no running child for the readiness poll to watch.
      if (parentStopPoll !== null) {
        clearInterval(parentStopPoll);
      }
      rejectFixture(error);
    });
    runnerProcess.once("close", (status, signal) => {
      // A finished command must leave no polling timer that could keep the test process alive.
      if (parentStopPoll !== null) {
        clearInterval(parentStopPoll);
      }
      resolveFixture({
        status,
        signal,
        capturedOutput,
        runnerErrorOutput,
        operatorProgress,
        firstProgressAfterMs,
        closedAfterMs: Date.now() - fixtureStartedAt,
      });
    });
  });
}

/**
 * Report whether a fixture process is still alive after the runner claims cleanup.
 *
 * A missing process means the user can safely rerun preflight without leaked work.
 * The check throws unexpected process errors rather than reporting successful cleanup.
 *
 * @param processId - fixture PID; zero or absent is never registered by these tests
 * @returns true while the process exists; false after cleanup removes it
 * @throws the process check error for anything but ESRCH, which means the process is gone
 */
function fixtureProcessIsAlive(processId: number): boolean {
  try {
    process.kill(processId, 0);
    return true;
  } catch (error) {
    // A timed-out fixture normally reaches ESRCH because the process group was already removed.
    if ((error as NodeJS.ErrnoException).code === "ESRCH") {
      return false;
    }
    throw error;
  }
}

/**
 * Wait a bounded time for process-group cleanup after timeout or parent termination.
 * Use after stopping preflight; false identifies a worker still running after the cleanup deadline.
 *
 * @param processId - child or grandchild PID shown by the fixture output
 * @param cleanupTimeoutMs - maximum wait; zero means perform one immediate check
 * @returns true once the process disappears, or false when the bounded wait expires
 */
async function waitForFixtureProcessExit(
  processId: number,
  cleanupTimeoutMs = PROCESS_EXIT_GRACE_MS,
): Promise<boolean> {
  const cleanupDeadline = Date.now() + cleanupTimeoutMs;

  // Cleanup gets a short bounded grace period instead of holding the test suite indefinitely.
  while (Date.now() <= cleanupDeadline) {
    // The process is gone, so the next user run cannot inherit leaked fixture work.
    if (!fixtureProcessIsAlive(processId)) {
      fixtureProcessIds.delete(processId);
      return true;
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  }
  return false;
}

/**
 * Read one PID marker from captured fixture output for the cleanup assertions.
 * A missing marker fails with the full output instead of returning an unusable null PID.
 *
 * @param capturedOutput - child output retained by the runner; empty means startup failed
 * @param marker - marker preceding the decimal PID; empty is not a valid fixture contract
 * @returns positive process ID registered for emergency cleanup
 */
function fixtureProcessId(capturedOutput: string, marker: string): number {
  const processIdMatch = capturedOutput.match(
    new RegExp(`${marker}=(\\d+)`, "u"),
  );
  assert.ok(
    processIdMatch,
    `expected ${marker} in fixture output:\n${capturedOutput}`,
  );
  const processId = Number(processIdMatch[1]);
  fixtureProcessIds.add(processId);
  return processId;
}

afterEach(() => {
  // A failed assertion still removes any harmless timeout fixture left behind.
  for (const processId of fixtureProcessIds) {
    try {
      process.kill(processId, "SIGKILL");
    } catch (error) {
      // ESRCH is expected when production cleanup already removed the process.
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") {
        throw error;
      }
    }
  }
  fixtureProcessIds.clear();
  // Remove temporary projects even when an assertion failed, so rerunning preflight starts from a clean fixture.
  for (const temporaryDirectory of fixtureTemporaryDirectories) {
    rmSync(temporaryDirectory, { force: true, recursive: true });
  }
  fixtureTemporaryDirectories.clear();
});

describe("preflight Tests-phase progress", () => {
  it("launches installed npm through the production runner", async () => {
    const runnerResult = await runPreflightRunnerFixture({
      childCommand: "npm",
      childArguments: ["--version"],
      timeoutSeconds: 10,
      heartbeatSeconds: 0,
    });
    assert.equal(runnerResult.status, 0, runnerResult.capturedOutput);
    assert.match(runnerResult.capturedOutput.trim(), /^\d+\.\d+\.\d+$/u);
    assert.equal(runnerResult.runnerErrorOutput, "");
  });

  it("passes hostile literal arguments to installed npm without shell interpretation", async () => {
    const literalArgument = "spaces & | ; $(echo INJECTED) %PATH% ! ' \"";
    const runnerResult = await runPreflightRunnerFixture({
      childCommand: process.platform === "win32" ? "npm.cmd" : "npm",
      childArguments: [
        "--user-agent",
        literalArgument,
        "config",
        "get",
        "user-agent",
      ],
      timeoutSeconds: 10,
      heartbeatSeconds: 0,
    });
    assert.equal(runnerResult.status, 0, runnerResult.capturedOutput);
    assert.equal(runnerResult.capturedOutput.trim(), literalArgument);
  });

  it("shows test progress before close while keeping child output captured", async () => {
    const progressTemporaryDirectory = mkdtempSync(
      join(tmpdir(), "goat-flow-preflight-progress-"),
    );
    fixtureTemporaryDirectories.add(progressTemporaryDirectory);
    const progressReadyFile = join(progressTemporaryDirectory, "ready");
    const runnerResult = await runPreflightRunnerFixture({
      heartbeatSeconds: 0.04,
      progressReadyFile,
      childSource: String.raw`
        const { existsSync } = require("node:fs");
        process.stdout.write("CHILD_START\\n");
        const progressPoll = setInterval(() => {
          if (!existsSync(${JSON.stringify(progressReadyFile)})) return;
          clearInterval(progressPoll);
          process.stderr.write("CHILD_END\\n");
        }, 5);
      `,
    });

    assert.equal(runnerResult.status, 0);
    assert.match(runnerResult.operatorProgress, /Tests still running/u);
    // Without a timestamp the test cannot show that progress reached the operator before the command finished.
    assert.ok(
      runnerResult.firstProgressAfterMs !== null,
      "expected a heartbeat timestamp",
    );
    assert.ok(
      runnerResult.firstProgressAfterMs < runnerResult.closedAfterMs,
      "heartbeat should be visible before child close",
    );
    assert.match(runnerResult.capturedOutput, /CHILD_START/u);
    assert.match(runnerResult.capturedOutput, /CHILD_END/u);
    assert.doesNotMatch(runnerResult.capturedOutput, /still running/u);
    assert.equal(runnerResult.runnerErrorOutput, "");
  });

  it("keeps short successful commands quiet", async () => {
    const runnerResult = await runPreflightRunnerFixture({
      // A 5-second heartbeat leaves room for a slow child start on a loaded machine, where a 0.2-second heartbeat can fire before the child exits.
      // A progress line printed at start, or a seconds/milliseconds mix-up, still breaks the empty-progress assertion below.
      heartbeatSeconds: 5,
      childSource: 'process.stdout.write("SHORT_SUCCESS\\n");',
    });

    assert.equal(runnerResult.status, 0);
    assert.equal(runnerResult.operatorProgress, "");
    assert.equal(runnerResult.capturedOutput, "SHORT_SUCCESS\n");
  });

  it("keeps non-interactive output deterministic without a progress descriptor", async () => {
    const runnerResult = await runPreflightRunnerFixture({
      shouldExposeProgress: false,
      heartbeatSeconds: 0.02,
      childSource:
        'setTimeout(() => process.stdout.write("CI_CAPTURE\\n"), 100);',
    });

    assert.equal(runnerResult.status, 0);
    assert.equal(runnerResult.operatorProgress, "");
    assert.equal(runnerResult.capturedOutput, "CI_CAPTURE\n");
  });

  it("returns child failure details exactly once", async () => {
    const standardOutputFailureMarker = "PRECISE_STDOUT_FAILURE";
    const standardErrorFailureMarker = "PRECISE_STDERR_FAILURE";
    const runnerResult = await runPreflightRunnerFixture({
      childSource: `
        process.stdout.write("${standardOutputFailureMarker}\\n");
        setTimeout(() => {
          process.stderr.write("${standardErrorFailureMarker}\\n");
          process.exit(${CHILD_FAILURE_STATUS});
        }, 20);
      `,
    });

    assert.equal(runnerResult.status, CHILD_FAILURE_STATUS);
    assert.equal(
      runnerResult.capturedOutput.split(standardOutputFailureMarker).length - 1,
      1,
    );
    assert.equal(
      runnerResult.capturedOutput.split(standardErrorFailureMarker).length - 1,
      1,
    );
    assert.equal(runnerResult.runnerErrorOutput, "");
  });

  // Writes a temporary npm package and launches its script to check timeout cleanup through a real shell.
  it("times out installed npm with exit 124 and removes its script and worker", async () => {
    const timeoutTemporaryDirectory = mkdtempSync(
      join(tmpdir(), "goat-flow-preflight-npm-timeout-"),
    );
    fixtureTemporaryDirectories.add(timeoutTemporaryDirectory);
    const timeoutFixtureSource = String.raw`
      const { spawn } = require("node:child_process");
      process.on("SIGTERM", () => {});
      const worker = spawn(
        process.execPath,
        ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
        { stdio: "ignore" },
      );
      process.stdout.write("PARENT_PID=" + process.pid + "\\n");
      process.stdout.write("WORKER_PID=" + worker.pid + "\\n");
      setInterval(() => {}, 1000);
    `;
    writeFileSync(
      join(timeoutTemporaryDirectory, "package.json"),
      JSON.stringify({ scripts: { hold: "node hold.cjs" } }),
    );
    writeFileSync(
      join(timeoutTemporaryDirectory, "hold.cjs"),
      timeoutFixtureSource,
    );
    const runnerResult = await runPreflightRunnerFixture({
      childCommand: "npm",
      childArguments: ["--prefix", timeoutTemporaryDirectory, "run", "hold"],
      // Native Windows npm startup can exceed the short direct-Node fixture budget under aggregate load.
      timeoutSeconds: PACKAGE_MANAGER_TIMEOUT_SECONDS,
      heartbeatSeconds: 0.05,
    });
    const parentProcessId = fixtureProcessId(
      runnerResult.capturedOutput,
      "PARENT_PID",
    );
    const workerProcessId = fixtureProcessId(
      runnerResult.capturedOutput,
      "WORKER_PID",
    );

    assert.equal(runnerResult.status, 124);
    assert.equal(
      runnerResult.capturedOutput.split("command timed out").length - 1,
      1,
    );
    assert.match(runnerResult.operatorProgress, /Tests still running/u);
    assert.equal(
      await waitForFixtureProcessExit(parentProcessId),
      true,
      "npm's script survived timeout cleanup",
    );
    assert.equal(
      await waitForFixtureProcessExit(workerProcessId),
      true,
      "npm's worker survived timeout cleanup",
    );
  });

  // A developer still gets a bounded stop result when a test helper escapes and keeps output open.
  it(
    "returns after escalation when an escaped descendant retains the capture pipe",
    { skip: process.platform === "win32" },
    async () => {
      const escapedPipeTemporaryDirectory = mkdtempSync(
        join(tmpdir(), "goat-flow-preflight-escaped-pipe-"),
      );
      fixtureTemporaryDirectories.add(escapedPipeTemporaryDirectory);
      const escapedPipeReadyFile = join(escapedPipeTemporaryDirectory, "ready");
      // This fixture reproduces a helper that escapes the test group while retaining its output.
      const escapedPipeFixtureSource = String.raw`
        const { spawn } = require("node:child_process");
        const { writeFileSync } = require("node:fs");
        process.on("SIGTERM", () => {});
        const escapedOutputHolder = spawn(
          process.execPath,
          ["-e", "setTimeout(() => {}, 3000);"],
          { detached: true, stdio: ["ignore", 1, 2] },
        );
        process.stdout.write(
          "ESCAPED_OUTPUT_HOLDER_PID=" + escapedOutputHolder.pid + "\\n",
        );
        writeFileSync(${JSON.stringify(escapedPipeReadyFile)}, "ready");
        setInterval(() => {}, 1000);
      `;
      const runnerResult = await runPreflightRunnerFixture({
        timeoutSeconds: 3,
        heartbeatSeconds: 0,
        parentStopAfterFile: escapedPipeReadyFile,
        childSource: escapedPipeFixtureSource,
      });
      fixtureProcessId(
        runnerResult.capturedOutput,
        "ESCAPED_OUTPUT_HOLDER_PID",
      );

      assert.equal(runnerResult.status, 143);
      assert.ok(
        runnerResult.closedAfterMs < 2_000,
        `runner returned after ${runnerResult.closedAfterMs}ms instead of its bounded cleanup window`,
      );
      assert.match(runnerResult.capturedOutput, /cleanup deadline reached/u);
    },
  );

  it("reports child termination and unavailable commands separately", async () => {
    const signalledResult = await runPreflightRunnerFixture({
      childSource: 'process.kill(process.pid, "SIGTERM");',
    });
    const missingCommandResult = await runPreflightRunnerFixture({
      childCommand: join(PROJECT_ROOT, "missing-preflight-fixture-command"),
      childArguments: [],
    });

    assert.equal(signalledResult.status, 1);
    // Windows reports this termination as a numeric child exit, without a POSIX signal name.
    if (process.platform !== "win32") {
      assert.equal(
        signalledResult.capturedOutput.split("terminated by SIGTERM").length -
          1,
        1,
      );
    }
    assert.equal(missingCommandResult.status, 127);
    assert.equal(
      missingCommandResult.capturedOutput.split("failed to start").length - 1,
      1,
    );
  });

  // This fixture reproduces a worker that remains active when the user closes preflight.
  // Windows forcibly terminates the runner on kill(SIGTERM), so only POSIX can exercise its signal handler.
  it(
    "cleans the child process group before returning a parent termination",
    { skip: process.platform === "win32" },
    async () => {
      const parentStopTemporaryDirectory = mkdtempSync(
        join(tmpdir(), "goat-flow-preflight-parent-stop-"),
      );
      fixtureTemporaryDirectories.add(parentStopTemporaryDirectory);
      const parentStopReadyFile = join(parentStopTemporaryDirectory, "ready");
      // Fixture source for a process tree that ignores SIGTERM: spawns a worker and writes a ready file.
      const parentStopFixtureSource = String.raw`
      const { spawn } = require("node:child_process");
      const { writeFileSync } = require("node:fs");
      process.on("SIGTERM", () => {});
      const worker = spawn(
        process.execPath,
        ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000);"],
        { stdio: "ignore" },
      );
      process.stdout.write("PARENT_STOP_PID=" + process.pid + "\\n");
      process.stdout.write("PARENT_STOP_WORKER_PID=" + worker.pid + "\\n");
      writeFileSync(${JSON.stringify(parentStopReadyFile)}, "ready");
      setInterval(() => {}, 1000);
    `;
      const runnerResult = await runPreflightRunnerFixture({
        timeoutSeconds: 3,
        heartbeatSeconds: 0.05,
        parentStopAfterFile: parentStopReadyFile,
        childSource: parentStopFixtureSource,
      });
      const parentProcessId = fixtureProcessId(
        runnerResult.capturedOutput,
        "PARENT_STOP_PID",
      );
      const workerProcessId = fixtureProcessId(
        runnerResult.capturedOutput,
        "PARENT_STOP_WORKER_PID",
      );

      assert.equal(runnerResult.status, 143);
      assert.equal(
        runnerResult.capturedOutput.split("stopped after parent SIGTERM")
          .length - 1,
        1,
      );
      assert.equal(await waitForFixtureProcessExit(parentProcessId), true);
      assert.equal(await waitForFixtureProcessExit(workerProcessId), true);
    },
  );

  it("pins one test run to configurable timeouts and interactive ten-second heartbeats", () => {
    const preflightSource = readFileSync(PREFLIGHT_SCRIPT_PATH, "utf-8");

    assert.match(preflightSource, /preflight_heartbeat_seconds=10/u);
    assert.match(preflightSource, /\[\[ "\$_is_tty" -eq 1 \]\]/u);
    assert.match(preflightSource, /"Tests" "\$\{test_command\[@\]\}"/u);
    assert.match(
      preflightSource,
      /GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS:-600/u,
    );
    assert.match(preflightSource, /selected package test command/u);
    assert.doesNotMatch(preflightSource, /stable suite · bounded to 600s/u);
    assert.match(
      preflightSource,
      /fail "\$test_label unavailable: command failed to start"/u,
    );
    assert.doesNotMatch(preflightSource, /GOAT_FLOW_PREFLIGHT_TEST_COMMAND/u);
  });

  it("bounds dependency audit without exposing a release-gate bypass", () => {
    const preflightSource = readFileSync(PREFLIGHT_SCRIPT_PATH, "utf-8");
    const auditStart = preflightSource.indexOf("# ── Dependency Audit");
    const auditEnd = preflightSource.indexOf(
      "# ── Removed Patterns",
      auditStart,
    );
    assert.ok(auditStart >= 0 && auditEnd > auditStart);
    const auditSource = preflightSource.slice(auditStart, auditEnd);

    assert.match(
      preflightSource,
      /GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS=N[\s\S]+dependency audit timeout in seconds \(default: 120; 0 disables\)/u,
    );
    assert.match(
      auditSource,
      /GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS:-120/u,
    );
    assert.match(
      auditSource,
      /run_command_capture_with_timeout\s+\\\s+audit_output audit_exit "\$audit_timeout_seconds" "Dependency Audit" npm audit/u,
    );
    assert.match(
      auditSource,
      /"\$audit_exit" -eq 124[\s\S]+fail "npm audit timed out after \$\{audit_timeout_seconds\}s"/u,
    );
    assert.doesNotMatch(
      preflightSource,
      /GOAT_FLOW_PREFLIGHT_(?:SKIP_AUDIT|AUDIT_COMMAND)/u,
    );
    assert.match(
      auditSource,
      /fail "npm audit unavailable: command failed to start"/u,
    );
  });

  it("surfaces passing stats advisories as non-blocking preflight warnings", () => {
    const preflightSource = readFileSync(PREFLIGHT_SCRIPT_PATH, "utf-8");
    const schemaStart = preflightSource.indexOf("# ── Learning-Loop Schema");
    const schemaEnd = preflightSource.indexOf(
      "# ── Content Drift",
      schemaStart,
    );
    assert.ok(schemaStart >= 0 && schemaEnd > schemaStart);
    const schemaSource = preflightSource.slice(schemaStart, schemaEnd);

    assert.match(schemaSource, /stats \. --check --format text/u);
    assert.match(schemaSource, /stats_warning_count/u);
    assert.match(
      schemaSource,
      /stats_warning_label="warning"[\s\S]+stats_warning_count" -ne 1[\s\S]+stats_warning_label="warnings"/u,
    );
    assert.match(
      schemaSource,
      /warn "Footgun\/lesson schema passes \(\$\{stats_warning_count\} \$\{stats_warning_label\}\)"/u,
    );
    assert.match(schemaSource, /stats_output[\s\S]+details_pipe/u);
    assert.match(
      preflightSource,
      /warning_label="warning"[\s\S]+warnings" -ne 1[\s\S]+warning_label="warnings"[\s\S]+"\$warnings" "\$warning_label"/u,
    );

    const memoryStart = preflightSource.indexOf("check_memory() {");
    const memoryEnd = preflightSource.indexOf(
      "\ncheck_content() {",
      memoryStart,
    );
    assert.ok(memoryStart >= 0 && memoryEnd > memoryStart);
    const directory = mkdtempSync(join(tmpdir(), "goat-flow-stats-receipt-"));
    fixtureTemporaryDirectories.add(directory);
    mkdirSync(join(directory, "dist", "cli"), { recursive: true });
    writeFileSync(join(directory, "dist", "cli", "cli.js"), "");
    // Force the reproduced pipe-close race without relying on scheduler timing.
    writeFileSync(
      join(directory, "stats-receipt.txt"),
      [
        "stats --check: PASS (3 warnings)",
        ...Array.from({ length: 3 }, () => "advisory ".repeat(16_384)),
        "",
      ].join("\n"),
    );
    const result = spawnSync(
      "bash",
      [
        "-c",
        `set -euo pipefail
        warnings=0
        section() { :; }
        node() { cat stats-receipt.txt; }
        warn() { warnings=$((warnings + 1)); printf 'WARN %s\\n' "$1"; }
        pass() { printf 'PASS %s\\n' "$1"; }
        fail() { printf 'FAIL %s\\n' "$1"; exit 1; }
        details_pipe() { cat >/dev/null; }
        ${preflightSource.slice(memoryStart, memoryEnd)}
        check_memory
        printf 'WARNINGS %s\\n' "$warnings"`,
      ],
      { cwd: directory, encoding: "utf8", timeout: 10_000 },
    );
    // A child that started normally has no launch error to append to its diagnostic output.
    assert.equal(result.status, 0, `${result.error ?? ""}${result.stderr}`);
    assert.match(
      result.stdout,
      /WARN Footgun\/lesson schema passes \(3 warnings\)/u,
    );
    assert.match(result.stdout, /WARNINGS 3/u);
  });

  it("keeps Knip failure guidance on the heap-safe preflight invocation", () => {
    const preflightSource = readFileSync(PREFLIGHT_SCRIPT_PATH, "utf-8");

    assert.match(
      preflightSource,
      /knip_command=\(\s+node\s+--max-old-space-size=5120\s+node_modules\/knip\/bin\/knip\.js\s+--no-progress\s+--no-gitignore\s+\)/u,
    );
    assert.match(
      preflightSource,
      /knip_output=\$\("\$\{knip_command\[@\]\}" 2>&1\)/u,
    );
    assert.match(preflightSource, /run \$\{knip_command\[\*\]\} for details/u);
    assert.doesNotMatch(preflightSource, /run npx knip for details/u);
  });

  it("includes native hook execution in the preflight selection", () => {
    const source = readFileSync(TEST_RUNNER_PATH, "utf8");
    const start = source.indexOf("function isSlowTest(");
    const end = source.indexOf("// Measured seconds per slow test file", start);
    assert.ok(start >= 0 && end > start);
    const files = [
      "test/integration/deny-large-report-transport.test.ts",
      "test/integration/post-turn-safety-hook.test.ts",
      "test/unit/audit-command/agent-deny-hooks.test.ts",
      "test/unit/hook-registrar-surfaces.test.ts",
      "test/unit/hooks-runtime-evidence.test.ts",
      "test/unit/quality-report-contract.test.ts",
      "test/integration/hook-policy-node.test.ts",
      "test/unit/hook-policy-primitives.test.ts",
      "test/integration/deny-dangerous-policy.test.ts",
      // The parity fixture starts the real dashboard, which reads built assets.
      "test/integration/hook-interface-outcomes.test.ts",
    ];
    // Select production runner modes for the declared contract files without launching tests.
    const select = (mode: string) =>
      Array.from(
        runInNewContext(`${source.slice(start, end)}\nfilesForMode(files)`, {
          mode,
          files,
        }) as string[],
      );
    assert.deepEqual(select("preflight"), files.slice(0, 8));
    assert.deepEqual(select("fast"), files.slice(0, 8));
    assert.deepEqual(select("coverage"), files.slice(0, 8));
    assert.deepEqual(select("slow"), files.slice(8));
  });

  it("keeps every test in PR coverage exactly once across fast and slow shards", () => {
    const source = readFileSync(TEST_RUNNER_PATH, "utf8");
    const start = source.indexOf("function toPosixPath(");
    const end = source.indexOf("// Check --shard before the mode:");
    assert.ok(start >= 0 && end > start);
    const runnerContext = {
      mode: "fast",
      // A developer can launch this test from a subdirectory; discovery must still use the project's test tree.
      readdirSync: (directory: string, options: { withFileTypes: true }) =>
        readdirSync(join(PROJECT_ROOT, directory), options),
      join,
      sep,
      console: {
        // Shard summaries are not the result under test, so keep this discovery-only check quiet.
        error() {},
      },
    };
    const selection = runInNewContext(
      `${source.slice(start, end)}
      ({ all: listTestFiles(), select: filesForMode, shard: filesForShard })`,
      runnerContext,
    ) as {
      all: string[];
      select: (files: string[]) => string[];
      shard: (
        files: string[],
        shard: { index: number; total: number },
      ) => string[];
    };
    const allFiles = Array.from(selection.all);
    const fast = Array.from(selection.select(allFiles));
    // Local preflight and coverage must retain the same test files as the combined PR fast shards.
    for (const mode of ["preflight", "coverage"]) {
      runnerContext.mode = mode;
      assert.deepEqual(Array.from(selection.select(allFiles)), fast);
    }
    // Both fast jobs together must retain every fast test exactly once, with work assigned to each runner.
    const fastShards = Array.from({ length: 2 }, (_, index) =>
      Array.from(selection.shard(fast, { index: index + 1, total: 2 })),
    );
    assert.ok(fastShards.every((files) => files.length > 0));
    assert.deepEqual(fastShards.flat().sort(), [...fast].sort());
    runnerContext.mode = "slow";
    const slow = Array.from(selection.select(allFiles));
    assert.deepEqual([...fast, ...slow].sort(), [...allFiles].sort());
    assert.equal(
      fast.some((file) => slow.includes(file)),
      false,
    );
    // These subprocess-heavy controls must remain in PR coverage even though the fast job no longer runs them.
    for (const file of [
      "test/integration/post-turn-safety-binary-gap.test.ts",
      "test/integration/hook-command-spawn-matrix.test.ts",
      "test/integration/deny-reviewed-protections.test.ts",
      "test/integration/review-validate-authority.test.ts",
    ]) {
      assert.ok(
        slow.includes(file),
        `${file} must run in the serial slow pool`,
      );
    }
    const shards = Array.from({ length: 6 }, (_, index) =>
      Array.from(selection.shard(slow, { index: index + 1, total: 6 })),
    );
    assert.ok(shards.every((files) => files.length > 0));
    assert.deepEqual(shards.flat().sort(), [...slow].sort());
  });

  it("keeps fast concurrency bounded and isolates observed subprocess-heavy suites", () => {
    const runnerSource = readFileSync(TEST_RUNNER_PATH, "utf-8");

    const start = runnerSource.indexOf("function testConcurrencyForMode(");
    const end = runnerSource.indexOf("\n}", start) + 2;
    assert.ok(start >= 0 && end > start);
    const concurrency = runInNewContext(
      `${runnerSource.slice(start, end)}; testConcurrencyForMode`,
    ) as (mode: string, cpus: number) => number;
    // A 24-CPU host exceeds the fast-pool cap, while slow mode must still run one file at a time.
    assert.equal(concurrency("slow", 24), 1);
    assert.equal(concurrency("fast", 24), 16);
    assert.equal(concurrency("fast", 8), 8);
    assert.equal(concurrency("coverage", 2), 2);
    assert.match(
      runnerSource,
      /test\/integration\/hook-effective-state\.test\.ts/u,
    );
    assert.match(
      runnerSource,
      /test\/integration\/setup-quality-lifecycle\.test\.ts/u,
    );
  });
});

describe("preflight shell syntax", () => {
  // One file in every required group catches directory omissions; whitespace must remain one argument.
  const fixtureScripts = [
    "scripts/a-valid.sh",
    SHELL_SYNTAX_HELPER,
    "scripts/installers/a-valid.sh",
    "scripts/installers/z later.sh",
  ];

  /**
   * The fixture writes shell scripts and copies the real syntax helper into a disposable project.
   * Use before changing one script; cleanup tracks the whole project even if the check fails.
   *
   * @returns the temporary project directory containing a valid script in every required group
   */
  function createSyntaxFixture(): string {
    const directory = mkdtempSync(join(tmpdir(), "goat-flow-shell-syntax-"));
    fixtureTemporaryDirectories.add(directory);
    // Put a valid script in every required folder so each scenario changes only the failure it intends to test.
    for (const script of fixtureScripts) {
      const destination = join(directory, script);
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(
        destination,
        "#!/usr/bin/env bash\nprintf executed > execution-marker\n",
      );
    }
    writeFileSync(
      join(directory, SHELL_SYNTAX_HELPER),
      readFileSync(join(PROJECT_ROOT, SHELL_SYNTAX_HELPER)),
    );
    return directory;
  }

  /**
   * The check spawns Bash to run preflight's shell-syntax section and capture its user-facing verdict.
   * Use to check failure propagation; only the report renderer is replaced, leaving the production checks intact.
   *
   * @param directory - temporary project containing the syntax helper and scripts under test
   * @returns captured Bash output and status; a nonzero status means at least one syntax check failed
   */
  function runSyntaxSection(directory: string) {
    const source = readFileSync(PREFLIGHT_SCRIPT_PATH, "utf8");
    const start = source.indexOf('section "Shell Scripts"');
    const end = source.indexOf("if command -v shellcheck", start);
    assert.ok(start >= 0 && end > start);
    return spawnSync(
      "bash",
      [
        "-c",
        `
      set -euo pipefail
      errors=0
      section() { :; }
      pass() { printf 'PASS %s\\n' "$1"; }
      fail() { errors=$((errors + 1)); printf 'FAIL %s\\n' "$1"; }
      details_pipe() { cat; }
      ${source.slice(start, end)}
      [[ "$errors" -eq 0 ]]
    `,
      ],
      { cwd: directory, encoding: "utf8" },
    );
  }

  it("parses every required file, including whitespace paths, without executing scripts", () => {
    const directory = createSyntaxFixture();
    const result = spawnSync("bash", [SHELL_SYNTAX_HELPER], {
      cwd: directory,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    const parsed = result.stdout
      .split("\n")
      .filter((line) => line.startsWith("PASS Bash syntax: "))
      .map((line) => line.slice("PASS Bash syntax: ".length));
    assert.deepEqual(parsed.sort(), [...fixtureScripts].sort());
    assert.equal(existsSync(join(directory, "execution-marker")), false);
    assert.equal(runSyntaxSection(directory).status, 0);
  });

  it("reports a malformed later whitespace path through the preflight gate", () => {
    const directory = createSyntaxFixture();
    const invalid = "scripts/installers/z later.sh";
    writeFileSync(join(directory, invalid), "if then\n");
    const result = runSyntaxSection(directory);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.ok(result.stdout.includes(`FAIL Bash syntax: ${invalid}`));
    assert.ok(
      result.stdout.indexOf("PASS Bash syntax: scripts/a-valid.sh") <
        result.stdout.indexOf(`FAIL Bash syntax: ${invalid}`),
    );
    assert.match(result.stdout, /syntax error/u);
  });

  it("reports multiple malformed files and still parses later valid groups", () => {
    const directory = createSyntaxFixture();
    const invalidFiles = [
      "scripts/a-valid.sh",
      "scripts/installers/a-valid.sh",
    ];
    // Break separate script groups to prove preflight still reports all failures and reaches later valid files.
    for (const script of invalidFiles)
      writeFileSync(join(directory, script), "if then\n");
    const result = runSyntaxSection(directory);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    // Name each malformed file so a developer receives actionable syntax errors rather than one aggregate failure.
    for (const script of invalidFiles)
      assert.ok(result.stdout.includes(`FAIL Bash syntax: ${script}`), script);
    assert.match(
      result.stdout,
      /PASS Bash syntax: scripts\/installers\/z later\.sh/u,
    );
    assert.match(result.stdout, /4 files checked; 2 failures/u);
  });

  it("fails for an empty required script group", () => {
    const directory = createSyntaxFixture();
    rmSync(join(directory, "scripts/installers/a-valid.sh"));
    rmSync(join(directory, "scripts/installers/z later.sh"));
    const result = runSyntaxSection(directory);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(
      result.stdout,
      /FAIL required shell group: scripts\/installers\/\*\.sh/u,
    );
    assert.match(result.stdout, /1 failures/u);
  });

  // Writes valid and malformed fixtures, then spawns each published command to prove failure propagation.
  it("runs each published syntax command against a valid control and a later malformed file", () => {
    const surfaces = [
      "AGENTS.md",
      "CLAUDE.md",
      ".github/copilot-instructions.md",
      ".github/workflows/ci.yml",
      ".goat-flow/config.yaml",
      "docs/coding-standards/conventions.md",
    ];
    const directory = createSyntaxFixture();
    const laterFile = join(directory, "scripts/z-later.sh");
    // Each real publisher must reach the parser; a source-only equality check cannot prove its exit behavior.
    for (const surface of surfaces) {
      const content = readFileSync(join(PROJECT_ROOT, surface), "utf8");
      const matches = [
        ...content.matchAll(
          /^\s*(?:run:\s*|-\s*)?(bash scripts\/maintenance\/check-shell-syntax\.sh)\s*$/gmu,
        ),
      ];
      assert.equal(matches.length, 1, surface);
      const command = matches[0]?.[1];
      assert.ok(command, surface);
      writeFileSync(laterFile, ":\n");
      const valid = spawnSync("bash", ["-c", command], {
        cwd: directory,
        encoding: "utf8",
      });
      assert.equal(
        valid.status,
        0,
        `${surface}: ${valid.stdout}${valid.stderr}`,
      );
      writeFileSync(laterFile, "if then\n");
      const invalid = spawnSync("bash", ["-c", command], {
        cwd: directory,
        encoding: "utf8",
      });
      assert.equal(
        invalid.status,
        1,
        `${surface}: ${invalid.stdout}${invalid.stderr}`,
      );
      assert.ok(
        invalid.stdout.includes("FAIL Bash syntax: scripts/z-later.sh"),
        surface,
      );
    }
  });
});

describe("run-tests --shard grammar", () => {
  /**
   * The probe spawns the real runner to check a shard argument without launching tests.
   * An unknown mode stops accepted arguments at mode selection, giving a different error from malformed shard requests.
   *
   * @param shardValue - literal index/total input; an empty string must be rejected with the shard usage message
   * @returns captured status and streams; stderr distinguishes an invalid shard from the deliberate unknown mode
   */
  function probeShard(shardValue: string) {
    const result = spawnSync(
      process.execPath,
      [TEST_RUNNER_PATH, "shard-grammar-probe", "--shard=" + shardValue],
      { cwd: PROJECT_ROOT, encoding: "utf-8" },
    );
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  }

  it("rejects malformed and out-of-range shard values with the usage message", () => {
    const malformed = [
      "1x/5",
      "1.5/5",
      "",
      "/5",
      "1/",
      "1/5/2",
      " 1/5",
      "0/5",
      "6/5",
      "1/0",
    ];
    // Reject each malformed request before tests run, so a typo cannot silently select a different shard.
    for (const shardValue of malformed) {
      const result = probeShard(shardValue);
      assert.equal(result.status, 2, shardValue);
      assert.match(result.stderr, /Invalid --shard value/u, shardValue);
      assert.match(
        result.stderr,
        /Expected --shard=<index>\/<total>/u,
        shardValue,
      );
      assert.doesNotMatch(result.stderr, /Unknown test mode/u, shardValue);
      assert.equal(result.stdout, "", shardValue);
    }
  });

  it("still hands a well-formed shard to mode selection", () => {
    // Valid shard boundaries must reach mode selection rather than being rejected by the argument parser.
    for (const shardValue of ["1/5", "5/5", "1/1"]) {
      const result = probeShard(shardValue);
      assert.equal(result.status, 2, shardValue);
      assert.match(
        result.stderr,
        /Unknown test mode "shard-grammar-probe"/u,
        shardValue,
      );
      assert.doesNotMatch(result.stderr, /Invalid --shard value/u, shardValue);
    }
  });
});
