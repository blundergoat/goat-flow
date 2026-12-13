---
category: hook-support-evidence
last_reviewed: 2026-12-13
---

**Scope:** What a hook run proves about a provider - separating payload extraction, local availability, result delivery and model visibility before choosing a support label, keeping manual matrices clear of the live guard that inspects them, and the command shape a provider can execute. Test coverage strategy for hook changes is [hook-testing.md](hook-testing.md); driving a hook with payloads is [hook-probe-testing.md](hook-probe-testing.md).

## Lesson: Prove hook capability before marking an agent unsupported

**Status:** active | **Created:** 2026-05-26
**Severity:** INTEGRATION
**Decision changed:** Treat provider input, command execution, result delivery, and model visibility as separate support gates.
**Trigger phase:** VERIFY
**Incident count:** 12 | **Latest occurrence:** 2026-12-12
**Merged:** 2026-09-05 - moved here from `.goat-flow/learning-loop/lessons/dashboard-testing.md`, which owns dashboard build and route testing rather than provider hook evidence; moved again on 2026-10-30 from `.goat-flow/learning-loop/lessons/hook-testing.md` when that bucket was split along its provider-evidence seam.

**Prevention:** Verify each hook layer separately before choosing a support label. A payload fixture proves input extraction, an installed script proves local availability, and neither proves the host returned feedback to the model. Keep provider expectations explicit, and use the first causal gap for the UI state and repair guidance. A capture must separate tool output from hook output and carry attributable trust, payload, result-delivery, model-visibility, and continuation evidence; a bypass-trust run is fixture-only and cannot renew a trusted gate. Evidence anchors: `test/integration/gruff-code-quality-smoke.test.ts` (search: `runs for Antigravity file-tool payloads without a file path`) is input-path proof only; `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:turn-stop`) holds the Codex Stop gate. Use the provider/event identity as the anchor when refreshing its evidence state. Before publishing a renewal, run the registrar and effective-state owners, including slow cases; exercise valid, invalid, future, and old observation dates, and preserve registration, trust, and delivery assertions. Check the test file’s substantive-line headroom before adding fixture setup.

**What happened:** The Hooks dashboard used `not supported`, then `unavailable`, for Antigravity Gruff before the local command path had been tested. Antigravity had project-local config, file-tool matchers, and a changed-file fallback, so the agent-wide label was too broad, and that evidence proved local command feasibility rather than model-visible feedback.

**Root cause:** Missing payload evidence was collapsed into no hook capability, then local input handling was collapsed into delivered feedback; both let one layer stand in for the whole effective-state chain.

**Incident ledger:**

