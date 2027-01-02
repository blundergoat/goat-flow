---
category: hook-script-authoring
last_reviewed: 2027-01-02
---

**Scope:** The generated hook script and its helpers as code - ShellCheck on generated bodies, regex placement, template delimiters, helper dependencies, and PATH assumptions. Driving a hook with payloads is [hook-probe-testing.md](hook-probe-testing.md); coverage strategy is [hook-testing.md](hook-testing.md). What a run proves about a provider is [hook-support-evidence.md](hook-support-evidence.md).

**Managed hooks are TypeScript.** Edit their sources in `src/hooks/` and run `npm run generate:hook-runtime`. The Bash syntax, quoting and ShellCheck lessons below apply only to real Bash scripts, such as `scripts/*.sh`, and to the frozen copies under `test/fixtures/hooks-bash/`.

## Lesson: Check the whole refusal and the listeners left on the output stream

**Status:** active | **Created:** 2027-01-02 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before a bootstrap exits, wait for the last write and release its temporary error listener on success.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** Delay the reader, compare all 9,000 bytes and count error listeners before and after the call. See `test/unit/run-hook.test.ts` (search: `slow host has the whole refusal`) and `src/hooks/run-hook.mts` (search: `function replySent`).

**What happened:** I applied a launcher change whose test sent just 29 bytes. With a slow reader the old launcher delivered zero of 9,000 bytes. The first fix waited for the reply but left an error listener attached after a successful write.

---

## Lesson: Resolve only relative edits from the tool's working folder

**Status:** active | **Created:** 2026-12-26 | **Evidence:** OBSERVED
**Decision changed:** Check absolute edits and Git's changed files separately before rejecting an edit with a missing working folder.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** Apply the folder check only to relative names. Check the analyzer's file list as well as the result. See `src/hooks/gruff/scope.mts` (search: `export function selectedPaths`) and `test/integration/gruff-code-quality-ownership.test.ts` (search: `keeps absolute edits and Git inventory`).

**What happened:** I rejected the whole request when Gruff could not use the edit folder. A pathless edit then reported a clean result without checking any of the 40 files Git had identified.

---

## Lesson: Shorter generated hooks need complete file replacement

**Status:** active | **Created:** 2026-11-19 | **Evidence:** OBSERVED
**Decision changed:** Use the generator or copy its complete output with a truncating write, then check both runtime copies.
**Trigger phase:** ACT

**Prevention:** When copying selected generated files from a disposable tree, compare the full output bytes after the copy. Preserve a normal file edit path for recovery if the installed hook cannot start.

**What happened:** A non-truncating write left trailing bytes when the generated policy input module got shorter. The installed hook refused commands until both copies matched the generated output. Evidence: `workflow/hooks/policy-input.mjs` (search: `readBoundedPolicyStdin`) and `scripts/generate-hook-runtime.mjs` (search: `writeOrCheckRuntimeFiles`).

---

## Lesson: Generate the hook runtime before running integration fixtures

**Status:** active | **Created:** 2026-12-06 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check the generator's exit before testing either runtime copy.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Incident count:** 5 | **Latest occurrence:** 2026-12-31
**Severity:** INTEGRATION

**Prevention:** Use explicit ASCII character classes in hook patterns. Generate the runtime, then lint and typecheck the source before testing either copy.

A Gruff capability parser used shorthand whitespace and digit classes. The generator rejected both, and the first integration run exercised the previous runtime. Explicit ASCII classes allowed generation to finish. Run the suites only after generation succeeds. See `scripts/generate-hook-runtime.mjs` (search: `checkHookRegexPatterns`) and `src/hooks/gruff/analyzer.mts` (search: `parseCapabilities`).

Generation transpiles the hook. Typecheck also caught two callers passing an argument list to the old failure formatter. Run `npm run typecheck` after generation, then exercise the fatal and unreadable replies. See `src/hooks/gruff/feedback.mts` (search: `failedAnalysis`).

**Recurrence 2026-12-31:** I used a Unicode control-character class in the filename filter for Stop warnings. The generator rejected it, but I had piped its output through `tail`, which hid the failed exit. The next suites tested the old runtime and still showed all nine new failures. Run the generator without a pipe, or check its exit first. See `src/hooks/post-turn/scanner.mts` (search: `function findingTarget`).

**Recurrence 2026-12-26:** I ran `npm run typecheck` after changing Gruff but before generating its runtime. The stale-copy check stopped the hook typecheck before the compiler ran. For an early source check, run `tsc -p tsconfig.hooks.json --noEmit`. Generate both copies before running the full typecheck. See `package.json` (search: `"typecheck:hooks"`).

