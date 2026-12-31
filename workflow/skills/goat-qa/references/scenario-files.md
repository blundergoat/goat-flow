---
goat-flow-reference-version: "1.22.0"
---
# goat-qa Scenario Files

Read this reference when the request asks for manual test scenarios to approve, or for manual testing of a change. It replaces Phase 3. The run writes a ranked list for the tester to approve, tests only the approved rows, then writes a results file that pastes into the issue. Every other request keeps the skill's usual output.

> **Illustrative templates - input/output shape only; never evidence.** Bracketed text is a placeholder for the current run's facts.

## Rules for Both Files

- **Location:** when the request names a plan, that plan's folder; otherwise `.goat-flow/scratchpad/<issue-or-branch>-<short-name>/`. Update an existing `SCENARIOS_PLAN.md` in place. Never overwrite a results file: the first test run writes `SCENARIOS_TESTED.md`, and each later run writes the name for its round, `SCENARIOS_TESTED_r2.md`, then `SCENARIOS_TESTED_r3.md`. Create each result exclusively. If that name is taken, advance to the next round.
- **Kind:** gitignored working files, not narrative records, so the redactor does not apply. Follow `references/manual-testing.md` → Sensitive Data.
- **Wording:** read `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` before writing either file. Run no other skill. The playbook governs the text that fills a template; the template's own words stay as written: its headings, lead line, `Approved` line and column names.
- **Cells:** Every table cell holds 15 words or fewer. What a row needs or changes goes in its `Setup` cell, how it will run goes in the plan file's setup note and steps, and other detail goes in the chat reply.
- **IDs:** `S1`, `S2` and so on for scenarios, and `P1`, `P2` for checks a person must make, fixed at the first draft and kept in both files. Never `#1`: an issue comment turns it into a link to another issue.
- **Chat reply:** open with a link to the file, then a plan's lead line, or a result's verdict and counts. The `Tested:` or `Assessed:` identity line comes straight after them, not first. Aim for 250 words or fewer for a small plan. Never drop a blocker, an evidence limit, a doubt or what an approval covers to save space. Leave the risk map, selection record, Refuted Candidates and Verification Integrity out, and offer them. Give them on request from the evidence already gathered. A headless run adds them.

## Before Approval

1. Run Phases 1 and 2 without asking whether to continue to Phase 3: the approval stop replaces that question and the Short Reply. Existing automated checks may run under `references/execution.md`. Send no request to the site, open no page and change no data until rows are approved.
2. Read the pull request or issue for the developer's own test notes. With none, proceed.
3. List a scenario only when existing coverage does not already prove it. Leave out a check the developer's notes show was already run, as `Already covered`. Keep it only for a named behaviour that run did not exercise, and write the row to test that behaviour. "Not independently observed" and "no evidence kept" are not gaps. An unexecuted written plan is not `Already covered`; credit a documented prior run only for the named behaviour it actually exercised; never infer coverage of untested sibling behaviour.
4. For every row, state what covers it today and how the developer ran it, or that the developer did not test it if confirmed. Missing notes mean `Unknown`.
5. Put a scenario you cannot run, such as one needing a credential or access you lack, under `A person must test`. Keep it out of the table. A narrower check you can run in its place may take a row; that row ends `Partial` at best, and names the check it stands in for by ID, such as `P1`.
6. Use a file tool to save the Markdown table and run shell checks separately. Write `SCENARIOS_PLAN.md`, then stop. After the identity line, the chat reply gives these, in order:
   - each existing check run, with its exit status and counts, and each required check that failed;
   - each runnable row: ID, `Must` or `Should`, action, minutes, and what it changes or `read-only`. Must rows come first. Keep row details even on long lists;
   - what only a person can test, by ID;
   - the source of the developer's test notes, or that none were found;
   - one line for each question the tester must answer before a row can be written or run, such as which site serves the change;
   - one line for each doubt about intended behaviour found while reading the change;
   - for runnable browser rows, suggest a GIF for narrow layouts and a pass screenshot for a previous visual failure. Neither is approved by default;
   - the question of which rows to test, naming the replies it takes: `all`, `musts`, IDs such as `S1 S3`, or `all but S2`. With no runnable row, say what remains and who does it, and leave this question out.

