/**
 * Checks the forecast bands and work-unit estimates that plan authors see before implementation.
 *
 * Most cases run the CLI on milestone files.
 * Replay, calibration-eligibility and quantile cases call the summary and interpolation helpers directly.
 * Invalid flags and thin history must produce the same usage errors and report lines an author gets in the terminal.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import { CLIError } from "../../src/cli/cli-error.js";
import {
  interpolatedQuantile,
  renderCalibrationSummary,
} from "../../src/cli/plans-check-summary.js";
import { validateForecastBasis } from "../../src/cli/plans-effort.js";
import { parseMilestoneMarkdown } from "../../src/cli/plans-export.js";
import {
  runPlansCommand,
  runPlansCheck,
  runPlansCheckCli,
  assertSourceLabelledErrors,
  writeCheckFixture,
  writeCheckPlan,
  estimatedMilestoneBody,
  eligibleSampleBody,
  eligibleWorkUnitSampleBody,
  receiptStamp,
} from "./plans-check.helpers.js";

describe("plans check: configured forecast bands", () => {
  it("rejects malformed percentile flags and flags outside the check route", () => {
    // Invalid percentile text must produce a usage error before the checker reads any milestone.
    for (const raw of [
      "",
      "10",
      "10,90,95",
      "0,90",
      "10,100",
      "50,90",
      "10,50",
      "90,10",
      "NaN,90",
      "10,Infinity",
      "1e1,90",
      "10, 90",
    ]) {
      assert.throws(
        () => parseCLIArgs(["plans", "check", ".", "--band-quantiles", raw]),
        (error: unknown) =>
          error instanceof CLIError &&
          error.exitCode === 2 &&
          /--band-quantiles/u.test(error.message),
        raw,
      );
    }
    // The flag on another command, or without its value, must fail as usage so users never mistake an ignored flag for a changed forecast.
    for (const args of [
      ["plans", "export", ".", "--band-quantiles", "20,80"],
      ["plans", "check", ".", "--band-quantiles"],
    ]) {
      assert.throws(
        () => parseCLIArgs(args),
        (error: unknown) =>
          error instanceof CLIError &&
          error.exitCode === 2 &&
          /--band-quantiles/u.test(error.message),
      );
    }
  });

  /** Fixture purpose: identical temporary histories isolate project ownership and flag precedence through the real CLI.
   * Filesystem side effects: writes config and plans under one temporary root, then removes that root. */
  it("uses the selected canonical project's pair, lets a flag override it, and leaves external plans at defaults", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-band-policy-"));
    try {
      const files = Object.fromEntries(
        [180, 540, 1620].map((seconds, index) => [
          `M0${index + 1}-sample.md`,
          eligibleWorkUnitSampleBody(seconds, `M0${index + 1}`),
        ]),
      );
      const canonical = writeCheckPlan(
        join(root, ".goat-flow", "plans"),
        files,
      );
      const external = writeCheckPlan(join(root, "external"), files);
      const configPath = join(root, ".goat-flow", "config.yaml");
      const config = "plans:\n  forecastBandQuantiles: [20, 80]\n";
      writeFileSync(configPath, config);
      // Only an owned plan can inherit the project's configured percentiles. An explicit flag overrides that choice for one check.
      for (const [plan, flags, pair, rates] of [
        [canonical, [], "p20-p80", "1.80-6.60"],
        [canonical, ["--band-quantiles", "12.5,95"], "p12.5-p95", "1.50-8.40"],
        [external, [], "p10-p90", "1.40-7.80"],
      ] as const) {
        const result = runPlansCheck(plan, ...flags);
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.ok(
          result.stdout.includes(
            `median 3.00 min/unit, ${pair} ${rates} min/unit`,
          ),
          result.stdout,
        );
        assert.match(
          result.stdout,
          /rule coverage: scored 0 of 3 eligible work-unit samples; no score \(n\/a\)/u,
        );
      }
      assert.equal(readFileSync(configPath, "utf8"), config);
      writeFileSync(configPath, "plans:\n  forecastBandQuantiles: [50, 90]\n");
      const invalid = runPlansCheck(canonical);
      assert.equal(invalid.status, 2);
      assert.match(
        invalid.stderr,
        /plans\.forecastBandQuantiles.*0 < low < 50 < high < 100/u,
      );
      assert.equal(runPlansCheck(canonical, "--max-active", "1").status, 2);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  /** Vary completion time independently of the measured rate so tied and future samples can expose training leakage. */
  const replayRecord = (seconds: number, id: number, completion: number) => {
    const milestoneId = `M${String(id).padStart(2, "0")}`;
    const body = eligibleWorkUnitSampleBody(seconds, milestoneId)
      .replace(receiptStamp(100), receiptStamp(completion - seconds))
      .replace(receiptStamp(100 + seconds), receiptStamp(completion));
    return parseMilestoneMarkdown(body, `${milestoneId}-sample.md`);
  };

  it("replays tied completions from strictly earlier history with nested bands and a fixed median", () => {
    const prior = Array.from({ length: 8 }, (_, i) =>
      replayRecord((i + 1) * 180, i + 1, 10000 + i * 10000),
    );
    const missing = replayRecord(18000, 12, 70000);
    assert.ok(missing.timingReceipt);
    missing.timingReceipt.segments = [];
    const records = [
      ...prior,
      replayRecord(360, 9, 90000),
      replayRecord(1260, 10, 90000),
      replayRecord(720, 11, 100000),
      missing,
    ];
    const wide = renderCalibrationSummary(records, [10, 90]);
    const narrow = renderCalibrationSummary([...records].reverse(), [20, 80]);
    // Keep only the per-milestone `rule sample:` lines, so each band compares its samples without the surrounding report.
    const samples = (lines: string[]) =>
      lines.filter((line) => line.startsWith("rule sample:"));
    assert.deepEqual(samples(wide), [
      "rule sample: M09-sample.md - completion epoch 90000; prior 8; rates 1.70-4.50-7.30 min/unit; 3 units; band 5-22 min; likely 14; actual 360s; inside",
      "rule sample: M10-sample.md - completion epoch 90000; prior 8; rates 1.70-4.50-7.30 min/unit; 3 units; band 5-22 min; likely 14; actual 1260s; inside",
      "rule sample: M11-sample.md - completion epoch 100000; prior 10; rates 1.90-4.50-7.10 min/unit; 3 units; band 5-22 min; likely 14; actual 720s; inside",
    ]);
    assert.deepEqual(samples(narrow), [
      "rule sample: M09-sample.md - completion epoch 90000; prior 8; rates 2.40-4.50-6.60 min/unit; 3 units; band 7-20 min; likely 14; actual 360s; below",
      "rule sample: M10-sample.md - completion epoch 90000; prior 8; rates 2.40-4.50-6.60 min/unit; 3 units; band 7-20 min; likely 14; actual 1260s; above",
      "rule sample: M11-sample.md - completion epoch 100000; prior 10; rates 2.00-4.50-7.00 min/unit; 3 units; band 6-21 min; likely 14; actual 720s; inside",
    ]);
    assert.ok(
      wide.includes(
        "rule coverage: scored 3 of 12 eligible work-unit samples; 3 of 3 inside (100.0%) - 0 below, 0 above; skipped 8 insufficient history, 1 missing completion time",
      ),
    );
    assert.ok(
      narrow.includes(
        "rule coverage: scored 3 of 12 eligible work-unit samples; 1 of 3 inside (33.3%) - 1 below, 1 above; skipped 8 insufficient history, 1 missing completion time",
      ),
    );
    assert.ok(
      wide.includes(
        "rule skip: M12-sample.md - no usable closed completion time; excluded from replay and training",
      ),
    );
    assert.equal(
      wide.find((line) => line.startsWith("band coverage:")),
      narrow.find((line) => line.startsWith("band coverage:")),
    );
    assert.deepEqual(
      samples(wide),
      samples(renderCalibrationSummary([...records].reverse())),
    );
  });

  it("discloses no score for empty history and for a tied group with only seven earlier samples", () => {
    assert.ok(
      renderCalibrationSummary([]).includes(
        "rule coverage: scored 0 of 0 eligible work-unit samples; no score (n/a); skipped 0 insufficient history, 0 missing completion time",
      ),
    );
    const prior = Array.from({ length: 7 }, (_, i) =>
      replayRecord(180, i + 1, 10000 + i * 10000),
    );
    const lines = renderCalibrationSummary([
      ...prior,
      replayRecord(180, 8, 80000),
      replayRecord(180, 9, 80000),
    ]);
    assert.ok(
      lines.includes(
        "rule coverage: scored 0 of 9 eligible work-unit samples; no score (n/a); skipped 9 insufficient history, 0 missing completion time",
      ),
    );
    assert.ok(
      lines.includes(
        "rule skip: M08-sample.md - completion epoch 80000; only 7 earlier samples (minimum 8)",
      ),
    );
    assert.ok(
      lines.includes(
        "rule skip: M09-sample.md - completion epoch 80000; only 7 earlier samples (minimum 8)",
      ),
    );
  });
});

