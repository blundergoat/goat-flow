---
goat-flow-reference-version: "1.22.0"
---
# Milestone Formats

Small keeps execution, proof and recovery. Standard adds context. High-risk addresses named failures.

## Project guidance

Follow project instructions and handbook indexes by task or symptom. Check `docs/coding-standards/`, `docs/playbooks/`, `.goat-flow/skill-docs/playbooks/`, project-owned `playbooks/` directories at any depth and other named locations. Include unindexed playbooks.

Match guidance to each milestone's tasks and affected files. Open candidates and verify each path and heading or unique search anchor. Skip missing, duplicate or irrelevant references.

In Context, link directly to verified sections affecting implementation or proof. Add one `Read first` bullet per match explaining why it matters. Keep verified heading fragments. Omit empty sections. Use paths relative to the milestone file (project root for inline plans).

## Compact Small rendering

Use one file per milestone: at most 40 nonblank lines, excluding the generated Timing Receipt. Match title IDs to filenames.

Omit both plain-language summaries or add both. With neither, `plans check` prints two nonblocking advisories; with only one, `--strict` fails.

```markdown
# M01: <Outcome>

**Status:** not-started
**Depends on:** <local milestone IDs or none>
**Effort estimate:** ~<total> min agent-time (<product> product / <proof> proof / <other> other)
**Forecast basis:** <units/rates/source; use Effort Estimates grammar>
**Forecast range:** <derived low/likely/high; use Effort Estimates grammar>
**Plan/admin overhead:** <n> min other
**Scope:** <included result>; not included: <one tempting exclusion>

## Tasks
- [ ] [CORE] <action and done condition> (est: <n min product>)

## Proof
- [ ] <claim> → <evidence and the unique command when needed> [RUNTIME] [automated] (est: <n min proof>)

- [ ] [HUMAN] Accept the changes and evidence. [manual] (est: 0 min proof)

## Exit
- <binary completion condition>
- Stop/rescope if <failed premise or boundary>.
```

For two milestones, set dependencies to `none` then the first ID. Add `Read first` under Context only for matches. Include assumptions, drift context, manual proof or rollback only when material.

## Handoff-grade milestone template

Mode 4 uses Standard: at most ten H2 headings, excluding the generated Timing Receipt, unless a named risk requires more.

```markdown
# M01: <outcome>

**Status:** not-started
**Planned at:** `<sha>`, YYYY-MM-DD
**Depends on:** <local milestone IDs or none>
**Lane:** <optional lowercase lane token>
**Effort estimate:** ~<total> min agent-time (<product> product / <proof> proof / <other> other)
**Forecast basis:** <units/rates/source; use Effort Estimates grammar>
**Forecast range:** <derived low/likely/high; use Effort Estimates grammar>
**Actual:** _
**Plan/admin overhead:** <n> min other

## Objective
<Binary outcome this milestone proves or delivers.>

## What problem are we solving
<One sentence, 70-120 characters: what stays broken.>

## Who benefits and how
<One sentence, 70-120 characters: what you can now do.>

## Context
- Read first: [<non-obvious convention or reference>](<file>) (search: `<semantic anchor>`).
- Investigation: link relevant topic notes and semantic anchors; keep tasks/proof here. Read other notes only when needed.
- Drift: `git diff --stat <sha> -- <paths>` and `git status --short -- <paths>`.

## Scope
- In: <local result and paths>.
- Out: <tempting, ambiguous, or costly adjacent work>.

## Tasks
- [ ] [RISKY] <uncertainty-first action and done condition> (est: <n min product>)
- [ ] [CORE] <implementation action and done condition> (est: <n min product>)

## Commands
| Purpose | Command | Expected result |
|---|---|---|
| <focused proof> | `<literal command>` | <observable pass condition> |

## Proof
- [ ] C1: <claim> → <evidence from Commands § focused proof> [RUNTIME] [automated] (est: <n min proof>)
- [ ] C2: <observable behaviour> → <action and expected result> [RUNTIME] [manual] (est: <n min proof>)

- [ ] [HUMAN] Accept the changes and evidence. [manual] (est: 0 min proof)

## Exit
- C1-C2 have fresh evidence and human acceptance is recorded.

## Stop / rescope
- Stop if <a premise fails, scope changes, or evidence conflicts>.
```

