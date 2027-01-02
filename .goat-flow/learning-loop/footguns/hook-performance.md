---
category: hook-performance
last_reviewed: 2027-01-02
---

**Scope:** Hook execution cost: Windows process creation and PowerShell launch environments, shared policy parsing work, and the context cost of policy denials. Runtime delivery, provider adapters, and policy-module correctness live in [hooks.md](hooks.md); Stop recovery in [hook-stop-recovery.md](hook-stop-recovery.md); install, launch, registration, and config-drift plumbing in [hook-installation.md](hook-installation.md).

## Footgun: Windows hook-proof budgets keyed to one agent miss agents that adopt the PowerShell launcher

**Status:** active | **Created:** 2026-11-02 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** When a registration change moves an agent onto the `Set-Location` PowerShell launcher, extend every Windows proof budget that lists launcher agents in the same change.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Key Windows replay budgets to the launcher an agent's registration uses, not to the agent that first exposed the cost. After changing a Windows command shape, search test budgets for agent-name checks and run the Windows platform jobs; PR CI does not run them.

**Symptoms:** Both Windows `hook-port-controls` jobs failed in the installer round-trip fixture with `[spawn-result] {"errorCode":"ETIMEDOUT","signal":"SIGTERM","timeoutMs":60000}` on a Copilot `hooks verify` proof, while every Codex proof in the same test passed under its larger budget.

**Why it happens:** The fixture gave each verify command 60 s and added 90 s per scenario only for Codex, the one agent replaying through PowerShell when the budget was written. A later registration change gave Copilot the same launcher, `src/cli/server/agent-hook-command.ts` (search: `Set-Location -LiteralPath ([Environment]::CurrentDirectory)`). The traced Codex PowerShell probes took 18-24 s each on the hosted runner, so Copilot's three- and six-scenario proofs overran the flat budget; Copilot probes are not traced. PR CI skips the platform jobs, so the gap surfaced at the next manual Windows run.

