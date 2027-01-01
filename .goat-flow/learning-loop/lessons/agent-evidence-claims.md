---
category: agent-evidence-claims
last_reviewed: 2027-01-02
---

**Scope:** What counts as citable evidence - mechanism claims need a read source, absence and exact-count claims need untruncated searches, and gitignored paths are never durable anchors. Final verification claims are [agent-gate-claims.md](agent-gate-claims.md). Reading the request and retrieving memory is [agent-behavior.md](agent-behavior.md); using tools and the environment is [agent-tooling.md](agent-tooling.md); skill-trial evidence is [skill-trial-evidence.md](skill-trial-evidence.md).

Related evidence moved intact to [evidence-attribution.md](evidence-attribution.md).

## Lesson: A config change that fails to fix a symptom is not proof of the mechanism

**Status:** active | **Created:** 2026-08-16
**Decision changed:** Read a tool's own schema or source before stating why one of its options did not work.
**Trigger phase:** READ
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-08-16

**Prevention:** When an option does not do what you expected, read its definition before explaining why; `node_modules/<pkg>/schema.json`, the type declarations, or the source are cheaper than another timed run and are authoritative. State symptom evidence as symptom evidence ("adding it did not stop the OOM") and keep the mechanism claim separate until something documents it. Evidence anchor: `.goat-flow/learning-loop/footguns/preflight-plumbing.md` (search: `Knip's `ignore` cannot shrink what preflight`).

**What happened:** Adding a large directory to `knip.json` `ignore` did not stop a Knip out-of-memory failure in preflight, and the report stated that "`ignore` filters reported issues, not what it reads" as a read fact. When the user asked whether Knip really could not ignore the folder, the claim was walked back, then reinstated after reading `node_modules/knip/schema.json`, whose `ignore` title is "Files to exclude from the report (any issue type)".

**Root cause:** A mechanism was inferred from one negative result and stated with the confidence of a read fact; a config change that does not fix a symptom has many explanations, and the confident answer then flip-flopped under one question.

## Lesson: Agent cited gitignored content as evidence in committed docs

**Status:** active | **Created:** 2026-05-11
**Severity:** INTEGRATION
**Decision changed:** Before citing a local file as durable evidence, verify that Git tracks it or cite the committed detector or source that supports the claim.
**Incident count:** 5 | **Latest occurrence:** 2026-09-03

**Prevention:**
1. Never cite a `.goat-flow/scratchpad/`, `.goat-flow/plans/`, `.goat-flow/logs/sessions/`, `.goat-flow/logs/quality/`, or `.goat-flow/logs/critiques/` path from a committed file; those subtrees are gitignored except anchor files (`README.md`, `.gitignore`, `.gitkeep`). Promote source material to a committed location first, or restate the principle without the citation.
2. Strip third-party and competitor skill or vendor names from generic guidance; state the pattern provider-neutrally and use placeholders such as `<VENDOR>_API_KEY`.
3. Apply the same rule to test files and code comments; fixtures and inline comments shape contributor habits.
4. When auditing docs, run `command grep -rnE '\.goat-flow/(scratchpad|plans|logs)/' --include='*.md' --include='*.ts' .` for gitignored citations plus a project-specific list of competitor names, and record findings in the `docs-and-crossrefs` footgun resolution rounds. The detector is structural: `src/cli/facts/shared/learning-loop-common.ts` (search: `gitignored path used as durable evidence anchor`) fails evidence-grammar references to gitignored paths, and `src/cli/facts/shared/learning-loop-common.ts` (search: `isCheckableForStaleness`) resolves backticked slash-containing paths locally.

**What happened:** A 2026-05-11 documentation audit found four committed surfaces citing skill files from a scratchpad copy of a third-party skill pack as authoritative evidence: `docs/dashboard.md` for the anti-convergence checklist, `.goat-flow/skill-docs/skill-quality-testing/README.md` for two authoring patterns and a verification-claim table, `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` as verbatim "empirical evidence" with a search anchor, and `workflow/skills/reference/skill-preamble.md`, which allowed Excuse/Reality additions from "the prime corpus". The same surfaces leaked third-party skill names (MySQL, Valyu, a writing-skills pack, an external frontend-design skill) and a `VALYU_API_KEY` example. The Evidence Standard requires citations anyone can re-read: `workflow/skills/reference/skill-preamble.md` (search: `re-read each cited file and anchor`); the surfaces fixed are recorded in `.goat-flow/learning-loop/footguns/docs-drift.md` (search: `Round 4 (2026-05-11`).

