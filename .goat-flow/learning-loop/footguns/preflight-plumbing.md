---
category: preflight-plumbing
last_reviewed: 2026-12-31
---

**Scope:** Data crossing the Node-to-shell boundary inside preflight and CI scripts: command substitution, formatting that shell arithmetic cannot parse, and stdout fed into pattern matchers. What the audit checks mean lives in [auditor.md](auditor.md).

## Footgun: Knip's `ignore` cannot shrink what preflight's Knip step reads

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Do not reach for `ignore` or `ignoreFiles` to fix a Knip memory failure; by their own schema they filter the report, not the walk, and raising the heap alone only pays the walk more slowly. Use `--no-gitignore` after confirming the analysed globs contain no gitignored files. Before treating any Knip failure as a code defect, run once with a larger heap; exit 0 with no findings means the change set is clean, and a detached worktree at the last commit with the same changed files separates change set from local state in one run.

**Symptoms:** Preflight's TypeScript phase fails with `Knip: 0 | ? unused exports/types` and Knip exits 134. The `0 | ?` is parsed from an OOM stack trace because `scripts/preflight-checks.sh` (search: `knip_command=(`) counts captured result lines and falls back to `?`. Adding the offending directory to `knip.json` `ignore` changes nothing.

**Why it happens:** The installed `node_modules/knip/schema.json` titles `ignore` "Files to exclude from the report (any issue type)" and `ignoreFiles` "Unused files to exclude from the report"; only `project` and `entry` define the analysed set, which here is already `src/**/*.ts`, `scripts/**/*.mjs`, and `test/**/*.ts`. `knip --debug` shows the real cost: it walks the entire checkout collecting every nested `.gitignore` into a `gitignoreFiles` list, and a scratchpad holding cloned repositories contributes hundreds, so the heap is spent deciding what to skip before analysis starts.

**Evidence:** Measured 2026-08-16 with `.goat-flow/scratchpad` holding 31,249 `.ts` files across 5.4 GB: a detached worktree at the same commit passed under the identical 5120 MB cap while this tree exhausted it, adding `.goat-flow/**` and `_temp/**` to `ignore` changed nothing, and a 10240 MB heap completed with zero findings. `scripts/preflight-checks.sh` (search: `--no-gitignore keeps Knip from walking`) now passes `--no-gitignore`: 0.845 s, exit 0, and the TypeScript phase fell from about 250 s to 15.9 s. Coverage was proven unchanged: `knip --debug` analysed 425 paths with and without the flag, a planted unused export in `src/` was still reported with exit 1, and `git status --ignored --short src test scripts` plus `git ls-files --others --ignored --exclude-standard` showed nothing gitignored under `src/`, `test/`, or `scripts/` against a `dist/` control that reported `!!`. CI runs Knip only through preflight on fresh checkouts, inside the round-trip test's temporary copy and in the `checks` job, so local scratchpad state cannot reach it there; re-run the path diff if the `project` globs ever widen to a directory holding gitignored files.

## Footgun: Colourized `node -e` output silently disables shell numeric guards

**Status:** active | **Created:** 2026-08-15 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a preflight PASS proves every check ran.
**Trigger phase:** VERIFY

**Prevention:** Wrap every `node -e "console.log(...)"` value consumed by shell arithmetic in `String(...)`. If a loop's only outputs sit inside conditional branches, add an `else` that reports the unexpected state, because a check that can emit no verdict reads as success. Do not accept a PASS summary as proof every check ran; compare the reported check count against the previous run, and treat a drop with no removed checks as something that stopped reporting. When a script matches a tool's printed rows, turn colour off in that command, because a pipe does not do it on every Node version.

**Symptoms:** A preflight section reports its heading green while emitting no per-item verdicts and the total check count drops. `bash` prints `[[: 150: syntax error: operand expected (error token is "150")` to stderr, easy to scroll past because the summary still says PASS.

