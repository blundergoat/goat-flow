/** Checklist drift on finished milestones is visible even when its cause is unknown. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { renderCalibrationSummary } from "../../src/cli/plans-check-summary.js";
import { parseMilestoneMarkdown } from "../../src/cli/plans-export.js";
import { eligibleWorkUnitSampleBody } from "./plans-check.helpers.js";

type ParsedMilestone = ReturnType<typeof parseMilestoneMarkdown>;

/** Keep only the growth report, so each case states the whole line an author would read. */
function growthLines(records: ParsedMilestone[]): string[] {
  return renderCalibrationSummary(records).filter((line) =>
    line.startsWith("unit growth:"),
  );
}

describe("plans check: work added after forecasts", () => {
  it("reports a finished milestone whose count left its basis without claiming a direction", () => {
    const stale = parseMilestoneMarkdown(
      eligibleWorkUnitSampleBody(540).replace(
        "3 agent work units;",
        "4 agent work units;",
      ),
      "M01-sample.md",
    );
    const lines = growthLines([stale]);
    assert.deepEqual(lines, [
      "unit growth: 1 finished milestone counts differently from its forecast basis (direction unknown)",
    ]);
    assert.doesNotMatch(lines.join("\n"), /added|grew|[+]\d/u);
  });

  it("stays quiet when the checklist matches the basis", () => {
    assert.deepEqual(
      growthLines([
        parseMilestoneMarkdown(
          eligibleWorkUnitSampleBody(540),
          "M02-sample.md",
        ),
      ]),
      [],
    );
  });
});
