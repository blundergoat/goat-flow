---
category: verification-gate-runs
last_reviewed: 2027-01-02
---

**Scope:** Running gates during a change - stopping each edit batch at its declared proof, checking every target after a failed multi-file patch, invoking tools with the repository's own flags, and telling a transient gate failure from a task regression. Adding or trusting a repo-wide gate is [verification-preflight.md](verification-preflight.md); what a test must establish is [verification-testing.md](verification-testing.md).

## Lesson: Mid-implementation proof gates split edit batches

**Status:** active | **Created:** 2026-08-23
**Severity:** INTEGRATION
**Decision changed:** Stop each mutation batch at a declared mid-implementation proof and record its result before applying later-surface edits.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-09-19
**Merged:** 2026-10-11 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split to recover its headroom.

**Prevention:** Split mutations at every declared mid-implementation proof: apply only the prerequisite files, run and record the exact gate with its exit status, then re-read and edit the later surfaces. Run explicit mechanical constraints, including requested line widths, immediately after each source patch. A late pass validates current state but never backfills the missed checkpoint; mark it late. Evidence anchors: `test/contract/skill-hardening-shared-1.test.ts` (search: `requires minimum evidence and rejects false proof for every claim type`), `workflow/skills/reference/skill-preamble.md` (search: `Claim controls set minimum evidence without changing proof classes`).

**What happened:** One approved edit batch grouped the shared evidence matrix, its contract, three instruction files, and a learning-loop consolidation, although the milestone required the focused contract after the matrix and test and before the instruction and lesson edits. The test later reported `# tests 16`, `# pass 16`, and `# fail 0`, but late, validating only the combined snapshot.

**Recurrence 2026-08-23 (comment width):** In the same milestone the first exact comment-width scan caught a new 152-character context line against the 150-character ceiling.

**Root cause:** Files were grouped by one conceptual change and the patch boundary was treated as more important than the milestone's temporal proof boundary, which removed the gate's ability to catch a bad shared contract before it propagated; the width limit was judged visually instead of measured.

**Recurrence 2026-08-23:** The first write-scope fixture list included the three local instruction files although the midpoint gate had to run before they changed. Narrowed to the canonical reference plus four setup templates, the gate reported `# pass 76`; the three local paths joined afterwards and the final focused run reported `# pass 91`. `test/contract/command-phrases.test.ts` (search: `WRITE_SCOPE_RECONCILIATION_PATHS`).

**Recurrence 2026-09-19:** A milestone planned its protocol tests after the version-negotiation change and before the result-projection change. Both changes went into the Gruff hook through one scripted edit, so the midpoint never existed. The first combined run failed 7 cases: the new v2 branch fell through into the old v1 schema check, a negotiation defect the midpoint gate would have isolated. The final run passed, and the milestone closeout records the checkpoint as late, not backfilled.

---

## Lesson: Split transient preflight test failures from task regressions

**Status:** active | **Created:** 2026-04-26
**Severity:** CORRECTNESS
**Merged:** 2026-10-11 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split to recover its headroom.
**Incident count:** 6 | **Latest occurrence:** 2026-12-28

**Prevention:** When preflight names a failing test, run its file alone, then run the exact suite preflight selected before changing task files. Preflight prefers `test:preflight` over `test:fast` and runs the selected command once. A nonzero exit fails the gate. See `scripts/preflight-checks.sh` (search: `check_tests()`) and `test/integration/preflight-test-diagnostics.test.ts` (search: `selects only`).

If preflight is interrupted, mark the run incomplete. Keep the exit status and identify the cause before editing again. Respect a user stop. Repeat the full gate only when authorised and the cause has been addressed.

If TAP output could be truncated, capture the first run to a fresh disposable path. Report the original failure, any gate fix, the direct suite result and whether preflight reproduced the failure. Coverage remains an explicit release check.

**What happened:** After a quality-report fix cleared the ESLint error blocking preflight, two further preflight runs reached the fast test phase and failed on different tests, `agent deny hook template comparison` and then `harness does not affect build-only result`, while a direct `npm run test:fast` immediately afterwards reported `# pass 373` and `# fail 0`.

**Root cause:** A failure inside the final gate was read as a task regression; the changing test names and the direct pass showed the task fix was complete and the wrapper was surfacing intermittent failures needing separate investigation. An earlier version of this Prevention described a one-shot `test:fast` retry; that retry was removed on 2026-08-16 (`refactor(core): consolidate setup preflight checks`), the removal is test-pinned, and two quality reports flagged the stale claim on 2026-08-18.

