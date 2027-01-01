---
category: skill-guidance
last_reviewed: 2027-01-01
---

**Scope:** Editing shipped skill and playbook guidance: behavioural wording, authority alignment, contract caps, and load-budget signals. Skill candidacy and runtime authoring traps live in [skill-authoring.md](skill-authoring.md); mirror sync lives in [skills.md](skills.md). Review records and snapshots live in [review-evidence.md](review-evidence.md).

## Footgun: Linter or security-scanner output can pressure rewrites of load-bearing skill language

**Status:** active | **Created:** 2026-05-26 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Decision changed:** Treat forceful wording as a behavioural-control candidate, not an untouchable string: preserve or replace it according to behavioural evidence, then update every durable anchor.
**Trigger phase:** READ | **Caught at:** VERIFY | **Incident count:** 2 | **Latest occurrence:** 2026-08-29

**Prevention:** Before rewriting a tool-flagged phrase, name the behaviour it controls and the evidence that the control is useful, then require before/after behavioural evidence proportionate to the risk. Evidence that a phrase seeds bias justifies replacing it; evidence that a softer replacement loses the control justifies retaining or redesigning it. Structural skill scores are shape evidence only, and every contract and learning-loop anchor changes with the chosen wording.

**Symptoms:** An automated tool flags forceful framing inside a canonical skill, and a rewrite either softens the phrase to satisfy the tool or freezes it because an older record called it load-bearing. Structural checks pass either way while the behavioural control weakens or becomes biased.

**Why it happens:** Forceful framing can shift agent behaviour under pressure, but exact phrasing carries no machine-readable marker separating useful control from conclusion-seeding rhetoric, and goat-flow's scorer measures shape, not behaviour.

**Evidence:** `.goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md` (search: "skeptical, neutral reviewer") records the corrected control: role framing is a mechanism, but it directs falsification without seeding a finding quota, and the former "cynical reviewer with zero patience" wording was retired because it biased the result. `src/cli/quality/skill-quality-score.ts` (search: `scoreContent`, `scoreAllArtifacts`) composes text and runs rubric metrics without executing the skill, so a shape-preserving rewrite passes scoring. `.claude/skills/goat-plan/SKILL.md` (search: `Excuse`, `Reality`) is the persuasion surface most likely to attract a "could be softened" suggestion. External corroboration: obra/superpowers PR #1608 ("fix(skill): remove prompt-injection marker") was closed with "the framing the scanner flagged is intentional". **Recurrence 2026-08-29:** the quality pack correctly replaced a conclusion-seeding reviewer role, but this entry still cited the retired sentence as protected mechanism until `stats --check` found the stale anchor.

---

## Footgun: Playbook content edits collide with the ADR-023 word cap and exact-phrase contract assertions

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Measure the body budget and inventory phrase-pinning contracts, vocabulary consumers, and reconciliation owners before adding or compressing shipped skill guidance.
**Trigger phase:** READ
**Caught at:** ACT
**Incident count:** 18 | **Latest occurrence:** 2027-01-01

**Prevention:** Before editing a playbook or skill, measure its body word count, read its actual cap from `test/contract/skill-hardening-contracts.test.ts` rather than assuming the ADR-023 tier, and grep the contract tests for its filename to list the pinned phrases:

```bash
node -e 'const t=require("fs").readFileSync(process.argv[1],"utf8").replace(/^---\n[\s\S]*?\n---\n?/,"");console.log(t.split(/\s+/).filter(Boolean).length)' .goat-flow/skill-docs/playbooks/<name>.md
rg -n "<name>|<distinctive heading or phrase>" test/contract/skill-hardening-*.test.ts
```

Before removing a sentence, also run `command grep -rn "<name>.md" .goat-flow/learning-loop` and read each entry that quotes the file: a lesson can record why the sentence exists, and contract tests do not cover it.

For a closed vocabulary or reconciliation equation, also grep every label and total across skills, references, receipts, docs, and release prose, and contract which equation applies to each selector or change state; independent literal-presence checks can preserve two contradictory owners. Restore pinned phrases verbatim after any compression, take compensating words from prose no assertion covers, and mirror the result to every installed copy in the same turn. After skill or playbook edits, run `npm run check:touched` for guidance contracts and `stats --check` before preflight; for docs-only edits, run the relevant contracts directly.

