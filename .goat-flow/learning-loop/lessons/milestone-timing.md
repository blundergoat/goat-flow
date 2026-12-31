---
category: milestone-timing
last_reviewed: 2026-12-29
---

**Scope:** Milestone timing receipts - prospective measurement, category changes, activation and finalization. Plan state and release accounting are in [milestone-accounting.md](milestone-accounting.md); estimates are in [milestone-estimates.md](milestone-estimates.md).

## Lesson: Show what the recorded time tells the user about the forecast

**Status:** active | **Created:** 2026-12-03 | **Evidence:** OBSERVED
**Decision changed:** At handoff, compare the issued forecast with the time the receipt can support and name the missing work.
**Trigger phase:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-12-03

**Prevention:** Give the likely estimate, the attributable minutes recorded, and any known gap together. Whenever the receipt holds attributable work, write the Actual itself as a figure in minutes and keep `unavailable` for work with no honest figure. When the only gap is omitted work, the recorded time is a lower bound. Crossing the likely estimate already establishes an overrun against that estimate. Finishing the recording below it leaves the outcome open. If the clock ran through an idle period, qualify the affected span before making either comparison. Use complete measured totals to set future rates.

**What happened:** The user asked whether estimates had improved. In the 1.20.0 plan, the timing-reminder milestone had a 30-minute likely estimate and 3,883 recorded seconds, with initial intake missing. I emphasized that its Actual was unavailable and recommended pausing a clean-up milestone to collect three clean receipts. The user had to ask what goal I was pursuing. The timing-reminder milestone had already recorded about 35 minutes more than budgeted, even before counting intake. A milestone about long proof items recorded about 12 minutes against 50 estimated and also missed intake. Its final variance was unknown.

**Evidence:** `src/cli/plans-check-summary.ts` (search: `renderMilestoneLine`) prints the state and reason for an unavailable Actual. In the same file, `renderUnmeasuredTimingSuffix` sums closed spans for the plan and `readCalibrationDisposition` checks eligibility for rate calculations. Those functions answer different questions. Exclusion from calibration still leaves the recorded evidence available for the individual handoff.

**Recurrence 2026-12-03:** Asked to make estimates and recorded times more practical, I proposed keeping `unavailable:` in front of the recorded minutes because the checker reads that state word. The user asked for the Actual to give minutes and for practical use ahead of technical correctness. The file format already accepted an after-the-fact figure, and only measured figures feed rates. The guidance now gives recorded minutes as a retrospective figure. `workflow/skills/goat-plan/references/milestone-examples.md` (search: `A usable figure outranks a fully justified non-answer`) states the rule; `src/cli/plans-effort.ts` (search: `readNumericActualState`) keeps such figures out of the measured state.

---

## Lesson: Actual time must come from prospective active-time segments

**Status:** active | **Created:** 2026-08-02
**Severity:** CORRECTNESS
**Decision changed:** Start a timestamped timing receipt before milestone work; never reconstruct Actual from planned task estimates.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 18 | **Latest occurrence:** 2026-12-31

**Prevention:**
1. Start the receipt before the first in-scope action and tag the segment with its main work. Pause for human input, interruptions, unrelated work, inactive transitions and passive waits expected to exceed about five minutes. Leave the timer running through short machine waits and foreground checks. Restart before collecting or scoring results. Change categories with `plans time stop` followed by `plans time start --category`.
2. Preserve raw seconds in the milestone and round once when rendering Actual; the category split comes from segments, not task weights.
3. Under Actual, list the kind, count and observed elapsed time of long waits and delegated runs on one `Waits:` line. Parallel effort stays outside the owner's total.
4. If timing was not started prospectively, label Actual a low-confidence retrospective estimate; never call it measured or derive it from the plan.
5. Calibrate in minutes per work unit. Copy the `advised rates:` line from `plans check`, which draws on eligible measured receipts and reports the default below three samples.
6. Pass the exact milestone-file path to timing commands, set exactly one rendered status to `in-progress` or `testing-gate` before `plans time start`, and copy the canonical `unavailable: <reason>` Actual grammar exactly when no receipt exists.
7. Finalize only after strict plan validation and the required learning-loop and index closeout; a finalized receipt that excludes later correction work must not stay measured: resume the clock for the correction, or label the figure retrospective and name the excluded work.

Evidence anchors: `workflow/skills/goat-plan/SKILL.md` (search: `Successful AI proof records`) defines the handoff requirement; `src/cli/plans-effort.ts` (search: `renderActualLine`) renders the recorded value but cannot create timing evidence.

