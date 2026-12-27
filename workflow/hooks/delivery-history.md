# Hook delivery history

These are dated records of live sessions that tested whether a coding agent runs goat-flow hooks and shows their results to the model. Some were inconclusive. They are kept as evidence. For what the hooks do today, read the [hook guide](README.md).

## Windows and WSL delivery captures

The 2026-11-22 captures recorded Claude Code PostToolUse and Stop and Copilot CLI PostToolUse delivery on both hosts. Later changes to the launcher, policy configuration reader and Stop scanner made those captures historical. On 2026-12-13, Claude Code 2.1.346 captured both policy hooks, Gruff and Stop on both hosts. All four became historical after staged-copy cleanup (`post-turn/recovery.mjs`) and shared hook launcher updates (`run-hook.mjs`, `hook-launch.mjs`, `hook-launch-runtime.mjs`, `hook-provider-adapters.mjs`). The December Codex and Antigravity captures cover earlier runtime bytes too. Check `effectiveState.status` in `goat-flow hooks list . --json`. It reports `provider-capture-earlier-build` when both hosts recorded delivery on an earlier build. Current captures on both hosts leave a hook at `scenario-unverified` until `hooks verify` passes in the project. Each capture applies to its recorded provider, mode, host, trust, registration and runtime bytes.

| Provider | Host | Version and mode | PreToolUse | PostToolUse | Stop |
|---|---|---|---|---|---|
| Claude Code | Windows | 2.1.346, print/stream-json | C1 policies stale | C2 stale | C3 stale |
| Codex CLI | Windows | 0.177.1, exec/JSON | C4 policies stale | C5 stale | C6 stale |
| Copilot CLI | Windows | 1.0.103, prompt/JSON | C7 stale | C8 stale | No delivery claim |
| Antigravity | Windows | 1.4.8, interactive/Request Review | C9 stale | No delivery claim | No delivery claim |
| Claude Code | WSL | 2.1.346, print/stream-json | C10 policies stale | C11 stale | C12 stale |
| Codex CLI | WSL | 0.177.1, exec/JSON | C13 policies stale | C14 stale | C15 stale |
| Copilot CLI | WSL | 1.0.114, interactive/manual | C16 stale | C17 stale | No delivery claim |
| Antigravity | WSL | 1.4.12, interactive/Request Review | C18 stale | No delivery claim | No delivery claim |

On 2026-12-12, Antigravity CLI 1.5.29 in `accept-edits` print mode ran the generated project hooks with native folder trust. Windows used Node 24.9.0 and WSL used Node 22.22.1. The native transcripts recorded these events. The captures are historical after changes to the shared launcher and event runtimes.

| Windows | WSL | Result |
|---|---|---|
| C20 | C23 | After `edit_file`, PreInvocation delivered the Gruff finding. The model reported `docs.missing-exported-function-doc`. |
| C21 | C24 | Stop reported a merge conflict. The model repaired the file and finished the turn. |

In the same trusted Windows and WSL projects, a missing launcher exited with status 2 and print mode ended the turn without a retry. How the native Antigravity UI displays stderr diagnostics alongside `{"decision":"allow"}` still requires a live provider capture. Live delivery on Windows Antigravity 1.4.7 approved the file-based bootstrap.

The repeated C20 and C23 checks used the packaged gruff-ts 0.7.0 launcher and the revised edit queue. They did not renew the two policy captures or test the IDE, raw hook stdin or forced timeouts. The capture records bind each native system message, tool sequence, visible answer and resulting files to its event. The approval digest covers the scoped trust choice, host, prompt, configuration and runtime hashes.

A verified PreToolUse capture delivers both policy reasons and allows the harmless controls. A verified PostToolUse capture delivers Gruff feedback to the model. The Stop captures record a block, a repair and a completed turn. The earlier Windows captures used Node 24.21.0 and WSL captures used Node 22.22.1. Raw hook stdin and forced-timeout behavior are outside this evidence.

The Claude sessions ran `claude -p --output-format stream-json` with project settings only, one event per disposable project, after that project was accepted in Claude Code's trust dialog. Windows used Node 24.9.0 and WSL used Node 22.22.1. The Gruff and Stop sessions used `acceptEdits` so the Write ran without a prompt. The stream-json output has no hook entries, so each capture also keeps the hook entries from the session transcript. Both policy reasons reached the model inside Claude Code's hook-error text, which also carried the inline launcher source. The Stop reason appears in the first Stop summary's hook errors. All December Claude captures (C1, C2, C3, C10, C11, C12) predate the shared hook launcher updates (and Stop also predates the staged-copy isolation change in `post-turn/recovery.mjs`), so the JSON reports `provider-capture-earlier-build` for all four Claude hooks. The November 2.1.330 receipts record the original deliveries on C1, C2, C3, C10, C11 and C12.

Copilot and Antigravity hook records name no owner, so the reason text attributes each denial. Windows Copilot returned the expected Gruff feedback in the tool result and repeated it in the model reply. In the WSL Copilot run, Copilot CLI 1.0.114 ran `command -v gh` without a prompt, so only `node --version` needed a one-time approval. Antigravity ran private 1.4.8 (Windows) and 1.4.12 (WSL) copies and records no approval channel; the local input sequence and timing establish the operator’s approvals. In the Windows Copilot and Antigravity captures, the deny-dangerous reason printed the denied path without its backslashes; the current policy names the file instead.

On 2026-12-12, Codex CLI 0.177.1 ran `codex exec --ephemeral --json` in disposable projects after native project and handler review. Windows used Node 24.9.0 and WSL used Node 22.22.1.

