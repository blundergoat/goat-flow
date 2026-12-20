---
category: verification-gruff
last_reviewed: 2026-12-20
---

**Scope:** The Gruff analyzer specifically - comment rules, doc-comment complexity, binary discovery, and baseline handling. Other repo-wide gates live in [verification-preflight.md](verification-preflight.md); size-gate crossings caused by added text live in [verification-size-gates.md](verification-size-gates.md).

## Lesson: Gruff comment fixes must satisfy both humans and the analyzer

**Status:** active | **Created:** 2026-05-25
**Severity:** INTEGRATION
**Decision changed:** Treat a human-readable comment, boolean name, or compact test as unfinished until the targeted analyzer accepts the exact source shape; read the installed rule before a second rewrite.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 16 | **Latest occurrence:** 2026-12-18
**Merged:** 2026-09-05 - one static-gate recurrence (2026-08-09) moved to `.goat-flow/learning-loop/lessons/verification-formatting.md`, three size-gate recurrences (2026-08-09 x2, 2026-08-28) moved to `.goat-flow/learning-loop/lessons/verification-size-gates.md`, and two ratchet recurrences (2026-08-16, 2026-08-18) moved to the hidden-complexity lesson below; this entry keeps the analyzer-vocabulary incidents.

**Prevention:** For Gruff-driven comment work, read `.goat-flow/skill-docs/playbooks/code-comments.md`, patch one file or cohesive cluster, then rerun `npx gruff-ts analyse <path>`. If a clear comment stays flagged, open the installed rule in `node_modules/@blundergoat/gruff-ts/src/context-doc-rules.ts` before changing wording or placement again; the rules match whole-word markers and same-line forms, not meaning. Keep internal boolean state in `is...`/`has...` grammar, give each small outcome set direct assertions instead of a test-level loop, and let one concise fixture comment carry purpose and side effect together when the rule reads only the nearest source shape. If a rename replaces a comment, grep the old identifier. Evidence anchors: `src/cli/server/decoders.ts` (search: `Swallows parse errors into the shared decoder failure shape`), `src/cli/server/decoders.ts` (search: `This stays explicit because`), `src/dashboard/globals.d.ts` (search: `shouldDelaySubmit`), `.goat-flow/learning-loop/patterns/workflow.md` (search: `Gruff docs cleanup is a tight analyzer loop`).

**What happened:** Comments in `src/cli/server/decoders.ts` read correctly to a maintainer but still failed `docs.magic-threshold-without-rationale`, `docs.missing-error-behavior-doc`, and `docs.missing-why-for-complex-code`. In the same cleanup, renaming dashboard terminal paste metadata passed focused tests but left stale ambient and VM-test helper shapes that `npm run typecheck` caught.

**Root cause:** Human-readable comments, compact boolean names, and a local rename were treated as complete before checking analyzer vocabulary, test structure, and parallel type surfaces.

**Incident ledger:**

