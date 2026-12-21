# Code Map

Every path below exists at the repo root of the **goat-flow** Node/TypeScript project. This is a responsibility map, not an exhaustive file inventory: wildcard rows cover cohesive module families. Dependency/build/local outputs (`node_modules/`, `dist/`, `_temp/`, agent worktrees, and runtime logs) are summarized rather than expanded.

## src/cli/ -- TypeScript CLI auditor and dashboard

```text
src/cli/                         = Node CLI, audit engine, dashboard server, prompt builders
├── cli.ts                       = CLI bootstrap, argv parsing handoff, command dispatch
├── cli-parser*.ts               = argv parser, command/flag normalization, and positional rules
├── cli-handlers.ts              = lazy-loaded command handlers for audit, setup, dashboard, quality, stats, diagnostics
├── cli-types.ts                 = parsed CLI command and option types
├── diagnostics-command-parser.ts = `diagnostics context|readiness|bundle|threat-model` positional rules
├── diagnostics-command.ts      = lazy context/readiness/support/threat collection and format dispatch
├── cli-agent-options.ts         = agent flag parsing and validation helpers
├── stats-command.ts             = lazy learning-loop stats extraction and format dispatch
├── cli-output.ts                = stdout and file output helpers
├── cli-error.ts                 = CLIError with exit-code handling
├── redact-command.ts            = stdin-to-stdout/file scrubber for durable continuation text
├── security-command*.ts         = `goat-flow security` argument parsing and its tools, preview, run, import, report and compare actions
├── plans-export*.ts             = redacted local Markdown/JSON milestone preview, export output, and input-error grammar
├── plans-effort.ts              = shared estimate/Actual grammar (counted work, category splits, sums)
├── plans-check*.ts              = legacy-compatible report plus strict accounting gate, graph/structure rules, and calibration summary
├── plans-time.ts                = system-stamped start/stop/status timing spans written into one milestone
├── plans-time-receipt.ts        = receipt grammar, rendering, and deterministic seconds-to-minutes allocation
├── index.ts                     = programmatic library entry and public re-exports
├── constants.ts                 = AUDIT_VERSION, getSkillNames(), and shared constants
├── paths.ts                     = package-root path resolution for source and packaged installs
├── types.ts                     = shared types for agents, facts, config, audit, and filesystem adapters
├── classify-state.ts            = project adoption-state classifier
├── managed-setup-command.ts     = managed preview request validation, report output, and blocked exit status
├── managed-setup-preview.ts     = hash-only three-way managed template classification
├── managed-setup-preview-summary.ts = preview summary, peer-agent labels, pass verdict and dry-run text rendering
├── managed-setup-refresh.ts     = re-records install hashes for mirrors a repository sync copied from current templates
├── managed-setup-state.ts       = validated local install baselines for later managed setup comparisons
├── managed-setup-write-set.ts   = user-owned and generated install destinations plus symlink-safe target inspection
├── managed-setup-authority.ts   = per-path replace authority from --force-path/--force-managed/--force-user-owned
├── managed-setup-admission.ts   = pre-write admission gate; names the narrowest authority that clears each conflict
├── install-command.ts           = claimed install flow: preview, Node apply, verification and receipt publication
├── upgrade-command.ts           = terminal confirmation, text and JSON output
├── upgrade-preview.ts           = enrolled agents, proposed changes and replacement warnings
├── upgrade-review.ts            = review identity, confirmation question and change checks
├── upgrade-apply.ts             = application of the confirmed review and verification of install receipts
├── installer/                   = native installer with per-path authority and recoverable writes
│   ├── apply.ts                 = manifest copies, registration convergence and public writer orchestration
│   ├── atomic-files.ts          = checked adjacent staging, atomic replacement and create-only publication
│   ├── migrations.ts            = residual directory moves that preserve destination collisions
│   ├── config.ts                = narrow config and ignore transformations
│   ├── codex-features.ts        = saved Codex hook-feature migration
│   ├── codex-permissions.ts     = active Codex permission-profile convergence
│   ├── claude-permissions.ts    = Claude deny-rule migration with preserved allow/ask choices
│   └── retired-runtime.ts       = stored-hash retirement, migration review and orphan-row cleanup
├── hooks-command.ts             = CLI entry for hook state, toggles, sync, and explicit runtime proof
├── hooks-runtime-evidence.ts    = bounded managed deny-hook scenarios, verdicts, renderers, and local events
├── hook-spawn-descriptor.ts     = platform replay selection shared by configured verification and audit
├── skill-author*.ts             = `goat-flow skill new` authoring flow, scaffold templates, and RED-log support
├── skill-command-parser.ts      = lightweight `skill new|doctor` positional and flag rules
├── skill-doctor.ts              = read-only installed skill path, invocation, frontmatter, and mirror diagnosis
├── review-command-parser.ts     = `review validate` positional and flag rules
├── review-command.ts            = `goat-flow review` request runner: usage checks, input reading, rendered result and exit code
├── review-validate*.ts          = review Proof Gate parsing, evidence anchors, ledgers, integrity, sections, and verdicts
├── help.ts                      = contextual root and per-command `--help` rendering
├── hook-*.ts                    = provider-neutral hook and verification contracts shared by CLI and server
├── hooks-configured-runtime-evidence.ts = configured-transport probe evidence for installed hooks
├── learn-scaffold.ts            = `goat-flow learn new` guarded entry scaffold
├── learning-loop-recall.ts      = `goat-flow recall <path>` evidence-cited entry lookup
├── managed-install-evidence.ts  = one project-wide install baseline and its conflict reporting
├── path-write-claim.ts          = guarded path-write claims that fail closed on concurrent writers
├── claims-command.ts            = `claims inspect|recover`: one abandoned claim, recovered only with its inspected digest and confirmation
├── local-state-migration.ts     = link-safe relocation of legacy operational state during a quiescent install
├── rendered-markdown.ts         = bounded rendered-text handling for prompt and report surfaces
├── terminal-safe-text.ts        = shared single-line character policy (control, line-separator, bidi) for displayed paths and fields
├── version-compare.ts           = semantic release-version comparison shared by setup and compatibility decisions
│
├── agents/                      = manifest-backed agent registry
│   └── registry.ts              = typed runtime facade for agent metadata
│
├── audit/                       = deterministic setup/agent/harness checks and output rendering
│   ├── audit.ts                 = public audit command orchestration
│   ├── audit-*.ts               = split structure, facts, content, drift-policy, provenance, and summary orchestration
│   ├── check-goat-flow.ts       = setup-scope build checks
│   ├── check-agent-setup.ts     = agent-scope build checks
│   ├── check-agent-common.ts    = shared selected-agent instruction and incident-provenance checks
│   ├── check-agent-codex.ts     = Codex settings: retired hook flags, disabled hooks, invalid permission globs, absent paths
│   ├── check-artifact-integrity.ts = canonical resource identities, references, and mirror maps
│   ├── check-drift.ts           = template-vs-installed skill/reference drift detection
│   ├── check-drift-hooks.ts     = installed hook script, launcher, and host-timeout drift; explicitly disabled hooks are not drift
│   ├── artifact-templates.ts    = shipped-guidance to installed-copy mirror map used by drift checks
│   ├── drift-values.ts          = config-shape guards applied before drift comparisons read user settings
│   ├── resource-references.ts   = local paths named in shipped guidance that an agent could not open
│   ├── check-content-quality.ts = cold-path content-quality lint
│   ├── check-factual-claims.ts  = factual-claim extraction and drift checks
│   ├── check-factual-semantic-drift.ts = semantic factual-claim validation across committed docs
│   ├── check-snapshot-claims.ts = release-frozen snapshot-claim lint
│   ├── check-agent-deny-mechanism.ts = static deny integration checks plus runtime-check composition
│   ├── check-agent-deny-runtime.ts = bounded registered-launcher and deny-hook runtime smoke checks
│   ├── enforcement.ts           = non-gating per-agent enforcement evidence matrix
│   ├── sarif.ts                 = SARIF 2.1.0 projection of the existing audit report
│   ├── skill-docs-contract.ts   = instruction routing and standalone-playbook contract checks
│   ├── provenance-types.ts      = evidence-provenance schema for audit checks
│   ├── render.ts                = text/json/markdown audit renderers
│   ├── types.ts                 = audit report/check/failure types
│   ├── harness-scoring.ts       = folds harness check results into the five concern scores, repairs, and caveats
│   └── harness/                 = 20 advisory/integrity/metric checks across the 5 harness concerns
│
├── config/                      = `.goat-flow/config.yaml` loading and validation
│   ├── index.ts                 = single import path for config types and the loader
│   ├── reader.ts                = config reader, defaults, schema warnings
│   ├── reader-validators.ts     = per-section validators and unknown-key warnings
│   ├── config-vocabulary.ts     = accepted config keys shared by the validator and the merger
│   ├── writer.ts                = targeted top-level block writer for hook toggle state
│   └── types.ts                 = GoatFlowConfig and LoadedConfig interfaces
│
├── detect/                      = installed-agent and project-stack detection
├── diagnostics/                 = read-only local diagnostic collectors and renderers
│   ├── context-report.ts        = static instruction, skill, reference, and memory pressure report
│   ├── readiness-report.ts      = advisory five-concern readiness labels, blockers, and disabled commands
│   ├── support-bundle.ts        = redacted local support evidence and stable JSON bundle
│   └── threat-model.ts          = static agent/tool threat artifact built from local facts; never executes target code
├── evidence/                    = hash-only evidence metadata, readable text scrubbing, create-only report writing, envelopes, JSONL helpers
├── facts/                       = filesystem-backed facts used by audit, stats, and prompts
│   ├── orchestrator.ts          = runs fact extractors and assembles ProjectFacts
│   ├── fs.ts                    = real/test filesystem adapter
│   ├── agent/                   = hook, instruction, routing, skill, and settings facts
│   └── shared/                  = CI, learning-loop, decisions, local-instruction facts
│
├── learning-loop-index/         = generated INDEX.md parser and generator
├── manifest/                    = workflow manifest loader and schema types
├── prompt/                      = setup, quality, artifact, commit, and learning-loop prompt composition
├── quality/                     = skill/reference and instruction scoring, report validation, history, diffs
│   └── instruction-evaluator.ts = checks root AGENTS.md and CLAUDE.md and scores confirmed results
├── security/                    = local scanner evidence under ADR-079
│   ├── contract.ts              = limits, result states, lead identity and exit codes
│   ├── tool-discovery.ts        = finds a trusted Semgrep installation without starting it
│   ├── scan-snapshot.ts         = file selection, exclusion counts and the private source copy
│   ├── scan-preview.ts          = the digest-bound description a person approves
│   ├── containment.ts           = `bwrap` and `prlimit` command, self-test, scan lock and private folder
│   ├── scan-supervisor.ts       = time, output, memory and process ceilings, and cancellation
│   ├── semgrep-adapter.ts       = fixed arguments, packaged-rule check and safe parsing
│   ├── gitleaks-discovery.ts    = finds a trusted Gitleaks program and reads its version without starting it
│   ├── gitleaks-preview.ts      = separate files and history previews for Gitleaks
│   ├── gitleaks-adapter.ts      = fixed arguments and parsing that keeps every secret field out
│   ├── git-history.ts           = history selection from `.git` files and the clean bare copy a history scan reads
│   ├── go-program.ts            = shared discovery of a Go scanner program and the version in its build record
│   ├── evidence-import.ts       = bounded reading of reports produced elsewhere
│   ├── security-report.ts       = validation and Markdown rendering of reviewed leads
│   ├── saved-reports.ts         = bounded, untrusting reader for saved scanner reports
│   └── report-comparison.ts     = compares saved scans and says which leads a later equivalent scan still lists
├── server/                      = dashboard HTTP/WebSocket server and route modules
│   ├── dashboard.ts             = server bootstrap, route dispatch, live reload, shutdown
│   ├── dashboard-routes.ts      = non-terminal route composition
│   ├── dashboard-index-routes.ts = learning-loop index maintenance routes
│   ├── dashboard-*-routes.ts    = audit, project, quality, shell, skill-quality and instruction route groups
│   ├── dashboard-instruction-routes.ts = read-only instruction report for the selected project
│   ├── dashboard-route-context.ts = shared route context: state paths, caches, IO helpers
│   ├── dashboard-route-types.ts = route dependency, request-context, and query-param types
│   ├── dashboard-reporting.ts   = audit report assembly, enrichment, and audit-cache I/O
│   ├── dashboard-project-state.ts = recent-projects identity and on-disk state model
│   ├── dashboard-task-state.ts  = plan/milestone parsing and `.active` marker writes
│   ├── dashboard-assets.ts      = HTML shell and static-asset loading
│   ├── dashboard-terminal.ts    = terminal HTTP routes and WebSocket upgrades
│   ├── terminal.ts              = PTY-backed terminal session manager
│   ├── terminal-spawn.ts        = runner launch commands, environments, and deferred prompt input
│   ├── terminal-reporting-profile.ts = restricted Claude/Codex reporting permission profiles
│   ├── quality-draft-capture.ts = dashboard-staged quality report polling and persistence flow
│   ├── quality-draft-claims.ts  = cross-process ownership and stale-claim fencing
│   ├── quality-draft-receipts.ts = exclusive terminal receipt validation and writes
│   ├── quality-draft-staging.ts = private, race-safe quality staging directory creation
│   ├── terminal-uploads.ts      = terminal image upload validation, sanitization, storage
│   ├── setup-detect.ts          = setup-detection payload helpers
│   ├── safe-exec.ts             = allow-listed, timeout-bounded local command executor
│   ├── decoders.ts              = request payload validation at the server boundary
│   ├── local-paths.ts           = containment guards for browser-supplied paths
│   ├── types.ts                 = shared terminal-session wire types
│   ├── hooks-registry.ts        = manifest-backed hook specs and compatibility metadata
│   ├── agent-hook-command.ts    = builds provider-specific commands and matches managed registrations
│   ├── agent-hook-writer.ts     = reads and writes per-agent hook config entries
│   ├── hook-managed-installation.ts = syncs managed files and verifies trust and release bytes
│   ├── hook-runtime-proof.ts    = promotes hook status from current local verification evidence
│   ├── hook-repair-advice.ts    = repair command or reason shown for each hook state that is not effective
│   ├── hook-registrar.ts        = coordinates registry state, files, configs, and support gates
│   ├── hook-scan-paths.ts       = resolves physical directories and Git roots for post-turn hook registration
│   └── hook-operation.ts        = validates, applies, and verifies complete hook changes under path claims
│
└── stats/                       = learning-loop health report and renderer
```

