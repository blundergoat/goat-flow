---
category: contract-testing
last_reviewed: 2027-01-01
---

**Scope:** Tests that pin a contract rather than behaviour - exact wording, path semantics, word budgets, and user-visible serialization. Changing text that a test already pins, and searching for the pin first, is [contract-pinned-wording.md](contract-pinned-wording.md). When the thing under test is a hook, dashboard surface, or fixture, use the bucket that owns it.

Related evidence moved intact to [instruction-word-budgets.md](instruction-word-budgets.md).

## Lesson: Skill compaction must preserve indexed semantic anchors

**Status:** active | **Created:** 2026-07-12
**Severity:** INTEGRATION

**Decision changed:** Preserve skill decision rules before optimizing word-count headroom; retain semantic anchors and verify meaning as well as contracts.

**Trigger phase:** ACT
**Caught at:** VERIFY

**Incident count:** 26

**Latest occurrence:** 2027-01-01

**Prevention:** Search indexes, contracts, and tracked semantic-anchor references before changing headings or compacting prose; run focused contracts and `stats --check`; repair anchors together. Before moving entries, search the source bucket path as well as each heading; citations can target text inside an entry. Never head-cap or single-line that sweep: the pinned citation listed thirteenth, or split across a line break, is the one that breaks.

Treat the word cap as a validation constraint, not a target for spare headroom. Near-limit guidance is acceptable when its words improve agent decisions.
Remove repetition only after checking what it enforces; preserve prerequisites, exceptions, authority boundaries, evidence rules, and useful examples.
When a cut changes a decision or makes a rule ambiguous, restore it and remove lower-value text instead; never weaken the rule to satisfy the count.

**What happened:** Repeated prose edits removed or changed durable or contract-pinned anchors:

- **2026-07-12:** A milestone compaction removed the cited `Use when work needs milestone tracking` phrase, and stats caught the footgun that cited it.
- **2026-07-13:** A preamble compaction removed a cited anchor that stats restored; `workflow/skills/reference/skill-preamble.md` (search: `Routing rule`).
- **2026-07-16:** A dispatcher compaction removed a cited anchor; `workflow/skills/goat/SKILL.md` (search: `Emit a Route Snapshot`).
- **2026-07-17:** A goat-qa compaction removed a cited anchor; `workflow/skills/goat-qa/SKILL.md` (search: `safe to skip more PTY timing tests`).
- **2026-07-19:** A second preamble compaction removed two anchors that stats and `test/integration/preamble-sync.test.ts` restored; `workflow/skills/reference/skill-preamble.md` (search: `If stale, emit`).
- **2026-08-01:** A review-contract rollout changed pinned wording and split one code span; focused contracts corrected both.
- **2026-08-01 (R-ID):** A follow-up change removed “with R-ID”, and contracts restored it. Evidence: `test/contract/skill-hardening-review-2.test.ts` (search: `gives goat-review findings stable IDs, harm, and distinct evidence axes`).
- **2026-08-09:** A prose-style pass changed `Decide First` to sentence case and broke a learning-loop semantic anchor. The midpoint content audit caught `stale-semantic-anchor`; restoring `docs/skill-authoring.md` (search: `## Decide First`) preserved the reference.
- **2026-08-09 v1.15.1 goat-critique:** The new clean-attestation contract passed within budget, but the first compaction removed four phrases pinned by the adjacent meta-rubric contract. The focused suite reported 17/18 until those phrases were restored and unpinned output-list prose paid the word cost. Evidence: `test/contract/skill-hardening-skills-2.test.ts` (search: `uses one reproducible goat-critique meta-audit rubric`).
- **2026-09-04:** the content audit found that ADR-006 still cited a shared-preamble phrase shortened during compaction. Updating the decision's needle to the current wording restored the semantic-anchor contract. Evidence: `.goat-flow/learning-loop/decisions/ADR-006-autonomous-skill-mode.md` (search: `an invoked skill runs its full protocol`) and `.goat-flow/skill-docs/skill-preamble.md` (search: `an invoked skill runs its full protocol`).
- **2026-09-04 release acceptance:** Consolidating a timing recurrence removed its cited `go-live activation` heading fragment. `stats --check` rejected the stale inbound reference; restoring the fragment preserved the existing anchor without dropping the expanded timing rule. Evidence: `.goat-flow/learning-loop/lessons/verification-size-gates.md` (search: `go-live activation`) and `.goat-flow/learning-loop/lessons/milestone-timing.md` (search: `go-live activation`).
- **2026-09-05 ADR concision rewrite:** Condensing 30 ADRs dropped twelve phrases pinned by contract tests or learning-loop anchors across six records: `return-to-implement` and two siblings in ADR-005, four headings and sentences in ADR-006, `A skill must have at least one of` and `explicit user acceptance for each compatibility break` in ADR-009, `Canonical agents` in ADR-020, `shipped and reverted` in ADR-037, and `exec form` in ADR-053. The pre-rewrite sweep found 14 anchors and missed these because its grep was capped at 12 lines and single-line. `stats --check` and the three ADR-reading contracts caught every one, and all were restored verbatim. Evidence: `.goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md` (search: `explicit user acceptance for each compatibility break`) and `test/contract/skill-hardening-clarity.test.ts` (search: `keeps the accepted clarity authority aligned`).

