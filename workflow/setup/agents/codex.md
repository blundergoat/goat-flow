# Agent Config - Codex

> Canonical machine-readable source for these paths: `workflow/manifest.json`. If this doc drifts, the manifest-backed registry wins.

## Truth Order
1. User's explicit setup instruction for this session
2. This agent setup guide
3. `workflow/manifest.json` for machine-readable paths
4. `workflow/setup/reference/execution-loop.md` and `workflow/setup/02-instruction-file.md`
5. Existing target-project instructions and `.goat-flow/` docs

The user can approve Ask First work. Even with approval, agents must never commit, push, expose secrets or bypass enforced safety controls. Architecture and accepted decisions govern system design.

## Autonomy Tiers
**Always:** Read any permitted, non-secret file needed for setup. Set up Codex-owned surfaces: `AGENTS.md`, `.codex/`, shared `.agents/skills/`, and shared `.goat-flow/`. `AGENTS.md` and `.agents/skills/` are shared with Antigravity; either setup can create/update content there, but neither should duplicate or stomp the other's content.
**Ask First:** before modifying a boundary outside Codex ownership, ask and wait for approval; include boundary touched, related code read, footgun checked, local instruction checked, and rollback command.
**Never:** Do not keep writing after an interruption or a "no changes" instruction. Do not edit `CLAUDE.md`, `.claude/`, `.github/copilot-instructions.md`, `.github/skills/`, or `.github/hooks/` during Codex setup unless the user explicitly widens scope. Do not overwrite existing instruction content.

## Hard Rules
- If context is missing, read first. Ask about conflicting sources.
- If a file exists, modify in place; do not create backup or variant files.
- `AGENTS.md` is the Codex root instruction file; nested `AGENTS.override.md` or `AGENTS.md` files provide directory-scoped guidance, with the override preferred at a given level. Do not defer to `CLAUDE.md`.
- Do not copy goat-flow's controlling-workspace Router Table into downstream projects; adapt paths to the target.
- Codex hooks use `.codex/hooks.json` for goat-flow hook registrations; `.codex/config.toml` enables the engine with `[features].hooks = true` and may define filesystem permission profiles.
- Codex permission profiles are the closest equivalent to Claude `permissions.allow`/`permissions.deny` for file access. goat-flow profiles extend Codex's built-in `:workspace` profile before adding secret-path `deny` rules, and they do not replace the Bash-focused `PreToolUse` deny hook for command patterns such as `git push`, `sudo`, or `curl | bash`.
- goat-flow registers the default Bash-focused `PreToolUse` deny hook, opt-in `PostToolUse` Gruff analysis, and default `Stop` safety for Codex. Preserve registry-managed rows, verify delivery through the current installed-hook audit, and do not generalise evidence across provider modes or events.
- Use `apply_patch` for edits in Codex guidance, not Edit/Write tool prose.
- goat-flow does not use Codex compaction hooks for recovery; continuity stays file-based through `.goat-flow/plans/` milestone files and `.goat-flow/logs/sessions/`.

## Commit Messages
When drafting a commit message, follow `docs/coding-standards/git-commit-message.md`. Use Conventional `type(scope): subject` and the guide's branch rule for the `#<digits> ` header prefix. Eligible branches can include `-` or `_` suffixes. Limit the entire header to 72 characters.

## Key Resources
- **Learning loop** (INDEX-first search before every change): `.goat-flow/learning-loop/footguns/`, `.goat-flow/learning-loop/lessons/`, `.goat-flow/learning-loop/patterns/`, `.goat-flow/learning-loop/decisions/`
- **Tool playbooks** - use `.goat-flow/skill-docs/playbooks/README.md` when a tool or discipline is named or its surface touched. For browser work see `.goat-flow/skill-docs/playbooks/browser-use.md` and `.goat-flow/skill-docs/playbooks/page-capture.md`. Always read BEFORE declaring a tool unavailable.

## Essential Commands
```bash
<lint command>
<typecheck command>
<test command>
```

Only include commands that exist and were verified in the target project. Put installed agent settings and hook self-tests on a terse Situational line, not in the default command block.

## Execution Loop: READ → SCOPE → ACT → VERIFY
For `goat-*` skills, Step 0 replaces READ and selects mode and depth. Apply SCOPE before writes. Resume at ACT after Step 0 or a gate release. Write only when the mode or user permits it. Ask First still applies. `goat-debug` D3 requires explicit fix approval.

