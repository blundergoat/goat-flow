/**
 * Integration tests for `goat-flow stats` and `goat-flow stats --check`.
 * Exercises the extractor + report + render pipeline end-to-end against
 * temp-dir fixtures so the live repo's learning-loop content does not leak in.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { assertExists } from "../helpers/assert-exists.ts";
import { pinnedGoatFlowCommand } from "../../src/cli/advised-command.js";
import { createFS } from "../../src/cli/facts/fs.js";
import { extractFootgunFacts } from "../../src/cli/facts/shared/learning-loop.js";
import {
  BUCKET_SIZE_HEADROOM_WARN_BYTES,
  BUCKET_SIZE_WARN_BYTES,
  checkStats,
} from "../../src/cli/stats/stats.js";
import {
  renderStatsCheckText,
  renderStatsText,
  renderStatsJson,
  renderStatsMarkdown,
} from "../../src/cli/stats/render.js";
import {
  disposableProjectDirectories,
  loadReport,
  loadReportWithoutLoopDirs,
  makeFixtureRepo,
  pinnedNow,
  stubConfig,
} from "./stats-command.helpers.js";

/** Build the same footgun with either the user-facing rule or incident narrative first. */
function orderedFootgunBucket(shouldLeadWithPrevention: boolean): string {
  const prevention =
    "**Prevention:** Run the supported project check before reporting a result.";
  const narrative =
    "**Symptoms:** A user receives a result that the supported project check did not verify.";
  const orderedBody = shouldLeadWithPrevention
    ? [prevention, narrative]
    : [narrative, prevention];
  return `---
category: quality
last_reviewed: 2026-04-18
---

## Footgun: Body order preserves stats findings

**Status:** active | **Created:** 2026-04-18 | **Evidence:** OBSERVED
**Decision changed:** Use the supported project check.
**Trigger phase:** VERIFY

${orderedBody.join("\n\n")}

The missing source remains visible at \`src/body-order-proof.ts\` (search: \`missingBodyOrderProof\`).
`;
}

/** Build a learning file whose last review was the given number of whole UTC days before the fixture clock. */
function fileReviewedDaysAgo(
  daysSinceReview: number,
  entryKind = "Lesson",
): string {
  const reviewDate = new Date(pinnedNow.getTime() - daysSinceReview * 86400000)
    .toISOString()
    .slice(0, 10);
  return `---\ncategory: verification\nlast_reviewed: ${reviewDate}\n---\n\n## ${entryKind}: beta\n\nBody.\n`;
}