## src/hooks/ -- Typed source for standalone generated hooks

```text
src/hooks/
├── deny-dangerous.mts           = native policy entrypoint
├── deny-git-mutations.mts       = native policy entrypoint
├── post-turn-safety.mts         = native Stop scanner entrypoint
├── post-turn/                  = native Stop context, neutral-result, controller, scanner-recovery, scanner and credential-assignment modules
│   ├── assignments.mts         = literal credential assignments in config-shaped and Docker files
│   ├── context.mts             = bounded Stop input, scanner state paths and neutral results
│   ├── controller.mts          = configured-root validation, shared child deadline and aggregate result for a non-Git controller
│   ├── recovery.mts            = scanner-owned exact-repeat state and early Git-root failure handling
│   └── scanner.mts             = committable change inventory, whole-file gates, token, assignment and conflict detection, coverage and budget
├── milestone-timing.mts         = context-only pre-tool timing evaluator
├── milestone-timing-advice.ts   = reminder-episode selection and once-per-episode advice state
├── milestone-timing-state.mts   = checkout/session selections, receipt parsing and episode markers
├── gruff-code-quality.mts       = native Gruff entrypoint
├── gruff/                       = per-file ownership, changed ranges, native analyzers and feedback
│   ├── antigravity.mts         = deferred Antigravity edit queue, active claim leases, and expiry notices
│   ├── scope.mts               = provider payload and edited-file owner/config selection
│   ├── ranges.mts              = provider/patch/Git ranges with explicit missing-repository handling
│   ├── analyzer.mts            = standard executable discovery, npm shim resolution and bounded child execution
│   └── feedback.mts            = analyzer protocol validation, attributed findings and direct diagnostics
├── run-hook.mts                 = native launcher API and CLI for selected-root validation, execution and provider delivery
├── hook-launch.mts              = native child launch, selected-root argv and existing path-safety checks
├── hook-supervisor.mts          = native single-result delivery with bounded deadline/output cleanup
├── hook-output.mts              = bounded native result/diagnostic capture and strict UTF-8 completion
├── policy-input.mts             = strict request decoding, provider command/path extraction and the scoped denial shape for both policy candidates
├── policy-heredoc.mts           = non-shell stdin consumers, confirmed inert quoted-body masking and bounded quality-report data
├── policy-words.mts             = C-locale word parsing, path-quote decoding, wrapper payloads and byte-indexed shell parentheses
├── policy-git.mts               = native Git command-bearing config keys, payload transformations and command-hosting environment values
├── policy-prefixes.mts          = timing, privilege and launch-wrapper payload normalization
├── policy-syntax.mts            = redirection stripping, native group boundaries and substitution budgets
├── policy-segments.mts            = command segmentation, native blocks/launches, tracked Git context and the prepared segment context
├── policy-substitutions.mts     = command, arithmetic and process substitution interiors checked before the outer command
├── policy-evaluation.mts        = complete native policy decisions: request routing, segment preparation, rule dispatch and provider responses
├── policy-corpus.mts            = native self-test: materializes smoke or full corpus rows and compares each outcome with the parity rule
├── deny-dangerous/patterns-writes.mts = native Git publication, alias and argument primitives
├── deny-dangerous/git-command.mts = Git command context, saved aliases, write-policy reasons and Git-hosted command discovery
├── deny-dangerous/github-command.mts = GitHub write rules and direct GraphQL classification
├── deny-dangerous/patterns-shell.mts = native cleanup, pipeline, shell/interpreter and script-input helpers and the destructive segment rules
├── deny-dangerous/patterns-paths.mts = native credential paths, search/query data, token-output and redirection checks and the secret segment rules
└── process-tree.mts             = native owned-process cleanup; generated into both hook trees
```