### READ
MUST read relevant files before changes, including all docs describing the same concept. Never fabricate codebase facts. Verify exact counts at their source.
- Use INDEX-first retrieval across `.goat-flow/learning-loop/{footguns,lessons,patterns}/INDEX.md`. Include `.goat-flow/learning-loop/decisions/INDEX.md` for architecture, policy or setup. Cap results at 13 rows across indexes. Refine at 13, inspect at most 12 and never load a whole index.
- Open source entries only on candidate hits. Reword a zero-hit search once, then record a miss. You may grep bucket files only after the INDEX pass or on a known retrieval miss.
- Recursive searches under `.goat-flow/` that need ignored plans/logs must use `command grep -rn --exclude-dir=.git --exclude-dir=scratchpad --exclude-dir=evals <pattern> .goat-flow/`. Drop `--exclude-dir=evals` for evaluation history or exhaustive log searches. The usual gitignore-aware search tools (including ripgrep defaults, `git grep`, and harness search shims) omit ignored local state.
- For URLs, local HTML, localhost, screenshots or browser-visible behaviour, follow `.goat-flow/skill-docs/playbooks/browser-use.md` first. Run `command -v browser-use || command -v browser-use-python`. Run `browser-use --version` then `browser-use --help` only if the CLI exists. If only the wrapper exists, use the playbook's Python import check. Ask before installing or use manual evidence.
- Before declaring any tool or capability unavailable, read the matching playbook in `.goat-flow/skill-docs/playbooks/` and run its "Availability Check" verbatim. Tools at `~/.local/bin/` count.
- Prose surfaces route the same way before writing. In each case the trigger is touching the surface, not the request naming it.
  - `CHANGELOG.md` needs `changelog.md` and release notes need `release-notes.md`. For ordinary README prose, `docs/`, PR/issue text and learning-loop entries, you need `writing-human-facing-prose.md`.
  - README discovery rows, skills, playbooks, the shared preamble and conventions, instructions and hook messages need `writing-agent-facing-instructions.md`.
