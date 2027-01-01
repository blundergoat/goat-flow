---
category: milestone-accounting
last_reviewed: 2027-01-02
---

**Scope:** Milestone state and gates - decision-spike exits, activation order, where human gates belong, exporter checks before handoff, and wiring a new milestone into its train. Effort estimates, phase totals and what a task section may contain are [milestone-estimates.md](milestone-estimates.md). Timing receipt evidence and lifecycle are in [milestone-timing.md](milestone-timing.md). Multi-agent council coordination is [coordination.md](coordination.md).

## Lesson: Decision spikes need executable no-change exits

**Status:** active | **Created:** 2026-10-10 | **Evidence:** OBSERVED
**Decision changed:** Check negative decision branches against Tasks, Proof and dependent milestones before handing off a spike.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** For each accepted no-change, no-go or insufficient-evidence outcome, identify which work still runs and how the remaining checklist closes. Never credit unrun proof. Require an accepted bounded amendment that preserves the issued forecast, removes unexecuted work, recounts/reforecasts and reconciles dependent milestones before completion. Make prototypes conditional on demonstrated uncertainty or value rather than mandatory preparation for a decision.

**What happened:** On 2026-10-10, a humaniser plan accepted no-change in one milestone while its Exit still required six outcomes and candidate improvement. A second milestone accepted no-go but treated an absent consumer as a stop. The observed conflicting clauses were the first milestone's `The six registered outcomes and limitations are retained` beside `A no-change outcome is valid`, and the second's `no supported consumer exists` stop beside `A no-go decision completes this pilot`. Strict plan validation accepted both structures. The review corrected these completion paths and separated the existing-tool pilot from optional prototype work.

**Root cause:** The narrative decision was checked separately from the positive-only execution checklist. Structural acceptance cannot establish that a negative outcome is executable. Workflow owner: `workflow/skills/goat-plan/SKILL.md` (search: `If scope changes, reforecast before implementation`; `Re-derive`).

---

## Lesson: Git status cannot prove milestone work disappeared after HEAD moves

**Status:** active | **Created:** 2026-08-09
**Severity:** CORRECTNESS
**Decision changed:** Compare the recorded baseline tree, current HEAD, and file hashes before attempting recovery when a changed path disappears from `git status`.
**Trigger phase:** READ
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-10-16

**Prevention:** Before restoring or recreating apparently missing work, compare `git diff <recorded-tree>`, `git diff HEAD`, `git log -1`, and hashes for the affected mirrors. Treat an unexpected HEAD change as shared-workspace evidence to reconcile, not proof of data loss. Evidence anchor: `workflow/skills/goat-debug/SKILL.md` (search: `ALWAYS in Diagnose mode`).

After HEAD advances, compare generated files with the current baseline plus the approved patch so unrelated committed updates remain intact.

**What happened:** During verification, goat-debug paths disappeared from `git status` and writes were paused on the assumption that a test process had restored them; the files still had the expected hashes, differed from the recorded baseline tree, and HEAD had advanced to a user-created commit that already contained them.

**Root cause:** `git status` compares the index and working tree with current HEAD, not with the milestone's recorded baseline, so a commit made during the milestone hides preserved work without removing it.

**Recurrence 2026-08-14:** ADR-059 and both playbook mirrors disappeared from `git status` after HEAD advanced to `8a8eb2f`; a read-only comparison showed the commit contained all seven doctrine paths while six later corrections stayed uncommitted. `.goat-flow/learning-loop/decisions/ADR-059-useful-comment-doctrine.md` (search: `Prefer useful comment contracts`), `test/contract/comment-playbook-doctrine.test.ts` (search: `treats 150 as a ceiling instead of a width target`).