**Recurrence 2026-09-13 (bucket split):** Searching only the four moved lesson headings missed two citations to text inside an entry. The first `stats --check` reported two `stale-ref` findings after the split. Before moving entries, inventory references to the source bucket and validate every cited needle against its destination; heading preservation alone does not preserve citation paths. Evidence: `.goat-flow/learning-loop/lessons/milestone-timing.md` (search: `go-live activation`) and `.goat-flow/learning-loop/lessons/verification-size-gates.md` (search: `go-live activation`).

**Recurrence 2026-09-21 (v1.17.0 release headroom):** Compaction across functional skill roots and the shared preamble paraphrased exact phrases used by contract consumers. The broad hardening suite rejected the first pass; restoring pinned phrases recovered structural acceptance, but did not prove that all meaning survived. Inventory exact assertions before compaction, then run the whole hardening suite after each canonical-to-installed mirror sync. Evidence: `test/contract/skill-hardening-contracts.test.ts` (search: `functional skills stay within the 2500-word cap in canonical guidance`) and `test/contract/skill-hardening-review-2.test.ts` (search: `pins one severity vocabulary and canonical integrity field shapes`).

**Recurrence 2026-09-22 (release recheck):** Passing phrase contracts missed two semantic mistakes. The new critique bands rated the critic's return, so an isolated application check returned `BLOCK / STRONG` for a plan with a confirmed fatal defect. Clarity compaction also dropped the eligible-documentation qualifier from its fallback question, exposing source-only selections to an irrelevant prompt. Restoring the qualifier and making bands rate the artifact produced `BLOCK / FLAWED`; clean and incomplete-coverage controls stayed separate. Use isolated application checks for changed meanings, not just token presence. The same recheck renamed a preflight test without updating its lesson citation; preflight caught the stale reference. Search callers and durable anchors before renaming test titles as well as code symbols. Evidence: `workflow/skills/goat-critique/references/sub-agent-directives.md` (search: `bands rate the reviewed artifact`), `test/contract/skill-hardening-skills-1.test.ts` (search: `gives goat-critique one result envelope`), and `test/contract/skill-hardening-clarity.test.ts` (search: `intent before keyword`).

**Recurrence 2026-10-15 (canonical contract checks):** Renaming the word-cap test preserved 525 passing tests but left six citations in four learning-loop files stale; `stats --check` reported four stale-reference findings. Search every old test title before renaming it, and include citation repairs in the approved scope. Contract success does not prove citation validity. Evidence: `test/contract/skill-hardening-contracts.test.ts` (search: `functional skills stay within the 2500-word cap in canonical guidance`) and `scripts/check-touched.mjs` (search: `Stats`).

The follow-up meaning review found further losses that the passing contracts had missed:

- Review lost mutation/default checks and the requirement for visible success: `workflow/skills/goat-review/SKILL.md` (search: `without visible success`).
- Clarity broadened semantic authority drift to any drift: `workflow/skills/goat-clarity/SKILL.md` (search: `Semantic authority drift`).
- Security shortened unavailable tools to tools: `workflow/skills/goat-security/SKILL.md` (search: `unavailable tools are not evidence`).
- Proof wording lost its explicit freshness rule: `workflow/skills/reference/skill-preamble.md` (search: `after the last change it covers, never from recall`).

Restoring these qualifiers and their installed mirrors passed 280 focused checks; this proves contract acceptance, not full runtime skill qualification.
Compare the decisions a reader would make before and after compression, including qualifiers that no assertion pins.

**Recurrence 2026-09-22 (skill-root reserve):** Static meaning checks found:

- QA's local Proof Gate covers every coverage claim; the shared gate covers completion, fix, and passing claims. Restore the extension: `workflow/skills/goat-qa/SKILL.md` (search: `every claim made in the gap analysis or testing plan`), `test/contract/skill-hardening-shared-2.test.ts` (search: `QA additionally extends the Proof Gate beyond completion claims`).
- Area audits lost Footgun Cross-Check and Systemic Patterns when the both-mode directive was removed; all 241 contracts still passed. Restore and pin both routes: `test/contract/skill-hardening-review-1.test.ts` (search: `keeps area audits independent of diff-only metadata and verdicts`).
- The umbrella check caught clarity's removed `Accept one target form:`, which its quality prompt uses to count forms. Restore it: `test/unit/quality-report-contract.test.ts` (search: `goat-clarity target forms must stay parseable`).
- Restore critique's three named brevity-rule sections: `workflow/skills/goat-critique/SKILL.md` (search: `Terse-first directive`).

Preserve applicability when consolidating procedures; test relocated fields through their actual owners. These checks do not qualify runtime skill behaviour.

- **Recurrence 2026-12-12:** Shortening `workflow/skills/goat-plan/SKILL.md` dropped `rendering`. The template test accepted the plan, but `test/contract/skill-hardening-plan-2.test.ts` (search: `Small, Standard, or high-risk rendering`) caught the omission. Run both planning contracts alongside the template test.
- **Recurrence 2026-12-12:** Capitalizing `report` in `workflow/skills/goat-qa/SKILL.md` broke the case-sensitive check in `test/contract/goat-qa-execution.test.ts` (search: `report each check run with its actual result`). Rerun the owning contract after the last wording edit, even if only capitalization changed.
- **Recurrence 2026-12-12:** Rewording final validation in `docs/skills.md` broke `test/contract/skill-hardening-shared-1.test.ts` (search: `keeps public skill workflows aligned`). Search for the guide's path across all contracts. The review tests alone missed the shared check.
- **Recurrence 2026-12-12:** The short dispatcher path in `docs/skills.md` only resolved inside an agent's skills directory. Link to the source from the guide and check the installed paths separately. `scripts/check-path-integrity.sh` (search: `Resolve relative to doc dir, then repo root`) checks both locations for a literal path.
- **Recurrence 2026-12-24:** Trimming `workflow/skills/goat-critique/SKILL.md` dropped a pinned sentence that a search for `A/B/C/D` had reported as unpinned, because the test's regex writes it as `A\/B\/C\/D`. Search for a slash-free part of the phrase before cutting. The same change's first failing run also counted a test that had stopped on a missing import: read each failure message before accepting it as the expected failure. `test/contract/skill-hardening-skills-2.test.ts` (search: `keeps goat-critique host-owned so human gates cannot auto-convert`).
- **Recurrence 2026-12-31:** Trimming `workflow/skills/goat-review/SKILL.md` broke seven pinned rules. The five planned contract files caught six. The seventh sat in a shared file outside that list, and a search for its heading missed it because the test's regex escapes the slash. Run every file in `test/contract` after each trim, not a chosen list. `test/contract/skill-hardening-shared-2.test.ts` (search: `keeps direction audits advisory, grounded, and separate from defect verdicts`).
- **Recurrence 2026-12-12:** The focused playbook tests missed two edits that broke four lesson citations. `stats --check` caught both a rewording in `.goat-flow/skill-docs/playbooks/naming-and-placement.md` (search: `Reconcile work using one unit per equation`) and a capitalisation change in `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` (search: `report only current-run counts`). Check quoted phrases with their original case before editing.
- **Recurrence 2027-01-01:** All browser discovery tests passed after the shared rule changed, but `stats --check` caught a broken citation in `.goat-flow/learning-loop/lessons/skill-trial-evidence.md` (search: `A goat-qa change planned a browser-check rule`). Searching only the end of the sentence missed the quoted trigger at the start. Restoring that trigger kept the guide reachable and the citation valid. The first full run also caught two missing interface checks in `test/unit/dashboard-custom-prompts.test.ts` (search: `preset through the detected CLI interface`). Check dashboard prompts against both their unit tests and the shared instruction contracts.
- **Recurrence 2027-01-01:** A dispatcher edit kept the approval requirement but rephrased it. The search covered the reply fields and missed the separate planning handoff check in `test/contract/skill-hardening-shared-1.test.ts` (search: `carries explicit build intent through planning into ordinary ACT`). The focused suite caught the mismatch before the trials. Search for the handoff flag as well as the reply fields.

