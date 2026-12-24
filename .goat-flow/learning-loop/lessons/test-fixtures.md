---
category: test-fixtures
last_reviewed: 2026-12-23
---

**Scope:** Building and keeping fixtures true - collision branches, semantic operands, in-memory against disk-backed corpora, and fixtures that drift from the code they model. Creating every dependency an isolated fixture's assertion reaches is [test-fixtures-isolation.md](test-fixtures-isolation.md). Parser-specific coverage and producer shapes are [test-fixtures-parsers.md](test-fixtures-parsers.md). Runner behaviour is [test-execution-environment.md](test-execution-environment.md); fixtures for skill-evaluation trials are [test-fixtures-evaluators.md](test-fixtures-evaluators.md).

## Lesson: Generated child-program fixtures need proof of the emitted syntax

**Status:** active | **Created:** 2026-10-17
**Incident count:** 5 | **Latest occurrence:** 2026-10-18
**Decision changed:** Preserve child-source escapes explicitly and execute the emitted fixture before aggregate proof.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Use String.raw when a fixture template must retain JavaScript escape sequences. Run the emitted program; typecheck of its TypeScript container cannot validate the generated syntax. Compare parser fixtures at the runtime string boundary; encoded source spelling can conceal a second backslash.

**What happened:** Both configured audit fixture cases failed while parsing their generated runner. Ordinary template interpolation turned the child source's newline escapes into literal newlines inside quoted strings. String.raw preserves those escapes; rerunning both cases reached and verified their saved handlers. Evidence: `test/integration/hook-native-audit-configured.test.ts` (search: `String.raw`).

**Recurrence 2026-10-18:** A generated shell-parser fixture supplied two backslashes but expected both after decoding. The first focused run correctly collapsed them to one. Checking against frozen Bash confirmed the expected value; a separate dangling-backslash control preserves the distinct case. Evidence: `test/unit/hook-policy-shell.test.ts` (search: `stripPolicyShellQuotesForPathScanCases`).

**Recurrence 2026-10-18 (inline program):** A later inline-program fixture omitted the existing space before a masked string: both native code and frozen Bash produced two spaces. Keep exact decoded whitespace when writing expected parser output. Evidence: the same file (search: `inlineProgramVisibleCodeCases`).

**Recurrence 2026-10-18 (path prefixes):** Generated path-rule expectations omitted the extra trailing space emitted when Bash prints an empty redirect array. Both native and frozen `literal_output_prefix_candidate` returned the same two-space suffix after a wrapper; only the fixture expected one. Compare raw classifier output before normalizing whitespace. Evidence: `test/unit/hook-policy-paths.test.ts` (search: `keeps wrapper files and redirects outside literal-output exemptions`) retains the measured wrapper prefixes.

**Recurrence 2026-10-18 (temporary path spelling):** The directory parser fixture inserted an unquoted temporary root into a `cd` command. A run with spaces in TMPDIR failed because the parser correctly saw extra operands. Keep absolute-path controls independent of temporary names, and exercise space-containing fixture roots in the existing case. Evidence: `test/unit/hook-policy-segments.test.ts` (search: `directoryContextCases`, `goat-git-segment with spaces-`) uses `cd /` for the absolute controls.

---

## Lesson: Replacement fixtures must preallocate a distinct file identity

**Status:** active | **Created:** 2026-09-26
**Decision changed:** Preallocate a foreign file before swapping it into an identity-sensitive path.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** To test replacement detection, create the foreign file while the original still exists, then move it over the original path. Unlinking and recreating a file can reuse the same inode, so that sequence does not prove the path's identity changed. Evidence anchor: `test/unit/safe-exec.test.ts` (search: `rejects a replaced temporary file even when numeric file IDs collide`).

**What happened:** The first atomic-write regression fixture unlinked the staged file and recreated it at the same path. The filesystem reused its inode, so the test expected a rejection that a correct identity check could not produce. Preallocating `foreign.tmp` before the stage existed, then renaming it into place, made the identity change deterministic; the focused suite passed after that correction.

**Root cause:** The fixture equated file replacement with a distinct filesystem identity without ensuring distinct allocations.

