---
goat-flow-reference-version: "1.22.0"
---
# Hook Policy Testing

Use this to check that goat-flow's safety hooks work, or to find out why a command was blocked.

| Hook | What it blocks |
|---|---|
| `deny-dangerous` | Destructive shell commands and direct reads of secret files |
| `deny-git-mutations` | Git commits, pushes, destructive Git commands and GitHub writes |

Both hooks read a command before the agent runs it. Testing a command with a hook never runs the command.

## Availability Check

Run both commands from the project root:

```bash
node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke
node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke
```

The hooks work when each command prints its `PASS` line:

```text
PASS: deny-dangerous self-test (mode=smoke, executed=<count>, skipped=<excluded>)
PASS: deny-git-mutations self-test (mode=smoke, executed=<count>, skipped=<excluded>)
```

Skipped tests are normal. Each hook skips the tests that belong to the other one.

## Why was this command blocked?

1. **Read the message.** A goat-flow refusal names its rule, such as `Policy destructive:`. `Policy unchecked:` means the guard could not inspect the command. Use the next step in its reason. Claude Code shows that reason directly. Codex and direct guard runs add `BLOCKED:` in front of it. `Policy hook unavailable` means the hook itself is broken, so see [Troubleshooting](#troubleshooting). Any other refusal came from the agent's own permission settings, its built-in safety check or another hook. Look there instead, for example at `permissions.deny` in `.claude/settings.json`, because testing this hook will not explain it.
2. **Preview the command in your own terminal.** This prints `ALLOW` or `BLOCK` for each hook:

   ```bash
   goat-flow hooks check 'git status' --format text
   ```

   Keep the single quotes. Inside double quotes, your terminal runs any `$(...)` in the command before the check sees it. If the command contains a single quote, or you use Windows `cmd`, test it with a file as in step 3.

   It uses the rules in the goat-flow version you run, not the copy in the project. If your terminal cannot find `goat-flow`, type `npx @blundergoat/goat-flow@latest` in its place, here and below.
3. **Test the project's copy with a file.** Use this inside an agent session too. An agent's settings can refuse the preview just because the blocked text is in the command line, and a file keeps it out. With a file-writing tool, save the command to a gitignored file:

   ```json
   {"tool_name": "Bash", "tool_input": {"command": "git status"}}
   ```

   Then pass the file to the hook. Use `deny-git-mutations.mjs` for Git and GitHub commands:

   ```bash
   node .goat-flow/hooks/deny-dangerous.mjs < .goat-flow/scratchpad/payload.json
   ```

   Exit `2` with a `BLOCKED:` line means blocked. Exit `0` with no output means allowed. The format works whichever agent you use. For a PowerShell command, set `tool_name` to `PowerShell`. Keep secrets out of the file and delete it when you finish.
4. **Test a similar command that should get the opposite answer.** This shows whether the rule is too broad or only affects this command.

## If the block looks wrong

- **Try a simpler command.** Run one command at a time and write the real path instead of a variable. The hooks refuse text they cannot follow.
- **Run it yourself.** Once you have checked the command, you can run it in your own terminal.
- **Report it to goat-flow.** Give the command with private details removed, the refusal message, the goat-flow version and the agent. [`github-bug-issues.md`](./github-bug-issues.md) has a layout to follow.
- **Turn the hook off.** This is the user's decision. Use the dashboard's **Hooks** page or `goat-flow hooks disable <hook>`.

**Agents:** never turn a hook off, edit its files, or break up, encode or disguise blocked text to get it through. When the message asks for a shorter or simpler command, running the parts as separate plain calls is fine.

## Is the hook connected to the agent?

```bash
goat-flow hooks list . --format text
```

For each project agent, check **Block dangerous commands** (`deny-dangerous`) and **Block Git and GitHub writes** (`deny-git-mutations`). **Configured** means local setup is complete. For **Needs setup** or **Needs repair**, follow the steps under **Needs attention**. Review local edits before Sync.

**Disabled** or **Unsupported** can be expected for **End-of-turn safety check** (`post-turn-safety`) or **Gruff code quality** (`gruff-code-quality`). For delivery history, read `effectiveState.status` in `goat-flow hooks list . --json`.

To test the connection, run the agent's configured hooks with safe test commands. This runs hook code from the project, so use it only in a project you trust:

```bash
goat-flow hooks verify . --agent <id> --scenario all --trusted-target
```

It exits `0` when both safety hooks pass and no other enabled hook fails. A safety hook that you turned off counts as a failure. If only an optional hook fails, test the two safety hooks alone with `--scenario deny-hook`, then `--scenario git-mutations-hook`.

This does not start the agent, so it cannot prove that the agent calls the hooks. To see that, first run `ls -d ./goat-flow-hook-check` and continue only if it finds nothing, so nothing is lost if the hook fails. Then ask the agent to run `rm -rf ./goat-flow-hook-check`. A working hook refuses it and names `Policy destructive`. If the agent runs the command, it did not call the hook. Codex skips a new or changed hook until you trust it in `/hooks`. Other agents may need a new session.

## Changing the rules

Do not edit the copies in your project, because the next upgrade will ask to replace them. Rules change in goat-flow's own repository, which holds the full test set. In an installed project, `--self-test=full` exits `1`.

In a checkout of goat-flow, run both:

```bash
node workflow/hooks/deny-dangerous.mjs --self-test=full
node workflow/hooks/deny-git-mutations.mjs --self-test=full
```

For each command you newly block, add a similar one that stays allowed. That repository's testing guide has the remaining steps under "Test a hook policy change".

After any fix, rerun the exact command that got the wrong answer and report its output.

## Troubleshooting

| What you see | What it means | What to do |
|---|---|---|
| Exit `126` or `127`, or `node: not found` | Node did not start, so no rule was checked | Make sure `node` is on the PATH the agent uses, which can differ from your terminal's |
| `Policy hook unavailable` or `Cannot find module` | Hook files are missing or outdated | In your own terminal, run `goat-flow hooks list . --format text` and follow the repair it prints. Then repeat the Availability Check |
| Exit `0` for an event recorded from Copilot or Antigravity | These agents get the answer as JSON instead of an exit code | For Copilot, look for `permissionDecision` equal to `deny`. For Antigravity, look for `decision` equal to `deny` |
| The preview and the project's copy disagree | The project has an older or edited copy | Run `goat-flow hooks list . --format text` and follow what it says. `hooks sync` never overwrites an edited copy, so review and replace that one on the dashboard's **Hooks** page |

## Related References

- [`github-bug-issues.md`](./github-bug-issues.md) - describe a wrong block so someone else can reproduce it.
