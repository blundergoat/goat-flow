---
goat-flow-reference-version: "1.22.0"
---
# Skill Playbooks

Each playbook covers one tool or one kind of work, such as taking a screenshot or writing a changelog. Some goat-* skills open the ones they need, and any agent can open one directly.

For shared meta-references inherited by goat-* skills (preamble on every invocation, conventions on full-depth), see the parent `skill-docs/` directory.

> **Illustrative examples in these playbooks show a format. They are not incident evidence.**

## How to use this index

1. Find the row for the tool you were asked to use or the file you are about to change. The request does not have to name it. Editing `CHANGELOG.md`, a README, a test or a GitHub Actions workflow is enough.
2. Open the playbook and follow its **Availability Check** first.
3. Call a tool unavailable only after that check and the playbook's fallback have both failed. Do not rely on the harness tool list alone. Many of these tools are ordinary commands, sometimes in `~/.local/bin/`.

For skill testing and hardening, load `skill-quality-testing.md` beside this README in the source tree or `../skill-quality-testing/README.md` in an installed project. Open the topical file its table names.

## Available playbooks

### Browser and testing

| Playbook | Open it when | Needs |
|---|---|---|
| [`browser-use.md`](./browser-use.md) | You need to look at a page: open a URL, take a screenshot, click, read the DOM or check what is on screen | `browser-use` CLI, usually at `~/.local/bin/browser-use` |
| [`page-capture.md`](./page-capture.md) | You need a screenshot and a short record for each of several known pages, for docs, before-and-after evidence or an audit | Playwright (MCP, Node or Python), or `browser-use` as a fallback |
| [`manual-test-gif.md`](./manual-test-gif.md) | Someone asks for a GIF of a browser action and its result | Python Playwright, FFmpeg and ffprobe |
| [`cypress.md`](./cypress.md) | The request names Cypress or Cypress Cloud or gives a Cypress Cloud run URL, or you edit or review `*.cy.{js,jsx,ts,tsx}`, `cypress.config.*` or files under `cypress/` | Optional `cy-cloud` and `cypress` CLIs |
| [`test-selection.md`](./test-selection.md) | You create, change, review, move or remove tests, or decide whether a change needs one | Nothing |
| [`ui-ux-design.md`](./ui-ux-design.md) | You plan, build, simplify, review or test a web UI, from a label to a whole journey. Skip it for capture alone | Nothing |

### GitHub and releases

| Playbook | Open it when | Needs |
|---|---|---|
| [`github-bug-issues.md`](./github-bug-issues.md) | You write a GitHub bug description or hand an investigation to a developer | Nothing |
| [`answering-review-comments.md`](./answering-review-comments.md) | You deal with automated review comments on your own pull request | Optional `gh` |
| [`ticket-notes.md`](./ticket-notes.md) | You write ticket notes: kick-off (KO), developer update, walk-through (WT), post-deploy plan or result, or a review comment that sums up a saved review | Nothing |
| [`changelog.md`](./changelog.md) | You write or edit `CHANGELOG.md` | Nothing |
| [`release-notes.md`](./release-notes.md) | Writing or reviewing release notes for end users (GitHub release body, blog post, email, in-app banner, social): GitHub release template, one-line highlights, breaking changes, upgrade steps, draft check, multi-surface consistency. Derives from `changelog.md` | n/a (release-notes discipline) |
| [`actionlint.md`](./actionlint.md) | You edit or review a GitHub Actions workflow (`.github/workflows/*.yml` or `.github/workflows/*.yaml`), or the request names actionlint. Other YAML is out of scope | Optional `actionlint` CLI |

### Code

| Playbook | Open it when | Needs |
|---|---|---|
| [`code-comments.md`](./code-comments.md) | You write or change source code: doc comments, comments above branches and loops, TODO/FIXME/HACK markers and comment cleanup | Nothing |
| [`naming-and-placement.md`](./naming-and-placement.md) | You name something, or choose or review where code belongs | Nothing |
| [`gruff-code-quality.md`](./gruff-code-quality.md) | You run `gruff-go`, `gruff-rs`, `gruff-ts`, `gruff-php` or `gruff-py`, or fix what they report | The gruff CLI for that language |
| [`observability.md`](./observability.md) | You add or review logs, metrics, traces or span attributes, or choose between them | Nothing |

### Security

