---
category: hook-live-capture
last_reviewed: 2026-12-31
---

**Scope:** Running a live provider capture session - native workspace trust, keeping operator input open, runtime hash pins, the packet's whole sequence, and each runner's own preconditions before a one-use claim is spent. What a run proves and the support label it earns is [hook-support-evidence.md](hook-support-evidence.md); driving a hook with payloads is [hook-probe-testing.md](hook-probe-testing.md).

## Lesson: Approval to proceed does not prove native trust was completed

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Keep permission to run a session separate from current evidence of native workspace trust and sign-in.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-12-13

**Prevention:** Do not turn a general approval into `nativeTrust.trusted: true`. Record completion from an explicit completion statement, or from observed native UI acceptance when the user delegates that action. If the provider contradicts a recorded confirmation, invalidate it and stop dependent captures without changing trust files or permission rules. Check folder trust, provider sign-in and permission to use each tool separately. A trusted Claude session still denied `command -v gh` because its noninteractive mode had no approval surface. Claude Code print mode never shows the trust dialog; plan a trust step for each new project.

**What happened:** The agent treated "i approve, keep going" as confirmation that seven native trust steps had happened. The first Claude session reported an untrusted workspace and denied a prerequisite command. Neither intended policy probe ran. The agent preserved the capture and invalidated the inferred confirmations.

**Recurrence 2026-11-18:** Copilot's retained Windows profile lacked its configuration file, and two no-task launches stopped at folder trust. After the operator restored trust, the next launch loaded three hooks and required sign-in. A fourth launch showed the expected fixture and three loaded hooks and exited cleanly after sign-in. The readiness record used that fourth observation before the claim was spent.

**Recurrence 2026-12-13:** A headless Claude Code capture ran in a new project never opened interactively. Its stderr said the workspace was untrusted and 4 `permissions.allow` entries were ignored. The hooks still delivered, but the receipt could not claim trust. With the user's delegation, the agent accepted each project's trust dialog in an interactive launch and confirmed the stored flag before the replacement captures: `src/cli/hook-provider-claude.ts` (search: `in a project trusted through Claude Code's own dialog`).

**Related contract:** `.goat-flow/learning-loop/footguns/hook-stop-recovery.md` (search: "Registered Stop hooks can be dead config behind agent trust gates") separates project trust, hook trust and live delivery.

---

## Lesson: Keep operator input open before launching an interactive capture

**Status:** active | **Created:** 2026-10-28 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-11-13
**Decision changed:** Verify persistent input on the outer execution surface before consuming a live capture claim.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** An inner provider PTY does not keep its controller's stdin open. When the controller reads incremental operator actions, launch it with `exec_command` and `tty: true`, then use `write_stdin`. First run an inert child through that same outer surface, send a line and await its normal exit. An inner PTY rehearsal alone does not verify this input path.

**What happened:** A Claude Code 2.1.311 hook-capture controller launched through plain pipes. Its `readline` close handler stopped the provider with `operator-input-closed` before any terminal output or task submission. A paired inert reproduction observed immediate input closure through plain pipes; the PTY launch stayed open, received the test line and exited zero. The consumed claim and empty capture were preserved.

**Recurrence 2026-11-13:** A Windows readiness bridge was again launched without `tty: true`. Its input-close handler ended the controller's stdin, which started cleanup before the terminal was ready. Windows node-pty then reported `Signals not supported on windows.` No usable readiness screen or live capture was recorded. A plain-pipe inert probe had closed stdin; the same probe through a TTY accepted its line and exited zero. The failed directory was retained, and another readiness session was held for the user's retry approval.

**Related source contract:** `src/cli/server/terminal-spawn.ts` (search: "ignored stdin reads as end of input") deliberately closes input for a version probe. A controller awaiting operator actions requires a persistent input surface.

## Lesson: Check live-capture hash pins before planning a hook runtime change

**Status:** active | **Created:** 2026-11-03 | **Evidence:** OBSERVED
**Incident count:** 7 | **Latest occurrence:** 2026-12-28
**Severity:** INTEGRATION
**Decision changed:** Before changing a shipped hook file, check current delivery claims and the exact files that earlier builds differ on.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Check `scriptFiles` in `src/cli/server/hooks-registry.ts` and run `test/integration/hook-provider-captures.test.ts` before and after editing. A verified capture must match each file its hook loads, except for the version stamp. This includes comments and private names. A shared launcher or adapter can affect several hooks.

For current captures, identify the affected hosts and plan a new recording. If the owner defers it, preserve the receipt and hashes in `historicalCapture`, retain any prior receipt in `originalCapture` and mark the row `incomplete`. Use `provider-capture-earlier-build` only when `earlierBuildDelivery` confirms delivery on every recorded host. Check the docs and preflight. Only fresh reviewed captures can restore a current delivery claim.

