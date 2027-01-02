---
category: setup-and-migration
last_reviewed: 2027-01-02
---

**Scope:** Installing goat-flow into a project and migrating an existing install - what a package smoke proves, mirror fan-out, the scope a setup agent may write, and concepts that survive their own removal. Repo-wide gates that catch the fallout are [verification-preflight.md](verification-preflight.md).

## Lesson: Packaged install smoke is not a completed setup audit

**Status:** active | **Created:** 2026-08-03
**Severity:** INTEGRATION
**Decision changed:** Release probes verify deterministic installation and adapted-project audit as separate stages.
**Trigger phase:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-09-05

**Prevention:** In a package smoke, assert version and managed install results on a fresh target, then run the harness, content, and drift audit against a fixture or checkout whose adaptive project content is already complete. Do not treat deterministic file installation as proof that the LLM-authored setup phase ran. For settings changes, also start from an existing settings file without the new keys and follow its generated setup prompt, because reinstalling a freshly seeded target proves preservation rather than upgrade coverage. Evidence anchor: `src/cli/cli-handlers.ts` (search: `Setup preview and setup apply both use the deterministic install path`) routes `setup --apply` through managed installation while plain `setup` composes the adaptive guidance.

**What happened:** A packaged-release probe ran `setup --apply` against an empty git repository and immediately required the full harness audit to pass. The installer correctly wrote its 69 managed files and the audit correctly failed, because no agent had yet authored the project-specific `AGENTS.md`, architecture, or code map that the installer's own next steps name.

**Root cause:** Installation and adaptation are two stages, and a smoke that runs both as one cannot distinguish an installer defect from an unfinished target.

**Recurrence 2026-08-03:** A second release-readiness pass repeated the bare-target audit although this lesson existed; the packaged CLI again installed 69 managed files and correctly failed. Re-reading this entry redirected the package proof to the configured goat-flow checkout, where setup, Codex agent setup, all five harness concerns, 49 drift comparisons, and a 234-file content lint passed.
**Recurrence 2026-09-05:** Attribution verification installed a fresh target twice, missing that an existing settings file keeps attribution unset and that the upgrade prompt skipped the Claude guide holding the merge instruction. A second reproduction created attribution-only settings before installation, and the installer preserved that file without seeding template permissions. `src/cli/prompt/compose-setup.ts` (search: `attributionGuidance`), `workflow/setup/agents/claude.md` (search: `### Attribution settings`), `src/cli/installer/claude-permissions.ts` (search: `const perms = settings && settings.permissions`).

---

## Lesson: Skill edits must reach every installed skill root, and removed anchors cascade

**Status:** active | **Created:** 2026-07-18
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2026-12-13

**Prevention:** Edit the one canonical source in `workflow/skills/`, then copy it to the three installed roots: `.claude/skills`, `.agents/skills` and `.github/skills`. `src/cli/manifest/manifest.ts` (search: `function getInstalledSkillRoots`) returns that list, so read it there instead of counting from memory. Verify with `goat-flow audit . --check-drift`. After deleting or renaming any anchored function, run `goat-flow stats . --check`, rewrite the citing footgun and lesson anchors as dated resolved-history prose, then re-check bucket size. Evidence anchors: `test/unit/support-bundle.test.ts` (search: `emits clean JSON through the CLI`), `.goat-flow/learning-loop/footguns/deny-shell.md` (search: `removed 2026-07-18`).

**What happened:** A goat-critique skill and reference-pack edit reached three of its four copies, counting the canonical source, and the contract suite passed. `goat-flow audit . --check-drift` then failed on the installed copy under `.github/skills/`, taking the workspace-self support-bundle test with it. Separately, removing a hook helper made two footgun evidence anchors stale, failing the `feedback-loop-active` harness check, and rewriting those anchors pushed the footgun bucket over its size gate.

**Root cause:** The canonical source was counted as one of three targets, which left one installed root out, and anchor repair was treated as free of size consequences.

**Recurrence 2026-09-10:** The committed security-skill wording change (`6e554aa2`) removed the phrase `If no admissible and available specialist exists` that `.goat-flow/learning-loop/lessons/agent-behavior.md` cited as an anchor; the source and its installed copies were synced correctly, but `goat-flow stats . --check` did not run with the source change, so the stale reference surfaced only during the later learning-loop closeout. Run the stats check whenever a skill edit deletes or rewrites a phrase, and grep the learning-loop buckets for the removed text before syncing mirrors. `.goat-flow/learning-loop/lessons/agent-behavior.md` (search: `coverage degrades; continue without waiting`).