**Recurrence 2026-07-13:** A four-runner fixture asserted hard secret-file protection for every agent, and a source-less `hard` row survived dashboard decoding; per-runner expectations and source-required rendering fixed both collapses. `test/unit/enforcement-capability.test.ts` (search: `assertSecretFileStatusForAgent`), `src/cli/audit/enforcement.ts` (search: `secretFileReadCapability`), `src/dashboard/dashboard-readers.ts` (search: `hasVisibleEvidence`).
**Recurrence 2026-08-10 (result delivery):** A registrar test treated Antigravity's runnable PostToolUse command as usable Gruff support although its output could not reach the model; the correction at the time was to withhold registration. The later two-event adapter now delivers feedback. `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v2:antigravity:post-tool`), `src/cli/server/hook-registrar.ts` (search: `doesProviderExclusionOwnState`), `test/unit/hook-registrar-surfaces.test.ts` (search: `requires both AGY Gruff events`).
**Recurrence 2026-08-10 (stale fixtures):** Fresh Codex canaries used a nonexistent final status and left an unsupported-provider fixture naming Codex; the accepted gate was restored and the unsupported assertion moved to Antigravity. After AGY Stop delivery was verified, Copilot became the remaining exclusion. `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:post-tool`), `test/integration/hook-effective-state.test.ts` (search: `copilotState`).
**Recurrence 2026-08-10 (exclusion list):** The Hooks-view test required a Codex exclusion after live proof removed the last one; the assertion now covers the current Antigravity and Copilot exclusions with provider-named reasons. `test/unit/dashboard-hooks-view.test.ts` (search: `keeps current provider exclusions paired with reasons`), `src/cli/server/hooks-registry.ts` (search: `unsupportedAgents`).
**Recurrence 2026-08-10 (fresh install):** A fresh-install test expected Codex to omit Stop after live provider proof enabled it; the corrected test checks the installed event, script, timeout, and result protocol. `test/integration/setup-install.test.ts` (search: `Fresh Codex users receive the live-proven Stop feedback path`), `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:turn-stop`).
**Recurrence 2026-08-22:** A Windows registration override invalidated earlier Gruff and Stop evidence: one disposable session skipped project hooks, and a trusted-project session delivered PreToolUse but no Gruff or Stop result, so registration stayed separate from provider proof. `test/integration/hook-effective-state.test.ts` (search: `replays Codex Stop results without expiring provider proof`), `workflow/hooks/README.md` (search: `initial disposable Codex CLI 0.149.0`).
**Recurrence 2026-08-27:** A bypass-trust capture could not renew a trusted-provider gate, and a trusted Codex CLI 0.149.1 run then proved only PostToolUse, so Stop stayed stale. `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:post-tool`), `test/integration/hook-effective-state.test.ts` (search: `currentHookProviderSupportGate`), `workflow/hooks/README.md` (search: `without the bypass flag`).
**Recurrence 2026-09-03:** An approved Codex CLI 0.152.0 fixture exited 0 without proving an event: direct classifier output made PreToolUse attribution ambiguous, JSONL exposed no PostToolUse event, and Stop neither continued nor changed its marker fixture, so no expiry moved. `workflow/hooks/README.md` (search: `An approved Codex CLI 0.152.0 capture`).

**Recurrence 2026-09-18:** The combined preflight and exact coverage rerun found nine registrar cases still expecting stale Codex Stop proof after its renewal. The related slow effective-state test also expected no expiry; publication had checked narrower provider contracts without these owners. The registrar reported the underlying unregistered state while the renewed capture remained current. Evidence: `test/unit/hook-registrar-surfaces.test.ts` (search: `non-Git root state wholly unregistered`), `test/integration/hook-effective-state.test.ts` (search: `currentHookProviderSupportGate`), `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:turn-stop`).
 Scoped Gruff then measured 1008 substantive lines against the 1000-line limit in the registrar file. Reusing local clock values and Codex state references kept every case and assertion while clearing the size error; the complete registrar rerun passed.

**Recurrence 2026-12-12:** AGY 1.5.29 listed six handlers in `/hooks` on Windows and WSL, yet its runtime rejected the entire file. The logs named the missing direct `command` in nested PreInvocation and Stop rows. After correcting `src/cli/server/agent-hook-writer.ts` (search: `antigravityHookDefinition`), both native transcripts showed clock context, the Gruff rule and a Stop repair. Test the generated file with the provider as well as replaying individual commands. See `test/integration/antigravity-hook-delivery.test.ts` (search: `bounds Stop`).

**Recurrence 2026-10-10:** Removing calendar expiry left a registry-state citation pointing at removed code; `stats --check` caught it. Anchor capture history to the provider/event identity, not a deadline or transient gate value. `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:post-tool`).

---

## Lesson: Manual hook matrices must avoid live-guard self-interference

**Status:** active | **Created:** 2026-06-03
**Severity:** INTEGRATION
**Decision changed:** Split all-in-one shell verification into bounded direct commands, and feed hook payloads from a temporary file when the live shell guard inspects the outer command.
**Trigger phase:** VERIFY
**Incident count:** 16 | **Latest occurrence:** 2026-12-08
**Merged:** 2026-10-30 - moved here from `.goat-flow/learning-loop/lessons/hook-testing.md` when that bucket was split along its provider-evidence seam.

