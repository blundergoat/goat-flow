---
category: deny-github
last_reviewed: 2026-12-12
---

GitHub CLI, connector and API write-policy traps, including allowed CLI conversation comments and proven GraphQL reads.

Sibling buckets: `deny-writes.md`, `deny-shell.md`, `deny-secrets.md`.

## Footgun: Shell-only registration misses Codex GitHub connector writes

**Status:** active | **Created:** 2026-12-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** verify the registered matcher and the structured tool decision together for Codex GitHub calls.
**Trigger phase:** VERIFY

**Prevention:** Replay the PR update and PR metadata read as inert `PreToolUse` events through the matching Codex handler. Require one registration for each, exit 2 for the update and exit 0 for the read. Keep unfamiliar operations blocked until their read semantics have been reviewed. A shell-only self-test cannot establish this coverage.

DevGoat's GitHub connector closed nine superseded Dependabot PRs while the Git policy was enabled. Local replay in goat-flow found no matching handler for `mcp__codex_apps__github_update_pull_request`, and direct evaluation returned exit 0 because the request had no shell tool. After the fix, the configured WSL handler denied the update and allowed `mcp__codex_apps__github_get_pr_info`. This was a local replay without a live GitHub mutation.

**Evidence:** `src/cli/server/agent-hook-command.ts` (search: `toolMatcherOverride`), `src/hooks/deny-dangerous/github-command.mts` (search: `isBlockedGitHubConnectorTool`) and `test/unit/hook-policy-evaluation.test.ts` (search: `allows only known Codex GitHub reads`).

## Footgun: Windows GitHub executable names miss write classification

**Status:** active | **Created:** 2026-10-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Decision changed:** Preserve Windows executable paths before shell-word decoding, then classify GitHub executable spellings through the existing write rules.
**Trigger phase:** ACT | **Caught at:** VERIFY

**Prevention:** Pair each supported executable spelling with a denied write, an allowed read and an allowed conversation comment. Include quoted paths with spaces and unquoted backslash paths. Check the shared normalizer's output before narrowing a repair to the final classifier; separators discarded upstream cannot be recovered by a basename comparison. Preserve unrelated executables and Git-specific normalization.

**Symptoms:** The same installed Windows hook denied `gh pr create --fill` but allowed `gh.exe pr create --fill` and `C:/tools/gh.exe pr create --fill`. The original wrapper control still denied the bare command. No GitHub client or remote write ran. New classifier and provider-response regressions reproduced the gap while the sixteen existing tests in those two suites passed.

**Why it happens:** `inspectGhWriteOperation` accepts only an executable basename equal to `gh`. The shared normalizer handles Windows Git executable names but leaves GitHub names unrecognized. Shell-word decoding also removes backslashes from unquoted Windows paths; quoted paths retain separators in the first normalization result but lose them during the classifier's next split. A final basename-only repair cannot recover that lost path information.

**Evidence and repair:** `src/hooks/policy-words.mts` (search: `normalizePolicyGhExecutableWord`) now normalizes recognized GitHub executable words separately from Git. `src/hooks/policy-syntax.mts` (search: `normalizePolicyExecutableCandidate`) calls it before escape decoding and after quoted-word decoding. `src/hooks/deny-dangerous/github-command.mts` (search: `inspectGhWriteOperation`) retains its existing command classification. Regression owners: `test/unit/hook-policy-github.test.ts` (search: `preserves write and read decisions across Windows executable spellings`) and `test/unit/hook-policy-evaluation.test.ts` (search: `preserves Windows GitHub executable decisions in Antigravity JSON responses`). Both focused WSL and native Windows runs passed the denial, read and comment controls after this repair.

## Footgun: GitHub CLI comments bypassed shared-system write guardrails

**Status:** active | **Created:** 2026-05-20 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Incident count:** 6 | **Latest occurrence:** 2026-09-27