**Recurrence 2026-12-20:** I used a shorthand digit class in the Gruff version check. The generator stopped before writing either copy. Replacing it with `[0-9]` allowed generation and typechecking to finish. ESLint then flagged the routing branches, so I separated probe failures from eligible scans. See `src/hooks/gruff/feedback.mts` (search: `supportsTypeScriptModules`, `probeFailure` and `scanEligibleFile`).

**Recurrence 2026-12-20:** I tried to run the policy evaluator directly from TypeScript. Its GitHub classifier loads `../gh-graphql-read.cjs` relative to the module, and that helper ships beside the generated runtime. Run policy probes from `workflow/hooks/` or the installed copy after generation. ESLint also caught three functions over the complexity limit before the entrypoint tests ran. See `src/hooks/deny-dangerous/github-command.mts` (search: `createRequire(import.meta.url)`) and `src/hooks/policy-evaluation.mts` (search: `policySelfTest`).

---

## Lesson: Typed hook boundaries must distinguish absent fields from explicit undefined

**Status:** active | **Created:** 2026-10-16
**Severity:** INTEGRATION
**Decision changed:** Compare each typed boundary with its producer's absence contract before wiring callers.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-12-06

**Prevention:** With exact optional property types, an optional field does not accept an explicit undefined value unless its type includes undefined. Match the producer and shared runtime: permit explicit undefined when supported, or omit the property when absent. Run the hooks typecheck after connecting the caller.

**What happened:** The native result renderer forwarded CapturedHookProcessResult.output into NativeLauncherFailure.outputMeasurement. Three call sites failed with TS2379 because the producer permits undefined but the optional destination field did not. Adding undefined to the destination's type preserved runtime behavior and cleared the same typecheck.

**Recurrence 2026-12-06:** Gruff's capability parser returned `changedRangesFlag: undefined` when an analyzer had no usable flag. The hook tests ran, but the hooks typecheck reported TS2375. The parser now omits the key in that branch. See `src/hooks/gruff/analyzer.mts` (search: `function advertisedRanges`).

**Evidence:** src/hooks/hook-supervisor.mts (search: `output: HookOutputMeasurement | undefined`), src/hooks/hook-launch.mts (search: `outputMeasurement?: HookOutputMeasurement | undefined`) and tsconfig.json (search: `exactOptionalPropertyTypes`).

---

## Lesson: Bash case patterns need syntax proof for template delimiters

**Status:** active | **Created:** 2026-06-19
**Severity:** INTEGRATION
**Decision changed:** Treat Bash glob literals as shell syntax, not inert pattern text; run both parser and static-analysis checks on a Bash script before its behaviour tests.
**Incident count:** 2 | **Latest occurrence:** 2026-08-28

**Prevention:** In a Bash script, use parser-safe spellings for glob metacharacters, then run `bash -n` and the repository's exact ShellCheck command before behavior tests. Evidence anchors: `src/hooks/post-turn/assignments.mts` (search: `isReferenceOrInterpolation`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Plain command words are already normalized`), and `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-paths.sh` (search: `Only backslash-rooted Windows operands`).

**What happened:** While adding `post-turn-safety` false-positive coverage for Twig/Jinja/ERB interpolation delimiters, the first Bash `case` pattern used unescaped `<`, `>`, `{`, and `}` tokens. The focused runtime tests then failed with `syntax error near unexpected token '<'` before scanner logic ran, and ShellCheck flagged the brace literals once I fixed the parse error.

**Recurrence 2026-08-28:** While reducing deny-hook process creation, I used `*'\'*` to detect a backslash inside `[[ ... ]]`. Bash accepted the expression, but the repository ShellCheck command raised SC1003 in the workflow and installed mirrors. Replacing it with the shell-native `*\\*` spelling preserved the predicate and passed static analysis before the policy corpus ran.

**Root cause:** I treated delimiter and backslash text as inert glob data. Bash parsing and ShellCheck both interpret the spelling, so a pattern can be parse-clean while still violating the repository's static-analysis contract.

## Lesson: Keep generated Bash regexes out of inline conditionals

**Status:** active | **Created:** 2026-05-27
**Severity:** INTEGRATION
**Decision changed:** Treat every shell-quoted embedded program and its comments as part of the outer shell grammar; run syntax proof before anything executes the script.
**Incident count:** 7 | **Latest occurrence:** 2026-10-03

