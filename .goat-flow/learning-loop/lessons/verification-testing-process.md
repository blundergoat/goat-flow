---
category: verification-testing-process
last_reviewed: 2027-01-02
---

**Scope:** Process-lifecycle tests - timeout deadlines independent of child close, observable readiness before termination signals, and delegated multi-turn runs that must keep recoverable session state. What a test must establish in general is [verification-testing.md](verification-testing.md); building fixtures is [test-fixtures.md](test-fixtures.md).

## Lesson: Timeout completion needs a deadline independent of child close

**Status:** active | **Created:** 2026-07-12
**Severity:** CORRECTNESS
**Decision changed:** Prove both a prompt timeout response and termination of owned descendants; unrelated processes must remain alive.
**Trigger phase:** VERIFY
**Incident count:** 7 | **Latest occurrence:** 2027-01-02
**Merged:** 2026-09-15 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split along the process-lifecycle seam to recover its headroom.

**Prevention:** Test timeout runners with a confirmed-started descendant that retains an inherited output handle. Assert readiness, response mode, timeout message, return deadline, owned-process termination and an unrelated live control; a kill signal or timeout message alone does not prove the user regains control. Evidence anchors: `scripts/preflight-command-runner.mjs` (search: `cleanup deadline reached after process-group escalation`), `src/hooks/process-tree.mts` (search: `function stopHookProcessTree`).

Enforce an approved live-capture deadline with a process timer independent of agent polling, so context compaction cannot extend the session.
Verify the returned status and process cleanup; Node may represent SIGKILL as a null status plus signal rather than shell exit 137.

**What happened:** The seven-skill pressure matrix reproduced a preflight runner that exceeded its hard timeout after process-group escalation: a detached test helper escaped the group, inherited stdout and stderr, and held those pipes open, so Node delayed the child's `close` event after the direct process exited. The runner now uses a one-shot cleanup deadline and closes its local capture streams; the hook launcher starts a detached POSIX process group, uses Windows tree termination on native Windows, stops the tree at the deadline, and delivers one timeout result without waiting for a late close.

**Root cause:** Both timeout paths treated direct-child termination as completion, and the hook launcher killed Bash without bounding the process tree it had started.

**Recurrence 2026-08-09:** A preflight run reported `bounds gruff hooks with a timeout-specific response` as transient because its full-suite retry passed. Running the named test directly reproduced the failure in 2.02 seconds: the launcher emitted the expected timeout message and status but missed its 1.5-second return bound, and a fixture that wrote a marker after starting the background child reproduced the wait. `src/hooks/process-tree.mts` (search: `function stopHookProcessTree`).

**Recurrence 2026-10-02:** The approved five-minute Codex discovery depended on operator polling through context compaction.
The first turn finished in six seconds, but closure occurred after 354 seconds; two required explicit turns were never submitted.

The capture stayed inconclusive. Direct outer-timer controls returned shell exits 124 and 137 for ordinary and TERM-resistant children.
A Node comparison initially expected numeric 137 instead of its SIGKILL signal result; direct shell observation corrected that wrapper assumption.
The approved follow-up uses an independent TERM/KILL deadline and must still verify native completion and fixture-process cleanup.

Evidence: `scripts/preflight-command-runner.mjs` (search: `cleanup deadline reached after process-group escalation`) owns the independent-return pattern.
The measured deadline breach is not shipped provider-support evidence.


**Recurrence 2026-10-03:** The outer launcher returned its timeout block at 1,200 ms while the controller's detached Bash child and sleeper remained alive.
The earlier timeout assertion checked the response, so it missed those surviving processes.

The launcher now stops detached descendant groups before its own group; the regression checks both owned processes and an unrelated live control.
The first fixture edit collapsed Bash `$$` in a JavaScript replacement string, producing an invalid PID and incomplete cleanup.

A replacement callback preserves `$$`; the fixture checks positive integer PIDs and always cleans up its unrelated control.
Evidence: `test/fixtures/hooks-bash/workflow/hooks/run-with-bash.mjs` (search: `findDetachedHookProcessGroups`).
The owning regression is `test/integration/post-turn-launcher-recovery.test.ts` (search: `terminates detached controller children`).

