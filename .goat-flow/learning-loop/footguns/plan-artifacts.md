---
category: plan-artifacts
last_reviewed: 2026-12-31
---

**Scope:** The grammar and validation of plan, milestone, and review artifacts: evidence fields, proof gates, machine-parsed dependency links, and when a validator runs relative to persistence. Effort estimates, forecasts and Actual time are [plan-effort-accounting.md](plan-effort-accounting.md); CLI process behaviour and output streams live in [cli.md](cli.md).

## Footgun: Strict validation of a new evidence artifact retroactively fails finished plans

**Status:** active | **Created:** 2026-08-02 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Gate an evidence artifact's shape on whether something claims authority from it, not on its mere presence.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 5 | **Latest occurrence:** 2026-08-09

**Prevention:**
1. Before shipping validation for a new artifact, run the checker across every existing plan directory, not only the one the feature was built in.
2. Make the artifact's shape fatal only when a claim or live workflow depends on it: `src/cli/plans-check.ts` (search: `const receiptIsActive`) gates receipt warnings on a `measured` Actual or an active clock, while malformed unclaimed historical receipts stay advisory. Keep the claimed path failing twice over, shape plus reconciliation, so relaxing the unclaimed case cannot weaken it.
3. Once a receipt is live or claimed, reject every table-shaped row that does not match the canonical width and allocate new identifiers after the highest canonical suffix, not the row count: `test/unit/plans-time.test.ts` (search: `rejects timing table rows with extra cells`) and (search: `allocates a new segment after the highest existing suffix`).
4. When adding a parser warning, inspect every consumer that classifies warning text and verify the public command across each receipt state. Keep receipt diagnostics under the stable `timing receipt` prefix until routing uses structured codes, and promote inherently invalid authority such as a non-final summary independently of the live-or-claimed exception: `test/unit/plans-check-lifecycle.test.ts` (search: `const staleSummaryCases`).

**Symptoms:** A milestone that passed strict validation for weeks fails after an unrelated release with five `timing receipt ... inconsistent` errors, although its Actual is `retrospective` and cites no receipt.

**Recurrence 2026-08-03 (seven-cell row):** A seven-cell timing row was silently skipped.

**Recurrence 2026-08-03 (suffix reuse):** A receipt holding `S01` plus `S03` allocated `S03` again.

**Recurrence 2026-08-04 (summary diagnostic):** A receipt-summary diagnostic was ignored because it lacked the `timing receipt` prefix; after that fix, paused and incomplete receipts still exited 0 because general warnings become fatal only for a live clock or claimed Actual.

**Why it happens:** `src/cli/plans-time-receipt.ts` (search: `export function parseTimingReceiptMarkdown`) requires a `State` column and a `**Receipt state:**` header that hand-written receipts predate. `src/cli/plans-check.ts` (search: `function isValidationWarning`) routes receipt diagnostics by `warning.startsWith("timing receipt")`, so message text is part of the contract, and it once promoted every matching warning regardless of whether any Actual cited the receipt. `readTimingDataColumns` treated a wrong-width table row as prose, and `nextSegmentId` derived identity from `segments.length`.

**Recurrence 2026-08-09:** A hand-finalized receipt closed every segment but omitted `Recorded seconds` and `Allocated minutes`, so strict checking rejected the measured Actual. Use the canonical finalize transition or include the complete summary: `src/cli/plans-time-receipt.ts` (search: `finalized timing receipt requires a summary`) and `src/cli/plans-check.ts` (search: `measured Actual requires a finalized embedded Timing Receipt`).

---

## Footgun: Markdown proof gates can promote hidden examples into authority

**Status:** active | **Created:** 2026-08-03 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Validate structural evidence against rendered Markdown semantics and exact documented field values, then pair every exclusion fixture with a visible-content control.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 13 | **Latest occurrence:** 2026-09-14

