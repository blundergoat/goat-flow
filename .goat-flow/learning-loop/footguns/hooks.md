---
category: hooks
last_reviewed: 2027-01-02
---

**Scope:** Hook runtime delivery, provider result adapters, and policy-module correctness. Stop recovery lives in [hook-stop-recovery.md](hook-stop-recovery.md); execution cost and performance live in [hook-performance.md](hook-performance.md); scanner blind spots in [hook-scanning.md](hook-scanning.md); install, launch, registration, and config-drift plumbing in [hook-installation.md](hook-installation.md); the `deny-dangerous` policy parser in [deny-shell.md](deny-shell.md), [deny-secrets.md](deny-secrets.md), and [deny-writes.md](deny-writes.md).

## Footgun: Inspecting process.stdin before a synchronous read makes pipes nonblocking

**Status:** active | **Created:** 2026-10-20 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Use `node:tty.isatty(0)` to inspect stdin before `readFileSync(0)`; do not initialize `process.stdin` first.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep terminal detection on the file descriptor when the next read is synchronous. Verify delayed pipe input through the real native entrypoint for both a healthy runtime and a missing dependency; preloaded input does not expose this race.

**Symptoms:** During native hook verification, a healthy native policy intermittently reported that its runtime was unavailable. A payload delayed by 400 ms reproduced the false startup failure. The missing-module path also lost the provider-specific JSON denial.

**Why it happens:** Accessing `process.stdin.isTTY` initializes Node's stdin stream and makes the pipe nonblocking. A subsequent synchronous read before the payload arrives throws `EAGAIN`; the entrypoint catches it as a startup failure. The descriptor-level `isatty(0)` check avoids initializing the stream.

**Evidence:** `src/hooks/policy-evaluation.mts` (search: "runPolicyEntrypoint") and `src/hooks/deny-dangerous.mts` / `src/hooks/deny-git-mutations.mts` (`reportStartupUnavailable`) use descriptor-level checks. `test/integration/hook-policy-node.test.ts` (`delayedPolicyInput`; search: `waits for delayed provider input`) exercises both policies with healthy and missing modules. On 2026-10-20, the original stream check produced `EAGAIN` in the isolated delayed-pipe probe; the four entrypoint regression cases passed after the replacement.

## Footgun: Codex config preservation can leave old permission profiles behind

**Status:** active | **Created:** 2026-05-21 | **Evidence:** ACTUAL_MEASURED

**Prevention:** After a Codex upgrade, run `goat-flow audit . --agent codex --harness`, not only the default setup audit. If settings were preserved, compare `.codex/config.toml` with `workflow/hooks/agent-config/codex.toml`, add the permission profile plus exact denies for sensitive root files present in the checkout, and report hook registration (`.codex/hooks.json`) and the filesystem deny profile (`.codex/config.toml`) as separate surfaces in the installer and setup prompt.

**Symptoms:** A normal `goat-flow install . --agent codex` upgrade refreshes skills and hook scripts but preserves a `.codex/config.toml` that predates the permission-profile template, so setup and agent checks pass while `audit --harness` still reports incomplete direct literal secret-path blocking. The setup prompt shows "0 audit checks failed" unless the audit runs in harness mode.

**Why it happens:** The installer skips existing settings to avoid clobbering local config, and for Codex `.codex/config.toml` is both a settings file and the provider-native filesystem deny surface, so preserving it never migrates `default_permissions = "goat-flow"` or `[permissions.goat-flow.filesystem]`.

**Evidence:** `src/cli/managed-setup-write-set.ts` (search: `Install seeds agent settings once`) preserves existing settings even under `--force`; `workflow/hooks/agent-config/codex.toml` (search: `default_permissions = "goat-flow"`) carries the required profile; `src/cli/audit/harness/check-constraints.ts` (search: `direct literal secret-path blocking incomplete`) detects the gap. A 2026-05-21 downstream upgrade failed Constraints until exact root env files were added beside the template profile.

---

## Footgun: Launcher-owned failures can bypass provider feedback adapters

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Exercise launcher-owned timeout and invalid-output branches through source and packed consumers before registering model-visible feedback.
**Trigger phase:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-10-11

**Prevention:** Route managed launcher failures through the neutral unavailable envelope and provider adapter. Test each provider's startup recovery through its saved registration, including missing runtime and launcher files, and keep source and npm-archive canaries that stall the child inside the managed deadline and require non-empty model context. Anchors: `src/hooks/hook-launch.mts` (search: `reportNativeLauncherUnavailable`), `workflow/hooks/hook-launch-runtime.mjs` (search: `prepareProviderLauncherUnavailableDelivery`), `test/integration/hook-consumer-canary.test.ts` (search: `Empty stdout would reproduce the silent provider timeout`), `test/integration/packaged-hook-install.test.ts` (search: `Empty packed stdout would mean source proof hid a release artifact failure`).

