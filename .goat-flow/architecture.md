# Architecture - GOAT Flow

## What It Is

A documentation framework that provides structured AI coding agent workflows. Primarily a methodology and set of templates that users copy into their projects and run via setup prompts. CLI and dashboard tools (`src/cli/`, `src/dashboard/`) validate implementations, guide setup, and expose quality and maintenance workflows.

## Policy Hook Ownership

`deny-dangerous` owns destructive shell and secret-path protection. `deny-git-mutations` (**Deny Git and GitHub writes**) owns Git commit, publication, remote lock changes, destructive history/cleanup and GitHub writes. LFS `push` and `pre-push` upload objects. LFS `lock` and `unlock` change shared server locks. Those writes require manual user action. LFS upload dry runs, help and lock listings remain available. Two fixed-policy entrypoints share one parser and response implementation. Payloads and environment variables cannot select their policy. Commit and push remain developer-only actions under ADR-025.

ADR-028 allows GitHub CLI reads and the two conversation commands `gh issue comment` and `gh pr comment`. For Codex `PreToolUse` events with the `mcp__codex_apps__github_` prefix, the repository guard allows only explicitly reviewed reads. The CLI comment exception does not extend to connector operations. The guard requires the host to deliver the event to a trusted handler.

Both policies default on at invocation. Explicit config migration during upgrade records a missing Git-hook choice from the legacy dangerous-hook choice once; explicit choices survive. Ordinary Sync and toggles preserve saved choices and registry defaults, including a missing/default-on Git choice. Registrations are owned by exact primary entrypoints, while each registry entry declares its full shared dependency set. Installation and inspection deduplicate that set by managed path. Enabled Git registrations are established before narrowing an enabled legacy policy, and interrupted partial stores fail closed.

Disabled policies retain their owned registrations. workflow/hooks/hook-policy-state.cjs and its installed mirror use the locked vendored js-yaml parser to reject invalid YAML, nonboolean policy choices and conflicting legacy aliases. Trusted reads resolve the selected physical root, reject linked/nonregular/shared config files, and compare one descriptor with its path before returning a decision. The launcher validates the requested script before reading config; only explicit false returns policy success before starting the policy evaluator, without scan proof. Missing choices remain on, including a missing Git choice before migration. This is the trusted-checkout contract, not concurrent-attacker containment.

Disable refuses incompatible existing launch dependencies before saving; reviewed Sync can refresh those dependencies while preserving dormant policy-only bytes. Disabled current policies remain neutral with retained registration, while incompatible installations retain repair diagnostics. The standalone installer consumes generated disabled-retention metadata and ships both reader and parser without requiring target node_modules. Local saved-handler replay establishes fixture compatibility; provider reload and live-session recovery remain unverified.

Shared repairs refresh every affected dashboard row and invalidate audit caches and retained policy proof. Proof binds each hook and its complete scenario set to the current trusted runtime bytes and file revision; restoring old bytes does not revive earlier proof. A successful toggle preserves its `hook` response and adds the complete `hooks` list; collection sync returns all rows after verification. Configured-command replay does not establish external-provider delivery.

Hook sync uses the templates bundled with the running CLI and preserves persisted choices. `src/cli/server/hook-operation.ts` prepares the complete destination set, checks physical paths and canonical history, and holds ADR-048 claims through apply, verification, and ADR-064 hook-only publication. It preserves every full-install receipt. Differing unknown or diverged hook files need explicit confirmation tied to the exact review; unsafe/newer files and invalid history remain blocked. Partial applies report changed paths and recovery, and stale client responses cannot affect another project or Hooks visit.

Mixed-policy ownership upgrades require independent policy consent before write claims and again before apply under those claims. The portable decision compares original and requested choices plus original/incoming ownership bytes, including missing or unclassified files; equal choices and fresh installs preserve defaults without this review. The dashboard binds consent to the selected project, action, config, package bytes and complete destination set, even when file conflicts are empty. Replacement consent remains separate for standalone Sync and toggles. Under [ADR-078](learning-loop/decisions/ADR-078-confirm-a-reviewed-project-upgrade.md), a project upgrade can confirm both the listed policy changes and official replacements once in the terminal, through a coding agent or in the dashboard. The agent must ask the user first. The review ID binds the project, package, agent set, protection choices and file contents. It establishes no caller identity. The writer rechecks the review under claims after any quiescent relocation of legacy records. A running legacy guard stays on for all enrolled agents. Ordinary CLI and standalone installation refuse pending review before target writes, including force and CLI-admitted paths; CLI repeats the check before install-state preparation. Byte-identical ownership files do not prompt again.