**Prevention:**
1. Pair every Markdown exclusion change with two regressions: hidden headings and fields stay hidden, and visible structure immediately after the construct keeps its offset. Cover complete custom tags that open CommonMark type-7 blocks and a control proving they do not interrupt a paragraph.
2. Treat comment markers inside balanced inline-code spans and backslash-escaped openers as visible code while masking real comments. Carry delimiter state across lines, including a line that closes one span and opens another, and test odd and even backslash parity: `test/unit/plans-export.test.ts` (search: `keeps backslash-escaped HTML comment openers visible`) and (search: `tracks a new multiline code span after closing one on the same line`).
3. Compare indentation relative to the active list marker before classifying an indented leaf block: `test/unit/plans-export.test.ts` (search: `preserves visible list continuations while masking nested list code`).
4. Match compact proof receipts to their canonical documented values, enforce every safety invariant in both full and compact shapes, and parse numeric size claims: require `chunking=accepted` above 20 files or 3,000 changed lines, bind the size unit to the Scope snapshot, and bind each file count to the opened-file coverage denominator.
5. Parse classification tags only from valid finding prefixes, give each active ID one provenance class, distinguish absent optional maps from explicit null, and match whole disclosed paths.
6. Re-run both the shared masker tests and the consuming proof-gate tests: `test/unit/plans-export.test.ts` (search: `masks type-7 custom-tag blocks without hiding later visible structure`) and `test/unit/review-validate.test.ts` (search: `rejects structural review evidence inside a type-7 HTML block`).

**Symptoms:** A review report with every required field inside a raw `<pre>` block passed validation.

**Recurrence 2026-08-03 (inline-code token):** A balanced inline-code span containing `<!--` entered comment state and hid later fields.

**Recurrence 2026-08-03 (escaped opener):** A visible `\<!--` later did the same.

**Recurrence 2026-08-03 (type-7 tag):** A complete `<x-review>` tag opened a type-7 block whose hidden fields stayed authoritative.

**Recurrence 2026-08-03 (compact grammar):** The compact Review Integrity grammar accepted `risk-depth-declined` while returning `isRiskDepthDeclined: false`.

**Recurrence 2026-08-04 (continuation line):** The first multiline fix lost state on a continuation line that closed one code span and opened another.

**Recurrence 2026-08-07 (list continuation):** Four source spaces after a blank line under `- context` were read as top-level indented code and suppressed a visible `TODO`.

**Why it happens:** `src/cli/rendered-markdown.ts` (search: `export function maskNonRenderedMarkdown`) is a source-aligned masker, not a full Markdown parser, so every omitted exclusion form can grant hidden examples authority or suppress visible evidence. `src/cli/review-validate-common.ts` (search: `const COMPACT_INTEGRITY`) accepted any non-empty degradation text although the documented compact form permits only `no degradation flags`, and the first chunking repair checked that a terminal state was named without parsing the Size claim.

**Recurrence 2026-08-31 (compact chunking):** The compact clean-review grammar accepted a 21-file, 4,000-line Scope with no chunking state (`compact oversized report: PASS`), fixed by requiring the Scope line to end in `chunking=no|none|accepted`: `src/cli/review-validate-common.ts` (search: "COMPACT_CLEAN_REVIEW_FIELDS") and `test/unit/review-validate.test.ts` (search: "requires a terminal chunking state in compact clean reviews").

**Recurrence 2026-08-31 (full-report size):** A full report at 21 files and 4,001 lines still passed with `chunking=none` because Size was arbitrary text; both counts are now parsed: `src/cli/review-validate-common.ts` (search: "reviewScopeExceedsChunkLimit") and `test/unit/review-validate.test.ts` (search: "requires accepted chunking when completed scope size exceeds either limit").

**Recurrence 2026-08-31 (size units):** A worktree report could relabel 4,001 changed lines as clusters and zero the count; units are now bound to the Scope source: `src/cli/review-validate-integrity.ts` (search: "validateFullSizeUnit") and `test/unit/review-validate.test.ts` (search: "binds full-report size units to diff or area scope").

