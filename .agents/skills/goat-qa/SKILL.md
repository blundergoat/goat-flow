---
name: goat-qa
description: "Use when running existing tests, evaluating coverage gaps, planning test strategy, assessing testing risk for code changes, or verifying that an applied fix works."
goat-flow-skill-version: "1.22.0"
---
# /goat-qa

## Shared Conventions

Read `.goat-flow/skill-docs/skill-preamble.md` before starting.
On full-depth, also read `.goat-flow/skill-docs/skill-conventions.md`.

## When to Use

goat-qa maps risk to coverage. In Standard mode it also runs the target project's existing checks and reports their real results. It never writes tests.

## Boundary Commands

- **NEVER:** Write or edit tests or application code, generate test code, review code, or certify merges.
- **ALWAYS:** In every mode, report each check run with its actual result and include Verification Integrity. For coverage, map risks to the tests you read and assign tiers.
- **DEFER TO:** `/goat-debug` for new failures and their root cause, `/goat-review`, `/goat-plan`, or the dispatcher.

| Excuse | Reality |
|--------|---------|
| "CI is green so coverage is fine" | Passing checks leave untested risks open. |
| "Unit tests cover it" | Inspect assertions. STRUCTURAL is not BEHAVIOURAL. |

## Coverage Depth

| Level | Meaning |
|-------|---------|
| NONE | No current automated assertion or documented run found after a bounded search; unexecuted plans stay NONE |
| STRUCTURAL | Imports, constructs, snapshots, or collaborator choreography only - no behaviour assertion |
| PARTIAL-BEHAVIOURAL | Happy path or narrow behaviour only; error/edge paths untested |
| BEHAVIOURAL | Meaningful output, side-effect, error-path, or invariant coverage |

### Exhaustive priority matrix

Assign one tier per risk/coverage pair in Standard and Audit.

| Risk | NONE | STRUCTURAL | PARTIAL-BEHAVIOURAL | BEHAVIOURAL |
|------|------|------------|---------------------|-------------|
| CRITICAL | Blocking | Blocking | Blocking | Defer |
| HIGH | Blocking | Blocking | High-value | Defer |
| MEDIUM | High-value | High-value | High-value | Defer |
| LOW | Defer | Defer | Defer | Defer |

Standard maps Blocking to Must test, High-value to Should test, and Defer to Safe to skip. Audit uses the matrix labels directly. Unexecuted plans stay NONE (CRITICAL stays Blocking / Must test) as separate pending work; documented runs credit only exercised behaviour (partial stays PARTIAL-BEHAVIOURAL, never untested siblings).

## Test Selection Contract

Before assessing a proposed or existing test, read `.goat-flow/skill-docs/playbooks/test-selection.md`. Apply its four-part value gate: plausible regression, user or business impact, current overlap and why other coverage is insufficient, and a stable observable contract. Priority and disposition are separate: the matrix says when evidence matters; the playbook says what to do with a candidate.

The playbook owns creation, existing-test, added-test, removed-test, and relocated-test dispositions. Select its matching vocabulary by selector and change state, including added, removed, materially changed, and proven relocated cases in PR or uncommitted work. Failing the creation gate never authorizes deletion. Unresolved evidence keeps an existing test in place and names the next check. `CONSOLIDATE` and `MOVE LEVEL` retain the original until trustworthy replacement coverage passes; `PRUNE CANDIDATE` explains why no replacement is required.

Mock collaborator call counts, call order, non-calls, and simulated cooperation remain `STRUCTURAL` unless the interaction is a named public protocol; they earn no integration confidence. Prefer consolidation when nearby cases lack distinct regression stories. Every recommendation carries the playbook's compact record. goat-qa stays report-only: ordinary ACT must re-read current code and coverage before any separately approved add, move, consolidation, or prune action.

## Existing-Test Execution

Standard mode runs existing checks after gap analysis and before its Phase 2 gate. Audit runs them only on request; Regression Guard never does. An explicit analysis-only, no-run, or assessment-only request runs nothing, including browser checks and Fix Replay. Report `Commands run: none (analysis-only request)`, journeys as untested, and any claimed fix as unverified.

