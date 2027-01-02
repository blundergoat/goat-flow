# CLI Reference

## Commands

### `goat-flow`

Open an interactive menu. This is the default when the CLI is run with no arguments.

```bash
npx @blundergoat/goat-flow@latest
```

The menu can start the dashboard, copy/update goat-flow system files, generate a setup prompt, audit the current project, or show project status.

For option 2, Return or No leaves conflicting files untouched and blocks installation until the conflicts are resolved. Yes grants the same authority as `--force-managed`. It can discard local edits in every eligible managed conflict. It grants no permission to replace user-owned files.

### `goat-flow audit [path] [flags]`

Validate setup correctness. The base audit runs two deterministic scopes (all pass/fail): GOAT Flow Setup and Agent Setup. Pass `--harness` to add the AI Harness Completeness scope (20 checks across 5 concerns - verifies structural installation of each concern). Harness results contribute to the overall audit status. Audit JSON/text also includes an advisory per-agent enforcement matrix; it explains hard, limited, soft, missing, and unknown enforcement evidence without changing pass/fail status.

| Flag | Description |
|------|-------------|
| `--agent <id>` | Filter to one manifest-backed agent id. Run `npx @blundergoat/goat-flow@latest manifest` to inspect the current registry. |
| `--harness` | Add AI Harness Completeness scope (20 checks, classified by concern and impact) |
| `--check-drift` | Add managed-artifact and peer-instruction drift detection |
| `--check-content` | Check selected Markdown, instruction rules, retired commands and framework claims. Check release counts only in the goat-flow checkout. |
| `--trusted-target` | Execute the selected checkout's configured deny-hook handler and managed script for runtime proof. Omit this flag for static inspection. |
| `--format <type>` | Output: json, text, markdown, sarif (default: auto) |
| `--verbose` | Show per-check details |
| `--output <file>` | Write to file instead of stdout |

```bash
npx @blundergoat/goat-flow@latest audit .                      # Audit current directory
npx @blundergoat/goat-flow@latest audit . --harness            # Include AI harness completeness checks
npx @blundergoat/goat-flow@latest audit . --agent claude       # Audit scoped to Claude
npx @blundergoat/goat-flow@latest audit . --agent claude --trusted-target # Add trusted checkout runtime proof
npx @blundergoat/goat-flow@latest audit . --format json        # JSON output for CI
npx @blundergoat/goat-flow@latest audit . --format sarif       # SARIF output for CI/code scanning upload
npx @blundergoat/goat-flow@latest audit . --output report.json # Write to file
```

The enforcement matrix is deliberately conservative. It reports local facts such as deny-hook registration, secret-path file-read coverage, secret shell-read blocking, deny-hook self-test evidence, and runtime-shaped blocked-payload smoke evidence. General file read/write restriction capability remains `unknown` unless goat-flow has explicit evidence; it is not inferred from setup success or from a perfect constraints score.

When the project's `.goat-flow/config.yaml` names a newer goat-flow release than the running CLI, `audit` reports only the `config-version` mismatch. It skips every other check, the harness, drift, content and hook coverage, because an older CLI would judge the project by its own templates and advise a downgrade. Fix commands printed by audit, setup, `stats`, `status`, `index`, `skill doctor`, install refusals, the quality prompt and the Hooks page name the running release as `npx @blundergoat/goat-flow@<version>`; setup's audit gates keep the path of the CLI that printed them.

Audit, setup-prompt generation, and quality-prompt generation inspect target hook configuration statically by default. `--trusted-target` opts the selected-agent audit inside those commands into target-controlled runtime execution. The dashboard remains static and has no target-execution flag.

When drift checking is active, the audit compares managed workflow artifacts with their installed copies and checks manifest-declared shared phrases across every distinct sibling instruction file present in the target. The sibling comparison still runs with `--agent <id>` because parity is a relationship between instruction files, not a property of one selected agent. A mismatch names the affected file, section, and phrase without choosing a canonical winner or proposing a rewrite. Multi-agent targets enable drift checking automatically; single-agent targets require `--check-drift`.

`--check-content` lists the scanners it ran in text, Markdown and JSON. Two apply to every target that receives a content scan.

- Prose, readiness and semantic anchors in selected Markdown, including installed guidance and learning-loop records; local working artifacts are excluded.
  At a Git work-tree root, the extra Markdown sweep uses tracked and non-ignored untracked files outside nested checkouts, and reports a fallback to the folder walk if Git is unavailable.
- Supported framework claims in current guidance against live goat-flow registries and source, including counts, paths and removed-command examples.

A third scanner runs only when the selected project’s `package.json` names `@blundergoat/goat-flow`. It compares release counts in `CHANGELOG.md` and the optional .goat-flow/scratchpad/release.md draft with matching manifest snapshots. Missing, unreadable or malformed package metadata skips this comparison.

A pass does not verify arbitrary project or domain facts. Missing documents, unsupported claims and unavailable snapshots can leave claims unchecked. Warnings fail the content section; information remains advisory. JSON exposes `content.coverage.scanners` and `content.coverage.limitation`; `content` remains null when disabled or skipped for a newer target version. The existing `filesScanned` count sums scanner counts, so one document can contribute more than once.

`--format sarif` exports the same deterministic audit findings as SARIF 2.1.0. It is an interchange format for CI and SARIF-aware tools; goat-flow is still reporting harness/setup integrity findings, not source-code vulnerabilities. Failing setup, agent, and harness checks become SARIF results. `--check-drift` and `--check-content` findings are included when those audit sections are enabled. Descriptive content coverage adds no SARIF results. Checks without target-file evidence are emitted without fabricated locations; GitHub code scanning accepts SARIF without annotations, but it only displays code annotations for results that include `locations[]`.

### `goat-flow quality [path] --agent <id> [--mode <mode>]`

Generate a structured quality-assessment prompt for a selected agent. Requires `--agent`. `--mode` selects the assessment contract: `agent-setup` (default), `process`, `harness`, or `skills`. `process` and `skills` assess goat-flow itself: for a path that is not a goat-flow checkout they exit 2 and name the two modes that fit your project. The prompt keeps the completed report in memory and sends it to an exact-version `quality save` command. That bounded command strictly accepts the report shape, scrubs accepted strings, revalidates the report, and creates a gitignored file under `.goat-flow/logs/quality/`. Prose findings come back in the agent's reply; the JSON does not. Dashboard-launched enforced Claude reporting sessions use a different persistence contract (ADR-044): the session writes one staged draft with its file tool, and the dashboard server acquires an exclusive per-draft filesystem claim before running the same accept-scrub-revalidate-persist core. Competing processes skip live claims, and stale claims are rejected rather than replayed, so those prompts contain no saver command.

```bash
npx @blundergoat/goat-flow@latest quality . --agent claude         # Quality prompt for Claude
npx @blundergoat/goat-flow@latest quality . --agent claude --mode harness
npx @blundergoat/goat-flow@latest quality . --agent codex          # Quality prompt for Codex
```

The saver derives the date/time and a random suffix so parallel runs do not collide. If prior same-agent, same-mode quality history exists, the generated prompt embeds the latest saved report so the new review can mark current findings as `new` or `persisted`. Every mode also includes up to five serious claims from each other agent's latest valid same-mode report, without scores or detail text, and asks for a quiescent checkout with any snapshot drift recorded as a grounding limit.

The CLI command composes the prompt with fresh, static audit context by default; add `--trusted-target` only after confirming the selected checkout may execute local hook code. The dashboard
Quality page may use cached audit enrichment for passive page loads, but its
Regenerate action follows the same fresh-audit path.

### `goat-flow quality candidacy <description> [--draft <file>] [--format json]`

Decide what kind of artifact a draft or description should become before authoring it. Returns one of `skill | reference | instruction-file | learning-loop | cli-command | do-not-create` with a deterministic rationale.

```bash
npx @blundergoat/goat-flow@latest quality candidacy "I want a workflow that reviews risky migrations before deploy"
npx @blundergoat/goat-flow@latest quality candidacy --draft ./draft.md
```

Candidacy is read-only. See [Skill Authoring](skill-authoring.md) for the full authoring workflow.

### `goat-flow skill new [<description>] [--name <slug>] [--red-log <file>] [--draft <file>] [--interactive] [--yes] [--agent <id>]`

Scaffold a new skill or playbook from a description, validate a draft's location,
or run interactively. Runs `quality candidacy` first. Skill recommendations
require a canonical failing RED receipt before confirmation; playbooks require
confirmation only (`--yes` for non-interactive flows).

```bash
npx @blundergoat/goat-flow@latest skill new "I want a workflow that reviews risky database migrations before deploy" --name db-migration-review --red-log .goat-flow/logs/sessions/2026-07-17-db-migration-review-tdd.md --agent codex
npx @blundergoat/goat-flow@latest skill new --draft ./draft.md          # validate location only, never writes
npx @blundergoat/goat-flow@latest skill new --interactive --name example-skill --red-log .goat-flow/logs/sessions/2026-07-17-example-skill-tdd.md
```

With `--agent`, skills install to that manifest profile's skill directory: Codex and Antigravity use `.agents/skills/<name>/SKILL.md`, Claude uses `.claude/skills/<name>/SKILL.md`, and Copilot uses `.github/skills/<name>/SKILL.md`. Without `--agent`, the existing `.claude/skills/<name>/SKILL.md` default remains. Playbooks/references install to `.goat-flow/skill-docs/playbooks/<name>.md`. The command does not edit `workflow/manifest.json`.

For a skill, `--red-log` must name a regular file under
`.goat-flow/logs/sessions/` whose filename matches
`YYYY-MM-DD-<name>-tdd.md`. Its first RED iteration must contain a concrete
`Scenario:` and an `Agent behaviour:` value starting with an explicit failure.
Within that iteration, `Skill type:` selects `discipline-enforcing` (the default
when omitted), `technique`, `pattern`, or `reference`; unknown types are rejected.
Discipline receipts require three distinct documented pressure types and a
non-placeholder quoted rationalisation. Other types require a concrete
`Control:` naming an already-correct case and its expected unchanged outcome.
Use discipline evidence for rule compliance. Fields from a later GREEN section
do not satisfy RED. Until that receipt validates, no skill
file or draft is written. Fresh scaffolds defer their numeric score until GREEN,
REFACTOR, and STAY GREEN have run. Draft mode remains read-only and scores the
exact selected-agent draft.

### `goat-flow skill doctor [path] [--agent <id>] [--skill <name>] [--format text|json|markdown]`

Explain the static installation and invocation evidence for canonical goat-flow skills. The command is read-only: it never installs, repairs, edits, or invokes a skill.

```bash
npx @blundergoat/goat-flow@latest skill doctor .                              # All supported agent profiles and skills
npx @blundergoat/goat-flow@latest skill doctor . --agent codex               # Codex paths and `$goat-*` invocation text
npx @blundergoat/goat-flow@latest skill doctor . --agent codex --skill goat  # One canonical skill
npx @blundergoat/goat-flow@latest skill doctor . --agent codex --format json # Stable machine-readable report
```

For each selected agent and skill, the report shows:

- Canonical workflow source and installed skill-contract paths, including missing or unreadable state.
- Frontmatter parse status, `name`, trigger `description`, goat-flow version, and invocation-control fields only when the installed metadata actually declares them.
- Manifest-backed invocation syntax (`/goat-*` or `$goat-*`) and agent skill-source classification.
- Mirror status using the same normalized comparison as `audit --check-drift`.
- Static blockers for missing/unreadable files, malformed or empty discovery frontmatter, canonical-name mismatch, and duplicate installed names.
- Existing `install` and `audit --check-drift` commands that can repair or verify the artifact.

The status is `static-pass` when all selected skills are statically eligible and current, `warn` when eligibility remains but source/version/mirror evidence is incomplete or stale, and `fail` when at least one installed contract has a static blocker. `fail` exits 1; invalid agent or skill filters exit 2. JSON exposes `reportKind`, `status`, `target`, `evidenceLimit`, `summary`, and per-agent `skills` arrays. The summary reports `staticallyEligible` and `runtimeRegistration: "unverified"`; it never turns file eligibility into a runtime-availability verdict.

**Evidence limit:** this command checks files and manifest metadata. It cannot prove that a model will auto-trigger a skill, and it does not claim host behavior for unfamiliar invocation-control fields. Use the displayed explicit invocation when you want the skill deliberately.

### `goat-flow quality history [--agent <id>] [--all] [--format json]`

List saved quality reports and setup/system deltas against the nearest older run for the same agent and mode. Deltas are null across rubric or scope boundaries; package-semver and missing rubric versions share one legacy segment per mode. By default the text view shows the 20 most recent runs; `--all` lifts that limit.

History readers require the report's agent to match its filename and its `project_path` to resolve to the selected project. Symlink aliases are accepted. Foreign or unresolvable project paths produce a warning and skip that report while valid reports remain usable. After moving a project, review and reconcile its saved report paths before loading the old history.

History and diff also show rerun sample size, median, minimum, maximum and range for each score, out of 100. Statistics use the full matching history before the display limit. Controlled groups require the same agent, mode, rubric, scope, unchanged assessed bytes, model/tool identity, prompt/settings fingerprints and recorded fixed-input protocol. Historical reports without assessment identity form separate observational groups, also split by scope. Singleton groups and incomplete new identities show `no comparable reruns`. These descriptive statistics do not establish significance or a universal noise threshold. History JSON adds `repeat_spread` to each delta; diff JSON adds `repeatSpread` for both reports.

```bash
npx @blundergoat/goat-flow@latest quality history --agent claude    # Claude-only saved runs
npx @blundergoat/goat-flow@latest quality history --all             # All saved runs
npx @blundergoat/goat-flow@latest quality history --format json     # Machine-readable report history
```

### `goat-flow quality diff [<from-id>:<to-id>] --agent <id> [--format json]`

Compare two saved same-agent reports. Without an explicit pair, diff uses the two most recent saved runs for `--agent`. With an explicit pair, use saved-report basenames (the filename without `.json`).

```bash
npx @blundergoat/goat-flow@latest quality diff --agent claude
npx @blundergoat/goat-flow@latest quality diff 2026-04-01-0900-claude-aaaaa:2026-04-15-1000-claude-bbbbb --format json
```

`quality diff` derives `absent`, `new`, `persisted`, and `stuck` by exact finding-ID matches. These classes describe report records: rewritten summaries or locations can change an ID without changing the underlying problem. An absent finding is missing from the later report; that alone does not prove it was fixed. When the pair matches the newer report's `prior_report_id`, differing assessor `delta_tag` claims appear under `Assessor tags and exact-ID matches differ` (`deltaTagDisagreements` in JSON). Recheck the evidence to decide semantic continuity. `stuck` is a subset of persisted high-severity findings and resets after history gaps longer than 30 days.

Rubric ids identify a mode, an explicit rubric revision and a SHA-256 of static scoring text; package releases alone do not change them. Diff warns when rubric ids differ. Historical reports with package-semver or missing rubric versions share one legacy segment per mode and receive a single legacy comparability caveat.

`quality diff` also returns `comparisonWarnings` and prints each as `Comparison limit:`. Missing provenance, incomplete grounding, different revisions, rubric or project scope, and missing or different workspace snapshots limit what a score delta can prove. Matching reviewer-recorded snapshots still do not attest that both assessments ran the same checks.

### `goat-flow quality validate <path-to-report>`

Validate a saved quality report JSON file. Current-report rules require the current goat-flow version and the current mode's rubric id, and run first: a report that satisfies them prints `OK <path>`. A report only the compatibility parser accepts prints `OK LEGACY-COMPATIBLE <path>` and names the missing current-report rule on stderr. That label reports historical readability - the file stays loadable by validate, history, and diff - and not acceptance by `quality save`, which parses strictly and would reject it. Exits `2` on a missing file, invalid JSON, or a report both parsers reject, and `0` for either receipt. Use it to verify an agent-written report before consuming it.

```bash
npx @blundergoat/goat-flow@latest quality validate .goat-flow/logs/quality/2026-04-01-0900-claude-aaaaa.json

# OK <path>                     current report; `quality save` accepts this shape
# OK LEGACY-COMPATIBLE <path>   readable only; stderr names the missing current-report rule
```

### `goat-flow quality save <project>`

Persist one current quality report supplied as JSON on stdin. The command strictly accepts the report shape in memory, scrubs accepted string values, revalidates the report, verifies its project, current goat-flow version and mode-specific rubric id, chooses an exclusive file under the selected project's `.goat-flow/logs/quality/`, and prints `OK <absolute-report-path>`. Current reports include `assessment_context` for run comparability, `score_rationale` with evidence and deduction for all eight score axes, and a required `refuted_candidates` array that records the suspected findings the assessor ruled out. The array may be empty. Historical reports that predate these fields remain loadable through validate, history, and diff; a missing legacy refutation ledger is exposed as `[]`. The saver rejects caller-selected output paths and redirected report directories.

Keep the complete report in memory until the saver prints `OK <absolute-report-path>`; do not trim findings to fit a transport limit. A tool or hook rejection before the saver runs means that attempt saved nothing. Do not repeat the unchanged rejected command or stage a raw file. Use a supported transport to a version-compatible saver, or report `persist-skipped: transport-unavailable`. If the saver reports a JSON, schema or ownership error, correct that error while retaining every finding and retry. For other save failures, report the error and keep the report unsaved until a supported retry succeeds.

Enforced dashboard sessions retain their separate staged-draft contract: write the one permitted draft with the file tool and wait for the dashboard's receipt. Do not switch those sessions to a Bash saver or another destination.

Each score axis accepts an integer from 0 through 25. Each setup/system total must equal its four axes and remains out of 100. Intermediate integers refine the existing rating bands; they do not imply one-point measurement accuracy.

