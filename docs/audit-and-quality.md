# Audit & Quality

goat-flow has two evaluation commands. `audit` is deterministic - it runs checks and reports findings. `quality` is inferential - it generates a prompt for an agent to evaluate quality.

## Quick reference

```bash
npx @blundergoat/goat-flow@latest audit .                              # Build correctness (pass/fail)
npx @blundergoat/goat-flow@latest audit . --harness                    # Include AI harness completeness checks
npx @blundergoat/goat-flow@latest audit . --agent claude               # Scope to one agent
npx @blundergoat/goat-flow@latest audit . --format sarif               # Export audit findings as SARIF 2.1.0
npx @blundergoat/goat-flow@latest quality . --agent antigravity             # Generate quality-assessment prompt for one agent
npx @blundergoat/goat-flow@latest quality history --agent antigravity       # Review saved trend history
npx @blundergoat/goat-flow@latest quality diff --agent antigravity          # Compare the latest two saved runs
```

| Command | Output | Deterministic? | Gates CI? | Requires --agent? |
|---------|--------|---------------|-----------|-------------------|
| `audit` | Pass/fail per scope | Yes | Yes - exit 1 on failure | No (checks all supported agents) |
| `audit --harness` | Pass/fail per harness concern | Yes | Yes - exit 1 on failure | No |
| `quality` | Prompt for an agent | No - generates a prompt | Never | Yes |

---

## `goat-flow audit`

Validates that the project's agent harness is structurally correct and complete. All checks are pass/fail. Audit output also includes an advisory per-agent enforcement matrix so users can distinguish structural setup pass/fail from what local facts actually prove about command blocking, secret-path coverage, hook registration, and unknown broader file read/write enforcement.

For the full deterministic inventory, including every check id and what it validates, see [Deterministic audit checks](audit-checks.md).

### Build mode (default)

Binary pass/fail. This is the structural setup gate - it validates that required files/directories exist, config parses, skills are installed at the expected paths, and hooks are registered. It does not execute configured toolchain commands (lint, test, build). Step 06 uses `audit` as the minimum gate; preflight runs `audit` plus additional checks including ESLint, Prettier, version consistency, instruction file line counts (warn at `line_target`, fail at `line_limit`), Router Table path parity across agents, encyclopedia-content guards, and downstream-content guards.

Build checks use two scopes:

| Scope | Registered checks | What it validates |
|---|---:|---|
| GOAT Flow Setup | 16 | Shared directories, generated project docs, config, local-state anchors, and hook versions |
| Agent Setup | 4 | Instruction file, canonical skills, settings, and the selected agent's deny mechanism |

Aggregate audit always runs the 16 setup checks and reports all four agent check IDs. Without `--agent <id>`, only `agent-instruction` actively fails; the other three need a selected runtime for meaningful evidence. The [deterministic check inventory](audit-checks.md) owns every stable ID and its exact semantics.

### Enforcement matrix

`audit` JSON and text output includes an advisory `enforcement` matrix per audited agent. It uses the status values `hard`, `limited`, `soft`, `missing`, and `unknown` with evidence sources such as `local-hook`, `local-settings`, `runtime-self-test`, `manifest`, or `not-observed`.

This matrix is a readout, not a gate. It does not change audit pass/fail status. It also does not infer broad filesystem restrictions from narrower evidence: secret-path read coverage, deny-hook installation, or a passing setup check do not by themselves prove general file read/write enforcement.

### SARIF export (`--format sarif`)

`audit --format sarif` renders the existing audit report as SARIF 2.1.0 for CI systems and SARIF-aware code-scanning integrations. The export does not change audit pass/fail semantics: CLI exit code still follows `report.status`, and SARIF results are derived from deterministic goat-flow findings rather than source-code vulnerability analysis.

The renderer registers every rule from the active audit surface in `tool.driver.rules`, then emits results for failing setup, agent, and harness checks. `impact: "scope-fail"` maps to SARIF `error`; `impact: "score-only"` maps to `warning`; informational content findings map to `note`. Acknowledged advisory failures remain visible as SARIF results with `suppressions[]` so downstream consumers can distinguish acknowledged findings from absent findings.

