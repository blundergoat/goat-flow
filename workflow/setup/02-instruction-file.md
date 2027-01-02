# Step 02 - Instruction File

Create or update the agent's instruction file (CLAUDE.md / AGENTS.md / `.github/copilot-instructions.md`).

Consumer projects use a stable project heading. When maintaining goat-flow itself, retain its versioned instruction headers; framework parity and release checks consume them.

## First: detect the stack

1. Detect the project's languages, build/test/lint/format commands by reading package.json, Cargo.toml, go.mod, composer.json, pyproject.toml, Gemfile, *.csproj, or equivalent. List what you find.
2. Check for other agent instruction files. If multiple exist, this is a multi-agent project - only modify the one specified in your agent config file.
3. Check for existing `.goat-flow/` content - note what already exists so later steps merge, not replace.

## Then: check if the instruction file exists

### Path A - No instruction file exists (create new)

Create the instruction file at the path specified in your agent config file. Include all required sections listed below. Adapt all examples and boundaries for THIS project using the stack you just detected.

Target: under 125 lines. Hard limit: 150. Keep it concise - the instruction file is loaded every turn.

### Path B - Instruction file already exists (update)

Read it completely before changing anything. Then:

1. **Do not change the existing content** unless it's obviously an existing goat-flow instruction file from a previous setup. The user wrote this file - respect it.
   - **NEVER delete existing instruction files** (`.github/instructions/`, `docs/`) to satisfy the auditor or avoid "duplicate surfaces." Add the existing surface to the goat-flow router table instead of deleting it. Existing instruction files are likely higher quality than anything setup can generate.
