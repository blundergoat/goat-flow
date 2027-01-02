---
category: gruff-edits
last_reviewed: 2026-12-20
---

**Scope:** Editing comments and keeping files within Gruff’s length limits. For running the analyzer, see [gruff-cleanup.md](gruff-cleanup.md). For proving a fix satisfies the analyzer, see [verification-gruff.md](verification-gruff.md).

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

## Lesson: Check Gruff file-length headroom before growing a large test file

**Status:** active | **Created:** 2026-10-03
**Severity:** INTEGRATION

**Incident count:** 21 | **Latest occurrence:** 2026-12-20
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

**Recurrence 2026-12-15:** My line estimate missed the formatted size of `test/integration/antigravity-hook-delivery.test.ts` and `test/unit/hook-result-delivery.test.ts`. Gruff counted 1,024 and 1,015 substantive lines. I put queue recovery in `test/integration/antigravity-gruff-queue.test.ts` (search: `counts a published edit once`) and stdin handling in `test/unit/hook-launch.test.ts` (search: `rejects premature close`).

**Recurrence 2026-12-20:** Gruff counted 1,030 substantive lines after I added a clock probe to `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `gives every Git call the remaining time`). I moved the probe into `test/integration/post-turn-safety-hook.helpers.ts` (search: `function runWithGitClock`) so the direct and managed tests use the same clock. Prettier also pushed the binary suite to 1,004 lines. Short NUL-containing fixtures kept the two copies independent and brought the suite under the limit. A separate helper for the two index checks pushed `src/hooks/post-turn/scanner.mts` (search: `const lookup =`) to 1,004 lines. A local lookup shared the path batches and cleared both the file limit and ESLint’s complexity check. [Lint the whole file](../patterns/verification.md#pattern-complexity-refactors-need-file-level-lint-before-closeout) before regenerating hooks.

**Recurrence 2026-12-20:** My estimate of the room left in `test/integration/antigravity-hook-delivery.test.ts` missed how Prettier would wrap the new coverage checks. Gruff counted 1,014 substantive lines and a 206-line test. Sharing `GruffFixture` and `systemMessage` removed duplicate setup. The `assertManagedCoverage` helper kept the new assertions together and brought both measures under their limits.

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

**Incident count:** 3 | **Latest occurrence:** 2026-12-13
**Decision changed:** When adding the first comment to an undocumented helper or test, write its `@throws` tag, side effects and ordering contract in the same edit, and compare finding identities after each batch.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** gruff-ts 0.6.0 checks `docs.missing-error-behavior-doc`, `docs.missing-side-effect-doc` and `docs.missing-invariant-doc` only on commented declarations (`node_modules/@blundergoat/gruff-ts/src/rules.ts`, search: `Flags commented functions that throw without an @throws tag`). Clearing `docs.missing-internal-function-doc` or `docs.fixture-purpose-missing` therefore exposes the function to three more rules. Before writing the comment, check the body for `throw`, filesystem or process calls (`writeFileSync`, `mkdirSync`, `rmSync`, `spawnSync`, `execFileSync`) and `sort`, `baseline` or `fingerprint`, and describe what is there truthfully. Then rescan and compare stable identities against the starting scan; a nonzero `introduced` count means the batch is not done.

**What happened:** Comments added to 66 undocumented helpers cleared that rule but introduced 15 findings: 9 missing `@throws` tags, 5 side-effect gaps and 1 invariant gap. The identity comparison against the starting scan caught it.

**Recurrence 2026-11-29 (test purpose comments):** Purpose comments added above 31 large tests then introduced 26 more findings, 25 of them side-effect gaps, because most of those tests write fixtures or spawn processes. Only the same identity comparison caught this batch.

**Recurrence 2026-12-13:** Documenting the newly scanned hook sources exposed a side-effect finding on the corpus cleanup callback and invariant findings on Gruff's report builders. The next review named the temporary-directory removal and the separate display and managed-result limits. It also caught stale tags for destructured launch options. Describe those options in the surrounding prose when Gruff cannot associate their individual names with the signature. See `src/hooks/policy-corpus.mts` (search: `function materializePolicyRow`), `src/hooks/gruff/feedback.mts` (search: `function reportResult`), and `src/hooks/hook-supervisor.mts` (search: `captureHookProcessUntilDeadline`).
