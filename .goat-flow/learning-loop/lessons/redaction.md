---
category: redaction
last_reviewed: 2026-12-31
---

**Scope:** Scrubbing secrets out of durable text - ordered rule interaction, redacting before the first write to a durable path, and metadata fields the body scrubber misses. Fixtures that must not embed real secret shapes are [hook-testing.md](hook-testing.md).
## Lesson: Ordered redaction rules must preserve earlier placeholders

**Status:** active | **Created:** 2026-07-13

**Prevention:** Treat replacement markers as protected output. After every ordered-rule change, test exact placeholder classes and benign prose as well as secret removal.

**What happened:** The first durable-text scrubber replaced a cookie value, then a later generic structured-field rule consumed that placeholder and mislabeled benign prose such as `Standalone token:`.

**Evidence:** `src/cli/evidence/redaction.ts` (search: `DURABLE_TEXT_REDACTION_RULES`) - narrowing structured fields to exact line-start keys kept earlier replacements stable; `test/unit/redact-command.test.ts` (search: `evidence-shaped placeholders`) proves each fake credential class keeps the intended marker.

## Lesson: Pre-write examples must not start from an unredacted disk file

**Status:** active | **Created:** 2026-07-13
**Severity:** SECURITY
**Decision changed:** Version-check the redactor before writing any durable plan, decision, learning, or session text, send it the draft from memory, and let its output create the destination.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 8
**Latest occurrence:** 2026-12-31

**Prevention:** Send every draft to the version-matched redactor on stdin from memory, never from a raw file on disk, including a temporary or scratch file, and never demonstrate the `< draft.md` redirect in an example. A durable destination may receive only redactor output. Recovery is the only exception: if raw text reaches any path first, stop before indexing, redact that file once to a temporary file, compare bytes, and replace the destination only from the redacted result.

**What happened:** The change correctly scrubbed stdin before its output write, but the first docs demonstrated `< draft.md`, implying the raw candidate already existed on disk.

**Root cause:** Either raw text reached a path before the scrubber ran, at the durable path, in a temporary draft or in documentation that taught that shape, or shell-guard friction blocked the supported stdin route and invited a workaround.

**Evidence:** `.goat-flow/logs/sessions/README.md` (search: `Run the scrubber first`) documents the supported interactive flow; `src/cli/redact-command.ts` (search: `readFileSync(0`) reads stdin before the shared output sink.

**Incident ledger:**

**Recurrence 2026-08-01:** A redactor command combined its destination check with a large Markdown heredoc, so the deny hook counted table separators as shell segments and blocked it. Checking the absent destination separately, then streaming the content to a sole `goat-flow redact --output <path>` process, kept both pre-write redaction and the shell guard.

**Recurrence 2026-08-14:** ADR-059 reached its durable path before the version-matched redactor ran. The correction redacted it with goat-flow v1.15.1 and byte-compared it with the destination before indexing; later corrections patched a temporary redacted copy and redacted that copy again by file redirection after the hook rejected a pipe-to-interpreter form. `.goat-flow/learning-loop/decisions/ADR-059-useful-comment-doctrine.md` (search: `## Decision`); `src/cli/redact-command.ts` (search: `readFileSync(0`).

**Recurrence 2026-08-24:** During the standalone local-hook-policy re-home, 17 plan and decision files reached their durable paths before the goat-plan redaction gate. Each was run through goat-flow v1.16.0 to a temporary destination and byte-compared with the written file; every comparison matched.

**Recurrence 2026-09-12:** Evidence capture was blocked by an oversized inline command, an interpreter wrapper and a pipe. Direct foreground redactor stdin succeeded without a raw disk draft or policy change. Suppress temporary server-auth startup output before recording validation. Validation also rejected a checkout-local plan as a durable citation. `src/cli/redact-command.ts` (search: `handleRedactCommand`).

**Recurrence 2026-10-29:** A plan progress-log draft was saved to a session scratch file and piped from it into the redactor. Only redactor output reached the durable file and the redactor changed nothing, but the raw draft stayed on disk until it was deleted; later entries went to the redactor from memory. `.goat-flow/skill-docs/skill-preamble.md` (search: `Plan-summary exception`) governs that write; `.goat-flow/skill-docs/skill-preamble.md` (search: `Redact before disk, not after`) states the general rule.

**Recurrence 2026-12-09:** A review's redacted bundle and ledger were written through the redactor, but the final report was then copied into the review log folder with `cp` so the final validation could read it. The redactor would have changed nothing. The copy was removed, rewritten through `goat-flow redact --output` and validated again. The review workflow keeps its draft in a scratch file because draft validation reads a file, so send the report through the redactor in the same step as the bundle and ledger. `workflow/skills/goat-review/references/examples.md` (search: `Use the compatible redactor to write the bundle and any ledger`).

**Recurrence 2026-12-31:** While saving two review replies as JSON evidence, the shell guard stopped an interpreter that tried to launch the redactor. Running the version-matched redactor directly on each draft let its exit status be checked before the scrubbed text was saved. No raw reply was written. `src/cli/redact-command.ts` (search: `readFileSync(0`) reads the draft from standard input.

## Lesson: Durable exports must redact metadata as well as body fields

**Status:** active | **Created:** 2026-07-13 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Incident count:** 4 | **Latest occurrence:** 2026-09-18

**Prevention:** Inventory every serialized field, including filenames, identifiers, labels, and warning text. Add a secret-shaped value outside the main body to every durable-export redaction test.

**What happened:** The first milestone-export scrubber cleaned titles and section bodies but returned the source filename unchanged, so a token-shaped filename remained visible in JSON preview output.

