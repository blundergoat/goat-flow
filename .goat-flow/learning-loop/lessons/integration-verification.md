---
category: integration-verification
last_reviewed: 2026-12-24
---

**Scope:** Proof that separately-correct components still cooperate - manifest against installer, built against source-run server paths, helper ownership across splits, and API contracts beyond the happy path.

## Lesson: Manifest canonical vs stale_names misclassification silently broke skill installs

**Status:** active | **Created:** 2026-04-16

**Prevention:** Give agreement tests a ground-truth leg. For skill counts, validate manifest/constants against actual skill directories or installer inputs, not only against each other. Evidence anchors: `src/cli/installer/apply.ts` (search: `for (const skill of manifest.skills.canonical)`), `workflow/manifest.json` (search: `canonical`), `src/cli/constants.ts` (search: `getSkillNames`).

**What happened:** `workflow/manifest.json` and `src/cli/constants.ts` both listed only `"goat"` as canonical even though the installer and repo shipped seven skills. Audit, dashboard, and setup therefore reported "1/1 installed" while six functional skills were missing from a consumer install.

**Root cause:** A contract test proved two sources agreed, but both sources were wrong in the same direction; neither was checked against ground truth on disk or the installer list.

---

## Lesson: Redundant context files survive architecture changes because nobody measures token cost

**Status:** active | **Created:** 2026-04-16

**Prevention:** When reviewing shared-context files (anything loaded on every turn or every skill invocation), compare section-by-section against other loaded files. If >80% duplicates existing loaded content, merge the unique lines and delete the file. When an architecture change adds a new shared surface (like skill-preamble.md), run a cleanup pass over the older surfaces it subsumes.

**What happened:** RULES.md (432 words, 6 sections) loaded on every `/goat` dispatch was almost entirely duplicated from CLAUDE.md and skill-preamble.md. A coding agent critique flagged it: "432 words of token budget consumed for ~30 words of unique signal." The file had existed since the mono-skill dispatcher model. When the architecture split into 7 skills with a shared preamble, the preamble absorbed the same rules but nobody deleted RULES.md. Then an audit check was added requiring it, an install script clause was added to copy it, and a template was created for it - each reinforcing the file's perceived necessity.

**Root cause:** No step in the setup or review process measures whether a shared-context file provides net-new information. Files that are "loaded on every invocation" are never challenged on token cost. Once a file exists and is wired into audit checks, it becomes self-justifying: the audit requires it, so it must be needed.

**Fix:** Deleted RULES.md. Moved 2 unique lines to skill-preamble.md. Removed audit check and install script special-case.

---

## Lesson: Dashboard API reviews need invalid-path assertions, not just happy-path shape checks

**Status:** active | **Created:** 2026-04-16

**Prevention:**
1. For every dashboard route that accepts a filesystem path, add at least one invalid-path test alongside the happy path.
2. Treat `fetch().json()` shape assertions as necessary but insufficient - contract tests also need status-code assertions for malformed or nonexistent inputs.
3. When a route wraps shared project helpers, validate the path at the HTTP boundary instead of assuming downstream code will reject it consistently.

**What happened:** The new dashboard HTTP integration suite initially focused on successful responses and basic endpoint reachability. When an explicit negative-path test for `GET /api/audit?path=/does/not/exist` was added, the route returned `200` with an audit-shaped payload instead of a JSON error. The same risk applied to setup, critique, and stack-detection routes because they accepted a `path` string but did not first verify that it existed and was a directory.

**Root cause:** The dashboard server delegated path handling to downstream helpers and implicitly trusted them to reject bad inputs. That made the contract look healthy in happy-path tests while a false-success path remained live. The original tests asserted status enums and endpoint availability, but not that invalid inputs failed loudly.

**Fix:** Routes now check a requested path before using it. Most call `validatedPath` in `src/cli/server/dashboard-route-context.ts` (search: `validatedPath(raw, purpose)`), which wraps `validateLocalPath` in `src/cli/server/local-paths.ts` (search: `export function validateLocalPath`), and a rejected path returns 400. `validateProjectPath` in the same file covers terminal launches only. `test/integration/dashboard-audit-api.test.ts` (search: `returns 400 with JSON for a nonexistent project path`) covers the audit route. The browse route uses the same guard, but on 2026-12-24 no test sent it a missing path.