Before the first command, read `references/execution.md` and follow its Existing Checks steps. When execution is authorized and the change alters a page or other browser-visible behaviour, also follow its Browser Checks; capture screenshots only under its Screenshot Evidence rules.

## Candidate Disproval Pass

Before every gated or final output, re-read the evidence for each candidate and assign exactly one outcome:

- `confirm` - the candidate survives disproval and may enter the gap report or testing plan when it also passes the test-selection gate.
- `kill as false positive` - current evidence disproves the candidate, so exclude it from gaps and recommendations.
- `keep with named missing evidence` - the available evidence cannot settle the candidate; keep it `UNRESOLVED` and name the next check.

Preserve every killed candidate under `Refuted Candidates`: claim, exclusion reason, evidence quality/method/summary, nullable file/line, and any command, exit, or excerpt. Static evidence cites file and semantic anchor; runtime/mixed evidence names command and exit. Write `None` when empty. Never promote killed candidates into gaps or recommendations.

## Step 0 - Intake

**Mode detection** follows scope. The no-run rule applies across handoffs.

- To verify a fix implemented from an approved D3 plan, resume `/goat-debug` D4 even in a later session.
- Explicit request to verify a claimed fix → Fix Replay mode: apply the analysis-only rule above, then follow `references/execution.md` when execution is authorized
- Named checks only, without a change or coverage request → after intake follow Existing Checks in `references/execution.md`, skip Phases 1-3 and report results without gap analysis.
- Explicit request to preserve a verified fix, prevent regression, or add regression guards → Regression Guard mode
- Explicit request for manual test scenarios to approve, or to manually test a change → Standard mode; read `references/scenario-files.md` before Phase 1; its files replace Phase 3
- Explicit diff, PR, branch, changed-file, or recent-change scope → Standard mode (quick depth), even when the request also says "audit", "coverage", or "gaps"
- Explicit codebase area, directory, module, or risk-class coverage audit with no recent-change scope → Audit mode (full depth)
- Bare "audit", "coverage", or "gaps" with no change or area scope → ask whether the user means recent-change Standard or no-diff area Audit

**Depth mapping:** Regression Guard reads cited evidence plus code/tests. Scope semantics outrank dispatcher depth.

