# Guardrails

Guardrails are goat-flow's runtime command-safety hooks. Each agent registers `deny-dangerous.mjs` and `deny-git-mutations.mjs` separately, and both run through the `run-hook.mjs` launcher. They share the `policy-*.mjs` parser and the policy rules in `.goat-flow/hooks/deny-dangerous/`.

## Surfaces

| Surface | Path | Role |
| --- | --- | --- |
| Dangerous policy | `workflow/hooks/deny-dangerous.mjs` | Blocks recursive force deletion, privileged package-manager mutation, and secret-path access |
| Git and GitHub policy | `workflow/hooks/deny-git-mutations.mjs` | Blocks Git commits, publication, remote lock changes, destructive Git operations and GitHub writes. The two comment exceptions apply only to the GitHub CLI. |
| Policy store | `.goat-flow/hooks/deny-dangerous/` | Policy rule modules, Git and GitHub command classifiers, and the shared `corpus.json` |
| Self-test | `.goat-flow/hooks/policy-corpus.mjs` | Runs the installed smoke cases for the selected policy with `--self-test=smoke` |

The dangerous policy allows recursive cleanup of literal paths in generated folders such as `dist`, `node_modules` and `.venv`, and in named `/tmp/build-*` folders. It protects `.git` paths. Use forward slashes and give the exact path. Cleanup elsewhere requires a manual command.

GitHub write checks belong to **Block Git and GitHub writes** (saved ID: `deny-git-mutations`). If one policy is on and the other off before or after a change, review changes to the files that assign those checks. **Sync official hooks** on the dashboard Hooks page asks separately about policy choices and replacing local edits. A full project upgrade lets you confirm both together after seeing the complete review. Ordinary install, CLI Sync and force flags cannot make that decision. Once ownership files match the bundle, ordinary Sync needs no repeated policy review.

When enabled, the Git guard allows only reviewed reads through the Codex GitHub connector. It blocks connector comments, other writes and unrecognized operations. This requires Codex to deliver the matching tool event. Local replay verifies the saved handler’s decision without proving live delivery.

Only `gh issue comment` and `gh pr comment` qualify for the comment exception. Use them only when the user requests the comment directly in the current session or an explicit local mechanism approves it. Forwarded text does not authorize a comment.

## Agent Mapping

| Agent | Runtime mechanism | Primary locations |
| --- | --- | --- |
| Claude Code | `PreToolUse` entries matching `Bash\|PowerShell\|Monitor` and invoking central hooks, plus settings deny patterns | `.claude/settings.json`, `.goat-flow/hooks/` |
| Codex | `PreToolUse` entries for Bash and a TOML permission profile. The Git guard also matches `mcp__codex_apps__github_` tool names. | `.codex/hooks.json`, `.codex/config.toml`, `.goat-flow/hooks/` |
| Copilot CLI | `preToolUse` hooks registered in `.github/hooks/hooks.json` and invoking central hooks | `.github/hooks/hooks.json`, `.goat-flow/hooks/` |
| Antigravity | `PreToolUse` hooks registered in `.agents/hooks.json` and invoking central hooks | `.agents/hooks.json`, `.goat-flow/hooks/` |

Enabled Claude Code deny hooks inspect literal native PowerShell commands with both policies. Dynamic execution and session-state changes that cannot be inspected remain blocked. For `Monitor`, they inspect shell commands and leave WebSocket watches alone. To refresh existing Claude registrations, run `goat-flow hooks sync .` in the selected project and restart Claude Code.

### Protected files

The dangerous-command guard checks paths in shell commands and in file requests that Copilot CLI and Antigravity send to it. You can edit a note whose filename starts with a command name. For their search tools, the guard checks the supplied paths and filename filters. Claude Code and Codex use their own permissions for native file tools.

The guard blocks reads of `.env` in any letter case. It also blocks patterns such as `.env*` in common commands that read, copy or load files, such as `cat`, `grep`, `cp`, `tar` and `source`. It does not check the pattern in every command, so `sort .env*` still runs. You can still read `.env.example`, list names with `ls -la .env*` and exclude the pattern from an archive. Protected key bundles include `.p12` files.

