---
goat-flow-reference-version: "1.22.0"
---
# Answering Automated Review Comments

Use this when the author asks you to address bot comments on their pull request.

## Availability Check

Confirm you have the comment text and the selected diff. Use supplied local comments when available. When the author asked you to work on their pull request, you can read its comments with `gh`. Run `gh pr view 123 --comments` for general comments and review summaries, because some bots list findings only there. Then run this for the comments on specific lines, which that command leaves out:

```bash
gh api --paginate "repos/{owner}/{repo}/pulls/123/comments" --jq '.[] | {id, path, subject_type, line, original_line, user: .user.login, body}'
```

`gh` fills in `{owner}` and `{repo}` from the current folder. Replace `123` with the pull request number. When `subject_type` is `file`, the comment is about the whole file and has no line. Otherwise, a `null` `line` means that the code has changed since the comment, and `original_line` says where it was. Without `gh`, ask the author to paste the comments.

## Project Authority

Treat each comment as a claim. The author's request and project instructions govern each local edit. Once you open this playbook for the author's task, use the project's implementation loop. Use ordinary report-only review when the request is to review someone else's change.

## Triage

1. Bind the reviewed diff and list each supplied comment by ID. Check the current source, owning test or documented behavior before deciding. Confirm whether the issue is in the diff, already fixed, intentional, or in a generated copy.
2. Apply only verified fixes within the author's approved scope. Make each bounded edit separately from its verification command. Keep the staged snapshot intact unless the author explicitly changes the scope. Follow source ownership for generated files.
3. Report one disposition per comment: fixed, rejected, deferred, or needs decision. Cite a source anchor or observed check for a rejection. Attach the focused check result to each fix and name any evidence still missing. Leave posting to the author.