---

## Lesson: New dashboard assets must work in both built and source-run server paths

**Status:** active | **Created:** 2026-04-20

**Prevention:**
1. After introducing a new dashboard static asset, verify both the build script path and the source-run server/test path.
2. Treat `npm run typecheck` as schema coverage only; any new file-loading path still needs a runtime test.
3. When the dashboard server reads shipped assets during startup, prefer a controlled fallback instead of assuming `dist/` is always populated in local verification flows.

**What happened:** Moving the dashboard preset catalog into `src/dashboard/preset-prompts.json` compiled cleanly and updated the production build copy step, but the first focused verification run failed every dashboard-server integration test. `serveDashboard()` immediately tried to read `dist/dashboard/preset-prompts.json`, and the source-run test harness starts the server from `src/cli/server/dashboard.ts` without guaranteeing that newly added static files already exist under `dist/`.

**Root cause:** I verified the TypeScript surface but missed the dashboard server's dual runtime shape. The server can be exercised from built artifacts and from source-driven test runs. The new JSON asset was only wired for the built path, so verification exposed a runtime assumption that typecheck could not see.

**Fix:** The build copies the catalog in `scripts/build-dashboard-assets.mjs` (search: `preset-prompts.json`). The server prefers `dist/dashboard/preset-prompts.json` and falls back to `src/dashboard/preset-prompts.json` (`src/cli/server/dashboard-assets.ts`, search: `DASHBOARD_PRESET_CATALOG_PATHS`). Only the preset catalog has this fallback. The page shell and every other asset come from `dist/dashboard/`, so a source-run server needs a build before it can serve them. Re-run the focused dashboard and manifest tests after changing either path.

---

## Lesson: Shared runtime helpers must be re-owned explicitly during server splits

**Status:** active | **Created:** 2026-04-20

**Prevention:**
1. When splitting server concerns that previously shared one lazy resource (`getWSS`, caches, singleton managers), make ownership explicit for every remaining caller before declaring the extraction done.
2. For Node HTTP upgrade handlers, verify the callback parameter types against the real server API during the extraction instead of copying a narrower type from a local helper.

**What happened:** Extracting the dashboard terminal concern into `src/cli/server/dashboard-terminal.ts` compiled most of the new code, but the first verification run still failed `npm run typecheck`. `src/cli/server/dashboard.ts` still called the old shared `getWSS()` for dev-mode live reload even though terminal WebSocket ownership had moved into the new module, and the new terminal upgrade helper left one stale `Socket` type annotation even though Node's HTTP upgrade callback supplies a `Duplex`.

**Root cause:** The refactor moved the obvious terminal route bodies first but left one cross-cutting shared helper assumption behind. The old shape had one lazily created WebSocket server serving both live reload and terminal attach flows, so splitting one concern requires explicitly deciding who owns the remaining live-reload server and updating the upgrade-socket types at the same time.

**Fix:** Give live reload its own local `getLiveReloadWSS()` in `dashboard.ts`, keep the terminal module responsible only for terminal upgrades, and align the helper signature with the actual HTTP upgrade socket type (`Duplex`). Re-run `npm run typecheck` before trusting the focused dashboard integration suite.

---

## Lesson: Repeated doc claims need grep verification after the first patch

**Status:** active | **Created:** 2026-04-21
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-08-03

**Prevention:**
1. For duplicated release-note bullets or summary sections, assume the same claim may appear more than once and verify with `rg`, not by eyeballing one section.
2. Anchor patches for repeated field names with the owning heading, then read the exact changed hunk or `git diff` once before closeout to catch accidental edits to a sibling entry.

**What happened:** A small doc-only fix changed one `Sessions rail (cap=7)` claim to `cap=10`, but the first patch missed a second occurrence later in the same release note and briefly introduced a copy-edit typo in `CHANGELOG.md` while applying the correction.
**Root cause:** I treated the first matching line as the whole problem instead of verifying all repeated claims for that concept across the touched docs before closing the edit.
**Fix:** After a doc truthfulness fix, run a focused `rg` for both the old phrase and the corrected concept across every touched doc before claiming the update is complete.

