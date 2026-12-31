/**
 * Checks that a review report's Source coverage, Files opened, Size and degradation fields agree with each other and with the selected files.
 *
 * Use when changing integrity rows, shared compact metadata, or the disclosures a confident conclusion may carry.
 * A reviewer meets these as validator refusals, for example when a report lists the same file twice or claims coverage it never read.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { validateReviewReport } from "../../src/cli/review-validate.js";
import {
  createReviewedProject,
  validReview,
  withReviewSource,
  cleanReview,
  fullCleanReview,
  withNoSelectedGates,
  withIntegrityFields,
  violationMessages,
} from "./review-validate.helpers.js";
import { canonicalReviewJson } from "../../src/cli/review-validate-authority.js";

/** Require the named integrity refusal rather than accepting a failure caused by an unrelated fixture defect. */
function assertIntegrityFailure(
  report: string,
  projectRoot: string,
  message: RegExp,
): void {
  const result = validateReviewReport(report, projectRoot);
  assert.equal(result.status, "fail");
  assert.ok(
    result.violations.some((issue) => message.test(issue.message)),
    JSON.stringify(result.violations),
  );
}

describe("selected review integrity relationships", () => {
  // Writes four more selected files, one with an escaped-anchor name; all five must stay in the report when opened or source coverage is partial.
  it("retains all five selected files when opened or source coverage is partial", (test) => {
    const root = createReviewedProject(test);
    const paths = [
      "src/example.ts",
      ...Array.from({ length: 3 }, (_, index) => `src/selected-${index}.ts`),
      // Windows disallows double quotes in filenames; keep that extra escaping case on POSIX.
      process.platform === "win32"
        ? "src/anchor=literal, quoted.ts"
        : 'src/anchor=literal, "quoted".ts',
    ];
    // Populate every selected path before capture so later undercoverage cannot be masked by source drift.
    for (const path of paths.slice(1))
      writeFileSync(join(root, path), "selected fixture\n");
    const compact = cleanReview(root, 5);
    const full = fullCleanReview(compact);
    // Establish a passing control in each presentation before removing coverage claims.
    for (const control of [compact, full])
      assert.deepEqual(validateReviewReport(control, root).violations, []);
    const opened = '1/5 (paths: ["src/example.ts"])';
    assertIntegrityFailure(
      withIntegrityFields(full, { "Files opened in Pass 2": opened }),
      root,
      /files-not-opened/,
    );
    const compactPartial = withIntegrityFields(compact, {
      "Files opened in Pass 2": opened,
    }).replace("5/5 files opened", "1/5 files opened");
    assertIntegrityFailure(compactPartial, root, /use full output/);
    // Plain paths remain readable; JSON-quote the filename containing prose separators.
    const missing = paths
      .slice(1)
      .map((path) => (path.includes("anchor=") ? JSON.stringify(path) : path))
      .join(", ");
    const partial = withIntegrityFields(full, {
      "Files opened in Pass 2": opened,
      "Source coverage": '["src/example.ts"]',
      Size: "5 files, 5 changed lines (source coverage: 1/5 exactly once)",
      "Degradation flags": "chunked-partial, files-not-opened",
      "Degradation evidence": canonicalReviewJson({
        "chunked-partial": `Incomplete source: ${missing}`,
        "files-not-opened": `Unread selected files: ${missing}`,
      }),
      Conclusion: "partial",
    }).replace("Decision: **YES**", "Decision: **PARTIAL**");
    assert.deepEqual(validateReviewReport(partial, root).violations, []);
    // A longer filename containing an unread path cannot explain which selected file the reviewer skipped.
    assertIntegrityFailure(
      withIntegrityFields(partial, {
        "Degradation evidence": canonicalReviewJson({
          "chunked-partial": paths
            .slice(1)
            .map((path) => `other/${path}-copy`)
            .join(", "),
          "files-not-opened": missing,
        }),
      }),
      root,
      /chunked-partial.*naming missing paths/,
    );
    assertIntegrityFailure(
      withIntegrityFields(partial, {
        Size: "1 files, 5 changed lines (source coverage: 1/1 exactly once)",
        "Files opened in Pass 2": '1/1 (paths: ["src/example.ts"])',
      }),
      root,
      /selected inventory|selected files/,
    );
  });

  it("rejects duplicate paths, missing membership, and trailing Size clauses in both forms", (test) => {
    const root = createReviewedProject(test);
    const compact = cleanReview(root);
    // Duplicate paths and extra Size clauses must fail equally in compact and full reports.
    for (const [form, report] of [
      ["compact", compact],
      ["full", fullCleanReview(compact)],
    ] as const) {
      assert.deepEqual(
        validateReviewReport(report, root).violations,
        [],
        `${form} report`,
      );
      // Each malformed manifest isolates duplicate, absent, or empty path membership.
      for (const manifest of [
        '["src/example.ts","src/example.ts"]',
        '["src/absent.ts"]',
        '[""]',
      ]) {
        assert.match(
          violationMessages(
            withIntegrityFields(report, { "Source coverage": manifest }),
            root,
          ),
          /Source coverage/,
          `${form} ${manifest}`,
        );
      }
      // Appending another clause must not turn a valid Size prefix into an accepted contradictory claim.
      for (const suffix of [
        " extra",
        " (source coverage: 1/1 exactly once)",
        " (bundle chunks: no)",
      ]) {
        assert.match(
          violationMessages(
            withIntegrityFields(report, {
              Size: `1 files, 1 changed lines (source coverage: 1/1 exactly once)${suffix}`,
            }),
            root,
          ),
          /Size must be/,
          `${form} ${suffix}`,
        );
      }
      assert.match(
        violationMessages(
          withIntegrityFields(report, {
            "Files opened in Pass 2":
              '1/1 (paths: ["src/example.ts","src/example.ts"])',
          }),
          root,
        ),
        /unique nonempty paths/,
        form,
      );
    }
  });

  it("requires every shared compact metadata row and refuses comparison-less paths and sampled areas", (test) => {
    const root = createReviewedProject(test);
    const compact = cleanReview(root);
    assert.deepEqual(validateReviewReport(compact, root).violations, []);
    // Removing any shared metadata field must identify the missing evidence even when the compact summary claims confidence.
    for (const label of [
      "Scope snapshot",
      "Authority snapshot",
      "Gate authority",
      "Source coverage",
      "Files opened in Pass 2",
      "Size",
      "Evidence",
      "Verdicts",
      "Gate evidence",
      "Degradation evidence",
    ])
      assertIntegrityFailure(
        compact.replace(new RegExp(`^${label}:.*\\n`, "mu"), ""),
        root,
        new RegExp(label),
      );
    const metadata = validReview(root).match(
      /## Review Integrity\n([\s\S]*?)\n## Findings/u,
    )![1]!;
    const pathCompact = compact
      .replace(
        /^Scope snapshot:.*$/mu,
        metadata.match(/^- Scope snapshot:.*$/mu)![0]!.slice(2),
      )
      .replace(
        /^Authority snapshot:.*$/mu,
        metadata.match(/^- Authority snapshot:.*$/mu)![0]!.slice(2),
      );
    assertIntegrityFailure(pathCompact, root, /use full output/);
    const area =
      withReviewSource(validReview(root), root, {
        kind: "area",
        roots: ["src"],
        sample: ["src/example.ts"],
      })
        .replace("1 changed lines", "1 clusters")
        .replace(
          "Decision: **PARTIAL**",
          "Decision: **N/A - AREA AUDIT ONLY**",
        ) +
      "\n## What I Didn't Examine\nOther files under src are outside the declared sample.\n";
    assert.deepEqual(validateReviewReport(area, root).violations, []);
    assertIntegrityFailure(
      withIntegrityFields(area, {
        "Files opened in Pass 2": "0/1 (paths: [])",
      }),
      root,
      /files-not-opened/,
    );
    // Markdown formatting cannot turn an empty exclusion into a description of the unreviewed surroundings.
    for (const emptyExclusion of [
      "None.",
      "- None.",
      "**None.**",
      "- n/a",
      "1. _Nothing._",
    ])
      assertIntegrityFailure(
        area.replace(
          "Other files under src are outside the declared sample.",
          emptyExclusion,
        ),
        root,
        /area sample.*excluded surroundings/,
      );
  });

  it("keeps intent and skipped-fetch disclosures confident in either presentation", (test) => {
    const root = createReviewedProject(test);
    const compact = cleanReview(root);
    // Missing supplied intent and a skipped fetch are disclosures when the selected local comparison is otherwise complete.
    for (const flag of ["intent-unstated", "base-fetch-skipped"]) {
      const evidence = canonicalReviewJson({
        [flag]:
          flag === "intent-unstated"
            ? "No product intent was supplied; the explicit comparison is complete."
            : "Fetch was intentionally skipped; only the pinned local comparison is claimed.",
      });
      const short = withIntegrityFields(compact, {
        "Degradation evidence": evidence,
      }).replace("no degradation flags", `flags=${flag}`);
      assert.deepEqual(validateReviewReport(short, root).violations, [], flag);
      const full = withIntegrityFields(fullCleanReview(compact), {
        "Degradation flags": flag,
        "Degradation evidence": evidence,
      });
      assert.deepEqual(validateReviewReport(full, root).violations, [], flag);
      assert.match(
        violationMessages(
          withIntegrityFields(full, { "Degradation evidence": "{}" }),
          root,
        ),
        /one nonempty explanation/,
        flag,
      );
    }
  });

  it("rejects duplicate, unknown, empty, or unexplained degradation tokens", (test) => {
    const root = createReviewedProject(test);
    const full = fullCleanReview(cleanReview(root));
    // Ambiguous or unknown tokens must fail without weakening the valid report used as the control.
    for (const flags of [
      "intent-unstated, intent-unstated",
      "unrecognized-limit",
      "none, intent-unstated",
      "intent-unstated,",
      "configured-base-unresolved=",
    ])
      assertIntegrityFailure(
        withIntegrityFields(full, { "Degradation flags": flags }),
        root,
        /flag/,
      );
    assertIntegrityFailure(
      withIntegrityFields(full, {
        "Degradation evidence": '{"intent-unstated":"unclaimed"}',
      }),
      root,
      /one nonempty explanation/,
    );
  });

  // Writes a second selected file into the disposable project and leaves it unread, so only the finding and the disclosed limit decide the verdict.
  it("accepts only PARTIAL for unread changes or a doubtful SHOULD, and only NO for blockers", (test) => {
    const root = createReviewedProject(test);
    writeFileSync(join(root, "src/unread.ts"), "unread fixture\n");
    const full = fullCleanReview(cleanReview(root, 2));
    const cases: Array<[string, string, string | null, string]> = [
      ["chunked-partial, files-not-opened", "partial", null, "PARTIAL"],
      [
        "chunked-partial, files-not-opened",
        "partial",
        "SHOULD:patch",
        "PARTIAL",
      ],
      ["chunked-partial, files-not-opened", "partial", "MUST:patch", "NO"],
      [
        "chunked-partial, files-not-opened",
        "partial",
        "SHOULD:intent-mismatch",
        "NO",
      ],
      ["risk-depth-declined", "partial", null, "PARTIAL"],
      ["risk-depth-declined", "partial", "SHOULD:patch", "PARTIAL"],
      ["risk-depth-declined", "partial", "MUST:patch", "NO"],
      ["missing-types", "coverage-degraded", "SHOULD:patch", "PARTIAL"],
      ["missing-types", "coverage-degraded", "MUST:patch", "NO"],
      // Every changed line was read here; only a whole file was left unopened for context. Unread changes also carry chunked-partial.
      ["files-not-opened", "coverage-degraded", null, "YES WITH CONDITIONS"],
    ];
    // Every other verdict must be refused, so each case proves both the required outcome and its limits.
    for (const [flags, conclusion, tag, expected] of cases)
      for (const verdict of ["YES", "YES WITH CONDITIONS", "PARTIAL", "NO"]) {
        const text = withLimits(full, flags, conclusion, tag).replace(
          "Decision: **YES**",
          `Decision: **${verdict}**`,
        );
        const codes = validateReviewReport(text, root).violations.map(
          (violation) => violation.code,
        );
        assert.deepEqual(
          codes,
          verdict === expected ? [] : ["ship-verdict-contradiction"],
          `${flags} ${tag ?? "clean"} ${verdict}`,
        );
      }
  });

  // Nothing about the code is in doubt here, so a stated skip or a disclosed text search must not lower the verdict.
  it("keeps YES in both forms for an explained skip and a disclosed text search", (test) => {
    const root = createReviewedProject(test);
    const compact = withNoSelectedGates(
      cleanReview(root),
      "skipped (not-approved: approval was declined)",
    );
    const evidence = canonicalReviewJson({
      "callsite-completeness-grep-only":
        "Searched loadConfig as text; no semantic search was available.",
    });
    const searched = withIntegrityFields(compact, {
      "Degradation evidence": evidence,
    }).replace("no degradation flags", "flags=callsite-completeness-grep-only");
    // Each presentation carries the same skip, first alone and then beside the search disclosure.
    for (const text of [
      compact,
      fullCleanReview(compact),
      searched,
      fullCleanReview(searched),
    ])
      assert.deepEqual(validateReviewReport(text, root).violations, []);
    assert.match(
      violationMessages(
        withIntegrityFields(searched, { "Degradation evidence": "{}" }),
        root,
      ),
      /exactly one nonempty explanation per emitted flag/u,
    );
    // A real coverage gap beside the disclosure still needs the full report and a lower confidence.
    const gap = withIntegrityFields(searched, {
      "Degradation evidence": canonicalReviewJson({
        "callsite-completeness-grep-only":
          "Searched loadConfig as text; no semantic search was available.",
        "coverage-degraded": "Dynamic callers of loadConfig were not checked.",
      }),
    }).replace(
      "flags=callsite-completeness-grep-only",
      "flags=callsite-completeness-grep-only, coverage-degraded",
    );
    assert.match(violationMessages(gap, root), /use full output/u);
    assert.match(
      violationMessages(fullCleanReview(gap), root),
      /degradation flags require Conclusion: coverage-degraded/u,
    );
  });
});