## `SCENARIOS_PLAN.md`

Order: the lead line, `A person must test`, `The agent can test` with its table, setup note and steps, `Skipped: covered or low value`, then the `Approved` line once the tester replies. The file pastes into an issue comment as it is, so it holds nothing else: no key, and no questions or doubts, which go in the chat reply.

```markdown
# Manual test scenarios: [change title or issue]

[N] scenarios: [n] Must, [n] Should. About [N or low-high] min for the Must rows, [N or low-high] min for all. Assessed [revision identity].

## A person must test (about [N or low-high] min)

- P1: [Scenario] - [what the agent lacks] - about [N] min, or `unknown`

## The agent can test

| ID | Scenario | Priority | Test type | Setup | Est. min | Existing coverage | Why important | Why not skip |
|---|---|---|---|---|---|---|---|---|
| S1 | [Action, then expected result] | Must · 95 | New · API call | None | 1 | None | [What breaks, and for whom] | [Why other coverage is insufficient] |

### Setup

- Build: [build or revision to confirm]
- Browser: [starting state]
- Account: [account or role]
- Start: [where to open]
- Data: [what to use]
- Record: [what to capture]

### S1: [short title]

1. [Action]. Expected: [result].
2. [Action]. Expected: [result].
3. [Action]. Expected: [result].

## Skipped: covered or low value

| ID | Scenario | Reason | Why |
|---|---|---|---|
| S4 | [Action, then expected result] | Already covered | [What already proves it] |

Approved: [S1, S2 (GIF, pass screenshot) on YYYY-MM-DD, limit 10 min]
```

Setup and steps:

- Under `### Setup`, write one labelled bullet per item. Use 15 words or fewer per bullet, including the label. Leave out an item no row needs. When a setup or restoration item applies only to specific rows, tag it with those row IDs (such as `[S2, S3]` or `[S3]`) within the 15-word limit; untagged items apply to every row.
- Each row under `The agent can test` gets a `### S1: [short title]` section, in table order, with numbered steps. Each step gives the action, then the expected result. Two rows on one feature share one section, headed with both IDs, such as `### S2 and S3: [feature]`. In a shared section, prefix every numbered step (including shared setup and restoration steps) with its applicable row IDs in brackets, such as `[S2]`, `[S3]`, or `[S2, S3]`, so any approved row can run on its own. Approving one row never requires running an unapproved row's setup or restoration.
- Steps follow `references/manual-testing.md` → Steps for Human Testers and Sensitive Data. Items under `A person must test` stay one line each.

Column values:

- Priority: `Must` or `Should`, then a score out of 100. Best first; every Must sits above every Should.
- Test type: `New` for behaviour the change adds or `Regression` for behaviour that must still work, then the planned proof: `Browser`, `Command`, `API call`, `Live data` or `Code check`.
- Setup: `None`, or what the row needs or changes on the test site, and that it is restored. Approving a row approves that change.
- Est. min: the agent's testing time for the row: minutes, a `low-high` range when the time is uncertain, or `unknown`.
- Existing coverage: `None`, `Code read only`, `Developer tested (how)`, `Automated test` or `Unknown`. Name coverage of part of the row by the part it covers, never as `None`. `Unknown` is for coverage that reading the tests and notes cannot settle.
  - For `Developer tested (how)`, say who ran the check and how. If a coding agent ran it, write `developer's coding agent` in every `Existing coverage` cell and skipped row’s `Why` that cites that run. Keep that attribution even when the check covers only part of another scenario.
- Reason: `Already covered` or `Low value`.