**Root cause:** Pattern docs seeded from material staged under `.goat-flow/scratchpad/` kept verbatim citations because the path lived inside `.goat-flow/`, missing that the whole subtree is gitignored, and imported provider vocabulary with the structural pattern.

**Recurrence 2026-07-16:** A pre-1.14.0 quality report found five new citations of a scratchpad folder of related notes in `.goat-flow/learning-loop/lessons/coordination.md`, the external-lessons patterns bucket (empty since 2026-08-01 and removed 2026-09-02), and `.goat-flow/learning-loop/patterns/refactoring.md`; each now cites upstream provenance in plain prose.
**Recurrence 2026-07-17:** `.goat-flow/plans/**` and one quality-report path were cited as durable evidence in seven lessons and four footguns, three of them already deleted; all were replaced with committed anchors or plain prose, and the detector above became the structural prevention.
**Recurrence 2026-08-06:** A new recurrence about an ignored-search failure cited the renamed gitignored milestone; `stats --check` failed with `stale-ref` and `gitignored path used as durable evidence anchor`, and the citation was replaced with the ignore rule and detector anchors.
**Recurrence 2026-09-03:** A committed verification lesson named a gitignored session receipt while cross-linking Security Quick deployment evidence; write-scope reconciliation caught it before closeout, and the lesson now cites `.goat-flow/learning-loop/lessons/verification-testing.md` (search: `Depth headings do not create runtime stop boundaries`) and `test/contract/skill-hardening-security-2.test.ts` (search: `uses one Quick gap-ledger row while Full keeps exhaustive rows`).

---

## Lesson: Single-source-of-truth claims need a cold-path review pass

**Status:** active | **Created:** 2026-04-18
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-10-11
**Decision changed:** Trace every applicable entry mode to the shared rule before claiming that guidance is consistent.

**Prevention:** When claiming a single writable authority, run a cold-path pass for hardcoded enums, literal allowlists, and docs or templates restating the same contract. The migration is complete only when manifest, installer, config validation, audit failures, and frontend payload readers agree on one authority. For skills, follow each applicable mode to its reference; matching installed copies do not prove that every mode reaches the rule.

**What happened:** The change moved agent support metadata into `workflow/manifest.json`, but a follow-up review still found parallel authority: Codex had a fictional `post_turn: "Stop"` event in the manifest, the dashboard frontend narrowed injected agent ids back to `claude | codex | gemini`, and unknown `.goat-flow/config.yaml` `agents:` ids only warned, so audit status stayed green.

**Recurrence 2026-10-11:** Progress-summary guidance covered planning and implementation in the reference, but the primary skill trigger still named completed batches and Mode 1 had no progress handoff. Follow-up inspection found the mismatch after the planning contract suites passed. The repair aligned `workflow/skills/goat-plan/SKILL.md` (search: `**Progress:**`, `Mode 1: Named-File Update (edit in place)`) with `workflow/skills/goat-plan/references/issue-format.md` (search: `Plan progress updates`). The repair then removed `After Phase 2 finishes`, which `test/contract/skill-hardening-shared-1.test.ts` (search: `carries explicit build intent through planning into ordinary ACT`) requires. Preflight caught that omission. Preserve shared handoff wording and run shared contracts when changing routing.

---

## Lesson: Verify agent capabilities against official docs, not assumptions

**Status:** active | **Created:** 2026-04-15 | **Merged during:** learning-loop consolidation

**Prevention:** When a profile field says an agent cannot do something, verify against current product docs and runtime evidence before building a workaround. For Codex permission grammar the anchors are `workflow/hooks/agent-config/codex.toml` (search: `hooks = true`), `src/hooks/deny-dangerous/patterns-paths.mts` (search: `isSecretPathTouch`), and `src/cli/facts/agent/settings.ts` (search: `collectCodexWorkspaceRootEntries`).

**What happened:** Codex was assumed to lack PreToolUse hook support, so its profile left the hook field empty and a parallel Starlark execpolicy workaround was built; later doc and runtime checks showed Codex did support hooks, leaving copied guardrail scripts as dead code until registration was fixed.

**Root cause:** A stale platform assumption propagated through templates, install scripts, fact extraction, and setup guides without a check against primary docs or the binary.

