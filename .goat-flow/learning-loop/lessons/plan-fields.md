---
category: plan-fields
last_reviewed: 2026-12-31
---

## Lesson: Work out every number in one error report from the same inputs

**Status:** active | **Created:** 2026-12-22
**Decision changed:** When a check starts printing a correction, derive the errors beside it from the corrected values too, and name every other value the author must change.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Make one realistic mistake of each kind in a copy of a real plan. Follow the printed text literally until the check passes, and read every error shown beside the correction.

**What happened:** `plans check` printed a corrected forecast range, but the next error still used the author's wrong item count and called that range wrong. The output also left out the total that the headline had to reach, so an author could loop between two errors. My tests looked only at the printed lines and passed. A reviewer who followed the output as an author found both. `src/cli/plans-effort.ts` (search: `so this message never disagrees with the finished lines`), `test/unit/plans-check-forecast.test.ts` (search: `works out a second problem from the plan's own item count`).

---

## Lesson: Copy machine-parsed forecast fields without shortening their grammar

**Status:** active | **Created:** 2026-10-18
**Incident count:** 4
**Latest occurrence:** 2026-12-31
**Decision changed:** Copy the forecast field's canonical grammar before writing a milestone, then run strict validation before starting its timer.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep required timing phrases intact even when shortening surrounding prose. `src/cli/plans-effort.ts` (search: `FORECAST_RANGE_GRAMMAR`) owns the accepted forecast-range shape.

**What happened:** The first strict check for the preflight performance work rejected a forecast range that omitted the required phrase describing its recorded milestone timeline. Restoring that phrase made validation succeed before the timer started.

**Root cause:** A machine-parsed field was shortened as ordinary prose without checking its literal grammar.

**Recurrence 2026-10-18:** A CI milestone draft put procedure paragraphs after each final task. Strict validation reported one task missing an estimate in each milestone, with product totals and work-unit counts short by that item. `src/cli/plans-export.ts` (search: `readChecklistItems`) treats text through the next checkbox or heading as the task body; `src/cli/plans-effort.ts` (search: `TASK_ESTIMATE_PATTERN`) requires the estimate at the end. Move free-standing procedure text before `## Tasks` or into another existing section; do not change the totals or parser to conceal the missing estimate.

**Recurrence 2026-10-25:** Rewriting the `What problem are we solving` and `Who benefits and how` lines of four 1.19.0 milestones produced three that strict validation rejected for length. `src/cli/plans-check-structure.ts` (search: `plain-language section`) requires 70-120 characters per line, measured when the plan was checked on 2026-10-25. Measure each rewritten one-liner against that window before saving, and run the strict check before any dependent edit; the same checker also rejects internal identifiers in those lines.

**Recurrence 2026-12-31:** A scope amendment put three sentences and 182 characters in the problem summary and 126 characters in the benefit summary. Strict validation rejected both. Shortening each summary to one sentence in the 70–120 character band made the same check exit 0. `src/cli/plans-check-structure.ts` (search: "collectPlainLanguageSectionFindings") checks both sentence shape and length.

## Lesson: Read a plan patch's applied history before trusting its hash or checker

**Status:** active | **Created:** 2026-10-21
**Decision changed:** Apply a prepared plan patch to a scratch copy and read every changed forecast-history block before applying it to the live milestone.
**Trigger phase:** ACT
**Caught at:** ACT

**Prevention:** A recorded after-hash proves only that the patch reproduces the bytes it was prepared to produce. Strict plan checking does not compare prose history blocks with the forecasts they claim to preserve. Preview the applied text, confirm each older record still sits under its own heading, and add a new history block rather than editing an existing one. At Git revision 64389d44, the “never overwrite the original” rule in workflow/skills/goat-plan/references/milestone-examples.md governed saved forecast revisions.

**What happened:** A 1.19.0 forecast amendment matched its recorded after-hash and passed strict validation. Its applied text put the new 107-minute forecast, with a 51-335 range that disagreed with the live 50-336 header, in place of the original 85-minute record under the 2026-10-17 heading. It also merged the 68- and 85-minute records under the new 2026-10-21 heading. A scratch-copy preview caught it before application, and both blocks were restored afterwards. A strict check of a plan copy holding the scrambled milestone also exited zero with no milestone warning.

**Root cause:** The author treated hash reproduction and a passing checker as proof that preserved history was intact. At Git revision 64389d44, saved forecast revisions were machine-checked only in the JSON `## Forecast records` section (src/cli/plans-forecast-context.ts, message "Forecast records requires exactly one JSON fence"); a prose history block in a text fence had no equivalent check. That module was removed with contextual forecasting.