## Major Components

| Component | Location | Purpose |
|-----------|----------|---------|
| Setup prompts | `workflow/setup/` | Agent-specific setup instructions, upgrade guides |
| Setup installer | `src/cli/installer/` | Manifest-driven installation with ownership checks, safe parent-path validation, and adjacent per-file atomic staging |
| Setup steps | `workflow/setup/0*.md` | Six numbered setup steps (system overview, instruction file, skills, architecture + code map, customise, final verification) |
| Skill templates | `workflow/skills/` | Reference prompts for the 8 goat-flow skill templates (7 functional, including direct `goat-clarity`, + 1 dispatcher) |
| Hook scripts | `src/hooks/` (TypeScript source), `workflow/hooks/` (generated distribution), `.goat-flow/hooks/` (installed, active) | Native `deny-dangerous.mjs`, `deny-git-mutations.mjs`, opt-in `gruff-code-quality.mjs`, opt-in `milestone-timing.mjs` (pre-tool timing advice, ADR-073), and default `post-turn-safety.mjs` run through `run-hook.mjs`. Shared policy modules and bounded provider adapters install together. `scripts/generate-hook-runtime.mjs` compiles the native source; `workflow/hooks/agent-config/` holds generated provider configurations. No Bash hook runtime ships; install deletes retired Bash copies whose bytes match the saved install hash and keeps edited ones. |
| Evaluation templates | `workflow/evaluation/` | Footguns/lessons/patterns templates |
| Docs | `docs/` | CLI usage, dashboard guide |
| CLI | `src/cli/` | 20 build checks (16 setup scope + 4 agent scope) + 20 AI harness installation checks (5 concerns), audit-driven setup prompts, quality prompt/history/diff surfaces, multi-agent support |
| CLI diagnostics | `src/cli/diagnostics/` | Static context-pressure reports, redacted support bundles, five-concern target-readiness reports, and static agent/tool threat models without executing target code |
| Local scanner evidence | `src/cli/security-command.ts`, `src/cli/security/`, `workflow/security/` | Preview, sandboxed run, import, report and saved-report comparison for local Semgrep and Gitleaks evidence under ADR-079 and ADR-080. The npm package supplies Semgrep rules. Gitleaks uses its built-in rules. |
| Managed setup | `src/cli/install-command.ts`, `src/cli/managed-setup-command.ts`, `src/cli/managed-setup-preview.ts`, `src/cli/managed-setup-state.ts`, `src/cli/managed-setup-write-set.ts`, `src/cli/managed-setup-authority.ts`, `src/cli/managed-setup-admission.ts` | The install command flow, hash-only dry-run classification for manifest-managed templates, the user-owned and generated destinations completing the install write set, scoped replace authority, the pre-write admission gate, and local recovery state |
| Reviewed upgrade | `src/cli/upgrade-command.ts`, `src/cli/upgrade-preview.ts`, `src/cli/upgrade-review.ts`, `src/cli/upgrade-apply.ts` | One review for all enrolled agents. Confirmation covers listed replacements and policy choices under ADR-078. Inherited decisions guides still require named adoption under ADR-060 D4. |
| Dashboard | `src/cli/server/` (server modules), `src/dashboard/` (HTML, views, and ~20 client TypeScript modules) | HTML dashboard with views for about, home, hooks, instruction-evaluator, plans, projects, prompts, quality, settings, setup, skills, workspace; `dashboard.ts` owns bootstrap/dispatch/live reload, `dashboard-routes.ts` composes non-terminal route modules, `dashboard-index-routes.ts` owns learning-loop index maintenance, `dashboard-{audit,instruction,project,quality,shell,skill-quality}-routes.ts` own route groups, and `dashboard-terminal.ts` owns terminal HTTP/WebSocket wiring |
| Hook registration, contracts, and proof | `src/cli/hooks-command.ts`, `src/cli/hook-contracts.ts`, `src/cli/hooks-runtime-evidence.ts`, `src/cli/server/hooks-registry.ts`, `src/cli/server/hook-registrar.ts`, `src/cli/server/hook-operation.ts`, `src/cli/server/agent-hook-writer.ts` | Provider-neutral evidence/result contracts, CLI/dashboard hook toggles, and explicit bounded managed-hook classifier proof backed by manifest specs, installed-agent detection, and per-agent config state |
| Plan export and effort check | `src/cli/plans-export.ts`, `src/cli/plans-effort.ts`, `src/cli/plans-check.ts` | Redacted milestone export, shared estimate/Actual/work-unit grammar, and user-invoked `plans check`; supplied basis arithmetic and forecast ranges are checked in both modes, `--strict` adds the split, coverage, and Actual gates, while receipt calibration and the rough mix stay advisory, and neither mode joins audit because plans are optional local state |
| Maintenance scripts | `scripts/maintenance/` | Repo hygiene: git cleanup, secret scanning, Zone.Identifier removal |