In Commands, a literal command appears once per milestone. Elsewhere cite its purpose. The Objective is one plain sentence. Put IDs/paths in Context/Scope, claims in done conditions and cases in tests/Commands.

### Concise narrative and specific tasks

Apply `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` to non-checkbox explanations. Keep actionable facts in short paragraphs or flat lists. Leave evidence with its owner.

Give each deliverable one checkbox with an operation, verified target (file, function, command, field or behavior) and observable result. Keep rationale and cases beneath tasks or in Commands. Preserve exact requirements and proof criteria.

Write each sentence from the incident in Context, not by shortening the Objective. `goat-flow plans check --strict` enforces current-heading length and internal identifiers. Name commands with their tool; visible user surfaces are not internal. The problem sentence names who hits it. The benefit sentence names what they can now do, never what ships. Neither restates the other. A spike that ships nothing says so.

- BAD: "Runtime proof executing target-controlled launchers needs a trusted-target choice."
- GOOD: "Reviewing a stranger's repository cannot run its code on your machine without your approval."
- BAD: "Ships as a registered hook, default-on for verified agents, gated elsewhere."
- GOOD: "Your agent starts each session knowing the project's rules, so you do not have to repeat them."

## Short task example

Illustrative placeholders only, never evidence. Put estimates before indented details for counting. Supporting paths add no work units.

```markdown
- [ ] [CORE] Validate assessment metadata when parsing reports. (est: 1 min product)
  - `<validation-file>` (`<validation-symbol>`).
- [ ] [CORE] Preserve assessment metadata when saving reports. (est: 1 min product)
  - `<save-file>` (`<save-symbol>`).
- [ ] [CORE] Preserve assessment metadata when loading report history. (est: 1 min product)
  - `<history-file>` (`<history-symbol>`).
- [ ] [CORE] Add regression cases for metadata validation, saving and history loading. (est: 1 min product)
  - `<test-file>`.
```

Name checks in Proof. Count each required execution once across tasks. Reproduce bugs before changes. Check prerequisites before new work.

## Status reason

Supported statuses: `not-started`, `in-progress`, `testing-gate`, `human-verification-pending`, `blocked`, `abandoned`, `superseded`, `deferred`, `complete`.

Add one current `**Status reason:**` after Status for these exceptional states:

| State | Required reason |
|---|---|
| blocked | Condition and evidence/action needed to resume. |
| abandoned | Preserve the human decision and why work stops. |
| superseded | Name a resolvable non-self successor milestone. |
| deferred | Name the later release or record owning the scope. |

Remove stale reasons on ordinary states; reopening invalidates proof.

## High-risk additions

Add only sections that prevent a named failure:

- **Boundary Notes:** authorization, irreversibility, recovery ownership, rollback.
- **Current-state evidence:** observations determining design.
- **Assumptions:** unresolved premises, dependent work, and required evidence.
- **Verification baseline:** pre-change results by command purpose.
- **Proof:** keep distinct compatibility, rollback, security, migration and behavioural claims under `## Proof`.
- **Maintenance notes:** non-obvious maintenance traps.

Before switching modules or after a bounded edit batch, add:

```markdown
## Mid-implementation proof
- [ ] P1: <claim> → <evidence from Commands § focused proof> [RUNTIME] [automated] (est: <n min proof>)
```

Proof classes (RUNTIME, STATIC, etc.) follow the preamble; automated/manual labels describe execution. Only leading `[HUMAN]` marks human ownership.

### Verification baseline

Record pre-change results by command purpose; never repeat commands.

