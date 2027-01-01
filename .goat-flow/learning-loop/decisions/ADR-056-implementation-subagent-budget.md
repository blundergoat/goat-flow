# ADR-056: Separate scout and implementation sub-agent budgets

**Status:** Accepted
**Date:** 2026-08-23
**Updated:** 2026-10-11 - test coverage is stated per surface; only the skill-conventions wording is pinned.
**Updated:** 2026-12-23 - skill trial runs have their own budget.
**Updated:** 2027-01-01 - the saved QA scenario check uses the project task allowance.

## Context

Every instruction and convention surface stated one five-call sub-agent budget, so a read-only lookup and an authorized edit-and-verify task had the same ceiling. That ceiling is too small for the repository's implementation loop: related source reading, a scoped edit, focused verification, a bounded clarity pass, typecheck, and the relevant suite can each need separate tool invocations. `AGENTS.md` defines the loop (search: `## Execution Loop: READ → SCOPE → ACT → VERIFY`) and its clarity obligation (search: `once before exit on the explicit folder/file paths`).

ADR-005 keeps implementation in ordinary ACT, so delegating one authorized ACT task creates no implementation skill. ADR-042 exempts native sub-agents from the cross-harness boundary, where "unrestricted" means no extra approval gate, not unbounded work. Goat-critique's five-call critique ceiling and three-call cross-examination ceiling are specialist scout contracts that stay fixed.

A skill trial run fits neither tier. It may not edit the repository, but it often has to complete a whole task in a disposable project. One earlier set of twelve trials lost seven runs to the five-call scout limit: six went over it, and one stayed within it but could not run a required test.

## Decision

Sub-agents have three budgets: scouts keep five tool calls, implementation sub-agents get `min(20, 5 + task estimate in minutes)`, and skill trial runs get up to 20 when they must complete a task in a project or five when they only decide from supplied text.

| Tier | Budget |
| --- | --- |
| Scout: read-only lookup, review, critique, or evidence gathering | 5 tool calls, unchanged |
| Implementation sub-agent: a delegated objective explicitly authorized to edit within one task's named scope | `min(20, 5 + task estimate in minutes)` tool calls |
| Skill trial run that must complete a task in a project | Up to 20 tool calls, or the call count of a measured walk-through plus a quarter |
| Skill trial run that only decides from supplied text | 5 tool calls |

The five-call base covers discovery and reporting; estimated minutes add implementation room. The cap is a ceiling, not a spending target or a duration model.

- **Tool call:** one tool invocation by the child agent. The final structured return and host-to-child messages do not count.
- **Task estimate:** the positive minutes in the task's `(est: <minutes> min <category>)` entry.
- **Unavailable count:** when a runtime cannot expose child tool-call counts, the host passes the cap in the objective and records usage as unavailable; it must not claim measured compliance.

Ownership is unchanged: a delegated return is product evidence, while the host runs the milestone's Commands-table proof and owns checkbox completion.

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| One five-call budget for every sub-agent | Ordinary implementation stays undispatchable, and the universal line hides the scout/implementer difference | Rejected |
| Host-declared caps with no numeric default | Plan artifacts cannot derive a budget, hosts can silently choose permissive caps, and dispatchability is not self-describing | Rejected |
| Two tiers with a 20-call ceiling | Work above the ceiling must be split or stay host-owned; a task with no estimate gets one first | Accepted by the user on 2026-08-23 |

## Consequences

- The cap derives from notation goat-plan already requires. The formula is a policy limit, not a calibrated calls-per-minute ratio, and measured data can change the base or ceiling without reopening the decision to separate the budgets.
- Rolled out 2026-08-29 as single-line replacements in `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, `.goat-flow/skill-docs/skill-conventions.md`, `workflow/skills/reference/skill-conventions.md`, and `workflow/setup/reference/execution-loop.md`. Only the skill-conventions wording is pinned, by `test/contract/skill-hardening-skills-2.test.ts` (search: `Scouts get 5 tool calls; implementation gets 5 plus`). The three instruction files share their sentence under the ADR-020 `Hard Rules` parity check, and `execution-loop.md` states the rule in its own words; no test pins either wording to this record.
- The trial budget was set on 2026-12-08 and later trials used it. Since 2026-12-11 a trial may exceed 20 calls when someone has walked through its task and counted the calls it needs. The extra quarter leaves room for a different route. The trial guide describes the allowance in `workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md` (search: `State the run's tool-call allowance`). See `test/contract/skill-quality-testing-doctrine.test.ts` (search: `tool-call allowance in the prompt`).
- In Codex, `qa-scenario-estimates` allows up to 20 tool calls to inspect the project and save the plan. Other saved checks keep five. See `evals/run.mjs` (search: `const callLimit`) and `test/unit/evals-cases.test.ts` (search: `the scenario trial has room`).
- ADR-042 points at this tier for native sub-agents; goat-critique's specialist ceilings and every installed goat-critique mirror stay byte-identical.
