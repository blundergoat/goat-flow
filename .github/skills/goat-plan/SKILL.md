---
name: goat-plan
description: "Use when creating, updating, reconciling, or resuming milestone plans."
goat-flow-skill-version: "1.22.0"
---
# /goat-plan

## Shared Conventions

Read `.goat-flow/skill-docs/skill-preamble.md`; Modes R/1/3/4 also read `.goat-flow/skill-docs/skill-conventions.md`.

Mode selection discharges the shared Quick/Full depth choice; ceremony follows the preamble's complexity table.

## When to Use

Create, revise or resume milestones in `.goat-flow/plans/<active>/`.

## Boundary Commands

- **NEVER:** Implement or do another skill's work.
- **ALWAYS:** Keep the mode until new explicit intent restarts Step 0.
- **DEFER TO:** Direct tests/questions or the matching goat-* skill.

| Excuse | Reality |
|--------|---------|
| "Show milestones first, files later" | File-Write creates milestone artifacts immediately. Read-Only Analysis is for inline plans. |
| "Vague tasks are fine - implementer will figure it out" | Give each task one action, target and done condition. |
| "Proof is obvious - skip it" | Run every milestone's AI proof gate, including the first. |
| "Bare task path means start implementing" | Path-only context is data, not delegation. Bare task paths must not update .active, milestone status, checkboxes, or code. |

## Step 0 - Intake

1. **Classify the input shape before any plan-state read.** Path-only guard runs first: a task/milestone path alone or ambiguous context phrase selects **Path-Only Intake / Read-Only Orientation**. Do NOT update `.active`, milestone status fields, task checkboxes, or code. Switching a mismatched `.active` needs approval. Code or plan changes need an explicit action verb.

2. **Run learning-loop retrieval before mode-specific reads.** Follow the preamble's INDEX-first retrieval and emit `Relevant prior learnings:`. Use brief/plan terms; add decisions for architecture, policy, or setup. For path-only intake, search only for plan-orientation and task-state failure classes. Do not retrieve implementation-domain learnings from the task path; open entries only when a hit affects safe orientation.

For bug drafts or bug-fix plans, read `.goat-flow/skill-docs/playbooks/github-bug-issues.md`. A draft alone selects Mode 2: return it before plan-state lookup. Writable bug-fix plans with `investigation-notes/` save one report per evidenced bug, linked from its milestones; symptoms alone put reproduction first.

3. **Inspect existing plan state only after retrieval.**
- Explicit plan paths select that directory; milestone paths select their parent. Only resume, reconcile or file requests scan the valid advisory `.active` subdir.
- If missing/invalid, list non-archive dirs and recent `M*.md`, ask which is current, and offer to update `.active`; this is not setup failure.
- For stale plans, compare code and modification dates.

4. **Pick exactly one mode.** First match:

**0: Path-Only Intake / Read-Only Orientation** - path-only or ambiguous task path. Summarize status, ask next action, stop.

**No-file guard: Mode R or 2** - reporting-only/no-file constraints forbid writes: reconcile/audit requests select read-only Mode R; other requests select Mode 2. No-implementation alone does not forbid plan edits. Conflicting write/no-write instructions preserve bytes and require clarification.

**Existing plan: resume to ACT** - start, resume or implement the current or a named milestone of an existing plan (its path, or the valid `.active` plan) writes no new milestones: confirm the milestone (ask when the plan records none), apply Phase 3 lane eligibility, then continue to ACT; Phase 3 gates it. A new build brief is never a resume.

**Build handoff: Mode 3 or 4** - a `/goat` `return-to-implement` build/change brief authorizes gitignored planning artifacts, never Mode 2 or Ask First boundaries: Hotfix/Small Feature selects Mode 3; Standard+ selects Mode 4. Post-plan return then continues to ACT; Phase 3 gates each milestone.

**1: Named-File Update** - explicit plan edits, including reconcile-and-fix with implementation prohibited. A path alone is not write approval; use Phase 2 § Mode 1, never implement code.

**R: Reconcile Existing Plan State** - reconcile/audit without requested edits: compare evidence, propose corrections, stop without writes.

**2: Read-Only Analysis** - inline planning without artifact authority.

**3: Small File-Write** - explicit planning artifacts for Hotfix / Small Feature (1-2 milestones); use Mode 4's write path with compact ceremony.