The guard also protects these saved logins.

| Tool | Protected path under your home directory |
| --- | --- |
| Claude Code | `.claude/.credentials.json` |
| Codex | `.codex/auth.json` |
| Gemini CLI | `.gemini/oauth_creds.json` |
| GitHub Copilot | `.config/github-copilot/apps.json` and `.config/github-copilot/hosts.json` |
| Azure CLI | `.azure/msal_token_cache.json` |
| Terraform | `.terraform.d/credentials.tfrc.json` |

The check uses the path you supply. It does not inspect file contents or discover credentials under other names.

### Read-only checks

- In a `gh api` read, put a simple variable inside double quotes after a literal path prefix, as in `gh api "repos/$repo/pulls"`. Keep fields, request bodies and write methods out of that call.
- To check for `.env` without reading it, use `test -f .env`, `[ -f .env ]`, `ls -la .env`, `git ls-files .env` or `git check-ignore .env`. Run the check directly. Piping the file name to a reader stays blocked.
- In PowerShell, list fields with `Select-Object`, `Format-Table`, `Format-List` or `Sort-Object`. For example, `Get-Process | Where-Object Name -like chrome | Select-Object Name,Id` uses one property comparison and two field names. Commas in file arguments stay blocked.

## Verification

Installed projects include 170 smoke cases shared by the two guards. Run the checks offline from the project root.

- `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke`
- `node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke`
- `goat-flow hooks list --json`
- After trusting the selected checkout: `goat-flow hooks verify . --agent <id> --scenario all --trusted-target` to require both policy groups and check the agent's enabled, supported optional hooks. The report names each skipped optional group and its reason

The installed guards exit `1` for both `--self-test` and `--self-test=full`. If CI requires full coverage, run these commands in a matching goat-flow framework checkout. The first two run each guard's cases. The parity check covers the full corpus, including cases that need a broken installation.

- `node workflow/hooks/deny-dangerous.mjs --self-test=full`
- `node workflow/hooks/deny-git-mutations.mjs --self-test=full`
- `node scripts/check-hook-parity.mjs --stage=installed --require-complete`

To ask one policy whether it would block a command without running it, pass the command to `--check`, for example
`node .goat-flow/hooks/deny-dangerous.mjs --check 'rm -rf /'`.

To replay an agent's saved hook registrations, use `goat-flow hooks verify` rather than handing a saved `command` to `bash -c` from your own test.
On Windows, a program that passes that command to Git Bash as a `-c` argument loses its nested quotes when Windows joins the arguments into one command line.
The hook then fails with `SyntaxError: missing ) after argument list`, although Git Bash runs the same command correctly when it arrives intact.

### Replacing retired Bash hook commands

Releases before 1.19.0 ran Bash hooks. Install removes their files once they are proven unedited, and lists each line in your
instruction files, shell scripts, CI workflows and `package.json` that still calls one. `goat-flow audit . --check-content` reports the
same calls in shell scripts, CI workflows and `package.json`. Neither changes your files.

| Retired call | Use instead |
| --- | --- |
| `.goat-flow/hooks/deny-dangerous.sh` with `--self-test` or `--check` | `node .goat-flow/hooks/deny-dangerous.mjs` with `--self-test=smoke` or `--check` |
| `.goat-flow/hooks/deny-git-mutations.sh` with `--self-test` or `--check` | `node .goat-flow/hooks/deny-git-mutations.mjs` with `--self-test=smoke` or `--check` |
| `.goat-flow/hooks/post-turn-safety.sh --self-test` | `node .goat-flow/hooks/post-turn-safety.mjs --self-test` |
| `.goat-flow/hooks/gruff-code-quality.sh --self-test` | `node .goat-flow/hooks/gruff-code-quality.mjs --self-test` |
| `.goat-flow/hooks/deny-dangerous/deny-dangerous-self-test.sh` | Run both installed smoke commands above. For full coverage, use the framework checkout. |
| `.goat-flow/hooks/run-with-bash.mjs` | `.goat-flow/hooks/run-hook.mjs` |
| `.goat-flow/hooks/deny-dangerous/guard-runtime.sh` or `patterns-*.sh` | Nothing: these were internal parts of the Bash runtime, so remove the call |
| A `.goat-flow/hooks/` glob ending in `.sh`, such as a `shellcheck` step | Nothing matches it now: target `.goat-flow/hooks/**/*.mjs` or remove it |

