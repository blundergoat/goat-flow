# Manifest snapshots

Each release has a snapshot of `workflow/manifest.json`. Changelog checks
use it to verify counts against the version that shipped.

## Contract

- **Live source of truth:** `workflow/manifest.json` (edited freely across
  milestones).
- **Frozen snapshot:** `workflow/manifest-snapshots/vX.Y.Z.json` (never edited
  after release).
- Prepare the snapshot after bumping the version. The test suite expects it
  as soon as the changelog has a heading for that release.

## Why snapshots exist

CHANGELOG entries are frozen at release. The `## v1.1.0` section of
`CHANGELOG.md` describes v1.1.0 as it shipped - "7 canonical skills",
"12 setup + 4 agent build checks", "16 harness checks". When v1.2.3 changes
a count, the v1.1.0 CHANGELOG section must still read the v1.1.0 numbers.
Comparing CHANGELOG v1.1.0 claims against the live manifest would flag valid
historical entries as drift; comparing against the matching snapshot catches
only real edits to frozen text.

## Current snapshots

| Version | File | Captures |
|---------|------|----------|
| v1.1.0 | `v1.1.0.json` | 7 skills, 12 setup + 4 agent + 16 harness = 32 checks, 7 dashboard views, 20 presets |
| v1.2.0 | `v1.2.0.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 22 presets |
| v1.2.1 | `v1.2.1.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 22 presets |
| v1.2.2 | `v1.2.2.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 22 presets |
| v1.2.3 | `v1.2.3.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 23 presets |
| v1.2.4 | `v1.2.4.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 28 presets |
| v1.2.5 | `v1.2.5.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 28 presets |
| v1.3.0 | `v1.3.0.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 29 presets |
| v1.3.1 | `v1.3.1.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 29 presets |
| v1.3.2 | `v1.3.2.json` | 7 skills, 13 setup + 4 agent + 16 harness = 33 checks, 8 dashboard views, 29 presets |
| v1.4.0 | `v1.4.0.json` | 7 skills, 13 setup + 4 agent + 17 harness = 34 checks, 8 dashboard views, 26 presets |
| v1.4.1 | `v1.4.1.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 8 dashboard views, 26 presets |
| v1.4.2 | `v1.4.2.json` | 7 skills, 14 setup + 4 agent + 17 harness = 35 checks, 8 dashboard views, 26 presets |
| v1.4.3 | `v1.4.3.json` | 7 skills, 14 setup + 4 agent + 17 harness = 35 checks, 8 dashboard views, 26 presets |
| v1.5.0 | `v1.5.0.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 8 dashboard views, 26 presets |
| v1.5.1 | `v1.5.1.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 8 dashboard views, 26 presets |
| v1.6.0 | `v1.6.0.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 9 dashboard views, 26 presets |
| v1.6.1 | `v1.6.1.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 9 dashboard views, 26 presets |
| v1.6.2 | `v1.6.2.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 9 dashboard views, 26 presets |
| v1.6.3 | `v1.6.3.json` | 7 skills, 14 setup + 4 agent + 16 harness = 34 checks, 9 dashboard views, 26 presets |
| v1.6.4 | `v1.6.4.json` | 7 skills, 15 setup + 4 agent + 16 harness = 35 checks, 9 dashboard views, 26 presets |
| v1.7.0 | `v1.7.0.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 11 dashboard views, 26 presets |
| v1.7.1 | `v1.7.1.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 11 dashboard views, 26 presets |
| v1.8.0 | `v1.8.0.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 12 dashboard views, 26 presets |
| v1.9.0 | `v1.9.0.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 12 dashboard views, 26 presets |
| v1.9.1 | `v1.9.1.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 12 dashboard views, 26 presets |
| v1.10.0 | `v1.10.0.json` | 7 skills, 15 setup + 4 agent + 17 harness = 36 checks, 12 dashboard views, 26 presets |
| v1.10.1 | `v1.10.1.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 12 dashboard views, 26 presets |
| v1.11.0 | `v1.11.0.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 12 dashboard views, 26 presets |
| v1.12.0 | `v1.12.0.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 12 dashboard views, 26 presets |
| v1.12.1 | `v1.12.1.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 12 dashboard views, 26 presets |
| v1.13.0 | `v1.13.0.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 11 dashboard views, 26 presets |
| v1.13.1 | `v1.13.1.json` | 7 skills, 16 setup + 4 agent + 17 harness = 37 checks, 11 dashboard views, 26 presets |
| v1.14.0 | `v1.14.0.json` | 7 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.15.0 | `v1.15.0.json` | 7 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.15.1 | `v1.15.1.json` | 7 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.16.0 | `v1.16.0.json` | 8 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.17.0 | `v1.17.0.json` | 8 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.18.0 | `v1.18.0.json` | 8 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.19.0 | `v1.19.0.json` | 8 skills, 16 setup + 4 agent + 18 harness = 38 checks, 11 dashboard views, 26 presets |
| v1.20.0 | `v1.20.0.json` | 8 skills, 16 setup + 4 agent + 20 harness = 40 checks, 11 dashboard views, 26 presets |

## Adding a snapshot at release time

1. Copy `workflow/manifest.json` to a new `vX.Y.Z.json` in this directory.
2. Run `node --import tsx src/cli/cli.ts manifest --format json` from the
   checkout. Use its `facts` values for `snapshot_facts` and add a
   `_snapshot_note`, following the previous release's layout.
3. Add the counts to the table above and include the snapshot in the release commit.

M06b kill criterion (from the milestone): "If snapshots become burdensome,
drop and accept that CHANGELOG lint only compares claims within the current
version." A decision record in `.goat-flow/learning-loop/decisions/` captures that
kill-switch when pulled.
