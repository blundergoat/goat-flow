---
goat-flow-reference-version: "1.20.0"
---
# goat-qa Scenario Files

Read this reference when the request asks for manual test scenarios to approve, or for manual testing of a change. It replaces Phase 3. The run writes a ranked list for the tester to approve, tests only the approved rows, then writes a results file that pastes into the issue. Every other request keeps the skill's usual output.

> **Illustrative templates - input/output shape only; never evidence.** Bracketed text is a placeholder for the current run's facts.

## Rules for Both Files

- **Location:** when the request names a plan, that plan's folder; otherwise `.goat-flow/scratchpad/<issue-or-branch>-<short-name>/`. Update an existing file in place.
- **Kind:** gitignored working files, not narrative records, so the redactor does not apply. Follow `references/manual-testing.md` → Sensitive Data.
- **Wording:** read `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` before writing either file. Run no other skill.
- **Cells:** Every table cell holds 15 words or fewer. Put longer detail under the table.
- **IDs:** `S1`, `S2` and so on, fixed at the first draft and kept in both files. Never `#1`: an issue comment turns it into a link to another issue.
- **Chat reply:** open with the file path and the file's lead line. The `Tested:` or `Assessed:` identity line comes straight after them, not first. Then give the rest of the mode's usual report without its Targeted Testing Plan, which the file replaces.

## Before Approval

1. Run Phases 1 and 2 without asking whether to continue to Phase 3: the approval stop replaces that question. Existing automated checks may run under `references/execution.md`. Send no request to the site, open no page and change no data until rows are approved.
2. Read the pull request or issue for the developer's own test notes. With none, proceed and say so in the lead lines.
3. List a scenario only when existing coverage does not already prove it. Leave out a check the developer's notes show was already run, as `Already covered`. Keep it only for a named behaviour that run did not exercise, and write the row to test that behaviour. "Not independently observed" and "no evidence kept" are not gaps.
4. For every row, state what covers it today and how the developer ran it, or that the developer did not test it.
5. Put a scenario you cannot run, such as one needing a credential or access you lack, under `Needs a person`. Keep it out of the table. A narrower check you can run in its place may take a row; that row ends `Partial` at best.
6. Write `SCENARIOS_PLAN.md`, then stop and ask which rows to test.

## `SCENARIOS_PLAN.md`

Order: lead lines, the `Approved` line, `Needs a person`, the table, `Left out`, open questions, the key.

```markdown
# Manual test scenarios: [change title or issue]

[N] scenarios: [n] Must, [n] Should. About [N or low-high] min for the Must rows, [N or low-high] min for all.
Developer test notes: [found in <source> | none found, so coverage rests on the automated tests].
Reply with `all`, `musts`, IDs such as `S1 S3`, or `all but S2`. No scenario row runs until you reply.

Approved: [not yet | S1, S3 on YYYY-MM-DD, limit 10 min]

## Needs a person

- [Scenario] - [what the agent lacks] - about [N] min, or `unknown`

## Scenarios

| ID | Scenario | Priority | Planned proof | Test type | Setup | Est. min | Existing coverage | Why important | Why not skip |
|---|---|---|---|---|---|---|---|---|---|
| S1 | [Action, then expected result] | Must · 95 | API call | New | None | 1 | None | [What breaks, and for whom] | [Why other coverage is insufficient] |

## Left out

| ID | Scenario | Reason | Why |
|---|---|---|---|
| S4 | [Action, then expected result] | Already covered | [What already proves it] |

## Open questions

- [A question the tester must answer before a row can be written, or `None`]

## Key

- Priority: `Must` or `Should`, then a score out of 100. Best first; every Must sits above every Should.
- Planned proof: `Browser`, `Command`, `API call`, `Live data` or `Code check`.
- Test type: `New` for behaviour the change adds, `Regression` for behaviour that must still work.
- Setup: `None`, or what the row needs or changes on the test site, and that it is restored. Approving a row approves that change.
- Est. min: the agent's testing time for the row: minutes, a `low-high` range when the time is uncertain, or `unknown`.
- Existing coverage: `None`, `Code read only`, `Developer tested (how)`, `Automated test` or `Unknown`.
- Left out reasons: `Already covered` or `Low value`.
```

Matrix Blocking rows are `Must` and High-value rows are `Should`. The score only orders rows inside a tier: higher means more likely broken and more costly when broken. Defer rows go to `Left out` as `Low value`. Give `Est. min` as a range, such as `8-20`, when a download, a wait or setup could stretch the row; keep a single number otherwise. When any summed row is a range, give that lead-line total as a range: add the lows and the highs separately, counting a single number as both. If several rows share one-time setup, such as an install, name it in the `Setup` of the first row that needs it and add its time to that row's `Est. min`; each lead-line total is the sum of its rows and nothing else. Omit `Needs a person` or `Open questions` content by writing `None`, never by dropping the heading.

When the Standard Scope-Size Gate applies, rank the slice and continue: the approval stop replaces the gate's confirmation. Add a `Scope:` lead line naming the slice, and ask about it under `Open questions`.

## After Approval

1. Record the reply in the plan file's `Approved` line: the rows and any time limit. A later session tests from that line.
2. Test only approved rows, Must before Should, following `references/execution.md` → Browser Checks and `references/manual-testing.md`.
3. After a row fails, test every row that does not depend on it. Mark each dependent row `Blocked` with the reason.
4. Take one screenshot for each failed row tested in a browser, under Screenshot Evidence, and name it in the chat reply. Take no others unless asked.
5. Write `SCENARIOS_TESTED.md`. Give the time testing took in the chat reply only.

## `SCENARIOS_TESTED.md`

Order: result line, failures and open decisions, the table, details for each failed row, not tested, data restored. The file pastes into an issue comment as it is: name no local path, and keep Refuted Candidates and Verification Integrity in the chat reply.

```markdown
# Manual test results: [change title or issue]

[N] of [N] approved scenarios tested on [branch or build], YYYY-MM-DD: [n] passed, [n] failed, [n] blocked, [n] not run, [n] partial.

## Failures and open decisions

- S1 failed: expected [value], observed [value]. [Decision needed, or `None`]

## Results

| ID | Scenario | Test type | Existing coverage | Why important | Outcome |
|---|---|---|---|---|---|
| S1 | [Same wording as the plan] | New | None | [Same wording as the plan] | ❌ Fail · API call |
| S2 | [Same wording as the plan] | New | Automated test | [Same wording as the plan] | 🚫 Blocked · [what blocked it] |

## S1: [short title]

- Steps: [what was done]
- Expected: [value]
- Observed: [value]
- Evidence: [output line, or screenshot name]

## Not tested

- [Rows not approved, the Needs a person list, and anything a reader might assume was covered]

Test data restored: [what was restored | nothing was changed]
```

An approved row keeps its ID and scenario wording. Each row takes one outcome, followed by the proof surface or the reason:

- `✅ Pass` - the approved check ran and matched the expected result.
- `❌ Fail` - it ran and did not match. Give steps, expected, observed and evidence under the table.
- `🚫 Blocked` - it could not run. Name what blocked it.
- `➖ Not run` - not reached. Give the reason, such as the time limit.
- `🟡 Partial` - only part ran, or the row is a narrower check standing in for the real one. Name the part not run. Never report a narrower check as Pass.