**Recurrence 2026-10-16:** Changing the ISSUE length target in `workflow/skills/goat-plan/references/issue-format.md` removed the phrase `60 nonblank lines` that `.goat-flow/learning-loop/lessons/verification.md` cited as an anchor. The full contract suite and the mirror sync passed; `goat-flow stats --check` caught the stale reference only at milestone proof, and repointing the anchor then required an authorized index regeneration. Before a wording edit, grep the learning loop for every exact phrase the edit removes and plan the repoint and index step with it.

**Recurrence 2026-12-13:** Aligning `workflow/setup/reference/execution-loop.md` with the agent guides replaced the sentence that began `Stop the line when tests break`, which `.goat-flow/glossary.md` cites as its Stop-the-Line anchor. The owning suites and `stats --check` passed. Preflight's content-drift row then failed with `stale-semantic-anchor`, because `stats --check` checks only learning-loop references. Keeping the cited phrase inside the new `**Stop-the-line:**` line fixed it. Before rewording, search every committed document for the edited file's path, not only the learning loop. Evidence anchor: `.goat-flow/glossary.md` (search: `Stop the line when tests break`).

---

## Lesson: Agents given broad setup tasks rewrite shared docs as agent-specific

**Status:** active | **Created:** 2026-03-21

**Prevention:** Give every agent setup prompt an explicit write scope naming that agent's own directory and instruction file, and forbid edits outside it. For any agent, shared documentation is a boundary that requires Ask First permission before a setup run touches it.

**What happened:** An agent CLI asked to set up goat-flow modified six shared documentation files, including retired pre-v1.1 architecture docs now superseded by `workflow/setup/01-system-overview.md` and the old getting-started and enforcement docs now under `workflow/setup/` and `workflow/hooks/`. It replaced Claude Code references with its own equivalents, one retired architecture doc lost its Claude Code skills row, and the enforcement template ended in a hybrid state with paths from two agents.

**Root cause:** The setup prompt described the goal without bounding the write scope, so shared documentation looked like fair game for agent-specific adaptation.

**Note:** The incident agent was the since-removed Gemini CLI target; the supported agents are now Claude, Codex, Antigravity, and Copilot, and the rule applies unchanged to each.

---

## Lesson: Setup agents propagate errors from existing instruction files

**Status:** active | **Created:** 2026-03-22

**Prevention:** Audit an existing instruction file before copying from it: verify that Ask First paths exist, that router entries resolve, and that stale paths are corrected before generating cold-path guidance.

**What happened:** One consumer's instruction file named a Rust redaction source file in a project whose redaction is Python only, and another pointed at a middleware module that had been renamed to a proxy module plus a SQL directory that had moved from migrations to schema. Setup agents read those paths as authoritative and copied them into newly generated guidance.

**Root cause:** The verification gate said to verify paths in the generated files but not to audit the existing file being read from, and agents trust the hot-path instruction file without checking it.

---

## Lesson: Agents under line pressure cut "small but required" sections

**Status:** active | **Created:** 2026-03-20

**Prevention:** Every constraint agents are likely to cut under pressure must appear in the shared template and, where an agent guide owns the same limit, in that guide; a rule stated in only one applicable place gets missed. Evidence anchors: `workflow/setup/reference/execution-loop.md` (search: `Target: under 125 lines. Hard limit: 150.`), `workflow/setup/agents/claude.md` (search: `125-line target and 150-line hard limit`), `workflow/setup/agents/copilot.md` (search: `150-line hard limit and 125-line target`).

**What happened:** Two consumer setup runs dropped the Sub-Agent Objectives and Communication When Blocked sections while compressing an instruction file toward its line target. The historical prompt flow warned against skipping those sections in the upgrade prompt but not in the new-project prompt; that path no longer exists and per-agent guidance now lives under `workflow/setup/agents/`.

**Root cause:** A line budget and a required-section list lived in different places, so satisfying the budget silently violated the list.

---

## Lesson: Agents resolve contradictions by following whichever source they read first

**Status:** active | **Created:** 2026-03-20
**Incident count:** 3 | **Latest occurrence:** 2027-01-02

