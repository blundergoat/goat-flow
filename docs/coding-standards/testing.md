# Testing and verification

Run these commands from the goat-flow repository root. Installed target projects use their own toolchain.

## Choose a command

| Need | Command | What it covers |
| --- | --- | --- |
| Re-run one test file | `node --import tsx --test test/unit/provenance-types.test.ts` | Replace the filename with the owning `*.test.ts` file. |
| Get feedback on working-tree changes | `npm run check:touched` | Selects checks from changed paths and reads working-tree content. Run the owning tests and preflight as well. |
| Run the fast suite | `npm test` | Runs the same test files as `npm run test:preflight`. |
| Run the slow suite | `npm run test:slow` | Builds the project and runs the slow test files serially. |
| Run both suites | `npm run test:full` | Runs the fast and slow suites. Use it for release-sensitive changes. |
| Run the repository gate | `bash scripts/preflight-checks.sh` | Runs the fast test selection plus build, lint, dependency, drift, and link checks. |

Pass explicit files to Node for focused runs. `npm test -- <file>` still runs the fast suite.
The [test runner](../../scripts/run-tests.mjs) owns file discovery and the fast/slow split. [Test invocation lesson](../../.goat-flow/learning-loop/lessons/test-execution-environment.md#lesson-directory-targets-can-break-nodes-test-runner)

If staged and unstaged edits differ, interpret `check:touched` as evidence about the files on disk.
Use the repository's commands for broad checks so their flags and configuration stay intact. [Verification flags lesson](../../.goat-flow/learning-loop/lessons/verification-gate-runs.md#lesson-preserve-repository-owned-verification-flags)

## Verify the changed behavior

- Run the owning test that exercises the changed behavior. Use the [test selection playbook](../../.goat-flow/skill-docs/playbooks/test-selection.md) to choose the test level and check existing coverage.
- For changes to the published CLI entry point or package contents, exercise the packed command through its installed bin and inspect the user-facing output. [Published invocation lesson](../../.goat-flow/learning-loop/lessons/test-execution-environment.md#lesson-test-suite-must-exercise-the-published-invocation-path)
- Record the command, its exit status, and the relevant output. A passing summary must agree with the exit status. [Preflight status lesson](../../.goat-flow/learning-loop/lessons/verification-preflight.md#lesson-preflight-pass-output-still-needs-exit-status-proof)

## Test a hook policy change

Use this when you change a rule in `deny-dangerous` or `deny-git-mutations`, a file they share, or the way an agent calls them. The shipped [hook policy playbook](../../workflow/skills/playbooks/hook-policy-testing.md) covers the checks that also work in an installed project.

1. **Run both full suites before you edit.** A failure here was there before your change.

   ```bash
   node workflow/hooks/deny-dangerous.mjs --self-test=full
   node workflow/hooks/deny-git-mutations.mjs --self-test=full
   ```

2. **Reproduce the problem with the exact command.** Put it in a file and pass the file to the hook, as the playbook shows under "Why was this command blocked?". To test one agent's event format, use its own keys:

   | Agent | Key that names the tool | A blocked command |
   | --- | --- | --- |
   | Claude | `tool_name` | Exits `2` with `BLOCKED:` on stderr |
   | Copilot | `toolName` | Exits `0` with the refusal as JSON on stdout |
   | Antigravity | `toolCall` | Exits `0` with the refusal as JSON on stdout |

3. **Add two rows to `workflow/hooks/deny-dangerous/corpus.json`.** One is the command to block. The other is a similar command that must stay allowed, so the rule cannot become too broad unnoticed.
   - Copy a similar row whose `origin.kind` is `review`. Give it a new `id`, `input` and `expected`, and set `inputSha256` to the SHA-256 of `JSON.stringify(input)`.
   - Raise `caseCount` in the corpus, the total beside `full corpus inventory` in `scripts/check-hook-parity.mjs` and the same number in `test/integration/hook-parity.test.ts`. A `smoke` row also raises the total beside `smoke corpus inventory` and the number beside `smoke.caseCount` in that test.
   - A blocked row holds the hook's exact message in Base64. After step 4, `node scripts/check-hook-parity.mjs --case=<id> --list-divergent` prints it under `actual`. Check that it is right, then copy it into `expected`.
4. **Change the rule, build the hooks and update the installed copies.** Run `npm run generate:hook-runtime` if you edited `src/hooks/`, because every later step tests the built files. Copy any changed `.cjs` file by hand. After a corpus change, run `node scripts/check-hook-parity.mjs --write-smoke`. Finish with `npm run refresh:install-records`.
5. **Try the command inside wrappers.** Scripts often wrap commands, and the rule has to see through them. Each of these must exit `2`. Run them in your own terminal, because an agent's settings refuse the text before the hook reads it:

   ```bash
   for command_shape in \
     "bash -lc 'git push'" \
     "env -i git push" \
     "if true; then git push; fi" \
     'f(){ git push; }; f'
   do
     node workflow/hooks/deny-git-mutations.mjs --check="$command_shape"
     printf 'exit=%s\n' "$?"
   done
   ```

6. **Compare source and installed files, then run every suite.** This stops at the first difference:

   ```bash
   (
   diff -q workflow/hooks/deny-dangerous.mjs .goat-flow/hooks/deny-dangerous.mjs || exit
   diff -q workflow/hooks/deny-git-mutations.mjs .goat-flow/hooks/deny-git-mutations.mjs || exit
   while IFS= read -r runtime_file; do
     diff -q "$runtime_file" ".goat-flow/hooks/${runtime_file#workflow/hooks/}" || exit
   done < <(find workflow/hooks -type f \( -name '*.mjs' -o -name '*.cjs' \))
   diff -q workflow/hooks/deny-dangerous/corpus.smoke.json .goat-flow/hooks/deny-dangerous/corpus.json || exit
   test -f workflow/hooks/deny-dangerous/corpus.json || exit 1

   node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke || exit
   node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke || exit
   node workflow/hooks/deny-dangerous.mjs --self-test=full || exit
   node workflow/hooks/deny-git-mutations.mjs --self-test=full
   )
   ```

7. **Check every row against the installed hooks.** This includes startup failures:

   ```bash
   node scripts/check-hook-parity.mjs --stage=installed --require-complete
   ```

8. **Check that each agent still calls both hooks.** Repeat the `hooks verify` line with `codex`, `antigravity` and `copilot`. Both hooks use the same files, so test both again after you repair either one:

   ```bash
   node --import tsx src/cli/cli.ts hooks list . --format text
   node --import tsx src/cli/cli.ts hooks verify . --agent claude --scenario all --trusted-target
   node --import tsx src/cli/cli.ts manifest --check
   node --import tsx src/cli/cli.ts audit . --check-drift
   ```

9. **Check a fresh install.** Run `npm run test:slow`. It installs the packed release into an empty project and runs both smoke suites there, which finds a hook that works only inside this checkout.

Then rerun the exact command from step 2 and report its output. A passing suite alone does not prove the fix.

### Test mixed policy choices

When the saved and requested choices differ and shared policy files would change, check how each route asks for approval:

- **Dashboard Sync or toggles** ask for explicit policy consent, even when no file conflicts. Files that someone edited locally need replacement consent separately.
- **Ordinary CLI and direct installation** refuse pending review before they write anything, even with force.
- **Project upgrade** (`goat-flow upgrade`) takes one confirmation, in the terminal, in the dashboard or through an agent. It covers only the policy changes and file replacements that it lists. An agent must name local edits and missing baselines, explain what protection changes and wait for an explicit yes.

Test Cancel and a stale review ID as well. Neither may change a file, and changed inputs need a new review. An old combined guard that still runs must stay on for every agent that uses it.

### Test Windows commands

The corpus covers these hosts. Search it for `cmd caret-obfuscated publication` to see the pattern. Add a blocked and an allowed row for each host that your change affects:

| Host | What to pair |
| --- | --- |
| cmd | Caret escapes in the program, verb or path, and a literal caret inside double quotes. Escaped operators stay text. Include `call` and `start` |
| PowerShell | Quoting, backtick escapes, conditionals and script blocks. Check that the hook parsed the command and did not only refuse a substitution |
| WSL | A command that the default shell interprets, and one run directly, where operators are plain text |
| Git Bash on a WSL network path | A state folder that is missing and one that exists. Repeated calls must reuse it |

A pass on Linux proves how the parser decides, not how Windows behaves. To claim that, run harmless commands on the Windows host and record its version. Never run a protected command to test a hook.
