# Testing

The test suite uses Node's built-in test runner (`node:test` + `node:assert`). No external test framework.

## Running tests

```bash
npm test                          # Fast suite; excludes slow, dashboard, and perf tests
npm run test:slow                 # Builds first, then the slow suite at concurrency 1
npm run test:full                 # Fast then slow; run this before a release
npm run typecheck                 # Type-check src/cli and src/dashboard
npm run check:touched             # Read-only static checks selected by changed paths
npx eslint src/cli src/dashboard  # Lint
bash scripts/preflight-checks.sh  # Full preflight gate: typecheck, lint, npm test and repository checks; not test:slow or check:touched
```

`npm test` is not the whole suite. `scripts/run-tests.mjs` routes integration,
dashboard, audit-drift, and a few known-heavy unit files to `test:slow` so local
iteration stays quick. A change that touches the dashboard server, the installer,
or drift detection is only covered once `test:slow` has run.

Run `npm run build` before you run `test/integration/hook-interface-outcomes.test.ts` directly.
The test compares the CLI and dashboard by starting a server that reads `dist/dashboard/index.html`.
`npm run test:slow` builds the dashboard first. `npm run test:slow:ci` expects the build to exist.

`npm run check:touched` reads working-tree content for staged, unstaged and
untracked changes against HEAD; it does not independently certify staged bytes.
Deleted paths and both rename paths still select project checks. Prettier and
ESLint receive existing files in their configured scope. Source TypeScript changes
also run both TypeScript projects and the whole-repository Gruff warning ratchet;
package/configuration changes trigger typechecking. Guidance changes run the
contract suite (including word budgets) and `stats --check`.

The command also checks changed UTF-8 text for invisible controls, excluding
generated and binary content. It preserves leading BOMs, visible Unicode, emoji
and joining characters; intentional controls in fixtures must use source escapes
or `String.fromCodePoint`. Each check reports PASS, FAIL or SKIP and elapsed time.
Any failure exits 1, and no check autofixes files. Guidance checks may take longer
than ordinary source checks. Owning test suites and full preflight remain required;
Knip runs in preflight. The full trigger table is in `scripts/check-touched.mjs`.

## Saved skill checks

Before a release or after changing skill guidance, maintainers can run sixteen
saved cases on demand from a native Codex session. The seven cases without
`"harness": "codex"` in their `case.json` also run from a native Claude session.

- `critique-handback`, `intake-question-shape`, `existing-plan-check` and `interview-routing`
- `qa-analysis-only` and `qa-required-failure`
- `qa-scenario-estimates`
- `debug-rounding-gate`, `debug-regression-proof`, `plan-blocked-milestone` and `plan-timing-closeout`
- `review-staged-authority`, `review-staged-clean` and `clarity-cited-comment`
- `author-review-comments`
- `security-trusted-policy`

The security case reads a policy from a pinned commit available in the local checkout.
Live runs stay outside CI. Follow the [saved skill check instructions](evals/README.md).

## Test structure

Tests live in `test/` with subdirectories:

- `unit/` - config reader, CLI parsing, manifest, hooks, plans, learning loop, and the `audit-command/`, `audit-harness/`, `skill-quality/`, and `dashboard-terminal-launch/` groups
- `integration/` - audit build and quality runs, installer round-trips, drift detection, deny-policy enforcement, and the dashboard HTTP/WebSocket API
- `contract/` - cross-surface consistency: skill hardening per skill, command phrasing, ADR-023 word budgets, coding-standard drift, and the local-data contract
- `smoke/` - dashboard and terminal export surfaces plus the session concurrency cap
- `fixtures/` - test data for isolated check evaluation

## What the tests guard

- Audit output has no scan references
- Step 06 references audit (not scanner)
- package.json version matches AUDIT_VERSION
- SKILL_NAMES matches manifest.json canonical skills
- Build check IDs are unique
- Quality checks cover all 5 harness concerns
- manifest.json paths use .goat-flow/ prefix
- Skill templates do not reference workflow/ in install sections
- Build/quality checks produce correct results on healthy and broken projects
- Config reader handles valid YAML, invalid YAML, and missing files
- CLI parsing: audit is default, scan is rejected, removed flags rejected
- Quality prompt generates non-empty output with required sections
