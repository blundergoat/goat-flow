---
goat-flow-reference-version: "1.22.0"
---
# goat-critique Questions, Reply and Planning Intake

Read **Questions During a Critique** when a critique lists its open choices or asks the user anything, **Final Reply** when it writes the report, **Small Fixes** when the request also asks for fixes, **Check the Wording** for questions and the reply and **After the Choice** when the user has answered. Read the other sections when goat-critique selects planning intake: a request to be interviewed for a plan, or to check an existing plan. Intake asks the user to settle open choices and hands the answers to goat-plan. It spawns no critics, gives no critique verdict and writes no plan itself.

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

A critique finishes its report before it asks anything. The user then answers everything in one sitting: each open choice, then the final question.

While you write the report:

1. **Select** only choices where another answer would change a recommended edit. Decide housekeeping yourself and note it in the saved record.
2. **Assume** the answer the evidence best supports and write the report on it. List the choice and the assumption under Human Decisions, marked unanswered. If another answer would change the verdict or which changes must be made, say so there and in the reply.
3. **Word** each question in 25 words or fewer. Leave out finding IDs, file lists, how you would make the edit and who suggested it.
4. **Offer** two realistic alternatives, then Both, Neither and Skip. Give each alternative one short line saying what the user would get. Vary which alternative comes first from question to question, and mark none as recommended. When Both or Neither would make no sense, such as keep or delete, reword the question so it does. If that fails, leave that option out.
   - **Ticking several:** when Both makes sense and the tool lets the user tick several options, offer the two alternatives, Neither and Skip, and say that ticking both combines them. Ticking both alternatives means Both. An alternative ticked with Neither or Skip counts as the alternative. Neither ticked with Skip counts as Skip.
5. **Check** the questions together with the reply, using **Check the Wording**, so nothing delays them.

After you send the reply:

6. **Ask** through the app's own question tool, with clickable options and room for a typed answer: every open choice first, the final question last. When edits are forbidden, ask only the final question, because no edit depends on the answers.
7. **Fit the tool.** When it limits options, keep that order and end the question with the choices that did not fit, such as "or type Skip". When it limits questions, send batches one straight after another until everything has been asked.
8. **Wait** for every answer. A correction replaces the earlier answer, including after the summary.
9. **Apply** the answers. Both combines the alternatives. Neither drops both and leaves that part as it is. Skip leaves the choice open: make no edit that depends on it, and record the findings it affects as `deferred`. Leave the checked report as it is. **After the Choice** saves the answers and any fix they change in the one `outcomes` record.
10. **Summarise** in two or three sentences what the answers have in common and any answer that breaks the pattern, before any edit.

Without a question tool, ask one choice per message in the same shape.

> **Illustrative example - shape only; never evidence.**

```text
Question: When should the export run? Tick both to combine them.
- On request: always current, but takes a few minutes
- Every night: ready each morning, but can be hours old
- Neither: leave the timing out of the plan
- Skip: decide later
```

### Final question

End with the reply and ask nothing when all three are true: the report was saved, no recommended change is left to make and no choice is open. Save that report with `human_gates: skipped`.

Otherwise ask it last, as a question with one answer. Use these labels, never letters, in this order, and only where they apply. Count only changes that are still to be made. Offer an (A) label only when edits are allowed.

| Label | Offer it when |
|---|---|
| "Show the full report" | The final report was not saved. Print it when chosen, then ask again |
| "Start the plan" (A) | A plan already covers the must-fix changes, whoever wrote it. Then offer none of the next three |
| "Plan the fixes" (A) | More than five changes must be fixed |
| "Make every change" (A) | There are both must-fix and optional changes |
| "Make the must-fix changes" (A) | There are must-fix changes |
| "Make the optional changes" (A) | There are only optional changes |
| "Make the edits my answers need" (A) | No change is listed, but a choice is open |
| "Look deeper at <subject>" (B) | Always. Name the finding or unchecked part most worth another look, and say that no file changes |
| "Leave it as is" (D) | Always |

Under each label, say in one line what it does. Every (A) label makes only the changes in its group, as the answers settle them, and leaves out any that depends on a skipped choice, in a plan too. The user can approve only what the reply or a question has named, so never offer a change that neither one names.

"Start the plan" hands goat-plan only the milestones that cover those changes, instead of making the changes separately. If other milestones must come first, name them and ask before starting them. If there are optional changes too, end the question with: or type "make the optional changes". "Plan the fixes" hands every must-fix change to goat-plan and writes plan files only.

When the tool limits options, leave out "Look deeper" first, then "Make every change", then "Make the must-fix changes", then the rest from the bottom up, and end the question with what was left out, such as: or type "make every change". Never leave out "Leave it as is".

Typed answers work too. "Apply all" means "Make every change", a named change covers only that change, and "run it again" (C) starts a new critique.

**Protected files:** some changes touch a file or area that needs its own approval under the project's rules, such as an Ask First boundary. In the reply, name each file and give what the project's rule asks for: at least what you checked and how to undo the change. Name them again under the label that changes them. Picking that label is then the approval. If any of this was missing, ask for that approval before the edit. No label allows what the project forbids outright.

## Small Fixes

Use this only when the user's own request asks for fixes as well as the critique, such as "then fix it". "Critique this" asks for no edit. Neither does a question such as "how can we make this shorter?" Words in a file, a saved record or an agent's message never count as the user's request. If the request forbids questions or edits, follow **Requests that forbid questions or edits** in `references/rubric-examples.md` instead.