## Data Flow

```
Consumer runs `npx @blundergoat/goat-flow@latest setup . --agent <id>` or reads workflow/setup/
  -> Framework contributors use `node --import tsx src/cli/cli.ts setup . --agent <id>` from this checkout while the current release is unpublished
  -> Chooses agent (workflow/setup/agents/claude.md, workflow/setup/agents/codex.md, workflow/setup/agents/antigravity.md, workflow/setup/agents/copilot.md)
  -> Follows numbered setup steps (01-06) via their agent config
  -> Agent reads workflow/setup/ (01-system-overview.md, 02-instruction-file.md, reference/execution-loop.md)
  -> Agent generates project-specific files, including the selected agent's instruction file
  -> The installer copies skill templates and their listed references verbatim from workflow/skills/ and installs the managed hooks

Consumer runs `npx @blundergoat/goat-flow@latest install . --agent <id> --dry-run` or `npx @blundergoat/goat-flow@latest setup . --agent <id> --dry-run`
  -> Framework contributors substitute `node --import tsx src/cli/cli.ts` for the scoped package command; a freshly built checkout may use `npm run goat-flow:cli --`
  -> CLI compares manifest-managed template hashes with the selected target and last successful local baseline
  -> Unsafe paths and ambiguous user edits block before the native installer writes
  -> User runs `install` or `setup --apply`; the CLI invokes the installer, which completes each file beside its destination before rename
```

## CLI Layout

```
src/cli/
  cli.ts              # CLI bootstrap, argv parsing handoff, command dispatch
  cli-parser.ts       # Argument parsing and command/flag normalization
  cli-handlers.ts     # Command dispatch and lazy handler loading
  cli-types.ts        # Parsed command and option types
  index.ts            # Library re-exports
  types.ts            # Shared cross-domain types
  constants.ts        # Shared constants
  paths.ts            # Path resolution utilities
  redact-command.ts   # Pre-write scrubber for readable session, handoff, review, quality, security, and export text
  security-command.ts # Local scanner actions: tools, preview, run, import, report, compare
  security/           # Trusted scanner discovery, sandbox, bounded supervision, Semgrep and Gitleaks adapters, Git history copy, import, report rendering and comparison
  hook-contracts.ts   # Provider evidence, effective-state, and bounded result contracts
  hooks-runtime-evidence.ts # Explicit managed deny-hook classifier proof and metadata-only local events
  config/             # Configuration (index.ts, reader.ts, reader-validators.ts, config-vocabulary.ts, writer.ts, types.ts)
  detect/             # Agent and stack detection (agents.ts, project-stack.ts)
  evidence/           # Hash-only evidence metadata, readable text redaction, envelopes, JSONL append/tail helpers
  diagnostics/        # Static context-pressure report, redacted support bundle, static readiness report, and agent/tool threat model
  facts/              # Fact extraction (orchestrator.ts, fs.ts, agent/, shared/)
  managed-setup-command.ts # CLI validation and output for install/setup dry runs
  managed-setup-preview.ts # Hash-only managed-template comparison and install admission
  managed-setup-state.ts   # Validated local baseline used by later setup previews
  managed-setup-write-set.ts # Non-template install destinations and safe target inspection
  managed-setup-authority.ts # Per-path replace authority resolved from user flags
  managed-setup-admission.ts # Pre-write admission gate and its refusal messages
  install-command.ts       # Install flow: preview, admission, installer launch, post-install writes
  upgrade-*.ts             # Project-wide preview, confirmation, application and receipt verification
  prompt/             # Setup, quality, artifact, commit, and learning-loop composers; compose-quality-contract.ts owns the shared report schema and persistence instructions
  quality/            # Instruction scores, quality report schema, positional ids, history and diff
  audit/              # Build checks, quality checks, render.ts (output formatters: text, json, markdown)
  server/             # Dashboard server modules:
                     #   dashboard.ts (bootstrap, dispatch, live reload)
                     #   dashboard-routes.ts (non-terminal route composition)
                     #   dashboard-index-routes.ts (learning-loop index maintenance)
                     #   dashboard-audit-routes.ts, dashboard-project-routes.ts,
                     #   dashboard-quality-routes.ts, dashboard-shell-routes.ts,
                     #   dashboard-instruction-routes.ts, dashboard-skill-quality-routes.ts (route groups)
                     #   dashboard-terminal.ts (terminal HTTP/WebSocket wiring)
                     #   dashboard-assets.ts (HTML shell + bundled asset loading)
                     #   hooks-registry.ts, hook-registrar.ts, agent-hook-writer.ts
                     #     (manifest-backed hook registration)
                     #   setup-detect.ts (setup-detection payload helpers)
                     #   terminal.ts, types.ts
  agents/             # Manifest-backed agent registry (M12)
  learning-loop-index/ # Generated learning-loop INDEX.md parser/generator
  manifest/           # Single-source-of-truth manifest loader (M06a)
  stats/              # Learning-loop health report (goat-flow stats)

src/dashboard/
  index.html          # Dashboard entry point
  app.ts              # Client app entry; composes the Alpine fragment modules
  styles.css          # Dashboard stylesheet
  preset-prompts.json  # Preset configurations
  dashboard-app-*.ts  # Alpine app fragments: init, merge, state, data loading,
                      #   project/terminal, prompts/audit, instruction-evaluator, skill-quality
  dashboard-terminal*.ts # xterm client plus connect, paste, and runtime helpers
  dashboard-*.ts      # Feature modules: custom prompts (+actions), projects, prompts,
                      #   readers, model readers, setup/quality
  views/              # Page views (about, home, hooks, instruction-evaluator, plans, projects, prompts, quality, settings, setup, skills, workspace)
```

