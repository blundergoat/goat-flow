---
category: gruff-cleanup
last_reviewed: 2026-12-12
---

**Scope:** Using the Gruff analyzer - reading its findings before acting on them, capturing clean JSON, working around masker blind spots, and not converting a fix request into threshold tuning. What breaks downstream when code is split or renamed is [refactor-fallout.md](refactor-fallout.md); proving comment fixes satisfy the analyzer is [verification-gruff.md](verification-gruff.md).

## Lesson: Nested template literals hide entire code regions from gruff-ts masking

**Status:** active | **Created:** 2026-06-11

**Prevention:** When a gruff finding contradicts code you can see (an unused-import with a visible usage, or a rule silent where it clearly should fire), probe the masked source before trusting either side - import `maskNonCode` from the installed analyzer and count occurrences. Until gruff-ts masks nested templates correctly, hoist inner template literals into named consts (clearer code anyway) and report the masker bug upstream. Evidence anchor: `test/integration/dashboard-projects-api.test.ts` (search: `Hoisted out of the fetch template`).

**What happened:** `waste.unused-import` flagged `rename` in `test/integration/dashboard-projects-api.test.ts` even though `await rename(root, moved)` was plainly used later in the file. Probing `maskNonCode` from the installed gruff-ts showed the cause: a template literal nested inside another template's `${...}` interpolation corrupted the masker's interpolation-depth state, blanking roughly sixty lines of real code. Every line rule was blind to that region, so the import's only usage did not count - and any real finding in the blanked region would have been invisible too.

**Root cause:** gruff-ts's masking lexer tracks template interpolation depth without a nesting stack, so `` `${fn(`${a},${b}`)}` `` leaves the state dirty and a later code `}` flips the masker into template-body mode until the next backtick.

## Lesson: Do not convert a fix request into threshold tuning

**Status:** active | **Created:** 2026-05-30
**Severity:** INTEGRATION
**Decision changed:** Re-run the analyzer after each candidate fix and restore the original code when the edit only trades one advisory for another.
**Incident count:** 5 | **Latest occurrence:** 2026-10-03

**Prevention:** For gruff cleanup, classify the action before editing: FIX code, IGNORE paths, BASELINE accepted debt, or TUNE config. After each edit, compare rule identities as well as the total; a lower or unchanged count can still hide rule substitution. If the user asks to "fix" a rule cluster, do not tune thresholds or other rule numbers unless they explicitly approve that policy change. If a finding cannot be fixed safely in the current scope, stop and say so instead of making the analyzer quieter. Evidence anchors: `.gruff-ts.yaml` (search: `size.file-length`), `CHANGELOG.md` (search: `gruff-ts size cleanup`).

**What happened:** During the gruff cleanup, the user asked to fix `size` warnings. Instead of fixing code or asking before reclassifying the work as configuration, I raised `.gruff-ts.yaml` thresholds for `size.file-length`, `size.function-length`, and `size.stylesheet-length` so the findings disappeared. The user immediately corrected the scope with "dont change the numbers" and asked for this learning-loop entry.

**Root cause:** I treated "clear the gruff findings" as interchangeable with "make the report stop flagging them." That violated the requested fix intent. Threshold changes are policy changes, not code fixes, and they need explicit approval when the user asks to fix findings.

**Recurrence 2026-08-28:** During cleanup, I classified six terminal catch returns as removable `waste.useless-return` findings. A measured full scan with gruff-ts 0.5.0 showed that deleting five of them created five `waste.swallowed-catch` findings instead. The edits changed no behavior and only exchanged analyzer labels, so I restored the returns and moved all six candidates to `SKIP-CODEBASE`. Evidence anchors: `.gruff-ts.yaml` (search: `waste.useless-return`), `.gruff-ts.yaml` (search: `waste.swallowed-catch`), and the former legacy-removal catch. Guarded hook operations have since replaced that catch with prepared cleanup in `src/cli/server/hook-managed-installation.ts` (search: `removeLegacyAgentHookScripts`).

**Recurrence 2026-09-06:** The Git-hook split review added four installer YAML cases to a test file near its size limit. Two sizing edits still left `size.file-length` findings, and preflight failed after the focused behavior checks passed. I rewound my test-file edits to the user's staged baseline, then replaced the existing flow-map case with one compact five-case table. The original choice and formatting assertions remain, with repeat-install checks for every case; the four reproduced failures now pass. The scoped analyzer reports `0 error` and `0 warning` without a threshold change. Check the file's applicable size gate before the expensive suite, and rewind after two unsuccessful corrections. Evidence anchors: `test/integration/setup-install-agent-matrix.test.ts` (search: `legacyHookChoices`) and `.gruff-ts.yaml` (search: `size.file-length`).