**Recurrence 2026-10-16:** A milestone's verification compared an applied generated index with an isolated copy from before the user's later commits. Its full-file hash differed because two unrelated index rows had already changed in HEAD. Comparing against committed `cb0e67d` plus the approved patch proved only the intended row changed; all later committed rows survived. **Evidence:** OBSERVED; `.goat-flow/learning-loop/lessons/INDEX.md` (search: `When deny hook blocks a command, use the unblocked equivalent`), `git diff cb0e67d -- .goat-flow/learning-loop/lessons/INDEX.md`.

---

## Lesson: Activate prerequisites before the numerically next milestone

**Status:** active | **Created:** 2026-07-13
**Severity:** INTEGRATION
**Incident count:** 8 | **Latest occurrence:** 2026-10-17

**Prevention:** Before changing milestone status or deriving proof, read every declared prerequisite and named evidence owner. Record authorized activation before checking implementation tasks; a checked task contradicts `not-started`. Recompute mutable counts at the named revision and current worktree; never use a historical endpoint as the live expectation. Run plan validation. Keep `Depends on` machine-only (`none` or comma-separated local IDs) and put rationale in narrative fields.

Check order within milestones too: fixtures precede consuming checks, and failing contracts precede target edits. Appending a task does not settle its execution order.

Check each ported function's callees before assigning it to an independent stage; unique ownership alone does not prove the function can run there.

**What happened:** After approval of the preceding task, the next task was marked in progress before its dependency header was read.

**Recurrence (date not recorded, parent-plan run):** A later parent-plan run started final evidence while four semantic prerequisites were unfinished, then amended `Depends on` with explanatory prose that strict validation rejected. Those lifecycle incidents live only in gitignored plans.

**Root cause:** Execution order or proof state came from milestone position, incomplete prose, or a historical summary instead of the dependency and its owning evidence.

**Recurrence 2026-08-28:** The paused task’s timing receipt was paused for the PR #61 follow-up while its status stayed `in-progress`, so strict validation reported two active milestones when another task reached `human-verification-pending`; marking the paused task `blocked` with a current-state reason made the hold machine-readable. `src/cli/plans-check-structure.ts` (search: `multiple active milestones`).
**Recurrence 2026-09-03:** Closing the final lesson lane reused an earlier 121-footgun baseline without reopening its evidence; the live index returned 123 because the bulk-rewrite correction added row 122 and the inherited-`SECONDS` incident added row 123. `.goat-flow/learning-loop/footguns/learning-loop-extraction.md` (search: `Bulk learning-loop rewrites can duplicate entries`), `.goat-flow/learning-loop/footguns/hooks.md` (search: `Bash SECONDS can inherit a parent offset`).
**Recurrence 2026-10-02:** A resume inventory task was checked before its milestone header changed from `not-started`, despite an accepted prerequisite and explicit start approval. Strict validation rejected the contradictory state; recording authorized activation resolved it before source work. `src/cli/plans-check.ts` (search: `not-started milestone has checked implementation tasks`).

**Recurrence 2026-10-17:** One plan amendment put fixtures after ports whose immediate proof needed them; another put failing contracts after instruction replacement. Review reordered both before implementation, following `workflow/skills/goat-plan/SKILL.md` (search: `Risk-weighted task ordering`). No runtime fix was credited.

**Recurrence 2026-10-17 (callee ownership):** One port's `__goat_git_strip_globals` needed later alias tracking and refusal dispatch. Evidence: `src/hooks/deny-dangerous/git-command.mts` (search: `consumeGlobalOptions`), `src/hooks/deny-dangerous/patterns-writes.mts` (search: `recordGitAliasConfig`) and `src/hooks/deny-dangerous/git-command.mts` (search: `recordGitPersistentAlias`). Use real callees, never protection stubs.
**Recurrence 2026-10-17 (context):** The segment port's `prepare_segment_context` needed callees from a later port. Evidence: `src/hooks/policy-evaluation.mts` (search: `preparePolicySegment`).

---

## Lesson: Final human gates belong in Proof, not implementation Tasks

