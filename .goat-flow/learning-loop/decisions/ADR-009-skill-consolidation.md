# ADR-009: Canonical skill set - membership criteria and rejected candidates

**Status:** Accepted
**Date:** 2026-04-06
**Updated:** 2027-01-02 - Retired skill folders stay by default, and `--clean-deprecated` removes them. 2027-01-01 - Clarified how `/goat` handles named skills and separate requests. The original keyword and single-skill limits are historical. 2026-12-24 - goat-clarity also rewords text the user asks for in a data file or table and preserves the rest of the file. See `workflow/skills/goat-clarity/references/target-scope-and-evidence.md` (search: `## Text in Data Files`). 2026-12-08 - On an explicit request for manual test scenarios, or to manually test a change, goat-qa writes two gitignored working files: a ranked scenario list to approve, then a results file for the approved rows. Before approval it runs only existing automated checks. It still never writes tests. See `workflow/skills/goat-qa/references/scenario-files.md` (search: `Before Approval`). 2026-12-05 - QA exercises must-test then should-test browser journeys and records each deferred journey as untested with its reason. Existing project checks remain required. See `workflow/skills/goat-qa/references/execution.md` (search: `exercise must-test journeys first`). 2026-11-28 - goat-qa may run a target project's existing checks in Standard mode, exercise affected pages in a browser, and verify a claimed fix by replaying its recorded failure. It still never writes tests, reviews code or certifies merges, and new failures go to goat-debug. 2026-10-11 - absorbed records are cited by filename slug because the same numbers also belong to other records in the history, and the adoption table no longer cites this record as its own evidence. Absorbed (all removed): ADR-002-replace-preflight-with-security-skill, ADR-016-dispatcher-is-canonical-skill, ADR-017-consolidate-skills-9-to-6, ADR-018-no-goat-verify-skill, ADR-019-rename-sbao-to-critique-and-test-to-qa, ADR-050-no-goat-audit-skill.

## Context

Early versions shipped 8-10 skills. Each consumed instruction budget when loaded and added maintenance. Consumer reviews said "9 skills is too many for initial setup", that goat-debug and goat-investigate shared 95% of Step 0, and that goat-simplify was a subset of goat-review no reviewer had ever invoked. Rubric, facts, and docs also disagreed about whether the dispatcher counted as a skill.

Every later membership question - a verifier, an auditor, a clarity skill, a rename - resolved against the same test, so the test and its rulings live in one file.

## Decision

A skill must have at least one of a distinct artefact, a hard workflow gate, a special failure mode, or a repeatable structured output to earn a `SKILL.md`; otherwise prefer modes inside an existing skill.

The dispatcher counts as a canonical skill because it owns the routing decision. It can misread intent, override a named skill or lose a follow-up. The original keyword-first routing, one-question limit and “never load two skills” rule are historical.

Today `/goat` honours named skills, interprets the conversation and routes separate requests in order. It can ask up to two questions before stating an assumption. A skill keeps the work it owns, including a request to apply its own critique. See `workflow/skills/goat/SKILL.md` (search: `EXPLICIT PASS-THROUGH`).

Current canonical set, 8 total: `/goat`, `/goat-debug`, `/goat-plan`, `/goat-review`, `/goat-critique`, `/goat-security`, `/goat-qa`, `/goat-clarity`. There is no implementation skill (ADR-005).

**goat-clarity** qualifies through a distinct Clarity Remediation Receipt, a frozen Target Scope Snapshot with a Scope v2 gate, selector-specific refusal states, and repeatable bounded output. It remediates comments, documentation, text the user asks to reword in a data file, local and private names, contained private placement, and an enumerated set of public or exported identifier spelling changes. That spelling exception needs a second explicit approval after the skill discloses the exact write set and per-identifier compatibility impact; the initial request is not enough, one approval covers only the disclosed set, added identifiers need another gate, and the skill requires explicit user acceptance for each compatibility break. Broader public refactoring, migration, and behavioural change stay ordinary implementation or `/goat-plan`.

### Rulings