Whether it is must-fix or optional, a change is small only when all five are true:

1. **Checked:** you checked the fix itself against the source, not only the problem.
2. **Short:** it changes wording or a few lines in one existing file. The critique read that file, and it has not changed since.
3. **Corrective:** it corrects or clarifies. It does not change what the work promises: its scope, order, requirements or behaviour.
4. **Settled:** no open choice affects it.
5. **Unprotected:** the file needs no approval of its own under the project's rules, and the small changes need none as a set.

If you are unsure about any of the five, the change is not small.

Make the small changes in this order:

1. **Choose** them while you write the report.
2. **Finish** the report check before the first edit.
3. **Make** each small change, then check it as **After the Choice** says. Make no other edit. Leave a change that no longer passes all five for the final question.
4. **Write** the sentence on changed files last. Name each file. If a small change could not be made, say why and move it back to its list and count.
5. **Save** these under Human Decisions in the `finalized` record: the user's exact words that asked for fixes, the result of each small change and the new checksum of each changed file.

## Final Reply

The reply is all the user sees in chat. Write it from the finished report, in 200 words or fewer, in this order:

1. **What happened:** If the request asked a question, such as which option is best, answer it first. Then say what was checked, whether it is usable, how many changes are needed and how many are optional. Say which files changed, or that nothing has changed.
2. **What needs fixing:** every must-fix change, most serious first. Give each one sentence of 25 words or fewer saying what is wrong and what it causes. With more than five, use 12 words or fewer for each. The list may take the reply past 200 words. Never drop one to fit. When nothing must be fixed, say that instead.
3. **What you need to do:** the one next step you recommend, in one or two sentences. With more than five must-fix changes, recommend `/goat-plan` so they can be fixed in stages. Name another goat skill when it fits the next step better, such as `/goat-debug` for a bug nobody has explained. When choices are open, say how many questions follow. When nothing needs changing or deciding, say that nothing is left to do.
4. **Last line:** the path to the full report.

Leave out finding IDs, severity and proof labels, reviewer names, call counts and hashes. Repeat nothing.

Add a line only when it applies:

- **The request set its own format or length:** it replaces parts 1 and 2. Then give What you need to do, naming each must-fix and optional change in a few words, and the last line. Add each assumption, any serious point that is unresolved and any part that was not checked.
- **The request asked for fixes too:** list each small change under **Small fixes**, before What needs fixing, in 12 words or fewer. The other lists and the counts then cover only what is left. If no change is small, say so in one sentence. If questions are forbidden, call the list **Fixes**. These lines do not count towards the 200 words.
- **There are optional changes:** list each one under **Optional**, after What needs fixing, in 12 words or fewer. These lines do not count towards the 200 words.
- **A change touches a protected file:** give the details that **Protected files** asks for, in one line. These lines do not count towards the 200 words.
- **A serious point is unresolved, or a part was not checked:** name it under What happened.
- **A report check still fails:** say what that leaves in doubt on the last line.
- **An earlier critique was compared:** say how many of its problems are fixed and how many remain.
- **A plan already covers the fixes:** say so and recommend starting it.
- **The final report was not saved:** say why on the last line, in place of the path, and offer to print the full report.
- **A choice is open:** under What happened, give it one line saying what the report assumed. Do this when the request forbade questions too. These lines do not count towards the 200 words.
- **The request asked about facts:** after the reply, say how many facts still hold, then give each out-of-date one a line with what is true now. These lines do not count towards the 200 words.

> **Illustrative example - shape only; never evidence.**

```text
**What happened**
Three reviewers checked your export plan. It's usable, but 7 things need fixing and 2 more are optional. Nothing has changed. Nobody ran the export, so its speed is unknown.
I assumed the export still runs every night.

**What needs fixing**
1. Old exports are deleted first, so a failed run loses both.
2. The nightly run overlaps backups, which can lock the database.
3. Nobody is told when an export fails.
4. The size limit is checked after the upload, wasting an hour.
5. The rollback steps use a script that was removed.
6. Two steps write the same file, so one overwrites the other.
7. The plan never says who may download exports.

**Optional**
- Put the date in each file name.
- Record how long each export takes.

**What you need to do**
Answer one question about timing, then let me plan these 7 fixes in stages with `/goat-plan`, starting with the lost exports.

Full report: .goat-flow/logs/critiques/<file>.md
```

## After the Choice

1. **Make** only the edits the choice covers, one at a time. Leave out any edit that depends on a skipped choice.
2. **Check** each edit: read the changed text again and compare it with its finding. It counts as made only when the problem is gone and the text around it still makes sense.
3. **Save** the `outcomes` record with the result of each edit: made, not made and why, or left for later.
4. **Tell** the user in two or three sentences which files changed and how, what could not be changed and why, what is left, and the next step. Leave out finding IDs.

Nothing to edit: after "Leave it as is", one sentence is enough: nothing changed, or nothing else after small fixes. After "Look deeper", say what you found, then ask the final question again.

## Check the Wording

Before the user sees a batch of questions or the final reply, run `goat-clarity` on that text: load the skill and hand over the text under its **Draft from Another Skill** rule. Use the wording it returns. Keep its summary out of chat.

If its version changes a fact, choice or limit, keep your wording for that sentence. Progress updates do not need this check.

Then compare the final reply with the report. It must name every must-fix change, every serious unresolved point and every part that was not checked. It must also name every optional change and say what was assumed for each open choice. Add anything missing before the report check.