**Status:** active | **Created:** 2026-08-01
**Severity:** INTEGRATION
**Decision changed:** Before setting `human-verification-pending`, keep every implementation Task checked, separate agent handoff work from human execution, prefix each open human-owned Proof item with `[HUMAN]`, and assign it zero agent minutes; an unmet executor proof keeps the milestone at `testing-gate`.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2027-01-01

**Prevention:** Before a pending transition, require no open Tasks, keep agent handoff as checked Proof, put each zero-minute open `[HUMAN]` item under Proof, reconcile work units, and rerun strict validation. An unmet executor proof is not a human gate: stay at `testing-gate`, present the measured deviation, and reword that proof to the Exit's acceptance clause only after the human accepts; never relabel it `[HUMAN]`. Evidence anchors: `src/cli/plans-check.ts` (search: `collectHumanPendingErrors`), `src/cli/plans-effort.ts` (search: `countAgentWorkUnits`).

**What happened:** A finished release milestone put final human approval under Tasks, and strict pending validation rejected the open implementation item.

**Root cause:** Human ownership is positional metadata: every open Task is executor work, and Proof recognises human ownership only from a leading `[HUMAN]`.

The recurring failure is reaching the pending transition with open work the validator must treat as the executor's. This ledger preserves the distinct evidence:

- **Recurrence 2026-07-31:** The change added a plain unchecked human-review item while the milestone sat at `human-verification-pending`, and strict validation correctly treated it as executor proof; human-owned open proof must carry the leading marker. `src/cli/plans-check.ts` (search: `isHumanOwnedItem`).
- **Recurrence 2026-08-10:** A release proof used trailing `[manual, HUMAN-PENDING]` and mixed handoff preparation with human execution; splitting checked handoff from a leading zero-minute `[HUMAN]` gate preserved the forecast.
- **Recurrence 2026-08-23:** An ADR review used trailing `HUMAN-PENDING`; moving `[HUMAN]` to the front and reconciling six agent units restored the handoff. `src/cli/plans-check.ts` (search: `Human ownership is explicit metadata`), `src/cli/plans-effort.ts` (search: `keeps approval time outside coding-agent forecasts`).
- **Recurrence 2026-08-23 (details not recorded):** Commit `4c2d62f5` raised the count from 3 to 4 without recording what happened.
- **Recurrence 2026-09-04:** The change left its zero-minute candidate decision under Tasks; moving the leading `[HUMAN]` item to Proof restored strict pending validation. `src/cli/plans-check.ts` (search: `human-verification-pending milestone has open implementation tasks`).
- **Recurrence 2026-10-19:** Closing the CI test-runtime plan, the agent set the plan's last milestone to `human-verification-pending` while the executor proof of a 180-second hosted target was still unmet. Strict validation rejected it; returning to `testing-gate` held the milestone until the user accepted the measured deviation, after which that proof was reworded to the Exit's acceptance clause and ticked. `src/cli/plans-check.ts` (search: `executor proof item remains open at human-verification-pending`).
- **Recurrence 2027-01-01:** I moved to `testing-gate` while the clarity check still appeared as an open implementation task. Strict validation failed until I completed and ticked it. When a check sits under Tasks, finish it before changing status. See `src/cli/plans-check.ts` (search: `testing-gate milestone has open implementation tasks`).

---

## Lesson: Milestone plans need exporter-contract verification before handoff

**Status:** active | **Created:** 2026-07-17
**Severity:** INTEGRATION
**Decision changed:** After writing or restructuring `M*.md` files, validate them with the shipped plan exporter before handoff; visual Markdown completeness is insufficient.
**Trigger phase:** VERIFY
**Incident count:** 19 | **Latest occurrence:** 2026-10-23

