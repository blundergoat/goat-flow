---
category: contract-pinned-wording
last_reviewed: 2027-01-02
---

**Scope:** Changing prose, a path, an adjacent section, or a word budget that tests or semantic anchors already pin, and the full-suite failures that follow when the exact old text was not searched first. Other pinned-contract lessons, such as anchor-preserving compaction and user-visible serialization, are [contract-testing.md](contract-testing.md); instruction and reference word budgets are [instruction-word-budgets.md](instruction-word-budgets.md).

## Lesson: Contract tests pin doctrine wording and path semantics

**Status:** active | **Created:** 2026-04-25 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Incident count:** 44 | **Latest occurrence:** 2027-01-02
**Merged:** 2026-10-11 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split to recover its headroom.

**Prevention:** Before changing prose, a path, or an adjacent command, search the tests and durable semantic anchors for the exact old text; sibling parity proves agreement, not preservation of downstream contracts. Keep fixtures inside their consuming subtest. When fixture size feeds a derived assertion, recompute it with the production formula after every fixture edit. Update a contract only when product semantics change. Before drafting in a near-cap skill, measure the current word budget and pay for additions from unpinned text; before quoting a budget or score outcome, measure the exact sizes with the function the gate uses and state the margin.

Read Markdown helper signatures before calling them; a setup exception is not evidence that the intended contract is missing.

- **Recurrence 2027-01-02:** Removing `existing` and `network` from the approval list in `workflow/skills/goat-debug/SKILL.md` failed a test that protects the list from `source, configuration` onward. I had searched the tests for a phrase starting with `existing`, which that test does not contain, so the search found nothing. The list kept `network`, and a short exception now covers the one permitted run. Search for the words that stay as well as the words you remove. `test/contract/skill-hardening-skills-1.test.ts` (search: "applies repository authority to goat-debug diagnostic mutations").

- **Recurrence 2027-01-02:** Adding `Pasted text` to the target list in `workflow/skills/goat-clarity/SKILL.md` broke the parser described in the second 2026-12-31 entry below. It accepts only `/goat-clarity` command rows, and the quality prompt states how many there are. The skill's own contract test had passed, and the index had returned this lesson, but I did not open it. Moving the words into the next sentence fixed it. Before adding, removing or reordering rows in a skill's list, run every test that reads that list. `test/unit/quality-report-contract.test.ts` (search: "matches goat-clarity's declared target-selector count").

- **Recurrence 2026-12-31:** Shortening the local Quick intake removed the instruction to cite the index blob for staged changes and the working file for unstaged changes. The Git delta contract failed. Restoring the sentence preserved that distinction and passed the skill word limit. `test/contract/skill-hardening-security-1.test.ts` (search: "covers versioned application and agentic threats plus every Git delta state"). During the folder retry, the policy contract also caught a shortened condition for an unresolved trusted base. Restoring its wording brought the same 112 tests back to green within the word limit. See the same test file (search: "binds goat-security policy exceptions and scanners to trusted authorities").

- **Recurrence 2026-12-31:** The focused guidance tests passed after I shortened the Clarity selector heading, but the full suite failed because `test/unit/quality-report-contract.test.ts` (search: "goat-clarity target forms must stay parseable") extracts the supported targets after `Accept one target form:`. Search the full test tree before trimming headings and keep parsed labels intact.

- **Recurrence 2026-12-31:** I inserted capture suggestions at the end of `workflow/skills/goat-qa/references/scenario-files.md` instead of under `Before Approval`. The section check in `test/contract/goat-qa-execution.test.ts` (search: "lets a tester approve scenarios from the chat reply alone") failed even though the words were present. Anchor insertions to an adjacent list item and check the owning section before syncing copies.

- **Recurrence 2026-12-31:** A disposable Clarity draft fit the word limit but shortened a required instruction. Restoring just that phrase cleared the failed contract and put the draft one word over budget. Run the wording and size checks together before starting trials. See `test/contract/skill-hardening-clarity.test.ts` (search: "run required project gates and applicable focused checks") and `test/contract/skill-hardening-contracts.test.ts` (search: "functional skills stay within the 2500-word cap").

