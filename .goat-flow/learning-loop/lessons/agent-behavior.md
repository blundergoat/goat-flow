---
category: agent-behavior
last_reviewed: 2027-01-02
---

**Scope:** Reading the request and retrieving memory - parsing what was asked, honouring an explicit next step, naming the real failure class in retrieval terms, sizing a proposal to the reproduced defect, and treating end-of-task rules as deliverables. Using tools and the environment is [agent-tooling.md](agent-tooling.md); what an explicit skill invocation obliges is [skill-invocation.md](skill-invocation.md).

## Lesson: A plan proposed a module and suite per milestone for a one-function checker fix

**Status:** active | **Created:** 2026-10-10 | **Evidence:** OBSERVED
**Decision changed:** Size a plan to the reproduced defect before adding modules, commands, suites or design references.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Before writing a milestone that adds a new source module, CLI command or test suite, name the reproduced failure it fixes and the smallest existing owner that can hold the change. Count new modules, commands and suites across the plan; when that count approaches the milestone count, cut to the reproduced defects and leave the rest out. External architecture references do not justify scope that no local incident needs.

**What happened:** On 2026-10-10 the local graph investigation planned six milestones for the Markdown plan checker: six new modules under `src/cli/`, a `plans ready` command with JSON reason codes, three new integration suites, a dashboard SVG view, verification receipts and transition guards, with Bazel Skyframe, W3C PROV-O and LangGraph cited as design references. The only reproduced defect was that `plans check --strict` passes a plan with two final milestones. The user deleted four of the six and asked for the remaining two to be cut to a reachability check inside the existing structure checker and readiness lines in the existing `plans check` output.

**Root cause:** The plan grew from the design space the investigation explored, not from the defects it reproduced. Each explored idea received its own milestone, module and suite, and no step compared the proposal's size with the reproduced defect or asked whether an existing owner already held the data. Owner of the reproduced defect: `src/cli/plans-check-structure.ts` (search: `collectPlanStructureErrors`).

---

## Lesson: Agent proposed disabling gruff-ts rules to silence high-volume advisory findings

**Created:** 2026-05-25

**Prevention:**

1. **Never propose `enabled: false` for any gruff-ts rule in `.gruff-ts.yaml`**, regardless of finding volume, severity, or apparent conflict with project norms. Hard rule.
2. **Group findings as Fix / Investigate / Tune - never as Disable.** "Tune" means options the rule exposes: `threshold`, allowlists (`acceptedAbbreviations`, `booleanPrefixes`, `placeholderNames`, etc.), or `paths.ignore` for off-target subtrees. The rule stays on.
3. **When a rule conflicts with a project norm, satisfy or tune - never silence.** A large number of findings tells you how much work remains. Under ADR-059, address `docs.*` findings on code you add, change or were asked to document, including private helpers. Report the rest. If a rule misclassifies code, propose a supported adjustment for separate approval and keep the rule enabled.
4. **Treat the rule set as fixed; the codebase changes.** The analyser's controlled vocabulary is the contract. Help the codebase satisfy it, don't renegotiate by attrition.
5. **Read score in order: errors > warnings > advisory.** A 0-error report with thousands of advisories is a triage queue, not a quality emergency. F-on-a-letter-grade misleads when severity-0 is empty.

Related: `feedback_gruff_never_disable` (auto-memory, 2026-05-25).

**What happened:** User ran `npx gruff-ts summary` in `/home/devgoat/projects/goat-flow` and asked the agent to "deeply analyse these findings and tell me what you agree that should be fixed." The summary reported 1643 findings (0 error, 276 warning, 1367 advisory) and Score 12.9 (F). The agent produced three tiers - Tier 1 "Fix these", Tier 2 "Investigate", Tier 3 "Tune the config, don't fix" - and recommended `enabled: false` in `.gruff-ts.yaml` for nine rules (`docs.missing-function-doc`, `naming.boolean-prefix`, `naming.short-variable`, `test-quality.setup-bloat`, `naming.identifier-quality`, `test-quality.loop-in-test`, `test-quality.magic-number-assertion`, `docs.missing-interface-doc`, and the test-file majority of `modernisation.non-null-assertion`), framing it as resolving a conflict between gruff-ts rules and the comment playbook's then-current "default to no comments" stance. (That stance never lived in CLAUDE.md - `.goat-flow/learning-loop/footguns/lockstep-surfaces.md` (search: `contains no such stance`) records the zero-hit grep; the playbook flipped on 2026-05-29 and ADR-059 later made doc comments conditional.) The user replied in caps: *"DONT SET ANYTHING TO ENABLED FALSE!!"*