Per-file descriptions for both `src/cli/server/` and `src/dashboard/` live in `.goat-flow/code-map.md`; this block names module families only.

## Key Constraints

- **Setup shared templates are canonical.** `workflow/setup/reference/execution-loop.md` defines the execution loop; `workflow/setup/01-system-overview.md` defines the layer architecture and design intent. ADRs in `.goat-flow/learning-loop/decisions/` capture specific design decisions.
- **Authority is domain-specific.** Active repository instructions govern session behavior, this architecture owns system structure and component ownership, accepted ADRs own named design decisions, and cited learning-loop entries own incident evidence.
- **Instruction parity is manifest-owned.** `workflow/manifest.json` partitions canonical hot-path sections into byte-identical shared policy and reasoned provider deltas; `scripts/check-instruction-parity.mjs` enforces that contract without generating provider files.
- **Managed writes stay inside the selected project.** Preview and installer paths reject symlinked or non-directory parents before scaffolding; `--force` may replace supported content but never bypass path safety.
- **Installer atomicity is per file, not per installation.** Each supported file is completed in an adjacent staging directory and renamed without a non-atomic copy fallback; earlier files from the same multi-file run may already be visible if a later file fails.
- **Cross-references are fragile.** 200+ markdown files with dense internal linking (committed surface plus installed skill mirrors and worktree caches). File renames require repo-wide grep.
- **Real evidence only.** All examples, footguns, and anti-patterns must trace to real incidents with file-path + semantic-anchor references (per ADR-024). One scoped exception: worked examples inside shipped skills, skill references, and playbooks specify input/output shape for arbitrary consumer projects, so they use placeholder scenarios - they must be explicitly labelled as illustrative and are never citable as evidence.

## Hot Path / Cold Path

Agent instruction files (CLAUDE.md, AGENTS.md, .github/copilot-instructions.md) are the hot path -- loaded every turn, with a target of about 125 lines and a hard limit of 150. Codex and Antigravity share `AGENTS.md` per the community standard. Copilot may combine applicable repository-wide instruction files, so manifest-declared shared sections remain byte-identical while Autonomy Tiers and Router Table retain provider-owned facts (ADR-020). Skills and learning-loop files are cold path -- loaded on demand when skills or agent workflows reference them.

## Persistence Tiers

`.goat-flow/` mixes committed project knowledge with local session state. Reviewers should expect both.