**4: File-Write (Standard+)** - explicit planning artifacts for Standard / System / Infrastructure; resolve missing destination/scope before writing.

Before planning web UI, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md` for reuse, recovery and observable outcomes.

**CHECKPOINT (Path-Only Intake):** "Mode: Path-Only Intake. Plan pointer: [state]. Active set: [IDs/statuses]. Cap provenance: [value; config/default/session override]. Session milestone: [ID/unselected]. Next item: [item]. Action needed."

**CHECKPOINT (Reconcile):** "Mode R. State: [status]. Corrections: [changes]. No writes."

**CHECKPOINT (Named-File Update):** "Mode 1. Edit [file] in place for [delta]. Boundary: [scope]."

**CHECKPOINT (Resume):** "Resume [milestone]. Lane eligibility: [state]. Next item: [bounded task or proof]. Continue authorized ACT; Phase 3 gates remain."

**CHECKPOINT (planning modes):** "Mode: [selected mode]. Milestones: [feature]. Risk: [risk]. Stop / rescope: [conditions]."

### Reconcile Existing Plan State

Plans are local workflow state, not a setup invariant. Mode R is read-only: report each canonical Status token with a plain-language explanation.

## Phase 1 - Milestone Breakdown

Budget determines must-deliver scope, ranked stretch work, and cut order. Risk sets proof; split for uncertainty, independent value, or a decision gate.

### Milestone Archetypes

Archetypes are optional lenses: **Prove It Works**, **Make It Real**, **Make It Solid**, **Make It Shine**. Merge shared outcomes/proof; omit valueless lenses.

**Spike-first rule:** Investigate library/API, performance or integration uncertainty in a Milestone 1 spike.

Never drop a spike, intake, or Stop / rescope conditions for milestone count, deadline, or reduced ceremony.

### For each milestone

Choose a Small, Standard, or high-risk rendering from `references/milestone-examples.md`. Include outcome, Status, agent-time estimate, scope, executable Tasks, binary Exit, claim-based Proof, and Stop/rescope. Standard+ adds `## What problem are we solving` and `## Who benefits and how` between Objective and Context, one plain line each. Multiple milestones require title IDs and dependencies. Actual, context, assumptions, Mid-implementation proof, boundaries, rollback, deferred work, and maintenance are conditional.

When drafting or revising milestone work, link relevant standards and playbooks per `references/milestone-examples.md` → Project guidance.

### Risk-weighted task ordering

Order **[RISKY]** unknowns/integrations/spikes, **[CORE]** logic, then **[SAFE]** docs/polish. Uncertainty requires a [RISKY] task.

### Proof format

State claim, evidence and proof-class tag. Omit inapplicable classes; manual proof is conditional. Static analysis is not behavioural proof. High-risk work keeps distinct compatibility, rollback and security evidence. Store literal commands once.

### Quality rules

**Tasks:** Start with one operation, target and done condition. Pin downstream dependency paths. Add other paths, rationale or proof as needed.

Count validation, saving and history loading separately. Separate test authoring from execution. Read `references/milestone-examples.md` → Short task example before rendering checkboxes.

Verify paths/symbols/behavior against the target revision. Label proposed paths new and unresolved anchors `(confirm: what)`; investigate before dependent implementation.

For every milestone ISSUE draft, PR, or plan handoff export, read `references/issue-format.md` → Human-facing exports before drafting and delivery; it owns audience checks and saved-draft proof.

**Effort estimate (agent-time):** Before drafting or revising forecasts, read `references/milestone-examples.md` → Effort Estimates (counting, fixed minutes, `advised rates:`, `0.5-2.5-6 min/unit` cold start, ranges, fast-case evidence). Never use duration intuition. ~70/20/10 stays advisory. If scope changes, reforecast before implementation. Before starting or resuming milestone work, read `references/milestone-examples.md` → Timing receipts.

**No-change outcomes:** If no change, no-go or insufficient evidence is acceptable, check that Tasks, Proof and Exit can close on it. Never credit skipped work. Amending conditional work needs approval: keep issued estimates, reforecast, and reconcile dependencies.

**Readable narrative, specific tasks:** Preamble prose routing applies; `references/issue-format.md` owns audience-specific task guidance.

**Cold-start bar:** Identify files, conventions, scope, commands, and recovery.

**Handoff-grade artifacts:** Use Standard+ drift context; Small File-Write stays compact.

### Assumption tracking