Before selecting web UI checks, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md` for journeys and recovery. Respect no-run limits.

**Gather:** scope, existing test plan, audience.

**Standard Scope-Size Gate:** Count changed files before deep analysis. Above 20 files or 3000 changed lines, rank a load-bearing/interface slice; proceed after confirmation.

**Footgun check:** Run the preamble's target-area learning-loop retrieval. Emit matches or an explicit miss; never broad-load a bucket.

**PR / issue link:** benchmark acceptance criteria. With `gh`, read the PR and diff; otherwise record `no-intent-spec`, lowering `safe to skip` confidence.

Retain the selected PR number, URL, target branch and head SHA at intake. Record the checkout branch, commit and working-tree state before the first project check, or at intake for assessment only. Metadata reads do not count as checks.

**No automated tests:** check documented runs and plans; keep unexecuted plans at `NONE` and report them separately.

**CHECKPOINT:** Regression Guard: "Mapping [N] invariants against [prior fix evidence / unavailable evidence]." Standard: "Analysing [N] changed files against [existing test plan / no test plan]." Audit: "Auditing [scope] against [existing tests / no tests]." Proceed unless scope, audience, or test plan is ambiguous.

## Phase 1 - Change Risk Analysis

Read the diff and every changed file; classify by impact.

| Risk | What it means | Examples |
|------|-------------|---------|
| CRITICAL | If this breaks, users are directly affected or security is compromised | Auth logic, payment flow, data mutation, permission checks, API contracts |
| HIGH | Business logic or integration that affects correctness | Calculations, state transitions, cross-service calls, database queries |
| MEDIUM | Internal logic with limited blast radius | Utilities, validators, formatters, isolated components |
| LOW | Cosmetic, config, or changes with no behavioural impact | Styling, copy, constants, private/internal type-only changes with no contract impact |

**Risk precedence:** Risk follows impact, not syntax. A type-only change is LOW only when it cannot change or misrepresent a public/exported, serialized, persisted, or cross-module contract. When classifications overlap, use the higher risk.

For each CRITICAL/HIGH change, trace callers, consumers, user-visible flows, downstream services, and matched footguns/lessons.

**Output: Change Risk Map**

| File | Lines Changed | What Changed (plain English) | Risk | Blast Radius | User-Visible Impact |
|------|-------------|---------------------------|------|-------------|-------------------|

**CHECKPOINT:** "Risk map complete. [N] CRITICAL, [M] HIGH risk changes. Proceeding to gap analysis."

## Phase 2 - Gap Analysis

Compare risk and coverage bidirectionally:
- With a test plan, map every case and CRITICAL/HIGH/MEDIUM change in both directions.
- Without one, map every changed behaviour to automated tests and flag gaps.
- Read each matched test file and classify coverage depth; record unavailable tests in Verification Integrity.
- Apply the exhaustive priority matrix to every changed behaviour. Blocking/High-value gaps are **Undertested risk**; evidence-backed test-to-risk mismatches are **Misaligned effort**. Unexecuted plans stay `NONE` (pending; CRITICAL Must test).
- Apply the test-selection value gate and record one applicable playbook disposition for every assessed or proposed test; incomplete evidence is `UNRESOLVED`, not omission; use the matching change-state qualifier.

For CRITICAL items with no coverage, annotate why: new path / missed coverage on existing path / hard-to-test.

**Intent vs Reality Diff (when intent spec exists):** If a PR, issue, test plan, or user-provided acceptance criteria is available, add:

| Expected Behaviour | Observed Code Behaviour | Gap | Risk |

Map each expectation to its code path. Intent-code gaps are undertested-risk candidates.

**BLOCKING GATE (auto-released on explicit test-plan intent):** Run Existing-Test Execution and the Candidate Disproval Pass, then present gap analysis, test results, Refuted Candidates, and Verification Integrity. Ask "Continue to Phase 3, or adjust first?" unless the invocation explicitly requested what to test or a test plan; then treat it as a CHECKPOINT and continue. Reserve diagrams for Phase 3, then suggest `/goat-plan`.

**Illustrative scenario - input/output shape only; never evidence.**

**Worked Standard example:** A terminal-launch diff is HIGH risk. Read its smoke tests; safe to skip more PTY timing tests only when current target evidence proves timing code is unchanged.

## Phase 3 - Targeted Testing Plan

Order recommendations by risk. For human steps, follow [Steps for Human Testers](references/manual-testing.md#steps-for-human-testers).

**Must test (matrix Blocking):** value-gated recommendations with dispositions, what breaks, and grounded effort estimate; if effort is unknown, write `unknown - needs harness/project context`
**Should test if time allows (matrix High-value):** same record, lower priority
**Safe to skip this round (matrix Defer):** name considered areas, disposition, and why they can wait
**Misaligned effort:** assign an evidence-backed existing-test disposition; do not turn mismatch into deletion authority

**CHECKPOINT:** "Targeted testing plan ready. Want a flow diagram for any CRITICAL item?"

---

## Audit Mode

For an area with no recent change: analyse load-bearing files and coverage depth. Do NOT read a diff; skip Phase 1.

### A1 - Scope

Declare the audit boundary:
- Directory (`src/payments/`): all source files inside.
- Module (`src/reporting/`): entry point and direct callees.
- Risk class ("auth tokens"): files required to verify the claim.

If unsure, ask before A1.5.

### A1.5 - Scope-Size Gate

Count files before deep analysis. Above 20 files, rank a load-bearing/interface slice; proceed after confirmation.

### A2 - Inventory and Risk Ranking

Classify each in-scope file by its *role*, not its recency:

| Role | Examples |
|------|----------|
| Load-bearing | auth, payments, permission checks, data mutation, migration |
| Interface boundary | API routes, CLI commands, public exports |
| Integration glue | config loaders, filesystem bridges, external clients |
| UI / presentation | views, templates, styling |
| Support | types, constants, pure helpers |

File role sets inspection priority, not risk. Assign risk from each named behaviour's demonstrated impact and blast radius after inventory. A public export or route alone does not force CRITICAL or HIGH.

### A3 - Coverage Analysis

For each in-scope file:
1. Inventory named behaviours/invariants with a code anchor and risk before coverage; CRITICAL/HIGH/MEDIUM inventory must be exhaustive.
2. Create one row per named behaviour; files may have multiple rows/labels.
3. Search all tests, documented runs, and exported-symbol references. No assertion or documented run → coverage `NONE`; note unexecuted plans separately.
4. Read matches; classify assertions for that behaviour. Mock choreography stays STRUCTURAL and skipped real boundaries stay explicit.

A file summary cannot promote a row. BEHAVIOURAL applies only to the named behaviour/invariant actually asserted.

Misaligned effort is an observed test-to-risk mismatch. Evidence must show duplicate tests adding no distinct branch/invariant while higher-risk behaviour is uncovered; mock-heavy/structural tests displacing user-visible or error paths; or deeper LOW-risk coverage beside uncovered CRITICAL/HIGH paths. Do not infer misalignment from high coverage alone or recommend deleting safety coverage. If no item meets these evidence conditions, report `none found` and name the comparison.

### A4 - Gap Report

Rank each behaviour row by `Risk × uncovered fraction` within its matrix tier: CRITICAL=4, HIGH=3, MEDIUM=2, LOW=1; NONE=1.0, STRUCTURAL=0.66, PARTIAL-BEHAVIOURAL=0.33, BEHAVIOURAL=0 (unexecuted plans use NONE=1.0). Output:

- **Blocking gaps** - every matrix Blocking pair. One line per behaviour/invariant: file + code anchor, missing assertion, value-gated disposition, and intended owning surface or next evidence check.
- **High-value additions** - every matrix High-value pair; describe the untested path and value-gated disposition.
- **Defer** - every matrix Defer pair; record an evidence-backed disposition. A BEHAVIOURAL row never defers uncovered sibling behaviours in the same file.
- **Misaligned effort** - evidence-backed test-to-risk mismatches with an existing-test disposition, or `none found` with named comparison.

**Illustrative scenario - input/output shape only; never evidence.**

**Worked Audit example:** Read tests, not filenames: integration coverage can make a file PARTIAL-BEHAVIOURAL. Classify `<target-project>/src/content-check.ts` as NONE only after checking unit, integration, and exported-symbol references.

**BLOCKING GATE:** Run the Candidate Disproval Pass, then present the gap report and Refuted Candidates. Wait for human decision before generating a testing plan response. Create no plan file unless separately approved. After approval, preserve the A4 tiers in the Audit post-gate template in `references/output-templates.md`.

## Regression Guard Mode

After a verified fix, cite its source; define the human-readable invariants; compare existing tests/manual coverage; apply the value gate and disposition set; run the Candidate Disproval Pass; then emit the standalone template with Refuted Candidates and Verification Integrity. Do NOT verify the fix. This mode replaces the phase flow; skip Phases 1-3.

## Constraints

- Coverage analysis MUST assess gaps in BOTH directions against manual plans and tests. Report undertested risks and misaligned effort, or `none found`.
- MUST use the declared mode's priority tiers: Standard uses "must test / should test / safe to skip"; Audit uses "Blocking / High-value / Defer"
- MUST include Verification Integrity section
- MUST run the Candidate Disproval Pass before every gated or final output and preserve killed candidates under Refuted Candidates
- MUST apply the preamble's Proof Gate to every claim made in the gap analysis or testing plan.
- MUST apply `test-selection.md` before recommending an addition or an existing-test change; priority never substitutes for disposition
- If flow diagrams are requested, use Mermaid flowcharts (8-15 nodes, happy path first, annotate gap status per node).
- MUST defend zero-gap results explicitly: state what was checked and why no gaps surfaced. Zero gaps without justification is an error condition, not a clean bill.

## Output Format

After analysis, read `references/output-templates.md` and select only the template matching the mode and gate reached. Do not load the reference during intake; the phase bodies above define analysis and gate behaviour.