- **Recurrence 2026-08-09:** A hook-result cap had a plain-English rationale directly above it, but gruff-ts 0.4.0 still reported `docs.magic-threshold-without-rationale`; the same scan found eight boolean fields without intent prefixes and one assertion loop. The rule's same-line `Cap:` form, `is...`/`has...` names, and explicit outcome assertions took the targeted result from 10 advisories to zero. `src/cli/hook-contracts.ts` (search: `Cap: matches both shipped hook limits`), `test/unit/hook-result-contract.test.ts` (search: `assertHookOutcomeRemainsValid`).
- **Recurrence 2026-08-09 (runtime adapter):** Eight documentation-shape advisories survived 16 passing contract tests: two threshold comments outside the recognized same-line form, two functions without explicit error or invariant wording, and three provider fixture clusters without nearby purpose comments. `workflow/hooks/hook-provider-adapters.mjs` (search: `Error behavior: returns one bounded invalid reason`), `test/unit/hook-provider-adapters.test.ts` (search: `Fixture covers feedback-bearing host shapes`).
- **Recurrence 2026-08-09 (launcher and registry):** Fourteen issues after focused behaviour passed: two files over the length threshold, public contracts without invariant wording, and fixture comments that could not express purpose and side effect as separate adjacent comments. Moving launch decoding into the provider adapter kept the runtime files below 750 lines, and one concise fixture comment now carries both meanings; the three remaining process-execution findings matched the Gruff 0.4 warning baseline that Gruff 0.5 later reclassified as advisory. `workflow/hooks/hook-provider-adapters.mjs` (search: `prepareProviderHookResultDelivery`), `src/hooks/hook-launch.mts` (search: `runNativeHookProcessUntilDeadline`). gruff-ts 0.6.0 later retired the process-execution rule.
- **Recurrence 2026-08-10:** Formatting a Gruff contract test exposed five fixture-purpose and test-loop advisories; named cases cleared the loops, but separate adjacent purpose and side-effect comments produced six follow-up advisories until one concise comment carried both. `test/integration/hook-provider-contracts.test.ts` (search: `Fixture purpose: creates an edit and runs Gruff`), `test/integration/gruff-code-quality-contract.test.ts` (search: `Fixture purpose: proves helper bypass`).
- **Recurrence 2026-08-17:** A `renderPriorReportContext` docblock described the stable behaviour twice, but `docs.missing-invariant-doc` stayed until the wording used the marker `contract`. `src/cli/prompt/compose-quality-common.ts` (search: `continuity contract`), `node_modules/@blundergoat/gruff-ts/src/context-doc-rules.ts` (search: `hasInvariantMarker`).
- **Recurrence 2026-08-18:** A ratchet comment explained a numeric policy as a "floor", but `docs.magic-threshold-without-rationale` stayed because that synonym is outside the marker vocabulary; "threshold" cleared it. `scripts/gruff-warning-ratchet-checks.mjs` (search: `Coverage threshold retained`), `package.json` (search: `@blundergoat/gruff-ts`).
- **Recurrence 2026-10-11 (delegated comment pass):** Sub-agents rewrote comments in four `plans check` files for plain language and dropped markers the incumbents carried: four docs lost `must` and five test comments lost `writes`. The PostToolUse hook flagged one sorting helper and the stable-identity comparison found eight more introduced `docs.missing-*` findings; restoring truthful `must` and `Writes` wording returned the comparison to zero. Give delegated comment passes the marker vocabulary and compare identities before accepting their edits. `src/cli/plans-check-summary.ts` (search: `in a stable oldest-first order`).

- **Recurrence 2026-10-16 (generator comments):** The generator's truthful `Errors:` and singular `throw` wording did not match Gruff's whole-word `throws` marker. Reading `hasErrorBehaviorMarker` before the second rewrite preserved the meaning and cleared the advisories. `scripts/generate-hook-runtime.mjs` (search: `Throws on`) documents the actual failures; gruff-ts 0.6.0 later replaced that marker check with an `@throws` tag requirement, `.gruff-ts.yaml` (search: `Flags commented functions that throw without an @throws tag`).

- **Recurrence 2026-10-17 (candidate selection):** Rewriting selectedHookPath's routing comment dropped its missing-entry fallback consequence and introduced one error-behavior advisory. Restoring the explicit throws/no-fallback clause removed that identity; the sixteen baseline advisories remained unchanged. Preserve existing failure clauses when adding routing guidance. Evidence: `test/helpers/hook-entrypoint.ts` (search: `without falling back to another runtime`).

- **Recurrence 2026-10-17 (CLI fixture data):** The production ratchet treated argv assertions inside a generated child-program template as external filesystem-path input. The destination was an owned temporary file; the flagged argument was its data. Named node:process imports kept the child assertions and cleared the warning. Check which argument the rule flagged before changing a fixture. Evidence: `test/unit/run-hook.test.ts` (search: `import { argv, env } from`) and `node_modules/@blundergoat/gruff-ts/src/security-flow-rules.ts` (search: `AST_FLOW_SINKS`).

- **Recurrence 2026-10-17 (audit fixture data):** The ratchet treated process.env inside generated evaluator-runner text as external input to the fixed writeFileSync destination. Rule inspection confirmed the matched text was the data argument. A named node:process env import preserves the runner and clears the warning. The new exported fallback's comment also needed the truthful Spawns marker. Read the source/sink argument and documentation vocabulary before changing fixture behavior. Evidence: `test/integration/hook-native-audit-direct.test.ts` (search: `import { env } from`) and `src/cli/audit/check-agent-deny-runtime.ts` (search: `Spawns one blocked request`).

- **Recurrence 2026-10-17 (configured audit fixtures):** Targeted analysis flagged a non-null config assertion and two test bodies whose assertions were hidden in a helper. Assert the profile path before joining it, and return the forbidden-launch journal for each test to assert directly. Both tests retain their runtime protocol checks. Evidence: `test/integration/hook-native-audit-configured.test.ts` (search: `assert.deepEqual(runScenario`) and `createFixture`.

