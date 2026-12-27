---
category: hook-testing
last_reviewed: 2026-12-26
---

**Scope:** Hook test coverage strategy - what a self-test or fixture actually exercises, which suites and CI jobs run a changed hook, fixtures that must not carry real secrets, and splits that only look like coverage. What a run proves about a provider is [hook-support-evidence.md](hook-support-evidence.md); the script under test is [hook-script-authoring.md](hook-script-authoring.md); driving it with payloads is [hook-probe-testing.md](hook-probe-testing.md).

## Lesson: Source verification must distinguish absent and incomplete trees

**Status:** active | **Created:** 2026-09-27
**Decision changed:** When source checks are optional for consumers, detect the source directory and validate every required member; do not use one required member as the availability gate.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Exercise complete source, incomplete source, and consumer-only trees through the documented command. Incomplete source must fail before running suites; consumers without source still verify their installed runtime. Evidence: `docs/coding-standards/testing.md` (search: `Compare source and installed files`), `test/integration/preflight-deny-policy.test.ts` (search: `requires complete canonical runtime in the documented verification command`).

**What happened:** The hook-testing playbook guarded all parity checks with the canonical dispatcher's existence. Running its published command after removing only that dispatcher from a fixture exited `0` and ran both installed suites. The source tree was incomplete, but verification treated it as absent.

## Lesson: A guide's expected output goes stale when no test runs its example

**Status:** active | **Created:** 2026-12-24
**Decision changed:** Run a guide's example in a test and compare the result with what the guide promises, instead of checking that the guide contains a phrase.
**Trigger phase:** ACT
**Caught at:** READ

**Prevention:** When a guide shows a command and its expected output, make one test send that input to the shipped program and check the exit code and message. Prefer describing the stable part, such as the `BLOCKED:` prefix, over quoting a whole message. Evidence: `test/unit/playbook-contract.test.ts` (search: `gets the documented answers from the documented event`).

**What happened:** The shipped hook guide told readers to expect `BLOCKED: Policy repository: git push is not allowed.` The hook had since changed its wording to `Git publication is not allowed`, so a reader who compared the two would think a working hook was broken. Tests pinned many phrases in the guide, but none ran the example.

**Root cause:** Phrase checks prove that a sentence is still present, not that it is still true.

## Lesson: Hook tests should inspect executable lines when checking failure masking

**Status:** active | **Created:** 2026-06-11
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-10-03

**Prevention:** When testing shell hook safety markers such as `|| true`, filter out blank and comment lines before matching, and keep separate assertions for operator-facing comments when the wording itself matters. Evidence anchors: `test/unit/audit-command/hook-facts.test.ts` (search: `detects validation commands that mask failure with || true`), `src/cli/facts/agent/hooks.ts` (search: `lineSwallowsValidationFailure`).

**What happened:** A focused post-turn hook test failed because it searched an entire shell script for `|| true`; the script correctly warned against adding `|| true` in a comment, while the production detector ignores comments and checks executable validation lines.

**Root cause:** The test asserted a policy token against raw file text instead of mirroring the runtime and audit parser boundary, which made a documentation warning look like executable failure masking.

**Recurrence 2026-10-03:** The comment-wrap audit mistook Bash case patterns beginning with `*` for comments and reported two false failures.
Use shell comment markers for Bash; reserve multiline `*` markers for parsed TypeScript/JavaScript comments.
Evidence: `src/hooks/post-turn/assignments.mts` (search: `isExcludedCredentialKey`), (search: `isCredentialKey`).

## Lesson: Secret-scanner tests must not embed literal secret-shaped fixtures

**Status:** active | **Created:** 2026-06-12
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-09-04