**Prevention:** In a Bash script, put EREs containing shell metacharacters or quote classes into named variables before matching. Run `bash -n` before the script executes, then the script's own behaviour tests before treating behavior as restored. Evidence anchors: `src/hooks/policy-evaluation.mts` (search: `preparePolicySegment`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `redirect_append_re`), and `workflow/hooks/deny-dangerous/corpus.json` (search: `bash -c chained rm`).

**What happened:** While regenerating the self-contained split hooks, inline Bash EREs lost escaping for `>`, `|`, `<<<`, and quote classes. `bash -n` caught parse failures, and the full deny-dangerous self-test caught `bash -c "echo ok; rm -rf /"` returning exit 0 because the inline quote regex captured only `r` instead of the inner command.

**Root cause:** I generated Bash through JavaScript strings and left complex regexes directly inside `[[ ... =~ ... ]]`, where shell parsing and string escaping both matter.

**Recurrence 2026-08-10:** An apostrophe in embedded Node broke Bash parsing; a template literal then raised SC2016. Keep embedded comments quote-neutral and run `bash -n` plus ShellCheck before mirror fanout. Structural audits must recognize embedded `//` comments before reporting a missing Bash comment. Evidence: `src/hooks/post-turn/context.mts` (search: `readStopContext`).

**Recurrence 2026-08-10 (SC2016 directive):** Release ShellCheck flagged the provider-result Node program because its single quotes deliberately prevent shell expansion. A narrow SC2016 directive now records that invariant beside the command in both byte-identical mirrors. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `Literal JavaScript prevents shell expansion of user feedback`) and `test/fixtures/hooks-bash/.goat-flow/hooks/post-turn-safety.sh` (search: `Literal JavaScript prevents shell expansion of user feedback`).

**Recurrence 2026-08-16:** While making the Gruff contract filter span-aware, comments inside its Bash-single-quoted jq program used apostrophes. The edit hook immediately failed with `adapter-delivery-failed`, and `bash -n` located the prematurely terminated jq string before `.findings`. Rewriting those comments without single quotes restored syntax, after which the focused span regression passed. Embedded-program comments must remain neutral to the outer quote delimiter, and `bash -n` must run before treating a mirror edit as executable. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `def attributable_line_or_span`) and `test/integration/gruff-code-quality-contract.test.ts` (search: `surfaces a symbol finding when its span overlaps`).

**Recurrence 2026-08-29:** The deny hook's substitution-opener test matches the literal openers `$(`, `<(` and `>(` inside `[[ ... ]]`, so its single quotes are load-bearing. ShellCheck read them as a failed expansion and raised SC2016 in both byte-identical mirrors, which made the aggregate shell-lint command in the instruction files exit 1 as published - the documented command was untrue for every agent that ran it. A narrow directive beside the test (`test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh`, search: `_goat_subst_n=0`) restored exit 0 with no exclusions. At the time, CI and preflight hid this with the `SC2016` exclusion, and preflight's `manifest_eval hook-dirs` covered only `.goat-flow/hooks`; canonical `workflow/hooks/` regressions were invisible there. Preflight later linted the canonical hooks as well: ~~`scripts/preflight-checks.sh` (search: `Framework development also checks canonical copies`)~~ (retired at commit `2cc5b6d2`). Since the 2026-09-30 consolidation, `test/contract/documented-shellcheck-command.test.ts` checks the complete published command and analyzer availability (search: `is published identically on every instruction surface`); preflight owns the actual lint run.

**Recurrence 2026-09-26:** I mirrored a new `[[ ... =~ ... ]]` condition with a mismatched closing bracket before running `bash -n`. The installed PreToolUse guard failed closed and blocked Bash until the syntax was corrected. ShellCheck then found a `--` case arm hidden behind `-*`; putting the specific arm first restored lint. Run syntax and ShellCheck on the canonical edit before touching the installed mirror. Evidence: `src/hooks/policy-git.mts` (search: `HOME|XDG_CONFIG_HOME|GIT_DIR`) and the full policy cases in `workflow/hooks/deny-dangerous/corpus.json` (search: `HOME-selected saved publication alias`).

**Recurrence 2026-10-03:** A controller comment used an apostrophe inside a Bash-single-quoted Node program, breaking shell syntax before scanning.
Removing the apostrophe restored parsing; syntax and ShellCheck ran before the corrected scanner was copied to its installed mirror.

Treat embedded comments as part of the outer shell grammar, including when the intended edit only explains user feedback.
Evidence: `src/hooks/post-turn/controller.mts` (search: `captureHookProcessUntilDeadline`);
`test/integration/post-turn-launcher-recovery.test.ts` (search: `preserves controller child findings while draining ordinary diagnostic excess`).

## Lesson: Dynamic hook helpers need explicit ShellCheck handling

