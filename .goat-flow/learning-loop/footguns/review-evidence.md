---
category: review-evidence
last_reviewed: 2026-12-31
---

**Scope:** Recording review evidence, selecting a supported snapshot and reporting limits in the review validator’s vocabulary.

## Footgun: Review Integrity rows authored as Markdown fail the validator's literal grammar

**Status:** active | **Created:** 2026-09-07 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Score a produced review report only after `goat-flow review validate-draft` has read it; author the template so its literal grammar cannot be mistaken for prose.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-12-28

**Prevention:** Emit every JSON-bearing row bare, with no code span. Keep the words `exactly once` in the Size row. Take `Gate authority` from the `goat-review-gates/v1` record with `gates: []` when no command was approved, never `{}`. List an approved command even if it did not run. Give `Degradation evidence` exactly one key per emitted flag. Take the Scope snapshot labels from the authority's source kind: a `paths` authority reads `source=explicit path list, base=n/a, head=per-path, uncommitted=n/a`. Before claiming a report conforms, run the version-matched `review validate-draft` and score from its violation list; a report that reads correctly has proven nothing.

**Symptoms:** A report looks complete, every field is present, and the validator rejects it: `requires canonical JSON`, `Size must be n files, u changed lines (source coverage: k/n exactly once)`, `expected fields: schema, review, trustedBase, hostInstructions, gates`, `exactly one nonempty explanation per emitted flag`. Two sibling shapes: explanatory parentheses inside a `key=value` row, which fails `Scope snapshot must declare ... in canonical order` or `no/skipped refuter requires zero counts`; and a zero-findings defence written as bullets under `## Findings`, which the finding-grammar check parses as malformed findings.

**Why it happens:** The skill's output template sits inside a fenced block, so `<canonical JSON>` carries no backticks there, while every other literal in the skill does; authors wrap the JSON to match. The parenthetical `(source coverage: <k>/<n> exactly once)` reads as an instruction to state coverage once, but the words are part of the regex. The template names `Gate authority` without showing the no-gate record, so an empty object looks honest. `src/cli/review-validate-common.ts` (search: `FULL_REVIEW_SIZE_VALUE`) and (search: `function readIntegrityJson`) own the first two; `src/cli/review-validate-verdict.ts` (search: `exactly one nonempty explanation per emitted flag`) owns the last.

**Evidence:** On 2026-09-07, twelve isolated goat-review runs across six cases all wrapped JSON rows in code spans and all dropped the literal `exactly once`; none emitted the `goat-review-gates/v1` record. Scored by reading, four format classes looked fixed. `review validate-draft` on one produced report returned 12 violations, and stripping only the code spans cleared two of them. Three confirmation runs against the corrected root then produced zero violations in the corrected classes, while two of them still carried prose inside canonical rows and one defended zero findings as bullets under the Findings heading; both shapes are recorded here and left for the next review-skill wording pass rather than edited without a run behind them. The root now states each rule once: `workflow/skills/goat-review/SKILL.md` (search: `**JSON rows:**`), (search: `literal "exactly once"`), and (search: `**Gate authority:**`), pinned by `test/contract/skill-hardening-review-2.test.ts` (search: `bare canonical JSON, never code spans`).

**Recurrence 2026-09-30:** A review draft used the wrong bundle name/extension, counted five ledger refutations as finding evidence, omitted the literal bold `Decision:` row, and claimed `confident` despite `gates-not-run`. Draft validation returned four violations, then one remaining bundle violation. Reading the executable grammar and correcting the declarations produced `review validate-draft: PASS (persistence unverified)` and `review validate: PASS`. Use `goat-review-bundle.<random>.diff`, count visible finding evidence only, and derive conclusion/verdict from the emitted flags. Owners: `src/cli/review-validate-common.ts` (search: `REVIEW_BUNDLE_PATH`; `Decision:`), `src/cli/review-validate-verdict.ts` (search: `conclusionForDegradationFlags`), and `src/cli/review-validate-sections.ts` (search: `Evidence claims`).

**Recurrence 2026-10-17:** A review of live uncommitted files used `uncommitted=yes` with explicit-path authority. Draft validation rejected the mismatch; guessing `source=paths` then broke the readable-row grammar. Reading `src/cli/review-validate-authority.ts` (search: `reviewScopeLabels`) showed the required labels: `source=explicit path list`, `base=n/a`, `head=per-path`, `uncommitted=n/a`. The corrected draft reported `review validate-draft: PASS (persistence unverified)`. Derive scope labels from the authority's source kind; describe the selected files' dirty state separately.

**Recurrence 2026-12-07:** The 2026-10-17 labels failed again. A full-depth review of milestone files under `paths` authority wrote `source=paths` and `uncommitted=yes`. `review validate-draft` answered only `Scope snapshot must declare source, base, head, authority, drift, uncommitted, signals, bundle, and chunking in canonical order`. The fields were already in that order, and the message names no wrong value. `src/cli/review-validate-authority.ts` (search: `function reviewScopeLabels`) gave the right labels, and the corrected draft returned `review validate-draft: PASS (persistence unverified)`. The reviewer's learning retrieval had searched only the reviewed surface, hooks and setup, so it never reached this entry. Search the review-report surface as well before writing Review Integrity rows.

