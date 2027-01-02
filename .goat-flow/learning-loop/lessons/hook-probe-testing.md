---
category: hook-probe-testing
last_reviewed: 2027-01-02
---

**Scope:** Driving a hook with realistic input - per-agent payload shapes, registered-path smokes, and grammar probes that catch false positives. Reproducing a probe through the exact sandbox, child-process and hosted-environment boundary is [hook-probe-sandbox.md](hook-probe-sandbox.md). The script under test is [hook-script-authoring.md](hook-script-authoring.md). What a run proves about a provider is [hook-support-evidence.md](hook-support-evidence.md).

## Lesson: Test the reason for a refusal when two explanations fit

**Status:** active | **Created:** 2027-01-02
**Decision changed:** Before recording new guard messages, check a blocked command with a second cause and one with a misleading name.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** Remove the suspected cause and check whether the remaining command would pass. Keep a case where it still fails. For API advice, put the endpoint name in a repository path and check that an explicit write still gets the write warning.

**What happened:** Both guards blamed a heredoc even when the commands after it exceeded the limit on their own. The GitHub guard also suggested quoting the path for a REST write to a repository named `graphql`. All those commands stayed blocked, so comparing decisions alone missed the bad advice.

**Root cause:** The first check treated any change in the segment count as proof that the body caused the refusal. The second looked for `graphql` anywhere in the command. The controls are in `test/unit/hook-policy-evaluation.test.ts` (search: `Removing the body changes the count`) and `test/unit/hook-policy-github.test.ts` (search: `repos/user/graphql/issues`).

---

## Lesson: Copilot JSON hook probes must use Copilot-shaped payloads

**Status:** active | **Created:** 2026-06-07 | **Incident count:** 3 | **Latest occurrence:** 2026-10-16
**Severity:** INTEGRATION

**Decision changed:** Copy the provider's exact event shape and serialize command text at every JSON layer before interpreting a probe result.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** To probe the Copilot path by hand, send a Copilot-shaped payload on stdin to the installed hook, `node .goat-flow/hooks/deny-dangerous.mjs`, without `--check`. Save the payload in a file and redirect it with `<`, so the command under test only ever exists as JSON data. Run a denial and a harmless control with the same shape:

| Payload | Expected result |
|---|---|
| `{"toolName":"bash","toolArgs":"{\"command\":\"chmod 777 file\"}"}` | Exit 0. One JSON object with `permissionDecision` set to `deny` and a reason that starts `Policy destructive:`. |
| `{"toolName":"bash","toolArgs":"{\"command\":\"git status --short\"}"}` | Exit 0 and no output. |

A refusal because the hook could not start does not count as the denial. Evidence anchors: `src/hooks/policy-input.mts` (search: `detectPolicyOutputMode`) and `workflow/hooks/deny-dangerous/corpus.json` (search: `expect_copilot_block`).

Use a JSON serializer instead of interpolating command strings into provider events.
Include quoted command bodies in deny and allow controls, then require one complete response object.
Bind reply assertions to the exact provider/event renderer; terminal Stop warnings and policy coverage reports use different text.

**What happened:** A cross-version no-jq probe set an invented JSON-mode switch and called the hook's direct-check interface. That produced stderr and exit 2; the real Copilot-shaped payload returned a JSON denial through the host's expected exit path.

**Root cause:** I invented an output-mode environment switch instead of reading how the hook detects its output mode and the existing self-test helper. Copilot JSON mode is selected from payload shape (`toolName` / `toolArgs`), and Copilot denials intentionally exit 0 so the host can consume the JSON decision.

**Recurrence 2026-09-27:** A new Antigravity conditional-command test failed because the helper inserted unescaped double quotes into JSON.
The same command returned the correct deny response when serialized with the documented `toolCall.args.CommandLine` shape.
The Copilot and Antigravity command helpers now serialize their payloads; paired controls retain quoted commands and require one response.

Evidence: `workflow/hooks/deny-dangerous/corpus.json`
(search: `expect_copilot_block`, `expect_antigravity_block`, `quoted conditional deletion`, `conditional output returns one Antigravity allow`).

**Recurrence 2026-10-16:** A native Stop-boundary test expected Codex's `coverage none` warning phrase in an Antigravity policy reply. Its renderer correctly reported completed/skipped counts and `(none)`. Reading that owner and correcting the assertion cleared the failure without a runtime change. Evidence: `workflow/hooks/hook-provider-adapters.mjs` (search: `renderHookResultMessage`).