**Prevention:** After the final write, run `goat-flow plans check <plan-directory> --strict`, require warning-free exporter records, and check cited paths/anchors. Keep one live metadata value; fence history. Current strict plans require a numeric effort split even when runtime is unknown; label the forecast provisional and name the measurement/reforecast checkpoint rather than omitting required fields. Exercise compact/expanded fixtures through `parseMilestoneMarkdown` and plan commands against prepared disposable paths. Current objective parsing accepts a bold field, an `## Objective` section, or the outcome title. Preserve Status, Scope, Tasks, Proof, Exit/Exit criteria and Stop/rescope; compact Stop/rescope belongs inside Exit. Anchors: `src/cli/plans-export.ts` (search: `readFieldOrSectionMarkdown`; `readStopMarkdown`), `test/unit/plans-check.test.ts` (search: `accepts the compact Small rendering in strict mode`).

**What happened:** The 1.15.0 milestone files looked complete and passed a custom heading check, but the first `plans export` preview warned that all 11 records lacked portable objectives and boundary notes: the exporter then accepted only the bold `Objective` field while the files used a level-two section, omitted `Boundary Notes`, and placed CAO incident gates in peer sections the exporter would not include in task bodies.

**Root cause:** The authoring layout was validated instead of the repository's executable consumer contract; a Markdown reader can infer fields that `parseMilestoneMarkdown`, downstream renderers, or plan commands reject.

**Recurrence 2026-07-31:** Compact Scope and Exit forms were absent from the parser, focused tests missed three complexity errors, and the dashboard reused a filename as a malformed objective; expanded coverage keeps the filename only as a row title.
**Recurrence 2026-08-03:** Prose-form `Plan/admin overhead` did not satisfy the required bold field. `src/cli/plans-export.ts` (search: `readMilestoneField(content, "Plan/admin overhead"`).
**Recurrence 2026-08-05:** Strict checking and export exited zero, but supplementary checks found 13 unresolved citations and one nine-word ISSUE item.
**Recurrence 2026-08-15:** A fresh-consumer command omitted the installer's required target directory; `mkdir -p` made it executable. `src/cli/installer/apply.ts` (search: `is not a directory`).
**Recurrence 2026-08-25:** A draft nested Stop/rescope at H3, then an ad hoc trim broke Forecast range grammar; rewinding to the exact Standard template fixed both.
**Recurrence 2026-09-02:** Reconciliation produced a 220-character problem statement naming an internal task ID; strict validation rejected both defects, and one 90-character public sentence passed. `src/cli/plans-check-structure.ts` (search: `collectPlainLanguageSectionFindings`).
**Recurrence 2026-09-03:** `plans check` was given the milestone file during closeout; the loader called `readdirSync` on it and returned `ENOTDIR`, and the containing version directory passed. `src/cli/plans-export.ts` (search: `function listMilestoneFiles`).
**Recurrence 2026-09-05 (ACTUAL_MEASURED):** Duplicate Proof headings broke author checks. `src/cli/plans-export.ts` (search: `addRepresentationConflict`).

**Recurrence 2026-09-05 (ISSUE bands):** Linked ISSUE bands broke author checks in the same pass. `workflow/skills/goat-plan/references/issue-format.md` (search: `## Tasks`).

**Recurrence 2026-09-12:** After the change passed, an acceptance note repeated Actual metadata. The next check rejected it; a prose receipt label restored one live field. `src/cli/plans-effort.ts` (search: `multiple Actual values supplied`).

**Recurrence 2026-09-27:** A release replan replaced two uncertain numeric forecasts with unestimated status. Strict validation rejected both with `strict mode requires an Effort estimate with a product/proof/other split`. Restore the current-format estimate fields, count bulk work explicitly, and disclose unmeasured runtime without inventing timing evidence. Source: `src/cli/plans-check.ts` (search: `strict mode requires an Effort estimate with a product/proof/other split`). Evidence: ACTUAL_MEASURED.

**Recurrence 2026-09-30:** An execution note began with `Scope:` beneath a milestone that already had `## Scope`. Strict checking rejected the two representations; changing the note label to `Execution class:` restored exit 0. Keep parser-owned field labels out of narrative notes, even outside the header. Source: `src/cli/plans-export.ts` (search: `readFieldOrSectionMarkdown`); rejection coverage: `test/unit/plans-check-structure.test.ts` (search: `strict mode rejects conflicting canonical and legacy aliases`). Evidence: ACTUAL_MEASURED.

