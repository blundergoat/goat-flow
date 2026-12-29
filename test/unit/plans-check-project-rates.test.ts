/**
 * Check the project history behind the rates an author sees in `plans check`.
 *
 * The cases create real milestone receipts across plans and archives.
 * They verify which receipts can influence the next forecast and how much measured history the report can claim.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectRatePoolAt } from "../../src/cli/plans-check.js";
import {
  eligibleSampleBody,
  eligibleWorkUnitSampleBody,
  estimatedMilestoneBody,
  runPlansCheck,
  writeCheckPlan,
} from "./plans-check.helpers.js";

describe("plans check: project rate advice", () => {
  /** The fixture writes four milestones to check which receipts count toward budget accuracy and which still appear in the coverage total. */
  it("compares recorded time with the issued budget and scores only reconciled totals", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-issued-budget-"));
    try {
      const plan = writeCheckPlan(root, {
        "M01-fast.md": eligibleSampleBody(300),
        "M02-over.md": eligibleSampleBody(601, "M02"),
        "M03-partial.md": eligibleSampleBody(650, "M03").replace(
          /^Actual:.*$/mu,
          "Actual: unavailable: initial intake was untimed",
        ),
        "M04-invalid.md": eligibleSampleBody(900, "M04").replace(
          "receipt 900 recorded-unpaused seconds",
          "receipt 1 recorded-unpaused seconds",
        ),
      });
      const { stdout } = runPlansCheck(plan);
      assert.match(
        stdout,
        /M03-partial\.md:.*10m 50s recorded \/ 10m estimated.*actual: unavailable - initial intake was untimed/u,
      );
      assert.match(
        stdout,
        /budget accuracy: 2 measured of 4 completed with estimates; median absolute miss 2\.51 min; 1 over budget/u,
      );
      assert.match(
        stdout,
        /^calibration: uncalibrated - 2 of 3 eligible measured samples$/mu,
      );
      assert.match(
        stdout,
        /M04-invalid\.md:.*actual: measured claim failed validation/u,
      );
      assert.match(
        stdout,
        /calibration exclusion: M04-invalid\.md - both pools: measured Actual and receipt do not reconcile/u,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes active, archived and external plans to check which receipts may influence this project’s next forecast.
  it("uses sibling and archived history, floors the likely, and preserves the issued basis", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-project-rates-"));
    try {
      const plans = join(root, ".goat-flow", "plans");
      const unstarted = estimatedMilestoneBody(
        "Effort estimate: ~14 min agent-time (3 product / 8 proof / 3 other)",
        ["- [ ] Build the thing (est: 3 min product)"],
        {
          title: "M02: Upcoming work",
          forecastBasisLine:
            "Forecast basis: 2 agent work units; 0.5-3-10 min/unit low-likely-high; source: issued rates",
          forecastRangeLine:
            "Forecast range: 9-28 agent-time minutes on one recorded-unpaused milestone timeline; likely 14",
          testingGateLines: [
            "- [ ] [FIXED] Run the timed check (est: 8 min proof)",
          ],
          planAdminOverhead: "3 min other",
        },
      );
      const selected = writeCheckPlan(plans, {
        "M01-sample.md": eligibleWorkUnitSampleBody(90),
        "M02-upcoming.md": unstarted,
      });
      const file = join(selected, "M01-sample.md");
      const issued = readFileSync(file, "utf8");
      writeCheckPlan(join(plans, "_done", "prior"), {
        "M01-sample.md": eligibleWorkUnitSampleBody(144),
        "M02-sample.md": eligibleWorkUnitSampleBody(360, "M02"),
      });
      const external = writeCheckPlan(join(root, "outside"), {
        "M01-sample.md": eligibleWorkUnitSampleBody(1800),
      });
      symlinkSync(external, join(plans, "_done", "external-link"), "junction");
      const result = runPlansCheck(selected);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(
        result.stdout
          .split("\n")
          .filter((line) => line.startsWith("advised rates:")),
        [
          "advised rates: 0.56-1.00-1.76 min/unit - newest 3 of 3 eligible project samples; p10/median/p90; likely floored from 0.80",
        ],
      );
      assert.equal(readFileSync(file, "utf8"), issued);
      assert.deepEqual(
        result.stdout
          .split("\n")
          .filter((line) => line.startsWith("planning comparison:")),
        [
          "planning comparison: M02-upcoming.md - 10 min likely (9-12 min) at current project rates; issued 14 min (9-28 min)",
        ],
      );
      assert.equal(
        readFileSync(join(selected, "M02-upcoming.md"), "utf8"),
        unstarted,
      );
      assert.match(
        runPlansCheck(external).stdout,
        /advised rates: 0\.50-2\.50-6\.00 min\/unit - default; no owning project/u,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes 41 tied completions and two later receipts to expose the cutoff and the last available place in the sample.
  it("uses only earlier completions and breaks ties by file path at the fortieth place", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-rate-cutoff-"));
    try {
      const files: Record<string, string> = {};
      const expected: string[] = [];
      // One more receipt than the pool limit makes the tie at the final place observable.
      for (let index = 1; index <= 41; index++) {
        const id = "M" + String(index).padStart(2, "0");
        const filename = id + "-tied.md";
        files[filename] = eligibleWorkUnitSampleBody(90, id);
        expected.push("plan/" + filename);
      }
      files["M42-cutoff.md"] = eligibleWorkUnitSampleBody(100, "M42");
      files["M43-after.md"] = eligibleWorkUnitSampleBody(101, "M43");
      writeCheckPlan(join(root, ".goat-flow", "plans"), files);
      const pool = projectRatePoolAt(root, 200);
      assert.ok(pool);
      assert.equal(pool.eligible, 41);
      assert.deepEqual(
        pool.samples.map((sample) => sample.sourceFile),
        expected.slice(0, 40),
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("falls back for thin history and a historical band too fast for whole-minute estimates", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-rate-fallback-"));
    try {
      const plans = join(root, ".goat-flow", "plans");
      const selected = writeCheckPlan(plans, {
        "M01-sample.md": eligibleWorkUnitSampleBody(60),
      });
      assert.match(
        runPlansCheck(selected).stdout,
        /advised rates: 0\.50-2\.50-6\.00 min\/unit - default; 1 of 3 required eligible project samples/u,
      );
      writeCheckPlan(join(plans, "_done"), {
        "M01-sample.md": eligibleWorkUnitSampleBody(90),
        "M02-sample.md": eligibleWorkUnitSampleBody(100, "M02"),
      });
      assert.match(
        runPlansCheck(selected).stdout,
        /advised rates: 0\.50-2\.50-6\.00 min\/unit - default; unusable published band from newest 3 of 3 eligible project samples/u,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
