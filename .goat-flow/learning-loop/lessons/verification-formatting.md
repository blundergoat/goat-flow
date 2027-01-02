---
category: verification-formatting
last_reviewed: 2027-01-02
---

**Scope:** Formatter, lint, and Knip debt that only surfaces at repo-wide scope - style flags, and copied or untracked files that inherit debt. The static gates a touched TypeScript file must pass before a verification claim are [verification-touched-gates.md](verification-touched-gates.md); adding or tuning a preflight gate is [verification-preflight.md](verification-preflight.md).

## Lesson: Validate review receipt names and scope labels before saving

**Status:** active | **Created:** 2026-10-21
**Severity:** INTEGRATION
**Decision changed:** Use the review validator's exact receipt names, scope labels and canonical JSON before persisting a report.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Incident count:** 5 | **Latest occurrence:** 2027-01-01

**Prevention:** Run draft validation before writing review receipts. An explicit path selection uses `uncommitted=n/a`; its receipt names require the literal `goat-review-bundle.` and `goat-review-refutations.` prefixes. Infer neither rule from the files' working-tree status or a similar-looking example name. Reuse the producer's canonical JSON or `canonicalReviewJson` for integrity fields; ordinary JSON serialization does not preserve the required ordering, spacing and Markdown escapes. Choose pipe-free anchors for refutation records because pipes delimit their fields.

**What happened:** A handoff review's first draft used hyphenated receipt prefixes and `uncommitted=yes` for an explicit-path authority. Draft validation rejected four format/authority checks before any report was saved. Correcting the names and scope label produced a validated report.

**Evidence:** `src/cli/review-validate-common.ts` (search: `REFUTATION_LEDGER_PATH`, `REVIEW_BUNDLE_PATH`) and `src/cli/review-validate-authority.ts` (search: `reviewScopeLabels`).

**Recurrence 2026-11-14:** A review draft used ordinary JSON serialization for integrity fields. Draft validation rejected seven format/authority checks before persistence. Canonical field serialization made draft and final validation pass without changing source files. Evidence: `src/cli/review-validate-common.ts` (search: `canonicalReviewJson`, `authority evidence must use canonical JSON from review snapshot`).

**Recurrence 2026-11-14:** The full uncommitted review used an anchor containing a logical-OR operator. Ledger validation treated its pipes as field separators and rejected the record before persistence. Use another literal anchor from the same guard. Evidence: `src/cli/review-validate-common.ts` (search: `REFUTATION_LEDGER_RECORD`).

**Recurrence 2026-11-15:** A fast-shard review chose generic bundle and ledger filenames. Draft validation rejected three receipt-format checks before persistence. Using the required prefixes made draft and final validation pass; the CI patch stayed unchanged. Evidence: `src/cli/review-validate-common.ts` (search: `REFUTATION_LEDGER_PATH`, `REVIEW_BUNDLE_PATH`).

**Recurrence 2027-01-01:** A draft used the JSON source kind as the scope label and counted clusters for an explicit path list. Use `reviewScopeLabels` in `src/cli/review-validate-authority.ts` and count changed lines as required by `src/cli/review-validate-integrity.ts` (search: `diff or path review Size must use changed lines`). The installed and source CLIs both reported 1.22.0, but only the source CLI recognised the explained gate skip in `src/cli/review-validate.ts` (search: `EXPLAINED_GATE_SKIP`). Recapturing the same file bytes and validating with the source CLI passed both checks.

---

## Lesson: Formatter verification must preserve repo style flags

**Status:** active | **Created:** 2026-04-03

**Prevention:** Format through the repository scripts (`package.json`, search: `"format:check"`). Point a direct Prettier call only at formatter-owned files, and check files such as `.gitignore` with byte parity or `git diff --check`. Read `git diff --stat` after any formatter write before trusting it.

**What happened:** Two formatter runs rewrote more than intended: rubric files lost the repo quote style, then a narrow landing-page edit reformatted most of a hand-authored HTML file. On 2026-07-19 a scoped check included `.gitignore`, which Prettier rejected because that file has no inferred parser.