**Recurrence 2026-09-12:** The change removed the unused catch binding and void expression from src/dashboard/dashboard-app-project-terminal-fragments.ts (search: copyTextToClipboard). Clipboard ESLint already exited 0 on the baseline, but the requested cleanup introduced waste.swallowed-catch. Reading the installed analyzer's hasIntentionalCatchRationale showed that a non-fatal recovery explanation is supported. Clarifying the textarea-fallback comment removed the warning while preserving its statements and control flow. Compare analyzer identities after catch cleanup rather than adding dummy expressions or retuning warnings.

**Recurrence 2026-10-03:** A new best-effort cleanup helper in the hook launcher tripped `waste.swallowed-catch` with an empty catch, then `waste.useless-return` when the catch ended in a bare `return`.
Returning the removed-record count from both the catch and the normal path satisfied both rules without changing behaviour, so a value-bearing return is the third option before `SKIP-CODEBASE`.
Evidence: `workflow/hooks/hook-launch-runtime.mjs` (search: `pruneStaleStopRecoveryRecords`).

## Lesson: Gruff JSON captures must not go through noisy npm output

**Status:** active | **Created:** 2026-06-10

**Prevention:** For machine-readable gruff reports, use `node_modules/.bin/gruff-ts analyse --format json --fail-on none ...` or an explicitly silent npm invocation. Validate the capture with `JSON.parse` before grouping findings or writing plan evidence. Evidence anchors: `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `node_modules/.bin`), `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `Confirm the threshold flag against`).

**What happened:** During the gruff cleanup, redirecting `npm run gruff-ts -- analyse --format json --fail-on none .` to `/tmp/goat-flow-gruff-ts-before.json` produced invalid JSON because npm wrote its script banner before the analyzer payload. Parsing failed even though the analyzer itself had completed.

**Root cause:** I treated an npm script as a transparent binary wrapper while capturing machine-readable output. npm can prepend lifecycle/script text unless invoked silently, which corrupts stdout-only JSON reports.

## Lesson: Gruff error-behavior comments need rule vocabulary

**Status:** active | **Created:** 2026-06-10
**Severity:** INTEGRATION

**Incident count:** 6 | **Latest occurrence:** 2026-11-29

**Prevention:** When adding or changing a throw, return fallback, or swallowed failure, update the function's error-behavior contract in the same patch. If `docs.missing-error-behavior-doc` survives, read the installed rule's description and add an explicit `@throws` tag. Since gruff-ts 0.6.0 the tag is the only form the rule accepts; recovery words such as `swallows` or `fallback` still belong in the comment when truthful, but they no longer clear the finding. Evidence anchors: `src/cli/learn-scaffold.ts` (search: `@throws`) and `.gruff-ts.yaml` (search: `Flags commented functions that throw without an @throws tag`).

**What happened:** During gruff cleanup, I extracted `src/cli/facts/fs.ts` cache helpers and added comments that said "read errors cache and return null", "stat errors cache and return false", and "readdir errors cache and return []". Humans could infer the behavior, but `gruff-ts` still reported `docs.missing-error-behavior-doc` until the comments used the installed rule vocabulary: `swallows ... fallback`.

**Recurrence update (2026-08-06):** New Windows Bash discovery comments said lookup errors returned no choices, but the rule stayed open until the text explicitly said the process errors `recover` to fallback discovery. The targeted report then cleared all three error-behavior findings.

**Recurrence update (2026-08-16):** Two rewrites of the `readTargetConfigText` docblock in `src/cli/install-command.ts` failed the same way. "or null when no config can be read" carried no marker at all, and "returns null rather than throwing" failed because the vocabulary match is whole-word: `throwing` is not `throws`. The third wording used the bare `swallows` and cleared the finding.

**Recurrence 2026-08-27:** During the state-persistence change, `recordManagedInstallAfterVerification` gained a typed state-persistence exception while its docblock still described only the return value. The focused Gruff baseline had zero findings; the post-change report found one `docs.missing-error-behavior-doc` advisory. Adding an explicit `@throws` contract returned the same targeted report to zero findings. Evidence anchor: `src/cli/managed-setup-preview.ts` (search: `@throws \`ManagedInstallStateRecordError\``).