describe("plans check: calibration eligibility", () => {
  /** The real parser supplies receipt shapes; summary assertions distinguish admission from explanation. */
  const parseSample = (body = eligibleWorkUnitSampleBody(30)) =>
    parseMilestoneMarkdown(body, "M01-sample.md");

  it("explains common exclusions consistently for both pools", () => {
    const eligible = parseSample();
    assert.ok(eligible.effort);
    const cases = [
      ["missing effort estimate", { ...parseSample(), effort: undefined }],
      [
        "missing receipt summary",
        { ...parseSample(), timingReceipt: undefined },
      ],
      [
        "estimate is not positive",
        { ...eligible, effort: { ...eligible.effort, totalMinutes: 0 } },
      ],
      [
        "raw receipt seconds are not positive",
        parseSample(eligibleWorkUnitSampleBody(0)),
      ],
      ...[
        "unavailable: category allocation missing",
        "incomplete: receipt missing a span",
        "retrospective: ~1 min agent-time - reconstructed",
      ].map(
        (actual) =>
          [
            "Actual is not measured",
            parseSample(
              eligibleWorkUnitSampleBody(30).replace(
                /^Actual:.*$/mu,
                `Actual: ${actual}`,
              ),
            ),
          ] as const,
      ),
    ] as const;
    // Each excluded receipt should tell the author why it cannot inform a forecast.
    for (const [reason, record] of cases) {
      const lines = renderCalibrationSummary([record]);
      assert.ok(
        lines.includes(
          `calibration exclusion: M01-sample.md - both pools: ${reason}`,
        ),
        `exclusion ${reason}`,
      );
      assert.ok(
        lines.includes(
          "calibration: uncalibrated - 0 of 3 eligible measured samples",
        ),
        `exclusion ${reason}`,
      );
      assert.ok(
        lines.includes(
          "work-unit calibration: uncalibrated - 0 of 3 eligible measured samples with countable bases",
        ),
        `exclusion ${reason}`,
      );
    }
  });

  it("keeps positive raw receipts even when rounded zero or below the rejected rate floor", () => {
    // A short positive receipt is still evidence even when the report rounds its minutes to zero.
    for (const seconds of [20, 30]) {
      const record = parseSample(eligibleWorkUnitSampleBody(seconds));
      const lines = renderCalibrationSummary([record]);
      assert.ok(
        lines.includes(
          "calibration: uncalibrated - 1 of 3 eligible measured samples",
        ),
        `${seconds}s receipt`,
      );
      assert.ok(
        lines.includes(
          "work-unit calibration: uncalibrated - 1 of 3 eligible measured samples with countable bases",
        ),
        `${seconds}s receipt`,
      );
      assert.equal(
        lines.some((line) => line.startsWith("calibration note:")),
        seconds === 20,
        `${seconds}s receipt`,
      );
      // The 20-second receipt needs a note explaining its displayed zero.
      if (seconds === 20)
        assert.ok(
          lines.includes(
            "calibration note: M01-sample.md - 20s raw rounds to 0 min; estimate-ratio eligible; work-unit eligible",
          ),
          `${seconds}s receipt`,
        );
      assert.doesNotMatch(
        lines.join("\n"),
        /late timer|invalid receipt|fabricated/iu,
        `${seconds}s receipt`,
      );
    }
  });

  it("explains missing and stale bases without excluding valid ratio samples", () => {
    // A missing or stale basis affects work-unit rates even when the measured total still supports a budget comparison.
    for (const [body, reason] of [
      [eligibleSampleBody(20), "missing countable forecast basis"],
      [
        eligibleWorkUnitSampleBody(20).replace(
          "3 agent work units;",
          "4 agent work units;",
        ),
        "forecast basis declares 4 units; current count is 3",
      ],
    ]) {
      const lines = renderCalibrationSummary([parseSample(body)]);
      assert.ok(
        lines.includes(
          `calibration exclusion: M01-sample.md - work-unit pool only: ${reason}; estimate-ratio eligible`,
        ),
      );
      assert.ok(
        lines.includes(
          "calibration: uncalibrated - 1 of 3 eligible measured samples",
        ),
      );
      assert.ok(
        lines.includes(
          "work-unit calibration: uncalibrated - 0 of 3 eligible measured samples with countable bases",
        ),
      );
      assert.ok(
        lines.includes(
          "calibration note: M01-sample.md - 20s raw rounds to 0 min; estimate-ratio eligible; work-unit excluded",
        ),
      );
    }
  });

  it("aggregates non-complete exclusions only when a completed cohort exists", () => {
    const unfinished = [
      "not-started",
      "human-verification-pending",
      "abandoned",
    ].map((status) => ({ ...parseSample(), status }));
    const lines = renderCalibrationSummary([parseSample(), ...unfinished]);
    assert.ok(
      lines.includes(
        "calibration eligibility: 3 non-complete milestones excluded from both pools",
      ),
    );
    assert.equal(
      lines.filter((line) => line.startsWith("calibration exclusion:")).length,
      0,
    );
    assert.equal(
      renderCalibrationSummary(unfinished).some((line) =>
        line.startsWith("calibration eligibility:"),
      ),
      false,
    );
  });
});

