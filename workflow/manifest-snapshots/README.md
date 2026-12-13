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

## Finding release counts

Open the matching version's JSON file and read `snapshot_facts`. It records
the skill counts, audit check counts by scope and in total, dashboard views
and presets for that release. The changelog and release-note checks use
these values even when the live manifest has changed.

## Adding a snapshot at release time

1. After the version bump, copy `workflow/manifest.json` to a new
   `vX.Y.Z.json` in this directory.
2. Run `node --import tsx src/cli/cli.ts manifest --format json` from the
   checkout. Map the nested counts under `facts` to the flat fields in
   `snapshot_facts` and add a `_snapshot_note` following the previous
   release's layout.
3. Run `node --import tsx --test test/unit/manifest.test.ts` to check
   snapshot coverage and include the new JSON file in the release commit.

M06b kill criterion (from the milestone): "If snapshots become burdensome,
drop and accept that CHANGELOG lint only compares claims within the current
version." A decision record in `.goat-flow/learning-loop/decisions/` captures that
kill-switch when pulled.