**Recurrence 2026-09-05:** The CLI, dashboard, and test clarity pass introduced documentation findings while shortening existing comments.
The installed rules require whole-word markers: `throwing` does not match `throws`, and `report` does not match `reports`.
Reading each flagged function and its rule allowed accurate wording to clear the introduced identities without changing behavior or analyzer policy.

Compare stable-identity counts as well as names: two new swallowed-catch findings shared one identity in the dashboard batch.
A map keyed only by that identity hid their multiplicity; comparing counts verified that both findings were removed.

The reference check also caught three rewritten comments used as search anchors in existing lessons.
Restoring the cited phrases within the clearer descriptions returned `stats --check` to `"status": "pass"` without changing the cited lessons.
Preserve cited substrings before editing, then check references as well as Gruff after each batch.

Evidence anchors: `src/cli/learn-scaffold.ts` (search: `@throws`) and, for the rule as gruff-ts 0.6.0 states it, `.gruff-ts.yaml` (search: `Flags commented functions that throw without an @throws tag`).

**Recurrence 2026-11-29:** gruff-ts 0.6.0 replaced the marker-word check with a plain `@throws` requirement. 343 commented functions that throw then reported, many of which already described the failure in prose. Evidence: `.gruff-ts.yaml` (search: `docs.missing-error-behavior-doc:`). The first pass named only each function's own `throw` statements. An independent sample found 7 of 40 tags wrong or incomplete. Listing the project callees that throw outside a catching try then completed 76 more tags. The rule clears on any `@throws` text, so it cannot catch a missing callee error. Read each callee's own tag before writing one, and record a caught throw as `@throws never; <where the failure goes>`.
The reference repairs are in `test/contract/skill-hardening.helpers.ts` (search: `angle-bracket token`),
`test/contract/dispatcher-routing-fixture.test.ts` (search: `Guards deterministic dispatcher-corpus integrity`),
and `src/cli/server/decoders.ts` (search: `This stays explicit because`).

**Root cause:** I wrote comments that described the behavior semantically but did not satisfy the analyzer's marker vocabulary for error recovery.

## Lesson: Do not leave generated gruff defaults after an init probe

**Status:** active | **Created:** 2026-06-09
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-11-29

**Prevention:** Before running `gruff-ts init --force`, classify it as a config policy rewrite and capture/compare the diff immediately. If it was only a probe, merge current generated defaults with the still-supported project tuning before broad verification; do not revive rules removed by the installed version. Evidence anchors: `.gruff-ts.yaml` (search: `acceptedAbbreviations:`), `scripts/preflight-checks.sh` (search: `Learning-loop schema`).

**What happened:** After running `gruff-ts init --force` as a probe, I left the generated default `.gruff-ts.yaml` in place while continuing hook work. Preflight later failed `Learning-loop schema` because the generated config removed project-specific tuning anchors such as `repo-standard short names` and `dashboard state and CLI option DTOs`.

**Recurrence 2026-08-02:** Regenerating the config after the 0.4.0 upgrade removed the same project allowlists. Six stale anchors then failed both `stats --check` and the support bundle's harness audit. The retired `test-quality.setup-bloat` block was not restored; its historical lesson was resolved instead.

**Recurrence 2026-11-29:** The maintainer asked for a regeneration for gruff-ts 0.6.0. The generated file dropped the keys of 40 retired rules and set 12 surviving rules to `enabled: false`, which preflight rejects. Nine citations in four lesson files went stale and failed both `stats --check` and the content audit. The 12 rules were switched back on and the citations re-anchored. `scripts/gruff-warning-ratchet-checks.mjs` (search: `REQUIRED_EXPLICIT_RULES`) now fails the gate when one of those rules is disabled or missing from the config.

**Root cause:** I treated `init --force` as a harmless command run instead of a policy rewrite. In goat-flow, `.gruff-ts.yaml` carries durable tuning plus semantic anchors referenced by lessons, so a generated-default reset can break verification even when the hook implementation is correct.

## Lesson: Verify a gruff path-ignore by directory scan, not by naming the file

**Status:** active | **Created:** 2026-05-30

**Prevention:** Verify a path-ignore the way it is actually consumed - a directory or project scan (`gruff-ts analyse <dir>`), then confirm the file appears under `paths.ignoredPaths` and produces no findings. Never verify by passing the ignored file as an explicit argument; that path is analysed unconditionally and will read like a broken ignore. Evidence anchor: `.gruff-ts.yaml` (search: `**/*.css`); reproduction: `gruff-ts analyse src/dashboard --format json` -> `ignoredPaths: ["src/dashboard/styles.css"]`, zero `size.stylesheet-length` findings.