**Recurrence 2026-08-17:** After an ESLint fix cleared preflight's TypeScript stage, the fast suite observed a changelog mirror mismatch while playbook edits were in progress; the isolated sync suite passed `26/26` and a direct diff between `.goat-flow/skill-docs/playbooks/changelog.md` and `workflow/skills/playbooks/changelog.md` was empty, so no task file changed. Rerun the full gate only after mirrored writes are quiescent. `test/integration/preamble-sync.test.ts` (search: `SHARED_ARTIFACT_MIRRORS`).
**Recurrence 2026-09-04:** A release repair's first `npm run test:full` stopped after the fast phase with `tests 2650`, `pass 2644`, `fail 1`, `skipped 5`, but truncated output no longer held the failing case. An immediate `npm run test:fast` captured to a fresh path exited 0 with `pass 2645`, and the exact full retry passed that plus the slow suite's `tests 474`, `pass 472`, `fail 0`, `skipped 2`. `package.json` (search: `"test:full": "npm run test:fast && npm run test:slow"`).

**Recurrence 2026-12-06:** A hook comment and its installed copy changed during `npm test`. The upgrade test in `test/integration/hook-sync-recovery.test.ts` (search: `keeps a Gruff opt-out and its analyzer override`) received `Managed install inputs changed after claim admission` from `src/cli/install-command.ts` (search: `JSON.stringify(revalidatedPreview)`). With the template and mirror fixed in place, the isolated case passed and the full rerun reported `# pass 3891`, `# fail 0`, and `# skipped 6`. Finish comment corrections and mirror writes before starting tests that read install previews.

**Recurrence 2026-12-26:** Preflight failed the timing comparison in `test/unit/plans-export.test.ts` (search: `scales near-linearly`). The test builds its own paragraph in memory, so the plan notes under investigation were never its input. Five isolated file runs each passed all 16 tests. The selected `npm run test:preflight` then reported 4,661 passes, no failures and six skips. Later that day the failure was reproduced with no code change: the test compared two timings of a few milliseconds, and with 28 copies running at once it failed 1 of 300 runs. Keeping the fastest of five samples was no better and failed 3 of 300. The test now times one 20,000-line paragraph against a fixed limit, and passed 400 of 400 runs under the same load. Measure a proposed fix for a flaky test under load before recommending it.

**Recurrence 2026-12-28:** All 94 focused tests passed during the local UI/UX playbook review. Full preflight then exited 143 and reported only its interruption message. The runner maps SIGTERM to that status in `scripts/preflight-checks.sh` (search: `trap 'exit 143' TERM`). The report identified no individual failing check.

---

## Lesson: A failed multi-file patch can preserve earlier edits

**Status:** active | **Created:** 2026-08-09
**Severity:** CORRECTNESS
**Decision changed:** Stop dependent tool calls at the first failed admission or patch, then inspect every target; neither a patch nor an orchestrated batch is atomic.
**Trigger phase:** ACT
**Incident count:** 9 | **Latest occurrence:** 2026-11-14
**Merged:** 2026-10-11 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split to recover its headroom.

**Prevention:** For dependent tool calls, check each exit status and throw or exit before the next mutation; awaiting a call does not make a nonzero result fatal. Prefer one file, or one independently recoverable hunk group, per patch when source is changing concurrently. After any patch failure, inspect timestamps and exact semantic anchors across every target before retrying, then build the retry from current bytes. The affected artifacts were gitignored milestone files, so they are not cited as durable anchors; the evidence was the failed patch result and the same-session target-by-target read.

**What happened:** During peer-plan synthesis one patch updated the roadmap issue and provider-contract milestone, then failed when a later post-turn hunk used a near-match instead of the file's exact wording. The failure named only the unmatched hunk, so the operation looked rejected as a whole, but the earlier file edits had persisted.

**Root cause:** A multi-file patch was treated as a transaction and reasoned about from the final failing hunk instead of the state of every target, so the retry risked applying landed edits twice or building hunks against stale bytes.

**Incident ledger:**

- **Recurrence 2026-08-09:** A malformed Markdown-list hunk in a rollback patch failed after earlier file hunks in the same request; this time a target-by-target diff found no retained edits. The patch surface has shown both partial and atomic-looking failures, so inspection stays the recovery contract.

- **Recurrence 2026-10-17:** Two native-replay prototype patches failed: one returned to an earlier file region, and one guessed a suite heading. Hashes found the prior successful source edit retained while both test files were unchanged. After the second failure, the three-file prototype was rewound to its main-workspace baseline and reapplied in smaller, file-ordered edits. A later note-only patch also targeted a sentence inside a longer paragraph and failed before writing; the retry used the complete current line. Read exact anchors and inspect every target before retrying. Dependent checks stopped at each failure. Current successor evidence: `src/cli/server/agent-hook-command.ts` (search: `buildAgentHookDescriptor`) and `test/integration/hook-command-native-replay.test.ts` (search: `managed Node registered policy replay`).

