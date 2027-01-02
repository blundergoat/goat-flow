---
category: refactor-fallout
last_reviewed: 2026-12-25
---

**Scope:** What breaks downstream when code is split, renamed, or extracted - browser script load graphs, source-shape tests that pinned the old layout, and shared scope a split test no longer imports. Using the Gruff analyzer is [gruff-cleanup.md](gruff-cleanup.md); stale built dashboard assets are [dashboard-testing.md](dashboard-testing.md).

## Lesson: Rename sweeps into test/ skip typecheck entirely

**Status:** active | **Created:** 2026-08-19
**Severity:** CORRECTNESS
**Incident count:** 4 | **Latest occurrence:** 2026-12-25

**Prevention:** After a rename sweep that touches `test/`, run the suites owning the renamed files before trusting typecheck; for the slow suite that is `npm run test:slow:ci -- --shard=<i>/5` on the shard holding those files. When a declaration or call site is renamed, check that the declared return type and every reader moved with it. Evidence anchors: `tsconfig.json` (search: `"exclude"`), `test/integration/dashboard-server.helpers.ts` (search: `export function assertAuditScope`), `test/integration/dashboard-audit-api.test.ts` (search: `ms: elapsedMs`), `test/unit/dashboard-terminal-launch/launch-flow-06.test.ts` (search: `only treats image file drag items`).

**What happened:** The 1.16.0 vocabulary rename (`ccf02efb`) renamed parameters and locals across `src` and `test`. Typecheck, build, and lint stayed green locally, and the breakage appeared 16 minutes into CI as 17 failures. Two functions took a parameter renamed onto a narrowed local already declared in the same body, which esbuild rejects with `The symbol "scope" has already been declared`, so all 15 dashboard integration files importing those helpers failed at transform time without running a test. A third file renamed `ms` to `elapsedMs` in a returned object literal but not in the declared return type or call sites, so `fresh.ms` read `undefined`, and a fourth pinned the pre-rename `item` identifier in a source-text assertion.

**Root cause:** `tsconfig.json` excludes `test`, so `npm run typecheck` never compiles test files, and nothing validates a rename inside `test/` until tsx transforms it. A same-name parameter and local is a redeclaration rather than a shadow, so the file does not load at all.

**Recurrence 2026-09-13:** Adding the operational-state parent left two symlink fixtures without their new parent and claim inspection returning the former positional directory component. Typecheck passed, but the focused run reported seven failures. Create the full fixture ancestry and select the leaf by its explicit path before rerunning recovery. Evidence: `src/cli/path-write-claim.ts` (search: `existingClaimDirectory`), `test/unit/managed-setup-preview.test.ts` (search: `refuses a target-controlled symlink`), `test/integration/local-state-migration.test.ts` (search: `blocks legacy write admission`).

**Recurrence 2026-09-19:** A milestone plan named `npm run typecheck` as proof that a changed test file satisfied both configured compilers. The command exited 0, but `npx tsc --listFilesOnly` showed the file was not in the compiled program. Compiling that file alone through a scratchpad config that extends `tsconfig.json` reported eight type errors, all on lines the change did not touch, so a clean separate compile is not the baseline to expect. For a change under `test/`, confirm the file is in the compiled program before citing typecheck, run the owning suite, and compare any separate compile against the untouched lines. A config outside the repository also needs `typeRoots` pointing at the repository's `node_modules/@types`; the next milestone's first separate compile omitted it and every `node:` import failed to resolve. Evidence: `package.json` (search: `"typecheck"`), `test/unit/audit-command/agent-deny-hooks.test.ts` (search: `allows quoted repository evidence while the registered hook still blocks repository writes`).

**Recurrence 2026-12-25:** Splitting a long test file moved a helper function into the new file and left one caller behind. The caller is a Windows-only test, so Linux skips it and pull request CI would have stayed green. A review found the missing name by compiling the changed test files and reading only the undefined-name errors. After moving a function out of a test file, search the old file for its name, including inside tests this platform skips. Evidence: `test/integration/post-turn-safety-binary-gap.test.ts` (search: `checks staged bytes on Windows without a temporary copy`) and `test/integration/post-turn-safety-hook.helpers.ts` (search: `export function expectedPrivateStagingRoot`).

## Lesson: Check staged deletions after bulk gruff rewrites

**Status:** active | **Created:** 2026-05-31

