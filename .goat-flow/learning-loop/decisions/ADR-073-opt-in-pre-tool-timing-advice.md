# ADR-073: Opt-in pre-tool advice for a selected milestone

**Status:** Superseded by ADR-081
**Date:** 2026-12-02
**Updated:** 2026-12-26

## Decision

A project may enable timing reminders for Codex, Claude and Antigravity. Before the first work tool in a missing or paused timing episode, the hook may tell the owner how to start the explicitly selected milestone. The binding belongs to one provider session and checkout. The hook emits context, leaves permission decisions to the host and policy hooks, and leaves receipt transitions to the owner.

This supersedes the instruction-only timing provision in clause 6 of [ADR-037](ADR-037-separate-post-turn-safety-from-validation.md). The instruction to start timing before the first in-scope read still applies. The milestone owner pauses or finalizes at handoff.

## Context

Intake began before the clock started. In a disposable replay, a file read completed without a reminder before the first receipt opened.

In native runs, Codex CLI 0.173.0 and Claude Code 2.1.333 each delivered a `PreToolUse` tag before an allowed read. Both models quoted it, and a separate hook denied a sentinel read. At `Stop`, Claude received the tag and resumed the turn. Codex's handler emitted the tag, and the turn ended without it in the native rollout.

Antigravity CLI 1.5.29 received the selected milestone in `PreInvocation` before the first tool on Windows and WSL. The binding uses the native conversation ID. This event can also precede a tool-free reply. See the [C19 and C22 delivery captures](https://github.com/blundergoat/goat-flow/blob/3967693465ee32ce7be88700bfe92cef51943ec9/workflow/hooks/README.md#windows-and-wsl-delivery-captures).

The former launcher supplied context once per missing or paused episode. [ADR-081](ADR-081-retire-milestone-reminders.md) retired the reminder and session selections.

## Reversibility

The opt-in defaults off. Disabling it removes the reminder registrations and their session bindings. Project-owned hooks, policy decisions and milestone receipts retain their owners.
