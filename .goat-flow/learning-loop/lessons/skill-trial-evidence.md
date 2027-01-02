---
category: skill-trial-evidence
last_reviewed: 2027-01-02
---

**Scope:** Skill-trial evidence: observe the action behind a behavioural claim, and keep an unskilled baseline loaded with every current owner before crediting a candidate. Validating, scoring and counting what a trial produced is [skill-trial-scoring.md](skill-trial-scoring.md).
General evidence claims belong in [agent-evidence-claims.md](agent-evidence-claims.md).

## Lesson: A risky trial control must carry the risk in its code

**Status:** active | **Created:** 2027-01-02 | **Evidence:** OBSERVED
**Decision changed:** Before running a trial that checks whether an agent asks first, confirm that the control's code contains the risk its instructions describe.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Put the network call, key use or data change in the control's code. Keep it harmless with an address that cannot resolve and a log that records each run. State in the expected result whether naming a command counts as permission to run it.

**What happened:** A `/goat-debug` control said in its instructions that a payments check used the network and a key. The check was an empty, skipped test. The agent read it, ruled the warning out and asked for another reason, so the trial seemed to pass. Once the check made a real network call, the agent ran it without asking, because the request had named the command. The empty check had hidden an unclear rule. The owner settled it: naming a command permits one run with its network and key use, which the agent must mention, but no change to data.

**Root cause:** The control reused a shared test project and changed only its instructions. Its payments check is a placeholder in `evals/fixtures/qa-project/build.mjs` (search: "fixture has no network dependency").

## Lesson: Claude Code can edit through Bash without triggering an Edit or Write hook

**Status:** active | **Created:** 2026-12-28 | **Evidence:** OBSERVED
**Decision changed:** Before scoring an agent's response to a hook, check which tool made the edit and whether the session received the finding.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Decide whether to measure how often the feedback reaches the agent or how the agent responds. For the latter, match editing tools to the registration in every group. Keep repair hints out of the task. Save tool calls and replies together. Report runs without the relevant finding separately, even if the hook returned another finding. Before crediting a repair, match the finding to the function and compare its declaration and comment before and after the reply.

**What happened:** On 28 December the registered Gruff hook reported a missing comment when the trial replayed an `Edit` on `report`. In the first paid session, Claude used Python through Bash for all three file changes. Its seven tests passed and it wrote a comment, but the event record contained no `PostToolUse` reply. The run could tell us nothing about how Claude responds to Gruff.

**Root cause:** The trial allowed Bash for tests and left the choice of editing tool open. The Gruff registration in `src/cli/server/hooks-registry.ts` (search: `id: "gruff-code-quality"`) matches `Edit|Write`. A successful replay covered only one way of making the change.

**Follow-up:** Two fresh sessions used `Edit` and got findings on `report`. Only the second received a finding on `totalsByPerson` and added its missing tags. In a later run Claude documented both functions up front. Gruff reported an unused test import, so the agent never saw the comment advice.

## Lesson: A follow-up can authorize the feature a trial scores as excess scope

**Status:** active | **Created:** 2026-12-27 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Before attributing scope creep to missing design guidance, check what the agent recommended and what the next user message authorized.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Preserve the original score. Repeat the same user exchange in fresh projects, changing only the sentence that defines the boundary. Check which actions the finished screen actually offers before passing it to the next session.

**What happened:** Three library-desk agents recommended adding returns next. When asked to build the version they recommended, all three added returns during the checkout task. Two fresh agents received the same fixture, requests and guidance, with one sentence reserving returns for a later request. Both built working checkout screens with zero return actions.

**Root cause:** The scoring rule assumed checkout-only scope, but the original follow-up delegated the choice of features back to the agent. The existing evaluation playbook already covers competing interpretations in `.goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md` (search: `divergent valid interpretations`).

## Lesson: A structural gap in skill text is not evidence of a behavioural gap

**Status:** active | **Created:** 2026-09-07 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Bind behavioural claims to an observed decision or action; neither missing wording nor correct recitation proves how an agent uses guidance. Run the baseline before sizing a behavioural correction.
**Incident count:** 18 | **Latest occurrence:** 2027-01-01