**Symptoms:** A migrated child result used the provider adapter, but the timeout and adapter-failure branches returned through the legacy unavailable reporter, so the terminal showed human stderr while Codex received empty stdout and a stopped analyzer looked silent to the model.
**Recurrence 2026-09-25:** The disabled-policy shortcut exited before the provider adapter and returned empty stdout to Antigravity, which requires an explicit allow object. `src/hooks/hook-launch.mts` (search: `policyChoiceBeforeNativeLaunch`) now emits that object without launching Bash; `test/unit/run-hook.test.ts` (search: `native CLI honors independent saved opt-outs`) now checks the Node launcher's allow object.

**Recurrence 2026-10-03:** Launcher failures bypassed scanner-owned retry state and repeatedly blocked active Stop deliveries.
Keep one launcher allowance per verified user turn across changing faults; findings still block.
Evidence: `workflow/hooks/hook-launch-runtime.mjs` (search: `applyManagedStopRecovery`).

**Recurrence 2026-10-11:** Claude startup failures still exited 2 for an initial Stop and three active continuations after Codex recovery was added. The bootstrap can fail before the launcher reads stdin. Valid Claude active Stop input now ends only that startup failure with an unavailable warning; initial, malformed and genuine-finding responses still block. Evidence: `src/cli/server/agent-hook-command.ts` (search: `Claude's bootstrap must handle broken dependencies`), `src/hooks/hook-launch.mts` (search: `ending repeated Stop after launcher infrastructure failure`), `test/integration/post-turn-launcher-recovery.test.ts` (search: `bounds the registered Claude Stop`). These are registered-handler replays, not live provider-delivery proof.

## Footgun: One shared hook-output limit can erase a completed safety result

**Status:** active | **Created:** 2026-10-03 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Verify separate byte budgets in controller children and the outer launcher.

**Prevention:** Drain diagnostics separately; accept only normally completed, valid results. Floods and timeouts stay unavailable.
**Symptoms:** A 6,274-byte result plus 5,047 diagnostic bytes exceeded the shared cap; controller stderr also erased a completed finding.
Evidence: `test/integration/post-turn-launcher-recovery.test.ts` (search: `preserves controller child findings while draining ordinary diagnostic excess`).


## Footgun: An aggregating hook must re-derive every terminal decision it aggregates

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Prove every aggregate exit path on a legacy host as well as through the provider envelope whenever a hook fans out to child runs of itself.
**Trigger phase:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-08-16

**Prevention:** A child result that ends a bounded cycle is a release decision, not a finding. Aggregation may summarise findings, but it re-derives every terminal decision the single-unit path owns, release, block, and fail-closed, for each host contract the hook ships under, and a status the aggregator never produces itself (a crash or a kill) must not reach the provider as a non-blocking result. Anchors: `src/hooks/post-turn/context.mts` (search: `bounded-reentry-ended`), `src/hooks/hook-launch.mts` (search: `LEGACY_HOOK_DEADLINES_MS`), `workflow/hooks/hook-provider-adapters.mjs` (search: `adaptStopResult`), `test/integration/post-turn-safety-controller.test.ts` (search: `ends an exhausted child re-entry on a legacy host`).

**Symptoms:** A single-project repository went block, release, block, while the identical controller workspace went block, block, block, block, measured 2026-08-16.

**Why it happens:** The non-Git controller fan-out in `post-turn-safety.sh` computed `bounded-reentry-ended` correctly, but only the migrated branch acted on it. The provider adapter turns that reason into a clean stop while the legacy branch fell through to a blocking exit, and Claude registers its Stop hook with response mode `post-turn`, which the launcher classifies as legacy, so a controller whose children hit an unchanged infrastructure failure could never end the turn.

## Footgun: Copilot combines native and Claude project hook registrations

**Status:** active | **Created:** 2026-08-23 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Treat repository `.claude/settings.json` as a Copilot hook source too; keep real Copilot policy only in its native config, give managed Claude rows explicit inert shell routes, and make descriptor readers prefer structured exec operands over those routes.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-08-26

**Prevention:** Before changing a lifecycle shared by Claude and Copilot, test a mixed-source fixture with both real registration shapes and the exact current providers. Preserve all four Claude identity fields, `command`, ordered `args`, `bash`, and `powershell`, through writer, generated contract, installer, audit, and replay. Descriptor readers select structured exec operands before inert cross-provider shell routes. Audit and runtime proof read the selected provider's native config path; a Claude no-op never counts as Copilot protection. Configured replay proves only local execution; renew live delivery separately and do not extend it to Copilot cloud behaviour or the documented-but-uncaptured Windows route.