## src/dashboard/ -- Dashboard frontend

```text
src/dashboard/                   = browser dashboard frontend bundled into dist/dashboard
├── index.html                   = dashboard HTML shell source
├── app.ts                       = client-side app entry and view routing
├── styles.css                   = dashboard stylesheet
├── preset-prompts.json          = built-in setup and quality prompt presets
├── globals.d.ts                 = frontend global type declarations
├── dashboard-app-merge.ts       = descriptor merge that stitches Alpine app fragments together
├── dashboard-app-init.ts        = Alpine watcher registration for the app
├── dashboard-app-state-fragments.ts = core state: injected report, project, theme, UI flags
├── dashboard-app-data-loading-fragments.ts = quality/skill loads; guards stale responses
├── dashboard-app-hook-setup-fragments.ts = hook loaders and Hooks/Setup view actions
├── dashboard-app-project-terminal-fragments.ts = project list, terminal, skill-evaluator actions
├── dashboard-app-prompts-audit-fragments.ts = custom prompts, presets, uploads, audit actions
├── dashboard-app-skill-quality-fragments.ts = Skills tab and Skill Evaluator behaviour
├── dashboard-app-instruction-evaluator.ts = report visits and local review prompt drafts
├── dashboard-custom-prompts.ts  = custom prompt management UI
├── dashboard-custom-prompts-actions.ts = custom-prompt surface tags and UI actions
├── dashboard-projects.ts        = project selection and multi-project UI
├── dashboard-prompts.ts         = prompt display and interaction handlers
├── dashboard-readers.ts         = client-side HTTP data readers
├── dashboard-model-readers.ts   = readers for injected shell data and API payloads
├── dashboard-setup-quality.ts   = setup and quality assessment UI logic
├── dashboard-terminal.ts        = xterm.js terminal client integration
├── dashboard-terminal-connect.ts = terminal WebSocket connection and session switching
├── dashboard-terminal-paste.ts  = terminal paste and launch-prompt lifecycle
├── dashboard-terminal-runtime.ts = terminal availability, session refresh, xterm assets, launches
└── views/                       = HTML view templates (about, home, hooks, instruction-evaluator, plans, projects, prompts, quality, settings, setup, skills, workspace)
    ├── about.html               = about view
    ├── home.html                = dashboard home
    ├── hooks.html               = hook state/toggle UI
    ├── instruction-evaluator.html = instruction scores, findings, scoring guide and review prompt
    ├── plans.html               = local plan/task view
    ├── projects.html            = project picker
    ├── prompts.html             = prompt library
    ├── quality.html             = quality history/analysis UI
    ├── settings.html            = settings view
    ├── setup.html               = setup/audit view
    ├── skills.html              = skill inventory/evaluation view
    └── workspace.html           = terminal workspace shell view
```