### Maintenance notes

Include only real, non-obvious maintenance traps.

High-risk detail has no safety-reducing cap; above 1,200 words, name the safety reason. Never delegate commit, push, or implementation authority.

## Field guide

| Field | Rule |
|---|---|
| Outcome | Name the outcome; add Objective only for clarification. |
| What problem are we solving | What stays broken. |
| Who benefits and how | What you can now do. |
| Tasks | Order `[RISKY]`, `[CORE]`, `[SAFE]`; one action and done condition per checkbox. |
| Proof | Plain claim → tagged evidence; human sign-off stays gated. |
| Exit | Binary transition condition referencing proof claims. |
| Stop | Name failed premise/boundary; preserve evidence; block dependent work. |
| Context | Non-obvious files and semantic anchors. |
| Depends on | `none` or comma-separated local IDs; cross-plan prerequisites stay in Context. |
| Lane | Optional `^[a-z0-9][a-z0-9-]{0,39}$` token; omitted/empty means `default`; scheduling metadata, never writer ownership. |

## Lane lifecycle

Read `../SKILL.md`: Phase 2 Mode 0 owns cap provenance and session selection; Phase 3 owns activation, gates, writer ownership, and the final dependency join. Omitted or empty Lane means `default`; all three active statuses consume their lane and the global cap.

### Downgrade recovery

Before using an older checker, stop every extra open receipt. Keep one milestone active; block the others with a `Status reason:` preserving prior state, downgrade pause, and cap-compatible resume condition. Rerun strict validation before downgrade. Restore each prior state only after lane-cap support returns; preserve every task and receipt history.

## Effort Estimates

- Count positive Task/Proof/Mid-proof/admin entries. `[HUMAN]` and `[FIXED]` are excluded from agent work units.
- For new forecasts or approved scope changes, copy rates and source from `plans check` → `advised rates:`. For an empty destination, check another milestone-bearing plan in this project, including archives. With none, use the cold-start prior `0.5-2.5-6 min/unit`. Keep issued bases until scope changes.
- Paste the forecast lines `plans check` prints. Otherwise, units × rates: floor low (minimum one), round likely/headline, ceil high.
- Agent-time excludes human waits; exact minutes inform calibration, never promises.
- Tasks/Proof/Mid-implementation proof plus `Plan/admin overhead: n min other` must reproduce product/proof/other categories and headline.
- Roughly 70/20/10 is diagnostic, never a quota/gate. Remove duplicate proof; never pad product; retain risk-justified deviations.
- Run `goat-flow plans check .goat-flow/plans/<active> --strict` before implementation and after transitions. Writable modes apply corrections and rerun; read-only modes only propose them.

### Forecast bases and ranges

```markdown
**Forecast basis:** <units> agent work units; <low>-<likely>-<high> min/unit low-likely-high; source: <project receipt count and quantiles, including any likely floor, or the reported fallback reason>
**Forecast range:** <low>-<high> agent-time minutes on one recorded-unpaused milestone timeline; likely <n>
```

A basis requires its derived range/headline in both modes. Legacy points and range-only estimates remain valid.

### Count work before allocating minutes

Split independently verifiable product changes into separate tasks. Count each required foreground proof execution, including baseline, post-change and repeated stability runs. Multiple commands beneath one proof checkbox still represent separate executions; give each a counted item. Reusing existing output adds no run. Record the admin item once, then derive the headline before distributing product/proof/other minutes. Planned allocations are not measured execution costs.

For foreground proof with evidence of repeatable duration, put `[FIXED]` immediately after the checkbox, before its proof ID. Use a positive `(est: N min proof)` in Proof or Mid-implementation proof. Supply a forecast basis counting ordinary items, then add the fixed minutes once to each rounded bound and include them in the proof split. For fixed-only work, use zero ordinary units and the fixed total for all three bounds. Marked milestones stay eligible for whole-milestone comparisons and are excluded from receipt-based work-unit rates.

