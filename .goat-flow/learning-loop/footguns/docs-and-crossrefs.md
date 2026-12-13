---
category: docs-and-crossrefs
last_reviewed: 2026-12-12
---

## Footgun: Path validators can treat gitignored local-state markers as missing docs

**Status:** active | **Created:** 2026-06-07 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 6 | **Latest occurrence:** 2026-12-12

**Prevention:** When adding or tightening path validation, classify paths before checking existence: committed setup and doc files must resolve, while gitignored local-state paths are valid navigation vocabulary. Classify exceptional policy paths before generic skip predicates. Keep `scripts/check-path-integrity.sh` and `doc-paths-resolve` on the same local-state exemption policy, and never let a basename fallback search untracked trees, because a fallback is only as trustworthy as the tree it searches.

**Symptoms:** A clean checkout fails the harness `doc-paths-resolve` check because a committed doc names an intentionally gitignored local-state file. In the 1.10.0 release pass, `.goat-flow/glossary.md` (search: `Active Plan Marker`) referenced `.goat-flow/plans/.active`, and a simulated clean checkout without that marker made `goat-flow audit --harness` fail Context with `.goat-flow/glossary.md: unresolved`.

**Why it happens:** Path validators equate "backticked repo path" with "committed file that must exist", but goat-flow also has checkout-local coordination paths (plan markers, scratchpad notes, local logs, dashboard state, project identity) that are deliberately gitignored yet must be named in docs and prompts.

**Evidence:** `src/cli/audit/harness/check-context.ts` (search: `isGitignoredLocalStatePath`) exempts local-state paths before existence checks; `test/unit/audit-command/scoring-model.test.ts` (search: `absent gitignored local-state paths`) reproduces the clean checkout with `.goat-flow/plans/.active`, `.goat-flow/logs/quality/example.json`, `.goat-flow/scratchpad/notes.md`, `.goat-flow/project-id`, and `.goat-flow/dashboard-state.json` missing. **Recurrence 2026-08-01, opposite direction:** `scripts/check-path-integrity.sh` section 8 resolved a `docs/*.md` ref by finding its basename anywhere under the repo, so worktree and scratchpad copies satisfied `docs/coding-standards/git-commit.md` and a plan README satisfied `ISSUE.md`; the check passed on every developer machine and failed only on CI's tracked-only checkout in PR #57. Section 8 now prunes `.claude/worktrees`, `.goat-flow/plans`, `.goat-flow/scratchpad`, and `.goat-flow/logs` and exempts the two refs absent by design, covered by `test/integration/path-integrity.test.ts` (search: `docs cross-references`). **Recurrence 2026-08-04:** `evaluateSearchAnchors` called `isCheckableForStaleness` before classifying gitignored evidence, making that violation branch unreachable until `test/unit/learning-loop.test.ts` (search: `flags a gitignored plans path used as a search anchor even when the file exists`) caught it. **Recurrence 2026-12-08:** A skills document named two files a skill writes under gitignored plan or scratchpad folders by bare name: `docs/skills.md` (search: `SCENARIOS_PLAN.md`). Section 8 reported both as missing, because its exemption is a fixed list of names: `scripts/check-path-integrity.sh` (search: `Names docs must be able to state`). A doc that names a new skill-written file needs that name added there in the same change. **Recurrence 2026-12-11:** the same document gained the numbered re-test names `SCENARIOS_TESTED_v2.md` and `SCENARIOS_TESTED_v3.md` without a list update, and preflight failed on path integrity alone. The exemption then covered numbered re-tests, checked by `test/integration/path-integrity.test.ts` (search: `A re-test writes`).

**Recurrence 2026-12-12:** The shell glob also accepted `SCENARIOS_TESTED_v2typo.md` and `SCENARIOS_TESTED_v1.md`. The first run of `test/integration/path-integrity.test.ts` (search: `reports misspelled re-test filenames`) missed both errors. `scripts/check-path-integrity.sh` (search: `^SCENARIOS_TESTED_r`) now exempts only numeric testing rounds starting at 2. The round suffix avoids the instruction conflict with versioned file variants.

---

## Footgun: Playbooks reference goat-flow repo-internal files absent from consumer installs

**Status:** active | **Created:** 2026-05-29 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-07-14