**Root cause:** Edited prose carried both durable anchors and conditions that token checks did not fully protect.

---

## Lesson: Source-regex dashboard tests must tolerate formatter reflow

**Status:** active | **Created:** 2026-05-11
**Severity:** INTEGRATION
**Incident count:** 6 | **Latest occurrence:** 2026-08-14

**Prevention:** After changing source-grep tests for dashboard classic scripts, run Prettier before the focused test rerun. If a regex only protects structure, make whitespace flexible enough for formatter reflow or use a small VM helper test instead.

**What happened:** During the dashboard terminal paste-submission fix, focused `test/unit/dashboard-terminal-launch.test.ts` first passed. After Prettier formatted the touched files, the rerun failed only because the "warms xterm" source assertion expected a multi-line `if` block shape that Prettier collapsed into one line. The runtime behavior was still correct; the test was over-specified to formatting.

**Root cause:** A classic-script source grep test used a whitespace-sensitive regex to assert control-flow structure. Formatter reflow changed the syntax layout without changing semantics.

**Fix:** Keep source-regex tests focused on semantic tokens and tolerate formatter-owned whitespace. Evidence anchors: `test/unit/dashboard-terminal-launch/launch-flow-06.test.ts` (search: `warms xterm when the workspace or setup view opens`), `src/dashboard/dashboard-app-init.ts` (search: `view === "workspace" || view === "setup"`).

**Recurrence (2026-08-14):** A new Gruff D6 assertion preserved the intended qualifier order but required a literal space between `non-obvious` and `contract`; Markdown wrapping inserted a newline and left correct prose RED. Allowing whitespace only at that gap kept the semantic boundary pinned without owning layout. Evidence anchor: `test/contract/comment-playbook-doctrine.test.ts` (search: `file\/module\/class boundary has a non-obvious\s+contract`).

**Recurrence 2026-05-12:** While self-hosting xterm assets, `test/integration/dashboard-server.test.ts` fetched `/assets/xterm.js` successfully but failed because the assertion looked for `XTerm`, a string not present in the minified upstream bundle. The route was correct; the test anchor was wrong. For vendored/minified assets, assert route status/content type and stable feature strings observed in the actual bundle, such as `bracketedPasteMode`, not package names or branding text.

**Recurrence 2026-05-16:** While moving setup instruction surfaces into manifest-backed agent capabilities, full `npm test` failed because a source-grep prompt test still asserted literal `CLAUDE.md, .claude/settings.json` strings in `dashboard-setup-quality.ts`. The product change was correct; the test had become a stale parallel authority. For manifest-backed refactors, update source-grep tests to assert the data boundary (`workflow/manifest.json` plus injected fields) instead of the old duplicated literals.

