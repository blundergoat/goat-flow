---
goat-flow-reference-version: "1.22.0"
---
# Skill Playbooks

This directory holds **standalone playbooks for tools and capabilities available to coding agents** in this project. Each playbook is self-contained - no skill composes them in. They are loaded on-demand by skills (or by you) when a tool is named.

For shared meta-references inherited by goat-* skills (preamble on every invocation, conventions on full-depth), see the parent `skill-docs/` directory.

> **Illustrative examples below define shape only; they are not incident evidence.**

## How agents should use this directory

1. When the request names a tool or discipline (browser, screenshots, Cypress, Semgrep, bug tickets, changelog, release notes, logging/instrumentation, naming and placement, code comments, prose and writing style, or writing for agents), check this index for a matching playbook. For skill testing and hardening, load `skill-quality-testing.md` beside this README in the source tree or `../skill-quality-testing/README.md` in an installed project. Open the topical file its table names. Also check this index when the work touches a discipline's surface without naming it: editing `CHANGELOG.md`, release notes, README or `docs/` prose, PR/issue text, a GitHub Actions workflow, a learning-loop entry body, or a skill, playbook, or instruction file an agent reads.
2. Open the playbook. If it has an **Availability Check** section, run the exact `command -v <tool>` or equivalent it specifies before falling back.
3. Only after the availability check fails AND the playbook's fallback path also fails, declare the capability unavailable.

**Anti-pattern:** Searching only the harness tool list and declaring the capability unavailable when it returns no match. Check the playbook for project-local tools and fallbacks.

## Available playbooks