**Prevention:** Keep playbook rules self-contained; reference only installed siblings and the consumer's instruction files, and move goat-flow-specific commands, scans, and ADR pointers into goat-flow's own instruction files. Before declaring a playbook or shipped skill done, grep it for `\.goat-flow/(decisions|lessons|patterns|footguns)|src/cli|scripts/|ADR-|check-(drift|goat-flow)|stats --check|DESIGN_TARGET` and confirm any `scripts/...` path it names is listed in `workflow/manifest.json`; otherwise genericize it. Triage each hit: a reference to a learning-loop directory the consumer is meant to populate is portable, because `src/cli/installer/apply.ts` (search: `manifest.required_dirs`) seeds those directories, and only a specific goat-flow-authored file or ADR number is dead.

**Symptoms:** A playbook under `workflow/skills/playbooks/` or a skill under `workflow/skills/` cites an ADR, CLI source, a learning-loop file, an unshipped script such as `scripts/install-browser-tools.sh`, roadmap jargon, or a not-yet-existing file. The reference resolves in this repo and is dead in every consumer install.

**Why it happens:** Playbooks are both goat-flow's working docs and shipped artifacts, and `check-drift.ts` enforces template-versus-installed byte parity, which a repo-internal reference passes identically in both copies.

**Evidence:** The 2026-05-29 pass removed repo-only pointers from `workflow/skills/playbooks/code-comments.md` (search: `Related References`) and `workflow/skills/playbooks/gruff-code-quality.md` (search: `Related References`). **Recurrence 2026-06-05:** `workflow/skills/playbooks/browser-use.md` (search: `browser-use-python`), `workflow/skills/playbooks/page-capture.md` (search: `browser-use-python`), and `workflow/skills/goat-debug/SKILL.md` (search: `Browser evidence detection`) dropped the unshipped installer script for portable package commands; the same day a critique flagged `deployment.md`'s generic decisions-directory reference and was retracted once the installer seeding was verified. **Recurrence 2026-07-14:** the change linked `hook-policy-testing.md` to three goat-flow-authored files and two gitignored milestone files; parity passed, but `test/integration/audit-drift.test.ts` failed on links resolving under nonexistent `workflow/learning-loop/` paths and `test/integration/setup-quality-lifecycle.test.ts` proved the milestone files never reach a consumer. The playbook now carries its policy inline and links only `.goat-flow/skill-docs/playbooks/hook-policy-testing.md` (search: `## Related References`).

## Footgun: Agent capability metadata goes stale when upstream docs add hooks

**Status:** active | **Created:** 2026-05-26 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Re-check each provider, event, and result channel instead of carrying agent-level support forward.
**Trigger phase:** READ
**Incident count:** 5 | **Latest occurrence:** 2026-12-12

**Prevention:** Check current primary docs and the local binary, then prove the exact event, payload, command, response, continuation, and model visibility separately. Treat config, matchers, and fallbacks as feasibility evidence only. After a correction, grep every product, prose, template, and test consumer for the superseded claim.

**Symptoms:** Hook support drifts independently by event and response channel. Antigravity's 2026-05-26 correction proved PreToolUse config.

**Recurrence 2026-05-28:** Its Gruff correction proved PostToolUse input through file matchers, a separate event from the PreToolUse proof.

**Recurrence 2026-08-10:** Those input paths were still cited as full Gruff support after provider evidence showed their output could not reach the active model.

**Recurrence 2026-12-12:** AGY 1.5.29 still accepts only an empty result for PostToolUse. The supported route adds a separate PreInvocation handler that delivers the findings. Historical references to the old exclusion broke when the registry and tests changed.

**Why it happens:** Capability tables freeze one observation and reuse it across events, and setup docs, dashboard state, audit logic, tests, and learning entries then reinforce a claim structural checks cannot validate.