- **Recurrence 2026-10-17 (native discovery caller):** The configured-replay test hid its assertions in a helper, triggering the no-assertions warning. Returning the forbidden-launch journal lets the test assert the observed result directly. Large generated fixtures also needed nearby purpose comments. Evidence: `test/integration/hook-native-audit-discovery.test.ts` (search: `verifyNativeCaller`, `Fixture purpose:`).

- **Recurrence 2026-11-30:** Moving six cases out of an oversized test file introduced `docs.missing-file-overview` on the new suite. Replacing the Stop launcher’s error sentence with `@throws` also removed the word `filesystem` and introduced `docs.missing-side-effect-doc`. Include new files in the targeted scan and check the existing documentation markers when adding a tag. Evidence: `test/unit/check-content-quality-legacy-loop.test.ts` (search: `Test legacy execution-loop diagnostics`) and `workflow/hooks/hook-launch-runtime.mjs` (search: `Creates missing managed directories in the filesystem`).

- **Recurrence 2026-12-18:** Gruff 0.7.0 read `stable` in a method comment and flagged the enclosing interface. Document its invariant too. See `src/hooks/hook-launch.mts` (search: `interface SharedHookLaunchRuntime`).

## Lesson: Gruff hook compatibility probes need real configs and wrapper PATH

**Status:** active | **Created:** 2026-05-28
**Incident count:** 2 | **Latest occurrence:** 2026-12-12

**Prevention:** When testing `gruff-code-quality.sh` against sibling Gruff implementations, copy or reference each project's real `.gruff-*.yaml`, keep the normal `PATH` while prefixing local Gruff binaries, and run both direct `analyse --format json` schema probes and hook-shaped probes with changed ranges. Evidence anchors: `src/hooks/gruff/analyzer.mts` (search: `discoverAnalyzer`), `test/integration/gruff-code-quality-smoke.test.ts` (search: `changed line finding`).

**What happened:** Hook-shaped probes against `/home/devgoat/projects/gruff-workspace/gruff-go`, `gruff-php`, `gruff-py`, and `gruff-rs` failed or printed nothing for reasons unrelated to JSON compatibility: placeholder `.gruff-*.yaml` files such as `rules: {}` were invalid for several analyzers, and the Rust probe replaced `PATH` with only Gruff directories plus `/usr/bin:/bin`, hiding `cargo` from `gruff-rs/bin/gruff-rs`.

**Root cause:** Sibling Gruff CLIs were treated as interchangeable binaries, skipping two runtime surfaces the hook contract includes: schema-bearing project config files and wrapper-script dependencies inherited from the caller's `PATH`.

**Recurrence 2026-12-12:** The first launcher fixtures omitted `flags`, so the probe rejected them before it could report an analyzer identity. An empty `tsx` stub also let Node reject the private CLI under `node_modules` before the launcher control could run. Keep the protocol fields required by `advertisedCapabilities` in `src/hooks/gruff/analyzer.mts` and load the installed `tsx` in `test/integration/gruff-code-quality-quiet-feedback.test.ts` (search: `import.meta.resolve("tsx")`). Run the shell and identity-free controls against the original runtime before judging a regression.

Run ESLint on the hook sources before a live capture. The focused tests covered the corrected fixtures, but ESLint then flagged five functions over the complexity limit. Simplifying them changed the generated files, so the Windows and WSL delivery checks both had to run again.

## Lesson: Gruff doc comments can expose hidden complexity warnings

**Status:** active | **Created:** 2026-05-30
**Severity:** INTEGRATION
**Decision changed:** After any docs batch, analyzer upgrade, or conflict resolution, run the full-scan warning count and the ratchet before the lint gate, even while build and typecheck are green.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 7 | **Latest occurrence:** 2026-10-16
**Merged:** 2026-09-05 - absorbed the 2026-08-16 upgrade and 2026-08-18 merge-conflict recurrences from the comment-fixes lesson above; all describe warning debt surfacing outside the targeted docs rule.

**Prevention:** After a large Gruff docs batch, run `npx gruff-ts analyse --format json --fail-on none` and compare the warning count, then run the lint and preflight gate for any helper extraction. Run `node scripts/check-gruff-warning-ratchet.mjs` immediately after an analyzer or config upgrade and after resolving a merge or stash conflict; combining two branches can cross a complexity threshold neither side crossed alone. When a documented function clears reviewed warning debt, remove that identity from the accepted-warning record in the same change. Do not remove a useful comment to hide a surfaced warning. Evidence anchors: `src/dashboard/app.ts` (search: `encodeTerminalUploadFiles`), `src/dashboard/app.ts` (search: `showTerminalUploadResult`).