describe("goat-flow stats - happy path", () => {
  it("reports per-bucket freshness and live entry counts", () => {
    const expectedFootgunEntries = 2;
    const expectedLessonFreshnessDays = 30;
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Evidence:** ACTUAL_MEASURED\n**Trigger phase:** READ\n\nBody with `src/alpha.ts` ref.\n\n## Footgun: beta\n\n**Evidence:** ACTUAL_MEASURED\n**Trigger phase:** ACT\n\nBody.\n",
      },
      lessons: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-03-19\n---\n\n## Lesson: gamma\n\n**Trigger phase:** VERIFY\n\nBody.\n",
      },
    });

    assert.equal(report.footguns.totalEntries, expectedFootgunEntries);
    assert.equal(report.footguns.buckets[0].freshnessBand, "fresh");
    assert.equal(report.footguns.buckets[0].freshnessDays, 0);
    assert.equal(report.lessons.totalEntries, 1);
    assert.equal(
      report.lessons.buckets[0].freshnessDays,
      expectedLessonFreshnessDays,
    );
    assert.equal(report.lessons.buckets[0].freshnessBand, "fresh");

    const text = renderStatsText(report);
    assert.ok(text.includes("Footguns"));
    assert.ok(text.includes("hooks.md"));
    assert.ok(text.includes("verification.md"));
    assert.ok(
      text.includes(
        "Trigger phases: READ 1, SCOPE 0, ACT 1, VERIFY 0, untagged 0",
      ),
    );
    assert.ok(
      text.includes(
        "Trigger phases: READ 0, SCOPE 0, ACT 0, VERIFY 1, untagged 0",
      ),
    );

    const markdown = renderStatsMarkdown(report);
    assert.ok(
      markdown.includes(
        "- Trigger phases: READ 1, SCOPE 0, ACT 1, VERIFY 0, untagged 0",
      ),
    );

    const json = JSON.parse(renderStatsJson(report));
    assert.equal(json.footguns.totalEntries, expectedFootgunEntries);
  });

  it("recognizes the three canonical footgun evidence labels", () => {
    const fixtureProjectRoot = makeFixtureRepo({
      footguns: {
        "evidence.md":
          "---\ncategory: evidence\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: measured\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\n**Evidence:** `src/measured.ts` (search: `measured`) - reproduced.\n\n## Footgun: observed\n\n**Status:** active | **Evidence:** OBSERVED\n\n- `src/observed.ts` (search: `observed`) - read directly.\n\n## Footgun: external\n\n**Status:** active | **Evidence:** EXTERNAL_REFERENCE\n\n- `docs/external.md` (search: `external`) - cited source with local applicability.\n",
      },
      lessons: {},
    });
    disposableProjectDirectories.push(fixtureProjectRoot);

    const facts = extractFootgunFacts(
      createFS(fixtureProjectRoot),
      stubConfig(),
      pinnedNow,
    );
    assert.equal(facts.entryCount, 3);
    assert.equal(facts.labelCount, 3);
    assert.equal(facts.hasEvidenceLabels, true);

    const invalidFixtureRoot = makeFixtureRepo({
      footguns: {
        "legacy.md":
          "---\ncategory: legacy\nlast_reviewed: 2026-04-18\n---\n\n# Legacy footgun\n\n**Evidence type:** HYPOTHETICAL_EXAMPLE\n\nBody.\n",
      },
      lessons: {},
    });
    disposableProjectDirectories.push(invalidFixtureRoot);
    const invalidFacts = extractFootgunFacts(
      createFS(invalidFixtureRoot),
      stubConfig(),
      pinnedNow,
    );
    assert.equal(invalidFacts.labelCount, 0);
    assert.equal(invalidFacts.hasEvidenceLabels, false);

    const multiLabelFixtureRoot = makeFixtureRepo({
      footguns: {
        "copied-template.md":
          "---\ncategory: copied-template\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: copied all labels\n\n**Evidence:** ACTUAL_MEASURED | OBSERVED | EXTERNAL_REFERENCE\n\nBody.\n",
      },
      lessons: {},
    });
    disposableProjectDirectories.push(multiLabelFixtureRoot);
    const multiLabelFacts = extractFootgunFacts(
      createFS(multiLabelFixtureRoot),
      stubConfig(),
      pinnedNow,
    );
    assert.equal(multiLabelFacts.labelCount, 0);
    assert.equal(multiLabelFacts.hasEvidenceLabels, false);

    const lowercaseFixtureRoot = makeFixtureRepo({
      footguns: {
        "lowercase.md":
          "---\ncategory: lowercase\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: lowercase label\n\n**Status:** active | **Evidence:** observed\n\nBody.\n",
      },
      lessons: {},
    });
    disposableProjectDirectories.push(lowercaseFixtureRoot);
    const lowercaseFacts = extractFootgunFacts(
      createFS(lowercaseFixtureRoot),
      stubConfig(),
      pinnedNow,
    );
    assert.equal(lowercaseFacts.labelCount, 0);
    assert.equal(lowercaseFacts.hasEvidenceLabels, false);

    const duplicateMaskFixtureRoot = makeFixtureRepo({
      footguns: {
        "duplicate-mask.md":
          "---\ncategory: duplicate-mask\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: duplicate labels\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n**Evidence type:** OBSERVED\n\nBody.\n\n## Footgun: missing label\n\n**Status:** active\n\nBody.\n",
      },
      lessons: {},
    });
    disposableProjectDirectories.push(duplicateMaskFixtureRoot);
    const duplicateMaskFacts = extractFootgunFacts(
      createFS(duplicateMaskFixtureRoot),
      stubConfig(),
      pinnedNow,
    );
    assert.equal(duplicateMaskFacts.entryCount, 2);
    assert.equal(duplicateMaskFacts.labelCount, 0);
    assert.equal(duplicateMaskFacts.hasEvidenceLabels, false);
  });
});

/** Installed users need one date repair even when a malformed value produces several findings. */
function assertReviewDateRepair(text: string): void {
  assert.doesNotMatch(text, /fix-bucket-frontmatter\.sh/u);
  const hints = text
    .split("\n")
    .filter((line) => line.includes("Fix:") && line.includes("last_reviewed"));
  assert.equal(hints.length, 1, text);
  assert.match(hints[0]!, /YYYY-MM-DD/u);
}