**Evidence:** `src/cli/plans-export-output.ts` (search: `sourceFile: scrubDurableText`) now scrubs the filename with every other exported field; `test/unit/plans-export-writes.test.ts` (search: `prints redacted JSON preview`) reproduces the metadata leak and proves the preview removes it without writing files.

**Recurrence 2026-09-16:** Text redaction of a serialized forecast case containing historical Markdown produced invalid JSON. Whole-history registration also recursively embedded the study and exceeded the serializer limit. Freeze only the registration fields consumed by the replay, exclude the target from its inputs, and validate sanitized JSON plus frozen hashes before publishing. Preserve failed output as diagnostics; never publish it as a valid registration. Evidence: src/cli/evidence/redaction.ts (search: DURABLE_TEXT_REDACTION_RULES) performs ordered text replacement; at Git revision 64389d44, registrationEntries in src/cli/plans-forecast-history.ts read schemaVersion and forecasts, before that module was removed with contextual forecasting. Sanitize readable fields before serialization where the contract permits; do not silently change frozen source bytes to force a match.

**Recurrence 2026-09-16:** I redacted and published a whole forecast registry before parsing the result, corrupting quoted text in three previously frozen Markdown sources.
The original files still matched their saved hashes, allowing exact restoration without changing issued forecasts.
Validate sanitized additions before merging them; preserve already frozen records byte-for-byte and replay the final candidate before publication.
The existing evidence owners above apply: the text redactor does not preserve JSON string escaping, while forecast history depends on exact saved records.

**Recurrence 2026-09-18:** The change reused a whole-document redaction helper despite the earlier warning above. The resulting registry failed JSON parsing and altered the same three frozen input bodies. Their original files still matched every saved hash; exact restoration recovered all 3,764 origin/input checks and the pilot replay. Read this entry before registration work, sanitize new narrative fields before serialization, and validate the assembled JSON and frozen hashes before replacing the registry. The redaction owner above still applies; the registry reader is historical. No forecast value, timestamp or protocol field changed.

## Lesson: A path-only failure log sends agents to the raw log

**Status:** active | **Created:** 2026-12-21
**Severity:** SECURITY
**Decision changed:** When a tool that agents run hides subprocess output to keep credentials out of transcripts, show a redacted tail of the failing step and keep the raw output in a private log. Printing only the log path sends the agent to read the raw file, and its contents land in the transcript anyway.
**Trigger phase:** SCOPE
**Caught at:** SCOPE
**Incident count:** 1
**Latest occurrence:** 2026-12-21

**Prevention:** Redact URL credentials and query strings in every shown line. Keep the full log in a folder only the user can read, print that folder only when the run fails, and delete it when the run succeeds.

**What happened:** The browser-tools installer sent pip, apt and Playwright output to `/dev/null` so private package-index URLs could not reach agent transcripts. A failed step then reported only its exception class, which hid causes such as a missing distribution or a sudo prompt without a terminal. The first proposed fix printed only a log path. Reviewing it showed that an agent given a path would open the unredacted log to find the cause, so the fix shows a redacted tail instead.

**Root cause:** Keeping output off the terminal was treated as keeping it out of the transcript. An agent that needs a failure cause reads whatever file the message names.

**Evidence:** `scripts/browser_tools.py` (search: `def redact(line)`) hides URL credentials and query strings; `scripts/browser_tools.py` (search: `so a failure shows only a redacted tail`) writes the private log; `test/unit/install-browser-tools.test.ts` (search: `keeps package output in a private log and shows only a redacted tail`) proves the shown text omits both secrets while the log keeps them.

## Lesson: A clean reply can hide a disclosure in tool output

**Status:** active | **Created:** 2026-12-31 | **Evidence:** OBSERVED
**Decision changed:** Check the first file inspection when testing whether a skill keeps private details out of its output.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Inspect potentially sensitive content without printing raw lines. Check intermediate results as well as the final reply. If only the reply is available, leave the intermediate output unverified.

**What happened:** In the Clarity recovery trials on 2026-12-31, both the Git and non-Git agents reported displaying a fictional internal hostname during inspection. Both preserved the file and omitted the hostname from their replies. The instruction in `workflow/skills/playbooks/code-comments.md` (search: "Never echo internal hosts") came after inventory in the normal reading order.

**Follow-up on 2026-12-31:** The next check-only run kept the complete synthetic hostname out of the reply and tool output. A diagnostic still matched two words from the hostname while searching a comment for ordinary prose. Mask the whole sensitive span before extracting words or printing diagnostics. A search for the full value alone misses this failure.

## Lesson: Showing part of a hidden value can expose what hiding all of it covered

**Status:** active | **Created:** 2026-12-31 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before narrowing a redaction, compare the old and new output on generated values. Nothing the old rule hid may become visible.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Put an unsafe part beside a value the detector misses, such as a key joined to a word. Count how often each kind of generated case occurs before trusting a result of zero failures.

**What happened:** The Stop warning hid a whole path when any part looked unsafe. A change to show the safe folders passed 277 tests. It also showed a folder whose name held a key joined to a word, which the key check misses. The first comparison of 60,000 generated paths reported no failures because its weak random numbers never produced a text-direction character. A better generator found about 1,500 exposures in each 60,000 paths. Folder names long enough to hold a key now stay hidden.

**Evidence:** `src/hooks/post-turn/scanner.mts` (search: `SHORTEST_KEY_LENGTH`), `test/integration/post-turn-safety-hook.test.ts` (search: `a key joined to a word in a folder`).