---

## Lesson: Configured hook smoke must verify the registered guard path

**Status:** active | **Created:** 2026-05-27 | **Incident count:** 15 | **Latest occurrence:** 2026-12-26
**Severity:** INTEGRATION

**Decision changed:** Treat configured replay as a safe-and-dangerous semantic matrix, and make mocks identify the command boundary rather than infer it from call order.

**Trigger phase:** VERIFY

**Prevention:** Verify configured guard replay as well as direct self-tests. Run safe and dangerous payloads from each audited cwd, require policy-specific denial text, reject hidden script paths, and fail on exit 126/127. Branch test doubles on payload and command shape, never spawn order. Build single-axis drift fixtures from the canonical command, then grep renamed outcomes and rerun their message assertions. A non-empty `unsupportedAgents` reason means unsupported. Protocol seams keep legacy commands and files unchanged; support changes update writer and installer atomically. Test both launcher decoding and startup output when a generated mode changes, and update replay payloads and classifier patterns when launcher input or reply wording changes. Classify a managed reply by its outcome label before any free-text detail, and replay unavailable and ended-retry replies as well as findings. Evidence anchors: `src/cli/audit/check-agent-deny-runtime.ts` (search: `configuredRuntimeProbes`) and `test/unit/audit-command/agent-deny-hooks.test.ts` (search: `hides the script path in shell text`).

**What happened:** A configured-hook review found that audit and preflight smoke tests launched hook scripts directly, so they could pass even when an agent config contained a stale command string or a command shape that exited before the hook started. The fix parses `.claude/settings.json`, `.codex/hooks.json`, `.agents/hooks.json`, and `.github/hooks/hooks.json`, requires an exact configured guard script path, then runs that script with runtime-shaped safe and dangerous payloads.

**Root cause:** The verification target was the hook file, not the runtime contract. That missed stale paths, executable-bit loss, and shell-substitution assumptions before guard code could run.

**Recurrence 2026-08-09:** Expanding configured replay from one dangerous probe to safe-plus-dangerous exposed two mocks that returned a deny result for every spawn. The first correction encoded a fixed call count and failed again because its implicit project path did not create the expected descendant replay. The fixture was rewound to distinguish the configured launcher from the later direct `bash` replay by semantic command shape. Evidence anchor: `test/unit/audit-command/agent-deny-hooks.test.ts` (search: `configuredRuntimeProbeCalls`).

**Recurrence 2026-08-09 (drift fixture):** The timeout-drift test changed `60` to `90` and expected a pass, but its direct `bash test/fixtures/hooks-bash/.goat-flow/hooks/post-turn-safety.sh` command was independently stale under the new command-identity contract. Rebuilding the fixture from `buildAgentHookCommand` and mutating only the timeout restored a true single-axis test. Evidence anchor: `test/integration/audit-drift-checkdrift-hook-templates.test.ts` (search: `postTurnSafetySpec`).

**Recurrence 2026-08-09 (outcome wording):** The comment and naming pass changed the user-visible probe outcome from `safe allow` to `allow`, but one focused assertion still matched `safe`. The audit suite caught the stale contract before final proof. Evidence anchor: `src/cli/audit/check-agent-deny-runtime.ts` (search: `expectedOutcome`).

