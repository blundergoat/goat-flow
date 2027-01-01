---
goat-flow-reference-version: "1.22.0"
---
# goat-critique Questions, Reply and Planning Intake

Read **Questions During a Critique** when a critique asks the user anything, **Final Reply** when it writes the report and **Check the Wording** for both. Read the other sections when goat-critique selects planning intake: a request to be interviewed for a plan, or to check an existing plan. Intake asks the user to settle open choices and hands the answers to goat-plan. It spawns no critics, gives no critique verdict and writes no plan itself.

## Choose the Depth

- **Auto (default):** read the request, the brief or plan, and any answers already given. Ask only questions whose answers change scope, behaviour, ordering, proof or authority.
- **Interactive:** when the user asks for a fuller interview, also cover lower-stakes choices, still skipping anything already answered.
- Never open with a question about which depth to use.

## Ask

1. **Select** the unresolved, decision-bearing choices. Skip every point the request, brief, plan or earlier answers already settle. A complete brief can need no questions.
2. **Batch** three to five questions per message, normally five to twenty in total. Use fewer when fewer are open; there is no minimum. When the harness accepts fewer questions per call, use its batch size and keep the same choices.
3. **Shape** each question so it stands alone: three short choices, the recommended one first and marked, and room for the user's own answer. Apply **Check the Wording**, then ask with clickable options through the app's own question tool. Without a question tool, ask the batch in chat.
4. **Respect** an explicit question count or a request for no questions. Never guess a blocking choice to fill the gap; list it as open.
5. **Stop** when the remaining open choices would not change the plan. A preselected or unsubmitted default is not an answer.
6. **No human available** (for example, a sub-agent run): return the current batch as the final answer and stop. Never answer for the user.

## Check an Existing Plan

When the request names an existing plan, check it before asking anything. This is a quick factual pass, not a critique:

- Resolve every cited path and search anchor against the current revision.
- Recompute stated totals from their parts.
- Compare dated facts and named dependencies with today's date and the plan folder.

Report each stale fact with its evidence and leave correct facts alone. When the user requests no questions, list open choices and stop, unless the request already asks for updates and no blocking choice remains; then hand the corrections to goat-plan with the open choices listed. Otherwise, ask about stale facts with the same question shape. If writes are forbidden, do not ask to apply corrections. Otherwise, if the request did not ask for updates, ask whether to apply them. The named plan's files are the only update target.

## Hand Off to goat-plan

When the answers settle the plan, load goat-plan and give it:

- the original request and its destination;
- every restriction the user stated;
- each answered choice;
- each still-open choice, marked open;
- the write authority the request already carries, plus any update the user's reply explicitly approved.

goat-plan selects the mode in Step 0. A named destination alone grants no write authority.

- For an existing plan, hand off a read-only audit for reconciliation (Mode R). Use Named-File Update only for requested edits or corrections the user explicitly approves, limited to the named files.
- For a new plan without write authority, request an inline plan (Mode 2). With write authority, use File-Write and honour any named destination.

Answers to choice questions never widen authority; only an explicit approval in the user's reply adds an update. A plan-only request stops after the plan is delivered, and nothing is implemented.

## Questions During a Critique

A critique asks about its open choices once, before the report, then asks one final question after it.

1. **Select** only choices where another answer would change a recommended edit. Decide housekeeping yourself and note it in the saved record.
2. **Word** each question in 25 words or fewer. Leave out finding IDs, file lists, how you would make the edit and who suggested it.
3. **Offer** two realistic alternatives, then Both, Neither and Skip. Give each alternative one short line saying what the user would get. Vary which alternative comes first from question to question, and mark none as recommended. When Both or Neither would make no sense, such as keep or delete, reword the question so it does. If that fails, leave that option out.
4. **Ask.** Apply **Check the Wording**, then ask through the app's own question tool, with clickable options and room for a typed answer.
5. **Fit the tool.** When it limits options, keep that order and end the question with the choices that did not fit, such as "or type Skip". When it limits questions, send batches until every choice has been asked.
6. **Wait** for every answer. A correction replaces the earlier answer, including after the summary.
7. **Apply** the answers. Both combines the alternatives. Neither drops both and leaves that part as it is. Skip leaves the choice open: list it under Human Decisions with what you assumed.
8. **Summarise** in two or three sentences what the answers have in common and any answer that breaks the pattern, then write the report.

