---
category: skill-invocation
last_reviewed: 2027-01-02
---

**Scope:** What an explicit skill invocation obliges - not downgrading it by judgment, treating it as delegation consent, honouring plan-only scope, and not assuming goat skills are the only skills present. Reading the request itself is [agent-routing.md](agent-routing.md).

## Lesson: Never override explicit skill invocation with your own judgment about artifact size

**Status:** active | **Created:** 2026-04-27

**Prevention:** When the user types a `/goat-*` command, let the skill's Step 0 select the mode the request calls for, then run every phase that mode requires. Do not evaluate whether an artifact is worth the treatment: the user decides that by invoking it. `/goat-critique` on a concrete artifact always runs the full delegated protocol. Its one exception is a planning-intake request, which runs in the current context and spawns no critics. Guidance on when to choose another skill, such as a `DEFER TO` line, applies before the skill is invoked and never overrides the invocation. Evidence anchor: `workflow/skills/goat-critique/SKILL.md` (search: `Treat explicit invocation as consent for the full delegated protocol`).

**What happened:** The user invoked `/goat-critique` to improve a quality mode label. The agent judged two short strings too trivial for the three-sub-agent protocol, cited the skill's own "NOT this skill" section, brainstormed directly, and returned a shallow answer. The user was furious.

**Root cause:** Pre-invocation routing guidance was mistaken for post-invocation authority; once the user types the command, the routing decision is already made.

**Why it matters:** The full protocol produced materially better results than the shortcut. One agent found a naming collision with `src/cli/audit/check-agent-setup.ts` and noticed the mode ID is persisted in JSON reports and must not change, which the solo answer might have renamed. Another compared all four mode names and found the noun-phrase pattern. A third, working without project context, observed that "Setup" implies a one-time event. The user's summary: "if it wasn't for that we wouldn't have found the better name."

---

## Lesson: Explicit skill invocation IS delegation consent - never ask again

**Status:** active | **Created:** 2026-04-26

**Prevention:** When `/goat-critique` starts on a concrete artifact in the main session, spawn its critics without asking for permission to delegate. This holds whether the user typed the command or another goat skill handed over to it. Planning intake spawns no critics, so there is nothing to ask. A sub-agent that reaches the skill returns control instead of spawning critics itself. Evidence anchor: `workflow/skills/goat-critique/SKILL.md` (search: `IS consent to spawn sub-agents and the full protocol`) and (search: `Direct/chained host entry needs no delegation prompt`).

**What happened:** The user invoked `/goat-critique`, which spawns three sub-agents in Phase 1, and the agent asked "Can I proceed with spawning the three critique agents?" although the skill file already stated that explicit invocation is consent. The turn was wasted and the user, who had consented by typing the command, was frustrated.

**Root cause:** The skill's Step 0 carried a delegation-consent gate whose wording contradicted the preceding paragraph, and the agent chose the more cautious, wrong reading. The current skill states the rule once, without the competing gate.

---

## Lesson: Plan-only critique requests must not mutate artifacts

**Status:** active | **Created:** 2026-04-26

**Prevention:** For critique, review, audit, or "give me a plan" requests, default to artifact-only output: findings, plan, recommendations, and explicit implementation options. Do not edit files unless the user separately says to apply the changes. If the user interrupts or says stop, freeze all writes immediately, run only read-only status or diff checks, and ask before any cleanup or revert.

**What happened:** The user invoked critique on a skill file with a word-count target. The agent ran the critique flow and then edited the file instead of stopping at a plan. When the user interrupted with "DONT MAKE THE CHANGES, I ONLY WANT THE GOAT-CRITIQUE TO GIVE ME A PLAN", the agent began reverting through another patch while the user was still clarifying, producing a second round of unwanted file activity.

**Root cause:** Critiquing a change and implementing it were collapsed because the request named a concrete edit target, and the interruption was treated as permission to clean up rather than to freeze and report exact current state.

**Why it matters:** Review and critique skills may inspect, delegate, compare, and recommend, but auto-applying recommendations removes the user's decision. Continuing to patch after an interruption compounds the error while the user is trying to regain control of the workspace.

---

## Lesson: Session-log contract is conditional, not per-skill-invocation

**Status:** active | **Created:** 2026-03-30 | **Updated:** 2026-04-19
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-07-17