**Recurrences 2026-05-27 and 2026-05-31:** `npx prettier --check` flagged touched dashboard classic-script test files - `test/unit/dashboard-terminal-launch.test.ts` after long fake-timer assertions (paste-submit hardening in `src/dashboard/dashboard-terminal.ts`), then `test/unit/dashboard-terminal-launch/helpers.ts` after a rename's source-list edit. Running Prettier on the touched files before the focused rerun fixed both. Prevention unchanged: format changed dashboard classic-script tests before claiming verification complete.
---

## Lesson: Config mergers must preserve user-visible serialization

**Status:** active | **Created:** 2026-08-12 | **Evidence:** OBSERVED
**Severity:** INTEGRATION

**Decision changed:** Compare both parsed state and serialized output when replacing migration logic, and seed compatibility proof through the predecessor producer when it remains callable.

**Trigger phase:** ACT | **Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-09-07

**Prevention:** When migrating serialized state, reproduce its whitespace, trailing newline, key shape, and ordering contract as well as parsed semantics. Drive at least one compatibility fixture through the supported predecessor writer instead of rebuilding its output from the new reader's assumptions. At a provider boundary, validate adaptation, decode stdout, and inspect the actual host feedback field before asserting line count or exact retained content. Absence of `Coverage:` proves neither successful adaptation nor one-line feedback. Require the observed bad variant to fail the decisive assertion while valid detailed-output controls remain valid.

**What happened:** The generated desired-state merger produced semantically correct Codex hooks but wrote minified JSON. The focused installer matrix failed two user-visible formatting assertions, including the expected `"timeout": 90` form.

**Root cause:** I reused compact serialization for both semantic equality and the final file write, overlooking the installer's established two-space JSON output.

**Fix:** Keep compact JSON only for before/after comparison and pretty-print the user file. Evidence anchors: `src/cli/server/agent-hook-writer.ts` (search: `JSON.stringify(config, null, 2)`) and `test/integration/setup-install-agent-matrix.test.ts` (search: `"timeout": 90`).

**Recurrence 2026-08-27:** The first v2 bootstrap fixture rebuilt small v1 files in an order that happened to satisfy the new UTF-8 canonicalizer. The production v1 writer orders its complete path set with `localeCompare`; a direct writer-to-facade reproduction returned `malformed-blocking` for every agent shape checked. The correction preserves parsed v1 row order during byte normalization, then applies UTF-8 sorting only to the virtual v2 state. Evidence anchors: `src/cli/managed-setup-state.ts` (search: `V1 predates UTF-8 canonical ordering`) and `test/unit/managed-setup-preview.test.ts` (search: `bootstraps a baseline written by the v1 state writer`).


**Recurrence 2026-09-07:** The review found that a helper stringified the whole adapter result before inspecting feedback. JSON escaping hid decoded line breaks from the old line-count assertion; the reviewed newline mutation survived that check. The word `Coverage:` itself remains searchable through ordinary JSON escaping, so its absence was not the decisive regression discriminator. The current helper parses stdout and selects the host feedback field; each provider case checks the exact decoded message and its real line count. Evidence: `test/unit/hook-provider-adapters.test.ts` (search: `providerFeedbackText`, `compacts only the verified non-source Gruff advisory for`), `workflow/hooks/hook-provider-adapters.mjs` (search: `renderHookResultMessage`, `adaptPostToolResult`). These are the observable representation and regression boundaries, not proof that the original executor performed a mutation check.

---

## Lesson: Retire shared contract vocabulary only after predecessor consumers migrate

**Status:** active | **Created:** 2026-08-27
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-08-28

**Decision changed:** Stop emitting predecessor-only values at the new boundary first; narrow a shared type only after every producer and consumer has migrated.

**Trigger phase:** SCOPE | **Caught at:** VERIFY

**Prevention:** Before narrowing an exported union during a staged migration, search every producer and consumer. Keep predecessor-only members available to unmigrated internals while making the new public boundary use only its replacement vocabulary.