Without a question tool, ask one choice per message in the same shape.

> **Illustrative example - shape only; never evidence.**

```text
Question: When should the export run? (or type Skip)
- On request: always current, but takes a few minutes
- Every night: ready each morning, but can be hours old
- Both
- Neither
```

### Final question

Ask it through the same tool with these labels, never letters: "Make the must-fix changes" (A), "Look deeper" (B), "Run it again" (C), "Leave it as is" (D). Leave out the first when nothing must be fixed or edits are forbidden. When edits are allowed and there are optional changes, end the question with: or type "apply all" to include the optional changes. Say how many there are and that they are described only in the full report. Both, Neither and Skip do not apply here.

If edits are allowed and a plan already covers the must-fix changes, whoever wrote it, the first label is "Start the plan" (A). It hands goat-plan only the milestones that cover those changes, instead of making the changes separately. If other milestones must come first, name them and ask before starting them.

Otherwise, if edits are allowed and more than five changes must be fixed, put "Plan the fixes" first. It hands every must-fix change to goat-plan and writes plan files only.

When nothing was saved, add "Show the full report". Print it when chosen, then ask the final question again.

When the tool limits options, leave out "Run it again" first, then "Look deeper", and end the question with what was left out, such as: or type "run it again".

## Final Reply

The reply is all the user sees in chat. Write it from the finished report, in 200 words or fewer, in this order:

1. **What happened:** If the request asked a question, such as which option is best, answer it first. Then say what was checked, whether it is usable, how many changes are needed and how many are optional. Say which files changed, or that nothing has changed.
2. **What needs fixing:** every must-fix change, most serious first. Give each one sentence of 25 words or fewer saying what is wrong and what it causes. With more than five, use 12 words or fewer for each. The list may take the reply past 200 words. Never drop one to fit. When nothing must be fixed, say that instead.
3. **What you need to do:** the one next step you recommend, in one or two sentences. With more than five must-fix changes, recommend `/goat-plan` so they can be fixed in stages. Name another goat skill when it fits the next step better, such as `/goat-debug` for a bug nobody has explained.
4. **Last line:** the path to the full report.

Leave out finding IDs, severity and proof labels, reviewer names, call counts and hashes. Repeat nothing.

Add a line only when it applies:

- **The request set its own format or length:** it replaces parts 1 and 2. Then give What you need to do, naming each must-fix change in a few words, and the last line. Add any serious point that is unresolved and any part that was not checked.
- **A serious point is unresolved, or a part was not checked:** name it under What happened.
- **A report check still fails:** say what that leaves in doubt on the last line.
- **An earlier critique was compared:** say how many of its problems are fixed and how many remain.
- **A plan already covers the fixes:** say so and recommend starting it.
- **Nothing was saved:** say why on the last line, in place of the path, and offer to print the full report.
- **The request forbade questions:** list each open choice with what you assumed.
- **The request asked about facts:** after the reply, say how many facts still hold, then give each out-of-date one a line with what is true now. These lines do not count towards the 200 words.

> **Illustrative example - shape only; never evidence.**

```text
**What happened**
Three reviewers checked your export plan. It's usable, but 7 things need fixing and 2 more are optional. Nothing has changed. Nobody ran the export, so its speed is unknown.

**What needs fixing**
1. Old exports are deleted first, so a failed run loses both.
2. The nightly run overlaps backups, which can lock the database.
3. Nobody is told when an export fails.
4. The size limit is checked after the upload, wasting an hour.
5. The rollback steps use a script that was removed.
6. Two steps write the same file, so one overwrites the other.
7. The plan never says who may download exports.

**What you need to do**
Let me plan these 7 fixes in stages with `/goat-plan`, starting with the lost exports.

Full report: .goat-flow/logs/critiques/<file>.md
```

## Check the Wording

Before the user sees a batch of questions or the final reply, run `goat-clarity` on that text: load the skill and hand over the text under its **Draft from Another Skill** rule. Use the wording it returns. Keep its summary out of chat.

If its version changes a fact, choice or limit, keep your wording for that sentence. Progress updates do not need this check.

Then compare the final reply with the report. It must name every must-fix change, every serious unresolved point and every part that was not checked. Add anything missing before the report check.
