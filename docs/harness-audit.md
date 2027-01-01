# AI Harness Audit

`npx @blundergoat/goat-flow@latest audit . --harness` adds 20 deterministic harness checks to the standard build audit. They inspect required files, registrations, deny patterns, and other local evidence without an LLM. Harness failures contribute to the overall audit status. Platform limits remain explicit: a runtime can pass with limited assurance where broader enforcement is unavailable.

| Mode | Command | Question |
|------|---------|----------|
| Build | `npx @blundergoat/goat-flow@latest audit .` | Is it installed correctly? |
| **Harness** | **`npx @blundergoat/goat-flow@latest audit . --harness`** | **Is each concern structurally installed?** |
| Quality | `npx @blundergoat/goat-flow@latest quality . --agent X` | Does this make sense to a fresh agent? |

Harness checks are grouped by the 5 concerns that matter for agent effectiveness. The audit checks whether the structural wiring for each concern is in place. It does not judge content quality - that's what [quality](harness-quality.md) is for. See [harness-engineering.md](harness-engineering.md) for the sources behind the model.

## Enforcement matrix evidence

The Agent Enforcement Matrix is an advisory comparison of evidence observed by the local audit, not a provider support or marketing claim. Terminal, JSON, and Home dashboard rows keep three fields together: `status` describes observed strength or absence, `assurance` names the proof class, and `sources` identifies where that proof came from. A shared capability label does not mean two runners have equivalent guardrails.

| Assurance | What it proves | What it does not prove |
|-----------|----------------|------------------------|
| `runtime-local` | An explicit `--trusted-target` audit executed the managed local self-test surface. | The external coding agent delivered or obeyed the hook end to end. |
| `static-local` | Local settings, hook registration, or extracted facts match the capability contract. | The configured path executed during a real agent action. |
| `manifest-declared` | goat-flow declares the integration shape for that runner. | Provider-native behavior or current runtime enforcement. |
| `provider-documented` | Cited provider documentation supports the named capability. | This checkout configured or exercised that capability. |
| `not-observed` | The audit has no stronger evidence source for the row. | Absence or presence beyond what the audit inspected. |

`hard`, `limited`, and `soft` are positive local strength labels; `missing` means the inspected local surface is absent or failed; `unknown` means the audit cannot infer the broader capability. A `hard` row is rejected unless local static or runtime evidence exists. Static test fixtures prove this contract shape only, never runtime agent behavior. Audit is static by default. For deeper configured-command proof after inspecting and trusting the checkout, use `goat-flow hooks verify . --agent <id> --scenario <deny-hook|git-mutations-hook|post-turn-hook|gruff-hook|all> --trusted-target`; `deny-hook` covers dangerous shell and secret policy; `git-mutations-hook` covers native Git and GitHub writes. `all` checks both policy groups and every enabled, supported optional group in one command. It runs fixed offline inputs through that agent's exact registered command, but does not exercise external-agent hook delivery or model visibility.

Every audit also returns a `hookCoverage` section and renders Effective Hook Coverage in terminal and Markdown output. It reports the first unmet link for each selected agent: exact registration, current installed bytes, trusted paths, provider evidence, observed execution, delivered result, or configured scenario. An untrusted provider capture is reported before the local links. The section has its own `pass`, `warning`, or `fail` status: `pass` means every required row is effective or verified on an earlier build, a warning-only required gap is `warning`, and any required danger row is `fail`. A row verified on an earlier build had its delivery captured live on every recorded host before goat-flow's hook files last changed. The summary counts those rows as `verifiedEarlier`, apart from `disabled`, and the headline states the count. Required means enabled and supported; disabled optional and provider-excluded rows remain visible but do not lower the aggregate. This status does not change the top-level audit verdict, so consumers must read both fields and must not use the top-level status alone to claim effective hooks. Repair commands are read-only guidance until the user runs them.

## Check types

Each harness check carries a `type` tag that determines whether (and how) a failure affects the concern's status:

| Type | Meaning | Score impact | Status impact | Opt-out |
|------|---------|--------------|---------------|---------|
| **integrity** | Drift from install state (e.g., a router-table path that no longer resolves). Must be fixed. | Yes. | Fails concern and harness scope. | No. |
| **advisory** | Best practice most projects should adopt (e.g., blocking pipe-to-shell). | Yes. | Fails concern unless acknowledged. | Yes, via `harness.acknowledge: [<check-id>]` in `.goat-flow/config.yaml`. Acknowledged advisory failures render as score-only warnings and do not flip status. |
| **metric** | Workflow maturity signal. | Yes. | Never fails concern or harness scope. | N/A. |

### Scoring model

- A concern `status` is `pass` iff every `integrity` check passes AND every `advisory` check either passes or is acknowledged.
- A concern `score` counts all harness checks for that concern. Failed metrics and acknowledged advisory failures lower the score, but stay score-only.
- `metric` checks never affect concern status.
- Overall harness `status` is `pass` iff every concern's `status` is `pass`.

### Evidence limits on passing concerns

A passing status and 100 score mean the configured structural checks passed; they do not claim that the audit executed project commands or proved a complete recovery handoff. The machine-readable `concerns.<key>.limits` array records those non-gating evidence boundaries without changing status or score.

Terminal and Markdown output label each entry as `Limit`, Home labels it `Evidence limit` beside the affected passing concern, and all four quality-prompt modes include the same compact audit summary. The Quality baseline intentionally stays focused on scores, score warnings, and recommendations instead of repeating concern-limit callouts. Older payloads without `limits` remain valid and show no evidence-limit message.

Verification states that the audit inspected guidance and hook configuration without executing build, test, lint, typecheck, or format commands. Recovery states that storage exists without proving the current objective, completed work, last verification, next action, or end-to-end resumability.

### Acknowledging an advisory check

```yaml
# .goat-flow/config.yaml
harness:
  acknowledge:
    - deny-blocks-pipe-to-shell
```