| Playbook | Open it when | Needs |
|---|---|---|
| [`semgrep.md`](./semgrep.md) | You propose a local Semgrep scan, import a Semgrep JSON report, or review its leads | Semgrep CE through the goat-flow security command. Scans run on Linux and WSL2 only |
| [`gitleaks.md`](./gitleaks.md) | You propose a local Gitleaks scan of files or Git history, import a Gitleaks JSON report, or review its leads | Gitleaks 8.x through the goat-flow security command. Scans run on Linux and WSL2 only |
| [`dependabot.md`](./dependabot.md) | You review a Dependabot alert or queue and recommend what to do | Alert details from the user, or approved read-only GitHub access |
| [`security-regression-testing.md`](./security-regression-testing.md) | You write the test that proves a security fix works, or plan an opt-in, report-only security scan in CI | Nothing |
| [`vulnerability-report-triage.md`](./vulnerability-report-triage.md) | Someone outside the project reports a vulnerability: check the claims, prepare a private handoff or draft private replies | A sanitised summary from the user |
| [`security-incident-handoff.md`](./security-incident-handoff.md) | You prepare a private handoff for a suspected security incident, or check evidence of containment and recovery | A sanitised summary from the user |
| [`passive-runtime-evidence.md`](./passive-runtime-evidence.md) | During a security review, you read a HAR file, proxy log, test trace or ZAP report that the owner already has, without starting a crawl or scan | The file |

### Writing

| Playbook | Open it when | Needs |
|---|---|---|
| [`writing-human-facing-prose.md`](./writing-human-facing-prose.md) | You start any prose that people will read. This is the correctness router: it checks scope, sources and meaning, and says when one of the next two is needed. Agent instructions, tables and code are exempt | Nothing |
| [`writing-diagnostics.md`](./writing-diagnostics.md) | The facts are right but a document-level assembly problem or a sentence-level reader cost remains | Nothing |
| [`writing-fidelity-audit.md`](./writing-fidelity-audit.md) | You rewrote or condensed a source and need to prove that its meaning survived | The source text |

### Agent setup

| Playbook | Open it when | Needs |
|---|---|---|
| [`agent-instruction-files.md`](./agent-instruction-files.md) | You set up, review, shorten or fix `CLAUDE.md`, `AGENTS.md` or another agent instruction file | Nothing |
| [`writing-agent-facing-instructions.md`](./writing-agent-facing-instructions.md) | You write text that an agent follows: a skill, playbook, shared preamble, instruction file or hook message | Nothing |
| [`hook-policy-testing.md`](./hook-policy-testing.md) | A hook blocked a command and you need to know why, or you want to check that the deny hooks work | Node.js and the installed hooks |

### Images

| Playbook | Open it when | Needs |
|---|---|---|
| [`ai-image-creation.md`](./ai-image-creation.md) | You write an image prompt, or generate, edit or review an image | To generate or edit: an image tool the harness lists, or an image script the project documents |

For other dependency advisories and infrastructure checks, follow the project's own review or CI process.

## Optional tools

goat-flow works without Semgrep CE, Gitleaks and actionlint. Installing or upgrading goat-flow never checks, installs or updates them, and none needs an account. Without the two scanners, goat-security still reviews code by reading it and can import a report produced elsewhere. Without actionlint, agents review workflow files by hand.

Agents never install, update or remove these tools. Give the user the choices below instead.

| Tool | When it matters | Supported | Install without an account |
|---|---|---|---|
| Semgrep CE | Local source-pattern leads during a security review | `>=1.128.0 <2.0.0`, installed by `uv` or `pipx` | `uv tool install semgrep` or `pipx install semgrep` |
| Gitleaks | Local leaked-credential leads in files or Git history | `>=8.30.0 <9.0.0`, installed outside the project by the user or root; history scans also need a root-owned `/usr/bin/git` | A release archive from `github.com/gitleaks/gitleaks/releases`, checked against its checksums file |
| actionlint | Mistakes in GitHub Actions workflow files | Any release | `brew install actionlint`, `winget install actionlint`, or a release archive from `github.com/rhysd/actionlint/releases`, checked against its checksums file |

Semgrep and Gitleaks scans run only on Linux and WSL2 with `bwrap`, `prlimit` and `flock`. On macOS and Windows, preview, import and report still work.

- **Install:** use the command or archive in the table, then run `goat-flow security tools .` and confirm that the tool's `state` is `available` and the sandbox is `present`. A scan needs both. That command covers the two scanners only; for actionlint, run `actionlint -version`.
- **Update:** for a scanner, run `goat-flow security tools .` first. It shows the installed `version` and the `supportedVersions` this release accepts. Install a release inside that range with the same installer, then run the command again to confirm. For actionlint, install another release the same way, then run `actionlint -version`.
- **Skip:** change nothing. The review continues by reading code or importing a report. Without actionlint, agents follow **Manual review** in `actionlint.md`.

A goat-flow upgrade can change the supported ranges. This section always shows the ranges for the installed release.

## Add your own

1. Create `.goat-flow/skill-docs/playbooks/<name>.md`. Say when to use it, how to check that the tool works, and the steps.
2. Put `goat-flow-ownership: "user-owned"` in its frontmatter, so upgrades and audits leave it alone.
3. Link it from the project's instruction file, such as `CLAUDE.md`. Leave this index alone, because an edited copy can stop the next upgrade until someone reviews it.

Write a playbook for a tool or a way of working that comes up again. A short rule belongs in the instruction file, and a real mistake belongs in `.goat-flow/learning-loop/`.