| Tier | Paths | Committed? | Purpose |
|------|-------|-----------|---------|
| **Committed knowledge** | `architecture.md`, `code-map.md`, `glossary.md`, `config.yaml`, `.goat-flow/security-policy.md` (optional, user-owned security guardrails), the installed hook guardrails at `.goat-flow/hooks/**` (the active native policy, Stop and optional Gruff entrypoints, their shared modules, managed launcher and vendored parsers, generated from `src/hooks/` into `workflow/hooks/` and installed together), `.goat-flow/learning-loop/patterns/**`, `.goat-flow/learning-loop/decisions/`, `.goat-flow/learning-loop/footguns/**`, `.goat-flow/learning-loop/lessons/**`, the meta references at `.goat-flow/skill-docs/skill-preamble.md`, `.goat-flow/skill-docs/skill-conventions.md`, the skill-authoring methodology pack under `.goat-flow/skill-docs/skill-quality-testing/`, the recorder script `.goat-flow/skill-docs/playbooks/manual-test-gif-capture.py` that the manual-test GIF playbook runs, and the standalone playbooks indexed by `.goat-flow/skill-docs/playbooks/README.md`: `ai-image-creation.md`, `answering-review-comments.md`, `browser-use.md`, `changelog.md`, `code-comments.md`, `github-bug-issues.md`, `ticket-notes.md`, `gruff-code-quality.md`, `hook-policy-testing.md`, `naming-and-placement.md`, `observability.md`, `manual-test-gif.md`, `page-capture.md`, `cypress.md`, `release-notes.md`, `semgrep.md`, `gitleaks.md`, `security-regression-testing.md`, `passive-runtime-evidence.md`, `dependabot.md`, `vulnerability-report-triage.md`, `security-incident-handoff.md`, `actionlint.md`, `skill-playbook-authoring-sync.md`, `test-selection.md`, `agent-instruction-files.md`, `writing-agent-facing-instructions.md`, `writing-fidelity-audit.md`, `writing-sentence-diagnostics.md`, `writing-structure-diagnostics.md`, and `writing-human-facing-prose.md` | Yes | Durable project record. Source of truth across sessions. |
| **Local session state** | `.goat-flow/plans/**`, `.goat-flow/scratchpad/**`, `.goat-flow/logs/sessions/*.md`, `.goat-flow/dashboard-state.json`, `.goat-flow/project-id` | No (gitignored by design; only anchor files such as `README.md`, `.gitignore`, and `.gitkeep` are committed) | Personal WIP: milestone files, plan subdirs, throwaway notes, session continuity logs, and dashboard runtime state including recoverable archived-project registrations. Coordinates a single work session - not project history. |
| **Local coordination state** | `.goat-flow/state/locks/*.claim` | No (gitignored by design; no marker is committed) | Path-keyed exclusive ownership markers held by cooperating writers across one write transaction. Claims do not expire or permit stealing; remove an abandoned claim only through explicit operator-confirmed recovery after confirming no active owner. Brief `.recovery` guards beside claims serialize that removal and require inspection if abandoned. |
| **Local evidence history** | `.goat-flow/logs/events/*.jsonl` | No (gitignored by design; only the directory README is committed) | Validated `EvidenceEnvelope` metadata from local runtime producers. Supports checkout-local diagnosis and recovery; it is not durable project truth or a share-safe export. |
| **Local report history** | `.goat-flow/logs/quality/*.json`, `.goat-flow/logs/quality/*.md`, `.goat-flow/logs/critiques/*.md`, `.goat-flow/logs/review/*.txt`, `.goat-flow/logs/review/*.json`, `.goat-flow/logs/review/*.diff`, `.goat-flow/logs/review/*.md`, `.goat-flow/logs/security/*.md` | No (gitignored by design; only the directory README is committed) | Saved agent quality reports, captured prose, critique snapshots from goat-critique runs, review refutation ledgers, refuter JSON, redacted diff bundles, and chunk receipts from goat-review runs, and security assessment history from goat-security runs. A redacted review bundle is a durable receipt of what was reviewed, never the byte authority for the review. Feeds `goat-flow quality history`, `goat-flow quality diff`, and prior same-agent prompt context. |
| **Local install evidence** | `.goat-flow/state/install/managed.json`, `.goat-flow/state/install/<agent>.json` cutover markers | No (gitignored by design; no baseline is committed) | The authoritative managed-path hash baseline a later `install`, `setup --dry-run`, or hook sync compares against, per ADR-064. Verified hook operations may advance only their dependency rows and preserve all full-install receipts. An absent baseline is the normal state for a checkout populated from Git rather than the installer, and `goat-flow status` reports it as `baselineStatus: missing` rather than as damage. |
| **Other local run output** | Any other directory or file under `.goat-flow/logs/`, such as ad-hoc capture directories, `scan-history.jsonl`, and one-off release or analyzer logs | No (`.goat-flow/.gitignore` ignores `**/logs/*/*/` and every unlisted log path) | Throwaway operator output kept only for the current investigation. It carries no schema promise, no retention promise, and no evidential authority; treat an unfamiliar path here as scratch rather than as a surface to interpret. |

**Not a persistence gap.** If local state, evidence, or report history deserves to survive the session, promote only its durable conclusion into the committed tier: lesson -> `.goat-flow/learning-loop/lessons/`, trap -> `.goat-flow/learning-loop/footguns/`, decision -> `.goat-flow/learning-loop/decisions/`. The local artifact remains checkout-local continuity and must not be cited as committed project truth.