New admission records `assessment_context.assessment_identity`, with nullable `model`, `tool_version`, `prompt_sha256`, `settings_sha256`, `fixed_input_protocol`, and `capture` (`launch-observed`, `assessor-reported`, or `unknown`). Missing identity becomes explicit unknowns; historical omission remains readable. Prompt composition exposes the final user-prompt UTF-8 SHA-256 alongside the body, including prior context and persistence instructions but excluding terminal framing and separate launch metadata. Prompted dashboard sessions pass this fingerprint and available tool version to the assessor; unresolved model or effective settings remain unknown. Reports retain the original identity through delayed publication. Compact fingerprints contain neither raw settings nor the full prompt, and a capture label remains authored provenance rather than CLI certification.

Current reports require `improvements`, preserving up to five recommendations, each with `category` (`defect`, `qualification-gap`, `maintenance`, or `design-opportunity`), `summary`, `action`, `evidence`, and nullable `file`. Summary text is capped at 240 characters; action and evidence at 1000 each. Text must be non-empty and single-line. An empty array means none were proposed; omission is accepted only when reading historical reports and means recommendations were not recorded.

Rubric revision 3 requires one primary `concern` per finding: `context`, `constraints`, `verification`, `recovery`, or `feedback-loop`. History and diff expose per-report `concernCounts`; legacy omissions count as `unclassified`. These count reported findings, not all open defects. Concern assignment does not alter scores or duplicate a defect across concerns.

Optional `fixes` records retain up to 20 assessor-verified correction claims. Each binds `prior_report_id` and `finding_id` to `conclusion: "assessor-verified"`, an `explanation` connecting the original failure to its proof, a `target`, and `evidence`. The containing report supplies the verifying agent and report ID. Targets distinguish a full fixing commit ID (`kind: "commit"`, `revision`) from captured workspace bytes (`kind: "workspace-snapshot"`, `fingerprint`, and `capture` with project-relative `file` and `sha256`). A HEAD ID alone cannot identify an uncommitted fix.

Evidence records require `method`, project-relative `file`, lowercase `sha256`, and `summary`. Source or documentation proof uses `static-analysis` plus an exact `anchor`; runtime behavior requires `runtime-probe` or `mixed` with a recorded `command` and `exit_code` and retained reproduction/test output. The assessor must explain why the evidence proves the correction. Missing claim fields may be null; malformed supplied fields are rejected. Missing method-specific proof or unresolved references remain unconfirmed. Repeated claims for one report/finding pair remain unconfirmed; distinct findings may share evidence.

The saver records `reference_check` after validating references; caller-supplied admission claims are discarded. It reads committed static evidence at the recorded revision and validates frozen workspace capture metadata, matching static evidence to its inventory. Prior-report ownership accepts directory aliases of the selected project. Reference reads reject linked, escaping, secret-bearing, or oversized paths (2 MiB limit). The CLI never executes saved commands or independently certifies a correction. History and diff expose attributed `fixRecords` separately from saved claims. Current reference availability is independent of the saved admission result: restored references do not promote an unconfirmed claim. If evidence later disappears, they preserve the original conclusion with `evidence unavailable; not reverified`. Saved reports are never rewritten; a missing legacy fixes section means no fix evidence was recorded.

Current reports require `assessment_context.workspace_snapshot`, retaining `start` and `end` fingerprints from the version-matched `review snapshot` command using an `area` request for roots `["."]` and `sample: null`. Capture both endpoints with the same request; null means capture was unavailable. The fingerprint covers the selected raw-file inventory and excludes ignored untracked files and nested repositories, so re-read any ignored evidence separately. Endpoints must be non-null and equal to claim complete grounding. These are assessor-recorded values, not proof from the dashboard launcher. `project_revision` must be a full lowercase Git object ID or null. Provenance, rationale and recommendation text reject line breaks, terminal controls and bidirectional formatting controls.

History readers accept regular files up to 2 MiB inside the selected project. Linked paths, special files and oversized reports are skipped with warnings. Recall and `learn new` citation reads use the same regular-file checks with an 8 MiB evidence limit.

New `runtime-probe` and `mixed` findings must retain `evidence_command`, `evidence_exit_code`, and `evidence_summary` from the same completed tool call. Non-zero exits are valid evidence; missing exits cannot be invented. Historical reports with weaker evidence remain readable through compatibility parsing.

```bash
npx @blundergoat/goat-flow@latest quality save . <<'JSON'
{"report_kind":"goat-flow-quality-report","goat_flow_version":"<current-version>","agent":"claude","project_path":"<absolute-project-path>","run_date":"YYYY-MM-DD","audit_status":"pass","scope":"framework-self","rubric_version":"<current-rubric-id>","quality_mode":"skills","prior_report_id":null,"assessment_context":{"project_revision":"<git-head>","working_tree_state":"clean","grounding_status":"partial","unverified_probes":["workspace snapshot not captured in this shape-only example"],"score_confidence":"low","workspace_snapshot":{"start":null,"end":null}},"scores":{"setup":{"total":0,"accuracy":0,"relevance":0,"completeness":0,"friction":0},"system":{"total":0,"usefulness":0,"signal_to_noise":0,"adaptability":0,"learnability":0}},"score_rationale":{"setup":{"accuracy":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"relevance":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"completeness":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"friction":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"}},"system":{"usefulness":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"signal_to_noise":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"adaptability":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"},"learnability":{"evidence":"<observed evidence>","deduction":"<reason or no deduction>"}}},"findings":[],"refuted_candidates":[],"improvements":[]}
JSON
```

### `goat-flow manifest [--check] [--format json]`

Print the resolved single-source-of-truth manifest (agent registry, agent capability metadata, installed skills, required files, per-file ownership, and derived facts). Markdown summarizes ownership classes and their update behavior; JSON includes the exact path, canonical source or generator, and ownership class. Pass `--check` to validate that the static manifest matches observed repo state and capability schema (exits non-zero on drift, used by CI).

```bash
npx @blundergoat/goat-flow@latest manifest                    # Print resolved manifest as Markdown
npx @blundergoat/goat-flow@latest manifest --format json      # Machine-readable manifest
npx @blundergoat/goat-flow@latest manifest --check            # Fail if manifest disagrees with live filesystem
```

### `goat-flow stats [--check] [--format json|markdown]`

Report learning-loop health: live entry counts by bucket, stale file refs, and `last_reviewed` freshness. Use `--check` in CI - it exits non-zero if any bucket has a `last_reviewed` date that is missing, malformed, impossible or more than a day in the future, contains stale file references, or has a generated `INDEX.md` that no longer matches its bucket content (`index-stale`; a never-generated index is only an advisory warning).

`--check` also warns when a footgun or lesson file is close to or past its 90-day review limit. The warning starts 14 days before `goat-flow audit --harness` fails the file and never changes the exit status. Each directory gets one warning that names up to three files, oldest first, and counts the rest. To clear it, check the entries against current code, then update `last_reviewed`.

The report also lists **graduation candidates**. The effective incident count is the larger of a valid positive safe-integer `Incident count` and one base incident plus recognized line-start recurrence labels. Only active entries with at least two effective incidents are candidates. Optional `Severity` ranks them globally across lessons and footguns: `SECURITY > CORRECTNESS > INTEGRATION > PERFORMANCE > STYLE`, then effective incident count descending, bucket path and title. Missing or unrecognized severity sorts last and is counted as needing classification. Text and Markdown show at most ten candidates without `Enforced-by`, plus exact counts for the remaining unguarded, guarded, and unclassified entries. Complete JSON retains every candidate, its raw and effective counts, severity, global rank, and enforcement link.

`Enforced-by` names a verified shipped hook, deny rule, audit check, or contract or integration test that covers the failure; a path alone is insufficient. Linked entries remain active and visible in JSON until a human approves resolution. Per the feedback-loop doctrine in [harness-engineering.md](harness-engineering.md), prevention should be promoted to a structural gate (preflight check, CI step, deny pattern) or the entry resolved.

Graduation candidates are report-only: they are omitted from `stats --check`, cannot fail that gate, and have no graduation-specific `--check` mode. A corpus without qualifying entries renders nothing extra.

```bash
npx @blundergoat/goat-flow@latest stats                       # Learning-loop health report
npx @blundergoat/goat-flow@latest stats --check               # CI gate for bucket hygiene + index freshness
npx @blundergoat/goat-flow@latest stats --format json         # Machine-readable report
```

### `goat-flow recall <path> [path...] [--format text|json]`

List active learning-loop entries whose `(search: ...)` evidence anchors cite the files or directories you name. File operands match exact normalized project-relative paths, including equivalent `./` forms. Directory operands match cited files beneath that directory.

Recall prints each matching entry's source path, heading, status, matching citations, and `Decision changed` guidance when present. It never inlines entry bodies or writes output files. Results are ordered by source path and heading, capped at 25 entries, and report the number of additional matches instead of truncating silently.

JSON keeps `matchedPaths` and adds `matchedCitations`, whose items contain `filePath`, `needle`, `status` (`valid` or `stale`) and `reason`. Stale reasons are `missing-file`, `missing-needle` and `gitignored-path`; valid citations have a null reason. Each match also includes `hasStaleCitations`, which covers only citations matching the requested operands. A valid citation means its literal text is present, not that its claim is true.

Text output marks each stale citation with its reason and asks you to reread the source before relying on `Decision changed`. Stale entries keep their existing order and count toward the same result limit; valid text output keeps its current shape.

```bash
npx @blundergoat/goat-flow@latest recall src/cli/server/terminal.ts
npx @blundergoat/goat-flow@latest recall src/cli src/dashboard --format json
```

Use recall after the required INDEX-first Step 0 read when concrete files are already known. It supplements generated learning-loop indexes; it does not replace INDEX retrieval or relevance searches for symptoms and tools.

### `goat-flow learn new [path] --type <kind> --category <bucket> --title <title> [flags]`

Validate and scaffold one explicitly requested footgun, lesson, or pattern.
This is manual authoring, not automatic capture: the command never reads sessions, reports, reviews, or agent output to decide what becomes durable
project knowledge.
Search the generated index and category bucket first; consolidation and the decision to create a new entry remain the author's responsibility.

Use lowercase kebab-case for `--category` and one line for `--title`.
Repeat `--evidence <project-relative-path>` with one same-order `--search <literal>` for each citation.
Footguns require at least one pair plus `--evidence-kind ACTUAL_MEASURED|OBSERVED|EXTERNAL_REFERENCE`; lessons and patterns may omit evidence.
Search values use the same literal citation validator as learning-loop audits, so regex-shaped input is not interpreted as a pattern.

`--dry-run` runs the same destination, schema, duplicate-heading, and citation checks, then prints the entry without writing a bucket or index.
With `--format json`, `learn new` emits `command`, `subcommand`, `targetPath`, `wasWritten`, `warnings`, and `scaffold`.
A real write places the active entry above `## Resolved Entries`, regenerates learning-loop indexes, and runs `stats --check`.
If either follow-up fails after publication, the valid entry remains and the command prints `goat-flow index && goat-flow stats --check` for recovery.
Adjacent atomic replacement prevents partial bytes and the final recheck detects a cooperative editor save.
It does not claim to prevent a lost update in the residual interval after that check.

```bash
npx @blundergoat/goat-flow@latest learn new --type lesson --category verification --title "Check focused proof" --dry-run
npx @blundergoat/goat-flow@latest learn new . --type footgun --category hooks --title "Hook drift" \
  --evidence workflow/hooks/README.md --search "Generated index" --evidence-kind OBSERVED
```

### `goat-flow claims inspect|recover [path] --target <project-relative-path>`

Inspect one path-write ownership marker, or remove only the unchanged marker an operator has confirmed is abandoned.
Use this route when install, hook changes, `learn new`, or index regeneration reports that another cooperating writer owns a target.
Claims never expire, and the command does not infer process liveness, marker age, or abandonment.

Start with the read-only inspection:

```bash
npx @blundergoat/goat-flow@latest claims inspect . --target docs/cli.md
```

When a marker is present, the text result shows its path and SHA-256 plus a copy-ready recovery command. JSON uses `goat-flow.path-write-claim-recovery.v1` and returns `command`, `subcommand`, `status`, `projectRoot`, `targetPath`, `markerPath`, and `markerSha256`. An absent marker has status `absent` and null marker fields.

Before recovery, independently confirm that no writer still owns the named target. Then pass the exact lowercase digest returned by the latest inspection and the separate confirmation flag:

```bash
npx @blundergoat/goat-flow@latest claims recover . --target docs/cli.md \
  --marker-sha256 <64-lowercase-hex> --confirm-abandoned
```

Recovery inspects the marker again and passes that evidence to the removal helper.
A short-lived `<key>.recovery` file beside the claim marker serializes recoveries for one target.
An existing guard returns `recovery-busy`; the CLI names its path and explains how to handle an active or interrupted recovery without removing either file.

Wait for an active recovery to finish. If it was interrupted, stop all writers and recoveries, then inspect the claim directory and marker.
Remove only the abandoned `.recovery` file, then inspect the claim again before retrying.

A missing confirmation, malformed or stale digest, unsafe marker, disappearance, or identity change leaves the claim in place for fresh inspection. There is no force, expiry, process-liveness guess, claim stealing, or automatic claim cleanup. Both subcommands support only terminal text or JSON output; they do not accept `--output`.

### `goat-flow diagnostics context [path] [--agent <id>] [--format text|json|markdown]`

Measure static context pressure from local goat-flow files without runner telemetry, network calls, provider credentials, prompt bodies, or session logs. The report covers root agent instructions, installed skill bodies, manifest-owned skill references, shared references/playbooks, and learning-loop buckets already extracted by the shared facts pipeline.

```bash
npx @blundergoat/goat-flow@latest diagnostics context .                         # All installed agent mirrors
npx @blundergoat/goat-flow@latest diagnostics context . --agent codex           # Codex instruction and skill mirror
npx @blundergoat/goat-flow@latest diagnostics context . --format json           # Stable machine-readable schema
npx @blundergoat/goat-flow@latest diagnostics context . --format markdown       # Paste-ready report
```

Every surface shows UTF-8 bytes, lines, words when available, and a rough token estimate calculated as `ceil(UTF-8 bytes / 4)`. That estimate is a deterministic comparison aid, not the token count from a model invocation. Pressure labels reuse the selected project's instruction line target/limit, ADR-023's dispatcher/functional/reference word budgets, and the existing 40KB learning-loop bucket warning.

The top-five list ranks budgeted surfaces by their measured value divided by the applicable limit. `--agent` narrows instruction and installed-skill measurements to one runtime; without it, each installed agent mirror remains explicit because those runtimes load different paths. JSON uses the timestamp-free `goat-flow.context-report.v1` schema so repeated reads do not gain artificial drift.

`diagnostics` is the shared readout namespace. Context, readiness, support-bundle, and agent/tool threat-model readouts live here instead of adding unrelated top-level commands; unsupported subcommands exit with usage status 2.

### `goat-flow diagnostics readiness [path] [--agent <id>] [--format text|json]`

Summarize a target's static preparedness across Context, Constraints, Verification, Recovery, and Feedback loop before asking an agent to work there. The report reuses harness audit and stack-detection facts; it does not execute target hooks, tests, build scripts, lint, typecheck, formatting, or detected project commands.

```bash
npx @blundergoat/goat-flow@latest diagnostics readiness .                         # Advisory terminal summary
npx @blundergoat/goat-flow@latest diagnostics readiness . --agent codex           # Selected Codex target evidence
npx @blundergoat/goat-flow@latest diagnostics readiness . --format json           # Stable dashboard-ready schema
```

Each concern receives `ready`, `needs-attention`, `not-ready`, or `unknown`, backed by a separate `verified`, `inferred`, `missing`, or `unknown` evidence state. The report lists at most three failed-check blockers in canonical concern order and cites a target repair file only when failure copy, selected-agent detail, or one unambiguous target path supports it.

Detected test, lint, build, and format commands are shown as `inferred` and `disabled`; the readiness command never runs them. JSON uses the timestamp-free `goat-flow.readiness-report.v1` schema and states the no-execution boundary explicitly. Readiness labels are advisory and do not turn harness gaps into a release gate.

### `goat-flow diagnostics bundle [path] [--agent <id>] [--format text|json]`

Create one local, redacted support artifact from existing manifest, config, agent-setup, audit, quality-history, event-metadata, stack, and environment collectors. Use it when a maintainer needs reproducible setup evidence without asking a user to paste several command outputs.

```bash
npx @blundergoat/goat-flow@latest diagnostics bundle .                         # Concise terminal summary
npx @blundergoat/goat-flow@latest diagnostics bundle . --agent codex --format json
npx @blundergoat/goat-flow@latest diagnostics bundle . --format json --output support-bundle.json
```

JSON uses the stable `goat-flow.support-bundle.v1` schema. It includes allowlisted summaries, counts, capability booleans, and hash-only file fingerprints. It omits raw config values and commands, instruction/settings bodies, audit evidence and failure prose, quality finding bodies and report paths, event payloads and project paths, prompts, terminal scrollback, and full logs. Display metadata passes through the shared durable-text scrubber; this is a practical support boundary, not a claim of perfect data-loss prevention.

Successful evidence collection exits 0 when its composed audit passes. An audit-failing bundle remains parseable and exits 1; collection failure exits 1; a missing target exits 2. In JSON mode every one of those paths writes the same envelope before setting the process exit code. Text is intentionally compact and points users to `--format json` for the complete artifact. Bundles stay local unless the user chooses to share or upload them.

### `goat-flow diagnostics threat-model [path] [--agent <id>] [--format text|json]`

