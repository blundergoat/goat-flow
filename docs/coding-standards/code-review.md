# Code Review Standards

## Priority Order

1. **Correctness** - Does the code do what it claims? Do checks detect what they say?
   For findings about malformed input, run the input through the production parser or validator and check what reaches the affected code.
   [Review evidence lesson](../../.goat-flow/learning-loop/lessons/review-bot-evidence.md#lesson-reproduce-review-findings-through-the-production-parser-before-mutating-parsed-fixtures)
2. **Cross-references** - Do documentation paths resolve? Do setup check IDs match `check-goat-flow.ts` and `check-agent-setup.ts`?
3. **Consistency** - Same concept described the same way across files? Version strings in sync?
4. **Line budgets** - Instruction files under 125 target / 150 hard limit?

## Approval Criteria

All must pass before approving:

- `npm run typecheck` (tsc --noEmit) clean
- `npm run format:check` (Prettier check) clean
- The `gruff-ts` [warning ratchet](../../scripts/check-gruff-warning-ratchet.mjs) passes. Preflight runs this gate, and `npm run check:touched` runs it for TypeScript source changes.
- `npm test` passes
- `shellcheck` passes for every changed `.sh` file
- `bash scripts/preflight-checks.sh` passes
- No broken cross-references introduced (paths in docs, router tables, Ask First boundaries)
- Evidence cited in committed docs is traceable from a fresh clone.
  Replace local milestone IDs and references to ignored files with a summary of the observation and searchable anchors in committed files.
  [Evidence attribution lesson](../../.goat-flow/learning-loop/lessons/evidence-attribution.md#lesson-learning-loop-entries-must-not-name-milestones-or-gitignored-files)
- Version consistency: AUDIT_VERSION in `src/cli/constants.ts` matches `package.json`

## Anti-Patterns to Flag

- **Hypothetical examples in docs**: CLAUDE.md requires real incidents, never hypothetical. The one exception is an explicitly labelled placeholder scenario in a shipped skill, skill reference, or playbook, which defines consumer input/output shape and is never evidence
- **Duplicated content**: same instructions in both CLAUDE.md and a doc file (causes drift)
- **Generic Ask First boundaries**: template text like "auth, routing, deployment, API, DB" instead of actual project paths
- **Removed patterns**: references to removed ADR concepts (see `scripts/preflight-checks.sh` for the enforced list)
- **Hardcoded versions**: AUDIT_VERSION must derive from `package.json` via `constants.ts`
- **Explicit `any` types**: use `unknown` and narrow instead. A load-bearing dynamic-interop `any` is not a finding when it carries an inline ESLint suppression with a same-line `-- rationale` comment, which `conventions.md` (search: `interop exception`) and `frontend.md` (search: `dynamic-interop exception`) both permit
- **Missing .js in imports**: NodeNext requires `.js` extensions on relative imports

## Don't Nitpick

- Formatting owned by Prettier; run `npm run format:check` and do not hand-nitpick formatter-owned whitespace
- Markdown style variations (preflight does not lint markdown)
- Personal comment preferences; use `.goat-flow/skill-docs/playbooks/code-comments.md` for the repository's actual comment contract
- Test naming conventions (node:test is flexible on describe/it nesting)
