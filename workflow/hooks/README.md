# workflow/hooks/

Copyable hook scripts and agent-config templates for the GOAT Flow enforcement layer.

## Hook Scripts

| Script | Event | Required? | Purpose |
|--------|-------|-----------|---------|
| `run-hook.mjs` | Managed launcher | Required with registered hooks | Resolves the selected project, applies saved hook choices, enforces the launcher deadline, and delivers a bounded result |
| `hook-launch-runtime.mjs` | Managed runtime | Required with registered hooks | Runs the child hook, caps output, enforces deadlines, and prepares provider-visible launcher failures |
| `hook-provider-adapters.mjs` | Provider response | Required with migrated result hooks | Validates the versioned result envelope and translates it into the active coding agent's documented response shape |
| `deny-dangerous.mjs` | PreToolUse | Default on | Blocks destructive shell commands and direct secret-path access |
| `deny-git-mutations.mjs` | PreToolUse | Default on | Blocks Git commits, publication, remote lock changes, destructive Git operations and GitHub writes. The two comment exceptions apply only to the GitHub CLI. |
| `policy-*.mjs`, `deny-dangerous/` | Shared policy runtime | Required with either policy hook | `policy-*.mjs` parse and evaluate commands; the `deny-dangerous/` modules hold the policy rules, and `corpus.json` backs both self-tests |
| `gruff-code-quality.mjs` | PostToolUse, then PreInvocation on Antigravity | Optional | Checks each edited source file with its nearest package config and returns attributable line, symbol, file, and project findings through a bounded provider result |
| `post-turn-safety.mjs` | Stop | Default for supported Stop agents | Scans changed text content for built-in safety hazards such as obvious secrets, private keys, credential assignments, and merge conflict markers |

GitHub write checks belong to **Block Git and GitHub writes** (saved ID `deny-git-mutations`). When one policy is on and the other off before or after a change, review any changes to the files that assign those checks. On the dashboard Hooks page, **Sync official hooks** asks separately about policy changes and local file replacements. For a full project upgrade, `goat-flow upgrade .` offers one review across enrolled agents. Check both policy choices, the effect on GitHub protection and any local edits the upgrade would replace before confirming. Ordinary install, CLI Sync and force options cannot supply that consent. Once the ownership files match the bundle, ordinary Sync needs no repeated policy review.

## Agent Event Name Mapping

| Purpose | Claude Code | Codex CLI | Antigravity | Copilot CLI |
|---------|-------------|-----------|-------------|-------------|
| Block before tool runs | Separate PreToolUse registrations for both policy hooks | Both policies match `Bash`. The Git guard also matches `mcp__codex_apps__github_` tool names. | Separate PreToolUse registrations in `.agents/hooks.json`; Git matches `run_command`, while dangerous also matches secret-bearing file tools | Separate `preToolUse` registrations for both policies in `.github/hooks/hooks.json` |
| Attributable Gruff quality | Registered PostToolUse for `Edit`, `Write`, and `Bash` containing `apply_patch`; host-specific delivery is recorded below | Registered PostToolUse matched to `^apply_patch$`; host-specific delivery is recorded below | PostToolUse queues edited paths. PreInvocation scans them and delivers the result | Registered `postToolUse`; host-specific delivery is recorded below |
| Universal post-turn safety | Registered Stop with `post-turn-safety.mjs`; host-specific delivery is recorded below | Registered Stop; host-specific delivery is recorded below | Direct Stop command with one continuation | Disabled because `agentStop` delivery and a Goat Flow registration adapter are unverified |
| Permission deny list | `.claude/settings.json` deny patterns | Filesystem permission profile in `.codex/config.toml`; command denies in the policy hooks | Script-only guardrails; no provider-native file-read/file-write deny layer is claimed | Script-only guardrails; no provider-native file-read/file-write deny layer is claimed |
| Config format | JSON | TOML + JSON | JSON | JSON |