Show the configured agent/tool posture a maintainer reviews before trusting local automation. The report covers dangerous shell commands, network access, broad file writes, repository pushes, secret-bearing paths, and tool-call audit logging for each selected agent.

```bash
npx @blundergoat/goat-flow@latest diagnostics threat-model .                         # Compare configured agent surfaces
npx @blundergoat/goat-flow@latest diagnostics threat-model . --agent codex           # Review only the Codex setup
npx @blundergoat/goat-flow@latest diagnostics threat-model . --format json           # Stable PR/release artifact
```

Each surface is `restricted`, `permissive`, `unknown`, `unsupported`, or `not-configured`, with `SECURITY`, `CORRECTNESS`, or `INTEGRATION` severity and an evidence class such as `static-local`, `manifest-declared`, or `not-observed`. `permissive` means a known local control is absent; `unknown` means current facts cannot support either a protected or exposed claim; `unsupported` means the manifest defines no project-local enforcement surface for that runtime.

This command is advisory static analysis. It reuses manifest-backed agent facts and the present-only audit enforcement matrix, does not execute target hooks or project commands, and never reads secret-file contents. A local hook path or registered event is therefore configuration evidence, not proof that an external coding-agent runtime delivered the hook. Readiness and support-bundle output link to this report without copying its classifier.

### `goat-flow index [path]`

Regenerate learning-loop `INDEX.md` files for `.goat-flow/learning-loop/{footguns,lessons,patterns,decisions}/` from bucket content. Each row maps one active entry to its source file with a grep-friendly `(search: "...")` anchor and a one-sentence hook; resolved entries are skipped. Re-running with unchanged buckets produces a zero diff.

When at least one bucket exists, the command holds claims for all four index paths while generating and refuses another cooperating index writer. Absent buckets are skipped; if all are absent, it returns without creating claim state. Run it after adding, editing, renaming, or resolving any learning-loop entry; `stats --check` fails until you do.

```bash
npx @blundergoat/goat-flow@latest index                       # Regenerate all four bucket indexes
npx @blundergoat/goat-flow@latest index ../other-project      # Regenerate indexes in another project
```

### `goat-flow redact [path] [--output <file>]`

Scrub readable continuation text before it reaches disk. Pipe a session, handoff, review, quality, security, or export draft through stdin; the command replaces common token, auth-header, cookie, private-key, URL-secret, CLI-argument, and environment-assignment shapes while preserving ordinary paths, commands, and issue URLs.

```bash
npx @blundergoat/goat-flow@latest redact
npx @blundergoat/goat-flow@latest redact --output .goat-flow/logs/sessions/YYYY-MM-DD-HHMM-handoff-rand5.md
```

Paste the candidate text into stdin and send EOF. Without `--output`, the command prints the scrubbed text to stdout. It recognises common patterns and can miss credentials. Keep scanner matches out of the input and review sensitive material before sharing it.

With `--output`, choose a fresh filename inside the selected project. The command rejects linked parents, writes and checks a private staging file, then creates the destination with a hard link. The filesystem must support hard links. If another writer claims the name first, their file stays intact.

If the command reports that it published the file, check that path before retrying, even on exit code 2. If cleanup is pending, inspect the named staging directory beside the destination. Remove only confirmed staging leftovers. The separate `redactEvidenceText` API records a hash and length without returning readable text.

### `goat-flow review snapshot [request-file]`

Capture the source selected for a review from a JSON request on stdin or in one file.
Use the controlling installation's CLI with `--project <reviewed-root> --expected-version <installed-skill-version>`.
The optional project selects evidence; input and output filenames still resolve from the invoking directory.
Omitting the project retains the current-directory default. The project must resolve to an existing directory.
By default the command prints canonical metadata to stdout. Add `--fingerprint-only` to print `authority.fingerprint` followed by one newline. The command reads selected project files and local Git objects without fetching, and rejects `--output`. Git reads that need stdin create and remove a private temporary file outside the selected project; capture stops if the configured temporary directory is inside it.
Retain the initial response through the review; a later capture is a comparison, never a replacement baseline.
Usage errors and unsupported captures exit `2`; invalid report evidence exits `1` through the validation commands below.

Shape-only request for the operator's staged changes:

```json
{"schema":"goat-review-request/v1","source":{"kind":"staged","base":"HEAD"}}
```

The request requires `schema` and `source`. Optional `execution` defaults to false and `renames` to an empty array.
Unknown or duplicate keys, unsafe integers, ambiguous paths, and unsupported variants are errors.

| Source kind | Exact source fields | Selection |
|---|---|---|
| `pr`, `branch` | `kind,target,head` | Local commit selectors; resolve target tip, head, and one unique merge base. No fetch or remote identity claim. |
| `range` | `kind,left,right,operator` | `..` compares endpoints; `...` uses their unique merge base. |
| `commit` | `kind,commit,parent` | Positive one-based parent number, or null for the sole parent/root. A merge requires a parent number. |
| `staged` | `kind,base` | Resolved base versus complete stage-0 index. Only an actually unborn `HEAD` permits an empty base. |
| `unstaged` | `kind` | Complete index versus live tracked files; excludes untracked files. |
| `worktree` | `kind,base,untracked` | Base versus live tracked files plus the declared untracked selection. |
| `paths` | `kind,paths` | Each member has `path,from`; from is `live`, `index`, or `git`. Git members also require `revision`. |
| `area` | `kind,roots,sample` | Literal live directories; null sample enumerates them, while a path array freezes only that sample. |

Worktree untracked selection is exactly `{"mode":"exclude"}`, `{"mode":"all-nonignored"}`,
or `{"mode":"explicit","paths":[...]}`. Explicit untracked members cannot name index entries.
Paths preserve spaces, quotes, tabs, newlines, pipes, backticks, internal colons, and Unicode without normalization.
Absolute paths, dot/traversal components, backslash separators, duplicate paths, NUL, and non-round-trip UTF-8 are refused.
Area roots and gate working directories may use `.` for the project root.

Area enumeration excludes ignored untracked trees, symlink traversal, and nested repositories.
A standalone folder uses the repository filesystem adapter's build/tool directory exclusions.
Standalone areas containing ignore rules require explicit paths or a Git repository; capture refuses to guess their membership.
Explicit paths may select an ignored regular file. An absent selected file stays in the inventory and cannot support an anchor.
Symlinks, submodules, unmerged/intent-to-add/sparse indexes, and live comparisons needing content conversion are unsupported; a conversion refusal names the first converting path and attribute, or the effective `core.autocrlf` value. Filters and `working-tree-encoding` always refuse. A `text` or `eol` attribute refuses only when Git's conversion would change that live file's bytes, so LF-only files under `* text=auto eol=lf` capture normally and a CRLF save is refused. A file exactly as Git checked it out also captures and stays out of the inventory, such as an untouched `.ps1` under `text eol=crlf`. Its bytes and mode must match what Git, using the current attributes, writes for the compared version: the index for `unstaged`, the requested base for `worktree`. For an edited converted file, select `staged` or explicit `paths`. Under those attributes, a file whose name contains a newline, starts with a double quote or ends in a carriage return is also refused, because Git's path reader cannot hash it by that name.
Multiple merge bases require an explicit two-dot comparison. These refusals never fall back to HEAD or live bytes.

The response has two members:

- `authority`: frozen `goat-review-authority/v1` metadata with exactly `schema,objectFormat,source,index,inventory,renames,workspace,fingerprint`.
- `checkout`: `fingerprint` and `reason`, each string or null. With execution=false both workspace identities are null and reason is `not-requested`.

Resolved source metadata retains `kind` and `requested`, the original source object with its path lists sorted by UTF-8 bytes. Listing the same paths in another order therefore gives the same fingerprint. This covers `paths`, area `roots` and `sample`, and explicit untracked `paths`.
PR/branch add `targetTip,head,comparisonBase,operator`; ranges add `left,head,comparisonBase,operator`.
Commit adds `head,parentNumber,comparisonBase`; staged adds `base`; unstaged adds no extra fields.
Worktree adds `base,untrackedPaths`; paths adds resolved `paths`; area adds selected literal `paths`.
Git IDs are full lowercase SHA-1 or SHA-256 object IDs in the repository's actual format, and commit selectors must resolve as commits.

The sorted inventory contains `{path,old,new}` members. Comparison-less paths/areas use old=null.
An absent side is `{"kind":"absent"}`; a regular file records `kind,from,mode,sha256`.
Index/Git files add `blob`; Git files also add `revision`. Modes are `100644` or `100755`.
Diff inventory lists changed literal paths without rename inference.
Optional rename pairs contain `old,new` and must uniquely pair a deleted member with an added member; they grant no additional authority.

**Check one live file.** From a goat-flow source checkout with dependencies installed, run this in Bash with `sha256sum` available.

```bash
version=$(node -p 'require("./package.json").version')
node --import tsx src/cli/cli.ts review snapshot --project . --expected-version "$version" <<'JSON'
{"schema":"goat-review-request/v1","source":{"kind":"paths","paths":[{"path":"docs/cli.md","from":"live"}]}}
JSON
sha256sum docs/cli.md
```

Check that `authority.inventory[0].path` is `docs/cli.md` and `new.sha256` on that entry matches the digest printed by `sha256sum`. The overall `authority.fingerprint` identifies the snapshot. If the hashes differ, check the selected path and whether it changed between reads. Keep the original capture and repeat the check.

**Send a request from PowerShell.** Build the request as an object, so no JSON quoting is needed. Run this from the project root with goat-flow installed there, and replace `<version>` with that installed version. Keep the first line: Windows PowerShell 5.1 otherwise sends a letter such as `é` in a file name as `?`.

```powershell
$OutputEncoding = New-Object System.Text.UTF8Encoding $false
$request = @{
  schema = 'goat-review-request/v1'
  source = @{
    kind = 'paths'
    paths = @(
      @{ path = 'README.md'; from = 'live' }
      @{ path = 'package.json'; from = 'live' }
    )
  }
} | ConvertTo-Json -Depth 8 -Compress
$request | .\node_modules\.bin\goat-flow.cmd review snapshot --project . --expected-version <version> --fingerprint-only
```

Hashes use exact raw bytes, without Git object framing, filters, text conversion, or newline normalization.
Canonical JSON sorts object keys lexicographically and protocol path arrays by UTF-8 bytes, uses no insignificant whitespace,
and escapes literal <, >, &, backtick, and pipe as lowercase Unicode escapes. Integers must be exact and safe; unpaired surrogates are rejected.
Decimal and exponent spellings are accepted only when their mathematical value is an integer; floating-point rounding cannot select a different parent.
Requests accept ordinary JSON whitespace; frozen authority, gates, and escaped anchors require the canonical spelling.

| Identity | SHA-256 input after its domain prefix and NUL byte |
|---|---|
| `index-v1:sha256:<hex>` | `goat-review-index/v1` + canonical `{objectFormat,entries}`; entries include path, mode, blob, stage, intentToAdd, skipWorktree, assumeUnchanged. |
| `review-v1:sha256:<hex>` | `goat-review-authority/v1` + canonical authority record excluding fingerprint. |
| `workspace-v1:sha256:<hex>` | `goat-review-workspace/v1` + canonical `{head,files,untracked}`; sorted entries contain path, kind, and present-file mode/raw sha256. |
| `gate-v1:sha256:<hex>` | `goat-review-gate/v1` + canonical `{argv,cwd,origin}`. |

Use execution=true in the initial request when a gate is planned.
The authority workspace covers the full selected execution source, including tracked files outside the diff.
The checkout fingerprint independently describes live execution source files and all nonignored untracked files, plus selected ignored files.
Uniform Git/index path selections use that complete Git/index state; mixed selections receive credit only when their selected bytes match one full state.
A sample's execution capture does not claim the surrounding files were reviewed.
Unavailable selected state or incompatible views produce null authority workspace with a reason, so they cannot prove a passing gate.
An unsupported live checkout has a null checkout fingerprint and a reason; a readable fixed Git/index source retains its own workspace identity.
An unrelated live checkout does not change an immutable review fingerprint.

Both full and compact reports require exactly one visible `Authority snapshot: <canonical JSON>` and `Gate authority: <canonical JSON>`.
Full reports put them in the Review Integrity list; compact reports use standalone lines.
Fenced, indented, quoted, or commented examples cannot provide these fields.
The readable Scope snapshot must agree with its authority's source, resolved base/head, fingerprint, and uncommitted state.
Base uses a commit ID, `empty-tree`, `index`, or `n/a`; head uses a commit ID, `index`, `worktree`, or `per-path`.

Ordinary anchors use new-side content, or the old side for a deletion.
For an explicit old side or delimiter-bearing text, use canonical `anchor={"path":...,"search":...,"side":"old|new"}`.
Search text is a nonempty literal matched against raw UTF-8 bytes. The path must belong to the frozen inventory.
Validation rechecks source identity before/after reads and at completion, including zero-finding reports.
Detected drift stops validation; capture does not promise to detect every change-and-revert race.

Gate authority uses exactly `schema,review,trustedBase,hostInstructions,gates`, with schema `goat-review-gates/v1`.
Review is the frozen review fingerprint; trustedBase is a separate full commit ID or null.
Host instruction records contain `reference,sha256`.
Each gate contains `id,argv,cwd,origin,expectedWorkspace,attempts,outcome,reason`:

- argv is a nonempty literal string array, cwd is a project-relative directory, and id binds argv/cwd/origin.
- Git origin contains `kind="git",revision,path,sha256,literal`. Revision equals trustedBase; source bytes must match the hash and contain the literal.
- Host origin contains `kind="host",reference,sha256` and must match a retained host instruction record.
- expectedWorkspace equals the authority workspace. An attempt contains `number,reviewBefore,reviewAfter,workspaceBefore,workspaceAfter,exitCode,output`.
- Before/after measurements use review-v1 or workspace-v1 fingerprints. Null means a measurement was unavailable and cannot earn execution credit.
- Each gate has zero or one attempt, numbered 1. Output is literal and may be empty for a quiet command; null exitCode cannot prove a pass.
- Outcomes are `pass|changed-code|pre-existing|infrastructure|unresolved|skipped|unavailable`. Skipped/unavailable needs a nonempty reason.
- Pass requires exit 0 and matching review/workspace fingerprints before and after. A real wrong-state attempt remains uncredited with reason `selected-state-mismatch`.
- Duplicate gate IDs and retries fail; an empty gate inventory cannot claim `Gates: run`.

The host still establishes trusted instructions, consent, command meaning, and evidence that the process actually ran.
This validator checks declared provenance and state consistency; it does not authenticate permission, launch gates, or provide hostile-checkout containment.
Workspace identity does not prove reproducible dependencies, environment, or sandbox isolation.

### `goat-flow review validate-ledger|validate-draft|validate [input-file] [--output <path>]`

Run the three proof gates from a file or stdin using the controlling installation's version-matched CLI.
`validate-ledger` checks transient refutation records and returns their exact count.
`validate-draft` checks a complete report with `Review validator: pending` before receipt persistence.
For nonzero refutations, append a line containing only `<!-- goat-flow-review-ledger-draft -->`, then the exact transient records.
Zero refutations omit that appendix. Draft validation checks grammar, IDs, counts, and safe fresh destinations without creating files.

After redaction writes the declared receipts, remove the appendix and change the validator field to `validated`.
Final `validate` checks the report and available persisted receipts; it rejects both the draft marker and a pending validator field.
A documented persistence skip remains reportable with reduced confidence and its explicit proof limit.

Use `--project <reviewed-root>` for snapshot, draft, and final validation; `validate-ledger` rejects it because transient ledger grammar has no project.
All four commands accept `--expected-version <installed-skill-version>`. A mismatch fails before input is read.
Omission preserves legacy invocation but does not prove that the CLI matches the skill.
Duplicate, empty, misplaced, or unsupported options exit `2`; help and version do not inspect the selected project.
Structural V1–V6/V8 failures, including unknown degradation flags, exit `1`; advisory V7 shape warnings retain exit `0`.
Validation prints its result to stdout unless `--output` selects a result file.

```bash
goat-flow review validate-ledger --expected-version <installed-skill-version>
goat-flow review validate-draft --project /path/to/reviewed-project --expected-version <installed-skill-version>
goat-flow review validate review.md --project /path/to/reviewed-project --expected-version <installed-skill-version>
goat-flow review validate review.md --output validation.txt
```

### Review integrity contract

Full and compact reports use the same authority, coverage, receipt, count, and gate checks.
The skill's output template and examples provide presentation shapes; these rules determine whether the declarations agree.
Validation does not prove that the reviewer read every file, reasoned correctly, or found every defect.

**Coverage and presentation.** Both forms require the scope, authority and gate snapshots, opened files, Source coverage,
Final dispositions, Evidence, Verdicts, Refutations logged, Gates, Gate evidence, Size, and Degradation evidence.
Full output supplies Conclusion, Degradation flags, and Review validator as list fields; compact output puts them in its summary.
PR provenance is required in both forms. Optional fields become mandatory when their corresponding work exists.

Use canonical JSON for `Source coverage: ["path"]`, `Final dispositions: {"R-001":"confirmed"}`,
`Degradation evidence: {"flag":"reason"}`, `Gate findings: {"<gate-id>":["R-001"]}`, and
`Refuter outcomes: {"R-001":"confirmed"}`. These are illustrative shapes; use captured paths, actual IDs, and current evidence.
An empty array means no selected file was fully examined; an empty object means no entries in that field.
Gate findings and Refuter outcomes may be omitted when inapplicable or supplied as `{}`; explicit `null` is invalid.
Supported legacy simple path lists remain readable, but use JSON for delimiter-bearing filenames.

