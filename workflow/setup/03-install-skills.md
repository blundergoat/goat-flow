# Step 03 - Install Skills

Install the 8 goat-flow skills (7 functional + 1 dispatcher) in the agent's skills directory.

## Pre-existing skills

If non-goat-prefixed skills exist (e.g., audit/, review/, preflight/), IGNORE them - they are the project's custom skills. Do not modify, delete, or merge them.

## Skills to install

Read the detailed templates in `workflow/skills/` (each skill is a directory containing `SKILL.md` and, for some skills, a nested `references/` subdir) before creating. Create or update these 8 skills in the agent's skills directory (see agent config file for path):

1. **goat-debug/SKILL.md** - Diagnosis-first debugging. Hypothesis tracking, recurrence checks. Includes investigate mode for code exploration.
2. **goat-review/SKILL.md** - Structured code review + quality audit. RFC 2119 severity, negative verification, footgun matching.
3. **goat-security/SKILL.md** - Threat-model-driven security assessment. Exploitability ranking, dependency auditing.
4. **goat-plan/SKILL.md** - Milestone planner and manager. Routes to read-only, small file-write, or full file-write mode by scope and authorization: authorized hotfix/small features get one or two compact milestone files, Standard+ gets an `ISSUE.md` overview plus milestones.
5. **goat-critique/SKILL.md** - Multi-perspective critique using sub-agent orchestration. Phases 1-5 plus mandatory Phase 5.5 meta-audit and Phase 5.6 outcome capture; 3 critique agents (risk, alternatives, fresh eyes), up to 3 conditional cross-exam agents, and 1 mandatory meta-agent. The host owns the lifecycle and human gates; spawned agents perform only their bounded roles.
6. **goat-qa/SKILL.md** - Testing gap analyser. Compares code changes against testing coverage to find undertested risks and misaligned test effort.
7. **goat-clarity/SKILL.md** - Bounded comment, documentation, naming, and private-placement remediation for one pull request, uncommitted files, or one or more folder or file paths.
8. **goat/SKILL.md** - Dispatcher. Routes natural language to the right skill. Required - audit checks for it (audit check: agent-skills).

## Requirements for each skill

Each SKILL.md MUST include:
- `goat-flow-skill-version:` in YAML frontmatter matching the current goat-flow version
- A trigger signal: either a `## When to Use` section or a `Use when ...` statement, which the frontmatter `description` satisfies. Both forms are accepted; do not add a redundant heading to a skill that already carries the statement
- Sections: Step 0 / Gather Context, Process with phased steps, Constraints, Output Format

**Exception:** The dispatcher (`goat/SKILL.md`) uses `How It Works` and has no Output Format section. The validator accepts this.

**IMPORTANT: Install skills VERBATIM from the templates. Do NOT adapt, compress, rewrite, or remove any sections.** Copy `SKILL.md` plus any `references/*.md` files listed under that skill, and delete any stale Markdown files in that skill's `references/` directory that are no longer listed in `workflow/manifest.json` `skills.references`. Skills are the same for every project - project-specific context comes from the instruction file, `.goat-flow/learning-loop/footguns/`, `.goat-flow/learning-loop/lessons/`, and any optional local instruction files the project already has. Cutting or rewriting skill content causes more damage than generic examples ever will.

## Shared meta references

Install the meta references from `workflow/skills/reference/`:
- `.goat-flow/skill-docs/README.md` from `workflow/skills/reference/README.md` - meta references index
- `.goat-flow/skill-docs/skill-preamble.md` from `workflow/skills/reference/skill-preamble.md` - essential preamble read on every skill invocation
- `.goat-flow/skill-docs/skill-conventions.md` from `workflow/skills/reference/skill-conventions.md` - full conventions reference read only on full-depth invocations

## Standalone playbooks