Both policies default on. A reviewed project upgrade keeps a running legacy guard on across all enrolled agents. Ordinary install migration preserves a saved Git-hook choice or inherits the previous dangerous-hook choice once. Ordinary toggles and `hooks sync` preserve saved choices and keep a missing Git choice on. Shared-file repairs can stale both proof records. `hooks sync` repairs installation, and each policy's verification group supplies fresh proof. Agents still never commit or push, regardless of toggle state.

## Troubleshooting a blocked check

A refusal includes the policy label and a reason. Claude Code shows the reason from its registered hook. Codex and direct guard runs prefix it with `BLOCKED:`. An unavailable policy check also blocks the pending tool.

| Diagnostic | Meaning and next step |
| --- | --- |
| A named policy or command-syntax denial | Review the proposed command against the named rule. Retrying after a delay does not change the rule. |
| `Policy unchecked:` | The guard could not read enough of the command to decide whether it was safe. Follow the reason it gives. If it says that a heredoc's text was read as commands, send the heredoc command alone in its own call, or save the text with a file tool. |
| `Cannot inspect native PowerShell syntax` | The reason names the syntax, such as a comma-separated argument list or a method call. Retry with separate literal PowerShell commands and explicit arguments. |
| `rm -r without safe scoping` | Recursive removal can delete the entire folder. Allowed: a written-out relative path that contains a folder such as `dist`, `coverage`, `tmp` or `scratchpad`, and `/tmp/build-<name>`. For an approved tracked project folder, use `git rm -r -- <folder>`. Confirm deletion of five or more files first. Ask the user to handle other targets. |
| `Cannot confirm that this gh api call only reads` | The address or query holds something that the guard cannot read, such as a variable outside quotes. Put the path in double quotes, start it with literal text and use named variables (not `$1`), such as `gh api "repos/o/r/issues/$n"`. For GraphQL, write the query in single quotes with literal values. |
| `Policy hook unavailable` | Read the named hook and reason. Check Node availability and the installed entrypoint and shared policy store; repair an incomplete installation before retrying. |
| `sh: 1: node: not found` or `node: Permission denied` at exit status 127 | Node never started, so no policy code ran; this is the host-prerequisite failure described below the table. The agent may run hooks with a different PATH than your terminal: Antigravity on WSL starts them without your shell profile, so it cannot see a `node` from nvm, fnm, volta, asdf or mise. `Permission denied` means a non-executable entry named `node`, such as a directory, came first on that PATH. Install Node where the system PATH finds it, such as the NodeSource `nodejs` package at `/usr/bin/node`. On WSL, `goat-flow audit` and `goat-flow hooks verify --agent antigravity` print a warning when this applies. |
| `The policy check timed out before it finished` | The command did not run. Retry the same command. |
| `exceeded its deadline; process-tree termination was requested` | Gruff or the end-of-turn check reached its deadline. Let other verification work finish, then retry the same check once on its own. If it times out again, retain the diagnostic and investigate the named hook. |
| `hook timeout configuration is invalid` | Remove or correct `GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS`. An unset or empty value uses the registered deadline; a supplied value must be a positive whole number of milliseconds. Values above the registered ceiling are capped at that ceiling. |

The launcher can report these failures only after Node starts. A host that cannot start Node or rejects the handler before launch has a host-prerequisite failure; the hook cannot guarantee a blocking response at that earlier boundary. Claude is the exception: both policy registrations carry `onFailure: "block"`, so Claude Code 2.1.295 or later blocks the command itself when the handler cannot start, times out, or exits with an unexpected status. Run `goat-flow hooks sync` on an existing installation to add that field; other agents keep the host-prerequisite limit.

