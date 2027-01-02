# Deterministic Audit Checks

`npx @blundergoat/goat-flow@latest audit` currently has 40 executed check rows and 39 unique stable check ids:

- **20 build checks**: 16 setup-scope checks plus 4 agent-scope checks
- **20 harness checks**: additional checks enabled by `--harness`

The totals differ because `session-logs` runs once in setup scope and once in the Recovery harness concern. The duplicate id intentionally represents the same invariant in two execution scopes; changing it would change downstream SARIF rule identity.

Default `npx @blundergoat/goat-flow@latest audit .` runs the build checks. `npx @blundergoat/goat-flow@latest audit . --harness` runs those same build checks plus the harness checks. Harness checks are still deterministic even when they are typed as `integrity`, `advisory`, or `metric`; the type changes scoring behavior, not whether the check is deterministic.

Machine-readable output is available with `--format json` or `--format sarif`. SARIF output registers each active audit check id as a SARIF rule id and emits results only for actionable audit findings: failing setup/agent/harness checks plus drift/content findings when those optional checks are enabled. SARIF rule ids are derived from the stable goat-flow check ids below, so renaming a check id is a downstream alert-identity change for SARIF consumers.

Source of truth:

- `src/cli/audit/check-goat-flow.ts` exports `SETUP_CHECKS`
- `src/cli/audit/check-agent-setup.ts` exports `AGENT_CHECKS`
- `src/cli/audit/harness/index.ts` exports `HARNESS_CHECKS`

## Build Checks

Build mode is the structural install gate. It validates files, directories, config, skills, settings, and deny wiring. It does **not** execute the project's lint, test, or build toolchain commands.

### Setup Scope (16)

| Check id | Display name | What it validates |
|----------|--------------|-------------------|
| `lessons` | Lessons | `.goat-flow/learning-loop/lessons/` and `.goat-flow/learning-loop/lessons/README.md` exist |
| `footguns` | Footguns | `.goat-flow/learning-loop/footguns/` and `.goat-flow/learning-loop/footguns/README.md` exist |
| `architecture` | Architecture | `.goat-flow/architecture.md` exists |
| `code-map` | Code map | `.goat-flow/code-map.md` exists |
| `glossary` | Glossary | `.goat-flow/glossary.md` exists |
| `patterns` | Patterns | `.goat-flow/learning-loop/patterns/README.md` exists |
| `decisions` | Decisions | `.goat-flow/learning-loop/decisions/` exists |
| `session-logs` | Session logs | `.goat-flow/logs/sessions/` exists |
| `plans` | Plans | `.goat-flow/plans/`, `.goat-flow/plans/.gitignore`, and `.goat-flow/plans/README.md` exist |
| `scratchpad` | Scratchpad | `.goat-flow/scratchpad/`, `.goat-flow/scratchpad/.gitignore`, and `.goat-flow/scratchpad/README.md` exist |
| `goat-flow-gitignore` | goat-flow gitignore exceptions | Checks `.goat-flow/.gitignore` against the shipped rules in order, including both directory and descendant exceptions such as `!hooks/` and `!**/hooks/**`. Preview installation and review preserved edits or conflicts before replacing the file. |
| `instruction-file-skill-docs-pointer` | Instruction file skill-docs/playbooks pointer | Requires the full skill-docs and playbook pack, a READ-step rule to consult `.goat-flow/skill-docs/playbooks/` or its `README.md` and run playbook Availability Checks before declaring tools unavailable, a READ-step web UI rule whose first sentence matches the printed fix exactly, and a Router Table pointer in each present instruction file (`CLAUDE.md`, `AGENTS.md`, `.github/copilot-instructions.md`). Missing `.goat-flow/skill-docs/` or `.goat-flow/skill-docs/playbooks/` files fail here instead of falling through to `other-files` |
| `other-files` | Other required files | Every manifest-required file or directory not already covered by a named setup check exists, including local log README surfaces. When the manifest-declared optional `.goat-flow/security-policy.md` is installed, the code map and every present agent Router Table must point to it; a project without the optional policy remains valid |
| `config-parses` | Config file | `.goat-flow/config.yaml` exists, parses as YAML, and validates against the manifest-backed config contract |
| `config-version` | Config version | `.goat-flow/config.yaml` declares the current `AUDIT_VERSION` |
| `hook-version` | Hook version | Installed hook entrypoints in `.goat-flow/hooks/` (`deny-dangerous.mjs`, `deny-git-mutations.mjs`, `post-turn-safety.mjs` and, when installed, `gruff-code-quality.mjs`) and the shared `policy-evaluation.mjs` carry the current `goat-flow-hook-version` stamp; a missing or behind stamp signals a partial upgrade and the fix re-runs `hooks sync` |

### Agent Scope (4)