---

## Lesson: Metadata fixtures must use the intended header section

**Status:** active | **Created:** 2026-09-05
**Decision changed:** Insert added metadata beside an existing header and assert that unrelated parsed fields stay unchanged.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Locate the fixture's metadata section before adding a field. Insert beside an existing header, then compare the complete exported record and rendered output with the original fixture plus only the intended field; a parser may recognise a header anywhere while also retaining its text in the surrounding section. Evidence anchors: `test/unit/plans-export-writes.test.ts` (search: `adds only declared Lane metadata to previews`), `test/unit/plans-export.helpers.ts` (search: `completeMilestoneBody`).

**What happened:** Two Lane preview tests appended the header after the final Stop section; the parser preserved the lane but also included its text in `stopMarkdown`, so the complete-record comparison failed. Inserting beside `Depends on` restored the intended shape, and the focused run on 2026-09-05 went from 129 passes and two failures to 131 passes with runtime parsing unchanged.

**Root cause:** The fixture placed metadata where the parser would also read it as section body.

---

## Lesson: A preservation fixture's "user content" must not be a clone of the managed row

**Status:** active | **Created:** 2026-08-15
**Decision changed:** Preservation fixtures plant content beside the managed block and derive its position from the provider's own config shape rather than from the managed row's neighbours.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-08-15

