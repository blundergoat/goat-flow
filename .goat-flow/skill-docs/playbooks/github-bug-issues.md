---
goat-flow-reference-version: "1.19.0"
---
# GitHub bug issues

Use this playbook to draft a GitHub bug description or hand investigation findings to the developer who will decide what to do next.

## Availability Check

Draft from the bug report, reproduction attempts and diagnostic evidence already available. No CLI is required to prepare the text. Post to GitHub only when the user asks you to publish it.

## Project Authority

Project conventions govern the issue layout. When no template covers all four topics, use the defaults below for the missing fields. Current instructions and accepted architecture take precedence. Formatting conventions cannot weaken safety, verified facts, evidence requirements or verification gates.

## Issue title and description

Name the failing behaviour in the title. Add the exact prefix `Production Error: ` only when evidence confirms the failure occurred in production.

Use these four headings by default. If the project's template already covers the topics, use its fields. Add any missing topic once.

| Heading | What to write |
|---|---|
| Problem | State what happened and under which conditions. Include the visible error when it identifies the failure. |
| How is it a problem for users? | Name the affected users and what they lose, cannot do or have to repeat. |
| Expected behaviour | Describe what those users should see or be able to do under the same conditions. |
| How to reproduce | Give the starting state, ordered steps and observed result. If reproduction failed, distinguish the reported steps from what you tried and name the missing evidence. |

## Investigation depth

Trace the failing path far enough to explain how it produces the symptom or identify the check that would distinguish the remaining causes. Reproducing a symptom establishes what happens. Confirming a cause also requires evidence connecting the mechanism to that result. In `goat-debug`, complete the applicable diagnosis steps through D2 and keep the original reproduction, competing hypotheses, checks, results and limits for the handoff.

## Investigation comment

Start with `## Investigation notes`. Use these fields in order and leave out personal introductions and agent attribution.

- **Summary** — Give the cause or leading hypothesis and estimated fix size in one sentence. Use **small**, **medium** or **large** when the evidence supports it. Use **unknown** when it is too early to size the fix.
- **Related GitHub issue** — Link the issue and commit that introduced the behaviour when known. Omit the field if neither is known.
- `### Root cause` — Explain why the observed conditions produce the failure. Use `### Likely cause` while any essential link is unconfirmed. If two causes still fit, name both briefly and give the next check that would distinguish them. Use a before-and-after flow when it makes the explanation clearer. Give each change a descriptive name.
- **Evidence** — Cite the few results and code references that support the explanation. Pair each relevant file with a function, unique string or other searchable anchor.

For the initial investigation handoff, add a fix suggestion only when the change is small and clear. Limit it to one sentence naming the likely change and where it belongs. Once the developer requests implementation planning, use `goat-plan` to write concrete tasks with targets and observable outcomes. Include verification steps that replay the original failure and state the expected result.

### Full diagnostic evidence

End the **same comment** with a collapsed section containing the full diagnostic evidence. Include the original and reduced reproductions when available, the hypotheses tested, the commands or checks and their results, and any remaining gaps. Preserve the distinction between reported, observed and inferred findings. Redact sensitive values throughout the comment, including inside the collapsed section.

Illustrative Markdown shape:

```markdown
<details>
<summary>Full diagnostic evidence</summary>

[Original steps, inputs, expected and actual results]
[Hypotheses, checks, supporting or contrary evidence, and unresolved questions]

</details>
```

Before handing over the draft, read it with the details collapsed. The developer should be able to identify the impact from the description and the cause, uncertainty and fix size from the comment. Expand the details and verify that the evidence needed to review the diagnosis is present. [GitHub's collapsed-section syntax](https://docs.github.com/en/get-started/writing-on-github/working-with-advanced-formatting/organizing-information-with-collapsed-sections)

## Examples from goat-flow

These excerpts put a reported goat-flow 1.16.0 bug into the handoff format. The original report gives the reproduction. The maintainer's follow-up confirms the cause and records the later fix verification. [Bug report #63](https://github.com/blundergoat/goat-flow/issues/63) · [Maintainer's investigation and verification](https://github.com/blundergoat/goat-flow/issues/63#issuecomment-5860986493)

### Issue description example

**Problem** — The content audit reports dashboard-view drift in projects without a dashboard.

**How is it a problem for users?** — Maintainers get a warning about views their project does not ship.

**Expected behaviour** — A project with neither dashboard views nor a documented view inventory gets no dashboard-view warning.

**How to reproduce** — With goat-flow 1.16.0, run the content audit against a project without a dashboard directory or view inventory. The output includes `code-map-dashboard-view-drift`.

### Investigation comment example

```markdown
## Investigation notes

**Summary** — The audit substitutes goat-flow's own dashboard views when it finds none in the target project, and the fix size is unknown.

### Root cause

An empty target view list triggers a fallback to the framework's inventory. The comparison then flags the target's code map for omitting views that belong to goat-flow.

**Evidence** — In the 1.16.0 build, `dist/cli/audit/check-factual-semantic-drift.js` contains the fallback in `readDashboardViewFiles` and the inventory comparison in `driftCodeMapDashboardViews`.

<details>
<summary>Full diagnostic evidence</summary>

- Target state: no dashboard directory and no dashboard inventory in the code map.
- Reported command: `goat-flow audit . --agent <any> --check-content` from the target project.
- Observed finding: `code-map-dashboard-view-drift`. The target view search returned no files, but the comparison received the framework's view names.
- The maintainer independently reproduced the warning with the published 1.16.0 checker.

</details>
```