**Recurrence 2026-08-03:** A patch intended for the `Pre-release prompts can resolve an older global CLI` metadata matched the first generic `Incident count` block in `quality.md` and briefly changed an unrelated footgun. Reading the exact diff caught it before validation; the corrected patch included the target heading as context.

---

## Lesson: Check an action upgrade against the repositories that call it

**Status:** active | **Created:** 2026-12-24
**Decision changed:** When upgrading a dependency inside `.github/actions/`, test its changed defaults against a calling project, not only this repository.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** An action in `.github/actions/` runs in the calling project's checkout. For each breaking change in the new version, ask what it reads from that checkout. Then run the new version against a project that triggers the change. If a changed default does not suit callers, set the input explicitly. Evidence anchor: `.github/actions/goat-flow-audit/action.yml` (search: `package-manager-cache: false`).

**What happened:** An upgrade moved `goat-flow-audit` from `setup-node` v4.4.0 to v7.2.0. The plan noted that newer versions turn on caching when `package.json` names npm, then dismissed it because this repository's file does not. The step reads the caller's file instead. Against a project with `"packageManager": "npm@11.0.0"` and no lockfile, v4.4.0 exited 0 and v7.2.0 exited 1 with `Dependencies lock file is not found`. Adding `package-manager-cache: false` made v7.2.0 exit 0. A review caught this before the change was committed.

**Root cause:** The release notes were checked against the repository that stores the action, not the repositories that run it. No CI job here runs `goat-flow-audit`, so a passing pull request could not have shown the failure.

---

## Lesson: Line budgets follow the owning checker's count, not `wc -l`

**Status:** active | **Created:** 2026-04-25
**Severity:** INTEGRATION

**Incident count:** 2 | **Latest occurrence:** 2026-08-14

**Prevention:**
1. When touching `.github/copilot-instructions.md`, keep `wc -l` below the configured target or run the instruction-line-count gate in `bash scripts/preflight-checks.sh` before broader verification.
2. For any line-budget or accepted-debt update, run the owning checker and copy its emitted metric; do not translate a `wc -l` result into contract metadata.
3. Read the exact enforcement path before deciding how many lines need to be trimmed or baselined. Evidence anchors: `scripts/preflight-checks.sh` (search: `line_target`), `src/cli/facts/agent/instruction.ts` (search: `content.endsWith`) and `scripts/gruff-warning-ratchet-checks.mjs` (search: `metadata regression`). On 2026-12-24 preflight and the harness audit both ignored the final newline, so their instruction-file counts matched `wc -l`.

**What happened:** A v1.3.0 version-bump pass added one Essential Commands line to `.github/copilot-instructions.md`. `wc -l` reported 120 lines, but `npm test` still failed the Copilot contract because the test then counted `readFileSync(...).split(/\r?\n/)`, so a trailing newline made a 120-line file count as 121 entries. That test counter no longer exists.

**Recurrence 2026-08-14 (Gruff baseline):** The same mistake recurred during the v1.16.0 naming-and-placement verification: I refreshed the since-removed gruff warning baseline from a `wc -l` result of 752, while Gruff's emitted metadata counted 753 lines and rejected the baseline.

**Root cause:** I treated `wc -l` as the repository's universal line metric instead of reading the enforcing contract or analyzer output. The consumer of the count owns the enforced value; a terminal newline can make that value differ from `wc -l`.

---

## Lesson: Runtime hook messages must stay paired with agent-config templates

**Status:** active | **Created:** 2026-04-27

**Prevention:** Change launcher text at its source, `src/cli/server/agent-hook-command.ts` (search: `managed launcher could not start`), then run `npm run generate:managed-hook-contract`. In the same patch, update the matching template in `workflow/hooks/agent-config/` and the installed config such as `.github/hooks/hooks.json`, before the first preflight run. Evidence anchor: `scripts/preflight-checks.sh` (search: `Agent Config Parity`), which fails when an installed config lacks a setting from its template.

**What happened:** Updated `.github/hooks/hooks.json` to improve the PowerShell fallback message, then the first `bash scripts/preflight-checks.sh` run failed `Agent Config Parity` because `workflow/hooks/agent-config/copilot-hooks.json` still contained the old string.

