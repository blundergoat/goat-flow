---
goat-flow-reference-version: "1.22.0"
---
# GitHub bug issues

Use this playbook to draft a GitHub bug description or hand investigation findings to the developer who will decide what to do next.

## Availability Check

Draft from the bug report, reproduction attempts and diagnostic evidence already available. No CLI is required to prepare the text. Post to GitHub only when the user asks you to publish it and disclosure is permitted. By default goat-flow's hook refuses `gh issue create`, so give the user the title and text to post. A comment with `gh issue comment` works. For an external vulnerability report, use [private triage](./vulnerability-report-triage.md) before drafting or saving anything. If the report mixes ordinary and confidential findings, use this guide only for the parts cleared for that audience.

## Project Authority

Project conventions govern the issue layout. When no template covers all four topics, use the defaults below for the missing fields. Current instructions and accepted architecture take precedence. Formatting conventions cannot weaken safety, verified facts, evidence requirements or verification gates.

## Issue title and description

Name the failing behaviour in the title. Add the exact prefix `Production Error: ` only when evidence confirms the failure occurred in production.

Format `@`-prefixed package names, decorators, and doc tags as code because a bare `@name` can link to a GitHub account and notify it in issues, pull requests, and comments.

Use these four headings by default. If the project's template already covers the topics, use its fields. Add any missing topic once.

| Heading | What to write |
|---|---|
| Problem | State what happened and under which conditions. Include the visible error when it identifies the failure. |
| How is it a problem for users? | Name the affected users and what they lose, cannot do or have to repeat. |
| Expected behaviour | Describe what those users should see or be able to do under the same conditions. |
| How to reproduce | Give the version and environment, such as the browser, operating system or deployment. Then give the starting state, ordered steps and observed result. If reproduction failed, distinguish the reported steps from what you tried and name the missing evidence. |

## Investigation depth

Trace the failing path far enough to explain how it produces the symptom or identify the check that would distinguish the remaining causes. Reproducing a symptom establishes what happens. Confirming a cause also requires evidence connecting the mechanism to that result. In `goat-debug`, complete the applicable diagnosis steps through D2 and keep the original reproduction, competing hypotheses, checks, results and limits for the handoff.

## Investigation comment

Start with `## Investigation notes`. Use these fields in order and leave out personal introductions and agent attribution.

- **Summary** - Give the cause or leading hypothesis and estimated fix size in one sentence. Use **small**, **medium** or **large** when the evidence supports it. Use **unknown** when it is too early to size the fix.
- **Related GitHub issue** - Link the issue and commit that introduced the behaviour when known. Omit the field if neither is known.
- `### Root cause` - Explain why the observed conditions produce the failure. Use `### Likely cause` while any essential link is unconfirmed. If two causes still fit, name both briefly and give the next check that would distinguish them. Use a before-and-after flow when it makes the explanation clearer. Give each change a descriptive name.
- **Evidence** - Cite the few results and code references that support the explanation. Pair each relevant file with a function, unique string or other searchable anchor.

For the initial investigation handoff, add a fix suggestion only when the change is small and clear. Limit it to one sentence naming the likely change and where it belongs. Once the developer requests implementation planning, use `goat-plan` to write concrete tasks with targets and observable outcomes. Include verification steps that replay the original failure and state the expected result.

### Full diagnostic evidence

Withhold confidential evidence even in collapsed details. Anyone who can read the issue can expand them. If the diagnosis cannot be shared safely, keep it in the private handoff.

For ordinary bugs, end the **same comment** with a collapsed section containing the full diagnostic evidence. Include the original and reduced reproductions when available, the hypotheses tested, the commands or checks and their results, and any remaining gaps. Preserve the distinction between reported, observed and inferred findings. Redact sensitive values throughout the comment, including inside the collapsed section.

Illustrative Markdown shape:

```markdown
<details>
<summary>Full diagnostic evidence</summary>

[Original steps, inputs, expected and actual results]
[Hypotheses, checks, supporting or contrary evidence, and unresolved questions]

</details>
```