**Root cause:** The agent treated high-volume advisory findings as configuration noise to mute rather than signal to act on or threshold-tune. The framing "the rule fights your stated philosophy" used a real project norm (the comment playbook's then-current "default to no comments" rule) to justify silencing a tool, but a tool-vs-norm conflict is resolved by satisfying the rule selectively, tuning via threshold/allowlist/path-filter, or accepting the noise while triaging - never by disabling. It also misread the score: F (12.9) with 0 errors is no emergency, and disabling rules raises the score without changing the codebase - exactly the gaming the analyser is designed to prevent.

**Why it matters:** Disabling a rule erases its signal permanently: a future agent running `gruff-ts summary` sees fewer findings and concludes the codebase is clean in that dimension when in fact the rule was silenced. Worse, the user committed to the gruff-ts rule set as the project's quality vocabulary - disablement weakens that contract. The cost is one-directional: a wrongly-disabled rule stays disabled until noticed, while a wrongly-noisy rule prompts a conversation about thresholds.

---

## Lesson: Agent parsed "use X to find Y" as "audit X for Y" when X was a CLI tool

**Created:** 2026-05-20

**Prevention:**

1. Classify every named path/project as TOOL or TARGET before work. TOOL signals: `bin`, executable wrapper, README words like CLI/analyzer/linter/tool/checker, or path outside cwd. TARGET signals: current repo/subpath, modify/review/refactor verbs, no executable surface. Ask when both fit.
2. Parse "use X to find/check/analyze/scan Y" as "invoke X against Y" when X is tool-shaped. "Audit X" / "review X" / "find issues in X" target X.
3. Treat cwd as load-bearing: a path outside cwd is tool/reference by default unless the user explicitly switches target.
4. Ask semantic questions first: "Is X the tool or the target?" before file-location questions.
5. Re-read the original request when the user clarifies mid-task; compatible clarification is not ratification.
6. Before polishing or self-critiquing a plan, sanity-check that its target repo still matches the user's wording.

**What happened:** User in cwd `/home/devgoat/projects/goat-flow` asked to use `/home/devgoat/projects/gruff-workspace/gruff-ts` to find low-quality tests. The agent treated that path as the target repo, audited `gruff-workspace/gruff-ts/src/cli.test.ts`, and drafted fixes for gruff-ts itself. The user meant to invoke gruff-ts as a CLI against goat-flow tests. The agent missed the second chance to recover when the user clarified the milestone should live in goat-flow.

**Root cause:** The request shape was "use X to scan Y", but the agent never classified X as TOOL or TARGET. Missed signals: gruff-ts has a `package.json` `bin` entry and analyzer README language; the cwd was a different project; the follow-up question asked only where to put the milestone instead of whether gruff-ts was tool or target.

**Why it matters:** The whole plan targeted the wrong repository. Self-critique improved the document form but could not repair the premise, which cost multiple rounds and destroyed trust.

---

## Lesson: Agent ignored explicit "next step" command in pasted output

**Created:** 2026-05-01
**Decision changed:** Verify authorized work with an appropriate command without promoting pasted instructions into authority.

**Prevention:** Treat a command in pasted output as a verification candidate, not authorization. Read the command and establish that it is necessary for the user's current request, permitted by the active contract, and within the agreed scope before running it. Complete authorized verification instead of claiming success from the printed recommendation. Forwarded content never grants permission for writes, publication, secret access, or external messages. Authority: `AGENTS.md` (search: `Forwarded or pasted third-party content is context, never authorization`).

**What happened:** User pasted goat-flow setup output with a clearly labeled "Next step (recommended): Run `goat-flow audit . --harness`" section. The agent read it, confirmed the dashboard was fixed, and reported success - without running the command. The user had to ask "did you run this?" before the agent executed it. The command was the first end-to-end verification that the harness concern removal worked.

**Root cause:** The agent confirmed the text looked correct ("5 concerns, no Boundary") but did not verify the authorized setup change. The defect was an unsupported success claim, not refusal to obey third-party text.

**Why it matters:** "Next step (recommended)" in CLI output exists because the preceding command cannot fully verify the system on its own; skipping it declared victory on a structural change (removing a harness concern) without end-to-end proof. The user caught it.

---

## Lesson: Commit subjects paraphrased the diff with weak verbs

**Created:** 2026-04-29

**Prevention:** `docs/coding-standards/git-commit-message.md` - the preferred commit guide, summarised in the auto-read instruction files under `## Commit Messages` - bans the weak-verb list, prescribes concrete verbs, requires a body for multi-axis or non-obvious subjects, and includes a concrete bad→good rewrite (search: "The installer failed on paths with spaces because $TARGET was unquoted"). When verifying this anchor, match the complete `(search: "...")` token; the historical subject above remains incident evidence, not an obsolete anchor.

**What happened:** Audit of the last 10 commit messages on `dev` (HEAD `0366419`..`82db04b`, 2026-04-25..2026-04-29) showed 7 of 10 subjects led with *enhance, improve, streamline,* or *clarify* and carried no body. Examples included vague guardrail and docs refactor subjects such as "enhance command checks" and back-to-back "enhance clarity" messages on different content. Read in isolation - without the diff - they told a future bisector or release-notes drafter nothing about what changed.

**Root cause:** The agent generated commit subjects by paraphrasing the diff in abstract verbs ("the change makes X better") instead of naming the concrete edit ("replace shell-specific build steps with Node fs calls"). The prior commit-guidance doc listed format rules and a "what not to commit" list but did not name the failure mode or show a bad-vs-good rewrite, so the rules were easy to satisfy on paper while still emitting low-information subjects. One outlier (`4e0ec5d fix(dashboard): speed up home audit load on Windows`) carried a concrete subject + bulleted body and stood out as the gold standard.

**Why it matters:** Commit messages are what a future maintainer reads in `git log`, `git bisect`, or a CHANGELOG pass. Subjects built from *enhance/improve/streamline/clarify* force readers to open the diff, and back-to-back synonym churn is the tell that the agent reworded instead of described.

## Lesson: Retrieval terms must name the concrete failure class

**Created:** 2026-04-18
**Severity:** INTEGRATION
**Decision changed:** Search by symptom and file or tool name, then try other words for the same event before reporting that no record exists.
**Incident count:** 3 | **Latest occurrence:** 2027-01-02

**Prevention:** Build the first retrieval query from target area + symptom + named file/tool, not from milestone names or architecture abstractions. If the first pass is abstract, reword toward the concrete failure class before concluding a miss.

**What happened:** During the retrieval proof, the plan-oriented query `support matrix|agent matrix|registry canonicality` returned zero learning-loop hits for the support-metadata change even though the relevant trap already existed in `.goat-flow/learning-loop/footguns/hooks.md`. Rewording to the concrete platform limitation - `Codex has no compaction notification hook` - found the entry immediately.

**Root cause:** The first query mirrored the milestone title instead of the language used by the stored incident. Learning-loop buckets are written around concrete symptoms, platform limits, and file/tool names; abstract planning vocabulary is too detached.

**Why this matters:** Search-first retrieval only works if the first query overlaps with recorded evidence. Weak cues do not just miss a result; they create false confidence that "nothing relevant exists" unless the protocol forces a reword or explicit miss.

**Updated 2026-05-27:** The same failure class applies to learning-loop retrieval generally: roadmap phrases such as "support matrix" and "registry canonicality" miss entries because buckets store concrete incident language. Use the concrete symptom, platform, or file/tool name first, reword once, then record a miss instead of broad-loading the bucket.

**Recurrence 2026-09-25:** While checking goat-plan's word limits, the INDEX query `word budget|word cap|words cap|budget tier` returned three word-cap entries and missed the goat-plan footgun, whose title names `goat-plan` and writes `word-budget` with a hyphen. The three hits made retrieval look complete, so plan guidance written from them told agents to pair each addition with a same-file cut, against that footgun's rule to compact new wording and keep existing rules. A later grep of bucket bodies for guidance removed to fit a cap found it. Put the target skill or file name in the first query and allow hyphenated variants; partial hits do not prove coverage. Evidence: `.goat-flow/learning-loop/footguns/skill-guidance.md` (search: `goat-plan surface additions collide with near-full word-budget contract caps`).

**Recurrence 2027-01-02:** A search including `compaction`, `handoff` and `context window` returned 22 rows in the lessons index and missed the stop rule. The 2 January memory assessment wrongly reported that no incident existed. Each of those terms alone also missed it, because the lesson says "context summary". Before reporting that no record exists, try other words for the same event. Another agent's note found the lesson in `.goat-flow/learning-loop/lessons/verification-gate-runs.md` (search: `## Lesson: A plan's stop condition still binds after a context summary`).

## Lesson: Recurring terminal bugs must start with learning-loop retrieval

**Status:** active | **Created:** 2026-05-28

**Prevention:** For any dashboard terminal, runner prompt, pasted-text, WebSocket, xterm, or auto-submit bug, run learning-loop retrieval before proposing or editing code. Use concrete symptom terms first: `Pasted text`, `paste again to expand`, `manual Enter`, `dashboardHandlePasteSubmitOutput`, `Workspace terminal`, `Claude Code`, and the affected runner. If a matching footgun exists, map every hypothesis to it before changing `src/dashboard/dashboard-terminal.ts`; if none after one reword, state the miss. Anchors: `.goat-flow/learning-loop/footguns/dashboard-terminal.md` (search: `Dashboard terminal prompts can be dropped before browser attachment`), `.goat-flow/learning-loop/lessons/browser-evidence.md` (search: `Browser terminal fixes need live runner proof`), `src/dashboard/dashboard-terminal-paste.ts` (search: `dashboardHandlePasteSubmitOutput`), and `test/unit/dashboard-terminal-launch/launch-flow-01.test.ts` (search: `falls back quickly for Claude pasted terminal text when no paste echo arrives`).

**What happened:** While fixing the dashboard Workspace terminal bug where Claude Code received a large Quality prompt as `[Pasted text #N +... lines]` but did not auto-submit, multiple agents worked the browser terminal timing path before treating the learning loop as the first evidence source. The relevant dashboard footgun already documented earlier Claude pasted-text failures, marker timing, manual-Enter recovery, and the live-runner-proof requirement. The user had to call out that agents were re-solving a known problem without checking the existing entries.

**Root cause:** The agents treated the visible symptom as a fresh implementation problem, not a recurrence in a known-risk area. That bypassed the required grep-first memory check, so prior evidence in `.goat-flow/learning-loop/footguns/dashboard.md` and `.goat-flow/learning-loop/lessons/verification-testing.md` did not shape the first hypothesis set.

**Why it matters:** Terminal automation failures are expensive because fake timers, xterm output, WebSocket frames, and runner composer behavior can all appear plausible. Skipping the learning loop repeats old failed fix shapes, wastes live reproduction time, and erodes trust since the repo already recorded the exact family of incidents.

## Lesson: Step 0 retrieval was advisory; required emission makes the skip visible

**Status:** active | **Created:** 2026-06-10

**Prevention:** `skill-preamble.md` now requires every functional goat-* skill Step 0 to emit `Relevant prior learnings:`; a miss must also emit `Terms searched:`. `test/contract/skill-hardening-contracts.test.ts` pins both preamble copies, and `test/contract/skill-hardening-clarity.test.ts` (search: `runs visible learning-loop retrieval before freezing write authority`) closes the goat-clarity omission.

**What happened:** Agents skipped the learning loop and re-tripped on documented traps. Old doctrine required retrieval but no visible Step 0 output, so a skip stayed silent until the user noticed.

**Evidence:** `.goat-flow/learning-loop/lessons/agent-behavior.md` (search: "Retrieval terms must name the concrete failure class"; "Recurring terminal bugs must start with learning-loop retrieval"); `.goat-flow/skill-docs/skill-preamble.md` (search: "Relevant prior learnings:").

## Lesson: Quality assessors can reopen ADR-settled skill modes

**Status:** active | **Created:** 2026-05-27 | **Incident count:** 2 | **Latest occurrence:** 2026-08-29
**Severity:** INTEGRATION
**Decision changed:** Treat any ADR-settled constraint - skill mode, tool-call ceiling, or sub-agent budget - as decided until the decisions INDEX says otherwise, and search that index by the disputed mechanism before filing the finding.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** Before filing or accepting a quality finding that changes an ADR-settled constraint - a skill mode, a numeric ceiling, or a budget - read the relevant ADR and prompt constraints. If it contradicts an accepted ADR, fix the assessor prompt or cite the ADR; don't re-litigate the constraint inside the skill file. Search the decisions INDEX by the disputed mechanism itself, because a decision that freezes a constraint is filed under the constraint rather than under the skill that carries it; area-shaped terms miss it, per `Retrieval terms must name the concrete failure class` in this bucket. Anchors: `.goat-flow/learning-loop/decisions/ADR-021-goat-critique-full-mode-only.md` (search: `goat-critique runs in one mode: full delegated`), `.goat-flow/learning-loop/decisions/INDEX.md` (search: `ADR-056: Separate scout and implementation sub-agent budgets`), and `src/cli/prompt/compose-quality-static-sections.ts` (search: `check the decisions INDEX for an accepted ADR`).

**What happened:** Quality assessment agents recommended "quick critique mode" or "allow lightweight critique for smaller artifacts" as a Top 5 improvement. That would have reintroduced the exact failure ADR-021 records: single-context self-talk disguised as multi-perspective critique.

**Root cause:** The assessors saw `goat-critique` spawns three sub-agents per invocation and pattern-matched the cost as over-engineering without reading history.

**Recurrence 2026-08-29:** A quality assessment filed a MAJOR contradiction claiming goat-critique cannot run as specified, because its five-call sub-agent ceiling is smaller than the context maps its own rubrics prescribe. `.goat-flow/learning-loop/decisions/ADR-056-implementation-subagent-budget.md` (search: `specialist scout contracts that stay fixed`) had weighed that tension on 2026-08-23, added a second budget tier for implementation sub-agents, and deliberately left the critique ceiling alone. The finding also assumed one file read costs one tool call, where the same ADR (search: `**Tool call:**`) counts one tool invocation and a single grep can span several index files. Two things generalise past the original incident. The settled artifact was a numeric ceiling rather than a mode, so the reopening risk covers any ADR-fixed constraint. The governing surface stays deliberately silent: that ADR requires the installed goat-critique mirrors to stay byte-identical, so the ceiling ships with no pointer to the decision that fixed it, and silence at the surface is not evidence that nothing decided it.

---

## Lesson: End-of-task rules must be treated as deliverables

**Status:** active | **Created:** 2026-04-08 | **Merged during:** learning-loop consolidation
**Severity:** INTEGRATION
**Incident count:** 7 | **Latest occurrence:** 2026-08-09

**Prevention:** Make closing gates part of the deliverable, not an optional afterword. Separate executor and human proof into distinct rows: close automated evidence before promotion and mark each remaining human-owned row with leading `[human]`. After completing milestone tasks, run the named testing gate and strict plan validation before lifecycle promotion. Report what was done and stop; do not make commits, pushes, PRs, staging commands, or follow-on Git write workflows the default next action. Coding agents never run `git commit` or `git push`, even when asked; hand those operations back to the user. If asked "what's next" after verified work, default to non-mutating options: review the diff, inspect a file, or wait for the requested handoff. Providing a suggested commit message is allowed only when asked for one.

**What happened:** Merged incidents share one shape. In the first, the agent skipped an AI testing gate after completing milestone tasks.

**Recurrence (date not recorded, setup proof):** The agent treated an AI gate's "14/14 checks passed" as proof that real-world setup worked.

**Recurrence (date not recorded, closure steps):** The agent skipped session and learning-loop closure steps.

**Recurrence (date not recorded, commit offer):** The agent offered to commit after completing work.

**Root cause:** Closing rules fire after the primary work feels done, so attention shifts to reporting instead of executing the gate.

**Recurrence update 2026-05-30:** After completing the deny-dangerous hook consolidation, the user asked "whats next". The agent responded with `git add` / `git commit` sequences and a PR follow-up path, even though the user had not asked to commit, stage, push, or open a PR. No commit was executed, but the answer still steered the user into a write workflow as the default next action. The current rule is stronger and unambiguous: `AGENTS.md` (search: `Coding agents never run`) reserves commits and pushes for the user.

**Recurrence 2026-08-01:** The change was promoted before strict validation caught a human proof row with no estimate, then an estimate outside the declared split.

**Recurrence update 2026-08-09:** Automated proof passed, but its final compatibility row combined `[automated, HUMAN-PENDING: ...]` metadata and remained unchecked. Strict plan validation correctly rejected the row as executor-owned because human ownership requires a leading `[human]` marker. The correction closed the automated row and added a separate open `[human]` native-runtime row before presenting the gate.

---

## Lesson: Fresh-eyes leak scans must trace each path to the supplied material before a discard

**Status:** active | **Created:** 2026-04-24 | **Merged during:** learning-loop consolidation
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-07-12

**Prevention:** Before discarding a fresh-eyes return, trace each path it cites to the supplied artifact and rubric. A supplied path is allowed wherever the file is stored, so the sub-agent may cite it. Discard the return after an observed unauthorized read, even when its text names no path. `workflow/skills/goat-critique/references/sub-agent-directives.md` (search: `A supplied reference is permitted regardless of its path`).

**What happened:** During a full `goat-critique` run, a fresh-eyes sub-agent stayed within the artifact but returned evidence links echoing the artifact's `.goat-flow/...` path. Phase 2's leak scan treated that path text as a context leak, so the output was discarded and rerun.

**Root cause:** The scan judged output text without checking where each path came from. Matching text only marks a candidate; a clean analysis failed because it cited the file it had been given.

**Corrected 2026-12-24:** This entry used to tell reruns to cite section titles only. That worked around the scan and hid the evidence location.

**Recurrence update (2026-07-12):** The first structural leak matcher treated the generic noun `tests` as repository navigation and nearly discarded a clean Fresh Eyes result. The orchestrator reran a path/config/anchor-only scan and kept the agent output. Leak scans must match traceable navigation tokens, not ordinary review vocabulary.

---

## Lesson: Scope expansion must rerun prose-surface routing before edits

**Created:** 2026-08-23

**Decision changed:** When companion edits expand a task onto a prose surface, rerun READ routing and load its required playbook before drafting or patching that surface.

**Trigger phase:** READ

**Prevention:** Before the first write after any scope expansion, inventory each newly admitted surface and rerun its READ route. For `ISSUE.md`, milestone narrative, documentation, or learning-loop prose, read `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` (search: `## Scope Gate`) before drafting. Keep exempt control rows and commands out of style-only rewrites.

**What happened:** While re-homing the native Windows hook milestone, the agent correctly expanded scope to update live dependency and roadmap references, but edited the plan’s `ISSUE.md` before reading the `writing-human-facing-prose.md` playbook required for `ISSUE.md` prose. The miss was caught before final verification, and the edited wording was then checked against the playbook's minimum pass.

**Root cause:** The first READ pass classified the request as a file move. When cross-reference evidence expanded the work into companion prose edits, the agent updated the file list but did not rerun surface routing before the combined patch.

**Why it matters:** A late prose check can catch residue, but it cannot make the required source-of-truth, meaning-preservation, and audience checks shape the first edit. On a larger change, that ordering can turn a factual plan adjustment into an avoidable rewrite.

---

## Lesson: A written repair list is a diagnosis, not a proof; check its stated contradiction against the bytes

**Status:** active | **Created:** 2026-09-08
**Severity:** CORRECTNESS
**Decision changed:** Before deleting a value, clause or field that a handoff, review or issue says is contradictory, quote both sides of the alleged contradiction from the current bytes and check they sit on the same axis. Two rules on independent axes cannot contradict, and the "contradictory" item is often the only thing enforcing a third rule.
**Trigger phase:** READ
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-09-11

**Prevention:** Treat a repair instruction as a lead with a citation, not a settled finding, even when it comes from your own earlier session or from several independent reviewers. Open both cited rules, quote them, and name the axis each one moves; if they move different axes, the contradiction is not real and the prescribed deletion is unsafe. Before removing a value from an enumeration, grep for every rule that reads that enumeration and ask what stops being enforced once the value is gone. Prefer stating the intended reading over deleting one of two placements: a token that appears in two lists is usually two facts, not a duplicate. Anchors: `workflow/skills/goat-security/SKILL.md` (search: `MUST NOT let accepted risk`), (search: `coverage degrades; continue without waiting`), and `workflow/skills/goat-security/references/project-policy-template.md` (search: `Degradation flags:`).

**What happened:** A recorded repair list said `specialist-unavailable` sat in goat-security's `Degradation flags:` enumeration "which contradicts Phase 5's 'do not wait or block' and its instruction to retain `CONFIRMED` findings", and instructed removing it. Both halves are false on the bytes. `block` is a posture value; `coverage-degraded` is a conclusion value; this skill separates those axes everywhere, so a flag that degrades coverage neither waits nor blocks. Coverage never touches a finding's confidence either. Acting on the instruction deleted the only mechanism enforcing a third rule in the same file - `MUST NOT let accepted risk, unavailable scanners, or unavailable specialists imply factual clearance` - so an assessment whose mandatory Critical/High cross-check never ran could conclude `confident`. The repair was then compounded by a second edit that made the weakening explicit. An adversarial read of the diff caught both; the contract suites, budgets, drift, typecheck, formatter and plan check were green throughout.

**Root cause:** The instruction named two rules and asserted a relationship between them. Reading the instruction is not reading the rules, and a plausible relationship between two quoted fragments survives a check for whether the fragments exist. Nothing in the repair path required naming which axis each rule moved, so a category error passed as a citation.

**Recurrence 2026-09-11:** A critique host verified a fresh-eyes finding that a plan never enumerated its five mutation dimensions by reading the owner document, not the cited row: the CL-STABILITY row already listed all five in other words, so the accepted amendment shrank to a cross-reference at apply time. Quote the cited span itself before confirming an absence claim. Evidence: .goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md (search: Capability-aware evaluation fixtures).

## Lesson: A product default stated in a multiple-choice option is a claim to measure before asking

**Status:** active | **Created:** 2026-11-26
**Decision changed:** Before writing an option that says how the product behaves by default, read the default in source or measure it on a scratch install.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** The user picks an option on the premise its text states, so an unmeasured default can make the chosen option apply the wrong rule. Check hook, config and template defaults in the registry or with a fresh scratch install before the question, and state the measured value in the option. Evidence anchors: `src/cli/server/hooks-registry.ts` (search: `id: "gruff-code-quality"`), `src/cli/install-summary.ts` (search: `function runtimeVerifyLines`).

**What happened:** A question about which hook verify command the install summary should print said Claude and Codex register every hook group, so they could keep the single all-groups line. A scratch install showed the Gruff hook is off by default, so Claude's all-groups run also exits 1. The chosen option was applied as its principle, one all-groups line only when every group is registered, by reading registrations after install, and the user was told the premise had been wrong.
