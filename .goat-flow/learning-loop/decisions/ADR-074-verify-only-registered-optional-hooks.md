# ADR-074: Verify enabled and supported optional hooks in a batch

**Status:** Accepted
**Date:** 2026-12-05

## Decision

`hooks verify --scenario all` requires a passing `deny-hook` result and a passing `git-mutations-hook` result. It checks every enabled and supported optional group. The batch lists disabled or provider-unsupported optional groups as skipped with their reasons. A missing policy, broken enabled setup, failed probe, or untrusted checkout still fails.

Batch JSON keeps the original per-group reports and adds `skippedGroups` and a separate skipped-scenario total. The single-group command continues to return its own verdict and report. The installer prints one batch command for each hook-capable agent.

## Context

The earlier install summary printed one command per registered group when the batch could not pass on a healthy installation. Commit `4e8d2267` applied that choice. Timing is opt-in under [ADR-073](ADR-073-opt-in-pre-tool-timing-advice.md). With timing disabled, the Claude batch returned exit 1 despite passing all 14 runnable scenarios.

Antigravity still lacks model-visible Gruff feedback and verified Stop delivery. Copilot still lacks verified Stop delivery and a registration adapter. The registrar retains those provider limits in `src/cli/server/hooks-registry.ts` (search: `cannot deliver Gruff feedback to the active model` and `Copilot agentStop delivery is unverified`). Batch result policy lives in `src/cli/hooks-runtime-evidence.ts` (search: `optionalBatchSkipReason`).

## Consequences

A healthy install can use one command across agents. Each omitted group has a visible reason, and CI still fails when requested evidence is missing or a required policy cannot be verified. Provider delivery claims continue to depend on capture evidence.