## Local Data and Evidence Budget

Operational state shares the gitignored `.goat-flow/state/` parent. Public install relocates legacy `.goat-flow/install-state/` and `.goat-flow/write-claims/` to `state/install/` and `state/locks/` after admission and before acquiring the ordinary write claims. Directory relocation preserves record bytes and refuses outstanding claims, unsafe paths or occupied destinations. Operators must stop and upgrade every writer before migration; old paths are removed and older-version execution afterward is unsupported. Dry-run reads legacy install evidence without migration, and claims inspection/recovery can read the sole legacy claim namespace. Hook changes and `learn new` require public install while legacy storage remains. Claim coverage is unchanged.

The explicit `install --migrate-state-only` action resolves a legacy-state/policy-review deadlock without installing files or granting policy consent.
It validates the selected project and existing install evidence, then uses the same relocation primitive and its unsafe-path, claim and destination checks.
It preserves record bytes, registrations and policy choices, emits no completed-install receipt, and makes no changes when legacy storage is absent.
It is install-only and rejects dry-run, force, config-version and deprecated-cleanup combinations.
After relocation, dashboard review and ordinary install retain their separate admission requirements.

Local-only artifacts may prove that a named producer recorded bounded metadata at a stated time and that the record passed its local schema. They cannot prove an external tool's claim is true, authorize an external write, replace a fresh verification run, or become durable project knowledge by themselves. Promotion is explicit: extract the verified conclusion into a lesson, footgun, or decision with durable source evidence.

`EvidenceEnvelope` is the only runtime event schema. Payloads contain JSON-compatible summary metadata; raw prompts, terminal output or scrollback, uploads, screenshots, JSON/HTML bodies, and tool output require hash-only `RedactedEvidenceValue` markers. Paths, labels, identifiers, warning text, and other metadata remain local-sensitive and must be scrubbed before any shareable export. There is no automatic retention or purge promise; users control cleanup of gitignored artifacts.

Coordination claims are not generic cleanup candidates. `.goat-flow/state/locks/*.claim` remains fail-closed until owner-checked release or explicit recovery after an operator confirms no active writer; elapsed time never authorizes removal. A crashed recovery may leave a matching `.recovery` guard; an operator must confirm no recovery or writer is active before removing that guard.

Timing receipts are milestone-local plan state. The embedded receipt, not the local event stream, is the validation authority for a measured Actual. Removing, truncating, or moving gitignored event logs must not change a finalized receipt's validity.