Matrix Blocking rows are `Must` and High-value rows are `Should`. The score only orders rows inside a tier: higher means more likely broken and more costly when broken. Defer rows go under `Skipped: covered or low value`: `Already covered` when coverage is `BEHAVIOURAL`, at any risk, otherwise `Low value`. Give `Est. min` as a range, such as `8-20`, when a download, a wait or setup could stretch the row; keep a single number otherwise. When any summed row is a range, give that lead-line total as a range: add the lows and the highs separately, counting a single number as both. If several rows share one-time setup, such as an install, name it in the `Setup` of the first row that needs it and add its time to that row's `Est. min`; each lead-line total is the sum of its rows and nothing else. Total the `A person must test` heading the same way from its items, and leave the bracket off when an item is `unknown` or the list is `None`. Write `None` under that heading when nothing needs a person; never drop the heading.

When the Standard Scope-Size Gate applies, rank the slice and continue. Open the lead line with `[N] scenarios for [slice]:` so a pasted list says what it covers. Name the omitted scope in chat, prioritising high-risk unverified journeys.

## After Approval

1. Write the `Approved` line as the plan file's last line: the rows, each GIF or passing screenshot requested for a row, and any time limit. Include captures asked for in the first request. A later session tests from that line, and a plan file without one is not approved. `S2 with a GIF` approves only `S2`. `all, GIF for S2` approves every row the agent can test and records only `S2`. A capture request adds no row and grants no new access.
2. Before testing, pick the lowest round whose results file and `evidence/r<N>/` folder are both free. Use it for both, even when no capture is planned. In a named plan, the round names only the results file; captures use the plan folder in Screenshot Evidence rule 1. Otherwise claim the round first: create `evidence/`, then run `mkdir evidence/r<N>` without `-p`. If that folder exists, pick again. Test only approved rows, Must before Should, following `references/execution.md` → Browser Checks and `references/manual-testing.md`. When only a subset of a shared section is approved (such as `S2` alone from `### S2 and S3`), run only setup, numbered, and restoration steps tagged for an approved row (or setup and restoration that clearly apply to every row) and skip every step tagged solely for unapproved rows. In a saved plan, a single-row section needs no bracketed tags. If ownership of a shared step, setup item, or restoration step is unclear, ask the tester before running that step.
3. After a row fails, test every row that does not depend on it. Mark each dependent row `Blocked` with the reason.
4. Take one full-viewport screenshot for each failed row tested in a browser, under `references/execution.md` → Screenshot Evidence, and name it with its full sanitized page URL in `SCENARIOS_TESTED.md` and the chat reply. Take no others unless the `Approved` line asks. Record a GIF only for a row that line names, following `.goat-flow/skill-docs/playbooks/manual-test-gif.md`. Never repeat an action for a capture. Number the evidence on each kept screenshot as Screenshot Evidence rule 3 says. A blocked, partial or unrun row never gets a numbered image. Keep a screenshot requested for that row plain.
5. Write the results file for the round picked in step 2: `SCENARIOS_TESTED.md` for round 1, otherwise its numbered name. Give the time testing took in the chat reply only.
6. Open the chat reply with the linked results file and one verdict:
   - `Failed` when any approved row failed.
   - `Incomplete` when none failed but a row is blocked, partial or not run, or no row was tested.
   - `Passed` only when every approved row ran in full and passed.

   Put any shipping blocker straight after the verdict. A failed required check goes beside the verdict. Follow with counts, identity, build and restoration details. The verdict covers the approved rows and never approves a release.
7. Then sort what is left under these labels. Give each item a short reason, its next check and its evidence, and leave out an empty label:
   - **Fix before shipping** - a failure known to break the change or harm its users.
   - **Can wait** - a finding with a known, minor effect.
   - **Impact unknown** - a finding whose effect the evidence does not settle.
   - **Still open** - blocked, partial and unrun rows, what a person must test, and anything else unverified.