| Check id | Display name | What it validates |
|----------|--------------|-------------------|
| `agent-instruction` | Agent instruction file | The selected agent's instruction file exists; for Copilot in a target containing `.git`, `.github/copilot-instructions.md` must also reference preferred `docs/coding-standards/git-commit-message.md` or compatible `docs/coding-standards/git-commit.md` under a `## Commit Messages` section. Non-Git targets skip that bridge requirement. Without `--agent`, this also detects orphaned agent artifacts and incomplete Copilot installs |
| `agent-skills` | Agent skills | The selected agent has every canonical skill file, each installed skill declares the current `goat-flow-skill-version`, and no deprecated skill directories remain |
| `agent-settings` | Agent settings | The selected agent's settings file parses as valid JSON or TOML |
| `agent-guardrails` | Agent deny mechanism | Static checks require both policy registrations and their complete installed runtime, syntax, policy patterns, and workflow-template parity. With explicit `--trusted-target`, both entrypoints also run their smoke corpora and fixed runtime-shaped payloads through the configured handlers |

Aggregate-mode nuance:

- The audit report always includes these 4 registered agent-scope checks.
- Without `--agent <id>`, only `agent-instruction` can actively fail; the other 3 agent-scope checks are effectively no-ops until the audit is scoped to a concrete agent.

## Optional Drift and Content Scopes

`--check-drift` keeps the 20 build checks and adds canonical-package integrity. It compares skill, shared-document, hook, and agent mirrors, then validates the complete artifact graph: skill frontmatter names match their directory commands; command and artifact IDs are unique; manifest skill references stay inside committed `references/` packs; local Markdown resources resolve; and source-only or stale installed skill/playbook files fail with both the affected path and canonical owner. It also checks manifest-declared shared phrases across every distinct sibling instruction file present in the target. That peer comparison still runs with `--agent <id>` and reports the affected file, section, and phrase without selecting a canonical winner. These checks do not add registered build-check IDs, so they appear under the separate `drift` report field.

`--check-content` reports the scanners it ran in text, Markdown and JSON. Two apply to every target that receives a content scan.

