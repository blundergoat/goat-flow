# Prompt: Create .goat-flow/learning-loop/lessons/

Paste this into your coding agent to create the lessons file for the
learning loop. Lessons capture behavioural mistakes made by the agent so
the same failure mode does not repeat.

---

## The Prompt

````
Create or update .goat-flow/learning-loop/lessons/ for this project.

This directory is for behavioural mistakes by the agent, not ordinary product
bugs. Add entries only after a real mistake or correction happened.

Use category bucket files, not one giant log and not one file per incident.
Examples: `.goat-flow/learning-loop/lessons/verification.md`, `.goat-flow/learning-loop/lessons/workflow.md`,
`.goat-flow/learning-loop/lessons/coordination.md`.

If a matching bucket does not exist, use this template. Replace the sample
`last_reviewed` value with the date you reviewed the bucket.

```markdown
---
category: verification
last_reviewed: 2026-12-12
---

## Lesson: [Short title]
**Created:** YYYY-MM-DD
**Severity:** SECURITY | CORRECTNESS | INTEGRATION | PERFORMANCE | STYLE (optional; only when incident evidence supports it)
**Enforced-by:** `path/to/verified-guard` (search: `semantic anchor`) (optional)
**Decision changed:** [the future agent decision this evidence changes]
**Trigger phase:** READ | SCOPE | ACT | VERIFY (optional)
**Caught at:** READ | SCOPE | ACT | VERIFY (optional; use only when different)
**What happened:** [real mistake and impact]
**Evidence:** `file` (search: `semantic anchor`) - [what was found] (required for code-specific lessons; use grep-friendly anchors, not line numbers - see ADR-024)
**Prevention:** [action that would have prevented the mistake]

## Pattern: recurring theme
**Created:** YYYY-MM-DD
_Entries: [optional related titles]_

Short synthesis of the repeated failure mode and the guardrail it implies.
```

If .goat-flow/learning-loop/lessons/ already exists:
- Keep existing entries intact
- Add the new entry to the most relevant category bucket
- Split a bucket when it grows too large (roughly >200 lines or >10 entries)
- Update Pattern entries only when there are repeated themes worth extracting

RULES:
- Do NOT invent entries
- Do NOT log ordinary code defects unless the agent behaviour caused them
- A failed command or check alone is neither a harness failure nor grounds for a lesson; log one only when an agent decision caused the failure or mishandled its result
- Prefer one concrete lesson per entry over a vague umbrella statement
- Keep the Prevention action-oriented and enforceable
- For repeat entries, classify severity from the recorded impact, never from incident count; leave it absent if impact is unclear. SECURITY covers secret exposure or safety-control bypass, CORRECTNESS wrong results or data loss, INTEGRATION broken contracts or cross-surface drift, PERFORMANCE measured time or resource cost, and STYLE naming or readability alone.
- Add Enforced-by only for a shipped hook, deny rule, audit check, or contract or integration test verified against the failure; cite its real path and semantic anchor. The link removes the entry from the human stats action list, not from complete JSON. Resolve it only after human review confirms the guard makes recurrence mechanically impossible.
- `Trigger phase` names the earliest phase where retrieval can prevent the failure, not where the failure surfaced; use optional `Caught at` when those phases differ
- Real example: `Isolated fixtures must create every dependency they assert` uses `Trigger phase: ACT` because fixture construction prevents the failure and `Caught at: VERIFY` because the missing dependency surfaced during proof
- Use the current repo format, not a temporary AI-generated placeholder

VERIFICATION:
- Verify .goat-flow/learning-loop/lessons/ exists
- Verify the bucket frontmatter has `category:` and a valid `last_reviewed: YYYY-MM-DD` on or after the newest entry date
- Verify every new entry has `## Lesson:` or `## Pattern:` plus Created/What happened/Prevention
- Verify no fabricated entries were added
````