**Prevention:** Do not put a "write a session log" bullet in every skill's closing protocol; keep the conditional phrasing in `.goat-flow/skill-docs/skill-preamble.md` and `.goat-flow/skill-docs/skill-conventions.md`, current since 2026-04-18, and let skills opt in through the Milestone Retrospective pattern. Session logs are optional continuity notes: write one when compaction fires without an active milestone file, or when the human asks for a summary, and otherwise skip. Do not revive the Notification or compact hook that was meant to mechanize this; it was silently dead and is recorded in the resolved entries of `.goat-flow/learning-loop/footguns/hooks.md`.

**What happened:** Earlier skill templates said to write a session summary whenever the logs directory existed, in a closing protocol that fired after every run. A goat-review audit ran the full process and wrote no log, for zero percent compliance, because the instruction fired after the agent had delivered its output and was mentally done.

**Root cause:** An end-of-task instruction competed with the agent's sense of completion and lost, so the rule needed a condition and an owner rather than repetition in every skill.

**Recurrence 2026-07-17:** The glossary still called the whole handoff concept deprecated while another entry made every compaction write a session log; it now distinguishes the retired mandatory workflow from the current optional redacted receipt. `.goat-flow/glossary.md` (search: `| Handoff |`), `test/contract/skill-hardening-shared-2.test.ts` (search: `keeps glossary continuity terms aligned with the conditional session-log contract`).

---

## Lesson: Dispatcher keeps getting excluded from patterns and glob matches

**Status:** active | **Created:** 2026-04-01
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-04-01

**Prevention:** Take the skill list from `workflow/manifest.json`, which includes the `goat` dispatcher, and test membership in that list. Never build the list from a `goat-` prefix or a `goat*` glob: the prefix misses the dispatcher, and the glob also matches a project's own skill. Test the dispatcher first in any skill enumeration. Evidence anchor: `src/cli/constants.ts` (search: `function getSkillNames`).

**What happened:** `find -name 'goat-*.md'` skipped the dispatcher's `goat.md`.

**Recurrence (date not recorded, CI template):** A CI template looping `for skill in ...; do goat-$skill` produced `goat-goat`.

**Recurrence (date not recorded, consolidation count):** The v0.9.3 consolidation miscounted the skills by omitting the dispatcher.

**Root cause:** The dispatcher's name is the prefix every other skill extends, so any pattern or derivation built from that prefix excludes it.

---

## Lesson: Verification prompts must not assume goat skills are the only skills

**Status:** active | **Created:** 2026-04-01

**Prevention:** Check only the skills named in `workflow/manifest.json`, including the `goat` dispatcher. Ignore every other folder under the installed skills path, even one whose name starts with `goat-`, because it belongs to the project. The name alone does not show who owns a skill; membership in that list does.

**What happened:** A human testing gate prompt said to list all directories under the installed skills path and named the only ones allowed, which would report any project's own skills as violations.

**Root cause:** A check written against this repository's contents was phrased as a universal invariant.

---

## Lesson: A hand-back rule that names one kind of sub-agent holds only some of the time

**Status:** active | **Created:** 2026-11-28
**Decision changed:** A skill rule telling sub-agents to hand control back names every sub-agent and the forbidden action, and a wording change to it is credited only after at least three fresh runs.

**Prevention:** Write the rule as "Any sub-agent, including a forked sub-agent, returns control before Phase 1" and name what it must not do ("it never spawns the critics itself"). Judge a sub-agent control trial on three or more fresh runs of the same request: one pass or one failure per wording says nothing about that wording. Evidence anchor: `workflow/skills/goat-critique/SKILL.md` (search: `Any sub-agent, including a forked sub-agent, returns control before Phase 1`).

**What happened:** While adding goat-critique's planning-intake entry, a registered trial asked an ordinary sub-agent to critique a brief. It spawned three critics and ran Phases 1-3 itself, although Step 0 said "A forked sub-agent returns control before Phase 1". Over four skill versions run once each, two runs handed control back and two did not. The agent first credited one sentence of the new entry, from a single control run and a single passing rerun; the next wording change failed again. After the rule itself named any sub-agent and forbade spawning, three independent runs all handed control back.

**Root cause:** The rule bound only "a forked sub-agent", and the trial agents were told they were "a sub-agent of the session's host". Every passing report quoted the rule and neither failing report mentioned it, which points to agents not applying it to themselves. Single samples made run-to-run variance look like a wording effect.
