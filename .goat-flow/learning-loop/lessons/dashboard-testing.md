---
category: dashboard-testing
last_reviewed: 2026-12-24
---

**Scope:** Testing the dashboard as a built, served application - stale dist copies, servers needing a restart after template edits, Knip registration for classic scripts, route-scoped verification, and performance probes that need the real shell. Asserting against source and VM-loaded helpers is [dashboard-unit-tests.md](dashboard-unit-tests.md); proving a provider actually delivers hook feedback is [hook-support-evidence.md](hook-support-evidence.md).

## Lesson: Dashboard release QA should avoid real agent runners unless runner behavior is the target

**Status:** active | **Created:** 2026-05-10

**Prevention:** For manual dashboard page and modal sweeps, do not click runner launch buttons unless terminal runner behaviour is the explicit target; prefer browser-use state checks of the empty Workspace, `/api/terminal/sessions`, or a non-agent harness. Trigger Alpine state through browser-use Python or CDP instead of starting ten runner sessions for the max-session modal. When terminal launch is in scope, snapshot `git status --short` before and after, then close the session immediately. Evidence anchors: `src/dashboard/views/workspace.html` (search: `launchInTerminal('', activeRunner`), `src/dashboard/dashboard-terminal-runtime.ts` (search: `async function dashboardLaunchInTerminal`).

**What happened:** During v1.6.0 browser-use manual QA, clicking Workspace `Open terminal` launched a real Claude Code session in the selected project; before cleanup `git status --short` showed a tracked diff in `docs/dashboard.md` adding a temporary `### Skills` section that was not part of the QA request.

**Root cause:** The terminal launch was treated as a harmless UI smoke, but the dashboard terminal starts a real agent process that can attach to existing agent state and mutate the repository.

---

## Lesson: Slow verification can expose unrelated dashboard doc drift

**Status:** active | **Created:** 2026-05-09
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2026-05-18

**Prevention:** When `npm run test:slow` or preflight fails during unrelated verification, separate task-local regressions from repo-wide drift before changing code. For dashboard view drift, compare `workflow/manifest.json` (search: `dashboard_views`) against `.goat-flow/architecture.md` (search: `Page views`), then rerun both `bash scripts/preflight-checks.sh` and `npm run test:slow` after the doc correction.

**What happened:** While double-checking an unrelated Codex config fix, `npm run test:slow` failed in `checkDrift: installer round-trip fixture` because the temp repo's preflight reported `Dashboard view names drift between manifest and architecture prose`; the Codex fix was clean and the blocker was stale architecture prose missing the `skill` view in both required snippets.

**Root cause:** The broad slow suite was treated as a final confirmation step, but it also runs repo-wide cold-path truth checks through `scripts/preflight-checks.sh`, which surface committed doc drift focused tests never touch.

**Recurrence 2026-05-10:** A v1.6.0 CLI release smoke hit the same class through `audit . --check-content`: `Cold-Path Content Lint` failed because `docs/dashboard.md` listed dashboard headings without the manifest-backed `skills` view, and adding the section produced `PASS (0 warning(s), 9 info, 177 file(s) scanned)`.
**Recurrence 2026-05-15:** A focused dashboard route test failed before reaching `/api/tasks` because `validateManifest` reported `facts.dashboard_views drift` after the then-current tasks view and a `coming-soon` view (both since removed or renamed, the tasks route to `src/dashboard/views/plans.html`) were added; both names had to reach `workflow/manifest.json` and the two architecture lists first.
**Recurrence 2026-05-18:** During the v1.7.0 bump, `audit . --check-drift --check-content` failed after the scripted version surfaces were consistent, on cold-path drift around the manifest-backed `coming-soon` view and on `docs/audit-and-quality.md` (search: `Verification:           PASS (4/4)`) not tracking the Verification concern's growth to four checks.

---

## Lesson: Classic dashboard script splits need Knip ignore coverage