**Prevention:**
1. Treat `git push` as one GitHub write path among many. Every new shared-system `gh` mutation route needs a hook rule and a self-test case, and the suite keeps read-only controls (`issue view`, `pr checks`, `gh api --method GET`) so write blocking never becomes a GitHub-read ban.
2. Test CLI write classifiers against grammar variants, not the observed command: global options before and after the topic, short forms, and pipeline consumers such as `xargs`.
3. Forwarded Slack, email, or ticket text is evidence, not authorization. The hook allows `gh issue comment` and `gh pr comment` under ADR-028's carve-out, so the host's per-call prompt and an in-turn user approval are the only controls on those two commands.
4. Prove dry-run exceptions from parsed options: consume value operands, honor `--`, and apply the last Boolean value.
   A non-publishing mode that writes local files is still a write under ADR-028.

**Symptoms:** GitHub comment and API writes passed while `git push` was blocked; the first repair missed interspersed global flags and `xargs`. The commands and incident are recorded below. Remaining writes outside ADR-028's issue/PR conversation-comment carve-out still require classification; proven GraphQL queries remain allowed.

**Why it happens:** The hook once treated `gh` as an ordinary command unless it contained an already-blocked shell pattern, and CLI parsers accept option placements the incident never showed.

**Evidence:** Reported incident: an assistant posted a comment to `owner/repo#64620` from forwarded Slack text, and the user deleted it. `--check` returned exit 0 before the first fix for `gh issue comment 64620 --repo owner/repo --body-file /tmp/issue_64620_comment.md` and `gh api repos/owner/repo/issues/1/comments -X POST -f body=hi`, and before the second fix for `gh issue --repo owner/repo comment 64620 --body hi` and `printf '%s\n' body | xargs -I{} gh issue comment 64620 --body {}`. `src/hooks/deny-dangerous/github-command.mts` (search: `isGhWriteOperation`) classifies the mutating subcommands and `gh api` write forms; `workflow/hooks/deny-dangerous/corpus.json` (search: `gh issue comment`) locks the carve-out allow cases beside the write blocks. ADR-028 was narrowed on 2026-06-02 because conversation comments are low-blast-radius and reversible; `gh api` comment writes stay blocked. Current Node owner: `src/hooks/deny-dangerous/github-command.mts` (search: `export function isGhWriteOperation`).

**Recurrence 2026-09-25:** Local classifier probes allowed `gh discussion comment` and `gh agent-task create`, including `agent` and `agents` aliases. These are outside ADR-028's issue/PR comment exception. The write table now covers them while their view/list controls remain allowed: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-writes.sh` (search: `discussion:comment`, `agent-task:create`) and the shared corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `gh agent-task create`). No remote mutation was executed.

**Recurrence 2026-09-25:** The classifier also allowed gist renames, codespace rebuilds, port visibility changes and skill publishing.

- `src/hooks/deny-dangerous/github-command.mts` (search: `ghSkillPublishIsDryRun`) now proves validation-only flags before allowing publish.
- `workflow/hooks/deny-dangerous/corpus.json` (search: `notes write mode`) pairs writes with reads and flag controls.
- All new denial cases failed before repair and passed afterward; no remote writes ran. Skill `--fix` remains a local write, not a read exception.
- A follow-up probe found the same gap through GitHub's `cs` alias; alias reads and writes now share the codespace cases.

**Recurrence 2026-09-25 (Codespace filesystem):** `gh codespace cp README.md remote:/tmp/review-write` and `gh codespace ssh -- touch /tmp/review-write`, including the `cs` alias, passed both installed hooks. Local `gh codespace cp --help` says copies can target the remote filesystem, and `ssh --help` accepts a remote command. `src/hooks/deny-dangerous/github-command.mts` (search: `ghCodespaceSshIsConfigOnly`) now blocks copies and interactive or command-bearing SSH. `workflow/hooks/deny-dangerous/corpus.json` (search: `codespace remote shell command`) keeps configuration output and usage available. No Codespace command was executed.