**Prevention:** For manual guardrail matrices, run one direct case at a time or create a temporary harness file with a plain invocation command. Construct secret-path payloads from variables when the outer live guard would otherwise see them, prefer here-strings or file redirection over `printf | bash hook`, and record temp roots in the parent shell before using command substitution. Use the interpreter returned by `command -v python3 || command -v python` rather than assuming a `python` shim. Keep large captured output out of executable command text; capture and parse it locally as data, and use stdin when data exceeds the hook command-size ceiling or the operating system’s argument limit. Evidence anchors: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Command has more than 50 chained segments`), `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Pipe to shell`), `.goat-flow/learning-loop/lessons/verification-scanners.md` (search: `Temp cleanup must satisfy destructive-command hooks`).

For large drafts, send data directly to the matched CLI's stdin. An inline interpreter that starts that CLI is still subject to shell-execution checks; after two rejected wrappers, return to the documented direct interface.

**What happened:** During a manual pass over the canonical deny and Gruff hooks, the first all-in-one harness was blocked by the active PreToolUse guard for having more than 50 chained segments. Smaller batches then tripped the same guard with command substitution, a fixed `printf | bash hook` payload replay, and literal `.env.example` strings in the outer command, while a temporary Gruff harness leaked temp directories because root creation happened inside command substitutions.

**Root cause:** The verification shell was treated as neutral while testing the guardrail family that inspects shell text, so payload-replay shapes that are safe inside a harness were blocked before the hook under test ran.

**Incident ledger:**

**Recurrence 2026-07-14:** A disposable-target walkthrough repeated the failure when an all-in-one validation command was blocked before setup; a short temporary harness kept each reviewed step visible and unblocked.
**Recurrence 2026-08-03:** PR-thread verification piped a bundled comment snapshot into an inline Node parser, so the guard rejected the outer command before the read-only parser ran; persisting the snapshot in a temporary file and reading it through stdin redirection preserved the workflow.
**Recurrence 2026-08-10:** A focused Gruff verification piped generated JSON into a shell hook and was blocked; writing the payload to a securely created temporary file and redirecting the hook's stdin kept the outer command reviewable.
**Recurrence 2026-08-15 (details not recorded):** Commit `f935d901` raised the count from 4 to 5 and added the rule to split all-in-one shell verification into bounded direct commands, without recording the incident.

**Recurrence 2026-09-10:** Milestone evidence maintenance hit two live guards: a local generator-to-redactor pipe was rejected, then a whole-file heredoc exceeded the command-size limit. Neither command wrote files. Separate the generator read from redaction and apply only bounded, already-scrubbed replacement sections; never change hook policy to admit the wrapper. Evidence: `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Pipe to interpreter`) and `src/hooks/policy-heredoc.mts` (search: `largeQualitySaveHeredocIsBoundedData`).
**Recurrence 2026-09-11:** Saving critique records from in-memory heredocs into the redactor tripped the 50-segment guard three times: semicolons and pipe characters inside the heredoc body count as chained segments, and a 13 KB body trips the count even without them while a 7 KB body passes. Scrubbing each half into the project scratchpad with the redactor and then concatenating the scrubbed halves through the redactor into the create-only record kept every raw draft off disk and preserved the record schema. Evidence: test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh (search: chained segments).

**Recurrence 2026-09-12:** Evidence persistence embedded a complete test transcript in a Python heredoc and exceeded the live guard’s command-size ceiling before execution. Capturing subprocess output locally kept the outer command bounded. A later classifier probe exceeded the OS argument-size limit; structured stdin reached both policies and established unchanged allow/block boundaries. The user approved clearer rejection wording, with all parser limits retained. Evidence: `src/hooks/policy-heredoc.mts` (search: `largeQualitySaveHeredocIsBoundedData`), `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`).

**Recurrence 2026-10-02:** Protocol persistence embedded a 15,750-character draft in an executable Python heredoc and was rejected before execution.
The rejection directed file or stdin input; sending the same in-memory draft directly to the matched redactor's stdin saved the protocol.
No raw staging file or hook-limit change was used. An inline Python comparison wrapper was separately rejected for its shell-execution primitive.

A reviewed fixture entry with JSON stdin completed the six direct/observer stream and exit comparisons before the live session.
The final live control then included `test ! -e` for a protected secret-shaped path, so the existing generic secret scan denied the entire request.
Keep allowed controls free of protected operands; inspect fixture absence independently rather than treating metadata checks as policy-exempt.
The missing valid allowed-after control left this capture inconclusive; current-runtime support remains unverified.

Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`);
`src/hooks/deny-dangerous/patterns-shell.mts` (search: `Interpreter -c/-e with shell-execution primitive`);
`src/hooks/deny-dangerous/patterns-paths.mts` (search: `checkSecretSegment`).