- **Recurrence 2026-10-17:** Audit correction: A combined comment/test correction assumed a numeric assertion occupied several lines. The formatted test kept one assertion on a single line, so patch admission failed. Target inspection found both files unchanged; smaller file-specific patches used the exact current lines. Dependent formatting and tests stopped at the failed patch. Evidence: `test/integration/hook-native-audit-direct.test.ts` (search: `PROVIDERS.length`) and `src/cli/audit/check-agent-deny-runtime.ts` (search: `Spawns one blocked request`).

- **Recurrence 2026-10-12:** One milestone combined config admission, timing, patch application and bookkeeping in one tool batch. Admission rejected an unexpected Stop config hash, but the batch continued: the full config patch refused, the approved source patch landed, and bookkeeping failed on absent approval metadata. Target-by-target hashes showed that the config already contained the approved POSIX prefix, while the runner and test exactly matched the approved patch. Recovery preserved that external prefix and applied only the missing Windows prefix. The evidence was the failed admission, per-call exits and same-session hash comparisons; affected surfaces are `.codex/hooks.json` (search: `GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES`) and ~~`scripts/check-hook-parity.mjs` (search: `spawnReferenceCommand`)~~ (retired at commit `2cc5b6d2`).

- **Recurrence 2026-10-17:** During the Node-floor amendment, a combined plan patch returned to an earlier section and failed; a second hunk used only part of a paragraph line. Target inspection found the plan files unchanged and preserved the already applied package/CI edits. Ordered hunk groups and complete current lines resolved the mismatch. Read every target after failure, then rebuild the remaining patch from current bytes. Evidence: `package.json` (search: `"engines"`) and `test/integration/gruff-warning-ratchet.test.ts` (search: `minimumNodeJob`); local plan hunks are not durable evidence anchors.
- **Recurrence 2026-10-24:** Plan admission counted a live checklist item and its historical copy, then returned nonzero before saving. The orchestration still applied the approved configured-audit diagnostic patch while timing was paused; its task tick then failed because the plan task had never been added. Target-by-target reads found only the exact approved test change. Recovery limited plan matching to the live body, made each nonzero command stop dependent mutations, and resumed timing prospectively. The source-edit interval remains unmeasured. Evidence: `test/integration/hook-native-audit-configured.test.ts` (search: `configured-audit-windows-control`) identifies the retained change; the failed admission and same-session status/diff checks establish the partial batch.


**Recurrence 2026-11-13:** A rename script changed six files, then stopped because three HTML filters contained four references rather than the asserted three. The orchestration still marked the task complete and ran a build. Reading the return code and the template exposed the partial state; the remaining template rename was applied and the build repeated. Count occurrences separately from expressions, and stop dependent bookkeeping when a write command fails. Evidence: `src/dashboard/views/prompts.html` (search: `cat.id === 'all' ?`).

**Recurrence 2026-11-14:** A milestone edit helper treated a semicolon inside a quoted timing rule as the declaration boundary, leaving invalid TypeScript. Later guards rejected an incorrect fixture match count and a changelog edit that matched historical headings. The guards stopped those writes; recovery used the complete declaration, exact current matches and the bounded Unreleased section. Read syntax boundaries before replacement, check each result before dependent work, and split a rejected batch into independently checked edits. Evidence: `test/contract/command-phrases.test.ts` (search: `MILESTONE_TIMING_RULE`) and `CHANGELOG.md` (search: `## Unreleased`).

## Lesson: Preserve repository-owned verification flags

**Status:** active | **Created:** 2026-09-14 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-10-01
**Merged:** 2026-10-11 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split to recover its headroom.

**Prevention:** Read the owning command before running a tool directly. Bare Knip exhausted its default heap; the repository's 5120 MB and `--no-gitignore` invocation passed. Source: `scripts/preflight-checks.sh` (search: `knip_command=(`). Do not report the failed invocation as a code failure.

**Recurrence 2026-10-01:** Preflight found an unused export after scoped checks passed. Keeping `QualityConcern` private fixed it. Run the preflight-owned Knip gate too; `check:touched` omits it. `src/cli/quality/schema-types.ts` (search: `type QualityConcern =`).

**Recurrence 2026-09-14:** The change tried nonexistent `tsconfig.cli.json`; `package.json` (search: `"typecheck"`) owns the two-project check.