**Root cause:** Formatting was treated as neutral cleanup instead of a file-type and blast-radius contract.

---

## Lesson: Repo-wide gates inherit checkout debt outside the change set

**Status:** active | **Created:** 2026-04-18
**Severity:** INTEGRATION
**Decision changed:** Call a repo-wide failure baseline debt only after the same check fails on the baseline or you have traced its cause. Repair the real checkout rather than a temp clone.
**Trigger phase:** VERIFY
**Incident count:** 6 | **Latest occurrence:** 2026-09-21
**Merged:** 2026-09-05 - renamed from "Repo-wide preflight can be blocked by unrelated formatter drift"; absorbed "Temp-repo preflight harnesses inherit formatting debt from copied test files" (2026-04-19) and "New server helper files still count as repo-wide formatting debt" (2026-04-20); one root cause.

**Prevention:** If preflight fails on formatting, compare the failing files with the list of files this task wrote. A file outside that list can still fail because of this task, for example through a changed setting, formatter version or generated input. Before calling the failure baseline debt, confirm that the same check fails on the baseline, or trace the cause through the inputs and settings that check reads. Then report it in a separate "repo-wide checks still blocked" section. A required check that fails stays a visible failure either way. A failing file this task wrote is a task gate: format it in the real checkout, rerun the exact failing check, then the focused test. Never format only a temp copy; repair the checkout it came from. The installer round-trip fixture stopped running preflight in its copy on 2026-10-14, so a formatting failure now shows in preflight and CI's `checks` job, not there. The recurrences below predate that unless they say otherwise. Evidence anchor: `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `not inside this copy`).

**What happened:** Preflight failed on four unformatted files outside the change set after the dedicated setup validator was deleted, although shellcheck, typecheck, targeted tests, and the removed-path grep had all passed for the change itself. `scripts/prettier-check.sh` named `src/cli/classify-state.ts`, `src/dashboard/app.ts`, `test/integration/preamble-sync.test.ts`, and the since-split quality-command unit test.

**Root cause:** Preflight scans the whole checkout, not the diff, so a clean change set still inherits committed or working-tree debt. Any temp clone that runs the same gates replays the failure, as the round-trip fixture did until 2026-10-14.

**Recurrence 2026-04-19:** The round-trip test cloned the repo, patched the copy, and failed because the cloned `test/integration/audit-drift.test.ts` was unformatted in the source checkout; the formatter gate checks every `test/**/*.ts` in the clone, not only the patched files.
**Recurrence 2026-04-20:** Extracting setup-detection helpers left `src/cli/server/dashboard.ts`, `src/cli/server/setup-detect.ts`, and `src/cli/server/dashboard-assets.ts` unformatted; preflight and the fixture failed together.

**Recurrence (date not recorded, next server split):** The next server split (`src/cli/server/dashboard-routes.ts` plus the rewritten `dashboard.ts`) repeated it.
**Recurrence 2026-04-21:** A v1.2.2 version bump failed `npm test` only because the fixture's embedded preflight found committed drift in `src/dashboard/index.html`, outside the edit set; `npm run format:check` reproduced the single-file failure.
**Recurrence 2026-09-21:** PR61 CI failed both `checks` and slow-test shard `2/5` on the same ESLint error: `src/cli/audit/check-agent-deny-mechanism.ts` (search: `checkHookFileSyntax`) had complexity 12 against a maximum of 10. The earlier review identified the lint debt but left the PR gate blocked. When the user authorizes CI repair, fix the source checkout, then rerun both the direct lint command and the full preflight, whose ESLint row is what `checks` reports: `scripts/preflight-checks.sh` (search: `lint_output=$(npx eslint`); a focused test result cannot close that known failure. Since 2026-10-14 the round-trip test no longer embeds preflight, so this failure no longer appears in a slow shard.

---