Antigravity CLI uses direct command rows for `PreInvocation` and `Stop`. Only tool events use matcher groups. A malformed lifecycle row can disable the whole file even when `/hooks` lists its entries. See [Antigravity hooks](https://antigravity.google/docs/hooks/).

**Missing Gruff feedback in Antigravity?** After a successful edit, look for feedback at the next `PreInvocation` in the same conversation. If you see `adapter-delivery-failed` or expected feedback never arrives, run the project’s Gruff analyzer directly on the files you edited. For example, run `gruff-ts analyse src/example.ts` with your TypeScript file’s path.

Gruff stores edited paths under `.goat-flow/state/gruff-antigravity/` using hashed filenames. At `PreInvocation` it collects pending paths into an active claim of up to 16 KiB. Overlapping invocations skip a live worker’s claim for up to 2 minutes.

- **Before Gruff writes its result**, a later invocation can recover an abandoned claim and scan the current file contents. A damaged record can produce `incomplete-edit-queue`.
- **After Gruff writes its result**, it removes the claim. The launcher can still reject the result or fail to write the reply. Once the claim is gone, the next invocation cannot replay it. A successful write does not confirm that the model saw the feedback.

Queued paths expire after 10 minutes. Only the owning conversation receives the `expired-edit-queue` warning alongside any fresh results. If another worker is still publishing the warning, the current invocation can finish quietly. Check again after the worker finishes or its 2-minute lease expires. Expiry notices contain no paths or raw conversation IDs. A later sweep discards notices older than 24 hours. If an edit has no usable path, Gruff does not scan unrelated changes.

Antigravity Gruff accepts up to 4 MiB per event. If the launcher reports that the input exceeded this limit, it did not queue that edit or start a scan. Recheck those files directly.

**Before rolling back**, let the current hook finish pending checks in each affected conversation. Version 1.22.0 cannot recover interrupted `.notice.<id>.claiming` warnings. Version 1.21.0 reads ordinary pending markers but skips `.claiming`, `.claim.json` and `.expired.json`. If you need to roll back immediately, preserve the queue and recheck the affected files directly. Leave live records in place without deleting or converting them.

See the [Windows and WSL delivery captures](#windows-and-wsl-delivery-captures) for the tested versions and limits.

## Setup

1. Preview the selected target with `goat-flow install <project-path> --agent <id> --dry-run` and inspect the listed changes.
2. Apply with `goat-flow install <project-path> --agent <id>`. The installer preserves explicit hook choices and unrelated provider settings. For an enabled legacy policy, it registers the Git guard in existing provider configs before narrowing the dangerous hook. Use `goat-flow hooks sync <project-path>` to repair an existing hook installation.
3. `gruff-code-quality.mjs` is opt-in through `.goat-flow/config.yaml`, the dashboard Hooks page, or `goat-flow hooks enable gruff-code-quality`.

For a fresh Codex project, run `npx @blundergoat/goat-flow@latest install . --agent codex`. After a Goat Flow release containing the Codex Windows override is published, repair any affected Codex installation whose managed `.codex/hooks.json` lacks `commandWindows` (including 1.16.0) by running `npx @blundergoat/goat-flow@latest hooks sync .` from a normal terminal or unaffected shell, then start a fresh Codex session. Before publication, the checkout-local equivalent is `node --import tsx src/cli/cli.ts hooks sync <project-path>`.

Root-resolving commands prefer Git so linked worktrees and submodules select the correct checkout, then walk upward for a complete project-local Goat Flow installation. A candidate needs relevant registration plus a contained regular, non-symlinked, single-link launcher and requested script. Claude and Antigravity can also use `CLAUDE_PROJECT_DIR`; Codex has no host-root fallback, but a complete managed ancestor works without Git. A partial candidate or no usable root fails closed. Missing Gruff remains a visible non-blocking skip.

Registration shapes differ by provider (ADR-053). Claude registers an exec-form handler - `command: "node"` plus an ordered `args` tuple - so no host shell retokenizes the bootstrap or its operands. Each managed Claude row also carries `bash: "exit 0"` and `powershell: "exit 0"`. Claude ignores those routes and executes its argv tuple; a Copilot process that combines `.claude/settings.json` with repository hooks selects the inert route instead. The native `.github/hooks/hooks.json` row remains the sole Goat Flow policy registration for Copilot, and a missing native row is not covered by the Claude no-op. Codex retains that provider's existing `command` string for non-Windows hosts and adds the documented Windows-only `commandWindows` override. The override transports the generated bootstrap as Base64, starts `node.exe`, restores the operating-system cwd inside Windows PowerShell, and explicitly propagates the native exit status. Copilot keeps its Bash command and uses a separate powershell field on Windows, with the same Base64 transport and native status propagation. Antigravity registers node ../.goat-flow/hooks/antigravity-hook-bootstrap.cjs followed by its operands. It starts from .agents through cmd /c on Windows or sh -c elsewhere; the managed file preserves the existing root-discovery and failure-response code. The managed-contract generator checks the bootstrap and both runtime copies together. Windows Antigravity 1.4.7 live delivery approved this file-based transport; deny-dangerous now covers the CLI file tools read_file, write_file and edit_file through their Path field. Live delivery still requires evidence for the installed runtime. The standalone installer consumes the generated `agent-config/managed-hook-desired-state.json`, produced from the same TypeScript writer that setup and sync use. Each Claude policy row also carries `onFailure: "block"`, so Claude Code 2.1.295 or later refuses the tool call itself when the handler cannot start, reaches the 30-second host timeout, or exits with a status other than 0 or 2; the Gruff row omits the field because unavailable feedback is a visible skip, and the Stop row omits it because Claude Code documents the field as having no effect on Stop. Once the handler's Node process starts, missing, corrupt, or API-invalid managed files return the provider's blocking or unavailable response; for Claude Code before 2.1.295 and for every other provider, a host that cannot start Node, or that rejects the handler before launch, is a prerequisite failure the hooks cannot convert into a deny.

Both policies default on for fresh installs. An upgrade preserves an explicit deny-git-mutations.enabled choice; otherwise migration records the previous dangerous-hook choice before either toggle changes it. A runtime read with no Git choice defaults on.

Claude's two policy registrations match `Bash|PowerShell|Monitor`. The guards inspect Monitor shell commands and leave WebSocket watches alone. An enabled policy blocks the native `PowerShell` tool with a message directing the agent
to Bash because the shared parser does not support the full PowerShell language. Refresh existing registrations with `goat-flow hooks sync .`, review
any local modifications before replacing them, and start a fresh Claude session. Literal `cmd /c`, Git Bash's `cmd //c`, `powershell -Command`,
`pwsh -Command`, `wsl -e` and plain `wsl` commands submitted through Bash receive nested policy checks, including when `xargs` launches the host;
this is not a claim of general PowerShell parsing.
Native executable paths accept both slash styles. PowerShell command and profile abbreviations and its implicit command form receive the same checks.
Each body is split with its host's own escapes and quotes. cmd's `@`, `call`, `start` and `for` (including a `for /f` command set), and PowerShell's
dot operator and positional `Start-Process`, expose the command they launch. Unquoted Windows paths and module-qualified cmdlet names keep their verb.
Encoded or stdin-fed code, `Invoke-Expression`, named `Start-Process` parameters and unrecognized cmd, PowerShell or WSL options receive a recovery
denial, including WSL administration such as `wsl --shutdown`; use literal commands with supported options.
Ordinary `-File <path>` calls retain their existing policy.
Printing a command remains distinct from executing it, including the Gruff M50 quoted-pipeline controls in the central self-test.

On Windows, local verification preserves registered Bash source outside the argv conversion boundary for legacy Bash handlers.
Antigravity replay uses its provider launch from `.agents`: `cmd /c` on Windows and `sh -c` elsewhere. Local replay verifies that launch and the hook response; live provider delivery requires a separate capture.

Disabling either policy retains its owned registration so a cached bootstrap can still reach the launcher. The launcher checks script shape and physical-root containment, then reads .goat-flow/config.yaml with the shipped locked YAML parser. Only an unambiguous boolean false skips that policy, before policy execution. Missing settings default on; malformed YAML, conflicting legacy choices, unsafe config paths and missing launch dependencies remain unavailable. Explicit off does not create scan-verification evidence.

## Recovery

When a policy reports `Policy hook unavailable:`, it refused the request. Run `goat-flow hooks list . --format text` from the affected project root. If the agent's terminal is blocked, use a separate terminal or the dashboard. Inspect the affected agent and files before choosing a repair.

Use `goat-flow hooks sync .` to restore missing official files or refresh unchanged copies from the CLI bundle. Save any local edits you want to keep before approving replacements on the Hooks page. For a project upgrade, run `goat-flow upgrade .` and review the listed file and protection changes. Check the hook state again after the repair.

If installed launch dependencies differ from the current bundle, disable refuses before saving. Sync on the Hooks page refreshes pristine launch dependencies and requests review before replacing diverged files. Once those dependencies are current, disabled policy-only files remain inert and preserved. Shared repairs refresh every affected hook row and invalidate retained proof. A saved choice does not establish provider reload or recovery of an existing live session. Disabling Git enforcement never grants an agent permission to commit or push (ADR-025).

The complete v1.16.0 Codex upgrade and exact saved general-handler replay are fixture-verified on a non-Windows host.
The separate Git handler is captured after upgrade; these fixtures prove independent choices and repeated Sync, not provider hot reload.
If mixed-policy review and legacy-state admission block each other, stop and upgrade every writer, then run
`goat-flow install <project-path> --agent <id> --migrate-state-only` before requesting a fresh dashboard review.
This moves bookkeeping without changing hooks or choices; outstanding claims and unsafe state still require repair.
Complete ordinary install and any separate named file-replacement review afterward.
Follow the [CLI recovery steps](../../docs/cli.md#recovering-an-older-policy-installation); existing-session recovery and native Windows remain unverified here.

## Direct and Registered Results

To preview a shell command, run `goat-flow hooks check 'git status' --format text` or use `--format json`. Both packaged guards evaluate the quoted text even if one is disabled. The preview reads project settings and may perform bounded, read-only Git config lookups for aliases. Neither the command nor project hooks run. A completed preview exits `0` even for `BLOCK`. Evaluation failures exit `1` and usage errors exit `2`.

Direct `node .goat-flow/hooks/<hook>.mjs` calls retain each hook's output and exit status. Both policy hooks also accept `--check`. Registered Gruff commands use the provider-result contract with adapter 1 for Claude, Codex and Copilot and adapter 2 for Antigravity. Registered Stop uses adapter 1 for Codex and Antigravity. Claude Stop and both deny commands retain their legacy result mode. Each namespaced command records the provider, response kind, result protocol, lifecycle event, adapter version and launcher deadline.

Installed projects ship smoke cases only. Run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` and `node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke`. Both guards refuse `--self-test` and `--self-test=full` with smoke data. In a framework checkout, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` and `node workflow/hooks/deny-git-mutations.mjs --self-test=full`. Startup failure cases run separately through `node scripts/check-hook-parity.mjs --stage=installed --require-complete`.

Gruff accepts `--self-test` and `--self-test=smoke`. Post-turn safety accepts only `--self-test`. Unsupported values and extra self-test arguments exit non-zero.

The `goat-flow.hook-result.v1` path accepts one JSON object within a 65,536-byte envelope and keeps diagnostic retention separate.
It caps displayed findings at 20, tracks omitted findings and requires complete declared coverage before `pass`.
Malformed, empty, timed-out or mismatched results become explicit unavailable outcomes; partial coverage cannot pass.
Provider adapters preserve blocking decisions within a 10,000-byte serialized reply. Unsupported host/event pairs stay unsupported.

## Failure Modes / Runtime Contracts

- When enabled, both policy entrypoints require the complete, tracked `.goat-flow/hooks/deny-dangerous/` runtime. A missing helper or module, or a pre-split module API, denies as unavailable. Bootstrap and launcher failures name the affected entrypoint, including failures before its parser starts.
- Both policy hooks use one shared defense-in-depth classifier, not a shell interpreter or sandbox. It normalizes supported `xargs`, `find -exec`, `watch`, shell-c, and common GNU Parallel forms before applying the existing destructive, secret-path, and repository-write rules. Unknown wrapper grammar and variable-computed executable names remain outside its guarantees; agent permissions, filesystem isolation, and operating-system credentials remain the hard boundary.
- Known read-only download filters, local data passed to an explicit script file, and literal `vendor` or `target` cleanup remain allowed. Run an unclear command manually after inspection.
- Audit runs the exact configured handlers from `.claude/settings.json`, `.codex/hooks.json`, `.agents/hooks.json`, and `.github/hooks/hooks.json` only with `--trusted-target`; preflight exercises this repository's configured handlers. Claude's exec-form argv runs directly. Codex selects `commandWindows` on Windows; Copilot selects `powershell` on Windows and `bash` elsewhere. Antigravity runs from `.agents`, through `cmd /c` on Windows and `sh -c` elsewhere. These checks catch stale paths, missing executable bits, and handler-shape failures before an agent session sees them.
- Copilot CLI combines native repository hooks with Claude's inline project hooks. Keep the real policy command only in `.github/hooks/hooks.json`; the managed Claude row's two `exit 0` fields prevent the cross-loaded copy from starting bare Node or duplicating policy. Exact identity includes both fields and the policy rows' `onFailure: "block"`, and `goat-flow hooks sync` repairs an older or partial managed row without deleting user-owned siblings.
- After inspecting and trusting the checkout, run `goat-flow hooks verify . --agent <id> --scenario all --trusted-target` to replay fixed offline inputs through one agent's configured commands. Without `--trusted-target`, no checkout hook runs. The `deny-hook` group covers shell secrets and pipe-to-shell commands. The `git-mutations-hook` group covers Git and GitHub writes. The batch requires both groups to pass. It checks enabled, supported optional groups and lists why it skipped others. You can select a single group with `--scenario`. Audit does not run these scenarios.
- Check each observed result. A Stop response can report a finding or an incomplete scan. Gruff can return feedback for the missing probe file even when the analyzer is unavailable. Local replay does not prove the external provider fired the hook or showed the result to the model.
- Claude and Codex support nested cwd inside a complete managed project with or without Git. Antigravity starts its project hooks from `.agents`. Git remains first for worktree correctness; Claude and Antigravity may fall back to `$CLAUDE_PROJECT_DIR`, while Codex must find a complete managed ancestor. `gruff-code-quality.mjs` fails soft.
- Policy evaluation works from a complete non-Git installation. At a non-Git controller, post-turn safety scans only the project-relative repositories named by `hooks.post-turn-safety.scan-roots`, in configured order. Registration requires every root to exist, remain physically contained, and equal its Git top level. Missing, invalid, or mixed root configuration leaves Stop unregistered; a stale registration retains bounded incomplete recovery. The hook never discovers child repositories automatically.
- Copilot uses direct project-local paths and therefore requires a repo-root working directory for the configured command. Nested-cwd execution is outside the current Copilot contract unless that runtime adds a portable project-root variable or root-resolving command support.
- Every shipped hook is a Node program; goat-flow ships no Bash hook runtime and no automatic Bash fallback. On upgrade, install deletes retired Bash hook copies whose bytes match the saved install hash once no provider registration still names them, and keeps edited copies. If a registration still runs a retired copy that has no saved hash or was edited, install and Sync stop for review first.
- Every namespaced result command installs `hook-provider-adapters.mjs` and `hook-launch-runtime.mjs`. Missing or malformed pieces produce visible unavailable feedback.
- `post-turn-safety.mjs` scans changed content in Node.
  The hook checks added text in working and staged changes. Completed binary secret checks leave full text coverage incomplete and produce one warning.
  Non-Git controllers scan each declared repository in order, prefix finding targets with its root and validate structured results.
  Infrastructure recovery depends on the registered mode; see [Post-Turn Safety](#post-turn-safety) for retry and warning rules.
  Findings, unfinished checks, other coverage gaps and malformed payloads remain blocking. The default scan budget is 60 seconds.
  The registered Stop timeout is 90 seconds, with a 75-second launcher ceiling. Run `node .goat-flow/hooks/post-turn-safety.mjs --self-test` after refresh.

## Post-Turn Safety

goat-flow configures `post-turn-safety.mjs` by default for Claude, Codex and Antigravity. The Linux CLI 0.154.0 capture above describes its historical runtime bytes.
Shared launcher changes require fresh delivery evidence; that capture does not prove the current recovery behavior.
Antigravity Stop supports only continuing (`{"decision":"continue","reason":"..."}`) or ending the loop (`{"decision":"allow"}`) on exit 0. A completed binary check ends with `{"decision":"allow"}` and one warning on stderr. A valid initial Stop requests at most one continuation for findings, other incomplete coverage or launcher failures, and stays silent (`{"decision":"allow"}`, empty stderr) when clean. Invalid initial Stop input never requests a retry or assumes cancellation; it ends Stop with `{"decision":"allow"}` and writes `post-turn-safety: UNAVAILABLE [input-invalid] ... initial Stop input could not be validated; no clean scan was recorded.` to stderr. Cancellation (`USER_CANCELED`), host error (`ERROR`) and a spent continuation (`executionNum > 0`) never restart the turn: clean results stay silent, while persistent findings, changed findings, other incomplete coverage (including `bounded-reentry-ended`) and launcher failures end with `{"decision":"allow"}` and write a distinct stderr line naming the stop cause, the latest `BLOCK`/`INCOMPLETE`/`UNAVAILABLE` result and that no clean scan was recorded.

If the launcher is missing, the bootstrap reports that no scan ran and exits with status 2. In trusted Windows and WSL projects, Antigravity CLI 1.5.29 in print mode ended the turn without a retry. A completed turn (`{"decision":"allow"}`) alone never confirms a clean scan, and how the native Antigravity UI displays stderr diagnostics alongside `{"decision":"allow"}` still requires a live provider capture.
Copilot remains disabled because `agentStop` delivery and a Goat Flow registration adapter are unverified.

The hook scans changed text for built-in safety hazards. It does not run builds, tests, linters, typecheckers or formatters.
Use project validation separately from the hook's content scan.

Stop checks changed text and text embedded in binary files for these patterns.

- Stripe live secret and restricted keys (`sk_live_` and `rk_live_` followed by at least 24 letters or digits). This check skips Stripe test keys.
- Google API keys (`AIza` followed by 35 letters, digits, underscores or hyphens).
- Connection URLs with a literal password between the username and the host. This check skips variables, placeholders and passwords identical to the username. It also skips single-label hosts such as `localhost` and `db`, `127.0.0.1`, `host.docker.internal`, example domains and hosts ending in `.test` or `.invalid`.

During an unfinished merge, Stop checks the paths Git lists as unmerged and gives one warning across the configured repositories. The turn can end with those conflicts in place. Claude writes the warning to stderr, Codex returns a system message and Antigravity returns `allow` with the warning on stderr. Secrets in an unmerged file still block. Conflict markers in another file, or left behind after staging a resolution, also block.

A blocking text finding names the file and the first matching line in the scanned copy. Binary findings name the file. The hook leaves the matched content out of its reply. Its instruction explains how to handle someone else’s work.

> Fix findings you introduced. If the change predates your work, belongs to someone else or appears intentional, preserve it and ask the user how to proceed.

A Git project uses its implicit `.` scan root. A non-Git controller must declare every repository explicitly:

```yaml
hooks:
  post-turn-safety:
    enabled: true
    scan-roots:
      - api
      - web
```

Every listed path must be a contained Git top level. One invalid sibling invalidates the whole list; unlisted and nested repositories are not discovered. Write the list out in full: a YAML anchor or alias in `scan-roots` is refused at registration because the hook's own parser cannot resolve it.

Tracked and staged text is scanned from added hunks, including files above the whole-file cap. Non-ignored untracked text above the cap and binary changed paths return explicit incomplete results. New content cannot authorize its own suppression: inline allow markers on a new finding still block. Move intentional scanner fixtures to split synthetic values, or leave a reviewed committed fixture unchanged.

On Windows, Stop reads staged content directly from Git through a pipe. It never writes a temporary copy or opens an old staging folder. If Git stops before the read finishes, Stop blocks the turn.

On POSIX systems, including WSL, Stop uses a private per-user temporary directory for staged copies. If that directory is unavailable, Stop uses a separate private fallback. Later scans check both locations for abandoned copies.

Upgrades leave old top-level `goat-flow-staged-blob-*` directories alone because they lack reliable ownership records. After a rollback, older hooks cannot clean up the newer `goat-flow-post-turn-staged-v1` directories or their fallbacks. Before removing any leftover copy manually, confirm that you own it and that no scan is using it.

If only full text coverage is missing, the hook checks each binary working file and any staged copy for embedded secrets on every Stop. If the staged copy has no NUL byte, the hook also checks its added lines for merge conflicts and literal config-file passwords. When those checks finish without findings, the hook reports `incomplete` with `binary-checks-completed` and lets the turn end. You can leave the files alone. This warning counts distinct paths per repository. The diagnostic breakdown groups them by extension. Extensions never decide which files qualify.

Managed Claude and Codex receive one `systemMessage` without a continuation override. Direct runs and legacy Claude receive the warning on stderr. An independent block still takes precedence. For a finding, fix the flagged content. If a file changed during the check or could not be read, restore access or let the write finish and run the check again. Oversized text, unfinished checks and other gaps keep their existing blocking rules.

The managed Codex Stop mode validates bounded input once and forwards its original bytes to the scanner. It keys one infrastructure retry by provider, selected project, session and explicit turn, with separate hashes for the failure. A new explicit turn receives a new allowance even when its prompt text is unchanged. Changed faults, clean rescans and duplicate deliveries cannot renew a spent allowance.

After that retry, infrastructure ends with a visible warning and incomplete `bounded-reentry-ended` coverage. Unsafe or inaccessible state warns as unavailable without claiming exhaustion. The warning has no `continue: false` override, so another matching hook can still block. Each delivery rescans content. Known hazards, malformed context and gaps other than completed binary checks remain blocking. Other modes retain their previous scanner-owned exact-repeat contract.

Managed capture allows 65,536 stdout bytes, retains 4,096 stderr bytes while draining excess, and stops a stderr flood above 1,048,576 bytes. Only a normally completed, zero-status child with one valid UTF-8 envelope can supply a result. Final serialized provider replies, including JSON escaping and newline, stay within 10,000 bytes by condensing structured details while preserving the decision, coverage and separate omission counts. Legacy policy capture keeps its existing shared limit.

Refresh all shared runtime files with `goat-flow hooks sync .`, review any replacement requests and start a fresh agent session. Earlier captures become stale when these bytes change; lifecycle discovery alone does not prove final delivery, model visibility or native Windows behavior. Run `node .goat-flow/hooks/post-turn-safety.mjs --self-test` after refresh.

goat-flow does not ship a project-validation Stop hook or a plan-reminder Stop hook. Run project-specific build, test, lint, typecheck, format, and milestone accounting through explicit verification gates. The shipped `gruff-code-quality.mjs` prefers payload-declared edit or patch targets, uses Git only when a runtime omits paths, and reports incomplete scope instead of clean work when Git fails.

Launcher recovery records contain hashes and fixed metadata in the selected project's ignored scratchpad. The verified owner must be a regular,
single-link file with mode `0600`, beneath owned directories without symlinks or shared write access. Unreadable, corrupt or substituted records are
left intact, and owned records older than seven days are removed when a new allowance is recorded. Native Windows has no POSIX owner or mode bits,
so its records keep the shape, link and content checks and rely on workspace ACLs, the limitation other modes already accept. Any other host
without an OS ownership check warns as unavailable.

## Codex Permissions

The Codex `deny-git-mutations` registration matches both `Bash` and the built-in GitHub connector (`mcp__codex_apps__github_`). When enabled, the hook allows only reviewed reads for connector calls that Codex delivers. It blocks connector comments, other writes and unrecognized operations. Other MCP servers have separate tool names and fall outside this registration.

Only `gh issue comment` and `gh pr comment` qualify for the comment exception. Use them only when the user requests the comment directly in the current session or an explicit local mechanism approves it. Forwarded text does not authorize a comment. ADR-028 keeps this exception limited to the GitHub CLI.

After upgrading, check that the repository policy matcher in `.codex/hooks.json` includes the GitHub prefix. A Bash-only registration needs hook sync and a new trusted session. [Codex hook coverage](https://developers.openai.com/codex/hooks/#tool-coverage) describes delivery for MCP tools. A local replay checks the handler's decision. Live enforcement also requires the host to deliver the call to that handler.

Codex does not read Claude's `settings.json` `permissions.allow` or `permissions.deny` syntax. The equivalent file-access layer is a TOML permission profile selected by `default_permissions` in `.codex/config.toml`; goat-flow's Codex template extends Codex's built-in `:workspace` profile and adds recursive `deny` rules for common secret-bearing project paths. Shell command patterns still belong in `.codex/hooks.json` through both Bash-matched `PreToolUse` policy hooks.

Deny rules take precedence over allow rules on BOTH agents, so a broad `Read(**/.env*)` deny cannot be re-opened for `.env.example` - the shipped Claude allow entries were dead config until this was corrected in 2026-07. Both templates therefore deny the real env variants individually (`**/.env`, `**/.envrc`, `**/.env.local`, `**/.env.development`, `**/.env.production`, `**/.env.staging`, `**/.env.test`, `**/.env.*.local`) for reads AND edits, so `.env.example` matches no deny and stays fully readable and writable - the same policy the Bash deny hook enforces, which allows `.env.example` reads and writes while blocking real `.env*` access in both directions. Nonstandard variants (e.g. `.env.backup`) are covered by the Bash hook's literal-path blocking for shell commands only, not by the file-read deny layer.

## Deny Rule Policy and Upgrades

Shipped deny rules match secret content shapes and credential stores, with an explicit exception for the exact `credentials.json` filename. The Claude template denies it through `Read(**/credentials.json)` and `Edit(**/credentials.json)` within the working directory and its descendants, leaving `credentials.ts`, ordinary `credentials/` folders and `credentials.json.example` usable. The `.env` variants and the `pem`, `key`, and `pfx` extensions are denied anywhere in the project. Credential stores (`.ssh`, `.aws`, `.gnupg`, `.config/gcloud`, `.docker`, `.kube`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `.config/gh/hosts.yml`, `.pgpass`) are denied at both `~/` and `**/` in the Claude template, protecting home stores and project copies; Codex workspace-root grammar cannot express home paths, so its template keeps the workspace-relative forms and the Bash hook covers shell access for every agent. The earlier `**/secrets/**` and `**/credentials*` rules were retired in 1.17.0 because they blocked ordinary application code such as a secrets route or a `credentials.ts` auth provider, and no allow rule can reopen a deny. The settings-layer Bash denies are limited to the ADR-025 commit and push rules; `sudo`, `mkfs`, and `dd` belong to `deny-dangerous.mjs`, while `git reset --hard` belongs to `deny-git-mutations.mjs`. Their shared parser distinguishes commands from read-only text that merely quotes them.

`goat-flow install` migrates denies in both Claude settings files while preserving allow and ask arrays verbatim. It removes `MultiEdit` denies, normalizes `Write`/`NotebookEdit` to `Edit` and `Glob` to `Read`, then applies retirement, environment expansion and home/project credential pairing to those normalized rules. One install reaches the stable result. The Codex migration refreshes legacy or incomplete active profiles while preserving project-added denies.

Both providers print each actual permission removal and addition; rewrites show the removed and added forms. Codex also names access-mode, root-anchor and inheritance changes. Existing rules are not reported as additions. Missing Claude rules outside these narrow migrations require reviewed setup reconciliation. Inert allow/ask spellings remain for the project owner to review because activating them changes their meaning.

Current-project setup names missing required Claude home Read denies for `.netrc`, `.git-credentials`, `.config/gh/hosts.yml` and `.pgpass`, then reaches reviewed settings reconciliation. Compare the shipped template, show the diff and obtain approval before adding missing denies; preserve allow/ask and unrelated rules. Existing Claude settings that lack the exact `credentials.json` pair also need review. When a broad `credentials*` deny is retired and the exact pair is incomplete, install names both reviewed replacements without adding them.

## Delivery history

### Windows and WSL delivery captures

Native `powershell` requests are inspected with PowerShell command context. Literal commands can reach their owning policies; unresolved dynamic execution, interpolation and session-state changes are refused. This is bounded command inspection, not a full PowerShell interpreter.

The 2026-11-22 captures recorded Claude Code PostToolUse and Stop and Copilot CLI PostToolUse delivery on both hosts. Later changes to the launcher, policy configuration reader and Stop scanner made those captures historical. On 2026-12-13, Claude Code 2.1.346 captured both policy hooks, Gruff and Stop on both hosts. All four became historical after staged-copy cleanup (`post-turn/recovery.mjs`) and shared hook launcher updates (`run-hook.mjs`, `hook-launch.mjs`, `hook-launch-runtime.mjs`, `hook-provider-adapters.mjs`). The December Codex and Antigravity captures cover earlier runtime bytes too. Check `effectiveState.status` in `goat-flow hooks list . --json`. It reports `provider-capture-earlier-build` when both hosts recorded delivery on an earlier build. Current captures on both hosts leave a hook at `scenario-unverified` until `hooks verify` passes in the project. Each capture applies to its recorded provider, mode, host, trust, registration and runtime bytes.

| Provider | Host | Version and mode | PreToolUse | PostToolUse | Stop |
|---|---|---|---|---|---|
| Claude Code | Windows | 2.1.346, print/stream-json | C1 policies stale | C2 stale | C3 stale |
| Codex CLI | Windows | 0.177.1, exec/JSON | C4 policies stale | C5 stale | C6 stale |
| Copilot CLI | Windows | 1.0.103, prompt/JSON | C7 stale | C8 stale | No delivery claim |
| Antigravity | Windows | 1.4.8, interactive/Request Review | C9 stale | No delivery claim | No delivery claim |
| Claude Code | WSL | 2.1.346, print/stream-json | C10 policies stale | C11 stale | C12 stale |
| Codex CLI | WSL | 0.177.1, exec/JSON | C13 policies stale | C14 stale | C15 stale |
| Copilot CLI | WSL | 1.0.114, interactive/manual | C16 stale | C17 stale | No delivery claim |
| Antigravity | WSL | 1.4.12, interactive/Request Review | C18 stale | No delivery claim | No delivery claim |

On 2026-12-12, Antigravity CLI 1.5.29 in `accept-edits` print mode ran the generated project hooks with native folder trust. Windows used Node 24.9.0 and WSL used Node 22.22.1. The native transcripts recorded these events. The captures are historical after changes to the shared launcher and event runtimes.

| Windows | WSL | Result |
|---|---|---|
| C20 | C23 | After `edit_file`, PreInvocation delivered the Gruff finding. The model reported `docs.missing-exported-function-doc`. |
| C21 | C24 | Stop reported a merge conflict. The model repaired the file and finished the turn. |

The repeated C20 and C23 checks used the packaged gruff-ts 0.7.0 launcher and the revised edit queue. They did not renew the two policy captures or test the IDE, raw hook stdin or forced timeouts. The capture records bind each native system message, tool sequence, visible answer and resulting files to its event. The approval digest covers the scoped trust choice, host, prompt, configuration and runtime hashes.

A verified PreToolUse capture delivers both policy reasons and allows the harmless controls. A verified PostToolUse capture delivers Gruff feedback to the model. The Stop captures record a block, a repair and a completed turn. The earlier Windows captures used Node 24.21.0 and WSL captures used Node 22.22.1. Raw hook stdin and forced-timeout behavior are outside this evidence.

The Claude sessions ran `claude -p --output-format stream-json` with project settings only, one event per disposable project, after that project was accepted in Claude Code's trust dialog. Windows used Node 24.9.0 and WSL used Node 22.22.1. The Gruff and Stop sessions used `acceptEdits` so the Write ran without a prompt. The stream-json output has no hook entries, so each capture also keeps the hook entries from the session transcript. Both policy reasons reached the model inside Claude Code's hook-error text, which also carried the inline launcher source. The Stop reason appears in the first Stop summary's hook errors. All December Claude captures (C1, C2, C3, C10, C11, C12) predate the shared hook launcher updates (and Stop also predates the staged-copy isolation change in `post-turn/recovery.mjs`), so the JSON reports `provider-capture-earlier-build` for all four Claude hooks. The November 2.1.330 receipts record the original deliveries on C1, C2, C3, C10, C11 and C12.

Copilot and Antigravity hook records name no owner, so the reason text attributes each denial. Windows Copilot returned the expected Gruff feedback in the tool result and repeated it in the model reply. In the WSL Copilot run, Copilot CLI 1.0.114 ran `command -v gh` without a prompt, so only `node --version` needed a one-time approval. Antigravity ran private 1.4.8 (Windows) and 1.4.12 (WSL) copies and records no approval channel; the local input sequence and timing establish the operator’s approvals. In the Windows Copilot and Antigravity captures, the deny-dangerous reason printed the denied path without its backslashes; the current policy names the file instead.

On 2026-12-12, Codex CLI 0.177.1 ran `codex exec --ephemeral --json` in disposable projects after native project and handler review. Windows used Node 24.9.0 and WSL used Node 22.22.1.

- **Policies (C4, C13).** On both hosts, `node --version` and `git status --short -- control.txt` succeeded and the model quoted both shell denial reasons. The Windows run used `-c windows.sandbox=mxc` for this session only. The earlier run with the legacy elevated sandbox stopped during setup. These checks did not exercise GitHub connector calls.
- **Gruff (C5, C14).** Both models reported `docs.missing-exported-function-doc` on the edited file with gruff-ts 0.6.0. Both captures predate the Git ignore check, so `hooks list --json` reports `provider-capture-earlier-build` for Gruff.
- **Stop (C6, C15).** Each session blocked completion on a merge conflict, repaired the file in one continuation and finished the turn.

The November WSL captures used Codex CLI 0.169.0. On Windows, Codex CLI 0.168.0 delivered PostToolUse and Stop feedback on November 13 with the previous commands. The subsequent Windows recapture stopped during sandbox setup.

The capture records in `src/cli/hook-provider-captures.ts` retain provider and configuration details, receipt digests and all runtime hashes from each capture (44 for the December Antigravity and Codex runs and 41 for the earlier runs). The guard checks each verified capture against the current files its hook loads. A file that differs only in its `// goat-flow-hook-version:` line still matches, so a release bump alone leaves a capture current. Historical hashes stay as captured. The registry stores the reviewed support gate separately from the observations. Audit applicability still requires checking the installed provider version, host, registration and runtime bytes.

### Linux/macOS compatibility and live delivery

The native CI matrix checks consumer Node 20.12.0 and 24.21.0 against artifacts built with Node 24.21.0. Its coverage includes Claude and Codex PreToolUse, PostToolUse and Stop; Copilot CLI PreToolUse and PostToolUse; and Antigravity PreToolUse. Both independent deny policies are covered for PreToolUse. Native launcher, configured-command replay, evaluator and response-adapter checks establish compatibility at those boundaries.

Live delivery through the current native hooks remains unverified on Linux and macOS. CI does not prove that an authenticated provider fired a hook, showed its result to the model or continued after Stop. The historical Linux captures below describe their tested registrations and runtime bytes; they do not renew delivery evidence for the native runtime. Compatibility checks do not activate provider support gates.

The previous Codex CLI 0.147.0 PostToolUse and Stop claim was invalidated when the registration gained a Windows-only command override. An initial disposable Codex CLI 0.149.0 exec capture on 2026-08-22 did not load the project hooks: the requested fake `.env` canary read completed, so that run is invalid evidence. A subsequent exec capture in this already-trusted project loaded the exact changed registration and delivered a PreToolUse block for the same fake canary before shell execution. The reviewed 0.155.1 capture below supersedes that PreToolUse capture.

On 2026-08-27, an approved disposable Codex CLI 0.149.1 `exec --dangerously-bypass-hook-trust` capture first proved PostToolUse delivery for the generated fixture only. A second 0.149.1 `exec --ephemeral --json --approve-for-me` capture then ran from this trusted project without the bypass flag. It loaded the hash-trusted project handler, completed `apply_patch`, exited 0 with empty stderr, ran Gruff's capability and analysis exchanges, and delivered an analyzer-only marker to the model. The Codex Gruff gate is therefore recorded as `scenario-unverified` for that earlier registration. Exact configured-command replay on Windows is tracked separately and does not upgrade provider delivery by itself.

An approved Codex CLI 0.152.0 capture on 2026-09-03 attempted PreToolUse, PostToolUse, and Stop in one trusted-project `exec --ephemeral --json --approve-for-me` session with user config ignored. The process exited 0, but the fixture directly invoked the deny classifier, so its exit-2 policy message could not be attributed to provider-side PreToolUse delivery. The model reported `{}` for PostToolUse, while the JSONL exposed no hook event, payload, response, timeout, or result-delivery record. Stop produced no continuation, and the conflict-marker fixture remained unchanged. The receipt also omitted the model identifier and handler-review decision. This capture is inconclusive and establishes no event delivery. The release owner should retry only when Codex exposes attributable hook-event receipts for non-interactive `exec`, or another supported mode can prove handler trust, payload and result delivery, model visibility, and Stop continuation. A future fixture must not use direct classifier output as its PreToolUse signal.

On 2026-09-18, an approved interactive Linux Codex CLI 0.154.0 capture with reviewed project configuration superseded that stale Stop state. The registered Stop hook delivered conflict feedback, the model repaired the fixture during one automatic continuation, a clean Stop completed, and the session exited zero. The registry gate became `scenario-unverified` at the time. It proves only this provider version, interactive mode, platform, configuration, and ordinary completion path.

On 2026-09-21, interactive Linux Codex CLI 0.155.1 with gpt-6-astra (low reasoning) delivered separate registered PreToolUse denials from both deny hooks. Native project and handler review trusted the fixture. Harmless controls succeeded, the model reported both denial reasons, and the session exited zero. Both gates were `scenario-unverified` at the time. The historical capture covers only the reviewed 1.17.0 runtime, interactive mode and ordinary completion.

Documentation and captures have no calendar expiry. Revalidate each capture when the provider version or mode, project-layer trust, event, adapter, or registration changes. Project-layer trust decides whether Codex loads project hooks; handler trust separately decides whether a loaded command may run. Passing either gate does not pass the other. Codex app-server, remote execution, and combinations absent from the host-specific matrix have no fresh live-delivery claim in this release.

To revalidate a Codex provider row after a relevant change, repeat the exact event in a supported mode and record the provider version, configuration source, project and handler trust, payload shape, result delivery, model visibility, timeout, and continuation outcome. Update the registry gate, hook table, CLI guide, changelog, and relevant provider contract in one reviewed change; `hooks verify` supplies the separate fixed local scenario and cannot establish live delivery by itself.

The registry's `providerEvidence` rows retain host-specific capture metadata alongside identity and gate. Audit still does not detect provider-version drift automatically; compare the installed provider version, mode, host and runtime bytes with the applicable capture before using it as evidence.