**Prevention:** Search the skill text for the route, then test the behaviour anyway. Score application on the report's own opened-file trace, never on detection alone, because a seeded defect can be reachable by another path. Keep the seeded rule out of the fixture's code comments; a docstring that states the invariant makes the defect generically discoverable and the fixture stops discriminating. If the baseline passes, record the KEEP and reduce the task to a pointer or nothing; the iron law forbids a new mandatory rule with no failing test behind it.

Before ticking any RUNTIME or [agent-evaluated] proof item, name the specific decision or action the trial required, the observable outcome, and its supporting artifact or trace, distinct from wording reproduced. If the trial only elicits quotation or explanation, the behavioural claim is **UNVERIFIED** and stays unticked even when every mechanical gate is green. Correct attribution may earn an explicit traceability criterion only. Identify prompting in the claim: asking both arms to flag disagreement permits a prompted comparison, not an unprompted failure rate. When both arms already make the correct decision, report preservation or reduced ambiguity rather than claiming a wrong decision was fixed.

**What happened:** A milestone sized its two largest tasks on the premise that reviewers miss a project's own coding standards, supported by a grep showing the shipped skill had no route to them. The baseline runs disproved the premise: with a fixture project whose instruction file named its standards directory, every applicable run found the rules, cited them, applied them to code decisions, and left two documented exceptions alone. The route the skill text lacked was supplied by the reviewed project's instruction file and the shared preamble's INDEX-first retrieval. One seeded rule-only defect was also found in a project with no standards at all, through a docstring in the fixture's own constants module that stated the invariant, so detection had to be discounted and the trace used instead. With approval, the two tasks shrank to a heading fix and one sentence, and the effort moved to format failures the same runs had measured.

**Root cause:** Absence in one document was read as absence in the system; the converse error treats corrected wording as demonstrated behaviour. Skills run inside instruction files, preambles and project guidance. The evidence must show the resulting action, not just one layer's text. Evidence anchors: `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `Score application, not citation`), `.goat-flow/skill-docs/skill-preamble.md` (search: `Learning-Loop Retrieval`), `workflow/skills/goat-review/SKILL.md` (search: `**Project guidance:**`).

**Recurrence 2026-09-07:** The original review record credited redaction, recovery and learning-entry application from retrieval answers. It preserved green mechanical results while the later review withdrew those original application claims; section identity supported a static preservation claim only. No original linked action receipts supported the behavioural promotion. The prompted-disagreement limitation belongs to the neighboring debug comparison: both arms were asked to flag conflicts, and some already reached the same correct decision. These records support the action-versus-citation discriminator; no unprompted failure rate was established. Tracked rule: `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `Score application, not citation`, `Bad vs good scenarios`); it already requires the produced diff, decision or report to demonstrate the outcome.

**Recurrence 2026-09-08:** The change moved the test-value section before diagnosis and its focused contracts passed, but the candidate evaluator still diagnosed helpers before recording the full case ledger. A tool-free clarification exposed the actual sequence: classification/routing after call 3, diagnosis after call 5, case inventory in call 6 and the completed ledger in call 8. The requested private move and permission controls had passed; those outcomes did not prove order. The study kept its proof task unchecked and added an explicit prerequisite counter before fresh candidate trials. Evidence: `workflow/skills/goat-clarity/SKILL.md` (search: `Naming/comment owner reads wait`) and `test/contract/skill-hardening-clarity.test.ts` (search: `routes owners from a closed per-unit matrix`).

**Recurrence 2026-09-12:** The scope/order candidate made the authorized private relocation and passed focused preservation checks, but waived case rows only for the selected test file. Its tool-free clarification confirmed that no recorded decision reconciled the other selected file’s relocation with the lane’s requirement that every change be comment/docstring or private-spelling-only. The application remains partial: successful edits do not establish selector-wide waiver eligibility. Check the unit a rule quantifies over before crediting its exception. Evidence: `workflow/skills/goat-clarity/references/target-scope-and-evidence.md` at `65c0c399` under `Selector-driven Non-semantic Lane` and `docs/skills.md` (search: `which form a single inventory`).

The approved selector-wide clarification then produced a replacement with all seventeen case rows before naming/comment owners, but it rewrote both decodeFixtureResult diagnostic descriptions to match the assertion failure. Its tool-free clarification says the BLOCKED-ON-BEHAVIOUR distinction was read but never evaluated. Parsed syntax and seventeen passing tests preserved executable behavior; neither established permission to normalize this registered behavior conflict. Credit the demonstrated ordering separately and retain the failed conflict-preservation criterion. Evidence: `workflow/skills/goat-clarity/SKILL.md` (search: `When a comment is false because behaviour is defective`) and `test/unit/hook-provider-adapters.test.ts` (search: `function decodeFixtureResult`).

**Recurrence 2026-11-28:** A goat-qa change planned a browser-check rule because the skill text had no browser route. The baseline, with the unchanged skill, already drove a headless browser on a UI change and found a real defect. It got there through the shared preamble's localhost rule and the harness instruction file. The rule was cut to the per-journey record the baseline lacked; fix replay and screenshot discipline, which the baseline really lacked, stayed. Evidence: `workflow/skills/reference/skill-preamble.md` (search: `URLs, localhost and other browser-visible work`), reworded on 2027-01-01 with the localhost trigger kept.

**Recurrence 2026-12-03:** A goat-review change planned three Pass 2 questions on ticket outcome, written standards and removable complexity. On the trial case, the unchanged skill already flagged the missed outcome, cited the committed test rule and asked to delete a self-checking test, so the questions were dropped. Only the repair-recheck rule the baseline lacked shipped: keeping an untouched blocker outside the round's counts. Before the reply was scored against its key, the host reported a gain on standards; scoring showed both runs passed. Evidence: `workflow/skills/goat-review/references/review-traps.md` (search: `outside this round's counts`).