**Recurrence 2026-12-12:** The QA setup review omitted `leads-verified=0` from the skipped refuter row. Draft validation reported `Refuter pass has an invalid value`. Restoring the count produced `review validate: PASS`. When reporting a skipped pass, keep all four zero counts in the order required by `src/cli/review-validate-common.ts` (search: `REFUTER_VALUE`).

**Recurrence 2026-12-28:** In a trial with a missing review page, the report paired `n/a` with bot tags. `src/cli/review-validate-sections.ts` (search: `validateAbsentPrProvenance`) rejected that combination. Keep verified findings and credit readable sources in reconciliation. Omit provenance tags and totals until retrieval is complete. In the complete trial, bare labels failed `src/cli/review-validate-common.ts` (search: `readFindingPrefixTags`). The four bracketed tags in the updated guide passed the parser.

## Footgun: The review degradation vocabulary has no honest token for an unavailable authority producer

**Status:** active | **Created:** 2026-09-07 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When no enumerated degradation token or bundle marker fits, stop as the root requires or attach the disclosure to an emitted flag's explanation; never add a token, a bundle marker, or an extra evidence key.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Treat the flag list and the bundle markers as closed sets the validator enforces. A reviewer that cannot obtain a version-matched authority producer, or that runs under a no-write mandate, has no enumerated token for either state. Until the vocabulary owner adds one, either stop and report authority unavailable, as `workflow/skills/goat-review/SKILL.md` (search: `Never invent a schema`) requires, or carry the note inside the explanation of a flag actually emitted. Extra evidence keys fail too, so a parked note is not a safe alternative.

**Symptoms:** Reports carry `snapshot-cli-version-mismatch`, `authority-capture-refused`, or a bare `persist-skipped`, each annotated as outside the standard vocabulary, and the validator rejects the token, the marker, or the extra key.

**Why it happens:** The vocabulary was frozen from failure modes seen when the producer always resolved. Two reproducible states fall outside it: the PATH CLI lagging the skill version, and a reviewed project that is not a repository root, which the producer refuses with `authority-path: selected project must be the repository root` and `authority-unsupported: live review paths cannot enter nested repositories`. The honesty rule against inventing tokens then has nowhere to send the truth. `src/cli/review-validate-verdict.ts` (search: `conclusionForDegradationFlags`) owns the flag classes; the bundle marker has one documented value, `persist-skipped: redactor-unavailable`.

**Evidence:** On 2026-09-07, two of six baseline runs and two of six candidate runs invented a token and said so in the report; two more candidate runs parked the same disclosure as an extra `Degradation evidence` key, which `review validate-draft` rejected with `must contain exactly one nonempty explanation per emitted flag`. All three fixture-project runs hit both producer refusals verbatim. The gap is recorded, not closed: the vocabulary belongs to the review authority and integrity milestones, and the review skill routes it there rather than adding a token.

## Footgun: The review snapshot refuses `worktree` capture when any tracked path converts content

**Status:** active | **Created:** 2026-11-09 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Treat a content-conversion refusal of `worktree` or `unstaged` as re-selection to `staged` or `paths`, never as a stop or a waiver request.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:** `requireRawComparison` in `src/cli/review-content-conversion.ts` runs `git check-attr` over every tracked path, not only the changed ones, and refuses any effective `core.autocrlf` other than `false`. One `filter=lfs` asset, one edited CRLF file under a `text` or `eol` attribute, or the Git for Windows installer default is enough to refuse `worktree` and `unstaged` in a repository whose changed files are plain source. Since 2026-12-04 a `text` or `eol` attribute refuses only when Git's conversion would change the live bytes, checked with `git hash-object` with and without filters, so LF-only files under `* text=auto eol=lf` no longer refuse. Since 2026-12-31 a file Git would rewrite also passes when its bytes and mode equal `git cat-file --filters` output for the compared version, so an untouched `.ps1` under `text eol=crlf` stays out of the inventory. Do not use the normalised hash alone to call a file unchanged: a CRLF save under `eol=lf` has the same normalised hash as its stored copy. Read the refusal as a selection error: the message names the path and attribute, or the `core.autocrlf` value, and `workflow/skills/goat-review/references/examples.md` (search: `not drift or a waiver request`) gives the `staged` and `paths` re-selection. Do not ask the user for a waiver, and do not add a degradation token for it.

**Symptoms:** `goat-flow review snapshot` exits 2 with `authority-unsupported: live comparison requires unsupported content conversion` on the first `worktree` request and the reviewer reports the review as blocked before Pass 1, while `staged` and `paths` requests on the same tree succeed.