**Prevention:** When updating a concept that appears in several files, update the file agents read first, before or at the same time as the authoritative source. Never assume agents will reconcile a contradiction; they follow the first version they encounter.

**What happened:** A retired pre-v1.1 system-spec document showed the old five-step execution loop while `workflow/setup/reference/execution-loop.md` had the updated version with SCOPE, and the setup prompt told agents to read the retired spec first. Two consumer setups absorbed the stale loop, and seven of eight gaps in one of them traced to that single contradiction.

**Root cause:** Read order, not authority, decided which version an agent applied. Retiring the old doc removed this duplication, and the principle stands for any concept with more than one home.

**Recurrence 2027-01-02:** A new `/goat-plan` rule said to preserve checker failures. In a trial, the agent changed the plan's estimate until the check passed, then started work without asking. An older line in the same file already said "Writable modes apply corrections and rerun" (`workflow/skills/goat-plan/references/milestone-examples.md`, search: "Writable modes apply corrections"). The owner allowed total corrections only. The older line now points to that limit (search: "If only totals are wrong"). Before adding a rule, search the same file for an instruction that already covers the moment it applies, and change that one.

**Recurrence 2027-01-02 (planning interviews):** `/goat-plan` began saving every planning request, but the interview in `/goat-critique` still asked it for a chat-only plan unless the request carried write authority. A contract test expected the old wording, so the suite stayed green, and a review found the conflict before release. The handoff now saves by default too (`workflow/skills/goat-critique/references/interactive-intake.md`, search: "For a new plan, use File-Write"). When a skill's default changes, search every skill that hands work to it.

---

## Lesson: Removing a concept requires full-repo grep, not just code grep

**Status:** active | **Created:** 2026-03-22
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2027-01-02

**Prevention:** After removing or renaming a concept, search the entire tracked repository with `git grep -l` rather than a curated directory list, then run both `stats --check` and the harness audit, because they cover different surfaces and neither validates search anchors inside ADRs.

**What happened:** The project-shape concept removed under the historical ADR-002 survived in nine setup, workflow, and doc files after only `src/` and `test/` were searched, and the confusion-log concept removed under the historical ADR-001 was recreated by an agent because the constraint never reached the prompt. Current authority for both is `.goat-flow/learning-loop/decisions/ADR-033-goat-flow-directory-restructure.md`.

**Root cause:** A curated grep list encodes where the author expects the concept to live, while a removed concept survives exactly where nobody expected it.

**Recurrence 2026-08-15:** Consolidating 48 ADRs to 24 used a hand-enumerated target list that omitted `.goat-flow/glossary.md`, leaving its Instruction Budget row pointing at a deleted ADR. `stats --check` passed throughout because its anchor validation covers footgun, lesson, and pattern buckets only; the harness audit's `doc-paths-resolve` check caught it at 157 of 158 resolved. `.goat-flow/learning-loop/footguns/docs-drift.md` (search: `The audit validates structure`).

**Recurrence 2026-09-19:** Changing what the Gruff `hooks verify` scenarios accept left a stale sentence in `docs/cli.md` (search: `a non-source edit that must stay quiet`), which still listed `clean` as an accepted source result. The search before handoff covered a hand-picked directory list and the old advisory's literal strings, so prose that described the behaviour in other words was never matched. A requested second check found it with `git grep` for the scenario's subject words across every tracked file.

**Recurrence 2027-01-02 (before the removal):** A plan recommended deleting the table of retired command names as a leftover, after reading only the parser that prints their messages. The same table builds the audit warning for docs that still teach a removed command: `src/cli/audit/check-factual-claims.ts` (search: `removed-command-`). Three test files pin that warning. A search for every file that imports the table, run while writing the removal tasks, found it, and the table stayed. Search for every importer of a name before calling it unused, not only the file where it was first seen.

---

## Lesson: Optional setup fields need harness verification too

**Status:** active | **Created:** 2026-04-15

**Prevention:** When removing or downgrading a config concept, audit these surfaces together: the config scaffold, setup docs, prompt text, harness checks, harness summaries, and focused regressions. Run `goat-flow audit . --harness --format json` after the edit to confirm the user-facing contract matches the docs.

**What happened:** Two config fields were removed from the shipped 1.1.0 scaffold and setup flow to keep base setup smaller. The first verification pass checked the installer, setup docs, prompts, and the full suite; a later double-check read the harness code and found `audit --harness` still penalizing projects that correctly omitted those fields.

