#!/usr/bin/env bash

# check-path-integrity.sh
#
# Purpose:
#   Checks that every path named by installed skills, instruction files, config and docs points at a real file.
#   scripts/preflight-checks.sh runs it: a dead path sends an agent, or a person reading the docs, to a file that is not there.
#
#   It also fails on two things an existence check alone would miss:
#     - a framework-local `workflow/` path in an installed skill, which resolves in this repository and in no consumer project
#     - a maintainer's home-directory path in a file published to npm
#
# Usage:
#   bash scripts/check-path-integrity.sh [project-root]
#   Default: current directory
#
# Exit:
#   0 = all paths resolve, 1 = dead or invalid references found

set -uo pipefail

root="${1:-.}"
errors=0
skill_dirs=".claude/skills .agents/skills .github/skills"
instruction_files="CLAUDE.md AGENTS.md .github/copilot-instructions.md"
hook_configs=".claude/settings.json .codex/hooks.json .agents/hooks.json .github/hooks/hooks.json"

# Report one problem and keep going, so a single run lists every dead path before the script exits 1.
err() { echo "FAIL: $1" >&2; errors=$((errors + 1)); }

# ── 1. workflow/ paths in installed skills are INVALID ──────────────
# `workflow/` is goat-flow's own source folder and is not installed into a consumer project, so a skill that names it points at nothing there.
#
# In the goat-flow repo those paths resolve, so a naive "does it exist?" check would miss the bug.
# Any workflow/ path in an installed skill file is an error regardless of resolution.
for agent_dir in $skill_dirs; do
    dir="${root}/${agent_dir}"
    # A project that has not installed this agent has no skill folder for it, so there is nothing to check.
    [[ -d "$dir" ]] || continue
    while IFS= read -r -d '' file; do
        # Every line that mentions workflow/ is reported, except a line that starts with `#`.
        while IFS= read -r match; do
            file_path="${match%%:*}"
            err "${file_path}: contains framework-local workflow/ path (should use .goat-flow/ paths): ${match#*:}"
        done < <(grep -nH 'workflow/' "$file" 2>/dev/null | grep -Ev ':[0-9]+:[[:space:]]*#' || true)
    done < <(find "$dir" -type f -name '*.md' -print0 2>/dev/null)
done

# ── 2. .goat-flow/ paths in installed skills must resolve ───────────
# Exception: paths under .goat-flow/plans/, .goat-flow/scratchpad/, and .goat-flow/logs/ are intentionally gitignored as local session state.
#
# Skills reference them as navigation pointers, such as `.goat-flow/plans/.active`, the active-plan marker.
# Treating absence as drift false-positives on every clean checkout and CI run.
for agent_dir in $skill_dirs; do
    dir="${root}/${agent_dir}"
    [[ -d "$dir" ]] || continue
    while IFS= read -r ref_path; do
        # Strip backticks and trailing punctuation
        clean=$(echo "$ref_path" | sed 's/[`'"'"'",;)]*$//' | sed 's/^[`'"'"'"]//')
        # Skip intentionally-gitignored runtime-state paths.
        case "$clean" in
            .goat-flow/plans/*|.goat-flow/scratchpad/*|.goat-flow/logs/*) continue ;;
        esac
        if [[ "$clean" == .goat-flow/* ]] && [[ ! -e "${root}/${clean}" ]]; then
            err "Installed skill references missing path: ${clean}"
        fi
    done < <(
        find "$dir" -type f -name '*.md' -print0 2>/dev/null |
            while IFS= read -r -d '' file; do
                grep -hoE '\.goat-flow/[a-zA-Z0-9_./-]+' "$file" 2>/dev/null || true
            done |
            sort -u
    )
done

# ── 3. Instruction file router table paths must exist ───────────────
# An agent follows the Router Table to find project files, so every backticked path in a table row must exist.
for instruction_file in $instruction_files; do
    instruction_path="${root}/${instruction_file}"
    # A project set up for one agent has only that agent's instruction file; the others are skipped.
    [[ -f "$instruction_path" ]] || continue
    in_router=0
    while IFS= read -r line; do
        # The table starts at the Router Table heading; nothing above it is checked.
        if echo "$line" | grep -qi "Router Table\|## Router"; then
            in_router=1; continue
        fi
        # The next heading ends the table, so backticked paths further down the file are not treated as router entries.
        if [[ "$in_router" -eq 1 ]] && echo "$line" | grep -q "^##"; then
            break
        fi
        if [[ "$in_router" -eq 1 ]]; then
            # Extract backtick-quoted paths from table rows (all paths, not just dot-prefixed)
            # shellcheck disable=SC2016
            ref_paths=$(echo "$line" | grep -oE '[`][^`]+[`]' | tr -d '`' | grep -vE '^\(|^goat' || true)
            for ref_path in $ref_paths; do
                if [[ ! -e "${root}/${ref_path}" ]]; then
                    err "${instruction_file} router table: path does not exist: ${ref_path}"
                fi
            done
        fi
    done < "$instruction_path"
done

# ── 4. config.yaml path fields must exist (if populated) ────────────
# A dead folder here tells an agent to keep its footguns, lessons, decisions, plans or logs somewhere that does not exist.
config="${root}/.goat-flow/config.yaml"
# A project without .goat-flow/config.yaml has nothing to check in sections 4 and 5.
if [[ -f "$config" ]]; then
    for field in footguns lessons decisions plans logs; do
        path_val=$(grep -A1 "^${field}:" "$config" 2>/dev/null | grep 'path:' | sed 's/.*path:\s*//' | tr -d '"'"'" || true)
        if [[ -n "$path_val" ]] && [[ ! -e "${root}/${path_val}" ]]; then
            err "config.yaml ${field}.path does not exist: ${path_val}"
        fi
    done