**Recurrence 2026-08-31 (coverage denominator):** Size and opened-file coverage were independent, so two scoped files beside `1/1` or `2/1` coverage passed; each file count now binds to the coverage denominator: `src/cli/review-validate-integrity.ts` (search: "validateCoverageManifest") and `test/unit/review-validate.test.ts` (search: "binds opened-file coverage to the declared review size").

**Recurrence 2026-09-06 (follow-up):** Provenance tags in prose changed counts, conflicting prefix classes credited one ID twice, and null optional maps passed.
Formatted empty sample exclusions and a different filename containing the missing path also passed; a literal `anchor=` filename in disclosure metadata falsely failed.
`src/cli/review-validate-common.ts` (search: `readFindingPrefixTags`; `disclosureNamesPath`) and `src/cli/review-validate-sections.ts`
(search: `validateAreaSampleBoundary`) retain the boundaries. `test/unit/review-command-parser.test.ts` (search: `review CLI metadata boundaries`)
and `test/unit/review-validate-integrity.test.ts` (search: `retains all five selected files`) exercise valid controls and specific refusals.

**Recurrence 2026-09-14:** Removing a forecast method's whole source line also removed an attached multiline comment opener. The section parser then treated commented Forecast records and Tasks headings as live input. At Git revision 64389d44, function maskForecastMethodLines in src/cli/plans-forecast-context.ts kept the comment opener at column zero with its remaining source, and the test/unit/plans-effort.test.ts case "keeps multiline comments attached to forecast methods hidden" checked the original failure, a standalone-opener control, both checker modes and a Markdown round trip; that module was removed with contextual forecasting. The export parser now handles these lines in `src/cli/plans-export.ts` (search: `function omitRetiredMethodLines`). Preserve delimiter state when transforming source before another Markdown parse.

---

## Footgun: Re-homing a milestone breaks the machine-parsed `Depends on` field

**Status:** active | **Created:** 2026-08-07 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Cross-train dependency pointers go in a separate `**Dependency note:**` line, never in `**Depends on:**`.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-10-20

**Prevention:** Keep `**Depends on:**` machine-parseable, `none` or local `Mnn` ids only, with the moved-from path, rationale, and cross-train ordering on a following `**Dependency note:**` line. A standalone card may omit dependencies, but after moving it into a multi-milestone plan, declare `none` or local predecessor IDs explicitly. After a move, re-run `plans check --strict` on the destination and every source train; a train already failing for unrelated reasons needs an error-count comparison, not a pass/fail read. Leave a pull-forward note at the top of the source `ISSUE.md` or `README.md` so surviving bare `Mnn` labels still resolve. Adding an effort estimate to an older Archetype-format milestone also obliges per-task and per-gate `(est: ...)` entries that sum to the declared split.

**Symptoms:** Moving a milestone between plan directories and repointing the trains that referenced it makes `plans check <dir> --strict` exit 1 with `dependencies must be \`none\` or comma-separated local milestone IDs`. Measured 2026-08-07 while pulling work from two later release plans into the 1.16.0 plan: the first was strict-clean beforehand and its only failures were the two edited dependency lines.

**Why it happens:** `src/cli/plans-check-structure.ts` (search: `function readDependencies`) accepts only `none` or `/^M\d+(?:\s*,\s*M\d+)*$/` because the field feeds cycle detection. A path, a parenthetical, or `and shipped ...` fails the regex and the milestone contributes no edges. Two adjacent gates fire from the same edit: declaring `**Effort estimate:**` on an older-format milestone requires reconciled `(est: ...)` entries, and a `## Scope ...` heading beside `## Scope Discipline` trips `conflicting scope representations`.