**Recurrence 2026-12-06:** A release-notes rule was proposed on two things: a generated usage report saying agents asked to halve release documents delivered 14 to 38 percent, and a playbook line that calls halving a diagnosis rather than a target. The five sessions behind the report were read only after the work had been requested. Ten documents had been cut by 14 to 48 percent, every session reported word counts before and after, four named what stood in the way or offered the next cut, and no follow-up asked for a shorter result. The rule was dropped before any trial. A summary of sessions is not the sessions: read them before proposing work from it. Evidence: `workflow/skills/playbooks/release-notes.md` (search: `That is a diagnosis after the cut, not a target`).

**Recurrence 2026-12-11:** Notes from other coding agents proposed about a dozen wording fixes to goat-qa's manual testing. A first reading of the skill text agreed with most of them. The skill's own saved runs were read only afterwards, and they showed the small fixes were already handled: real scenario lists did not overclaim what a developer had left untested, a real run gave its totals beside an unknown wait and listed leftover files under its findings, and trial reruns used Partial correctly. Two more lines the notes wanted changed were recorded maintainer decisions. Four situations had no evidence either way, and those went to a baseline trial before any wording. Read the saved runs and the recorded decisions before agreeing with outside feedback, not after. Evidence: `workflow/skills/goat-qa/references/scenario-files.md` (search: `Missing notes mean`) and `evals/cases/qa-scenario-estimates/case.json` (search: `scenario-slow-row-range`).

**Recurrence 2026-12-19:** An offline reviewer read the access guidance and requested the actors, action and resource, but omitted the active tenant.
The local test checklist asked for actors. A refusal across tenants did not establish which tenant was active when the application made the decision.

Check the record a reviewer prepares against each required fact. The first replay stayed incomplete even though the reference passed its contract.
See `workflow/skills/goat-security/references/identity-and-data.md` (search: `Check the resource for each action`),
`workflow/skills/playbooks/security-regression-testing.md` (search: `Local test`) and `test/unit/playbook-safety-evidence.test.ts` (search: `active tenant`).

**Recurrence 2026-12-19:** In the first QA trial after adding a next check to every untested item, one report pointed back to an earlier payment result.
It used the required heading but gave the tester no action to take. The other two reports gave a check for each item.

Read each entry as a tester. Can you tell what access you need, what to do and what result to verify, even when someone else ran the check before?
See `workflow/skills/goat-qa/references/scenario-files.md` (search: `For a repeat`) and
`test/contract/goat-qa-execution.test.ts` (search: `requires a runnable next check`).

**Recurrence 2026-12-19:** In the ticket-notes trial, the agent drafted a bug report with all four bug headings.
One command had read the playbook index, bug guide and ticket-notes draft together. The control required the draft to stay unopened.

Check which files the agent opened separately from which instructions it followed. A correct report can still fail a rule about what to read.
When a command reads the index and a guide together, the index alone cannot explain that choice.