**Recurrence 2026-10-10 (ACTUAL_MEASURED):** Six graph milestone drafts put stop conditions in ordinary Exit prose. The strict plan command returned six `missing stop/rescope` errors after a custom topology/arithmetic precheck had succeeded. Use the canonical Stop / rescope section or the explicitly parsed compact Exit stop line, and run the full strict checker before handoff. Sources: `src/cli/plans-export.ts` (search: `readStopMarkdown`; `readObjective`) and `src/cli/plans-check.ts` (search: `missing stop/rescope`). The correction uses supported bold Objective metadata and dedicated stop sections.

**Recurrence 2026-10-11 (ACTUAL_MEASURED):** The first strict check of the 1.19.0 carryover amendment rejected one milestone's problem summary: `expected "70-120 characters"; received "127 characters"`. Shortening that sentence restored exit 0 without changing its task or proof scope. Run the shipped strict checker after prose reconciliation as well as graph and forecast checks. Source: `src/cli/plans-check-structure.ts` (search: `collectPlainLanguageSectionFindings`).

**Recurrence 2026-10-12 (ACTUAL_MEASURED):** Applying the preceding recurrence exposed a bad citation: `stats --check` rejected its bare local-plan filename as `stale-ref`. Keep local plan mentions as navigation, never durable evidence anchors; retain the committed checker anchor above. Check learning citations before proposing their patch, then run the learning gate after applying it. Source: `src/cli/facts/shared/reference-paths.ts` (search: `gitignored path used as durable evidence anchor`).

**Recurrence 2026-10-15 (ACTUAL_MEASURED):** A plan-reconciliation edit expanded a problem summary to 188 characters and two sentences. Strict validation exited 1 with length and shape errors; one short sentence restored exit 0 without changing implementation code. Check the owned problem/benefit sentence contract before expanding prose, and keep inventory detail in Context or Scope. The incident plan is local workflow state; the durable validator anchor is `src/cli/plans-check-structure.ts` (search: `collectPlainLanguageSectionFindings`).

**Recurrence 2026-10-15 (ACTUAL_MEASURED):** Explanatory paragraphs inserted between the final task and Commands made five tasks lose their parsed estimates; strict validation exited 1 with missing-estimate and work-unit errors. Moving those paragraphs into Scope restored exit 0. Keep shared notes in Context or Scope and rerun the shipped consumer after formatting changes. Durable owners: `src/cli/plans-effort.ts` (search: `readTaskEstimate`) and `src/cli/plans-check.ts` (search: `task(s) missing an (est: ...)`).

**Recurrence 2026-10-23 (ACTUAL_MEASURED):** A bulk editor duplicated sections and lost a merged stop condition. Check one replacement first, then validate transferred tasks and stops. Strict checking caught both: `src/cli/plans-export.ts` (search: `addRepresentationConflict`; `readStopMarkdown`).

---

## Lesson: A milestone added to an existing train must be wired into its terminal node and ISSUE bands

**Status:** active | **Created:** 2026-08-23
**Severity:** INTEGRATION
**Decision changed:** When goat-plan File-Write adds a milestone to a plan directory that already has a terminal release milestone, the same batch adds the new ID to that node's `Depends on` and re-derives the ISSUE task band and totals; a milestone file alone is not "in the plan".
**Trigger phase:** SCOPE
**Caught at:** ACT
**Incident count:** 5 | **Latest occurrence:** 2026-09-09

**Prevention:** When adding a milestone to an existing plan directory, read the terminal node, add the new ID, traverse the graph to re-derive direct and closure counts, then re-derive the ISSUE.md band and "How long" totals before strict validation; a passing per-file check is necessary, not sufficient. Since 2026-08-23 goat-plan's File Artifact Rules state this for existing plans (partial hardening, one real RED and one GREEN).