Size uses `<n> files, <m> changed lines` for diffs and explicit paths, or `<n> files, <m> clusters` for areas, followed by
`(source coverage: <k>/<n> exactly once)`. No extra clauses are accepted.
Both denominators and Size's file count equal the frozen selected inventory. Every opened/completed path is unique and belongs to that inventory.
A selected absent path is not a completed file read. Missing opened files require `files-not-opened`; missing completed coverage requires `chunked-partial`.
Degradation evidence must name each whole missing path; a longer or different filename does not count.
Use JSON-quoted paths inside the reason for filenames containing spaces, quotes, or separators.
Neither undercoverage nor a sample may shrink the denominator.
Area samples retain their roots and selected paths in authority and need a nonempty `## What I Didn't Examine` section describing exclusions.

Compact output is limited to complete diff/PR selections with no active findings, refutations, history, or refuter work and a confident conclusion.
Area and explicit-path reviews use full output. Disclosure-only flags remain visible with their reasons, and a recognised skip keeps its Gates row.
Missing fields require repair; an ineligible selection or confidence level requires full output.

**Findings and refutations.** Every issue has one final disposition: confirmed, adjusted, refuted, or unresolved.
The Final dispositions map and Verdicts totals agree exactly. Confirmed, adjusted, and unresolved IDs appear in Findings or Systemic Patterns.
Refuted IDs stay outside active findings; optional Refuted by Refuter history and available ledger IDs agree with the map.
History contributes neither active evidence nor automated-review totals. Persisted and draft ledgers reject duplicate IDs.
The legacy map omission is accepted only when all active findings can be inferred as confirmed, adjusted/unresolved totals are zero,
and refuted IDs are available from the ledger or the refutation total is zero.

An unresolved item starts its bold title with `Unconfirmed:` followed by a nonempty title, uses `needs-signal` or `needs-decision`, and includes nonempty
`Missing proof:` and `Next check:` text. Preserve demonstrated harm and severity; unresolved gate evidence requires MUST:needs-decision.
Finding evidence is OBSERVED or INFERRED. UNVERIFIED belongs to a non-finding evidence gap, not a finding's Evidence field.
NOT-REPRODUCED findings require their disclosure flag and ID; an inference majority requires exact OBSERVED/INFERRED totals in its reason.

A `yes` refuter row names an actual model and a Refuter outcomes map whose counts and IDs match the accepted host results.
Refuter-confirmed IDs may finish confirmed or adjusted, and refuted results match their final dispositions.
An unresolved result settles nothing, so that ID may finish confirmed, adjusted or unresolved.
Locally verified leads are counted separately and cannot reuse an outcome ID.
Legacy `no` and `skipped` rows have zero counts, model=n/a, and no outcomes; a decline alone does not imply refuter failure.

For numeric PR counts, give each active finding one provenance class. Put the tag in square brackets before the bold title.
The accepted forms are `[overlap-confirmed:<reviewer>]`, `[local-only]`, `[bot-only-locally-verified:<reviewer>]` and `[disputed-match:<reviewer>]`.
Only tags before the title declare provenance or refuter participation. Tags in the explanation carry no credit.
Multiple reviewers may confirm the same class, but its finding counts once. Counters and missed-ID lists match the active prefix tags.
Use `no-automated-review-present` only when a complete check found no automated review. A readable review whose findings were all resolved still gets numeric counts.
For missing or incomplete retrieval, use whole-row `n/a`, `automated-review-uningested` and a reason. Keep verified findings and credit their sources in reconciliation. Omit provenance tags, counts and missed-ID lists.
Outside PR mode, omit provenance. Legacy whole-row `n/a` remains readable.

**Receipts.** Final bundle and nonzero ledger paths stay beneath the selected project's `.goat-flow/logs/review/`.
Every existing ancestor must be a real directory and the leaf a regular file; symlinks and observed substitutions are rejected.
Validation checks the opened file and its ancestry again after reading. An empty redacted bundle is allowed; it is not source authority.
Draft paths must be fresh, with safe existing parents. Draft PASS neither reserves a path nor proves later persistence.
If the compatible redactor is unavailable, use matching `persist-skipped: redactor-unavailable` markers and the degradation flag.
A nonzero draft still includes its exact transient records. Final skipped persistence proves only the declared count and relationships, not stored ledger contents.

**Gate outcomes.** Gate evidence counts distinct recorded commands, never assertions or reported test totals.
Each changed-code/unresolved gate has exactly its required active IDs in Gate findings; other outcomes have no map entry.
An unrelated pass cannot cancel a failure.

| Outcome | Required execution and report consequence |
|---|---|
| pass | One matching attempt with exit 0. |
| changed-code | A completed nonzero exit and linked confirmed/adjusted finding; the host establishes changed-code causality. |
| pre-existing | A completed nonzero exit and host evidence from the base/unchanged authority; diff reviews include an untagged Pre-existing item. |
| infrastructure | A failed or interrupted attempt, nonempty reason, and gate-evidence-incomplete. No changed-code claim follows. |
| unresolved | A completed nonzero exit, gate-evidence-incomplete with its explanation, and a linked unresolved MUST:needs-decision blocker. |
| skipped / unavailable | A selected command with no executed outcome credit; nonempty reason and gates-not-run. An allowed wrong-state attempt stays uncredited. |

All selected commands executed means `Gates: run`; no executed commands permits `skipped (<reason>)` or `unavailable`; mixed execution uses `unavailable`.
No selected commands cannot claim run.

When `gates` is `[]` because of a choice, state it as `Gates: skipped (<prefix> <detail>)` and leave out `gates-not-run`. The prefix is one of:

- `not-needed:` no check applies to this change.
- `ran-elsewhere:` the checks passed outside this review. Their result earns no credit here.
- `not-approved:` the user did not approve running the checks.

Any other reason, a missing detail or `unavailable` still requires `gates-not-run`. So does a selected command that did not run, or an outside check that failed or has no known result.
Use `unavailable` when a required check has no execution evidence, for example because a nested repository prevents the workspace fingerprint.
The validator checks the prefix and detail. It cannot verify the explanation.

Null exit status permits only infrastructure among executed failures.
Incomplete gate explanations name the affected gate IDs.

**Degradation flags.** Degradation evidence contains exactly the selected tokens with nonempty reasons.
`none` means no flags and uses an empty evidence object. Unknown, duplicate, empty, and retired large-*-unchunked tokens fail.
Configured-base-unresolved carries a nonempty base after `=`.

| Token | Required disclosure | Conclusion class |
|---|---|---|
| persist-skipped: redactor-unavailable | Unavailable compatible redactor and matching receipt markers. | coverage-degraded |
| chunked-partial | Missing or incomplete selected paths. | partial |
| gates-not-run | A selected command that did not run, or no selected commands without a recognised skip reason. | coverage-degraded |
| gate-evidence-incomplete | Infrastructure/unresolved evidence and affected gate IDs. | coverage-degraded |
| risk-depth-declined | Declined material-risk depth and its omitted scope. | partial |
| high-inference-ratio | Active INFERRED findings exceed OBSERVED; exact totals. | high-inference |
| files-not-opened | Missing selected paths. | coverage-degraded |
| unfamiliar-area | Unestablished local contract and missing read. | coverage-degraded |
| missing-types | Unavailable type dependency needed for a contract. | coverage-degraded |
| footguns-unread | Relevant unread entry and reason. | coverage-degraded |
| not-reproduced-findings | Active finding IDs and attempted check. | high-inference |
| coverage-degraded | Missing required surface and next check. | coverage-degraded |
| callsite-completeness-grep-only | Symbols searched and semantic-search limitation. Add `coverage-degraded` for callers left unchecked. | disclosure only |
| configured-base-unresolved=&lt;base&gt; | Failed configured base and accepted fallback, if any. | coverage-degraded |
| base-detection-failed | Failed detection and explicitly selected valid comparison. | coverage-degraded |
| base-fetch-skipped | Intentionally skipped fetch; pinned local comparison, no remote-freshness claim. | disclosure only |
| base-fetch-failed | Failed fetch and resolved local comparison; no remote-freshness claim. | coverage-degraded |
| intent-unstated | Missing supplied intent with observable contracts and selected coverage established. | disclosure only |
| automated-review-uningested | Failed or incomplete PR ingestion surface. | coverage-degraded |
| cross-model-refuter-failed | Failed approved attempt or required refuter operation; ordinary decline is insufficient. | coverage-degraded |
| cross-model-unresolved | IDs that the refuter and the final map both leave unresolved. | high-inference |
| refuter-citation-unverified | Material citation the host could not verify. | high-inference |

The validator checks token/field relationships, missing paths, referenced gate/finding IDs, and exact inference totals.
A nonempty explanation does not independently prove the claimed cause or investigation. Flags never waive missing source authority.

Combine confidence limits once: partial takes precedence over coverage-degraded, then high-inference, then confident.
The three disclosure-only flags permit confident. Reduced confidence lowers the finding-derived verdict one rung:
YES → YES WITH CONDITIONS → PARTIAL → NO. Multiple flags do not stack penalties. A partial conclusion also caps the result at PARTIAL.
An active MUST or intent-mismatch still requires NO. Area-audit N/A is separate from a shipping recommendation.
PENDING REFUTER/HUMAN is draft-only and cannot conceal an existing MUST or intent-mismatch.

### `goat-flow security <tools|preview|run|import|report|compare> [path]`

Collect local Semgrep or Gitleaks evidence for a security review. Nothing here needs an account, installs a scanner or uploads code. Results are leads to check in code, and a clean result does not show that code is safe.

```bash
goat-flow security tools .
goat-flow security preview . --scanner semgrep --scope src
goat-flow security run . --scanner semgrep --scope src --authorize <previewDigest>
goat-flow security preview . --scanner gitleaks --history
goat-flow security import . --scanner semgrep --input semgrep.json
goat-flow security report . --input - --output .goat-flow/logs/security/review.md < reviewed.json
goat-flow security compare .
```

| Action | What it does | Starts a program | Writes to the project |
|---|---|---|---|
| `tools` | Shows the installed scanners, their versions and any missing control | no | no |
| `preview` | Shows the scope, counts, exclusions, rules, limits and effects of one scan, with its `previewDigest` | no | no |
| `run` | Runs the approved scan offline in a sandbox | yes | no |
| `import` | Reads a Semgrep or Gitleaks JSON report produced elsewhere | no | no |
| `report` | Saves reviewed leads as one new Markdown file | no | one file under `.goat-flow/logs/security/` |
| `compare` | Shows which leads in saved reports a later equivalent scan still lists | no | no |

Use `--scope` once per file or folder. To scan Git history with Gitleaks, use `--history` instead.
It covers commits reachable from refs or HEAD, including changes made during merges.
Preview withholds a history scan if there are no commits. A detached HEAD can still identify a commit even when there are no branches.
File and history scans have different digests and need separate approvals.

For `--input`, pass a file inside the project or `-` for standard input.

Relative `--input` paths start at the selected project. An `--output` path containing a slash starts at your current directory unless it is absolute. When running `report` from elsewhere, use an absolute output path inside the project's `.goat-flow/logs/security/` folder.

**Where a scan can run.** `run` needs Linux or WSL2, `/usr/bin/bwrap`, `/usr/bin/prlimit`, `/usr/bin/flock` and permission to create user namespaces. On macOS, Windows or a host without those controls, the other five actions still work and `run` is withheld. No flag overrides that.

Preview shows the private scan folder under `$XDG_CACHE_HOME/goat-flow/security`. If `XDG_CACHE_HOME` is unset or relative, goat-flow uses `~/.cache/goat-flow/security`. The folder must be outside the target, owned by you and accessible only to you (mode 0700). One scan at a time can use it. A crash releases the lock automatically. The next run lists any copies left behind.

Install only the scanner you want to run. Importing a report requires neither scanner.

- **Semgrep CE** requires 1.128.0 or a later 1.x release. Install it outside the project with `uv tool` or `pipx`.
- **Gitleaks** requires 8.30.0 or a later 8.x release. The current user or root must install it outside the project. A history scan also needs `/usr/bin/git` owned by root.

**What gets scanned.** The packaged Semgrep rules look for shell commands built from changing values in TypeScript (`.ts`, `.tsx`), Python (`.py`, `.pyi`) and PHP (`.php`, `.phtml`, `.tpl`). Semgrep skips `.mts` and `.cts`. Dependency folders, version-control data, links, files over 1 MB and other file types are left out and counted in the preview. `.gitignore` is not used. To scan with your own rules, run Semgrep yourself and use `import`.

Gitleaks uses the rules built into its program. A files scan reads every file type, though dependency folders, version-control data, links and files over 1 MB are still left out. The project's `.gitleaks.toml` and `.gitleaksignore` are left out and counted, and `gitleaks:allow` comments are ignored. A history scan copies only the repository's objects and refs into a new bare repository, so the project's hooks and Git settings are never used. The copy overrides the project's `.gitattributes` so Git can show changes even in files marked as binary. The scan includes file type changes and compares each merge with its first parent while walking all branches. Linked worktrees, borrowed objects and Git format extensions are refused. A shallow clone gives a `partial` result, and so does any error Gitleaks reports. A lead keeps the rule, path, lines and, for history, the commit. The secret, the matched text and the commit's author and message are dropped.

Gitleaks history scans and imports drop leads whose paths contain spaces or non-ASCII characters. These entries count towards `coverage.droppedEntries` and make the result incomplete.

**Limits.** A scan stops at 5 minutes, 4 GiB of memory, 64 processes or 16 MiB of output. For file scans, the preview walks up to 100,000 directory entries, including excluded entries. It can select up to 5,000 files and 64 MiB. If you exceed a limit, narrow `--scope`. A history scan may copy up to 50,000 object files, 256 MiB and 10,000 distinct refs. History scans accept ref names containing only ASCII letters, digits, dots, hyphens, underscores and slashes. A tag containing `@`, for example, prevents a history scan.

**Exit codes.** `run` and `import` exit 0 for complete evidence, with or without leads, and 1 for incomplete evidence. A refusal or usage error exits 2. `tools`, `preview` and `compare` exit 0 when they can describe the state, including a withheld scan or a skipped report.

**When to approve again.** Changes to the files, history, scope, scanner, rules, limits or private scan folder change the digest.
Run `preview` again and approve the new digest. The sandbox uses private copies of the programs listed under `programDigests`.
If a copy differs from the approved bytes, goat-flow withholds the run.

**Saving a review.** Imported reports are marked `UNVERIFIED` because goat-flow did not observe the scan.
Saving a report requires a filesystem that supports hard links. If the command reports that it published the file, check the saved report before retrying, even on exit code 2. If cleanup is pending, inspect the named staging directory beside the report and remove only confirmed staging leftovers.

Keep every lead when you run `report`. Preserve the rule, path and full commit ID from a history scan. For Gitleaks, use the reported location and independent evidence without copying the matched text.
Mark a lead `verified` only when you can supply every finding field, including `confidence` set to `CONFIRMED` and `evidenceStatus` set to `OBSERVED`. Leave it `unresolved` if evidence is missing. Mark a lead that does not apply as `refuted` with a reason and an evidence anchor.

**Comparing saved reports.** `compare` reads every scanner report in `.goat-flow/logs/security/` and keeps nothing between calls. Each saved report can be up to 2 MiB. The folder can hold up to 200 `.md` files for comparison, including notes and assessments. Only the reserved folder guide `README.md` is exempt. Each lead gets a `presence`, a `reason` and, under `sightings`, every review it has had.

| `presence` | Meaning |
|---|---|
| `reported` | The newest scan of this kind still lists it |
| `not-reported` | A later scan with the same settings finished without this lead. Equal file counts cannot prove it checked the same path. |
| `possibly-moved` | That later scan lists the same rule in a new place. `movedTo` lists up to five paths or commits per lead, sharing an 8 MiB budget across the comparison. `reason` gives the total when the list is shortened. |
| `ambiguous` | Several matches shared one identity, so none can be followed |
| `not-compared` | No later scan did the same work, the later one read fewer files, or the lead is in a report without a scan time |

Two scans did the same work when both were approved and complete, with the same scanner, version, scope, rules and limits. A report with a redacted scope still contributes sightings, but it cannot establish that a later scan omitted a lead. **No value means fixed.** A scanner can stop matching code that is still unsafe, so confirm the change in code and with a test. Files that `compare` cannot use, such as assessments, notes or reports that no longer fit the format, are named under `skipped`. Anyone who can edit the project can also edit a saved report, so use the result to guide a review, not as proof.

**In CI.** This is optional. Run your own pinned scanner, then let goat-flow read its JSON:

```bash
goat-flow security import . --scanner semgrep --input semgrep.json > security-result.json
```

| Exit code | Meaning | What a report-only job does |
|---|---|---|
| 0 | The report is complete, with or without leads | Publish the lead count after checking the scanner job succeeded |
| 1 | The report is incomplete or could not be read as a scan | Fail as a broken check |
| 2 | The request or the input file was refused | Fail as a broken check |

A Gitleaks import uses history mode if any valid lead has a commit, even beyond the first 1,000 leads shown. Otherwise it uses files mode. The import cannot tell which files or commits the scanner read. Even `[]` is a complete report and returns 0. Check the original job's exit status and coverage before treating the check as successful.

Never copy a `previewDigest` into `run` from a job: that approves a scan nobody looked at. The installed playbook `security-regression-testing.md` covers permissions, pinning and pull requests from forks.

ADR-079 explains the sandbox. The installed playbooks `semgrep.md` and `gitleaks.md` in `.goat-flow/skill-docs/playbooks/` cover lead review and the fields a report needs. A saved Gitleaks report puts rotating or revoking the credential first and leaves any history rewrite to the repository's owner.

### `goat-flow plans export <plan-path> [--format markdown|json] [--output <path>] [--force]`