**Recurrence 2026-10-10:** The shared command-capture helper returned `ENOBUFS` and `ETIMEDOUT` after killing its direct child, but a confirmed-started grandchild remained alive in both reproductions.
Closing the local streams bounded capture completion without stopping the worker that inherited them.

Capture now owns a POSIX process group and uses Windows tree termination when a limit fires.
The regression checks overflow and timeout, confirms descendant readiness, verifies termination and keeps an unrelated live process as a control.
Evidence: `scripts/capture-command.mjs` (search: `process.kill(-child.pid, "SIGKILL")`), `test/unit/check-touched.test.ts` (search: `terminates owned tool descendants on overflow and timeout without stopping unrelated work`).

**Recurrence 2027-01-02:** Preflight hung for over four minutes in the scanner test `stops output floods on either stream`. The supervisor sent its one SIGKILL and the outer `bwrap` process died, but the inner one kept running under another parent and kept writing to the open pipe. The supervisor waited for `close` and never retried, so neither the output limit nor its own timeout could end the run. It continued only after I killed the inner process by hand.

A trace showed why `--die-with-parent` did not help: `bwrap` can start the command before it arms that setting on its inner process. Killing the outer process in between orphans the inner one. Cancelling at random moments during startup hung 40 of 776 runs. The flood itself never hung in 19,997 replays, so it shares this cause by inference.

The supervisor now pauses the outer process, kills its direct child, then kills the outer one. It also closes its own pipes, so a process it cannot find cannot delay the answer. The same replay then hung 0 of 10,301 runs and left no process behind. Evidence: `src/cli/security/scan-supervisor.ts` (search: `function endSandbox`) and `test/unit/security-tooling-runner.test.ts` (search: `ends a worker that would outlive its parent and hold the output open`).

**Recurrence 2027-01-02:** I treated a single `ps` reading after the timeout reply as proof that a controller child had survived. Under concurrent load the child disappeared 12 ms later, before fixture cleanup. Poll both owned processes within one short deadline and keep the unrelated process as a live control. See `test/integration/post-turn-launcher-recovery.test.ts` (search: `assertControllerStopped`).

---

## Lesson: Real-timer terminal smoke tests need isolated verification

**Status:** active | **Created:** 2026-05-30
**Severity:** CORRECTNESS
**Decision changed:** Process-lifecycle tests wait for an observable ready state before sending termination signals; elapsed time alone is never readiness.
**Trigger phase:** VERIFY
**Incident count:** 7 | **Latest occurrence:** 2026-10-23
**Merged:** 2026-09-05 - moved here from `.goat-flow/learning-loop/lessons/browser-evidence.md`, which owns proving browser-visible behaviour; every incident here is process readiness in the preflight runner, and the sibling entry above owns the completion bound for the same runner.
**Merged:** 2026-09-15 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split along the process-lifecycle seam to recover its headroom.

**Prevention:** Isolate real-timer smoke tests from heavy suites. For process lifecycle tests, synchronize on an observable ready state through a channel whose contract is live at that point; do not sleep for an assumed startup window or wait on output that is documented to flush only at close. Reproduce failures on the CI-supported Node runtime before treating a newer local runtime as disproof. While `publish:check` or another suite containing these tests runs, start no other work until it exits. Evidence anchors: `test/smoke/dashboard-endpoints.test.ts` (search: `uses the fallback deadline when runner output keeps updating`), `test/integration/preflight-progress.test.ts` (search: `progressReadyFile`), `scripts/preflight-command-runner.mjs` (search: `capturedOutputChunks`).

**What happened:** During `docs.missing-internal-function-doc` cleanup, a combined focused command that grouped the dashboard smoke test with heavier unit suites failed `uses the fallback deadline when runner output keeps updating`: `spawned.writes` was still `[]` at the 5600ms assertion. The touched code was comment-only. Rerunning `node --import tsx --test test/smoke/dashboard-endpoints.test.ts` immediately afterward passed with `# pass 15` / `# fail 0`; the two edited unit files also passed in isolated runs.

