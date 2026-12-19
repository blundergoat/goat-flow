---
goat-flow-reference-version: "1.22.0"
---
# Ticket notes

Use this playbook to draft a ticket note at a delivery stage. Choose kick-off (KO), developer update, walk-through (WT), post-deploy plan, post-deploy result or review summary.

## Availability Check

Draft from the ticket, change, test notes, review or release evidence already supplied. No CLI or access to a live system is required. A request for notes gives no permission to run checks, change a release or contact anyone.

## Project Authority

Project conventions govern the layout. Use the project's template for the requested note, keeping its headings and order. When no template applies, use the defaults below.

Current instructions and accepted architecture take precedence. A template cannot weaken safety, confidentiality, approval or verification requirements. Preserve verified facts, the review's actual verdict and the limits of the evidence in either layout.

For a new bug description or an investigation handoff, use [GitHub bug issues](./github-bug-issues.md). To address bot comments on the author's pull request, see [Answering automated review comments](./answering-review-comments.md).

## Draft the requested note

Choose one section below. A walk-through describes the change for the team reviewing the ticket. A review comment based on a saved review uses **Review summary**. Keep the request's stage even when the source includes material for other stages.

Use each bold field name in that section as a `##` heading, verbatim and in order. Start with the first field, without a title or introduction. The post-deploy plan uses environment names instead. The review summary starts with the verdict.

Use plain, short sentences. Report what the evidence establishes, identify who observed it and separate it from work still planned. If a field has no evidence, say what is unknown or write “None recorded”. Put questions in the draft when the available facts are enough to write it. Ask first only if a missing fact prevents a responsible draft.

## Kick-off (KO)

- **Requirement** — Describe the outcome the ticket asks for and the limits of the change.
- **Impact to the user** — Name the affected users and what they can or cannot do today.
- **Proposed fix** — Explain the proposed change and what still needs a decision.
- **Testing before release and after deploy** — Separate the checks that can run before release from those that need a deployment. Give the expected result of each.
- **Notes and dependencies** — List prerequisites, decisions and owners when known.

## Developer update

- **What changed** — Name the behaviour that changed and the evidence for it.
- **What needed no change** — Identify anything investigated that already met the requirement and why.
- **Follow-up** — State what remains, who can act and what would close it.

## Walk-through (WT)

- **What changed** — Explain the user journey and its new outcome. Keep steps short enough for someone to follow.
- **Changed since kick-off** — Compare with the agreed approach. If the kick-off notes are missing, say so. Do not infer agreement from the code.
- **Testing** — For each check in the developer's notes, identify who or what ran it, how it ran, what it proved and what remains unverified. Distinguish a developer's own checks from their coding agent's checks and from your observations. A coding agent's result never waives further testing. A local calculation cannot establish what an external service recorded.
- **Questions for the developer** — Ask about unresolved differences between the ticket, implementation and observed results. Include the consequence of each gap.
- **Post-deploy checks** — Give the remaining checks and expected outcomes for the relevant environments. Keep them separate from completed tests.

## Post-deploy plan

Use one `## [environment name]` heading per environment in release order. Restart the numbered list under each heading. Use no other sections.

Give each check an action and an observable expected outcome. Include the relevant release details, permissions, restrictions and what to record. Say when to stop or escalate if a result differs. Keep checks that need test data or write access in environments where they are authorised. If the environment is unknown, ask for it.

## Post-deploy result

- **Summary** — State what the observations confirm and what remains open. A plan alone supplies no result.
- **Environment** — Identify where and when the observation was made and which release it covers, if known.
- **Sample** — Describe what was checked, the sample size or scope, the expected and observed results, and the limits of that evidence.
- **Ongoing monitoring** — Name the signal to watch, who will check it and when to act, where supplied. Leave missing ownership explicit.

## Review summary

Copy the saved review's Ship Verdict word for word as the first line of the comment, before any heading. If the verdict is absent or conflicting, ask for the authoritative review. Never assign a new verdict.

Use the three headings below with at most three bullets under each. Base each answer on the saved review. Qualify only the answer affected by a finding. State the finding, its impact and the condition for resolving it there. Preserve any limits on what the reviewer examined. A positive answer on one point cannot give unconditional approval to a change with outstanding conditions.

- **Does the change solve the ticket?** — Connect the reviewed behaviour to the requested outcome.
- **Does it follow the project's standards?** — Name the relevant standard and any departure the review identified.
- **Does it avoid unnecessary complexity?** — Explain what the review found about the approach and any simpler option it identified.

End with the full review in a collapsed block when the destination supports it. Keep the review verbatim where safe to share. If part is confidential, omit it and state the limit outside the block. Collapsing text does not make it private.

```markdown
<details>
<summary>Full review</summary>

[Review text cleared for these readers]

</details>
```

## Check the draft

Verify the field order, claims, names, figures and follow-up against the supplied material. Resolve any mismatch between the summary and the saved verdict. Keep unverified outcomes open and leave out unsupported claims and promises of later attachments. Return only the draft for the person to paste.