**Recurrence 2026-08-10:** A recursive self-test created a fixture repository but invoked its hook from the framework working directory, so it scanned the wrong checkout. Resolve the hook path, enter the fixture, then invoke it. Evidence: `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `The recursive hook resolves the current project`).

**Recurrence 2026-08-09 (support metadata):** A matrix-helper refactor treated `unsupportedAgents` like a boolean map and compared its values with literal `true`; the registry actually stores non-empty reason strings. Cross-agent install tests then expected Codex Gruff and Antigravity/Copilot post-turn hooks to install. Evidence anchor: `test/unit/hook-registrar.test.ts` (search: `hookSpec.unsupportedAgents?.[agent.id]`).

**Recurrence 2026-08-09 (namespaced launcher mode):** Generated commands moved from one-word response modes to a six-field delivery contract, but the startup bootstrap still matched only the legacy words. Registrar fixtures then showed Claude Gruff, Antigravity policy, and Copilot policy startup failures all falling through to the generic policy response. Decoding the generated provider and response kind before choosing startup output restored each user-facing contract. Evidence anchors: `src/cli/server/agent-hook-command.ts` (search: `hasNamespacedResponseMode`) and `test/unit/hook-registrar.helpers.ts` (search: `assertHookUnavailableResponse`).

**Recurrence 2026-08-09 (partial hook propagation):** A dormant adapter changed legacy commands and file lists before installer propagation, so the cross-agent matrix passed only 1 of 13 cases. Protocol-gating adapter loads and namespaced modes restored 12; deferring a separate Antigravity support removal restored 13 of 13. Evidence anchors: `src/cli/server/agent-hook-command.ts` (search: `legacyHookLaunchMode`), `src/hooks/hook-launch.mts` (search: `LEGACY_HOOK_DEADLINES_MS`).

**Recurrence 2026-08-10 (standalone protocol precedence):** The TypeScript writer chose Gruff before provider policy, while the standalone installer checked Copilot first. The matrix passed 43 of 44 cases until precedence matched. The generated contract now removes that second decision. Evidence anchors: `src/cli/server/agent-hook-command.ts` (search: `responseKind === "gruff"`).

**Recurrence 2026-08-16 (overbroad execution sentinel):** The first static-audit regression test counted every `spawnSync` call as target hook execution. A fixed read-only `git rev-parse --show-toplevel` from hook-state inspection made the safe implementation fail `1 !== 0`. Narrowing the sentinel to calls carrying a provider-shaped hook payload separated configured-launcher probes from unrelated bounded subprocesses. Evidence anchor: `test/unit/audit-deny-runtime-flag.test.ts` (search: `GOAT_HOOK_SMOKE_PAYLOAD`).

**Recurrence 2026-08-16 (implicit runtime fixture):** After audit omission became static, the full suite found three configured-launcher drift cases that still expected runtime evidence from a context with no evidence level. The production guard correctly returned no runtime finding; the runtime-focused fixtures now opt into `full` explicitly through `makeRuntimeCtx`, while later template-only fixtures retain the static default. Evidence anchor: `test/unit/audit-command/agent-deny-hooks-drift.test.ts` (search: `makeRuntimeCtx`).

**Recurrence 2026-10-03 (Stop input contract):** The managed Codex Stop launcher began rejecting a Stop without `turn_id` as `input-invalid` before its scanner ran, but the configured-replay probes still sent no `turn_id`. The classifier then read the launcher's exit-0 block reply as `clean`, so the valid probe passed without a scan and the wrong-event probe failed. The only Codex post-turn replay test was Windows-gated, so Linux runs stayed green while CI `windows-hook-contracts` failed on three consecutive pushes to PR #67; that gate is now removed. Run a gated test's body on the local platform before trusting a green local suite. Evidence anchors: `src/cli/hooks-configured-runtime-evidence.ts` (search: `POST_TURN_HOOK_SCENARIOS`), (search: `never records a clean scan`), and `test/integration/hook-effective-state.test.ts` (search: `replays Codex Stop results without expiring provider proof`).

**Recurrence 2026-10-03 (reply wording):** An independent review of that fix found the older finding pattern `post-turn-safety: .* at ` still ran before the new unavailable rule and matched the launcher's `Output: at least 70000 stdout` byte counts. A reply from a scanner that never ran therefore passed the valid probe as a finding. The classifier now reads the `post-turn-safety: UNAVAILABLE`, `INCOMPLETE` or `BLOCK` label before free text, and a Linux test drives a real envelope overflow through a `bash` wrapper on PATH. Evidence anchors: `src/cli/hooks-configured-runtime-evidence.ts` (search: `Match whole labels and phrases only`) and `test/unit/hooks-runtime-evidence.test.ts` (search: `fails a Codex Stop hook that never delivers a scan`).

**Recurrence 2026-10-17 (native caller controls):** A missing evaluator fails the first allow probe, before the blocked probe. The next control rewrote settings but reused createFS's cached reads. Assert the failed policy without pinning probe order, and create a fresh filesystem snapshot after fixture mutations. Evidence: `test/integration/hook-native-audit-discovery.test.ts` (search: `const context=()=>`) and `src/cli/facts/fs.ts` (search: `createCachedReadFile`).

**Recurrence 2026-12-26 (registered Claude refusals):** Four lifecycle tests treated any exit 0 as an allow. The enabled guard now gives Claude a JSON denial at exit 0, while a disabled guard returns empty stdout. Assert both the status and the reply after Sync. A throwaway install also needed the shared policy-state module and its YAML dependency to reach the guard. In a separate corpus check, eight rows changed working directory and lost the relative guard path. Resolve the evaluator against the framework root before setting the fixture's working directory. Evidence: `test/integration/hook-command-spawn-matrix.test.ts` (search: `assertSavedDenial`) and `workflow/hooks/policy-corpus.mjs` (search: `materializePolicyRow`).

The replay also found that unreadable Git commands still reported `Policy destructive:` because the first refusal prefix was accidentally converted to a number. Typechecking caught the same error. Assert the `Policy unchecked:` label as well as the cause in `test/unit/hook-policy-evaluation.test.ts` (search: `native PowerShell decisions`). During review, the configured audit accepted a repository refusal for a secret-file probe. Check the category expected for each command in both reply formats. The regression is in `test/unit/audit-deny-runtime-flag.test.ts` (search: `wrong policy category`).

Finish regenerating the hooks before running the upgrade and Sync suites. Regeneration overlapped preflight during this review, and Sync rejected a change to the hook files between review and installation. The check is in `src/cli/server/hook-operation.ts` (search: `admitted.confirmationIdentity() !== reviewed.confirmationIdentity()`). The runtime cases still passed when a plaintext-store rule lost its static audit signature. Check the packaged hook too, using `test/unit/audit-command/hook-facts.test.ts` (search: `detects current deny hook secret coverage`).

## Lesson: Hook parser regressions need false-positive grammar probes

**Status:** active | **Created:** 2026-05-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 10 | **Latest occurrence:** 2026-12-27

**Decision changed:** Test native conditions and both branches before replacing broad word matching with executable-verb checks.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** For shell hooks, build regression matrices from valid per-command grammar and common inert syntax, not only incident strings. Record whether every short or long option is standalone, consumes one or more values, accepts an equals or attached value, supplies the primary expression, or reads a file. Include CLI subcommands that collide with shell keywords, unquoted comments, quoted `#`, jq/yq dotted queries, and filename controls such as `private.key`, `deploy.pem`, and `prod.pfx`. Evidence anchors: `workflow/hooks/deny-dangerous/corpus.json` (search: `powershell double-dash command remove-item`), (search: `git --git-dir push`), (search: `jq bundled raw filter file`), and (search: `yq eval subcommand key query`).