**Symptoms:** A playbook edit clears local checks, then preflight rejects its body budget, or a compensating compression breaks exact-phrase contracts.

**Why it happens:** Binding per-file caps leave little headroom while regex assertions pin literal phrasing, and neither constraint is visible in the Markdown editor. The routed caps can differ from the ADR tier. Read the current `code-comments.md` cap and phrase assertions in `test/contract/skill-hardening-contracts.test.ts` (search: `code-comments.md`); historical recurrence counts below describe their recorded dates, not today's available headroom. `writing-sentence-diagnostics.md` and `writing-structure-diagnostics.md`, named below, became `writing-diagnostics.md` on 2026-12-24.

**Evidence:** 2026-08-10, `writing-human-facing-prose.md`: eight approved additions took the body from 2998 to 3672 words, `test/contract/skill-hardening-contracts.test.ts` (search: `ADR-023 word budget tiers`) reported `3672 words meets or exceeds progressive cap 3000`, and compressing back to 2997 broke eight assertions in `test/contract/skill-hardening-shared-2.test.ts` (search: `keeps human-facing prose edits truth-preserving and source-aware`), among them `claim strength and specificity to the evidence` and a capitalisation-only change from `status,` to `Status,`.

**Incident ledger:**
- **Recurrence 2026-08-16:** goat-review rose from 2499 to 2593 body words; the first compression restored 2499 but changed pinned phrases and failed 14 contracts, the next focused set omitted two shared-surface contracts, and only an inventory of every direct reader produced a 2499-word body with all 181 skill-hardening contracts passing. Anchors: `test/contract/skill-hardening-contracts.test.ts` (search: `functional skills stay within the 2500-word cap`), `test/contract/skill-hardening-review-1.test.ts` (search: `forbids goat-review setup mutation and branch checkout`), `test/contract/skill-hardening-review-2.test.ts` (search: `calibrates goat-review severity from evidence before labels`) and (search: `documents validator-ready anchors, REFUTED-only ledgers, and resumable chunks`), `test/contract/skill-hardening-shared-1.test.ts` (search: `defines two evidence-producing area audit passes`), `test/contract/skill-hardening-shared-2.test.ts` (search: `keeps direction audits advisory, grounded, and separate from defect verdicts`).
- **Recurrence 2026-08-17:** The ADR-023 3000-word cap was not binding; `test/contract/skill-hardening-contracts.test.ts` (search: `playbooks stay within their rollout budgets`) capped `.goat-flow/skill-docs/playbooks/code-comments.md` at 2880 and `.goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md` at 900-1100, so six and two words of real headroom read as 126 and 1902.
- **Recurrence 2026-08-17 (clarity gate):** two older assertions still pinned phrases an approved rewrite removed; the aggregate gate failed on `zero eligible source files` and the comma-sensitive `binary or generated` until only the superseded phrase was removed. Anchors: `workflow/skills/goat-clarity/SKILL.md` (search: `when no selected unit is source code`) and `test/contract/skill-hardening-clarity.test.ts` (search: `fails closed on unsupported path state`).
- **Recurrence 2026-08-17 (clarity budget):** goat-clarity rose from 2,457 to 2,641 words and the full gate rejected it before the slow suite; compressing duplicated test-selection explanation back into its owner left 2,491 across all mirrors. See `Added-test dispositions` in `workflow/skills/goat-clarity/SKILL.md` at `65c0c399`.
- **Recurrence 2026-09-11 (public docs):** extending the goat-security paragraph in docs/skills.md with the accepted cluster caller reworded the unavailable-specialist clause and dropped the verb the security contract pins (search: records specialist-unavailable, which degrades coverage in test/contract/skill-hardening-security-2.test.ts); one suite failed, the pinned phrase was restored verbatim and 34 of 34 passed. Grep the docs pins before rewording a sentence, not only the skill pins.
- **Recurrence 2026-08-17 (closed vocabulary):** goat-clarity's added/removed-test vocabulary reached the skill while the batch checkpoint, docs, changelog, and receipt still enumerated only existing-test outcomes, and the focused suite pinned the stale equation independently; adding consumer contracts moved the skill to the rejecting 2,500 boundary and a semantics-preserving trim left 2,490. Revision `65c0c399` preserves `batch_expected = assessed_added` in `workflow/skills/goat-clarity/references/target-scope-and-evidence.md` and `test/contract/skill-hardening-clarity.test.ts`.
- **Recurrence 2026-08-18:** Planning against 3000 claimed roughly 1000 and 2100 words of room, while the routed budgets measured `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` at 1992 within 1700-2000 and `.goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md` at 1136 within 900-1150, leaving 8 and 14 words: `test/contract/skill-hardening-contracts.test.ts` (search: `writing playbooks stay within their routed context budgets`).
- **Recurrence 2026-08-24:** a 99-rule inventory trimmed duplicates from `workflow/skills/playbooks/writing-human-facing-prose.md` (1996 to 1978) and `workflow/skills/playbooks/writing-sentence-diagnostics.md` (1128 to 1114) with rules, caps, contracts, and mirrors unchanged; this entry's own record then reached 41,271 bytes and tripped `stale-ref` on three shorthand paths until compacted with full paths, per `src/cli/stats/stats.ts` (search: `BUCKET_SIZE_WARN_BYTES`).
- **Recurrence 2026-09-07:** the goat-review root rose from 2,374 to 2,554 body words against the strict 2,500 cap; the first compression deleted the enumerated `**Always emit:**` field list, three integrity bullets, and the `**Emit when resolved:**` block that four review contracts pin, turning 61 passing assertions into 19 failures. Restoring every pinned string and funding it by tightening the milestone's own new sentences landed at 2,497 with 61 of 61 passing. A second compression during the recheck then dropped `unknowns degrade`, a rule a lesson already records as lost to compaction once before, until `goat-flow stats --check` reported the stale reference; two unpinned words elsewhere paid for its return. Anchors: `test/contract/skill-hardening-review-2.test.ts` (search: `emits only resolved goat-review integrity fields`), `workflow/skills/goat-review/SKILL.md` (search: `**Always emit:**`), `.goat-flow/learning-loop/lessons/verification-touched-gates.md` (search: `compaction had dropped the rule`).
- **Recurrence 2026-10-08:** five additions measured only against the 3000 cap took `workflow/skills/playbooks/writing-human-facing-prose.md` to 2041, `workflow/skills/playbooks/writing-sentence-diagnostics.md` to 1263 and `workflow/skills/playbooks/writing-structure-diagnostics.md` to 962 against routed ranges of 1700-2000, 900-1150 and 650-900; the budget assertion stops at the first failing file, so three runs each revealed one. Read every range in `test/contract/skill-hardening-contracts.test.ts` (search: `routedWritingBudgets`) before drafting, and fund additions from third restatements of rules the Quick Tests and Verification Gate already carry. Final bodies 1993, 1147 and 890 with 524 of 524 guidance contracts passing.
- **Recurrence 2026-10-09:** Adding plan progress rules to the 2499-word goat-plan body required compression. Rewording `Archetypes are optional lenses` and the post-plan ACT handoff broke two pinned contracts; the first full guidance run reported 522 passing and two failing. A plan-only diagnostic still missed the shared handoff reader. Restoring the exact phrases and trimming unasserted repetition left 2494 words below the 2500 cap, with 524 of 524 guidance contracts passing. Anchors: `test/contract/skill-hardening-plan-2.test.ts` (search: `defines proportional goat-plan renderings and a mixed-audience ISSUE contract`), `test/contract/skill-hardening-shared-1.test.ts` (search: `carries explicit build intent through planning into ordinary ACT`), and `workflow/skills/goat-plan/SKILL.md` (search: `Post-plan return`).
- **Recurrence 2026-12-07:** `workflow/skills/playbooks/gruff-code-quality.md` has no routed range, which was read as no budget, but the progressive cap still binds it. A Windows branch added to its availability script took the body from 2941 to 3059 words; `test/contract/skill-hardening-contracts.test.ts` (search: `progressive reference packs stay within the 3000-word cap per file`) reported `3059 words meets or exceeds progressive cap 3000`. Tokens inside a fenced script count too, including line continuations and `if`/`then`/`fi`. Cutting one explanatory sentence and compacting the script left 2998, with 107 of 107 tests passing in the four owning contract suites. Anchor: `workflow/skills/playbooks/gruff-code-quality.md` (search: `## Availability Check`).
- **Recurrence 2026-12-11:** A punctuation rule was measured against the goat-clarity cap and the `code-comments.md` rollout cap, but not against the routed range for `workflow/skills/playbooks/writing-sentence-diagnostics.md`. The body went from 1145 to 1174 words against a 1150 maximum, and `test/contract/skill-hardening-contracts.test.ts` (search: `writing playbooks stay within their routed context budgets`) failed until the paragraph was rewritten at 1148 words with its pinned phrases kept.
- **Recurrence 2026-12-24:** A rewrite of `workflow/skills/playbooks/release-notes.md` passed 147 owning tests, then `goat-flow stats --check` failed on a `stale-ref`. The rewrite had cut the sentence saying that halving a draft diagnoses wordiness and is not a target, which `.goat-flow/learning-loop/lessons/skill-trial-evidence.md` (search: `A release-notes rule was proposed on two things`) cites as a deliberate rule. The sentence was restored verbatim.
- **Recurrence 2026-12-24 (heading names):** Shortening `workflow/skills/playbooks/ai-image-creation.md` renamed `## Visual Quality Gate`. The checklist stayed, but the quality scorer reported `no evidence gate`, because `src/cli/quality/skill-quality-metrics.ts` (search: `function hasEvidenceRequirement`) finds a gate by its heading. The heading was restored. Run `test/unit/skill-quality/reference-scoring.test.ts` after renaming a playbook heading.
- **Recurrence 2026-12-28:** Shortening “If rendering is unavailable” to “Without a renderer” in `workflow/skills/playbooks/ui-ux-design.md` (search: "If rendering is unavailable") dropped the score from 80/80 to 78/80. Restoring the original condition recovered both points. When editing a fallback, check `src/cli/quality/skill-quality-metrics.ts` (search: "const toolDependencyHandling"). It recognises “fallback” or “if” followed by “unavailable” on the same line.
- **Recurrence 2027-01-01:** Merging the browser rule in `workflow/skills/reference/skill-preamble.md` into a playbook-index line dropped the word “localhost”. `goat-flow stats --check` then failed on a `stale-ref`, because `.goat-flow/learning-loop/lessons/skill-trial-evidence.md` (search: `the shared preamble's localhost rule`) credits that word with getting an agent to the browser. The trigger went back in at 1,499 words against the 1,500 cap.