**Why it happens:** `console.log(x)` inspects a non-string argument, and Node colourizes inspected numbers when `FORCE_COLOR` is set, an agent-harness default in some terminals, so `node -e "console.log(require('./workflow/manifest.json').instruction_file.line_target)"` returns `\e[33m125\e[39m`. Command substitution captures the escapes, `[[ "$count" -gt "$limit" ]]` fails to parse, and both branches are skipped. String-valued extractions print raw, which is why the bug hides in exactly the numeric threshold checks that gate budgets.

**Evidence:** Measured 2026-08-15 with `FORCE_COLOR=3`: `node -e "console.log(...line_target)" | cat -v` printed `^[[33m125^[[39m`, and wrapping the value in `String(...)` printed `125`. `scripts/preflight-checks.sh` (search: `String() is load-bearing`) carries the fix; before it the instruction-file line-budget loop produced four fewer checks (82 to 78) while still reporting PASS.

**Second case:** Measured 2026-12-31. ESLint coloured its captured rows on Node 20.12.0, and on Node 22.24.0 with `FORCE_COLOR=1`. Preflight then counted no errors and reported `ESLint execution failed` for an ordinary lint error. `scripts/preflight-checks.sh` (search: `npx eslint --no-color`) carries the fix, and `test/integration/preflight-eslint.test.ts` forces colour to protect it.

## Footgun: A preflight diagnostics test cuts the Tests section out by its first marker string

**Status:** active | **Created:** 2026-10-14 | **Evidence:** OBSERVED
**Decision changed:** Before adding a branch, option or second call near a preflight section, search `test/` for tests that slice `scripts/preflight-checks.sh` by marker strings, and keep each marker's first occurrence in the section it delimits.

**Prevention:** `test/integration/preflight-test-diagnostics.test.ts` (search: `source.indexOf('section "Tests"')`) runs the Tests section alone by cutting the script from the first `section "Tests"` to `# Show coverage only when`. Add new behaviour after the section's closing `fi`, or as an extra test in its opening condition, so the first marker still begins the original body.

**Symptoms:** A `--skip-tests` branch placed before the original Tests block made preflight report `Tests failed (7/3235 failures)`. Each diagnostics case failed with `ENOENT` for its `ledger.tsv`, because the extracted shell began with the new branch and ended at a dangling `elif`, so bash rejected it before writing the ledger.

**Why it happens:** The test treats source text as an interface: `indexOf` returns the first match, so a second `section "Tests"` call earlier in the file silently changes what the test executes.

**Evidence:** `scripts/preflight-checks.sh` (search: `Package tests skipped by --skip-tests`) now records the skip in a separate block after the Tests section, and the diagnostics file passes 7 of 7.

---

## Footgun: Tests read `ci.yml` as text, so removing a CI step that preflight repeats still breaks them

**Status:** active | **Created:** 2026-10-14 | **Evidence:** OBSERVED
**Decision changed:** Before removing or reshaping a CI job or step, search `test/` for every reader of `.github/workflows/ci.yml`, including paths built with `join(..., "workflows", "ci.yml")`, and decide for each pin whether the step stays or the test changes.

**Prevention:** Three tests read the workflow: `test/contract/documented-shellcheck-command.test.ts` (search: `const CI_WORKFLOW`), `test/integration/gruff-warning-ratchet.test.ts` (search: `runs the warning ratchet in a dedicated Node 22 CI job`) and `test/integration/preflight-progress.test.ts` (search: `runs each published syntax command against a valid control and a later malformed file`). A literal search for `.github/workflows/ci.yml` misses the ratchet test, which builds the path with `join`.

**Symptoms:** Removing the `checks` steps that preflight already runs, and the Ubuntu ratchet leg, left a workflow that parsed and passed the touched-file checks. Preflight then reported `Tests failed (4/3235 failures)`, and after two tests were updated, `Tests failed (1/3235 failures)` from the third.