**Prevention:** Plant preservation content that names no framework path. Choose its container from the provider's shape: a sibling row when the config exposes a shared `hooks` container, a sibling top-level block when it keys blocks by hook id. Assert against whichever shape was planted so one fixture covers every agent. A cross-agent preservation test that passes for some agents and fails for one is evidence about the fixture until the planted content is proven unowned. Evidence anchors: `test/integration/setup-install-write-set.test.ts` (search: `Rewrite every runnable field inside one cloned structure`), `test/integration/setup-install-write-set.test.ts` (search: `planted beside goat-flow's own block, never inside it`).

**What happened:** The 1.16.0 round-trip fixture planted an "unrelated user hook row" by cloning the installed deny row, swapping its script name, and pushing it into the array holding the managed row. Claude, Codex, and Copilot preserved it; Antigravity deleted it, and the fixture read that as a preservation defect. The clone still invoked goat-flow's own launcher, and Antigravity keys each hook block by hook id, so the row landed inside the `deny-dangerous` block of `.agents/hooks.json`, which the registrar rewrites wholesale.

**Root cause:** Ownership was inferred from adjacency; position in a shared provider event array means something different from the same position inside a per-hook managed block, and a command naming the managed launcher is owned content wherever it sits.

---

## Lesson: Command-wrapper fixtures must inspect semantic operands after safety flags

**Status:** active | **Created:** 2026-07-14
**Decision changed:** Failure-injection wrappers scan the complete argument vector for the semantic path instead of assuming a fixed position.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-07-14

**Prevention:** Command-wrapper fixtures scan all arguments, or parse options when operand order matters, and match a unique semantic path. Keep the failure assertion beside source and destination byte assertions so a wrapper that never activates cannot pass silently. For the Node writer, inject failures at the real filesystem operation instead of wrapping an unused shell command. Evidence anchor: `test/integration/setup-install-atomic-staging.test.ts` (search: `keeps a legacy source intact when atomic migration rename is unavailable`).

**What happened:** The migration-failure fixture wrapped `mv` and matched the legacy source only at argument one. The hardened installer invoked `mv -n -- <source> <destination>`, so the wrapper delegated to the real command, installation exited 0, and the suite reported one failure although the migration helper was correct.

**Root cause:** The fixture encoded the old command shape instead of the behaviour under test; safety flags and the option terminator shifted the operand without changing its meaning.

---

## Lesson: Migration-output fixtures must match the collision branch

**Status:** active | **Created:** 2026-06-07 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Decision changed:** Read the migration branch and summary before asserting output.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-10-10

**Prevention:** Match moves to the branch and counters to helper output. Preview through the CLI; qualify cleanup advice by file type.

**What happened:** The change pre-created the destination but expected a directory move. Correct per-entry moves and `target exists, left old entry in place` failed the test. Anchor: `test/integration/setup-install-migrations.test.ts` (search: `migrates legacy skill docs without overwriting target collisions`).

**Recurrence 2026-10-09:** The change expected `2 removed`; the helper printed `2 stale removed` after removal/history passed. Shell rejected CLI-only `--dry-run`. Audit also promised removal for symlinks; advice now names regular copies and says links stay. Anchors: `test/integration/setup-install-renamed-playbooks.test.ts` (search: `HELPER DONE:`), `src/cli/audit/check-artifact-integrity.ts` (search: `RENAMED_PLAYBOOKS.get`).

**Recurrence 2026-10-10 (details not recorded):** Commit `5182b5d2` raised the count from 2 to 3 and the latest occurrence to 2026-10-10 without recording what happened.

---

## Lesson: Nested tests should import production helpers through the test facade

**Status:** active | **Created:** 2026-08-23
**Decision changed:** Deeply nested tests extend `test/src.ts` and use its shallow import instead of hand-counting parent traversals into `src/`.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-08-23

**Prevention:** Before adding a production import to a nested test, inspect `test/src.ts`; extend that facade when the helper is intentionally test-visible and import through the existing `../../src.js` path. Validate that RED fails on the intended missing symbol or assertion, not module resolution. Evidence anchors: `test/src.ts` (search: `findSkillInventoryDrift`), `test/unit/audit-command/main.test.ts` (search: `warns only for stale explicit skill inventories`).

**What happened:** The first semantic-inventory RED imported two production modules with `../../src/...` from `test/unit/audit-command/`; Node resolved that under `test/src/` and failed with `ERR_MODULE_NOT_FOUND` before reaching the missing export. `../../../src/...` reached production code but Gruff flagged both deep relative imports; re-exporting through the facade produced the intended RED.

**Root cause:** The test bypassed the repository's facade and treated directory depth as part of the fixture contract, so the first failure measured path arithmetic rather than the missing behaviour.

---

## Lesson: Builder defaults do not protect direct verifier callers

**Status:** active | **Created:** 2026-07-13
**Decision changed:** Default migration-light fields at every exported consumer boundary, then run the full package suite to find callers outside focused fixtures.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-07-13

**Prevention:** When adding migration-light report fields, search for every exported consumer and default absent collections at those boundaries; run focused tests plus the package suite. Evidence anchors: `src/cli/stats/stats.ts` (search: `Older direct callers may omit entry facts`), `test/unit/index-fresh.test.ts` (search: `reportWith(indexes)`).

**What happened:** The change defaulted missing learning-loop entries in `buildStatsReport` and focused stats tests passed; the full `npm test` found three `TypeError: learningLoopEntries is not iterable` failures because `test/unit/index-fresh.test.ts` calls exported `checkStats` with a legacy report object that bypasses the builder.

**Root cause:** The compatibility fallback lived only in the preferred construction path, not in the exported verifier that also consumes report-shaped objects; source typecheck does not inspect the TypeScript test caller.

---

## Lesson: Rubric honesty changes need both in-memory and disk-backed fixture sync

**Status:** historical | **Created:** 2026-04-03 | **Reason:** Rubric/scanner system removed per ADR-013; specific check IDs no longer exist

**Prevention:** Whenever a check changes semantics, verify in this order: focused in-memory regression, disk-backed fixture corpus, full suite. Search the fixture tree for the check ID before treating the change as complete.

**What happened:** Tightening `2.2.2` so a registered stop hook passed only when it also ran real validation commands passed the new focused regression, but the disk-backed failing-known fixture still expected the old failure set and broke the next verification step.

**Root cause:** The rubric logic and in-memory corpus were updated first, while the disk-backed fixture JSON and its project-fixtures test (both since removed with the scanner) also encoded expected failing check IDs.

---

## Lesson: Current-version fixtures must derive from package metadata

**Status:** active | **Created:** 2026-07-16 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Decision changed:** Derive current fixture versions from package metadata.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-10-23

**Prevention:** Import current versions; reserve literals for historical or mismatched installs. Anchors: `test/unit/skill-doctor.test.ts` (search: `skillMarkdown`), `src/cli/constants.ts` (search: `export const AUDIT_VERSION`).

**What happened:** After the 1.14.0 bump, two skill-doctor cases failed because the healthy fixture still emitted 1.13.1 and correctly received warn.

**Recurrence 2026-10-09:** Seven interruption fixtures omitted `version`, so version admission rejected them before the injected replacements. Added `AUDIT_VERSION` without changing protection assertions. Anchor: `test/integration/setup-install-migrations.test.ts` (search: `retains Git protection when the split stops`).

**Recurrence 2026-10-10:** PR #67 failed slow shards 1, 3, and 5 because installer fixtures omitted `version` or wrote `version: "local"`. The non-Git reporting case reproduced the admission rejection before its hook diagnostic. Deriving the version from `AUDIT_VERSION` lets the existing assertions reach registration, YAML migration, policy review, and preservation behavior. Anchors: `test/integration/setup-install-nongit-hooks.test.ts` (search: `names the blocked post-turn registration and its fix`), `test/integration/setup-install-agent-matrix.test.ts` (search: `legacyHookChoices`), and `test/integration/setup-install-preview.test.ts` (search: `User-selected setup remains authoritative`).


**Recurrence 2026-10-23 (native cutover review):** The fast suite passed, but the focused packaged-install and agent-matrix run reported seven failures. Current-version assertions still expected 1.18.0, and current registrations still expected Bash paths. Candidate-only selectors also excluded the now-installed Node cases or selected Bash failure fixtures. Derive the archive version from package metadata and classify native fixture behavior as every selection except the frozen reference. Preserve exact tagged inputs for upgrade tests: the 1.15.0 fixture has no shared native launcher to overwrite, while the 1.16.0 fixture exercises explicit replacement consent. Evidence: `test/integration/packaged-hook-install.test.ts` (search: `PACKAGE_VERSION`, `reviewAndSyncPackedHooks`), `test/integration/deny-dangerous-policy.test.ts` (search: `split policy partial installation`), and `test/integration/gruff-code-quality-quiet-feedback.test.ts` (search: `native Gruff analyzer launch`).

**Recurrence 2026-10-23 (reference CI):** The mirror assertion compared frozen 1.18.0 source with the live 1.19.0 installation. Resolve both sides through the selected fixture tree. Evidence: `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `the installed mirror matches`); `test/helpers/hook-entrypoint.ts` (search: `hookTreeRoot`).

