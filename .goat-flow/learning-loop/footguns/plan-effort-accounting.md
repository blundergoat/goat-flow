---
category: plan-effort-accounting
last_reviewed: 2026-12-03
---

**Scope:** Effort accounting in plan artifacts - checklist estimates the parser can strip, forecast and reforecast arithmetic, and Actual time a receipt cannot represent. Other plan, milestone, and review artifact grammar is [plan-artifacts.md](plan-artifacts.md); CLI process behaviour and output streams live in [cli.md](cli.md).

## Footgun: Prose after the last checklist row silently strips that row's estimate

**Status:** active | **Created:** 2026-08-15 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Use `###` headings for checklist phases. A bold label between rows hides the preceding estimate. End each row with `(est: ...)` and put explanatory prose and tables under separate headings.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2027-01-02

**Prevention:** Keep a checklist section to its rows, with `(est: ...)` as the final token of every estimated row, and never append completion evidence after that suffix. Caveats, inventories, and tables go under a dedicated heading outside the parsed checklist; gate evidence goes under `## Mid-implementation evidence`. This applies to every section `readChecklistItems` parses: tasks, proof, and mid-proof. Run `plans check --strict` immediately after editing checklist sections; three errors together with unchanged estimates point at absorbed content, not arithmetic.

**Symptoms:** `plans check --strict` fails on a milestone whose checklist was only ticked, with three errors at once: `proof counted work (N min) does not equal the split component`, `N testing gate item(s) missing an (est: ...) entry`, and `forecast basis declares N agent work units but the plan contains N-1`. The named item visibly still carries its `(est: ...)`.

**Why it happens:** `src/cli/plans-export.ts` (search: `Headings also end an item so nested Testing Gate labels do not swallow its trailing estimate`) runs each item from its checkbox to the next checkbox or heading, so prose after the last row is absorbed into that row's body. `src/cli/plans-effort.ts` (search: `TASK_ESTIMATE_PATTERN`) anchors the estimate regex to the end of the body, so the appended prose pushes `(est: ...)` off the anchor and one insertion yields three errors that never name prose as the cause. A heading terminates an item, which is why prose under the next `##` is safe.

**Incident ledger:** each case exited 0 before the insertion and 1 after, and moving the unchanged text under its own heading restored exit 0.

**2026-08-15:** a one-paragraph caveat under `## Proof` after the last proof row; proof work dropped from 8 to 6 minutes.

**Recurrence 2026-08-16:** A caller-inventory table between task rows; product work 19 to 12, eight forecast units against seven parsed.

**Recurrence 2026-08-18:** An ADR-classification paragraph after the final Tasks checkbox; product work 19 to 17, 14 of 15 units.

**Recurrence 2026-08-23:** One indented evidence bullet after each completed proof row; zero proof minutes, four gates without estimates, 8 of 12 units.

**Recurrence 2026-08-27:** A `Satisfied on ...` sentence after `(est: 2 min proof)`; moving it before the suffix restored the row.

**Recurrence 2026-08-30:** Two checkpoint paragraphs after the sole mid-proof row; proof work 5 to 3, 11 of 12 units.

**Recurrence 2026-11-02:** A reopened-proof caveat after the last proof row, then after the `[HUMAN]` row; first all three errors, then one gate without an estimate. Placing it under `## Proof` before the first row restored exit 0.

**Recurrence 2027-01-02:** Bold phase labels and a routing paragraph between checkboxes hid five task estimates and one mid-proof estimate across two milestones. Using `###` headings for the phases and placing the paragraph under its own heading restored all six estimates. Strict validation then counted 38 and 55 work units without changing any minutes.

---

## Footgun: A partial reforecast fails strict validation, and integer estimates cannot express sub-minute unit rates

**Status:** active | **Created:** 2026-08-19 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Reforecast positive agent-owned estimates together; preserve zero-minute and human-owned items. Reconcile derived `ISSUE.md` bands. While rate-drift advice shipped (through Git revision 64389d44), this also meant copying stated floored rates and naming measured rates in `source:`.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 13 | **Latest occurrence:** 2026-12-02

**Prevention:** When scope changes, reforecast basis, range, headline, category split and every positive agent-owned `(est: ...)` allocation atomically; preserve zero-minute and human-owned items. Validate before timing. Derive ISSUE headline/task bands and forecast rows from saved headers; strict does not check ISSUE. After receipts, reconcile measured-plus-remaining totals; retain issued estimates beside Actual. Use floor/nearest/ceiling for low/likely/high; owner: `src/cli/plans-effort.ts` (search: `function deriveForecastRangeFromBasis`). Keep the issued rates until scope changes. For a new or scope-revised basis, copy the project’s `advised rates:` and record the source, including the measured median when the likely is floored. The current rule lives in `src/cli/plans-check-summary.ts` (search: `function renderAdvisedRates`).