describe("goat-flow stats --check", () => {
  it("keeps findings identical when Prevention moves before the incident narrative", () => {
    const ruleFirstFindings = checkStats(
      loadReport({
        footguns: { "body-order.md": orderedFootgunBucket(true) },
        lessons: {},
      }),
    ).findings;
    const narrativeFirstFindings = checkStats(
      loadReport({
        footguns: { "body-order.md": orderedFootgunBucket(false) },
        lessons: {},
      }),
    ).findings;

    assert.ok(
      ruleFirstFindings.some((finding) => finding.rule === "stale-ref"),
      "the fixture must produce a real finding before order-indifference is compared",
    );
    assert.equal(
      JSON.stringify(ruleFirstFindings),
      JSON.stringify(narrativeFirstFindings),
      "moving the user-facing rule first must not change stats findings",
    );
  });

  it("fails when a pattern entry carries a stale semantic anchor", () => {
    const report = loadReport({
      footguns: {},
      lessons: {},
      patterns: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-04-18\n---\n\n## Pattern: stale evidence\n\nEvidence: `.goat-flow/learning-loop/decisions/README.md` (search: `retiredSymbol`).\n",
      },
      decisions: { "README.md": "# Decisions\n" },
    });

    const verdict = checkStats(report);

    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (finding) =>
          finding.rule === "stale-ref" &&
          finding.file.endsWith("patterns/verification.md") &&
          finding.message.includes("retiredSymbol"),
      ),
      "stale pattern evidence must block stats --check",
    );
  });

  it("exposes legacy optional metadata in JSON without flooding warnings", () => {
    const report = loadReport({
      footguns: {
        "quality.md":
          "---\ncategory: quality\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: legacy alpha\n\n**Status:** active | **Created:** 2026-04-01 | **Evidence:** ACTUAL_MEASURED\n\n- `.goat-flow/learning-loop/footguns/quality.md` (search: `legacy alpha`) - live anchor.\n\n## Footgun: legacy beta\n\n**Status:** active | **Created:** 2026-04-02 | **Evidence:** ACTUAL_MEASURED\n\n- `.goat-flow/learning-loop/footguns/quality.md` (search: `legacy beta`) - live anchor.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    const json = JSON.parse(renderStatsJson(report));

    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assert.equal(
      verdict.warnings.filter((warning) => warning.rule === "memory-quality")
        .length,
      0,
      "optional Decision changed backfill stays visible in JSON, not --check warnings",
    );
    assert.equal(json.learningLoopEntries.length, 2);
    assert.equal(json.learningLoopEntries[0].hasDecisionChangedGuidance, false);
  });

  it("warns on invalid phase metadata and occurrence order without failing", () => {
    const report = loadReport({
      footguns: {},
      lessons: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-04-18\n---\n\n## Lesson: invalid recurrence metadata\n\n**Created:** 2026-04-10\n**Decision changed:** Re-run the original reproduction before closing.\n**Trigger phase:** DEPLOY\n**Caught at:** RELEASE\n**Latest occurrence:** 2026-04-09\n\nBody.\n",
      },
    });
    const verdict = checkStats(report);

    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assert.ok(
      verdict.warnings.some(
        (warning) =>
          warning.rule === "memory-quality" &&
          warning.message.includes('invalid Trigger phase "DEPLOY"') &&
          warning.message.includes('invalid Caught at "RELEASE"') &&
          warning.message.includes(
            "Latest occurrence 2026-04-09 predates Created 2026-04-10",
          ),
      ),
      "expected all metadata issues in the bucket warning",
    );
  });

  it("passes when every bucket has valid last_reviewed and no stale refs", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          '---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence: `.goat-flow/learning-loop/footguns/hooks.md` (search: "## Footgun: alpha").\n',
      },
      lessons: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-04-18\n---\n\n## Lesson: beta\n\nBody.\n",
      },
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
  });

  it("reports exact byte operands when a bucket exceeds the size gate", () => {
    const bucketPrefix =
      "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\n";
    const oversizedBucket = `${bucketPrefix}${"x".repeat(BUCKET_SIZE_WARN_BYTES)}`;
    const report = loadReport({
      footguns: { "hooks.md": oversizedBucket },
      lessons: {},
    });
    const verdict = checkStats(report);
    const finding = verdict.findings.find(
      (item) => item.rule === "bucket-size",
    );

    assertExists(finding, "expected an oversized-bucket finding");
    assert.equal(
      finding.message,
      `.goat-flow/learning-loop/footguns/hooks.md: ${Buffer.byteLength(oversizedBucket)} bytes exceeds ${BUCKET_SIZE_WARN_BYTES}-byte threshold; split into narrower category buckets`,
    );
  });

  it("warns before a bucket reaches the unchanged blocking size gate", () => {
    const bucketPrefix =
      '---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence: `.goat-flow/learning-loop/footguns/hooks.md` (search: "## Footgun: alpha").\n';
    const nearLimitBucket = `${bucketPrefix}${"x".repeat(BUCKET_SIZE_HEADROOM_WARN_BYTES - Buffer.byteLength(bucketPrefix))}`;
    const report = loadReport({
      footguns: { "hooks.md": nearLimitBucket },
      lessons: {},
    });
    const verdict = checkStats(report);
    const warning = verdict.warnings.find(
      (item) => item.rule === "bucket-size-headroom",
    );

    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assertExists(warning, "expected a bucket-headroom warning");
    assert.equal(
      warning.message,
      `.goat-flow/learning-loop/footguns/hooks.md: ${BUCKET_SIZE_HEADROOM_WARN_BYTES} bytes leaves ${BUCKET_SIZE_WARN_BYTES - BUCKET_SIZE_HEADROOM_WARN_BYTES} bytes before the ${BUCKET_SIZE_WARN_BYTES}-byte blocking threshold; split into narrower category buckets`,
    );
  });

  it("keeps raw index size as telemetry without treating it as retrieval cost", () => {
    const report = loadReport({ footguns: {}, lessons: {} });
    report.indexes = [
      {
        bucket: "lessons",
        dirPath: ".goat-flow/learning-loop/lessons/",
        indexPath: ".goat-flow/learning-loop/lessons/INDEX.md",
        state: "fresh",
        sizeBytes: 50_000,
      },
    ];

    const checked = checkStats(report);

    assert.equal(report.indexes[0]?.sizeBytes, 50_000);
    assert.equal(
      checked.warnings.map((item) => String(item.rule)).includes("index-size"),
      false,
    );
  });

  it("fails when footgun entries do not have exactly one canonical evidence label", () => {
    const report = loadReport({
      footguns: {
        "labels.md":
          "---\ncategory: labels\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: duplicate labels\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n**Evidence type:** OBSERVED\n\nBody.\n\n## Footgun: missing label\n\n**Status:** active\n\nBody.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);

    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (finding) =>
          finding.rule === "evidence-label" &&
          finding.message.includes("labels.md") &&
          finding.message.includes("0 of 2"),
      ),
      "expected a blocking per-bucket evidence-label diagnostic",
    );
  });

  it("passes with warnings for fresh empty learning-loop directories", () => {
    const expectedEmptyLoopWarningCount = 2;
    const report = loadReport({
      footguns: {},
      lessons: {},
    });
    const verdict = checkStats(report);

    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assert.equal(verdict.warnings.length, expectedEmptyLoopWarningCount);
    assert.ok(
      verdict.warnings.some(
        (warning) =>
          warning.rule === "empty-learning-loop" &&
          warning.message.includes("Footgun directory exists"),
      ),
      "expected an empty footgun-directory warning",
    );
    assert.ok(
      verdict.warnings.some(
        (warning) =>
          warning.rule === "empty-learning-loop" &&
          warning.message.includes("Lesson directory exists"),
      ),
      "expected an empty lesson-directory warning",
    );
  });

  it("fails when learning-loop directories are missing", () => {
    const report = loadReportWithoutLoopDirs();
    const verdict = checkStats(report);

    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (finding) =>
          finding.rule === "format" &&
          finding.message.includes(".goat-flow/learning-loop/footguns"),
      ),
      "expected a missing footgun-directory finding",
    );
    assert.ok(
      verdict.findings.some(
        (finding) =>
          finding.rule === "format" &&
          finding.message.includes(".goat-flow/learning-loop/lessons"),
      ),
      "expected a missing lesson-directory finding",
    );
  });

  it("accepts the complete bucket example shipped in the lessons prompt", () => {
    const prompt = readFileSync(
      new URL("../../workflow/evaluation/lessons.md", import.meta.url),
      "utf8",
    );
    const example = prompt.match(/^```markdown\r?\n([\s\S]+?)^```\r?$/mu)?.[1];
    assertExists(
      example,
      "Expected a Markdown bucket example in the lessons prompt",
    );
    // The shipped example is dated after the shared fixture clock, so check it on its own review date.
    const reviewDate = example.match(/^last_reviewed: (\S+)$/mu)?.[1];
    assertExists(reviewDate, "Expected a review date in the bucket example");
    const report = loadReport(
      { footguns: {}, lessons: { "verification.md": example } },
      new Date(`${reviewDate}T12:00:00Z`),
    );
    assert.ok(report.lessons.totalEntries > 0);
    const verdict = checkStats(report);
    assert.equal(verdict.status, "pass", renderStatsCheckText(verdict));
  });

  it("fails when a bucket is missing last_reviewed", () => {
    const report = loadReport({
      footguns: {
        "hooks.md": "---\ncategory: hooks\n---\n\n## Footgun: alpha\n\nBody.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    const finding = verdict.findings.find(
      (f) => f.rule === "missing-last-reviewed",
    );
    assertExists(finding, "expected a missing-last-reviewed finding");
    assert.ok(finding.message.includes("hooks.md"));
    assertReviewDateRepair(renderStatsCheckText(verdict));
  });

  it("fails when last_reviewed has an invalid format", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: April 18 2026\n---\n\n## Footgun: alpha\n\nBody.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "missing-last-reviewed" ||
          f.rule === "invalid-last-reviewed",
      ),
      "expected a missing-or-invalid last_reviewed finding",
    );
    assertReviewDateRepair(renderStatsCheckText(verdict));
  });

  it("keeps the pinned index repair once alongside the date repair", () => {
    const report = loadReport({
      footguns: {},
      lessons: {
        "verification.md":
          "---\ncategory: verification\n---\n\n## Lesson: beta\n",
      },
    });
    report.indexes = [
      {
        bucket: "lessons",
        dirPath: ".goat-flow/learning-loop/lessons/",
        indexPath: ".goat-flow/learning-loop/lessons/INDEX.md",
        state: "stale",
        sizeBytes: 100,
      },
    ];
    const text = renderStatsCheckText(checkStats(report));
    assert.match(text, /\[index-stale\]/u);
    assert.equal(
      text.split(pinnedGoatFlowCommand("index")).length - 1,
      1,
      text,
    );
    assertReviewDateRepair(text);
  });

  it("fails when a bucket contains stale refs", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Evidence:** ACTUAL_MEASURED\n\nSee `src/gone.ts:42` for details.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    const finding = verdict.findings.find((f) => f.rule === "stale-ref");
    assertExists(finding, "expected a stale-ref finding");
    assert.ok(finding.message.includes("src/gone.ts:42"));
  });

  it("fails when a bucket uses line-number evidence without a semantic anchor", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Evidence:** ACTUAL_MEASURED\n\nSee `.goat-flow/learning-loop/footguns/hooks.md:1` for details.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    const finding = verdict.findings.find((f) => f.rule === "invalid-line-ref");
    assertExists(finding, "expected an invalid-line-ref finding");
    assert.ok(finding.message.includes("missing semantic anchor"));
  });

  it("fails when an active footgun appears below ## Resolved Entries", () => {
    const report = loadReport({
      footguns: {
        "auditor.md":
          "---\ncategory: auditor\nlast_reviewed: 2026-04-18\n---\n\n## Resolved Entries\n\n## Footgun: misplaced active entry\n\n**Status:** active | **Created:** 2026-04-18 | **Evidence:** ACTUAL_MEASURED\n\nBody.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" &&
          f.message.includes("below ## Resolved Entries"),
      ),
      "expected an active-below-resolved finding",
    );
  });

  it("fails when a resolved footgun appears above ## Resolved Entries", () => {
    const report = loadReport({
      footguns: {
        "setup.md":
          "---\ncategory: setup\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: misplaced resolved entry\n\n**Status:** resolved | **Created:** 2026-04-18 | **Resolved:** 2026-04-19 | **Evidence:** ACTUAL_MEASURED\n\nBody.\n\n## Resolved Entries\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" &&
          f.message.includes("above ## Resolved Entries"),
      ),
      "expected a resolved-above-marker finding",
    );
  });

  it("fails when resolved footguns exist without ## Resolved Entries", () => {
    const report = loadReport({
      footguns: {
        "dashboard.md":
          "---\ncategory: dashboard\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: markerless resolved entry\n\n**Status:** resolved | **Created:** 2026-04-18 | **Resolved:** 2026-04-19 | **Evidence:** ACTUAL_MEASURED\n\nBody.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" &&
          f.message.includes("no ## Resolved Entries marker"),
      ),
      "expected a missing-resolved-marker finding",
    );
  });

  it("fails when an active footgun relies on retired-file evidence", () => {
    const report = loadReport({
      footguns: {
        "docs-and-crossrefs.md":
          "---\ncategory: docs-and-crossrefs\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: stale evidence\n\n**Status:** active | **Created:** 2026-04-18 | **Evidence:** ACTUAL_MEASURED\n\n**Evidence:**\n- `docs/getting-started.md` (file retired in v1.1.0)\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" &&
          f.message.includes("uses retired-file evidence"),
      ),
      "expected a retired-file-evidence finding",
    );
  });

  it("fails when a footgun has a non-canonical compound status", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** resolved (goat-flow) / active (consumer projects) | **Evidence:** ACTUAL_MEASURED\n\nBody with `src/alpha.ts` ref.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" && f.message.includes("non-canonical status"),
      ),
      "expected a non-canonical-status finding",
    );
  });

  it("fails when a footgun is missing its Status field", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Evidence:** ACTUAL_MEASURED\n\nBody with `src/alpha.ts` ref.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" && f.message.includes("missing Status field"),
      ),
      "expected a missing-Status-field finding",
    );
  });

  it("fails when a decisions file is not an ADR filename", () => {
    const report = loadReport({
      footguns: {},
      lessons: {},
      decisions: {
        "README.md": "# Decisions\n",
        "foo.md": "broken\n",
      },
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    const finding = verdict.findings.find(
      (f) => f.rule === "decision-filename",
    );
    assertExists(finding, "expected a decision-filename finding");
    assert.ok(finding.message.includes(".goat-flow/plans/"));
    assert.ok(finding.message.includes(".goat-flow/learning-loop/footguns/"));
    assert.ok(finding.message.includes(".goat-flow/scratchpad/"));
  });

  it("keeps custom decisions README advisory while legacy notes fail validation", () => {
    const report = loadReport({
      footguns: {},
      lessons: {},
      decisions: {
        "README.md":
          "# Custom Decisions\n\nThis project keeps local ADR guidance.\n",
        "legacy-note.md": "# Legacy note\n\nTemporary implementation notes.\n",
      },
    });
    const verdict = checkStats(report);

    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "decision-filename" &&
          f.file.endsWith("legacy-note.md") &&
          f.message.includes(".goat-flow/plans/"),
      ),
      "expected legacy decision note to fail with routing guidance",
    );
  });

  it("keeps the decisions INDEX exempt like the README", () => {
    const report = loadReport({
      footguns: {},
      lessons: {},
      decisions: {
        "README.md": "# Decisions\n",
        "INDEX.md":
          "---\ncategory: index\nbucket: decisions\n---\n\n# Decisions Index\n\n- [ADR-001](ADR-001-foo.md)\n",
        "ADR-001-foo.md":
          "# ADR-001: Foo\n\n**Status:** Accepted\n**Date:** 2026-04-29\n\n## Decision\n\nChoose Foo.\n\n## Context\n\nThe forces.\n\n## Failure Mode Comparison\n\n| Option | Failure |\n| --- | --- |\n| Foo | Known |\n",
      },
    });
    const verdict = checkStats(report);

    assert.equal(verdict.status, "pass");
    assert.ok(
      !verdict.findings.some((f) => f.file.endsWith("INDEX.md")),
      "INDEX.md is a hand-maintained meta file and must not trip ADR filename/structure rules",
    );
  });

  it("fails when a valid ADR filename is missing required structure", () => {
    const report = loadReport({
      footguns: {},
      lessons: {},
      decisions: {
        "ADR-002-bar.md":
          "# ADR-002: Bar\n\n**Status:** Accepted\n**Date:** 2026-04-29\n\n## Decision\n\nDo it.\n\n## Consequences\n\nTrade-offs.\n",
        "ADR-003-baz.md":
          "# ADR-003: Baz\n\n**Date:** 2026-04-29\n\n## Context\n\nContext.\n\n## Decision\n\nDecision.\n\n## Consequences\n\nConsequences.\n",
      },
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "decision-structure" && f.message.includes("## Context"),
      ),
      "expected missing Context finding",
    );
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "decision-structure" && f.message.includes("**Status:**"),
      ),
      "expected missing Status finding",
    );
  });

  it("passes valid decision-first and context-first ADRs with richer tradeoff sections", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          '---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence: `.goat-flow/learning-loop/footguns/hooks.md` (search: "## Footgun: alpha").\n',
      },
      lessons: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-04-18\n---\n\n## Lesson: beta\n\nBody.\n",
      },
      decisions: {
        "README.md": "# Decisions\n",
        "ADR-001-foo.md":
          "# ADR-001: Foo\n\n**Status:** Accepted\n**Date:** 2026-04-29\n\n## Decision\n\nChoose Foo.\n\n## Context\n\nThe forces.\n\n## Failure Mode Comparison\n\n| Option | Failure |\n| --- | --- |\n| Foo | Known |\n",
        "ADR-004-qux.md":
          "# ADR-004: Qux\n\n**Status:** Accepted\n**Date:** 2026-04-29\n\n## Context\n\nThe forces.\n\n## Decision\n\nChoose Qux.\n\n## Reversibility\n\nTwo-way door.\n",
      },
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assert.equal(
      verdict.warnings.filter((warning) => warning.rule === "decision-metadata")
        .length,
      0,
    );
  });

  it("passes when optional ADR metadata is missing", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          '---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence: `.goat-flow/learning-loop/footguns/hooks.md` (search: "## Footgun: alpha").\n',
      },
      lessons: {
        "verification.md":
          "---\ncategory: verification\nlast_reviewed: 2026-04-18\n---\n\n## Lesson: beta\n\nBody.\n",
      },
      decisions: {
        "ADR-001-foo.md":
          "# ADR-001: Foo\n\n**Status:** Accepted\n**Date:** 2026-04-29\n\n## Context\n\nThe forces.\n\n## Decision\n\nChoose Foo.\n\n## Consequences\n\nKnown trade-offs.\n",
        "ADR-002-bar.md":
          "# ADR-002: Bar\n\n**Status:** Accepted\n**Date:** 2026-04-29\n**Author(s):** Matt\n**Ticket/Context:** Issue 1\n\n## Context\n\nThe forces.\n\n## Decision\n\nChoose Bar.\n\n## Consequences\n\nKnown trade-offs.\n",
      },
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "pass");
    assert.deepEqual(verdict.findings, []);
    assert.equal(
      verdict.warnings.filter((warning) => warning.rule === "decision-metadata")
        .length,
      0,
    );
  });

  it("reports a missing anchor for an active footgun with only a bare path and ignores resolved history", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          '---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: bare path only\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence anchors: `.goat-flow/learning-loop/footguns/hooks.md`.\n\n## Footgun: semantic anchor control\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nEvidence anchors: `.goat-flow/learning-loop/footguns/hooks.md` (search: "## Footgun: semantic anchor control").\n\n## Resolved Entries\n\n## Footgun: resolved bare path\n\n**Status:** resolved | **Evidence:** ACTUAL_MEASURED\n\nEvidence anchors: `.goat-flow/learning-loop/footguns/hooks.md`.\n',
      },
      lessons: {},
    });

    const verdict = checkStats(report);
    const anchorFindings = verdict.findings.filter(
      (finding) => finding.rule === "missing-anchor",
    );

    assert.equal(verdict.status, "fail");
    assert.equal(anchorFindings.length, 1);
    assert.equal(
      anchorFindings[0]?.file,
      ".goat-flow/learning-loop/footguns/hooks.md",
    );
    assert.ok(anchorFindings[0]?.message.includes('"bare path only"'));
    // Passing entries cite a backticked path and needle; the message shows that form so a fix is copyable.
    assert.match(
      anchorFindings[0]?.message ?? "",
      /`[^`]+` \(search: `[^`]+`\)/u,
    );
    assert.ok(
      !anchorFindings[0]?.message.includes("semantic anchor control"),
      "a valid search anchor must remain an accepted visible control",
    );
    assert.ok(
      !anchorFindings[0]?.message.includes("resolved bare path"),
      "resolved footgun history must not require anchor migration",
    );
  });

  it("fails when an active footgun has no file:line or (search:) evidence", () => {
    const report = loadReport({
      footguns: {
        "hooks.md":
          "---\ncategory: hooks\nlast_reviewed: 2026-04-18\n---\n\n## Footgun: alpha\n\n**Status:** active | **Evidence:** ACTUAL_MEASURED\n\nNo concrete file refs here, just prose.\n",
      },
      lessons: {},
    });
    const verdict = checkStats(report);
    assert.equal(verdict.status, "fail");
    assert.ok(
      verdict.findings.some(
        (f) =>
          f.rule === "format" &&
          f.message.includes("missing file:line or (search: ...) evidence"),
      ),
      "expected a missing-evidence finding",
    );
  });
});

