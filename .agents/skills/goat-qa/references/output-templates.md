---
goat-flow-reference-version: "1.22.0"
---
# goat-qa Output Templates

Read this reference only when rendering the final response. Select the template matching the mode and gate reached. When Standard pauses at Phase 2 for a person, use the [Short Reply](#short-reply) at the end of this file instead. Never combine templates from different modes, and never combine a gate report with the plan that follows it. One exception: within Standard, explicit test-plan intent or a sub-agent run releases the Phase 2 gate, and that one response carries the Phase 2 blocks first and the Phase 3 plan after them, each with its test-selection record, under a single Refuted Candidates ledger and a single Verification Integrity section covering the whole response. Audit has no such release and always waits after A4.

Start the first line with `Tested:` when you ran a project check, including a failed check or browser replay. Use `Assessed:` when you ran none. In a combined Standard response, print the identity line once before Phase 2. For manual scenarios, print it once straight after the linked file and its lead line, or its verdict and counts.

For a PR, give its linked number, target branch and head SHA recorded at intake. On a tested PR, also give the actual checkout commit and whether it had local changes. If it differs from the PR head, flag the mismatch. Without a PR, give the branch, commit and whether the work included uncommitted changes. Identify a detached HEAD or a branch with no commit yet. For unavailable fields, write `unknown` and the reason.

When the Scope-Size Gate applied, open the summary with the slice, the inspected and omitted counts, and `Partial`. Name the highest-risk unverified journeys in chat and the omitted files or areas under `Evidence limit`. Never call the whole change clean or list omitted work as safe to skip.

For named checks only, use the identity line and Standard's Existing-Test Results, Refuted Candidates and Verification Integrity. Include skips, failures and evidence limits. Make no coverage claim and omit unrelated fields.

In every test results table, list cancellations separately from skips in `Unverified scope`. Zero failures cannot establish a pass when cases were cancelled or the command exited unsuccessfully.

### Regression Guard mode

```markdown
Assessed: [revision identity]

## Regression Guards
| Invariant | Current Coverage | Recommended Guard | Owner | Proof Class |

**Test-selection record**
| Disposition | Regression and impact | Current overlap | Stable contract | Level | Evidence status | Owner or path and semantic anchor | Handoff invariant and next check |
|-------------|-----------------------|-----------------|-----------------|-------|-----------------|-----------------------------------|----------------------------------|

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity
- Prior fix evidence: [file, command output, or human-approved record]
- Code and tests read: [list]
- Coverage claim basis: [OBSERVED | INFERRED | UNVERIFIED]
- Proof classes: <N> RUNTIME / <M> CONTRACT-GREP / <K> STATIC / <L> NOT-REPRODUCED
- Evidence limit: [unavailable source, runtime, or tool context]
```

### Fix Replay mode

```markdown
[Tested: or Assessed:] [revision identity]

## Fix Replay
- Claimed fix: [what changed and the failure it is said to fix]
- Recorded reproduction: [source and steps, or `none recorded`]

| Step | Expected | Recorded original | Observed now | Evidence |
|------|----------|-------------------|--------------|----------|

## Existing-Test Results
| Command | Directory | Exit | Pass | Fail | Skip | Unverified scope |
|---------|-----------|------|------|------|------|------------------|

## Verdict
[verified | failed | unverified] - [requested revision and supporting evidence, separate tested checkout result if different]

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity
- Reproduction source: [path or link, or `none recorded`]
- Commands run: [each row in Existing-Test Results, or `none (analysis-only request)`]
- Browser: [browser and mode used, or `not needed` / `blocked: <reason>`]
- Screenshots: [each kept capture's path, with its `meta.json`, or `none needed`]
- Proof classes: <N> RUNTIME / <M> CONTRACT-GREP / <K> STATIC / <L> NOT-REPRODUCED
- Evidence limit: [unreplayed steps, missing tools, or other limits]
```

### Standard mode - Phase 2 output (diff-driven, present at BLOCKING GATE)

```markdown
[Tested: or Assessed:] [revision identity]

## TL;DR  <!-- what changed, what's at risk, biggest testing gaps -->

## Change Risk Map
| File | Lines Changed | What Changed | Risk | Blast Radius | User-Visible Impact | Proof Class |

## Gap Analysis
### Undertested Risks  <!-- Matrix Blocking and High-value pairs -->
| Code Change | Risk | Coverage Depth | Covered By | Gap | Proof Class |
<!-- Unexecuted manual plans stay Coverage Depth NONE (Must test for CRITICAL); list the pending plan in Covered By / Gap without treating it as proof. -->

### Intent vs Reality  <!-- only when a PR, issue, test plan or acceptance criteria state the intent -->
| Expected Behaviour | Observed Code Behaviour | Gap | Risk |

### Misaligned Effort  <!-- test cases that don't match code changes in this branch -->
| Test Case | Maps to Change | Assessment | Proof Class |

**Test-selection record**
| Disposition | Regression and impact | Current overlap | Stable contract | Level | Evidence status | Owner or path and semantic anchor | Handoff invariant and next check |
|-------------|-----------------------|-----------------|-----------------|-------|-----------------|-----------------------------------|----------------------------------|

## Existing-Test Results  <!-- one row per command from Existing-Test Execution; omit the table on an analysis-only request -->
| Command | Directory | Exit | Pass | Fail | Skip | Unverified scope |
|---------|-----------|------|------|------|------|------------------|

## Browser Checks  <!-- one row per affected journey; omit when the change has no browser-visible behaviour -->
| Journey | Page | Steps | Expected | Observed | Evidence | Status |
|---------|------|-------|----------|----------|----------|--------|
<!-- Status: verified | failed | blocked | untested. Evidence: request or screenshot link, or `none`. -->

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity
- Intent spec: [PR/issue/test plan URL or `no-intent-spec`]
- Tests read: [list]
- Tests not read / unavailable: [list or `none`]
- Commands discovered: [test/lint commands found]
- Commands run: [each row in Existing-Test Results, or `none (analysis-only request)`]
- Checks not run: [optional, slow, networked, or credentialed suites skipped and why, or `none`]
- New failures: [failing test and exit status, handed to `/goat-debug`, or `none`]
- Browser: [browser and mode used, or `not needed` / `blocked: <reason>`]
- Screenshots: [each kept capture's path, with its `meta.json`, or `none needed`]
- Runtime execution by others: [who ran what, or `none observed`]
- Coverage claim basis: [OBSERVED | INFERRED | UNVERIFIED]
- Proof classes: <N> RUNTIME / <M> CONTRACT-GREP / <K> STATIC / <L> NOT-REPRODUCED
- Analysis confidence: [HIGH | MEDIUM | LOW] - [rationale]
- Evidence limit: [diff/files read and any unavailable runtime/tool context]
- Assessed by: [agent]
```

### Standard mode - Phase 3 output (after the Phase 2 gate is approved or auto-released)

When the gate auto-released, the Phase 2 blocks above already appear in this same response; emit
this plan after them and do not repeat the ledger or the integrity section. Add this template's
`Changes by` and `Testing by` lines to that one integrity section. Also omit this
template's `Misaligned effort` section, because the Phase 2 blocks already contain it.

```markdown
[Tested: or Assessed:] [revision identity]

## Targeted Testing Plan
### Must test before shipping  <!-- Matrix Blocking pairs, highest risk first; include manual steps, failure symptoms, time, proof class -->
### Should test if time allows  <!-- Matrix High-value pairs, highest risk first; include proof class -->
### Already covered  <!-- BEHAVIOURAL Defer pairs at any risk; name the covering test and any required check still to run; include proof class -->
### Safe to skip  <!-- Other matrix Defer pairs; include rationale and proof class -->
### Misaligned effort  <!-- Evidence-backed test-to-risk mismatches, or `none found` -->

**Test-selection record**
| Disposition | Regression and impact | Current overlap | Stable contract | Level | Evidence status | Owner or path and semantic anchor | Handoff invariant and next check |
|-------------|-----------------------|-----------------|-----------------|-------|-----------------|-----------------------------------|----------------------------------|

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity

- Changes by: [agent/developer]
- Testing by: [who executes]

## Flow Diagram  <!-- on request or when branches make the steps hard to follow. Use Mermaid flowcharts with 8-15 nodes, happy path first, and gap status per node. -->
```

### Audit mode (no diff - A1–A4 shape)

```markdown
[Tested: or Assessed:] [revision identity]

## TL;DR  <!-- which files carry load-bearing behaviour, coverage shape, biggest gaps -->

## Scope
<!-- Declared boundary from A1: directory, module, or risk class. -->

## Inventory and Risk Ranking
| File | Role | Inspection Priority | Proof Class |
<!-- Roles: load-bearing / interface boundary / integration glue / UI / support -->

## Coverage Analysis
| File | Behaviour / Invariant | Risk | Test file | Coverage | Notes | Proof Class |
<!-- Coverage: NONE | STRUCTURAL | PARTIAL-BEHAVIOURAL | BEHAVIOURAL (unexecuted manual plans stay NONE, Blocking for CRITICAL; note pending plan in Notes) -->

## Gap Report
### Blocking gaps  <!-- Matrix Blocking pairs; each item includes proof class -->
### High-value additions  <!-- Matrix High-value pairs; each item includes proof class -->
### Defer  <!-- Matrix Defer pairs; each item includes proof class -->
### Misaligned effort  <!-- Evidence-backed test-to-risk mismatches, or `none found` -->

**Test-selection record**
| Disposition | Regression and impact | Current overlap | Stable contract | Level | Evidence status | Owner or path and semantic anchor | Handoff invariant and next check |
|-------------|-----------------------|-----------------|-----------------|-------|-----------------|-----------------------------------|----------------------------------|

## Existing-Test Results  <!-- only when the user asked for a run; otherwise omit the table -->
| Command | Directory | Exit | Pass | Fail | Skip | Unverified scope |
|---------|-----------|------|------|------|------|------------------|

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity
- Intent spec: [audit scope rationale or `no-intent-spec`]
- Tests read: [list]
- Tests not read / unavailable: [list or `none`]
- Commands discovered: [test/lint commands found]
- Commands run: [each row in Existing-Test Results, or `none` when no run was requested]
- Checks not run, new failures, browser and screenshots: [the Standard Phase 2 lines, only when a run was requested]
- Coverage claim basis: [OBSERVED | INFERRED | UNVERIFIED]
- Proof classes: <N> RUNTIME / <M> CONTRACT-GREP / <K> STATIC / <L> NOT-REPRODUCED
- Analysis confidence: [HIGH | MEDIUM | LOW] - [rationale]
- Evidence limit: [files read and any unavailable runtime/tool context]
- Assessed by: [agent]
- Would-be testers: [who executes once gaps are filled]

## Flow Diagram  <!-- on request or when branches make the steps hard to follow. Use Mermaid flowcharts with 8-15 nodes, happy path first, and gap status per node. -->
```

### Audit post-gate plan (after A4 approval)

```markdown
[Tested: or Assessed:] [revision identity]

## Targeted Testing Plan
### Blocking gaps
### High-value additions
### Defer
### Misaligned effort

**Test-selection record**
| Disposition | Regression and impact | Current overlap | Stable contract | Level | Evidence status | Owner or path and semantic anchor | Handoff invariant and next check |
|-------------|-----------------------|-----------------|-----------------|-------|-----------------|-----------------------------------|----------------------------------|

## Refuted Candidates
| Claim | Why Excluded | File | Semantic Anchor | Evidence Quality | Evidence Method | Evidence Summary | Command | Exit Code | Excerpt |
|-------|--------------|------|-----------------|------------------|-----------------|------------------|---------|-----------|---------|
<!-- One row per `kill as false positive`; write `None` when there are no rows. Use `-` for optional fields, including File and Semantic Anchor when a command is the only evidence. -->

## Verification Integrity
<!-- Preserve A4 evidence limits; name test executors. -->
```

## Short Reply

For a person when Standard pauses at Phase 2. Keep it within 250 words, not counting command lines and their reported results. Write short paragraphs without tables, in this order:

1. The identity line.
2. Any failed check, then the main risk. Name the highest-risk untested behaviours and what could break for whom. Group imports or construction alone with untested behaviour and explain the missing assertion.
3. When there is a gap, the one check most worth doing, with its steps and the expected result.
4. Each command run, with its exit status and its pass, fail and skip counts, or `Commands run: none (analysis-only request)`. When checks were wanted but could not run, write `Commands run: none` and what stopped them.
5. When the change is visible in a browser, each browser journey you ran: its page, what you saw and `verified` or `failed`, with a link to each kept screenshot or GIF.
6. What stays unverified, including skipped or cancelled cases, omitted scope and each journey left `blocked` or `untested`, with its reason.
7. The gate's question.

Verified journeys can share a sentence, and so can unrun journeys with the same reason.

With no gap, say what was checked and why nothing surfaced. Never invent work for a clean change. Never drop a failed check, blocker or doubt to fit the limit.

On request, give the full Phase 2 template from the evidence already gathered, without running anything again.
