---
goat-flow-reference-version: "1.21.0"
---
# Skill Deployment

**Select and run proof proportionate to the change before deploying.**

Companion files in this pack:
- `tdd-iteration.md` - core TDD methodology (load first when authoring any skill)
- `adversarial-framing.md` - review-class specific patterns

Load this file when finalising any skill before merge.

## Evidence classification

Use these labels when summarising existing TDD logs:

| Label | Meaning | Completion claim allowed |
|-------|---------|--------------------------|
| `no evidence` | No relevant TDD log found | No pressure-test claim |
| `RED no-repro` | RED scenarios did not reproduce the target failure class | Scenario tested; no reproduced failure |
| `stay-GREEN smoke` | One loaded-skill pass or regression check | Smoke evidence only |
| `partial hardening` | RED/GREEN happened, but fewer than 3 qualifying passes | Hardened against captured failures only |
| `three-pass pressure evidence` | 3 consecutive pre-registered pressure scenarios pass with no new rationalisations | Qualified evidence for the named failure class and provider/model/config only |

Three-pass pressure evidence is scoped to the named failure class and provider/model/config recorded in the trials. If current logs do not meet that threshold, say so directly. Do not backfill missing evidence by creating summary records; rerun the pre-registered pressure tests instead.

## Verification claim evidence

Use this table when a skill or agent needs to substantiate a generic verification
claim. The Excuse / Reality table in `skill-preamble.md` covers how the wrong
claim slips out; this table covers what proof each claim requires.

| Claim | Requires | Not Sufficient |
|---|---|---|
| Tests pass | Test output: 0 failures/errored plus suite summary from this session | Previous run, "should pass", partial run |
| Linter / typecheck clean | Tool exit 0 and full output read in this session | Linter passing implies typecheck |
| Build succeeds | Build command exit 0 and artifact written | Logs look good, last green CI |
| Bug fixed | Original failing reproduction rerun and observed passing | Code changed, "probably fixed" |
| Regression test works | Same test fails on the verified pre-fix state and passes with the fix | Test passes once after the fix |
| Sub-agent finished | VCS diff shows expected changes, re-read by you | Agent self-report |
| Requirements met | Line-by-line checklist against plan or milestone | Tests passing alone |

## Consumer and API Skill Patterns

For consumer-project domain skills, keep the root `SKILL.md` compact: trigger,
Step 0, local constraints, and links to scoped subdomain references. Each
subdomain section should name production-safe evidence commands and rollback or
post-deploy checks when destructive work is possible.

For API-backed skills, prefer the official SDK, name the auth env var, require
source/citation fields where returned data will be reused, pin the API version
the skill was authored against, and surface cost or rate-limit budgets before
fan-out. goat-flow core treats these as authoring guardrails, not generic
deterministic scorer rules.

## Skill deployment checklist

For a new skill or a material behavioural change to an existing skill, this checklist is a release gate before merging. Behaviour-neutral typo, link, citation, and formatting corrections use a focused contract proving behaviour stayed unchanged. For already-shipped skills where a later audit finds missing TDD evidence, record the gap as hardening debt and do not claim three-pass pressure evidence until fresh logs satisfy the checklist. Track each applicable item as a todo in your agent's planning tool - don't work from memory.

**RED phase - write failing test:**
- [ ] Select the fixture for the skill type in `tdd-iteration.md`. Include an already-correct control. Combine at least three distinct pressures for discipline-enforcing skills only.
- [ ] Run scenarios WITHOUT skill - document baseline behaviour verbatim
- [ ] Identify patterns in rationalisations / failures
- [ ] Verify RED with the pre-registered independent trial count; retain mixed results as evidence

**GREEN phase - write minimal skill:**
- [ ] Name describes what you DO or the core insight
- [ ] Frontmatter has `goat-flow-skill-version: CURRENT_VERSION` and trigger-only `description`. Replace `CURRENT_VERSION` with the current quoted release value.
- [ ] `description` is CSO-optimised (Context Search Optimization): "Use when [trigger]", not a workflow summary
- [ ] Keywords throughout for search (error messages, symptoms, tool names)
- [ ] `When to Use` states the core principle in 1–2 sentences
- [ ] Addresses specific baseline failures identified in RED
- [ ] One excellent example - not multi-language dilution
- [ ] Run scenarios WITH the skill. Check the expected result and confirm the control stays unchanged.

**REFACTOR phase - check variations and preserve correct behaviour**
- [ ] Recheck the failure, a variation and the control after each material change.
- [ ] For discipline-enforcing skills, record new rationalisations, add counters beside the relevant rules and list red flags. Require three-pass pressure evidence (3 consecutive pre-registered passes, no new rationalisations).
- [ ] For technique, pattern or reference skills, verify the applicable success criteria in `tdd-iteration.md` without adding pressure.

**Quality checks:**
- [ ] Small flowchart only if decision non-obvious
- [ ] Quick-reference table for scanning
- [ ] Boundary names what routes elsewhere: a `NOT this skill` line or a complete `Boundary Commands` triplet
- [ ] No narrative storytelling ("in session 2025-10-03 we found...")
- [ ] Supporting files only for executable tools or heavy reference (100+ lines)
- [ ] Token budget met per the four-tier model: dispatcher ≤600 words, functional skill <2500 words, always-loaded shared content <1500 words per file, progressive reference pack <3000 words per file. Skills or packs that exceed their tier must either shed content or split into a sub-pack.

**Deployment:**
- [ ] Follow `tdd-iteration.md` under Iteration log. Preserve any RED receipt already used for `skill new`. For later results, redact the in-memory log to a fresh session path and reference the original receipt.
- [ ] When a failure or correction warrants a lesson or footgun, summarise the outcome there. Keep private log paths out of committed entries and SKILL.md.
- [ ] Cross-link into sibling SKILL.md files if relevant
- [ ] Propose a commit message naming the verified behaviour change. The user commits.

## STOP: before moving to the next skill

After writing a new skill or materially changing skill behaviour, STOP and complete the applicable deployment checklist.

Do NOT:
- Create multiple new or materially changed skills in a batch without testing each
- Move to the next material behaviour change before the current one is verified
- Treat behaviour-neutral maintenance as exempt from focused contract proof

Deploying untested skills = deploying untested code. It's a violation of quality standards.

## Cross-references

| Where | What |
|-------|------|
| `.goat-flow/skill-docs/skill-preamble.md` | Proof Gate, evidence standard, ceremony level - the loaded-every-invocation layer |
| `.goat-flow/skill-docs/skill-conventions.md` | Task tracking, recovery protocols, orchestration admission |
| `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` | Core TDD methodology and rationalisation table definition |
| `.goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md` | Review-class skill patterns |
| `.goat-flow/learning-loop/decisions/` | Architecture decisions and rationale |
| `.goat-flow/logs/sessions/*-<skill>-tdd.md` | RED receipts for skill scaffolds |
