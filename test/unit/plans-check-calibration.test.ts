/**
 * Checks which completed plans qualify for calibration and how their history informs the forecast bands.
 * Interpolation tests cover the endpoints and positions between samples directly.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  interpolatedQuantile,
  renderCalibrationSummary,
} from "../../src/cli/plans-check-summary.js";
import { parseMilestoneMarkdown } from "../../src/cli/plans-export.js";
import {
  runPlansCheck,
  writeCheckPlan,
  canonicalMilestoneBody,
  eligibleSampleBody,
  eligibleWorkUnitSampleBody,
  receiptStamp,
} from "./plans-check.helpers.js";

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
      // By default these empty lines are left out, so only `--verbose` shows them.
      name: "reports unavailable diagnostics when no milestone is scoreable",
      flags: ["--verbose"],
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
        const result = runPlansCheck(
          plan,
          "--strict",
          ...(testCase.flags ?? []),
        );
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

describe("plans check: verbose detail", () => {
  const emptySummaries = [
    "calibration:",
    "band coverage:",
    "plan total:",
    "work-unit calibration:",
    "forecast rule:",
    "rule coverage:",
  ];
  const sampleRows = [
    "calibration sample:",
    "work-unit sample:",
    "rule sample:",
    "rule skip:",
  ];
  const cases = [
    {
      name: "leaves the empty statistics out of an unstarted plan",
      files: {
        "M01-next.md": canonicalMilestoneBody({ title: "M01: Next" }),
      },
      verboseOnly: emptySummaries,
      kept: /^plan: \d+ min estimated/mu,
    },
    {
      name: "leaves them out when only abandoned work recorded time",
      files: {
        "M01-dropped.md": eligibleSampleBody(300, "M01", "abandoned"),
      },
      verboseOnly: emptySummaries,
      kept: /^M01-dropped\.md: .*5m recorded .*abandoned - excluded from the plan total/mu,
    },
    {
      name: "leaves them out of a plan written without estimates",
      files: {
        "M01-old.md": canonicalMilestoneBody({ title: "M01: Old" })
          .replace(/^(?:Effort estimate|Plan\/admin overhead):.*\n/gmu, "")
          .replace(/ \(est: [^)]*\)/gu, ""),
      },
      verboseOnly: emptySummaries,
      kept: /^no effort estimates found/mu,
    },
    {
      name: "hides the samples of two finished milestones, too few for a rate",
      files: {
        "M01-done.md": eligibleWorkUnitSampleBody(300, "M01"),
        "M02-done.md": eligibleWorkUnitSampleBody(360, "M02"),
      },
      verboseOnly: ["calibration sample:", "work-unit sample:", "rule skip:"],
      kept: /^work-unit calibration: uncalibrated - 2 of 3/mu,
    },
    {
      // Only the ninth completion has the eight earlier samples a `rule sample:` row needs.
      name: "keeps every summary of finished work and hides its sample rows",
      files: Object.fromEntries(
        Array.from({ length: 9 }, (_, index) => [
          `M0${index + 1}-done.md`,
          eligibleWorkUnitSampleBody(300 + index * 60, `M0${index + 1}`),
        ]),
      ),
      verboseOnly: sampleRows,
      kept: /^work-unit calibration: 9 eligible measured samples/mu,
    },
  ];

  // Both modes read the same temporary plan, so apart from the named rows the author must see identical reports.
  for (const testCase of cases) {
    it(testCase.name, () => {
      const root = mkdtempSync(join(tmpdir(), "goat-flow-verbose-"));
      try {
        const plan = writeCheckPlan(root, testCase.files);
        const standard = runPlansCheck(plan);
        const verbose = runPlansCheck(plan, "--verbose");
        assert.equal(standard.status, verbose.status);
        const verboseLines = verbose.stdout.split("\n");
        /** Match a report line against the labels only `--verbose` prints; returns true for such a line. */
        const isDetail = (line: string) =>
          testCase.verboseOnly.some((label) => line.startsWith(label));
        for (const label of testCase.verboseOnly) {
          assert.ok(
            verboseLines.some((line) => line.startsWith(label)),
            `${label} missing from --verbose\n${verbose.stdout}`,
          );
        }
        assert.deepEqual(
          standard.stdout.split("\n"),
          verboseLines.filter((line) => !isDetail(line)),
        );
        assert.ok(
          !sampleRows.some((label) => standard.stdout.includes(`\n${label}`)),
          standard.stdout,
        );
        assert.match(standard.stdout, testCase.kept);
        assert.match(standard.stdout, /^advised rates: /mu);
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