## Footgun: Adjective-shaped style rules in shipped guidance do not constrain another agent's output

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Write agent-facing style rules as things a reader can check without judgement, a number, a banned list, or a required subject, and reserve adjectives for the surrounding explanation. Ship at least two worked examples from different surfaces so neither reads as domain-specific. A contract assertion on guidance text proves delivery only; the proof that a rule binds is a run by an agent that did not write it. This is the inverse of "Linter or security-scanner output can pressure rewrites of load-bearing skill language" above: there a mechanical check overrode meaning, here meaning shipped with no mechanical check.

**Symptoms:** A skill states a quality bar in adjectives ("plain", "concrete", "jargon-free", "one line"), the contract suite proves the guidance ships to every mirror, and a consuming agent still produces exactly the prose the bar was written to prevent.

**Why it happens:** An adjective is self-assessed, so an agent that writes a 33-word paragraph naming three internal identifiers can believe it wrote a concrete, jargon-free line. A single BAD/GOOD example reads as a special case for whatever surface it came from.

**Evidence:** 2026-08-16, goat-plan's `What we lose without this` and `Why this helps` sections shipped with the adjective rule plus one security-flavoured example pair. An external coding agent converting a 14-milestone plan train produced sections averaging 33 words against a one-line bar, with 11 of 14 benefit lines describing what ships rather than what a person gets and internal labels surviving "jargon-free", while the same author had written 10-18 word lines by hand for two other trains. Checkable rules replaced the adjectives, and the length and identifier list then moved into strict validation: `workflow/skills/goat-plan/references/milestone-examples.md` (search: `enforces current-heading length and internal identifiers`).