**Status:** active | **Created:** 2026-04-21
**Severity:** INTEGRATION
**Decision changed:** Register a new dashboard classic script in `knip.json` and `src/dashboard/index.html` in the change that creates it, and run the repository Knip command before trusting preflight.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-12-19
**Merged:** 2026-09-05 - absorbed "Dashboard classic scripts need Knip registration" (2026-04-25); one root cause, HTML-loaded scripts are invisible to the module graph.

**Prevention:** When adding a `src/dashboard/*.ts` classic script, update `src/dashboard/index.html`, add the built asset smoke, and register the source file in `knip.json` in the same change. Run the repository Knip command before relying on preflight; dashboard typecheck and asset tests cannot see reachability. After adding optional decoder branches, run `npx eslint src/cli src/dashboard` rather than treating `npm run typecheck` as enough. Evidence anchors: `knip.json` (search: `dashboard-custom-prompts.ts`), `src/cli/server/decoders.ts` (search: `decodeOptionalStringField`).

**What happened:** Splitting `src/dashboard/app.ts` into further classic browser scripts passed dashboard typecheck and server asset tests, but Knip flagged the new script-tag files as unused because `src/dashboard/index.html` loads them rather than TypeScript importing them.

**Root cause:** The dashboard frontend intentionally uses classic scripts (`x-data="app()"`) and shared browser globals, so Knip follows module imports and never sees HTML script-tag reachability; `knip.json` is the only place that records the intent.

**Recurrence 2026-04-25:** The change added `src/dashboard/dashboard-custom-prompts.ts` and loaded it from the HTML shell; focused tests and typecheck passed, but the installer round-trip preflight reported the file unused, and the same run caught an ESLint complexity error in `src/cli/server/decoders.ts` after the terminal-create payload grew another optional field.

**Recurrence 2026-10-01:** The change removed tests for an unreachable quality-template copy. That also removed the last statically recognized test reference to `dashboard-setup-quality.ts`; the HTML shell and classic-script callers still load and use the live helper. Full preflight then reported the file unused. Register existing HTML-loaded scripts when pruning their last module-graph reference, not only when creating them. Evidence: `src/dashboard/index.html` (search: `dashboard-setup-quality.js`), `src/dashboard/dashboard-app-prompts-audit-fragments.ts` (search: `dashboardQualityModes`), and `knip.json` (search: `dashboard-setup-quality.ts`).

**Recurrence 2026-12-19:** I registered the Instruction Evaluator in the shell and manifest. The browser loaded it and the registration tests passed, but the preflight Knip command reported one unused file. Include `knip.json` in the scope when planning a new browser script. The script tag in `src/dashboard/index.html` (search: `dashboard-app-instruction-evaluator.js`) and the entry in `knip.json` (search: `dashboard-app-instruction-evaluator.ts`) cover different checks.

---

## Lesson: Dashboard asset tests can read stale dist copies

**Status:** active | **Created:** 2026-04-25
**Severity:** INTEGRATION
**Decision changed:** Keep generated-asset checks in the after-build suite; source contracts must run without `dist`. Clean the build when an asset is renamed or removed.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-12-17
**Merged:** 2026-09-05 - absorbed "Dashboard asset renames need a clean dist build" (2026-05-31) from `.goat-flow/learning-loop/lessons/refactor-fallout.md`; both are the built copy disagreeing with source.

**Prevention:** The preset equality check belongs in `test/integration/dashboard-preset-build.test.ts`, which the slow suite runs after building. Keep source-only skill contracts in the fast suite. After changing dashboard static assets copied by `build:dashboard`, run `npm run build:dashboard` before dashboard-server asset smoke tests and before the first expanded suite, not after a favourable focused run. When the change renames or deletes a generated asset, run the full `npm run build` or clean `dist` first, because `build:dashboard` compiles and copies without removing `dist/dashboard`; then grep `dist` for the old filenames. Evidence anchors: `package.json` (search: `rmSync('dist', { recursive: true, force: true })`), `package.json` (search: `tsconfig.dashboard.json && node scripts/build-dashboard-assets.mjs`).