**What happened:** After adding `*.css` / `**/*.css` to `paths.ignore` in `.gruff-ts.yaml`, I tried to verify it by running `gruff-ts analyse src/dashboard/styles.css` directly. The file was still flagged with `size.stylesheet-length` and `paths.ignoredPaths` came back empty, which looked like the ignore was broken. It was not: passing a file explicitly as a CLI argument bypasses config path-ignores - gruff-ts treats a named path as "analyse this regardless." Re-running against the directory (`gruff-ts analyse src/dashboard`) listed `styles.css` under `ignoredPaths` with zero findings.

**Root cause:** I conflated two gruff-ts invocation modes. Config `paths.ignore` filters files discovered during directory/project traversal; it does not suppress a file the user names directly on the command line (the same distinction the `--include-ignored` flag notes when it says config ignores still apply only to discovered paths).

## Lesson: Confirm gruff unused-import findings before deleting imports

**Status:** active | **Created:** 2026-05-31
**Severity:** CORRECTNESS

**Incident count:** 3 | **Latest occurrence:** 2026-08-06

**Prevention:** For every gruff `waste.unused-import` finding, run `rg "<symbol>" <file>` before editing. Delete the import only when the import specifier is the sole hit, then run the focused typecheck or test that covers the file. Evidence anchors: `src/cli/cli.ts` (search: `realpathSync(fileURLToPath(import.meta.url))`) and `test/integration/dashboard-server-dashboard-terminal-endpoints.test.ts` (search: `TERMINAL_UPLOAD_MAX_BODY_BYTES + 1`).

**What happened:** During the gruff findings cleanup, I treated `waste.unused-import` findings as safe mechanical removals. Removing `realpathSync` / `fileURLToPath` from `src/cli/cli.ts` broke `npm run typecheck`.

**Recurrence 2026-05-31 (test imports):** In the same cleanup, removing `rename` / `TERMINAL_UPLOAD_MAX_BODY_BYTES` from `test/integration/dashboard-server.test.ts` broke the focused dashboard-server test.

**Recurrence update (2026-08-06):** The analyzer reported `relative`, `resolve`, and `fileURLToPath` unused in both `run-with-bash.mjs` mirrors even though direct searches found executable references. The imports stayed, and Node syntax plus focused launcher tests remained green.

**Root cause:** The analyzer reported imports as unused even though the symbols were referenced later in large files. I trusted the finding before doing a local symbol search or running the focused test.

## Lesson: Run cheap style gates before expensive gruff verification

**Status:** active | **Created:** 2026-05-31
**Severity:** INTEGRATION

**Incident count:** 9 | **Latest occurrence:** 2026-09-18

**Prevention:** After broad gruff edits, run `npx eslint src/cli src/dashboard` and `npm run format:check` before full tests or preflight. For validator assertion cleanup, also run the scoped ESLint check after each narrowing batch: extra guard conditions can exceed the complexity limit even when types and behavior tests pass. Treat any non-null assertion introduced during naming cleanup as unfinished parsing code; bind the typed value once and branch on it. Evidence anchors: `src/cli/skill-command-parser.ts` (search: `resolvedSkillPath`), `scripts/check-instruction-parity.mjs` (search: `CANONICAL_SECTIONS`), `src/cli/plans-time.ts` (search: `beforeMilestoneReplacement`).

**What happened:** During the gruff naming cleanup, the full `npm test` run reached the installer round-trip fixture and failed its temp-repo preflight because local style gates still had issues: ESLint flagged a non-null assertion in `src/cli/cli-parser.ts`, and Prettier found an unformatted modified contract test.

**Root cause:** I verified the target gruff rule and typecheck first, then jumped to the expensive full suite before running the cheap local style gates that the round-trip preflight also enforces.

- **Recurrence 2026-08-03:** The PR #57 hardening pass ran the 96-second installer round-trip before targeted ESLint. Its temp preflight then rejected `compareManagedHookTimeouts` at complexity 16, although typecheck, focused tests, and gruff comment checks were already green. Extracting config-read, per-agent, and per-hook helpers cleared ESLint immediately.

