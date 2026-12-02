# ADR-068: Floor the likely at one minute per unit so fast plans can use their own history

**Status:** Superseded by ADR-072
**Date:** 2026-09-20
**Updated:** 2026-10-11 - the retired Implemented status became Accepted.

[ADR-072](ADR-072-advise-rates-from-project-history.md) sets the current project pool, fallback and whole-minute advice for newly issued forecasts.

## Context

Once a plan had three measured milestones, `plans check` advised forecast rates from that plan's own history. Item estimates are positive whole minutes, and their sum must equal the forecast's likely. A plan whose history ran under one minute per work unit therefore got a likely that no set of items could sum to. Before this decision the checker handled that in two ways, and both left the plan on the wide default range. Contextual advice discarded its forecast and kept the issued values. Legacy `reforecast required` advice printed the sub-minute rates anyway, and authors could not use them; the footgun in `.goat-flow/learning-loop/footguns/plan-effort-accounting.md` (search: `integer estimates cannot express sub-minute unit rates`) counts 11 incidents.

A replay on 2026-09-19 rebuilt, in completion order, the forecast each plan's own history would have issued for 110 later milestones. The whole-minute rule discarded 18 of them: 11 of 12 in the fastest plan and 7 of 33 in another. Three options were measured on those 18.

| Option | Outcomes inside | Below | Above | Median width (min) | Median error (min) | Actual total over summed likely |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A: item estimates may carry decimals | 11 of 18 (61%) | 3 | 4 | 16.5 | 6.9 | 1.75 |
| B: whole-minute items, likely floored at one minute per unit | 11 of 18 (61%) | 3 | 4 | 16.5 | 7.6 | 1.32 |
| C: keep the rule, which means the default 0.5-2.5-6 here | 15 of 18 (83%) | 3 | 0 | 77 | 17.6 | 0.52 |

Every outcome was already known, so these numbers compare options and qualify none.

## Decision

When a plan's history runs under one minute per work unit, the checker floors the advised likely at one minute per unit, keeps the measured low and high, and says so.

1. When the likely was the only bound whole-minute items could not express, the checker floored the likely rate at 1.00 minute per unit and kept the measured low and high. One rule owned the condition for both advice paths: at Git revision 64389d44, function floorUnallocatableLikely in src/cli/plans-effort.ts.
2. The floor applied only when the derived likely minutes fell under the unit count and the published high rate was at least 1.00. A lower high rate could not hold a floored likely, because a copied basis must satisfy the grammar's low <= likely <= high ordering (`src/cli/plans-effort.ts`, search: `function validateForecastBasis`). Re-checked on 2026-09-20: of 19 discarded forecasts none had a high rate under 1.00, and the lowest was 1.12.
3. Any other failure keeps the old behaviour: issued values are retained and the attempt is disclosed.
4. The advice said `likely floored` and named the measured rate, so an author could record it in `source:`. At Git revision 64389d44, contextual advice was function computeForecast in src/cli/plans-forecast-model.ts, legacy advice was function readAdvisedLocalBasis in src/cli/plans-check-summary.ts, and guidance was the "likely floored at 1.00 min/unit" text in workflow/skills/goat-plan/references/milestone-examples.md.
5. A milestone that copied the floored rates received no further advice, and saved forecasts were never migrated.
6. The percentile pair for plan history stays 10,90 (`src/cli/config/config-vocabulary.ts`, search: `DEFAULT_FORECAST_BAND_QUANTILES`). It remains a per-project setting.

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| A: decimal item estimates | Strongest case: the likely stays the measured rate, so its median error is lowest (6.9 minutes). It changes the estimate grammar across five patterns, eight more source files and thirteen test and fixture files, plans written with decimals would not parse on an older goat-flow, and it yields the same range as B | Rejected |
| C: keep the rule | Strongest case: it costs nothing and holds 83% of these outcomes. Its range is 77 minutes wide against 16.5, its likely is about double what the work took, and fast plans never leave the default however much history they record | Rejected |
| Widen the percentile pair along with B | Strongest case: B holds 61% where the pair's name suggests 80%. Pooled over all 110 forecasts a wider pair buys coverage only with width (61% at 29 minutes, 69% at 36.5, 78% at 49, against the default's 84% at 58), and with eight or more earlier samples the lowest-to-highest range is as wide as the default. `plans check` already prints each plan's measured coverage | Rejected |
| B: floor the likely | Coverage on the affected forecasts drops from 83% to 61%, and 4 of 18 ran over the high. The floored likely is not a measured rate, so it is labelled | Accepted by the maintainer on 2026-09-20 |

## Consequences

- A fast plan's advised range is about a fifth as wide as the default, and its likely is never under one minute per unit. Actual totals ran 1.32 times the summed floored likely in the replay, so totals in fast plans still tend to run over.
- The sentence that forbade clamping any rate was amended to permit this one floor and forbid every other adjustment. At Git revision 64389d44, test/unit/plans-check-floor.test.ts (suite "plans check: likely floor for fast plans") and test/unit/plans-forecast-model.test.ts (case "floors only the likely when history runs under one minute per unit") pinned both paths, including a high rate under 1.00 that must still retain issued values. Both files were removed with contextual forecasting.
- The `rule coverage:` replay is unchanged, because the floor moves neither the low nor the high.

## Reversibility

Two-way. Removing the call to the floor rule in both advice paths restores the old behaviour, and no saved forecast depends on it. Revisit if users of fast plans report ranges that miss too often, starting from each plan's `rule coverage:` line.

**Retirement note:** Both advice paths and their likely-rate floor were removed. The historical rule is available with `git show 64389d44:src/cli/plans-effort.ts` under `floorUnallocatableLikely`. The checker still reports rule coverage.
