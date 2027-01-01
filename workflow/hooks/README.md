# goat-flow hooks

goat-flow installs up to four hooks that check what a coding agent does in your project. This page covers what each hook blocks, how to check it and how to turn it off. The details come after that.

If a command was refused, find its message in the [command guard guide](../../docs/guardrails.md#troubleshooting-a-blocked-check).

## What each hook does

| Hook | ID | When it runs | Default |
|---|---|---|---|
| Block dangerous commands | `deny-dangerous` | Before a shell command. In Copilot CLI and Antigravity, also before file tools | On |
| Block Git and GitHub writes | `deny-git-mutations` | Before a shell command. In Codex, also before GitHub connector calls | On |
| End-of-turn safety check | `post-turn-safety` | When the agent finishes a turn | On, except in Copilot CLI |
| Gruff code quality | `gruff-code-quality` | After an edit | Off |

### Block dangerous commands

| Refused | Example |
|---|---|
| Deleting folders outside recognized build output and caches | `rm -rf src/old-module`, `find . -name '*.log' -delete` |
| Reading or copying files that hold secrets | `cat .env`, `cp -r ~/.ssh /tmp/export`, `gh auth token` |
| Running a download or piped text as a program | `curl -s https://example.com/install.sh \| sh`, `echo hi \| bash` |
| Emptying a file | `> important.txt`, `truncate -s 0 important.txt` |
| Changing disks or the system | `mkfs.ext4 /dev/sda1`, `chmod 777 file`, `sudo apt-get install x` |
| Destroying infrastructure or database tables | `terraform destroy -auto-approve`, `mysql -e 'DROP TABLE users'` |
| Commands it cannot read | `eval "$SAVED"`, encoded PowerShell |

Everyday commands still run, such as `rm -rf dist`, `cat .env.example`, `ls -la .env` and `curl -s https://example.com/data.json | jq .name`.

### Block Git and GitHub writes

- **Refused:** `git commit`, `git push`, `git pull`, `git merge`, `git rebase`, `git reset --hard`, `git clean -fd`, `git stash` and GitHub writes such as `gh pr merge 1`.
- **Allowed:** `git status`, `git diff`, `git log`, `git add`, `git fetch origin` and GitHub reads such as `gh pr view 1`.
- **Comments:** `gh issue comment` and `gh pr comment` are allowed. An agent may use them only when you ask for the comment directly. See [Codex Permissions](#codex-permissions) for connector calls.

### End-of-turn safety check

In Claude Code and Codex, the turn cannot end while changed files hold a private key, an access token, a literal password or a leftover merge conflict marker. Antigravity asks the agent to fix it once, then lets the turn end even if the problem is still there. In every agent, conflict markers in an unfinished merge only bring a warning. The reply names the file, and the line for text files. It never shows the secret. See [Post-Turn Safety](#post-turn-safety).

### Gruff code quality

Gruff reports findings on the files the agent just edited. The edit stays in place. It needs a Gruff analyzer and a config file, so read [Setting up Gruff feedback](../../docs/cli.md#setting-up-gruff-feedback) before you enable it.

## Check a hook

| To find out | Run |
|---|---|
| Whether each hook is set up | `goat-flow hooks list . --format text` |
| Whether the guards would allow a command, without running it | `goat-flow hooks check 'git status' --format text` |
| Whether the installed hooks give the right answers | `goat-flow hooks verify . --agent <id> --scenario all --trusted-target` |

`hooks verify` runs hook code from the project, so read the project's hooks before you add `--trusted-target`. The `deny-hook` group covers shell secrets and pipe-to-shell commands. The `git-mutations-hook` group covers Git and GitHub writes. Both must pass. Optional hooks that are off or unsupported are skipped, with the reason.

A pass shows how the installed files behave on this machine. It does not prove the external provider fired the hook or showed the result to the model. For the live sessions that tested that, see the [delivery history](delivery-history.md).

## Turn a hook on or off

Use the dashboard Hooks page, or run one of these from the project:

```bash
goat-flow hooks disable gruff-code-quality
goat-flow hooks enable gruff-code-quality
```

The choice is saved in `.goat-flow/config.yaml`. If you edit that file yourself, some changes need `goat-flow hooks sync .`:

| Hook | Turning it off | Turning it on |
|---|---|---|
| Both command guards | Works from the next command | Works from the next command |
| Gruff | Works from the next edit. In Antigravity, also run Sync | Run Sync |
| End-of-turn check | Run Sync | Run Sync |

Until you run Sync, Antigravity keeps queueing edits for Gruff and can still report that queued edits expired.

A guard that is off stays registered, so a running session can read the new choice. If the config file is malformed, both guards refuse commands until you fix it. Turning the Git guard off never gives an agent permission to commit or push (ADR-025).

## Set up and repair

1. Preview the changes with `goat-flow install <project-path> --agent <id> --dry-run`.
2. Run the same command without `--dry-run`. It keeps your saved hook choices and your own hooks.
3. Start a new agent session.

Both guards default on. An upgrade keeps your saved Git guard choice. If there is none, the Git guard starts with the same choice as the dangerous-command guard.

If a hook reports `Policy hook unavailable:`, it refused the command because it could not check it. Run `goat-flow hooks list . --format text` from a separate terminal, then:

- Use `goat-flow hooks sync .` to restore missing files or refresh unedited ones.
- Use `goat-flow upgrade .` to review a whole project upgrade.
- Save any hook files you edited before you approve a replacement.

Codex projects last installed with 1.16.0 or earlier have no Windows command. Sync adds it. For a blocked older installation, follow the [recovery steps](../../docs/cli.md#recovering-an-older-policy-installation).

GitHub write checks belong to the Git guard. If one guard is on and the other off, Sync and install will not move those checks on their own. The [command guard guide](../../docs/guardrails.md#surfaces) explains that review.

## Agent Event Name Mapping

| Purpose | Claude Code | Codex CLI | Antigravity | Copilot CLI |
|---|---|---|---|---|
| Both command guards | `PreToolUse` on `Bash`, `PowerShell` and `Monitor` | `PreToolUse` on `Bash`. The Git guard also matches `mcp__codex_apps__github_` tools | `PreToolUse` on `run_command`. The dangerous-command guard also matches file tools | `preToolUse` on every tool |
| Gruff | `PostToolUse` on `Edit` and `Write` | `PostToolUse` on `apply_patch` | `PostToolUse` queues edited paths. `PreInvocation` scans them and delivers the result | `postToolUse` on `apply_patch`, `create`, `edit` and `str_replace_editor` |
| End-of-turn check | `Stop` | `Stop` | `Stop`, with one continuation | Not supported. `agentStop` delivery is unverified |
| File access rules | Deny patterns in `.claude/settings.json` | A filesystem permission profile in `.codex/config.toml` | None beyond the guard | None beyond the guard |
| Hook registration | `.claude/settings.json` | `.codex/hooks.json` | `.agents/hooks.json` | `.github/hooks/hooks.json` |

Antigravity uses matcher groups only for tool events. `PreInvocation` and `Stop` need direct command rows. A malformed lifecycle row can disable the whole file even when `/hooks` lists its entries. See [Antigravity hooks](https://antigravity.google/docs/hooks/).

On Claude Code, both guards inspect native PowerShell commands and allow literal ones such as `Get-ChildItem src`. They refuse dynamic execution such as `Invoke-Expression`. For `Monitor`, they inspect shell commands and leave WebSocket watches alone. [Windows command grammar](../../docs/guardrails.md#windows-command-grammar) covers `cmd`, PowerShell and WSL commands sent through Bash.

## How a hook finds your project

A hook looks for a complete goat-flow install in this order:

1. The Git root of the current folder.
2. The current folder, then each folder above it.
3. The folder in `CLAUDE_PROJECT_DIR`. Codex skips this step.

This works from a nested folder and without Git. Claude's Gruff hook checks `CLAUDE_PROJECT_DIR` first, so it stays with the project you opened (ADR-066). For each edited file, Gruff then uses the settings of the nearest install and the nearest `.gruff-<lang>.yaml` or `.gruff-<lang>.yml`. The search for that file stops at the install's own root, so a nested install needs its own. Keep one of the two names in a folder. Gruff reports a clash instead of choosing.

A complete install registers the hook and has real launcher and script files, not links. If the nearest one is incomplete, the hook reports itself unavailable instead of using another copy. An unavailable guard refuses the command. Unavailable Gruff is a visible skip.

## How each agent starts a hook

Every hook is a Node program, and the registration format differs by agent (ADR-053):

- **Claude Code** runs `node` with a list of arguments, so no shell rewrites them. Each row also has `bash` and `powershell` fields set to `exit 0`. Copilot CLI loads Claude's hooks too, and those fields stop it running the guard twice.
- **Codex** uses `command`, plus `commandWindows` on Windows.
- **Copilot CLI** uses `bash`, plus `powershell` on Windows. Its guards see every tool. Versions before 1.0.63 ignore the tool list for Gruff and run it after every tool.
- **Antigravity** starts from `.agents` and runs `../.goat-flow/hooks/antigravity-hook-bootstrap.cjs`, through `cmd /c` on Windows and `sh -c` elsewhere.

A damaged `run-hook.mjs` makes the guards refuse in Claude Code, Copilot CLI and Antigravity. Codex runs that file as a separate program and may let the command through, so run Sync when Codex reports a failed hook.

If the agent cannot start Node, no hook code runs, so the hook cannot refuse anything. Claude Code 2.1.295 or later covers this for the two guards. Their rows carry `onFailure: "block"`, so Claude Code itself refuses the command when the guard cannot start, times out or exits with an unexpected status. `goat-flow hooks sync` adds missing fields and keeps your own rows.

## Direct and Registered Results

`goat-flow hooks check` evaluates the quoted command with both guards even if one is off. It may read Git config to resolve aliases. A finished check exits `0` even for `BLOCK`, an evaluation failure exits `1` and a usage error exits `2`.

You can also run a hook file directly:

| Hook | Self-test | Preview |
|---|---|---|
| Both guards, installed copy | `node .goat-flow/hooks/<id>.mjs --self-test=smoke` | `--check '<command>'` |
| Both guards, framework checkout | `node workflow/hooks/<id>.mjs --self-test=full` | `--check '<command>'` |
| Gruff | `--self-test` or `--self-test=smoke` | None |
| End-of-turn check | `--self-test` | None |

Installed copies ship only the smoke cases and refuse a full run.

Gruff, and the end-of-turn check in Codex and Antigravity, return one JSON result (`goat-flow.hook-result.v1`) that the launcher turns into the agent's own reply format. The result can hold 65,536 bytes and shows up to 20 findings. The reply to the agent is at most 10,000 bytes, and shortening it never drops a blocking decision. A malformed, empty or late result counts as unavailable. Partial coverage never counts as a pass.

## Post-Turn Safety

This hook scans changed text. It does not run builds, tests, linters or formatters.

It looks for private keys, access tokens from AWS, GitHub, npm and Slack, literal credential assignments, merge conflict markers and:

- Stripe live secret and restricted keys (`sk_live_` and `rk_live_` followed by at least 24 letters or digits). It skips Stripe test keys.
- Google API keys (`AIza` followed by 35 letters, digits, underscores or hyphens).
- Connection URLs with a literal password between the username and the host. It skips variables, placeholders and passwords identical to the username. It also skips single-label hosts such as `localhost` and `db`, `127.0.0.1`, `host.docker.internal`, example domains and hosts ending in `.test` or `.invalid`.

**What it reads.** Tracked and staged files are checked on their added lines, whatever their size. New files that Git does not ignore are read whole, up to a size limit. An "allow this" comment on a new finding does not hide it.

**During an unfinished merge**, it checks the versions in the Git index. Each time a turn ends, one warning gives the number of unmerged files. Secrets in those versions or in added working lines still block. So do conflict markers in any other file. If the index changes during the check, Stop asks you to retry.

**Someone else's work.** A finding asks the agent to fix what it introduced. If the change predates its work, belongs to someone else or looks intentional, the agent should leave it and ask you.

**Binary files** are checked for embedded secrets. If nothing is found, the turn ends with one warning that the text was not fully covered. You can leave the files alone.

**Incomplete scans block too**, for example when a new text file is too large, a file cannot be read or the scan runs out of time. The scan has 60 seconds, the launcher 75 and the agent's own limit is 90.

### Several repositories in one folder

A Git project scans itself. If the project folder is not a Git repository, list every repository to scan:

```yaml
hooks:
  post-turn-safety:
    enabled: true
    scan-roots:
      - api
      - web
```

Each path must be the top folder of a Git repository inside the project. One bad path makes the whole list invalid and the hook is not registered. Repositories you do not list are never scanned. Write the list out in full, because YAML anchors and aliases are refused.

### Retries

- **Claude Code** ends a verified retry when the scanner still cannot start or the same recorded infrastructure failure recurs. It reports that no clean scan was recorded. A crash after scanning starts blocks the turn because the scanner may have lost a finding.
- **Codex** retries once per turn when the scanner itself fails. After that, the turn ends with a visible warning.
- **Antigravity** asks for one continuation. After that, or after a cancelled turn or host error, the turn ends and the reason goes to stderr. A finished turn alone does not mean a clean scan. If the launcher is missing, no scan runs and the hook exits with status 2.
- **Retry records** in Claude Code and Codex hold hashes and fixed metadata in the project's ignored scratchpad. They must be regular files that you own with mode `0600`. Native Windows has no such mode, so records there rely on the workspace's own permissions. Claude Code's record is removed when the retry or a later scan finishes. Codex removes records older than seven days when it writes a new one. Antigravity keeps no record.

### Staged copies

On Windows, the hook reads staged content straight from Git and writes no copy. Elsewhere it uses a private temporary folder for each user, with a private fallback, and later scans clean up abandoned copies.

Upgrades leave old `goat-flow-staged-blob-*` folders alone because nothing records who owns them. After a rollback, older hooks cannot clean up `goat-flow-post-turn-staged-v1` folders. Before you delete one, check that it is yours and that no scan is using it.

## Gruff in Antigravity

After an edit, look for feedback at the next `PreInvocation` in the same conversation. If you see `adapter-delivery-failed`, or nothing arrives, run the analyzer yourself, for example `gruff-ts analyse src/example.ts`.

- Edited paths wait in `.goat-flow/state/gruff-antigravity/` for up to 10 minutes. After that, the conversation gets an `expired-edit-queue` warning. Warnings are kept for 24 hours and hold no paths or conversation IDs.
- One worker holds a batch for up to 2 minutes. If it stops before writing its result, a later invocation scans the files again. If it stops after writing, the result cannot be replayed.
- A damaged record can produce `incomplete-edit-queue`. An edit event above 4 MiB is not queued. Check those files yourself.
- Before a rollback, let the hook finish pending checks in each conversation. Version 1.22.0 cannot recover interrupted `.notice.<id>.claiming` warnings. Version 1.21.0 skips `.claiming`, `.claim.json` and `.expired.json`. If you cannot wait, keep the queue files and check the edited files yourself.

## Codex Permissions

The Codex Git guard matches `Bash` and the built-in GitHub connector (`mcp__codex_apps__github_`). It allows only reviewed connector reads. It refuses connector comments, other writes and operations it does not know. Other MCP servers are outside this registration, and the guard only sees calls that [Codex delivers to hooks](https://developers.openai.com/codex/hooks/#tool-coverage).

The comment exception covers only `gh issue comment` and `gh pr comment` (ADR-028). An agent may use them only when the user asks for the comment in the current session or an explicit local mechanism approves it. Forwarded text does not count.

If `.codex/hooks.json` matches only `Bash` for the Git guard, run Sync and start a new trusted session.

Codex does not read Claude's `permissions.allow` or `permissions.deny`. Its file rules are a TOML permission profile chosen by `default_permissions` in `.codex/config.toml`. The goat-flow template extends `:workspace` and denies common secret paths in the project.

## Deny Rule Policy and Upgrades

A deny rule always beats an allow rule in both Claude Code and Codex, so a broad `.env*` deny cannot be reopened for `.env.example`. Both templates therefore deny each real variant by name: `.env`, `.envrc`, `.env.local`, `.env.development`, `.env.production`, `.env.staging`, `.env.test` and `.env.*.local`. Other variants, such as `.env.backup`, are covered only by the shell guard.

Both templates also deny these in the project:

- Files ending in `.pem`, `.key` or `.pfx`.
- `.ssh`, `.aws`, `.gnupg`, `.config/gcloud`, `.docker`, `.kube`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `.config/gh/hosts.yml` and `.pgpass`.

Only the Claude template denies:

- `credentials.json` by exact name, in the project.
- The folders and files in the second list above, in your home folder. Codex rules cannot name home paths.
- `git commit` and `git push` (ADR-025). The guards handle every other command.

The broad `**/secrets/**` and `**/credentials*` rules were retired in 1.17.0 because they blocked ordinary code, such as a `credentials.ts` provider.

`goat-flow install` updates older deny rules, keeps your allow and ask lists exactly as they are, and prints each rule it adds or removes. It names missing rules that need your review instead of adding them. Compare those with the shipped template and approve the change yourself.

## Failure Modes / Runtime Contracts

- Both guards need the complete `.goat-flow/hooks/deny-dangerous/` folder. If a file is missing or from an older layout, they refuse commands as unavailable.
- `gruff-code-quality.mjs` never blocks when it fails. It reports what it could not check.
- The guards are a second line of defense, not a sandbox. The [limitations](../../docs/guardrails.md#limitations) list what they cannot see.
- Copilot CLI loads its own hooks and Claude's. Keep the real guard command only in `.github/hooks/hooks.json`.
- `goat-flow audit` runs the registered commands only with `--trusted-target`. That catches stale paths and commands that cannot start before an agent meets them.
- Upgrades delete retired Bash hook files once they are proven unedited and nothing registers them. Edited files stay, and install stops for review if a registration still runs one.
- goat-flow has no hook that runs your tests, builds or linters. Run those yourself.

## For maintainers

This folder holds the copies that ship in the package. Follow each generated file's header to its source in `src/hooks/` or its generator in `scripts/`. Edit files without that header here.

| File | Role |
|---|---|
| `run-hook.mjs`, `hook-launch.mjs`, `hook-launch-runtime.mjs` | Find the project, apply saved choices, run the hook within its time limit and cap its output |
| `hook-provider-adapters.mjs` | Check a hook's result and turn it into the agent's reply format |
| `policy-*.mjs`, `deny-dangerous/` | Parse commands and hold the rules for both guards. `corpus.json` holds the test cases |
| `agent-config/managed-hook-desired-state.json` | The registrations that setup, Sync and the installer all write |

To revalidate a Codex provider row after a relevant change, repeat the exact event in a supported mode and record the provider version, configuration source, project and handler trust, payload shape, result delivery, model visibility, timeout, and continuation outcome. Update the registry gate, the [delivery history](delivery-history.md), the CLI guide, the changelog and the relevant provider contract in one reviewed change. `hooks verify` supplies the separate fixed local scenario and cannot establish live delivery by itself.