Preserve historical counts and labels in saved forecasts. Do not make an implementation forecast smaller by bundling changes or removing required proof.

### Establish the fast case

Before describing the lower bound as feasible, cite comparable measured costs and include required commands, repetitions and integration work. A small diff, planned allocation or short closure receipt alone does not establish implementation speed.

If evidence is missing, label the lower bound provisional. Put a bounded investigation before dependent implementation; name the uncertainty, evidence to collect, stop condition and reforecast checkpoint. Preserve valid positive short receipts, including minutes rounded to zero. Explain their limited comparability without imposing a minimum duration or inventing a late timer.

### Scope changes

If scope changes, reforecast all estimates before implementation resumes. Reconcile the affected milestone’s work units, range and category totals with its task estimates, then refresh the ISSUE totals.

## Timing receipts

Use absolute paths under `.goat-flow/plans/` from repository cwd. CLI stamps UTC/epoch seconds.

1. **Begin:** resolve authorization, prerequisites, lane and cap; set exactly one rendered Status to `in-progress` or `testing-gate`, then start and inspect the category receipt before work. Pending consumes capacity but cannot Start.
2. **Change category:** switch with the main activity. Keep recorded mixed allocations and explain approximate splits.
3. **Pause:** Stop before setting `blocked`, and for human input or approval, unrelated work, interruptions, inactive transitions and passive waits expected to exceed about five minutes. Keep timing short machine waits and foreground work. Restart before collecting or scoring results. Inactive: blocked, abandoned, deferred, superseded, human-verification-pending, complete.
4. **Rejected Start:** stop work, preserve bytes/error, correct authorized state and retry prospectively. Never backfill or bypass gates.
5. **Handoff:** finish Tasks/agent proof and verification; finalize timing and inspect truthful Actual before `human-verification-pending`. Only leading zero-minute `[HUMAN]` proof stays open; acceptance never reopens timing.
6. **Requested changes:** obtain approval unless the human asked for them, invalidate affected proof, restore execution state, start a fresh segment. Reuse only current evidence.
7. **Authorized reset:** stop timing; fence exact historical receipts and Actual under `## Reset history`; remove their live representations. Reopen scoped Tasks/Proof/Mid-implementation proof/Exit checkboxes; clear current Actual and stale Status reason; set `not-started`; validate. Fenced history supplies no live metadata. Never erase inconvenient measurements.

```bash
goat-flow plans time start <milestone-file> --category <product|proof|other>
goat-flow plans time stop <milestone-file>
goat-flow plans time status <milestone-file>
goat-flow plans time stop <milestone-file> --finalize
```

Over two hours, verify duration before repeating `stop` with `--confirm-long-span`. For unknown duration use `stop --discard-open` alone.

Separate lanes may run simultaneous milestone receipts. Manual pauses miss suspend and forgotten waits. `stop --discard-open` drops an unmeasurable span, permanently marking the receipt incomplete. Never invent its end. For long waits or delegated runs, add one plain `Waits:` line below Actual with kind, count and observed elapsed time. Exclude delegated effort from owner totals.

### Actual states

| State | Use when |
|---|---|
| `measured: ~N min agent-time (...) - receipt <n> recorded-unpaused seconds` | The finalized receipt covers all owner work up to finalize. For mixed work keep its measured total and recorded allocation. Add a separate `Actual note:` explaining the approximate split. |
| `retrospective: ~N min agent-time (...) - <what the clock missed>` | The receipt missed owner work, such as reads before the timer started, or the figure is an after-the-fact estimate or untagged legacy number. Change only the CLI-written measured Actual's state and reason. Add bounded missed time to total and split; never promote it to measured. |
| `unavailable: <reason>` | No honest figure exists: no receipt, or unbounded idle time in a span. Put recorded minutes in the reason. |
| `incomplete: <reason>` | Discarded spans leave elapsed time under-recorded. |