Listing a check id silences that check. The finding still appears in audit output (so the project's opt-outs stay visible), but it is counted as `acknowledged` rather than `fail` and does not flip the concern's status.

Only `advisory`-typed checks can be acknowledged. Integrity checks have no opt-out; metrics are score-only by design.

## Check provenance

Every registered build and harness check now carries machine-readable `provenance` in `npx @blundergoat/goat-flow@latest audit . --format json`. The record includes `source_type`, `normative_level`, `verified_on`, and supporting `evidence_paths` / `source_urls`. The legacy `evidence_paths` list is also split into `framework_evidence_paths` and `target_evidence_paths` when serialized, so framework rationale files do not look like missing files in the audited target project. Check results also expose `displayStatus`, `impact`, and optional `evidenceKind` / `assurance` fields so dashboard consumers can distinguish hard failures, score-only warnings, skipped checks, metrics, structural smoke evidence, and passing checks with platform-limited assurance.

Provenance remains JSON-only. Terminal and Markdown output stays focused on status and remediation; inspect each check's `provenance` object for its justification trail.

### The 20 checks by type

- **integrity (9):** `doc-paths-resolve`, `deny-covers-secrets`, `deny-blocks-dangerous`, `deny-hook-registered`, `hooks-registered`, `milestone-tracking`, `session-logs`, `feedback-loop-active`, `decisions-tracked`
- **advisory (8):** `instruction-line-count`, `execution-loop-present`, `instruction-sections-present`, `boundary-guidance-present`, `instruction-release-stamp`, `deny-blocks-pipe-to-shell`, `settings-rules-matched`, `commit-guidance`
- **metric (3):** `evidence-before-claims`, `post-turn-hook-integrity`, `milestone-commands-named`

---

## 1. Context

**Question:** Is the agent's context structurally complete and pointing at real files?

The agent can only work with what it sees. Stale router paths, missing execution loops, and oversized instruction files all degrade performance. The audit checks structural wiring only; use `quality` to assess whether the content is actually useful for this project.

**Context checks (6):**

- `instruction-line-count` - each configured agent's instruction file is within the configured hard limit (`line-limits.limit` in `config.yaml`)
- `execution-loop-present` - structural smoke check for the required Execution Loop heading plus READ / SCOPE / ACT / VERIFY vocabulary
- `doc-paths-resolve` - router-table paths, architecture.md backtick paths, and backtick paths in a small set of doc files (`CONTRIBUTING.md`, `.goat-flow/code-map.md`, `.goat-flow/glossary.md`, `docs/cli.md`, `docs/audit-and-quality.md`) all resolve to real files on disk
- `instruction-sections-present` - structural smoke check for hot-path contract headings (Truth Order, Execution Loop, Definition of Done, Router Table); advisory - skeleton overlays that defer to a shared instruction file will fail this check
- `boundary-guidance-present` - structural smoke check for workspace boundary guidance (controlling workspace vs target workspace separation); advisory
- `instruction-release-stamp` - no consumer instruction heading carries a goat-flow release, such as `goat-flow 1.19.0` or the framework's `- vX.Y.Z (date)` header form. `.goat-flow/config.yaml` records the installed release, so a stamp only drifts; the fix is to remove it through the project's instruction-file review. A product version in the heading is kept, and the goat-flow framework checkout is skipped because its headers stay versioned. Score-only advisory: a stamp lowers the Context score without failing the audit

**Not checked here (belongs in quality):** whether instructions are specific to this project, whether footgun evidence is current, whether documentation content is accurate.

---

## 2. Constraints

**Question:** Do the deterministic safety rules cover the known-dangerous patterns?

Constraints run before model judgment and can prevent covered failure classes without consuming model context. Their value still depends on precise patterns and honest platform limits.

**Constraints checks (5):**

- `deny-covers-secrets` - for agents with a file-read deny layer (Claude settings deny, Codex TOML permission profiles), the deny configuration blocks direct literal access to known secret-bearing files and directories. Deny rules beat allow rules on both Claude and Codex, so both templates deny the real env variants individually (`**/.env`, `**/.envrc`, `**/.env.local` and the other named variants, plus `**/.env.*.local`) and leave `.env.example` readable and writable, matching the Bash deny hook; nonstandard variants such as `.env.backup` are covered by that hook's literal-path blocking for shell commands only (not for direct file reads), and env writes are denied through the same enumerated variants (`Edit(**/.env)` and peers). The Claude template also includes `Read(**/credentials.json)` and `Edit(**/credentials.json)` for the exact filename under the working directory; `credentials.ts`, ordinary `credentials/` folders and `credentials.json.example` stay usable. Existing settings need reviewed setup reconciliation to add this pair; its presence is a template-parity requirement, not a separate audit coverage family. The Bash deny hook covers direct literal filename-extension shell reads such as `*.key` and `*.pem`. Script-only agents such as Copilot and Antigravity rely entirely on the deny hook, which checks their file-tool requests as well as shell commands. They have no settings-level file-read deny, which is a platform limitation, not a failure. JSON output marks that passing state with `displayStatus: "info"` and `assurance: "limited"` instead of a plain OK. This is best-effort literal-path coverage and known deny-pattern coverage, not broad file read/write enforcement or proof against aliases, variables, encoded commands, or arbitrary interpreter code. For Claude it also lists, as notes, the template deny rules the settings lack; they never fail the check, because install never adds rules to existing settings and a project may have removed one on purpose.
- `deny-blocks-dangerous` - checks the rule calls for broad recursive deletion, Git push (ADR-025) and world-writable chmod in managed hooks. Legacy shell hooks and supported settings use deny patterns.
- `deny-blocks-pipe-to-shell` - checks the rule call that denies piping output such as `curl | bash` and `wget | sh` into a shell in managed hooks. Legacy shell hooks and supported settings use deny patterns.
- `deny-hook-registered` - both dangerous and native Git policies exist and are registered at their canonical pre-tool paths; settings-layer Git denials cannot replace a missing Git hook
- `settings-rules-matched` - JSON permission-rule settings (`.claude/settings.json`) are checked across `deny`, `allow`, and `ask`. The [Claude Code permissions documentation](https://code.claude.com/docs/en/permissions) says file permissions consult `Edit(path)` and `Read(path)`, while path rules for `Write`, `NotebookEdit`, `Glob`, and legacy `MultiEdit` are accepted but not consulted and warn at startup. The audit reports these inert forms as a score-only advisory rather than a scope failure. An approved install normalizes or removes stale deny rules and prints the changes, but preserves allow and ask arrays verbatim. Review those separately: activating an inert allow or ask rule changes its meaning. It also warns, score-only, when `.claude/settings.json` lacks `attribution.commit: ""`, `attribution.pr: ""` or `attribution.sessionUrl: false`, which setup writes; install preserves existing settings, so it never adds them.

**Not checked here:** Ask First boundary counts, linter registration cross-reference, static-analysis tool detection. Those were earlier designs that were dropped as either low signal or out-of-scope for a structural audit.

---

## 3. Verification

**Question:** Is the agent's verification wiring structurally in place?

Verification turns an agent's completion claim into inspectable evidence. The audit checks that the wiring is present; it does not grade whether the chosen verification is sufficient.

**Verification checks (4):**

- `hooks-registered` - post-turn hook registration and on-disk post-turn hook file presence match (no registered-but-missing, no exists-but-unregistered; both absent also passes) for each agent. Exact launcher command identity for all managed hooks is checked separately by drift checking and Effective Hook Coverage.
- `commit-guidance` - for targets containing `.git`, commit guidance is present at preferred `docs/coding-standards/git-commit-message.md` or compatible `docs/coding-standards/git-commit.md`. Targets without `.git` skip this check as not applicable. Old GitHub commit-guidance locations are reported as misplaced with a prompt to move the content.
- `evidence-before-claims` - metric. Present agent instruction files carry the Hallucination red-flags clauses and the pointer to `.goat-flow/skill-docs/skill-preamble.md` (search: `Rationalisations to reject`). Missing coverage lowers the concern score without failing the harness scope, as every `metric` check does.
- `post-turn-hook-integrity` - metric. For agents whose manifest declares a post-turn event, reports whether the registered post-turn hook is the universal safety guard or a custom hook with literal validation commands, and whether validation hooks exit 0 unconditionally or mask failures. Missing or masked hooks lower the concern score without failing the harness scope. Agents without a post-turn event are skipped as not applicable. Safety-only hooks carry a guardrail-specific caveat; the Verification concern separately states that the audit itself did not execute project validation.

**Not checked here:** project test-command configuration, lint command presence, Ask First quality, verification effectiveness. The shipped `post-turn-safety` hook is universal changed-content safety scanning, not project validation. goat-flow no longer ships a project-validation Stop hook; audit still does not judge whether project-specific commands are sufficient.

---

## 4. Recovery

**Question:** Can the agent resume after crash, compaction, or interruption?

Agents that run for minutes or hours need durable state. Without recovery mechanisms, a crashed session means starting from scratch.

**Recovery checks (3):**

- `milestone-tracking` - `.goat-flow/plans/` exists as a readable directory. Does not score task count, checkbox completion, milestone status, testing gates, roadmap progress, or recency. Empty, planned, active, and long-term roadmap files are valid local workflow state.
- `session-logs` - `.goat-flow/logs/sessions/` exists as a readable directory. The JSON details expose the top-level Markdown file count for orientation, but that count does not affect status or score.
- `milestone-commands-named` - metric. Present agent instruction files name the milestone start, stop/finalize commands and immediate tick rule. Missing clauses lower the Recovery score without failing audit status. It reads instruction text, not plan files, and cannot prove those actions ran.

**Not checked here:** whether entry counts are sufficient, recency, content quality of task or session files, current objective, completed work, last verification, next action, or end-to-end resumability. A fresh install passes with the Recovery evidence limit.

---

## 5. Feedback Loop

**Question:** Are the feedback-loop directories present and their recorded evidence usable?

A fresh install with zero footguns and zero lessons is a valid PASS. Existing entries must also pass deterministic reference, metadata, and bucket-review freshness checks; `quality` judges whether their guidance is accurate and useful.

**Feedback Loop checks (2):**

- `feedback-loop-active` - the configured footgun and lesson directories both exist. Stale file or semantic-anchor references, invalid line references, actionable bucket-format errors, and stale `last_reviewed` dates fail this check. Entry count is reported but never used as a failure condition.
- `decisions-tracked` - `.goat-flow/learning-loop/decisions/` directory exists. Record count is reported informationally.

**Not checked here:** whether entry counts are sufficient, incident recency (`**Created:**` dates), content accuracy, or whether active/resolved statuses reflect reality. These judgments belong in `quality`; resolving an anchor does not prove that the cited code supports the entry's claim.