For historical captures, compare the file list before and after the edit. If the change adds a difference, update the expected list and keep the recorded bytes and delivery status intact.

**What happened:** A post-turn repair passed its focused tests. Five of 41 files changed, so the old whole-runtime comparison rejected all 18 verified Windows and WSL records in the fast suite and preflight. The plan had omitted the capture check.

- **Recurrence 2026-11-17:** Startup hardening changed `workflow/hooks/policy-evaluation.mjs`, `workflow/hooks/policy-input.mjs` and `workflow/hooks/antigravity-hook-bootstrap.cjs`. Eight rows failed. The changelog still claimed all 18 were current. Local classifier tests cannot renew delivery evidence.
- **Recurrence 2026-11-29:** Changes to `workflow/hooks/hook-policy-state.cjs`, `workflow/hooks/hook-launch-runtime.mjs` and `src/hooks/post-turn/scanner.mts` left six rows stale even though the behaviour stayed the same. Reverting the edits restored the suite. Explain the preflight impact when seeking approval.
- **Recurrence 2026-11-30:** The owner kept those fixes and moved the receipts to history. All 76 checks passed after the metadata, tests and docs agreed. See `src/cli/hook-provider-captures.ts` (search: `caseId: "C2"`) and `test/integration/hook-provider-captures.test.ts` (search: `retains historical delivery receipts for stale provider captures`).
- **Recurrence 2026-12-13:** I missed Codex receipts C5 and C14 when the ignored-file fix changed three modules. PR #74 still expected current delivery after the records moved to history. Check `src/cli/hook-provider-captures.ts` (search: `caseId: "C14"`), `test/integration/hook-provider-captures.test.ts` (search: `reports the December Codex Gruff deliveries`) and `test/integration/hook-effective-state.test.ts` (search: `keeps Codex provider support gates stable as time advances`).
- **Recurrence 2026-12-13 (Gruff 0.7 cleanup):** Preflight flagged ten Codex and Antigravity receipts. The owner kept them as historical. The slow audit fixture must expect a null repair command on an earlier-build row. See `src/cli/server/hook-registrar.ts` (search: `repairCommand: string | null`).
- **Recurrence 2026-12-28:** Documenting `workflow/hooks/hook-policy-state.cjs` added a twelfth file to the differences for Claude Stop on Windows and WSL. Both recordings were already historical. The exact list in `test/integration/hook-provider-captures.test.ts` (search: `reports the December Claude Stop deliveries`) needed one filename. The recorded hashes stayed unchanged.

**Related source contract:** `test/integration/hook-provider-captures.test.ts` (search: `recapture the rows whose hook loads a changed runtime file`) compares the hashes each row pins for its own hook's files with the current `workflow/hooks` bytes, after setting each file's version stamp to the release the row recorded. When the original incident happened the guard compared every recorded hash, which is why all 18 rows were invalidated.

---

## Lesson: Read a capture packet's whole sequence before driving its phases

**Status:** active | **Created:** 2026-11-16 | **Evidence:** OBSERVED
**Decision changed:** Read an approved capture packet's `sequence` and readiness text before its first phase, and wait or ask when a tool failure blocks that read.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-11-22

**Prevention:** Before running any phase of an approved live-capture packet, read its whole `sequence` and `nativeReadiness` text and list the operator steps between phases. Wrappers and runners enforce recorded state, not the operator's own steps, so a capture gate can pass after a required review was skipped. Do not reconstruct the protocol from controller code when the packet text could not be read.

**What happened:** An agent ran two Codex WSL rows six seconds apart after repeated permission-check failures had blocked its reads of the packet's sequence. That sequence required reviewing each transcript before the next row; the agent had checked only the first receipt's summary. Both captures stayed valid, and an independent adversarial review reported the skipped step.

**Recurrence 2026-11-22:** With the packet read, an agent started the Windows Copilot PostToolUse row while the PreToolUse row's two independent reviews were still running in the background, although the sequence asked for that review first. Both reviews later passed and the review ledgers recorded the deviation. A background review counts as unfinished until its result is read, so the next row waits for it.

**Related contract:** `.goat-flow/learning-loop/lessons/hook-live-capture.md` (search: "Approval to proceed does not prove native trust was completed") keeps permission to run separate from what the operator actually observed.

---

## Lesson: A bundle check does not prove each runner's own preconditions

**Status:** active | **Created:** 2026-11-16 | **Evidence:** OBSERVED
**Decision changed:** Before a capture phase that spends an evidence path or claim, replay that phase's runner preconditions read-only against the exact packet, even when the parent bundle check passes.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 5 | **Latest occurrence:** 2026-12-13