Convert local `M*.md` milestones into portable, redacted Markdown issue bodies or JSON records. Exports retain title, status, the current `statusReason` (`Status reason:` in Markdown), dependencies, objective, scope, boundary notes, task checkboxes, proof and mid-proof items, effort/Actual fields, plan/admin overhead, exit criteria, and stop/rescope conditions. Canonical `Proof` and legacy Testing/Verification Gate headings share the existing verification fields; legacy Kill criteria and STOP conditions remain ordered in the new `stopMarkdown` field.

A missing top-level title is rejected. An explicit Objective wins; otherwise export uses the outcome title without its milestone prefix. Missing status, scope, tasks, proof, exit criteria, or stop/rescope content remains visible as an export warning. Dependencies, a separate Objective, and Boundary Notes are conditional, so their absence does not create warning noise. For an abandoned snapshot, legacy `Abandoned:` text remains readable as a warned fallback when canonical `Status reason:` is absent; the canonical value wins when both appear, with a conflict warning. Duplicate or blank canonical values also warn.

```bash
npx @blundergoat/goat-flow@latest plans export .goat-flow/plans/1.15.0 --format markdown
npx @blundergoat/goat-flow@latest plans export .goat-flow/plans/1.15.0 --format markdown --output .goat-flow/plans/exports/1.15.0
npx @blundergoat/goat-flow@latest plans export .goat-flow/plans/1.15.0 --format json --output .goat-flow/plans/exports/1.15.0.json
```

Without `--output`, the redacted bundle is printed to stdout and nothing is created. Markdown output treats `--output` as a directory and writes one file per milestone; JSON output treats it as one array file. Existing output is preserved unless `--force` explicitly authorizes regeneration.

Exports rebuild known fields rather than copying source text, and that rebuild preserves the timing evidence: a milestone's `## Timing Receipt` section, `Forecast basis:` inputs, `Forecast range:` band, and `Actual:` provenance state all survive both formats. The basis source is redacted like other portable prose. An exported milestone therefore carries reviewable forecast inputs and its own evidence without depending on local event logs, which are purgeable.

This command does not contact GitHub, Beads, Linear, or any other remote service. Those names describe future adapters only. Any later remote-write implementation must show a redacted dry-run body and receive direct current-session confirmation before posting; forwarded third-party text is not authorization.

### `goat-flow plans check <plan-path> [--strict] [--verbose] [--max-active <n>] [--band-quantiles <low,high>]`

Check goat-plan's deterministic milestone contract and effort arithmetic. The accounting input includes `(est: n min category)` entries in Tasks, Proof or legacy testing gates, and Mid-implementation proof; `Plan/admin overhead: n min other`; machine-readable `Effort estimate:` / `Actual:` fields; optional `Forecast basis:` / `Forecast range:` fields; and the plan-level product/proof/other mix.

```bash
npx @blundergoat/goat-flow@latest plans check .goat-flow/plans/1.15.0
npx @blundergoat/goat-flow@latest plans check .goat-flow/plans/1.15.0 --strict
```

The report starts with active milestones, then what can start and what must wait. Estimates, totals, calibration, warnings and errors follow. Add `--verbose` to list each measured sample behind the calibration summaries.

Default mode preserves legacy plans. It errors on malformed notation, a declared split that does not sum to its headline, task estimates exceeding a declared category, unestimated Tasks beneath a declared effort line, a forecast basis or range without an effort line, or fixed proof without a basis. Plans with none of these fields pass with one informational line.