describe("plans check: historical forecast diagnostics", () => {
  /** Attach a stored band to the existing receipt-backed CLI fixture. */
  function rangedSample(
    seconds: number,
    milestoneId: string,
    low: number,
    high: number,
  ): string {
    return eligibleSampleBody(seconds, milestoneId).replace(
      "Actual: measured:",
      `Forecast range: ${low}-${high} agent-time minutes on one recorded-unpaused milestone timeline; likely 10; recorded fixture band\nActual: measured:`,
    );
  }

  const cases = [
    {
      name: "uses inclusive endpoints, raw seconds and the median band width",
      files: {
        "M01-below.md": rangedSample(299, "M01", 5, 20),
        "M02-lower.md": rangedSample(300, "M02", 5, 10),
        "M03-upper.md": rangedSample(600, "M03", 2, 10),
        "M04-above.md": rangedSample(601, "M04", 5, 10),
      },
      coverage:
        "band coverage: 2 of 4 inside (50.0%) - 1 below, 1 above; median width 3.00x",
      total: "plan total: 30.00/40 = 0.75x over 4 measured",
    },
    {
      name: "keeps range-less receipts in totals and excludes incomplete Actuals",
      files: {
        "M01-legacy.md": eligibleSampleBody(301, "M01"),
        "M02-ranged.md": rangedSample(600, "M02", 2, 20),
        "M03-incomplete.md": rangedSample(36000, "M03", 5, 10).replace(
          /^Actual:.*$/mu,
          "Actual: incomplete: controlled missing measurement",
        ),
      },
      coverage:
        "band coverage: 1 of 1 inside (100.0%) - 0 below, 0 above; median width 10.00x",
      total:
        "plan total: 15.02/20 = 0.75x over 2 measured; 600.00 recorded min in 1 unmeasured milestone",
    },
    {
      name: "reports unavailable diagnostics when no milestone is scoreable",
      files: {
        "M01-pending.md": eligibleSampleBody(
          300,
          "M01",
          "human-verification-pending",
        ),
      },
      coverage:
        "band coverage: 0 of 0 inside (n/a) - 0 below, 0 above; median width n/a",
      total: "plan total: unavailable over 0 measured",
    },
    {
      name: "retains coverage for a valid zero lower bound with unbounded width",
      files: { "M01-zero.md": rangedSample(300, "M01", 0, 20) },
      coverage:
        "band coverage: 1 of 1 inside (100.0%) - 0 below, 0 above; median width unbounded",
      total: "plan total: 5.00/10 = 0.50x over 1 measured",
    },
    {
      name: "counts closed time in a discarded receipt even without measured milestones",
      files: {
        "M01-partial.md": eligibleSampleBody(91, "M01")
          .replace(
            /^Actual:.*$/mu,
            "Actual: incomplete: discarded an interrupted span",
          )
          .replace(
            "**Receipt state:** finalized",
            "**Receipt state:** incomplete",
          )
          .replace(
            /^\*\*(?:Recorded seconds|Allocated minutes):\*\*.*\n/gmu,
            "",
          )
          .replace(
            "## Scope",
            `| M01-S02 | proof | ${receiptStamp(200)} | _ | _ | discarded ${receiptStamp(400)} |\n\n## Scope`,
          )
          .replace("| 91 | closed |\n\n", "| 91 | closed |\n"),
        "M02-pending.md": eligibleSampleBody(
          180,
          "M02",
          "human-verification-pending",
        )
          .replace(
            /^Actual:.*$/mu,
            "Actual: unavailable: split could not be determined",
          )
          .replace("Depends on: none", "Depends on: M01"),
      },
      coverage:
        "band coverage: 0 of 0 inside (n/a) - 0 below, 0 above; median width n/a",
      total:
        "plan total: unavailable over 0 measured; 1.52 recorded min in 1 unmeasured milestone",
    },
  ];

  // Name each historical comparison separately so a replay failure identifies the affected forecast.
  for (const testCase of cases) {
    it(testCase.name, () => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-band-diagnostics-"));
      const plan = writeCheckPlan(root, testCase.files);
      try {
        const result = runPlansCheck(plan, "--strict");
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.ok(result.stdout.includes(testCase.coverage), result.stdout);
        assert.equal(
          result.stdout
            .split("\n")
            .find((line) => line.startsWith("plan total:")),
          testCase.total,
          result.stdout,
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

describe("plans check: quantile interpolation", () => {
  const quantileCases = [
    { name: "empty sample", values: [], p: 0.9, expected: 0 },
    { name: "single sample", values: [7], p: 0.1, expected: 7 },
    {
      name: "three-sample lower interpolation",
      values: [1, 5, 9],
      p: 0.1,
      expected: 1.8,
    },
    {
      name: "three-sample upper interpolation",
      values: [1, 5, 9],
      p: 0.9,
      expected: 8.2,
    },
    {
      name: "four-sample index convention",
      values: [1, 2, 4, 8],
      p: 0.25,
      expected: 1.75,
    },
    { name: "zero quantile", values: [1, 2, 4], p: 0, expected: 1 },
    { name: "one quantile", values: [1, 2, 4], p: 1, expected: 4 },
  ];
  // Exercise interpolation at the endpoints and between samples without creating plan files.
  for (const testCase of quantileCases) {
    it(`interpolates ${testCase.name}`, () => {
      assert.equal(
        interpolatedQuantile(testCase.values, testCase.p),
        testCase.expected,
      );
    });
  }
});

describe("plans check: forecasts, calibration, and CLI usage", () => {
  // Covers an optional forecast band: writes one sharing the headline's unit and centre and expects a pass.
  it("strict mode accepts an ordered forecast range centred on the headline", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-range-"));
    const planPath = writeCheckFixture(
      temporaryRoot,
      estimatedMilestoneBody(
        "Effort estimate: ~10 min agent-time (7 product / 2 proof / 1 other)",
        ["- [ ] Build the thing (est: 7 min product)"],
        {
          forecastRangeLine:
            "Forecast range: 4-30 agent-time minutes on one recorded-unpaused milestone timeline; likely 10; low confidence because no same-shape measured sample exists",
          planAdminOverhead: "1 min other",
          testingGateLines: ["- [ ] Run typecheck (est: 2 min proof)"],
        },
      ),
    );

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(result.stdout, /~10 min .*forecast range: 4-30 min/u);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Writes a temporary plan with three counted items, checks it, then removes it.
   * A fixed row adds five reserved minutes to the headline. */
  const checkForecast = (
    basis: string,
    range?: string,
    hasFixedRow = false,
    mode = ["--strict"],
  ) => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-finished-"));
    const [total, proof] = hasFixedRow ? [13, 8] : [8, 3];
    const proofRows = ["- [ ] Run typecheck (est: 3 min proof)"];
    if (hasFixedRow) proofRows.push("- [ ] [FIXED] Soak (est: 5 min proof)");
    const body = estimatedMilestoneBody(
      `Effort estimate: ~${total} min agent-time (3 product / ${proof} proof / 2 other)`,
      ["- [ ] Build the thing (est: 3 min product)"],
      {
        forecastBasisLine: basis,
        forecastRangeLine: range,
        planAdminOverhead: "2 min other",
        testingGateLines: proofRows,
      },
    );
    try {
      return runPlansCheck(writeCheckFixture(root, body), ...mode);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  // Covers default mode as well as strict: a basis without its range is rejected in both.
  it("default mode requires the derived range when a forecast basis is supplied", () => {
    const basis =
      "Forecast basis: 3 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: cold-start prior";
    const result = checkForecast(basis, undefined, false, []);
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(
      result.stdout,
      /Forecast basis requires a derived Forecast range/u,
    );
  });

  const sampleBasis =
    "Forecast basis: 1 agent work units; 1-2-6 min/unit low-likely-high; source: sample";
  const sampleRange =
    "Forecast range: 1-6 agent-time minutes on one recorded-unpaused milestone timeline; likely 2";
  const basisNeedsEstimate =
    "error: M01-fixture.md: Forecast basis requires an Effort estimate";
  const rangeNeedsEstimate =
    "error: M01-fixture.md: Forecast range requires an Effort estimate";
  const fixedNeedsBasis =
    "error: M01-fixture.md: fixed proof requires a Forecast basis";
  const fixedRow = "- [ ] [FIXED] Soak (est: 5 min proof)";
  // No case has an Effort estimate line. Only a milestone that also has no basis, range or fixed proof is an older plan that may pass.
  for (const { name, basis, range, proofRow, expected } of [
    { name: "a basis", basis: sampleBasis, expected: [basisNeedsEstimate] },
    {
      name: "a basis and its range",
      basis: sampleBasis,
      range: sampleRange,
      expected: [basisNeedsEstimate],
    },
    { name: "a range", range: sampleRange, expected: [rangeNeedsEstimate] },
    {
      name: "a range and fixed proof",
      range: sampleRange,
      proofRow: fixedRow,
      expected: [fixedNeedsBasis, rangeNeedsEstimate],
    },
    {
      name: "a basis and fixed proof",
      basis: sampleBasis,
      proofRow: fixedRow,
      expected: [basisNeedsEstimate],
    },
    {
      name: "fixed proof and no basis",
      proofRow: fixedRow,
      expected: [fixedNeedsBasis],
    },
    { name: "no forecast fields", expected: [] },
  ])
    it(`handles a missing Effort estimate beside ${name}`, () => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-headline-"));
      const body = estimatedMilestoneBody(
        "",
        ["- [ ] Build the thing (est: 2 min product)"],
        {
          forecastBasisLine: basis,
          forecastRangeLine: range,
          testingGateLines: [proofRow ?? "- [ ] Read the notes"],
        },
      );
      /** Keep the errors about the forecast, because strict mode also reports sections this short fixture leaves out. */
      const forecastErrors = (stdout: string) =>
        stdout
          .split("\n")
          .filter((line) => /^error: .*(?:basis|Effort estimate)/u.test(line));
      try {
        const plan = writeCheckFixture(root, body);
        const standard = runPlansCheck(plan);
        assert.deepEqual(forecastErrors(standard.stdout), expected);
        assert.equal(standard.status, expected.length > 0 ? 1 : 0);
        // Only a plan with no forecast fields may be described as older than the notation.
        assert.equal(
          standard.stdout.includes("this plan predates"),
          expected.length === 0,
        );
        // Strict mode already asks for the estimate, so a basis or range must not add a second error about the same missing line.
        const strict = runPlansCheck(plan, "--strict");
        assert.equal(strict.status, 1, strict.stdout);
        assert.deepEqual(forecastErrors(strict.stdout), [
          ...expected.filter((error) => error === fixedNeedsBasis),
          "error: M01-fixture.md: strict mode requires an Effort estimate with a product/proof/other split",
        ]);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

  // Fixed proof needs a basis, and each milestone here has one. Asking for it again would send the author after a line that is already there.
  for (const { name, estimate, basis, problem } of [
    {
      name: "estimate",
      estimate: "Effort estimate: about a while",
      basis: sampleBasis,
      problem: "effort estimate not parseable",
    },
    {
      name: "basis",
      estimate:
        "Effort estimate: ~7 min agent-time (2 product / 5 proof / 0 other)",
      basis: "Forecast basis: roughly one unit",
      problem: "forecast basis not parseable",
    },
  ])
    it(`does not ask for a second basis when the ${name} is unreadable`, () => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-unreadable-"));
      const body = estimatedMilestoneBody(
        estimate,
        ["- [ ] Build the thing (est: 2 min product)"],
        { forecastBasisLine: basis, testingGateLines: [fixedRow] },
      );
      try {
        const plan = writeCheckFixture(root, body);
        for (const mode of [[], ["--strict"]]) {
          const result = runPlansCheck(plan, ...mode);
          assert.equal(result.status, 1, result.stdout);
          assert.ok(result.stdout.includes(problem), result.stdout);
          assert.ok(!result.stdout.includes(fixedNeedsBasis), result.stdout);
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });

  // Covers a reviewable basis: its count and range must agree with the plan's three counted items.
  it("strict mode accepts a forecast basis that matches the plan and its derived range", () => {
    const result = checkForecast(
      "Forecast basis: 3 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: cold-start prior",
      "Forecast range: 1-30 agent-time minutes on one recorded-unpaused milestone timeline; likely 8; uncalibrated",
    );
    assert.equal(result.status, 0, result.stdout + result.stderr);
  });

  // Covers a stale basis: the message must give the plan's current count beside the declared one.
  it("strict mode rejects a forecast basis that no longer matches plan work units", () => {
    const result = checkForecast(
      "Forecast basis: 4 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: stale cold-start prior",
      "Forecast range: 1-30 agent-time minutes on one recorded-unpaused milestone timeline; likely 8; stale before implementation",
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(
      result.stdout,
      /forecast basis declares 4 agent work units but the plan contains 3/u,
    );
  });

  const countedBasis =
    "Forecast basis: 3 agent work units; 0.40-2.60-10.00 min/unit low-likely-high; source: advised rates";
  const rangeText =
    "agent-time minutes on one recorded-unpaused milestone timeline; likely";
  const finishedBasis = `**${countedBasis.replace(":", ":**")}`;
  /** Give the instruction an author reads above the lines, for a corrected total in minutes. */
  const instructionFor = (totalMinutes: number) =>
    `If every item has a readable (est: ...) entry, replace the forecast lines in this file with the two below. The Effort estimate and item minutes must total ${totalMinutes} min.`;

  const rejectedForecastCases = [
    {
      name: "a missing range",
      basis: countedBasis,
      problem: "Forecast basis requires a derived Forecast range",
      finishedRange: `**Forecast range:** 1-30 ${rangeText} 8`,
    },
    {
      name: "a wrong range",
      basis: countedBasis,
      range: `Forecast range: 2-20 ${rangeText} 8; first estimate`,
      problem:
        "forecast basis derives 1-30 agent-time minutes; likely 8, but Forecast range says 2-20; likely 8",
      finishedRange: `**Forecast range:** 1-30 ${rangeText} 8; first estimate`,
    },
    {
      name: "a wrong item count",
      basis: countedBasis.replace("3 agent", "4 agent"),
      range: `Forecast range: 1-30 ${rangeText} 8; first estimate`,
      problem:
        "forecast basis declares 4 agent work units but the plan contains 3",
      finishedRange: `**Forecast range:** 1-30 ${rangeText} 8; first estimate`,
    },
    {
      name: "a missing range beside fixed proof minutes",
      basis: countedBasis,
      hasFixedRow: true,
      problem: "Forecast basis requires a derived Forecast range",
      finishedRange: `**Forecast range:** 6-35 ${rangeText} 13`,
    },
  ];

  // Covers what an author pastes after each rejection: both lines print once, under the first forecast message.
  for (const testCase of rejectedForecastCases) {
    const { basis, range, problem, finishedRange, hasFixedRow } = testCase;
    it(`prints both finished forecast lines after ${testCase.name}`, () => {
      const result = checkForecast(basis, range, hasFixedRow);
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assertSourceLabelledErrors(result.stdout);
      // Nothing may follow the lines: a second error worked out from the rejected count would call them wrong.
      assert.deepEqual(result.stdout.trimEnd().split("\n").slice(-4), [
        `error: M01-fixture.md: ${problem}`,
        instructionFor(hasFixedRow ? 13 : 8),
        finishedBasis,
        finishedRange,
      ]);
    });
  }

  it("accepts the printed lines when the author pastes them into the rejected plan", () => {
    for (const { name, basis, range, hasFixedRow } of rejectedForecastCases) {
      const rejected = checkForecast(basis, range, hasFixedRow).stdout;
      const pasted = rejected
        .split("\n")
        .filter((line) => line.startsWith("**Forecast "));
      assert.equal(pasted.length, 2, `${name}: ${rejected}`);
      const accepted = checkForecast(pasted[0] ?? "", pasted[1], hasFixedRow);
      assert.equal(accepted.status, 0, `${name}: ${accepted.stdout}`);
    }
  });

  it("prints no finished lines when the forecast is correct or no valid range exists", () => {
    const range = `Forecast range: 1-30 ${rangeText} 8`;
    const reversedRates = countedBasis.replace("0.40-2.60", "2.60-0.40");
    const likelyAboveHigh = countedBasis.replace("10.00", "1.00");
    for (const [name, basis, givenRange, status] of [
      ["correct forecast", countedBasis, range, 0],
      ["low above likely", reversedRates, undefined, 1],
      ["likely above high", likelyAboveHigh, undefined, 1],
    ] as const) {
      const result = checkForecast(basis, givenRange);
      assert.equal(result.status, status, `${name}: ${result.stdout}`);
      assert.doesNotMatch(result.stdout, /\*\*Forecast|replace the/u, name);
    }
  });

  it("works out a second problem from the plan's own item count", () => {
    const stale = countedBasis.replace("3 agent", "4 agent");
    const { stdout } = checkForecast(
      stale,
      `Forecast range: 1-40 ${rangeText} 8`,
    );
    assert.match(
      stdout,
      /derives 1-30 .* likely 8, but Forecast range says 1-40/u,
    );
  });

  // For 25 items, 1.16, 2.30 and 4.40 min/unit give exactly 29, 57.5 and 110 minutes. Binary multiplication misses all three by a hair.
  // The rates just beside them must still round their own way, so a loose tolerance fails here too.
  for (const { name, rates, minutes } of [
    {
      name: "exact whole and half minutes",
      rates: [1.16, 2.3, 4.4],
      minutes: [29, 58, 110],
    },
    {
      name: "minutes a hair outside each boundary",
      rates: [1.1599999999, 2.2999999999, 4.4000000001],
      minutes: [28, 57, 111],
    },
    {
      name: "minutes a hair inside each boundary",
      rates: [1.1600000001, 2.3000000001, 4.3999999999],
      minutes: [29, 58, 110],
    },
  ] as const)
    it(`rounds ${name} as the written rates say`, () => {
      const basis = {
        agentWorkUnits: 25,
        lowMinutesPerUnit: rates[0],
        likelyMinutesPerUnit: rates[1],
        highMinutesPerUnit: rates[2],
        source: "example",
      };
      // Reserved proof minutes join after rounding, so they move every bound by the same amount.
      for (const fixedMinutes of [0, 10]) {
        const range = {
          lowMinutes: minutes[0] + fixedMinutes,
          likelyMinutes: minutes[1] + fixedMinutes,
          highMinutes: minutes[2] + fixedMinutes,
        };
        assert.deepEqual(
          validateForecastBasis(basis, range, 25, fixedMinutes),
          [],
        );
      }
    });

  /** Fixture purpose: 25 counted items totalling 58 minutes, whose exact likely time of 57.5 minutes rounds up to that total.
   * Filesystem side effects: writes one temporary plan per check, then removes it. */
  it("accepts an exact forecast and prints it for an author who was a minute out", () => {
    const basis =
      "Forecast basis: 25 agent work units; 1.16-2.30-4.40 min/unit low-likely-high; source: example";
    const exactRange = `**Forecast range:** 29-110 ${rangeText} 58`;
    /** Writes a temporary plan with the same 58 minutes of work and the given forecast lines, checks it, then removes it. */
    const check = (basisLine: string, rangeLine: string, mode: string[]) => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-rounding-"));
      const body = estimatedMilestoneBody(
        "Effort estimate: ~58 min agent-time (48 product / 10 proof / 0 other)",
        Array.from(
          { length: 24 },
          (_, index) => `- [ ] Build part ${index + 1} (est: 2 min product)`,
        ),
        {
          forecastBasisLine: basisLine,
          forecastRangeLine: rangeLine,
          testingGateLines: ["- [ ] Run the suite (est: 10 min proof)"],
        },
      );
      try {
        return runPlansCheck(writeCheckFixture(root, body), ...mode);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    };
    for (const mode of [[], ["--strict"]]) {
      const accepted = check(basis, exactRange, mode);
      assert.equal(accepted.status, 0, accepted.stdout + accepted.stderr);
      const rejected = check(
        basis,
        `Forecast range: 28-111 ${rangeText} 57`,
        mode,
      );
      assert.equal(rejected.status, 1, rejected.stdout + rejected.stderr);
      const pasted = rejected.stdout
        .split("\n")
        .filter((line) => line.startsWith("**Forecast "));
      assert.equal(pasted[1], exactRange);
      const repaired = check(pasted[0] ?? "", exactRange, mode);
      assert.equal(repaired.status, 0, repaired.stdout + repaired.stderr);
    }
  });

  /** Fixture purpose: two rejected milestones, each with its own source, show that lines never mix and pasted tokens stay hidden.
   * Filesystem side effects: writes one temporary plan, then removes it. */
  it("gives each failing milestone its own redacted lines in default mode", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-finished-"));
    const token = `ghp_${"a1b2".repeat(9)}`;
    /** Build a one-task milestone whose range is wrong and whose basis cites the given source. */
    const body = (source: string) =>
      estimatedMilestoneBody(
        "Effort estimate: ~3 min agent-time",
        ["- [ ] Build the thing (est: 3 min product)"],
        {
          forecastBasisLine: `Forecast basis: 1 agent work units; 1-3-5 min/unit low-likely-high; source: ${source}`,
          forecastRangeLine: `Forecast range: 2-5 ${rangeText} 3; ${token}`,
        },
      );
    try {
      const files = { "M01-a.md": body("first"), "M02-b.md": body(token) };
      const { stdout } = runPlansCheck(writeCheckPlan(root, files));
      assert.match(stdout, /M01-a\.md: .*\n.*\n.*source: first\n.*REDACTED/u);
      assert.match(stdout, /M02-b\.md: .*\n.*\n.*REDACTED.*\n.*REDACTED/u);
      assert.ok(!stdout.includes(token), stdout);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("handles plans with nothing to count, only fixed proof, or control characters", () => {
    const basis = {
      agentWorkUnits: 2,
      lowMinutesPerUnit: 0.4,
      likelyMinutesPerUnit: 1,
      highMinutesPerUnit: 2.125,
      source: "copied \u001b[31mred",
    };
    const range = { lowMinutes: 9, likelyMinutes: 9, highMinutes: 9 };
    const note = { ...range, rationale: "beep\u0007" };
    // An empty plan has no valid range, so the author gets the count problem alone.
    assert.deepEqual(validateForecastBasis(basis, range, 0), [
      "forecast basis declares 2 agent work units but the plan contains 0",
    ]);
    const [problem = ""] = validateForecastBasis(basis, note, 0, 5);
    assert.deepEqual(problem.split("\n").slice(2), [
      "**Forecast basis:** 0 agent work units; 0.40-1.00-2.125 min/unit low-likely-high; source: copied  [31mred",
      `**Forecast range:** 5-5 ${rangeText} 5; beep `,
    ]);
  });

  const forecastRangeFailureCases = [
    {
      name: "likely-disagrees-with-headline",
      rangeLine:
        "Forecast range: 4-30 agent-time minutes on one recorded-unpaused milestone timeline; likely 12; drifted from the headline",
      expected:
        /forecast range likely \(12 min\) must equal the Effort estimate total \(10 min\)/u,
    },
    {
      name: "low-above-likely",
      rangeLine:
        "Forecast range: 14-30 agent-time minutes on one recorded-unpaused milestone timeline; likely 10; inverted lower bound",
      expected: /forecast range must satisfy low <= likely <= high/u,
    },
    {
      name: "likely-above-high",
      rangeLine:
        "Forecast range: 4-8 agent-time minutes on one recorded-unpaused milestone timeline; likely 10; inverted upper bound",
      expected: /forecast range must satisfy low <= likely <= high/u,
    },
    {
      name: "missing-one-timeline-units",
      rangeLine: "Forecast range: 4-30 minutes; likely 10",
      expected: /forecast range not parseable/u,
    },
  ];

  // Covers each bad forecast band separately so TAP names the exact one.
  for (const testCase of forecastRangeFailureCases) {
    // Covers one malformed band an author could type: writes that plan fixture and expects a rejection.
    it(`strict mode rejects ${testCase.name} forecast ranges`, () => {
      const temporaryRoot = mkdtempSync(
        join(tmpdir(), `goat-flow-plan-range-${testCase.name}-`),
      );
      const planPath = writeCheckFixture(
        temporaryRoot,
        estimatedMilestoneBody(
          "Effort estimate: ~10 min agent-time (7 product / 2 proof / 1 other)",
          ["- [ ] Build the thing (est: 7 min product)"],
          {
            forecastRangeLine: testCase.rangeLine,
            planAdminOverhead: "1 min other",
            testingGateLines: ["- [ ] Run typecheck (est: 2 min proof)"],
          },
        ),
      );

      try {
        const result = runPlansCheck(planPath, "--strict");
        assert.equal(result.status, 1, result.stdout + result.stderr);
        assertSourceLabelledErrors(result.stdout);
        assert.match(result.stdout, testCase.expected);
      } finally {
        rmSync(temporaryRoot, { recursive: true, force: true });
      }
    });
  }

  // Covers thin calibration data: writes fewer than three samples and expects uncalibrated, not a guess.
  it("reports uncalibrated below three eligible measured samples", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-calib-"));
    const planPath = writeCheckPlan(temporaryRoot, {
      "M01-sample.md": eligibleSampleBody(300),
    });

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /calibration: uncalibrated - 1 of 3 eligible measured samples/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Covers the three Actual shapes that must stay out of calibration: writes each and expects all excluded.
  it("excludes prose-measured, retrospective, and empty legacy Actuals from calibration", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-legacy-"));
    // Build a milestone in the older receipt shape, so the forecast is proven to still read plans written before the current format.
    const legacyBody = (
      milestoneId: string,
      actualLine: string | undefined,
      status: string,
    ) =>
      estimatedMilestoneBody(
        "Effort estimate: ~10 min agent-time (7 product / 2 proof / 1 other)",
        [
          `- [${status === "not-started" ? " " : "x"}] Build the thing (est: 7 min product)`,
        ],
        {
          title: `${milestoneId}: Legacy milestone`,
          status,
          actualLine,
          planAdminOverhead: "1 min other",
          testingGateLines: [
            `- [${status === "not-started" ? " " : "x"}] Run typecheck (est: 2 min proof)`,
          ],
        },
      );
    const planPath = writeCheckPlan(temporaryRoot, {
      // Prose claiming measurement never overrides the untagged legacy grammar.
      "M01-prose.md": legacyBody(
        "M01",
        "Actual: ~4 min agent-time (1 product / 1 proof / 2 other) - measured 256 active seconds from prospective UTC/epoch segments; excludes human waits",
        "complete",
      ),
      "M02-guess.md": legacyBody(
        "M02",
        "Actual: ~15 min agent-time (5 product / 10 proof / 0 other) - rough retrospective guess; timing was not instrumented, so treat this figure as low-confidence",
        "complete",
      ),
      // The unfinished milestone joins both finished ones, so the plan has one ending.
      "M03-empty.md": legacyBody("M03", "Actual: _", "not-started").replace(
        "Depends on: none",
        "Depends on: M01, M02",
      ),
    });

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /calibration: uncalibrated - 0 of 3 eligible measured samples/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Covers milestones awaiting human sign-off: writes one and expects it excluded until ratified.
  it("excludes human-verification-pending milestones from calibration", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-gate-"));
    const planPath = writeCheckPlan(temporaryRoot, {
      "M01-approved.md": eligibleSampleBody(300),
      // The pending milestone follows the approved one, so the plan has one ending.
      "M02-pending.md": eligibleSampleBody(
        600,
        "M02",
        "human-verification-pending",
      ).replace("Depends on: none", "Depends on: M01"),
    });

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /calibration: uncalibrated - 1 of 3 eligible measured samples/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Covers the calibration maths: writes three eligible samples and expects a median plus observed bounds.
  it("reports a calibration median and observed bounds from three eligible samples", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-median-"));
    const planPath = writeCheckPlan(temporaryRoot, {
      "M01-fast.md": eligibleSampleBody(300),
      "M02-even.md": eligibleSampleBody(600, "M02"),
      "M03-slow.md": eligibleSampleBody(1200, "M03"),
    });

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /calibration: 3 eligible measured samples - median 1\.00x, observed 0\.50x-2\.00x/u,
      );
      assert.match(
        result.stdout,
        /calibration sample: M01-fast\.md 0\.50x \(300s measured \/ 10 min estimated\)/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Writes three samples measuring 3.33 min/unit and a milestone forecast at 2.5; the new rate is reported without demanding a reforecast.
  it("reports minutes per unit without requesting revisions when rates change", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-units-"));
    const futureMilestone = estimatedMilestoneBody(
      "Effort estimate: ~10 min agent-time (4 product / 2 proof / 4 other)",
      [
        "- [ ] Build the first part (est: 2 min product)",
        "- [ ] Build the second part (est: 2 min product)",
      ],
      {
        title: "M04: Future milestone",
        dependsOn: "M01, M02, M03",
        forecastBasisLine:
          "Forecast basis: 4 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: cold-start prior",
        forecastRangeLine:
          "Forecast range: 2-40 agent-time minutes on one recorded-unpaused milestone timeline; likely 10; uncalibrated",
        planAdminOverhead: "4 min other",
        testingGateLines: ["- [ ] Prove the result (est: 2 min proof)"],
      },
    );
    const planPath = writeCheckPlan(temporaryRoot, {
      "M01-fast.md": eligibleWorkUnitSampleBody(300),
      "M02-even.md": eligibleWorkUnitSampleBody(600, "M02"),
      "M03-slow.md": eligibleWorkUnitSampleBody(1200, "M03"),
      "M04-future.md": futureMilestone,
    });

    try {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /work-unit calibration: 3 eligible measured samples - median 3\.33 min\/unit, p10-p90 2\.00-6\.00 min\/unit/u,
      );
      assert.doesNotMatch(result.stdout, /reforecast required:/u);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Covers an Actual whose split misses its own total: writes it and expects strict mode to reject it.
  it("strict mode rejects an Actual split that does not sum to its total", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-check-"));
    const planPath = writeCheckFixture(
      temporaryRoot,
      estimatedMilestoneBody(
        "Effort estimate: ~10 min agent-time (7 product / 2 proof / 1 other)",
        ["- [x] Build the thing (est: 7 min product)"],
        {
          status: "complete",
          actualLine:
            "Actual: ~13 min agent-time (8 product / 3 proof / 1 other)",
          planAdminOverhead: "1 min other",
          testingGateLines: ["- [x] Run typecheck (est: 2 min proof)"],
        },
      ),
    );

    try {
      const result = runPlansCheck(planPath, "--strict");

      assert.equal(result.status, 1);
      assert.match(
        result.stdout,
        /Actual split .* sums to 12 min but Actual says 13 min/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("strict mode rejects an estimate-less milestone while default mode preserves legacy plans", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-check-"));
    const planPath = writeCheckFixture(
      temporaryRoot,
      ["# M01: Legacy milestone", "Status: not-started", ""].join("\n"),
    );

    try {
      const strictResult = runPlansCheck(planPath, "--strict");
      const defaultResult = runPlansCheck(planPath);

      assert.equal(strictResult.status, 1);
      assert.match(
        strictResult.stdout,
        /strict mode requires an Effort estimate/u,
      );
      assert.equal(defaultResult.status, 0, defaultResult.stderr);
      assert.match(defaultResult.stdout, /no effort estimates found/u);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects --strict outside plans check", () => {
    const result = runPlansCommand("export", ".", "--strict");

    assert.equal(result.status, 2);
    assert.match(result.stderr, /--strict is only valid for plans check/u);
  });

  // Covers write-oriented flags on a read-only report: writes a plan fixture and expects a usage error.
  it("rejects --force and --output as usage errors", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-check-"));
    const planPath = writeCheckFixture(
      temporaryRoot,
      ["# M01: Any milestone", ""].join("\n"),
    );

    try {
      const forced = runPlansCheck(planPath, "--force");
      assert.equal(forced.status, 2);
      assert.match(forced.stderr, /--force is only valid/u);

      const redirected = runPlansCheck(planPath, "--output", "report.txt");
      assert.equal(redirected.status, 2);
      assert.match(redirected.stderr, /does not support --output/u);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("requires exactly one plan path", () => {
    // The real process proves a usage error prints to stderr and exits 2.
    const result = runPlansCheckCli();

    assert.equal(result.status, 2);
    assert.match(result.stderr, /plans check requires one <plan-path>/u);
  });
});