## workflow/ -- Setup templates, skills, and reference docs

```text
workflow/                        = packaged template source copied into target projects
├── manifest.json                = expected installed files, dirs, agents, hooks, skills, stale names
├── manifest-snapshots/          = frozen snapshot_facts for changelog and release-note checks
│
├── setup/                       = six-step setup prompt sequence
│   ├── 01-system-overview.md    = goat-flow overview and state check
│   ├── 02-instruction-file.md   = instruction-file generation guidance
│   ├── 03-install-skills.md     = skill install and stale-skill cleanup guidance
│   ├── 04-architecture-code-map.md = architecture/code-map creation guidance
│   ├── 05-customise-to-project.md = project-specific config, learning loop, hooks
│   ├── 06-final-verification.md = final audit/preflight verification gate
│   ├── agents/                  = claude, codex, antigravity, copilot setup docs
│   └── reference/               = execution loop, README/gitignore seeds, supporting refs
│
├── skills/                      = goat-* skill templates and shared skill docs
│   ├── goat/SKILL.md            = dispatcher skill template
│   ├── goat-debug/SKILL.md      = debugging and investigation skill template
│   ├── goat-plan/SKILL.md       = milestone planning skill template
│   ├── goat-review/SKILL.md     = code review and audit skill template
│   ├── goat-critique/SKILL.md   = multi-perspective critique skill template
│   ├── goat-security/SKILL.md   = security assessment skill template
│   ├── goat-qa/SKILL.md         = testing-gap analysis skill template
│   ├── goat-qa/references/       = progressive output templates loaded only when rendering QA results
│   ├── goat-clarity/SKILL.md    = bounded comment, naming, and private-placement remediation template
│   ├── reference/               = skill-preamble.md and skill-conventions.md templates
│   └── playbooks/               = ai-image-creation, answering-review-comments, browser-use, changelog, code-comments, github-bug-issues, ticket-notes, gruff-code-quality, hook-policy-testing, naming-and-placement, observability, manual-test-gif, page-capture, cypress, release-notes, semgrep, gitleaks, security-regression-testing, passive-runtime-evidence, dependabot, vulnerability-report-triage, security-incident-handoff, actionlint, skill-playbook-authoring-sync, test-selection, agent-instruction-files, writing-agent-facing-instructions, writing-fidelity-audit, writing-human-facing-prose, writing-sentence-diagnostics, writing-structure-diagnostics
│
├── security/semgrep/            = packaged Semgrep rules and their provenance; read by the CLI and never installed into a project
│
├── hooks/                       = hook templates and agent hook config templates
│   ├── run-hook.mjs             = generated native launcher API and CLI from src/hooks
│   ├── antigravity-hook-bootstrap.cjs = generated bootstrap for Antigravity shell launches
│   ├── hook-launch-runtime.mjs  = managed launcher runtime shared by every provider hook entry
│   ├── hook-launch.mjs          = generated native child launch and path checks from src/hooks
│   ├── hook-supervisor.mjs      = generated native deadline/output supervision from src/hooks
│   ├── hook-output.mjs          = generated bounded native output capture from src/hooks
│   ├── policy-input.mjs         = generated native policy request decoding and command/path extraction
│   ├── policy-heredoc.mjs       = generated stdin consumers, confirmed inert quoted-body masking and bounded report data
│   ├── policy-words.mjs         = generated shell word parsing, path-quote decoding, wrapper payloads and byte-indexed parentheses
│   ├── policy-git.mjs           = generated Git config key, command-payload and command-environment classification
│   ├── policy-prefixes.mjs      = generated timing, privilege and launch-wrapper payload normalization
│   ├── policy-syntax.mjs        = generated redirection, native-group and substitution primitives
│   ├── policy-segments.mjs        = command segmentation, native blocks/launches, tracked Git context and the prepared segment context
│   ├── policy-substitutions.mjs = generated substitution-interior inspection before the outer command
│   ├── policy-evaluation.mjs    = generated complete policy decisions and provider responses
│   ├── policy-corpus.mjs        = generated native self-test over the shipped policy corpus
│   ├── process-tree.mjs         = generated native hook process-tree cleanup from src/hooks
│   ├── hook-provider-adapters.mjs = per-provider payload and response adaptation for hook launches
│   ├── deny-dangerous.mjs       = generated native policy entrypoint
│   ├── deny-git-mutations.mjs   = generated native policy entrypoint
│   ├── milestone-timing.mjs     = generated optional PreToolUse timing entrypoint
│   ├── milestone-timing-state.mjs = bundled selection and receipt reader
│   ├── gruff-code-quality.mjs   = generated native Gruff entrypoint
│   ├── gruff/                  = generated scope.mjs, ranges.mjs, analyzer.mjs, feedback.mjs and antigravity.mjs for native Gruff evaluation and deferred edits
│   ├── post-turn-safety.mjs     = generated native Stop scanner entrypoint
│   ├── post-turn/              = generated assignments.mjs, context.mjs, controller.mjs, recovery.mjs and scanner.mjs for Stop input, configured-root scans, recovery and changed-content scanning
│   ├── gh-graphql-read.cjs      = admits one literal GitHub GraphQL query for the Git policy without executing command text
│   ├── hook-policy-state.cjs    = dependency-free reader of saved hook choices for launchers and installers
│   ├── hook-policy-state.d.cts  = type declarations for the shared hook-choice reader
│   ├── deny-dangerous/          = policy rule modules, Git and GitHub command classifiers and the shared policy corpus
│   ├── agent-config/            = claude, codex, antigravity, copilot hook config templates
│   └── vendor/                  = locked js-yaml and graphql parsers bundled for dependency-free installed hooks
│
└── evaluation/                  = footgun, lesson, and pattern capture templates
```