**What happened:** A completed goat-debug planning milestone recorded `~225 min` as Actual by summing reconstructed product, proof, and other buckets; the user challenged it because the work felt closer to minutes than hours, and with no timestamps neither figure was measurable.

**Root cause:** Planned effort, active wall-clock time, aggregate multi-agent effort, command duration, and human waiting were treated as one quantity, and task estimates were reused as observations.

**Recurrences 2026-08-10, 2026-08-17, 2026-08-24, 2026-08-30 (span open across a yield):** Four milestones left a span open while control was elsewhere, and each had to be discarded rather than corrected by subtracting an inferred idle duration. A hook-coverage receipt stayed open overnight across approval pauses. Another receipt stayed open across a human approval wait. Another receipt stayed open across an inactive gap until a normal stop counted 30,762 seconds, where restoring the last pre-stop state and using `--discard-open` preserved the valid 933. Another receipt stayed open across three backgrounded verification runs, so about twenty minutes of suite and preflight wall-clock shared one span with reading and reconciliation, and the same flag preserved 3,038 seconds. A human gate, an inactive gap, and a backgrounded command are all yields: stop before yielding. `src/cli/plans-time.ts` (search: `receipt contains a discarded open span`).
**Recurrences 2026-08-23 and 2026-08-28 (finalized before the gates):** One task finalized a 465-second receipt before strict validation and learning-loop closeout, and strict validation then rejected an added proof row twice. Another task finalized a 2,529-second receipt before the plan-wide check found it and a paused task simultaneously active. Both receipts exclude the correction and index work that followed, so both label Actual incomplete. `src/cli/plans-check-structure.ts` (search: `multiple active milestones`).
**Recurrence 2026-08-09 (details not recorded):** Commit `38f99235` raised the count from 1 to 2 and the latest occurrence to 2026-08-09 without recording what happened.

**Recurrence 2026-08-14:** `plans time start` ran while the rendered status was still `not-started`, and the CLI rejected the clock before writing a segment. `src/cli/plans-time.ts` (search: `Timing Start requires exactly one rendered Status field`).

**Recurrence 2026-08-10 (file path):** `plans time stop` was given a display identifier instead of the milestone-file path and rejected it. `src/cli/plans-time.ts` (search: `requires an M*.md milestone file`).
**Recurrence 2026-08-17 (grammar):** The abandoned task’s Actual read `unavailable - timing was never started`; strict validation rejected the separator until the canonical `unavailable: timing was never started` form. `test/unit/plans-effort.test.ts` (search: `unavailable: timing was never started`), `test/unit/plans-export-parsing.test.ts` (search: `rejects Start with`).

**Recurrence 2026-09-16:** One milestone left a product timing segment open across an interrupted session. Recovery used `plans time stop --discard-open`, preserving the closed segments and marking Actual incomplete. Human acceptance cannot turn this into a measured calibration sample or a scored prospective case; rerun the outcome check and keep the invalid case visible. `src/cli/plans-time.ts` (search: `receipt contains a discarded open span`) owns the incomplete Actual; `src/cli/plans-check-summary.ts` (search: `function readCalibrationSample`) excludes non-measured outcomes.

**Recurrence 2026-09-18:** During quality follow-up, `plans time switch` exited 2 before changing the receipt. The documented stop/start sequence succeeded, preserving the original timestamps without backfill. Read the command grammar before scripting a transition: `src/cli/cli-parser-positionals.ts` (search: `parsePlansTimePositionals`) accepts only start, stop and status; `workflow/skills/goat-plan/references/milestone-examples.md` (search: `Change category`) gives the sequence.

**Recurrence 2026-09-20 (finalized before the gates):** The forecast study finalized a 1,420-second receipt before comparing its segments with the work done. The Actual correction, two lesson recurrences, the index and check re-runs and a final preflight all followed, so they sit outside the receipt. A background preflight had also shared the last proof span with foreground reading. Actual reads `unavailable`.

---

**Recurrence 2026-10-16:** During the canonical-contract cleanup, owner reads, a touched-file check and a contract replay ran after a sample segment stopped and before timing resumed. The receipt therefore omits real work. Preserve its raw seconds, label Actual incomplete, and exclude it from measured calibration. Resume the appropriate category before follow-up reads or checks, even when a scope decision is approaching. `src/cli/plans-effort.ts` (search: `renderActualLine`) renders receipt totals; it cannot recover unrecorded intervals.

**Recurrence 2026-12-20:** The owner accepted a milestone and asked for a fixture change in the same message. The agent read the milestone rules and the tool's parser and telemetry source, then amended the plan, all before restarting the clock. Session timestamps bounded the missed span at about 4.5 minutes, so Actual became retrospective with that time added. When a requested change reopens a milestone, restart timing before the first read for it.