**What happened:** The change added metadata to `src/dashboard/preset-prompts.json` and the JSON and unit checks passed, but the focused `dashboard assets` integration test failed because `/assets/preset-prompts.json` served the existing `dist/dashboard/preset-prompts.json` copy without the new metadata.

**Root cause:** The dashboard server prefers the built copy when it exists, and source edits plus `npm run typecheck` never refresh it, so a local `dist/` makes source-run tests verify stale data.

**Recurrence 2026-05-31:** Renaming dashboard app fragment files, `npm run build:dashboard` compiled the new descriptive `dashboard-app-*.js` files but left the old generated numbered assets in `dist/dashboard`, because only the full build cleans `dist` first.
**Recurrence 2026-08-14:** The change changed the four QA-facing records in the preset catalog; focused preset and doctrine tests passed, but a later full-suite run failed the source/dist parity contract because the built copy still held the earlier catalog. `test/integration/dashboard-preset-build.test.ts` (search: `dashboard preset source/dist parity`).
**Recurrence 2026-08-29:** The change changed the Coverage Audit preset and its focused unit contract, and the first full `npm test` failed the same parity contract until `npm run build:dashboard` ran before repeating it. `src/dashboard/preset-prompts.json` (search: `blocking-gate contract`).

**Recurrence 2026-09-08:** Resuming the release plan, the focused skill-contract run passed 111 of 112 tests but failed the dashboard preset parity assertion. The built catalog lacked the source security prompt's execution-withheld wording. Refreshing only the existing JSON copy followed the build script's direct-copy mapping; the source catalog needed no edit. The parity assertion now lives in the after-build integration suite so guidance-only fast tests no longer depend on generated assets. Evidence: `test/integration/dashboard-preset-build.test.ts` (search: `dashboard preset source/dist parity`); `scripts/build-dashboard-assets.mjs` (search: `preset-prompts.json`).
**Recurrence 2026-12-17:** Without `dist/dashboard/index.html`, all three cases in `test/integration/hook-interface-outcomes.test.ts`
were cancelled with zero failed assertions. The suite imports `dashboard-server.helpers.js`, which starts the dashboard during setup.

Check for that import even in tests named after another feature. Put suites that need the built dashboard in the slow group in
`scripts/run-tests.mjs` (search: `isSlowTest`) and exclude them from the default mutation sandbox in
`scripts/mutation-test.sh` (search: `UNSAFE_TEST_PATHS`).

---

## Lesson: Built dashboard browser smoke needs a restarted server after template edits

**Status:** active | **Created:** 2026-05-15

**Prevention:** After changing dashboard HTML or view templates, run `npm run build:dashboard`, restart the built dashboard server, then repeat the browser-use smoke against the new URL. Evidence anchors: `src/cli/server/dashboard.ts` (search: `let cachedTemplate`), `src/cli/server/dashboard.ts` (search: `assembleDashboardHtml(shellPath)`), `src/dashboard/views/plans.html` (search: `gf-set-active-task-plan`).

**What happened:** While adding the Plans active-plan toggle, the browser smoke kept showing the old direct Alpine handlers after `npm run build:dashboard`. Clicking the flag wrote `.goat-flow/plans/.active`, but the visible marker stayed stale until a manual refresh; after restarting `node dist/cli/cli.js dashboard .`, the new dispatched handlers appeared and the marker flipped from `1.7.0` to `_archived` and back.

**Root cause:** `serveDashboard()` caches the assembled HTML at startup when dev mode is off, so rebuilding the view file on disk does not change what a running built server serves.

---

## Lesson: Dashboard audit-route fixes need route-scoped verification, not the full server suite

**Status:** active | **Created:** 2026-04-29

