---
category: hook-installation
last_reviewed: 2026-12-27
---

**Scope:** Hook install, launch, registration, and config-drift plumbing. The `deny-dangerous` policy parser lives in [deny-shell.md](deny-shell.md), [deny-secrets.md](deny-secrets.md), and [deny-writes.md](deny-writes.md); runtime delivery and provider adapters live in [hooks.md](hooks.md).

## Footgun: Hook toggles can scaffold uninstalled agent surfaces

**Status:** active | **Created:** 2026-05-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 5 | **Latest occurrence:** 2026-12-12

**Prevention:**
1. Treat hook support and agent installation as different facts: support comes from the manifest, installation from target-project surfaces.
2. Do not count shared markers such as `AGENTS.md` or `.agents/skills/` as a per-agent opt-in when several profiles share them.
3. Disabled policy hooks retain owned registrations; other hooks remove existing residue without creating a missing provider config.
4. Regenerate installed configs through the hook writer so project toggles survive; raw template copies are only defaults.
5. Match legacy residue to its owning provider before queueing changes; pending cleanup in another provider's folder is never an opt-in.

**Symptoms:** A hook toggle against a clean target creates agent config and hook files for agents the target never opted into, so setup and audit look agent-aware after a one-toggle request.

**Why it happens:** A registrar loop over supported agents treated support metadata as installation evidence, and the config writer treated a missing JSON file as `{}`, so an unguarded toggle created `.claude/settings.json`, `.codex/hooks.json`, `.agents/hooks.json`, `.github/hooks/hooks.json`, and hook script directories from scratch.

**Evidence:** Pre-fix, `hooks disable deny-dangerous <clean-dir>` created all four configs plus `.goat-flow/config.yaml`, and `hooks enable` created scripts under every agent hook directory. `src/cli/server/hook-registrar.ts` (search: `shouldReconcileAgent`) now gates writes on detected surfaces or existing residue; `test/unit/hook-registrar-surfaces.test.ts` (search: `does not scaffold uninstalled agent surfaces`) locks it. **Recurrence 2026-08-09:** Copying Copilot's baseline template over its installed config removed an explicitly enabled Gruff hook until `src/cli/audit/check-drift-hooks.ts` (search: `applyExplicitHookToggles`) restored the project toggle.

**Recurrence 2026-09-06:** Deferred cleanup left legacy scripts on disk while Sync checked every provider, so one provider's residue opted in all four.
The migration fixtures reproduced unwanted Claude, Codex, Antigravity and Copilot configs before the fix.
Keep legacy detection provider-specific and cleanup separate: `src/cli/server/hook-managed-installation.ts` (search: `hookScriptResidueExists`),
`test/integration/hook-sync-recovery.test.ts` (search: `provider with legacy hook residue`).
**Recurrence 2026-09-25:** Installing Codex enrolled unrelated Claude settings, and an invalid managed Claude file could abort after a new Codex registration already pointed at missing runtime. Existing managed registrations now prove enrollment before shared-policy repair; new registrations are seeded after runtime installation. `test/integration/setup-install-safety-regressions.test.ts` (search: `preserves unmanaged foreign provider settings`, `keeps new agent registrations absent`) pin both boundaries. Invalid unmanaged JSON stays untouched; invalid managed JSON still stops the policy upgrade. The first repair preserved bytes but left a false sibling migration row in the CLI preview. `src/cli/install-command.ts` (search: `hasManagedProviderRegistration`) now applies the enrollment boundary before claiming a sibling write; the same regression file checks both the excluded sibling and an enrolled repair control.