**What happened:** A maintainer comment on `_uploadTerminalImages` in `src/dashboard/app.ts` cleared a docs finding but exposed new `complexity.npath` and `design.god-function` warnings.

**Recurrence 2026-05-30 (helper extraction):** The helper extraction then passed TypeScript but failed preflight ESLint on an unnecessary assertion.

**Root cause:** Only the targeted docs rule was checked, on the assumption that a comment-only patch could not change broader warning or lint counts.

**Recurrence 2026-08-16:** Upgrading Gruff from 0.4.0 to 0.5.0 changed the warning rule set while one error-severity file-length finding stopped the ratchet before it compared warning debt. Removing that error exposed 120 unmatched warnings and 27 stale accepted identities; the first approved 117-entry manifest was pretty-printed past the 1,000-line error threshold and blocked itself until each reviewed entry sat on one JSON line. That manifest was later removed in favour of clearing the warnings, so accepted debt now lives only in code. `package.json` (search: `@blundergoat/gruff-ts`), `scripts/check-gruff-warning-ratchet.mjs` (search: `splitFindingsBySeverity`), `scripts/gruff-warning-ratchet-checks.mjs` (search: `collectAcceptedEntriesByIdentity`).
**Recurrence 2026-08-17:** The truthful exported-function documentation made Gruff stop reporting an accepted warning while the reviewed manifest still claimed it, and the same preflight found an 11-branch audit helper; removing the stale row and moving agent-ID validation into the baseline helper cleared both. `scripts/gruff-warning-ratchet-checks.mjs` (search: `stale accepted debt`), `src/cli/server/hook-registrar.ts` (search: `applyHookState`), `src/cli/audit/check-drift-hooks.ts` (search: `function managedBaselineRows`).
**Recurrence 2026-08-18:** Resolving a committed `git stash pop` conflict left build and typecheck green while the ratchet failed: the merged `dashboardLoadSavedDashboardState` scored cyclomatic 21 and cognitive 23 against the configured 15, and with no accepted-debt manifest any warning is a regression. Extracting the server read and row assembly returned the scan to zero warnings. `src/dashboard/dashboard-projects.ts` (search: `dashboardReadSavedServerState`), `src/dashboard/dashboard-projects.ts` (search: `dashboardBuildProjectRows`), `.gruff-ts.yaml` (search: `complexity.cyclomatic:`). gruff-ts 0.6.0 later retired the cognitive rule.
**Recurrence 2026-08-28:** The optional-guard migration retired that baseline helper after migrating the primary hook loop, but the optional registry comparison still called it; the first focused run threw `ReferenceError: managedBaselineHashes is not defined`, and `stats --check` found this lesson's anchor still naming the removed helper. Search a helper's exact symbol across the whole edited file and durable evidence before deleting it. `src/cli/audit/check-drift-hooks.ts` (search: `function managedBaselineRows`), `src/cli/audit/check-drift-hooks.ts` (search: `function compareRegistryHookScripts`).

**Recurrence 2026-10-16 (standalone generator):** Three focused generator tests and touched checks passed, but preflight rejected cognitive/cyclomatic complexity in `generateHookRuntime`. The touched selector sets `gruff: hasSourceChanges` only for source `.ts` paths, so standalone `.mjs` work still needs the production ratchet. Extracting the existing phases cleared both warnings without changing the tests. `scripts/check-touched.mjs` (search: `gruff: hasSourceChanges`), `scripts/generate-hook-runtime.mjs` (search: `transpileHookModules`; `writeOrCheckRuntimeFiles`) and `test/integration/gruff-warning-ratchet.test.ts` (search: `launches the installed analyzer through the production ratchet`).

## Lesson: docs.missing-internal-function-doc must not be silenced; baseline the residue

**Status:** active | **Created:** 2026-05-29

**Prevention:** Triage `docs.missing-internal-function-doc` with the gruff-code-quality playbook: add a comment when project or language canon requires it, when the symbol is a public or exported API, or when a file, module, or class boundary has a non-obvious contract; otherwise rename when that removes the ambiguity, or leave the advisory standing under the documented no-doc convention. Never disable the rule; preflight's `Gruff Policy` gate enforces no disabled rules and the warning-debt ratchet, and advisories do not gate. Evidence anchors: `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `when the symbol is a public/exported API`), `scripts/preflight-checks.sh` (search: `Gruff Policy`).

**What happened:** Gruff reported 337 `docs.missing-internal-function-doc` findings across 73 files. Boilerplate JSDoc on every short helper would satisfy the rule but violate the repo's rewrite-or-rename-before-comment doctrine.