**Symptoms:** On 2026-08-23 an isolated session-start fixture registered one command in `.github/hooks/` and one in `.claude/settings.json`, and GitHub Copilot CLI 1.0.80 invoked both for one session, the native entry with camelCase fields and the Claude-compatible entry with PascalCase-event snake_case fields, 32 ms apart with the same session fingerprint. A runner expecting one marker correctly stopped instead of claiming delivery.

**Why it happens:** GitHub's [hook-locations contract](https://docs.github.com/en/copilot/reference/hooks-reference#hooks-locations) says Copilot combines repository `.github/hooks/*.json` with the inline `hooks` block in `.claude/settings.json`, and Goat Flow owns both surfaces: `workflow/manifest.json` (search: `"hook_config_file": ".claude/settings.json"`) and (search: `"hook_config_file": ".github/hooks/hooks.json"`). A hook added to both can run twice under Copilot, and a hook added only to Claude can still run under Copilot and bypass a manifest claim that Copilot is unsupported.

**Evidence:** **Recurrence 2026-08-25:** Copilot selected `command: "node"` from the structured Claude row without its `args`, so a safe `pwd` failed before policy startup with a Node syntax error. The accepted descriptor keeps Claude's `command` plus `args` and adds `bash: "exit 0"` and `powershell: "exit 0"`, making the cross-loaded copy inert while `.github/hooks/hooks.json` stays the sole managed Copilot policy source: `src/cli/server/agent-hook-command.ts` (search: `bash: "exit 0"`), `src/cli/server/agent-hook-writer.ts` (search: `handlerDescriptor.bash`), `test/unit/hooks-runtime-evidence.test.ts` (search: `requires Copilot native registration`). **Recurrence 2026-08-26:** the generic hook fact reader returned the top-level `bash: "exit 0"` before the structured `command` plus `args`, so the full harness audit reported both managed Claude hooks unregistered; `src/cli/facts/agent/hook-registration.ts` (search: `function readHookCommand`) now selects exec operands first, pinned by `test/unit/audit-command/hook-facts.test.ts` (search: `reads managed Claude exec operands before inert shell routes`).

## Footgun: Raw option text in policy reasons can break display and provider JSON

**Status:** active | **Created:** 2026-09-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Use fixed denial reasons for untrusted option data; pair recovery wording with existing authorization and provider-response assertions.
**Trigger phase:** ACT

**Prevention:** Keep unknown-option reasons fixed instead of echoing the token. Construct display controls in tests and assert the complete text message and decoded provider reason, not just a denial substring. Failure diagnostics must use printable case labels without interpolating rejected command data. Keep the provider's existing exit and decision protocol. A cleanup hint may describe individual literal file removal and empty-directory removal only for already-approved deletion; retain target-count confirmation, secret restrictions and human-only operations.

**Symptoms:** The unknown Git option reason echoed U+202E, U+200B and U+001B through the classifier. The escape character also made Copilot and Antigravity responses fail JSON parsing. The unsafe-recursive-cleanup reason supplied only “Specify an explicit target path”, although the recorded literal-file and empty-directory recovery classified as allowed. Secret-file removal remained denied.

**Evidence:** `src/hooks/deny-dangerous/git-command.mts` (search: `Unrecognised Git global option`) now supplies fixed text. `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Only for already-approved deletion`) limits recovery to the existing authority. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/deny-dangerous-self-test.sh` (search: `unknown option $display_label`), `workflow/hooks/deny-dangerous/corpus.json` (search: `approved cleanup recovery copy`), (search: `cleanup recovery preserves secret restriction`) failed against the original reasons and passed in the complete candidate hook store for text, Copilot and Antigravity. The incident-backed recovery is owned by `.goat-flow/learning-loop/lessons/agent-tooling.md` (search: `When deny hook blocks a command, use the unblocked equivalent`). No candidate deletion was executed. These are local classifier results, not live provider delivery evidence.

**Recheck 2026-09-28:** Injecting the fixed text plus a stray U+202E into the test helper produced zero assertion failures; injecting the whole unsafe token made its failure diagnostic echo U+202E. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/deny-dangerous-self-test.sh` (search: `block copy should match fixed text`, `omit forbidden command data`) now rejects extra text in fixed-message cases and keeps rejected data out of diagnostics. Nine output-mutation checks covered valid text, stray controls and complete tokens for U+202E, U+200B and U+001B; only valid fixed output was accepted, and no tested control appeared in diagnostics.

