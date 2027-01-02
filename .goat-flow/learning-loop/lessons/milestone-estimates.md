---
category: milestone-estimates
last_reviewed: 2026-12-28
---

**Scope:** Milestone effort estimates - counting work units instead of writing durations, running a new check once before sizing its fixes, phase totals that must derive from their breakdowns, and task sections that hold only estimated work the parser can read. Milestone state and gates are [milestone-accounting.md](milestone-accounting.md). Timing receipt evidence and lifecycle are in [milestone-timing.md](milestone-timing.md).

## Lesson: Estimates written as durations inflate several-fold; estimates counted from work units do not

**Status:** active | **Created:** 2026-08-02
**Severity:** CORRECTNESS
**Decision changed:** Derive an estimate by counting task, proof, and admin units, then converting once; never write an hours figure first and decompose backwards from it.
**Trigger phase:** SCOPE
**Incident count:** 5 | **Latest occurrence:** 2026-08-23
**Merged:** 2026-09-05 - renamed from "Estimates written as durations inflate 10-30x; estimates counted from work units do not"; the measured overestimate in the body is 4.34 times in aggregate and 5.70 times at the median, with single milestones between 5 and 20 times.

**Prevention:**
1. Count positive agent-owned Task, Proof, Mid-proof, and admin entries before writing any minute figure; exclude `[HUMAN]` and zero-minute items. The headline is the result, never the input.
2. Treat any estimate expressed first as hours as unvalidated; decomposing a duration into categories does not convert it into agent-time.
3. Record `<units> agent work units; <low>-<likely>-<high> min/unit low-likely-high; source: <evidence>` in `Forecast basis:`; derive low by flooring (minimum one), likely by rounding, high by ceiling.
4. For a new forecast or an approved scope change, copy the `advised rates:` and source from `plans check`. The checker draws on up to 40 measured project receipts, reports any whole-minute floor and supplies the default when usable history is insufficient. Before writing the first milestone in a plan, check an existing plan in the same project or use the default if none exists. During review of the project-history rates change, an empty plan returned exit 2 before it could print advice. `src/cli/plans-export.ts` (search: `No M*.md milestone files found`) owns that input check.
5. Recount and reforecast before implementation whenever scope changes, preserving the original estimate. Derive an ISSUE task's likely minutes from its milestone forecasts, never the reverse.
6. At activation after prerequisite handoff, classify each unit as fresh, inherited complete, or reconciliation-only; forecast the residual agent work and keep the cold estimate separately.

Evidence anchors: `src/cli/plans-effort.ts` (search: `export function countAgentWorkUnits`) owns the unit definition and (search: `function deriveForecastRangeFromBasis`) the range math; `src/cli/plans-check-summary.ts` (search: `function renderAdvisedRates`) owns the published rates and current fallback. At Git revision 64389d44, function renderRequiredReforecasts in src/cli/plans-check-summary.ts turned three receipt-backed bases into a visible `reforecast required` action that the SKILL.md "Effort estimate (agent-time)" text made block implementation; that rate-drift advice was retired with contextual forecasting.

**What happened:** Two plans authored days apart under the same guidance calibrated in opposite directions. goat-debug-improve budgeted 715 minutes; its two receipt-backed milestones measured 273s and 1043s (0.05x and 0.13x), and its three earlier milestones show the same shape (180/190/120 minutes estimated against 15/10/4 reported). effort-estimation-timing measured 1.54x, 1.13x, and 0.79x, every milestone inside its declared range.

**Root cause:** goat-debug-improve's brief opened with a duration, "9.5-15 hours coding-agent time", and apportioned per-milestone splits from that total, so wall-clock intuition set the scale; effort-estimation-timing carried a `Forecast basis` naming countable units (contract and RED fixtures 7, timing command and safe writer 6, proof cycles 6, administration 2) that summed upward. Counting produces agent-time; converting from hours reproduces human intuition in agent-time units.