8. Call a failure `new` or `pre-existing` only from a comparable result for the same check and conditions; otherwise write `unknown`. For unknown origins, name the missing evidence. Offer a comparison only if attribution affects shipping or ownership. Never switch revisions or run extra checks for attribution without approval. A pre-existing failure can still block shipping.

## `SCENARIOS_TESTED.md`

Copy the exact `Approved:` line used for this round from the plan. Keep that record even when a later round changes the plan.

Order: result line, tester and browser, approval, failures and findings, the table, details for each failed row, `A person must test`, not tested, data restored. The file pastes into an issue comment as it is: name no local path, and leave out Refuted Candidates and Verification Integrity.

```markdown
# Manual test results: [change title or issue]

[N] of [N] approved scenarios tested on [branch or build], YYYY-MM-DD: [n] passed, [n] failed, [n] blocked, [n] not run, [n] partial.

Tested by: [person or agent that ran this round] · Browser: [browser name and mode, or none]

Approved: [exact approval for this round]

## Failures and findings

- S1 failed: expected [value], observed [value]. [Fix before shipping, Can wait or Impact unknown]: [reason]. Origin: [new, pre-existing or unknown]. Next: [check or decision needed]
- Noticed: [something seen outside the approved rows, and whether it predates the change when known]

## The agent tested

| ID | Scenario | Test type | Existing coverage | Why important | Outcome | Observed |
|---|---|---|---|---|---|---|
| S1 | [Same wording as the plan] | New | None | [Same wording as the plan] | ❌ Fail · API call | [What was seen instead] |
| S2 | [Same wording as the plan] | New | Automated test | [Same wording as the plan] | 🚫 Blocked · [what blocked it] | - |
| S3 | [Same wording as the plan] | Regression | Code read only | [Same wording as the plan] | ✅ Pass · Browser | [What was seen] |

## S1: [short title]

- Steps: [what was done]
- Expected: [value]
- Observed: [value]
- Evidence: [output line, or screenshot or GIF name - page URL]

## A person must test (about [N or low-high] min)

- P1: [Same wording as the plan]

## Not tested

- [One unapproved row or other check a reader might assume ran] — Next check: [access needed, action to take and result to verify]

Test data restored: [what was restored | nothing was changed]
```

Give each item under `Not tested` its own next check. For a repeat, describe how to run the check again even if you cite an earlier result. Write `None` if nothing remains.

Beside each screenshot or GIF in the results, add `Shows: [the visible evidence for this result]`. The file must make sense without the image, so explain the result there too. If a requested capture is missing, keep the row's outcome and add `- Evidence missing: S2 GIF, [reason]` under `Failures and findings`.

An approved row keeps its ID and scenario wording. `Test type` keeps `New` or `Regression` alone, because `Outcome` carries the proof that was used. `Observed` says what the agent saw, so a Pass shows its evidence; a row that did not run takes `-`. Pair every screenshot named anywhere in `SCENARIOS_TESTED.md` (failed-row `Evidence`, `Failures and findings`, or any extra requested capture), and every GIF, with the full sanitized tested page URL beside it (scheme, host, and path, redacting sensitive path or query values and stripped of credentials, tokens, or session IDs). Keep local filesystem paths out of the file; page URLs belong in it because screenshots do not show the browser address bar. `A person must test` repeats the plan's heading and items. Write `None` under `Failures and findings` when there is nothing to list. Each row takes one outcome, followed by the proof surface or the reason:

- `✅ Pass` - the approved check ran and matched the expected result.
- `❌ Fail` - it ran and did not match. Give steps, expected, observed and evidence under the table.
- `🚫 Blocked` - it could not run. Name what blocked it.
- `➖ Not run` - not reached. Give the reason, such as the time limit.
- `🟡 Partial` - only part ran, or the row is a narrower check standing in for the real one. Name the part not run. Never report a narrower check as Pass.