## Footgun: A skill permission exception can outrun its accepted ADR authority

**Status:** active | **Created:** 2026-08-20 | **Evidence:** OBSERVED

**Prevention:** Treat any new skill permission or write-mode exception as an authority change. Before editing the skill, identify the accepted ADR that owns its boundary, update or supersede that decision in the same approved change, and add one contract that reads both surfaces; mirror parity is necessary but is not policy proof.

**Symptoms:** A shipped skill grants a narrow mutation exception while the ADR that defines its boundary still forbids the whole class of change, so agents receive contradictory authority depending on which source they consult while phrase-presence tests pass.

**Why it happens:** Consumer-installed skills must be self-contained while framework ADRs stay internal, so a skill edit can add operational detail without forcing review of the decision that owns its authority.

**Evidence:** On 2026-08-20 `workflow/skills/goat-clarity/SKILL.md` Scope v2 allowed one public/exported rename while ADR-009 still routed public refactoring outside goat-clarity, and a Codex quality review found the contradiction. The skill (search: `enumerated set of public or exported identifier renames`) and `.goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md` (search: `enumerated set of public or exported identifier spelling changes`) now align, pinned by `test/contract/skill-hardening-clarity.test.ts` (search: `keeps the accepted clarity authority aligned`).
- **Recurrence 2026-12-24:** goat-clarity's permission to reword requested text in data files was committed before ADR-009 listed it. ADR-009 (search: `text the user asks to reword in a data file`) now does, and the same contract test pins the phrase.