**Status:** active | **Created:** 2026-05-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Trace SC2329 callers before suppression and run the exact published lint command with the analyzer version under test.
**Incident count:** 6 | **Latest occurrence:** 2026-12-06

**Prevention:** These steps apply to Bash scripts that source helpers through runtime variables. Shellcheck the helper as its own input and suppress SC1090/SC1091 only on the dynamic `source` line in the dispatcher. For SC2329, trace traps and sourced callers before adding a function-scoped directive naming the call path. Verify the script with the published no-`-x` ShellCheck command. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `source "$GOAT_HOOK_LIB_DIR/patterns-shell.sh"`) and `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous.sh` (search: `shellcheck disable=SC1090,SC1091`).

**What happened:** After extracting `deny-dangerous.sh`, I expected `# shellcheck source=deny-dangerous.sh` above the runtime-computed source line to satisfy linting. The repo's hook lint command does not run ShellCheck with `-x`, so ShellCheck failed or warned with SC1091/SC1090 on every mirrored policy hook before any behavior checks could matter.

**Root cause:** I treated the source directive as enough without checking it against the exact lint invocation used by preflight and CI.

**Recurrence 2026-12-06 (CI analyzer):** ShellCheck 0.11.0 in the CI `checks` job reported SC2329 on `check_server_code_map` in `scripts/preflight-checks.sh`, and the job failed on four consecutive pushes. Local ShellCheck 0.9.0 passed the same published command, so preflight stayed green. The helper's only caller is `check_drift`, which the worker dispatches through `check_$1`; the newer analyzer treats both as never invoked. A function-scoped directive naming that call path cleared the finding under both versions. After adding a function to a dynamically dispatched script, run the published command with the CI analyzer version as well as the local one. Evidence anchor: `scripts/preflight-checks.sh` (search: `Invoked by check_drift in the generated worker`).

**Recurrence 2026-12-06:** ShellCheck reported SC2254 when `scripts/preflight-checks.sh` (`check_server_code_map`) used a code-map row as an unquoted `case` pattern. Pass wildcard rows to `find -name "$row"` so `find` interprets the pattern. Keep literal rows in the comparison so preflight can name a deleted file even when its name matches a wildcard row. The corrected check passed ShellCheck and reported both the missing row and the stale literal in separate preflight runs.

**Recurrence 2026-09-21:** Native ShellCheck 0.11.0 reported six SC2329 findings in the published command: two EXIT-trap helpers in `scripts/preflight-checks.sh` (search: `_on_exit`) and (search: `_emit_footer`), plus two helpers in each `guard-runtime.sh` mirror. Their callers are in dynamically sourced `src/hooks/deny-dangerous/git-command.mts` (search: `consumeGlobalOptions`) and `src/hooks/policy-syntax.mts` (search: `isUnredirectedUnpipedPolicyReadOnly`). Local directives restored the published command without changing executable script bytes or its exclusion list. Verify command scope and analyzer availability with `test/contract/documented-shellcheck-command.test.ts` (search: `is published identically on every instruction surface`), then run the actual native lint through `scripts/preflight-checks.sh` (search: `Shellcheck (scripts)`); the earlier WSL 0.9.0 result did not establish 0.11.0 compatibility.

**Recurrence 2026-08-07:** Release ShellCheck caught SC2016 because gruff guidance put Markdown backticks inside a single-quoted `printf` in both hook mirrors. Escape command backticks in a double-quoted string, then lint the full workflow and installed hook sets before treating the mirrors as ready. Evidence anchors: `src/hooks/gruff/feedback.mts` (search: `structural findings are review cost`) and `src/hooks/gruff/feedback.mts` (search: `structural findings are review cost`).

**Recurrence 2026-05-27:** When git parsing moved into `deny-dangerous.sh`, ShellCheck still warned with SC2154 in thin hooks because helper-owned output variables (`__goat_git_rest`, `__goat_git_aliased_push`) were assigned dynamically in the sourced file. Initialize helper output variables in each thin hook before first reference so static analysis sees the contract. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-writes.sh` (search: `__goat_git_aliased_push=0`) and `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-paths.sh` (search: `__goat_git_rest=""`).

## Lesson: Restricted-PATH hook fixtures break helpers that shell out

**Status:** active | **Created:** 2026-07-03 | **Incident count:** 2 | **Latest occurrence:** 2026-12-20
**Decision changed:** To simulate a missing executable, point PATH at an empty directory and verify how the child reports the error.
**Trigger phase:** ACT

**Prevention:** When a hook self-test restricts PATH to hide one binary, first check which branch of the code under test can reach a PATH lookup for that binary. If the branch short-circuits earlier (env/config override present returns before the PATH search), append the real PATH - `PATH="$tmp/empty-bin:$PATH"` - so shell-out helpers keep working; keep the bare restricted PATH only for assertions that genuinely exercise PATH-based discovery. Evidence anchors: `src/hooks/gruff/analyzer.mts` (search: `An explicit but unusable override ends discovery`), `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `config_binary_override`).