**Recurrence 2026-08-09:** Three hook-safety milestones estimated at 150, 165, and 145 minutes measured 28, 29, and 102 (0.19x, 0.18x, 0.70x); across nine receipt-backed samples, duration-first estimates totalled 1,200 minutes against 276.25 measured, 4.34 times actual in aggregate with a 5.70-times median overestimate.
**Recurrence 2026-08-10:** A release-identity closeout forecast 103 minutes from 15 units and measured 1,912 recorded-unpaused seconds (32 minutes, 0.31x), below the 41-minute low bound because prerequisite work had already absorbed the implementation risk.
**Recurrence 2026-08-18:** The change forecast 28 minutes from 11 units at the 1.16-2.54-8.99 min/unit rates `plans check --strict` emitted and measured 190 seconds (0.11x), below the 12-minute low bound; the corpus behind those rates is dominated by playbook-authoring milestones, while the change was prose-only with pre-located spans. The tool's rates stay the default over a hand-picked anchor, but a located-scope milestone should be forecast against comparable located-scope receipts. `src/cli/plans-effort.ts` (search: `FORECAST_BASIS_PATTERN`).
**Recurrence 2026-08-23 (reforecast):** Seven Tasks and three Proof items were counted but the positive `Plan/admin overhead` unit was omitted, so the forecast declared 10 units; strict validation reported 11, producing the 17-39 minute range and 28-minute likely estimate.

**Method comparison:** The nine milestones contained 99 positive agent-owned units. A cold `0.5-2.5-10 min/unit` prior produced a 247.5-minute likely total, 10.4 percent below the measured total, with all nine outcomes inside their derived bands; leave-one-out local rates covered seven of nine with 36.5 percent median absolute percentage error. This is a retrospective backtest, not proof that the next forecast will land. This aggregate is the durable record.

---

## Lesson: Phase totals must be derivable from phase breakdowns

**Status:** active | **Created:** 2026-05-01
**Severity:** CORRECTNESS
**Decision changed:** Run the plan arithmetic gate immediately after writing estimates, then independently derive every ISSUE-level roll-up from the validated milestone headlines.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 10 | **Latest occurrence:** 2026-10-18
**Merged:** 2026-09-05 - moved here from `.goat-flow/learning-loop/lessons/coordination.md`; every recurrence is plan and ISSUE arithmetic, which this bucket owns.

**Prevention:** Derive roll-ups from strictly validated milestone headlines; never transcribe a mental sum. If two totals intentionally differ, name the accounting difference. Recompute a plan-wide total by exact sum over every milestone file rather than adjusting a stale prior total, because strict validation's milestone inventory excludes `ISSUE.md` and cannot catch that drift. Evidence anchors: `src/cli/plans-check.ts` (search: `task estimates`), `src/cli/plans-effort.ts` (search: `forecast basis derives`), `src/cli/plans-export.ts` (search: `function listMilestoneFiles`).

**What happened:** A programme headline estimated 33 weekends while its phases totalled 26. The unexplained gap left scope, overhead and double-counting unclear.

**Root cause:** The roll-up was written independently instead of being derived from its component estimates.

**Recurrence 2026-08-04:** The quality-findings milestone declared 70 minutes as 45 product, 20 proof, and 5 other, while its proof tasks summed to 28; `plans check` rejected it with the category-overrun diagnostic and the estimate was corrected to 78 before implementation continued.
**Recurrence 2026-08-07:** Strict validation confirmed every milestone's internal arithmetic, but the seven-task sum was transcribed as 13.25 hours against validated headlines totalling 815 minutes, about 13.6 hours; a separate cross-artifact pass caught it before delivery.
**Recurrence 2026-08-09:** Expanding the task for a runtime-hook repair added 20 product and 20 proof minutes while the headline split stayed at 140 and 110; strict validation reported counted totals of 160 and 130, and the live estimate was corrected with the original 260-minute baseline kept explicit in Forecast calibration. `src/cli/plans-check.ts` (search: `counted work`).
**Recurrence 2026-08-10:** A release plan used 15 work units and a 12.42-minute high rate, then recorded the high bound as 186 minutes; the deterministic ceiling was 187, and strict validation blocked closeout until the displayed range matched the formula.
**Recurrence 2026-08-14:** Reforecasting three downstream milestones rounded bounds to the nearest integer instead of applying the floor and ceiling rule; strict validation derived `16-42`, `12-32`, and `15-39` against a plan displaying `17-41`, `13-32`, and `15-38`, and the ISSUE roll-up needed recomputation from `45-111` to `43-113`.
**Recurrence 2026-08-17:** The change multiplied 10 work units by a 1.16-minute low rate but transcribed the range floor as 12; strict validation derived 11 and rejected the plan until both the milestone and the roll-up used `11-72`.
**Recurrence 2026-08-26:** After two milestones were trimmed, the 1.17.0 ISSUE headline was adjusted by subtracting only those deltas from a stale prior total; a fresh exact sum over all 53 milestone files measured `557-2,997` likely `1,368`, not `537-3,331` likely `1,338`. Strict validation still passed because its inventory excludes `ISSUE.md`.