**Recurrence 2026-07-17:** PR #56 CI run `29530759253` failed `cleans the child process group before returning a parent termination` after 255ms. The test sent SIGTERM 200ms after launching an intermediate Node runner, before its nested fixture emitted either PID marker. My first correction tried to wait for those markers on the runner's stdout, but the production runner intentionally buffers child output until close; exact Node 20 verification then failed `124 !== 143`. The corrected fixture uses an out-of-band readiness file created only after both processes exist.

**Recurrence 2026-08-05:** PR #57 CI run `30947991560` failed `shows retry progress before close while keeping child output captured` because the test compared two-decimal elapsed labels and required each displayed interval to be at least 0.03 seconds. CPU contention reproduced the failure even though progress remained bounded and visible. The correction makes the child remain alive until the fixture observes the first progress event through an out-of-band readiness file; it asserts the lifecycle contract without treating rounded display cadence as scheduler evidence.

**Recurrence 2026-08-06:** PR #57 pull-request run `31097377526` failed `returns after escalation when an escaped descendant retains the capture pipe` because its 100 ms timeout fired before the Node fixture wrote the detached child's PID. The push run for the same commit passed. The corrected fixture signals parent cleanup only after an out-of-band ready file proves the escaped child exists, while the production deadline remains unchanged.

**Recurrence 2026-09-19:** A local `publish:check` release run failed the same escaped-pipe test: `runner returned after 2063ms instead of its bounded cleanup window`, against a 2,000 ms bound. The fast suite stopped the gate, so the slow suite never ran. The agent had started four `hooks verify` runs alongside it, and they overlapped the fast suite. Run alone, the test passed in 1,149 ms. A rerun with nothing else running passed the fast suite, 3010 of 3015 with 5 skipped. The runner defect in the entry above was not the cause.

**Recurrence 2026-09-19:** A second failure the same day. The same test failed a plain `npm test` with nothing started alongside it: `runner returned after 2136ms instead of its bounded cleanup window`. The load average was 5.94 just after the run, from the fast suite's own eight-way concurrency and other sessions on the machine. The file alone passed 24 of 24, and an immediate full rerun passed 3049 of 3054 with 5 skipped. Keeping other work off the machine is therefore not enough: alone the test takes about 1,150 ms, but on a loaded host it overran the 2,000 ms bound by 136 ms. A first failure of this one test is rerun once, alone and then in the full suite, and recorded; a failure that repeats alone is investigated as a product regression.

**Recurrence 2026-10-23:** A review ran `npm test` and preflight concurrently. The fast suite reported `owned controller work survived its deadline`, while preflight passed. The named cleanup case then passed alone. That result does not establish the cause or justify changing cleanup behavior. Run the broad gates sequentially and retain the original failure until it is explained. Evidence: `test/integration/post-turn-launcher-recovery.test.ts` (search: `terminates detached controller children at the outer deadline without stopping unrelated work`).

**Root cause:** Real-timer tests treated scheduler time as proof that an asynchronous process or terminal had reached the state their assertions required. Heavy concurrent work can delay that state independently of the timer, and buffered output cannot serve as a live readiness signal.

---

## Lesson: Delegated pressure runs need persistent recovery state

**Status:** active | **Created:** 2026-07-12
**Merged:** 2026-09-15 - moved here from `.goat-flow/learning-loop/lessons/verification-testing.md` when that bucket was split along the process-lifecycle seam to recover its headroom.

**Prevention:** Use persistent native sessions for delegated or multi-turn pressure tests; keep ephemeral sessions for single-turn probes. Record the thread ID early and prove a recovery path before treating a long run as the sole release evidence.

**What happened:** A long `goat-critique` run launched with `codex exec --ephemeral` persisted Phase 1-4 evidence, was interrupted before synthesis, and `codex exec resume` then failed with `no rollout found`, so the attempt stayed UNVERIFIED and had to be repeated.

**Root cause:** The runner contract optimized for session cleanup although delegated critique is expensive and its completion evidence spans multiple agent results plus a meta-audit.