- **Recurrence 2026-08-03:** The reporting-capture race fix launched focused tests and gruff alongside Prettier before confirming formatting. The behavior tests passed, but Prettier rejected `src/cli/quality/quality-command.ts`, gruff found four missing side-effect comments, and the corrected style pass then caught an unbound-method signature. Running the cheap style checks first would have kept the proof run clean.

- **Same-day recurrence:** the change correctly ran cheap gates before broad tests, and Prettier caught the newly edited `plans-time.ts` before the timing suites. Formatting first prevented a later preflight or round-trip failure; the proof sequence stopped, formatted the file, and re-ran the exact check before continuing.

- **Recurrence 2026-08-07:** A change rejecting empty degradation tokens passed its focused tests, but the release-wide format gate later rejected the modified verdict test. Formatting that file and rerunning the same gate cleared the failure before full tests or preflight. Evidence anchor: `test/unit/review-validate-verdict.test.ts` (search: `rejects empty or contradictory degradation flag lists`).

- **Recurrence 2026-08-10:** The release-wide format gate found `scripts/check-versions.mjs` unformatted after focused hook tests were green. Because formatting ran before the full regression and preflight, the correction stayed isolated to that file and the exact format check then passed. Evidence anchor: `scripts/check-versions.mjs` (search: `const hookRuntimeTemplates`).

- **Recurrence 2026-08-15:** The goat-clarity enrollment pass ran focused contracts and the full test suite before the repository preflight's style stage. Preflight then rejected `buildPreviewFile` at complexity 14 and named four changed files that Prettier had not formatted. Extracting the loaded-baseline ownership predicate and formatting those exact files cleared targeted ESLint, Prettier, and 81 affected tests before preflight was repeated. Evidence anchors: `src/cli/managed-setup-preview.ts` (search: `loadedBaselineProtectsExistingDifferentTarget`) and `test/integration/setup-install-preview.test.ts` (search: `protects an existing goat-clarity path`).

- **Recurrence 2026-08-28:** The PR #61 follow-up ran focused regressions, typecheck, Prettier, Gruff, audit, stats, and the full test suite before repository-wide ESLint. Preflight then found `cleanupFailedClaimInitialization` at complexity 11 and rejected a shorthand arrow returning `writeFileSync`. Extracting the ownership predicate and bracing the writer cleared targeted ESLint, but every earlier proof became stale. Evidence anchors: `src/cli/path-write-claim.ts` (search: `isOwnedInitializationClaim`) and `src/cli/quality/quality-command.ts` (search: `const writeReportFile`).
- **Recurrence 2026-09-18:** Removing validator non-null assertions added guard conditions that raised `indexEntries` to complexity 11 against the observed ESLint limit of 10. Three typechecks and 104 validator tests per batch passed before scoped lint caught it. Keeping the guarded details match and decoding its required hexadecimal capture with an explicit prefix cleared lint; typecheck and all 104 tests were rerun. Evidence: `src/cli/review-validate-anchors.ts` (search: `indexEntries`), `eslint.config.mjs` (search: `complexity`).

## Lesson: Gruff cleanup automation must fit the hook surface

**Status:** active | **Created:** 2026-05-31
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2026-10-28