**Recurrence 2026-12-28:** I changed the status to `testing-gate` and tried to start proof while the product timer was still running. `startReceipt` in `src/cli/plans-time.ts` rejected the second start. I checked the open segment with `plans time status`, stopped it and started proof at the same recorded second. Changing the milestone status leaves the timer running.

**Recurrence 2026-12-31:** Starting proof while product was still open returned exit 2. Stopping product first preserved its 62 recorded seconds, and proof started at the same recorded second. `src/cli/plans-time.ts` (search: "Timing Receipt already has an open segment.") rejects the second start before writing a segment.

## Lesson: A running receipt makes a wrong category split look measured

**Status:** active | **Created:** 2026-08-02 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Keep a fully timed total measured when edits and checks share a segment. Explain the approximate category split on a separate Actual note.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 9 | **Latest occurrence:** 2026-12-02

**Prevention:** Before finalizing, compare the recorded spans with the work actually done. Tag each segment with its main work. If the clock covered the edits and checks that shared a segment, keep the measured total and its recorded allocation. Explain the approximate split on a separate `Actual note:` line. If a fix preceded the timer and its duration is unknown, give the recorded minutes as a `retrospective` floor ("at least") and name the untimed fix. Use `unavailable:` only when the clock recorded nothing usable.

**What happened:** The timing implementation left a product span open through implementation and verification. Its finalized record reported 1112 product / 99 proof seconds within a correct 1354-second total. Strict validation accepted the internally consistent categories, although much of the product span contained proof.

**Root cause:** The timer stamps the selected category; it cannot infer what work occurred inside the span.

**Recurrences 2026-08-04, 2026-08-09, 2026-08-14:** The quality-findings milestone left tests, hook corpora, benchmarks and contracts under product; its split was excluded from calibration. Another receipt covered debug evaluations and proof until challenged after 1,604 seconds. The code-quality work mixed edits and verification without recoverable boundaries, so its span was discarded and Actual marked incomplete. The discarded-span path is in `src/cli/plans-time.ts` (search: `receipt contains a discarded open span`).

**Recurrence 2026-09-07:** Three tasks recorded 999, 342 and 94 seconds entirely as product despite verification. Their corrected records preserve elapsed totals and timestamps but exclude unavailable category allocations from measured calibration.

**Recurrence 2026-09-20:** The forecast study wrote a lesson and regenerated the indexes inside a product span, ran a failing-first test inside another, and compared segments with actions only after `--finalize`. The 1,420-second total stands, Actual reads `unavailable`, and the milestone gives calibration no sample. The bookkeeping task sat between product tasks in the plan, which is where the switch was missed.

**Recurrence 2026-09-20:** The next milestone switched category at every planned boundary and compared its segments before finalizing, and still mixed one span: a preflight warning arrived mid-proof, and the lesson note that caused it was moved to another bucket without leaving the proof span. A fix that a proof run asks for is its own boundary. The total stands and Actual reads `unavailable`.

**Recurrence 2026-09-20:** The third milestone that day switched for every fix a gate asked for, then re-ran the formatter, lint and typecheck inside the 54-second product span that held one such fix. A check of seconds is still proof. The total stands and Actual reads `unavailable`.

**Recurrence 2026-12-02:** Three baseline handoffs separated an untimed fix from recorded work, but none put the approximate category split and hosted wait on separate lines. One appended the qualification to the measured Actual and strict validation rejected its receipt reason. See `evals/fixtures/timing-closeout/build.mjs` (search: `collectTimingCloseout`) and `test/unit/evals-workflow-gates.test.ts` (search: `timing closeout requires each handoff decision`).

**Evidence:** `src/cli/plans-time.ts` (search: `export function applyPlanTimeTransition`) owns category transitions; `src/cli/plans-check.ts` (search: `function collectMeasuredActualErrors`) checks receipt arithmetic; `src/cli/plans-check-summary.ts` (search: `function readCalibrationSample`) excludes non-measured Actuals. Missing timers are covered by `.goat-flow/learning-loop/lessons/milestone-timing.md` (search: `## Lesson: Actual time must come from prospective active-time segments`).

---

## Lesson: Activate a milestone before starting its timing receipt

**Status:** active | **Created:** 2026-08-14
**Severity:** INTEGRATION
**Decision changed:** Activate before timing starts, stop before an inactive handoff, never move a pending or terminal milestone backward only to time acceptance administration, and remove the active receipt schema before resetting to `not-started`.
**Trigger phase:** ACT
**Incident count:** 12 | **Latest occurrence:** 2026-10-08