**What happened:** The first v2 status-union migration removed `"invalid"` from `ManagedSetupBaselineStatus` while the v1 state reader still returned it and admission still compared against it. TypeScript rejected both predecessor consumers. The correction retained `"invalid"` as an internal compatibility member while the v2 preview reports the granular replacement statuses and never emits it.

**Recurrence 2026-08-28:** One task migrated the final direct per-agent reader, after which Knip proved that no module imported the status union. The union and its `"invalid"` compatibility member remain module-local because preview and admission still classify that conservative internal state; only the obsolete export was retired. Run the exact consumer search and Knip immediately after the final import disappears, then refresh durable anchors in the same slice.

**Root cause:** I changed the shared type at the migrated producer boundary without first accounting for consumers that still owned predecessor behavior.

**Evidence anchors:** `src/cli/managed-setup-preview.ts` (search: `type ManagedSetupBaselineStatus`), `src/cli/managed-setup-preview.ts` (search: `baselineStatus === "invalid"`), and `src/cli/managed-setup-admission.ts` (search: `baselineStatus === "invalid"`).

---

## Lesson: Regressions caught too late - tests run at milestone granularity, not edit granularity

**Status:** active | **Created:** 2026-04-05
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-08-14

**Prevention:**
1. Consider an optional post-write hook that runs the project's test command after file changes (configured via `config.yaml`, off by default)
2. Add a "run tests" checkpoint every N edits to skills with implementation phases, not just at phase boundaries
3. For test-heavy projects (1000+ tests), a focused test subset (changed files only) avoids the full-suite penalty while still catching regressions early
4. Treat an explicit mid-implementation proof as a write boundary: stop later edits until the named focused slice is green.
---

**What happened:** Claude Insights reported 68 buggy-code friction events across 112 sessions (61% of sessions had at least one). The `/goat-qa` skill generates test plans after implementation, and `stop-lint.sh` used to run linting after every turn before its removal from goat-flow core per ADR-037, but neither caught logic regressions mid-implementation. Tests only run when the user explicitly asks or when a milestone completes. Regressions introduced in turn 3 of a 10-turn implementation aren't caught until the end, when the debugging context is stale.

**Recurrence (2026-08-14):** During comment-doctrine work, reader/layer and defect-vocabulary edits crossed a declared focused-test checkpoint before the earlier width/branch slice was proven green. The later edits were rewound and resumed only after the intended contract slice passed. Evidence anchor: `test/contract/comment-playbook-doctrine.test.ts` (search: `treats 150 as a ceiling instead of a width target`).

**Root cause:** The verification loop runs at the wrong granularity. Lint after every turn catches syntax. Tests after every milestone catch logic. The gap between these two is where regressions hide.

## Lesson: Semantic drift checks must normalize natural-language lists before claiming mismatch

**Status:** active | **Created:** 2026-04-18

**Prevention:**
1. When adding semantic drift checks for prose, test both a known-bad example and the current canonical wording.
2. Normalize natural-language list glue (`and`, Oxford commas, surrounding whitespace) before comparing against code-backed enumerations.
3. Treat a new drift rule that immediately flags corrected docs as a checker bug until the parser is disproven.

**What happened:** A new semantic-drift check was added for the runner list in `docs/dashboard.md`. The first verification run still failed content audit even after the doc was corrected to "Claude, Codex, and Gemini". The checker split on commas before handling the Oxford-comma `and`, so it parsed the claim as `["Claude", "Codex", "and Gemini"]` and reported a false mismatch against the manifest-backed list.

**Root cause:** The drift check compared human-written prose too literally. It handled exact token matches but not natural-language list formatting, so a doc that was semantically correct still failed verification. The bug was in the checker, not in the docs.

**Fix:** Normalize list items before comparison by stripping a leading `and ` token after the split, then add a regression test that proves the current dashboard wording does not trigger `dashboard-runner-drift`.

---

## Lesson: Filtered manifest ids still need explicit indexed-lookup proof in TypeScript