**Recurrence 2026-12-12:** Searching every setting mistook a Claude permission for a registered hook. Looking only under `hooks` then missed Antigravity’s top-level definitions.
Check the provider’s layout before deciding which guards run or when shared files can go. See `src/cli/upgrade-preview.ts` (search: `registeredBashScripts`) and `src/cli/installer/retired-runtime.ts` (search: `retiredRegistrationConfigs`).
The missing Antigravity dependency surfaced in `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `preview predicts pending cleanup`).

## Footgun: Hook recovery guidance can drift from the public CLI

**Status:** active | **Created:** 2026-09-06 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 4 | **Latest occurrence:** 2026-12-12
**Decision changed:** Reuse the public claim-inspection command builder and preserve recovery guidance in every hook error consumer.

**Prevention:**
1. Build inspection commands with `pathWriteClaimInspectCommand`, using the selected physical project root and each unreleased target.
2. Test refused admission and completed writes with failed claim cleanup; inspection must leave the markers intact.
3. Preserve recovery text when the Hooks page refreshes after failure. Marker removal still requires explicit operator-confirmed recovery.

**Symptoms:** Sync leaves claims that block retry, but its recovery command is unknown or the Hooks page drops the command after refresh.

**Why it happens:** Hook errors named nonexistent `goat-flow writes` instead of using the shared command builder.
The dashboard read `error` and `changedPaths` but discarded the separate `recovery` field.

**Evidence:** Denied claim deletion reproduced both cleanup paths; the old guidance named a command the source CLI rejected.
The regression now runs public inspection for every reported target and checks that each marker remains.
Owners: `src/cli/server/hook-operation.ts` (search: `hookClaimReleaseFailure`),
`src/dashboard/dashboard-app-hook-setup-fragments.ts` (search: `dashboardShowHookActionFailure`).
Tests: `test/integration/hook-sync-recovery.test.ts` (search: `prints working inspection commands`),
`test/unit/dashboard-hook-actions.test.ts` (search: `while retaining the error, recovery and changed-file list`).


**Recurrence 2026-09-17:** A mixed-policy project with legacy state could not finish recovery: install required dashboard consent, while reviewed Sync required install to migrate state before claims.
Use `install --migrate-state-only` after stopping and upgrading every writer, then obtain fresh dashboard consent and finish install.
An unrelated installer file conflict remains a separate decision; Sync's policy consent does not authorize replacing `.goat-flow/.gitignore`.
Evidence: `src/cli/install-command.ts` (search: `migrateInstallStateOnly`, `policyUpgradeBlocker`) and
`test/integration/setup-install-preflight.test.ts` (search: `reports review in CLI dry-run and refuses force before legacy-state migration`).
The fixture verifies byte-preserving relocation, no-write refusals, exact policy consent, named file authority and repeated-install convergence.


**Recurrence 2026-09-17 (archived shell install):** The live recovery target had no full-install history because the archived shell installer never recorded it.
Reviewed Sync recorded 13 hook rows and no receipt; public install then refused 55 other paths without changing files.
All 55 still matched the archived installation. State-only migration cannot create missing history, and hook consent cannot authorize those replacements.
Preview public install against the exact installation route before limiting replacement scope; review each protected path separately.
Owners: `src/cli/managed-setup-preview.ts` (search: `recordManagedHookAfterVerification`),
`src/cli/managed-setup-admission.ts` (search: `managedSetupAdmissionFailure`),
and `test/integration/hook-sync-recovery.test.ts` (search: `installArchivedCodexProject`).
Public-install convergence requires a separate replay after Sync and saved-handler recovery.

**Recurrence 2026-12-12:** Separating retained scripts from overwritten files dropped the instruction to approve replacing their registrations.
The 1.15.0 and 1.16.0 fixtures in `test/integration/packaged-hook-install.test.ts` (search: `reviewAndSyncPackedHooks`) caught the omission.
`src/cli/server/hook-operation.ts` (search: `reviewMessage`) now tells the user what stays on disk and which replacements need approval.


## Footgun: Hook command strings can fail before guard code starts

**Status:** active | **Created:** 2026-05-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 9 | **Latest occurrence:** 2026-11-24

**Prevention:**
1. Treat configured-launcher replay as part of hook verification, and fail hard on exit 126 or 127 even when direct script self-tests pass.
2. Runtime smoke must execute the configured handler, the exec-form argv or the command string, or a parser-backed equivalent that validates every wrapper component. Never substitute `bash <scriptPath>` for a launcher that carries resolver logic.
3. When a launcher falls back to a root variable, `cd "$root"` before running the hook or pass root through a contract the hook consumes; resolving only the script path fails when the hook recomputes repo state from cwd.
4. Match deny, gruff, and post-turn registrations by their primary script or historical aliases, never by the shared `run-hook.mjs` or historical `run-with-bash.mjs` launcher.
5. Keep configured-command replay and provider capture as separate evidence. A passing replay proves the selected command path; only the provider loading, firing, and delivering that exact registration renews an event-delivery gate.
6. When a hook fails only in a consumer, compare its installed package template with the current generator before touching runtime code; `hooks sync` from an older package cannot materialize a field that package never shipped.
7. Command shapes differ by agent: Claude registers an exec-form `node` handler with an `args` tuple; Codex keeps its non-Windows `command` and adds `commandWindows`; Copilot and Antigravity keep command strings. All current registrations use the Node bootstrap and `run-hook.mjs`, all resolve the active git root, non-Codex agents may fall back to `$CLAUDE_PROJECT_DIR` outside git, and Codex fails closed without a complete managed root.
8. A bare `node` in a hook command resolves from the agent host process's PATH, not the user's interactive shell. Before treating exit 127 as a goat-flow fault, replay the command with that process's environment (on Linux, `/proc/<pid>/environ`); the fix is a `node` the system PATH resolves, not a weakened hook. Diagnose from a separate shell: a blocked Antigravity session cannot read its own hook config.

**Symptoms:** Direct hook self-tests pass, but an agent session reports a PreToolUse failure with exit 126 or 127 before any `BLOCKED:` or deny JSON appears. The script runs when launched by hand, so the failure looks like a runtime mystery rather than a stale or unsupported command string.

**Why it happens:** Agent configs name launch paths, not the abstract hook file. A stale path, lost executable bit, interpreter missing from the agent host's PATH, unsupported shell substitution, cwd assumption, or host-shell retokenization fails before `deny-dangerous.sh` starts, and a `bash workflow/hooks/<guard>.sh` smoke test skips that surface entirely.

**Evidence:** Audit parses the configured command strings from every agent config, requires an exact guard script path, and replays them with safe deny payloads: `src/cli/audit/check-agent-deny-runtime.ts` (search: `configuredGuardCommands`). Contract anchors: `workflow/hooks/README.md` (search: `Failure Modes / Runtime Contracts`) and `src/cli/server/agent-hook-command.ts` (search: `managed root unavailable`).

**Compatibility proof 2026-09-17:** A complete pinned v1.16.0 install confirms recovery through its exact saved general-policy handler after reviewed Sync.
That release has shared policy modules but no separate Git hook; capture the new Git handler only after upgrade.
Disabled registrations remain reachable, independent choices survive Sync, and user rows and other projects stay unchanged.
Evidence: `test/integration/hook-sync-recovery.test.ts` (search: `recovers a full v1.16.0 installation`). This is non-Windows fixture proof, not live-session reload.

**Incident ledger:**

- **Recurrence 2026-06-01:** `verifyConfiguredHookRuntime` parsed the configured command but launched `bash` against `configured.scriptPath`, so a broken `$root` resolver or stale wrapper passed audit. It now executes `configured.command` directly: `src/cli/audit/check-agent-deny-runtime.ts` (search: `verifyConfiguredHookRuntime`), `test/unit/audit-command/agent-deny-hooks-drift.test.ts` (search: `exact configured hook command points at a stale path`), `test/unit/audit-command/agent-deny-hooks.test.ts` (search: `hides the script path in shell text`).
- **Recurrence 2026-06-04 (PR #47):** the launcher added a `$CLAUDE_PROJECT_DIR` fallback for the script path but still ran from the old cwd, so the dispatcher recomputed policy root from the wrong directory. The Node launcher now preserves the corrected root as child cwd: `src/cli/server/agent-hook-command.ts` (search: `hookLaunchBootstrap`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous.sh` (search: `git rev-parse --show-toplevel`), `workflow/hooks/agent-config/claude.json` and `.claude/settings.json` (search: `CLAUDE_PROJECT_DIR`).
- **Recurrence 2026-06-09 (Codex):** bare `test/fixtures/hooks-bash/.goat-flow/hooks/deny-dangerous.sh` commands exited 127 from a nested cwd. The shell wrapper became a Node bootstrap plus managed Bash launcher. Current successor anchors: `workflow/hooks/agent-config/codex-hooks.json` (search: `run-hook.mjs`), `src/cli/server/agent-hook-command.ts` (search: `rootEnvironmentName`), `test/unit/hook-registrar.test.ts` (search: `generated Codex launchers resolve the active root`).
- **Recurrence 2026-08-06:** adding `run-with-bash.mjs` to every spec made per-spec matching treat the shared file as proof that any hook was installed, so drift tests removed or cross-matched unrelated entries. The shared recognizer excludes it: `src/cli/server/agent-hook-command.ts` (search: `commandsReferenceScriptToken(commands, spec.primaryScript)`).
- **Recurrence 2026-08-13 (Windows):** every transport mangled the 5,648-character inline `node -e` command before policy code ran: cmd.exe exited 255, PowerShell failed parsing, and the provider `bash -c` round-trip collapsed `\\` and `\"` into a Node `[eval]:1` SyntaxError. ADR-053 moved Claude to an exec-form handler no host shell retokenizes, and a live capture then delivered `BLOCKED: Policy destructive:` at exit 2. Anchors: `src/cli/server/agent-hook-command.ts` (search: `structuredHookLaunchBootstrap`), `.goat-flow/learning-loop/decisions/ADR-053-claude-structured-hook-descriptors.md` (search: `exec form`), `test/integration/hook-command-spawn-matrix.test.ts` (search: `hostile-named root`).
- **Recurrence 2026-08-22 (Codex on Windows):** Codex's inline `command` still failed under PowerShell, which also rewrote `$PWD` for a hostile-named cwd and surfaced a native exit 2 as hook-failure exit 1. The `commandWindows` override Base64-transports the bootstrap, restores the literal OS cwd, starts `node.exe`, and exits with `$LASTEXITCODE`; a verifier environment must preserve Windows `Path` casing and `PATHEXT`. Exact replay returned safe 0 and deny 2 from a path containing spaces, `&`, parentheses, and brackets, and a trusted Codex CLI 0.149.0 session delivered a PreToolUse secret-path block. Anchors: `src/cli/server/agent-hook-command.ts` (search: `windowsPowerShellHookCommand`), `src/cli/hooks-configured-runtime-evidence.ts` (search: `agentHookSpawnDescriptor`), `test/integration/hook-command-spawn-matrix.test.ts` (search: `Windows override`).
- **Recurrence 2026-08-27 (consumer template lag):** DevGoat's published 1.16.0 install had no `commandWindows` fields. Its legacy PostToolUse command returned status 1 under PowerShell before the analyzer started; the generated override returned 0 and emitted valid PostToolUse JSON from a hostile-named cwd. A Codex CLI 0.149.1 `exec` capture from the hash-trusted goat-flow project delivered a fresh Gruff marker to the model, renewing trusted CLI-exec PostToolUse evidence through 2026-09-25 without proving untouched DevGoat, Stop, app-server, or remote execution. Two secondary readers also hid drift: configured runtime audit selected only `command`, and the standalone installer did not recognize a managed script referenced only by `commandWindows`. Anchors: `src/cli/audit/check-agent-deny-runtime.ts` (search: `configuredHookExecutable`), `src/cli/server/agent-hook-command.ts` (search: `export function entryReferencesSpec`), `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:post-tool`), `test/integration/hook-command-spawn-matrix.test.ts` (search: `delivers a managed Gruff result through Codex's registered Windows override`).
- **Recurrence 2026-11-24 (Antigravity on WSL):** in five consumer repos on one WSL machine, every Antigravity `run_command`, `read_file` and `write_file` call failed with `sh: 1: node: Permission denied` at exit 127 from both policy hooks. WSL `/init` starts the Antigravity 2.34.0 server with no shell, so its PATH holds only system directories, while `node` came only from nvm loaded by shell startup files. An empty `/usr/bin/node` directory turned `node: not found` into `Permission denied`. Replaying the hook shell with the server's `/proc/<pid>/environ` reproduced the exact message; a Claude Code session started from an interactive terminal inherited the nvm PATH and was unaffected. Because the `deny-dangerous` matcher also gates file reads and writes, the blocked sessions could not open their own hook config. On WSL, `goat-flow audit` and `hooks verify --agent antigravity` now print a stderr warning when no executable `node` is on that PATH: `src/cli/antigravity-node-runtime.ts` (search: `antigravityNodeRuntimeWarning`). Anchors: `src/cli/server/agent-hook-command.ts` (search: `Antigravity starts from its agent directory`), `workflow/hooks/agent-config/antigravity-hooks.json` (search: `multi_replace_file_content`).

## Footgun: Hook sync must unignore required policy files

**Status:** active | **Created:** 2026-06-01 | **Evidence:** OBSERVED

**Prevention:** Keep `ensureHookGitignoreEntries` beside every code path that writes `.goat-flow/hooks/deny-dangerous/`, keep the pre-1.9 gitignore fixture with its `git check-ignore` assertion, and before a release test the clone path: commit hook config plus hooks, clone fresh, then run `test/fixtures/hooks-bash/.goat-flow/hooks/deny-dangerous/deny-dangerous-self-test.sh --self-test=smoke`.

**Symptoms:** `hooks enable deny-dangerous` or `hooks sync` passes locally, but a fresh clone lacks `.goat-flow/hooks/deny-dangerous/` because a pre-1.9 `.goat-flow/.gitignore` still ignores the copied policy modules.

**Why it happens:** Pre-1.9 gitignore templates start with `*`, so any path that writes required committed files under `.goat-flow/` must append matching unignore entries. The original sync path wrote the policy store without `!hooks/` and `!hooks/**`.

**Evidence:** `src/cli/server/hook-managed-installation.ts` (search: `ensureHookGitignoreEntries`) appends both negations; `test/unit/hook-registrar-surfaces.test.ts` (search: `unignores hooks when enabling deny-dangerous on a stale goat-flow gitignore`) starts from a pre-1.9 gitignore. The broader trap is `.goat-flow/learning-loop/footguns/docs-and-crossrefs.md` (search: `Filesystem-backed validation can miss untracked or ignored replacement files`).

## Footgun: Workflow hook edits can leave the tracked installed runtime stale

**Status:** active | **Created:** 2026-08-14 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Treat every tracked workflow-hook edit as a source/install mirror change and prove byte parity before provider or repository audits.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:** Before editing a tracked workflow hook, resolve its installed destination from `workflow/manifest.json` and put both paths in scope. Verify byte parity with `cmp` before provider coverage or repository audit checks; a focused contract that reads only the workflow source is incomplete.

**Symptoms:** A contract against `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` passes, and the repository audit fails because Claude, Codex, and Copilot still load a stale `test/fixtures/hooks-bash/.goat-flow/hooks/gruff-code-quality.sh`.

**Why it happens:** The workflow script is the install source; `.goat-flow/hooks/` is the tracked runtime this repository actually runs.

**Evidence:** The 2026-08-14 preflight reported three stale `gruff-code-quality` installations after a wording-only edit, and `cmp` located the difference at the edited guidance (search: `Documentation wording mirrors code-comments.md`). `workflow/manifest.json` (search: `".goat-flow/hooks/gruff-code-quality.mjs"`) declares the installed file, `src/cli/installer/apply.ts` (search: `function copyManifestTemplates`) performs the copy, and `test/unit/audit-command/main.test.ts` (search: `passes on this repo`) went from one failure to `pass 1`, `fail 0` after the mirror was synced.

## Footgun: Legacy per-agent hook launchers using --show-toplevel resolve to the worktree, not the main repo

**Status:** active | **Created:** 2026-05-28 | **Evidence:** ACTUAL_MEASURED

**Prevention:**
1. Central `.goat-flow/hooks` launchers resolve with `git rev-parse --show-toplevel`, because those scripts are committed with the worktree. Do not use `--git-common-dir` for central lookup; it borrows stale scripts from the primary checkout.
2. The main-root rule applies only to legacy per-agent copies under ignored `.claude/hooks/` or `.agents/hooks/`.
3. When renaming or splitting a guard, regenerate every launcher string the installer writes, and run the literal launcher from a fresh worktree before claiming it works.

**Symptoms:** Inside a `git worktree add` checkout, every Bash fails with `bash: <worktree>/.claude/hooks/<guard>.sh: No such file or directory` while the main checkout passes. The same shape appears after a hook rename when a stale launcher names the old script.

**Why it happens:** `--show-toplevel` returns the worktree directory. Legacy launchers resolved `<worktree>/.claude/hooks/<guard>.sh`, which exists only when `.claude/hooks/` is tracked; goat-flow tracks it, which masked the failure in development.

**Evidence:** A fresh worktree with `.claude/` gitignored failed every Bash on 2026-05-28. On 2026-06-09, review of `blundergoat/gruff-ts#7` caught generated `.agents/hooks.json` launchers resolving through `--git-common-dir` after the central-hook migration. Current registration anchors: `workflow/hooks/agent-config/claude.json` and `workflow/hooks/agent-config/antigravity-hooks.json` (each search: `run-hook.mjs`); `test/unit/hook-registrar.test.ts` (search: `resolve active worktrees`); `src/cli/facts/agent/hook-registration.ts` (search: `Hook launchers prefix the script path`).

## Footgun: Hook launchers fail closed when the shell cwd is outside any git repo, wedging every Bash

**Status:** active | **Created:** 2026-06-04 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-08-09

**Prevention:**
1. Resolve Git first so worktree and submodule checkouts win, then walk upward when that root has no requested-hook trace. Select only a complete managed root and run the launcher with it as child cwd.
2. Relevance means the requested script or an exact registration operand; the shared launcher alone may belong to another hook and cannot classify a candidate as partial.
3. After the ancestor walk, consult the supported project-root environment fallback. Codex can use a complete managed ancestor without Git but fails closed when its cwd has no candidate and its host supplies no root.
4. Keep policy-root and diff-root claims separate: deny policy works in a complete non-Git installation, while post-turn scanning blocks without a trustworthy Git baseline.
5. Keep each launcher deadline below its host limit and stop the child process tree on timeout so the agent can render the bounded failure.
6. Recovery: the user types `!cd <repo>` to reset the persisted cwd. Keep scratch work in `.goat-flow/scratchpad/`, not `/tmp`; see `.goat-flow/learning-loop/lessons/agent-tooling.md` (search: "Agent wedged its own shell in /tmp and tried to bypass the guard instead of recovering").
7. The same order means a `cd` into another complete managed checkout, such as a clone under review, a sibling project, or an older or forked install, runs that checkout's policy and Stop launchers before `CLAUDE_PROJECT_DIR` is read; Claude's Gruff handler checks the session project first under ADR-066. The hook trust boundary in `.goat-flow/architecture.md` (search: `a user-selected checkout is trusted executable content`) applies to that checkout; return to the session project before relying on its policy.

**Symptoms:** Before 1.15.1, a session that `cd`'d outside the repo, usually to `/tmp`, had every later Bash blocked with `BLOCKED: Policy hook unavailable: git repository root unavailable.`, including `cd /path/to/repo && ...`. Current launchers recover from a complete managed ancestor without Git; a cwd outside every complete candidate still fails closed.

**Why it happens:** The old launcher made `git rev-parse` its only root source, and Claude Code keeps one cwd across Bash calls, so one `cd /tmp` gated every later command on a lookup that could not succeed there. The replacement prefers Git, then accepts only a complete managed ancestor, and rejects partial, redirected, or multiply-linked installations.

**Evidence:** 2026-06-04 live incident in `gruff-rs`: from `/tmp`, `--show-toplevel` and `--git-common-dir` both exit 128 with empty output. An end-to-end probe from `/tmp` with `$CLAUDE_PROJECT_DIR` plus the resolved child cwd allowed a benign command and blocked `rm -rf /`; without the variable, or with script-path lookup alone, it failed closed. Anchors: `src/cli/server/agent-hook-command.ts` and `workflow/hooks/agent-config/managed-hook-desired-state.json` (search: `CLAUDE_PROJECT_DIR`). **Recurrence 2026-08-09:** The first managed-ancestor classifier treated the shared launcher as a relevant trace, so a nested root holding another managed hook suppressed a valid outer candidate: `src/cli/server/agent-hook-command.ts` (search: `const relevant=scriptSeen||registered`) and `test/unit/hook-registrar.test.ts` (search: `skips unrelated configs but stops at a partial managed trace`). On 2026-08-10 the archived 1.15.1 CLI installed into a bare non-Git project, upgraded through `hooks sync`, allowed safe input, and denied destructive input: `test/integration/packaged-hook-install.test.ts` (search: `runs fresh install through the archived CLI bin`) and (search: `syncs a 1.15.0 install through the archived CLI bin`). On 2026-09-23 a replay of the installed Claude bootstrap denied a recursive-delete payload from this repo with exit 2; from a scratch complete managed root, with `CLAUDE_PROJECT_DIR` still naming this repo, it imported that root's stub `run-with-bash.mjs` and returned 0: `test/unit/hook-registrar.test.ts` (search: `selects Git first, then the nearest complete managed ancestor`).

## Footgun: Copilot hook config can exist while runtime policy hooks are disabled

**Status:** active | **Created:** 2026-06-05 | **Evidence:** ACTUAL_MEASURED

**Prevention:** In release QA, label Copilot pre-tool coverage as script and config evidence until a live capture of that exact event writes a payload or emits `hook.start`. `POLICY_HOOKS: false` in Copilot's diagnostics means runtime enforcement is unavailable or limited, and a session-start capture does not prove pre-tool delivery.

**Symptoms:** `.github/hooks/hooks.json` and the deny script verify cleanly while Copilot never invokes the pre-tool hook. On 2026-06-05, Copilot CLI 1.0.54 reported `POLICY_HOOKS: false`, a live `view` ran, and the capture hook received no stdin.

**Why it happens:** Registration is config evidence only; the provider decides which events it fires and when. Copilot CLI 1.0.80 did invoke session-start registrations on 2026-08-23, recorded in `.goat-flow/learning-loop/footguns/hooks.md` (search: `Copilot combines native and Claude project hook registrations`), so support varies by version and event, and the registry still gates Copilot pre-tool as `scenario-unverified`.

**Evidence:** `workflow/hooks/agent-config/copilot-hooks.json` and `.github/hooks/hooks.json` (search: `"preToolUse"`); `src/cli/audit/check-agent-deny-runtime.ts` (search: `blockedRuntimeProbe`) validates script-shaped stdin only; `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:copilot:pre-tool`) carries the gate.

## Footgun: Codex permission profiles must match the local CLI grammar

**Status:** active | **Created:** 2026-05-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Admit writable subpaths only after checking their real layout, then exercise the generated profile with an allowed and denied runtime write.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:**
1. For Codex 0.136+, extend `:workspace` and use `deny` entries. Do not rebuild workspace write access with `"." = "write"` and `none`, and never convert back to `:project_roots`, which 0.131.0 rejects.
2. Verify Codex config changes with `codex sandbox --permissions-profile goat-flow -C <project> pwd` as well as `codex doctor`; install health misses project-profile namespace failures.
3. Change `.codex/config.toml`, `workflow/hooks/agent-config/codex.toml`, and `src/cli/facts/agent/settings.ts` in the same patch whenever the permission grammar changes.
4. Treat secret coverage as a loadable set: prefer recursive `deny` globs that leave `.env.example` readable over exact root-file entries that may be absent.
5. For generated multi-root profiles, include only real shared directories with identical protected-file layouts, prove build-path candidates are Git-ignored in every root, and runtime-probe one allowed write plus blocked tracked overwrite, rename, and delete. String assertions and `doctor` output do not prove path materialization.

**Symptoms:** Codex warns or fails before shell startup when the profile names a token, access value, base-profile shape, or exact path the installed runtime cannot load. On 0.136.0 the old `"." = "write"` profile under `:workspace_roots` failed with `bwrap: execvp ... codex: No such file or directory`; on 0.131.0 `:project_roots` was ignored and absent exact entries could break startup; on 0.145.0 a reporting profile naming absent `.goat-flow/plans` and `.goat-flow/scratchpad` write roots failed every command with `bwrap: Can't create file ... Read-only file system`.

**Why it happens:** Codex permission grammar is version-sensitive, and exact rules are materialized for every selected workspace root. Rebuilding the workspace profile from raw entries omits Codex-managed runtime paths from the bwrap namespace, and a path present in one root but absent in another aborts startup.

**Evidence:** `.codex/config.toml` and `workflow/hooks/agent-config/codex.toml` (search: `extends = ":workspace"`); `src/cli/installer/codex-permissions.ts` (search: `active goat-flow profile does not extend`) refreshes old profiles; `src/cli/facts/agent/settings.ts` (search: `isCodexDenyMode`) reads legacy `none` and current `deny`; `src/cli/audit/check-agent-codex.ts` (search: `checkCodexWorkspaceRootExactPaths`) fails absent exact paths; `src/cli/server/terminal-reporting-profile.ts` (search: `sharedProtectedPaths`) admits a reporting write root only when it exists with the same layout across roots. Runtime captures: 2026-05-19 startup on 0.131.0 repeated `':project_roots' is not recognized by this version of Codex and will be ignored`; 2026-06-04 `codex sandbox ... pwd` failed on the old profile and succeeded with `extends=":workspace"` plus `deny`; 2026-07-26 on 0.145.0, allowed report writes exited 0 and tracked overwrite, rename, and delete probes exited 1 after layout filtering.

## Footgun: Shared hook repairs can leave sibling status stale

**Status:** active | **Created:** 2026-09-05 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Reload every affected hook state after shared-file repair and invalidate retained proof against the repaired runtime.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Separate toggle and registration ownership from shared-file effects. A successful single-hook response cannot describe every sibling whose installation or proof changed. Reload the complete hook list for the selected project, ignore responses after a project switch, and bind proof and audit caches to every required entrypoint and shared file.

**Symptoms:** In an isolated dashboard target, changing `deny-dangerous/guard-runtime.sh` marked both policy rows installation stale. Re-syncing the dangerous row repaired the helper, but the Git row still displayed installation stale because the client replaced only the saved row.

**Evidence:** `src/dashboard/dashboard-app-hook-setup-fragments.ts` (search: `dashboardRunHookAction`) now applies the complete refreshed list returned by a successful sync or toggle. Replaying the same shared-helper drift and Re-sync sequence refreshed both visible Claude rows to scenario unverified; cancelling disable sent no toggle request, and a delayed response did not replace a newly selected project's rows. Backend proof is bound in `src/cli/server/hook-runtime-proof.ts` (search: `managedPolicyRuntimeIdentity`); same-size entrypoint and helper edits invalidate the audit cache in `test/integration/dashboard-audit-api.test.ts` (search: `invalidates cached dashboard audits after instruction, hook, and lesson edits`).

## Footgun: Fixed hook indentation can reparent existing YAML settings

**Status:** active | **Created:** 2026-09-05 | **Evidence:** ACTUAL_MEASURED
**Severity:** CORRECTNESS
**Decision changed:** Infer the existing sibling indentation before inserting a hook into a block mapping.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 9 | **Latest occurrence:** 2026-12-27

**Prevention:** Preserve existing child indentation and unrelated bytes in both CLI and standalone migrations. Check parsed sibling settings as well as the newly added setting, then repeat migration to prove it converges. Flow mappings and whole-map aliases retain their separate handling. Use the parsed hooks mapping to decide which defaults are missing. Comments, whitespace and keys in other sections can mislead a line search.

**Symptoms:** Inserting a two-space Git entry before four-space hook siblings moved the existing dangerous and Gruff settings beneath the new entry. The installer then missed an enabled Gruff hook and failed to add its conventional binary override.

**Evidence:** `src/cli/installer/config.ts` (search: `insertHookEntry`) and `src/cli/config/writer.ts` (search: `hookChildIndent`) now infer sibling indentation. The original reproduction in `test/integration/setup-install.test.ts` (search: `leaves an enabled existing hook without a binaries override`) and the independent writer case in `test/unit/config-writer.test.ts` (search: `preserves four-space hook siblings`) each failed before the repair; the combined replay reported `# tests 2`, `# pass 2`, `# fail 0` (exit 0).

**Recurrence 2026-09-06:** Adding the Git choice broke anchored flow maps, aliases and trailing commas. Multiline flow maps missed the choice. `src/cli/installer/config.ts` (search: "insertFlowHookEntry") and `test/integration/setup-install-agent-matrix.test.ts` (search: "hook choices during the Git split") cover all four forms and byte equality on reinstall.

**Recurrence 2026-09-25:** Gruff binary-path insertion broke multiline flow mappings and scalar values. Version 1.18.0 removed analyzer detection. `test/integration/setup-install-safety-regressions.test.ts` (search: "preserves valid Gruff YAML") still checks that both forms keep their saved values.

**Recurrence 2026-12-11:** The upgrade preview missed a saved Off choice at four spaces and dropped the warning about disabling the guard. `src/cli/upgrade-preview.ts` (search: "function readSavedHookIds(") now reads the parsed choices. See `test/integration/setup-install-upgrade.test.ts` (search: "reads a saved Off choice from a hooks block indented four spaces").

**Recurrence 2026-12-12:** The install preview treated four-space keys as missing. Restoring a Stop guard also dropped a shared anchor. `src/cli/installer/config.ts` (search: "reviewedHookConfig") limits edits to reviewed switches. See `test/integration/setup-install-upgrade.test.ts` (search: "preserves unrelated YAML").

**Recurrence 2026-12-27:** Removing the last reminder left `{}` below the hooks header. Sync inserted a block entry beside it and refused the resulting YAML. Locate the flow mapping by its parsed range before inserting a choice. See `src/cli/config/writer.ts` (search: "insertGitHookChoice") and `test/unit/hook-registrar-surfaces.test.ts` (search: "reminder was the only hook choice").

**Recurrence 2026-12-27:** A key outside `hooks` suppressed a missing default, a comment split a saved choice, and deleting an override exposed an inherited reminder. Check the parsed result after removal. See `src/cli/installer/config.ts` (search: "removeRetiredReminder") and `test/integration/setup-install-migrations.test.ts` (search: "adds the missing hook").

**Recurrence 2026-12-27:** Setup treated `#my-analyzer` inside a YAML block scalar as a comment. Inserting defaults above that line cleared the saved analyzer path. Append defaults at the parsed mapping’s end so scalar content stays with its setting. See `src/cli/installer/config.ts` (search: "insertHookEntryDefaults") and `test/integration/setup-install-migrations.test.ts` (search: "preserves a hash-prefixed analyzer path").

**Recurrence 2026-12-27:** Install failed to add missing defaults when a project's `hooks` value was a YAML alias on the following line. The installer inserted entries above the alias and produced invalid YAML. Use the alias's parsed position to keep inherited settings and new defaults in the same mapping. See `src/cli/installer/config.ts` (search: "An alias on its own line") and `test/integration/setup-install-migrations.test.ts` (search: "saved mapping alias is on its own line").