**What happened:** The gruff-code-quality self-test isolates binary discovery with `PATH="$tmp/empty-bin"` so a system-installed `gruff-py` cannot leak into assertions. The new repo-owned config override (`hooks.gruff-code-quality.binaries.<lang>`) parses `.goat-flow/config.yaml` with `awk`. Under the restricted PATH, `awk` was not found; the command substitution's `2>/dev/null || true` swallowed the failure, the parser returned empty, and the config-override self-test failed with an empty value while the production code path was actually correct.

**Root cause:** Restricted-PATH fixtures constrain every external command in the function under test, not just the binary the fixture means to hide. A helper that shells out (`awk`, `sed`, `git`) silently degrades when the fixture PATH omits it, and fail-soft error handling converts the missing tool into a wrong answer instead of a visible error.

**Recurrence (2026-12-20):** On Linux, putting a regular file in PATH made Node throw `ENOTDIR` synchronously. That repeated the existing mock and missed the preview bug. With an empty directory, the child emitted `ENOENT` asynchronously. The preview had reported a policy block even though Git never started. The regression test checks the preview exit and both native denials in `test/integration/hooks-check.test.ts` (search: `missing Git fails an alias preview`).

---

## Lesson: Generated Bash needs proof through each enclosing parser

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check both outer JavaScript and emitted Bash before running a generated extraction adapter.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Preserve Bash expansion literally across the outer language boundary. Run `node --check` on the generator, check the emitted script with `bash -n`, then execute one real smoke extraction before a full matrix.

**What happened:** A hook change embedded Bash parameter expansion in a JavaScript template. The initial Node syntax check failed with `Missing } in template expression`. Encoding the injected Bash as string-array elements corrected the outer syntax; the parser checks and the original 49-assertion smoke extraction then succeeded.

**Evidence:** ~~`scripts/check-hook-parity.mjs` (search: `instrumentSelfTest`)~~ (retired at commit `2cc5b6d2`); `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/deny-dangerous-self-test.sh` (search: `SELF_TEST_MODE`). The frozen Bash source stayed unchanged.

---

## Lesson: Prove literal inputs at the MSYS observer boundary

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check exact input bytes on both sides of the Windows observer before comparing frozen policy outcomes.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Prove literal bytes at both the Bash-to-Node observer and Node-to-Bash policy launch. Include a long command, an UNC path and the locale sentinel before the full matrix. Restore the frozen policy environment after observer-only MSYS overrides. Reporting may retain completed failed assertions as observations; acceptance must still reject them and every incomplete run.

**What happened:** A hook change used `MSYS_ARG_CONV_EXCL`, which did not stop Git Bash from changing literal `</dev/null rm -rf /etc` text to a Windows path inside the Node observer. A native probe preserved it with `MSYS2_ARG_CONV_EXCL`, matching the [MSYS2 documentation](https://www.msys2.org/docs/filesystem-paths/). The adapter confines that override to observer ingress and restores the frozen environment before policy launch. Its 49-assertion native smoke passed, but a later launch probe found a 17,014-byte command shortened to 8,186 bytes and a 37-byte UNC operand to 36. The C sentinel also allowed incorrectly. The run was stopped; its captures and apparent policy differences were invalidated. After approval, a shared NUL-delimited file transport replaced that launch path. Fresh native proof preserves all five boundary cases in both locales and all 49 producer assertions; full Windows comparison remains open. The earlier ten-minute timeout is diagnostic history; extraction now has a bounded twenty-minute deadline.

A separate Windows Stop-prefix probe lost quotes from inline `node -e` source through PowerShell. Passing an owned script file verified the actual environment prefix without that extra quoting boundary. Use literal files for native Node diagnostic programs.

**Evidence:** ~~`scripts/check-hook-parity.mjs` (search: `observeNode`, `spawnReferenceCommand`, `policyEnvironment`, `allowAssertionFailures`); `test/integration/hook-parity-reference.test.ts` (search: `divergence captures failed original assertions`, `frozen launches preserve long and UNC literal inputs`)~~ (retired at commit `2cc5b6d2`); `.codex/hooks.json` (search: `GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES`). No frozen Bash source was changed.