**Root cause:** Two correct rules collide: Gruff rules must not be disabled, and comments must only explain non-obvious WHY. The rule had no tuning options, leaving fix, rename, or accept.

## Lesson: Keep the binary path returned by the gruff availability check

**Status:** active | **Created:** 2026-08-03
**Severity:** INTEGRATION
**Decision changed:** Run later Gruff commands through `"${analyzer[@]}"`, the command the availability check settles on, instead of guessing a global install location.
**Trigger phase:** READ
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-12-08

**Prevention:** Reuse `"${analyzer[@]}"` for the complete Gruff loop, enable `pipefail` whenever analyzer output is filtered, and confirm the analyzer emitted a JSON object before interpreting counts. Evidence anchor: `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `## Availability Check`).

**What happened:** The availability check found the repo-local `node_modules/.bin/gruff-ts`, but the first analysis command invoked `$HOME/.local/bin/gruff-ts` instead; Bash reported `No such file or directory`, and the following `jq` stage returned zero, which read like analyzer output.

**Root cause:** Discovery was treated as a boolean instead of preserving the executable path, and the piped command had no failure propagation.

**Recurrence 2026-08-09:** The same path guess recurred after discovery had already found `node_modules/.bin/gruff-ts`; reusing the discovered path ran gruff-ts 0.4.0 and preserved its three advisory findings.

**Recurrence 2026-12-08:** A review fix for the availability check's Windows branch resolved tsx from the package's physical path but still started the package CLI through the junction of a pnpm-shaped fixture. The script exited 0 and printed no version: gruff-ts 0.6.0 runs only when its module URL equals the file URL of `argv[1]`, and Node resolves links for the module URL alone. A probe of the tsx lookup by itself had passed. Starting the CLI by the path `realpath -e` returns printed `gruff-ts 0.6.0`. Exit 0 with no output is a failed launch, so read the version line before trusting a new launch route. Evidence: `workflow/skills/playbooks/gruff-code-quality.md` (search: `realpath -e`) and `src/hooks/gruff/analyzer.mts` (search: `realpathSync(cli)`).

## Lesson: Gruff-driven direct imports must preserve facade proof

**Status:** active | **Created:** 2026-05-31
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-05-31

**Prevention:** When direct imports are needed to prove a nearby implementation module, keep the stable facade exports exercised with explicit alignment assertions in existing nearby tests. For endpoint arrays without a sort contract, select records by semantic identifier before asserting fields. Evidence anchors: `src/cli/audit/audit.ts` (search: `createAuditFactsView`), `src/cli/quality/skill-quality.ts` (search: `scoreAllArtifacts`), `test/integration/dashboard-tasks-api.test.ts` (search: `milestoneByFilename`).

**What happened:** Gruff's nearby-test requirement pushed several tests from facade imports to implementation-module imports, and the next full `npm test` failed the installer round-trip preflight because Knip found `8 unused exports/types`, including `createAuditFactsView`, `scoreAllArtifacts`, and `normalizeAgentVersionOutput`. The same pass caught an order-sensitive tasks assertion: `/api/tasks` returned `Milestone-malformed.md` before `Milestone-side-menu-navigation.md`, so the test failed with `# fail 1` although both records were present.

**Root cause:** Direct implementation imports for Gruff and facade imports for Knip and API stability were treated as mutually exclusive, and one endpoint test asserted incidental filesystem order instead of selecting the record under test.

**Recurrence 2026-05-31:** Deleting 25 low-quality tests produced the same shape from the other direction: `npx knip` flagged production exports only the deleted tests had imported, `npm run typecheck` caught the route inventory left behind for a deleted route-classification test, and the round-trip preflight caught hidden `.goat-flow` anchors that still cited deleted test paths.

---

## Lesson: Gruff side-effect comments must name the side effect

**Status:** active | **Created:** 2026-05-30 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Incident count:** 7 | **Latest occurrence:** 2026-12-12

**Prevention:** For helpers that write files, mutate fixtures, or run subprocesses, name the side effect in plain maintainer language (`Writes`, `Spawns`, `filesystem`) instead of a generic purpose sentence, and do not swap that verb for a synonym later. If the finding remains, read the installed rule before another rewrite. After a large docs batch, check the full rule delta, not only the original docs cluster. Evidence anchors: `test/integration/audit-drift.helpers.ts` (search: `Write canonical skill stubs`), `test/integration/setup-install.helpers.ts` (search: `Run the Node writer`), `CHANGELOG.md` (search: `gruff-ts cleanup follow-up`).

