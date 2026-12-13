---
category: agent-host-processes
last_reviewed: 2026-12-11
---

**Scope:** Running host processes and driving live clients - probes and stops that hit only their target, capture deadlines that stop the child, pinned client binaries with updaters off, screen-checked input, terminal hosts that must exit, Windows permission changes made from WSL, and exact hash and byte checks of copied files. Other tool and environment use is [agent-tooling.md](agent-tooling.md).

## Lesson: Probe and stop commands must match only their intended target

**Status:** active | **Created:** 2026-10-13 | **Evidence:** OBSERVED
**Decision changed:** Read a repository script's argument handling before passing it a probe flag, and stop processes by an exact PID taken from a filtered process list rather than by a command-line pattern.
**Trigger phase:** ACT
**Incident count:** 2 | **Latest occurrence:** 2026-10-13

**Prevention:** Before adding `--help` or another probe flag to a repository script, read how it parses arguments; a script that ignores unknown flags runs its real work. Before stopping a process, list candidates with `ps -eo pid,ppid,args`, select the exact PID by its argument vector, and signal that PID. A `pgrep -f` or `pkill -f` pattern also matches the invoking shell whenever the pattern text appears in that shell's own command line.

**What happened:** While counting test files, the agent appended `--help` to `node scripts/run-tests.mjs slow --shard=1/1`. The runner reads its mode from the first argument and ignores other flags, so the command started the whole slow suite locally until it was stopped. Evidence: `scripts/run-tests.mjs` (search: `const mode = process.argv[2] ?? "fast";`, `function parseShard`).

**Recurrence 2026-10-13 (stop pattern):** The agent then stopped it with a `pgrep -f` loop whose pattern also appeared in its own Bash command, so the loop signalled its own shell, which exited with status 144 before reaching the test runner. Selecting the runner's PID from `ps` output and signalling it directly stopped the run; no repository file changed.

---

## Lesson: Stream large files when verifying hashes

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Use a streaming checksum for large executables; distinguish a failed read from a byte mismatch.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Use `sha256sum --check` or a streaming hash for executable verification. Preserve read errors, keep their comparisons unresolved, and rerun only those files before accepting the packet.

**What happened:** During a provider readiness check, an inline Node checker used `readFileSync` to hash provider executables. Six comparisons returned `ENOMEM`. Streaming checks of the four distinct affected files then matched every expected SHA256. No provider ran.

**Local incident evidence:** A checkout-local readiness receipt preserves the failed reads and the successful recovery; it is not portable proof.

---

## Lesson: Wait for native terminal diagnostics to exit after their success output

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Treat terminal output and parent-process completion as separate checks.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Await the terminal's exit and any evidence save, then close the diagnostic host explicitly when its terminal library retains handles. Verify the host's exit code; a success line from its child is insufficient. Select exact process IDs when stopping a failed diagnostic.

**What happened:** A Windows ConPTY readiness check exchanged its test line and printed success, but its Node host stayed alive after the child exited. The agent stopped the identified host and its children, then added an explicit host exit after awaited work. The repeated check completed with exit zero. No model ran.

**Local incident evidence:** A checkout-local proof receipt preserves the failure and recovery; it is not portable proof.

---

## Lesson: Rebase fixture paths without rewriting account homes

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Classify path fields before replacing a fixture root; preserve account homes independently.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Replace a fixture root only when the value equals that root or lies beneath a path separator. A textual prefix can also match a sibling such as an account-home directory. Compare account-home fields and their associated hook-source checks explicitly before freezing a capture packet.

**What happened:** An interactive capture's recovery packet rebased the Copilot fixture by replacing its old root throughout nested strings. That also changed `COPILOT_HOME`, whose sibling name began with the same prefix, and the hook-source paths inside that home. The native CLI opened a new unsigned-in profile instead of the already authenticated one. No model task was submitted. The correction restored the original home and its hook-source checks without changing the installed fixture or permission rules. Native readiness was then confirmed from that home, and the capture succeeded.