Install the playbook pack from `workflow/skills/playbooks/`:
- `.goat-flow/skill-docs/playbooks/README.md` from `workflow/skills/playbooks/README.md` - index for tool/capability playbooks and availability-check discipline
- `.goat-flow/skill-docs/playbooks/ai-image-creation.md` from `workflow/skills/playbooks/ai-image-creation.md` - art direction, generation, editing, and visual review
- `.goat-flow/skill-docs/playbooks/browser-use.md` from `workflow/skills/playbooks/browser-use.md` - browser evidence capture reference used when tasks involve URLs, local HTML, screenshots, localhost pages, or rendered UI
- `.goat-flow/skill-docs/playbooks/changelog.md` from `workflow/skills/playbooks/changelog.md` - changelog writing discipline for Keep a Changelog, SemVer, breaking markers, and version-surface sync
- `.goat-flow/skill-docs/playbooks/code-comments.md` from `workflow/skills/playbooks/code-comments.md` - inline comment, docstring, TODO/FIXME/HACK, and annotation discipline
- `.goat-flow/skill-docs/playbooks/github-bug-issues.md` from `workflow/skills/playbooks/github-bug-issues.md` - GitHub bug descriptions and investigation handoffs
- `.goat-flow/skill-docs/playbooks/ticket-notes.md` from `workflow/skills/playbooks/ticket-notes.md` - Ticket notes and review summaries
- `.goat-flow/skill-docs/playbooks/answering-review-comments.md` from `workflow/skills/playbooks/answering-review-comments.md` - triaging automated comments on the author’s pull request
- `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` from `workflow/skills/playbooks/gruff-code-quality.md` - gruff analyzer triage, remediation, and verification discipline
- `.goat-flow/skill-docs/playbooks/hook-policy-testing.md` from `workflow/skills/playbooks/hook-policy-testing.md` - deny-hook policy, source/install parity, and central agent-registration verification
- `.goat-flow/skill-docs/playbooks/naming-and-placement.md` from `workflow/skills/playbooks/naming-and-placement.md` - responsibility-first placement, truthful naming, guard classification, and verification discipline
- `.goat-flow/skill-docs/playbooks/observability.md` from `workflow/skills/playbooks/observability.md` - instrumentation discipline for logs, metrics, spans, trace context, and sensitive-data rules
- `.goat-flow/skill-docs/playbooks/manual-test-gif.md` from `workflow/skills/playbooks/manual-test-gif.md` - recording a requested GIF of a browser test
- `.goat-flow/skill-docs/playbooks/manual-test-gif-capture.py` from `workflow/skills/playbooks/manual-test-gif-capture.py` - the recorder script that playbook runs
- `.goat-flow/skill-docs/playbooks/page-capture.md` from `workflow/skills/playbooks/page-capture.md` - batch page capture reference for multi-page browser evidence workflows
- `.goat-flow/skill-docs/playbooks/cypress.md` from `workflow/skills/playbooks/cypress.md` - investigating Cypress Cloud runs, running specs locally and reviewing tests
- `.goat-flow/skill-docs/playbooks/release-notes.md` from `workflow/skills/playbooks/release-notes.md` - per-release narrative discipline derived from the changelog source of truth
- `.goat-flow/skill-docs/playbooks/semgrep.md` from `workflow/skills/playbooks/semgrep.md` - local Semgrep scans, imported reports and lead review for goat-security
- `.goat-flow/skill-docs/playbooks/gitleaks.md` from `workflow/skills/playbooks/gitleaks.md` - local Gitleaks secret scans of files and history, imported reports and lead review for goat-security
- `.goat-flow/skill-docs/playbooks/security-regression-testing.md` from `workflow/skills/playbooks/security-regression-testing.md` - proof-of-fix tests for verified security findings: synthetic roles and tenants, permitted and denied outcomes for goat-security
- `.goat-flow/skill-docs/playbooks/passive-runtime-evidence.md` from `workflow/skills/playbooks/passive-runtime-evidence.md` - reading runtime captures and ZAP reports the owner already produced, without crawling or active scans for goat-security
- `.goat-flow/skill-docs/playbooks/dependabot.md` from `workflow/skills/playbooks/dependabot.md` - reviewing Dependabot alerts and drafting recommendations without changing GitHub
- `.goat-flow/skill-docs/playbooks/vulnerability-report-triage.md` from `workflow/skills/playbooks/vulnerability-report-triage.md` - triaging external vulnerability reports privately and drafting replies without sending them
- `.goat-flow/skill-docs/playbooks/security-incident-handoff.md` from `workflow/skills/playbooks/security-incident-handoff.md` - preparing a private incident handoff and checking evidence for recovery
- `.goat-flow/skill-docs/playbooks/actionlint.md` from `workflow/skills/playbooks/actionlint.md` - checking GitHub Actions workflow files with optional actionlint, or by hand without it
- `.goat-flow/skill-docs/playbooks/skill-playbook-authoring-sync.md` from `workflow/skills/playbooks/skill-playbook-authoring-sync.md` - built-in playbook shape, source/install enrollment, discovery, and verification contract
- `.goat-flow/skill-docs/playbooks/test-selection.md` from `workflow/skills/playbooks/test-selection.md` - value-led test selection, placement, disposition, and mutation-handoff discipline
- `.goat-flow/skill-docs/playbooks/agent-instruction-files.md` from `workflow/skills/playbooks/agent-instruction-files.md` - reviewing and improving AGENTS.md and CLAUDE.md
- `.goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md` from `workflow/skills/playbooks/writing-agent-facing-instructions.md` - authoring discipline for agent-read documents: skills, playbooks, shared preamble/conventions, instruction files, hook messages, and README discovery rows
- `.goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md` from `workflow/skills/playbooks/writing-sentence-diagnostics.md` - sentence-level reader-cost diagnostics after the writing core identifies an objective trigger
- `.goat-flow/skill-docs/playbooks/writing-structure-diagnostics.md` from `workflow/skills/playbooks/writing-structure-diagnostics.md` - document-level assembly diagnostics before sentence work
- `.goat-flow/skill-docs/playbooks/writing-fidelity-audit.md` from `workflow/skills/playbooks/writing-fidelity-audit.md` - source-visible meaning review for substantive recomposition or derivation with distinct claims, or unresolved fidelity
- `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` from `workflow/skills/playbooks/writing-human-facing-prose.md` - compact correctness and routing owner for human-read prose, with agent-read control text explicitly exempt
- `.goat-flow/skill-docs/skill-quality-testing/README.md` from `workflow/skills/playbooks/skill-quality-testing.md` - short index for skill authoring and hardening
- `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` from `workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md` - RED/GREEN/REFACTOR and pressure-test methodology
- `.goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md` from `workflow/skills/playbooks/skill-quality-testing/adversarial-framing.md` - review-class skill hardening patterns
- `.goat-flow/skill-docs/skill-quality-testing/deployment.md` from `workflow/skills/playbooks/skill-quality-testing/deployment.md` - deployment checklist and reference-pack budget rules