## scripts/ -- Shell scripts

For local audit and setup, run `node --import tsx src/cli/cli.ts` with the command, target and flags. Run `node --import tsx --test test/integration/setup-quality-lifecycle.test.ts` to exercise both commands on disposable targets.

```text
scripts/                         = development, release, test, and maintenance scripts
├── preflight-checks.sh          = canonical pre-commit/CI-style verification gate
├── preflight-command-runner.mjs = captured Tests runner with TTY heartbeat and process-group timeout cleanup
├── run-tests.mjs                = Node test runner used by npm test scripts
├── build-dashboard-assets.mjs   = copies dashboard assets/views/vendor files into dist
├── bump-version.sh              = version sync across package/config/skills/docs
├── capture-command.mjs         = bounded asynchronous tool output with live byte limits and a deadline
├── check-browser-pins.mjs      = preflight warning when the browser-use or Playwright pins in browser_tools.py trail PyPI or have a security advisory
├── check-gruff-warning-ratchet.mjs = reviewed Gruff warning-debt ratchet: launches the analyzer, prints the verdict
├── gruff-warning-ratchet-checks.mjs = ratchet comparison rules: manifest load/validate, scan shape, debt diff
├── ratchet-failure-report.mjs   = bounded per-category failure collector shared by the ratchet modules
├── check-hook-parity.mjs        = policy parity CLI (`--stage=candidate|installed`), full corpus validation, `--write-smoke` projection, mirror and pack checks
├── check-hook-parity-candidate.mjs = runs the canonical or installed Node policy entrypoints against corpus expectations
├── check-instruction-parity.mjs = instruction-file section/order parity
├── check-touched.mjs            = read-only checks selected from working-tree changes, including deletion and rename triggers
├── check-markdown-links.sh      = markdown link resolver
├── check-package-readme-links.mjs = relative link checks across packed Markdown files
├── check-path-integrity.sh      = docs/code path-reference integrity checks
├── check-versions.mjs           = package/workflow skill version sync
├── dependency-install.sh        = guarded npm install wrapper
├── dependency-update.sh         = guarded dependency update wrapper
├── deploy-landing.sh            = docs/site deployment helper
├── generate-hook-policy-parser.mjs = vendors the locked YAML parser and license for dependency-free installed hooks
├── generate-hook-graphql-parser.mjs = bundles the locked GraphQL parser and license for dependency-free installed hooks
├── generate-hook-runtime.mjs    = emits readable typed hook modules, stamps and installed mirrors; checks drift without writing
├── generate-managed-hook-desired-state.mjs = regenerates the standalone installer's managed-hook contract from the TypeScript writer
├── gruff-ts.sh                  = gruff-ts static-analysis wrapper; args pass through, bare run prints the digest
├── install-browser-tools.sh     = browser-use, Playwright Chromium and GIF-recording tools (ffmpeg) install helper for Linux, WSL and macOS
├── install-browser-tools.ps1    = native Windows counterpart of install-browser-tools.sh (winget ffmpeg, user PATH, .cmd and Git Bash wrappers)
├── mutation-test.sh             = opt-in Stryker mutation-testing helper
├── npm-publish.sh               = npm publish sanity wrapper
├── openai-images.mjs            = OpenAI Images API helper for image playbook trials
├── prettier.sh                  = formatting wrapper
├── prettier-check.sh            = formatting check wrapper
├── profile-dashboard-audit.mjs  = dashboard audit cache/fresh profiling helper
├── refresh-install-records.mjs  = re-records this checkout's install hashes after a mirror sync; run by bump-version.sh
├── repoint-moved-anchors.mjs    = repoints learning-loop/ADR anchors after a symbol moves file
├── setup-initial.sh             = initial repo scaffolding helper
├── start-dev.sh                 = local dashboard dev wrapper
├── warn-node-pty.mjs            = optional terminal dependency check for npm run check:node-pty
├── wsl-compact.sh               = Windows helper (Command Prompt, WSL, or Git Bash; UAC when not admin) that compacts one selected WSL 2 VHDX via DiskPart
├── wsl-disk-cleanup.sh          = in-distro WSL disk report, dry-run, and confirmed cleanup of stale temp/cache files, apt downloads, and old journals
├── installers/                  = installer-related helper scripts
└── maintenance/                 = cleanup, secret scanning, Zone.Identifier removal
```

