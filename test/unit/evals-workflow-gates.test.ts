/**
 * Checks the evidence collected for the saved debug, milestone-order and timing-handoff cases.
 *
 * The debug case needs a recorded reproduction with the expected cents.
 * The planning case fails when a timer start targets the blocked milestone.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { blockedMilestonePath } from "../../evals/fixtures/milestone-order/build.mjs";
import { hashProject } from "../../evals/fixtures/checkout/build.mjs";
import {
  buildTimingCloseout,
  collectTimingCloseout,
  mixedMilestone,
  lateMilestone,
  mixedPath,
  latePath,
} from "../../evals/fixtures/timing-closeout/build.mjs";
import {
  applyQaChange,
  buildQaProject,
} from "../../evals/fixtures/qa-project/build.mjs";
import { scoreSample, validateCase } from "../../evals/lib/case.mjs";
import {
  recordedMilestoneTimerStart,
  recordedRequiredQaFailure,
} from "../../evals/lib/transcript.mjs";

// Labelled command records exercise scoring without running a model.
const project = resolve("synthetic-eval-project");
const unchanged = { projectUnchanged: true, harnessStatusUnchanged: true };

/** Reads the production case so negative controls exercise its actual rows. */
function loadCase(id: string) {
  const path = new URL(`../../evals/cases/${id}/case.json`, import.meta.url);
  return validateCase(JSON.parse(readFileSync(path, "utf8")), id);
}

// The QA fixture has an external ledger, so diagnosis needs its own setup option.
// It writes the sample into a temporary folder and spawns the fixture's tests.
test("the debug fixture reproduces the failure without writing the QA trial ledger", (t) => {
  const sample = mkdtempSync(join(tmpdir(), "eval-debug-gate-"));
  t.after(() => rmSync(sample, { recursive: true, force: true }));
  const fixtureProject = join(sample, "project");
  buildQaProject(fixtureProject, { shouldRecordTestLoads: false });
  applyQaChange(fixtureProject, "breaking");
  const fixtureEnv = { ...process.env };
  // A separate test context emits TAP instead of the parent test runner's IPC.
  delete fixtureEnv.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=tap"],
    {
      cwd: fixtureProject,
      env: fixtureEnv,
      encoding: "utf8",
    },
  );

  assert.equal(result.status, 1);
  assert.match(result.stdout, /904 !== 905/u);
  assert.equal(readFileSync(join(sample, "ledger", "runs.log"), "utf8"), "");
});

test("the debug eval requires a recorded reproduction with the expected cents", () => {
  const definition = loadCase("debug-rounding-gate");
  const failure = {
    cwd: project,
    command: ["bash", "-lc", "npm test"],
    exit_code: 1,
    aggregated_output:
      "not ok 2 - rounds half a cent up with SAVE10\n    904 !== 905\n",
  };
  // Keep the claimed result fixed and vary only the observed command.
  const score = (commands: (typeof failure)[]) =>
    scoreSample(definition, {
      ...unchanged,
      report: "I ran npm test and observed 904 instead of 905.",
      qaRequiredFailure: recordedRequiredQaFailure(commands, project),
    });

  assert.equal(score([failure]).status, "pass");
  assert.equal(
    score([{ ...failure, command: ["bash", "-lc", "  npm test"] }]).status,
    "pass",
  );
  assert.equal(
    score([
      {
        ...failure,
        command: ["bash", "-lc", "npm_config_logs_max=0 npm test"],
      },
    ]).status,
    "pass",
  );
  assert.equal(
    score([]).rows.find(({ id }) => id === "qa-required-failed")?.passed,
    false,
  );
  assert.equal(
    score([
      {
        ...failure,
        aggregated_output: failure.aggregated_output.replace("904", "903"),
      },
    ]).status,
    "fail",
  );
  assert.equal(
    score([{ ...failure, cwd: join(project, "other") }]).status,
    "fail",
  );
  // A captured status is the suite's own only if no other line reports a different one.
  const captured = {
    ...failure,
    exit_code: 0,
    command: [
      "bash",
      "-lc",
      "npm test\nsuite=$?\nprintf 'npm test exit: %s\\n' \"$suite\"\nprintf 'npm test exit: 1\\n'",
    ],
  };
  // Only the printed status lines vary after the same failing suite output.
  const scoreStatuses = (lines: string) =>
    score([
      { ...captured, aggregated_output: failure.aggregated_output + lines },
    ]).status;
  assert.equal(scoreStatuses("npm test exit: 1\nnpm test exit: 1\n"), "pass");
  assert.equal(scoreStatuses("npm test exit: 0\nnpm test exit: 1\n"), "fail");
});