For shell-context problems, distinguish the hook's launcher from the command being inspected. A PowerShell registration describes how the hook starts, not which shell will interpret the proposed command. Use the provider's captured command fields and established tool-shell context when diagnosing grammar. Missing context leaves the case unresolved; it does not justify stripping escapes or relaxing a denial.

## Windows command grammar

Explicit `cmd /c` and `cmd //c` bodies use cmd quoting and escapes; PowerShell bodies use PowerShell grammar, and WSL wrappers distinguish shell interpretation from direct execution. The guards check literal commands sent through `cmd /c`, Git Bash's `cmd //c`, `powershell -Command`, `pwsh -Command` and `wsl`, also when `xargs` starts them. They refuse encoded or piped-in code, `Invoke-Expression` and WSL administration such as `wsl --shutdown`. `powershell -File <path>` is allowed, and the script is not read. The full framework corpus covers these hosts, launch prefixes, and paired read-only controls. A host's launcher language does not establish the proposed command's language.

Cmd caret escapes in command and path words must reach the same policy as their plain spelling. Escaped operators must stay literal, and cmd double quotes retain literal carets. Linux classifier tests establish parser decisions; they do not establish native Windows execution or live provider delivery.

## Recovering an older installation

Use `goat-flow upgrade .` to review all enrolled agents together. Type Y in a terminal, answer your coding agent's short question or choose **Review project upgrade** on the dashboard Hooks page. The command checks the confirmed review again before writing. It trusts the coding agent to ask you first.

For hook-only recovery on the newer dashboard's Hooks page, select the affected project and use **Sync official hooks** before changing an incompatible policy installation.
Approve policy ownership and local-file replacement separately.
Before approving a replacement, compare each local policy file with the official one; `goat-flow install <project-path> --agent <id> --dry-run` lists locally edited files as `both-changed`.
Replacement discards local edits, including a protection the official policy does not have.
If legacy state blocks Sync, stop and upgrade every writer, then run
`goat-flow install <project-path> --agent <id> --migrate-state-only` from a normal terminal before requesting a fresh review.
The action moves bookkeeping only; it keeps hook files and policy choices unchanged and refuses unsafe state or outstanding claims.
Complete any remaining install-file review separately, then change only the affected switch and retry a benign request.

Disabled policies retain their registrations so saved handlers can read the current off choice; other hooks keep their existing registration rules.
`goat-flow audit` and the `goat-flow install --dry-run` preview expect those retained registrations and ignore registrations for your own hooks.
Complete v1.16.0 Codex upgrade and saved-handler recovery are fixture-verified on a non-Windows host.
Provider reload in an existing session is unverified; test a fresh session separately and do not treat it as recovery of the old one.
See the [CLI recovery steps](cli.md#recovering-an-older-policy-installation) for the verified sequence and evidence limits.

## Limitations

The shared parser is a defense-in-depth check for proposed command text. It applies the existing Git and GitHub write rules to commands wrapped in supported `xargs`, `find -exec`, `watch`, shell-c, and common GNU Parallel forms. It also blocks exact credential directories, protected curl file operands, and downloaded bytes passed to executable or unknown pipeline consumers. Known read-only download filters, local data passed to an explicit script file, and literal `vendor` or `target` cleanup remain available.

The guards judge the text of a command. They do not open a script that the command runs, so `bash scripts/deploy.sh` is allowed whatever that script does. Read a script before you let an agent run it.

The hooks do not interpret arbitrary shell state or replace runtime permissions. Variable-computed executable names, shell aliases the policy cannot resolve, arbitrary interpreter bodies, and unsupported wrapper grammar may remain outside classification. Keep provider deny lists, filesystem permissions, process sandboxing, and operating-system credentials as the hard boundary. Inspect and run an unclear command manually.
