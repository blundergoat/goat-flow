# Conventions

## Project Identity

goat-flow is an AI coding agent harness and local dashboard. Four parts:
- **TypeScript CLI and server** (`src/cli/`): auditor, setup prompt generator, and dashboard backend
- **TypeScript dashboard** (`src/dashboard/`): browser-side Alpine.js UI compiled as classic scripts
- **Markdown docs** (`docs/`, `workflow/`, `workflow/setup/`): framework documentation and agent templates
- **Scripts and hooks** cover maintenance and preflight checks in `scripts/` and native Node.js guardrails in `src/hooks/`. The hook generator emits `.mjs` files into `workflow/hooks/` and mirrors them in `.goat-flow/hooks/`.

`@blundergoat/goat-flow` requires Node.js >= 20.12.0 and depends on `js-yaml`, `ws` and `yaml`. The installer uses `js-yaml` to read configuration values and `yaml` to locate individual hook settings for edits. The optional runtime dependency `node-pty` supports dashboard terminals.

## Architecture

```
src/cli/
  cli.ts              # CLI bootstrap, argv parsing handoff, command dispatch
  cli-parser.ts       # Argument parsing and command/flag normalization
  cli-handlers.ts     # Command dispatch and lazy handler loading
  cli-types.ts        # Parsed command and option types
  index.ts            # Library re-exports
  types.ts            # Cross-cutting shared types only
  constants.ts        # AUDIT_VERSION from package.json, getSkillNames() reads the workflow manifest
  paths.ts            # Path resolution utilities
  classify-state.ts   # Classify project setup state for prompt generation
  config/             # Configuration (index.ts, reader.ts, types.ts)
  detect/             # Agent and stack detection (agents.ts, project-stack.ts)
  facts/              # Fact extraction (orchestrator.ts, fs.ts, agent/, shared/)
  audit/              # Audit engine (audit.ts, checks, harness/, render.ts, provenance-types.ts, types.ts)
  manifest/           # Manifest reader and domain types (types.ts)
  quality/            # Quality engine and schema/skill-quality type modules
  prompt/             # Prompt generation: commit-guidance.ts, compose-setup.ts, compose-quality.ts, compose-quality-agent-report.ts, compose-quality-agent-setup.ts, compose-quality-artifact.ts, compose-quality-common.ts, compose-quality-focused.ts, learning-loop-context.ts
  server/             # Dashboard server modules:
                      #   dashboard.ts (bootstrap, dispatch, live reload)
                      #   dashboard-routes.ts (non-terminal HTTP handlers)
                      #   dashboard-terminal.ts (terminal HTTP/WebSocket wiring)
                      #   dashboard-assets.ts (HTML shell + asset loading)
                      #   setup-detect.ts, terminal.ts, types.ts
src/dashboard/        # Dashboard UI (views/, static assets)
src/hooks/            # TypeScript source for the Node.js hook runtime
workflow/
  setup/                      # Agent setup docs and shared setup references
  hooks/                      # Generated hook runtime and provider configuration templates
  security/                   # Packaged Semgrep rules and provenance
scripts/
  preflight-checks.sh  # Full preflight gate (shellcheck, tsc, tests, version, ADR)
  maintenance/         # Utility scripts (git-cleanup, scan-secrets, etc.)
test/
  unit/                # Unit tests
  integration/         # Integration tests
  contract/            # Contract tests
  smoke/               # Smoke tests
  fixtures/            # Test fixtures
```

## Commands

Run these checks from a goat-flow framework checkout. Installed target projects use their own configured toolchain commands.

```bash
npm run build          # tsc -> dist/
npm test               # runs the fast suite (node:test)
npm run typecheck      # CLI, dashboard and hooks
npm run audit          # node dist/cli/cli.js audit .

shellcheck --exclude=SC2001 scripts/*.sh scripts/maintenance/*.sh scripts/installers/*.sh
bash scripts/maintenance/check-shell-syntax.sh
bash scripts/preflight-checks.sh         # Full preflight gate

# CLI commands (from the framework checkout)
node --import tsx src/cli/cli.ts audit .                        # Validate setup correctness
node --import tsx src/cli/cli.ts audit . --harness              # AI harness completeness checks
node --import tsx src/cli/cli.ts install . --agent claude       # Copy/update system files
node --import tsx src/cli/cli.ts setup --agent claude           # Generate setup prompt
node --import tsx src/cli/cli.ts quality . --agent claude       # Generate quality-assessment prompt
```

See [Testing and verification](https://github.com/blundergoat/goat-flow/blob/d4da28d16025e1c617421a068fd98e1fb3402127/docs/coding-standards/testing.md) for focused runs, suite selection, and verification evidence.

## Conventions

- ESM throughout for CLI and server: `"type": "module"` in package.json, `NodeNext` module resolution. The dashboard is compiled separately by `tsconfig.dashboard.json`, which sets no module or moduleResolution, and its files are classic browser scripts sharing one script scope - see `frontend.md` (search: `classic browser scripts`)
- Use the emitted extension in relative imports, `.js` for `.ts` modules and `.mjs` for `.mts` hook modules.
- `node:test` + `node:assert/strict` for testing (not Jest, not Vitest)
- Strict TypeScript: `"strict": true` in tsconfig.json
- Avoid explicit `any`; use `unknown` and narrow. A load-bearing interop exception requires an inline ESLint suppression with a same-line rationale. Minimize `as` casts.
- Types are distributed by domain: CLI command types in `cli-types.ts`; audit types in `audit/types.ts`; and config, manifest, quality, and server types in `config/types.ts`, `manifest/types.ts`, `quality/*types.ts`, and `server/*types.ts`. Keep only genuinely cross-cutting types in `src/cli/types.ts`.
- AUDIT_VERSION lives in `src/cli/constants.ts`, derived from `package.json` at runtime (single source of truth)
- Set `goat-flow-skill-version` in skill frontmatter to the package version. The `Version consistency (shared script)` step in CI runs `npm run check-versions` to verify skills, references, hook runtimes and the manifest.
- `ReadonlyFS` interface for filesystem access - the auditor never writes to disk

## DO

- Run `npm run typecheck` after TypeScript changes. Count it once when `npm run check:touched` runs it for the same inputs.
- Run `shellcheck` after shell script changes
- Run `npm test` after touching `src/cli/` or `test/`
- Run `bash scripts/preflight-checks.sh` before considering work complete
- Write build checks as `BuildCheck` objects (id, name, scope, run) in `audit/check-goat-flow.ts` or `audit/check-agent-setup.ts`
- Write harness checks as `HarnessCheck` objects (id, name, concern, run) in `audit/harness/`
- Import AUDIT_VERSION from `constants.ts`, never hardcode

## DON'T

- Don't add unnecessary runtime dependencies (keep the dependency footprint minimal)
- Don't turn `src/cli/types.ts` into a catch-all; colocate domain types with their owning module and reserve the shared file for cross-cutting contracts
- Don't hardcode version strings (derive from package.json via constants.ts)
- Don't use hypothetical examples in docs - real incidents only, except explicitly labelled placeholder scenarios in shipped skills, skill references, and playbooks
- Don't reference removed ADR patterns (see `scripts/preflight-checks.sh` for the enforced list)
- Don't create `_modified`, `_new`, `_backup`, `_v2` file variants - modify files in-place

## Generated / Ignored

Never edit or commit: `dist/`, `node_modules/`, `.claude/projects/`, `.claude/worktrees/`, `.claude/settings.local.json`

## Ask First boundaries

Consult the active repository instruction file before editing. It owns the complete Ask First list, including hook source and generated copies. This document grants no approval.