**What happened:** The first internal-helper comment batch cleared `docs.missing-internal-function-doc` but reduced the full snapshot by only 175 findings, because Gruff then reported `docs.missing-side-effect-doc` on helpers that write fixture files or spawn tools. Saying `Writes` or `Spawns` explicitly moved the snapshot to `summary error=0 warning=121 advisory=598 total=719` and both doc clusters to zero.

**Root cause:** Purpose comments on side-effecting helpers lacked the analyzer-recognised side-effect language; a human-useful sentence is not enough when the helper mutates filesystem state or runs a subprocess.

**Incident ledger:**

- **Recurrence 2026-08-06:** The Windows discovery comment described its purpose and fallback but not the `where.exe` process side effect; naming that action cleared three findings.
- **Recurrence 2026-08-27:** A new audit helper said it "launches one bounded child process", but Gruff still reported `docs.missing-side-effect-doc` until the contract read `Side effect: spawns one bounded child process`. `src/cli/audit/check-agent-deny-runtime.ts` (search: `function spawnConfiguredHookProbe`).
- **Recurrence 2026-08-29:** Changing a fixture helper's sentence from `writes` to `creates` introduced `docs.missing-side-effect-doc` although the sentence still described the file operation; restoring the filesystem verb returned the five-path identity comparison to zero introduced findings. `test/integration/setup-install.test.ts` (search: `Side effect: writes and marks one analyzer fixture executable`).
- **Recurrence 2026-09-12:** The publisher fixture comment said "Replay" without naming its file writes or subprocesses. The installed `hasSideEffectMarker` rule confirmed the missing vocabulary; a sentence naming both effects removed that introduced documentation finding, and the same 27 focused cases still passed. `test/integration/preflight-progress.test.ts` (search: `runs each published syntax command against a valid control and a later malformed file`), `node_modules/@blundergoat/gruff-ts/src/context-doc-rules.ts` (search: `hasSideEffectMarker`).
- **Recurrence 2026-12-12:** Clarifying when a reminder fires dropped the file write from `src/hooks/milestone-timing-advice.ts` (search: `selectTimingMilestone`). The revised replay comment also left out the subprocess and cleanup in `test/integration/hook-command-spawn-matrix.helpers.ts` (search: `runWithFileStreams`). Naming both effects restored the clean 13-file Gruff baseline.
- **Recurrence 2026-12-12 (nested analyzer fixtures):** Gruff flagged two comments in `test/integration/gruff-code-quality-smoke.helpers.ts`. `writeAnalysablePackage` (search: `function writeAnalysablePackage`) writes files both inside the package and in a temporary directory. `makeNestedAnalyzerRun` (search: `function makeNestedAnalyzerRun`) sorts rule IDs so the list stays stable across edit orders. Describing both details cleared the findings on the four files checked that day.

---

## Lesson: A source comment can be a cited learning-loop anchor, so rewording it breaks the audit

**Status:** active | **Created:** 2026-08-18
**Severity:** INTEGRATION
**Decision changed:** Search the learning loop for exact wording and symbol names before changing them. The audit checks those references.
**Trigger phase:** READ
**Caught at:** VERIFY
**Incident count:** 14 | **Latest occurrence:** 2026-12-20

**Prevention:** Search by path. Keep citations exact or update them. Add Gruff text separately. After edits or moves run Gruff and `stats --check` or the harness audit.

**What happened:** Changing “Write” to “Writes” in `test/integration/audit-drift.helpers.ts` (search: `Write canonical skill stubs`)
cleared `docs.missing-side-effect-doc` and passed typecheck. The CLI test then failed.

In `test/unit/support-bundle.test.ts`, “emits clean JSON through the CLI” expected exit 0 and got 1.

**Root cause:** The support bundle includes the harness audit. Its `feedback-loop-active` check runs `stats --check`,
which flagged a stale reference to the original wording cited in `.goat-flow/learning-loop/lessons/verification-gruff.md`
(search: `Gruff side-effect comments must name the side effect`).

**Incident ledger:**

- **Recurrence 2026-09-06:** Official hook sync retired two helpers and changed three quoted comments.
  Focused tests, typecheck and Gruff passed. `stats --check` found five stale references. The current owners are
  `src/dashboard/dashboard-app-hook-setup-fragments.ts` (search: `dashboardRunHookAction`),
  `src/cli/server/hook-managed-installation.ts` (search: `removeLegacyAgentHookScripts`) and
  `src/cli/server/hook-registrar.ts` (search: `reconcileHook`).