**Evidence:** [job 125167047632](https://github.com/blundergoat/goat-flow/actions/runs/41412038920/job/125167047632) (Node 20.12.0, Copilot git-mutations proof) and [job 125167047669](https://github.com/blundergoat/goat-flow/actions/runs/41412038920/job/125167047669) (Node 24.21.0, Copilot deny proof). The fix gives both launcher agents the per-scenario budget in `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `WINDOWS_POWERSHELL_REPLAY_AGENTS`). With the fix, [job 125214678298](https://github.com/blundergoat/goat-flow/actions/runs/41425948617/job/125214678298) (Node 24.21.0) passed the fixture, Copilot proofs included, in 442 s.

## Footgun: Managed Windows replay can stall when PSModulePath is omitted

**Status:** active | **Created:** 2026-10-24 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Decision changed:** Preserve the host's nonempty `PSModulePath` when building the managed Windows hook environment, and verify the registered handler after changing its environment.
**Trigger phase:** READ
**Caught at:** VERIFY
**hallucination-risk:** high

**Prevention:** Treat the selected shell's environment as part of the registered-command contract. Compare full and managed environments without changing the handler, payload, stdin transport or denial assertions. After adding a variable to an allowlist, restoring it against the updated baseline is a no-op. Build present/absent/restored controls from separate copies of one managed environment so removal cannot mutate later controls. Read the timings as single-run diagnostics, not a stable performance bound.

**Symptoms:** When the managed filter omitted `PSModulePath` on the affected hosted Windows runner, the registered Codex handler returned the expected denial under the full environment but took tens of seconds or timed out under the managed environment. The current allowlist preserves it. Native local Windows remained fast in both cases, so its pass did not clear the hosted failure.

**Why it happens:** `managedHookEnvironment` filters host variables before `agentHookSpawnDescriptor` launches the registered `powershell.exe` override. That override restores the literal location before invoking Node. The hosted location-only control reproduced the delay without a hook payload or Node child: removing only `PSModulePath` timed out after a successful present arm, and restoration was fast again. This weakens a simple first-run warm-up explanation; the internal PowerShell mechanism was not traced.

**Evidence:** Before the fix, [job 120600539285](https://github.com/blundergoat/goat-flow/actions/runs/40007932927/job/120600539285) at `4525587` recorded managed pipe/file replays of 38,087/26,375 ms. After commit `6e2d28df` added only this environment key, [job 120620704758](https://github.com/blundergoat/goat-flow/actions/runs/40013834271/job/120620704758) recorded 541/532 ms with denial status 2 and the existing canary assertions intact. Its later location controls recorded present 313 ms, absent 10,021 ms with `ETIMEDOUT`, and restored 311 ms. The owning suites reported `# pass 54`, `# fail 0`, `# skipped 0`. These observations support the environment fix on that runner without proving a universal timing bound or live provider delivery.

Source anchors: `src/cli/hooks-configured-runtime-evidence.ts` (search: `WINDOWS_MANAGED_ENVIRONMENT_KEYS`), `src/cli/server/agent-hook-command.ts` (search: `windowsPowerShellHookCommand`), `test/integration/hook-command-spawn-matrix.helpers.ts` (search: `modulePathState`), and `test/integration/hook-command-spawn-matrix.test.ts` (search: `the canary secret must never appear in a Codex handler stream`).

## Footgun: Per-item subprocess spawning in hooks is ~40x more expensive on Windows Git Bash

**Status:** active | **Created:** 2026-08-01 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a hook may start a process once per line, per key, or per file - on Windows that design cannot meet any realistic hook timeout, so batch the work.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:**
1. Batch Git reads at `runDiffBatch`, which sends one diff for each group of paths instead of one per file: `src/hooks/post-turn/scanner.mts` (search: `function runDiffBatch`). Keep per-line and per-key work inside the hook's own process.
2. Put a cheap superset pre-filter in front of expensive per-line analysis and document why each pattern is a provable superset so the filter cannot silently narrow detection.
3. Measure the shipped `.mjs` hook on Windows as well as Linux. The ~40x ratio and the Bash recipes below describe Git Bash on 2026-08-01, so never use them to estimate the Node runtime.
4. Give any bounded-time hook its own wall-clock budget that reports an explicit incomplete-scan message with a non-zero exit under a runner timeout above that budget, so silent truncation is unreachable.

**Bash recipes, 2026-08-01:** These apply only to a script that still runs under Git Bash. Use `${var,,}` instead of `tr`, `${var##+([[:space:]])}` instead of a trim `sed`, and `[[ =~ ]]` capture instead of `sed -nE 's/.../\1/p'`. Return through a global rather than `$(...)` so the call does not fork. One `git diff --unified=0 -- <paths>` with `+++ b/<path>` header attribution replaces one diff per file, and `git cat-file --batch-check` replaces per-path `cat-file -s`. `wc -c` and `grep -Il` accept many paths per call, chunked at about 64 paths for the Windows command-line limit.

**Symptoms:** A hook that is fast on Linux is unusable on Windows Git Bash, with `sys` time near half of wall clock and Claude Code parked on `running stop hook · 4m 40s`. Because the runner kills a hook past its timeout, a scan that cannot finish reports nothing and is indistinguishable from a clean pass.

**Why it happens:** MSYS2 and Cygwin have no `fork()`; process creation is emulated, so every subshell or external command costs orders of magnitude more than on Linux, and `$(...)` counts even with no external binary. This does not generalise: removing forks from `deny-dangerous.sh` the same day made it slower, as “Policy modules must share one prepared command context” records.

**Evidence:** Measured 2026-08-01 on Windows 11 Pro 10.0.26200, Git Bash bash 5.3.15, NTFS: one forked pipeline costs about 44ms (200 pipelines = 8.852s) while 20,000 pure-bash loop iterations cost 0.151s, so one fork is worth roughly 2,900 bash operations. On the same workload (25 changed, 22 staged, 375 added lines across 10 env-assignment files, zero findings) the per-line `post-turn-safety.sh` ran 4m22.109s on Windows and 6.465s on Linux WSL2; the batched rewrite runs 0.655s and 0.027s. The pre-fix hot path spawned two `sed` per scanned line plus per-call helpers and one `git diff` per changed path. Current anchors: `src/hooks/post-turn/scanner.mts` (search: `runDiffBatch`), (search: `gateScannableFiles`), and (search: `scanContentFiles`).

## Footgun: One short gruff-ts command can slow every edit for about a day

**Status:** active | **Created:** 2026-12-24 | **Evidence:** ACTUAL_MEASURED
**Severity:** PERFORMANCE
**Decision changed:** When Gruff feedback gets slower and no code changed, look for empty `tsx` cache files before you profile the hook.
**Trigger phase:** READ
**Caught at:** VERIFY

**Prevention:**
1. Count the empty files with `find "${TMPDIR:-/tmp}/tsx-cache-$(id -u)" -type f -size 0 | wc -l`. If there are many, delete only those with `-delete` in place of the pipe. `tsx` writes them again when it needs them.
2. Put `TSX_DISABLE_CACHE=1` in front of `gruff-ts --version` and any `gruff-ts ... --help`. Any scan is safe without it.
3. Time Gruff with your normal temporary folder. A private one starts with a clean cache and hides the problem.

**Symptoms:** Each edit takes about 170 ms longer, although neither the hook nor the analyser changed. It clears up by itself a day or so later.

**Why it happens:** `gruff-ts` 0.8.0 ships TypeScript and starts through `tsx`, which saves compiled files in a shared temporary folder without waiting for the writes. `--version` and `--help` end the process at once, so those files stay empty. `tsx` cannot read an empty file, and it never replaces one made in the same 100,000-second period, which is about 28 hours. The hook feels it on each edit, because every scan starts the analyser.

**Evidence:** Measured on 2026-12-24 with `gruff-ts` 0.8.0, `tsx` 4.23.16 and Node 22.24.0 on WSL2. With fresh folders, a first `--version`, `--help` or `hook --help` left all 63 cache files empty in 12 of 12 tries, and a first scan left none in 12 of 12. On a machine with 20 of the 63 empty, one start took 415 ms, and 320 ms after the empty files were removed from a copy of the cache. While each edit still started the analyser twice, a whole edit took 996 ms with the damaged cache and 827 ms with a healthy one. An edit now starts it once in `src/hooks/gruff/feedback.mts` (search: `async function runScan(`). `gruff-ts` 0.9.0 still does this: on 2027-01-02 a first `--version`, `--help`, `hook --help` or `analyse --help` left all 68 files empty, and none of them wrote a file with `TSX_DISABLE_CACHE=1`. The early exit is in the separate `gruff-ts` repository, so this one cannot fix it.

## Footgun: Policy modules must share one prepared command context

**Status:** active | **Created:** 2026-08-01 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether each PreToolUse policy module may prepare its own segment context - it may not; preparation belongs to the dispatcher and adding a policy must not multiply parsing work.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:**
1. Prepare each segment once in `preparePolicySegment` and pass its `PolicySegmentContext` to every rule module: `src/hooks/policy-evaluation.mts` (search: `async function preparePolicySegment`). A rule module reads that context and never parses the segment again.
2. Measure with an interleaved A/B, alternating old and new per round. A sequential run pays cold filesystem and git cache costs first, which produced a false 2x "improvement" for a build that was actually 2x slower. Counting Bash `$( )` calls did not predict wall clock either.
3. This is security-critical parsing: any restructuring needs both guards' `--self-test=full` green plus a byte-exact verdict corpus before and after, per `.goat-flow/skill-docs/playbooks/hook-policy-testing.md`.

**Symptoms:** Every Bash tool call carries a visible pause that scales with command complexity and the number of policy modules. In the Bash runtime, a `bash -x` trace showed more than one `prepare_segment_context` call for a simple command.

**Why it happens:** When policy checks prepare their own context, the same command is parsed once per policy. In the Bash runtime the repeated tokenisers were `split_shell_words_into`, `normalize_command_candidate` and `normalize_leading_command_word`. The dominant term is not established: converting the hot tokenisers to fork-free `_into` forms plus memoization made the hook slower, 272 to 392ms simple and 309 to 729ms pipeline, while executing about 3.3x more traced operations with identical verdicts, and was reverted without the cause being identified. Do not repeat that attempt without new evidence.

**Evidence:** 2026-08-01, Windows 11 Git Bash, interleaved A/B, 30 invocations per cell: 272ms per call for `--check='npm run typecheck'`, 309ms for a four-stage pipeline, 652ms for the JSON-stdin path, against about 50ms for a bare `bash empty.sh`; only 6 external processes per invocation against about 1,959 traced bash operations for a simple command. 2026-08-04 Linux interleaved A/B: hoisting preparation from three policy calls to one moved the simple-command median from 39.08ms to 30.99ms and the pipeline median from 102.62ms to 93.12ms, with a 15-case byte-exact verdict comparison at 0 mismatches and both corpora at 327/327. Anchor: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Parse once per segment`). Current context type: `src/hooks/policy-segments.mts` (search: `export interface PolicySegmentContext`).

## Footgun: Claude policy denials echo the whole launcher command into agent context

**Status:** active | **Created:** 2026-09-23 | **Evidence:** ACTUAL_MEASURED
**Severity:** PERFORMANCE
**Decision changed:** For a registered Claude policy refusal, send a complete JSON denial before exiting 0. Keep exit 2 when the guard or its output fails. Older installations and failure responses can still echo the launcher.
**Trigger phase:** ACT
**Incident count:** 2 | **Latest occurrence:** 2026-09-23

**Prevention:**
1. When probing policy shapes the hook will deny, keep them out of Bash command text: write the payload to a file and pass it on stdin, as `.goat-flow/skill-docs/playbooks/hook-policy-testing.md` (search: `save the command to a gitignored file`) describes, and keep chained commands under the 50-segment cap.
2. Exit 0 with empty stdout allows the tool. Verify the registered handler with a closed output descriptor, a malformed reason, a crash and a timeout. Each must still block. An ordinary refusal exits 0 only after the launcher synchronously writes the entire JSON denial.

**Symptoms:** Claude Code reports an exit-2 denial as `PreToolUse:Bash hook error: [<command> <args>]: <stderr>`. Both PreToolUse rows in `.claude/settings.json` pass a 6,190-character inline bootstrap as `args[1]`, so each denial puts the whole bootstrap ahead of the one-line `BLOCKED:` reason. The first 2026-09-23 quality assessment hit it with a pipe-to-shell probe.

**Recurrence 2026-09-23 (second assessment):** The second quality assessment that day hit it three times: a pipe-to-shell probe, a 50-segment chain and a scratch truncation.

**Why it happens:** ADR-053 moved Claude registrations to exec-form `args` so no shell retokenizes the bootstrap, and its failure-mode comparison weighs transport only. The echo format for exit-2 denials is not in Claude Code's hooks documentation, which states only that a JSON deny feeds `permissionDecisionReason` back to Claude.

**Verification 2026-12-26:** In a normal Claude Code 2.1.358 session on Linux, a harmless backtick command produced one failed Bash tool result. The person saw the reason, and the agent received 335 characters including Claude's hook-error prefix. The registered handler kept exit 2 for a closed output, missing or malformed reason, crash and timeout.

**Evidence:** `src/cli/server/agent-hook-command.ts` (search: `structuredHookLaunchBootstrap`), `src/hooks/hook-launch.mts` (search: `writeRegisteredClaudeRefusal`) and `test/integration/hook-command-native-replay.test.ts` (search: `keeps Claude blocked when a refusal cannot be delivered`).