/** Give a clean two-file control its disclosed limits and, when a tag is supplied, one active finding. */
function withLimits(
  full: string,
  flags: string,
  conclusion: string,
  tag: string | null,
): string {
  const isUnread = flags.includes("files-not-opened");
  const isIncomplete = flags.includes("chunked-partial");
  const text = withIntegrityFields(full, {
    ...(isUnread && {
      "Files opened in Pass 2": '1/2 (paths: ["src/example.ts"])',
    }),
    ...(isIncomplete && {
      "Source coverage": '["src/example.ts"]',
      Size: "2 files, 2 changed lines (source coverage: 1/2 exactly once)",
    }),
    ...(tag && {
      "Final dispositions": '{"R-001":"confirmed"}',
      Evidence: "1 OBSERVED / 0 INFERRED",
      Verdicts: "1/0/0/0",
    }),
    "Degradation flags": flags,
    "Degradation evidence": canonicalReviewJson(
      Object.fromEntries(
        flags
          .split(", ")
          .map((flag) => [flag, `src/unread.ts is outside ${flag}.`]),
      ),
    ),
    Conclusion: conclusion,
  });
  return tag
    ? text.replace(
        "No findings survived this fixture.",
        `- R-001 [${tag}] **Reject the missing setting** \`src/example.ts\` (search: \`loadConfig\`) - The value is not checked. | Harm: startup uses a missing setting. | Evidence: OBSERVED | Proof: STATIC`,
      )
    : text;
}