When `--check-drift` or `--check-content` is enabled, drift and content findings are included as SARIF rules/results with file locations where the finding already carries a repo-relative path. Checks without target-file evidence are still emitted as valid SARIF results, but no fake location is invented; GitHub code scanning only creates file annotations for results that include `locations[]`.

### Harness mode (`--harness`)

Adds 20 checks across the five harness concerns on top of the default build checks. Harness checks are deterministic but classified as **integrity** (installation drift), **advisory** (acknowledgeable practice), or **metric** (score-only maturity signal). JSON includes the status, impact, assurance, and framework-versus-target provenance needed to distinguish hard failures from limited or score-only evidence.

Harness checks are grouped by **concern** - the five surfaces the model in [harness-engineering.md](harness-engineering.md) defines, where that doc also gives the sources behind each one.

| Concern | Checks | Structural question |
|---|---:|---|
| Context | 6 | Do instructions, required sections, and referenced paths exist within the configured limits, and are instruction headings free of goat-flow release stamps? |
| Constraints | 5 | Do installed deny layers cover the registered dangerous and secret-path patterns? |
| Verification | 4 | Are hook registration, commit guidance, evidence rules, and applicable post-turn signals wired? |
| Recovery | 3 | Do recovery storage surfaces exist and instructions name milestone commands? |
| Feedback Loop | 2 | Do learning-loop and decision surfaces exist? |

Sample harness output:

```
GOAT Flow Setup:          PASS
  Skills:                 8/8 installed
  Config:                 valid, version 1.21.0
  InstructionFile:        118 lines

Agent Setup:              PASS
  Toolchain:              not configured (optional)
  Hooks:                  claude:deny installed, codex:deny installed, antigravity:deny installed, copilot:deny installed

AI Harness Completeness:  PASS
  Context:                PASS (6/6)
  Constraints:            FAIL (4/5) - pipe-to-shell not blocked for codex
  Verification:           PASS (4/4)
  Recovery:               PASS (3/3)
  Feedback Loop:          PASS (2/2)

Result: FAIL (Constraints)
```

### Managed-artifact and instruction drift (`--check-drift` and multi-agent auto-run)

The `--check-drift` flag compares workflow-managed artifacts against their installed copies and reports `content | missing | orphan | deprecated` findings. It also compares manifest-declared shared phrases across every distinct sibling instruction file present in the target. A peer mismatch reports the affected file, section, and phrase without choosing a canonical winner or proposing a rewrite. The sibling comparison still runs with `--agent <id>` because parity requires evidence from the other present instruction files. Any finding makes the drift scope fail, which fails the overall audit.

For single-agent projects the check is opt-in via the flag. For multi-agent projects (more than one agent instruction file - CLAUDE.md, AGENTS.md, or `.github/copilot-instructions.md` - present on disk) it runs automatically without the flag. Rationale: when a single-agent migration completes, the satellite agents' skill dirs (`.agents/skills/`, `.github/skills/`, etc.) are left with pre-v1.2 skill names flagged as `deprecated`. The auto-run surfaces this so `audit` doesn't exit "pass" while the satellite agents are stale. When deprecated findings are present the renderer also emits a one-line hint to run `goat-flow install . --agent <agent>` for each stale agent.

---

## `goat-flow quality`

Generates a structured quality-assessment prompt for a coding agent to evaluate goat-flow quality and usefulness on the current project.

```bash
npx @blundergoat/goat-flow@latest quality . --agent antigravity
```

The generated prompt asks the agent to:

1. **Assess each of the 8 skills** - `/goat` (dispatcher), `/goat-debug`, `/goat-plan`, `/goat-review`, `/goat-critique`, `/goat-security`, `/goat-qa`, `/goat-clarity`. Preferred method is file analysis (read each SKILL.md and evaluate structure, constraints, and coherence against the codebase); live invocation on real code when context budget allows. Run mutation-capable probes only against a disposable copy with a frozen write boundary.
2. **Evaluate setup quality** - was the instruction file adapted or generic?
3. **Find contradictions** across instruction file, skill files, and `.goat-flow/` docs
4. **Identify false paths** - references to files that don't exist, stale concepts, dead modes
5. **Rate the system** - setup accuracy/relevance/completeness/friction + system usefulness/signal-to-noise/adaptability/learnability

**Time and cost expectation:** A full assessment evaluates all 8 skills (file analysis by default; live invocation when context allows - `goat-critique` alone spawns at least 4 sub-agents if invoked: 3 critics plus 1 meta-agent, up to 3 more cross-examiners, and any replacement or recheck agents on top). Expect 15-60 minutes depending on depth, with moderate token usage. If context is limited, the generated prompt requires at minimum testing `/goat` (routing), `/goat-review` (most common use), and `/goat-critique` (highest-cost skill).

The prompt includes the current `audit` summary so the agent knows what's
already passing or failing. If audit is failing, the prompt explicitly asks the
agent to assess the incomplete setup. In the dashboard, passive Quality page
loads may reuse cached audit enrichment for speed; explicit Regenerate and the
CLI `quality` command request fresh audit context before composing the prompt.

### Quality report lifecycle

The CLI prompt keeps the completed JSON report in memory and passes it to the exact-version `quality save` command. That bounded saver redacts accepted strings, validates the report, chooses a collision-safe filename, and writes only the final JSON under the selected project's gitignored `.goat-flow/logs/quality/` directory.

Dashboard-launched enforced Claude sessions use a separate staging contract because their reporting profile cannot run the shell saver. The session writes one staged draft; the dashboard claims, validates, redacts, persists, and removes it. Both paths feed the same `history` and `diff` commands.

```bash
npx @blundergoat/goat-flow@latest quality . --agent antigravity             # Default: Agent Installation mode
npx @blundergoat/goat-flow@latest quality . --agent claude --mode process   # GOAT Flow Process mode (goat-flow checkout only)
npx @blundergoat/goat-flow@latest quality . --agent claude --mode harness   # Harness Engineering mode
npx @blundergoat/goat-flow@latest quality . --agent claude --mode skills    # Skills mode (goat-flow checkout only)
npx @blundergoat/goat-flow@latest quality history --agent antigravity            # List saved reports + same-agent score deltas
npx @blundergoat/goat-flow@latest quality history --mode process            # Filter history to one quality mode
npx @blundergoat/goat-flow@latest quality diff --agent antigravity               # Derive absent / new / persisted / stuck vs prior run
npx @blundergoat/goat-flow@latest quality diff --agent claude --mode skills # Compare Claude's latest two Skills reports
```

### Quality modes

The `--mode` flag selects a focused quality assessment. Each mode generates a different prompt targeting a specific evaluation surface.

| Mode | `--mode` value | What it assesses |
|------|---------------|-----------------|
| **Agent Installation** | `agent-setup` (default) | Accuracy, relevance, completeness, and friction of the active agent installation |
| **GOAT Flow Process** | `process` | Whether the execution loop, learning loop, and skill workflows function as documented |
| **Harness Engineering** | `harness` | Harness concern coverage (context, constraints, verification, recovery, feedback loop) |
| **Skills** | `skills` | Skill quality: Step 0 gates, human checkpoints, output formats, cross-skill coherence |

Generating a `process` or `skills` prompt requires a goat-flow checkout. For any other folder, prompt generation exits 2 and points you to `agent-setup` or `harness`.

### Comparing saved quality reports

Without explicit report IDs, `quality diff` requires `--agent` and selects that agent's two latest reports. If they use different modes, the comparison fails. Pass `--mode` to both `history` and `diff` to filter the reports before comparing them.