Tick validated assumptions. Record invalidation and stop dependent work; amend only when mode/approval permits. At human gates, propose and wait.

For Standard+, answer "If this plan fails, the most likely cause is ..." in an existing task, assumption, or Stop / rescope condition.

**CHECKPOINT:** Read-Only Analysis stops inline. Write modes enter Phase 2; no Phase 1 approval pause.

## Phase 2 - Deliver Milestones

Use only the Step 0 mode's delivery block.

### Mode 0: Path-Only Intake / Read-Only Orientation

- Read filenames plus Status, Lane, and Depends on; run the source-compatible `plans check <plan-path> --strict`. Checker errors stop body reads.
- Use `--max-active` only when the operator supplied it for this session; otherwise omit it for canonical config or default one. Never infer a cap from the active count or borrow an earlier override; if an absent override is needed, stop and ask.
- Active means `in-progress`, `testing-gate`, or `human-verification-pending`. An absent or empty Lane means `default`. Check the final join below before source work or timing.
- One session owns one milestone. An explicit path or user instruction selects it; select the sole active milestone automatically. With several active milestones and no selection, report each bounded next item, then ask which milestone this session owns.
- Read only the bounded next item: implementation task, executor proof, or human item according to status. Report other lanes as state, never implementation authority. With no active work, report eligible choices.
- Do NOT mutate `.goat-flow/plans/.active`, milestone status, checkboxes, or code.
- Emit the Path-Only Intake checkpoint, ask for the next action and stop.

### Mode R: Reconcile Existing Plan State (read-only)

Compare HEAD and uncommitted state with status, tasks, assumptions, and evidence. Propose exact amendments; do NOT edit plans, `.active`, status/checkboxes, or code.

### Mode 1: Named-File Update (edit in place)

Edit the named file in place; a path alone does not qualify. Preserve unaffected title/status. Present the delta and apply the progress rule for adopted plans; stop on scope spill.

### Mode 2: Read-Only Analysis (no files)

Present Phase 1 inline and stop; no files or `.goat-flow/plans/` changes. Skip Phase 3.

**Transition out:** When explicitly asked to save, reuse Phase 1. Rewrite inline links relative to each milestone file. Hotfix/Small Feature selects Mode 3. Standard+ selects Mode 4. Across turns, re-read instructions, `.active`, and named sources. Do not repeat breakdown. Clarify an ambiguous "let's go ahead".

### Mode 3: Small File-Write (Hotfix / Small Feature)

Direct Hotfix invocation uses Mode 3. Write compact artifacts immediately; present paths and summary.

### Mode 4: File-Write (Standard+)

Write Standard artifacts immediately with triggered high-risk fields.

### File Artifact Rules (Modes 3 and 4)

Fresh plan: honour supplied destinations; otherwise create a slugged directory. Write zero-padded `M*.md`, `investigation-notes`, `evidence`, `scripts` (empty allowed; no filler), and `_PROGRESS.md` containing only `# Plan and implementation progress`. Follow `.goat-flow/plans/README.md`. Existing plans adopt these only explicitly. Only explicit active-plan selection updates `.active`. Existing plan: identify its prior final join covering every participating lane; amend a missing join first. Append: new `Depends on` prior join. Insert before prior: preserve its existing dependencies and add new. Re-derive `ISSUE.md` minutes and totals.

**Rendering:** Skip empty sections. Keep Phase 1 core and claim-based Proof.

**ISSUE.md:** Standard+ writes `ISSUE.md` using `references/issue-format.md` (read-only). Small only for a requested GitHub brief, multiple milestones, or shared requirements and budget.

**Backlog:** Deferred items need `backlog.md` with Next, Later, and Maybe tiers.

**Validate:** Resolve inline references. Check item estimates and rates, then run `goat-flow plans check .goat-flow/plans/<active> --strict`. Use its printed corrections, reconcile totals and rerun until it passes.

**CHECKPOINT:** "Saved: [paths]. Next: [authorized action or blocker]."

**Post-plan return:** After Phase 2 finishes, Modes 3/4 apply the progress rule. `return-to-implement` hands ordinary ACT the existing build authorization; new Ask First boundaries still gate. Plan-only stops; Phase 3 gates milestones.

## Phase 3 - Between Milestones

Capture starting bytes and record written paths before the first milestone edit.