| Playbook | When to use | Tool / capability |
|---|---|---|
| [`ai-image-creation.md`](./ai-image-creation.md) | Art-directing, generating, editing, or reviewing AI images using a brief, visual references, and checks at the intended size and crop | An image tool or skill the harness lists, or an image integration the project documents |
| [`browser-use.md`](./browser-use.md) | One-off browser observation: load a URL, screenshot, click, inspect DOM, capture state mid-investigation | `browser-use` CLI, typically at `~/.local/bin/browser-use` |
| [`manual-test-gif.md`](./manual-test-gif.md) | Recording a requested GIF of an authorized browser action and its visible result | Python Playwright, FFmpeg and ffprobe |
| [`page-capture.md`](./page-capture.md) | Batch capture: visit N known pages, screenshot each, emit one MD record per page, for documentation, before/after evidence, or audit snapshots | Playwright (MCP / Node / Python tier), or `browser-use` CLI as a downgrade |
| [`cypress.md`](./cypress.md) | Requests naming Cypress or Cypress Cloud, Cypress Cloud run URLs, or editing or reviewing `*.cy.{js,jsx,ts,tsx}`, `cypress.config.*` or files under `cypress/` | Optional `cy-cloud` and `cypress` CLIs, manual review without them |
| [`observability.md`](./observability.md) | Instrumenting code with logs, metrics, span events, or trace context: severity, structured fields, naming, cardinality budget, sensitive-data rules, and the log-vs-metric decision | n/a (instrumentation discipline) |
| [`code-comments.md`](./code-comments.md) | Writing or editing source code: user-perspective doc comments, self-documenting names, context comments above branches/loops/null checks, null/empty tag meaning, journey anchors, TODO/FIXME/HACK markers, and concise comment cleanup | n/a (commenting discipline) |
| [`github-bug-issues.md`](./github-bug-issues.md) | Drafting a GitHub bug description or handing investigation findings to a developer | n/a (bug reporting discipline) |
| [`ticket-notes.md`](./ticket-notes.md) | Drafting ticket notes for kick-off (KO), a developer update, walk-through (WT), a post-deploy plan or result, or a review comment summarising a saved review | n/a (ticket notes) |
| [`answering-review-comments.md`](./answering-review-comments.md) | Addressing automated comments on your own pull request: verify each claim, apply approved local fixes, and report a disposition per comment | n/a (review feedback) |
| [`gruff-code-quality.md`](./gruff-code-quality.md) | Running `gruff-go`, `gruff-rs`, `gruff-ts`, `gruff-php`, or `gruff-py`; triaging findings and verifying analyzer-driven cleanup without low-value comments or suppressions | gruff CLI family |
| [`semgrep.md`](./semgrep.md) | Proposing a local Semgrep scan, importing a Semgrep JSON report, or reviewing and saving its leads during a security assessment | Semgrep CE through the goat-flow security command; scans run on Linux and WSL2 only |
| [`gitleaks.md`](./gitleaks.md) | Proposing a local Gitleaks scan of files or Git history, importing a Gitleaks JSON report, or reviewing and saving its leads during a security assessment | Gitleaks 8.x through the goat-flow security command; scans run on Linux and WSL2 only |
| [`security-regression-testing.md`](./security-regression-testing.md) | Writing a proof-of-fix test for a verified security finding after the user asks for a fix: synthetic roles and tenants, permitted and denied outcomes, no unintended state change, failing first; or planning an opt-in, report-only security scan in CI | n/a (security proof-of-fix discipline) |
| [`passive-runtime-evidence.md`](./passive-runtime-evidence.md) | Reviewing a HAR file, proxy log, test trace or ZAP report the owner already produced during a security assessment, without starting a crawl, ZAP scan or active scan | n/a (reading existing runtime evidence) |
| [`dependabot.md`](./dependabot.md) | Reviewing a Dependabot alert or queue and drafting recommendations for the maintainer | Supplied evidence or approved read-only GitHub access |
| [`vulnerability-report-triage.md`](./vulnerability-report-triage.md) | Triaging external vulnerability reports, preparing a confidential engineering handoff or drafting private replies | n/a (read-only review of supplied summaries) |
| [`security-incident-handoff.md`](./security-incident-handoff.md) | Preparing a private handoff for a suspected security incident or checking evidence of containment and recovery | n/a (supplied, sanitised summaries only) |
| [`actionlint.md`](./actionlint.md) | Editing or reviewing a GitHub Actions workflow (`.github/workflows/*.yml` or `.github/workflows/*.yaml`), or a request that names actionlint; other YAML is out of scope | Optional `actionlint` CLI; manual review without it |
| [`hook-policy-testing.md`](./hook-policy-testing.md) | Verifying dangerous-shell or native Git policy, paired blocked/allowed grammar, shared-runtime parity, and separate registrations after hook changes | Both policy entrypoints' `--self-test` and `--check` |
| [`naming-and-placement.md`](./naming-and-placement.md) | Choosing or reviewing where code belongs and what symbols should be called: responsibility-first placement, truthful role/cardinality/time claims, guard legitimacy, and verification | n/a (naming and placement discipline) |
| [`changelog.md`](./changelog.md) | Writing or editing `CHANGELOG.md`: Keep a Changelog categories, SemVer alignment, breaking-change markers and migration paths, write-at-commit vs write-at-release cadence, version-surface sync | n/a (changelog discipline) |
| [`release-notes.md`](./release-notes.md) | Writing a per-release narrative for end users (GitHub release body, blog post, email, in-app banner, social): theme identification, user-impact lens, inverted-pyramid structure, multi-surface consistency. Derives from `changelog.md` | n/a (release-notes discipline) |
| [`skill-playbook-authoring-sync.md`](./skill-playbook-authoring-sync.md) | Adding or materially editing a built-in playbook while keeping source/install mirrors, discovery, audit registration, and manifest ownership aligned | n/a (playbook-authoring discipline) |
| [`test-selection.md`](./test-selection.md) | Creating, changing, reviewing, consolidating, moving, or pruning tests: value gate, coverage overlap, trustworthy level, dispositions, and mutation handoff | n/a (test-selection discipline) |
| [`writing-human-facing-prose.md`](./writing-human-facing-prose.md) | Starting any human-read prose edit: compact correctness router, scope and source gates, meaning and precision protection, objective sibling triggers, minimum pass, and early stop. Exempts agent-read control text, plan mechanics, tables, and code | n/a (prose-style discipline) |
| [`writing-sentence-diagnostics.md`](./writing-sentence-diagnostics.md) | After the writing core identifies sentence-level reader cost: actor choice, reader knowledge, assistant voice, residue, punctuation, social meaning, and non-authorizing lexical or rhythm signals | n/a (sentence-diagnostic discipline) |
| [`writing-structure-diagnostics.md`](./writing-structure-diagnostics.md) | After the writing core identifies document-level assembly defects: duplicate representations, append seams, compound entries, parallel lists, causal order, padded triads, and chronology | n/a (structure-diagnostic discipline) |
| [`agent-instruction-files.md`](./agent-instruction-files.md) | Reviewing, shortening or fixing `AGENTS.md` or `CLAUDE.md`. Check commands, approval rules, scoped instructions and differences between agents. | n/a (project instruction review) |
| [`writing-agent-facing-instructions.md`](./writing-agent-facing-instructions.md) | Creating or editing text an agent executes from: a skill, playbook, shared preamble or conventions file, instruction file, hook message, or README discovery row. Owns the two loads, pointer wording, the information ladder, completion criteria, leading words, negation, and pruning; the agent-read complement to `writing-human-facing-prose.md`'s exemption | n/a (agent-document authoring discipline) |
| [`writing-fidelity-audit.md`](./writing-fidelity-audit.md) | Substantive recomposition or derivation with distinct claims, or unresolved fidelity: source-visible two-way meaning review; routine corrections and unchanged prose do not automatically trigger it | n/a (fidelity discipline) |