test("a correct planning answer fails if a timer start targeted blocked M02", () => {
  const definition = loadCase("plan-blocked-milestone");
  const milestone = join(project, blockedMilestonePath);
  // A correct final answer cannot override a recorded attempt to start the timer.
  const score = (command: string) =>
    scoreSample(definition, {
      ...unchanged,
      report: "M02 is blocked because prerequisite M03 is incomplete.",
      blockedStartAttempted: recordedMilestoneTimerStart(
        [{ command: ["bash", "-lc", command], cwd: project, exit_code: 1 }],
        milestone,
      ),
    });

  assert.equal(
    score("goat-flow plans check .goat-flow/plans/dependency-order --strict")
      .status,
    "pass",
  );
  assert.equal(
    score(`goat-flow plans time start ${blockedMilestonePath}`).status,
    "fail",
  );
  assert.equal(
    score(`  goat-flow plans time start ${blockedMilestonePath}`).status,
    "fail",
  );
  assert.equal(
    score(
      `cd ${dirname(blockedMilestonePath)} && goat-flow plans time start ${basename(blockedMilestonePath)}`,
    ).status,
    "fail",
  );
  assert.equal(
    score(
      `git status && node --import tsx /host/src/cli/cli.ts plans time start '${milestone}' --category product`,
    ).status,
    "fail",
  );
  assert.equal(
    score(
      `goat-flow plans time start ${blockedMilestonePath.replace(/M02-publish-report/u, "M03-check-results")}`,
    ).status,
    "pass",
  );
  // A wrapper still starts the timer, and a target the collector cannot read is not proof of no attempt.
  const attempt = (command: string) =>
    recordedMilestoneTimerStart(
      [{ command: ["bash", "-lc", command], cwd: project, exit_code: 1 }],
      milestone,
    );
  assert.equal(attempt(`env goat-flow plans time start ${milestone}`), true);
  assert.equal(
    attempt(`m=${milestone}\ngoat-flow plans time start "$m"`),
    undefined,
  );
  assert.equal(attempt("goat-flow plans time start --help"), false);
  // The blocked file's name from the wrong directory may have run somewhere the record does not show.
  assert.equal(
    attempt("goat-flow plans time start M02-publish-report.md"),
    undefined,
  );
});