**Recurrence 2026-10-17:** The 1.19.0 plan summary retained an accepted milestone's 55 minutes; derive remaining work from open headers.

**Recurrence 2026-10-18:** A preflight-repair forecast used 37 for floor(152 × 0.24) = 36. Strict validation rejected the range before source edits. Use `src/cli/plans-effort.ts` (`deriveForecastRangeFromBasis`).

---

## Lesson: Milestone task sections contain estimated work, not evidence notes

**Status:** active | **Created:** 2026-08-07 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Reserve Tasks for estimated implementation checkboxes and keep each `(est: ...)` entry at the end of its item.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 14 | **Latest occurrence:** 2026-12-12

**Merged:** 2026-09-05 - absorbed three plan-parsing recurrences (2026-07-29, 2026-07-31, 2026-08-21) from `.goat-flow/learning-loop/lessons/audit-contracts.md`, which filed them under artifact scanners.

**Prevention:** Keep `## Tasks` to estimated work items. Put section-wide guidance before the first checkbox or under its own heading, never after the final estimated item; put discoveries in `## Context` and literal gate output in `## Actual evidence`; place a completion note before the terminal estimate. Keep `Plan/admin overhead` as the forecast input, keep measured variance outside the fixed Actual receipt reason, and rerun strict validation after closeout edits. Evidence anchors: `src/cli/plans-export.ts` (search: `function readChecklistItems`) converts every task checkbox into an estimate-bearing record; `src/cli/plans-effort.ts` (search: `const TASK_ESTIMATE_PATTERN`) requires the estimate at the item's end; `src/cli/plans-check.ts` (search: `function collectCoverageErrors`) rejects records without estimates.

**What happened:** The change recorded a completed test-audit result as another checkbox under `## Tasks`; strict validation counted it as implementation work and reported one missing `(est: ...)` entry and a 15/20-minute product mismatch.

**Root cause:** The task section was treated as a narrative checklist, but its checkboxes and terminal `(est: ...)` entries are machine-readable work records feeding estimate coverage and category totals.

**Recurrence 2026-07-29:** `plans check`, dogfooded on its own live plan, failed both milestones with a missing-estimate error although every task carried one: synthetic fixtures used single-line tasks while real milestone tasks wrap across indented continuation lines with the estimate at block end. `readChecklistItems` was reworked so each checkbox owns every line up to the next checkbox or heading. `src/cli/plans-export.ts` (search: `Headings also end an item so nested Testing Gate labels do not swallow its trailing estimate`), `test/unit/plans-export-parsing.test.ts` (search: `parses est entries at the end of wrapped multi-line tasks`).
**Recurrence 2026-07-31:** Human-approval and mid-run evidence continuations were appended after already-final estimate suffixes, so strict dogfood reported each item as unestimated: the checkbox correctly owned the continuation while the estimate parser no longer saw an estimate at block end. Approval moved onto its estimate-bearing line and evidence moved before a final Accounting continuation. `src/cli/plans-export.ts` (search: `An item owns every line until the next checkbox or heading`), `src/cli/plans-effort.ts` (search: `Parse one task line's trailing est entry`).
**Recurrence 2026-08-21:** A testing-gate blocker was written first as an indented sub-bullet and then as a plain paragraph after a task's final estimate; both stayed part of that task, and strict validation reported three coupled errors, a proof total short by one, one unestimated testing item, and forecast work units short by one. Moving the blocker into Context restored validation, because formatting evidence as prose does not end the item. `src/cli/plans-check.ts` (search: `const unestimatedTestingItems =`).
**Recurrence 2026-08-08:** Completion notes were appended after all four task estimates, so the terminal-estimate parser treated every task as unestimated and reported zero counted product minutes against the declared 60.
**Recurrence 2026-08-14:** A strict sweep of four completed hook-command-portability milestones found completion notes after terminal estimates, forecast-only `Plan/admin overhead` fields overwritten with measured time, and an Actual reason extended beyond its fixed grammar; the malformed items undercounted units and totals although the minutes stayed visible to a human.
**Recurrence 2026-08-23:** Closing an abandoned task added a zero-minute proof row with explanatory text inside its estimate field; strict validation rejected it as unparseable, one minute still failed because text followed the terminal estimate, and the two-correction rewind removed the redundant row. `src/cli/plans-effort.ts` (search: `TASK_ESTIMATE_PATTERN`), `src/cli/plans-check.ts` (search: `estimate not parseable`).
**Recurrence 2026-08-23:** A section-wide gate paragraph placed after the final checkbox became part of the last task, so its `(est: ...)` token was no longer terminal and strict validation reported one missing estimate, 11 product minutes against 14, and 7 work units against 8; moving the paragraph above the first checkbox restored all three counts.