## Lesson: Configured hook replay does not prove managed registration consistency

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Incident count:** 5 | **Latest occurrence:** 2026-12-12
**Decision changed:** Trace registry fields through the command writer before changing hook labels or commands. Check both the generated contract and execution.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** A local command that runs correctly can still be managed drift. Follow the writer to its provider template and generated installer contract; keep those owners consistent and retain strict descriptor comparisons. Replay the complete registered executable and ordered arguments; a bare executable's zero exit does not establish hook execution. Run configured replay, the generator check, identity tests and repository preflight before calling the registration verified. Record automatic provider delivery separately.

**What happened:** A hook change added an approved four-MiB scan limit to both local Codex Stop commands. Configured WSL2 replay finished cleanly, scanner coverage was complete and a native Windows prefix probe received the setting. Full preflight still exited one because config parity and both audit views expected the unchanged canonical descriptor. The approved correction aligned the canonical writer, Codex template and generated installer contract and added a test that rejects either stripped prefix. Fresh full preflight exited zero with 93 checks and the existing learning-bucket warning. Configured replay and canonical consistency are verified separately; automatic host delivery remains unverified.

**Recurrence 2026-10-12:** Claude's local Stop registration and canonical template still used the scanner's one-MiB default after Codex received four MiB. Three untracked JSON artifacts measured 2,885,754 to 2,944,548 bytes each, so every Claude Stop reported incomplete coverage. The first diagnostic ran only `node`, omitting its registered arguments; its zero exit was discarded. Complete argv replay reproduced all three gaps with exit two. Setting the per-file limit inside Claude's Node bootstrap, in both the descriptor writer and template, then regenerating the installer contract changed that same replay to exit zero with no coverage gaps. Four MiB provides bounded headroom over these files and matches Codex; it is not a model context budget or the smallest possible limit. Automatic Claude delivery remains unverified.

**Evidence:** `src/cli/server/agent-hook-command.ts` (search: `buildAgentHookDescriptor`, `entryCarriesHandlerDescriptor`); `scripts/generate-managed-hook-desired-state.mjs` (search: `renderManagedHookContract`); `scripts/preflight-checks.sh` (search: `agent_config_output`); `workflow/hooks/agent-config/codex-hooks.json` and `workflow/hooks/agent-config/claude.json` (search: `Stop`); `test/fixtures/hooks-bash/.goat-flow/hooks/post-turn-safety.sh` (search: `MAX_FILE_BYTES`), `test/integration/post-turn-safety-hook.test.ts` (search: `oversized untracked text not scanned`); `test/unit/agent-hook-command.test.ts` (search: `keeps the per-file scan limit in the managed argv identity`).

**Recurrence 2026-10-23:** The native registration cutover passed focused replay, but the full fast run failed 122 tests. Several fixtures treated only the explicit candidate as Node while the default installed runtime was already Node, selecting Bash filenames and ineffective shell fault injectors. Keep runtime selection, emitted fixture language, saved descriptors and fault injection aligned. Preserve legacy fixtures for explicit reference runs. Evidence: `test/helpers/hook-entrypoint.ts` (search: `selectedHookPath`), `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `assertIncompleteScan`) and `test/unit/hook-registrar.helpers.ts` (search: `GENERATED_AGENT_SURFACES`).

**Recurrence 2026-12-12:** The generated Gruff command worked in a disposable project populated from the registry, but the installer omitted `gruff/antigravity.mjs` until both lists in `workflow/manifest.json` included it. A build also caught an AGY row check copied into the Claude/Codex writer. Run the compiler and replay an installed dependency before treating generated registration parity as sufficient. See `test/integration/setup-install.test.ts` (search: `runs the installed Gruff hook`).

**Recurrence 2026-12-12:** Renaming the milestone reminder in the registry made `npm run build` flag a stale managed hook contract. Codex writes that label into each registration (`src/cli/server/agent-hook-writer.ts`, search: `command.statusMessage = spec.displayName`). Keeping the registered name and changing only the listing title let the build accept the existing contract. [ADR-081](../decisions/ADR-081-retire-milestone-reminders.md) later retired the reminder.

---

## Lesson: A package removal needs the slow suite and a fresh build before it is called green

**Status:** active | **Created:** 2026-11-03
**Severity:** INTEGRATION
**Decision changed:** After removing shipped files, rebuild `dist/` and run the slow suite before reporting the change green; a passing fast suite does not cover upgrade, installer or packaged-install tests.
**Trigger phase:** VERIFY
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-11-25

**Prevention:** Run `npm run build` after source edits and before any suite that packs the repository or runs the built CLI, then run `node scripts/run-tests.mjs slow` once before the human gate.

**What happened:** After the Bash hook runtimes were removed, the fast suite passed all 3988 tests, but the slow suite failed 15. Upgrade and installer tests still used a removed launcher as their sample shared file, and an installer round-trip ran a `dist/` built before the source edit, so its audit provenance still named the deleted installer.

**Evidence:** `scripts/run-tests.mjs` (search: `function isSlowTest`) keeps installer, dashboard and packaged-install suites out of the fast run. `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `drift audit should pass after round-trip install`) failed until `npm run build` refreshed `dist/`.