**Prevention:** For dashboard audit-path fixes, verify the exact `/api/audit` contract first: run the `/api/audit`-only test slice and a direct localhost fetch against `serveDashboard()`. Use the broader dashboard suite only as a follow-up when the slower routes are relevant. Evidence anchors: `test/integration/dashboard-audit-api.test.ts` (search: `describe("dashboard /api/audit"`), `test/integration/quality-constraint-isolation.test.ts` (search: `dashboard home audit refresh`), `src/cli/server/dashboard-audit-routes.ts` (search: `denyMechanismEvidenceLevel`).

**What happened:** Fixing the Home page's multi-minute `Auditing...` stall, the first verification used the entire dashboard-server suite as the gate; that suite includes endpoints deliberately slower than the Home summary path, so the run timed out before producing a pass or fail signal for the changed route.

**Root cause:** The verification scope was wider than the code change, which diluted the signal and made a timeout look like uncertainty in the changed path.

---

## Lesson: Do not edit playbooks or templates while tests read the checkout

**Created:** 2026-12-13
**Decision changed:** Finish editing both copies of a playbook before starting preflight or any test that reads this checkout twice.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Make no edit until the run ends. If a test fails, first check whether you or another session changed a file while it ran: `find . -newerct '<YYYY-MM-DDTHH:MM:SS>' -type f` also shows replaced files. If so, repeat the test with the files unchanged before investigating the code. For a dashboard comparison, check which path the test passes to `/api/audit` and keep that project's inputs stable until both requests finish.

**What happened:** I edited the hook testing playbook during `test/integration/dashboard-audit-api.test.ts` (search for `with quality=true uses dashboard-summary facts`). The baseline reported `fail` and the profiled request reported `pass`. Both requests selected the checkout explicitly, even though the server launched in a temporary project.

**Evidence:** Replaying `checkDrift` in `src/cli/audit/check-drift.ts` with the prior installed text and the edited source reported a mismatch only for `.goat-flow/skill-docs/playbooks/hook-policy-testing.md`. With matching copies the same check found no drift.

**Recurrence (2026-12-24):** I edited the playbook index 43 seconds into a preflight run. `test/integration/upgrade-review.test.ts` (search: `keeps hand-formatted provider settings byte-identical`) failed with `Files changed during admission`, because `src/cli/upgrade-review.ts` (search: `underUpgradeClaims`) reviews the shipped templates twice and compares the results. The test passed alone and in the next full run. Later that day another session replaced `workflow/manifest.json` during `npm run test:slow`, and ten tests in `test/integration/setup-install-upgrade.test.ts` failed the same way. All 27 passed alone.

---

## Lesson: Shell-backed performance probes must use the real shell environment

**Status:** active | **Created:** 2026-04-29
**Incident count:** 2 | **Latest occurrence:** 2026-12-24

**Prevention:** For shell-backed audit or hook performance work, capture timings in an environment that can actually run the shell command before updating docs or naming the bottleneck. Prefer a built `dist` dashboard probe plus a focused integration test, and compare fresh against cached requests explicitly when a new cache is involved. Keep the user's normal temporary folder and caches as well, and compare one result with recorded real use before you report it. Evidence anchors: `src/cli/server/dashboard-audit-routes.ts` (search: `const fresh = url.searchParams.get("fresh") === "true";`), `src/cli/server/dashboard-quality-routes.ts` (search: `function readQualityAuditCache`), `src/cli/audit/check-agent-deny-mechanism.ts` (search: `checkHookSelfTest`).

**What happened:** Optimizing `/api/quality`, localhost timing probes inside the sandbox made the route look subsecond, about 379 ms with `runAudit` near 160 ms, and led to a bad footgun draft. A later probe against the built dashboard outside the sandbox measured fresh `?fresh=true` requests at about 30,573 ms and 30,182 ms, with only the cached repeat near 5 ms.