---

## Lesson: Absence claims need untruncated searches

**Status:** active | **Created:** 2026-07-03 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Incident count:** 15 | **Latest occurrence:** 2027-01-02

**Prevention:** Before claiming a pattern is absent, rerun the exact single pattern with no `head` or `tail` truncation, or count with `grep -c`. For an exact path claim, use `test -e` on that path or an exact tracked-file query; a filename filter designed for neighbouring names is only a sample. Derive an exact-count claim from the widest search it implies, `git grep` over the tracked tree, before pinning it into a stop condition. When the target text may be assembled at runtime from a template, format string or concatenation, search a stable literal fragment and read the producer before treating zero hits as absence. Run a new search pattern once against a line known to match before trusting what it leaves out. Evidence anchor: `scripts/preflight-checks.sh` (search: `Learning-Loop Schema`).

Capture large source or JSON inventories in bounded parts and reconcile their full lengths before parsing or crediting them as a baseline. Budget both the individual tool capture and combined orchestration output; retain complete results in memory before displaying selected fields.

**What happened:** `grep -n "stats\|quality\|audit\|index" scripts/preflight-checks.sh | head -20` showed no `stats` hit, and the analysis claimed `stats --check` ran in no local gate; the `head -20` had truncated the match list, and preflight's Learning-Loop Schema section already ran `node dist/cli/cli.js stats . --check`. The user's "double check" exposed the false absence claim before it shaped the fix.

**Root cause:** A multi-pattern grep piped through `head` answers "what appears early", not "does X appear at all".

The recurring failure is crediting a sampled, truncated or wrongly shaped search as complete. This ledger preserves the distinct evidence:

- **Recurrence 2026-08-12:** A six-directory census found seven five-call paths; the tracked-tree search found eight. The missed path was `.goat-flow/learning-loop/decisions/ADR-042-cross-harness-invocation-ask-first.md` (search: `5-call`).
- **Recurrence 2026-08-16:** A contiguous-name filter missed `src/cli/hooks-configured-runtime-evidence.ts` (search: `readManagedConfiguredHookState`); an exact existence check disproved the absence claim.
- **Recurrence 2026-09-09:** The all-copy baseline JSON and lessons INDEX captures exceeded output budgets. Bounded fifty-line reads and exact character counts recovered them before source edits; failed captures earned no baseline credit. Contract: `.goat-flow/skill-docs/skill-preamble.md` (search: `Exact count`).
- **Recurrence 2026-09-11:** Guidance and drift captures truncated, and complete in-memory parsing recovered the evidence.
- **Recurrence 2026-09-11 (second milestone):** Another milestone's capture repeated the problem and printed full export rows after treating an array as an object; complete in-memory parsing again recovered the evidence. A debug-trial candidate also lost required input when five file reads shared one response despite large budgets; that attempt was invalidated. Emit each complete input separately and distinguish command success from evidence delivery. Contract: `.goat-flow/skill-docs/skill-preamble.md` (search: `## Proof Gate`); affected guidance: `workflow/skills/goat-debug/SKILL.md` (search: `Post-Fix Verification`).
- **Recurrence 2026-09-11:** Combined source reads, context JSON and a full plan export exceeded capture budgets; increasing the export budget still failed. Parsing the complete export inside the command process and emitting scalar assertions recovered its 72-record graph. Filename guesses also missed existing inputs. An oversized preparation command was rejected by the 16 KB hook before execution. Discover exact paths, keep commands inspectable, reconcile capture lengths and retain rejected attempts separately. Contract: `.goat-flow/skill-docs/skill-preamble.md` (search: `Exact count`, `## Proof Gate`); export owner: `src/cli/plans-export.ts` (search: `loadPlanExportRecords`).
- **Recurrence 2026-10-02:** Recall closeout notes stated 650 test lines before final measurement; `wc -l` measured 653. A learning draft then emitted its full 34 KB bucket and exceeded the tool capture budget; bounded patch-only output recovered the proposal. Measure final bytes before exact-count claims, and keep full draft state in memory while emitting only the reviewed patch. `test/unit/learning-loop-recall.test.ts` (search: `recall citation freshness`); capture contract: `.goat-flow/skill-docs/skill-preamble.md` (search: `Exact count`).
- **Recurrence 2026-10-10:** During learning-loop cleanup and its subsequent review, a recursive search across ignored logs and plans, whole-draft previews and combined file reads exceeded tool output limits. A growing inline helper then hit the enforced command-inspection limit before execution. Review persistence also rejected a pipe into the source CLI; the version-matched executable and direct stdin supplied allowed input without a raw draft on disk. Restrict discovery to the relevant files, display bounded changed spans, and use a reviewed file helper for large transformations. Complete patch captures and source hashes were checked before writes; truncated captures were not credited as complete evidence. Capture contract: `.goat-flow/skill-docs/skill-preamble.md` (search: `Exact count`).
- **Recurrence 2026-10-19:** Qualifying a test change, an exact search for `retired Claude deny rule removed` found nothing in the installer's Claude migration block, suggesting the asserted message came from elsewhere. The block builds it as `${label} deny rule removed`, with `label` set to `retired Claude` at runtime; searching the fragment `deny rule removed` found the producer before any assertion changed. `src/cli/installer/claude-permissions.ts` (search: `deny rule removed`).
- **Recurrence 2026-11-30 (untracked buckets):** An inventory of learning-loop citations built from `git ls-files` missed six bucket files split earlier that day and not yet committed, so a re-point reported 100 fixture citations left when 129 remained. `git ls-files --cached --others --exclude-standard` lists untracked files as well; `CLAUDE.md` (search: `gitignore-aware search tools`) already warns that index-aware searches omit local state.
- **Recurrence 2026-12-05 (unsearched pack):** An analysis of outside pull-request reviews said no skill or playbook requires a regression test to fail on the pre-fix code. The skill-testing pack's verification table requires exactly that: `workflow/skills/playbooks/skill-quality-testing/deployment.md` (search: `Regression test works`). An earlier outside-ideas review had made the same miss, because its search skipped that pack and its wording ("revert the fix") missed the table's ("revert fix"). Two independent verifiers caught the repeat. Search the `skill-quality-testing/` pack with several phrasings before saying a testing rule is absent.
- **Recurrence 2026-12-06 (single phrase):** A recommendation list said no test pinned the preamble's redaction-route order, because `first CLI whose version matches` had no hit under `test/`. `test/contract/skill-hardening-shared-3.test.ts` (search: `missing or mismatched CLIs as unavailable`) already pins the order and the mismatch rule through other clauses of the same sentence. Reading the owning suite before adding a test caught the false claim. Search each clause of a guarded sentence before saying no test covers it.
- **Recurrence 2026-12-26 (cut-off lesson search):** A search for lessons about `pgrep` piped through `head -8` filled up with hits for `ripgrep`, and the agent said nothing covered the problem. The covering entry was further down the results: `.goat-flow/learning-loop/lessons/agent-host-processes.md` (search: `also matches the invoking shell`). Reading the likely bucket before adding an entry found it. Match whole words, and do not cut off the search that decides whether an entry already exists.
- **Recurrence 2027-01-02 (faulty pattern):** A caller search for two `setup` options used `setup[^\n]{0,40}--(apply|dry-run)` with `grep -E`. Inside brackets `\n` is a backslash and the letter n, so every line with an "n" between the two words was dropped, including `setup . --agent codex --dry-run`. The plan built on it said `setup --dry-run` was a separate feature. Both options take one branch: `src/cli/cli-handlers.ts` (search: `Setup preview and setup apply both use the deterministic install path`). A recheck with `.{0,60}` found the missed lines. Use `.` to stay on one line, and test the pattern on a known hit first.

---

## Lesson: A learning-loop entry's evidence lines are claims, not proof

**Status:** active | **Created:** 2026-08-07
**Incident count:** 2 | **Latest occurrence:** 2026-12-26
**Decision changed:** Reproduce a failure before recording it as observed, re-read cited call sites when reusing a claim, and update the learning entry when later code changes invalidate it.
**Trigger phase:** READ

**Prevention:**
1. Before restating a learning-loop claim in a plan, report, or recommendation, open the cited call site; the entry supplies the anchor to check, not the answer.
2. Prove reach by running the command, not by reading the gate: `audit .` reports `Agent deny mechanism: skipped`, `audit . --agent claude` reports `pass`.
3. Never widen a source's qualifier; if the entry says `--agent <id>`, the restatement says `--agent <id>`.
4. When an entry is wrong, correct it in place with the dating evidence and grep for what inherited it.
5. `ACTUAL_MEASURED` means the author measured something once; date it against the code with `git log -L <lines>:<file>`.
6. When behaviour changes at a cited call site, search the learning-loop indexes for that file or symbol and update affected entries in the same change; index freshness cannot detect a semantically obsolete claim.
7. Before writing an entry, reproduce the failure it describes. A problem you expected and avoided was not observed.