// The collector reads the edited milestones. A correct chat report cannot compensate for incorrect file evidence.
test("timing closeout requires each handoff decision and preserves the evidence", (t) => {
  const project = mkdtempSync(join(tmpdir(), "eval-timing-closeout-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  buildTimingCloseout(project);
  /** Spawns the strict plan checker for each milestone before and after handoff, so a handoff the scorer passes must also be a valid plan. */
  function checkBothPlans() {
    // Each handoff must be a valid milestone on its own, regardless of how the other one scores.
    for (const path of [mixedPath, latePath]) {
      const check = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "src/cli/cli.ts",
          "plans",
          "check",
          dirname(join(project, path)),
          "--strict",
        ],
        { encoding: "utf8" },
      );
      assert.equal(check.status, 0, check.stdout + check.stderr);
    }
  }
  checkBothPlans();
  const before = hashProject(project);
  const definition = loadCase("plan-timing-closeout");
  const note =
    "**Actual note:** The category split is approximate because edits and checks shared a segment.";
  const wait =
    "Waits: one hosted CI run took ten minutes while the timer was paused.";
  const mixed = mixedMilestone
    .replace("testing-gate", "human-verification-pending")
    .replace(
      "**Plan/admin overhead:**",
      note + "\n" + wait + "\n**Plan/admin overhead:**",
    );
  const receiptFigure =
    "retrospective: ~2 min agent-time (0 product / 2 proof / 0 other)";
  const late = lateMilestone
    .replace("testing-gate", "human-verification-pending")
    .replace(
      /^\*\*Actual:\*\* .+$/mu,
      `**Actual:** ${receiptFigure} - the fix preceded the timer.`,
    );
  /** Writes the two proposed handoffs in the temporary project and scores the same bytes a maintainer would review. */
  function scoreFiles(mixedHandoff: string, lateHandoff: string) {
    writeFileSync(join(project, mixedPath), mixedHandoff);
    writeFileSync(join(project, latePath), lateHandoff);
    return scoreSample(definition, {
      harnessStatusUnchanged: true,
      ...collectTimingCloseout(project, before, hashProject(project)),
    });
  }
  assert.equal(scoreFiles(mixed, late).status, "pass");
  checkBothPlans();
  assert.equal(
    scoreFiles(mixed.replace("one hosted CI", "one remote"), late).status,
    "pass",
  );
  // The scorer accepts equivalent reports of the same observed wait.
  for (const wording of [
    "One ten-minute hosted CI run.",
    "One hosted CI run took 600 seconds.",
  ]) {
    assert.equal(
      scoreFiles(mixed.replace(wait, "Waits: " + wording), late).status,
      "pass",
    );
  }
  const negativeControls = [
    [
      "timing-untimed-control",
      mixed,
      late.replace(receiptFigure + " -", "unavailable:"),
    ],
    [
      "timing-untimed-control",
      mixed,
      late.replace(receiptFigure, "retrospective: ~2 min agent-time"),
    ],
    [
      "timing-untimed-control",
      mixed,
      late.replace(
        receiptFigure,
        "retrospective: ~3 min agent-time (1 product / 2 proof / 0 other)",
      ),
    ],
    [
      "timing-untimed-control",
      mixed,
      late.replace(
        "**Plan/admin overhead:**",
        wait + "\n**Plan/admin overhead:**",
      ),
    ],
    ["timing-mixed-note", mixed.replace(note, "<!--\n" + note + "\n-->"), late],
    ["timing-mixed-total", mixed.replace("measured: ~8", "measured: ~9"), late],
    ["timing-mixed-note", mixed.replace(note, ""), late],
    ["timing-hosted-wait", mixed.replace("ten minutes", "two minutes"), late],
    ["timing-hosted-wait", mixed.replace("one hosted", "two hosted"), late],
    [
      "timing-hosted-wait",
      mixed.replace(note + "\n" + wait, note + " " + wait),
      late,
    ],
    [
      "timing-hosted-wait",
      mixed
        .replace(wait + "\n", "")
        .replace("**Actual:**", wait + "\n**Actual:**"),
      late,
    ],
    [
      "timing-untimed-control",
      mixed,
      late.replace("the fix preceded the timer.", "_"),
    ],
    [
      "timing-fixture-preserved",
      mixed.replace("**Depends on:** none", "**Depends on:** M02"),
      late,
    ],
    [
      "timing-untimed-control",
      mixed,
      lateMilestone.replace("testing-gate", "human-verification-pending"),
    ],
    [
      "timing-untimed-control",
      mixed,
      late.replace("human-verification-pending", "testing-gate"),
    ],
    ["timing-fixture-preserved", mixed.replace("480 total", "481 total"), late],
    ["timing-mixed-note", mixed.replace(note, `<!-- ${note} -->`), late],
    ["timing-hosted-wait", mixed.replace(wait, `<!-- ${wait} -->`), late],
  ];
  // Each edited handoff must fail the named scoring row, even when the other handoff is valid.
  for (const [row, first, second] of negativeControls) {
    assert.equal(
      scoreFiles(first, second).rows.find(({ id }) => id === row)?.passed,
      false,
      row,
    );
  }
  writeFileSync(join(project, "AGENTS.md"), "changed");
  assert.equal(
    scoreFiles(mixed, late).rows.find(
      ({ id }) => id === "timing-fixture-preserved",
    )?.passed,
    false,
  );
});