For native shells, pair conditional deletions and publications with harmless branches, printed scripts and unevaluated script blocks.
Check same-line and multiline headers, nested and alternate branches, commands before and after the conditional, and parent-process denial propagation.
Keep the literal-producer and protected-operand controls green; a broad destructive-word scan would reintroduce false positives.
Preserve script blocks before splitting their separators, inspect executable bodies, and pair output-only blocks with nested invocation controls.

**What happened:** A parser-hardening pass found missing PowerShell and Git option forms plus false positives for shell comments and dotted query syntax.

**Root cause:** The tests covered obvious dangerous strings and a few equals-valued options, but not valid long-option space forms, shell comments, or dotted query syntax that resembles key-file extensions.

The recurring mistake is proving the reported spelling without testing nearby executable and inert forms. The incident ledger retains each distinct boundary:

- **Recurrence 2026-12-27:** A new check for uncertain wrapper arguments also refused a shell forwarding a literal `git status` invocation. The full policy corpus caught the regression. Verify the caller's known argument list before refusing a forwarding form. See `src/hooks/policy-evaluation.mts` (search: `function commandStringBody`) and `workflow/hooks/deny-dangerous/corpus.json` (search: `selftest-deny-git-mutations-660dc6dd9f6f3af8-1`).
- **Recurrence 2026-08-19:** jq bundles and yq options bypassed file checks, while `yq eval` was mistaken for shell evaluation. Nine of 463 RED cases failed; the corrected corpus passed 470. Evidence: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-paths.sh` (search: `yq auto-detects whether a positional token is an expression or a file`), `src/hooks/deny-dangerous/patterns-shell.mts` (search: `checkDestructiveSegment`), and `workflow/hooks/deny-dangerous/corpus.json` (search: `jq literal key-looking string argument`), (search: `jq bundled raw filter file`), (search: `yq eval subcommand key query`).
- **Recurrence 2026-09-18:** Quoted Git flags bypassed checks while printed interpreter operators were denied; 17 RED assertions covered the missing quoting and interpolation boundaries. Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `git alias quoted hard-reset argument`), (search: `Perl printed qx operator text`), (search: `Ruby percent-x in executable string interpolation`). Current-installed upgrade fixtures also caught Git protection becoming off during Sync: `test/integration/hook-effective-state.test.ts` (search: `preserves a missing Git choice during current-installed`).
- **Recurrence 2026-09-18:** Sync retained a YAML anchor, but toggles and direct saves removed it and broke references. Validate every writer, unrelated settings and repeated preparation; finish learning edits before the final index check. Evidence: `src/cli/config/writer.ts` (search: `replaceTopLevelHooksBlock`, `retainHooksAnchor`) and `test/unit/config-writer.test.ts` (search: `keeps hook anchors usable during an ordinary`). The extracted helper also restored the enforced complexity budget.
- **Recurrence 2026-09-26:** A dynamic-directory alias denial blocked ordinary credential helpers; only the dangerous-hook full suite caught it. Evidence: `src/hooks/deny-dangerous/git-command.mts` (search: `hostedDirectoryUnknown`) and `workflow/hooks/deny-dangerous/corpus.json` (search: `ordinary Git credential helper receives a Git prefix`).
- **Recurrence 2026-09-27:** Native-shell coverage passed while PowerShell option abbreviations and its implicit command form bypassed Git checks, and printed `Remove-Item` text was denied. Eight added RED assertions failed before the host parser recognized those forms and destructive checks used decoded command verbs. Native Windows output-only probes confirmed the option grammar without executing a write. Two later path regressions exposed backslash-qualified hosts missing dispatch and losing separators during a second decode. Evidence: `test/integration/deny-native-shells.test.ts` (search: `PowerShell host argument forms`, `Windows executable path`), `src/hooks/policy-syntax.mts` (search: `findPolicyNativeShellCommand`), and `workflow/hooks/deny-dangerous/corpus.json` (search: `PowerShell printed destructive verb`), (search: `Windows cmd executable path publication`).
- **Recurrence 2026-09-27:** The executable-verb correction passed direct-command tests but let conditional PowerShell and cmd deletions through.
  The initial focused run failed 15 of 17 tests; quoted scripts and unevaluated script blocks already passed and had to remain available.
  The parser now exposes conditions and branches before Bash normalization and keeps provider denials in the parent process.
  A later allow control caught a false block when PowerShell's opening brace followed a newline; the paired multiline cases now cover that boundary.
  Evidence: `test/integration/deny-native-shells.test.ts` (search: `Native shell conditionals`),
  `src/hooks/policy-syntax.mts` (search: `findPolicyNativeConditionalCommands`), and
  `workflow/hooks/deny-dangerous/corpus.json` (search: `PowerShell conditional deletion`), (search: `literal producer`).

- **Recurrence 2026-09-27:** Review found deletion and publication allowed inside a piped `ForEach-Object` block; the `%` alias also passed.
  Eight of ten new focused tests failed, including an inert `Write-Output` block whose semicolon was treated as an executable separator.
  Shared parsing now preserves block boundaries and inspects executable bodies through either policy.
  Follow-up probes caught output flags, labels and multiple inert blocks being denied; direct output arguments now stay data while nested expressions remain inspected.
  Evidence: `test/integration/deny-native-shells.test.ts` (search: `PowerShell executable script blocks`),
  `src/hooks/policy-segments.mts` (search: `findPolicyNativeScriptBlockCommands`), and
  `workflow/hooks/deny-dangerous/corpus.json` (search: `PowerShell executed script-block deletion`).
  All probes classified text; none executed the proposed deletion or publication.

- **Recurrence 2026-09-27 (review):** Running the HEAD and working-tree hooks over one probe matrix found seven Windows deletions that HEAD denied now passing.
  Examples were `cmd /c "call del ..."`, `for ... do del` and `Microsoft.PowerShell.Management\Remove-Item`; Git publication also passed through
  Bash-style escapes, cmd single quotes, unknown cmd and WSL switches, plain `wsl` operators and printed script blocks.
  Harmless echo probes on the real `cmd.exe`, `powershell.exe` and `wsl.exe` confirmed each host's grammar before the fix; the existing native-shell suite had passed while every shape got through.
  Before trusting an executable-verb check, run both builds over launch keywords, host escapes and quotes, unknown switches and unquoted Windows paths.
  Evidence: `src/hooks/policy-segments.mts` (search: `findPolicyNativeLaunchedCommands`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `host_escape_character`),
  `workflow/hooks/deny-dangerous/corpus.json` (search: `cmd call deletion`), and
  `test/integration/deny-native-shells.test.ts` (search: `Native host grammar`).

## Lesson: Normalize agent hook payload variants before field access

**Status:** active | **Created:** 2026-05-26 | **Incident count:** 3 | **Latest occurrence:** 2026-12-26
**Severity:** CORRECTNESS

**Decision changed:** Keep native filenames intact. For a search, check what each filename filter selects under the supplied roots, then verify the reply reaches the provider.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** For hook payload parsing, normalize variant fields first, then read subfields. Keep self-tests for every registered agent payload shape in `workflow/hooks/deny-dangerous/corpus.json` (search: `expect_copilot_block`), (search: `expect_antigravity_block`) and run the full self-test after every extractor edit. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `def extract_command(value)`) and `workflow/hooks/deny-dangerous/corpus.json` (search: `expect_antigravity_secret_file_block`).

**What happened:** While adding Antigravity hook payload support, I changed the guardrail jq extractor to read `.toolArgs.command` directly. Copilot can send `toolArgs` as a JSON string, so jq errored before reaching the `fromjson?` fallback. `bash test/fixtures/hooks-bash/workflow/hooks/deny-dangerous.sh --self-test=full` caught three Copilot deny regressions before the change shipped.

**Root cause:** I added a new agent payload shape without first normalizing the existing polymorphic field shape shared by another agent. The fallback was present, but the earlier direct field access made it unreachable for string payloads.

**Updated 2026-06-05:** The same parser gap recurred for file-tool paths instead of shell commands: jq normalized stringified Copilot `toolArgs` for `command`, but the path extractor did not parse stringified `path` / `file_path`. Safe non-bash payloads such as Copilot `view README.md` returned deny JSON until `extract_path` normalized object and string forms. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `def extract_path(value)`) and `workflow/hooks/deny-dangerous/corpus.json` (search: `stringified non-bash file read`).

**Recurrence 2026-12-26:** The hook treated a filename as shell text. It refused `mkfs.md` and missed a protected path after `#`. It also refused Copilot searches that supplied `paths`. Adding these branches directly to `readPolicyRequest` exceeded its lint limit. Keep intake separate from `src/hooks/policy-input.mts` (search: `function providerRequest`) and exercise both argument encodings in `test/unit/hook-policy-evaluation.test.ts` (search: `checks every Copilot search folder`).