describe("goat-flow stats --check - review age", () => {
  const footgunsPath = ".goat-flow/learning-loop/footguns/";
  const lessonsPath = ".goat-flow/learning-loop/lessons/";
  const repair =
    "Check the entries against current code, then update last_reviewed.";
  const boundaryCases = [
    { days: 76, expected: [] },
    {
      days: 77,
      expected: [
        `${lessonsPath}: 1 file needs a review: verification.md (harness audit fails from 2026-05-02). ${repair}`,
      ],
    },
    {
      days: 90,
      expected: [
        `${lessonsPath}: 1 file needs a review: verification.md (harness audit fails from 2026-04-19). ${repair}`,
      ],
    },
    {
      days: 91,
      expected: [
        `${lessonsPath}: 1 file needs a review: verification.md (overdue since 2026-04-18). ${repair}`,
      ],
    },
  ];
  for (const { days, expected } of boundaryCases) {
    it(`${expected.length === 0 ? "stays silent" : "warns without failing"} ${days} days after a review`, () => {
      const verdict = checkStats(
        loadReport({
          footguns: {},
          lessons: { "verification.md": fileReviewedDaysAgo(days) },
        }),
      );
      assert.deepEqual(
        verdict.warnings
          .filter((warning) => warning.rule === "review-age")
          .map((warning) => warning.message),
        expected,
      );
      // The owner chose a warning so that a passing date alone can never fail a project's CI.
      assert.equal(verdict.status, "pass");
      assert.deepEqual(verdict.findings, []);
    });
  }

  it("warns once per directory, naming the three oldest files and counting the rest", () => {
    const verdict = checkStats(
      loadReport({
        footguns: { "hooks.md": fileReviewedDaysAgo(77, "Footgun") },
        lessons: {
          "a-due.md": fileReviewedDaysAgo(80),
          "b-oldest.md": fileReviewedDaysAgo(120),
          "c-recent.md": fileReviewedDaysAgo(10),
          "d-overdue.md": fileReviewedDaysAgo(95),
          "e-overdue.md": fileReviewedDaysAgo(95),
        },
      }),
    );
    assert.deepEqual(
      verdict.warnings.filter((warning) => warning.rule === "review-age"),
      [
        {
          file: footgunsPath,
          rule: "review-age",
          message: `${footgunsPath}: 1 file needs a review: hooks.md (harness audit fails from 2026-05-02). ${repair}`,
        },
        {
          file: lessonsPath,
          rule: "review-age",
          message: `${lessonsPath}: 4 files need a review: b-oldest.md (overdue since 2026-03-20), d-overdue.md (overdue since 2026-04-14), e-overdue.md (overdue since 2026-04-14); +1 more. ${repair}`,
        },
      ],
    );
  });

  /** Put the raw review date field, including its line ending, in otherwise valid frontmatter. An empty string omits it. */
  const lessonWithDateField = (dateField: string) =>
    `---\ncategory: verification\n${dateField}---\n\n## Lesson: beta\n\nBody.\n`;
  const invalidDateCases = [
    { label: "missing", dateField: "", reason: null },
    {
      label: "in the wrong format",
      dateField: "last_reviewed: April 18 2025\n",
      reason:
        'has invalid last_reviewed format "April 18 2025" (expected YYYY-MM-DD)',
    },
    {
      label: "in a month that does not exist",
      dateField: "last_reviewed: 2025-13-24\n",
      reason: 'has invalid last_reviewed "2025-13-24" (no such calendar date)',
    },
    {
      label: "on a day that does not exist",
      dateField: "last_reviewed: 2026-02-30\n",
      reason: 'has invalid last_reviewed "2026-02-30" (no such calendar date)',
    },
    {
      label: "two days in the future",
      dateField: "last_reviewed: 2026-04-20\n",
      reason: 'has invalid last_reviewed "2026-04-20" (in the future)',
    },
  ];
  for (const { label, dateField, reason } of invalidDateCases) {
    it(`reports only the date error when last_reviewed is ${label}`, () => {
      const verdict = checkStats(
        loadReport({
          footguns: {},
          lessons: { "verification.md": lessonWithDateField(dateField) },
        }),
      );
      const file = `${lessonsPath}verification.md`;
      assert.equal(verdict.status, "fail");
      assert.deepEqual(
        verdict.findings.map((finding) => [finding.rule, finding.message]),
        [
          [
            "missing-last-reviewed",
            `${file}: missing or invalid frontmatter last_reviewed (expected YYYY-MM-DD)`,
          ],
          ...(reason === null
            ? []
            : [["invalid-last-reviewed", `${file} ${reason}`]]),
        ],
      );
      assert.ok(
        verdict.warnings.every((warning) => warning.rule !== "review-age"),
      );
    });
  }

  it("accepts a review dated tomorrow in UTC, which is already today in some time zones", () => {
    const report = loadReport({
      footguns: {},
      lessons: {
        "verification.md": lessonWithDateField("last_reviewed: 2026-04-19\n"),
      },
    });
    assert.deepEqual(checkStats(report).findings, []);
    assert.equal(report.lessons.buckets[0]?.freshnessDays, 0);
  });
});