**Related output boundary, 2026-09-28:** `scripts/check-touched.mjs` (search: `function printable`) escaped C0 and bidi controls but left C1 controls unchanged. Executing the actual formatter with U+0085, U+009B and U+009D returned those same raw code points; `runUnicodeCheck` uses it to print filenames. When diagnostics need supplied text, escape C1 controls as well. `test/unit/check-touched.test.ts` (search: `fails on Unicode controls with printable filenames`) now covers these filename characters. The full CLI regression passed after the verifier distinguished completed `EPERM` metadata from failed launches and captured child output through private files. The earlier launch-blocked diagnosis was incorrect; the existing lesson in `.goat-flow/learning-loop/lessons/hook-probe-sandbox.md` (search: `Codex sandbox hook probes must distinguish direct Bash from Node child-process`) owns that distinction.

## Footgun: Health-marker IO can abort analysis

**Status:** active | **Created:** 2026-10-01 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Treat a hook's saved marker as optional. A failed read or write may repeat a notice, but it must never lose the analysis result.

**Prevention:** Keep every marker read, write and cleanup inside one guarded step that only reports its own failure. `announceHealth` shows the pattern: `src/hooks/gruff-code-quality.mts` (search: `Health persistence is optional`). When you change it, test a marker the hook cannot read or replace and check that the analysis result still arrives.

**What happened:** On 2026-10-01 the Bash hook exited 1 with empty stdout after a valid analysis, because its marker was unreadable or a directory stood in its place. Bash's `$(<file)` can exit the script even inside `if`; reading with `cat` avoided that. The Bash hook was removed at commit `2cc5b6d2`.

**Evidence:** The Node hook catches the failure and reports `health marker could not be stored`. `test/integration/gruff-code-quality-contract.test.ts` (search: `deduplicates verified health while tolerating malformed, unwritable and reused session state`) and `test/integration/gruff-code-quality-failures.test.ts` (search: `leaves a linked health marker and its target untouched`) check that the result survives.

---

## Footgun: Both policy hooks can deny a shipped skill's Git command

**Status:** active | **Created:** 2026-12-04 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Replay the exact documented command through both installed policy hooks before shipping a Git read recipe.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Replay the complete command with its environment assignments and arguments. Include the linked-worktree command when the recipe covers linked worktrees. Verify that both hooks allow the documented reads and still deny a control that redirects Git config.

**Symptoms:** On 2026-12-04, both hooks returned exit 2 for the security review recipe. Removing `GIT_CONFIG_GLOBAL` alone left the required `GIT_COMMON_DIR` assignment, which both hooks also denied.

**Why it happens:** A command can select a different Git configuration than the alias lookup sees. The hooks treat these overrides as unresolved, including `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_SYSTEM` set to `/dev/null`, and explicit changes to `GIT_COMMON_DIR`. See `src/hooks/policy-git.mts` (search: `isGitConfigEnvironmentUnresolved`).

**Evidence:** Both hooks returned exit 0 for the revised read commands. Linux and Git for Windows read only the fixture's repository settings, including the common and worktree config in a linked checkout. The recipe lives in `workflow/skills/goat-security/references/common-threats.md` (search: `Start shell reads with`).

## Resolved Entries

> Historical record. These entries are no longer active traps.

## Footgun: Bash SECONDS can inherit a parent offset and invalidate hook result timing

**Status:** resolved | **Created:** 2026-09-02 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Establish a hook-owned timing origin before using Bash `SECONDS` for budgets or provider result metadata.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-09-02

**Symptoms:** On 2026-09-02 Codex received `post-turn-safety: UNAVAILABLE` with `adapter-delivery-failed` after the safety scan emitted invalid execution metadata. Replaying the installed launcher with `SECONDS=-1` reproduced it, and removing the inherited value returned the expected result.

**Why it happened:** Bash accepts `SECONDS` from the parent environment. The hook multiplied it directly into `durationMs`, so a negative parent offset became a negative integer the adapter correctly rejected, and a positive offset would have stayed schema-valid while overstating elapsed time and consuming the scan budget.

**Evidence:** The Bash repair reset the timer at the hook boundary: `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `start hook budgets and result timing at this process boundary`). The adapter check is `workflow/hooks/hook-provider-adapters.mjs` (search: `execution duration must be a non-negative integer`).

**Resolution:** The Bash hook was removed at commit `2cc5b6d2`. The Node runtime measures its own elapsed time with `performance.now()`, so a parent variable cannot change it: `src/hooks/post-turn/context.mts` (search: `performance.now() - context.startedAt`). `test/integration/hook-provider-contracts.test.ts` (search: `owns elapsed timing before emitting a managed Stop result`) still runs the managed Stop hook with `SECONDS=-1` and requires a valid duration.