**Root cause:** Treated the installed Copilot hook config as the only file needing the UX copy change. The workflow template is the parity source for installed agent configs, so any installed hook-message change needs the template change in the same patch.

---

## Lesson: Fixture-helper comments must disclose their local state mutation

**Status:** active | **Created:** 2026-08-15

**Prevention:** For every fixture helper that writes, removes, or replaces local state, name the exact state class and containment boundary in the doc contract. A scenario-oriented name does not replace side-effect documentation. Evidence anchors: `test/integration/setup-install-preview.test.ts` (search: `downgradeManagedStateToSevenCodexSkills`) and `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `Write comments for caller-visible contract`).

**What happened:** The first comment on `downgradeCodexBaselineToSevenSkills` explained that the helper reproduced a seven-skill upgrade, but omitted that it reads and replaces the disposable consumer's install-state file. The post-edit Gruff hook emitted `docs.missing-side-effect-doc` before the RED suite ran.

**Root cause:** I documented the fixture's scenario instead of the caller-visible filesystem effect. The helper name explained the test setup but not which local state it mutates.

**Fix:** Expanded the original doc block to state that the helper reads and rewrites only the fixture's Codex baseline and why the next installer run needs that loaded state. Its v2 successor, `downgradeManagedStateToSevenCodexSkills`, preserves the contract by naming the contained `managed.json` rewrite and the next preview's invariant.

---

## Lesson: A slimmed copy of an install must keep every managed file, or the preview blames the target

**Status:** active | **Created:** 2026-09-19
**Decision changed:** Before trusting an install preview run against a reduced copy of a project, list the managed paths the copy left out and either copy them or discount exactly those rows.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** `install --dry-run` compares every manifest-owned path, including the README and `.gitignore` anchors inside folders that look like disposable local state. A copy that excludes those folders turns each anchor into a `missing` row with a `protect` action, and the verdict reads `blocked` for a reason the real project does not have. Exclude only contents, never the managed anchors: keep `logs/*/README.md`, `plans/README.md`, `plans/.gitignore`, `scratchpad/README.md` and `scratchpad/.gitignore`. Then check that a project known to be clean previews as unblocked before reading any other row. Evidence anchor: `docs/cli.md` (search: `Exact-copy`).

**What happened:** A disposable replica of a multi-project workspace left out `logs`, `plans` and `scratchpad` to stay small. Every project's upgrade preview came back `blocked`, and the first summary mixed real local edits with rows the copy had caused. Two rebuilds were needed, first restoring the log READMEs and then the plans and scratchpad anchors, before two clean projects previewed as upgradable and the real conflicts stood alone.

**Root cause:** The exclusion list was chosen by size and by what looked like throwaway state, without reading which paths the installer owns inside those folders.

---

## Lesson: Moving a child process from spawnSync to execFile changes what counts against maxBuffer

**Status:** active | **Created:** 2026-10-03
**Decision changed:** When replacing `spawnSync` or `spawn` with `execFile`, carry over every ignored stream; `execFile` has no `stdio` option and stops the child when stderr alone passes `maxBuffer`.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Before swapping a child-process API, list the old call's `stdio`, `maxBuffer`, timeout and stdin settings and keep each one. To read only stdout, use `spawn` with stderr ignored and cap stdout in code, then test with more output on the ignored stream than the buffer allows. Evidence anchors: `src/cli/server/terminal-spawn.ts` (search: `function firstVersionLine`) and `test/smoke/dashboard-endpoints.test.ts` (search: `5,000 bytes of them must not cost the probe`).

**What happened:** PR #67 review asked for the dashboard's runner version probe to leave the server's synchronous launch path and to reach Windows `.cmd` shims through PowerShell. The fix replaced `spawnSync(..., { maxBuffer: 4096, stdio: ["ignore", "pipe", "ignore"] })` with `execFile(..., { maxBuffer: 4096 })`. A Windows shim that wrote 5,000 bytes to stderr then recorded `null` instead of its version, and two independent reviews flagged the same cause.

**Root cause:** I checked the new call's arguments and timeout but not the stream handling the old `stdio` option had provided.