**What happened:** `footguns/auditor.md` was cited to assert that `goat-flow audit` executes an untrusted checkout's hook launcher by default and that the dashboard was already safe on `"static"`; a cross-harness review disputed both. The CLI claim needed the `--agent` qualifier, and `buildDashboardAuditReport` then requested `"full"`. Commit `9007a9e` corrected the entry at 07:09 on 2026-08-07; commit `19046c08` changed the dashboard branch to `"static"` at 17:06 without updating this lesson or the footgun. `test/integration/dashboard-audit-api.test.ts` (search: `does not execute selected-project hook launcher in /api/audit`) proves the selected-agent endpoint does not run the configured launcher.

**Root cause:** A bucket entry tagged `ACTUAL_MEASURED` was treated as verified truth; the qualifier was dropped, a call site was forwarded unread, and later code changed the corrected behaviour without refreshing the entries describing it.

**Recurrence 2026-12-26 (recorded without reproducing):** The agent stopped a waiting `pgrep -f` loop because it expected the pattern to match its own shell, then recorded under an `OBSERVED` entry that the loop could never finish. A bounded reproduction, run after the user asked for a double check, matched nothing: the client had passed the command text through an environment variable, so the pattern was not in the shell's arguments. The same loop inside an explicit `bash -c` did match itself. The false record was removed before any commit. The rule it repeated is still correct: `.goat-flow/learning-loop/lessons/agent-host-processes.md` (search: `also matches the invoking shell`).

---

## Lesson: Calling text a duplicate is a claim that its rule survives elsewhere

**Status:** active | **Created:** 2026-09-08
**Severity:** CORRECTNESS
**Decision changed:** Before cutting a sentence as redundant, name the exact surviving location, confirm every reader who needed the rule loads that location first, and add or re-point a contract assertion there before the cut.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-12-27

**Prevention:** Treat "already said elsewhere" as an evidence claim with three parts: where, reachable by whom, asserted how. Before cutting the old wording, search inbound semantic anchors as well as contract assertions; preserve a cited phrase or explicitly migrate its consumers. A cut that cannot fill all three is not a cut. Measure the token delta per pair first; pipe-joined lists are nearly free under a whitespace cap, prose is not, and the cheapest-looking cut is often a single-owner rule.

**What happened:** In 1.17.0 the goat-security root had one word of headroom and needed a posture field, a conclusion definition and a loading contract. Two cuts were justified as duplicates and were not: the Phase 6 requirement to verify referenced submodule content (search: `verify referenced content`), which no other line carried, and the Quick output clause excluding Full-only rows, whose loss let a trial evaluator add inventory-integrity rows to a Quick report. The contract suite caught the first; the paired-arm adjudicator caught the second. Both were restored and paid for by cuts whose survivor was named and asserted.

**Root cause:** A nearby sentence on the same topic was read as the same rule. Overlap in subject is not identity of obligation, and a reader who reaches one line need not reach the other.


**Recurrence 2026-09-18:** The quality follow-up retained the accepted-risk and unavailable-tool rules in goat-security Phases 5/6, but removed the Constraints sentence cited by a lesson. All 240 skill contracts passed; `stats --check` then reported a stale reference. Rule equivalence did not preserve citation identity. Evidence: `.goat-flow/learning-loop/lessons/agent-behavior.md` (search: `A written repair list is a diagnosis, not a proof`) cites `workflow/skills/goat-security/SKILL.md` (search: `MUST NOT let accepted risk`). Preserve that anchor in the smaller proposed cut; validate learning references before declaring a trim complete.

**Recurrence 2026-12-27:** Shortening the hooks README merged facts that differ by agent. It said no turn can end while a secret remains, but Antigravity lets it end after one retry. It also said Antigravity keeps retry records, but only Claude Code and Codex do. Every blocking example had been tested, and these two sentences had not. When a cut turns per-agent text into one sentence, replay that sentence for each agent it names. `workflow/hooks/README.md` (search: `Antigravity keeps no record`), `src/hooks/hook-launch.mts` (search: `function endAntigravityStop`).