**Prevention:** Change the milestone to `in-progress` or `testing-gate` before checking implementation work or starting the first timing segment, using only the canonical lifecycle vocabulary (`active` is not a status). Confirm exactly one rendered `Status` field, then start the category and inspect the returned open segment; if start is rejected, correct the state and retry prospectively, never backfilling the missed interval. Stop and inspect the open span before changing status to `human-verification-pending`, `blocked`, `abandoned`, or `complete`; once pending, leave later acceptance administration unmeasured. When resetting to `not-started`, reopen every task and proof, preserve closed-segment evidence under Reset history, and remove the active Timing Receipt section. Evidence anchors: `src/cli/plans-time.ts` (search: `Timing Start requires exactly one rendered Status field`) rejects missing, competing, empty, or inactive states; `src/cli/plans-check.ts` (search: `not-started milestone must not include a Timing Receipt`) enforces a clean receipt after reset.

**What happened:** Starting the code-quality work, `plans time start` ran while the rendered `Status` was still `not-started`; the CLI refused with `Timing Start requires exactly one rendered Status field set to in-progress or testing-gate`, and the retry after the status change succeeded.

**Root cause:** Receipt creation was treated as the transition that made a milestone active, and lifecycle text as though it also normalized timing state; the CLI models them separately.

**Recurrence 2026-10-08:** A task attempted timing while still `not-started`. The guard rejected it before source edits; changing status to `in-progress` and retrying opened a prospective receipt without backfilling. `src/cli/plans-time.ts` (search: `Timing Start requires exactly one rendered Status field`) remains the enforcing boundary.

**Recurrences 2026-08-21, 2026-08-23, 2026-08-24, 2026-08-24:** The same order error, timer before status, on four later activations; each time the guard opened no receipt and the prospective retry after `in-progress` succeeded with no interval backfilled. `src/cli/plans-time.ts` (search: `Timing Start requires exactly one rendered Status field`).
**Recurrence 2026-08-23 (inactive transition):** The change moved from `in-progress` to `blocked` while its product span stayed open; strict validation rejected the inactive milestone with an active receipt until the span was stopped, leaving a paused 466-second receipt.
**Recurrence 2026-08-24 (reset):** Resetting the Windows hook task to `not-started` while preserving its paused receipt failed `not-started milestone must not include a Timing Receipt`; moving the closed first segment row to Reset history and reopening the checked task passed without erasing measured effort.
**Recurrence 2026-09-03 (activation):** The unsupported status `active` was written first, then the frozen-contract task was checked while the milestone still read `not-started`. `src/cli/plans-check-structure.ts` (search: `export const VALID_STATUSES`), `src/cli/plans-check.ts` (search: `not-started milestone has checked implementation tasks`).
**Recurrence 2026-09-04 (go-live activation):** Timing started while a go-live milestone was still `not-started`; the prospective retry followed activation.

**Recurrence 2026-09-04 (reopen after pending):** A later reopen attempt for release-candidate acceptance after `human-verification-pending` was refused by the same guard; the accepted lifecycle update stays unmeasured instead of moving status backward.

**Recurrence 2026-09-06 (go-live proposal label):** A narrative `Status:` label created a second rendered lifecycle field. Timing start refused the file until the narrative used `Proposal state:`. Keep reserved field names out of handoff prose; the forty-second gap stayed unmeasured. `src/cli/plans-time.ts` (search: `Timing Start requires exactly one rendered Status field`) retains the refusal.

---

## Lesson: Finalized timing receipts require their parsed summaries

**Status:** active | **Created:** 2026-08-14 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Finalize milestone timing through the plans-time command; when repairing a receipt manually, reconcile both summary lines before claiming measured Actual.
**Trigger phase:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-09-16
**Merged:** 2026-09-05 - moved here from `.goat-flow/learning-loop/lessons/verification.md`; timing receipts sit with the three sibling entries above rather than in general verification discipline.

**Prevention:** Finalization writes an Actual field automatically. If measured spans omit known work, replace that field with one incomplete Actual instead of appending a second field. Use `plans time stop <milestone> --finalize` for normal closure. For manual recovery, restore both summaries, derive the largest-remainder split, then validate the terminal status. Unknown Actual uses `unavailable: reason` or `incomplete: reason`, never the CLI display dash. Evidence anchors: `docs/cli.md` (search: `stop --finalize`), `src/cli/plans-time-receipt.ts` (search: `Compare rounded total, category sum, and largest-remainder allocation`), `src/cli/plans-check.ts` (search: `measured Actual requires a finalized embedded Timing Receipt`).