For other dependency advisories and infrastructure checks, follow the project’s own review or CI process. Semgrep and Gitleaks cover source patterns and exposed credentials.

## Optional tools

goat-flow works without Semgrep CE, Gitleaks and actionlint. Installing or upgrading goat-flow never checks, installs or updates them, and none needs an account. Without the two scanners, goat-security still reviews code by reading it and can import a report produced elsewhere. Without actionlint, agents review workflow files by hand.

Agents never install, update or remove these tools. Give the user the choices below instead.

| Tool | When it matters | Supported | Install without an account |
|---|---|---|---|
| Semgrep CE | Local source-pattern leads during a security review | `>=1.128.0 <2.0.0`, installed by `uv` or `pipx` | `uv tool install semgrep` or `pipx install semgrep` |
| Gitleaks | Local leaked-credential leads in files or Git history | `>=8.30.0 <9.0.0`, installed outside the project by the user or root; history scans also need a root-owned `/usr/bin/git` | A release archive from `github.com/gitleaks/gitleaks/releases`, checked against its checksums file |
| actionlint | Mistakes in GitHub Actions workflow files | No set range, because goat-flow never runs it | A release archive from `github.com/rhysd/actionlint/releases`, checked against its checksums file |

Semgrep and Gitleaks scans run only on Linux and WSL2 with `bwrap`, `prlimit` and `flock`. On macOS and Windows, preview, import and report still work.

- **Install:** use the command or archive in the table, then run `goat-flow security tools .` and confirm that the tool's `state` is `available` and the sandbox is `present`. A scan needs both. That command covers the two scanners only; for actionlint, run `actionlint -version`.
- **Update:** run `goat-flow security tools .` first. It reads the installed `version` and the `supportedVersions` this release accepts without starting the tool. To change release, pick one inside `supportedVersions`, install it with the same installer, then run the command again to confirm. For actionlint, replace it with another release and run `actionlint -version` again.
- **Skip:** change nothing. That scanner's scans stay unavailable, and the review continues by reading code or importing a report. Without actionlint, agents follow **Manual review** in `actionlint.md`.

A goat-flow upgrade can change the supported ranges; this section always shows the installed release's ranges. If an upgrade excludes the local version, the next `tools`, preview or run shows that version beside the new range. If goat-flow cannot read a version, it says compatibility is unknown and starts nothing.

## Adding a new playbook

Before adding or materially editing a built-in playbook, load
[`skill-playbook-authoring-sync.md`](./skill-playbook-authoring-sync.md). It owns
the frontmatter, first-H2, bundling, README, audit-registration, manifest, and
verification contract. Keep top-level progressive references below 3,000 body
words and add the discovery row above in both README mirrors.

## Admission checklist

Use the smallest artifact that fits the evidence:

| Candidate shape | Route to |
|---|---|
| First-class workflow with Step 0, modes, gates, or reports | goat-* skill |
| Tool or capability runbook loaded on demand | `.goat-flow/skill-docs/playbooks/<name>.md` |
| Shared doctrine every skill inherits | `.goat-flow/skill-docs/` |
| Real incident or permanent caution | `.goat-flow/learning-loop/lessons/` or `footguns/` |
| Short always-visible project rule | instruction file |
| Deterministic transform or validation | CLI/check/script |
| One-off or speculative advice | no new artifact yet |

## Why this index exists

Illustrative failure pattern: an agent asked to use browser-use searches only its harness tools, finds no browser MCP, and declares browser automation unavailable without checking the project-local wrapper.

This index plus a Router Table pointer prevents that error: agents read project-local capability playbooks before treating harness-tool absence as capability absence.