---

## Footgun: A new write rule in a skill overrides an older scope rule it does not mention

**Status:** active | **Created:** 2026-12-03 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Put the scope condition inside the sentence that adds a write, and trial one case where an existing rule should block that write.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2027-01-01

**Prevention:** When guidance tells an agent to create or save something, name in the same sentence where it applies, such as which plans or modes. Then find the rules that already limit writes in that skill and run at least one isolated trial where one of them should win. Contract tests that only check the new phrase exists cannot catch this. When you add an exception, search the skill for every other name for the exempted thing and update each rule that still refuses it. Build the trial from the recorded failure: use the names it used and copy the request word for word. If a reference limits the exception, name that section where `SKILL.md` grants it. Then follow the write to the end: every later check, count, closing message, saved record and resume rule must still be true once the file has changed.

**Symptoms:** goat-plan gained "Writable bug-fix plans save one report per evidenced bug". In a disposable consumer, an agent asked to update an older plan with findings created that plan's `investigation-notes/` folder, a report and an index. The skill already said existing plans adopt that layout only on explicit request; the agent followed the newer, unconditional sentence instead.

**Evidence:** `workflow/skills/goat-plan/SKILL.md` (search: `Writable bug-fix plans with`) now carries the condition, and `workflow/skills/playbooks/github-bug-issues.md` (search: `gets one only when the user asks to adopt that layout`) repeats it where the save procedure starts. `test/contract/skill-hardening-plan-2.test.ts` (search: `adoption must stay an explicit request`) pins both.

**Recurrence 2026-12-24:** goat-clarity gained permission to reword text in data files. The first draft updated the rule against changing persisted data, but a later rule still sent every serialized field to goat-plan, so the same request would have been refused. `SKILL.md` also granted the exception without naming the reference section that protects values code matches on. Independent wording reviews caught both gaps before release. Six trial runs then passed on a folder that never called its JSON file a manifest, although the recorded refusal had quoted the rule on machine-readable manifests. That rule, and the rule that the strictest class wins, still blocked the original request until the exception named manifests. `workflow/skills/goat-clarity/SKILL.md` (search: `even in a machine-readable`) carries the fix and `test/contract/skill-hardening-clarity.test.ts` (search: `rewords requested data-file text`) pins it.

**Recurrence 2027-01-01:** goat-critique's "Start the plan" choice was widened from plans the critique had just written to any plan that covers the fixes. The rest of the rule still started the plan's next milestone, which in an older plan can be other work. `SKILL.md` limits that choice to the must-fix changes (search: `authorizing only the group it names`). The tests for the wider condition passed, and a second code review caught the gap. When you widen when a choice appears, reread what the choice then does. `workflow/skills/goat-critique/references/interactive-intake.md` (search: `only the milestones that cover those changes`) carries the fix, and `test/contract/goat-critique-protocol.test.ts` (search: `only the milestones that cover those changes`) pins it.

**Recurrence 2027-01-01, small fixes:** goat-critique gained permission to make small fixes before it asks the user anything. Three trial runs made the right edits, and every test passed. A review with two other agents then found that the older steps after the edit still assumed an untouched file. The closing message could say nothing had changed, a resumed critique treated its own fix as someone else's, and the report check could fail a correct report. The shared preamble still banned the edit. The trials missed all of this because each stopped at the first question and was told that the report check had passed. `test/contract/goat-critique-protocol.test.ts` (search: `keeps finished small fixes apart from what the user still decides`) pins the corrected rules.

---

## Footgun: goat-plan surface additions collide with near-full word-budget contract caps