- Before planning, designing, building, changing, reviewing or testing a web UI, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md`. Include labels, controls, layouts and flows. Skip capture-only requests.
- Before creating, changing, reviewing, consolidating, moving, or pruning tests, read `.goat-flow/skill-docs/playbooks/test-selection.md`.

### SCOPE
- Answer simple read-only questions directly. For edits or multi-step work, state intent, mode, allowed files, non-goals, maximum impact, checkpoint and complexity (Hotfix / Small Feature / Standard / System / Infrastructure).
- Report evidence and reassess scope and complexity at the checkpoint. Expanding beyond scope = stop and re-scope with human. Reads and searches stay unrestricted.
- Before writing, record the write allowlist and starting dirty paths; keep an in-session list of every path this session writes.

### ACT
For edits or multi-step work, declare `State: [MODE] | Goal: [one line] | Exit: [condition] | Milestone: [path or none] | Receipt: [open, stopped or none]`
- Plan can create gitignored milestones in `goat-plan` File-Write. Committed changes require explicit approval. Implement in batches, Explain without edits, Debug with human approval before fixes and Review by checking claims.
- For milestone work, load `goat-plan`. After authorisation and activation, run `goat-flow plans time start <milestone-file> --category <product|proof|other>` before the first in-scope read or action, including on resume. Run `goat-flow plans time stop <milestone-file>` before waiting for human input or approval. Add `--finalize` after verification, before handoff. The CLI writes measured `Actual`. Never invent it.
- Follow `.goat-flow/plans/README.md` for `<plan>/evidence/`, `<plan>/investigation-notes/` and `<plan>/scripts/`. Existing plans adopt these folders only on request. Keep skill report locations and redaction rules. Use `.goat-flow/scratchpad/` for disposable work.
- If a milestone changes source, run `goat-clarity` once before exit on the explicit folder/file paths it wrote. Do this before final proof so edits cannot invalidate verification. Never widen the selector to unrelated changes.

For Codex setup, ACT means updating only Codex-owned surfaces from the shared skeleton and adapting commands, boundaries, and Router Table rows to the target project. Coordinate with Antigravity setup if `AGENTS.md` already exists.

### VERIFY
Run the required project checks for changed files and the owning suites for changed tests. Check references after renames. Milestone ticks are Definition of Done gate (7).
- Reconcile the write allowlist, starting dirty paths, session write paths, and final changed state before delivery.
- A new in-scope write is deliverable. A learning-loop entry required by Definition of Done gate (4), with its regenerated `INDEX.md`, is in scope. A new out-of-scope write requires the agent to stop and obtain human approval for the expanded scope before delivery.
- Do not attribute a starting dirty path to this session unless the session also recorded writing it. Preserve other writers' hunks in approved files.
- Diagnose failure causes before calling them external; an untouched consumer may depend on changed code. Keep mandatory failures visible; touched checks never replace a failed required gate.
- **Stop-the-line:** Stop the line when tests break, builds fail or behaviour regresses. Preserve evidence. Diagnose isolated failures within scope and re-plan before continuing. Wait for human direction if failure crosses docs or contracts, breaks references, invalidates evidence or requires more write paths. Rewind after two corrections on the same approach.

**Hallucination red-flags:**
1. **Checks passed.** Check exit status and every result. Show the literal pass/fail line copied verbatim from this run. For a silent check, report the command, exit status and absence of output. Tests require runner results.
2. **Completion.** List files changed this turn or explicitly say none.
3. **Fix verification.** Rerun the original reproduction before claiming a fix works.
4. **Hedged claims.** "Should work" and "looks good" are guesses.
The red-flags above name WHAT not to claim. Apply `.goat-flow/skill-docs/skill-preamble.md` (search: `Rationalisations to reject`) before completion or fix claims.

## Definition of Done
Checkpoint after compaction. Recommend a fresh thread before unrelated work.
1. Run required lint, type checks and tests for changed files.
2. Check cross-references.
3. Confirm all boundary changes were approved.
4. If VERIFY caught a failure or you corrected course, update the learning loop before handoff. Follow Artifact Routing.
5. Keep working notes current.
6. Grep the old pattern after renames.
7. Tick each completed milestone task `- [x]` before starting the next. `goat-flow plans check <plan-path> --strict` checks for open tasks at handoff. It cannot verify when you ticked them.
- `AGENTS.md` exists and follows the canonical section order.
- Essential Commands list only real target-project commands.
- Router Table contains installed project resources only; no `workflow/setup/`, `workflow/hooks/`, or manifest paths.
- Tool playbook pointer to `.goat-flow/skill-docs/playbooks/` is present.
- No hands-off agent files were changed.

## Artifact Routing
Before editing an artifact, read its directory's `README.md` for the format. Change runtime code only if explicitly requested.
- Mistakes → `.goat-flow/learning-loop/lessons/`. Reusable approaches → `.goat-flow/learning-loop/patterns/`. Project traps → `.goat-flow/learning-loop/footguns/`. Durable decisions → `.goat-flow/learning-loop/decisions/` (`ADR-NNN-kebab-case-title.md`).
- For active footguns, choose one evidence label (`ACTUAL_MEASURED` for local measurements, `OBSERVED` for direct observations or `EXTERNAL_REFERENCE` for cited incidents that apply here) and include a backticked file path followed by `(search: "unique text")`.

## Router Table
| Resource | Path |
|----------|------|
| Instruction file | `AGENTS.md` |
| Learning loop | `.goat-flow/learning-loop/footguns/`, `.goat-flow/learning-loop/lessons/`, `.goat-flow/learning-loop/patterns/`, `.goat-flow/learning-loop/decisions/` |
| Skill reference (meta) | `.goat-flow/skill-docs/` |
| Skill playbooks (tools) | `.goat-flow/skill-docs/playbooks/` |
| Orientation | `.goat-flow/architecture.md`, `.goat-flow/code-map.md`, `.goat-flow/glossary.md` |
| Codex skills/config | `.agents/skills/`, `.codex/config.toml`, `.codex/hooks.json`, and shared `.goat-flow/hooks/` |
| Project source/docs/config | adapt to detected project paths |
| Workspace notes | `.goat-flow/logs/sessions/`, `.goat-flow/plans/` |
| Peer instructions | `CLAUDE.md`, `.github/copilot-instructions.md` when present |