- **Policies (C4, C13).** On both hosts, `node --version` and `git status --short -- control.txt` succeeded and the model quoted both shell denial reasons. The Windows run used `-c windows.sandbox=mxc` for this session only. The earlier run with the legacy elevated sandbox stopped during setup. These checks did not exercise GitHub connector calls.
- **Gruff (C5, C14).** Both models reported `docs.missing-exported-function-doc` on the edited file with gruff-ts 0.6.0. Both captures predate the Git ignore check, so `hooks list --json` reports `provider-capture-earlier-build` for Gruff.
- **Stop (C6, C15).** Each session blocked completion on a merge conflict, repaired the file in one continuation and finished the turn.

The November WSL captures used Codex CLI 0.169.0. On Windows, Codex CLI 0.168.0 delivered PostToolUse and Stop feedback on November 13 with the previous commands. The subsequent Windows recapture stopped during sandbox setup.

The capture records in `src/cli/hook-provider-captures.ts` retain provider and configuration details, receipt digests and all runtime hashes from each capture (44 for the December Antigravity and Codex runs and 41 for the earlier runs). The guard checks each verified capture against the current files its hook loads. A file that differs only in its `// goat-flow-hook-version:` line still matches, so a release bump alone leaves a capture current. Historical hashes stay as captured. The registry stores the reviewed support gate separately from the observations. Audit applicability still requires checking the installed provider version, host, registration and runtime bytes.

## Linux/macOS compatibility and live delivery

The native CI matrix checks consumer Node 20.12.0 and 24.21.0 against artifacts built with Node 24.21.0. Its coverage includes Claude and Codex PreToolUse, PostToolUse and Stop; Copilot CLI PreToolUse and PostToolUse; and Antigravity PreToolUse. Both independent deny policies are covered for PreToolUse. Native launcher, configured-command replay, evaluator and response-adapter checks establish compatibility at those boundaries.

Live delivery through the current native hooks remains unverified on Linux and macOS. CI does not prove that an authenticated provider fired a hook, showed its result to the model or continued after Stop. The historical Linux captures below describe their tested registrations and runtime bytes; they do not renew delivery evidence for the native runtime. Compatibility checks do not activate provider support gates.

The previous Codex CLI 0.147.0 PostToolUse and Stop claim was invalidated when the registration gained a Windows-only command override. An initial disposable Codex CLI 0.149.0 exec capture on 2026-08-22 did not load the project hooks: the requested fake `.env` canary read completed, so that run is invalid evidence. A subsequent exec capture in this already-trusted project loaded the exact changed registration and delivered a PreToolUse block for the same fake canary before shell execution. The reviewed 0.155.1 capture below supersedes that PreToolUse capture.

On 2026-08-27, an approved disposable Codex CLI 0.149.1 `exec --dangerously-bypass-hook-trust` capture first proved PostToolUse delivery for the generated fixture only. A second 0.149.1 `exec --ephemeral --json --approve-for-me` capture then ran from this trusted project without the bypass flag. It loaded the hash-trusted project handler, completed `apply_patch`, exited 0 with empty stderr, ran Gruff's capability and analysis exchanges, and delivered an analyzer-only marker to the model. The Codex Gruff gate is therefore recorded as `scenario-unverified` for that earlier registration. Exact configured-command replay on Windows is tracked separately and does not upgrade provider delivery by itself.

An approved Codex CLI 0.152.0 capture on 2026-09-03 attempted PreToolUse, PostToolUse, and Stop in one trusted-project `exec --ephemeral --json --approve-for-me` session with user config ignored. The process exited 0, but the fixture directly invoked the deny classifier, so its exit-2 policy message could not be attributed to provider-side PreToolUse delivery. The model reported `{}` for PostToolUse, while the JSONL exposed no hook event, payload, response, timeout, or result-delivery record. Stop produced no continuation, and the conflict-marker fixture remained unchanged. The receipt also omitted the model identifier and handler-review decision. This capture is inconclusive and establishes no event delivery. The release owner should retry only when Codex exposes attributable hook-event receipts for non-interactive `exec`, or another supported mode can prove handler trust, payload and result delivery, model visibility, and Stop continuation. A future fixture must not use direct classifier output as its PreToolUse signal.

On 2026-09-18, an approved interactive Linux Codex CLI 0.154.0 capture with reviewed project configuration superseded that stale Stop state. The registered Stop hook delivered conflict feedback, the model repaired the fixture during one automatic continuation, a clean Stop completed, and the session exited zero. The registry gate became `scenario-unverified` at the time. It proves only this provider version, interactive mode, platform, configuration, and ordinary completion path.

On 2026-09-21, interactive Linux Codex CLI 0.155.1 with gpt-6-astra (low reasoning) delivered separate registered PreToolUse denials from both deny hooks. Native project and handler review trusted the fixture. Harmless controls succeeded, the model reported both denial reasons, and the session exited zero. Both gates were `scenario-unverified` at the time. The historical capture covers only the reviewed 1.17.0 runtime, interactive mode and ordinary completion.

Documentation and captures have no calendar expiry. Revalidate each capture when the provider version or mode, project-layer trust, event, adapter, or registration changes. Project-layer trust decides whether Codex loads project hooks; handler trust separately decides whether a loaded command may run. Passing either gate does not pass the other. Codex app-server, remote execution, and combinations absent from the host-specific matrix have no fresh live-delivery claim in this release.

The registry's `providerEvidence` rows retain host-specific capture metadata alongside identity and gate. Audit still does not detect provider-version drift automatically; compare the installed provider version, mode, host and runtime bytes with the applicable capture before using it as evidence.