fi

# ── 5. config.yaml toolchain script paths must exist ────────────────
# Only a command whose script sits under scripts/ is checked; any other toolchain command is left alone.
if [[ -f "$config" ]]; then
    while IFS= read -r cmd; do
        # Extract the command/script path (first token after bash/sh/node)
        script=$(echo "$cmd" | sed 's/^\s*-\s*//' | sed 's/^bash\s\+//' | sed 's/^sh\s\+//' | sed 's/^node\s\+//' | awk '{print $1}')
        if [[ "$script" == scripts/* ]] && [[ ! -f "${root}/${script}" ]]; then
            err "config.yaml toolchain references missing script: ${script}"
        fi
    done < <(sed -n '/^toolchain:/,/^[a-z]/p' "$config" | grep '^\s*-' || true)
fi

# ── 6. Hook files named in settings/config must exist ───
# Hooks run through Node (`node <file>`), so only a retired shell hook also needs the execute bit.
for hook_config in $hook_configs; do
    hook_config_path="${root}/${hook_config}"
    [[ -f "$hook_config_path" ]] || continue
    while IFS= read -r hook_path; do
        [[ -z "$hook_path" ]] && continue
        if [[ ! -f "${root}/${hook_path}" ]]; then
            err "${hook_config}: hook file does not exist: ${hook_path}"
        elif [[ "$hook_path" == *.sh && ! -x "${root}/${hook_path}" ]]; then
            err "${hook_config}: hook file not executable: ${hook_path}"
        fi
    done < <(grep -oE '\.[a-z-]+/hooks/[a-zA-Z0-9_./-]+\.(sh|mjs|cjs)' "$hook_config_path" 2>/dev/null | sort -u || true)
done

# ── 7. No stale skill names ─────────────────────────────────────────
stale_skills="goat-preflight goat-research goat-audit goat-investigate goat-onboard goat-reflect goat-resume goat-context goat-simplify goat-refactor goat-sbao goat-test"
for agent_dir in $skill_dirs; do
    dir="${root}/${agent_dir}"
    [[ -d "$dir" ]] || continue
    for stale in $stale_skills; do
        if [[ -d "${dir}/${stale}" ]]; then
            err "Stale skill directory: ${agent_dir}/${stale}"
        fi
    done
done

# ── 8. Bare *.md cross-references in docs/*.md must resolve ────────
# Catches doc-to-doc references like `harness-spec.md` in docs/*.md that point at files which no longer exist.
#
# Scoped to `.md` only: `.ts` and `.sh` names in coding-standards prose are usually concepts, not literal paths, so they would false-positive.
# Fenced code blocks are skipped.
#
# A reference is looked up in this order:
#   - the doc's own directory
#   - the repo root
#   - by file name anywhere under the repo except gitignored local state, which finds `skill-preamble.md` under `.goat-flow/skill-docs/`
#
# Local state is left out so a developer's local-only copy of a renamed file cannot hide drift that a clean CI checkout would report.
docs_dir="${root}/docs"
if [[ -d "$docs_dir" ]]; then
    while IFS= read -r -d '' docfile; do
        docdir=$(dirname "$docfile")
        while IFS= read -r ref; do
            [[ -z "$ref" ]] && continue
            # Skip glob-ish, URL-ish, and template-placeholder tokens.
            [[ "$ref" == *'*'* || "$ref" == *'?'* ]] && continue
            [[ "$ref" == *'<'* || "$ref" == *'>'* ]] && continue
            [[ "$ref" == *'{'* || "$ref" == *'}'* ]] && continue
            [[ "$ref" == http* ]] && continue
            # Names docs must be able to state even though the file is absent here by design.
            # Example: a guide says /goat-qa writes `SCENARIOS_PLAN.md`; no checkout holds that file, so the lookups below would report it.
            #
            # Each name is skipped for its own reason:
            #   - `ISSUE.md`: the /goat-plan overview, written under the gitignored `.goat-flow/plans/<name>/` like the paths section 2 skips
            #   - `SCENARIOS_PLAN.md` and `SCENARIOS_TESTED.md`: the /goat-qa files, written under a gitignored plan or scratchpad folder
            #   - `docs/coding-standards/git-commit.md`: the older commit-guide path, still accepted in consumer projects, no longer shipped (ADR-051)
            case "$ref" in
                ISSUE.md | SCENARIOS_PLAN.md | SCENARIOS_TESTED.md | docs/coding-standards/git-commit.md) continue ;;
            esac
            # Resolve relative to doc dir, then repo root.
            if [[ -e "${docdir}/${ref}" ]]; then continue; fi
            if [[ -e "${root}/${ref}" ]]; then continue; fi
            # Fall back to basename lookup anywhere in the repo, excluding node_modules and .git for speed.
            # A file with this basename existing anywhere means the ref is a conceptual cross-ref, not drift.
            #
            # Gitignored local state is pruned too: agent worktrees, scratchpad archives, plans, and logs hold stale
            # copies of renamed files that exist only on a developer's machine, so counting them made this check
            # pass locally and fail on a clean CI checkout.
            base=$(basename "$ref")
            if find "$root" \
                \( -path '*/node_modules' -o -path '*/.git' -o -path '*/dist' \
                -o -path '*/.claude/worktrees' -o -path '*/.goat-flow/plans' \
                -o -path '*/.goat-flow/scratchpad' -o -path '*/.goat-flow/logs' \) -prune -o \
                -type f -name "$base" -print 2>/dev/null | grep -q .; then
                continue
            fi
            err "${docfile#"${root}/"}: references missing file \`${ref}\`"
        done < <(
            # shellcheck disable=SC2016  # grep pattern matches literal backticks, not command substitution
            awk '/^[[:space:]]*```/ { in_fence = !in_fence; next } !in_fence' "$docfile" \
                | grep -oE '`[a-zA-Z0-9_./-]+\.md`' \
                | tr -d '`' \
                | sort -u
        )
    done < <(find "$docs_dir" -type f -name '*.md' -print0 2>/dev/null)
fi

# ── 9. No maintainer-local absolute paths in publishable files ─────
# Anything under src/ or docs/, and package.json, ships to npm, so a `/home/<user>/...` string there leaks the
# maintainer's private directory layout to every consumer.
#
# Comments count too: a provenance note must cite projects, not local filesystem locations.
for leak_target in src docs package.json; do
    leak_target_path="${root}/${leak_target}"
    # Skip surfaces that don't exist in this project (consumers may lack src/).
    [[ -e "$leak_target_path" ]] || continue
    while IFS= read -r match; do
        # A blank line holds no file:line match, so it is never reported.
        [[ -z "$match" ]] && continue
        err "maintainer-local path in publishable file: ${match}"
    done < <(grep -rnE '/home/[a-zA-Z0-9_-]+/' "$leak_target_path" 2>/dev/null || true)
done

# ── Result ──────────────────────────────────────────────────────────
if [[ "$errors" -gt 0 ]]; then
    echo "Path integrity: ${errors} error(s) found" >&2
    exit 1
fi
echo "Path integrity: all references resolve"
exit 0