**Prevention:** After any bulk Gruff cleanup, run `git status --short` before formatting or tests. If unrelated deletes appear, restore index and worktree state for only those paths, then re-run the targeted Gruff rule to confirm no finding returned. Evidence anchors: `CHANGELOG.md` (search: `gruff-ts size cleanup`), `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `Verification Gate`).

**What happened:** A mechanical rewrite during the naming cleanup left unrelated test files staged as deleted; `git status --short` caught it before final verification. The affected paths were `test/unit/audit-command/harness.test.ts` and `test/unit/dashboard-toast.test.ts`, both later removed for real when the audit unit suites were regrouped under `test/unit/audit-harness/`.

**Root cause:** A broad cleanup was treated as a sequence of source edits without inspecting staged state after the mechanical step, and because the deletions were staged, a worktree-only restore was insufficient.

## Lesson: Size refactors must preserve browser script load graphs in tests

**Status:** active | **Created:** 2026-05-31
**Severity:** INTEGRATION
**Decision changed:** After splitting or extracting from a dashboard classic script, update the HTML load order, every VM helper source list, and every source-shape assertion in the same patch, then run the focused VM suites before expanding the refactor.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-06-10
**Merged:** 2026-09-05 - absorbed "Static source-shape tests must follow helper extractions" (2026-06-10); both are the VM harness holding its own copy of a source graph the split invalidated.

**Prevention:** After splitting dashboard classic scripts, update `src/dashboard/index.html` and every VM helper source list in the same patch. Before the first rerun, grep the focused VM tests for `readDashboardAppSource` and for the moved expression or symbol, and update static assertions to the new helper or caller contract. Then run the focused VM suites. Evidence anchors: `src/dashboard/index.html` (search: `dashboard-app-merge.js`), `test/unit/dashboard-terminal-launch/helpers.ts` (search: `readDashboardAppSource`), `test/unit/dashboard-readers.test.ts` (search: `MODEL_READERS_PATH`).

**What happened:** Splitting dashboard and terminal classic-script files to clear Gruff `size` findings failed the first focused terminal-launch suite because the VM test helper still loaded only the old monolithic browser files while production HTML loaded the new fragments.

**Root cause:** A browser classic-script split was treated like a TypeScript module split. These files do not import each other: the HTML script order is the dependency graph, and VM tests mirror that graph explicitly rather than deriving it.

**Recurrence 2026-05-31 (same session):** The standalone dashboard-reader test failed the same way, evaluating `dashboard-readers.ts` without the split `dashboard-model-readers.ts`, so `readInjectedSupportedAgents` was undefined in the VM context.
**Recurrence 2026-06-10:** Extracting the detached-terminal predicate from `dashboardAppFragment02` into `isTerminalDetached` cleared targeted Gruff, but the focused VM suite still asserted the old inline regex `s.id === session.id && s.status === "active"`. `src/dashboard/dashboard-app-state-fragments.ts` (search: `function isTerminalDetached`), `test/unit/dashboard-terminal-launch/launch-flow-06.test.ts` (search: `serverSession\.id === session\.id`).

## Lesson: Split tests must import their former shared scope explicitly

**Status:** active | **Created:** 2026-05-31 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-09-12

**Prevention:** After splitting any test file, run the whole new file glob rather than one renamed slice, and add explicit imports before trusting the split even when the old parent imported the same helpers. Evidence anchors: `test/integration/audit-drift.helpers.ts` (search: `export {`), `test/integration/audit-drift-checkdrift-hook-templates.test.ts` (search: `COPILOT_GRUFF_HOOK_ENTRY`).

**What happened:** After audit-drift integration cases were split out of the grouped file, the renamed files ran as standalone modules and failed with `ReferenceError: describe is not defined`, then with missing helper constants, because they had relied on imports that existed only in the former parent.

**Root cause:** Test-file extraction was treated as a filename move, but Node's test runner evaluates each `*.test.ts` file as its own module, so every split file needs its own `node:test`, assertion, filesystem, and helper imports.

**Recurrence 2026-05-31:** Full preflight found the same standalone-module failure in the setup installer split, plus contract tests still reading the old unsplit dashboard and CLI files instead of the new owners. `test/integration/setup-install.helpers.ts` (search: `runCliInstaller`), `test/unit/dashboard-custom-prompts.test.ts` (search: `CUSTOM_PROMPTS_ACTIONS_PATH`), `src/dashboard/index.html` (search: `dashboard-app-merge.js`), `test/unit/quality-subcommands.test.ts` (search: `quality-command.ts`).

**Recurrence 2026-09-12:** The forecast test file exceeded its enforced size limit after new band-replay cases. Moving five existing config-policy cases into `test/unit/config-reader.test.ts` preserved their bodies but omitted `PROJECT_ROOT`; the focused run reported 85 passes and one `ReferenceError`. Restoring the import from `test/unit/plans-check.helpers.ts` made all 86 cases pass. Read the destination imports before relocation and rerun both owning files; production typecheck excludes tests. Evidence anchors: `test/unit/config-reader.test.ts` (search: `uses the canonical configured cap unless an explicit flag overrides it`), `test/unit/plans-check-forecast.test.ts` (search: `replays tied completions from strictly earlier history`).

## Lesson: Parameterized matrix tests need named cases with direct assertions

**Status:** active | **Created:** 2026-07-13
**Severity:** INTEGRATION
**Decision changed:** Generate one named test per matrix value and keep the assertion in that test callback; shared helpers return evidence instead of hiding assertions.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-08-17

**Prevention:** Register one named case per matrix value, return a concrete result from the shared scenario helper, and assert that result inside the test callback. Document temporary filesystem and subprocess side effects on helpers that perform installer flows. Evidence anchor: `test/integration/setup-install-agent-matrix.test.ts` (search: `Separate names make the failing agent visible`).

**What happened:** The first cross-agent install matrix wrapped assertions for all four agents inside two test-level loops. Gruff reported `test-quality.loop-in-test`; moving the work into named per-agent helpers then exposed `test-quality.no-assertions` because the visible callbacks only called those helpers. The behaviour suite passed both shapes, but its TAP output and analyzer evidence could not prove each named case owned an assertion.

**Root cause:** The matrix was optimized for short source instead of failure localization. A helper can centralize fixture work, but each user-visible case still needs its own direct assertion so CI and static analysis can connect the case name to evidence.

**Recurrence 2026-07-13:** The evidence-envelope and local-data contract tests asserted matrix values inside test-level loops; named cases restored failure localization and produced `A`, composite `100`, with 0 findings. `test/unit/evidence-envelope.test.ts` (search: `FORBIDDEN_RAW_PAYLOAD_KEYS`), `test/contract/local-data-contract.test.ts` (search: `LOCAL_STATE_README_ENTRIES`).
**Recurrence 2026-08-07:** The change checked nine staged-only prompt phrases inside one bounded-saver test loop; one named test per phrase kept a direct assertion, the focused suite passed 45 tests, and the rerun removed the finding. `test/unit/quality-report-contract.test.ts` (search: `keeps bounded-saver prompts free of staged-only guidance`).
**Recurrence 2026-08-09 (playbook mirrors):** Three hook-registration tests each looped over the two shipped playbook copies; one named mirror runner moved iteration out of the tests while assertion callbacks kept path-labelled failures. See `assertRegistrationCommandForEachPlaybook` in `test/unit/playbook-contract.test.ts` at `ac5df597`. The tests were removed later with the command they ran.
**Recurrence 2026-08-09 (launcher settings):** The hook launcher suite checked six invalid settings and two feedback ceilings inside one loop; named cases gave every value a direct assertion and a distinct TAP result. `test/unit/hook-launcher.test.ts` (search: `Separate names show which malformed shape`).
**Recurrence 2026-08-17:** A Gruff discovery contract checked twelve ordered candidates inside one loop; explicit relationship assertions kept the compact case while identifying the exact missing or misordered candidate. `test/contract/comment-playbook-doctrine.test.ts` (search: `discovers declared, wrapped, checkout, and installed tools in order`).

## Lesson: A new test category falsifies comments that define one mode as everything outside another

**Status:** active | **Created:** 2026-10-15

**Prevention:** When a change adds a third category to a two-way split, search every surface that describes the split for complement wording, such as "every test file outside the slow set" or "the fast and slow suites already run these files", and qualify each one in the same change. Evidence anchors: ~~`scripts/run-tests.mjs` (search: `REFERENCE_JOB_TESTS`), `.github/workflows/ci.yml` (search: `outside the slow set and the reference-job list`)~~ (retired at commit `2cc5b6d2`).

**What happened:** A test-runtime change took `hook-parity-reference.test.ts` out of every test mode into a weekly-only list and commented the weekly step that now runs it. The `ci.yml` header and the `test-fast` comment still said that job runs every file outside the slow set, and the `hook-reference-linux` header still said the fast and slow suites run that job's files. A read-only review found all three after the change was committed; a follow-up commit qualified them.

**Root cause:** The search before editing looked for the moved file's name, not for wording that defined one mode as the complement of another, so comments that never named the file were missed.

## Lesson: Search source comments for a rule's old wording when the rule changes

**Status:** active | **Created:** 2026-12-07 | **Evidence:** OBSERVED
**Decision changed:** When a change rewords a rule, search source and test comments for the old wording before calling the documentation done.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Build the list of files to update from a repository search for a distinctive phrase of the old rule, not from the list of documents that own it. Include `src/` and `test/` in that search. A comment that restates a rule fails no test when the rule moves on.

**What happened:** The capture guard began to ignore a hook file's version stamp line. The decision record, the hooks README and the lesson were updated from the plan's list. A comment above the hash tables in `src/cli/hook-provider-captures.ts` (search: `apart from the file's version stamp line`) still said a row must match the current bytes of every file its hook loads. The review's search for other statements of the rule found it. No test or gate would have.

**Root cause:** I took the affected files from the plan, which named documents only, and did not search for the old sentence.