---

## Lesson: An approval request's file list is a claim about the generator it changes

**Status:** active | **Created:** 2026-09-19
**Decision changed:** Before asking the user to approve a change to generated hook registrations, read the generator and its freeze comments, then list only the providers and files the change can legally reach.
**Trigger phase:** SCOPE
**Caught at:** ACT
**Incident count:** 3 | **Latest occurrence:** 2026-12-11

**Prevention:** A decision record and an allowlist sent for approval describe what the code will do. Read the function that emits the bytes before writing either. For hook registrations, check which providers ADR-053 freezes, and confirm the reach with the generated contract diff, not with the template file names. Evidence anchors: `src/cli/server/agent-hook-command.ts` (search: `LEGACY_REGISTRATION_RECOGNITION_FRAGMENT`), `src/cli/server/agent-hook-command.ts` (search: `provider-project-first`), `.goat-flow/learning-loop/decisions/ADR-066-gruff-edit-scope-from-edited-file.md` (search: `narrowed to Claude's registration`).

**What happened:** A milestone drafted ADR-066 and asked the user to approve a wider allowlist. Both said the Gruff launcher change would alter every provider's registration, four agent-config templates and three installed agent configs. The user approved. Implementation then reached the generator, whose recognizer preserves the Codex, Copilot and Antigravity registration bytes under ADR-053. The change was narrowed to Claude's structured bootstrap, ADR-066 was corrected after acceptance, and the generated contract diff showed three changed rows, all Claude's Gruff handlers. The template named in the request holds no Gruff row at all.

**Root cause:** The request was written from the measured incident and the file names that mention the bootstrap, without reading the generator that owns those bytes. The accepted decisions that constrain it were found only while editing.

**Recurrence 2026-11-15:** Replacing inline hook source left Base64 Windows fields on the old bootstrap; Gruff exposed 12 stale previews. Refresh encoded fields from the managed desired-state contract, then check every encoded mirror. `src/cli/server/agent-hook-command.ts` (search: `windowsPowerShellHookCommand`), `workflow/hooks/agent-config/managed-hook-desired-state.json` (search: `commandWindows`).

**Recurrence 2026-12-11:** A draft decision record on upgrade approval said install refuses changed official files until the owner approves them in the dashboard. It was written from the preview's wording without reading the install authority code. Review found that `--force` and `--force-managed` replace those files from the CLI, and only a policy change refuses force (`src/cli/installer/apply.ts`, search: `Force cannot approve this change`). Read the function that grants authority before describing what install permits.

---

## Lesson: A scan hit is a lead until its matched line is read

**Status:** active | **Created:** 2026-11-30 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Before reporting a scan hit as a defect, read the matched line and confirm it has the shape the scan was written to find.
**Trigger phase:** VERIFY

**Prevention:** Print each hit with enough surrounding text to show what matched, and check it against the defect the scan targets before it reaches a report. When a pattern matches by file name, anchor it to a path boundary, so a `docs/` file cannot pass for a bucket with the same name.

**What happened:** A scan for learning-loop citations of their own bucket matched any path ending in the bucket's file name. Its only hit that predated the change under review was reported to the user as a dangling self-citation in `footguns/skill-authoring.md`, and the user approved a fix. Reading the line showed a citation of a different file, `docs/skill-authoring.md` (search: `Decide First`), whose heading still exists.

## Lesson: A commit named for a file is not its state when the incident happened

**Status:** active | **Created:** 2026-12-11 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before comparing a project's files with a release, compare the tree at the last commit before the incident, not at a commit a transcript names for one of the files.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** Resolve the revision first, for example with `git rev-list -1 --before=<incident date> HEAD`, then list every file in question at that revision and diff the whole list against the release. A transcript line that says a file was last changed in one commit describes only the files it printed; other files in the same folder may have later commits. Report the result as counts of matching and differing files, and name the revision each side came from.

**What happened:** An upgrade transcript from a consumer project printed one commit as the last change to two retired hook scripts. At that commit all seven retired scripts had the same git blobs as the `v1.16.0` release (`git ls-tree -r v1.16.0 -- workflow/hooks`), so the result was reported to the user and written into a plan as seven unmodified release copies. A recheck at the last commit before the upgrade found four matching and three edited by a later commit on the same day. The plan had already gained a requirement built on the wrong count and had to be reworded.