## Lesson: Untracked source-shadow files can poison lint, formatter, and drift gates together

**Status:** active | **Created:** 2026-04-20

**Prevention:** If preflight fails with mixed ESLint, Prettier, and drift-fixture errors after a small change, run `git status` and `git ls-files` for untracked `src/**/*.js` siblings of tracked `src/**/*.ts` files before editing task code again. Delete the shadow file, then rerun the exact failing gates.

**What happened:** A one-line Prompts view colour tweak failed preflight and the installer round-trip fixture on ESLint, Prettier, and drift at once. The cause was an untracked JavaScript shadow of `src/cli/types.ts`: ESLint parsed it against the TypeScript project config, Prettier matched it under `src/**/*.{ts,js,html}`, and the fixture cloned the same bad state.

**Root cause:** The repo gates scan the filesystem, not tracked TypeScript, so an accidental sibling output far from the visible diff contaminates lint, format, and drift verification together.

---

## Lesson: A zero-exit lint command can analyze no files

**Status:** active | **Created:** 2026-09-03
**Decision changed:** Treat lint as evidence only when output proves the selected files were analyzed; an ignored-file warning is not a pass even when exit status is zero.
**Trigger phase:** VERIFY
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-10-17

**Prevention:** Read every per-file diagnostic before appending pass text, and check the lint scope before choosing a command. If the configured parser excludes the target, record lint as not applicable; do not force the file through an incompatible parser project with `--no-ignore`.

**Recurrence 2026-10-17 (test selection):** A Node 22 test command named two existing suites and two stale paths, exited 0 and ran only the existing suites. The 76 passing cases did not cover the intended launcher checks. Discover paths with `rg --files`, confirm each exists and reconcile registered case counts before crediting a combined command. The corrected selection uses `test/integration/hook-policy-node.test.ts` (search: `candidate refuses unsupported work`) and `test/unit/hook-launcher.test.ts` (search: `describe`).

**Recurrence 2026-10-17 (candidate scaffolds):** The linked Gruff shim emitted no JSON, then a physical-binary scan of four `.mts` modules and one test reported only one analyzed file. After generation drift checks, scanning the four generated `.mjs` modules and test analyzed all five with zero warnings/errors. Preserve the physical executable and check analyzed-file coverage before accepting its exit status. `node_modules/@blundergoat/gruff-ts/src/cli.ts` (search: `pathToFileURL(argv[1]`) and `node_modules/@blundergoat/gruff-ts/src/discovery.ts` (search: `SCRIPT_FILE_EXTENSIONS`).

**What happened:** An exact-path ESLint command exited 0 after reporting that `test/contract/local-data-contract.test.ts` was ignored, and a shell suffix printed a false PASS line. A `--no-ignore` diagnostic exited 1 because the test is absent from both parser projects. The focused runtime contract and typecheck remained valid; neither made the ignored lint command evidence.

**Root cause:** The wrapper treated process status as coverage without reading the per-file warning or the configured target set.

**Evidence:** `eslint.config.mjs` (search: `ignores: ["dist/**", "test/**", "node_modules/**", "*.js", "*.mjs"]`) excludes the test tree; `eslint.config.mjs` (search: `"./tsconfig.hooks.json"`) declares the separate CLI, dashboard and hook parser projects.

**Recurrence 2026-10-16:** In an isolated proposal, Gruff 0.5.0 returned exit 0 and `analysedFiles: 0` for typed `.mts` hook source. Its installed extension list excludes `.mts`. Check the generated `.mjs` after generation drift checks, and use TypeScript and ESLint for typed source. A shim reached through a linked `node_modules` also returned empty stdout; the verified physical binary returned JSON. Evidence: `node_modules/@blundergoat/gruff-ts/src/discovery.ts` (search: `SCRIPT_FILE_EXTENSIONS`), `scripts/generate-hook-runtime.mjs` (search: `generateHookRuntime`) and `package.json` (search: `typecheck:hooks`).
