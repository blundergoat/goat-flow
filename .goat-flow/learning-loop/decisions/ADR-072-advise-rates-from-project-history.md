# ADR-072: Advise forecast rates from the newest 40 project receipts

**Status:** Accepted
**Date:** 2026-12-02

## Context

A new plan can have substantial measured project history while its own folder has fewer than three completed milestones. In the M28 replay, 38 comparable 1.19.0 milestones took 1,981 minutes. The newest 40 receipts forecast 1,740 minutes, the newest 20 forecast 1,394, and all history forecast 2,376. The 1.20.0 comparison had only two observations. The maintainer accepted the newest 40 and the lower cold-start bound on 2026-12-02. The local M28 decision note records the comparison under “History pool” and “Fallback rates.”

## Decision

`plans check` advises rates for a new forecast or an approved scope change. Read eligible completed milestones from the selected project's plan folders and archives. Take up to 40 receipts whose last closed segment ended strictly before the advice cutoff. Break ties by ascending plan-relative file path. Each receipt needs a measured Actual, a valid finalized total and a matching count of agent-owned work units.

Compute the configured lower percentile, median and upper percentile from raw seconds per unit and publish minutes per unit to two decimals. When the published median falls below 1.00 and the high supports 1.00, floor the likely to 1.00 and disclose its measured value. Use 0.50 / 2.50 / 6.00 with fewer than three samples, an unresolved project owner, a rate rounded to zero or a high below 1.00. The project history reader lives in `src/cli/plans-check-project-history.ts` (search: `readProjectRateHistory`).

Authors copy the advice when issuing the forecast. Later completions change future advice. The checker continues to validate each saved forecast against its own issued basis. This decision supersedes the default and local-pool selection in ADR-067 and the advice policy in ADR-068.

## Consequences

Recent-20 provided narrower ranges and put two more of the 38 milestones in range. Recent-40 better matched the total time the plan owner needed to budget. Across 231 eligible receipts, lowering the fallback's low from 1.0 to 0.5 put 185 in range instead of 153 and increased the median range width from 60 to 66 minutes. Both defaults have the same likely and upper estimates. The comparisons used observed outcomes and include reconstructed issue times.