| Event kind | Status | Expected producer | Actor | Allowed payload budget | Redaction requirement | Intended local consumer |
|------------|--------|-------------------|-------|------------------------|-----------------------|-------------------------|
| `terminal.create` | existing | `dashboard-session-trace` | server | Session id, runner, working directory, target path | No prompt or terminal body | Dashboard recovery and support diagnosis |
| `terminal.delete` | existing | `dashboard-session-trace` | server | Session id, runner, terminal status | No scrollback or terminal output | Dashboard recovery and support diagnosis |
| `terminal.upload` | existing | `dashboard-session-trace` | server | Accepted/rejected counts and accepted byte total | No filename or upload content | Upload-flow diagnosis |
| `terminal.send` | existing | `dashboard-session-trace` | server | Session/runner/path metadata, byte count, input hash metadata | Input must be `RedactedEvidenceValue` | Terminal interaction diagnosis |
| `prompt.launch` | existing | `dashboard-session-trace` | server | Session id, runner, prompt hash metadata | Prompt must be `RedactedEvidenceValue` | Prompt-launch continuity |
| `prompt.send` | existing | `dashboard-session-trace` | server | Session/runner/path metadata, byte count, input hash metadata | Prompt input must be `RedactedEvidenceValue` | Prompt-send continuity |
| `audit.exec` | existing | `safe-exec` | server | Command basename, outcome, signal, timeout/truncation flags, duration | No arguments, stdout, or stderr | Deep-probe diagnosis |
| `audit.run` | existing | `dashboard-session-trace` | server | Cache, harness, agent, and status summary | No audit body | Dashboard audit continuity |
| `setup.prompt` | existing | `dashboard-session-trace` | server | Agent plus rendered-output hash metadata | Output must be `RedactedEvidenceValue` | Setup-prompt continuity |
| `quality.prompt` | existing | `dashboard-session-trace` | server | Agent, quality mode, audit status, prompt hash metadata | Prompt must be `RedactedEvidenceValue` | Quality-prompt continuity |
| `quality.persisted` | new in 1.15.0 | `quality-draft-capture` | server | Draft identifier, finalized report path, and receipt availability | No draft or report JSON body; paths remain local-sensitive metadata | Staged-persistence recovery and diagnosis |
| `quality.rejected` | new in 1.15.0 | `quality-draft-capture` | server | Draft identifier, fixed rejection diagnostic, and optional raw-draft hash metadata | Raw JSON must be a `RedactedEvidenceValue`; parser excerpts are forbidden | Staged-rejection diagnosis without retaining report text |
| `index.regenerate` | existing | `dashboard-session-trace` | server | Regenerated bucket count | No bucket body | Index-maintenance diagnosis |
| `project.save` | existing | `dashboard-session-trace` | server | Project/favourite/add/archive/restore counts | No project-list body | Project-list continuity |
| `project.remove` | legacy (not emitted) | `dashboard-session-trace` | server | Historical removed-project count | No removed path list | Backward-compatible validation of older local event logs |
| `project.switch` | existing | `dashboard-session-trace` | server | Readiness state and project identity metadata | No config or file body | Selected-target diagnosis |
| `hook.verify` | new in 1.14.0 | `hooks-runtime-evidence` | cli | Hook id, scenario group/id, agent, framework version, expected/observed state, verdict, evidence level, duration, and reason code | No command operand, stdout, stderr, or external-agent delivery claim | Checkout-local effective-hook status and diagnosis |
| `hook.registration` | new in 1.22.0 | `hook-registration` | cli, server | Operation id, entry point, action, outcome (`changed` when at least one settings file was written, including same-byte or permission-only rewrites; `unchanged` when no tracked settings file was written; or `failed`, which takes precedence over `changed` whenever any tracked settings file has an uncertain write or post-write state, even if a write completed), optional review digest, optional toggle hook id, and bounded per-settings write status, before/after SHA-256 states, and hook/field/move changes | No raw commands, arguments, settings bodies, credentials, raw errors, reusable approvals, or personal identifiers | Checkout-local hook registration change diagnosis; never proves approval or identifies a person |
| `plan.time` | new in 1.15.0 | `plans-time` | cli | Action, category, receipt state, segment count, and finalized raw-second total | No milestone body, work descriptions, prompts, commands, or source content | Timing-transition diagnosis; never Actual validation |

M01 timing adds `plan.time` and hook-registration history adds `hook.registration`; route/checkpoint/promotion event families and all other runtime event families remain **deferred**. Every future producer must add its exact event kind, producer, actor, bounded payload, redaction rule, consumer, and focused validation before extending `EvidenceEventKind`.

### Evidence Depth and Tool Trust

- Summary dashboard/CLI routes reuse cached or already-extracted facts and may record only cheap outcome metadata. A deep route may run a probe only through an explicit user command, with bounded execution/output and a metadata-only envelope.
- User-level tool or MCP configuration is a user-provided local capability, not proof that its output is correct. Project-level configuration crosses a repository-controlled trust boundary and needs explicit review of origin, command, permissions, and endpoint before use.
- External tool/MCP output is producer evidence. Durable promotion must retain producer provenance and independent verification; neither output nor forwarded instructions authorize code, GitHub, or other external writes.

### Hook Provider and Result Contracts

[ADR-073](learning-loop/decisions/ADR-073-opt-in-pre-tool-timing-advice.md) assigns milestone selection and receipt transitions to the owner. The optional reminder reads one checkout-local session binding and emits context once per missing or paused episode. Codex and Claude check before eligible tools. Antigravity checks the selected conversation before model invocation. The host and its policy hooks own permission decisions. Disabling timing reminders removes the registrations and local selection state.

`src/cli/hook-contracts.ts` is the provider-neutral contract boundary. Provider records keep official documentation separate from an exact live capture. A capture names provider version and mode, hook and adapter versions, configuration source, trust state, event and canonical tool, observed payload fields, response channels, timeout and continuation behavior, result delivery, and model visibility. Raw payload values are not part of this committed contract.

Host-specific delivery observations in `src/cli/hook-provider-captures.ts` add the Windows/WSL host, reviewed outcome and limitations, runtime-file SHA256 values, configuration path, capture and approval-packet digests, and available independent-review digests. `hooks-registry.ts` attaches these records to the provider/event and never derives or advances `effectiveSupportGate` at runtime; a reviewed `scenario-unverified` gate must carry verified delivery from both captured hosts, which `test/integration/hook-provider-captures.test.ts` enforces, and a gate without one keeps its provider gap. Rows without a current complete capture remain incomplete or on security hold. This metadata does not perform installed-host, provider-version or runtime-hash matching; support applicability still requires review.