**Recurrence 2026-10-20:** Moving the deprecation-notice card from a single-milestone plan into the release train exposed its omitted dependency field. Strict validation reported `missing dependencies for a multi-milestone plan`; adding `**Depends on:** none` retained its independent scheduling and cleared the error. The receiving release join names the moved card separately. Evidence: `src/cli/plans-check-structure.ts` (search: `missing dependencies for a multi-milestone plan`), whose `requiresField` branch distinguishes a single card from a larger plan.

---

## Footgun: An approved scope can name a file whose size budget cannot accept one more line

**Status:** active | **Created:** 2026-08-30 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Measure every file a milestone names as the owner of added cases against its configured size gate during planning, and record the headroom, before that scope is approved alongside a no-new-files constraint.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-09-13

**Prevention:** When a Scope names an existing file as the owner of new cases, measure its configured size gate and record the headroom before approval. Zero or unknown headroom needs an approved split or another named owner. Raw line count is not the gate's metric. Use baseline stdin or an equivalent scoped check; any temporary baseline copy must stay outside the repository. Leave room for fixture repairs, and never suppress or retune the rule to fit the change.

**Symptoms:** A milestone implements exactly what its Scope names, and the required post-edit analyzer run reports a new error-severity size finding on that same file. Both constraints are approved and cannot both hold, so implementation stops for a human gate after the work exists.

**Why it happens:** `.gruff-ts.yaml` (search: `size.file-length`) sets `threshold: 1000` at `severity: error` over substantive lines, and a compliant file returns no finding and therefore no headroom reading, so planning has no signal short of measuring.

**Evidence:** Measured 2026-08-30 at `cd676a8e069c72e4515eec0ce5c87d221e8b1a5c` in 1.17.0: `test/unit/quality-report-contract.test.ts` was 1,140 raw lines with no finding, and bisection showed one appended substantive line trips the rule. The write list named that file as owner of three RED cases beside "No new source or test file", so the user approved splitting into `test/unit/quality-report-contract-audit.test.ts` (search: `quality report contract: audit evidence`). **Recurrence 2026-08-30 (second trip):** Repairing a fixture the split exposed cost 14 substantive lines and put the file back to 1,014; `src/cli/prompt/compose-quality-common.ts` (search: `appendHookCoverageSummary`).

**Recurrence 2026-09-13:** New forecast-record cases pushed `test/unit/plans-export-parsing.test.ts` above the configured substantive-line limit. Moving those additions to the already approved “plans export: forecast context” suite in test/unit/plans-effort.test.ts at Git revision 64389d44 restored the parser test file to its starting bytes; the six new cases and existing parser coverage passed together. Check owner headroom before placing new cases, including fixture and comment costs.

---

## Footgun: Release boundary approval goes stale when HEAD moves at the human gate

**Status:** active | **Created:** 2026-08-30 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Re-establish HEAD, status, destination contents, and the exact scripted write set after every release boundary wait; obtain fresh approval when any candidate input or path membership changed.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:** Treat release boundary approval as bound to the recorded commit and candidate inventory, not as a lease over later repository state. On resume, compare HEAD and status with the approved receipt, re-read every manual destination, and rerun the bump preview from the new commit. Preserve work that now satisfies a task; if candidate bytes or write-set membership changed, present the replacement baseline and wait for approval before writing.

**Symptoms:** A release bump with a clean, approved path list resumes against different bytes. Applying the prepared manual patch conflicts with content the user already committed, and a previously previewed bulk writer would attribute its results to the wrong candidate.

**Why it happens:** The human gate and the repository are independent state machines. The user may commit in-scope work while the milestone is paused, but the milestone's recorded HEAD, starting dirty paths, release ledger, and bump preview do not advance with it.

**Evidence:** The user committed the prepared changelog and review fixes during the release boundary wait. Revalidation found replacement HEAD `406eddd0e8ce0de19c385b61520d512b5530037a`, and the planned changelog edit no longer applied because `CHANGELOG.md` (search: `## v1.17.0`) already carried the section. A fresh isolated bump preview at that HEAD still produced the approved 164-path set, so the user reapproved the replacement baseline before `scripts/bump-version.sh` (search: `# Updated files:`) ran.