**Recurrence 2026-11-25:** An installer change that deletes named retired files passed its listed owning suites and the fast suite, then a later change found `test/integration/setup-install-codex-config-migration.test.ts` (search: `--force-managed`) failing: it still expected `--force-path` to keep the file. No listed suite covered it. For any installer behaviour change, run every `test/integration/setup-install*.test.ts` file before the human gate; the 19 suites take about two minutes.

---

## Lesson: Verify the staged snapshot before calling a commit ready

**Status:** active | **Created:** 2026-11-28 | **Evidence:** OBSERVED
**Decision changed:** Check that the proposed commit includes the source and fixtures required by its tests before using local results to support a commit-readiness claim.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** Inspect `git diff --cached --name-status` before calling a commit ready. When the staged files differ from the verified worktree, run the affected tests from the staged snapshot in an isolated checkout. After a push, compare the workflow run's head SHA with the current PR head before interpreting its results.

**What happened:** Before PR #71's commit `9cc9364`, the local verification covered the full worktree and the index was empty. The commit included the updated eval tests and left their implementation and fixture changes in the worktree. Both fast shards failed. An isolated export of the published commit reproduced all seven failures on Node 20.20.2. The matching local eval files cleared both shards on that version. [GitHub Actions run](https://github.com/blundergoat/goat-flow/actions/runs/46106284102)

**Evidence:** `test/unit/evals-reference-boundaries.test.ts` (search: `citationEntryPath`) imported an export absent from the committed fixture. `.github/workflows/ci.yml` (search: `npm run test:fast -- --shard=`) runs those tests in the PR checkout.

## Lesson: A plan's stop condition still binds after a context summary

**Status:** active | **Created:** 2026-11-29
**Decision changed:** After compaction or resume, if a stop condition fired, hold the edit and its proof. Continue unaffected tasks within the approved scope. Raise the question at the next human contact even if the resume instruction says to continue without asking.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2027-01-02

**Prevention:** After any context summary, re-read the active plan's stop and rescope conditions before the first edit. A summary's instruction to continue without asking covers how to resume; it does not lift a condition the plan made blocking. `workflow/skills/goat-plan/SKILL.md` (search: `MUST stop dependent work on invalidated assumptions, Stop / rescope conditions, scope changes, or conflicting evidence`) owns the rule.

**What happened:** A skill-trial plan said to stop and ask if a baseline run already showed the target decision, because the edit would then prove nothing. One baseline did. The session was summarised and resumed with an instruction to continue without questions, and the agent made the one-clause edit and ran its candidate trial. That run matched the baseline, so the trial showed no behaviour change. A later re-read of the plan caught it, and the edit went to the human gate as an open decision.

**Recurrence 2027-01-02:** A plan said to stop for approval before reopening records that earlier work had closed. After a context summary that repeated the rule, the agent found a gap in one of those records and edited it straight away. Rereading the plan at the proof step caught it. The agent restored both files from the starting copy and left the gap for the owner to decide. Finding a real error does not lift the condition: note it, leave the closed record alone and ask at the next review.

**Root cause:** The agent let the resume instruction, or the wish to fix a real error, override a blocking condition that the plan, not the conversation, had set.

## Lesson: Leave a review's selected files alone between its snapshot and its final validation

**Status:** active | **Created:** 2026-12-07 | **Evidence:** OBSERVED
**Decision changed:** After `review snapshot`, edit no selected file until `review validate` passes; record a wording fix as a finding and repair it afterwards.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** The snapshot binds the report to the bytes of every selected path. `review validate-draft` fails with `[V5/authority-drift]` when one of them changes, and the review must restart on a fresh snapshot. Finish every edit, rewording included, before the snapshot. A fix noticed during the passes is a finding: record it, validate the report, then repair.

**What happened:** During the second pass of a review I reworded one sentence in a decision record that was among the seven selected paths. Draft validation failed with `selected review bytes, membership, index, or revision changed`. The review restarted on a new snapshot with a new report suffix. Its findings did not change.

**Root cause:** I treated the rewording as too small to matter to the review and fixed it on sight.