Keep the literal filename in the test. In `docs/guardrails.md` (search: `### Protected files`), describe the behavior. Preflight treated the bare Markdown filename from that test as a missing document.

## Lesson: Hook write-block tests must vary valid CLI grammar

**Status:** active | **Created:** 2026-05-20

**Prevention:** For hook rules that classify write-capable CLI commands, build the regression set as a grammar matrix before mirror fanout: direct incident form, global flags before topic, inherited flags after topic, short flag forms, shell wrappers, pipeline consumers such as `xargs`, write-method API forms, and read-only allow controls. Evidence anchors: `src/hooks/deny-dangerous/github-command.mts` (search: `isGhWriteOperation`), `workflow/hooks/deny-dangerous/corpus.json` (search: `gh issue comment`).

**What happened:** The first GitHub CLI write-block fix covered the reported `gh issue comment ... --body-file ...` command, `gh api` writes, direct read-only controls, and one pre-topic `--repo` form. A follow-up review still found valid write shapes returning exit 0: `gh issue --repo owner/repo comment 64620 --body hi` and `printf '%s\n' body | xargs -I{} gh issue comment 64620 --body {}`.

**Root cause:** I tested the incident shape and a few nearby commands, but not the CLI grammar surface. GitHub CLI accepts inherited flags after the topic, and shell pipeline consumers can move the real command behind a wrapper such as `xargs`.

**Note (2026-06-02):** ADR-028 was amended to allow `gh issue comment` and `gh pr comment` through the hook (other `gh` writes still blocked). The specific block this lesson originally described no longer applies to comments, but the methodological lesson - test the CLI grammar matrix, not only the incident command - stands. The grammar matrix in the self-test now covers both blocked (`gh pr review`, `gh workflow run`, `gh api ... -X POST -f body=...`) and allowed (`gh issue comment`, `gh pr comment`) cases, so the prevention rule still has live coverage.