| Candidate | Ruling | Failed criterion | Date |
| --- | --- | --- | --- |
| `goat-investigate` | Merged into `goat-debug` as Investigate and Onboard modes | Routing difference only | 2026-04-06 |
| `goat-simplify` | Merged into `goat-review` as Simplify mode | Subset of review, never invoked | 2026-04-06 |
| `goat-refactor` | Merged into `goat-plan` as Refactor planning mode | Routing difference only | 2026-04-06 |
| `goat-preflight` | Replaced by `goat-security` (threat model, OWASP scan, framework-aware verification, rank by exploitability); `scripts/preflight-checks.sh` stays as the enforcement mechanism | No distinct artefact; six reviews rated it weakest, average 72/100 | 2026-03-22 |
| `goat-verify` | Not built; a shared Proof Gate was added to the preamble instead | No special failure mode and no clean trigger space; five analyses converged | 2026-04-18 |
| `goat-audit` | Not built | No distinct artefact; the `quality` prompt and `/goat-review` full depth already own "audit X" | 2026-08-07 |

`goat-security` also gained Compliance and Dependency-audit modes in the 9-to-6 pass. When a skill leaves the expected list, install keeps its folder in consumer projects by default. Only `--clean-deprecated` removes the retired folders that the manifest names (`src/cli/installer/apply.ts`, search: `manifest.skills.stale_names`).

Rejecting `goat-verify` carried four obligations, all shipped: a `## Proof Gate` section in `workflow/skills/reference/skill-preamble.md` and its installed copy (Identify, Run fresh, Read, Verify, Cite), asserted by `test/integration/preamble-sync.test.ts`; routing hygiene so the dispatcher says "verification planning" and `goat-qa` declares `**NEVER:** Write or edit tests or application code, generate test code, review code, or certify merges` (narrowed on 2026-11-28 from a rule that also forbade running tests and verifying fixes); a one-line Proof Gate reference at each skill's handoff or gate; and targeted imports into `goat-debug` (boundary instrumentation in D1, the Causation / Necessity / Sufficiency gate and 5-Whys in D2, the 3-fix abort rule and rerun-original-repro requirement in D4). Per-skill gates stay heterogeneous by design; a generic numeric confidence gate was rejected because a score is itself a hedge.

### Adoption rulings

| Decision and reason | Evidence | Reconsider when |
| --- | --- | --- |
| **GROW diagnostic package and fixed question order:** Do not add a GROW skill or require its fixed intake order. Keep the prior-attempt-and-outcome question in goat-debug; choose the next question at a real decision fork. This adds no distinct artifact, gate, or failure mode beyond the existing debug workflow. | `workflow/skills/goat-debug/SKILL.md` (search: `what was already tried with its outcome`); `.goat-flow/skill-docs/skill-conventions.md` (search: `one decision-bearing question at a time`) | A source-grounded skill trial shows a distinct GROW artifact or failure mode, or repeated intake failures trace to adaptive question choice; a human then reviews skill membership or ordering. |
| **cc-thinking-skills catalog:** Do not import the `thinking-*` catalog as canonical skills. Keep positive/negative/ambiguous routing cases in the current corpus and cost-aware admission in existing conventions; catalog membership alone does not meet ADR-009's skill criteria, while each new skill adds routing and maintenance work. | `test/fixtures/dispatcher-routing/cases.jsonl` (search: `"type":"ambiguous"`); `.goat-flow/skill-docs/skill-conventions.md` (search: `rough admission control`) | A named candidate demonstrates a distinct artifact, gate, failure mode, or structured output in reproducible model/provider trials, and a human approves its membership. |

### Renames

| Old | New | Why the old name failed |
| --- | --- | --- |
| `goat-sbao` | `goat-critique` | An acronym with no scaffolding at the slash layer while every other surface taught "critique" |
| `goat-test` | `goat-qa` | Collided with the developer meaning; when renamed, the skill neither wrote nor ran tests |

The CLI rename of `critique` to `quality` (commit `054bde2`) freed the name. `/goat-critique` and `/goat-review` are distinguished by scope, artifact, and orchestration depth, not by the slash token.

## Consequences

- Skill-count debates resolve through the justification test, not preference.
- Adding a canonical skill costs a manifest entry, three installed mirrors, release and CI lists, the functional-budget contract, dashboard routing, setup docs, audit-drift coverage, and installed-copy parity. Runtime names stay manifest-derived. That cost is why the bar is a distinct artefact, gate, failure mode, or structured output.