**What happened:** A task was created in the 1.17.0 train with valid structure and a passing strict check, but the terminal node, whose `Depends on` closes the release, did not list it; the ISSUE.md band and totals changed only because the user asked separately, and the gap surfaced on a "double check that plan" pass because `plans check` validates milestone files, without checking ISSUE arithmetic or membership in the terminal node.

**Recurrence 2026-08-23 (parallel session):** Hours later a parallel session added another task to the same train, also absent from that node. Both files are gitignored plan files, so no durable anchor exists; the strict check passed before and after the fix.

**Root cause:** goat-plan's File-Write path described creating and validating files in `.goat-flow/plans/<active>/` without saying that an existing train's dependency graph and ISSUE bands are part of the artifact, so "wrote the task" felt complete.

**Recurrence 2026-08-25:** A new task correctly replaced its predecessor as the terminal dependency and updated ISSUE bands, but the dependency note reused stale counts; independent traversal found 28 direct terminals and a 51-milestone closure, not 27 and 50.

**Recurrence 2026-09-07:** Closing a milestone is the same class. A completed task reached `complete` in its own file while the ISSUE.md How-row still read not-started and on hold, the summary row said it remained on hold, and the Remaining-work band still counted its 58 minutes; the pre-handover recheck of three later tasks caught it, so acceptance now re-derives the How-row, summary row, and bands with the milestone file.

**Recurrence 2026-09-09:** The shipped ISSUE headline was 6-9h against 4-8h bands. CLI ignores ISSUE; evidence: `test/integration/goat-plan-templates.test.ts` (search: `plans check leaves ISSUE arithmetic`).

---

## Lesson: Add changelog entries before handing off behaviour changes

**Status:** active | **Created:** 2026-12-04
**Decision changed:** Record the user-visible behaviour a milestone changed in `CHANGELOG.md` before handing it off.
**Trigger phase:** VERIFY

**Prevention:** Before handing off a milestone, add its entries for user-visible behaviour changes to the active changelog section. Use the changelog playbook to describe the effect and any required action. When moving entries into a prepared release, keep the empty `## Unreleased` heading and run `goat-flow audit . --check-content` to check incoming citations.

**What happened:** On 2026-09-07, the maintainer found five behaviour-changing commits had landed without changelog entries while the release section was already in place. One later commit added seven entries at once.

**Evidence:** Commits `806a3686`, `43134d1a`, `e7d65f28`, `361b67aa`, and `3d36bbe8` omitted `CHANGELOG.md`. Commit `130a7096` added seven entries to `CHANGELOG.md` (search: `## v1.17.0`).

**Release check 2026-12-12:** Moving the remaining 1.21.0 entries removed the heading in `CHANGELOG.md` (search: `## Unreleased`). The content audit reported `stale-semantic-anchor` in `verification-gate-runs.md`, `verification-outcomes.md` and `verification-touched-gates.md`. Keeping the heading preserves all three citations.

## Lesson: Search the unreleased changelog for a guide before rewriting it

**Status:** active | **Created:** 2027-01-02
**Decision changed:** Search `CHANGELOG.md` under `## Unreleased` for a guide's path before rewriting the guide, then keep one entry that states the net change.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** Before rewriting a shipped guide, search the unreleased changelog section for its path and read `git log` for the file. If an entry already describes the guide, merge the new effect into it and correct any claim the rewrite makes false. Add a second line only for a different surface.

**What happened:** On 2027-01-02 I added about 1,000 words to `workflow/skills/playbooks/ai-image-creation.md` and a new changelog line for it. A count of lines naming the guide returned two. The unreleased section already said the guide "is less than half as long", because commit `6f4b0f2c` had cut it from 2,909 words to 1,222. At 2,267 words that claim was false. I merged both lines into one entry and dropped the length claim.

**Evidence:** `CHANGELOG.md` (search: `Agents trace bodies and buildings`). Word counts measured on 2027-01-02: 2,909 for the file at tag `v1.22.0` and 1,222 for the body at `6f4b0f2c`.
