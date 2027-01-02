# ADR-081: Keep milestone timing with the owner

**Status:** Accepted
**Date:** 2026-12-26

## Decision

The milestone owner starts, pauses and finalizes the clock with `goat-flow plans time`. No hook reads or changes a receipt. This supersedes [ADR-073](ADR-073-opt-in-pre-tool-timing-advice.md) and restores the timing rule in [ADR-037](ADR-037-separate-post-turn-safety-from-validation.md).

## Context

A project could enable the reminder and pass verification without a session ever selecting a milestone. The owner still had to start and stop the clock. During removal, a running Codex session called the old reminder after the launcher changed. The launcher rejected the command and blocked even `git status` and file edits.

## Consequences

Owners can lose the prompt to start a clock. The planning skill gives the start and stop commands directly. Existing receipts remain readable.

Install and Sync remove managed reminder registrations and selections. They preserve edited scripts and project-owned hooks. A cached call with the old reminder path and one of its three modes exits silently without running the script. Other hooks retain their launch checks, including both policy guards.