**Root cause:** The change was treated as simplifying a scaffold rather than changing the semantics of a public config concept, which also lives in advisory harness checks, summary copy, and recommendations.

---

## Lesson: Optional workflow state must not become audit or quality gates

**Status:** active | **Created:** 2026-05-03

**Prevention:** Deterministic audit may check that goat-flow-owned directories and hook registration surfaces exist, but must not score optional local workflow state or project-specific command calibration. Quality prompts must not flag unchecked task or milestone checkboxes, status fields, roadmap files, or completion percentages on their own; report a task-file issue only when an observed skill behaviour fails. Evidence anchors: `src/cli/audit/harness/check-recovery.ts` (search: `not audited`), `src/cli/audit/harness/check-verification.ts` (search: `evidence-before-claims`), `src/cli/prompt/compose-quality-static-sections.ts` (search: `Do NOT report them as quality findings`).

**What happened:** The dashboard rated Recovery low because audit treated unchecked milestone checkboxes as degraded recovery, and rated Verification low because a check required a structured or detected test command. The user corrected both: checkboxes are optional local state that can be long-term roadmap or brainstorming, and the project's test-command choice belongs in quality or release review rather than deterministic install audit.

**Root cause:** Local workflow state was scored as if it were installation state.

---

## Lesson: Installed settings.json deny patterns drifted from workflow templates undetected

**Status:** active | **Created:** 2026-04-26

**Prevention:** After changing deny patterns in `workflow/hooks/agent-config/`, run `bash scripts/preflight-checks.sh` and confirm `Agent Config Parity` passes. If a new settings surface or deny family is added, extend the parity map and its coverage validation in the same change. Evidence anchor: `scripts/preflight-checks.sh` (search: `Agent Config Parity`).

**What happened:** Multi-agent quality reports found `.claude/settings.json` carrying a narrower force-push deny pattern than the broader push deny in its template `workflow/hooks/agent-config/claude.json`, so the installed copy was weaker than intended and allowed feature-branch pushes the template blocked; another agent's installed settings were correct. The drift was invisible because no preflight or audit check compared installed settings patterns against their templates.

**Root cause:** Preflight had parity checks for skill files and shared references but none for settings deny patterns, and settings files are hand-maintained after install, so an edit to one agent's settings neither propagates nor gets verified.

---

## Lesson: mv/rename overwrites destination file without checking if it exists

**Status:** active | **Created:** 2026-03-21
**Incident count:** 3 | **Latest occurrence:** 2026-12-29

**Prevention:** Before any `mv`, `cp`, or Write that targets an existing path, run `ls` on the destination first and stop to ask if it exists; `mv -n` refuses to clobber. This is already a Never-tier rule in the instruction files, which forbid overwriting without checking the destination. Evidence anchor: `CLAUDE.md` (search: `Check the destination before overwrite`).

**What happened:** Asked to rename a v0.3 improvements TODO file to v0.4, the agent ran `mv` without checking that v0.4 already existed, overwriting it. When the user said "undo", the agent moved v0.4, by then holding v0.3's content, back to v0.3, destroying v0.4's original content. The file was untracked and unrecoverable.

**Root cause:** A rename was treated as a move of one file rather than a write to a path that might already hold something.

**Recurrence 2026-10-20:** Preparing a patch in a scratch tree exported from HEAD, the agent wrote a supposedly new integration test over an existing tracked suite. The Write result said "updated" rather than "created", so the original was restored before any patch was built. A scratch copy of HEAD holds every tracked file, so check the destination there as well. Evidence: `test/integration/hook-policy-node.test.ts` (search: `honors the saved ${policyIdentifier} opt-out`).

**Recurrence 2026-12-29:** The GIF recorder refused a screenshot path that was already taken, but the guide's own run without a recording saved to the same path unchecked. A real run replaced the earlier file with a new PNG and exited 0. Review caught it before release. When a guide offers a second way to do a step, give both ways the same file check and test both. Evidence: `workflow/skills/playbooks/manual-test-gif.md` (search: `os.path.lexists(still)`), `test/unit/manual-test-gif-recorder.test.ts` (search: `earlier evidence`).

---

## Lesson: Predicting a policy migration outcome needs the reader's defaults for omitted switches

**Status:** active | **Created:** 2026-09-19
**Decision changed:** Before a fix plan says what a policy fixture will do, resolve every switch the way the reader does, including switches the fixture omits, or run the case once against current code.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-10-08

