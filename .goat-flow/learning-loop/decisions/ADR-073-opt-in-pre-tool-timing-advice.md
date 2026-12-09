# ADR-073: Opt-in pre-tool advice for a selected milestone

**Status:** Accepted
**Date:** 2026-12-02

## Decision

A project may enable timing reminders for Codex and Claude. Before the first work tool in a missing or paused timing episode, the hook may tell the owner how to start the explicitly selected milestone. The binding belongs to one provider session and checkout. The hook emits context, leaves permission decisions to the host and policy hooks, and leaves receipt transitions to the owner.

This supersedes the instruction-only timing provision in clause 6 of [ADR-037](ADR-037-separate-post-turn-safety-from-validation.md). The instruction to start timing before the first in-scope read still applies. The milestone owner pauses or finalizes at handoff.

## Context

A 1.20.0 timing investigation found that intake ran before the first clock start, so the receipt missed it. A disposable project reproduced the gap. In native runs, Codex CLI 0.173.0 and Claude Code 2.1.333 both delivered a pre-tool hook's additional context before a file read and still honoured an independent denial. At Stop, Claude resumed the turn and Codex completed without a timing tag in its native rollout. The advice logic lives in `src/hooks/milestone-timing-advice.ts` (search: `export function preToolTimingAdvice`), and `test/unit/milestone-timing.test.ts` (search: `reminds a bound session once per missing or paused receipt episode`) covers one reminder per missing or paused episode.

## Reversibility

The opt-in defaults off. Disabling it removes the reminder registrations and their session bindings. Project-owned hooks, policy decisions and milestone receipts retain their owners.