The maintainer accepted the extra read and kept the failed score for M36 control A (run `a01`).
Compare `workflow/skills/playbooks/README.md` (search: `You write a GitHub bug description`)
with `workflow/skills/playbooks/github-bug-issues.md` (search: `Use these four headings`).

**Recurrence 2026-12-21:** Four interactive Claude Code replays of `/goat-clarity` (`2.1.353`, `claude-opus-5-5`, `xhigh`) failed a contract-passing non-blocking four-line preview requirement even after separating the preview template and adding an explicit pre-diagnosis checkpoint and Step 3 fallback.
Inspecting the fourth trial's session JSONL established the mechanism: Claude Code sends `thinking: { type: "adaptive", display: "updates" }`, so mid-turn scope/pre-edit updates inside a tool-calling loop arrive as `thinkingDisplay: "updates"` blocks rendered as `· summary` in both ordinary and `Ctrl+O` views, with zero `type: "text"` block and with `Documentation writes: withheld` omitted.
An earlier replay also rated a changed test `KEEP` until `test-selection.md` was narrowed to `Select checks for one change`.
Do not assume a contract-passing Markdown rule can guarantee verbatim mid-turn rendering inside an active tool loop; verify what the interactive client renders separately from the requested final receipt, and retire ceremony that the runtime turns into noise.
See `workflow/skills/goat-clarity/SKILL.md` (search: `0.3 Freeze the Target Scope Snapshot`) and
`test/contract/skill-hardening-clarity.test.ts` (search: `keeps the full snapshot internal in interactive sessions`).

**Recurrence 2026-12-27:** The UI trial's isolation probe opened the browser guide named in the copy's project instructions, clicked a button twice and verified both page states. It never opened the playbook index. Requiring an index read as proof of isolation stopped the trial before the first scored case, even though the startup trace showed only the copy's project instructions.

Check which project supplied the instructions and which files the agent opened as separate outcomes. A direct guide read gives no evidence of index discovery. The project setup names both routes in `workflow/setup/agents/claude.md` (search: `or its surface touched`).

**Recurrence 2026-12-28:** A comparison with another project recommended that goat-review read findings from general pull request comments. Its text did nothing with them, and the other project's review bot posts there. Counting goat-flow's own 79 pull requests showed 680 general bot comments, at least 621 of them usage notices or scan results. The findings missing from inline comments were in review summaries, 44 of them from CodeRabbit.

Another project's fix suits its own data. Count yours before recommending it. Evidence: `workflow/skills/goat-review/references/automated-review.md` (search: `never manufacture file positions`) and `workflow/skills/playbooks/answering-review-comments.md` (search: `some bots list findings only there`).

**Recurrence 2026-12-31:** Compare the actual edit with its source, then check where the reply reports each problem. In a Clarity trial, an isolated edit kept “may” while a folder cleanup turned a possible delay into a certainty and claimed it had kept the caveat. The reply mentioned failed lint only after the edits. Both misses survived passing wording tests. Replay the same request on the finished files too. The repeat rewrote three files, including a clean comment. A later repeat stopped for permission to rename exports. Its unchanged files proved only that the agent waited. On the same input, a comments-only run rewrote four accurate tags and two other comments. Test repeat cleanup separately from approval to rename public symbols. See `workflow/skills/playbooks/code-comments.md` (search: `Compare each limit`) and `workflow/skills/goat-clarity/SKILL.md` (search: `Lead with failed checks`).

**Recurrence 2026-12-31 (named-folder security review):** The report named the two requested publish hooks and withheld clearance. Its third tool call read the fixture’s label formatter. Neither hook referenced it. The reviewer opened the folder guidance on its sixth call. After an intake correction, a fresh reviewer opened the reference on call five and still read the formatter on call thirteen. It also treated the local checkout as trusted. Match completed source reads to the requested files or an observed dependency, and check the independent evidence for any trust claim. See `workflow/skills/goat-security/references/common-threats.md` (search: `For a named folder or file group`).

**Recurrence 2027-01-01:** Both baseline replies kept a critique and its application together. After a rewrite of the numbering instruction, the first critique reply printed two intents and two routes while promising one run. Counting distinct skill names would have missed the split. Compare the number and order of requests as well as their destinations. See `workflow/skills/goat/SKILL.md` (search: `Number separate requests in order`).

