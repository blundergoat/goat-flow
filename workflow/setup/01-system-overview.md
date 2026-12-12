# Step 01 - System Overview

Read this first. This is what you're installing and why.

## Before you begin

1. Read your agent config file (`workflow/setup/agents/claude.md`, `workflow/setup/agents/codex.md`, etc.) for paths and agent-specific setup.
2. This setup configures one agent. Only modify instruction files, hooks, and settings belonging to the agent specified in the agent config file. Step 03 also checks other agents' skill directories for stale goat-flow skill names, but only reports them; it never deletes or edits another agent's files.

## State check

If `.goat-flow/config.yaml` exists and its version matches the current goat-flow release, AND `goat-flow audit . --agent {agent}` passes, AND `goat-flow audit . --agent {agent} --harness` passes, AND `goat-flow audit . --agent {agent} --check-content` passes, verify cold-path truth before stopping: spot-check that architecture doc claims match code reality (dashboard views, check counts, component paths). If structural audit + harness + content lint + cold-path spot-check all pass, **STOP**. If the version matches but any audit fails or skills/instruction file/preamble are missing, continue with setup to repair the incomplete install.

A current config does not prove required credential denies are present. If `deny-covers-secrets` fails, run `goat-flow setup . --agent {agent}`: it names missing required Claude home Read rules and includes reviewed settings reconciliation without requiring an upgrade. Show the proposed settings diff and obtain approval before adding missing denies; preserve allow/ask and unrelated settings.

For a project older than 1.16.0, including a pre-1.0 skill layout without a config, first run `npx @blundergoat/goat-flow@1.18.0 install . --agent {agent}` before moving to the current release.

If the user requests a project-wide upgrade, preview `goat-flow upgrade . --format json` with the selected package. This covers all enrolled agents. Summarize the changes, name local edits and files without a verified baseline that will be replaced, and explain protection changes. Follow the preview's next steps. Stop on blockers, refusal or silence. Only an explicit yes authorizes that exact review.

For setup or repair of one agent, keep the scope to that agent. On a version mismatch, refresh its files and continue through the numbered setup flow:
- **Preview the install** with `goat-flow install . --dry-run --agent {agent}`. Review conflicts with the owner. Use the same package and agent for the approved install, omitting `--dry-run`.
  Install refreshes `.goat-flow/.gitignore` only when the preview allows it. A `local-preserved` row keeps the project's edits. For `missing`, `both-changed` or `unmanaged`, check why the path changed and ask the owner before restoring or replacing it.
- Check `goat-flow-gitignore` in `goat-flow audit . --agent {agent}`. Follow Step 03 for missing or out-of-order exceptions. Review any newly visible files before staging them.
- **Reconcile the agent's permission rules by hand** - install prints narrow deny migrations. Claude may pair an existing credential-store deny with its missing home/project partner or expand a broad environment deny; Codex refreshes legacy or incomplete active profiles while preserving project-added denies. Other absent Claude rules require review. Compare the installed settings file (`.claude/settings.json`, or the active profile in `.codex/config.toml`) with its shipped template under `workflow/hooks/agent-config/`. Review missing denies, show the diff and obtain approval before adding them; ask before restoring a deliberate removal. Preserve allow/ask and unrelated rules, and edit in place rather than replacing the file. Retiring a broad `credentials*` deny only gives reviewed advice for `Read(**/credentials.json)` and `Edit(**/credentials.json)`; install does not add that missing pair. Agents whose hook config is fully managed have nothing to reconcile.
- Then continue with `workflow/setup/02-instruction-file.md` and the remaining numbered setup steps.
- If you encounter legacy flat learning-loop docs, old skill names, or legacy task-state files, promote durable content into `.goat-flow/learning-loop/lessons/`, `.goat-flow/learning-loop/footguns/`, or `.goat-flow/learning-loop/decisions/` before removing them. Session logs are local continuity only.

## File ownership during install and setup

`workflow/manifest.json` gives every exact-copy template file one update policy. Run `goat-flow manifest` for class totals or `goat-flow manifest --format json` for the exact path records.

- **system-owned:** the installer refreshes eligible files from the declared source. After approval, use `--force-path <path>` for one managed conflict or `--force-managed` (alias `--force`) for all eligible managed conflicts.
- **user-owned:** preserve existing content. Replacing a file requires a package template and explicit approval for `--force-user-owned --force-path <path>`. These flags cannot replace `.goat-flow/config.yaml`.
- **generated:** the declared command regenerates the file from current project evidence.
- **deprecated:** audit reports the retired path and its supported cleanup command before removal.
- **external:** goat-flow may verify the path but never writes it.

Not every destination has a template. User-owned files the installer seeds or migrates in place, and generated files the CLI rewrites from project state, carry no manifest record; `goat-flow install . --dry-run` previews that second half of the write set. If a destination appears in neither source, stop instead of guessing. Never treat a directory as one ownership unit: `.goat-flow/` intentionally mixes canonical templates, user knowledge, generated indexes, and gitignored local state.

## What goat-flow is

A framework that gives AI coding agents structured planning (with multi-perspective critique via `/goat-critique`), durable project knowledge, local continuity notes, and mechanical safety guardrails. Three layers:

1. **Instruction file** (CLAUDE.md / AGENTS.md / `.github/copilot-instructions.md`) - The execution loop, autonomy tiers, definition of done, and router table. Loaded every turn.
2. **Skills** (7 functional + 1 dispatcher) - Plan (milestone task files), critique (`/goat-critique` multi-perspective analysis), QA, review, secure, debug, and bounded clarity remediation through `/goat-clarity`. Feature briefs are handled by the dispatcher's Planning Route. Loaded on demand via slash commands. Install verbatim from templates - do NOT adapt, compress, or rewrite skill content.
3. **.goat-flow/ learning loop** - Footguns (architectural traps with file evidence), lessons (behavioural mistakes), decisions (ADRs), patterns (successful approaches), generated per-bucket `INDEX.md` files for fast retrieval, and optional local instruction files. Durable project knowledge lives in committed files; session logs and task files stay local to the checkout. Re-run `goat-flow index` after adding, editing, renaming, or resolving entries; `goat-flow stats --check` fails while the index is stale. See `docs/cli.md` for the lifecycle reference.

Every project gets the full system. The components are lightweight infrastructure, not ceremony proportional to codebase size.

## Setup session log

Create `.goat-flow/logs/sessions/` if it doesn't exist, then use one shared local file for the whole setup: `.goat-flow/logs/sessions/YYYY-MM-DD-setup.md`

- If resuming after compaction, read the latest setup session log first and continue from the next incomplete step.
- After each numbered step, append one progress marker line (for example: `Step 03 complete: 8 skills installed`).
- Step 06 finalises the same local continuity file with the audit result, file manifest, time spent, and tokens if available.

## Setup write set

Setup creates/edits files in `.goat-flow/`, the agent's instruction file (CLAUDE.md / AGENTS.md / `.github/copilot-instructions.md`), and the agent's own directories (see agent config file for "Owns" list - skills, hooks, settings). Everything else in the project is hands-off - do not modify source code, tests, CI, or other agents' files.

This write set is conditional: it depends on the selected agent and on what is already installed. It does not decide whether a managed file is replaced or preserved. Update policy has two sources: `workflow/manifest.json` for exact-copy templates, and the `goat-flow install . --dry-run` preview for the user-owned and generated destinations that have no template. Read both before writing any managed path.

NEXT: proceed to `02-instruction-file.md`