**Prevention:** For large mechanical rewrites, use `apply_patch` for hand edits or a small checked command with obvious arguments. Keep verification commands short enough that the hook can audit them directly, and split multi-step analysis into separate commands. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `more than 50 chained segments`), `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `Verification Gate`).

**What happened:** During the gruff size cleanup, several long inline Node shell snippets were blocked by the guardrail hook before they could run. The commands were meant to perform mechanical test-file edits, but their length and nested shell shape crossed the safety rules and slowed the cleanup.

**Root cause:** I optimized for one-off shell compactness instead of for the repository's hook contract. A command that is easy to paste can still be the wrong operational shape when hooks inspect chained segments and command substitution.

**Recurrence 2026-08-24:** While verifying `learn new`, two ripgrep commands put literal backticks inside a double-quoted shell command.
The deny-dangerous hook correctly treated them as command substitution and blocked both attempts before execution.
Using a single-quoted plain search pattern let the read-only check run safely. Evidence anchor: `src/hooks/policy-substitutions.mts` (search: `Backtick command substitution hides nested execution`).

**Recurrence 2026-09-05:** Clarity-pass commands containing serialized source exceeded the hook's 16 KB command limit and were rejected before writes.
Smaller patches and verification commands that read the selected files directly completed the work within the enforced limit.
Evidence anchor: `src/hooks/policy-input.mts` (search: `16384`).

**Recurrence 2026-10-28:** Capture-packet generation exceeded the 16,384-byte command inspection limit and was refused before writes. Splitting generation into bounded commands preserved the guard and produced the proposal. Current owner: `workflow/hooks/policy-input.mjs` (search: `Command exceeds the 16384-byte policy inspection limit`).

## Lesson: Check Gruff file-length headroom before growing a large test file

**Status:** active | **Created:** 2026-10-03
**Severity:** INTEGRATION

**Incident count:** 18 | **Latest occurrence:** 2026-12-12
**Decision changed:** Before adding tests, assertions or validation branches to a large file, compare its substantive line count with Gruff's 1,000-line `size.file-length` limit and leave room for Prettier wrapping.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Run `bash scripts/gruff-ts.sh analyse <file>` before editing a source or test file near 950 substantive lines. Comments do not count, but a one-line assertion that gains a message wraps to five lines once it passes Prettier's print width; prefer a short existing variable as the label, or put a new test in the smaller suite that owns the same contract. Evidence anchors: `test/unit/hooks-runtime-evidence.test.ts` (search: `fails a Codex Stop hook that never delivers a scan`) and `test/unit/review-validate-integrity.test.ts` (search: `validateReviewReport(short, root).violations, [], flag`).

**What happened:** Two edits on 2026-10-03 pushed test files past Gruff's 1,000-line limit, an error-level finding that fails the warning ratchet. A new Codex Stop test pushed `test/integration/hook-effective-state.test.ts` to 1,017 substantive lines, so the test moved to the smaller hooks runtime evidence suite.

**Recurrence 2026-10-03 (case labels):** Case labels on loop assertions then pushed `test/unit/review-validate.test.ts` to 1,006, and one-line labels brought it back under the limit.

**Root cause:** I sized edits by intent or reviewed only the small entrypoints, rather than checking the formatted size and complexity of every changed source and test file.

**Incident ledger:**

- **Recurrence 2026-10-10:** The PR #67 response added a real-child Git-root regression to `test/unit/hook-registrar.test.ts` (search: `resolves a Git root when it contains the temporary directory`) without checking its headroom. Gruff reported 1,004 substantive lines. Replacing the child fixture with the real Git reader and a scoped `tmpdir` mock retained the path-containment assertion within the file limit. The child fixture also created tsx cache files inside its selected temp root; the separate `test/unit/check-touched.test.ts` regression (search: `runs with the temporary directory inside the repository`) now disables tool caches to isolate capture writes. Check formatted size and fixture-owned side effects before broad verification.

The same batch put the controller YAML bundle in every temporary project, which populated the linked-project negative control before the hook ran. Install scanner dependencies in `test/integration/post-turn-launcher-recovery.test.ts` (search: `writeScanner`), and leave `withProject` empty; the unchanged `refuses linked state directories without writing into the linked project` assertion then passed. Fixture setup must preserve the absence that a negative control measures.

- **Recurrence 2026-10-10 (installer fixtures):** Adding version prerequisites to `test/integration/setup-install-agent-matrix.test.ts` expanded a constants import and pushed the file to 1,004 substantive lines. Reusing the existing test facade for `AUDIT_VERSION` and keeping the serialized version/header together retained the fixture behavior; the formatted targeted scan cleared `size.file-length`. Check formatted headroom before launching the full ratchet, even when the change adds no test cases. Anchor: `test/integration/setup-install-agent-matrix.test.ts` (search: `legacyHookChoices`).

- **Recurrence 2026-10-17:** Three native-replay integration cases made `test/integration/hook-command-spawn-matrix.test.ts` reach 1,199 substantive lines. All 39 runnable cases passed, but the production ratchet rejected `size.file-length`. The draft now places the native cases and their disposable fixtures in `test/integration/hook-command-native-replay.test.ts` (search: `managed Node registered policy replay`), preserving the original suite byte for byte. Check the formatted file's headroom before adding a test family; a passing behavioral suite does not clear the size gate.

- **Recurrence 2026-10-17 (policy transport):** Adding thirty large-report cases to `test/integration/deny-dangerous-policy.test.ts` passed behavioral checks but reached 1,101 substantive lines. Gruff and preflight rejected `size.file-length`. The isolated correction places that family in `test/integration/deny-large-report-transport.test.ts` (search: `bounded large-report heredoc transport`) and restores the existing suite byte for byte. Measure formatted headroom before choosing an existing test owner.

- **Recurrence 2026-10-20 (startup integration):** The prepared startup patch passed its behavioral suites, but whole-tree verification found 1,004 substantive lines in `scripts/check-hook-parity.mjs` and 1,008 in `test/integration/deny-dangerous-policy.test.ts`. Consolidating identity checks and fixture runtime selection cleared file size; a separate exception predicate then cleared the validator's cognitive-complexity warning. The full ratchet returned zero warning/error identities. Check all touched scripts and test owners before presenting a patch, not only the small runtime entrypoints. Anchors: `validateCorpora`, `isApprovedException`, and `split policy partial installation`.

- **Recurrence 2026-10-23 (scanner fixtures):** Converting launcher fixtures to Node pushed the recovery suite over the file-length limit. Removing dependency-copy loops already covered by `installPostTurnHook` preserved its assertions and brought it below the limit. Anchors: `test/integration/post-turn-launcher-recovery.test.ts` (search: `writeScanner`) and `test/integration/post-turn-safety-hook.helpers.ts` (search: `installPostTurnHook`). Run touched-file checks before the full runtime matrix.

- **Recurrence 2026-10-23 (native Gruff):** Adding the runtime selector pushed `test/integration/gruff-code-quality-contract.test.ts` to 1,004 substantive lines. Reusing `selectedHookPath` for the scanner path removed the extra import and long inline conditional while retaining every assertion. Check formatted headroom before adding selection logic, even when no test case is added. Anchor: `runProviderLauncher`.

- **Recurrence 2026-10-28 (provider capture metadata):** The approved patch added two cases to `test/integration/hook-provider-contracts.test.ts` and reached 1,013 substantive lines. Both owning suites passed, but the ratchet rejected file size. Shortening the cases exposed five new non-null-assertion warnings. The correction isolates the cases in `test/integration/hook-provider-captures.test.ts` (search: `host-specific hook provider captures`) and uses an asserted host lookup. Check both file size and warning identities before approving a test-file addition.

- **Recurrence 2026-11-09 (source file):** Adding a cause-naming refusal to `requireRawComparison` in `src/cli/review-validate-anchors.ts` took the file from exactly 1,000 to 1,004 substantive lines; it was already at the limit before the edit. Naming the attribute list as `CONVERTING_ATTRS` collapsed an eight-line argument array and left 997 lines with the owning integration suite still passing 29 of 29. The rule covers source files as well as tests: measure the touched file's headroom before the first edit. Anchor: `src/cli/review-content-conversion.ts` (search: `CONVERTING_ATTRS`), where the check moved on 2026-12-04.

- **Recurrence 2026-11-29 (loop labels):** Adding a case label to a status assertion in `test/integration/hook-command-spawn-matrix.test.ts` let Prettier wrap it over four lines, taking the file from exactly 1,000 to 1,003 substantive lines. Naming the case once as `label` (search: `label + handlerDiagnostics(result)`) put the assertion back on one line at 1,000. In `test/unit/review-validate.test.ts`, two `[form, report]` tuples cleared two loop advisories but took the file from 998 to 1,004. Moving its integrity family into `test/unit/review-validate-integrity.test.ts` (search: `selected review integrity relationships`) left 759 lines, enough room to label those loops.

- **Recurrence 2026-12-04 (three owners in one session):** Three fixes each pushed their first-choice owner over the limit: `test/unit/managed-setup-preview.test.ts` reached 1,004 substantive lines, `test/integration/hook-effective-state.test.ts` 1,014, and `src/cli/review-validate-anchors.ts` 1,044. The per-edit Gruff hook flagged each one before verification. The plan-marker cases moved to `test/unit/managed-setup-preview-paths.test.ts` (search: `managed setup plan marker preview`), the stale-capture case to `test/integration/hook-stale-capture-advice.test.ts`, and the conversion check to `src/cli/review-content-conversion.ts` (search: `requireRawComparison`). The two test files kept their staged contents, and the anchors file ended smaller than it started. Measure headroom when choosing the owner, not after the hook reports it.

- **Recurrence 2026-12-06 (setup ownership):** Gruff counted 1,001 substantive lines in `test/contract/command-phrases.test.ts` after two setup checks were added. Splitting two long regular expressions into shorter assertions kept the migration and stale-path requirements covered. The file then had zero Gruff findings, and the focused suites passed all 139 tests. Evidence: `test/contract/command-phrases.test.ts` (search: `verifies migration, routing and approval`; `limits stale recovery path edits`).

- **Recurrence 2026-12-06 (grep estimate):** A `grep -cv` count put `test/contract/command-phrases.test.ts` at 995 substantive lines; Gruff counted 1,003 after six were added. Keeping only the one-line pin (search: `Recovery references in files setup owns use`) cleared it. Take the starting count from `gruff-ts analyse`.

**Recurrence 2026-12-06:** Adding both Git failure cases to `test/unit/hook-registrar-surfaces.test.ts` took it to 1,019 substantive lines. The missing-Git case stayed there (search: `reports a failed Git check`). The interrupted-child case moved to `test/integration/setup-install-nongit-hooks.test.ts` (search: `reports an interrupted Git check`), where it also checks the installer’s repair message and the absence of a Stop registration. Gruff then reported zero findings on both suites.

**Recurrence 2026-12-06 (source):** `src/cli/server/hook-registrar.ts` hit 1,042 lines; only whole-repository `gruff-ts analyse` showed it.

**Recurrence 2026-12-12:** Adding the Codex connector checks took `test/integration/packaged-hook-install.test.ts` (search: `assertInstalledCodexPolicy`) to 1,005 substantive lines. I moved the shell replay beside the saved command runner in `test/integration/hook-command-spawn-matrix.helpers.ts` (search: `assertInstalledCodexShellPolicy`). Gruff then reported zero findings on the two suites and their helper.

## Lesson: Check each Gruff-driven comment against the code it describes

**Status:** active | **Created:** 2026-10-03
**Severity:** CORRECTNESS

**Incident count:** 1 | **Latest occurrence:** 2026-10-03
**Decision changed:** After writing a clause to clear a Gruff documentation finding, reread the code it describes and confirm its subject, branch and scope before moving on.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Check three things against the function body: the subject (the check throws, not the proof it reads), the branch (an explicit early return is not the catch) and the scope (one sorted list is not every result). When no truthful wording carries the rule's vocabulary, leave the advisory open. Evidence anchors: `src/cli/server/hook-runtime-proof.ts` (search: `missing or redirected files return null`) and `src/cli/review-validate-authority.ts` (search: `resolved paths keep a stable sorted order`).

**What happened:** A 2026-10-03 Gruff sweep across 95 files added rule vocabulary and purpose comments. Two independent read-only reviews and my own read-through then found 12 claims the code did not support. `managedPolicyRuntimeIdentity` said its catch swallowed redirected files, but an explicit trust check returns null first; `copyOfficial` documented `hookIds` as "listed in a stable order" although the method sorts them itself; `selectPaths` said its results were sorted when only the resolved path list is. Gruff, Prettier, typecheck and the owning tests all passed with these comments in place.

**Root cause:** I checked each new word against the rule's vocabulary instead of against the code the clause described.

## Lesson: A first comment turns on Gruff's context rules for that function

**Status:** active | **Created:** 2026-11-29 | **Evidence:** OBSERVED
**Severity:** INTEGRATION

**Incident count:** 2 | **Latest occurrence:** 2026-11-29
**Decision changed:** When adding the first comment to an undocumented helper or test, write its `@throws` tag, side effects and ordering contract in the same edit, and compare finding identities after each batch.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** gruff-ts 0.6.0 checks `docs.missing-error-behavior-doc`, `docs.missing-side-effect-doc` and `docs.missing-invariant-doc` only on commented declarations (`node_modules/@blundergoat/gruff-ts/src/rules.ts`, search: `Flags commented functions that throw without an @throws tag`). Clearing `docs.missing-internal-function-doc` or `docs.fixture-purpose-missing` therefore exposes the function to three more rules. Before writing the comment, check the body for `throw`, filesystem or process calls (`writeFileSync`, `mkdirSync`, `rmSync`, `spawnSync`, `execFileSync`) and `sort`, `baseline` or `fingerprint`, and describe what is there truthfully. Then rescan and compare stable identities against the starting scan; a nonzero `introduced` count means the batch is not done.

**What happened:** Comments added to 66 undocumented helpers cleared that rule but introduced 15 findings: 9 missing `@throws` tags, 5 side-effect gaps and 1 invariant gap. The identity comparison against the starting scan caught it.

**Recurrence 2026-11-29 (test purpose comments):** Purpose comments added above 31 large tests then introduced 26 more findings, 25 of them side-effect gaps, because most of those tests write fixtures or spawn processes. Only the same identity comparison caught this batch.