**Local incident evidence:** A checkout-local correction receipt preserves the compared fields, and the earlier packet remains unchanged; it is not portable proof.

---

## Lesson: Compare fixture bytes without newline translation

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Use binary reads for exact fixture comparisons, including small text scripts.
**Trigger phase:** VERIFY
**Caught at:** VERIFY

**Prevention:** Compare raw bytes with the packet's explicitly encoded text. Text readers can normalize line endings before equality checks; that changes the evidence even when the file is untouched.

**What happened:** A final capture checker used Python `read_text()` on a Windows `gh.cmd` fixture and reported a mismatch. The reader had normalized CRLF to LF. `read_bytes()` matched the approved packet exactly, and the corrected full comparison passed without changing the fixture.

**Local incident evidence:** A checkout-local proof receipt preserves the false mismatch and the corrected comparison; it is not portable proof.

## Lesson: Prove a capture helper's deadline stops its child on the host it runs on

**Status:** active | **Created:** 2026-10-30 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Before a one-use live capture, run the helper's stop path against a no-cost child on that host, instead of relying on a review done on another platform.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** On POSIX, start a child with `detached: true` when cleanup owns its process group. If the child shares an already supervised hook group, pass `ownsProcessGroup: false` to scope its timeout cleanup to its own subtree. Test the exact spawn options with an idle child and grandchild. Confirm both stop and unrelated processes remain alive.

**What happened:** A Linux capture helper was derived from a reviewed Windows helper. The Windows branch stops children with `taskkill`, so that review never exercised the process-group contract. An independent review flagged the missing option before any session ran. A paired run confirmed it: without `detached` both processes survived the stop call and `close` never fired, and with it both exited. An overrunning session would have kept spending past its limit and could have left no receipt after spending its one-use claim.

**Related source contract:** `workflow/hooks/process-tree.mjs` (search: "A shared-group helper can terminate its subtree").

---

## Lesson: A pinned client binary needs its updater switched off first

**Status:** active | **Created:** 2026-10-31 | **Evidence:** OBSERVED
**Severity:** CORRECTNESS
**Decision changed:** Before launching a pinned client for any reason, including a no-task check, make its updater unable to replace what runs, and treat an off switch as unproven until a launch shows it working.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-10-31

**Prevention:** A hash pin detects a replaced binary but does not stop the replacement, and an off switch found in a binary's text proves only that the name exists. Run the client from a private copy in a directory the updater cannot write to, so a failed switch costs nothing, and list what changes under the client's home, because the client can record the copy's path there: Antigravity 1.4.12 rewrote its `bin/agentapi` shim to the copy. Compare the hash after the client's background work has finished as well as at exit, because the replacement can land seconds later. Copilot CLI takes `--no-auto-update`. Antigravity's binary names `AGY_CLI_DISABLE_AUTO_UPDATE`, but setting it to `1` did not stop its updater on 1.4.9; disassembly of 1.4.12 shows the value compared with the exact string `true`.

**What happened:** A capture packet for Antigravity 1.4.9 on WSL pinned the `agy` binary's hash but left its background updater on. An independent review found the switch in the binary's text. An update during readiness would have failed the pin after the refresh had used up its evidence path, and an update during the session would have spent the one-use claim on a binary nobody had reviewed.

**Root cause:** The helpers were adapted from a Copilot packet by exact replacement. That removed Copilot's update flag as Copilot-only, without asking what the new client's equivalent was. The first fix then trusted a switch nobody had seen work.

**Recurrence 2026-10-31:** With the switch set to `1`, the first no-task readiness launch still logged `Spawned background update process` and replaced the user's `~/.local/bin/agy` with 1.4.12 about six seconds later, keeping the old binary beside it as `.old`. The hash check at client exit had already passed. The packet's own "no provider update" boundary was broken, although no task ran and no one-use claim was spent, because the capture refuses a binary that does not match its pin.

---

