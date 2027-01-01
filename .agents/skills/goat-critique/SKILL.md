---
name: goat-critique
description: "Use when a decision or analysis needs multi-lens critique to surface blind spots before shipping, or when you want to be interviewed about open choices before a plan is written."
goat-flow-skill-version: "1.22.0"
---
# /goat-critique

## Shared Conventions

Read `.goat-flow/skill-docs/skill-preamble.md` and `.goat-flow/skill-docs/skill-conventions.md`.

## When to Use

Use for critique of a plan, security assessment, debug hypotheses, review, test strategy, architecture, or refactor.

## Planning Intake

A request to be interviewed for a plan, or to check an existing plan for stale facts, selects planning intake instead of critique. When the request also asks for problems, bad ideas or improvements, run the critique with a Fact Check. Intake runs in the current context, spawns no critics, gives no critique verdict and hands answers to goat-plan; read `references/interactive-intake.md` and follow it. If the request could mean critiquing an artifact or planning from it, ask one short question before assuming plan-writing authority. A concrete artifact with no planning request goes to Step 0 for full delegated critique.

## Boundary Commands

- **NEVER:** Replace delegation with inline role-play, skip phases, or auto-apply recommendations.
- **ALWAYS:** Treat explicit invocation as consent for the full delegated protocol on a concrete artifact, except planning intake. Ask every question as clickable multiple choice through the app's own question tool, loading it first if needed. Without one, ask in chat.
- **DEFER TO:** Before choosing this skill, create missing artifacts, answer simple questions, or use `/goat-review` for trivial work. An explicit `/goat-critique` invocation runs the full protocol, with the planning intake exception above.

| Excuse | Reality |
|--------|---------|
| "The artifact is trivial - a quick critique would cover it" | There is no quick mode: one context under three lens labels is not independent critique. |
| "All three agents agree so it must be right" | Consensus without orchestrator verification is unverified. Verify claims; do not count votes. |
| "Inline role-play is faster than spawning agents" | Inline lenses correlate; isolated contexts create independent findings. |
| "Closing checks happen after the main answer - skip them" | Phase 5.5 and outcome capture exist because agents skip closing work. |

**Direct invocation is binding.** Raise scope concerns after synthesis.

**Report-only by default.** `$goat-critique make X shorter` critiques; `then fix it` permits only **Small Fixes** in `references/interactive-intake.md` before the gate.

## Step 0 - Confirm the Target

goat-critique runs only full delegated mode: Phases 1-5, 5.5 meta-audit, 5.6 outcome capture, three critique sub-agents, one meta-agent.

**Intake checklist:**
- Require a concrete artifact, not a vague idea; ask only if unclear.
- Select the closest Critique Rubric, or Generic; tell the user which.
- Run preamble retrieval for artifact/risk terms; record misses without broad-loading buckets.
- **Host ownership:** The host/root context owns Phases 1-5.6. Any sub-agent, including a forked sub-agent, returns control before Phase 1 and does not apply the shared sub-agent gate conversion; it never spawns the critics itself. The host spawns agents, presents gates, and resumes Phase 5.6 after the response. Direct/chained host entry needs no delegation prompt or intake confirmation.
- **Resume:** For saved work, apply **Saved records and recovery** in `references/rubric-examples.md` before generating critics.
- **Differential mode detection:** For matching artifact identity within 30 days, apply **Differential baselines** in `references/rubric-examples.md`: give prior findings and available diff to A/B; C stays cold. Phase 5 links the baseline record and reports deltas.
- **Read context map:** Read only the selected rubric's `###` map under Rubric Context Maps in `references/rubric-examples.md`. Merge the selected rubric map into the fixed A/B/C split; never replace baseline context. Other reference sections load at the phase that names them.

## Phase 1 - Get Three Reviews

Spawn all three sub-agents in parallel using the host's real delegation mechanism.

Before spawning C, build its payload and initialize state using **Fresh-eyes boundary and recovery** in `references/sub-agent-directives.md`.

### The Core Trio Lens

Agents A and B each use the combined SKEPTIC/ANALYST/STRATEGIST lens; never split its perspectives across agents:

- **SKEPTIC** - "What could go wrong? What assumptions are unproven? What's the worst-case scenario?"
- **ANALYST** - "What does the evidence actually say? What's the cost/benefit? What do the numbers and code paths tell us?"
- **STRATEGIST** - "What's the fastest path to shipping? What can we defer? What's the highest-leverage change?"

C has no lens quota; use `N/A - fresh-eyes scope` when a lens adds nothing.

**Context split:**

| Agent | Reads | Does NOT read |
|---|---|---|
| A (Risk) | artifact + architecture.md + targeted INDEX-first footgun/lesson hits + rubric | git history, config.yaml |
| B (Alternatives) | artifact + architecture.md + `git log --oneline -20` + config.yaml + rubric | footguns, lessons |
| C (Fresh Eyes) | supplied artifact + selected rubric payload ONLY | other project evidence; disclose harness context |

### Sub-Agent Definitions

Full directives: `references/sub-agent-directives.md`.

- **A (Risk):** Risks, 2nd-order impacts, fastest safe path; cite downstream files by name.
- **B (Alternatives):** At least one alternative, ranked by implementation friction.
- **C (Fresh Eyes):** Assumptions/readability within the reference's ISOLATION RULE.

Each sub-agent normally returns the reference's Result envelope and Per-finding output spec, including Proof class.

**Lens coverage:** A/B analyse every lens; C probes assumptions/readability. See Lens-finding floor.

## Phase 2 - Check the Findings

Execute in this order:

**1. Context leak scan.** Apply **Fresh-eyes boundary and recovery** first: scan C through stdin, trace matches to its permitted payload, and inspect available activity. Textual absence never proves isolation; discard leaks and use the shared replacement allowance.

