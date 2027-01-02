# ADR-075: Give Gruff the lines changed by the current Claude edit

**Status:** Accepted
**Date:** 2026-12-06
**Updated:** 2027-01-02 - the hook sends the lines with its first call, before it knows what the analyzer supports. It trusts the result only when the reply names the analyzer and reports `changed-ranges` mode, or when the analyzer advertises support.

## Context

A Git diff can include several edits to the same file. In one Claude session sample, 212 of 408 delivered finding lines repeated an earlier finding. In a PHP edit, Gruff attributed three findings at a method declaration to a change five lines inside that method. The hook's line filter discarded them. Claude Code 2.1.337 supplied the changed lines on the hook's stdin for a single replacement, a replace-all edit and an overwrite.

## Decision

For a single Claude Edit or Write, pass the new-side ranges to a contract analyzer whose reply or advertisement confirms support. The analyzer decides which findings belong to the edit, including findings at a declaration outside those lines. A structured patch identifies added or replaced lines, including disjoint replacements. A new file covers every line. Without a patch, an ordinary Edit can identify its range from a unique occurrence of the replacement text.

When attribution is ambiguous, use the edited file's Git scope under ADR-066. Existing patch and explicit range inputs retain precedence and the existing hook-side filter. The same filter applies to Git-derived ranges. Its whole-file contract call preserves existing feedback for other providers.

## Consequences

Later Claude edits can produce different findings even when earlier edits are still in the working tree. A diagnostic from a ranged analyzer remains visible, including the additional ranged-mode warning measured with gruff-rs 0.6.0. The regression tests exercise two consecutive edits and the tracked-Git fallback. See `test/integration/gruff-code-quality-edit-attribution.test.ts` (search: `returns only the second edited function`) and `src/hooks/gruff/ranges.mts` (search: `claudeRanges`).