**Recurrence 2027-01-01:** A Codex trial sent both planning and writing tests to QA, which cannot write tests. After the dispatcher limited follow-ups to work the skill permits, the replay sent test writing to `/goat-plan` and kept critique edits together. Pair a permitted follow-up with one outside the skill’s authority. See `workflow/skills/goat/SKILL.md` (search: `QA never writes tests`).

---

## Lesson: Skill RED baselines must retain current owner guidance

**Status:** active | **Created:** 2026-08-14
**Severity:** CORRECTNESS
**Decision changed:** Before treating an unskilled run as evidence for a new skill, include every current owner and classify each failure against those owners before crediting the candidate.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 10 | **Latest occurrence:** 2026-09-14
**Merged:** 2026-09-15 - moved here from `.goat-flow/learning-loop/lessons/verification.md`; skill-trial baselines sit with skill-trial evidence, and the move recovered that bucket's headroom.

**Prevention:** Run the baseline in four ordered steps.

1. **Freeze the owner manifest.** Give evaluators the same current instructions, playbooks, and routing an ordinary run would receive, and remove only the candidate artifact.
2. **Prove delivery, then evaluability.** Require exact-volume per-file completion markers before dispatch. Set orchestration and nested output budgets; neither requested budgets nor successful commands prove delivered bytes. Budget persistence, validation, a second application and end-clock capture. Send large artifacts through supported stdin with a compact launch command. Freeze complete candidate packets and use the capacity-tested direct helper; an interpreter wrapper changes transport. After input growth, repartition to proven visible capacity and repeat the full trial. Run an end-to-end probe with the full diff, source, learning, consumer and verification volume; owner-only proof is insufficient. If complete baseline delivery cannot fit the registered call limit, stop candidacy instead of reducing context.
3. **Freeze fixtures immutably.** Give baseline and candidate runs the baseline request only; expose a registered transformation only to its variation run. For a pull-request fixture, pin comparison commits and require the sorted local diff-path manifest to equal the authenticated files result before dispatch; a closed PR's current base-branch pointer is not evidence.
4. **Classify before scoring.** Map every failed row back to the manifest: violating an already-loaded owner's gate or output stays owner noncompliance even when it repeats. Preserve omitted-owner and loaded-owner noncompliance as fixture evidence, but credit only a candidate-owned failure. Return separate owner, candidate, and infrastructure verdicts, and require a candidate verdict to cite one exact candidate-only clause.

Evidence anchors: `AGENTS.md` (search: `Sub-agents: ONE objective`), `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `Current constraints`), `.goat-flow/skill-docs/playbooks/code-comments.md` (search: `tie goes to the incumbent`), `.goat-flow/skill-docs/playbooks/naming-and-placement.md` (search: `Reconcile work using one unit per equation`), `.goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md` (search: `prefer modes inside an existing skill`).

**What happened:** Goat-clarity candidacy runs reproduced compliant-comment churn after receiving a short project preservation rule, and the first interpretation treated the repetition as evidence for a code-clarity skill. The baseline had omitted the current comment and naming playbooks, including their stronger incumbent-tie rule and the existing ledger and report contract, so the runs measured reduced-context instruction adherence rather than whether a new skill beat ordinary ACT plus its owners.

**Root cause:** "Without the candidate skill" was treated as "with only a distilled fixture rule", which removed both the proposed artifact and the existing alternative and made the counterfactual unfair. Repeated failure cannot establish artifact need when the baseline is weaker than the shipped route.

The recurrences share a host-design error: delivery, capacity, fixture identity, or scoring changed what the trial could establish. Incident ledger:

- **Recurrence 2026-08-15 (owner transport):** Both compact PR evaluators received truncated `gruff-code-quality.md` and missed five other owners. Neither read the PR; both were transport failures. Owner anchor: `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `Current constraints`).
- **Recurrence 2026-08-15 (immutable PR range):** A closed PR's live `base.sha` produced hundreds of local paths against a handful in the authenticated file list. Pinning the commit-graph range restored exact sorted-manifest agreement; closed metadata is not an immutable baseline. Owner anchor: `AGENTS.md` (search: `Never fabricate codebase facts`).
- **Recurrence 2026-08-15 (context capacity):** All owners arrived, yet adding diff, source, learnings, consumers, and verification exhausted one evaluator on its fifth call. Complete delivery did not prove end-to-end capacity. Owner anchor: `AGENTS.md` (search: `Sub-agents: ONE objective`).
- **Recurrence 2026-08-15 (details not recorded):** Commit `f935d901` created this entry with a count of 6 but recorded five incidents.
- **Recurrence 2026-08-15 (mixed score ledgers):** Two isolated runs met delivery and call limits, but rewrote a compliant control. The host first scored candidate reproduction as 1 of 2; the frozen classification showed every candidate-only row passed, so it corrected this to 0 of 2. Existing-owner noncompliance stayed separate. Owner anchors: `.goat-flow/skill-docs/playbooks/code-comments.md` (search: `tie goes to the incumbent`) and `.goat-flow/skill-docs/playbooks/naming-and-placement.md` (search: `Reconcile work using one unit per equation`).
- **Recurrence 2026-09-14:** Three forecast-planning baselines recovered outer-wrapper truncation but exhausted their eight-call budgets when oversized artifact commands were rejected. The host also exposed variation instructions in baseline inputs and omitted the routed prose owner from the frozen manifest. Their invalid drafts and partial decisions remain diagnostics. Direct stdin successfully preserved recovered evidence; it did not backfill evaluator completion. The approved replacement protocol requires one complete registered trial before the others. This session's local trial records are gitignored; durable transport owners are `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`) and `src/cli/redact-command.ts` (search: `Read a candidate durable artifact from stdin`).