The manifest installs goat-clarity's `references/target-scope-and-evidence.md` and `references/receipt-evidence.md` with the skill in each selected agent root. Keep both references beside SKILL.md.

## Gitignore exception check (load-bearing for git tracking)

The skill-doc, hook, learning-loop, and plan anchor files are copied to disk by the installer, but `.goat-flow/.gitignore` ignores everything (`*`) by default and re-includes committed surfaces with `!` exceptions. Older installs may be missing the current `!learning-loop/`, `!skill-docs/`, `!hooks/`, or `!plans/` exception lines, so installed files can exist locally but stay hidden from git.

Check both exceptions for each directory after install. The audit checks the full list and order.

```bash
for dir in learning-loop skill-docs hooks plans; do
  grep -Fx '!'"$dir/" .goat-flow/.gitignore
  grep -Fx '!**/'"$dir/**" .goat-flow/.gitignore
done
```

If the file is missing or any rules differ, inspect `goat-flow install . --agent <id> --dry-run`. For `local-preserved`, compare the local rules with `workflow/setup/reference/goat-flow-gitignore` and reconcile the differences with the owner. For `missing`, `both-changed` or `unmanaged`, check whether the installer allows a repair. Show the proposed change and obtain approval before using `--force-path .goat-flow/.gitignore`. Recheck `goat-flow-gitignore` with `goat-flow audit . --agent <id>` and review newly visible files before staging.