**Recurrence 2026-10-23 (Gruff reference):** Four cases mixed current registration and diagnostics with frozen Bash. Keep current-registration replays native-only and assert the frozen config-path format. Evidence: `test/integration/gruff-code-quality-quiet-feedback.test.ts` (search: `registerClaudeGruffHandler`).

---

## Lesson: Fixture assertions must use the reader that owns each setting

**Status:** active | **Created:** 2026-10-23 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check a reader's returned keys before using it to verify settings from another subsystem.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep a narrow reader's contract intact. Verify general hook settings through the canonical configuration reader instead of broadening a policy reader or weakening the assertion.

**What happened:** The 1.18.0 package-upgrade fixture used `readPolicyChoices` to assert Gruff's opt-out. That reader returns only the two policy choices, so the test received `undefined` after a successful upgrade. The fixture now checks the policy choices through that reader and Gruff through the validated `loadConfig` result. The archived package suite then reported six passes and no failures.

**Evidence:** `test/integration/packaged-hook-install.test.ts` (search: `upgrades a complete pinned 1.18.0 install`); `workflow/hooks/hook-policy-state.cjs` (search: `readPolicyChoices`); `src/cli/config/reader.ts` (search: `loadConfig`).

---

## Lesson: Prove paired controls against the unchanged policy

**Status:** active | **Created:** 2026-10-23 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check that a proposed harmless control is already permitted before using it to judge a policy repair.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Run new protection/control pairs on the unchanged policy first. A control already denied by another rule cannot establish a new false positive; replace the fixture without weakening that rule.