- **Recurrence 2026-09-19:** Moving disabled-hook tests to stay below Gruff's 1,000-line limit broke a pattern's file and title reference.
  The cases now live in `test/integration/setup-install-write-set.test.ts` (search: `keeps disabled hooks installed and inert`).
  The pattern now cites `test/integration/setup-install-migrations.test.ts` (search: `setup --apply installer upgrade migrations`).
- **Recurrence 2026-09-19 (renamed function):** Renaming the analyzer report function passed focused tests, ShellCheck and `npm test`.
  Two preflight rows caught the same change. Stats reported `stale-ref` and the content audit reported `stale-semantic-anchor`.
  The reference now points to `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `hook_contract_report`).
- **Recurrence 2026-10-03:** I read this lesson but searched other headers and lowercased a phrase `lessons/naming.md` cites in
  `src/cli/hooks-configured-runtime-evidence.ts` (search: `Shared report contracts`).
- **Recurrence 2026-10-11 (moved constant):** `lessons/milestone-timing.md` still pointed to `src/cli/plans-check.ts` after a move.
  Focused tests, `npm test` and touched checks passed before the same two preflight rows failed.
  The constant now lives in `src/cli/plans-check-structure.ts` (search: `export const VALID_STATUSES`).
- **Recurrence 2026-10-14 (removed test title):** Combining the retired plan-guard case with the Claude upgrade test broke a title
  cited by `lessons/verification-preflight.md`. Installer tests passed on Node 20.11.0 and 24.21.0 before both preflight rows failed.
  Check test titles before removing cases. The lesson now cites
   `test/integration/setup-install-migrations.test.ts` (search: `upgrades a legacy Claude project`).
- **Recurrence 2026-10-14 (removed assertion message):** Before deleting the round-trip test's embedded preflight, I checked its helper and title.
  `stats --check` caught two lessons citing an assertion message. Search string literals too.
  Both now cite `scripts/preflight-checks.sh` (search: `lint_output=$(npx eslint`) and (search: `code-map.md scripts list matches filesystem`).
- **Recurrence 2026-12-08 (replaced playbook command):** A lesson cited a command changed later that day.
  The owning suites passed before `stats --check` reported `stale-ref`.
  The lesson now cites `workflow/skills/playbooks/manual-test-gif.md` (search: `manual-test-gif-capture.py`).
- **Recurrence 2026-12-12:** The isolated npm install test passed, but shortening a variable broke the Windows archive lesson.
  `stats --check` reported `stale-ref`. Restoring the name preserved the reference to
  `test/integration/packaged-hook-install.test.ts` (search: `basename(packedArchivePath)`).
- **Recurrence 2026-12-18:** While adding cancellation counts to preflight, I reworded the empty-run warning.
  The focused tests missed a broken reference in `.goat-flow/learning-loop/lessons/verification-outcomes.md` (search: `assumed a nested step ran`).
  `stats --check` caught it. Search for the diagnostic before editing it.

  The restored warning in `scripts/preflight-checks.sh` (search: `No tests found (`) now has a regression check in
  `test/integration/preflight-test-diagnostics.test.ts` (search: `warns when a successful command reports no tests`).
- **Recurrence 2026-12-18 (comment edits):** Shorter comments broke five references. Check the exact wording in tests and the learning loop.
  Keep the quoted text when trimming the surrounding explanation.

  - `.goat-flow/learning-loop/footguns/dashboard-terminal.md` cites `src/cli/server/terminal.ts` (search: `WebSocket close means browser detach`).
  - `.goat-flow/learning-loop/footguns/security-scanners.md` cites `src/cli/security/gitleaks-adapter.ts` (search: `No size limit is passed either`).
  - `test/integration/preflight-progress.test.ts` reads three headings in `scripts/preflight-checks.sh`.
    Preserve Dependency Audit, Learning-Loop Schema and Content Drift.

  Line-based edits also displaced `killSession` and `clearIdleTimer` in `src/cli/server/terminal.ts` and two guards in
  `src/hooks/post-turn/controller.mts` (search: `isValidChildResult`) (search: `resolveScanUnit`).
  Before writing, compare both syntax trees with comments removed, allowing only intended local renames.
- **Recurrence 2026-12-18 (test split):** All 89 cases passed after the split, but `stats --check` caught a stale citation. Keep cited tests in place or move their references too. See `test/unit/playbook-contract.test.ts` (search: `pip install --upgrade --quiet browser-use playwright`).
- **Recurrence 2026-12-20:** `stats --check` caught three lost phrases. Keep citations in tables too. See `workflow/hooks/README.md` (search: `covers shell secrets`).

---

## Lesson: Probe an analyzer rule's real trigger before fixing findings against your model of it

**Status:** active | **Created:** 2026-08-29
**Decision changed:** Before editing source to clear an analyzer finding, build a two-case isolated probe - one that should fire and one that should not - and confirm the rule behaves as believed; read the finding's wording as a hypothesis, never as the mechanism.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** For any rule whose findings you intend to fix in bulk, first write a probe file with one compliant and one non-compliant case, run the analyzer on it, and confirm both directions before touching real source. Keep edits that stand on their own merits when the probe invalidates the model, but report that the finding count did not move and why. Evidence anchor: `test/unit/playbook-contract.test.ts` (search: `incomplete scope, missing`).

**What happened:** Eighteen `test-quality.loop-in-test` findings were classified by hand from the rule description ("loops whose assertions do not identify the failing item"): 13 with interpolated loop variables were called false positives and 5 with missing messages were edited across `test/contract/test-selection-playbook-doctrine.test.ts`, `test/unit/dashboard-hooks-view.test.ts`, `test/unit/manifest.test.ts`, `test/unit/playbook-contract.test.ts`, and `test/integration/setup-install-agent-matrix.test.ts`. The rerun still reported 18. An isolated probe showed the real trigger: the rule reads the message only when the assertion call sits on one line, so every Prettier-wrapped assertion looks message-less, and a message built from a loop-derived local is not credited either.

**Root cause:** The mechanism was inferred from the finding's prose and a model of what the rule ought to check; the implementation keyed on line shape, and five edits were spent on that model before a two-probe measurement contradicted it.

---

## Lesson: A Gruff identity diff that extracts zero rows proves nothing

**Status:** active | **Created:** 2026-10-11
**Decision changed:** Before trusting a before/after Gruff identity comparison, reconcile the extracted row count with the same run's `summary.total`; a zero-row extraction on a run that reports findings is a broken filter, not a clean file.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** When comparing `gruff-ts analyse --format json` runs by `stableIdentity`, read `summary.total` from each JSON first and require the extracted identity count to equal it before computing introduced or removed sets. The JSON is pretty-printed, so the key is `"stableIdentity": "` with a space; a pattern without the space matches nothing. Treat `before=0 after=0` as unproven until both counts reconcile. The comparison method itself is in `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `Comment and Documentation Passes`).

**What happened:** A comment pass on `src/cli/plans-check-structure.ts` (search: `collectPlanStructureAdvisories`) dropped two `Invariant:` lines and the word "must" from three doc comments. The identity grep used `"stableIdentity":"` without the space, reported `before=0 after=0 introduced=0`, and the pass was called clean. The goat-clarity baseline run on the same paths then showed three `docs.missing-invariant-doc` advisories on those functions, and the earlier JSON's `summary` had reported `advisory: 3` all along.

**Root cause:** The filter was never checked against the run's own total, so an empty extraction was read as an empty finding set even though the same file carried the count that would have exposed the mismatch.

## Lesson: A gate that reads an analyzer's report must check every setting that can thin that report

**Status:** active | **Created:** 2026-11-29
**Decision changed:** Before calling a Gruff gate fail-closed, list every config key and command-line option that can remove or downgrade findings in the report it reads, and either pin each one on the command line or refuse it in the policy check.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Read the installed analyzer's config loader and display selectors, not only its rule list, when writing a policy check. A rule can be silenced by `enabled: false`, but also by a missing entry for a default-off rule, a per-rule `severity` below its default, a `profile:` that fills entries from elsewhere, or a root display floor. `scripts/check-gruff-warning-ratchet.mjs` (search: `"--min-severity"`) now pins the floor on the command line, and `scripts/gruff-warning-ratchet-checks.mjs` (search: `severity is lowered from`) refuses the rest.

**What happened:** The first policy check for gruff-ts 0.6.0 refused only disabled rules and missing default-off entries. An independent review found that one root line, `minimumSeverity: error`, removed every warning from the JSON report the gate reads, so the gate would pass with all rules nominally on. A control run on one file showed 17 findings without the line, 0 with it, and 17 again with `--min-severity advisory` on the command line.

**Root cause:** The check was written from the upgrade guide's list of rule changes. gruff-ts 0.6.0 also turned `minimumSeverity` into a display filter that applies to JSON output, and the check never looked past `rules.<id>.enabled`.