**What happened:** A milestone's segment table, receipt state, and measured Actual were finalized by hand, but the first strict completion check rejected them because the receipt omitted the `Recorded seconds` and `Allocated minutes` lines, leaving the parser no summary object to validate the Actual claim against. After those lines were added, the next check rejected a manually rounded category split that did not follow the canonical largest-remainder allocation.

**Root cause:** The visible segment arithmetic was treated as the whole embedded receipt and category minutes were rounded by intuition, although the strict checker requires both canonical parsed summaries and its deterministic allocation.

**Recurrence 2026-09-08:** The change used the display dash in an unavailable Actual; strict parsing failed until the colon was restored. Source grammar: `src/cli/plans-effort.ts` (search: `ACTUAL_UNKNOWN_STATE_PATTERN`).

**Recurrence 2026-09-16:** After finalization inserted a measured Actual, I appended an incomplete Actual for untimed work. Strict validation rejected the duplicate. Keep the finalized subtotal, replace the generated field, and recheck the terminal state. Evidence: src/cli/plans-time.ts (search: writeActualField) and src/cli/plans-effort.ts (search: multiple Actual values supplied).

---

## Lesson: Test milestone edits with the text owners actually save

**Status:** active | **Created:** 2026-12-28 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Before calling a milestone rewrite or report line finished, replay it with Windows line endings, emoji, pasted terminal output, and an owner's note, table, checklist item and copied example beside the generated text.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-12-29

**Prevention:** Run the new code on a scratch milestone for each kind of text and compare the saved bytes. In a line pattern, use `[^\n]*` where a carriage return may precede the newline, because JavaScript's dot stops at it. Before printing a milestone field on a report line, replace the characters in `src/cli/terminal-safe-text.ts` (search: `UNSAFE_SINGLE_LINE_CHARACTER`). Redaction removes secrets and leaves terminal codes in place. Let the code that reads a section and the code that rewrites it share one rule for which lines are generated. When a section moves, check what now falls inside it. When a rule decides which lines to skip, mix good rows, rows with several damaged cells and notes in random order and confirm that every accepted receipt counts every row.

**What happened:** A change made timing updates replace only the receipt's own lines, and all 56 receipt tests passed. A scratch replay with Windows line endings then left the old budget line beside the new one. Later, all 268 plan-report tests passed while a blocked milestone's reason still sent a pasted colour code and a text-direction mark to the terminal. Both were fixed before handoff.

**Evidence:** `src/cli/plans-time-receipt.ts` (search: `function classifyReceiptLines`) and `src/cli/plans-check-summary.ts` (search: `function renderExplanation`) hold the fixes. `test/unit/plans-time-placement.test.ts` (search: `Windows line endings`) and `test/unit/plans-check.test.ts` (search: `prints a safe reason for the block`) keep both cases.

**Recurrence 2026-12-28:** Moving a new receipt to the end of the file put everything the owner added later inside its section. A small table there blocked the clock, and an open checklist item let a finished milestone pass the strict check. The reader and the rewriter also used separate patterns, so a commented copy of the table header made the next save hide the real table. My own tests covered only plain notes; three separate reviews of the pull request found the rest. The first repair then recognised a stray row only by the CLI's own id, so a row the owner had named lost its time with no warning. `test/unit/plans-time-placement.test.ts` (search: `keeps ${name} and a visible timing table`) and the test after it cover these cases.

**Recurrence 2026-12-29:** The shared rule still skipped real time. It took any line with a pipe for the start of an owner's table, so a sentence such as `Waiting on Ann | Bob` hid the timing row below it. A row with a mistyped category after a blank line vanished the same way: a replay with six recorded minutes saved one as measured. Review bots found both on the pull request after every test had passed. In 40,000 random receipts the old rule accepted 3,628 with time missing and the repaired rule accepted none. `src/cli/plans-time-receipt.ts` (search: `function readTableOwner`) holds the repair, and `test/unit/plans-time-placement.test.ts` (search: `a mistyped category below a blank line`) covers it.

**Recurrence 2026-12-29:** A review of that repair found two more gaps. A stray row still lost its time without a warning when its start time and its category or ID were both wrong. In 40,000 random receipts with up to three damaged cells, the first repair accepted 2,249 with time missing and the second accepted none. Saving also replaced the whole line of a receipt field or an `Actual:`, so a comment beside it was deleted, or lost its opening mark and showed the owner's hidden note. `src/cli/plans-time-receipt.ts` (search: `pairs a date with its epoch`) and `src/cli/plans-time.ts` (search: `const HTML_COMMENT`) hold the repairs. `test/unit/plans-time-placement.test.ts` (search: `keeps a comment beside`) covers the comments.