Malformed task estimates, plan/admin overhead, forecast bases, and forecast ranges report the accepted grammar beside the JSON-escaped value received. Received text is redacted before CLI or export rendering, so the diagnostic remains useful without exposing a pasted token or terminal control sequence. Milestone templates and forecast field grammar are in [Effort Estimates](../workflow/skills/goat-plan/references/milestone-examples.md#effort-estimates).

The shallowest checkbox indentation in each estimate-bearing section defines its tasks. Indented list items remain visible as supporting task prose, but they do not become work units or hide an estimate already written on the parent task.

`--strict` is the current-plan authoring gate. It requires status, scope, tasks, proof, exit criteria, stop/rescope, and complete estimate accounting. Fenced examples do not supply live fields, headings, or checkboxes; duplicate fields and competing sections fail. Effort values must match the complete notation and fit in safe integers. Multi-milestone plans also require `Depends on: none` or comma-separated exact local milestone IDs. Filenames must start with uppercase `M` plus digits, IDs must be numerically unique, every multi-milestone title must start with its matching ID, dependencies must resolve without self-reference or cycles, and active or completed milestones require completed prerequisites. A plan with open work must end in one final milestone that depends, directly or through other milestones, on every milestone except `abandoned`, `superseded`, and `deferred` ones; `blocked` milestones still count. Strict mode reports each extra ending as an error, while a plan whose counted milestones are all `complete` gets a warning instead. Prose length, sentence shape, and internal-identifier findings remain advisory for `complete` milestones; structural and lifecycle errors still block, and unfinished milestones retain strict prose checks.

Strict lifecycle checks accept `not-started`, `in-progress`, `testing-gate`, `human-verification-pending`, `blocked`, `abandoned`, `superseded`, `deferred`, and `complete`. A blocked, abandoned, superseded, or deferred milestone requires one nonblank canonical `Status reason:`; legacy-only, duplicate, blank, or conflicting representations fail. A superseded reason must name a successor milestone ID that resolves in the plan and is not the milestone itself. Abandoned, superseded and deferred milestones are terminal: they may keep open checkboxes and a paused receipt, need no Actual, and cannot be depended on by active or complete work. Estimates for abandoned, superseded and deferred milestones move from the `plan:` total to an `excluded:` line; their own rows still show the estimate and any recorded time. A milestone with recorded time but no estimate gets a row too. Every other status rejects a stale reason, so authors remove the field when work resumes or otherwise leaves the exceptional state. The field describes only the current state: it does not record a transition actor, timestamp, or append-only history. Lifecycle checks also reject contradictory snapshots such as checked implementation, proof, mid-proof, or exit items before start; open implementation work at testing; open executor proof or missing Actual at human review; open proof at completion; or active milestones that collide in a lane or exceed the effective cap. Only explicitly tagged `[human]` proof may remain open at `human-verification-pending`; checkbox state never proves who approved a gate.

The active cap defaults to one. A valid `--max-active <n>` overrides `plans.maxActiveMilestones`; `--band-quantiles <low,high>` overrides `plans.forecastBandQuantiles` (default `[10, 90]`). A physically contained canonical `.goat-flow/plans/` path uses its owning project’s `.goat-flow/config.yaml`, including when the selected project is outside the working directory. External or symlink-escaped plan paths use defaults. Supplying both flags avoids reading project config; otherwise malformed canonical config exits `2`. Cap flags require positive safe base-ten integers without leading zeroes; config caps require positive safe integers. Quantile flags use comma-separated decimal numbers and config uses a numeric pair; both require `0 < low < 50 < high < 100`, allowing asymmetric pairs. These flags apply only to `plans check` and never write configuration.

Optional `Lane:` values match `^[a-z0-9][a-z0-9-]{0,39}$`; omitted or empty values share the effective `default` lane. All three active statuses, `in-progress`, `testing-gate`, and `human-verification-pending`, consume their lane and the global cap. At cap one, `active:` rows omit the lane and cap, and strict checks report `multiple active milestones` when more than one is active. Above one, strict checks allow at most one active milestone per lane and reject global overflow; all dependencies still need completion across lanes. Active rows appear at every cap in both strict and non-strict reports; the cap summary appears only above one. Structural lane and cap errors remain strict-only.

Below the active rows, both modes print one readiness line per `not-started` or `blocked` milestone at every cap, with every `ready:` line first: `ready: M21` when every prerequisite is complete and a slot is free, or `waiting: M22 | needs M21 (not-started)` naming each unfinished prerequisite with its status, `cap 1 full: M20 (human-verification-pending)` when the active count has reached the cap, and `status blocked: <reason>` with the redacted `Status reason:` of blocked work, joined with `; ` when several apply. Above cap one the lines also name the milestone's lane (`ready: M21 | lane graph`; `lane writing occupied by M27 (in-progress)`). Deferred, abandoned, superseded, active and complete milestones print no readiness line. These lines report eligibility only: choosing the next milestone stays a human decision, and a `ready:` line grants no writer ownership.

A milestone reads `ready:` only when no correction of an invalid field could make it wait. Invalid or repeated dependency fields report `dependency list invalid`, blank or omitted fields in multi-milestone plans report `dependencies missing`, and self-dependencies report `needs M02 (itself)`; a single-milestone plan may omit or leave the field blank. Dependency-field problems do not hide readiness for unrelated valid milestones. A milestone whose number another file also claims reports `ID duplicated`, and its dependants report `needs M02 (ID duplicated)`. A milestone that depends on one whose Status is missing, unsupported or repeated reports `needs M01 (status missing)` or `needs M01 (status invalid)`. A milestone with such a Status gets no readiness line of its own because it is not known to be unstarted, but it may be active, so it counts toward the cap and its lane: `cap 1 may be full: M04 (status invalid)`. Above cap one, an invalid or repeated Lane reports `lane invalid`, and an active milestone with an invalid Lane could be in any lane: `lane go may be occupied by M18 (in-progress, lane invalid)`.

Strict join errors and finished-plan join warnings are withheld while any dependency field is invalid, repeated, required but missing, unresolved or cyclic, while any Status is missing, unsupported or repeated, or while two files claim one milestone number; unrelated title and prose errors do not suppress join findings.

The planning skill requires one final join: the unique participating dependency sink whose transitive dependencies cover every other participant. `abandoned`, `superseded`, and `deferred` are excluded; `blocked` remains participating. Multiple sinks or uncovered work needs a plan amendment before source work or timing, even after the CLI checker passes. Every milestone retains its own human gate and receipt; the final plan review waits for the join to be `human-verification-pending`, all other participants and join dependencies complete, and no sibling active work. Concurrent lanes require disjoint scopes, applicable write claims, and an agreed merge boundary; lane names grant no writer ownership.

Before using an older checker, stop every extra open receipt, retain one active milestone, and move the others to `blocked`. Each `Status reason:` records the prior state, downgrade pause, and cap-compatible resume condition. Rerun strict validation before downgrade; restore prior states only after lane-cap support returns, preserving task and receipt history.

Both modes read milestone files only; authors separately reconcile ISSUE likely minutes with the headline and map Requirements to outcomes and proof. Strict validation checks supplied deterministic structure, not planning judgment. It does not infer risk level or require assumptions, manual proof, rollback, Boundary Notes, or other conditional fields. Default mode remains legacy-compatible, and neither mode reconstructs approval history or evaluates whether proof is semantically sufficient.

`Actual:` accepts four provenance states: `measured`, `retrospective`, `unavailable`, and `incomplete`. A `measured` Actual must reconcile with a finalized `## Timing Receipt` - its minute allocation and its cited raw seconds both have to match. Untagged legacy numerics classify as `retrospective`, so prose claiming measurement never promotes an Actual the receipt does not back. A malformed receipt fails strict validation when a `measured` Actual claims authority from it or while the receipt is active and controls executing work. Hand-written historical receipts sitting beside retrospective Actuals stay advisory, so finished plans are not invalidated by evidence nothing depends on.

Legacy point-estimate plans need neither `Forecast basis:` nor `Forecast range:`. Supplying a basis requires an `Effort estimate:` headline and its derived range in both default and strict modes. A supplied basis counts positive agent-owned Task, Proof, Mid-proof, and admin entries while excluding fixed proof, `[HUMAN]` and zero-minute items. Its positive low-likely-high rates must be ordered; multiplying them by the unit count derives the range by flooring low (minimum one), rounding likely, and ceiling high. The declared unit count, range, and `Effort estimate` headline must all agree. When the range is missing, or the unit count or range is wrong, the first of those errors prints both corrected lines to paste, with the total that the headline and item minutes must reach. Items without a readable `(est: ...)` entry are not counted, so fix those first. The lines keep the rates already in the file; after an approved scope change, copy `advised rates:` first. Nothing extra prints when the rates are out of order or the milestone has nothing to count. If the check cannot read the old range, the new line drops its note; copy the note from the parse error. A range without a basis also requires the headline and retains its legacy check: `low <= likely <= high`, with likely equal to the headline.

A proof checkbox beginning with `[FIXED]` reserves its positive `(est: N min proof)` for a measured foreground operation. Use the marker in Proof (or Testing Gate) and Mid-implementation proof. A marked milestone requires a forecast basis counting the remaining ordinary items. Add the reserved minutes once to each rounded bound and include them in the proof split. With only fixed items, a zero-unit basis yields the reserved total for all three bounds. A completed marked milestone can still enter whole-milestone comparisons. Its receipt cannot separate fixed time from ordinary work, so the checker excludes it from work-unit rates, replay and project advice.

Calibration output is informational and never affects the exit code. It retains estimate-to-Actual ratios and separately divides raw receipt seconds by matching, countable bases. Only `complete` milestones with `measured` Actuals qualify - `complete` is the human ratification signal, so `human-verification-pending` never calibrates a forecast. Until a milestone is `complete`, the report leaves these summaries out because every one would be empty; `--verbose` prints them anyway. At three or more eligible work-unit samples, the selected plan’s calibration shows the median and the interpolated quantiles (p10/p90 by default) at index `(n - 1) * p` of the ascending sample. These historical quantiles do not promise future coverage. A changed work-unit count remains a validation error. The CLI reports these results but never rewrites the plan.

For a new forecast or an approved scope change, copy the `advised rates:` line. If the destination has no milestones yet, check another milestone-bearing plan in the same project, including an archive. Use the default for the project’s first milestone. The line draws on the newest 40 eligible receipts across the owning project’s plans and archives, using only completions before the check began and breaking ties by ascending plan-relative path. It publishes low, median and high to two decimal places. If the median falls below 1.00 and the high reaches 1.00, the line shows the measured median and raises the advised likely to 1.00. It gives the default 0.50 / 2.50 / 6.00 minutes per unit when there are fewer than three samples, the plan has no project owner, any published rate rounds to zero or the high falls below 1.00. Saved bases keep their issued rates until scope changes.

The separate rule-coverage report replays the selected pair using each eligible milestone’s last closed completion epoch. Equal-time milestones use only strictly earlier groups and enter training together afterward. Predictions require eight earlier eligible receipts and use the published two-decimal rates with the same whole-minute derivation. `scored k of n` distinguishes scored predictions from the full current work-unit cohort; with `--verbose`, per-file lines disclose insufficient history or missing usable completion time, which also excludes training. Empty scored history says `no score`. The verbose lines also list completion order, prior counts, rates, derived bounds and outcomes. Narrower quantiles preserve the median and produce nested intervals on identical scored IDs; observed coverage can stay equal or fall. Historical percentile spans do not promise future coverage. Authored-band coverage remains separate, and the command never rewrites existing forecast fields.

Calibration eligibility uses raw receipt seconds and a positive estimate in both pools. A missing or stale countable basis excludes only the work-unit pool. When completed records exist, the report names each completed-record exclusion and its affected pools, and summarizes non-complete records in one line. A positive receipt that rounds to zero minutes stays eligible and receives a factual note. Short closure work may differ from implementation work, and task decomposition changes minutes per unit; neither a low rate nor a rounded zero proves a late timer or invalid measurement.

Band coverage reports observed inclusion (both endpoints), below/above counts and median high/low width for receipt-backed measured milestones with stored ranges; zero lower bounds produce unbounded width, and an empty cohort reports unavailable percentages and width. Plan total divides summed raw receipt minutes by summed stored forecast minutes over all calibration-eligible IDs, including legacy milestones without ranges, reports its sample count, and describes past totals rather than predictive coverage or estimator bias. When completed milestones without a measured Actual contain closed spans, the line also shows their recorded minutes and milestone count.

Before work starts, the milestone row shows its issued likely estimate and forecast range when present. If the same checklist would get a different forecast at today's published project rates, the `planning comparison:` line shows both budgets. Fixed proof keeps its reserved minutes. The issued estimate stays in the file and is the one used to score the outcome.

Once a milestone has a valid receipt, its row shows closed clock time beside the issued estimate and the owner's explanation. Missing intake can establish an overrun when the recorded work alone exceeds the budget. A clock left running through an idle period cannot establish that. The `budget accuracy:` line shows how many completed estimates have usable measured totals, the median absolute miss in minutes and how often measured work exceeded its issued budget. The comparison uses raw seconds, including overruns shorter than a minute.

The `unit growth:` line counts completed milestones whose current work-unit count differs from their declared forecast basis. The count alone cannot tell whether an author added, removed, or split work. The checker omits the line when every count matches.

Plan-level drift beyond 15 percentage points produces an advisory with exit 0. Roughly 70/20/10 is a flexible diagnostic guide, never a quota or pass/fail rule: consolidate duplicated proof, but retain and explain proof justified by the task's risk. This command remains user-invoked and outside `audit` because plans are optional local workflow state. The report prints to stdout; `--output` and `--force` are rejected.

### `goat-flow plans time <start|stop|status> <milestone-file> [--category <c>] [--finalize|--discard-open]`

The first `start` adds a `## Timing Receipt` at the end of the milestone file. Later transitions update that receipt where it stands and keep any notes, tables or commands around it, so a receipt in an older milestone stays where it is. Put new checklist items under their own `##` heading: `plans check --strict` rejects one left in the receipt's section, because no other check counts it. A transition exits `2` and leaves the file unchanged if the receipt would be hidden by an unclosed code fence or HTML comment, or if a table row is malformed, such as one that lost its opening or closing pipe.

Each timing transition saves a budget comparison inside the receipt when the milestone has a readable estimate. Open the file or use `plans time status` to see how much closed time the clock has recorded against the estimate. An open or discarded span contributes no seconds. JSON timing output includes `estimatedMinutes` and `budgetComparison` when available.

If the agent discovers that work began before the clock, it can record `Actual: unavailable: <what the clock missed>` immediately, or a `retrospective:` figure in minutes once the receipt holds attributable work. Finalizing or reopening the clock preserves either line as written. Refresh a preserved figure from the receipt's allocated minutes before handoff. The closed spans still show how much time was recorded toward the budget.

#### Start and stop the clock

`plans time start` requires exactly one rendered `Status:` field set to `in-progress` or `testing-gate`; fenced and commented examples do not count. Status, stop, finalize, and discard recovery remain available after lifecycle drift. Stop or finalize the clock before changing status to `human-verification-pending`, `blocked`, `abandoned`, `deferred`, `superseded`, or `complete`; strict validation rejects active human-wait and terminal snapshots so those waits cannot inflate measured Actual time.

```bash
goat-flow plans time start .goat-flow/plans/<active>/M01-example.md --category product
goat-flow plans time status .goat-flow/plans/<active>/M01-example.md
goat-flow plans time stop .goat-flow/plans/<active>/M01-example.md
goat-flow plans time stop .goat-flow/plans/<active>/M01-example.md --finalize
```

If the open span exceeds two hours, `stop` and `stop --finalize` exit 2 and preserve the receipt. The error names both recovery flags. Use `status --format json` to inspect the open span's start timestamp. After verifying the duration, repeat the stop with `--confirm-long-span` to record it. To discard the span, use `stop --discard-open` by itself. A span of exactly two hours can close without confirmation.

One span is open per milestone file; separate valid lanes may hold simultaneous spans. `stop` then `start` performs a pause, a resume, or a category change; tag each segment with its main kind of work. If a finalized receipt covered all owner work but edits and checks shared a segment, keep its measured total and allocation. Explain the approximate split on a separate `Actual note:` line. Pause for human input, unrelated work and passive waits expected to exceed about five minutes. Resume before collecting results. List long waits and delegated runs with their counts and elapsed time on a separate `Waits:` line. `stop --finalize` closes the timeline at the human gate. `stop --discard-open` drops a span with no honest end time - a crash, a suspend, a forgotten pause - and permanently marks the receipt `incomplete`; no recovery path invents an end time.

An explicitly authorized reset preserves exact prior receipts and Actual inside fenced `Reset history`, removes their live representations, reopens scoped Tasks/Proof/Mid-implementation proof/Exit checkboxes, clears current Actual and stale Status reason, then sets `not-started` and validates. A paused receipt still counts as live metadata and cannot remain in that state. Human acceptance alone never reopens timing. The [planning lifecycle checklist](../workflow/skills/goat-plan/references/milestone-examples.md#timing-receipts) owns the operation order and approval boundaries.

The milestone path is resolved inside its containing project, and symlinked or hardlinked milestone paths are rejected so a write cannot be redirected outside that root. Each transition also appends a metadata-only `plan.time` event to the local evidence log, but strict validation never reads it: the embedded receipt is the only authority, and deleting local events cannot rot a finalized `measured` Actual. Receipts carry bounded timing metadata only - never prompts, commands, output, or work descriptions.

### `goat-flow events tail [path] [--limit <n>] [--format json]`

Read the newest local evidence-envelope events from
`.goat-flow/logs/events/*.jsonl`. Text output is JSONL for piping; `--format json`
returns a pretty JSON array. Event records are checkout-local runtime continuity,
not committed project knowledge.

Admitted hook registration operations (`hooks sync`, `hooks enable`, `hooks disable`,
`install`, `upgrade`, and the dashboard Hooks and Upgrade routes) append one metadata-only
`hook.registration` event after verification and claim release settle. Each record
captures the operation identifier, actor (`cli` or `server`), entry point, action,
outcome (`changed` when at least one settings file was written, including same-byte
or permission-only rewrites; `unchanged` when no tracked settings file was written;
or `failed`, which takes precedence over `changed` whenever any tracked settings
file has an uncertain write or post-write state, even if a write completed), optional SHA-256 digest of a reviewed confirmation or upgrade ID, and
per-settings-file `write_status`, before/after SHA-256 hashes, and bounded
hook/field/order `changes` (which separate file writes from managed-hook row diffs)
without raw commands, arguments, settings bodies, or reusable approvals. Read-only
queries, previews, refusals, move-only repairs, and receipt-only repairs append no
`hook.registration` event. Logging is best-effort: missing history cannot rule out a
crash, unwritable log directory, or external edit, and a local record cannot prove
human approval or identify a person.

```bash
npx @blundergoat/goat-flow@latest events tail . --limit 20
npx @blundergoat/goat-flow@latest events tail . --limit 50 --format json
```

### `goat-flow setup [path] --agent <id> [--dry-run] [--apply] [--force]`

Generate a setup prompt adapted to the project's current state. An older goat-flow installation routes to the upgrade path instead.

Consumer instruction files use a stable project heading and keep any project-specific product version. Remove an old goat-flow release suffix only after the target's instruction-file review approval; preserve the rest of the heading. Installation identity comes from `.goat-flow/config.yaml`, verified install receipts and consumed artifact stamps. The goat-flow framework's own instruction headers remain versioned for its parity and release checks. `audit --harness` reports a goat-flow release left in a consumer heading through the score-only `instruction-release-stamp` check, which lowers the Context score without failing the audit.

Current-project setup includes the required secret-deny check without running unrelated harness advisories. It names missing required Claude home Read rules for `.netrc`, `.git-credentials`, `.config/gh/hosts.yml` and `.pgpass`, then offers reviewed settings reconciliation. Show the diff and obtain approval before adding missing denies; preserve allow/ask choices and unrelated settings.

Setup's selected-agent audit is static by default. Add `--trusted-target` only when the setup prompt should include runtime deny-hook proof from a checkout whose hook configuration you have inspected and trust.

Supported agent ids are read from `workflow/manifest.json` via `src/cli/agents/registry.ts`, so the CLI help and validation stay aligned with the machine-readable support matrix.

```bash
npx @blundergoat/goat-flow@latest setup --agent claude    # Claude setup/upgrade prompt
npx @blundergoat/goat-flow@latest setup --agent codex     # Codex setup/upgrade prompt
npx @blundergoat/goat-flow@latest setup . --agent codex --dry-run
npx @blundergoat/goat-flow@latest setup . --agent claude --apply
```

Use `--dry-run` to inspect managed template drift without composing a prompt or invoking the installer. Use `--apply` when you want setup to run the deterministic file-copy installer instead of printing a prompt. Use `--force` with `--apply` only after inspection to accept every inspected system-owned conflict. Settings, hook configs, and `.goat-flow/config.yaml` remain preserved; a replaceable user-owned file requires both `--force-user-owned` and a matching `--force-path`.

### `goat-flow install [path] --agent <id> [--dry-run] [--force] [--update-config-version] [--clean-deprecated]`

Copy or update goat-flow system files without an agent: skills, shared skill references, hook scripts, agent settings templates, `.goat-flow/` README/gitignore anchors, and `.goat-flow/config.yaml` when it is missing. Manifest ownership controls every write: system-owned files refresh from canonical sources, user-owned files seed once, generated files name their regeneration command, deprecated files produce cleanup guidance, and external files are never overwritten. Existing user-owned content is preserved; a source-backed replaceable file needs `--force-user-owned` plus a matching `--force-path`. Existing config choices and comments are preserved, but legacy `agents:` allowlists are removed so the dashboard and aggregate CLI audit do not hide supported agent installs. The installer also appends `node_modules/` to the project root `.gitignore` when missing. Supported older installations receive the executing CLI's config version. One-step upgrades start at 1.16.0; older projects must install 1.18.0 first, then retry 1.22.0.

An existing config must record a complete numeric `X.Y.Z` release on a single top-level `version:` line; quoted keys, quoted values, anchors and inline comments are supported. Block scalars, aliases and flow mappings need owner review before installation because the line-based migration cannot preserve them safely. If the project is newer, upgrade the CLI before installing. If the saved version is missing, malformed, a prerelease or otherwise cannot be safely compared, review that value first. Public install and `setup --apply` refuse these targets before writing config, managed files, registrations or receipts. Force and `--update-config-version` cannot override the refusal. A fresh target without a config remains installable. Retired skill names without a config identify a pre-1.0 layout that requires the intermediate upgrade.

Agent settings receive narrow in-place migrations. In both `.claude/settings.json` and `.claude/settings.local.json`, install preserves allow and ask arrays verbatim. It removes `MultiEdit` denies and normalizes deny tool names (`Write` and `NotebookEdit` to `Edit`, `Glob` to `Read`) before applying the remaining migrations: retiring old shell and folder-name rules, expanding broad environment denies, and pairing existing credential-store denies at home and in the project. These changes settle in one install; repeat installation preserves the resulting bytes. Inert allow/ask rules remain visible to audit for deliberate review rather than being activated automatically.

In `.codex/config.toml`, install refreshes the active permission profile when it carries legacy forms, lacks a canonical deny, or retains a retired pattern; project-added denies survive. Both providers print actual permission removals and additions, with rule rewrites shown as removed and added forms. Codex also names access-mode, root-anchor and inheritance changes. Rules already present are not reported as additions. Other missing Claude denies still require the reviewed reconciliation step from `goat-flow setup`; install does not restore the entire template list.

New Claude settings include `Read(**/credentials.json)` and `Edit(**/credentials.json)` for the exact filename within the working directory. These rules leave `credentials.ts`, ordinary `credentials/` folders and `credentials.json.example` usable. Existing settings that lack the pair need reviewed setup reconciliation; when an old `credentials*` deny is retired and the exact pair is incomplete, install names both reviewed replacements without adding them.

The shared references include `.goat-flow/skill-docs/README.md` for meta-reference doctrine, while `.goat-flow/skill-docs/playbooks/README.md` indexes tool/capability playbooks such as `browser-use.md` and `page-capture.md`. Generated or repaired instruction files include a Router Table pointer to `.goat-flow/skill-docs/playbooks/` so agents check local availability playbooks before declaring a tool unavailable.

```bash
npx @blundergoat/goat-flow@latest install . --agent claude
npx @blundergoat/goat-flow@latest install . --agent codex --dry-run
npx @blundergoat/goat-flow@latest install . --agent codex --force
```

Install seeds each user-owned file with a hard link, so a seed never replaces a file that appeared in the meantime and is never visible half-written. Seeding therefore needs a filesystem that supports hard links. A WSL project opened from Windows through `\\wsl.localhost` does not support them: when install would seed a file there, it stops before changing any files. Run goat-flow inside WSL for that project instead.

`--dry-run` prints a read-only preview of the install write set as text or stable `goat-flow.managed-setup-preview.v2` JSON. Every row carries a repository-relative path, its manifest ownership, a state, and the proposed action and reason. Exact-copy `system-owned` templates are classified as `unchanged`, `template-changed`, `local-preserved`, `both-changed`, `added`, `adopted`, `removed`, `peer-managed`, `missing`, or `unmanaged`; `peer-managed` marks a recorded path another installed agent's package still ships, such as that agent's skills, which this install leaves alone. Destinations with no package template use four further states: `user-seeded` for a user-owned file install may create once, `user-preserved` for user-owned content install keeps, `user-migrated` for a user-owned file install edits in place, and `regenerated` for a generated file install rewrites from project state. Every row also carries an `authority` decision - `not-required`, `granted-managed`, `granted-path`, `granted-user-owned`, `withheld`, or `refused-path-safety` - resolved against the same flags apply would use, so dry-run accepts installation authority and migration flags and still writes nothing; the separate `--migrate-state-only` action cannot be combined with it. A blocked preview exits 1; invalid flags exit 2. `--output` is the only optional dry-run write and writes the requested report, not setup state or installed files.

The comparison uses SHA-256 hashes only. `.goat-flow/state/install/managed.json` is the sole project-wide baseline: each managed path has one expected hash, generation, and provenance. The same file carries hashless verified-agent receipts that bind a package version to an exact path and row-generation set. A receipt remains confirmed only while its package version, path set, referenced generations, regular target bytes, and cutover marker still match. Any mismatch makes the receipt stale, so it cannot select an installed agent; the baseline row remains available to distinguish a preserved local edit from a later template change.

Installation records and write locks share the gitignored `.goat-flow/state/` parent: `install/` holds baselines and cutover markers, and `locks/` holds exclusive write claims. Before upgrading a project with `.goat-flow/install-state/` or `.goat-flow/write-claims/`, stop every writer and upgrade every goat-flow process. An applying `goat-flow install` moves those directories to the new layout without rewriting their records; dry-run can read legacy evidence and never moves it. Outstanding claims, unsafe paths, or an occupied destination stop migration without merging or overwriting either directory. Use `claims inspect` and explicit abandoned-claim recovery before retrying when necessary. An interrupted move can be resumed by another install.

If install asks for policy review but dashboard Sync reports legacy local state, stop and upgrade every writer, then run:

```bash
goat-flow install <project-path> --agent <id> --migrate-state-only
```

This explicit action moves only the old bookkeeping directories; it does not install hooks, change policy choices or record a completed install.
It validates existing install evidence and keeps the same unsafe-path, outstanding-claim and occupied-destination refusals.
A repeated request with no legacy state makes no changes.
Use it only with `install`; dry-run, force options, config-version updates and deprecated-file cleanup cannot be combined with it.
Then return to the newer dashboard's Hooks page, review the selected project and approve the separate policy and file-replacement choices.
Retry ordinary install afterward. Review any remaining file conflicts with `--dry-run`, and authorize only the replacements you intend.
A hook review does not approve replacing other installer files; the recovery fixture separately approves `.goat-flow/.gitignore` before convergence.

The old paths disappear after migration; running an older goat-flow version afterward is unsupported.
Hook changes and `learn new` request public install when legacy storage remains.
Claims cover install, hook changes, `learn new`, public `index`, and dashboard index regeneration; direct agent edits remain outside that coverage.
Gitignored state is not disposable cache.

Before `managed.json` exists, the public CLI inventories every supported agent's legacy `.goat-flow/state/install/<agent>.json` evidence together. Clean, version-ordered evidence bootstraps receipt-free v2 state. One malformed legacy file, or equal or unrankable versions that disagree on a path hash, blocks every agent because selecting one agent cannot resolve project-wide history. Repair the paths named by `goat-flow status . --format json`, then rerun that command; `--force` cannot choose baseline history. Once `managed.json` exists, legacy hashes never regain baseline authority. A public install publishes the v2 state and replaces every supported agent file with a hashless cutover marker under the complete write claims before target mutation. A missing or incompatible marker is reported as `cutover-incompatible` and repaired only through the public install path.

The preview lists every path an approved install may write: source-backed `system-owned` manifest records and the selected agent's canonical skill mirror. It also lists `.goat-flow/config.yaml`, the agent's settings and hook config, the project root `.gitignore`, seeded policy guidance, the active-plan marker, commit guidance, `.goat-flow/state/install/managed.json`, every supported agent's `.goat-flow/state/install/<agent>.json` cutover marker, and the generated learning-loop indexes. Two rows appear only when install may write them or the file already exists: `.goat-flow/plans/.active`, which install writes only when exactly one version-named plan directory exists, and commit guidance, which it writes only in a Git project. Old goat-flow files (retired Bash hook files and replaced playbooks) appear as `remove`, `preserve` or `none` rows; deprecated skill folders that `--clean-deprecated` removes and pre-1.9 path migrations are not listed. Markdown that goat-flow does not ship in a goat skill's `references/` folder, including files your team added, appears as `remove`, because install deletes it. To keep one of these files, move it to `docs/coding-standards/` before you install. `upgrade` keeps them.

After managed verification, install-state recording, post-install writes and claim release succeed, public `install` and `setup --apply` print a short closing summary. It counts actual changed preview paths, names replaced local content and observed hook-registration changes by agent and hook, and reports preserved local edits. A disabled Stop registration can be removed; disabled deny policies retain their neutral registrations. Requested force flags alone do not count as completed replacements. Failed or interrupted installs do not print verified completion.

The summary leaves project-specific content and preserved settings for review. It prints `audit`, `stats --check` and, for hook-capable agents, `hooks verify --trusted-target` commands pinned to the executing package version and aimed at the selected target. The verify command uses `--scenario all` to check both policy groups and the agent's enabled, supported optional hooks. When `deny-dangerous` or `deny-git-mutations` is disabled, the summary warns that the check fails while it stays disabled. Inspect and trust that checkout's hook configuration before runtime verification. Disabled hooks stay disabled; install does not run these remaining checks or claim the audit is clean. File counts cover previewed destinations, not cleanup removals. The summary also lists removed files that Git still tracks, so you can stage the deletions before you commit, and files whose mode changed while their bytes did not.

If target writes verify but the final state write fails, the CLI reports that installed bytes were not recorded. The previous baseline remains intact and no new confirmed receipt is published. Repair write access to `.goat-flow/state/install/`, then rerun the exact non-force `goat-flow install` command printed by the failure. Do not delete state or add force: force authorizes inspected target conflicts only and cannot repair malformed or conflicting history, stale receipts, cutover evidence, or orphan rows. Ordinary install retains orphan rows until a separate explicit cleanup contract can prove they are retired; it never prunes them by inference.

A locally edited managed file no longer blocks an upgrade on its own. When your bytes differ but this package ships the same template as your last install, the row reads `local-preserved` and install leaves the file alone while every unrelated write proceeds. Only a genuine template change over your edit becomes `both-changed`, which is a conflict you decide.

The decisions guide, `.goat-flow/learning-loop/decisions/README.md`, has one ownership-transfer exception. Earlier releases seeded it as user-owned and recorded no baseline. An exact copy of a recognised released template refreshes automatically. An inherited custom or unrecognised copy stays `local-preserved`, even without install history or after later template changes; `--force` and `--force-managed` do not replace it. To adopt the current package guide, run `goat-flow install <project> --agent <agent> --force-path .goat-flow/learning-loop/decisions/README.md`. After verification it receives the normal package baseline and follows ordinary managed-file rules.

Keeping an inherited guide leaves that path without a package baseline and prevents a fresh full-install receipt. Other verified files still update normally; the completion summary names the kept guide and adoption command. The same rules apply to a guide in the old `.goat-flow/decisions/` folder: preview inspects it before the installer moves it. Unsafe paths and invalid history still block. The Bash installer no longer ships; use the public CLI for fresh installs and upgrades.

If the preview blocks, inspect the listed paths, then choose the narrowest authority that covers them:

| Authority | Admits |
|---|---|
| `--force-path <path>` | one named `system-owned` conflict or inherited decisions guide; repeat the flag per path |
| `--force-managed` | every inspected `system-owned` conflict |
| `--force` | alias for `--force-managed` |
| `--force-user-owned` plus a matching `--force-path` | replaces exactly the named user-owned file from its template |

`--force-user-owned` on its own exits 2: replacing your content is never a broad choice. A `--force-path` that matches no row in the preview also fails, naming why - a typo, or a user-owned path that still needs `--force-user-owned`. No authority reaches a symlinked, non-regular, or unreadable destination; those stay blocked until you repair the path. The preview itself needs no rollback because it changes nothing. Before an authorized replacement, preserve the listed files with version control or a separate backup; after apply, use that same VCS/backup evidence to restore them if the result is not wanted.

### Upgrading to 1.22.0

Use Node 20.12.0 or newer. For a project older than 1.16.0, use `npx @blundergoat/goat-flow@1.18.0 install . --agent <id>` first.

From the project root, review [all enrolled agents together](#goat-flow-upgrade-path---format-textjson) with `npx @blundergoat/goat-flow@1.22.0 upgrade .`. To refresh one agent, preview its install before applying it:

```bash
npx @blundergoat/goat-flow@1.22.0 install . --agent <id> --dry-run
npx @blundergoat/goat-flow@1.22.0 install . --agent <id>
```

Install preserves saved hook choices and user configuration. By default, it deletes an old goat-flow file (a retired Bash hook file or a replaced playbook)
only when its bytes match the project's install record, including the per-agent records older releases kept.
It keeps an edited or unrecorded copy, a symlink, or a playbook marked user-owned, and names each kept file in its output; the closing summary lists the ones still to review.
To delete an edited copy, save any local changes you want to keep, then rerun install with `--force-path <path>` for that exact file.
`--force-managed` keeps edited copies of these retired files. Git history can restore a committed version of the file. Once a file is gone, install drops its install record.
When an edited old hook file is still registered, install stops for review first: `--force-managed` approves the switch and keeps the file, and `--force-path <path>` approves it and deletes the file.
The preview shows each old file as `remove` (install deletes it), `preserve` (install keeps it) or `none` (already gone; only its record is dropped).
Sync refreshes hooks from the running CLI's bundle; it does not upgrade that CLI.
After upgrading, restart the agent and replace old Bash self-test lines in project instructions with the Node commands in the
[guardrails guide](guardrails.md#verification). The Copilot Unix registration still requires the provider's Bash launch field.
Since 1.17.0, `goat-flow stats --check` fails on each active footgun without an evidence anchor, so a project upgrading from an earlier release may fail it straight away.
Give each one a backticked repository-relative path followed by `(search: ...)` text from that file, or resolve the entry.

With several agents installed, run the pinned install once per agent, in any order. Each install moves its own agent off the retired Bash hooks; it also updates every installed agent's Git-mutation hook registration.
While another agent's config still runs them, the hook files stay, the install still finishes, and its closing summary names each remaining config with its install command.
The install for the last of those agents removes the retired files.

Read the preview before each install. In an agent shell it prints JSON, because JSON is the default whenever output is not a terminal; add `--format text` for the short form.
Its header gives the verdict, the count of rows per action, the user-owned files and other agents' configs this install writes, any skill references it deletes, and, while other agents still run the retired hooks, the configs whose installs finish that cleanup.
In JSON, read the top-level `verdict` for the outcome and `summary` for action counts, affected files and pending cleanup. Another agent's skills read `peer-managed` with action `none`.
The verdict is `pass` when this install has nothing left to write or remove: generated files such as indexes and install records do not count, because install rebuilds them from current state. A kept local edit, a stale install receipt, or another agent's config still running the retired hooks keeps the verdict at `ready`.
After the last agent's install, each agent's preview reads `pass`. Repeating a command whose `--force-path` names a conflict an earlier run already resolved prints a warning and continues.

The first install that changes the project's release copies `.goat-flow/state/install/` (or the older `.goat-flow/install-state/`) to `.goat-flow/state/install-before-upgrade/`, replacing a copy from any other release.
Install publishes the backup while it holds the shared install-state claim. If publication stops partway, retrying finishes the staged copy and its receipt before reading live state again. A retry of the same upgrade keeps the original backup.
If install reports a conflicting pending backup before moving legacy records, stop all writers and move the entire named pending directory to a separate location. Retry the install and keep the saved directory until you verify the new backup's release and restore path.
The install prints how to roll back: restore project files from Git, delete `.goat-flow/state/install/`, then copy the saved folder back to the location that message names.
The backup contains the install records. Git can restore committed content. Save a separate copy of uncommitted edits and untracked files before authorizing their removal.

If installation is interrupted, keep the same pinned package, inspect reported claims with `goat-flow claims inspect . --target <path>`,
and use the [claim recovery command](#goat-flow-claims-inspectrecover-path---target-project-relative-path) only after confirming that the writer has stopped.
Then rerun the pinned install. Do not delete install state or bypass an unresolved policy or local-file review.
Downgrading to a Bash release is unsupported: its installer cannot restore the new registrations, removed files and Node-only prerequisites.

### Upgrading to 1.20.0

If your project needs the earlier release, use the per-agent install steps above with `@blundergoat/goat-flow@1.20.0`. The project-wide `upgrade` command starts in 1.21.0.

### Atomic installer writes

Apply completes each copied, generated, or transformed file in a uniquely named staging directory beside its destination. Only a complete payload is renamed into place. If copy or generation fails, or the process receives `INT`, `TERM`, or `HUP`, the previous destination stays intact and goat-flow removes only its own staging payload. A warning that says `staging cleanup incomplete` includes the exact leftover directory to inspect; goat-flow never recursively removes unexpected content from it.

Adjacent staging keeps the final rename on the destination filesystem. If that rename still fails, goat-flow reports `atomic replacement failed` and stops without a non-atomic copy fallback. Legacy migrations likewise preserve their source when same-filesystem rename cannot be proved. The guarantee is per file rather than whole-install transactional: completed earlier files remain applied when a later file fails.

For a failed staged replacement, no content rollback is needed because the old destination remains visible. For a successful replacement that you later reject, inspect the listed path with `git diff -- <path>` and restore a tracked file with `git restore -- <path>`, or restore an untracked file from the backup taken before apply. Fix the reported path or filesystem problem before rerunning install.

The installer does not create project-specific content such as the instruction file, architecture, code map, glossary, patterns, footguns, or lessons. Run `goat-flow setup . --agent <id>` afterward for the guided prompt that creates or refreshes those surfaces.

### `goat-flow upgrade [path] [--format text|json]`

Run `goat-flow upgrade .` in a terminal. Check the project, versions, enrolled agents, protections and proposed file replacements. Type **Y** to apply the review once for all agents. Press Enter to cancel. Save any local edits you need before replacing official files.

An agent is enrolled when goat-flow finds its install record or managed hook registration. The command uses the running package. Choose that package separately.

**When a coding agent runs the upgrade**, it summarizes the preview, names affected files with local edits or missing baselines, explains protection changes and asks once. After you say yes, it runs `goat-flow upgrade [path] --confirm-upgrade <review-id>` with the exact `reviewId` from that preview. On a refusal or no answer it stops. The CLI checks the project and files again. It relies on the agent to relay your decision honestly. Anyone who can run the command can also supply an answer.

**On the dashboard**, open Hooks, choose **Review project upgrade** and inspect the same changes. **Apply reviewed upgrade** confirms the listed policy changes and official replacements together. An outdated review requires a fresh decision. **Sync official hooks** keeps its separate controls.

- **Official files** include managed templates and skills. Approval replaces the listed copies, including local edits. Project-owned settings keep unrelated entries.
- **Unverified replacements** have no install baseline to distinguish local edits from an older release. Check the listed paths and save any changes you need before approving.
- **Inherited decisions guides** with unrecognized content and no baseline block a project upgrade. Regular `install` keeps your guide. To adopt the package copy, save your changes first, then run `goat-flow install . --agent <id> --force-path .goat-flow/learning-loop/decisions/README.md` and review the upgrade again.
- **Protections** that a retired Bash guard still enforces stay on for every enrolled agent. The review lists retired Claude rules. When retiring a broad credentials rule, the upgrade adds the exact Read and Edit rules for `credentials.json`. Rules restored after the migration stay in place.
- **Retired files** are removed only after registrations move and their contents match the install record. Edited or unknown copies stay. The result lists the files it kept, and any line that still names a removed file in your main instruction files, `package.json`, shell scripts in `scripts/` or GitHub workflows. It distinguishes installation from provider verification.
- **Recovery** starts with the retry command. Stop old writers before moving legacy state. The backup under `.goat-flow/state/install-before-upgrade/` covers install records only. Review the remaining work and confirm it again.

For a read-only preview use `goat-flow upgrade . --format json`. Without an explicit confirmation, redirected input and output also leave the project alone. The `goat-flow.upgrade-preview.v1` result includes `attention`, `agents`, `changes`, `kept`, `localState`, `nextSteps`, `limits`, `confirmationQuestion` and `reviewId`. A `current` preview or successful apply exits 0. An unconfirmed `approval-needed` preview, cancellation, stale review or `blocked` project exits 1.

### `goat-flow status [path]`

Show project adoption state (`bare`, `partial`, `v0.9`, `outdated`, `current`, `error`) and recommended next action (`setup`, `migration`, `upgrade`, `fix`, `audit`, `incomplete`, `none`). Text and Markdown label the saved Project version separately from the executing CLI version. In JSON, `version` remains the CLI version; `projectVersion` contains the complete saved version string, or `null` when absent or unreadable.

An older patch in the supported config format reports `outdated` and recommends `upgrade`. A newer, unrankable or unsafe-to-refresh existing version reports `error` with action `none` and guidance to upgrade the CLI or review the saved entry. Version status alone does not prove a complete installation; run the per-agent audit for validation, and inspect managed-install evidence for receipt or recovery problems.

```bash
npx @blundergoat/goat-flow@latest status .                    # Check current project state
```

### `goat-flow dashboard [path]`

Launch the web dashboard for auditing, setup, and terminal management. The Home learning-loop card shows per-bucket index freshness and can regenerate the selected project's generated `INDEX.md` files. Re-run `goat-flow index` after adding, editing, renaming, or resolving entries; `goat-flow stats --check` fails while the index is stale.

```bash
npx @blundergoat/goat-flow@latest dashboard               # Launch on default port
npx @blundergoat/goat-flow@latest dashboard --dev         # Live reload mode
```

### `goat-flow hooks check "<command>" [project-path] [--format text|json]`

Preview both packaged shell policies without running the supplied command or the project's hooks. Quote the command as a single literal argument so your shell passes it unchanged. If you supply a project path, use an existing directory.

```bash
goat-flow hooks check 'git status' --format text
goat-flow hooks check 'gh pr merge 1' . --format json
```

The guards judge only the text of the command. They never open a script that it runs, so `ALLOW` for `bash scripts/deploy.sh` says nothing about what that script does. See the [limitations](guardrails.md#limitations).

Both guards allow the first example. In the second, `deny-dangerous` allows the command and `deny-git-mutations` blocks the GitHub write. A completed check exits `0` even for `BLOCK`. Read each verdict to decide what to do.

An evaluator failure exits `1` without verdicts. If the command needs an alias lookup, check that Git can start. Invalid usage, including a missing project directory, exits `2`. Put options before `--` if the command text starts with a dash.

The preview shows the selected project, which defaults to the current directory. It reads `.goat-flow/config.yaml` when present and evaluates both guards even if one is disabled. Bounded, read-only Git alias lookups use the selected repository and Git's usual global and system config files. The preview ignores inherited Git config file redirects and injected config entries.

JSON contains the resolved `project` path, `scope` and a `guards` array. Each entry gives the `guard`, its `verdict` (`ALLOW` or `BLOCK`), the block `reason` (null for an allow) and the project `setting` (`enabled`, `disabled` or `unreadable`). Use `hooks list` to inspect the actual registrations.

### `goat-flow hooks <list|enable|disable|sync|verify> [hook-id] [path]`

The project saves each hook's enabled setting in `.goat-flow/config.yaml`. Enabling, disabling or syncing reconciles registrations for supported agents set up in that project. In `hooks list --json`, each hook's `projectAgentIds` lists the agents detected from project files. The `agents` object includes diagnostic records for every known agent.

```bash
npx @blundergoat/goat-flow@latest hooks list                        # Show names, IDs and setup status by agent
npx @blundergoat/goat-flow@latest hooks list --json                 # Machine-readable hook state
npx @blundergoat/goat-flow@latest hooks enable gruff-code-quality   # Enable one hook and sync agent configs
npx @blundergoat/goat-flow@latest hooks disable gruff-code-quality  # Disable one hook and sync agent configs
npx @blundergoat/goat-flow@latest hooks sync                         # Re-apply config.yaml hook state to agent configs
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario deny-hook --trusted-target
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario git-mutations-hook --trusted-target
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario post-turn-hook --trusted-target
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario gruff-hook --trusted-target
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario all --trusted-target
```

If a policy reports `Policy hook unavailable:`, the request was refused. Run `goat-flow hooks list . --format text` from the affected project root. Use a separate terminal if the agent cannot run commands. Review any proposed repair before applying it. Use `goat-flow hooks sync .` for missing or outdated official hooks and `goat-flow upgrade .` to review a project upgrade across enrolled agents. Check the listed replacements and protection changes before confirming. See [recovery for older installations](#recovering-an-older-policy-installation).

`enable` and `disable` require a `<hook-id>` (exit 2 if omitted). `sync` reapplies the `.goat-flow/config.yaml` hook state to supported agent configurations in the selected project without changing which hooks are enabled. It copies official files bundled with the running CLI; it does not download a release or upgrade the package. If you edit the config file by hand, the [hook guide](../workflow/hooks/README.md#turn-a-hook-on-or-off) shows which changes need `sync`.

The dashboard Hooks page provides **Sync official hooks** for the same operation. Missing files and copies identical to the bundle can be installed or adopted safely without previous install history. A pristine file from a recorded earlier install can advance to the current bundle. Differing local files with missing history or proven local edits require a separate replacement review: save wanted edits, inspect the listed files and affected hooks, then explicitly confirm. Cancel sends no replacement request. A changed file, choice, project, or incoming bundle invalidates the review. CLI sync refuses those replacements and directs you to the Hooks page.

GitHub write checks belong to **Block Git and GitHub writes** (saved ID: `deny-git-mutations`). If one policy is on and the other off before or after a change, review changes to the files that assign those checks. **Sync official hooks** on the dashboard Hooks page asks separately about policy choices and replacing local edits. A full project upgrade lets you confirm both together after seeing the complete review. Ordinary install, CLI Sync and force flags cannot make that decision. Once ownership files match the bundle, ordinary Sync needs no repeated policy review.

On a new project, the first sync or toggle that creates `.goat-flow/config.yaml` records the running CLI version. This leaves installation incomplete. Run `install` to finish setup. Sync and toggles preserve existing versions. If retired skills identify a pre-1.0 layout without a config, both actions stop before writing and direct you to install 1.18.0 first.

Sync and toggles check the complete destination set before applying changes and share cooperative write claims with public install. Newer installed hooks, unsafe destinations, invalid configuration or history, and another active writer remain refusals even with replacement approval. Disabled-only existing files stay intact; repairing a shared dependency can change the installation and proof state of another enabled hook, so the page refreshes every affected row.

Successful sync records verified official hook hashes in canonical install history and preserves unrelated rows and full-install receipts. It creates no full-install receipt. If copying or history publication fails after earlier writes, the CLI and dashboard report the changed paths and recovery instructions. Inspect those paths, repair filesystem access, and retry; an interrupted history cutover is repaired through `goat-flow install`. The previous canonical state, or a receipt-free bootstrap checkpoint, remains available for recovery.

#### Hook names and status

Use the ID next to the name in `goat-flow hooks enable` or `goat-flow hooks disable`.

| Hook | ID |
|---|---|
| Block dangerous commands | `deny-dangerous` |
| Block Git and GitHub writes | `deny-git-mutations` |
| End-of-turn safety check | `post-turn-safety` |
| Gruff code quality | `gruff-code-quality` |

`goat-flow hooks list . --format text` groups agents by status. Read **Needs attention** first. A shared repair command can affect several hooks.

| Status | What to do |
|---|---|
| Configured | Local setup is complete. For current delivery evidence, check [provider delivery history](#provider-delivery-history). |
| Needs setup | Follow the listed steps to register the hook or choose scan folders. |
| Needs repair | Review the reported problem and follow the repair steps. Save any local edits before Sync. |
| Disabled | Leave the hook off or enable it with its ID. |
| Unsupported | Choose an agent that supports this hook. |

#### Verify a trusted checkout

Choose an agent with `--agent <id>` and one group with `--scenario`, or use `--scenario all` for a batch. Omitting the scenario exits `2`. Without `--trusted-target`, the verifier returns `unsupported` and leaves checkout hook code untouched. Inspect the checkout before granting trust. Verification replays fixed offline inputs through the exact configured command with bounded output capture. The command operands in the inputs never run. Deny probes use 30 seconds and post-turn and Gruff probes use 90 seconds.

| Group | What a pass establishes |
|---|---|
| `deny-hook` | The handler blocked the secret read and pipe to shell and allowed the read-only control. |
| `git-mutations-hook` | The handler blocked commit, push, destructive Git operations, GitHub writes and a Git environment command. It allowed the read-only control. |
| `post-turn-hook` | Stop accepted valid input and rejected a different event with `input-invalid`. A finding or an incomplete scan can pass the valid input check. Read the observed result to see what Stop found. |
| `gruff-hook` | The checks cover missing identity, a non-source edit that must stay quiet and a missing source file that must produce feedback. An unavailable analyzer can pass the feedback check. A real file scan needs separate evidence. |

Each scenario reports `pass`, `fail`, `unsupported`, `not-configured`, or `error`. When a scenario cannot run, `--format text` shows why, for example `reason=target-marked-untrusted`. Only an accepted expected/observed match with a successfully written local event counts as `pass`. A single-group check exits `1` if any scenario fails to pass. Its JSON uses `goat-flow.hook-runtime-report.v1`.

A batch requires both policy groups to pass. Disabled or provider-unsupported optional groups are skipped. The batch exits `1` when an enabled, supported group has missing setup or failed proof. The batch keeps every group's original result in `goat-flow.hook-runtime-batch.v1`, even after one fails. Its `skippedGroups` array names each skipped group and reason. The `summary.skipped` total counts their scenarios separately from `unsupported` and `notConfigured`. Reports and `hook.verify` events carry hook and scenario ids, verdict metadata, evidence level, duration, and reason codes - never input payloads, command operands, findings, stdout, or stderr.

Both policy hooks default on. Project upgrade keeps any guard still running through a retired Bash registration. During ordinary installation, an explicit new Git-hook choice wins. Otherwise its initial choice inherits the previous effective dangerous-hook setting, including disabled state. The choices and registrations are independent after migration. Disabling a policy keeps shared runtime files; repairing them refreshes all affected Hooks rows and invalidates retained policy proof. Old single-hook proof and settings-layer Git denials cannot satisfy the new Git group's proof contract. Agents never commit or push, even when the Git hook is disabled.

Local replay does not launch the agent, establish live provider delivery or confirm what the model saw. It leaves live support status and `audit --harness` unchanged.

#### Run policy self-tests

In an installed project, run `node .goat-flow/hooks/deny-dangerous.mjs --self-test=smoke` and `node .goat-flow/hooks/deny-git-mutations.mjs --self-test=smoke`. The installed corpus contains only smoke cases. It refuses the default full test and explicit `--self-test=full`.

In a goat-flow framework checkout, run `node workflow/hooks/deny-dangerous.mjs --self-test=full` and `node workflow/hooks/deny-git-mutations.mjs --self-test=full`. Run `node scripts/check-hook-parity.mjs --stage=installed --require-complete` to include startup failures that the self-tests skip.

#### Provider delivery history

In `goat-flow hooks list . --json`, each agent’s `effectiveState.status` records delivery evidence. It reports `provider-capture-earlier-build` for the two policy hooks and Gruff (`PostToolUse`) in Claude Code, Codex CLI, Copilot CLI and Antigravity. The same status applies to Stop in Claude Code, Codex CLI and Antigravity.

Windows and WSL sessions confirmed delivery before the hook files last changed. The CLI and Hooks page show **Configured** when local setup is complete and only the delivery evidence predates the current build. `audit` counts these hooks separately from ineffective hooks. See the [Windows and WSL capture matrix](../workflow/hooks/delivery-history.md#windows-and-wsl-delivery-captures).

Claude Code 2.1.346 delivered both policy reasons, Gruff findings and a Stop repair request on Windows and WSL before the shared hook launcher updates (and Stop also predates the staged-copy isolation change in `post-turn/recovery.mjs`). Local verification checks the installed handlers; only fresh live captures can confirm delivery on the current runtime. Run `goat-flow hooks verify . --agent claude --scenario all --trusted-target` in a checkout you trust to verify local configured commands.

Antigravity CLI 1.5.29 delivered Gruff findings and a Stop repair request on Windows and WSL before the current runtime changes. Local verification checks the installed handlers. Only fresh live captures can confirm delivery on the current build. After reviewing the installed hooks, run `goat-flow hooks verify . --agent antigravity --scenario all --trusted-target` in a checkout you trust.

For Antigravity, the Gruff identity check sends `PreInvocation` without a conversation ID. A prior `missing-tool-identity` result cannot satisfy this check. Rerun `hooks verify` with `--scenario gruff-hook` after updating the installation.

Codex CLI 0.177.1 delivered both shell policy denials, Gruff feedback and a Stop repair request on Windows and WSL. The Windows policy check used Microsoft Execution Containers (`-c windows.sandbox=mxc`) after the legacy sandbox failed to start the allowed commands. Both allowed commands succeeded on both hosts. GitHub connector delivery remains unverified. The captures cover an earlier build. In a trusted project, run `goat-flow hooks verify . --agent codex --scenario all --trusted-target` to check the installed handlers.

The following Codex captures are historical observations of their recorded registrations and runtime bytes.

Goat Flow also registers Codex project hooks for the `PreToolUse` deny policy, opt-in `PostToolUse` Gruff analysis on `apply_patch`, and default `Stop` safety. The Windows registration adds Codex's documented `commandWindows` override, which invalidated the earlier Codex CLI 0.147.0 `PostToolUse` and `Stop` delivery capture.

On 2026-09-21, interactive Linux Codex CLI 0.155.1 delivered registered PreToolUse denials from both deny hooks after native project and handler review. Both probes were blocked, harmless controls succeeded, and the model received the reasons. This superseded the 0.149.0 evidence and set both gates to `scenario-unverified` at the time. This historical capture covers PreToolUse.

A trusted Codex CLI 0.149.1 `exec` capture subsequently completed `apply_patch`, ran Gruff, and delivered its analyzer-only marker through the changed PostToolUse registration. Its registry gate became `scenario-unverified` at the time.

On 2026-09-18, interactive Linux Codex CLI 0.154.0 delivered registered Stop feedback for a conflict, the model repaired the fixture during one automatic continuation, and clean Stop completed. Its registry gate became `scenario-unverified` at the time.

Documentation and captures have no calendar expiry. Revalidate after a relevant provider, mode, trust, event, hook, adapter, or registration change. Exact configured-command replay does not upgrade provider-delivery evidence. Project-layer trust and handler trust remain separate, and app-server, remote execution, platforms and modes absent from the host-specific matrix, and forced-timeout behavior are unclaimed. See the [hook runtime matrix](../workflow/hooks/README.md#agent-event-name-mapping) for registered and disabled combinations.

Linux/macOS compatibility is checked in the native CI matrix at consumer Node 20.12.0 and 24.21.0, using artifacts built with Node 24.21.0. The covered combinations are Claude and Codex PreToolUse, PostToolUse and Stop; Copilot CLI PreToolUse and PostToolUse; and Antigravity PreToolUse. PreToolUse coverage includes both independent deny policies. Native launcher, configured-command replay, evaluator and response-adapter checks establish compatibility at those boundaries.

Live delivery through the current native hooks remains unverified on Linux and macOS. CI does not establish that an authenticated provider fired a hook, showed its result to the model or continued after Stop. The historical Linux captures above describe their tested registrations and runtime bytes; they do not renew delivery evidence for the native runtime. Check the applicable CI result and provider capture separately before making a support claim.

#### Stop recovery and delivery limits

Managed Codex Stop recovery allows one automatic infrastructure retry per verified selected-project/session/explicit-turn identity. Repeated or changed
infrastructure failures then produce a visible incomplete warning; unsafe state warns as unavailable. A new explicit turn gets a fresh allowance, while
fresh findings, skipped content and malformed context still block. The warning leaves other matching hooks free to enforce their own blocks.

Managed hooks capture scan envelopes separately from diagnostics: 65,536 stdout bytes, 4,096 retained stderr bytes and a 1,048,576-byte stderr flood
ceiling. A completed finding survives ordinary diagnostic excess. Replies fit the 10,000-byte serialized provider channel by shortening structured
details and reporting omissions; a timeout, nonzero child exit or invalid envelope still means unavailable coverage.

After refreshing these shared runtime files, start a fresh agent session and renew affected live-provider evidence. The earlier dated captures above
describe their tested bytes; a local replay or lifecycle probe does not renew their final-delivery or model-visibility claims.

#### Setting up Gruff feedback

Gruff feedback is off after a fresh install. It needs two things:

- a Gruff analyzer for each language you want checked, such as `gruff-ts`. You can install it in the project.
- a `.gruff-<lang>.yaml` or `.gruff-<lang>.yml` file in the project, such as `.gruff-ts.yaml`.

With both in place, turn it on, then replay its registered command:

```bash
npx @blundergoat/goat-flow@latest hooks enable gruff-code-quality
npx @blundergoat/goat-flow@latest hooks verify . --agent claude --scenario gruff-hook --trusted-target
```

The missing-file check accepts feedback even when the analyzer is unavailable. To check analysis, edit a source file with a known finding and confirm that the finding comes back.

In Claude Code, the hook runs after the `Edit` and `Write` tools. It does not check files that a shell command changes. Projects set up by 1.22.0 or earlier keep running it after every shell command until you upgrade them or run `hooks sync` with a later release. An older release puts the old registration back.

In Antigravity, `PostToolUse` queues successful edits. Look for feedback at the next `PreInvocation` in the same conversation. Queued paths expire after ten minutes. If no feedback arrives, run Gruff directly to verify the edit.

For each edited file, the hook takes the nearest `.goat-flow/config.yaml` above the file as the owning install and the nearest `.gruff-<lang>.yaml` or `.gruff-<lang>.yml` above the file as the analyzer config. The config search stops at the owning install's root, so a nested install needs its own file. If a folder has both, the hook asks you to keep one. The owning install's `hooks.gruff-code-quality.binaries.<lang>` names an analyzer outside the standard locations; the path is relative to that install and must stay inside it. Setting `enabled: false` there skips that project's files, and no parent project analyses them.

The hook skips untracked files that Git ignores, even when the agent names them. Each file’s own repository determines which rules apply. Tracked files remain eligible even if they match an ignore rule. You can still run Gruff directly on an ignored file.

If an edit names several eligible files, the hook ignores a shared line range even when Git excludes all but one file. It uses each file's patch when available. Otherwise it checks the Git diff for tracked files and scans new files in full.

Outside a Git repository, the hook analyses the whole file unless the agent supplies changed lines for that file. If Git fails while checking a named file inside a repository, the hook reports `git-scope-failed` for that file and continues checking the others.

Only one install's hook runs for an edit, and it analyses only files beneath its own folder. Claude Code uses the install at the folder the session opened when that folder has one; other agents, and Claude otherwise, use the install found from the shell's working directory (its Git root, then the folders above it).

In a workspace that holds several projects, open the session at the workspace root. Each project with its own install keeps its own choice and `binaries` entries. Folders without an install use the workspace root's, so name their analyzers there and give each package its own analyzer config. For example, when the root owns a package that holds TypeScript but no install, its root config names the TypeScript analyzer:

```yaml
hooks:
  gruff-code-quality:
    enabled: true
    binaries:
      ts: gruff-ts/bin/gruff-ts
```

Before upgrading Goat Flow, run `install --dry-run`. `install` and `hooks sync` keep a saved `enabled: false` and saved `binaries` entries, and `hooks enable` keeps the `binaries` entries. The agent-facing detail, including what each hook result means, is in the installed playbook `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` under "Edit Hook Feedback".

#### Upgrading Gruff analyzers

After upgrading a Gruff analyzer, we recommend running its `init --force` command in a **fresh temporary directory** to see the new defaults. Running it in your project can overwrite your config. For TypeScript, run `gruff-ts init --force`. For Go, PHP, Python or Rust, use `gruff-go`, `gruff-php`, `gruff-py` or `gruff-rs` with the same arguments.

Compare the generated `.gruff-<lang>.yaml` with your project config. Merge required schema changes, remove retired rules and keep your supported rule settings, allowlists and ignored paths. Then rerun `analyse` from the project root.

#### Recovering an older policy installation

Use the newer goat-flow package from a normal terminal or a separately running dashboard when the agent's own terminal is blocked.
Select the affected project on the Hooks page and use **Sync official hooks**; review requested policy changes and local-file replacements separately.
If Sync requires legacy-state migration, run the explicit `install --migrate-state-only` recovery action described above, then request a fresh review.
After Sync, change only the affected policy's switch and preserve the sibling choice. Finish any remaining install-file review before retrying install.

This sequence is fixture-verified with a complete pinned v1.16.0 Codex installation on a non-Windows host.
The fixture replays the exact saved general-policy handler against the upgraded project and the Git handler created by the upgrade.
It verifies independent off/on choices, retained user registrations, repeated Sync and target isolation; public-install fixtures cover storage recovery.
A saved choice or configured-command replay does not prove that an existing provider session reloads hooks.
Retry a benign request in that session and record its result; a fresh session is a separate control, not proof that the original session recovered.
Live provider recovery and native Windows replay remain unverified by these fixtures.

## Workflow Examples

Common tasks and the commands to run:

| I want to... | Command |
|--------------|---------|
| Check if my project is ready | `npx @blundergoat/goat-flow@latest audit .` |
| Check harness completeness | `npx @blundergoat/goat-flow@latest audit . --harness` |
| Copy/update system files | `npx @blundergoat/goat-flow@latest install . --agent claude` |
| Get a quality prompt | `npx @blundergoat/goat-flow@latest quality . --agent claude` |
| Get a harness quality prompt | `npx @blundergoat/goat-flow@latest quality . --agent claude --mode harness` |
| Review quality trend history | `npx @blundergoat/goat-flow@latest quality history --agent claude` |
| Compare two saved quality runs | `npx @blundergoat/goat-flow@latest quality diff --agent claude` |
| Scrub a durable handoff before saving it | `npx @blundergoat/goat-flow@latest redact --output .goat-flow/logs/sessions/YYYY-MM-DD-HHMM-handoff-rand5.md`, then paste stdin and send EOF |
| Inspect local dashboard/session events | `npx @blundergoat/goat-flow@latest events tail . --limit 20` |
| Generate a setup prompt | `npx @blundergoat/goat-flow@latest setup . --agent claude` |
| Decide what kind of artifact to author | `npx @blundergoat/goat-flow@latest quality candidacy "..."` |
| Scaffold a new skill after RED | `npx @blundergoat/goat-flow@latest skill new "..." --name <slug> --red-log <session-log>` |
| Explain whether installed skills are statically eligible | `npx @blundergoat/goat-flow@latest skill doctor . --agent codex` |
| Use this in CI | `npx @blundergoat/goat-flow@latest audit . --format json` |
| Export SARIF for code scanning | `npx @blundergoat/goat-flow@latest audit . --format sarif --output goat-flow-audit.sarif` |
| Open the dashboard | `npx @blundergoat/goat-flow@latest dashboard .` |

**CI pipeline example:**

```bash
# Fail the build if audit doesn't pass
npx @blundergoat/goat-flow@latest audit . --format json --output report.json
```

**GitHub code scanning SARIF example:**

```yaml
permissions:
  contents: read
  security-events: write

steps:
  - uses: actions/checkout@v7
  - name: Run goat-flow audit as SARIF
    id: goat-flow-audit
    run: |
      set +e
      npx @blundergoat/goat-flow@latest audit . --harness --check-drift --check-content --format sarif --output goat-flow-audit.sarif
      status=$?
      echo "status=$status" >> "$GITHUB_OUTPUT"
      exit 0
  - name: Upload goat-flow SARIF
    uses: github/codeql-action/upload-sarif@v4
    if: always()
    with:
      sarif_file: goat-flow-audit.sarif
      category: goat-flow-audit
  - name: Enforce goat-flow audit gate
    if: steps.goat-flow-audit.outputs.status != '0'
    run: exit 1
```

The upload step is separate from the audit gate so failed audits still publish their SARIF file. GitHub categories distinguish multiple SARIF uploads for the same commit. Current GitHub code-scanning limits include 10 MB per gzip-compressed SARIF file, 25,000 results per run, and only the top 5,000 results displayed.

**First-time setup:**

```bash
# 1. See where your project stands
npx @blundergoat/goat-flow@latest audit .
# 2. Copy deterministic system files
npx @blundergoat/goat-flow@latest install . --agent claude
# 3. Generate a setup prompt for project-specific files
npx @blundergoat/goat-flow@latest setup . --agent claude
# 4. Open the dashboard for guided setup
npx @blundergoat/goat-flow@latest dashboard .
```

## Help and version flags

| Flag | Description |
|------|-------------|
| `--help, -h` | Show global or contextual help without running a project command |
| `--version, -v` | Show version |

Global `goat-flow --help` stays concise so you can choose a workflow quickly.
Run `goat-flow <command> --help` for contextual help with that command's usage, subcommands, flags, and examples.

Help uses static CLI metadata and returns before command dispatch, so it remains available when the target project is missing, incomplete, or drifted.
Help does not route nested subcommand requests separately: `goat-flow hooks verify --help` shows the top-level `hooks` topic.
Use this reference for the full subcommand grammar.