**What happened:** A corpus update initially used a printed secret filename as a caret-whitespace control. The unchanged secret policy already denied it. The corrected fixture uses PR inspection beside PR merge; RED then failed only eight new protections, and GREEN passed all 156 native-host cases.

**Evidence:** `test/integration/deny-native-shells.test.ts` (search: `cmd caret whitespace`, `gh pr view`).

---

## Lesson: Corpus fixtures must retain canonical row order

**Status:** active | **Created:** 2026-10-23 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Preserve the corpus builder's row ordering when adding saved classifier cases.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Sort new and retained rows with the canonical comparator, regenerate the named-difference inventory in that order, and compare every case by its stable ID. Preserve escaped controls as required by the existing CLI-contract lesson. Run the integrity suite before presenting the artifact patch.

**What happened:** A corpus update appended generated caret rows after the sorted corpus. Classifier comparisons passed, but the coverage-integrity test removed the new final supplemental row instead of an original self-test row and no longer detected missing original coverage. Rebuilding the canonical order restored that control without changing any case value or weakening an assertion.

**Evidence:** ~~`scripts/check-hook-parity.mjs` (search: `buildCorpora`, `localeCompare`)~~ (retired at commit `2cc5b6d2`); `test/integration/hook-parity.test.ts` (search: `rejects`, `incomplete coverage`); [escaped-control incident](cli-contracts.md#lesson-preserve-escaped-controls-when-rewriting-saved-policy-evidence).

---

## Lesson: Check a suite's stand-in modules before adding an import to the code it loads

**Status:** active | **Created:** 2026-12-10 | **Evidence:** OBSERVED
**Trigger phase:** ACT | **Caught at:** VERIFY
**Decision changed:** Before importing a new name into code that a suite runs against stand-in modules, read what the stand-ins export, and prefer a check that needs no new import.

**Prevention:** Search the owning test for `stand-in`, `PYTHONPATH` or module mocks before adding an import. If a stand-in lacks the name, use a public behaviour check instead, such as `page.is_closed()`, or extend the stand-in in the same change.

**What happened:** A fix to the manual-test GIF recorder imported Playwright's `Error` to catch a failed screencast stop. The recorder suite puts a stand-in `playwright.sync_api` first on the import path, and that stand-in exports only `sync_playwright`, so a startup test failed with `ImportError` before reaching its own check. The handler now relies on the closed-tab check, and the suite passes with the stand-in unchanged.

**Root cause:** I checked the recorder against the real Playwright package only, and did not read how its owning suite loads it.

**Evidence:** `test/unit/manual-test-gif-recorder.test.ts` (search: `PYTHONPATH: join(fixtureRoot, "stand-in")`); `workflow/skills/playbooks/manual-test-gif-capture.py` (search: `def stop_screencast`).

---

## Lesson: Test rounding with values that land exactly on a boundary

**Status:** active | **Created:** 2026-12-23 | **Evidence:** ACTUAL_MEASURED
**Trigger phase:** ACT | **Caught at:** VERIFY
**Decision changed:** When code multiplies decimals and then rounds, pick test values whose exact answer is a whole or half number, and check that the unfixed code can fail on them.

**Prevention:** Work out the exact answer from the written digits, then sweep a range of inputs against it before choosing cases. Keep one case on the boundary and one just to each side, so neither plain multiplication nor a loose tolerance passes.

**What happened:** `plans check` rejected a correct forecast of 25 items at 2.30 minutes each. The product is 57.5, but JavaScript gives 57.49999999999999, so the check rounded down to 57 and told the author to paste the wrong total. Every existing case used three items. A sweep of rates from 0.01 to 20.00 found no failure below 15 items and 102 failures in 2,000 rates at 25 items, so those cases could not catch it. My review of the printed lines reused the values of one real plan and missed it too.

**Root cause:** I checked that the printed lines agreed with the calculation, and did not check the calculation against exact arithmetic.

**Evidence:** `src/cli/plans-effort.ts` (search: `function multiplyByRate`); `test/unit/plans-check-forecast.test.ts` (search: `exact whole and half minutes`).