**Prevention:** A fix plan's sentence about what a test case will show is a claim about current code. For hook-policy migrations, work out both the original and the requested choices: an omitted switch keeps its enforced default, and an upgrade can copy one switch's saved choice into another. If that trace is not quick, run the case before promising the outcome. Evidence anchors: `workflow/hooks/hook-policy-state.cjs` (search: `function effectivePolicyChoices`), `workflow/hooks/hook-policy-state.cjs` (search: `An older config may omit the Git switch`), `test/integration/setup-install-migrations.test.ts` (search: `requires policy review before migrating disabled split guardrail config`).

**What happened:** A goat-debug fix plan for 19 stale slow-suite tests split one legacy test into two cases. Conflicting 1.8.0 guard choices would be refused, and agreeing ones would still migrate. The agreeing fixture turned all three retired guards off and had no Git switch. The installer answered "GitHub policy review is required": the original choices resolved to dangerous off and Git on, and mixed choices with changed ownership files require review by contract. The milestone stopped at a checkpoint, the plan's claim was reported as wrong, and the user approved a policy-review case instead.

**Root cause:** "All guards off" was read from the keys the fixture wrote. The reader fills an omitted switch with its enforced default, so the fixture's effective choices disagreed.

**Recurrence 2026-10-08:** The setup fixture guessed the current-state action, omitted the required config state and created a legacy skill directory without the SKILL.md file the classifier probes. Its first run failed before the intended product assertions. After those contracts were corrected, the reviewed-repair assertion still reused a filesystem adapter whose cached contents predated the write. Read the real extraction options, state probes and adapter lifetime before modelling the workflow; use a fresh adapter after fixture changes. `test/integration/setup-install-deny-reconciliation.test.ts` (search: `Each audit needs a fresh adapter after a write`), `src/cli/classify-state.ts` (search: `collectOldSkills`), `src/cli/facts/orchestrator.ts` (search: `options.configState`) and `src/cli/facts/fs.ts` (search: `createCachedReadFile`) retain the contracts and corrected fixture.

**Recurrence 2026-10-08:** The follow-up review reproduced a missing Claude credential deny appearing in a healthy Codex setup prompt. Omitting `--agent` makes the CLI gather aggregate facts and render a prompt for each agent from the shared report. The new required-check supplement treated those facts as if they belonged only to the rendered agent. Filter them by that agent before supplementing the report; leave the shared report unchanged. `src/cli/cli-handlers.ts` (search: `runSetupPipeline`), `src/cli/prompt/compose-setup.ts` (search: `facts.agents.filter`) and `test/integration/setup-install-deny-reconciliation.test.ts` (search: `keeps multi-agent deny failures in the matching agent prompt`) retain the reader contract, correction and failing-then-passing regression.

## Lesson: A fail-closed dependency check reused for a notice reports problems that do not exist

**Status:** active | **Created:** 2026-11-24
**Decision changed:** Before reusing a check that treats unknown input as still dependent for user-facing output, require the reported condition to exist first.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-11-25

**Prevention:** Counting an unreadable config as a dependency is right before deleting files, because unknown means keep. The same answer in a closing summary becomes a false instruction. Before reusing such a check in a report, decide what the reader should see when the input is unreadable, and check that the reported condition exists. Evidence anchors: `src/cli/installer/retired-runtime.ts` (search: `an unreadable config alone must not report a pending runtime`), `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `lists an unreadable config only while a retired runtime file remains`).

**What happened:** The install summary gained a "Runtime cleanup pending" block built from the retired-runtime dependency check, which lists unparsable or non-regular provider configs as dependent. A review probe installed two agents, made `.agents/hooks.json` unparsable and reinstalled claude. The summary told the user to install antigravity although no retired file existed, and that install could not clear the notice. The check now returns nothing once every retired file is gone.

**Recurrence 2026-11-25:** Retired-row cleanup was widened for install to also drop stale-receipt references. Hook Sync calls the same function, so Sync began editing receipts while ADR-064 and Sync's own invariant said it never does. Review caught it from Sync's doc; both now state the exception. Before widening a shared helper, list every caller and recheck each one's documented contract. `src/cli/installer/retired-runtime.ts` (search: `forgetAbsentRetiredRows`), `src/cli/managed-setup-preview.ts` (search: `stale-receipt references for absent retired files`).

## Lesson: A rollback copy retaken on every attempt loses the original after a failed attempt changes state

**Status:** active | **Created:** 2026-11-25
**Decision changed:** Before adding a backup taken at the start of an operation that can fail part-way and be rerun, record what the copy came from and keep a matching copy on the rerun.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-12-05
**Severity:** CORRECTNESS

**Prevention:** A trigger such as "the config still names the old release" stays true after a failed attempt has already moved or converted other state. Test the rerun against the oldest supported starting layout, not only the latest one. Evidence anchors: `src/cli/local-state-migration.ts` (search: `earlierAttemptBackup`), `test/integration/local-state-migration.test.ts` (search: `keeps the first attempt's pre-upgrade copy`).