---

## Footgun: A plan rule that ticks a narrowed task only after gate acceptance collides with the checker, which closes every gate state to open tasks

**Status:** active | **Created:** 2026-09-11 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Decision changed:** Hold a milestone with a human-pending scope narrowing at `in-progress` for its gate, say so in the closeout note, and tick the narrowed task and complete the milestone in one transition after acceptance; do not try `testing-gate` or `human-verification-pending` with the task open.
**Trigger phase:** VERIFY
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-12-31

**Prevention:** Before setting a gate status, count open `- [ ]` implementation tasks; if a plan rule keeps one open pending the human's acceptance of a narrowed scope, present the gate from `in-progress` and record the hold reason beside the Exit line. Strict validation stays green because `in-progress` is the only active state that tolerates open tasks.

**Symptoms:** `plans check --strict` printed `human-verification-pending milestone has open implementation tasks`, then `testing-gate milestone has open implementation tasks`, after the change deferred part of a task's scope and left that task open, as the plan's instructions required until the human accepted the narrowed scope.

**Why it happens:** `src/cli/plans-check.ts` (search: `open implementation tasks`) treats both gate states as implementation-complete, while the plan's scope-creep rule makes ticking conditional on the human decision the gate exists to obtain. The two rules are on the same axis and the checker is the enforced one.


**Recurrence 2026-09-16:** During hook-disable design, the strict checker rejected a move to testing-gate while the contract and downstream-scope implementation tasks were still open. Approval of the diagnosis was not acceptance of the unfinished contract. Keep the milestone in-progress for that review, pause timing before the human wait, and close tasks only when their full conditions hold. The owning enforcement remains src/cli/plans-check.ts (search: "open implementation tasks"); status selection cannot substitute for task completion.

**Recurrence 2026-12-31:** The Clarity comparison and handoff records were still open under Tasks when I moved the milestone to `testing-gate`. Strict validation rejected the move and passed again at `in-progress`. Count unfinished reporting tasks too, even when the trials have finished. See `src/cli/plans-check.ts` (search: "function collectTestingGateErrors").

---

## Footgun: A heading that starts with a milestone section name counts as a second copy of that section

**Status:** active | **Created:** 2026-09-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Name added milestone notes with a heading that does not begin with a section name, such as `## Forecast revision <date>` rather than `## Scope revision`.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-10-03

**Prevention:** Before adding a `##` heading to a milestone, check that it does not begin with Objective, Scope, Proof, Stop / rescope or another section name followed by a space. Write the stop condition once: either a dedicated `## Stop / rescope` section or a compact `Stop/rescope if` line under Exit, never both. Run `plans check <plan-dir> --strict` after adding any heading.

**Symptoms:** On 2026-09-19 a milestone gained a `## Scope revision` section to record an approved scope change. `plans check --strict` then failed with `conflicting scope representations`, and renaming the heading to `## Forecast revision 2026-09-19` cleared it. A scratch copy reproduced it: the same milestone file without the heading lacked that error, and appending `## Scope revision` added it.

**Why it happens:** `src/cli/plans-export.ts` (search: `function readMilestoneSectionMatches`) matches a section when its heading equals an alias or starts with the alias and a space. More than one match is reported as a conflict (search: `function readFieldOrSectionMarkdown`). Objective, Scope, Proof and Stop / rescope all read through this helper.

**Recurrence 2026-10-03:** Two new Standard milestones in the 1.18.0 follow-up wave kept a dedicated `## Stop / rescope` section and also ended Exit with a compact `Stop/rescope if` line. `plans check --strict` failed with `conflicting stop representations` for both, and folding each section into its Exit line cleared it. `src/cli/plans-export.ts` (search: `function hasStopRepresentationConflict`) counts a dedicated stop section plus an Exit stop line as a conflict.

## Resolved Entries

> Historical record. These entries are no longer active traps.
