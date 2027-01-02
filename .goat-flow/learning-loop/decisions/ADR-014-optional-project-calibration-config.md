# ADR-014: Treat `toolchain` and `ask_first` as optional project calibration

**Date:** 2026-04-15
**Status:** Accepted
**Updated:** 2027-01-02 - the reader now ignores `ask_first` and old path overrides, and a fresh config carries fewer fields. 2026-10-11 - the retired Implemented status became Accepted; this record owns the `agents` field semantics that ADR-033 defers to.

## Context

`toolchain` and `ask_first` lived in `.goat-flow/config.yaml`, the parser, setup docs, prompts, and harness checks. They forced setup agents to guess project commands and high-risk boundaries during base install, which made 1.1.0 heavier and let machine-readable config drift from the human-reviewed instruction files. `userRole` had a narrower version of the same defect: contract tests asserted a per-user preference in committed project config.

## Decision

`toolchain` and `userRole` are optional calibration that the config reader accepts and that setup and audit never require. `ask_first` is retired, and the reader ignores a saved value.

1. The shipped scaffold and base setup flow omit `toolchain` and `ask_first`. The reader still accepts `toolchain`, so existing projects keep working. It accepted `ask_first` too when this was decided; an old value now only produces an unknown-key warning (`src/cli/config/reader-validators.ts`, search: `function validateUnknownTopLevelKeys`). Ask First boundaries live in the instruction files.
2. Harness and quality surfaces treat the fields as optional input, not as missing setup. `audit --harness` must not penalise their absence.
3. `userRole` defaults to `developer` when absent; committed config does not store personal preferences.
4. `agents:` is a legacy field: the reader ignores it and the installer removes it. Agent detection comes from the filesystem and the ADR-020 roster.
5. Learning-loop, plan and log paths are not configurable. The reader always uses the canonical `.goat-flow/` paths (`src/cli/config/reader.ts`, search: `old path overrides are ignored`).

## Consequences

- A fresh config carries `version`, `skills`, and `hooks`. The reader also accepts optional fields such as `line-limits`, `telemetry`, `learning-loop`, `terminal`, `harness`, and `quality`. A project may add `toolchain` for explicit verification gates, as this repository does.
- The config scaffold and setup docs do not ask agents to invent commands and boundary lists for the config file. The Bash installer, removed at commit `2cc5b6d2`, stopped asking when this decision shipped.
- Contract tests distinguish "the reader supports this field" from "the committed config contains this field".
- Personal preferences stay out of committed config unless a later ADR promotes them to shared project truth.