**Why it happens:** The raw-byte check guards every live-versus-Git comparison, so it covers the whole index: a filter on an unchanged binary still means Git would rewrite bytes somewhere in the comparison set. The skill presented `worktree` as the capture for a dirty tree and gave no route out of the refusal, while `docs/cli.md` states that these refusals never fall back to HEAD or live bytes. A reviewer holding both sentences stopped instead of re-selecting.

**Evidence:** 2026-11-09: a Codex session on Windows reviewing a consumer Git LFS repository received the refusal on `{"kind":"worktree","base":"HEAD","untracked":{"mode":"all-nonignored"}}` and asked the user for a waiver; that repository's review log held eight earlier `paths` captures and one `staged` capture. Reproduced on this repository's clean `dev` tree, where `.gitattributes` sets `* text=auto eol=lf`: `worktree` exits 2 while `staged` and `paths` exit 0. Reproduced on the LFS repository from WSL with `core.autocrlf` unset, which isolates its 65 `filter=lfs` paths as sufficient cause. `test/integration/review-validate-authority.test.ts` pins the attribute refusal (search: `does not run Git content filters`) and the `core.autocrlf` refusal (search: `uses Git's effective autocrlf setting`). 2026-12-31: a clean clone of this repository with one README edit still refused both live selections, because `.gitattributes` gives `scripts/install-browser-tools.ps1` CRLF endings on checkout. After the byte comparison was added, both listed only `README.md`. `test/integration/review-content-conversion.test.ts` pins the allowance and its refusals (search: `review snapshot with an untouched Windows script`).

## Footgun: Inline comments and report headings can both miscount PR findings

**Status:** active | **Created:** 2026-12-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Count distinct claims at the reviewed commit, then verify which remain open.
**Trigger phase:** ACT

**Prevention:** Finish both local review passes before checking automated reports. For each report, identify the publisher, reviewed commit and source URL. Compare the findings section with the summary and inline comments. Match repeated claims by affected behaviour and cause. Exclude copies in suggested prompts, questions and rejected candidates. Verify the claimed consequence before counting a suggestion as a finding. If a report cannot be reconciled, disclose the gap. Keep the original count separate from the number still open at the selected head.

**Why it happens:** A formal review can carry findings entirely in its body and repeat them as suggested instructions. At `3c62038d`, `workflow/skills/goat-review/references/automated-review.md` (search: "Post-Pass-2 Ingestion") required inline entries even when the review body supplied both claims. Two trials flagged an ingestion failure despite reading both.

**Evidence:** On 2026-12-28, [goat-flow PR #83](https://github.com/blundergoat/goat-flow/pull/83#pullrequestreview-6524464416) had zero inline comments. CodeRabbit listed two findings and repeated both in a suggested prompt. At `29379b84` the installed UI guide and its entry in `.goat-flow/skill-docs/playbooks/README.md` (search: "ui-ux-design.md") were missing. At `bb9f3876` the installed guide and index each matched their canonical files. Both findings were resolved.

In a replay of [goat-flow PR #44](https://github.com/blundergoat/goat-flow/pull/44#pullrequestreview-4349355738), a reviewer counted a request for pseudocode language labels as an active finding. The labels were absent, but `package.json` (search: "format:check") at `092e6b7c` excluded Markdown and no lint failure was demonstrated. The rerun kept the suggestion out of active totals.

In CLI Agent Orchestrator, counting every finding heading in [PR #2068](https://github.com/awslabs/cli-agent-orchestrator/pull/2068#issuecomment-8102262824) added an owner question to three accepted findings. In [PR #1640](https://github.com/awslabs/cli-agent-orchestrator/pull/1640#issuecomment-7602897070) it added a rejected candidate to eleven accepted findings.

## Footgun: The review validator blanks comments before it reads quoted evidence

**Status:** active | **Created:** 2026-12-31 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Take any text the validator prints back, or checks as evidence, from the reviewer's original line. Use the blanked copy only to locate it.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Before printing a repair or accepting quoted text, slice the original line at the same columns. Test the round trip with an HTML comment as the quoted text, in a file that also has indentation as wide as that comment. Paste the printed repair back and require it to name the same text.

**Symptoms:** The suggested anchor for a quoted `<!-- … -->` holds only spaces. Pasting it either fails with `search text not found`, or passes because the spaces match an indented line.

**Why it happens:** `src/cli/rendered-markdown.ts` (search: `export function maskNonRenderedMarkdown`) replaces comments and examples with spaces of the same length, so positions survive and content does not. Every check in `src/cli/review-validate.ts` (search: `const sourceLines = markdown.split`) receives that copy unless it is also given the original lines.

**Evidence:** On 2026-12-31 an anchor quoting a 24-character comment produced a repair of 24 spaces, and the report that used it passed. The tests for that repair had quoted only a tag and a bar, which survive blanking. The original text now supplies the repair, and blank search text is refused: `src/cli/review-validate-anchors.ts` (search: `Blanked comments keep their length`).