**1b. Completeness gate.** Verify every applicable Result-envelope field (`Evidence reviewed:` through `Residual uncertainty:`, strength, coverage ledger and B's ranked alternative). A/B each get one completeness replacement; C uses the same run-wide allowance as leaks. Unresolved omissions produce `sub-agent completeness limited`; honest unassessed rows are complete.

**2. Classify each finding,** first match wins: **Split** (any two agents ≥2 severity levels apart, or explicit reject vs blocking), **Consensus** (≥2 agents within ±1), **Unique** (one agent only). Silence is not a dismiss; treat as Unique.

**3. Verify sub-agent dimension coverage.** Verify each Coverage-ledger scope against its named evidence for clean and non-clean returns. Demote unsubstantiated claims before the union in step 4.

**4. Union the coverage ledgers.** Merge the agents' rows into one host ledger per selected dimension - `finding`, `checked-clean` or `unassessed` - using **How the host unions these rows** in `references/sub-agent-directives.md`; refresh affected rows whenever findings change. Unassessed coverage never generates a HIGH or MEDIUM artifact finding.

**5. Spot-check OBSERVED claims.** For each finding marked OBSERVED, re-read the cited file + semantic anchor or proof artifact. Settle every failed or unsupported claim here using **Evidence routing** in `references/sub-agent-directives.md`, then reclassify (step 2) from surviving sources. If the request asks about facts, run **Fact Check** there first.

**6. Label control group deltas.** For fresh-eyes-only findings, orchestrator assigns: **CONTEXT DRIFT** (wrong due to missing context), **READABILITY GAP** (valid for any reader), or **CONTEXT-LIMITED** (may be valid, cannot fully evaluate).

## Phase 3 - Settle Disagreements

**Early exit:** If Phase 2 leaves no split and no unique or unsupported HIGH/CRITICAL finding, note `No findings require cross-examination` and go to Phase 4; other findings survive the exit.

Otherwise follow **Cross-examination** in `references/sub-agent-directives.md`. Give examiners the source and the claims without reviewer labels, batch by severity within the Constraints budget, and decide each claim separately.

Mark each RESOLVED (with winner), RETRACTED (false positive confirmed) or `STILL DISPUTED`. Examiner failure, timeout or missing evidence leaves the item `STILL DISPUTED` for Phase 4. Only surviving evidenced defects set the gate.

## Phase 4 - List the Open Choices

If the request forbids questions or edits, follow **Requests that forbid questions or edits** in `references/rubric-examples.md` here and in Phase 5.

Open choices are disputes, trade-offs and intentional context drift. Do not ask yet; state what the report assumes for each, following **Questions During a Critique** in `references/interactive-intake.md`.

**Save:** Keep the Phase 1-3 draft in memory; save a fresh `pre-clarification` record through **Saved records and recovery** in `references/rubric-examples.md`. Do this after Phase 3 early exit too; continue if saving fails.

## Phase 5 - Write the Report

Before drafting, apply Final-finding schema, Report sections and Audit payload identity from `references/rubric-examples.md`. Lead with a **Verdict** block:
- **Gate: BLOCK | CONCERNS | CLEAN** - any surviving CRITICAL → BLOCK; otherwise any HIGH or other Must fix item → CONCERNS; else CLEAN. CLEAN coexists with lower-severity findings and with limited coverage; show coverage status beside it.
- Assessment: STRONG / ADEQUATE / WEAK / FLAWED, using the overall-assessment bands in `references/sub-agent-directives.md` and synthesising sub-agent assessments with cross-examination outcomes
- Risk level: the highest surviving evidenced artifact severity, floored at LOW and labelled `no evidenced defect` when none survives - a floor, not a clearance
- Top 1-3 blockers, if any: one line each with finding ID
- If differential mode: append the **Differential baselines** delta block, including unassessed/unmapped prior findings.

**Recommended Changes:** `Must fix` holds every CRITICAL and HIGH, plus any MEDIUM that would break a promised result or waste the work; the rest are `Optional`. Each item gives finding ID, one-line reason and smallest change.

**Explain once:** Open each finding with two or three plain sentences: what is wrong and where, why it matters, how it was checked. Validated Findings holds each surviving finding once, grouped consensus, resolved splits, verified unique, with its Final-finding schema fields. Other sections cite the finding ID and add only what they own.

**Open questions:** Items with INFERRED-only evidence, inconclusive single-agent findings, or unvalidated assumptions go here - not as recommendations. Each open question states: confidence, evidence needed to resolve, revisit trigger.

**Blind spot check:** List unaddressed artifact sections, unmapped rubric aspects, and unread referenced files as "What Wasn't Critiqued." Name actual limits, or a supported `none identified` statement within a declared scope; never invent one.

**Write the reply:** Follow **Final Reply** in `references/interactive-intake.md`, put it first in the draft and apply **Check the Wording**.

**Phase 5.5 - Check the Report (meta-audit).** Give the 2-call meta-agent a self-contained packet: frozen draft with `report_revision`, selected dimensions, and the reference pack's complete Meta-audit rubric (including Packet vocabulary), Final-finding schema, and Audit payload identity. It grades only that packet. Each of its nine checks passes or fails. `## Auto-Detected Issues` names failures; when all nine pass, write exactly `No failed meta-audit checks.` Never invent issues. Put `Report checks passed: N of 9` beside it; corrections edit the report only.

**Persist final:** Unless edits are forbidden, make requested **Small Fixes**, then save the audited report as a fresh `finalized` record through **Saved records and recovery**.

**BLOCKING GATE:** Send the reply, then ask every open choice and the **Final question** per **Questions During a Critique** in `references/interactive-intake.md`, which says when to ask nothing. "Options: (A) apply, (B) dig deeper, (C) re-run, (D) close. Default: D." Picking (A) is the explicit apply instruction Constraints require, authorizing only the group it names; named findings authorize only those. Ask First boundaries need their own approval unless named per its **Protected files**. After plan critique, suggest `/goat-plan`.

**Phase 5.6 - Record the Decision (outcome capture).** After the host receives the human's A/B/C/D pick, follow **After the Choice** in `references/interactive-intake.md` and save a fresh linked `outcomes` record using **Saved records and recovery**. Only chosen changes → accepted.

## Critique Rubrics

Match rubric to artifact type. Dimensions marked **[M]** are mandatory and **[O]** optional; an unaddressed dimension is an `unassessed` ledger row, never a finding. Step 0 reads only the selected rubric's map in `references/rubric-examples.md`.

**Plan:** correctness against codebase [M], integration safety [M], sequencing quality [M], validation coverage [O], task specificity [O]
**Security assessment:** threat model completeness [M], exploitability calibration [M], attack surface coverage [M], framework mitigation accuracy [O], data flow quality [O]
**Debug hypotheses:** hypothesis diversity [M], evidence quality (OBSERVED vs INFERRED) [M], elimination rigour [M], confidence calibration [O], reproduction completeness [O]
**Review findings:** severity calibration [M], diff coverage [M], pre-existing separation [M], false positive rate [O], cross-reference impact [O]
**Test strategy:** coverage gaps [M], risk-proportionate depth [M], doer-verifier separation [O], manual test specificity [O], mock awareness [O]
**Architecture/refactor:** blast radius accuracy [M], migration safety [M], backward compatibility [M], dependency impact [O], rollback feasibility [O]
**Generic (fallback):** internal consistency [M], evidence grounding [M], scope completeness [M], feasibility [M], risk identification [M]. All dimensions mandatory. If using it, state why no specific rubric matched and which was closest.

## Constraints

- Critique MUST run in one mode: full delegated, Phases 1-5 plus 5.5/5.6, three critique sub-agents plus one meta-agent.
- Explicit `$goat-critique` or `/goat-critique` invocation IS consent to spawn sub-agents and the full protocol for critique. Do NOT ask again.
- Do not mutate the target artifact or committed files unless the user asks to apply, edit, update, fix, or implement; before the gate, that covers only **Small Fixes** or, if questions are forbidden, unprotected Must fix. If interrupted, freeze writes.
- MUST Spawn all three sub-agents in one parallel batch. Preserve separate input payloads and no result sharing.
- MUST set max 5 tool-call budget per critique sub-agent. Do not claim mechanical enforcement when counts are unavailable.
- MUST log per spawned critique/cross-exam/meta agent: id/handle if exposed, calls/limit, or unavailable markers.
- MUST Scan Agent C output before other Phase 2 work using **Fresh-eyes boundary and recovery**.
- MUST Check sub-agent completeness against `references/sub-agent-directives.md`, including a clean-result attestation after one documented second pass. Phase 2 owns the bounded repair; never reset C's allowance.
- MUST enforce cross-examination budget: Max 3 cross-examination agents total, max 3 tool calls per agent.
- Recommendations are never auto-applied. After synthesis, stop. Do not enter implementation mode without an explicit apply request.
- MUST apply the preamble Proof Gate to every synthesised finding and keep one proof class (`RUNTIME | CONTRACT-GREP | STATIC | NOT-REPRODUCED`). Sub-agent reports are inputs, not laundered evidence. Re-read Phase 5 survivors, not every Phase 1 lead.
- MUST NOT fabricate findings; accept a complete clean-result attestation after the required second pass.
- Universal constraints from skill-preamble.md apply.

## Output Format

**Terse-first directive:** Sub-Agent Comparison Matrix, Retracted Findings, and What Wasn't Critiqued default to one sentence per bullet.

**Plain words:** The user has not read this skill. In every progress update, question and reply, say what you found, need or will do next. Phase numbers, gate names, agent letters, process terms and status codes belong in the saved record. Keep each progress update to one sentence.

The saved record holds every section, empty ones as `none`. Chat gets only the text under `## Reply`. Omit `## Outcomes` until Phase 5.6.

```markdown
## Reply
<!-- Saved record only -->
## Verdict
## Recommended Changes  <!-- by severity, with proof class -->
### Must fix
### Optional
## Validated Findings  <!-- every finding includes proof class -->
## Fact Check  <!-- on request -->
## Open Questions
## What Wasn't Critiqued
## Human Decisions  <!-- open choice + assumption -->
## How This Was Checked
## Delegation Evidence  <!-- ids/handles + tool-call counts or unavailable markers -->
## Critique Rubric
## Sub-Agent Comparison Matrix
## Rubric Coverage  <!-- one ledger row per selected dimension -->
## Control Group Delta
## Cross-Examination Results  <!-- finding ID, outcome, winner -->
## Auto-Detected Issues  <!-- failures or exact clean attestation; always present -->
## Retracted Findings  <!-- finding ID + reason -->
## Strengths
```