**Status:** active | **Created:** 2026-08-15 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Measure the current per-file budgets and preserve existing rules; shorten only new wording unless the user approves a semantic change.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2026-12-28

**Prevention:** Before editing goat-plan, read the current budget contract and every assertion that reads the affected files. Preserve existing rules and contract-pinned phrases; compact new wording first. An approved cap change does not authorize removing guidance. Sync the four mirrors and rerun focused contracts. After a cap change, distinguish historical counts in ignored plans from live constraints before updating references.

**Symptoms:** A small approved addition to goat-plan's SKILL.md or reference files passes every phrase-pinning assertion and the mirror byte-identical check, then fails `keeps the redesigned goat-plan canonical surface within its tighter budget`.

**Why it happens:** Earlier redesign budgets capped both the skill body and the combined three-file surface, leaving only one word of headroom at 2099/2100 and 4499/4500 before 2026-08-15. Useful additions then competed with existing controls. Those special caps were replaced on 2026-09-14 with a body below 2500 words and each reference below 3000, without an aggregate cap. Since the 2026-09-30 consolidation, `test/contract/skill-hardening-contracts.test.ts` owns both checks (search: `functional skills stay within the 2500-word cap in canonical guidance`; `progressive reference packs stay within the 3000-word cap per file`), checking canonical skill/reference text; preflight retains installed-copy equality checks. `test/contract/skill-hardening.helpers.ts` (search: `countSkillBodyWords`) owns frontmatter exclusion. The earlier assertion names and numbers below describe historical incidents.

**Incident ledger:**
- **2026-08-15:** adding two template sections plus one SKILL.md sentence (97 words) tipped both caps to 2117/2100 and 4596/4500; the user approved raising them to 2150/4650.
- **Recurrence 2026-08-16:** renaming those sections and adding derivation rules overflowed the combined cap; the obvious trim was pinned by `keeps goat-plan handoff artifacts drift-aware without burdening small plans`, so the cap rose to 4700 (4671 used).
- **Recurrence 2026-08-18:** a 27-token rewrite of the Shared Conventions line failed the combined cap at 4717/4700 with 3 words of headroom; compacting to a 7-token line (`Modes R/1/3/4 also read`) resolved it.
- **Recurrence 2026-08-19:** the combined cap rose 4700 to 5450 for the ISSUE.md plain-language redesign (5373 used) and again to 5650 for the cut-words-never-facts rules (5564 used), both with user approval; the body cap stayed 2150 (2128 used).
- **Recurrence 2026-08-28:** a cap audit measured every configured limit but missed older plan-contract pins, so mid-proof failed its amendment and dependency-transition contracts at 2151/2150; restoring the pins and compacting only the new rule gave 2144/2150 and `# pass 51`, `# fail 0`: `test/contract/skill-hardening-plan-1.test.ts` (search: `keeps goat-plan amendments behind the milestone approval gate`).
- **Recurrence 2026-08-29:** a mode-order edit hit 2154/2150 and its first trim broke a pinned path-only phrase; the final row ended at 2145/2150 with 24/24: `test/contract/skill-hardening-plan-1.test.ts` (search: `makes explicit no-write signals outrank named-file mutation verbs`).

- **Recurrence 2026-09-14:** Forecast authoring removed existing writing guidance and shortened forecast rules to fit the old caps. The user requested restoration and alignment with other functional skills. The revision preserves every original line in the three canonical files and adds forecasting and task-specificity guidance. Evidence: `workflow/skills/goat-plan/references/issue-format.md` (search: `Use plain professional sentences`), `workflow/skills/goat-plan/references/milestone-examples.md` (search: `Count work before allocating minutes`), and the current per-file budget contract above.
- **Recurrence 2026-12-28:** rewording one handoff phrase met the cap and passed both planning suites, then failed a shared suite that pins it. Restoring `Plan-only stops` gave `# pass 113`, `# fail 0`: `test/contract/skill-hardening-shared-1.test.ts` (search: `carries explicit build intent through planning into ordinary ACT`).

---

## Footgun: Dense functional skills satisfy the ADR-023 word cap yet lose skill-quality token points

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Before promising a token-tier change, measure `content.length` of the exact SKILL.md, subtract the sections to move, add the pointer text left behind, and confirm `references/` stays at five files. Prefer moving content the skill loads only in a specific mode; a move into an always-loaded reference changes the metric without changing what the agent reads. When editing goat-review, re-measure before and after against the current scorer threshold; the historical headroom below is not a live budget.