**Why it happens:** These tests treat the workflow as a place where a command is published, so a step is a contract even when preflight runs the same check.

**Evidence:** The shell-syntax step stays in `checks` (`.github/workflows/ci.yml`, search: `this published copy is the CI surface`), and the other two tests now assert that CI runs the preflight that owns shell lint and the Linux ratchet.

---

## Footgun: First-line shell pipelines can turn passing preflight stats into exit 141

**Status:** active | **Created:** 2026-10-18 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Extract the first line of captured shell output without an early-closing pipeline when pipefail is enabled.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** For a captured Bash variable, use parameter expansion to read its first line. If output must cross a pipe, let the reader consume the full stream. A short successful run does not disprove a scheduling-dependent SIGPIPE.

**Symptoms:** CI run [39110726824](https://github.com/blundergoat/goat-flow/actions/runs/39110726824) reported `Preflight memory worker failed (exit 141)` before counting the three stats advisories. All test jobs succeeded.

**Why it happens:** `scripts/preflight-checks.sh` (`check_memory`, search: `stats_summary=`) previously used `printf` piped into `head -1` under the worker's `set -euo pipefail`. Bash can write each output line separately. Once head reads the summary and closes its input, a later printf write receives SIGPIPE; pipefail makes the assignment fail and errexit stops the worker before its warning verdict.

**Evidence:** The actual 604-byte passing stats receipt completed 1,000 ordinary pipeline attempts locally. A syscall trace showed four separate printf writes. Delaying its second write by 10 ms reproduced EPIPE, SIGPIPE and exit 141 with those same bytes; parameter expansion returned the same summary with exit zero under the same delay. The controlled large-receipt extension of `test/integration/preflight-progress.test.ts` (search: `surfaces passing stats advisories as non-blocking preflight warnings`) fails with status 141 on the original parser and passes on the proposed replacement. The failed CI run has no syscall trace, so its exact interleaving remains inferred.

---

## Footgun: Filtering results does not prune local-state traversal

**Status:** active | **Created:** 2026-10-18 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Exclude local working directories before recursive discovery or fixture copying enters them, rather than filtering their results afterward.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Prune `.goat-flow/plans` and `.goat-flow/scratchpad` during broad discovery. Preserve explicit plan access and maintained README checks separately. When copying a checkout into an integration fixture, keep required root anchors and reject working descendants before recursion. With `find`, use `-prune`; `-not -path` filters output but still visits directories. Trace directory opens when proving absence, including file-descriptor-relative opens (`strace -yy`).

**Symptoms:** A local full-suite run used a checkout containing a 4.3G scratchpad and 567M of plans, measured on 2026-10-18. Its installer round-trip group took 197.668 seconds. That duration includes other work and is not a measurement of copy overhead or hosted CI savings.

**Why it happens:** `src/cli/audit/check-content-quality.ts` (`resolveAdditionalEvidenceTargets`) filtered local Markdown after `src/cli/facts/fs.ts` (`walkGlobStar`, `walkGlobStarExists`) had traversed it. `test/integration/audit-drift.helpers.ts` (`setupInstallRoundTripFixture`) also copied the working trees. `scripts/check-markdown-links.sh` (search: `files_with_links=`) excluded local paths from results without pruning traversal.

**Evidence:** Small real-directory probes reproduced both traversal and copying with the original code. After the fixes, broad discovery opened neither local tree; the fixture retained README/.gitignore/.gitkeep anchors and learning data without copying working descendants. The Markdown checker retained the same valid-link count, rejected a broken-link control, and opened no excluded local directories. Existing filesystem coverage proves explicit rooted access remains available: `test/unit/filesystem.test.ts` (search: `uses the same ignored-directory behavior`); the real-copy regression is `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `copies maintained inputs without local plan or scratchpad contents`). These checks establish excluded IO, not a percentage speedup.

---

## Footgun: Preflight needs a complete executable build before Gruff

**Status:** active | **Created:** 2026-10-22 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Gate Gruff on the build marker and preserve the package build's executable CLI permission before writing that marker.
**Incident count:** 2 | **Latest occurrence:** 2026-11-15

**Prevention:** `scripts/preflight-checks.sh` (search: `check_typescript`, `tests|audit|memory|content|drift|gruff|links`) must complete both compiler output and the CLI permission step before Gruff starts. Test a checkout with no `dist`, not only an existing development build. `test/integration/preflight-test-diagnostics.test.ts` (search: `start gruff`) checks the scheduler order.

**Evidence:** An untouched no-build worktree reported `design.package-bin-missing package.json`; gating Gruff alone changed that to `design.package-bin-not-executable package.json`. `package.json` (search: `chmodSync`) already defines the required build permission step. The main checkout's older executable build had concealed both failures.

**Recurrence 2026-11-15 (package inventory):** The links worker could start before the compiler published its ready marker.
Its `npm pack --dry-run` read `dist/cli/cli-parser.js` while TypeScript rewrote it and failed with `EOF`. The existing scheduler fixture,
with a delayed compiler and a build requirement for links, fails before adding links to the build-dependent list and passes afterward.
Keep every generated-file consumer behind that marker. Evidence: `scripts/preflight-checks.sh` (search: `run_preflight_workers`) and
`test/integration/preflight-test-diagnostics.test.ts` (search: `waits for a complete build before checking packaged README links`).

## Footgun: A sub-second heartbeat test fails when the machine is busy

**Status:** active | **Created:** 2026-11-29 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a preflight test fails on elapsed time or its own timeout, read the machine load and rerun that file alone before suspecting the change under test.

**Prevention:** `test/integration/preflight-progress.test.ts` (search: `keeps short successful commands quiet`) gives a child a 0.2-second heartbeat and expects no progress line. A child that needs longer than that to start and exit prints one, so the case fails on a loaded machine whatever the change. Rerun the file alone, then rerun preflight, and treat the failure as real only if it repeats at normal load.

**Symptoms:** Preflight reported `Tests failed (1/3835 failures)`: the case expected empty progress and got `[preflight] Tests still running (0.22s elapsed)`. The one-minute load average was 22.60. The file then passed 24 of 24 three times alone, and the next preflight run passed.

**Why it happens:** The case asserts on elapsed wall-clock time, and process start-up takes longer as load rises.

**Recurrence 2026-12-19 (Windows):** In a Windows fast-suite run, two `preflight parallel scheduler` cases failed with `spawnSync bash ETIMEDOUT` at their 30-second outer guard. Their recorded events showed that only 3 of 12 fixture workers had ended. The fast suite runs up to 16 files at once (`scripts/run-tests.mjs`, search: `testConcurrencyForMode`). The same cases took 6-10 s alone and 13-17 s in another fast-suite run, and the file passed alone. Size an outer hang guard from the slowest run under the full Windows fast suite, separately from any short deadline that proves behaviour. The guard now allows 120 s on Windows and keeps 30 s elsewhere: `test/integration/preflight-test-diagnostics.test.ts` (search: `fixtureTimeoutMs`).

## Footgun: Windows npm is a `.cmd` shim that a shell-less spawn cannot start

**Status:** active | **Created:** 2026-12-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a script spawns npm without a shell, start npm's `npm-cli.js` with the current Node on Windows instead of the bare `npm` name.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** On Windows, resolve `npm_execpath`, or `node_modules/npm/bin/npm-cli.js` beside Node or on `PATH`, and run it with `process.execPath`. `scripts/check-package-readme-links.mjs` (search: `npmLaunch`), `scripts/preflight-command-runner.mjs` (search: `installed npm-cli.js not found`) and `scripts/check-touched.mjs` (search: `typecheckCommand`) do this. `scripts/check-hook-parity.mjs` (search: `checkPackInventory`) instead starts `npm.cmd` with `shell: true`, which passes its fixed arguments through cmd.exe parsing. Do not default a cache or temp path to a literal `/tmp` either: Windows Node resolves it to a drive-root folder such as `C:\tmp`.

**Symptoms:** On Windows, `bash scripts/preflight-checks.sh --skip-tests` passed 90 of 91 checks and failed Package README with `Error: spawnSync npm ENOENT` from `readPackFileList`. `publish:check:quick` runs the same script through `npm run check-package-links`.

**Why it happens:** npm on Windows is started through `npm.cmd` or `npm.ps1` shims, and `execFileSync` without a shell does not start a `.cmd` file. On Linux, `npm` is directly executable, so CI never reaches this branch.

**Evidence:** Measured 2026-12-19 on Windows 11 with Node 24.9.0 and npm 11.6.0. After the fix, the check printed `Package Markdown link check: PASS (122 relative links checked against 539 packed files)` both when started directly and through `npm run check-package-links`. The old cache default had created `C:\tmp\goat-flow-npm-cache`; the check now uses `os.tmpdir()`. Host-independent cases: `test/unit/package-readme-links.test.ts` (search: `npm launch for npm pack`).

## Footgun: A test that spawns an unusual program name fails preflight's Knip step

**Status:** active | **Created:** 2026-12-21 | **Evidence:** OBSERVED
**Decision changed:** Which program name a test spawns, and whether a passing `npm run check:touched` means Knip passed.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Spawn `sh` or `bash` in tests rather than a specific shell such as `dash`; `sh` is a POSIX shell on every supported runner. After adding a test that spawns a new program by name, run preflight before handoff, because `npm run check:touched` does not run Knip.

**Symptoms:** Preflight's TypeScript phase reports `Knip: 1 unused exports/types`, while `knip --no-gitignore` lists `Unlisted binaries (1)` with the program and test file.

**Why it happens:** Knip reports a program that a test runs by name as a binary dependency unless it already knows that program, and the preflight summary labels every Knip finding as an unused export.

**Evidence:** `test/unit/install-browser-tools.test.ts` (search: `A POSIX sh login shell reads only ~/.profile`) first spawned `dash -lc` and failed preflight; `sh -lc` kept the same coverage and cleared Knip.

## Footgun: Bash can drop a trapped signal while a loop runs `continue`

**Status:** active | **Created:** 2026-12-22 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** In a Bash loop that must respond to Ctrl+C or a CI cancel, skip items with `if` instead of `continue`, and let only the main process run an EXIT trap that deletes shared files.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep `continue` out of the polling loops in `scripts/preflight-checks.sh` (search: `run_preflight_workers() {`). Keep the main-process guard at the top of its EXIT trap (search: `"$BASHPID" -eq "$$"`). If the interrupt test fails with exit 0 or 1 instead of 143, treat it as a scheduler fault. Do not raise the timeout or rerun until it passes.

**Symptoms:** `test/integration/preflight-test-diagnostics.test.ts` (search: `terminates running worker descendants`) failed in CI with `0 !== 143` after 21.5 s. Preflight had ignored SIGTERM, waited for the fixture's 20-second sleep and reported success. Stress runs also showed exit 1 with the report printed twice and `ledger.tsv: No such file or directory`.

**Why it happens:** There were two separate faults. A SIGTERM that arrived as the loop ran `continue` was lost, so neither the TERM trap nor the interrupt cleanup ran. Separately, a worker that was stopped after Bash forked it, but before it started Node, ran the parent's EXIT trap and deleted the ledger folder still in use.

**Evidence:** Measured 2026-12-22 on Bash 5.2.21 and 5.3.9. Two polling loops differed only in how they skipped items: the `continue` version lost 20 of 14,689 signals and the `if` version lost 0 of 14,689. Before the fix, 11 of 3,988 interrupted scheduler runs returned the wrong exit code. After it, all 5,025 returned 143.

## Resolved Entries

> Historical record. These entries are no longer active traps.