**Recurrence 2026-10-02:** The observer preparation duplicated its source in a hashing literal, producing a 20,254-character command.
The live guard rejected it before execution. Removing the duplicate reduced the command to 11,669 characters; both synthetic identity controls ran.

Keep command-size checks before invocation and avoid duplicating source or captured data in executable command text.
No fixture, provider session, parser-limit change or permission change was used.
Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`).

**Recurrence 2026-10-03:** An inline Node `-e` wrapper used a child-process call for a read-only Git byte count and was rejected before execution.
Running `git show` directly into `wc -c` preserved the policy and supplied the measurement.
Evidence: `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Interpreter -c/-e with shell-execution primitive`).

**Recurrence 2026-10-03 (review receipts):** A heredoc carrying pipe-delimited refutation records was rejected as more than 50 chained segments, and `git diff` piped into the redact CLI was rejected as a pipe to an interpreter.
Write pipe-bearing receipt text with the file tool and redirect it into the redactor; stream a diff through a small script that pipes the Git child into the CLI in-process so raw bytes never reach disk.
Evidence: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Command has more than 50 chained segments`); `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Pipe to interpreter`).

**Recurrence 2026-10-03 (renewal preparation):** The large protocol heredoc exceeded the command-inspection limit; an inline Python subprocess wrapper for stdin was then rejected as a shell-execution primitive. Both stopped before execution. The direct matched redactor accepted stdin without a raw staging file or policy change; PTY CRLF normalization preserved the exact frozen source.
Send large drafts directly to the matched CLI's stdin rather than wrapping that CLI in an inline interpreter. After two rejected wrappers, return to the documented direct interface.
The strict plan checker also caught open approved preparation tasks in testing-gate; restore the requested-change implementation state before those writes and return to testing-gate after the tasks close.
The local matrix then selected a clean assertion using only `stop-competing-repair`; the primary shares that phase and must still warn. Selecting by role and phase made all eighteen direct/observer pairs agree; production and observer bytes stayed unchanged. The single native renewal later recorded every intended callback but returned exit 124: individual hook trust review used most of the 295-second deadline before the prompt ran. Its proof remains inconclusive. Check each role's expected result and the remaining deadline before prompt submission; reach graceful native exit before the independent deadline.
The first preservation probe also resolved producer basenames at repository root and failed on `deny-dangerous.sh`; the second compared a heading-inclusive Requirements hash against a different hash carried in the summary. After two corrections, reading the saved checkpoint's exact region definition resolved the mismatch. Resolve manifest names under `workflow/hooks/` and compare the same byte region recorded by the checkpoint; source hashes, historical receipt fields and Requirements were preserved.
Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`); `src/hooks/deny-dangerous/patterns-shell.mts` (search: `Interpreter -c/-e with shell-execution primitive`); `src/cli/plans-check.ts` (search: `open implementation tasks`).

**Recurrence 2026-10-11:** A plan generator embedded its whole source in an oversized terminal heredoc. The live policy rejected the command before it created any file. Writing the reviewed generator through the file-edit tool and invoking the file with a short command followed the rejection's file-input route; the same bounded plan writes then completed with the policy unchanged. Evidence: `workflow/hooks/deny-dangerous/corpus.json` (search: `Command is too large`).

**Recurrence 2026-10-17:** A large inline JSON receipt timed out guard inspection; a native file edit preserved the controls. Evidence: `src/hooks/hook-launch.mts` (search: `reportNativeLauncherUnavailable`).

**Recurrence 2026-12-08:** Following the manual-test GIF playbook, its capture block, run as one heredoc, exceeded the 50-segment limit before Python started, so a shipped snippet was blocked by the shipped hooks. Writing the same code to `capture.py` beside `journey.py` and running `browser-use-python -E capture.py` recorded the clip. The playbook now runs a recorder script installed beside it, and a contract test classifies every shipped playbook bash block with both hooks. Evidence: `workflow/hooks/policy-input.mjs` (search: `50-segment policy inspection limit`); `workflow/skills/playbooks/manual-test-gif.md` (search: `manual-test-gif-capture.py`); `test/unit/playbook-contract.test.ts` (search: `lets both policy hooks accept every bash block`).

---

## Lesson: Codex hook commands must use the git-root wrapper shape

**Status:** active | **Created:** 2026-05-27
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-08-22
**Merged:** 2026-10-30 - moved here from `.goat-flow/learning-loop/lessons/hook-testing.md` when that bucket was split along its provider-evidence seam.

**Prevention:** Generate Codex hook commands through the root-resolving Node bootstrap: it resolves the active git root, loads `run-hook.mjs`, passes the selected hook as an argument, and starts the launcher with that root as cwd. Codex deliberately receives no `CLAUDE_PROJECT_DIR` fallback. On Windows, wrap the same bootstrap in the provider's `commandWindows` override: transport the generated source as Base64, restore `[Environment]::CurrentDirectory` with `Set-Location -LiteralPath`, invoke `node.exe`, propagate `$LASTEXITCODE`, and preserve `Path` and `PATHEXT` in minimal replay environments. Test the exact generated override from a hostile-named path with safe, blocked, and canary inputs. Which events that registration actually delivers is a separate question owned by `.goat-flow/learning-loop/lessons/hook-support-evidence.md` (search: `Prove hook capability before marking an agent unsupported`). Evidence anchors: `workflow/hooks/agent-config/codex-hooks.json` (search: `run-hook.mjs`), `.codex/hooks.json` (search: `run-hook.mjs`), `src/cli/server/agent-hook-command.ts` (search: `windowsPowerShellHookCommand`), `test/integration/hook-command-spawn-matrix.test.ts` (search: `Windows override`).

**What happened:** The live Codex hook config reported three PreToolUse failures with exit 127 even after the scripts themselves passed. The registered commands were `bash "$(git rev-parse --show-toplevel)/.codex/hooks/..."`, so Codex could fail before the guard script started when command substitution was not resolved in the hook runner context.

**Root cause:** The Claude-style hook command string was assumed safe for Codex too; the audit parser only needed to see the hook script path, while the runtime needed a command shape Codex can execute directly.

**Recurrence 2026-08-06:** The rule is narrowed, not a blanket ban on shell substitution: Codex hook commands run with the session cwd, so bare `.goat-flow/hooks/...` paths fail from nested directories, and the Node bootstrap is the current safe shape. `test/unit/hook-registrar.test.ts` (search: `generated Codex launchers resolve the active root`).
**Recurrence 2026-08-22:** Windows required the `commandWindows` override around that bootstrap, because Windows PowerShell can parse hostile cwd characters incorrectly or turn policy exit 2 into hook-failure exit 1. `src/cli/server/hooks-registry.ts` (search: `hook-provider-adapter.v1:codex:post-tool`).

---

## Lesson: Approval to proceed does not prove native trust was completed

**Status:** active | **Created:** 2026-10-27 | **Evidence:** OBSERVED
**Decision changed:** Keep permission to run a session separate from current evidence of native workspace trust and sign-in.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-11-18

**Prevention:** Do not turn a general approval into `nativeTrust.trusted: true`. Record completion from an explicit completion statement, or from observed native UI acceptance when the user delegates that action. If the provider contradicts a recorded confirmation, invalidate it and stop dependent captures without changing trust files or permission rules. Check folder trust, provider sign-in and permission to use each tool separately. A trusted Claude session still denied `command -v gh` because its noninteractive mode had no approval surface.

**What happened:** The agent treated "i approve, keep going" as confirmation that seven native trust steps had happened. The first Claude session reported an untrusted workspace and denied a prerequisite command. Neither intended policy probe ran. The agent preserved the capture and invalidated the inferred confirmations.

**Recurrence 2026-11-18:** Copilot's retained Windows profile lacked its configuration file, and two no-task launches stopped at folder trust. After the operator restored trust, the next launch loaded three hooks and required sign-in. A fourth launch showed the expected fixture and three loaded hooks and exited cleanly after sign-in. The readiness record used that fourth observation before the claim was spent.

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

**Related contract:** `.goat-flow/learning-loop/lessons/hook-support-evidence.md` (search: "Approval to proceed does not prove native trust was completed") keeps permission to run separate from what the operator actually observed.

---

## Lesson: A bundle check does not prove each runner's own preconditions

**Status:** active | **Created:** 2026-11-16 | **Evidence:** OBSERVED
**Decision changed:** Before a capture phase that spends an evidence path or claim, replay that phase's runner preconditions read-only against the exact packet, even when the parent bundle check passes.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-11-18

**Prevention:** A parent bundle check can accept values a child runner refuses, such as a recorded runtime variant. Before each phase, replay the runner's own assertions read-only against the exact packet. Check runtime bytes, fixture hashes at the current stage, hook order, configuration and binary pins, fresh output paths, and any launch prerequisites the rehearsal does not exercise. Confirm that the readiness recorder opens the selected packet and binds its output to that packet's digest. Hold before a one-use claim if a prerequisite remains unverified.

**What happened:** A hook-security bundle check passed for two WSL child packets, but both pinned an older post-turn scanner that their fixtures held while their runners require the repository's scanner bytes. The first refresh failed on its first assertion and spent its evidence path. The replacement packets then passed a read-only replay of every runner precondition before approval. One replacement next stopped at fail-closed readiness because its installed-binary pin predated a reinstall; readiness spends nothing, so one more replacement fixed it without losing a claim.

**Recurrence 2026-11-16:** A Windows Codex rehearsal exercised the hooks but skipped the live launcher’s sandbox setup. The subsequent capture spent its claim. The sandbox helper then failed before either policy probe ran. The incomplete observation is recorded in `src/cli/hook-provider-captures.ts` (search: `The Windows recapture stopped during sandbox setup`).

**Recurrence 2026-11-17:** Copied Windows Copilot packets retained an earlier hook order and pointed to an already used usage file. Comparing the fixture’s registration order with the runner’s positional expectations exposed the mismatch. The replacement used the fixture’s order and fresh paths.

**Recurrence 2026-11-18:** A Windows Antigravity preflight passed its file checks while the pinned readiness recorder still opened a historical packet and named a historical receipt. The later offline check caught that before refresh. The replacement preflight invoked the recorder with the exact packet and a fresh destination before requesting approval.

**Release check 2026-12-12:** Replacing the incomplete Windows C4 observation with the successful MXC run removed the sentence cited by the November lesson. `stats --check` reported a stale reference. Before replacing a capture, search the learning loop for citations to its summary. Keep the dated observation beside the new receipt in `src/cli/hook-provider-captures.ts` (search: `The Windows recapture stopped during sandbox setup`) and rerun `goat-flow stats --check`.

**Related contract:** `.goat-flow/learning-loop/lessons/hook-support-evidence.md` (search: "Check live-capture hash pins before planning a hook runtime change") covers pins at planning time.

## Lesson: Read the architecture's rule for a support gate before planning how it is chosen

**Status:** active | **Created:** 2026-12-06 | **Evidence:** OBSERVED
**Decision changed:** Before a plan says how a hook support gate gets its value, read the architecture sentence that owns the gate and plan within it.
**Trigger phase:** SCOPE
**Caught at:** ACT

**Prevention:** `.goat-flow/architecture.md` (search: `never derives or advances`) says the registry never derives or advances `effectiveSupportGate` at run time. A reviewer sets each gate by hand, and a test holds the gate to its capture rows. Plan a new gate value the same way: change the reviewed value in `src/cli/server/hooks-registry.ts`, then add a test that fails when the value and the rows disagree. Read that sentence while writing the plan, not while editing the file.

**What happened:** A plan for a new neutral hook state had the registrar compute the state from the capture rows each time it ran. The plan's tasks, estimate and proof were written around that design. The architecture rule surfaced only when the registry was opened for editing. The work switched to nine hand-set gates and a helper the test uses to compare each gate with its receipts: `src/cli/server/hooks-registry.ts` (search: `export function earlierBuildDelivery`) and `test/integration/hook-provider-captures.test.ts` (search: `the reviewed gate must match its receipts`). The task line was amended and no code had to be discarded, but the plan was approved on a design it could not ship.

**Root cause:** I planned from the registrar's code path and the capture rows, and did not open the architecture section for the field the plan changed.