- **Recurrence 2026-12-28:** Adding the web UI route as a separate group passed the playbook tests but broke the group count in `test/unit/manifest.test.ts` (search: "owns the existing shared instruction-parity phrase contract"). Before adding a manifest group, search tests for the collection name and check how the reader groups it. In `src/cli/audit/check-drift.ts` (search: "function compareInstructionParity"), the audit checks each phrase independently. The existing playbook group could cover both the new trigger and its path.
- **Recurrence 2026-12-22:** I added 44 lines of wording tests to a file with room for three, so it passed the 1,000-line limit in `.gruff-ts.yaml` (search: `size.file-length`). Count the file's lines before drafting. Sharing one helper for repeated file reads restored the limit without changing an assertion. `test/contract/command-phrases.test.ts` (search: `function readProjectFile`).
- **Recurrence 2026-12-18:** I added provenance to the middle of `Keep every lead in the JSON` in `workflow/skills/playbooks/gitleaks.md` and its installed copy. Both failed the shared comparison check in `test/unit/playbook-contract.test.ts` (search: `never reads a missing lead as a fix`). Check shared assertions as well as the scanner's own tests. Put the provenance requirement in a separate sentence.
- **Recurrence 2026-11-29:** The agent reported a skill reference's `description:` frontmatter as an inconsistency and removed it. A contract requires that line through a regular expression, so a literal search for the removed text found no pin and the focused contract suite failed. Before deleting a line, search the test tree for the file's path and read every assertion on that file; a regular-expression pin need not contain the literal text it matches. Evidence: `test/contract/skill-hardening-skills-1.test.ts` (search: `The discovery pointer must name reduction`) and `workflow/skills/goat-debug/references/diagnostic-techniques.md` (search: `description: "Progressive ranking`).
- **Recurrence 2026-11-28 (PR #71):** Changing installer advice to a release-pinned npm command left both direct-Bash decisions-guide assertions expecting `goat-flow install`. Slow shard 5/6 failed on both paths, and a focused local replay reproduced both failures. Search the old invocation across integration tests when command guidance changes. Run the affected slow suite and assert the running release, target and provider. Evidence: `src/cli/installer/apply.ts` (search: `decisions guide ownership requires the public CLI`) and `test/integration/setup-install-decisions-readme.test.ts` (search: `refuses direct Bash before mutation when an inherited guide exists`).
- **Recurrence 2026-11-28 (PR #71 evals):** A dispatcher-route negative control landed in the preceding stale-plan test and failed with `report is not defined`. Anchor edits to the test name and run the owning suite after adding the assertion. Evidence: `test/unit/evals-cases.test.ts` (search: `the dispatcher case checks the interview route field`).
- **Recurrence 2026-11-28 (PR #71 retirement diagnostics):** Two existing assertions still expected old audit advice and raw caller lines after install began reporting only the location, retired token and replacement. Update every output assertion in the owning suite when the report changes. Preserve checks that diagnostics identify the caller and leave its bytes intact. Evidence: `test/integration/setup-install-renamed-playbooks.test.ts` (search: `lists each retired token and replacement`).

**What happened:** Removing one forbidden phrase and changing dashboard quality-report ownership failed a contract check in the first full `npm test`: a skill-hardening contract still required the "hardening debt" evidence language. `test/contract/skill-hardening-shared-3.test.ts` (search: `hardening debt`).

**Recurrence (date not recorded, same run):** In that run, a dashboard prompt-source assertion also still expected the old relative quality-report path message.

**Root cause:** Wording cleanup and path-semantics changes were treated as local edits, but these surfaces are pinned by tests because agents consume the exact phrasing.

- **Recurrence 2026-05-17:** `test/smoke/dashboard-endpoints.test.ts` (search: `rejects missing and file project paths before PTY launch`) still
  asserted the old `Invalid project path` wording after `validateProjectPath` moved to the shared contract in `src/cli/server/local-paths.ts` (search:
  `Local path validation failed`).
- **Recurrence 2026-07-13:** A manual JSON probe assumed a root `groups` key instead of the implemented `surfaces` groups; the locked fixture was
  right and the probe was rewritten against `goat-flow.context-report.v1`. `test/unit/context-report.test.ts` (search: `renders parseable JSON without
  telemetry or provider state`).
- **Recurrence 2026-07-19:** A `setupPrompt` fixture landed in the preceding subtest, so RED failed with `setupPrompt is not defined` instead of the
  intended prompt-copy assertion. `test/contract/command-phrases.test.ts` (search: `keeps git-history correlations as candidates until semantic proof
  exists`).
- **Recurrence 2026-07-29:** Pins include adjacency: inserting an `## Effort Estimates` section between the illustrative-scenario label and `##
  Assumption Tracking` in `goat-plan/references/milestone-examples.md` failed `test/contract/skill-hardening-shared-3.test.ts` (search: `scenario
  label must immediately precede the assumption block`).
- **Recurrence 2026-08-03:** The first GREEN wording for oversized review scope and critique context merging pushed `goat-review` and `goat-critique`
  from 2495/2494 words to 2592/2531; budget-neutral rewrites finished at 2498/2495. `workflow/skills/goat-review/SKILL.md` (search: `never guess
  commit windows`), `workflow/skills/goat-critique/SKILL.md` (search: `never replace baseline context`),
  `test/contract/skill-hardening-review-1.test.ts` (search: `announces chunks and proceeds automatically within an oversized selected scope`).
- **Recurrence 2026-08-09:** A new roadmap passed `plans check --strict` after six mid-proof estimates were fixed, while 24 `Read first` anchors still
  named stale paths or paraphrases; each validator proves only its named contract, so paths and semantic anchors need their own exact check.
  `src/cli/plans-check.ts` (search: `mid-proof item(s) missing an (est: ...) entry`), `test/unit/plans-check-lifecycle.test.ts` (search: `strict mode
  rejects unestimated testing and mid-proof work`).
- **Recurrence 2026-08-09 (goat-debug):** Qualifying a boundary command as `ALWAYS in Diagnose mode` passed the focused goat-debug contract but failed
  a shared contract that required the unqualified label; the shared contract now accepts the canonical label or that explicit qualifier.
  `workflow/skills/goat-debug/SKILL.md` (search: `ALWAYS in Diagnose mode`), `test/contract/skill-hardening-shared-1.test.ts` (search: `keeps
  canonical skill boundaries explicit and route-focused`).
- **Recurrence 2026-08-16:** A budget estimate from a glance ("~3,000 chars", reaching the 10/10 token tier) was wrong when measured: the two moved
  goat-security sections were 1,328 and 1,546 chars, the replacement pointers cut the net to 2,395, and the skill stayed at 5,151 tokens against a
  5,000 boundary, after the user had approved the plan on the estimate. `.goat-flow/learning-loop/footguns/skill-guidance.md` (search: `Dense
  functional skills satisfy the ADR-023 word cap`), `src/cli/quality/skill-quality-metrics.ts` (search: `tokens > 5000`).
- **Recurrence 2026-08-19:** Shortening the three instruction files passed parity and line-count checks, but `stats --check` rejected the removed
  durable anchor and full preflight failed 3 of 2,122 tests on the shortened external-write authorization sentence; both phrases were restored across
  the mirrors. `.goat-flow/learning-loop/lessons/agent-behavior.md` (search: `Coding agents never run`), `test/contract/command-phrases.test.ts`
  (search: `AUTHORIZATION_POLICY`).
- **Recurrence 2026-08-23:** Compressing the evidence matrix to restore its word budget changed a phrase cited by the new proof-boundary lesson;
  `stats --check` rejected the stale reference, retargeted to the live anchor. `.goat-flow/learning-loop/lessons/verification-gate-runs.md` (search:
  `Mid-implementation proof gates split edit batches`).
- **Recurrence 2026-08-23 (report schema):** The first full fast suite failed nine tests, one of them a goat-qa contract that still pinned the old gate sentence.
- **Recurrence 2026-08-23 (capture fixture):** In the same suite, the shared dashboard capture fixture omitted the newly required `refuted_candidates` field. Updating the doctrine assertion and the one
  current-report fixture restored `# pass 2174`; legacy fixtures stay field-optional. `test/contract/skill-hardening-skills-1.test.ts` (search:
  `requires goat-qa Standard-mode gap output`), `test/unit/quality-draft-capture.test.ts` (search: `function validReport`).
- **Recurrence 2026-08-24:** Adding a heading to the INDEX unit fixture fixed the parser regression but changed the fixture's byte-derived token
  estimate from 70 to 80, failing the adjacent expectation.
- **Recurrence 2026-08-24 (guessed field):** The first lesson record then cited the guessed field `tokenEstimate` until a source read
  gave the real name. `test/unit/learning-loop-index.test.ts` (search: `approxTokenEstimate`).
- **Recurrence 2026-08-24 (goat-plan):** A budget-neutral trim removed the adjacent Step 0 ordering contract's exact anchor; `Pick exactly one mode.
  First match:` restored both goat-plan contract files at 2,149 words.
- **Recurrence 2026-08-24 (bold boundary):** The first evidence search omitted the Markdown bold boundary until it was narrowed
  to a raw-text substring. `workflow/skills/goat-plan/SKILL.md` (search: `Pick exactly one mode.`), `test/contract/skill-hardening-plan-1.test.ts`
  (search: `missing mode selection`).
- **Recurrence 2026-08-29:** Changing the code-comment playbook's tag doctrine failed one adjacent contract that required the superseded sentence; the
  first full suite then failed dashboard preset source/build parity until the dashboard build ran, and final preflight found an inherited Prettier
  failure in the unchanged doctrine contract. `workflow/skills/playbooks/code-comments.md` (search: `Preserve current valid tags`),
  `test/contract/comment-playbook-doctrine.test.ts` (search: `translates broad reviewability prompts into exhaustive diagnosis`),
  `scripts/build-dashboard-assets.mjs` (search: `preset-prompts.json`), `test/contract/skill-quality-testing-doctrine.test.ts` (search: `does not
  validate a specific skill`).
- **Recurrence 2026-08-29 (lesson anchor):** A recurrence cited `Score rationale`, absent from the target file in that case; `stats --check`
  rejected it, and the literal suite name restored the evidence chain. `test/unit/quality-diff-delta-tag.test.ts` (search: `quality diff score
  rationale`).

- **Recurrence 2026-09-08:** Clarity owner delegation missed public-reader assertions and the explicit selector exception in `docs/skills.md`; the
  optional catalogue rewrite was rewound. `test/contract/skill-hardening-clarity.test.ts` (search: `keeps the reference manifest and public documentation aligned`)
  caught the mismatch. `stats --check` also caught a historical pointer to `Added-test dispositions` in
  `workflow/skills/goat-clarity/SKILL.md` at `65c0c399`. Retain semantic anchors beside delegated owners and inspect every consumer before deleting its text.

- **Recurrence 2026-09-09:** The clarity dependency case passed a path to a helper that requires Markdown text and a source label. The missing-heading
  setup exception did not test the intended rule. Correct arguments exposed the actual missing instruction before guidance changed.
  `test/contract/skill-hardening.helpers.ts` (search: `readMarkdownSubsection`), `test/contract/skill-hardening-clarity-proof.cases.ts` (search: `uses
  drift-safe selector inventories and content identity`).

- **Recurrence 2026-09-09:** A claimed complete critique fixture omitted its second-pass prompt and clean marker. One original-loaded reader
  rejected it while another accepted it; rebuilding the control from a complete native return restored valid admission in four independent originals.
  The first new contract batch also exceeded the 1000-substantive-line limit; grouping unchanged assertions restored the size gate without removing
  a case. Owners: `workflow/skills/goat-critique/references/sub-agent-directives.md` (search: `Clean-result attestation`),
  `test/contract/skill-hardening-skills-2.test.ts` (search: `accepts verified clean goat-critique results without fabricated findings`),
  `.gruff-ts.yaml` (search: `size.file-length`).

- **Recurrence 2026-09-26:** Documenting the recovery guard changed the architecture claim path and the manifest's claim recovery wording. The full fast suite failed its local-data contract, which pins both phrases. Restoring the claim contract and adding guard detail beside it passed the focused contract. `test/contract/local-data-contract.test.ts` (search: `registers path-write claims as transient fail-closed coordination`), `.goat-flow/architecture.md` (search: `Local coordination state`), `workflow/manifest.json` (search: `exclusive path-write coordination`).

**Recurrence 2026-10-01:** A new Gruff test guessed the result label as `clean` instead of the observed `pass`, and native launch fixtures put `call` and `start` outside the explicit cmd body. The first assertions failed before proving the intended regressions. Read the result vocabulary and interpreter boundary before extending a fixture. For native WSL-to-cmd probes, inspect the transported bytes: argv quoting inserted backslashes into a quoted echo control, while stdin preserved the intended command and established the literal-caret result. A quality-diff wording change also left a row-integrity assertion matching the old prefix; preserve its control-character invariant while updating the displayed text. Owners: `test/integration/gruff-code-quality-contract.test.ts` (search: `deduplicates verified health when mkdir refuses absolute paths`), `workflow/hooks/deny-dangerous/corpus.json` (search: `cmd caret-obfuscated publication`), and `test/unit/quality-diff-delta-tag.test.ts` (search: `keeps line-feed and carriage-return summaries on their own rows`).

**Recurrence 2026-10-01:** Three text assertions failed against the CLI's default JSON output. Read format defaults; explicit `--format text` restored the suite. `test/integration/quality-history-diff.test.ts` (search: `retains workspace conclusions`).

**Recurrence 2026-10-11:** Removing the runner's performance mode also rewrote the adjacent concurrency ternary; the first fast suite failed one source-regex pin that the grep for the removed mode's names could not find. Restoring the pinned line fixed it: search each adjacent edited line for its exact text. `scripts/run-tests.mjs` (search: `testConcurrencyForMode`), `test/integration/preflight-progress.test.ts` (search: `keeps fast concurrency bounded`).

- **Recurrence 2026-10-18:** Moving quality version/rubric cases from CLI processes to the shared parser modes renamed a test title still cited by a lesson. All 151 focused tests passed, but preflight reported a stale reference. Restore the stable test title when changing execution level, or migrate its durable consumers in the same packet; assertion equivalence alone does not preserve retrieval. Evidence: `test/unit/quality-subcommands.test.ts` (search: `parses ${name} as legacy and rejects it under current schema rules`) and `.goat-flow/learning-loop/lessons/audit-contracts.md` (search: `Recurrence 2026-09-30`).

- **Recurrence 2026-11-28:** Adding the existing-test run to goat-qa's Phase 2 gate sentence failed the same goat-qa contract as the 2026-08-23 recurrence. The RED run could not show it, because the old sentence was still present then. Only searching the tests for the exact old sentence before drafting would have caught it. The fix loosened the pattern to the invariant (gap analysis, Refuted Candidates and Verification Integrity after the disproval pass), so the new wording is not pinned twice. `test/contract/skill-hardening-skills-1.test.ts` (search: `requires goat-qa Standard-mode gap output`).

- **Recurrence 2026-11-28 (manifest list):** The next goat-qa change searched the tests for every sentence it rewrote, but not for the manifest array it extended. A contract that compares goat-qa's whole reference list for exact equality failed only after the guidance landed. Pins include data shapes: search the tests for the exact list or key being changed, not only the prose. `test/contract/skill-hardening-skills-1.test.ts` (search: `loads goat-qa output templates progressively from canonical references`).

- **Recurrence 2026-11-28 (review chunking):** Capitalizing `never guess commit windows` failed a case-sensitive contract. Renaming `stops oversized inferred branch scopes before review begins` also left two lessons with stale citations. Preserve exact phrases when the rule stays the same and update citations when a test changes behavior. `test/contract/skill-hardening-review-1.test.ts` (search: `announces chunks and proceeds automatically within an oversized selected scope`).