**Status:** active | **Created:** 2026-04-21
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-07-04

**Prevention:**
1. After refactoring manifest/registry code that filters ids and then indexes a `Record`, run `npm run typecheck` even if the focused unit tests already pass.
2. When a helper signature or typed callback changes in a touched `.ts` file, include `prettier --check` or `prettier --write` in the focused verification pass before closeout.
---

**What happened:** A manifest-backed registry cleanup reused one `loadManifest().agents` snapshot per public call and filtered configured ids with `isKnownAgentId()`. The focused unit tests passed, but the first `npm run typecheck` still failed on the follow-up mapping step because `agents[id]` was treated as possibly `undefined` inside `.map((id) => toRuntimeProfile(id, agents[id]))`. The same verification pass also caught a Prettier reflow issue in the touched registry file.

**Root cause:** Runtime truth from a filter callback does not always carry through to a later indexed `Record<string, T>` lookup strongly enough for TypeScript to discharge `undefined`. The refactor was logically correct, but the type proof at the final lookup site was incomplete. Formatting drift surfaced because the new helper signature changed line wrapping and the file had not yet been reflowed.

**Fix:** Add the explicit proof at the indexed lookup site (`agents[id]!` or a typed-entry helper), run Prettier on the touched TypeScript file, and rerun the exact failing gates.

**Recurrence 2026-07-04:** While addressing PR #54 review feedback, the first
`npm run typecheck` caught `TS4104` after `classifyProjectState` assigned the
readonly result of `getSkillNames()` to a mutable `string[]`. The fix was to
keep the manifest-derived list readonly through the local variable and helper
parameter. Evidence anchor: `src/cli/classify-state.ts` (search: `let canonicalSkills: readonly string[]`).

## Lesson: Semantic prose contracts must bind to the owned section

**Status:** active | **Created:** 2026-08-14
**Severity:** INTEGRATION

**Decision changed:** Make semantic wording assertions case-insensitive unless casing is the contract, and bound shared files to the exact owned section, object, or fence.

**Trigger phase:** ACT | **Incident count:** 10 | **Latest occurrence:** 2026-12-22
**Caught at:** VERIFY

**Prevention:**
1. Treat capitalization as formatter or prose presentation unless exact casing is itself the contract.
2. Extract the narrowest semantic owner: a fenced template, named section, or explicit object set.
3. Keep unrelated sibling content outside neutrality and doctrine assertions.
4. Rerun the focused contract before expanding verification.
5. When a downstream check counts prose records, define canonical values in the producer and normalize only presentation wrappers; do not infer identity from unconstrained display text.
6. In sentence-bounded prose regexes, tolerate Markdown whitespace and grammatical inflection that do not carry policy; keep the semantic actors, action, and boundary pinned.
7. Pin the words that set a rule's direction, such as `No`, `must` or an exception. Then reverse the rule in a scratch copy and confirm the test fails.
---

**What happened:** The first partial GREEN for test-selection rejected correct prose because heading and table capitalization differed; it also stopped a template block at a nested heading before its records and scanned an entire shared preset catalog instead of the four owned prompts. Evidence anchors: `test/contract/test-selection-playbook-doctrine.test.ts` (search: `function templateBlock`) and (search: `affectedPresetIds`).

**Recurrence (2026-08-14):** The first portability sweep repeated the shared-container mistake by scanning every complete ledger file. It stopped on an older absolute path in the generated lessons index, while the local milestone necessarily contained the deny patterns it documented. The corrected proof keeps ledger existence exhaustive but binds residue assertions to the redacted receipts, new doctrine, byte-identical catalog mirror, and exact QA-facing owner slices. Evidence anchor: `test/contract/test-selection-playbook-doctrine.test.ts` (search: `test-selection source neutrality`).

**Recurrence (2026-08-14):** The first playbook-precedence GREEN rejected three correct fallback clauses because the semantic matcher accepted singular `default` but not plural `defaults`. The doctrine was present; the contract owned incidental morphology. Expanding only that token to `defaults?` restored semantic variation without weakening the bounded authority checks. A sentence-level sweep then found an identical protected-boundary sentence in three disciplines; varying those sentences kept the shared meaning without turning one formulation into policy. Evidence anchor: `test/contract/playbook-precedence-doctrine.test.ts` (search: `generic fallback is not bounded`).