**Root cause:** A sandbox timing probe was treated as representative for a route that shells out to `bash` through the deny-hook self-test; the sandbox path can understate real latency or skip the expensive branch entirely.

**Recurrence 2026-12-24:** I timed the Gruff hook with `TMPDIR` set to a scratch folder and reported 823 ms per edit. With the normal temporary folder it took 996 ms, because part of the shared `tsx` cache there was damaged. Claude Code's own records for the same week had a median of 1,037 ms, and comparing with them first would have shown the gap. The trap itself is in `.goat-flow/learning-loop/footguns/hook-performance.md` (search: `One short gruff-ts command can slow every edit`).

---

## Lesson: Dashboard endpoint benchmarks need HTTP client warmup

**Status:** active | **Created:** 2026-04-29

**Prevention:** Declare server cache state (`fresh` or `cached`) and client state (`cold` or `warmed`) separately before sampling, and never combine them into one series. Warm the client with a cheap request such as `/api/health`, then measure fresh and cached series independently. If client-visible time and server-side profile spans differ by orders of magnitude, find the unprofiled client or setup overhead before recording the timing. This incident establishes the warmup and cache-state controls, not a reusable latency threshold; the shared evidence matrix owns iteration count, median, spread, and correctness. Evidence anchor: `scripts/profile-dashboard-audit.mjs` (search: `await fetch(\`${baseUrl}/api/health\`)`).

**What happened:** The first cached `/api/audit?quality=true` benchmark in `scripts/profile-dashboard-audit.mjs` reported about `1375ms` while server-side profile spans totalled about `17ms`; the route was cached and fast, and the first Node `fetch()` carried client and session warmup.

**Root cause:** The benchmark process's first HTTP request was treated as representative endpoint time, mixing one-time client setup with the route being measured.


---

## Lesson: Wait for the popup target URL before asserting navigation

**Status:** active | **Created:** 2026-11-14
**Severity:** INTEGRATION
**Decision changed:** Wait for the expected popup URL before judging whether a dashboard link opened the right page.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** After `expect_popup`, use `popup.wait_for_url(expected_url, wait_until="domcontentloaded")` before asserting its URL, title or content. A load-state wait alone can complete for the initial document.

**What happened:** The first browser check inspected an empty popup URL after `wait_for_load_state("domcontentloaded")` and failed. A diagnostic captured the empty URL before an explicit navigation wait and the correct issue URL afterward. Waiting for that URL made all four page/theme cases pass without a product-code change.

**Evidence:** `src/dashboard/views/prompts.html` and `src/dashboard/views/workspace.html` (search: `tell us how you use it`) contain the exercised new-tab links. The [Playwright Page API](https://playwright.dev/python/docs/api/class-page#page-wait-for-url) defines the URL wait; its load-state contract permits an immediate return when the current document already reached that state.

---

## Lesson: Check the browser state before repeating a dashboard interaction

**Status:** active | **Created:** 2026-12-19
**Decision changed:** Read the control’s current state, then wait for the specific result of the action before checking it.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** Check whether a disclosure is already open before toggling it. After a denied copy, wait for focus and the full selection range. When checking for terminal actions, distinguish session creation and WebSocket connections from static script loads and session reads.

**What happened:** In the second theme, I clicked an already expanded file in the scoring guide and waited for evidence I had just hidden. I also checked the selection as soon as the copy warning appeared. The cursor was still at the end of the 58-character draft. On the next Alpine update the editor had focus and all 58 characters were selected. A broad request filter also counted terminal assets and session reads as launches. Checking the control state, selection and actual request methods resolved the failures without changing the page.

**Evidence:** `src/dashboard/views/instruction-evaluator.html` (search: `instructionGuide`), `src/dashboard/dashboard-app-instruction-evaluator.ts` (search: `instructionEditor.select()`) and `src/dashboard/dashboard-terminal-runtime.ts` (search: `/api/terminal/create`).