## Lesson: A script driving a live client must prove the screen before every key

**Status:** active | **Created:** 2026-10-31 | **Evidence:** OBSERVED
**Incident count:** 4 | **Latest occurrence:** 2026-11-02
**Decision changed:** Validate input bytes before launch; send keys only when their exact screen conditions hold.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Test allowed input bytes, including terminators, before launch. Require the exact prompt for Enter and the correct panel for text or Escape. Do not accept echoes as screen state. Test dropped keys, lost focus and panels that stay open. Render every frame and scroll region.

**What happened:** A no-task readiness driver for a coding client typed a settings filter and slash commands on fixed sleeps. An independent review showed that if the settings panel had not taken focus, the filter text would stay in the prompt, and the next slash command and Enter would send both to the model as a task. The rewritten driver passed a stand-in harness covering a trust dialog, a dropped key, a panel without focus, filter text reaching the prompt and a panel that would not close, with no task submitted in any of them.

**Root cause:** The script treated elapsed time and matching text as proof of state, and it could not tell an echoed command from an open panel.

**Recurrence 2026-11-02:** Filler passed, but a 1,485-character prompt displayed 1,588. Require full prompt visibility.

**Native paste receipt:** The receipt recorded `submit`, then `abort`, with no key event: `TASK NOT VISIBLE: Enter was not sent`.

**Recurrence 2026-11-02:** The operator sent `/hooks` instead of `/hooks\r`. The guard rejected it before forwarding; readiness closed without a task or attestation. Check input terminators before launch.

**Recurrence 2026-11-02:** A prompt guard stripped all whitespace, accepting `node--version` for `node --version`. Preserve spaces within rendered lines and allow only the client's known wrapping seams.

---

## Lesson: Check a Windows permission change before relying on it from WSL

**Status:** active | **Created:** 2026-10-31 | **Evidence:** OBSERVED
**Decision changed:** Run a permission change as its own step, confirm that it applied and that reading and starting still work, and only then run anything that depends on it.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** `icacls.exe` may not be on the WSL `PATH`, so call it by full path. Its `D` right is wider than delete: a deny with `D` also stopped Node listing the folder, reading the file and starting a program there, while the same rule with `DE` left those working. A variable set in WSL reaches a Windows program only when `WSLENV` names it, so `env NAME=value agy.exe` does not set it. Write refusal probes so they undo whatever Windows allows.

**What happened:** While preparing a client copy for a capture on Windows, a chained command's `icacls.exe` call failed, so its write and rename tests ran against an unprotected folder and renamed the copy. The same command then tried the copy's `--version` and `--help` before the user had approved any launch, one of them without the update switch. Neither started, only because the rename had moved the file. A later baseline probe renamed the copy again.

**Root cause:** The command chained the change, its tests and a client start without stopping on failure, and the first rule was judged by what it refused rather than what it still allowed.

---

## Lesson: Wait for the person to say they are ready before showing a dialog they must refuse

**Status:** active | **Created:** 2026-12-11 | **Evidence:** OBSERVED
**Decision changed:** Before a run that shows the user a dialog they are meant to cancel, ask whether they are ready and wait for the answer.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** When a check needs the person to cancel or ignore a system dialog, get an explicit "ready" in its own turn, restate which button to press, and only then start the run. Record an unexpected answer as its own result, and ask what happened before retrying.

**What happened:** While testing a Windows Hello approval route, the agent wrote "click Cancel" and started the run in the same turn. The dialog appeared seconds later, and the owner entered their PIN, twice in a row, so both runs returned `Verified`. After the owner answered a separate question confirming they were ready to cancel, the next run returned `Canceled`.

**Root cause:** The instruction and the dialog arrived together, so the dialog interrupted the reading, and a familiar dialog invites its usual answer. Evidence: `.goat-flow/learning-loop/decisions/ADR-077-approve-a-project-upgrade-with-windows-hello.md` (search: `The owner entered their PIN on two dialogs they had been asked to cancel`).