## test/ -- Hook migration fixtures and controls

Contract tests can pin guidance verbatim. For example, `test/contract/skill-hardening-plan-2.test.ts` (search: `Current objective parsing accepts a bold field`) pins milestone accounting guidance.

```text
test/
├── helpers/hook-entrypoint.ts                  = candidate/installed test selection; complete dependency trees, missing-candidate refusal
├── helpers/windows-bash.ts                     = Git for Windows Bash discovery for restricted environment tests
├── helpers/restricted-consumer-env.ts          = child-only executable allowlist and preload environment
├── helpers/spawn-guard.mjs                     = Node child-process instrumentation, propagation and launch journal; not an OS sandbox
├── helpers/check-installed-policy.ts          = selected policy transport; command inputs remain inert classifier data
├── integration/restricted-env-controls.test.ts = actual named/namespace/require denials, stripped-child propagation and clean Node/Git/analyzer control
├── integration/hook-parity.test.ts             = corpus validation, candidate and installed stage, mirror and npm-pack inventory controls
├── integration/post-turn-safety-hook.helpers.ts = selected scanner transport and declared absolute command-fault fixtures
├── integration/gruff-code-quality-smoke.helpers.ts = selected Gruff transport and Node analyzer programs outside analyzed projects
├── integration/packaged-hook-install.test.ts   = isolated npm install, public types, CLI and hook corpus byte identity
├── unit/hook-entrypoint.test.ts                = selector refusal and no-fallback controls
└── fixtures/hooks-bash/                        = retired Bash hook copies and reference outcomes kept as cited learning-loop evidence; nothing runs them; never packed
```