**Prevention:** In secret-scanner tests and shipped self-tests, build secret-shaped fixture values from split constants or helpers so the runtime fixture still exercises the scanner while the committed source holds no contiguous token or private-key pattern. Apply the same rule to harmless structural fixtures the repository scanner classifies as REVIEW, and never add a waiver that could hide a real credential. After adding or editing scanner fixtures, run the scanner against the current repo, not only temp repos. Evidence anchors: `test/integration/post-turn-safety-hook.test.ts` (search: `TEST_AWS_ACCESS_KEY`), `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `synthetic_assignment_prefix`), `test/unit/plans-check-structure.test.ts` (search: `BANNED_IDENTIFIER_CASES`), `test/unit/redact-command.test.ts` (search: `TEST_BEARER_INPUT`).

**What happened:** After `post-turn-safety` became the default Stop hook, the Codex Stop command blocked this repo because the changed safety-hook test source embedded literal secret-shaped fixtures; the fixtures were fake, but the hook scans changed source text and cannot know a token-shaped string in a test file is harmless.

**Root cause:** The test generated dangerous fixture content by storing the exact dangerous strings in the source file, although it only needed that value inside a temporary repo at runtime.

**Recurrence 2026-09-04:** The mandatory pre-release source scan exited 1 with 17 REVIEW rows across two shipped-hook mirrors and three test files; inspection found synthetic scanner and redaction strings plus three harmless `token:` fields. Splitting only their source spelling preserved the runtime data, and the repeated scan reported no high-signal findings while the hook self-test and 102 focused tests passed. `scripts/maintenance/scan-secrets.sh` (search: `INVESTIGATION REQUIRED`).

## Lesson: Drift render helpers must apply every hook toggle

**Status:** active | **Created:** 2026-06-11

**Prevention:** When refactoring generated-state or drift-render code, separate "apply all mutations" from "did anything change?" helpers, and do not use short-circuiting array methods (`some`, `find`, `every`) when each item may mutate the rendered artifact. Add focused drift tests with at least two enabled optional hooks so skipped later entries fail visibly. Evidence anchors: `src/cli/audit/check-drift-hooks.ts` (search: `applyExplicitHookToggles`), `test/integration/audit-drift-checkdrift-hook-templates.test.ts` (search: `allows Copilot hook config entries for enabled optional hooks`).

**What happened:** Reducing ESLint complexity in `expectedHookConfig` replaced the Copilot hook-toggle loop with `Array.some`, so `npm run test:fast` failed the well-configured repo audit: `some` stopped after applying `deny-dangerous`, skipped the enabled `gruff-code-quality` toggle, and made `.github/hooks/hooks.json` look drifted.

**Root cause:** "Did any toggle change?" was treated as the only outcome, but the loop also had side effects that must run for every hook spec; short-circuiting preserved the boolean and lost later config entries.

## Lesson: deny-dangerous self-test missed a whole false-positive class while green

**Status:** active | **Created:** 2026-06-06

**Prevention:** For guardrail parsers, vary shell structure in the allow corpus rather than only verbs: substitutions with and without inner operators, quoted against unquoted, arithmetic expansion, process substitution, and redirects (`2>&1`, `2>/dev/null`, redirect-to-other-file) on allowlisted-readable files, each paired with its dangerous counterpart. A green smoke run proves only the cases present. When a report fingers a downstream catch-all rule, trace the token that rule sees back to the tokenizer before relaxing it. Evidence anchors: `workflow/hooks/deny-dangerous/corpus.json` (search: `unquoted subst with || fallback`), `workflow/hooks/deny-dangerous/corpus.json` (search: `arithmetic expansion`), `workflow/hooks/deny-dangerous/corpus.json` (search: `.env.example read with stderr dup`), `.goat-flow/learning-loop/footguns/deny-shell.md` (search: `track substitution depth`).

**What happened:** A downstream agent hit `Policy destructive: Complex command substitution` on benign `$()` inside a `for` loop while `deny-dangerous.sh --self-test=smoke` reported `executed=23, skipped=0` PASS. The corpus had no allow case for a substitution containing a control operator, nor for arithmetic `$(())`, nor for a `.env.example` read carrying `2>&1`, so three false-positive classes shipped behind a green suite. The catch-all was correct; the orphan `$(` was manufactured upstream by the segment splitter.

**Root cause:** The corpus over-indexed on dangerous block cases plus a few canonical allow cases, while parser regressions surface as false positives on benign but structurally varied input.

## Lesson: Exact hook-copy assertions must derive from owned policy text

**Status:** active | **Created:** 2026-08-24
**Severity:** INTEGRATION
**Decision changed:** Before adding an exact block-copy assertion, read the source-owned block reason or capture attributed classifier output; never infer the expected fragment from the command.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-09-27

**Prevention:** Before writing an `expect_block_message` case, locate the owning block reason or capture the hook's attributed output, then reuse a stable source-owned fragment. Run the full central self-test after the RED fixture and after implementation; a verdict-only integration pass is not copy proof. Evidence anchors: `workflow/hooks/deny-dangerous/corpus.json` (search: `dangerous nested command substitution`), `src/hooks/deny-dangerous/git-command.mts` (search: `Destructive git operation`).

**What happened:** The change added exact-copy self-test cases for nested deletion and a background hard reset, expecting "Recursive deletion" where the runtime says "rm -r without safe scoping", then "git reset --hard" where the policy says only "reset --hard"; the full self-test failed two verification iterations although the verdict-only matrix was green.

**Root cause:** Expected copy was derived from each fixture's intent and command text instead of the block reason owned by the policy module, and a scope-only integration assertion cannot catch that mismatch.

**Recurrence 2026-09-27:** A preflight drift test expected a contiguous path; `diff -qr` reported `Only in <directory>: <filename>`. Require the verdict and filename, not an invented path. That case retired with Bash preflight checks on 2026-10-18; related completeness coverage: `test/integration/preflight-deny-policy.test.ts` (search: `requires complete canonical runtime in the documented verification command`).

---

## Lesson: Contract fixtures need a real payload for each branch they model

**Status:** active | **Created:** 2026-09-19
**Severity:** INTEGRATION
**Decision changed:** Before writing a fixture for an analyzer error or refusal branch, capture that branch from a real executable; a measured clean envelope does not measure its error fields.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2026-12-20

**Prevention:** Measure clean, finding, config-refusal, fatal and ignored-operand branches separately. Use a scratch project for refusals, then run the finished consumer against the real executables. Evidence: `test/integration/gruff-code-quality-smoke.helpers.ts` (search: `shows the analyzer's own message`); `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `if type == "object" then (.message // tostring)`).

**What happened:** The Gruff v2 clean fixture came from a real gruff-ts run, but its refused-config fixture guessed that `config.error` was a string. Protocol tests passed. Running all five real ports with a missing `schemaVersion` exposed an object with `message` and `remediation`; the hook displayed raw JSON. The hook now reads the message and the fixture uses that measured shape.

**Root cause:** One measured payload was treated as proof of the whole envelope's shape, so the unmeasured error branch was modelled from the field name.

**Recurrence 2026-09-22:** A Codex renewal control used tool API fields `exec_command` and `cmd`; the Git policy returned zero because this was not its shell-event contract. The configured extractor required `Bash` and `tool_input.command`. Six corrected controls preserved production bytes/exits, and a live CLI 0.155.1 capture observed that field and both denials. Evidence: `src/cli/hooks-runtime-evidence.ts` (search: `tool_name: "Bash"`); `src/hooks/policy-input.mts` (search: `isPolicyShellTool`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `.tool_input.command`); `workflow/hooks/delivery-history.md` (search: `On 2026-09-21,`).

**Recurrence 2026-10-11:** A supervised timeout probe expected legacy exit 2 from managed Claude. The adapter correctly returned exit 0 with JSON denial. Reading its schema test corrected the probe to require the denial and timeout reason; the regex and busy-loop reproductions then passed on WSL and native Windows. A zero exit can carry denial, and pre-timeout output cannot establish completed allowance. Evidence: `workflow/hooks/hook-provider-adapters.mjs` (search: `adaptPreToolResult`); `test/unit/hook-provider-adapters.test.ts` (search: `preserves pre-tool blocking across provider schemas`).

**Recurrence 2026-10-12:** A parity extraction selected Git assertions with `--policy` while leaving the dangerous dispatcher active; root-fallback returned zero. Matching `GOAT_DENY_DANGEROUS_HOOK` restored smoke/full runs under both locales.

**Recurrence 2026-10-12 (negative control):** A later negative control guessed a nonexistent `echo hello` smoke input and failed before injection. Reading `run_smoke` supplied the actual `echo safe` assertion; the corrected control rejects failed acceptance while capturing complete divergence rows. Evidence: ~~`scripts/check-hook-parity.mjs` (search: `extractSelfTests`); `test/integration/hook-parity-reference.test.ts` (search: `divergence captures failed original assertions`)~~ (retired at commit `2cc5b6d2`); `src/hooks/policy-evaluation.mts` (search: `runPolicyEntrypoint`).

**Recurrence 2026-10-12:** A configured Stop probe omitted Codex's required `turn_id` and received an invalid-context block.

**Recurrence 2026-10-12 (clean Stop output):** After the payload was corrected, the probe received a clean silent exit 0 but incorrectly tried to parse JSON. Reading both branches corrected these two diagnostics: require native identity fields and compare empty streams for clean Codex Stop. The actual configured command then passed. Evidence: `workflow/hooks/hook-launch-runtime.mjs` (search: `readManagedStopContext`); `workflow/hooks/hook-provider-adapters.mjs` (search: `adaptCleanResult`).

**Recurrence 2026-12-20:** I tested a shell patch with a heredoc and required the opening marker to occupy its own line. Gruff then skipped a quoted patch that began on the command line. Replay both forms and check the selected paths. An added line starting with `++ ` can look like a file header. See `test/integration/gruff-code-quality-edit-attribution.test.ts` (search: `recognizes a quoted shell patch`).

---

## Lesson: A shipped-hook change needs every suite that runs the hook, and the pull request's CI

**Status:** active | **Created:** 2026-09-20 | **Incident count:** 7 | **Latest occurrence:** 2026-12-25
**Severity:** INTEGRATION
**Decision changed:** After changing a shipped hook's behaviour, search the tests for the hook's file name, run every matching suite, including slow-suite files, and read the pull request's CI result before the human gate.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** Before freezing the write allowlist, inspect the fixtures and assertions in every hook consumer for expectations the behavior change will affect. Include those files in scope before implementation. Named hook suites, `npm test` and preflight do not run the slow suite, where the installer tests execute the installed hook against fixtures. Run `command grep -rln '<hook file name>' test/` and run every file it lists, or the whole slow suite. A shared policy module is reached through the entrypoints that load it, and a test can build the file name from a variable, so also search for each entrypoint's bare name (`deny-dangerous`, not `deny-dangerous.mjs`). When the work sits on a pull request, check its latest CI result (`gh pr checks <number>`) at each handoff: a job that has failed since the change is evidence even when every local gate passed. Evidence anchor: `test/integration/setup-install.test.ts` (search: `runs the installed Gruff hook through a configured binaries override`).

**What happened:** A milestone taught the Gruff hook to respect a project's saved `enabled: false`. An installer test ran the installed hook in a freshly installed project, whose saved choice is off by default, and still expected analysis. That milestone and the next three ran their named Gruff suites, `npm test` and preflight, all green, while CI's `test-slow (5/5)` job failed on every commit of the pull request. The final milestone's release gate hit the same failure, and the user reported the CI job. The test now enables Gruff before running the hook and proves the hook stays quiet while the choice is off.

**Root cause:** Proof was chosen from the files the change was about, not from the files that run the changed script, and the pull request's own CI was never read.

**Recurrence 2026-12-25:** I tested trial versions of the hooks in scratch copies with 76 test files, picked by searching for module names. All but one known failure passed, and my notes called the versions tested. A later run of one planned command failed five generator tests that the search had missed. The complete fast suite then showed a new Gruff warning, and `npm run check:touched` showed a lesson that quoted a changed line. The complete fast suite takes under a minute here, so run it and `check:touched` before you call any version tested, scratch copies included. The generator tests use small projects without the guards. See `test/integration/hook-runtime-generation.test.ts` (search: `function addSources`).

**Recurrence 2026-12-20:** I regenerated Gruff while the Antigravity installer test was running. The installer detected a change to its preview inputs and stopped before writing. Finish generation before starting the installer suites. If a repair changes those inputs mid-run, repeat the suites with the generated files held steady. See `src/cli/install-command.ts` (search: `function revalidateManagedInstallPreview`) and `test/integration/setup-install-agent-matrix.test.ts` (search: `installs, repairs and converges duplicate deny rows`).

**Recurrence 2026-12-20:** I missed the Antigravity delivery test when grouping Gruff setup errors. The focused suites passed, but `npm test` failed because the test expected both filenames for one shared repair. Before changing how many findings a hook shows, check the provider tests for path assertions. Verify the skipped count and one example for a shared repair. When testing queue recovery, use distinct repairs so the reply must name every surviving path. See `test/integration/antigravity-hook-delivery.test.ts` (search: `delivers AGY feedback once per conversation`) and `src/hooks/gruff-code-quality.mts` (search: `prepareReplyFindings`).

**Recurrence 2026-12-07:** The Copilot hook-file drift check changed so that rows no goat-flow hook claims belong to the user. Scoping named one integration case whose meaning changed, found by reading only the drift test file named after the check. `npm test` then failed a unit test that calls `compareHooks` directly and still required a user's `printf user-hook` row to be drift. The user approved dropping that sub-case. For a change to what a check reports, also search `test/` for the check's function name before freezing scope. Evidence: `src/cli/audit/check-drift-hooks.ts` (search: `function compareCopilotHookConfig`) and `test/unit/audit-command/agent-deny-hooks-drift.test.ts` (search: `still reports changed policy commands and timeouts`).

**Recurrence 2026-11-05:** A binary-gap secret-blocking change was scoped before reading an existing scanner fixture. Both owning-suite runs passed 97 tests, but the broader scanner/recovery run failed one of 116: the coverage-only binary fixture embedded an AWS-shaped value and required no hazard finding. The corrected scanner detected it. Work paused for approval to align that fixture and record the missed consumer inspection. Keep coverage-only binary fixtures free of detectable secrets and assert token blocking in the dedicated regression suite. Evidence: `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `reports an oversized untracked file as incomplete`), whose token-bearing fixture is preserved at commit `d75152e8` and `test/integration/post-turn-safety-binary-gap.test.ts` (search: `binary coverage gaps cannot release secrets`).

**Recurrence 2026-10-30:** Two policy changes made the Node runtime inspect the native PowerShell tool and refuse more PowerShell forms it cannot read. Both were verified with the fast suite, focused policy tests, the full self-tests and preflight. A search for the changed modules' file names does not list `test/integration/deny-native-shells.test.ts`, which reaches them through the `deny-dangerous` and `deny-git-mutations` entrypoints and, on a pull request, runs only in the slow suite. It still expected the native PowerShell tool to be refused with a supported-shell route, and harmless `foreach` blocks, call-operator expressions, `.Invoke()` calls and an expandable string to be allowed. CI's `test-slow (5/5)` job failed six cases after both changes were committed, and the user reported it. The test now asserts the Node refusals and the owning-policy denials, prints a non-expanding string in the quoted-text case, and kept the frozen Bash reference expectations until that reference was retired. Evidence anchor: `test/integration/deny-native-shells.test.ts` (search: `refuses uninspected script blocks`).

---

## Lesson: Finalize extraction normalization before freezing parity outcomes

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Freeze capture normalization before building the reference corpus; changes require fresh original captures, not edits to saved expected messages.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Run the complete extractor after its last normalization change, reconcile assertion identities and exact per-locale inputs, then generate the corpus from those captures. Repeat the public extraction command before accepting the baseline. Keep failed reports and distinguish fixture-path normalization from changed policy messages.

**What happened:** The first parity corpus was built before the extractor changed an outside-project path from `$CWD` to `$FIXTURE0`. Fresh C and C.UTF-8 comparisons rejected the saved unavailable-fixture message. The approved rewind repeated all eight original captures and rebuilt the pair. Only fixture-root tokens changed in inputs and messages; assertion identities and verdicts were preserved. Bash also decoded six Unicode-escape inputs differently across locales, so IDs now follow assertions while the reference retains exact per-locale inputs. The working-tree check then rejected an actual U+200B in JSON; escaping it preserved the parsed reference values.

**Evidence:** ~~`scripts/check-hook-parity.mjs` (search: `captureProgram`, `caseRows`, `asserted message drift`); `test/integration/hook-parity.test.ts` (search: `saved pair binds every original case and both mirror bytes`)~~ (retired at commit `2cc5b6d2`). Structural controls passed while fresh extraction failed; pair consistency alone did not prove producer consistency.

---

## Lesson: Interpreter-pipe tests need flag-operand and producer-language controls

**Status:** active | **Created:** 2026-07-05

**Prevention:** Every interpreter-pipe exemption needs paired controls for (1) a flag operand that looks like a script path but is not positional code, (2) a real script path after that same flag, (3) producers that hide a download inside a group, a loop or another shell, and (4) a consumer that runs its input although it also names a program, such as `python3 - -c x`. Run those controls through the live dispatcher path before declaring the self-test enough. When a change loosens a rule, run hostile forms through the old and new guards and explain every decision that differs. Evidence anchors: `src/hooks/deny-dangerous/patterns-shell.mts` (search: `interpreterOptionAction`), (search: `isLocalDataPipeSource`), and `workflow/hooks/deny-dangerous/corpus.json` (search: `node require flag operand is not a script file`), (search: `sed output may feed an inline program`), (search: `local data pipe to node script after require flag`).

**What happened:** A review of the local-data-to-interpreter pipe fix found two gaps after the full self-test was green. `cat script.js | node --require ./package.json` returned exit 0 even though Node executed stdin as the program, because the classifier treated the path-shaped `--require` operand as a script file. `printf x | sed '1e echo SED_EXECUTED' | python3 -c ...` also returned exit 0 while the producer executed a command, because `sed`/`awk` were included in a "read-only producer" allowlist.

**Root cause:** The added grammar matrix covered bare interpreters, `-`, `/dev/stdin`, `python -m`, non-path flag values, downloader latching, and script-file allows, but it did not include path-shaped interpreter flag operands or command-capable producer languages. The test corpus proved the intended examples, not the edges where "path-shaped" and "read-only" assumptions break.

**Recurrence 2026-12-25:** That revision widened the interpreter pipe rule and marked the `sed` and `awk` producer rows as allowed. The planned rule only checked whether a stage's own program was a downloader. A probe on a scratch copy showed that a `for` loop, braces, `bash -c`, `xargs` or an `if` block around `curl` would then pass, although all were blocked before. The saved cases did not contain any of these forms. See [the producer check in the reviewed revision](https://github.com/blundergoat/goat-flow/blob/ed6a00cbc5bdea1b9c9fdcbdf270b5b8ef8cc3e0/src/hooks/deny-dangerous/patterns-shell.mts) and `workflow/hooks/deny-dangerous/corpus.json` (search: `loop of downloads into a named script`). The same change allowed an exported `GIT_CONFIG_GLOBAL=/dev/null`. A later `for` or `declare` could then point Git at any config file, while all 2,398 saved cases passed. Comparing the old and new guards on 43 hostile commands found it. See [the config exemption in the reviewed revision](https://github.com/blundergoat/goat-flow/blob/ed6a00cbc5bdea1b9c9fdcbdf270b5b8ef8cc3e0/src/hooks/policy-git.mts). Those 43 varied the producer and the Git setting, not the interpreter's own arguments. After every check had passed, a second review varied those too and found that `ssh host cat f.py | python3 - -c x` ran the remote file. Loosen a rule only after varying every part of the command it accepts. See [the stdin check in the reviewed revision](https://github.com/blundergoat/goat-flow/blob/ed6a00cbc5bdea1b9c9fdcbdf270b5b8ef8cc3e0/src/hooks/deny-dangerous/patterns-shell.mts).

---

## Lesson: Check disposable fixtures before deriving capture packets

**Status:** active | **Created:** 2026-11-05 | **Evidence:** OBSERVED
**Incident count:** 2 | **Latest occurrence:** 2026-11-11
**Decision changed:** Before deriving a capture round, check every disposable fixture root, isolated provider copy and pinned input across all groups before saving the first packet.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:** Treat paths in a prior packet as historical claims until their current existence and hashes are checked. Inventory every group first. Missing temporary roots need a bounded restoration scope before packet checks or native readiness; never interpret them as an empty installed project. Include the global-install pin even when the capture runs from an isolated binary. Select validation by the packet protocol: a Stop-only readiness record can differ from an ordinary provider record. Check these inputs before constructing the new batch.

An inventory goes stale. Repeat it for every pending group immediately before each session, run a screen parser against a saved screen from the pinned provider version before relying on it, and choose the check that matches the fixture's current stage.

**What happened:** Capture preparation saved seven provisional Windows child packets before reaching the first missing WSL root. All nine WSL fixture roots and one isolated provider copy had disappeared from temporary storage. The retained archived provider binary still matched its prior hash, but restoring the roots required new agent configurations outside the write allowlist. Work stopped before any live session or external write.

**Evidence:** The source CLI dry run also refused the absent target with ENOENT. The guard is owned by `src/cli/install-command.ts` (search: `Policy choices or ownership files could not be read safely`); its dry-run branch returns before installer side effects (search: `A dry-run reports the exact managed-template result`).

**Recurrence 2026-11-11:** Three days after a recapture round's packets were built, the remaining WSL sessions stopped on inputs the first inventory had covered but nothing had rechecked. A later commit changed a review module, so four generated CLI files no longer matched the pins in every pending packet. Codex had updated to 0.167.0, which stopped three rows at the version check. One provider's status screen printed a model label its readiness parser could not read. They took two approved metadata updates before the sessions could start. A pre-preparation host check was also run against a fixture that was already prepared, and it reported the approved scanner as drift. The capture committed in `d7f7a298` recorded Codex CLI 0.167.0 for WSL PreToolUse. The current registry records the later capture in `src/cli/hook-provider-captures.ts` (search: `providerVersion: "0.169.0"`).

## Lesson: Derive capture operator inputs from the packet, not from memory

**Status:** active | **Created:** 2026-11-11 | **Evidence:** OBSERVED
**Incident count:** 4 | **Latest occurrence:** 2026-11-16
**Decision changed:** Before sending a digest or attestation to a capture controller, compute it from the bound packet with a checked helper, and start the dependent command only after that check reports success.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** A capture controller validates operator input against its packet: the bundle digest, model descriptor, hook counts and hook owners must match exactly. Values typed from memory fail on the first field that differs, and a failed no-task readiness session still uses up its evidence path. Read digests from the approved artifact. Build an attestation with a helper that checks the rendered screens against the packet and then derives every field from it. Rehearse an input driver against saved screens before the live session. When commands run as separate tool calls, a failed call does not stop the next one, so confirm each result before issuing the command that depends on it.

**What happened:** During a Codex Stop recapture on WSL, a read-only command was first issued with a remembered bundle digest and was refused.

**Recurrence 2026-11-11 (model attestation):** A no-task readiness session then failed its attestation by sending the model name without its reasoning-effort suffix.

**Recurrence 2026-11-11 (hook-owner attestation):** A second readiness session left out the hook owners. Neither session submitted a task and the single live attempt stayed unused, but each failure needed a new evidence path and a new approval. A helper that derives the attestation from the packet, and a driver rehearsed against the saved screens, completed readiness on the next attempt.

**Recurrence 2026-11-16:** An operator-written transport-check summary gave its run time as an estimate from memory, which placed it before the rehearsal. The controller's own output file showed it ran in packet order. Because the summary was create-only evidence, the correction went into the review ledger. Take any time or digest in operator-written evidence from the artifact itself.

**Evidence:** The Codex WSL Stop row is maintained in `src/cli/hook-provider-captures.ts` (search: `caseId: "C15"`). Later recaptures replace its timestamp and receipt hashes, so use the case ID when citing the maintained row.

## Lesson: Test a guard that trusts shell text against real Bash, including a second shell

**Status:** active | **Created:** 2026-12-25 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a guard starts to trust a value it reads from shell text, compare its decisions with real Bash before saving the cases, and try each form where another shell runs the command.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2026-12-26

**Prevention:** Compare both guard versions on generated commands. Run allowed cases in Bash with a PATH containing only stubs. Log the arguments to `rm` and check every target. Stub `bash`, `ssh`, `watch`, `env` and `sudo` to catch variables a child shell never receives. Include Bash-managed names such as `PWD` and `REPLY`. Evidence: [the retired variable check in the reviewed revision](https://github.com/blundergoat/goat-flow/blob/ed6a00cbc5bdea1b9c9fdcbdf270b5b8ef8cc3e0/src/hooks/policy-segments.mts), `workflow/hooks/deny-dangerous/corpus.json` (search: `whole list with the assignment runs in the background`), (search: `outer shell expands the name before the inner one sets it`).

**What happened:** All saved cases and owning tests passed when the delete rule accepted variables set once to a `/tmp` path. Random inputs exposed a background assignment and quotes hiding use before assignment. Review found four more gaps in an `ssh` heredoc, quoted `watch`, `bash -c` with unescaped `$T`, and `trap` running a variable. A second review caught `PWD=/tmp/work; cd /; rm -rf "$PWD/etc"`. The search missed this in 195,000 commands with plain names. Adding special names exposed 47 bypasses.

**Later incidents:** Each search missed a different shell form.

- **Recurrence 2026-12-25, a reader shared by many rules:** To see the `push` in `git -C $(git rev-parse --show-toplevel) push`, I made the shared word reader keep `$(...)` whole. A grid judged by the old and new guards showed 50 forms newly allowed, such as `cat $(echo server.key x)`, because the key file rule had found the name only when the value was split. Mix every wrapper, command and value in one grid. For each changed decision, ask the old guard about the same command with a plain word in place of the value and without the wrapper. The two answers must match. Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `key file name inside a value`).
- **Recurrence 2026-12-25, a search that looks in one place:** A random search of about 90,000 commands put the risky command only after the quoted text, so it missed `echo $((rm -rf /etc; echo "$(echo "it's")") )`. A review found six forms with a variable, wrapper or heredoc in front. With those added, it found 1,653 misses. Before you trust "none missed", check that the search puts every kind of text before, inside and after the risky command, and that it finds a known bug put back in a scratch copy. Evidence: `test/unit/hook-policy-segments.test.ts` (search: `ends an open quote at the line that closes a heredoc`).
- **Recurrence 2026-12-25, a fix that never finishes:** A trial fix read the word after `case` twice, so each nested list doubled the work: 18 nested lists went from 0.2 ms to over 60 seconds. When text is read twice, time the nested form at several depths. Evidence: `src/hooks/policy-words.mts` (search: `function endSpanCaseWord`).
- **Recurrence 2026-12-25, a line split inside an inner shell:** The guard stopped joining lines that end in a backslash inside single quotes, but in `bash -c 'ls; \` with `git push` on the next line, the inner shell joins them. After a change to how lines or quotes are read, split each saved blocked command with a backslash and a line break, then compare both guards. Evidence: `src/hooks/policy-heredoc.mts` (search: `export function joinPolicyContinuedLines`).
- **Recurrence 2026-12-26, two readers that count differently:** `xargs` still counted its options with the old reader but skipped them with the new one. `xargs -P $(getconf _NPROCESSORS_ONLN) -n 1 rm -rf` became allowed, because the guard took `-n 1` for the command. My grid gave `xargs` no such option, and a review found 54 forms. When a reader changes, check that counting and skipping use the same one in every caller. In the grid, give each wrapper an option with a value and another option after it. Evidence: `src/hooks/policy-words.mts` (search: `export function stripPolicyXargsPayload`), `workflow/hooks/deny-dangerous/corpus.json` (search: `looked-up value: xargs option before another option`).
- **Recurrence 2026-12-26, text that only looks like the new form:** `case` patterns began to accept `$(...)`. About 99,000 random commands with real lists showed no loss, yet `( $(fetch) | sh )` became allowed, because it looked like a pattern. The fix still missed 249 forms with `}` or `then` after the bracket. Also search text that Bash reads as something else, followed by each word that can end a block. Evidence: `test/unit/hook-policy-syntax.test.ts` (search: `never starts a command`).
- **Recurrence 2026-12-26, commands on both sides of a bracket:** Two trials passed the planned cases. One blocked `zsh | bash )` in a loop. One missed `eval` in `if (x) then eval ls; fi`. Vary spaces and newlines, test both sides and pipe into the list. Evidence: `test/unit/hook-policy-evaluation.test.ts` (search: `checks a one-word command in parentheses`), (search: `keeps shell names in case patterns`).

**Root cause:** Each saved case came from a form that its author had already thought of. The rule also treated one command as one shell, although parts of it can run in a shell where the variable has no value.