**Symptoms:** `plans check --strict` printed the advisory `reforecast required: ... use 0.61-0.93-1.04 min/unit before implementation`. Updating only `**Forecast basis:**` and `**Forecast range:**` flipped the plan to exit 1 with `forecast range likely (8 min) must equal the Effort estimate total (22 min)`. Measured 2026-08-19 on two release-verification tasks with 9 and 8 units.

**Why it happens:** At Git revision 64389d44, function renderRequiredReforecasts in src/cli/plans-check-summary.ts advised the new rates, but `src/cli/plans-effort.ts` (search: `forecast basis derives`) requires the range to derive from the basis, `src/cli/plans-check.ts` (search: `must equal the Effort estimate total`) requires the headline to equal the range's likely value, and the headline is the sum of integer-only `(est: n min category)` entries in `src/cli/plans-effort.ts` (search: `TASK_ESTIMATE_PATTERN`). With a likely rate under 1 min/unit, N positive integer items cannot sum below N minutes, so the strict shape is unsatisfiable. From 2026-09-20 until rate-drift advice was retired, the advice floored that likely (at Git revision 64389d44, function floorUnallocatableLikely in src/cli/plans-effort.ts). The current scope-change rule is in `workflow/skills/goat-plan/references/milestone-examples.md` (search: `reforecast all estimates before implementation resumes`).

**Incident ledger:**
- **Recurrence 2026-12-02:** During review of a milestone about long proof items, removing the basis from a milestone with 20 reserved proof minutes let a one-minute lower bound pass strict validation. The missing-basis branch skipped the combined-range check. Require a basis whenever a valid fixed-proof row exists, including in default mode. The guard lives in `src/cli/plans-check.ts` (search: `fixed proof requires a Forecast basis`). The regression in `test/unit/plans-effort.test.ts` (search: `const withoutBasis`) exercises both modes.
- **Recurrence 2026-09-14:** The latest receipt recorded 4198 seconds, displayed as 70 minutes, while ISSUE and EXECUTION still used the earlier 3503 seconds / 58 minutes and a 308-minute measured-plus-remaining total. Strict validation exited 0 because `src/cli/plans-check.ts` (search: `loadPlanExportRecords(options.projectPath)`) reads milestone records, not the overview. The unchanged 210-minute remaining allocation yielded 320 displayed minutes before closeout work; receipt extensions require overview reconciliation even when no forecast changes.
- **Recurrence 2026-08-23:** A descriptive basis omitted the canonical semicolon-delimited shape; `forecast basis is not parseable` until rewritten per `src/cli/plans-effort.ts` (search: `FORECAST_BASIS_PATTERN`).
- **Recurrence 2026-08-23:** Headline and product split rose to 21/15 while product tasks totaled 14; assigning one minute to a product task reconciled it.
- **Recurrence 2026-08-23 (second split):** Another reforecast that day had the same 21/15 against 14 mismatch; raising plan/admin overhead from 2 to 3 reconciled it.
- **Recurrence 2026-08-23:** The basis omitted `source:` and product tasks exceeded the split by one minute.
- **Recurrence 2026-08-24:** Intuitive rounding gave a low bound of 5 where the validator floors `6 x 0.80` to 4; `src/cli/plans-effort.ts` (search: `deriveForecastRangeFromBasis`) owns the rounding.
- **Recurrence 2026-08-26:** The basis declared 14 units for 16 counted items with a mismatched high bound; `src/cli/plans-effort.ts` (search: `forecast basis declares`) owns the unit check.
- **Recurrence 2026-08-28:** Activation moved the derived likely value to 36 minutes while `Effort estimate` stayed at 34, failing `src/cli/plans-check.ts` (search: `must equal the Effort estimate total`).
- **Recurrence 2026-09-13:** Expanding repeated skill trials and adding default activation changed the counted work to 35 and 14 units, but a header replacement without multiline matching left the bases at 18 and 13. Strict validation caught both, including `forecast basis declares 18 agent work units but the plan contains 35`; the independent overview check also rejected the stale unit total. Correcting both bases restored 103 units and 277 likely minutes. `src/cli/plans-effort.ts` (search: `forecast basis declares`) owns the reproduced diagnostic. After scripted reforecasts, assert that every intended field was replaced and derive the overview from parsed saved headers before delivery.
- **Recurrence 2026-09-07:** The loud half failed first, `forecast range likely (30 min) must equal the Effort estimate total (33 min)`, and was fixed by cutting three task estimates. Strict validation then passed while four `ISSUE.md` figures stayed stale, because function renderRequiredReforecasts in src/cli/plans-check-summary.ts (at Git revision 64389d44) advised rates without reading any ISSUE band, and the plan's own reconciliation milestone owns that check only at the end of the plan. Recomputing all sixty milestone headers matched every band except the three affected bands: `Whole plan` 1907/913, `Remaining work` 1166/504 and `Shared, disclosure and hooks` 229/103 each needed minus 3 likely and minus 3 product. The same pass exposed an older stale headline claiming 37 unfinished milestones after three tasks completed.
- **Recurrence 2026-11-14:** A plan helper changed a zero-minute human gate to one; strict rejected proof 18 versus 17. Restoring zero resolved it. Evidence: `src/cli/plans-check.ts` (search: `counted work (`).