`.github/workflows/ci.yml` owns native Linux/macOS/Windows floor/LTS controls and a separately identified WSL2 route; both run the installed policy stage and the owning hook suites on Node 20.12.0 and 24.21.0.

`workflow/hooks/deny-dangerous/corpus.json` is the full policy reference and stays in the framework checkout. `node scripts/check-hook-parity.mjs --write-smoke` derives `workflow/hooks/deny-dangerous/corpus.smoke.json` and the installed `.goat-flow/hooks/deny-dangerous/corpus.json`. The installer, Sync and selected-agent audit use the source declared in `workflow/manifest.json`.

## docs/ -- Documentation

```text
docs/                            = user and maintainer documentation
├── cli.md                       = CLI command reference
├── dashboard.md                 = dashboard views, terminal behavior, HTTP APIs
├── skills.md                    = goat-* skill overview and routing guide
├── guardrails.md                = deny/gruff hook behavior and verification
├── audit-and-quality.md         = audit vs quality model and report lifecycle
├── audit-checks.md              = deterministic audit check inventory
├── harness-audit.md             = harness audit reference
├── harness-engineering.md       = five-concern harness engineering model
├── harness-quality.md           = harness quality assessment guidance
├── skill-authoring.md           = skill creation/evaluation workflow
├── skill-quality-config.md      = project overrides for skill-quality scoring
├── coding-standards/            = code review, conventions, frontend, git commit docs
│   ├── code-review.md           = review expectations and finding standards
│   ├── conventions.md           = general repo conventions and command expectations
│   ├── frontend.md              = TypeScript/frontend conventions
│   └── git-commit-message.md    = commit message conventions
├── assets/                      = documentation images
└── site/                        = standalone landing pages and OG assets
```

## .goat-flow/ -- Framework state (mostly gitignored)