## Report stale cross-agent skills

After installing canonical skills for the current agent, check other agents' skill directories for stale goat-flow skill names. For Claude: check `.agents/skills/`, `.github/skills/`. For Codex: check `.claude/skills/`, `.github/skills/`. For Antigravity: check `.claude/skills/`, `.github/skills/`. For Copilot: check `.claude/skills/`, `.agents/skills/`. Do NOT check the current agent's own skill directory here - that was handled during installation above. Stale names to look for (manifest `skills.stale_names`):

`goat-audit`, `goat-investigate`, `goat-onboard`, `goat-reflect`, `goat-resume`, `goat-preflight`, `goat-research`, `goat-simplify`, `goat-refactor`, `goat-context`, `goat-sbao`, `goat-test`

Do NOT delete or edit them: this setup configures one agent, and another agent's skills and instruction file stay unchanged. List each stale directory found, and each reference to it in that agent's instruction file (`AGENTS.md`, `CLAUDE.md`, `.github/copilot-instructions.md`), in the setup summary as cleanup for the user to approve or for that agent's own setup run.

Never report non-goat-prefixed skills (e.g., `audit/`, `review/`, `migration-debug/`) as stale - those are the project's custom skills.

## Version check

After installing, verify each SKILL.md frontmatter has the correct `goat-flow-skill-version` key. Compare against the version in any `workflow/skills/` template frontmatter. Mismatched versions will cause the auditor to flag them.

## Reference pack pruning

The installer prunes stale per-skill Markdown reference files automatically before copying the current manifest-listed files. For manual setup or recovery, compare each installed goat skill's `references/*.md` files against `workflow/manifest.json` `skills.references`; delete installed Markdown references that are not listed. This is required for upgrades where references were merged or renamed between releases.

---

**Verification gate:**
- [ ] All 8 skill files exist in the agent's skills directory
- [ ] goat/SKILL.md (dispatcher) exists
- [ ] All 8 skills have matching `goat-flow-skill-version` tags
- [ ] No installed goat skill has unlisted stale `references/*.md` files
- [ ] `.goat-flow/skill-docs/README.md` exists
- [ ] `.goat-flow/skill-docs/skill-preamble.md` exists
- [ ] `.goat-flow/skill-docs/skill-conventions.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/README.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/ai-image-creation.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/browser-use.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/changelog.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/code-comments.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/github-bug-issues.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/ticket-notes.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/answering-review-comments.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/hook-policy-testing.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/naming-and-placement.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/observability.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/manual-test-gif.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/manual-test-gif-capture.py` exists
- [ ] `.goat-flow/skill-docs/playbooks/page-capture.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/cypress.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/release-notes.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/semgrep.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/gitleaks.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/security-regression-testing.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/passive-runtime-evidence.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/dependabot.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/vulnerability-report-triage.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/security-incident-handoff.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/actionlint.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/skill-playbook-authoring-sync.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/test-selection.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/agent-instruction-files.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/writing-sentence-diagnostics.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/writing-structure-diagnostics.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/writing-fidelity-audit.md` exists
- [ ] `.goat-flow/skill-docs/playbooks/writing-human-facing-prose.md` exists
- [ ] `.goat-flow/skill-docs/skill-quality-testing/README.md` exists
- [ ] `.goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md` exists
- [ ] `.goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md` exists
- [ ] `.goat-flow/skill-docs/skill-quality-testing/deployment.md` exists
- [ ] `.goat-flow/.gitignore` contains `!learning-loop/` and `!**/learning-loop/**` exceptions
- [ ] `.goat-flow/.gitignore` contains `!skill-docs/` and `!**/skill-docs/**` exceptions
- [ ] `.goat-flow/.gitignore` contains `!hooks/` and `!**/hooks/**` exceptions
- [ ] `.goat-flow/.gitignore` contains `!plans/` and `!**/plans/**` exceptions
- [ ] Instruction file router table references the skills directory

**Progress marker:** Append one line to the shared setup session log:
- `Step 03 complete: 8 skills installed`

NEXT: proceed to `04-architecture-code-map.md`