- Prose, readiness and semantic anchors in selected Markdown. Curated guidance and installed skills receive prose checks; learning-loop buckets receive incident-appropriate rules, and additional eligible Markdown receives readiness and anchor checks. An anchor fails when its quoted phrase is gone from the cited file. In decision records it also fails when the cited file is missing; update the citation, or strike it through (`~~`) if it records history. Local working artifacts are excluded. The same scanner reports calls of retired goat-flow hook paths in shell scripts under `scripts/`, CI workflows and `package.json`, and retired hook self-tests in instruction files; the [guardrails guide](guardrails.md#replacing-retired-bash-hook-commands) lists each replacement.
- Supported framework claims in current guidance against live goat-flow registries and source. These checks cover named counts, paths, removed-command examples, lifetime evidence and specific semantic claims; historical learning-loop records remain outside this framework-claim scan.

A third scanner compares release counts in `CHANGELOG.md` and the optional .goat-flow/scratchpad/release.md draft with matching manifest snapshots. It runs only when the selected project’s `package.json` names `@blundergoat/goat-flow`. Missing, unreadable or malformed package metadata skips this scanner. Releases without snapshots are skipped.

Removed top-level commands are matched only when written as a code-span or shell-style invocation, so prose such as "goat-flow check IDs" is not treated as a command. A content pass does not verify arbitrary project or domain facts; missing documents and unsupported claims can remain unchecked. Warnings fail the content section and information remains advisory. Findings and descriptive `coverage` appear under the separate `content` report field; disabled checks or a newer target leave it null. `filesScanned` retains the sum of scanner counts rather than a unique-document total. Coverage metadata does not add SARIF findings.

## Harness Checks

`npx @blundergoat/goat-flow@latest audit . --harness` adds **20** deterministic harness-completeness checks on top of the 20 build checks. These checks are grouped by concern and typed as `integrity`, `advisory`, or `metric`. JSON output exposes each check's raw `status` plus `displayStatus`, `impact`, and optional `assurance` so score-only metric/advisory warnings and platform-limited passes do not look like ordinary hard failures or full-assurance passes.

| Concern | Check id | Type | What it validates |
|---------|----------|------|-------------------|
| Context | `instruction-line-count` | `advisory` | Each configured instruction file stays within `line-limits.limit` from `.goat-flow/config.yaml` |
| Context | `execution-loop-present` | `advisory` | Structural smoke check for the Execution Loop heading plus READ / SCOPE / ACT / VERIFY vocabulary |
| Context | `doc-paths-resolve` | `integrity` | Router-table paths, `.goat-flow/architecture.md` backtick paths, and curated audit/glossary docs backtick paths resolve to real files |
| Context | `instruction-sections-present` | `advisory` | Structural smoke check for required hot-path headings: Truth Order, Execution Loop, Definition of Done, and Router Table |
| Context | `boundary-guidance-present` | `advisory` | Structural smoke check for workspace boundary guidance (controlling workspace vs target workspace separation) |
| Context | `instruction-release-stamp` | `advisory` | Score-only: no consumer instruction heading carries a goat-flow release, such as `goat-flow 1.19.0` or the framework's `- vX.Y.Z (date)` form, because `.goat-flow/config.yaml` records the installed release. Product versions are kept, and the goat-flow framework checkout is skipped |
| Constraints | `deny-covers-secrets` | `integrity` | Direct literal secret-path reads are blocked by the deny layer; agents with file-read deny need both settings/Codex permission coverage and Bash-hook direct-path coverage. Codex permission coverage is limited to exact paths and trailing `/**` subtrees accepted by the current CLI. Script-only agents can pass with `assurance: "limited"` because their deny hook checks file-tool requests, but no settings-level file-read deny backs it up; a 100 constraints score means known deny-pattern coverage, not broad file read/write enforcement. For Claude it also lists, as notes, the template deny rules the settings lack; they never fail the check, because install never adds rules to existing settings and a project may have removed one on purpose. |
| Constraints | `deny-blocks-dangerous` | `integrity` | Managed hooks contain the rule calls for broad recursive deletion, Git push (ADR-025) and world-writable chmod. Legacy shell hooks and supported settings use deny patterns. |
| Constraints | `deny-blocks-pipe-to-shell` | `advisory` | Managed hooks contain the rule call that denies piping output such as `curl \| bash` and `wget \| sh` into a shell. Legacy shell hooks and supported settings use deny patterns. |
| Constraints | `deny-hook-registered` | `integrity` | Both policy hooks exist and are registered at their canonical paths in the correct pre-tool hook slot |
| Constraints | `settings-rules-matched` | `advisory` | JSON permission rules (deny/allow/ask) use forms Claude Code consults. Its [permissions documentation](https://code.claude.com/docs/en/permissions) says file permissions consult `Edit(path)` and `Read(path)`, while path rules for `Write`, `NotebookEdit`, `Glob`, and legacy `MultiEdit` are accepted but not consulted. The audit reports inert forms as a score-only warning. An approved install normalizes or removes stale deny rules and prints the changes, but preserves allow and ask arrays verbatim. Review those separately: activating an inert allow or ask rule changes its meaning. It also warns, score-only, when `.claude/settings.json` lacks `attribution.commit: ""`, `attribution.pr: ""` or `attribution.sessionUrl: false`, which setup writes; install preserves existing settings, so it never adds them. |
| Verification | `hooks-registered` | `integrity` | Post-turn hook registrations and on-disk hook files stay in sync |
| Verification | `commit-guidance` | `advisory` | For targets containing `.git`, commit guidance exists at preferred `docs/coding-standards/git-commit-message.md` or compatible `docs/coding-standards/git-commit.md`; targets without `.git` skip the check, and old GitHub commit-guidance locations are flagged as misplaced |
| Verification | `evidence-before-claims` | `metric` | Present instruction files carry the Hallucination red-flags clauses and Rationalisations-to-reject pointer |
| Verification | `post-turn-hook-integrity` | `metric` | For agents with a manifest-backed post-turn event, reports whether the registered post-turn hook is the universal safety guard or a custom hook with literal validation commands and whether it swallows failures; absence or masking is no hook evidence, not proof. Agents with `supportsPostTurnHook=false` are skipped as not applicable instead of penalized. |
| Recovery | `milestone-tracking` | `integrity` | `.goat-flow/plans/` exists; task count, checkbox completion, milestone status, and roadmap progress are optional local workflow state |
| Recovery | `session-logs` | `integrity` | `.goat-flow/logs/sessions/` exists |
| Recovery | `milestone-commands-named` | `metric` | Present instruction files name milestone start, stop/finalize and immediate ticking; missing clauses lower the score without failing audit status |
| Feedback loop | `feedback-loop-active` | `integrity` | The lessons and footguns directories exist, with valid metadata and non-stale evidence references |
| Feedback loop | `decisions-tracked` | `integrity` | `.goat-flow/learning-loop/decisions/` exists |

## Command Matrix

| Command | Checks included | Notes |
|---------|-----------------|-------|
| `npx @blundergoat/goat-flow@latest audit .` | 16 setup + 4 agent = 20 build checks | Structural install gate only |
| `npx @blundergoat/goat-flow@latest audit . --agent <id>` | Same 20 build checks, with agent checks enforced for the selected agent | Best way to validate one runtime's install state |
| `npx @blundergoat/goat-flow@latest audit . --check-drift` | 20 build checks + artifact and instruction drift | Validates canonical sources, installed mirrors, IDs, frontmatter, referenced resources, and sibling instruction parity |
| `npx @blundergoat/goat-flow@latest audit . --check-content` | 20 build checks + content scans | Checks selected Markdown and framework claims. Only the goat-flow checkout receives the release count comparison. |
| `npx @blundergoat/goat-flow@latest audit . --harness` | 20 build + 20 harness = 40 checks | Adds harness completeness, still deterministic |

The Recovery metric `milestone-commands-named` checks instruction text for start, stop/finalize and immediate ticking. Missing clauses affect its score, not audit status; local plan files are never read.

Harness mode is still structural. It does not judge whether the content is actually good for the project; that remains the job of `npx @blundergoat/goat-flow@latest quality`.