**Prevention:** A parent bundle check can accept values a child runner refuses, such as a recorded runtime variant. Before each phase, replay the runner's own assertions read-only against the exact packet. Check runtime bytes, fixture hashes at the current stage, hook order, configuration and binary pins, fresh output paths, and any launch prerequisites the rehearsal does not exercise. Confirm that the readiness recorder opens the selected packet and binds its output to that packet's digest. Hold before a one-use claim if a prerequisite remains unverified.

**What happened:** A hook-security bundle check passed for two WSL child packets, but both pinned an older post-turn scanner that their fixtures held while their runners require the repository's scanner bytes. The first refresh failed on its first assertion and spent its evidence path. The replacement packets then passed a read-only replay of every runner precondition before approval. One replacement next stopped at fail-closed readiness because its installed-binary pin predated a reinstall; readiness spends nothing, so one more replacement fixed it without losing a claim.

**Recurrence 2026-11-16:** A Windows Codex rehearsal exercised the hooks but skipped the live launcher’s sandbox setup. The subsequent capture spent its claim. The sandbox helper then failed before either policy probe ran. The incomplete observation is recorded in `src/cli/hook-provider-captures.ts` (search: `The Windows recapture stopped during sandbox setup`).

**Recurrence 2026-11-17:** Copied Windows Copilot packets retained an earlier hook order and pointed to an already used usage file. Comparing the fixture’s registration order with the runner’s positional expectations exposed the mismatch. The replacement used the fixture’s order and fresh paths.

**Recurrence 2026-11-18:** A Windows Antigravity preflight passed its file checks while the pinned readiness recorder still opened a historical packet and named a historical receipt. The later offline check caught that before refresh. The replacement preflight invoked the recorder with the exact packet and a fresh destination before requesting approval.

**Release check 2026-12-12:** Replacing the incomplete Windows C4 observation with the successful MXC run removed the sentence cited by the November lesson. `stats --check` reported a stale reference. Before replacing a capture, search the learning loop for citations to its summary. Keep the dated observation beside the new receipt in `src/cli/hook-provider-captures.ts` (search: `The Windows recapture stopped during sandbox setup`) and rerun `goat-flow stats --check`.

**Recurrence 2026-12-13:** A Claude Gruff project matched its runtime and settings hashes, but its hand-written `.gruff-ts.yaml` lacked the `schemaVersion` line gruff-ts 0.7.0 requires. The session delivered `analyzer-config-invalid` instead of a finding and was replaced. The replacement used `gruff-ts init`, and `gruff-ts analyse src --fail-on=none` loaded its config on both hosts first: `src/cli/hook-provider-claude.ts` (search: `with gruff-ts 0.7.0 and its default config`).

**Related contract:** `.goat-flow/learning-loop/lessons/hook-live-capture.md` (search: "Check live-capture hash pins before planning a hook runtime change") covers pins at planning time.

## Lesson: A scanner file can open several times during one Stop

**Status:** active | **Created:** 2026-12-31 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Count separate hook processes or provider events before reporting a retry.
**Trigger phase:** VERIFY

**Prevention:** Run the registered command once on a clean fixture. Compare the provider event, process count and decision with the live run. Treat file opens only as evidence that some process accessed the file.

**What happened:** On 2026-12-31 the clean Claude Code and Codex controls each opened the scanner module three times during one invocation. A cutoff based on opens interrupted a clean Codex control. Counting separate launches let both controls finish. The same commands blocked a synthetic credential on both attempts. The distinction matters because `src/hooks/post-turn/context.mts` (search: "function resolvePostTurnOutcome") treats an actual finding separately from a repeated infrastructure failure.

## Lesson: Closing the Codex terminal can leave a Stop trial running

**Status:** active | **Created:** 2026-12-31 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Verify that the trial turn ended before reporting a successful cutoff.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** For an approved isolated interactive trial, check whether the installed CLI supports `--no-daemon`. Use it when the trial needs its own process lifetime. Interrupt at the agreed limit. Confirm the matched turn's terminal event, count distinct HookPrompt events and check for remaining fixture processes. If a shared server still owns the turn, interrupt only that turn.

**What happened:** In a live Stop warning trial on 2026-12-31, Codex CLI 0.180.0 showed two warnings before the terminal closed. The shared server reached 27 blocks before a targeted interruption. The isolated retry showed the same two warnings and recorded two hook prompts followed by `turn_aborted`. Both trials left the original and index intact. The scanner keeps blocking a detected credential in `src/hooks/post-turn/scanner.mts` (search: "async function finishScan("). The trial monitor owns the cutoff.