**Recurrence (2026-08-14):** The first unsafe-authority sweep searched every playbook for `This playbook owns` and rejected valid discipline routing in `writing-human-facing-prose.md` plus an out-of-scope hook playbook. The corrected sweep inspects precedence direction inside the eight target disciplines and keeps unrelated ownership statements outside the semantic owner. Evidence anchor: `workflow/skills/playbooks/writing-human-facing-prose.md` (search: `Sibling playbooks own`).

**Recurrence (2026-08-15):** Goat-clarity's first-use cardinality proof expected literal lowercase agent and selector IDs, while the receipt template allowed a free-form integration name and accepted invocation. Real agents emitted values such as `Codex`, `uncommitted files`, and Markdown-emphasized labels, so a complete receipt could never satisfy its consumer. The correction makes canonical IDs part of the producer contract and lets the scanner ignore optional emphasis without weakening the values. Evidence anchors: `workflow/skills/goat-clarity/SKILL.md` (search: `Agent: <claude | codex | antigravity | copilot>`) and `test/contract/skill-hardening-clarity.test.ts` (search: `Selector: <github-pr | uncommitted | paths>`; the selector kinds collapsed to `paths` on 2026-08-19 when path lists became one selector).

**Recurrence (2026-08-17):** New goat-clarity disposition contracts first rejected correct Markdown wrapping at `uncertain identity` and `bound comparison baseline`, while an older literal assertion rejected the grammatical change from `keep` to `keeps`. The correction made whitespace flexible only inside the same bounded sentence and aligned the existing phrase pin with the producer without weakening the replacement-coverage requirement. Evidence anchors: `test/contract/test-selection-playbook-doctrine.test.ts` (search: `rename-shaped pair with uncertain\s+identity`) and `test/contract/skill-hardening-clarity.test.ts` at `65c0c399` under `reports test-value dispositions without mutating test meaning`.

**Recurrence (2026-08-29):** A preflight contract used one greedy file-wide regex to require `instruction-files`, `new Set`, and `instruction_file`. Replacing the owned mode body with `process.exit(0)` still matched those tokens in later sibling modes, so the test could pass after deduplication was removed. The correction locates the exact `instruction-files` mode boundaries, slices only that owner, and asserts the deduplication tokens inside it. Evidence anchor: `test/contract/command-phrases.test.ts` (search: `instruction-files must remain a bounded manifest mode`).

**Recurrence 2026-09-27:** I changed critique routing prose before checking its literal pin; the fast suite failed. `test/contract/skill-hardening-skills-2.test.ts` at `7ac2b595` under `defines evidence-based goat-critique ranking criteria` required the criteria and explicit reference path in their owning section. The rankings and that test were retired on 2026-12-24.

**Recurrence 2026-12-21:** A local Clarity probe rejected a line break between “four” and “lines”. The durable helper in `test/contract/skill-hardening-clarity.test.ts` (search: `function assertGuidanceIncludesAll`) normalizes prose whitespace before checking required phrases (the four-line mid-turn preview itself was later retired under `keeps the full snapshot internal in interactive sessions`).

**Recurrence 2026-12-22:** New playbook assertions matched only the middle of each rule. "Secrets may be copied to chat" still passed a pattern meant to forbid it, and two review rounds found seven such gaps. The patterns now include the opening words and exceptions, and reversing each of 13 phrases fails the suite. `test/unit/playbook-safety-evidence.test.ts` (search: `No secret, raw scanner output or matched text was copied`).

**Root cause:** Assertions coupled doctrine to incidental formatting, sibling content or unpromised canonical values.

**Fix:** Bind checks to the owning section, code fence or object; tolerate presentation-only casing and whitespace. Require canonical producer values for machine-counted records. Check path existence separately from content.