2. **Add a goat-flow section at the top** with any missing required sections from the list below. The existing content stays below it unchanged. Top-of-file survives context compaction.
3. If the existing file mixes project/domain knowledge into the hot path, move that material to `.goat-flow/architecture.md` and/or `.goat-flow/glossary.md`. Keep behavioral rules in the instruction file.
4. If it IS an existing goat-flow instruction file (has execution loop, autonomy tiers, router table already), update it in place - fix stale paths, preserve the project heading, add missing sections.
   - Compare READ with the [canonical audit snippets](#canonical-audit-snippets) below. An upgrade can leave new rules missing even when every heading is present.
   - Check for a blanket ban on lockfile changes. If it blocks the project's dependency update workflow, propose the Autonomy Tiers wording from `workflow/setup/reference/execution-loop.md` through the project's instruction-file review gate. Preserve stricter project policies unless the maintainer approves a change.
5. **If the existing Execution Loop uses legacy steps**, rewrite it. Specifically: if the section lists `CLASSIFY` or trailing `LOG` (the v1.0 `READ → CLASSIFY → SCOPE → ACT → VERIFY → LOG` pattern), replace the whole Execution Loop block with the current four-step version from `workflow/setup/reference/execution-loop.md` (`READ → SCOPE → ACT → VERIFY`). This is the canonical v1.2 loop every goat-* skill assumes. Applies to ALL instruction files - CLAUDE.md, AGENTS.md, and `.github/copilot-instructions.md` - no agent keeps the legacy loop. After rewriting, grep the rest of the file for residual `CLASSIFY` / `LOG` references in Router Table, DoD, or prose and remove them.
6. **If the existing file references legacy task-state files**, remove those references. goat-flow uses `.goat-flow/logs/sessions/` for session state - not legacy task-state files.
7. **After adding goat-flow sections, check total length.** If over 125 lines, compress: move domain knowledge to `.goat-flow/architecture.md` and/or `.goat-flow/glossary.md`, remove redundant sections, tighten prose. "Compress" means relocate verbose material, not delete it - the user's content is preserved in `.goat-flow/` files, just not in the hot-path instruction file.
8. Do NOT create "original-*" backup files. Git history preserves the original.

If a consumer heading includes an old goat-flow release suffix, propose removing only that suffix through the target's instruction-file review gate. Preserve the project heading, any project-specific product version and unrelated heading content.

## Required sections (both paths)

The instruction file MUST include these sections. Use `workflow/setup/reference/execution-loop.md` as the template:

- (a) Project identity - Start with 1-2 lines describing what the project is: name, domain, core technology, and the primary invariant or constraint. Example: `BlunderGoat - chess PGN analyzer producing XLSX reports. Core invariant: all engine evaluations use actor-POV.` Use a stable project heading and preserve any project-specific product version.
- (b) Truth Order
  - Make the approval limit explicit. The user can approve Ask First work. Even with approval, agents must never commit, push, expose secrets or bypass enforced safety controls. Architecture and accepted decisions govern system design.
- (c) Autonomy Tiers: Always / Ask First / Never
- (d) Hard Rules
- (e) Commit Messages when the target contains `.git`; omit the section for a non-Git target
- (f) Key Resources
- (g) Essential Commands
- (h) Execution Loop: READ → SCOPE → ACT → VERIFY with `### READ`, `### SCOPE`, `### ACT`, and `### VERIFY` subsections
- (i) Definition of Done
- (j) Artifact Routing: map "add a footgun/lesson/decision/pattern" to the correct `.goat-flow/` directory
- (k) Router Table as the final section
- (l) Quality Bar: every line must fit one of: behavioral rule, scope boundary, command, verification gate, router pointer, composition rule. Domain knowledge belongs in cold-path files. For strict constraints, state whether prose-only or mechanically enforced.

Also include path-agnostic workspace boundary guidance. It may be a short `Workspace Boundary` section or one sentence in Project identity / Key Resources, but it must distinguish the controlling goat-flow workspace from the selected target project without hardcoding machine-specific absolute paths.

Adapt all examples, Ask First boundaries, and essential commands for THIS project's real codebase. Use real file paths, real commands, real boundaries. Preserve the composition rule: when a goat-* skill is active, its Step 0 replaces READ and selects the skill's mode/depth; SCOPE still applies before writes, and the instruction file resumes at ACT.

## Canonical audit snippets

The setup audit requires these phrases. Copy the first sentence of the web UI rule exactly, including punctuation. Paste or adapt the rest with the required words intact.

READ step:

> Before declaring any tool or capability unavailable, read the matching playbook in `.goat-flow/skill-docs/playbooks/` and run its "Availability Check" verbatim. Tools at `~/.local/bin/` count.
>
> Before planning, designing, building, changing, reviewing or testing a web UI, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md`. Include labels, controls, layouts and flows. Skip capture-only requests.
>
> Before creating, changing, reviewing, consolidating, moving, or pruning tests, read `.goat-flow/skill-docs/playbooks/test-selection.md`.

Router Table row:

| Resource | Path |
|----------|------|
| Tool playbooks (README index; tools e.g. browser-use, page-capture; disciplines e.g. changelog, release notes, prose style) | `.goat-flow/skill-docs/playbooks/` - read when a tool or discipline is named or its surface touched, and BEFORE declaring a tool unavailable |

## Optional: project infrastructure

Add a brief section documenting deployment platform, branch conventions, and required runtime versions - only if this information isn't already captured elsewhere in the project.

Commit guidance applies only when the target contains `.git`. Without `.git`, do not create either commit guide and omit the instruction file's `## Commit Messages` bridge; audit treats the check as not applicable. For a Git target, use `docs/coding-standards/git-commit-message.md` as the preferred path and preserve an existing preferred guide. If only `docs/coding-standards/git-commit.md` exists, first verify the preferred destination is absent and scan every installed agent instruction file for former-path references. Rename only when references are absent or confined to the selected agent's `## Commit Messages` section, which setup rewrites before removing the former guide. If another instruction file or another section references the former path, preserve it and report `skipped-references`. If neither guide exists, copy `workflow/setup/reference/git-commit-message.md` without adapting it from project history. If both guides exist, preserve both and reference the preferred guide; never overwrite either file. The installer follows the same branches.

## Housekeeping

After writing/updating the instruction file:

- Add `node_modules/` and agent-local settings to `.gitignore` if not already there (e.g., `.claude/settings.local.json`)
- If the project uses a code formatter (prettier, biome, etc.), add `.goat-flow/**/*.md` to its ignore configuration and verify Markdown YAML frontmatter keeps its `---` delimiters
- Keep the goat-flow section concise. Fold compression and RFC 2119 cleanup into this step instead of creating a separate polish pass.

---

**Verification gate:**
- [ ] Instruction file exists at the correct path
- [ ] All applicable components (a) through (l) are present
- [ ] Router Table is the final section
- [ ] Examples and boundaries reference real project files
- [ ] Workspace boundary guidance distinguishes controlling goat-flow workspace from selected target project without hardcoded absolute paths
- [ ] READ step keeps the canonical skill-docs/playbooks phrases: "Before declaring any tool or capability unavailable", `.goat-flow/skill-docs/playbooks/`, and "Availability Check"
- [ ] READ step routes web UI decisions through `ui-ux-design.md` and leaves capture-only work to the browser guides
- [ ] READ step routes creating, changing, reviewing, consolidating, moving, or pruning tests through `test-selection.md`
- [ ] Router table includes the canonical `.goat-flow/skill-docs/playbooks/` tool playbooks row
- [ ] Commit guidance matches target applicability: without `.git`, neither guide nor a `## Commit Messages` bridge is required; with `.git`, the preferred guide and bridge exist unless `skipped-references` preserved the former guide and its still-valid references, a safe former-only guide was renamed only after the peer-reference preflight passed, and pre-existing dual guides were preserved
- [ ] Scan the finished instruction file for `git stash`, `git commit`, `git push`, `commit or stash` and `first read`; reconcile actionable directives with the Never tier and READ rule, preserving prohibitions and useful existing content.
- [ ] Timing, tick and commit rules each have one owner; VERIFY points to Definition of Done gate (7) instead of restating the tick rule.
- [ ] Workflow MUST rules name their command or checker where one exists and distinguish prose obligations from mechanical enforcement; timing reminders must not be described as hook-enforced.
- [ ] Every line fits the Quality Bar: behavioral rule, scope boundary, command, verification gate, router pointer, or composition rule. Domain knowledge and project history are routed to cold-path files, not inlined.
- [ ] If Path B: no useful existing content was lost
- [ ] For projects with a lockfile, the dependency rules distinguish authorized package-manager updates from manual edits and unrelated regeneration, or identify a stricter project policy.
- [ ] If Path B: Execution Loop is the four-step v1.2 version; `rg 'CLASSIFY|→\s*LOG|->\s*LOG' <instruction-file>` returns zero hits
- [ ] `.gitignore` includes `node_modules/` and agent-local files

**Progress marker:** Append one line to the shared setup session log:
- `Step 02 complete: instruction file created/updated`

NEXT: proceed to `03-install-skills.md`