- `quality` composes a structured prompt with a bounded persistence contract. Finding IDs derived from locations and sometimes summary text are computed at load time by `history` / `diff`; they do not establish defect identity across runs.
- `quality history` lists saved reports and same-agent setup/system score deltas. New reports also retain revision, worktree, grounding, unverified-probe, and score-confidence context so readers can identify non-comparable runs without changing the scores. Each of the eight score axes carries a compact `evidence` and `deduction` rationale; text output shows it beside the original `/25` value, while older reports are labeled `rationale unavailable (legacy report)`.
- `quality diff` derives `absent`, `new`, `persisted`, and `stuck` from saved same-agent report ids, then shows each side's recorded score rationale without recalculating or averaging scores.

Assessments may report zero findings or fewer than five improvements. Recommendations should address supported root causes and explain user benefit, tradeoffs, and verification. Static inspection establishes documented behavior; it does not establish live enforcement or measured productivity. The report must retain that distinction and any unverified work. Older reports remain readable, with history score deltas withheld across rubric boundaries and diff warnings identifying the mismatch.

Rubric revision 3 adds one primary concern per finding and optional assessor-verified fix records. History and diff show per-report concern counts, with missing legacy concerns unclassified; these counts do not inventory all open defects. A fix binds an exact prior report/finding pair to its assessor, explanation, and committed or captured workspace evidence. The CLI checks references without certifying corrections or executing saved commands. If evidence disappears, the original conclusion remains with `evidence unavailable; not reverified`. Saved reports are never rewritten, and a disappearing finding alone is not a verified fix.

New prompts also retain up to five categorized `improvements` and before/after `workspace_snapshot` fingerprints. Runtime findings require the actual command, exit code, and result summary. History shows saved recommendations; diff exposes `comparisonWarnings` for missing or differing provenance without changing scores. Missing legacy recommendations mean they were not recorded, not that none existed. See the [quality save contract](cli.md#goat-flow-quality-save-project) for fields, bounds, and capture limits.

Score rationale makes an assessor's rating-band judgment inspectable; it does not turn subjective scores into deterministic measurements or make different agents' reports comparable. History and diff therefore continue to compare only the same agent and quality mode.

History, diff and the dashboard show descriptive rerun sample size, median and range beside score changes. Groups use unchanged assessed bytes and the same rubric, scope and assessor inputs; statistics use full matching history before limiting displayed rows. Complete launch identity plus a recorded fixed-input protocol permits a controlled group. Older reports without assessment identity remain separately labelled observational. New incomplete identities and singleton groups show `no comparable reruns`; neither label changes saved scores or establishes a significance threshold. The [quality save contract](cli.md#goat-flow-quality-save-project) describes the compact identity fields and explicit unknowns.

The two commands stay separated in storage as well as terminology: audit output goes to stdout or `--output`, while quality reports land in a gitignored log directory for local trend analysis.

### When to use quality

- After setup is complete and audit passes - "is this actually good?"
- After significant changes - "did we break anything the auditor can't see?"
- Periodically - "has the harness drifted?"
- When onboarding - "does this make sense to a fresh agent?"

### When NOT to use quality

- As a setup gate (use `audit`)
- As a CI check (use `audit`)
- As a replacement for `audit --harness` (quality is subjective; harness completeness checks are deterministic)

---

## How they work together

```
npx @blundergoat/goat-flow@latest audit .              →  "Is it installed correctly?"        →  Fix structural issues
npx @blundergoat/goat-flow@latest audit . --harness    →  "Is the harness complete?"          →  Fix failing concerns
npx @blundergoat/goat-flow@latest quality . --agent X  →  "What does an agent actually think?" →  Get fresh perspective
```

Typical workflow after setup:
1. Run `audit` - fix any build failures
2. Run `audit --harness` - fix any failing harness completeness checks
3. Run `quality` - send the prompt to an agent; the prompt's bounded saver or dashboard staging contract persists the accepted JSON report
4. Run `quality history` / `quality diff` - compare trend lines and finding lifecycles across same-agent runs
5. Feed durable findings back into the harness (footguns, lessons, decisions) - the feedback loop

---

## Further reading

- [Harness engineering](harness-engineering.md) - what each concern means and the sources behind the model