**Evidence:** `workflow/manifest.json` (search: `"hook_config_file": ".agents/hooks.json"`) records the project hook surface without claiming every event returns a result; `src/cli/server/agent-hook-command.ts` (search: `spec.id === "gruff-code-quality"`) proves Antigravity input routing only; `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v2:antigravity:post-tool`) records the two-event adapter; `test/unit/hook-registrar-surfaces.test.ts` (search: `requires both AGY Gruff events`) checks both handlers and rejects a nested lifecycle row. **Recurrence 2026-08-23:** the first compatibility matrix said Claude subagents could not spawn subagents, while the current [Claude Code subagent reference](https://code.claude.com/docs/en/sub-agents) says they delegate up to three layers by default and the installed CLI was 2.1.240; rechecking removed that false blocker before the ADR draft.

## Footgun: Active footgun Symptoms paragraph drifts after the underlying bug is fixed

**Status:** active | **Created:** 2026-05-25 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** When a behavior fix changes evidence cited by an active footgun, update or resolve that entry in the same change.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 7
**Latest occurrence:** 2026-11-30

**Prevention:** When you fix a bug that has a footgun entry, in the same change either rewrite its Symptoms to the principle the fix demonstrates with anchors at the current shape, or move it to Resolved with a one-line summary; never leave an active entry whose anchors do not resolve. When reviewing a bucket, treat a zero-hit anchor or one that contradicts the prose as a SEV signal. `stats --check` validates literal `(search: ...)` anchors in footguns and lessons and promotes stale existing-target anchors in patterns to blocking findings; `audit --check-content` applies the same literal check to current guidance and accepted ADR evidence. Give each search needle its own full repository path; a bare ADR number does not reset the validator's preceding target. The lifecycle is incident, active footgun, fix, then rewrite or resolve; skipping the last step punishes the agents who follow anchors.

**Symptoms:** An entry tagged `**Status:** active` has good Prevention rules but a Symptoms paragraph describing an obsolete code shape, with an anchor that resolves to contradicting behaviour or to nothing, so agents chase removed code or distrust the whole bucket.

**Why it happens:** The fixer updates code, tests, and release prose but not the footgun, and the Status stays active because the principle holds while the cited identifier goes stale; index freshness cannot prove prose still matches the call site.

**Evidence:** A Codex quality report on 2026-05-25 flagged a setup footgun about the Codex install migration matcher, whose Symptoms named a matcher that the v1.8.0 installer refactor had replaced with a single `isInvalidNoneKey` predicate. That footgun was resolved with current anchors, then deleted on 2026-11-30 with the other resolved entries. **Recurrence 2026-08-04:** the first anchor evaluator missed chained needles and root dotfiles, and naive carry-over crossed sentence boundaries; the final grammar follows chains only from an explicit same-sentence target, per `test/unit/check-content-quality.test.ts` (search: `validates every chained search needle`), (search: `does not guess a target for an unqualified search anchor`), and (search: `validates root dotfile search anchors`). **Recurrence 2026-08-07:** `.goat-flow/learning-loop/footguns/auditor.md` (search: `## Footgun: The deny-mechanism runtime smoke executes the target checkout's own hook command`) was corrected at 07:09 to describe a dashboard audit using `"full"`, and commit `19046c08` changed `src/cli/server/dashboard-audit-routes.ts` (search: `agentFilter === null ? "present-only" : "static"`) at 17:06 without refreshing it; `test/integration/dashboard-audit-api.test.ts` (search: `does not execute selected-project hook launcher in /api/audit`) proves the old claim false. **Recurrence 2026-08-10:** the Antigravity capability entry and a resolved migration entry still cited local Gruff wiring as current support after the registry stopped registering it; both now distinguish runnable input handling from model-visible delivery. **Recurrence 2026-09-05:** a concision rewrite of every footgun bucket produced eight `stats --check` findings across three runs, all from the validator's grammar rather than from stale code: two `(search: ...)` needles were re-attributed to a different file named earlier in the same sentence, one long-dead needle surfaced only once its citation used the validated form, one rewording broke an inbound anchor from `.goat-flow/learning-loop/patterns/architecture.md`, a sibling cited as bare `hooks.md` was validated instead of skipped, an entry that named its own bucket without a path lost its only evidence anchor, and the words "retired in" followed by a version number counted against the last active entry twice, once in a trailing resolved bullet list and once in this paragraph's first draft, per `src/cli/facts/shared/learning-loop-sections.ts` (search: `uses retired-file evidence`). Give every needle its own full path in the same sentence, grep inbound anchors before rewording, and keep that phrasing out of active sections.


**Recurrence 2026-09-30:** The new adoption rows in `.goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md` (search: `### Adoption rulings`) cited the full skill-conventions path and then abbreviated the next evidence owner to ADR-009. `audit --check-content` reported two stale anchors against skill-conventions although both literals exist in ADR-009. `src/cli/facts/shared/search-anchors.ts` (search: `extractVisibleSearchAnchorCitations`) retains the preceding full file target across that same-sentence abbreviation. Repeat the full ADR path before each needle; verify the actual content audit before accepting the citation.

The follow-up review found a second symptom in `.goat-flow/learning-loop/decisions/ADR-033-goat-flow-directory-restructure.md` (search: `Second memory store (wiki, vector or graph)`): an abbreviated ADR owner and two needles inside one parenthesis group left both self-citations unchecked. Passing that row to `src/cli/facts/shared/search-anchors.ts` (search: `evaluateSearchAnchors`) returned only its architecture citation. A full path and separate search group for each needle made all three intended citations valid. Check that the evaluator returns every intended citation; zero stale findings alone does not prove coverage.

**Recurrence 2026-11-30 (bulk re-point):** Moving 257 needles from the frozen Bash hook fixture to the Node hooks rewrote only the search groups attached to each fixture path. Five later groups in the same sentences still held Bash names and resolved against the new Node file, so `stats --check` reported them as `stale-ref`. Fifteen multi-needle groups after "the corpus" had borrowed the fixture path unchecked all along. Each now names its own file. `src/cli/facts/shared/search-anchors.ts` (search: `activeFilePathAfterGap`) carries a target to every later group in the sentence, so a path rewrite must rewrite those groups too. The same file now checks every needle in a multi-needle group (search: `function searchGroupCitations`); turning that on exposed 15 citations that had been stale while unchecked, including six in a deleted installer.

---

## Footgun: Cross-reference fragility across docs

**Status:** active | **Created:** 2026-03-18 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Stage a rename before registering its destination; search all tracked files, not only Markdown, for old paths.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 11
**Latest occurrence:** 2026-11-14

**Prevention:** Before a rename, use `git grep` for the exact path and bare filename across all tracked files, stage the destination before changing existence-validated pointers, and repeat both sweeps after edits, classifying old-path hits as compatibility, legacy, or history; include hidden-file `rg` when ignored state matters. After merging a learning-loop bucket or generated index, run `goat-flow index` and `goat-flow stats --check` even when Git reports a clean auto-merge. For semantic-anchor changes, search all tracked text, including hidden learning buckets; prefer stable function or event identities over test titles that describe a temporary evidence state. When moving reference sections, inspect every test reader of the old owner; heading searches miss phrase-based assertions. New registered owners also need explicit fixture inventories, and machine-parsed catalogues retain their declared item grammar. Before consolidating fixture inventories, inspect literal filename-enrollment tests as well as runtime consumers; preserve independent fixtures when their contract requires them. This is DoD gate #6.

**Symptoms:** A renamed or moved file breaks links in several documents at once. The glossary's Canonical File column, the `NEXT:` links in `workflow/setup/01-system-overview.md`, and the component tables in `.goat-flow/architecture.md` are dense pointer maps, so one stale path misleads setup, glossary, and architecture readers together.

**Why it happens:** Hundreds of committed Markdown files reference each other by relative path (`git ls-files '*.md' | wc -l` gives the current count), so renaming one file typically breaks references in 5 to 10 others.

**Evidence:** The original incident was the historical setup-step renumber, which left the glossary pointing at the removed 09-customise-to-project step. Enforcers: `src/cli/audit/provenance-types.ts` (search: `evidence_path does not exist`), `scripts/profile-dashboard-audit.mjs` (search: `Synthetic. Commit rules`), `src/cli/facts/shared/search-anchors.ts` (search: `Validate one parsed citation`), `test/integration/hook-effective-state.test.ts` (search: `currentHookProviderSupportGate`), `src/cli/stats/stats.ts` (search: `stale file ref`), `src/cli/stats/index-freshness.ts` (search: `const expected = formatIndex`). The three stale pointers that renumber left are since fixed to `workflow/setup/05-customise-to-project.md` and `workflow/setup/03-install-skills.md`.

**Recurrence (date not recorded, ADR pointer):** The same renumber left a historical evidence-lifecycle ADR entry pointing at the removed 09-customise-to-project step.

**Recurrence (date not recorded, install step):** A decision record still referenced the removed 05-install-skills step after the install step moved to `workflow/setup/03-install-skills.md`.

**Recurrence 2026-07-27:** A declaration registered a destination before its implementation created it, so audit failed `evidence_path does not exist`.

**Recurrence 2026-07-27 (synthetic config):** The implementation then missed two synthetic config references.

**Recurrence 2026-08-09:** Correcting the timeout premise left removed-phrase anchors in two roadmaps and two analysis reports that `rg --hidden --no-ignore` caught.

**Recurrence 2026-08-27:** Renaming the Codex capture-expiry integration test updated the new recurrence but left an older one pointing at the previous title.

**Recurrence 2026-08-27 (auto-merge):** Later that day Git auto-merged concurrent edits to a bucket and its generated index without a textual conflict, while the combined index kept the old decision text and token estimate; `stats --check` caught both.

**Recurrence 2026-09-18:** The change renewed the Codex Stop expiry test and repaired its lesson citation, but its four-file patch omitted the older citation in this footgun. The foreground learning check reported that test title as a stale file reference after both test owners passed. The source-wide search located this remaining citation. Evidence: `test/integration/hook-effective-state.test.ts` (search: `currentHookProviderSupportGate`), `src/cli/stats/stats.ts` (search: `stale file ref`).

**Recurrence 2026-11-14:** A skill-reference split moved two evidence sections unchanged into `workflow/skills/goat-clarity/references/receipt-evidence.md`. Three phrase-based readers still loaded the old owner: contracts reported `# pass 154`, `# fail 3`; redirecting their reads preserved all assertions and yielded `# pass 157`, `# fail 0`. Later preflight reported five failures from two fixture inventories omitting the newly required playbook, and content lint rejected an annotation in the filename-only architecture catalogue. Evidence: `test/contract/skill-hardening-clarity.test.ts` (search: `const RECEIPT_REFERENCE_PATH`), `test/fixtures/projects/index.ts` (search: `HEALTHY_STANDALONE_PLAYBOOK_FILENAMES`), `test/integration/audit-build.test.ts` (search: `requiredSkillDocsFiles`), `src/cli/audit/check-factual-semantic-drift.ts` (search: `skill-playbook-inventory-drift`). These failures were captured before the fixture/catalogue repairs.


**Recurrence 2026-11-14:** The approved review repairs shortened the helper comment cited by two lesson references; stats reported both as stale until the phrase was restored. Deriving two healthy fixture inventories from the runtime registry then failed four filename-enrollment assertions. Reverting only that optional refactor preserved the independent inventories and restored the focused suites to `# pass 70`, `# fail 0`. Evidence: `test/integration/audit-drift.helpers.ts` (search: `Write canonical skill stubs`), `test/contract/naming-placement-playbook-doctrine.test.ts` (search: `naming and placement enrollment`), `test/contract/test-selection-playbook-doctrine.test.ts` (search: `test-selection enrollment`).

---

## Footgun: Consolidating a rule stated several ways deletes the riders only one variant carried

**Status:** active | **Created:** 2026-08-18 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Before merging divergent statements of one rule, list every distinct clause across all variants, not only the clause they disagree about. Merge on the conflict, then re-add each rider the merged text dropped.
**Trigger phase:** ACT
**Incident count:** 2
**Latest occurrence:** 2026-08-18

**Prevention:** Enumerate the clause set across every variant before merging and diff the merged text against that set, not against any single source. Pin the recovered rider with a contract assertion in the same change, because a clause no test names is the one the next consolidation deletes. Prefer a pointer over a restatement at every non-owner site; a summary beside the owner is a new variant. Anchor: `test/contract/skill-hardening-shared-2.test.ts` (search: `no other style rule applies unless the user asks`).

**Symptoms:** A deduplication pass makes one rule consistent and silently narrows it, and every contract still passes because the deleted clause existed in prose in exactly one variant.

**Why it happens:** Divergence analysis fixes attention on the axis where variants disagree. Clauses orthogonal to that axis ride along in only some variants and have no advocate during the merge, the shortest consistent wording drops them, and a word budget rewards exactly that. The trap fires again when the merged rule is restated beside its pointer.

**Evidence:** 2026-08-18: three sites stated the replies-editing permission in `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` (search: `Replies are deliberately narrow`) and `.goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md` (search: `Replies to people receive`), disagreeing on whether a diagnosed social cost authorises an edit; only two carried a requested-tone escape, consolidating on the social-cost axis removed it from all three, and the first repair restated `correctness and residue only` as absolute in the Audience paragraph while the owner read `unless the user asks`. The playbook forbids that class of change in its own Correctness and Meaning section (search: `an optional action into a required one`). **Recurrence 2026-08-18:** a line-density rewrite across seven instruction surfaces dropped the user-only commit rider, the current-session GitHub authorization rider, and two canonical retrieval-order phrases; preflight failed 10 of 2,084 tests, and the focused suite failed 4 of 44 until every rider and grep-stable phrase returned. Enforcers: `test/contract/command-phrases.test.ts` (search: `agent mutation and external-write authority`) and `scripts/check-instruction-parity.mjs` (search: `MAX_INSTRUCTION_LINE_CHARACTERS`).

---

## Footgun: ADR renumbering breaks cross-references

**Status:** active | **Created:** 2026-05-18 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-10-10

**Prevention:** When deleting, compacting, or renumbering ADRs, grep `.goat-flow/learning-loop/decisions/` for every old `ADR-NNN` token and replace historical references with the deleted slug, not only the number. Retarget current requirements to a surviving architecture, decision or executable contract; bare ADR numbers can evade path checks. Then check topic: each remaining `ADR-NNN` reference either matches the current target title or says `now-removed ADR-NNN-slug`.

**Symptoms:** ADR notes that say "absorbs ADR-NNN" or "supersedes ADR-NNN" point at the wrong decision after deletion and renumbering. The number still resolves, so a path-existence check misses the break while readers land on an unrelated topic.

**Why it happens:** The ADR number is both identity and order. On 2026-04-18 historical stubs were deleted and survivors compact-renumbered, but prose kept the numeric labels without the deleted slug.

**Evidence:** A 2026-05-18 cleanup found three numeric references whose numbers resolved but whose topics no longer matched; the concrete links are fixed and retained under `.goat-flow/learning-loop/footguns/docs-and-crossrefs.md` (search: `ADR renumbering concrete examples`).

**Recurrence 2026-10-10:** Deleting the hook-trust decision left current requirements citing its bare number in other ADRs, footguns and the registration generator while preflight still passed. A full tracked-token search found the remaining owners. Current trust and evidence rules now cite `.goat-flow/architecture.md` (search: `### Hook Provider and Result Contracts`), registration freezes cite `.goat-flow/learning-loop/decisions/ADR-053-claude-structured-hook-descriptors.md` (search: `applicable exact-version evidence`), and the generator lesson anchors `src/cli/server/agent-hook-command.ts` (search: `LEGACY_REGISTRATION_RECOGNITION_FRAGMENT`).

---

## Footgun: Version bump checks do not cover synthetic project config strings

**Status:** active | **Created:** 2026-04-30 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 7 | **Latest occurrence:** 2026-10-23

**Prevention:** Derive fanout from manifest ownership. After every bump, search tracked release surfaces for literal and regex-escaped old versions, capture the release snapshot, run packed-byte canaries, and run the full suite.

**Symptoms:** Curated version and mirror checks pass while fixtures, examples, or newly shipped runtimes retain the previous release.

**Why it happens:** The writer and the checker share the same incomplete list, so agreement does not prove coverage.

**Evidence:** The v1.3.2 bump missed synthetic dashboard projects, and later bumps repeated the miss as the recurrences below record. Anchors: `scripts/bump-version.sh` (search: `manifest_hook_runtime_paths`), `scripts/check-versions.mjs` (search: `hookRuntimeTemplates`), `test/contract/skill-hardening-review-1.test.ts` (search: `registers evidenced goat-review reasoning traps across every root`), `test/unit/manifest.test.ts` (search: `provides a readable snapshot for every changelog release`).

**Recurrence (date not recorded, v1.6.1 bump):** The bump missed stale playbook frontmatter under `workflow/skills/playbooks/`.

**Recurrence 2026-08-03 (v1.15.0 bump):** The bump missed plan examples and regex-escaped assertions that still named 1.14.0.

**Recurrence 2026-08-10 (v1.15.1 runtimes):** The 1.15.1 bump first stamped only shell hooks and omitted the shared Node hook runtimes.

**Recurrence 2026-08-10 (v1.15.1 final proof):** Final proof then found two 1.15.0 contract assertions and no frozen v1.15.1 manifest snapshot.

**Recurrence 2026-10-11:** The 1.18.0 bump left `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` and its installed mirror stamped 1.17.0, and `check-versions` passed. Both the writer and the checker scan only top-level `workflow/hooks`, but the audit requires the nested stamp, so `audit` failed `Hook version` until both stamps were edited by hand. The same bump also needed a hand edit to the packed `--version` assertion in `test/integration/packaged-hook-install.test.ts` (search: `packedVersionResult.stdout.trim()`). The writer now stamps and mirrors every stamped nested module, `scripts/bump-version.sh` (search: `nested_hook_runtime`), and the checker verifies the same set, `scripts/check-versions.mjs` (search: `nestedStampedHookTemplates`). A nested module that the audit requires but that has no stamp falls outside both. Audit anchor: `src/cli/audit/check-goat-flow.ts` (search: `.goat-flow/hooks/policy-evaluation.mjs`).


**Recurrence 2026-10-23:** The native-hook cutover stamped the package, instructions and mirrors to 1.19.0, and `check-versions` passed. Instruction parity and the full fast suite then failed because the prepared changelog heading was absent. The heading also requires a manifest snapshot. Include both paths in the reviewed bump packet before stamping. Evidence: `scripts/check-instruction-parity.mjs` (`readReleaseMetadata`), `test/unit/local-instructions.test.ts` (search: `rejects a live instruction header date that differs from the changelog release`), and `test/unit/manifest.test.ts` (search: `provides a readable snapshot for every changelog release`).

---

## Footgun: Filesystem-backed validation can miss untracked or ignored replacement files

**Status:** active | **Created:** 2026-04-19 | **Evidence:** ACTUAL_MEASURED

**Prevention:** After any add, rename, or delete tied to setup, dashboard views, or repo-local policy files, run `git status --short` and `git ls-files --error-unmatch <path>` to confirm the replacement path is tracked. When introducing a tracked file under `.goat-flow/`, update `.goat-flow/.gitignore` in the same change, or the fix is local-only.

**Symptoms:** Local validation passes, but the next commit or CI run breaks because the replacement file exists only in the working tree, so the repo looks fixed to the operator while collaborators still get the broken state.

**Why it happens:** Several verification paths inspect the real filesystem, not the git index, and `.goat-flow/.gitignore` ignores almost everything by default, so a new repo-local file can look present while remaining impossible to commit.

**Evidence:** `src/cli/manifest/manifest.ts` (search: `readdirSync(dir)`) validates `facts.dashboard_views` against the working tree; `src/dashboard/index.html` (search: `views/setup.html`) can include a replacement view that is still untracked; `.goat-flow/.gitignore` (search: `*`) ignores new `.goat-flow/*` files unless whitelisted, which masked `.goat-flow/security-policy.md` during local verification.

---

## Footgun: Prose examples for agent-specific paths drift from the manifest

**Status:** active | **Created:** 2026-04-21 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Before hand-writing an agent-specific path in prose, grep `workflow/manifest.json` for that agent's `skills_dir`, `hooks_dir`, `settings`, or `instruction_file` entry and copy the exact value. When listing satellite-agent directories as examples, enumerate the distinct manifest paths (today `.claude/skills/`, `.agents/skills/`, `.github/skills/`) rather than inventing per-agent subdirectories from agent names, because `doc-paths-resolve` checks only that a path exists, not that it belongs to the named agent.

**Symptoms:** A doc lists an agent-specific path such as `.gemini/skills/` that does not match the manifest. When the wrong path happens not to exist, every agent card drops to 75% Context with the same finding; when it exists, the doc is silently wrong.

**Why it happens:** Prose guesses paths from agent names, but Antigravity and Codex share `.agents/skills/`, so name-based inference is wrong by default for those agents, and the audit verifies existence only.

**Evidence:** `workflow/manifest.json` (search: `"skills_dir"`) has four entries and three distinct paths; `docs/audit-and-quality.md` (search: `satellite agents' skill dirs`) previously named `.gemini/skills/`, which never existed; `src/cli/audit/harness/check-context.ts` (search: `extractBacktickPaths`) is existence-only; `.goat-flow/learning-loop/decisions/ADR-020-add-copilot-cli.md` (search: `Canonical agents`) records the four-agent identity of Claude, Codex, Antigravity, and Copilot.

---

## Footgun: A one-sided merge can revert a fix while its lesson keeps citing it

**Status:** active | **Created:** 2026-10-03 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a learning-loop anchor goes stale after a merge, diff the cited file against both merge parents before editing the entry; restore dropped code rather than rewriting the entry to match it.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Check each cited file the merge touched. If both sides changed it since `git merge-base <parent1> <parent2>` and `git diff <parent> <merge> -- <file>` is empty for one parent, the merge kept that parent's copy wholesale. Re-merge the dropped commit with `git merge-file` against the merge base, keep both sides' tests, and run the restored tests against the merge result to confirm they catch the loss.

**Symptoms:** `goat-flow stats --check` reports `stale-ref` for anchors that exist on one branch, and audit fails "Feedback loop directories exist". The audit's fix text says to update the entry. Doing that would leave the lesson describing safeguards the code no longer has.

**Why it happens:** Code, its tests, and the lesson citing them merge independently. Taking one side for the conflicted script and test drops the other branch's fix, while the lesson bucket merges cleanly with both branches' text. The kept script and test come from the same commit, so only the stale anchor disagrees.

**Evidence:** Merge `46bc6d10` (main into dev, 2026-10-03) kept `scripts/npm-publish.sh` and `test/integration/npm-publish.test.ts` exactly as main's `9984a303` had them. That dropped dev-only `0f65374c`: browser login with the inherited OTP cleared, a direct `configure_token_from_env` call so a failed `mktemp` stops publishing, and `--dry-run=false` on the confirmed publish. `.goat-flow/learning-loop/lessons/npm-publishing.md` still cited all three, and `stats --check` reported three stale refs. Re-merging `0f65374c` onto the merge result (5 conflict hunks per file) restored them alongside main's CI fast path. Run against the merge result's script, the restored suite failed 12 of 17: a failed `mktemp` still exited 0, and with input matching the old prompts the confirmed publish resolved `publish-dry-run:true`. Against the restored script, `test/integration/npm-publish.test.ts` (search: `performs the confirmed publish despite inherited dry-run settings`) and the rest of the suite passed 17 of 17, and the stale refs cleared.

---

## Resolved Entries

> Historical record. These entries are no longer active traps.

- **Concept duplication across core docs** (resolved 2026-04-14) - v1.1.0 removed four conflicting doc files; `workflow/setup/reference/execution-loop.md` is the single source.
- **Product surface count drift across code, docs, config, and tests** (resolved 2026-04-14) - 14 skill-count inconsistencies fixed after the goat-sbao extraction.
- **Skill template paths use framework-local paths instead of project-local paths** (resolved 2026-04-12) - references moved off `workflow/templates/`; the interim `.goat-flow/templates/` was retired and shared references now live at `.goat-flow/skill-docs/`.
- **Refactor cleanup doesn't reach bash script conditional guards** (resolved 2026-04-13) - a dead `[[ -f src/cli/rubric/version.ts ]]` guard silently skipped 74 lines of version checks.
- **Partial feature removal leaves type and detection artifacts** (resolved 2026-04-14) - Copilot removed from type unions, UI name mappers, terminal runner maps, and SKILL_ROOTS after the agent removal.
- **Line target inconsistency for project shapes** (resolved 2026-03-18) - one value for all shapes per ADR-023.
- **CONTRIBUTING.md directs contributors to the wrong subsystem** (resolved 2026-04-13) - rewritten to describe build checks in `check-goat-flow.ts` plus `check-agent-setup.ts` and quality checks in `src/cli/audit/harness/`.
- **Stale references from old project structure** (resolved 2026-04-15) - `ai-workflow-framework` no longer appears anywhere in the repo.
- **Preflight validates doc totals but not sub-breakdowns** (resolved 2026-04-17) - `scripts/preflight-checks.sh` (search: `B.8a2: Sub-breakdown validation`) validates the `(N setup + M agent)` breakdown in `.goat-flow/architecture.md`, not only the total.
- **Dashboard session-limit constants drift across server, UI, docs, and tests** (resolved 2026-04-19) - `src/cli/server/terminal.ts` (search: `MAX_SESSIONS`) exports the constant, `src/cli/server/dashboard-terminal.ts` (search: `MAX_SESSIONS`) imports it, `test/integration/dashboard-server-dashboard-terminal-endpoints.test.ts` (search: `payload.maxSessions`) asserts it, and `docs/dashboard.md` says "Maximum 10 concurrent sessions"; grep `maxSessions`, `serverSessions.length >=`, and `Maximum of` before closing a similar change.
- **ADR renumbering concrete examples** (resolved 2026-05-27) - stale references to `ADR-010-confusion-log-disposition.md`, `ADR-023-expand-inline-conventions.md`, and `ADR-016-dispatcher-is-canonical-skill.md` were fixed before learning-loop consolidation; the active entry keeps only the failure pattern.
