---
category: workflow
last_reviewed: 2027-01-02
---

## Pattern: Phase-boundary PR template for oversize work

**Context:** A change exceeds practical review size (roughly 3,000 lines or 20+ files, or GitHub's "exceeds 20,000 lines" Copilot cap), a reviewer asks to chunk it, two unrelated concerns land together, or a CodeQL or Copilot finding count swamps the diff.

**Approach:** Split into a sequence of phase-boundary PRs (foundation, hardening, automation, polish). Each PR body carries three sections: what is in this PR (scope, features, line and file count); what is explicitly not in it, with each deferred item naming its destination PR and a one-line reason; and the manual contract until automation lands, meaning any instruction-file edits that tell agents to invoke a primitive by hand until the driver PR ships. Link the full phase plan from the first PR; later PRs repeat the structure with a shrinking deferred list.

**Evidence (EXTERNAL_REFERENCE):** awslabs/cli-agent-orchestrator #179 was split into eight phase-boundary PRs starting at #245; the structure made per-phase review possible where the monolith was unreviewable.

## Pattern: Deny-rule grammar matrix before mirror fanout

**Context:** Adding or changing a deny hook rule for an external CLI with subcommands, inherited flags, or pipeline use.

**Approach:** Before you generate the hook runtime, write paired block and allow tests that cover the command grammar, not only the incident command. For each recognised option record whether it stands alone, consumes the next value, accepts an attached short value, or accepts an equals value, and verify that table against the installed CLI's `--help` or manual before coding. Cover direct forms, flags before and after subcommands, short forms, supported wrappers, pipeline consumers, API write methods, and read-only controls; probe overlapping short and long options directly. Edit the rule in `src/hooks/`, then run `npm run generate:hook-runtime`, which writes the framework and installed copies. In the goat-flow repository, run both framework guards with `--self-test=full`. Then run both installed guards with `--self-test=smoke`; an installed project holds only the smoke set, so `--self-test=full` exits 1 there. `.goat-flow/skill-docs/playbooks/hook-policy-testing.md` (search: `Changing the rules`) has the commands. ShellCheck applies only to Bash files.

**Evidence (ACTUAL_MEASURED, 2026-08-10):** In the Bash guard, GNU Parallel's `--halt` was first treated as a standalone flag although the manual defines a required value, and a Bash short-option glob shadowed `--rcfile`; ShellCheck exposed the overlap, and direct probes showed the first correction still missed `-c` and `-cl`. Anchors: `src/hooks/policy-words.mts` (search: `--halt`), `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/patterns-shell.sh` (search: `A short option bundle containing`), `workflow/hooks/deny-dangerous/corpus.json` (search: `parallel halt value before`).

## Pattern: Dry-run readiness belongs beside the command

**Context:** A command can write files, launch terminals, mutate harness config, or ask an agent to act.

**Approach:** Give the command its own dry-run or readiness output. Share the admission checks and planning code with execution so the preview identifies the same blockers and remedies. List the exact paths and actions, and name any work the preview leaves out. Keep secrets, raw prompts, scrollback and file contents out of the report.

In `src/cli/install-command.ts` (search: `async function installManagedFiles`, `function dryRunInstallPreview`), preview and apply use the same plan and overwrite authority. The dry run returns before installer writes. See `test/integration/setup-install-preview.test.ts` (search: `blocks a changed template over a local edit until the user supplies force`) for both outcomes.

That preview does not cover everything. It omits the old skill folders that `--clean-deprecated` removes and the path moves from versions before 1.9: `docs/cli.md` (search: `deprecated skill folders`). The code for both is in `src/cli/installer/apply.ts` (search: `if (!options.upgrade) migrateInstallerDirectories`) and `src/cli/installer/apply.ts` (search: `if (options.cleanDeprecated)`).

The learning-loop scaffold also checks the proposed entry before writing in `src/cli/learn-scaffold.ts` (search: `Dry-run performs every check above`).

## Pattern: Skill-playbook structural template

**Context:** Authoring a new playbook under `workflow/skills/playbooks/` (source) and `.goat-flow/skill-docs/playbooks/` (installed copy).

**Approach:** Do not draft from memory of an older playbook; the shape is owned and enforced elsewhere. Read `docs/coding-standards/playbook-authoring.md` (search: `## Required shape`) for the frontmatter, the rule that `## Availability Check` is the first H2, the word limits and the main-path-first order. Two contract tests enforce it: `test/unit/playbook-contract.test.ts` (search: `fails when Availability Check is not the first H2`) and, for discipline playbooks, the `## Project Authority` requirement in `test/contract/playbook-precedence-doctrine.test.ts` (search: `AUTHORITY_PLAYBOOKS`). Then change every place in that guide's table (search: `Add, rename or remove a playbook`). `.goat-flow/learning-loop/footguns/lockstep-surfaces.md` (search: `Adding a skill-playbook requires lock-step updates`) records what went wrong when a place was missed. The most common defect is a playbook without an Availability Check.

## Pattern: Gruff docs cleanup is a tight analyzer loop

**Context:** Fixing `gruff-ts` documentation findings by adding maintainer comments, especially `docs.missing-*`, `docs.magic-threshold-without-rationale`, `docs.missing-error-behavior-doc`, or `docs.missing-why-for-complex-code`.

**Approach:** Read `.goat-flow/skill-docs/playbooks/code-comments.md`, patch one file or cohesive cluster, then rerun `npx gruff-ts analyse <path>`. Treat remaining docs findings as comment-quality feedback; use analyzer-recognised words for error behaviour, complexity rationale, thresholds, and side-effect boundaries.