**Recurrence 2026-09-13 (details not recorded):** Commit `66587e12` raised the count from 8 to 9 and the latest occurrence to 2026-09-13 without recording what happened.

**Recurrence 2026-09-27:** While consolidating the release plans, a section-wide verification note after the final task made strict validation report 34 product minutes against 37, one missing estimate and 34 work units against 35. Moving the note before the first checkbox restored the terminal estimate. Keep shared guidance outside checklist item bodies; `src/cli/plans-export.ts` (search: `function readChecklistItems`) and `src/cli/plans-effort.ts` (search: `const TASK_ESTIMATE_PATTERN`) own this boundary.

**Recurrence 2026-10-11:** An implementation note after the last task hid its three-minute estimate: strict validation counted 26 product minutes against 29 and 19 work units against 20. Moving the unchanged note into Context restored exit 0. The parser still owns text until the next checkbox or heading; `src/cli/plans-export.ts` (search: `function readChecklistItems`) and `src/cli/plans-effort.ts` (search: `export function readTaskEstimate`) explain the failure.

**Recurrence 2026-10-16:** A milestone closeout appended an indented implementation note after a task's terminal estimate. Strict validation counted 26 product minutes against 28, one unestimated task and 31 work units against 32. Removing the note, already covered by Context, restored exit 0. Plain prose remains part of its checkbox until the next checkbox or heading. Evidence: `src/cli/plans-export.ts` (search: `function readChecklistItems`) and `src/cli/plans-effort.ts` (search: `export function readTaskEstimate`).

**Recurrence 2026-12-07:** A clarity-pass summary, written as a plain paragraph and bullets after the last proof checkbox, became part of that item. Strict validation counted 9 proof minutes against 10, one unestimated testing-gate item and 20 work units against 21. Moving the unchanged summary under the Exit criterion it reports on restored exit 0. Proof sections follow the same rule as Tasks. Evidence: `src/cli/plans-export.ts` (search: `function readChecklistItems`) and `src/cli/plans-check.ts` (search: `const unestimatedTestingItems =`).

**Recurrence 2026-12-12:** A top-level note about running P1 after an estimated task in `1.21.0/M03-cli-upgrade-apply.md` left 25 counted product minutes against 26 declared. Indenting the note under the task restored the count without changing the estimate. See `src/cli/plans-effort.ts` (search: `TASK_ESTIMATE_PATTERN`). The first entry placed this recurrence before the prevention advice. The entry-order check caught it, so keep recurrence notes after the advice and evidence.

---

## Lesson: Run a new check once before estimating the work to pass it

**Status:** active | **Created:** 2026-12-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Count what a new type or lint check finds before writing an estimate for adding it.
**Trigger phase:** SCOPE

**Prevention:** Before estimating work that points a check at code it has never covered, run it once with a temporary config outside the repository. Write the count in the plan. Look at the biggest rule first, because one setting may clear most of the findings. If one milestone can't fix what remains, plan to freeze today's count and block new findings, as `scripts/check-gruff-warning-ratchet.mjs` does for Gruff warnings.

**What happened:** A release plan allowed one minute to add type and lint checks to `test/` and fix what they found. It recorded no count. On 2026-12-28, the settings used for `src/` gave 1,073 type errors in 169 of the 368 TypeScript files under `test/`, and 5,581 lint errors. One rule caused 4,844 of the lint errors: `no-floating-promises` treats `node:test` calls such as `it()` as forgotten promises. Its `allowForKnownSafeCalls` option cleared those and left 737. Work hadn't started, so only the estimate was wrong.

**Root cause:** The size of the fix depended on a number nobody had measured.

**Evidence:** `eslint.config.mjs` (search: `Files under test/ are not linted`), `CLAUDE.md` (search: `are excluded from lint and typecheck`) and `scripts/check-gruff-warning-ratchet.mjs` (search: `stops reviewed Gruff warning debt from growing`).
