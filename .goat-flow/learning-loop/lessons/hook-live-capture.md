---
category: hook-live-capture
last_reviewed: 2026-12-13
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
**Incident count:** 6 | **Latest occurrence:** 2026-12-13
**Decision changed:** Before planning any edit to a shipped hook runtime file, decide which live captures it invalidates and when they will be redone.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** A verified host capture must match every runtime file its hook loads, apart from the version stamp line a release rewrites. Any other edit to a pinned file forces a recapture, including comment and naming cleanup. Find the affected rows through `src/cli/server/hooks-registry.ts` (search: `scriptFiles`) before editing. Shared launcher and provider adapter changes reach every hook that loads them. If the maintainer approves deferring recapture, keep the latest receipt and hashes in `historicalCapture`, retain any previous receipt in `originalCapture` and mark the row `incomplete`. Use `provider-capture-earlier-build` only when `earlierBuildDelivery` confirms delivery on every recorded host. Align the docs and run the capture test and preflight. Fresh reviewed captures are required to restore the current delivery claim.

**What happened:** A post-turn repair planned its owning tests, generation and replay proof, but not the capture pins. Its focused suites passed, then the fast suite failed `retains runtime hashes for all required host captures` because 5 of the 41 pinned files changed, invalidating all 18 verified Windows and WSL captures. Preflight failed on the same test.

**Recurrence 2026-11-17:** Startup hardening changed `workflow/hooks/policy-evaluation.mjs`, `workflow/hooks/policy-input.mjs` and `workflow/hooks/antigravity-hook-bootstrap.cjs`. The focused run, `npm test` and preflight each failed the capture-hash assertion for the eight capture rows whose hooks load those files. The changelog still claimed all 18 rows covered the current runtime. Keep release claims aligned with capture validity; local classifier tests cannot renew provider delivery evidence.

**Recurrence 2026-11-29:** An advisory Gruff pass added `@throws` tags and renamed a parameter in `workflow/hooks/hook-policy-state.cjs`, added one tag in `workflow/hooks/hook-launch-runtime.mjs`, and changed two `return` statements to `break` in `src/hooks/post-turn/scanner.mts`. None of these changes alter behaviour, but `npm test` and preflight failed `retains runtime hashes for all required host captures` for the six capture rows whose hooks load those files. The approval covered hook byte changes, but the request did not say a required test would stay red until those rows were recaptured. Reverting the three edits restored the test suite. When asking to change shipped hook bytes, name the rows that go stale and explain the preflight impact.

**Recurrence 2026-11-30:** Reapplying the Gruff fixes made six Windows and WSL captures stale again. The maintainer approved retaining the fixes and recording the captures as historical. The original receipts preserved the observed Gruff and Stop delivery, and the registry reported the current evidence gap. Preflight passed all 76 checks after the capture metadata, test and docs agreed. Evidence: `src/cli/hook-provider-captures.ts` (search: `caseId: "C2"`) and `test/integration/hook-provider-captures.test.ts` (search: `retains historical delivery receipts for stale provider captures`).

**Recurrence 2026-12-13:** I checked the Gruff registry but missed the current Codex receipts. The ignored-file fix changed three pinned modules. The Gruff tests passed, then the capture test flagged C5 and C14. After I marked those receipts historical, PR #74 failed because the slow test still expected current delivery for every Codex hook. Check the host records in `src/cli/hook-provider-captures.ts` (search: `caseId: "C14"`) before asking to regenerate hooks. When a gate changes, run both `test/integration/hook-provider-captures.test.ts` (search: `reports the December Codex Gruff deliveries`) and `test/integration/hook-effective-state.test.ts` (search: `keeps Codex provider support gates stable as time advances`).

**Recurrence 2026-12-13 (Gruff 0.7 cleanup):** I asked to regenerate hooks before checking the capture pins. Preflight flagged ten Codex and Antigravity receipts, which the maintainer approved keeping as historical. Check `test/integration/hook-provider-captures.test.ts` (search: `recapture the rows whose hook loads a changed runtime file`) before requesting approval. The slow audit fixture must expect a null repair command on an earlier-build row. See `src/cli/server/hook-registrar.ts` (search: `repairCommand: string | null`).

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
