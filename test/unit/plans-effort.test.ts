/**
 * Checks how `plans check` and `plans export` interpret the effort notation a plan author writes.
 *
 * The cases cover task estimates, Actuals, category totals, and milestones written before effort tracking.
 * Export cases also verify that previews preserve the saved plan and redact sensitive text.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  eligibleWorkUnitSampleBody,
  runPlansCheck,
  writeCheckPlan,
} from "./plans-check.helpers.js";
import { parseMilestoneMarkdown } from "../../src/cli/plans-export.js";
import {
  completeMilestoneBody,
  writePlanFixture,
  runPlansExport,
} from "./plans-export.helpers.js";

import {
  parseEffortLineValue,
  readPlanAdminEstimate,
  readTaskEstimate,
  renderActualLine,
  renderEffortLine,
  renderForecastBasisLine,
  sumTaskEstimates,
} from "../../src/cli/plans-effort.js";

describe("plans export: retired forecast metadata", () => {
  // The fixture writes a retired record above a real task and reads both previews to verify redaction and preservation of the saved plan.
  it("ignores old declarations and records while preserving the plan in both previews", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-retired-forecast-"));
    const pastedToken = ["ghp", "q".repeat(36)].join("_");
    const body = completeMilestoneBody().replace(
      "- [ ] Export the body.",
      `- [ ] Export the body with ${pastedToken}.`,
    );
    const oldMetadata = [
      "Forecast method: contextual-v1 <!--",
      "## Tasks",
      "- [ ] Hidden task.",
      "-->",
      "## Forecast records",
      "",
      "```json",
      '{"schemaVersion":99,"note":"old record payload"}',
      "```",
    ].join("\n");
    const archived = body.replace("## Tasks", `${oldMetadata}\n\n## Tasks`);
    try {
      const path = join(root, "M01-legacy.md");
      writePlanFixture(root, archived, "M01-legacy.md");
      // Both portable previews must redact the pasted token while leaving the original milestone intact.
      for (const format of ["json", "markdown"]) {
        const preview = runPlansExport(root, "--format", format);
        assert.equal(preview.status, 0, preview.stderr);
        assert.doesNotMatch(
          preview.stdout,
          /forecastContext|contextual-v1|old record payload/u,
        );
        assert.match(
          preview.stdout,
          /Export the body with \[REDACTED:token\]\./u,
        );
        assert.ok(!preview.stdout.includes(pastedToken));
      }
      const record = parseMilestoneMarkdown(
        readFileSync(path, "utf8"),
        "M01-legacy.md",
      );
      assert.deepEqual(
        record.tasks,
        parseMilestoneMarkdown(body, "M01-legacy.md").tasks,
      );
      assert.deepEqual(record.warnings, []);
      assert.equal(readFileSync(path, "utf8"), archived);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("plans effort notation", () => {
  /** Proves a standard headline gives users the same total and category split they authored. No filesystem or process state changes. */
  it("parses a bare effort value with split and no Actual", () => {
    const warnings: string[] = [];
    const effort = parseEffortLineValue(
      "~25 min agent-time (18 product / 5 proof / 2 other)",
      warnings,
    );

    assert.deepEqual(effort, {
      totalMinutes: 25,
      split: { product: 18, proof: 5, other: 2 },
    });
    // An empty warning list means `plans check` has nothing to report about this headline.
    assert.deepEqual(warnings, []);
  });

  /** Proves users can inspect and re-render the countable basis behind a forecast. No filesystem or process state changes. */
  it("parses and renders the countable basis behind a forecast", () => {
    const warnings: string[] = [];
    // Arguments: the headline, an empty Actual (none recorded), the `Forecast range:` text, then the `Forecast basis:` text.
    const effort = parseEffortLineValue(
      "~30 min agent-time (20 product / 8 proof / 2 other)",
      warnings,
      "",
      "6-120 agent-time minutes on one recorded-unpaused milestone timeline; likely 30; uncalibrated",
      "12 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: cold-start prior",
    );

    assert.deepEqual(effort?.forecastBasis, {
      agentWorkUnits: 12,
      lowMinutesPerUnit: 0.5,
      likelyMinutesPerUnit: 2.5,
      highMinutesPerUnit: 10,
      source: "cold-start prior",
    });
    // A lost basis renders as empty text and fails here; a parsed one must reproduce the bold line the author writes.
    assert.equal(
      effort?.forecastBasis
        ? renderForecastBasisLine(effort.forecastBasis)
        : "",
      "**Forecast basis:** 12 agent work units; 0.5-2.5-10 min/unit low-likely-high; source: cold-start prior",
    );
    // No warnings: both the range and the basis were readable.
    assert.deepEqual(warnings, []);
  });

  /** Proves an unreadable basis tells the author both the accepted grammar and received text. No filesystem or process state changes. */
  it("warns when a supplied forecast basis cannot be counted", () => {
    const warnings: string[] = [];

    // Example: the author describes the basis in prose; the Actual and range arguments are empty, so only the basis is judged.
    parseEffortLineValue(
      "~30 min agent-time (20 product / 8 proof / 2 other)",
      warnings,
      "",
      "",
      "roughly twelve tasks at a few minutes each",
    );

    assert.deepEqual(warnings, [
      'forecast basis not parseable; expected "<units> agent work units; <low>-<likely>-<high> min/unit low-likely-high; source: <source>"; received "roughly twelve tasks at a few minutes each"',
    ]);
  });

  /** Proves an inline Actual remains available for planned-versus-recorded comparison. No filesystem or process state changes. */
  it("parses a structured Actual tail with an optional reason", () => {
    const warnings: string[] = [];
    // Example: the author appends `| **Actual:** ...` to the headline once the milestone is done.
    const effort = parseEffortLineValue(
      "~44 min agent-time (34 product / 7 proof / 3 other) | **Actual:** ~51 min agent-time (39 product / 9 proof / 3 other) - one extra proof cycle",
      warnings,
    );

    // An Actual with no state prefix reads as retrospective, and the text after ` - ` becomes its reason.
    assert.deepEqual(effort?.actual, {
      state: "retrospective",
      totalMinutes: 51,
      split: { product: 39, proof: 9, other: 3 },
      reason: "one extra proof cycle",
    });
    // No warnings: the inline `| **Actual:**` tail parses as cleanly as a separate field.
    assert.deepEqual(warnings, []);
  });

  /** Proves a separately authored Actual has the same user-visible structure as an inline one. No filesystem or process state changes. */
  it("parses a separate structured Actual field", () => {
    const warnings: string[] = [];
    // The third argument is the separate `Actual:` field; this headline carries no inline Actual.
    const effort = parseEffortLineValue(
      "~25 min agent-time (18 product / 5 proof / 2 other)",
      warnings,
      "~35 min agent-time (22 product / 10 proof / 3 other) - rotation needed another check",
    );

    assert.deepEqual(effort?.actual, {
      state: "retrospective",
      totalMinutes: 35,
      split: { product: 22, proof: 10, other: 3 },
      reason: "rotation needed another check",
    });
    // No warnings: the separate field is as readable as the inline form.
    assert.deepEqual(warnings, []);
  });

  /** Proves each supported Actual state preserves the evidence level the author selected. No filesystem or process state changes. */
  it("parses explicit measured, retrospective, unavailable, and incomplete states", () => {
    const warnings: string[] = [];

    // Measured and retrospective Actuals carry minutes and a split; unavailable and incomplete carry only the author's reason.
    assert.deepEqual(
      parseEffortLineValue(
        "~3 min agent-time (1 product / 1 proof / 1 other)",
        warnings,
        "measured: ~2 min agent-time (1 product / 1 proof / 0 other) - receipt 120 recorded-unpaused seconds",
      )?.actual,
      {
        state: "measured",
        totalMinutes: 2,
        split: { product: 1, proof: 1, other: 0 },
        reason: "receipt 120 recorded-unpaused seconds",
      },
    );
    assert.deepEqual(
      parseEffortLineValue(
        "~3 min agent-time (1 product / 1 proof / 1 other)",
        warnings,
        "retrospective: ~4 min agent-time (2 product / 1 proof / 1 other) - timing was not instrumented",
      )?.actual,
      {
        state: "retrospective",
        totalMinutes: 4,
        split: { product: 2, proof: 1, other: 1 },
        reason: "timing was not instrumented",
      },
    );
    assert.deepEqual(
      parseEffortLineValue(
        "~3 min agent-time (1 product / 1 proof / 1 other)",
        warnings,
        "unavailable: timing was never started",
      )?.actual,
      {
        state: "unavailable",
        reason: "timing was never started",
      },
    );
    assert.deepEqual(
      parseEffortLineValue(
        "~3 min agent-time (1 product / 1 proof / 1 other)",
        warnings,
        "incomplete: receipt contains a discarded open span",
      )?.actual,
      {
        state: "incomplete",
        reason: "receipt contains a discarded open span",
      },
    );
    // The shared warning list stays empty across all four states.
    assert.deepEqual(warnings, []);
  });

  /** Proves legacy empty effort stays silent while visible drift gives the author a warning. No filesystem or process state changes. */
  it("treats an empty value as legacy silence and drifted text as a warning", () => {
    const warnings: string[] = [];

    // An empty `Effort estimate:` value is an older milestone: no effort (undefined) and no warning.
    assert.equal(parseEffortLineValue("", warnings), undefined);
    assert.deepEqual(warnings, []);

    // Example: the author writes `about a day`; the effort is dropped and one fixed warning is reported.
    assert.equal(parseEffortLineValue("about a day", warnings), undefined);
    assert.deepEqual(warnings, ["effort estimate not parseable"]);
  });

  /** Proves extra text cannot make a partial estimate look valid to the user. No filesystem or process state changes. */
  it("rejects trailing estimate text instead of accepting a valid prefix", () => {
    const warnings: string[] = [];

    // The whole value is rejected (undefined), so no partial total reaches the check or export.
    assert.equal(
      parseEffortLineValue(
        "~25 min agent-time (18 product / 5 proof / 2 other) surprise",
        warnings,
      ),
      undefined,
    );
    assert.deepEqual(warnings, ["effort estimate not parseable"]);
  });

  /** Proves unsafe minute values cannot become misleading plan totals or checklist estimates. No filesystem or process state changes. */
  it("rejects precision-losing minute values in every effort shape", () => {
    // 2^53, one past Number.MAX_SAFE_INTEGER: minute values this large can no longer be added or compared exactly.
    const unsafe = "9007199254740992";
    // One warning list per shape shows which parser reported each rejection.
    const effortWarnings: string[] = [];
    const splitWarnings: string[] = [];
    const actualWarnings: string[] = [];
    const taskWarnings: string[] = [];
    const adminWarnings: string[] = [];

    // Every shape drops the value: headline and split return no effort (undefined), the Actual is unset, task and admin estimates are empty.
    assert.equal(
      parseEffortLineValue(`~${unsafe} min agent-time`, effortWarnings),
      undefined,
    );
    assert.equal(
      parseEffortLineValue(
        `~10 min agent-time (${unsafe} product / 0 proof / 0 other)`,
        splitWarnings,
      ),
      undefined,
    );
    assert.equal(
      parseEffortLineValue(
        "~10 min agent-time (7 product / 2 proof / 1 other)",
        actualWarnings,
        `~${unsafe} min agent-time`,
      )?.actual,
      undefined,
    );
    assert.deepEqual(
      readTaskEstimate(
        `Unsafe task (est: ${unsafe} min product)`,
        0,
        taskWarnings,
      ),
      {},
    );
    assert.deepEqual(
      readPlanAdminEstimate(`${unsafe} min other`, adminWarnings),
      {},
    );
    // Each parser reports exactly one warning; task and admin warnings quote what the author typed.
    assert.deepEqual(effortWarnings, ["effort estimate not parseable"]);
    assert.deepEqual(splitWarnings, ["effort estimate not parseable"]);
    assert.deepEqual(actualWarnings, ["actual effort not parseable"]);
    assert.deepEqual(taskWarnings, [
      'task 1: estimate not parseable; expected "(est: <minutes> min <product|proof|other>)"; received "(est: 9007199254740992 min product)"',
    ]);
    assert.deepEqual(adminWarnings, [
      'plan/admin overhead estimate not parseable; expected "<minutes> min other"; received "9007199254740992 min other"',
    ]);
  });

  /** Proves vague Actual prose cannot be presented to users as machine-readable evidence. No filesystem or process state changes. */
  it("warns when a supplied Actual is not machine-readable", () => {
    const warnings: string[] = [];
    // Example: the author records `about half an hour` as the Actual.
    const effort = parseEffortLineValue(
      "~10 min agent-time (7 product / 2 proof / 1 other)",
      warnings,
      "about half an hour",
    );

    // The Actual stays unset (undefined) and one fixed warning is reported instead.
    assert.equal(effort?.actual, undefined);
    assert.deepEqual(warnings, ["actual effort not parseable"]);
  });

  /** Proves valid task estimates parse while drifted entries show authors the exact repair shape. No filesystem or process state changes. */
  it("parses well-formed task est entries and warns on drifted ones", () => {
    const warnings: string[] = [];

    // The second argument is the zero-based task index; warnings number tasks from 1, as the author counts them.
    assert.deepEqual(
      readTaskEstimate("Build the parser (est: 8 min product)", 0, warnings),
      { estimateMinutes: 8, estimateCategory: "product" },
    );
    // A task with no `(est: ...)` entry is legacy: an empty result and no warning.
    assert.deepEqual(
      readTaskEstimate("Plain task without entry", 1, warnings),
      {},
    );
    // Example: `(est: soon)` or a `docs` category is drifted notation, so the result is empty and the warning shows the expected shape.
    assert.deepEqual(
      readTaskEstimate("Vague task (est: soon)", 2, warnings),
      {},
    );
    assert.deepEqual(
      readTaskEstimate("Foreign category (est: 5 min docs)", 3, warnings),
      {},
    );
    assert.deepEqual(warnings, [
      'task 3: estimate not parseable; expected "(est: <minutes> min <product|proof|other>)"; received "(est: soon)"',
      'task 4: estimate not parseable; expected "(est: <minutes> min <product|proof|other>)"; received "(est: 5 min docs)"',
    ]);
  });

  /** Proves plan overhead accepts only the category users see as administrative work. No filesystem or process state changes. */
  it("parses plan/admin overhead only as other work", () => {
    const warnings: string[] = [];

    assert.deepEqual(readPlanAdminEstimate("2 min other", warnings), {
      estimateMinutes: 2,
      estimateCategory: "other",
    });
    // An empty `Plan/admin overhead:` value means none was recorded: an empty result and no warning.
    assert.deepEqual(readPlanAdminEstimate("", warnings), {});
    // Overhead filed as proof is rejected with a warning; only `other` counts as admin work.
    assert.deepEqual(readPlanAdminEstimate("2 min proof", warnings), {});
    assert.deepEqual(warnings, [
      'plan/admin overhead estimate not parseable; expected "<minutes> min other"; received "2 min proof"',
    ]);
  });

  /** Proves category totals reflect only tasks with estimates and stay absent for an unestimated list. No filesystem or process state changes. */
  it("sums estimates by category and stays absent without any", () => {
    // No task carries an estimate, so there is no total to show (undefined, not a row of zeros).
    assert.equal(sumTaskEstimates([{}, {}]), undefined);
    // Two product tasks add up to 12 minutes; a category with no tasks reports 0.
    assert.deepEqual(
      sumTaskEstimates([
        { estimateMinutes: 8, estimateCategory: "product" },
        { estimateMinutes: 4, estimateCategory: "product" },
        { estimateMinutes: 5, estimateCategory: "proof" },
      ]),
      { product: 12, proof: 5, other: 0 },
    );
  });

  /** Proves rendered effort and Actual lines match the notation authors copy into milestones. No filesystem or process state changes. */
  it("renders effort back into the notation authors write", () => {
    // The headline line leaves the Actual out; the Actual renders on its own `**Actual:**` line.
    assert.equal(
      renderEffortLine({
        totalMinutes: 25,
        split: { product: 18, proof: 5, other: 2 },
        actual: {
          state: "retrospective",
          totalMinutes: 35,
          split: { product: 22, proof: 10, other: 3 },
          reason: "one extra proof cycle",
        },
      }),
      "**Effort estimate:** ~25 min agent-time (18 product / 5 proof / 2 other)",
    );
    assert.equal(
      renderActualLine({
        state: "retrospective",
        totalMinutes: 35,
        split: { product: 22, proof: 10, other: 3 },
        reason: "one extra proof cycle",
      }),
      "**Actual:** retrospective: ~35 min agent-time (22 product / 10 proof / 3 other) - one extra proof cycle",
    );
    // An unavailable Actual renders only its reason, with no minutes.
    assert.equal(
      renderActualLine({
        state: "unavailable",
        reason: "timing was never started",
      }),
      "**Actual:** unavailable: timing was never started",
    );
  });
});

