# ADR-025: Agents never commit or push

**Status:** Accepted
**Date:** 2026-04-26
**Updated:** 2027-01-02 - cited the Node guard and described which agents also have a settings rule. 2026-09-25 - corrected GitHub CLI write-policy ownership. Absorbed (removed): ADR-040-agents-never-commit.

## Context

The prior monolithic deny hook blocked only pushes to protected branches (main, master, production, deploy) and force pushes; feature-branch pushes were allowed on the assumption that agents push as part of a PR workflow. Settings deny patterns disagreed: one runtime's settings blocked all pushes while `.claude/settings.json` blocked only force pushes, and the workflow template (`workflow/hooks/agent-config/claude.json`) carried the blanket pattern the installed copy had drifted from.

Commit authority had the same shape of contradiction. The installed Bash hook at that time, ~~`.goat-flow/hooks/deny-dangerous/patterns-writes.sh` (search: `git commit is not allowed`)~~ (retired at commit `2cc5b6d2`), and Claude settings (`.claude/settings.json`, search: `Bash(*git commit*)`) categorically blocked commits, but the instruction files said "Commit unless asked", implying a direct request could authorize what enforcement had no path to allow. The project owner resolved it on 2026-07-12: agents never commit and never push; the user does both after reviewing the working tree.

## Decision

Coding agents never run `git commit` or `git push`; the Git guard hook blocks both for every supported agent, and the user performs them manually.

Claude settings add a second block. Codex, Copilot and Antigravity have no settings rule for these commands and rely on the hook; `docs/guardrails.md` (search: `## Agent Mapping`) lists each agent's coverage.

- A direct user request to commit does not create an exception. The agent leaves the tree uncommitted and hands the step back.
- Agents may inspect status and diffs, prepare working-tree changes within their approved scope, and draft a conventional commit message. That does not make staging or other local Git operations permissible where a separate instruction or hook prohibits them.
- Commit-message guidance (ADR-051) defines message format only and grants no execution authority.
- Instruction prose and categorical enforcement must agree. When they disagree, nobody can tell which is stale.

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| Allow pushes to feature branches only | Needs token classification the hook kept getting wrong, and installed settings had already drifted from the template | Rejected |
| Allow commits after a direct request | Prose and enforcement disagree; the agent mutates repository history when the owner expects a review handoff | Rejected |
| Block mechanically but leave permission wording ambiguous | Users and agents cannot tell whether the hook or the instruction is stale | Rejected |
| Block both categorically; the user commits and pushes | One manual step, with history and remote state under direct human control and prose aligned with enforcement | Accepted |

## Consequences

- The guard classifies any push as publication, whatever the branch (`src/hooks/deny-dangerous/patterns-writes.mts`, search: `export function isGitPublicationTarget`). The old protected-branch and force-push checks are gone. The policy corpus covers bare pushes and pushes sent through `xargs`, `sudo` and Git aliases.
- Claude's settings deny list uses the blanket `Bash(*git push*)` pattern. The settings glob matches anywhere in the command text, so a read-only command that merely quotes the literal is also denied; that bluntness is accepted (ADR-065).
- `AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`, and the setup reference state the unconditional prohibition; Never lists say "Push", not "Push to main. Force push." Autonomy Tiers is a provider-delta section under ADR-020, so no parity check or contract test pins this wording; a return of conditional commit language is caught by review, not by a gate.
- Native Git commit, publication, destructive-operation, and GitHub CLI write policy runs through the separately registered `deny-git-mutations.mjs`. Both hooks share the `policy-*.mjs` parser and the classifiers in `deny-dangerous/`, all generated from `src/hooks/` (`src/hooks/deny-dangerous/git-command.mts`, search: `export async function checkGitSegment`). The independent toggle is an enforcement choice, never authority for an agent to commit or push.
- The categorical hook behaviour must not gain an agent approval bypass.

## Reversibility

Only through a new ADR that defines a reliable per-command approval mechanism and updates instruction, enforcement, and regression-test surfaces together. Reverting instruction wording alone recreates the original prose-versus-enforcement contradiction.