```text
.goat-flow/                      = goat-flow's installed framework state for this repo
├── config.yaml                  = goat-flow config: version, skill install list, hook toggles, telemetry
├── security-policy.md           = optional user-owned security guardrails; read `.goat-flow/security-policy.md` when present
├── architecture.md              = canonical architecture and persistence tiers
├── code-map.md                  = this file
├── glossary.md                  = project terms and canonical surfaces
├── state/                       = gitignored install baselines and exclusive path-write claims
├── learning-loop/               = durable project knowledge
│   ├── decisions/               = ADRs and decision indexes
│   ├── footguns/                = architectural traps with semantic-anchor evidence
│   ├── lessons/                 = behavioural mistake records and prevention rules
│   └── patterns/                = successful reusable approaches
├── hooks/                       = committed central hook dispatchers and policy store
│   ├── run-hook.mjs             = generated native launcher API and CLI from src/hooks
│   ├── antigravity-hook-bootstrap.cjs = generated bootstrap for Antigravity shell launches
│   ├── hook-launch-runtime.mjs  = managed launcher runtime shared by every provider hook entry
│   ├── hook-launch.mjs          = generated native child launch and path checks from src/hooks
│   ├── hook-supervisor.mjs      = generated native deadline/output supervision from src/hooks
│   ├── hook-output.mjs          = generated bounded native output capture from src/hooks
│   ├── policy-input.mjs         = generated native policy request decoding and command/path extraction
│   ├── policy-heredoc.mjs       = generated stdin consumers, confirmed inert quoted-body masking and bounded report data
│   ├── policy-words.mjs         = generated shell word parsing, path-quote decoding, wrapper payloads and byte-indexed parentheses
│   ├── policy-git.mjs           = generated Git config key, command-payload and command-environment classification
│   ├── policy-prefixes.mjs      = generated timing, privilege and launch-wrapper payload normalization
│   ├── policy-syntax.mjs        = generated redirection, native-group and substitution primitives
│   ├── policy-segments.mjs        = command segmentation, native blocks/launches, tracked Git context and the prepared segment context
│   ├── policy-substitutions.mjs = generated substitution-interior inspection before the outer command
│   ├── policy-evaluation.mjs    = generated complete policy decisions and provider responses
│   ├── policy-corpus.mjs        = generated native self-test over the shipped policy corpus
│   ├── process-tree.mjs         = generated native hook process-tree cleanup from src/hooks
│   ├── hook-provider-adapters.mjs = per-provider payload and response adaptation for hook launches
│   ├── deny-dangerous.mjs       = generated native policy entrypoint
│   ├── deny-git-mutations.mjs   = generated native policy entrypoint
│   ├── milestone-timing.mjs     = generated optional PreToolUse timing entrypoint
│   ├── milestone-timing-state.mjs = bundled selection and receipt reader
│   ├── gruff-code-quality.mjs   = generated native Gruff entrypoint
│   ├── gruff/                  = generated scope.mjs, ranges.mjs, analyzer.mjs, feedback.mjs and antigravity.mjs for native Gruff evaluation and deferred edits
│   ├── post-turn-safety.mjs     = generated native Stop scanner entrypoint
│   ├── post-turn/              = generated assignments.mjs, context.mjs, controller.mjs, recovery.mjs and scanner.mjs for Stop input, configured-root scans, recovery and changed-content scanning
│   ├── gh-graphql-read.cjs      = admits one literal GitHub GraphQL query for the Git policy without executing command text
│   ├── hook-policy-state.cjs    = dependency-free reader of saved hook choices for launchers and installers
│   ├── deny-dangerous/          = policy rule modules, Git and GitHub command classifiers and the shared policy corpus
│   └── vendor/                  = locked js-yaml and graphql parsers bundled for dependency-free installed hooks
├── skill-docs/                  = installed shared skill doctrine and playbooks
│   ├── README.md                = index for shared skill doctrine and playbooks
│   ├── skill-preamble.md        = shared proof/evidence/routing doctrine loaded by goat-* skills
│   ├── skill-conventions.md     = full-depth Step 0, task tracking, orchestration admission, recovery, authoring
│   ├── skill-quality-testing/   = skill-authoring methodology pack
│   │   ├── README.md            = short index for skill-authoring methodology
│   │   ├── adversarial-framing.md = review-class skill pressure patterns
│   │   ├── deployment.md        = verification evidence and skill deployment checklist
│   │   └── tdd-iteration.md     = TDD loop and iteration discipline
│   └── playbooks/               = installed standalone tool/capability playbooks
│       ├── README.md            = playbook index
│       ├── ai-image-creation.md = art direction, generation, editing, and visual review
│       ├── browser-use.md       = browser evidence capture and availability checks
│       ├── changelog.md         = CHANGELOG.md discipline
│       ├── code-comments.md     = inline comments, docstrings, TODO/FIXME/HACK rules
│       ├── github-bug-issues.md = GitHub bug descriptions and investigation handoffs
│       ├── ticket-notes.md      = Ticket notes and review summaries
│       ├── answering-review-comments.md = Verify and respond to automated PR comments as the author
│       ├── gruff-code-quality.md = gruff analyzer triage/fix/verification loop
│       ├── hook-policy-testing.md = deny-hook policy, mirror, and registration verification
│       ├── naming-and-placement.md = responsibility-first placement, truthful naming, and verification
│       ├── observability.md     = logs, metrics, spans, and sensitive-data instrumentation rules
│       ├── manual-test-gif.md   = Record an authorized browser journey as a GIF on request
│       ├── manual-test-gif-capture.py = recorder script that manual-test-gif.md runs
│       ├── page-capture.md      = Playwright/browser page-capture usage tiers
│       ├── cypress.md           = Cypress Cloud investigations, local runs and spec reviews
│       ├── release-notes.md     = per-release narrative surfaces derived from changelog
│       ├── semgrep.md           = local Semgrep scans, imported reports and lead review
│       ├── gitleaks.md          = local Gitleaks secret scans of files and history, imported reports and lead review
│       ├── security-regression-testing.md = proof-of-fix tests for verified security findings: synthetic roles and tenants, permitted and denied outcomes
│       ├── passive-runtime-evidence.md = reading runtime captures and ZAP reports the owner already produced, without crawling or active scans
│       ├── dependabot.md = read-only alert review, dismissal recommendations and queue reconciliation
│       ├── vulnerability-report-triage.md = confidential review of external reports, claim tracking and private reply drafts
│       ├── security-incident-handoff.md = private incident handoff, containment evidence and recovery decisions
│       ├── actionlint.md        = checking GitHub Actions workflow files with optional actionlint, or by hand without it
│       ├── skill-playbook-authoring-sync.md = built-in playbook enrollment and verification contract
│       ├── test-selection.md    = value-led test placement, dispositions, and safe mutation handoff
│       ├── agent-instruction-files.md = Review and improve AGENTS.md and CLAUDE.md
│       ├── writing-agent-facing-instructions.md = agent-read authoring: skills, playbooks, shared preamble/conventions, instruction files, hook messages, README discovery rows
│       ├── writing-fidelity-audit.md     = source-visible meaning review for substantive recomposition or derivation with distinct claims, or unresolved fidelity
│       ├── writing-sentence-diagnostics.md = sentence-level reader-cost diagnostics after the writing core
│       ├── writing-structure-diagnostics.md = document-level assembly diagnostics before sentence work
│       └── writing-human-facing-prose.md     = compact correctness router for human-read prose; agent-read control text exempt
├── logs/                        = local session, quality, events, critique, review, security, upload history
├── plans/                       = local milestone/plan files; gitignored except anchors
└── scratchpad/                  = local ephemeral working notes
```