---

## Footgun: The Actual parser accepts a figure without its category split, and strict validation rejects it

**Status:** active | **Created:** 2026-12-03 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Write every numeric Actual with its product/proof/other split, and run the strict plan check on any Actual wording before putting it in guidance or a trial.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Copy the minutes and split from the receipt's allocated line, then change only the state and the reason. A guidance template for a numeric Actual must show the split slot. Run `plans check --strict` on a real line in that shape before any behaviour trial scores it, and make "the strict check accepts the line" one of the trial's pass conditions. When guidance changes which Actual state a case uses, also replay `plans time start` and `plans time stop --finalize` on a scratch copy: the timer resets or rewrites any line it does not treat as the owner's.

**Symptoms:** Four completed milestones had their Actual rewritten as `retrospective: ~N min agent-time - <reason>`. The lines parsed and rendered in the report, and `plans check --strict` exited 1 with `structured Actual requires a product/proof/other split` for each. A skill trial had already scored a reply in the same split-less shape as a pass, because its criteria read the wording and never ran the checker.

**Evidence:** `src/cli/plans-effort.ts` (search: `const ACTUAL_PATTERN`) makes the split group optional, so the line parses. `src/cli/plans-check.ts` (search: `structured Actual requires a product/proof/other split`) rejects, in strict mode only, any numeric Actual without one, measured or retrospective. The guidance template that hid the slot is in `workflow/skills/goat-plan/references/milestone-examples.md` (search: `### Actual states`).

---

## Resolved Entries

> Historical record. These entries are no longer active traps.

## Footgun: A retrospective Actual is cleared on resume and rewritten as measured on the next finalize

**Status:** resolved | **Created:** 2026-12-03 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before guidance moves a case from one Actual state to another, replay the timer's resume and finalize on a scratch copy of a real milestone.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Replay `plans time start` and `plans time stop --finalize` on a scratch copy whenever guidance changes which Actual state a case uses. A state the timer does not preserve is reset on resume and rewritten on finalize, so the owner's note about missed work disappears without an error.

**Symptoms:** A completed milestone carried `retrospective: ~12 min agent-time (5 product / 7 proof / 0 other)` with a reason saying its first reads were untimed. On a scratch copy, `plans time start` replaced the line with `**Actual:** _`, and `plans time stop --finalize` wrote `measured: ~12 min agent-time (5 product / 7 proof / 0 other) - receipt 723 recorded-unpaused seconds`. The same two commands left an `unavailable:` Actual untouched. A partly timed receipt relabelled this way becomes an eligible sample for advised rates.

**Evidence:** At Git revision 6d375476, function readTimingBudget in src/cli/plans-time.ts counted a declared gap only when the Actual was not numeric. Function actualForReceipt in the same file returned an empty placeholder on a start after a finalized receipt and a measured line on finalize unless that gap was declared. Guidance had just begun sending untimed starts to the retrospective state.

**Resolution:** The timer treats an explicit retrospective marker as a declared gap. `src/cli/plans-time.ts` (search: `OWNER_RETROSPECTIVE_ACTUAL_PATTERN`) holds the rule, and `test/unit/plans-time.test.ts` (search: `keeps an owner's retrospective figure across finalization and resumed work`) proves both transitions leave the line in place. An untagged legacy number is still reset.

---

## Footgun: Matching forecast totals can hide replacement work

**Status:** resolved | **Created:** 2026-09-14 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Bind counted live work to unique saved item identities before accepting residual counts and category budgets.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** For forecast-context work, compare the live description and category to saved identities; require an appended revision for reopened or replacement scope. Reject ambiguous descriptions instead of matching by position or allocated minutes. Redaction fixtures must preserve the same description on both sides of this relation, and JSON escape substitutions must target JSON rather than the live checklist.

**Symptoms:** Completing the remaining export task and reopening the removed parser task preserved counts and category totals, so both checker modes accepted a stale remaining forecast. Adding identity validation also exposed a redaction fixture whose saved description differed from the checklist; its first repair escaped the checklist marker rather than the intended JSON marker.

**Evidence:** At Git revision 64389d44, function collectLiveItemProblems in src/cli/plans-forecast-context.ts validated unique identities across issued records and membership in the current snapshot. At the same revision, the test/unit/plans-effort.test.ts case "binds remaining work to saved identities before accepting matching totals" exercised both checker modes and the appended-revision control, and the case "scrubs context strings in JSON and Markdown while preserving numerical inputs" preserved the matching description through readable redaction. That module was removed with contextual forecasting.

**Resolution:** Saved item identities and revisions were retired. The compatibility case in `test/unit/plans-effort.test.ts` (search: `ignores old declarations and records`) verifies that archived metadata is omitted from both export formats.