describe("fixed-duration proof", () => {
  // The fixture writes matching plans with and without a fixed platform check to isolate its effect on forecasts, calibration and export.
  it("adds a 20-minute foreground proof once, preserving whole-work comparisons and export fields", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-fixed-proof-"));
    try {
      const plans = join(root, ".goat-flow", "plans");
      const original = eligibleWorkUnitSampleBody(600);
      const marked = original
        .replace(
          "~9 min agent-time (3 product / 3 proof",
          "~29 min agent-time (3 product / 23 proof",
        )
        .replace("1-30 agent-time", "21-50 agent-time")
        .replace("likely 9;", "likely 29;")
        .replace(
          "## Exit criteria",
          "## Mid-implementation proof\n\n- [x] [FIXED] Run the platform matrix (est: 20 min proof)\n\n## Exit criteria",
        );
      const controlPath = writeCheckPlan(join(plans, "control"), {
        "M01-example.md": original,
      });
      const markedPath = writeCheckPlan(join(plans, "marked"), {
        "M01-example.md": marked,
      });
      const control = runPlansCheck(controlPath, "--strict");
      const result = runPlansCheck(markedPath, "--strict");
      assert.equal(control.status, 0, control.stdout);
      assert.equal(result.status, 0, result.stdout);
      const withoutBasis = marked
        .split("\n")
        .filter((line) => !line.startsWith("Forecast basis:"))
        .join("\n");
      const noBasis = writeCheckPlan(join(root, "no-basis"), {
        "M01-example.md": withoutBasis.replace(
          "21-50 agent-time",
          "1-50 agent-time",
        ),
      });
      // A fixed check needs a forecast basis in both ordinary and strict validation.
      for (const flags of [[], ["--strict"]]) {
        const invalid = runPlansCheck(noBasis, ...flags);
        assert.equal(invalid.status, 1, invalid.stdout);
        assert.match(invalid.stdout, /fixed proof requires a Forecast basis/iu);
      }
      assert.match(result.stdout, /plan total: 10.00\/29/u);
      assert.match(result.stdout, /fixed proof/iu);
      assert.match(
        result.stdout,
        /0 of 3 eligible measured samples with countable bases/u,
      );
      assert.match(result.stdout, /1 of 3 required eligible project samples/u);
      const record = parseMilestoneMarkdown(marked, "M01-example.md");
      assert.deepEqual(
        record.effort?.forecastBasis,
        parseMilestoneMarkdown(original, "M01-example.md").effort
          ?.forecastBasis,
      );
      assert.deepEqual(record.midProofItems[0], {
        isChecked: true,
        text: "[FIXED] Run the platform matrix (est: 20 min proof)",
        estimateMinutes: 20,
        estimateCategory: "proof",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes a milestone whose only cost is a fixed check. Removing the marker leaves no work to justify its declared basis.
  it("accepts a fixed-only basis and rejects an unmarked zero-unit basis", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-all-fixed-"));
    try {
      const body = eligibleWorkUnitSampleBody(60)
        .replace(
          "~9 min agent-time (3 product / 3 proof / 3 other)",
          "~3 min agent-time (0 product / 3 proof / 0 other)",
        )
        .replace("est: 3 min product", "est: 0 min product")
        .replace("overhead: 3 min", "overhead: 0 min")
        .replace("3 agent work units", "0 agent work units")
        .replace("1-30 agent-time", "3-3 agent-time")
        .replace("likely 9;", "likely 3;")
        .replace("[x] Run typecheck", "[x] [FIXED] Run typecheck");
      const path = writeCheckPlan(root, { "M01-example.md": body });
      const result = runPlansCheck(path, "--strict");
      assert.equal(result.status, 0, result.stdout);
      assert.ok(
        parseMilestoneMarkdown(
          body.replace("[FIXED] ", ""),
          "M01-example.md",
        ).warnings.some((w) => w.startsWith("forecast basis not parseable")),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects marker misuse at its checklist section", () => {
    // [FIXED] is valid only on testing gate or mid-proof items, without [HUMAN], and with a positive proof estimate.
    // Each entry below breaks one of those rules, so each must produce a fixed proof warning.
    for (const [text, section] of [
      ["[FIXED] Gather evidence (est: 3 min proof)", "task"],
      ["[FIXED] Gather evidence (est: 3 min proof)", "exit criteria item"],
      ["[HUMAN] [FIXED] Verify (est: 3 min proof)", "testing gate item"],
      ["[FIXED] [HUMAN] Verify (est: 3 min proof)", "mid-proof item"],
      ["[FIXED] Verify (est: 0 min proof)", "testing gate item"],
      ["[FIXED] Verify (est: 3 min product)", "testing gate item"],
      ["[FIXED] Verify", "testing gate item"],
    ]) {
      const warnings: string[] = [];
      readTaskEstimate(text, 0, warnings, section);
      assert.match(warnings.join("\n"), /fixed proof/iu, text);
    }
  });
});