A usable figure outranks a fully justified non-answer: give minutes whenever the receipt holds attributable work. Write an owner's reason in minutes, never raw seconds, ending with the difference from the likely estimate. With missed work of unknown length the figure is a floor: say "at least", and bound the difference ("at most N under", "at least N over"). Timing commands keep a `retrospective` or `unavailable` Actual through resume and finalize: refresh a kept figure before handoff.

At the gate, give effort in one line: budget with range, minutes taken and the difference, floor wording included. Outside the range, add one short reason from evidence or say what is unexplained.

### Calibration

`work-unit calibration:` describes the selected plan. `advised rates:` uses up to the newest 40 eligible receipts from the owning project, including archives. A receipt qualifies after human acceptance with a reconciled measured Actual and matching unit count. Below three samples, outside a project, or with an unusable published band, copy the default. When the likely is floored to 1.00, record the measured median in the basis source.

Positive raw receipts remain valid when minutes round to zero; eligibility does not establish comparability.

Retrospective self-reports cannot calibrate. One ratio cannot size later milestones.

## Deferred and Backlog Routing

Record each cut item and destination once; route to `backlog.md` under Next, Later, or Maybe. ISSUE.md names expected exclusions only. Omit empty Deferred, backlog, and maintenance sections.

> **Illustrative scenario - input/output shape only; never evidence.** All paths, commands, measurements, and outcomes below are placeholders for the installed project.

## Assumption Tracking

Assumptions are beliefs, not tasks. Tick each with evidence; an invalidated assumption stops dependent work and preserves the failure for human review.

```markdown
## Assumptions
- [x] Provider rotates refresh tokens - observed during the spike.
- [ ] Session storage replaces tokens atomically - unverified; blocks concurrent refresh work.
```

## Path-only intake

User message: `.goat-flow/plans/oauth-refresh/`

Evidence read: `.active` points elsewhere; a strict check passes at default cap one; metadata shows M01 complete and M02 as the sole in-progress milestone depending on M01, so M02 is the unique final join; the bounded follow-up read returns only its first unchecked task line.

```markdown
Mode: Path-Only Intake. Plan pointer: `.active` points elsewhere; unchanged. Active set: M02 in-progress; M01 dependency complete. Cap provenance: default one; no configured cap or session override. Session milestone: M02. Next item: `[CORE] Implement refresh callback`. Next action needed: summary, status check, plan update, or start this milestone?
```

Expected outcome: no writes to `.active`, milestone status, checkboxes, or code.

## Human verification gate

Successful AI proof records structured Actual and sets `human-verification-pending` before this output:

```markdown
M01 evidence ready - HUMAN VERIFICATION GATE (BLOCKING)

Files changed: `src/auth/refresh.ts`, `src/auth/session-store.ts`, `test/auth/refresh.test.ts`.
Effort: budget 25 min (range 10-60); took about 35, 10 over. The spike needed another proof cycle.
Evidence: token rotation and stale-token rejection pass; browser session remains signed in.
Assumption INVALIDATED: concurrent refreshes can restore stale data.
Proposed M02 amendment: add a per-session lock. No plan file changed yet.

Approve M01 completion and the proposed amendment, or adjust?
```

The agent stops. After the human approves, it applies the M02 amendment before changing statuses, sets M01 complete, starts the selected M02 only when dependencies and lane capacity allow, preserves other lanes, and reruns strict validation.

## Stop / rescope

```markdown
STOP / RESCOPE - M01 (BLOCKING)

State: timing stopped; M01 set to `blocked`.
Evidence: the provider returned the same token after refresh, invalidating the rotation premise.
Impact: dependent rotation work remains blocked; the requirement is not silently weakened.
Options: change provider, rescope with explicit approval, or abandon while preserving evidence.
```

`/goat-plan` never runs `/goat-critique` automatically. A requested critique remains separate report-only work until the user asks to apply it.