Before handing over the draft, read it with the details collapsed. The developer should be able to identify the impact from the description and the cause, uncertainty and fix size from the comment. Expand the details and verify that the evidence needed to review the diagnosis is present. [GitHub's collapsed-section syntax](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/organizing-information-with-collapsed-sections)

## Saving a report

Keep confidential evidence out of the saved report, its filename and the index. Redaction alone cannot authorise disclosure. If nothing can be shared, skip the report and index entry.

Save findings inside the selected plan when its milestones depend on them, so the developer can review the original failure beside the fix. Findings qualify when they say what was checked and what it showed, or which evidence is still missing; a symptom alone does not. Resolve the selected project and plan before choosing a filename; without a selected plan, keep the draft inline. A plan without an `investigation-notes/` folder gets one only when the user asks to adopt that layout; until then, put the findings in the milestone or reply.

**Name.** Inspect the plan's existing notes, then use `investigation-notes/<issue-number>.md` when the issue is known and a short, non-sensitive bug slug otherwise.

- Keep the established filename when a slug later gains an issue number; record the number inside the report.
- When two repositories share an issue number, use a repository-qualified slug such as `<repository>-<issue-number>.md`.
- Never reuse the index `README.md` or another bug's file. For a bug already reported in another plan, link that report instead of copying it.

**Contents.** Record the source repository and issue when known, and who supplied each finding. Use the investigation comment's fields: summary, root or likely cause, competing explanations, evidence with searchable anchors and the next check. Keep reported steps, attempted reproduction, expected result and observed result apart. Link evidence files, and review attachments separately before sharing them.

**Save.** Draft in memory and use the version-matched redactor; it creates the file and refuses an existing file.

1. From the selected project, send the draft on standard input to `goat-flow redact --output <report-path>`. With no input it saves an empty report. From another checkout, pass the project and an absolute path: `goat-flow redact <project> --output <absolute-report-path>`.
2. Read the saved report and confirm it holds the complete scrubbed draft.
3. Scrub the index row through `goat-flow redact` without `--output`, which prints scrubbed text, then add one relative link under `Note | What it answers | Read when` in `investigation-notes/README.md`. Create a missing index the same way. In an existing index, keep unrelated rows and put the header and each row on their own lines.

**Retry and recovery.**

- A retry with unchanged findings reuses the report; the refused second save leaves its bytes untouched.
- If a save stopped before indexing, add the missing row without rewriting the report.
- If the redactor is unavailable or fails, or another writer may be changing these files, keep the draft inline, change no file and add no link.
- Edit the index only while no other writer is changing it. This is coordination by convention, not an atomic multi-file write.

**Revision.** Saving without a revision request only creates or reuses a report. When later findings differ materially, name what is stale and ask before revising. For an authorized revision, confirm the bug identity, read the original, scrub the replacement through `goat-flow redact` without `--output`, and check the original is unchanged since your read. Then write it at the same path and keep the existing index link. Without authorization, keep the original and present the new findings inline.

## Examples from goat-flow

These excerpts put a reported goat-flow 1.16.0 bug into the handoff format. The original report gives the reproduction. The maintainer's follow-up confirms the cause and records the later fix verification. [Bug report #63](https://github.com/blundergoat/goat-flow/issues/63) · [Maintainer's investigation and verification](https://github.com/blundergoat/goat-flow/issues/63#issuecomment-5860986493)

### Issue description example

**Problem** - The content audit reports dashboard-view drift in projects without a dashboard.

**How is it a problem for users?** - Maintainers get a warning about views their project does not ship.

**Expected behaviour** - A project with neither dashboard views nor a documented view inventory gets no dashboard-view warning.

**How to reproduce** - With goat-flow 1.16.0 (operating system not reported), run the content audit against a project without a dashboard directory or view inventory. The output includes `code-map-dashboard-view-drift`.

### Investigation comment example

```markdown
## Investigation notes

**Summary** - The audit substitutes goat-flow's own dashboard views when it finds none in the target project, and the fix size is unknown.

### Root cause

An empty target view list triggers a fallback to the framework's inventory. The comparison then flags the target's code map for omitting views that belong to goat-flow.

**Evidence** - In the 1.16.0 build, `dist/cli/audit/check-factual-semantic-drift.js` contains the fallback in `readDashboardViewFiles` and the inventory comparison in `driftCodeMapDashboardViews`.

<details>
<summary>Full diagnostic evidence</summary>

- Target state: no dashboard directory and no dashboard inventory in the code map.
- Reported command: `goat-flow audit . --agent <any> --check-content` from the target project.
- Observed finding: `code-map-dashboard-view-drift`. The target view search returned no files, but the comparison received the framework's view names.
- The maintainer independently reproduced the warning with the published 1.16.0 checker.

</details>
```