**Symptoms:** A functional skill sits under the 2,500-word cap and passes every contract, yet the dashboard's deterministic skill-quality score shows Token / Load Cost 7/10 (`~5127 tokens` and `~5750 tokens`), and relocating whole sections recovers less than their size suggests.

**Why it happens:** The two budgets use different units. ADR-023 counts body words in `test/contract/skill-hardening.helpers.ts` (search: "countSkillBodyWords"); the rubric estimates tokens as `Math.ceil(content.length / 4)` over the raw SKILL.md including frontmatter and steps from 10/10 to 7/10 above 5,000 tokens in `src/cli/quality/skill-quality-metrics.ts` (search: `tokens > 5000`). At about 8 chars per word they agree, but the 2026-08-16 measurement found goat-security's pipe-delimited compound tokens ran about 10 chars per word: 2,072 body words was 20,604 chars and 5,151 tokens, while goat-review at 2,413 words was 19,972 chars and 4,993 tokens with 28 chars of headroom. Relocation pays pointer overhead and cannot add a sixth `references/` file without a separate 3-point deduction in `src/cli/quality/skill-quality-metrics.ts` (search: `subRefs > 5`).

**Evidence:** 2026-08-16: moving goat-security's Step 0 exception-validity tuple (1,328 chars) and Compliance Mode body (1,546 chars) into `references/project-policy-template.md` netted 2,395 chars after pointers, leaving 20,604 chars and the same 7/10, with no remaining literal duplication. The user chose to keep that 96% as a true density signal rather than move Full-only phases into `common-threats.md`, which loads on every run anyway.

## Footgun: The drift audit reads a `references/<file>.md` token in shared guidance as a path beside that file

**Status:** active | **Created:** 2026-09-11 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-12-18
**Decision changed:** Name another skill's reference by description in shared guidance and playbooks; never write a bare `references/<file>.md` token outside that skill's own root.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Before pointing at a skill reference from `workflow/skills/reference/*.md` or a playbook, run `node --import tsx src/cli/cli.ts audit . --check-drift --format json` and read the `drift.findings` array. The resource-reference check resolves every backticked `references/...` token relative to the file that contains it, so a pointer from the shared conventions to goat-plan's reference resolves under `workflow/skills/reference/references/` and fails as a missing canonical resource. Describe the target instead ("its milestone-examples reference → Status reason") or name the section alone.

**Symptoms:** The focused contract suites pass, `audit --check-drift` exits 1 with `drift.status: fail`, and the repository's own audit unit test in `test/unit/audit-command/main.test.ts` (search: `passes on this repo`) fails inside `npm test` with `'fail' !== 'pass'`.

**Why it happens:** `src/cli/audit/resource-references.ts` (search: `references missing canonical resource`) extracts reference tokens from shared guidance and requires each resolved path to exist in the canonical workflow package. A token that reads to an agent as "the goat-plan reference" is a relative path to the checker.

**Evidence:** 2026-09-11: the first shared-conventions pointer read `references/milestone-examples.md` → Status reason and produced `workflow/skills/reference/skill-conventions.md references missing canonical resource workflow/skills/reference/references/milestone-examples.md`; rewording to `its milestone-examples reference → Status reason` returned the audit to `drift: pass, findings: 0, checked: 250`. The accepted wording is pinned by `test/contract/skill-hardening-plan-2.test.ts` (search: `its milestone-examples reference`).

**Recurrence 2026-12-16:** Two new playbooks pointed at goat-security's references as `references/supply-chain-and-cicd.md`, `references/common-threats.md` and `references/identity-and-data.md`. The drift audit reported all three as missing canonical resources. Writing goat-security's `supply-chain-and-cicd.md` reference, with no folder, returned it to `drift: pass` with 0 findings.

**Recurrence 2026-12-18:** The Dependabot guide installed successfully, but two consumer audits failed in `test/integration/setup-quality-lifecycle.test.ts` (search: `assertCliSucceeded(audit, "aggregate audit")`, `assertCliSucceeded(auditResult, "consumer audit")`). The paths in `workflow/skills/playbooks/dependabot.md` (search: `Related References`) resolved under `playbooks/references/`. Name goat-security and each reference by filename, then check drift before the package tests.