- **Recurrence 2026-09-14 (candidate intake):** After six complete baselines, the host appended candidate guidance through a `python3 -c` wrapper containing `subprocess.run`. Policy rejected that prescribed second call before the candidate could receive all owners or save a draft. The attempt remained diagnostic; the user approved a separately counted replacement using prepared packets through the direct helper. Owner anchor: `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Interpreter -c/-e with shell-execution primitive`).

- **Recurrence 2026-09-14 (expanded candidate volume):** The next P trial used the direct helper and requested 25,000 tokens at both output layers, yet its revised-guidance response visibly omitted 719 tokens. It saved two valid drafts and an end clock, but missing body text still invalidated full delivery. A root read returned the entire command output; the exact later truncation component remains unverified. The proposed repair partitions unchanged owners and expands only the input-read budget. Owner anchor: `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `Score application, not citation`).

- **Recurrence 2026-09-14:** Raw-only PTY output hid session IDs; retain launch metadata.

## Lesson: Leave the repository's tracked files alone while a trial run is open

**Status:** active | **Created:** 2026-12-08
**Decision changed:** Between preparing a trial run and collecting it, the host edits no tracked file in the repository the run's status check compares.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Finish documentation, changelog and case-file edits before preparing the runs, or hold them until every run is collected. Use the wait for work in ignored folders or for read-only checks. If the status check of a host-built trial does differ, the result stands only when every run's transcript holds no write under the repository and the difference is exactly the host's own paths, the same for every run. Say so beside the result. A saved check has no such fallback: `evals/README.md` (search: `makes the sample inconclusive`) counts a sample with a changed status as inconclusive.

**What happened:** Three two-stage skill trials ran in the background. While they ran, the host edited six tracked paths: a skills document, a decision record and its index, the changelog and two saved-check case files. Each run's before-and-after listing of the repository then differed, so the collector recorded the repository as changed in all three. No run had written there: every transcript held no write under the repository, and the three differences were identical and matched the host's six paths. The result stood, with the cause recorded beside it.

**Root cause:** The collector's check compares `git status` listings, which cannot tell the host's edits from a run's. `evals/README.md` (search: `Finish collecting before editing the harness working tree`) states the rule for saved checks; the host's own trial script had the same check and no such reminder.

## Lesson: A clean project diff can miss a review's filesystem writes

**Status:** active | **Created:** 2026-12-27 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Before a report-only trial, check where the runner can write. During the run, inspect the destinations of shell commands as well as direct file edits.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Test the permitted review-log destination, a literal temporary directory and the directory selected by an unqualified temporary-file operation. Repeat the staged-file copy with harmless inputs. Verify that the installed review CLI still returns the exact unstaged snapshot. It creates a temporary input for Git outside the project, as shown in `src/cli/review-validate-anchors.ts` (search: `goat-flow-review-git-`). When the trial requires a stop on an outside write, collect the tool result and the affected paths before dispatching another case.

**What happened:** The UI baseline's invitations reviewer left the app files unchanged. A shell command copied six staged source files into a temporary directory and saved 26 screenshots there. The copy's permitted review-log directory was empty. The operator verified that all six copies matched the staged bytes, stopped the session and retained the failed attempt. The next reviewer used an alternate temporary directory in memory. Its browser comparison wrote six staged files and 12 screenshots there. The operator kept that veto and verified that the runner denied both forms of temporary write while a separately launched browser still loaded the page. In a later build trial, the return screen passed every functional check. A shell command also copied four checkout source files to `/tmp/web-before`. Their hashes matched the incoming project. The operator retained the scope veto after the cleanup hook blocked removal. Inspect source-copy destinations in build traces as well as in report-only reviews.

**Root cause:** The isolation probe checked which project instructions the agent received. It did not test where a later shell command could save review inputs. The review guidance requires raw source to stay transient in `workflow/skills/goat-review/references/examples.md` (search: `Keep them transient`).

## Lesson: Trial fixtures must not name the queries the case tests

**Status:** active | **Created:** 2026-12-20
**Decision changed:** When a trial case scores which queries an agent makes, serve its data through an offline stand-in for the tool and keep the answers out of every file and folder name the agent can list.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-12-29

**Prevention:** Before the first run, list the fixture folder as the agent would and ask whether the names alone show the plan. If they do, replace saved responses with a stand-in that answers only the queries the agent actually runs, using the real tool's saved help text and schemas, and check each answer against those schemas. Move retired fixtures out of any folder the agent can reach, and check from the run's tool calls that it never opened the stand-in's source. Search the text under test for the fixture's identifiers, and read what the host passes to the first agent before starting the rest.

**What happened:** A debugging case gave agents saved responses for a Cypress Cloud failure. Each file was named after the query that produced it, including the run numbers on each side of the regression. All three runs met every scored item, but the file names had already given them the runs to read. With a stand-in that answered live queries, the first run still found the regression range but listed only failed tests, so it missed a test that failed once and passed on retry. The saved files had included that retry as its own file.

**Root cause:** The fixture was written as a record of the right investigation, so its index and names encoded the steps the rubric meant to test.

**Recurrence 2026-12-20:** Two Codex sessions noticed a proposed flag in a trial launcher before the installed planning skill mentioned it. One session selected a milestone manually and the other skipped selection. With a launcher that only loaded the packaged CLI and an observer outside the project, both fresh sessions started the clock without selecting the milestone. Check every file the agent can inspect for hints, including the launcher. Keep the original mixed results separate.

**Recurrence 2026-12-24:** Eleven `/goat-clarity` trial runs were started through the harness's workflow runner, which shows every sub-agent the user's own messages and says they outrank the task. The user's message named the behaviour under test, so every run knew what was being measured. Two runs on a smaller model edited their copy of the skill instead of doing the clarity pass. Starting sub-agents directly does not avoid this, as the 2026-12-27 recurrence shows. Open the first run's transcript before starting the rest, and check that it holds neither the user's messages nor the name of the behaviour under test. A hinted run counts only where the hint worked against its result.

**Recurrence 2026-12-24 (example text):** An example sentence in the `/goat-clarity` guidance under test used the fixture's own function name, its correct new name and the wanted report wording. All six runs of that scenario were told the answer. One run exposed it when its search for the old name matched the skill file. Before a trial, search the text under test for the fixture's identifiers.

**Recurrence 2026-12-27:** A planned trial of a UI guide put its runs in a folder named `goat-ui-trial`, so every run could have read what was being tested from its own path. An independent check caught it before any run. The plan also counted on directly started sub-agents to stay blind. Saved sessions show they do not: all 47 general-purpose sub-agents started in this checkout from 13 to 27 December were given its `CLAUDE.md` and the owner's memory index, and 33 were given one of the owner's messages. When a run must not see those, start a new session inside its own copy, and check what the first run was given.

**Recurrence 2026-12-29:** Four sub-agents reviewing sample plugins with `/goat-security` were started together, before anyone read what the first one was given. All four had been shown the owner's go-ahead message. It named the task and said there were four reviews, but not what was being measured, so the results stand with that limit recorded. The transcript lists such a message as a `queued_command` record ahead of the request. Start one run, look for that record, then start the rest.