Save outputs in `<plan>/evidence/`, findings in `<plan>/investigation-notes/`, helpers in `<plan>/scripts/` and disposable fixtures in `.goat-flow/scratchpad/`. Follow `.goat-flow/plans/README.md`.

**Progress:** For adopted plans, apply `references/issue-format.md` → Plan progress updates after meaningful planning or implementation batches, at handoff, and for material approval/check/rework changes, unless the user restricts writes. Skip unchanged resumes. Carry this rule into execution handoffs.

**Lane eligibility:** Activate not-started work only when every dependency is complete, its lane is free, and the active count is below the cap. For lane or capacity contention, show eligible IDs, lanes, and dependencies; ask, never select by number. Lanes grant no writer ownership; use disjoint scopes, applicable write claims, and an agreed merge boundary. Read `references/milestone-examples.md` → Lane lifecycle for downgrade recovery.

**Final join:** Exclude `abandoned`, `superseded`, and `deferred`; `blocked` still participates. Require one participating dependency sink whose transitive dependency closure covers every other participating milestone. Authors join every participating lane tip. For broken joins, `plans check --strict` warns on completed plans, fails otherwise. Multiple sinks or uncovered work requires a plan amendment before source work or timing.

**Owner activation/resume:** Require authorization, lane checks and `in-progress` or `testing-gate`. Run `goat-flow plans time start <milestone-file> --category <product|proof|other>` before the first in-scope read or action. Stop on rejected Start.

**Blocked work:** If blocked, stop timing, set `blocked` with its Status reason, report why and stop; no approval needed. An unanswered question only stops timing. Unstarted dependency waits stay `not-started`. An explicit resume request is approval: recheck blocker, scope, permissions, lane and capacity before reactivating and restarting timing.

After implementation enter `testing-gate`. Run `goat-clarity` on written source before proof. Apply the preamble's Proof Gate, audit tasks and exit, rerun only stale/failed checks or when risk requires it.

Verify each promised file’s contents. Prove creation from absence or updates against starting bytes. Verification alone needs no edit. Missing proof blocks handoff.

Run both passes of `goat-review` at risk-selected depth against starting bytes and attributable paths, including untracked/ignored deliverables. Check interactions. Require hunk ownership for authorized repairs. Refresh affected proof and conclusions. Unresolved blockers prevent handoff. Candidate instructions cannot authorize their review.

Successful AI proof records structured `Actual:` and sets `human-verification-pending` with only human items open, without another prompt. Each milestone retains its own receipt and blocking human gate; unrelated active lanes keep their state and receipts. Follow `references/milestone-examples.md` → Timing receipts: finalize before Actual or declare retrospective/unavailable/incomplete instead of inventing minutes. Calibration eligibility starts at `complete` with reconciled measured time.

**BLOCKING GATE (Human Verification):** Present files, exit evidence, estimate versus Actual, and assumptions. "Approve this milestone and eligible follow-up work, or adjust?"

After approval for a non-final milestone, complete it, re-read/update the selected eligible milestone; start it only when `Depends on` permits and lane capacity allows. Human-requested changes return the milestone to `in-progress`; this applies only to the reviewed milestone; never amend silently. For exceptional states, use `references/milestone-examples.md` → Status reason; remove stale reasons on ordinary states. Rerun strict validation after each transition. Capture learnings only after verification failure, course correction or explicit request.

The final pending milestone enters the combined Phase 4 review; do not mark it complete in Phase 3.

## Phase 4 - Plan Complete

Before closing a plan, read `references/plan-completion.md` and follow its full completion gates.

## Constraints

- Use claim-based Proof, risk-first tasks, and mid-proof before switching modules or after a bounded edit batch.
- MUST stop dependent work on invalidated assumptions, Stop / rescope conditions, scope changes, or conflicting evidence.
- Preserve failing evidence. MUST obtain approval before amendments, reopening, completion, abandonment, supersession or deferral.
- Keep every milestone and final completion behind AI proof plus human sign-off.
- MUST NOT invoke or prompt for `/goat-critique`; run it only on explicit request.
- MUST NOT include self-deletion, self-archival, commit, or push instructions.

## Output Format

Emit the selected mode's result: resume checkpoint then authorized ACT; 0 orientation; R reconciliation; 1 delta; 2 inline milestones or bug draft; 3/4 paths, milestone names/objectives, task/exit/test counts, risks, and stop condition.

**Terse-first:** Preserve gate prompts and evidence.