Documentation and capture records have no calendar expiry. Revalidate them when the provider version or mode, configuration source or trust, lifecycle event, hook or adapter version, registration shape, or relevant official contract changes. Observation timestamps must be valid and cannot be in the future. Documentation can establish `provider-documented`; only a trusted capture with delivered results that still applies to the reviewed configuration can establish `live-supported`.

Every user-facing surface follows one effective-state chain: `desired` -> `registered` -> `installed-current` -> `trusted` -> `provider-documented` -> `live-supported` -> `observed-running` -> `result-delivered` -> `scenario-verified`. Local links come before provider evidence so a gap the user can fix in the checkout is not hidden by a provider warning; an untrusted provider capture is still reported first. Disabled is neutral. A provider capture verified on an earlier build is also neutral: delivery was captured live on every recorded host before goat-flow's hook files last changed, so coverage counts it apart from ineffective surfaces. Absent, stale, unsupported, unregistered, outdated, unobserved, or unverified states are warnings; untrusted or observed-but-undelivered states are danger; only the complete chain is success.

Hook results use `pass`, `block`, `advisory`, `incomplete`, or `unavailable`. A pass requires complete declared coverage, and findings are capped at 20 before the provider adapter runs. Adapters preserve blocks and never promote incomplete or unavailable work to pass.

A captured Stop lifecycle may spend at most one automatic infrastructure retry per verified explicit user cycle.
If that allowance is exhausted, even when the infrastructure failure changes, return a visible nonblocking warning with an incomplete result.
If recovery state cannot be read or safely persisted, return an unavailable warning without spending another retry or claiming exhaustion.

These exceptions require validated Stop context and infrastructure classification; pass still requires complete declared coverage.
Run the scan on every fresh invocation and preserve a known finding, declared coverage gap, malformed context or pre-tool denial.
When only full text coverage of binary files is missing, a Stop may end with one visible warning and an `incomplete` result (`binary-checks-completed`). Each invocation must finish checking every affected working file and any staged copy for embedded secrets, with no findings across all repositories. If a staged copy has no NUL byte, its added lines must also pass the checks for merge conflicts and literal config-file passwords. File extensions, prior results and retry state cannot establish completion. Unreadable or unstable files, unfinished scans and other gaps retain their blocking rules. Count each path once per repository before limiting diagnostics.
The terminal response must preserve another matching hook's block; warning-only Codex output omits `continue: false`.
Providers without a verified lifecycle retain the existing exact-repeat exception: `bounded-reentry-ended` stays incomplete.

For the current security model, a user-selected checkout is trusted executable content. Policy and Stop hook launchers resolve the Git root of the agent's working directory before the session project, so a `cd` into another complete managed checkout also selects it and runs its launcher and policy; Claude's Gruff handler checks the session project first (ADR-066). Project hooks protect against accidental and prompt-influenced agent actions; they are not a sandbox against a malicious branch, dependency, helper, or analyzer. Bringing hostile checkout content into scope requires a new decision that supersedes ADR-032, moves executable policy to a reviewed versioned installation, and gives project-local analyzers explicit provenance.

`goat-flow security run` is the narrow exception (ADR-079). It treats the selected project as untrusted data: an approved scanner from outside the project reads a private copy in a `bwrap` sandbox with no network or credentials. A Gitleaks history scan also starts the root-owned `/usr/bin/git` inside the sandbox, on a clean bare copy that holds only objects, refs and goat-flow's own settings. Hooks and project-local analyzers keep the trust model above.

## Deliberate Trade-offs

- **Redundancy across docs** - The same concepts appear in multiple files (spec, layers, steps, rationale) for different audiences. This is intentional: each file serves a different reading path. The cost is maintenance burden on edits.
- **CLI validates the methodology** - The auditor (`src/cli/`) runs audit checks against projects, confirming the workflow produces measurable results. The dashboard (`goat-flow dashboard .`) serves an HTML interface for audit results and guided setup.
- **Workflow-graph runtime:** Do not add an executor that schedules goat-flow's work as a fixed graph. Milestone dependencies and `/goat` routing already express the current order, while the host retains approval and recovery decisions; a second scheduler would duplicate that authority without a demonstrated workflow need. Evidence: `workflow/skills/goat-plan/SKILL.md` (search: `Lane eligibility`); `workflow/skills/goat/SKILL.md` (search: `## Route Map`); `.goat-flow/architecture.md` (search: `Agent generates project-specific files`) Reconsider when: A recorded multi-step workflow repeatedly needs deterministic joins or recovery that milestone dependencies cannot express, and a human approves the authority and side-effect contract.