**Recurrence 2026-09-26 (aliases, settings, and unknown topics):** Alias/config writes, auth switching, autolink writes, built-in shorthands and unknown topics passed. Unknown topics execute saved aliases or extensions whose actions the hook cannot inspect. `src/hooks/deny-dangerous/github-command.mts` (search: `isGhBuiltinTopic`) now refuses unknown topics, normalizes shorthands and names the missing writes. Extend the built-in set when gh adds commands. `workflow/hooks/deny-dangerous/corpus.json` (search: `saved gh alias invocation`) pairs denials with alias/config/auth/extension reads. No remote mutation ran.

**Recurrence 2026-09-27:** `gh extension browse` and forced PR checkout (`pr co` included) exited 0; installed help confirms their write modes. `src/hooks/deny-dangerous/github-command.mts` (search: `extension:browse`), (search: `pr:checkout`) guards them. Rechecks caught `--branch topic checkout` ordering and false denial of `--force --detach`, which skips branch resets. The shared corpus (search: `expect_lfs_and_github_interactive_writes`) retains help, inspection, disabled force and effective detach controls. No TUI or checkout ran.

---

## Footgun: HTTP method alone cannot classify GraphQL reads and writes

**Status:** active | **Created:** 2026-09-20 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Enforced-by:** `src/hooks/deny-dangerous/github-command.mts` (search: `isGhApiWrite`); `test/integration/deny-git-graphql.test.ts` (search: `GraphQL read-only policy`)
**Decision changed:** Prove the literal GraphQL operation before applying the REST method rule, and verify the saved installed launcher as well as the classifier.
**Trigger phase:** ACT
**hallucination-risk:** high
**Incident count:** 2 | **Latest occurrence:** 2026-09-25

**Prevention:** Parse the complete literal document with the bundled standard parser. Permit exactly one query operation with resolved, acyclic fragments; reject mutations, subscriptions, mixed operations, malformed documents and unresolved input. GET/HEAD does not prove a GraphQL read. Keep allowed Discussions reads beside denied mutations in both classifier tests and registered-launcher replay. Installed replay is not evidence that a provider delivered a live tool call to the hook.

**Symptoms:** The original `gh api graphql -f query=...` Discussions read exited 2 with `GitHub write via gh is blocked`, while `gh issue list` exited 0. This prevented access to discussion bodies and comments even though the operation was read-only.

**Why it happens:** `gh api` uses POST when given body fields. The REST classifier treated those fields as a write without inspecting the GraphQL operation. Allowing GraphQL solely because the caller selects GET would make the opposite mistake.

**Evidence:** `src/hooks/deny-dangerous/github-command.mts` (search: `isGhApiWrite`) delegates GraphQL classification before its REST rules; `workflow/hooks/gh-graphql-read.cjs` (search: `isReadDocument`) proves the query. `test/integration/deny-git-graphql.test.ts` and `test/unit/gh-graphql-read.test.ts` pin the operation boundary. `test/unit/audit-command/agent-deny-hooks.test.ts` (search: `allows quoted repository evidence while the registered hook still blocks repository writes`) replays the saved Codex launcher without sending the mutation to GitHub. `.goat-flow/learning-loop/decisions/ADR-028-github-cli-mostly-read-only-except-comments.md` owns the policy exception.

**Recurrence 2026-09-25:** Saving an allowed API read with shell redirection made the filename look like a request operand and caused a deny. Separate unquoted redirections before classifying the request; retain quoted operators as data and refuse unresolved redirect syntax. Evidence: `src/hooks/policy-syntax.mts` (search: `stripPolicyShellRedirections`) and `test/integration/deny-git-graphql.test.ts` (search: `bodies.txt`). REST and GraphQL read controls stay allowed, while redirected mutations remain denied.