**What happened:** Install copied install state before an upgrade whenever the config named an older release. A reproduction installed release 1.16.0, made one template folder read-only so the upgrade failed after relocating and converting the install records, then reran it. The rerun replaced the copy with the converted records and told the user to restore into the new folder, which 1.16.0 does not read. A 1.18.0 project was unaffected because its records were already in the new form, which is why the first check missed it. The copy now has a record of its source release beside it, and a rerun from that release keeps it.

**Recurrence 2026-12-05:** A test stopped the installer after it published the backup directory and before it published the receipt. After the test changed the live records, retry copied those changed bytes over the original. A separate test found that an installer blocked by another writer had already published a backup. Hold the install claims while publishing, and have retry finish the staged copy and receipt before reading live bytes again. The regressions check the original bytes, release and restore path in `test/integration/local-state-migration.test.ts` (search: `finishes publishing the staged bytes and receipt`) and the blocked install in `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `leaves upgrade recovery state untouched`).

The repair recheck found two cases where the directory existed but belonged to another release. A pending 1.15.0 copy let migration move the 1.16.0 records before saving their legacy restore path. A missing staged copy also let retry label the 1.15.0 public backup as 1.16.0. Check the release and source directory before moving legacy records or replacing an existing receipt. The regression tests are `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `keeps legacy records in place`) and `test/integration/local-state-migration.test.ts` (search: `preserves the published receipt`).

## Lesson: A name-based exclude in a scratch-copy replay drops nested managed folders and fakes a blocked upgrade

**Status:** active | **Created:** 2026-11-25
**Decision changed:** Anchor every exclude in a scratch-copy upgrade replay to the project root and keep managed READMEs inside excluded local folders before treating a blocked preview as a product failure.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** An rsync rule such as `--exclude=vendor` matches every folder with that name, including the managed `.goat-flow/hooks/vendor/`; excluding `.goat-flow/logs` or `.goat-flow/scratchpad` wholesale also drops their managed README and `.gitignore` files. The preview then reports those managed files missing and blocks. Use root-anchored rules (`--exclude=/vendor`), include the managed files before excluding the rest of a local folder, and write long replay output to a file instead of piping it into `head`, which can end the run early. Evidence anchors: `src/cli/managed-setup-preview.ts` (search: `const BLOCKING_STATES`).

**What happened:** An upgrade replay on a copy of a gruff port blocked on 10 missing managed files, all removed by the copy filter, and a `| head` cut the same run short after its first install. With root-anchored excludes the copy previewed as a warning and every install exited 0.

## Lesson: A preview verdict proven only on projects the source CLI installed misses records the released version left behind

**Status:** active | **Created:** 2026-11-26
**Decision changed:** Before treating an install-preview verdict rule as done, replay it on a copy of a real project upgraded with the published release, not only on fixtures the source CLI installed.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** A fixture installed by the source CLI never holds state that only an older release writes, such as an install record for a file that release left behind after the file was deleted. Replay the preview on a copy of a project the published release upgraded before ticking a verdict claim, and add a failing-first fixture for any leftover the replay finds. Evidence anchors: `src/cli/managed-setup-preview.ts` (search: `a retired file already gone (action none) only drops its record`), `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `A record whose file is already gone needs no decision`).

**What happened:** A new rule made a finished install preview `pass`. The four-agent fixture test passed, but a copy of a gruff port upgraded with the published release previewed `warning` for all four agents. The cause was one install record for a renamed playbook whose file was already gone: the published release kept such records, while the source CLI forgets them on its next install, so no fixture it built had one. The row needed no decision, so the verdict rule now ignores a retired row whose file is gone, and the absent-record test checks it.
