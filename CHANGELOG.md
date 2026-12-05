# Changelog

## Unreleased

## v1.20.0 - 2026-12-05

### Added

- **GIF evidence for manual browser tests** - Ask QA to record an authorized browser journey and link a reviewed GIF showing the action and its outcome.
- **Rejected wording changes** - Contributors can look up earlier skill and playbook proposals in `evals/rejected-changes.md`, see why each was dropped, and find out when to reconsider it.
- **QA tests higher-risk browser journeys first** - The test-selection playbook helps testers pick the first check for a change. QA records the reason for each journey it leaves untested.
- **QA reports identify the revision they cover** - `Tested:` names the checkout where QA ran checks and flags a difference from the pull request head. `Assessed:` marks reports where QA ran no checks.
- **Authors can address bot review comments with evidence** - Ask your agent to handle your pull request's bot comments: it applies only verified fixes locally, reports a disposition for each comment and leaves posting to you.
- **Opt-in milestone timing reminders for Codex and Claude** - Select a milestone for your session to receive a reminder before a work tool runs with a missing or paused clock. You still start, pause and finalize the clock yourself.
- **Reserve minutes for long foreground proof** - A `[FIXED]` proof checkbox adds its estimate once to each forecast bound. Its milestone still counts in whole-work comparisons.
- **New milestone forecasts use recent project history** - `plans check` advises low, likely and high rates from up to 40 measured milestones, including archived plans. When usable history is insufficient, it gives 0.5 / 2.5 / 6 minutes per work unit.
- **Antigravity on WSL: missing Node warning** - `audit` and `hooks verify` warn before a missing `node` blocks Antigravity's command and file tools.
- **Install backs up its records before an upgrade** - Install saves its records in `.goat-flow/state/install-before-upgrade/` and reuses the first backup on retry. Save local edits before upgrading. A rollback restores tracked files from Git and install records from the backup.
- **Install and audit report calls to retired files** - Install reports the location, retired path and replacement or removal advice in instructions, shell scripts, CI workflows and `package.json`. `audit --check-content` also checks shell scripts, workflows and `package.json`.
- **Release notes ship with the package** - The published package now includes `CHANGELOG.md`.
- **Install names each permission rule it changes** - The preview names every Claude or Codex deny rule install will remove, add or rewrite, and the closing summary leads with them whenever a deny is removed or narrowed.
- **Audit reports missing Claude protections** - `deny-covers-secrets` lists template deny rules your settings lack, as notes that never fail the check; `settings-rules-matched` warns, without failing the audit, when a Claude attribution value is missing.
- **Audit flags a goat-flow release in an instruction heading** - The score-only `instruction-release-stamp` check names each heading that carries one and says to remove it after review; `.goat-flow/config.yaml` already records the release.
- **Install preview opens with a summary** - `install --dry-run` first shows action counts, the user-owned and other agents' files it writes, and configs still running retired hooks.
- **Install summary names tracked deletions and mode-only changes** - It lists removed files Git still tracks, to stage before you commit, and files whose mode changed with no content change.
- **`/goat-qa` records each affected page journey** - When browser checks run, QA marks each journey verified, failed, blocked or untested.
- **`/goat-qa` verifies a claimed fix** - Ask it to verify a fix and it replays the fix's recorded failure, then runs the regression checks. A fix with no recorded reproduction stays unverified, and `/goat` now routes "verify my fix" to QA.
- **`/goat-qa` saves screenshots as plan evidence** - When a claim needs visible proof and the request names a plan, reviewed screenshots go under that plan's `evidence/` folder with descriptive names and a `meta.json`.
- **`/goat-qa` verifies the served build before browser testing** - QA confirms the build, account and route before testing and gives human testers page-specific steps. When page text stays the same, it can use a build ID, asset hash or changed behaviour.
- **Browser checks launch their own headless Chrome** - When no browser is running but Chrome is installed, the browser-use playbook starts an isolated headless instance with a scratch profile once browser control is approved, instead of asking you to start a browser.
- **`/goat-critique` interviews you before planning** - It asks about open choices in batches of three to five, then hands the answers to `/goat-plan`. Ask to save the plan if you want it written to disk.
- **`/goat-critique` checks existing plans for stale facts** - It checks cited paths, totals, dates and dependencies, and lists open choices when you request no questions. It edits the named plan only when you request or approve the update; a no-questions request that asks for updates applies them when no open choice blocks it.
- **`/goat-plan` saves a report for each bug a fix plan addresses** - A writable bug-fix plan with findings saves one redacted report per bug in the plan's `investigation-notes/` folder, lists it in that folder's index and links it from the milestones that fix the bug. With only a symptom, the plan starts with reproduction and saves the report once findings arrive. An older plan without that folder gets one only when you ask.
- **Bug playbook explains how to save and revise a report** - Reports are created with `goat-flow redact --output`, a retry reuses the saved report, and an interrupted save is repaired by adding the missing index row. A report is revised only when you ask.
- **`/goat-review` rechecks a repair against the earlier report** - A defect that persists keeps its ID, and a finding closes only when the repaired code or a re-run of the original check shows the harm is gone and the repair's callers are traced. Earlier blockers the repair did not touch stay listed as open, and the verdict covers only the repair.
- **AI image playbook** - A playbook guides agents asked to art-direct, generate, edit or review images: check for an image tool or documented integration, ask before uploading a private reference or depicting a real person or brand, stop after a set number of failed attempts, keep every version, check a series as a set, and measure reserved space and untouched pixels rather than judging them by eye.

### Changed

- **Skill-testing examples use recorded trials** - The reviewer table shows what each role found. Two inline examples quote evaluators, and the deployment checklist keeps its proof requirement after the removal of eight unsourced rows.
- **`/goat-debug` reports both runs for a new regression test** - See the test fail before the fix and pass after it, or see which run is missing.
- **BREAKING: Long milestone timing spans require confirmation** - A stop on an open span over two hours exits 2. Verify its duration and confirm with `--confirm-long-span`, or discard it with `--discard-open`.
- **Plan totals show recorded work with unmeasured Actuals** - `plans check` reports the closed-span minutes and count of completed milestones whose Actual is unmeasured.
- **Mixed milestone timing keeps its measured total** - When edits and checks share a segment, its recorded allocation stays intact and an Actual note explains the approximate split. Work done before the timer started still needs a non-measured Actual.
- **Short machine waits stay on the milestone clock** - Pause for human input, unrelated work and passive waits expected to exceed about five minutes. Resume before collecting results and list long waits and delegated runs below Actual.
- **BREAKING: `--force-path <path>` can delete an edited retired hook** - In 1.19.0 this flag kept the file after switching registrations. Install now deletes it once every provider is off the retired runtime and the bytes still match the preview. Use `--force-managed` to switch registrations and keep the file.
- **Printed fix commands name the running release** - Fix commands from audit, setup, `stats`, `status`, `index`, `skill doctor`, install refusals, the quality prompt and the Hooks page print `npx @blundergoat/goat-flow@<version> …`, not a bare `goat-flow` or `@latest`. Setup's audit gates keep the path of the CLI that printed them.
- **A finished install previews `pass`** - `install --dry-run` reports `pass` when nothing is left to write or remove beyond rebuilt generated files such as indexes and install records; `ready` now means safe writes are waiting.
- **`feedback-loop-active` reports every cause in one run** - Missing directories, stale references, invalid anchors and stale buckets appear together, and the JSON details name each stale bucket and its `last_reviewed` date.
- **BREAKING: `/goat-qa` runs existing checks by default in Standard mode** - QA reports command exit status and test pass, fail and skip counts, and flags changes to pre-existing untracked files. Ask for analysis only to skip checks, browser journeys and fix replay.
- **`/goat-review` keeps a proven blocker when two fixes compete** - Findings that propose opposite repairs for a demonstrated defect keep their severity and become `needs-decision`, and any active MUST still gives a `NO` verdict. Before, both were demoted one rung, which could let the defect ship with a condition.
- **`/goat-review` refuter replies stay in memory until redacted** - A Claude refuter's reply is read from stdout, and only its redacted copy reaches disk. A Claude Code host now skips the refuter pass without marking the review coverage-degraded, because Codex's documented reply channels write raw text to a file or use an undocumented event format.
- **`/goat-review` compares the sides the selection names** - A regression claim reads both sides from the review authority: index bytes for staged work, an empty old side for an added file or new repository, and no old side for an area review.
- **`/goat-review` continues oversized reviews automatically** - Once the scope is clear, reviews over 20 files or 3,000 changed lines announce their chunks and proceed.
- **`/goat-debug` hands an applied fix to `/goat-qa`** - Ask only to verify a fix that is already applied and you get QA's fix replay, not a debug report. `/goat-debug` still verifies the fixes it plans itself.
- **`/goat-plan` progress entries skip the clarity run** - A new `_PROGRESS.md` entry gets a short prose check and redaction, with no `/goat-clarity` run. Source a milestone changes still gets one.
- **`/goat-plan` milestones give recorded time in minutes** - When the clock missed some work, such as reads before it started, Actual gives the recorded minutes as a `retrospective` figure, marked "at least" when the missed work has no known length. `unavailable` is kept for work with no honest figure.
- **Milestone timing keeps a `retrospective` Actual through resume and finalize** - `plans time start` and `plans time stop --finalize` leave an owner's `retrospective:` figure in place, as they do for `unavailable:`. Refresh its minutes from the receipt before handoff.
- **`/goat-plan` handoffs state effort in one line** - The acceptance gate gives the budget with its range, the minutes taken and the difference, and adds one short reason when the result falls outside the range. A closing plan states its forecast and recorded totals.
- **`/goat-plan` progress entries drop the `unmeasured` time line** - `Agent time for this update:` appears only when a timing receipt covers the work.
- **Skills redact with a cached goat-flow when it is not on PATH** - Redaction falls back to `npx --no -- @blundergoat/goat-flow@<release>`, which never downloads, so a project installed with `npx` can still save redacted records instead of reporting `persist-skipped`.

### Removed

- **BREAKING: Experimental contextual forecasts retired** - `plans check` now validates live checklists and omits registered additions. `plans export` drops `forecastContext`. Keep archived records in the original milestone and use `Forecast basis:` and `Forecast range:` for current estimates.
- **BREAKING: Rate-drift reforecast advice removed** - `plans check` still reports measured rates. Reforecast when scope changes and migrate scripts that consume the old advice to the `work-unit calibration:` line.
- **BREAKING: `--untrusted-target` removed** - `audit`, `setup`, `quality` and `hooks verify` now reject it as an unknown option. Delete the flag from your scripts: static inspection is the default, and the alias has been deprecated since 1.16.0.

### Security

- **PowerShell deletes are blocked in Codex and Antigravity shell commands** - On Windows both run commands through PowerShell, and `deny-dangerous` now refuses `Remove-Item`, `rd`, `del`, `erase`, `Clear-Disk`, `Format-Volume`, `Stop-Computer`, `Restart-Computer`, `Set-ExecutionPolicy Unrestricted` or `Bypass`, and `rmdir` or `ri` with `-Recurse` there. Plain `rm`, `rmdir` and `ri` keep their bash meaning. Run `goat-flow hooks sync` to update existing installs.

### Fixed

- **Quality prompts use the selected agent’s skill syntax** - Codex sees `$goat-qa` and the other supported agents see `/goat-qa`. The setup assessment uses the project’s own preflight command when one exists.
- **Content audits skip ignored Markdown** - At a Git project root, ignored notes and nested checkouts no longer produce findings in the extra Markdown scan.
- **Browser diagnosis starts with an observation** - The dispatcher hands visual symptoms to `/goat-debug`, which gathers browser evidence before forming hypotheses.
- **All-groups hook verification accepts disabled optional hooks** - The check lists skipped groups with reasons and still requires both policy hooks to pass.
- **Security review Git reads work with both policy hooks** - `/goat-security` starts each Git read in a cleared `env -i` environment that reads validated repository settings in ordinary checkouts and linked worktrees.
- **`/goat-qa` test plans link to the manual testing guide** - Plans with steps for a person use the guide's setup, actions, and expected results.
- **`/goat-qa` runs checks from the selected project root** - Selecting goat-flow itself runs its checks from the goat-flow root.
- **`/goat-qa` explains why a proposed test was skipped** - A test that fails the value gate gets `SKIP` with the criterion it failed.
- **GitHub writing guides flag accidental mentions** - Format package names, decorators, and doc tags as code so bare `@name` text does not notify an account.
- **Page capture records HTTP errors as failed** - Pages that return 4xx or 5xx now carry the HTTP status in the failure record.
- **The changelog length check reports missing headings** - It names the requested heading and exits with a failure.
- **`/goat-critique` run by any sub-agent hands control back** - Every sub-agent now stops after intake and leaves the critics and gates to the main session; before, the rule named only a forked sub-agent.
- **Multi-agent upgrades keep hooks that other providers still use** - Install lists the remaining providers and keeps the retired runtime until the last provider migrates.
- **Retried `--force-path` no longer refused** - A named path that an earlier run already resolved now prints a warning and the install continues.
- **Install reports rewritten hook registrations** - Kept hook config files show their registration updates, with a reminder to restart open agent sessions.
- **Migrated Codex permission comments match the template** - A refreshed Codex permission profile now carries the template's comment, which says names such as `.env.backup` are blocked only in shell commands, by the hook, and not for direct file reads.
- **Upgrades from releases before 1.17.0 no longer block on unedited old hooks** - Install trusts those releases' per-agent records, so only edited hook files need review.
- **Install preserves retired files that need review** - Automatic removal requires a matching install record. Install keeps edited or unrecorded copies, linked or unreadable files, and user-owned playbooks for review, and drops records for retired files that are gone.
- **An older CLI no longer advises a downgrade** - When the project is on a newer goat-flow release, `audit` reports only the version mismatch and skips every other check and hook repair.
- **Stale provider evidence says who refreshes it** - The Hooks page and audit say goat-flow refreshes a stale provider capture in a release; nothing in a consumer project clears it. In the goat-flow checkout they say to recapture it.
- **`stats --check` shows the accepted anchor form** - A footgun missing an evidence anchor now gets a backticked path and `(search: …)` example.
- **`stats --check` flags citations of a deleted entry in the same file** - A `(search: …)` citation of its own file now fails once that text is gone; `recall` and `audit --check-content` report it too.
- **`stats --check` checks every needle in ``(search: `a`, `b`)``** - A group listing several needles was skipped whole and can now report stale needles it hid; `recall` and `audit --check-content` check each needle too.
- **Install preview no longer calls other agents' skills removed** - Files another installed agent manages read `peer-managed` with no action and no longer raise a `warning`.
- **Install preview drops plan marker and commit guide rows install would skip** - It shows the plan marker row only when exactly one version-named plan folder remains after install merges `.goat-flow/tasks`, and the commit guide row only in a Git repository.
- **Install recommends one hook check per agent** - The summary prints `hooks verify --scenario all` and warns when a disabled policy hook will make it fail.
- **`hooks verify` names an edited hook as changed** - A locally edited, registered hook reports `installed-content-diverged`, as the Hooks page does, instead of `hook-not-installed`.
- **Claude `Monitor` WebSocket watches are no longer blocked** - Both policy hooks now allow a `Monitor` call that sets `ws` and no command; a call with neither is still refused. Run `goat-flow hooks sync` to update existing installs.
- **Gruff edit hook skips `.mts` and `.cts` files** - gruff-ts does not scan them, so these edits no longer return `INCOMPLETE` with `analyzer-analysed-nothing`. Run `goat-flow hooks sync` to update existing installs.
- **`review snapshot` captures `worktree` and `unstaged` reviews under `* text=auto`** - A `text` or `eol` attribute now refuses only a file Git would convert, such as a CRLF save; filters, Git LFS and an enabled `core.autocrlf` still refuse.
- **Setup keeps your original `docs/` learning-loop files** - Step 05 no longer tells the agent to delete them after migrating; it routes to them and removes one only with your approval.

## v1.19.0 - 2026-11-22

### Added

- **Fidelity checks for prose rewrites** - The writing playbook compares a substantial rewrite with its source in both directions to catch lost claims and unsupported additions. The clarity receipt records the result. The effect on agent behavior remains unverified.

- **Instruction audit** - Warns about ambiguous checkbox reminders, instructions directing agents to commit or push, and retired Bash policy self-tests. Missing milestone steps affect the harness score only.

### Changed

- **BREAKING: Node 20.12.0 minimum** - The minimum rises from 20.11.0 to 20.12.0. Upgrade Node before installing or running goat-flow 1.19.0.
- **BREAKING: Direct upgrades start at 1.16.0** - Projects on earlier versions must install 1.18.0 first, then 1.19.0. Downgrading to a Bash-based release is unsupported.
- **Hooks run on Node** - Install and `goat-flow hooks sync` register Node handlers. Copilot on Unix still launches them through its Bash command field. After upgrading, restart your agent and update project instructions to use the [Node self-tests](docs/guardrails.md#verification).

- **Quality save recovery** - When a save fails, quality prompts retain the full report and give separate retry guidance for rejected commands and report validation errors.

- **Quality prompts** - Ask the assessor to use an idle checkout and independently recheck serious findings from other agents. Earlier assessors' scores stay out of the prompt.

- **Milestone reviews** - Milestones are reviewed before acceptance; repairs keep their approved scope and refresh affected evidence.

- **Milestone commands** - Instructions name the timing and tick steps, and require agents to preserve other writers' edits and diagnose a failure's cause.

- **Plan layout and progress** - New plans separate notes, evidence and scripts; progress entries show timestamps and work time. Existing plans opt in.

- **Windows and WSL hook delivery** - Claude Code Gruff and Stop hooks and the Copilot CLI Gruff hook have verified delivery on both hosts, so the Hooks page and audit offer `goat-flow hooks verify` for them. Policy hooks and every Codex CLI hook still report a stale provider capture. See the [capture matrix](workflow/hooks/README.md#windows-and-wsl-delivery-captures).
  - Linux and macOS passed compatibility checks. Live provider delivery on those two platforms remains unverified.
- **Hook policy checks no longer use the frozen Bash reference** - Release checks run the installed Node policy hooks against the shipped corpus on Linux, macOS, Windows and WSL; installs are unaffected.

- **Stop hooks default to a 4 MiB whole-file scan limit** - Claude and Codex use `4194304` for `GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES` unless you set it. Sync updates the registered Codex Stop command.

- **Issue briefs show effort and benefits by task** - `ISSUE.md` gives likely agent-minutes per task, totals the open work in minutes and hours, and shows what changes for the user. The template includes a worked example.
- **Commit-message drafting** - The guide now accepts a branch and diff as inputs, explains when to use a body or breaking-change footer, and includes worked examples for a fix, a breaking change and a header-only message.
  - New Git installs receive the guide. Existing guides are preserved.

### Deprecated

- **Prompts and Workspace** - [Share how you use these dashboard pages](https://github.com/blundergoat/goat-flow/issues/70) before a removal decision.

### Removed

- **BREAKING: Bash installer removed** - Replace `workflow/install-goat-flow.sh` with `goat-flow install . --agent <id>` for installs and upgrades.
- **BREAKING: Bash hook runtimes removed** - The managed `.sh` hooks and Bash launcher have been retired. On upgrade, `goat-flow install` removes old copies that match their saved hash and preserves locally edited copies.
  - If an agent still references the retired runtime, install and `goat-flow hooks sync` pause for review when a retired file differs from its saved hash or has no saved hash. Approve the registration change on the dashboard Hooks page or with `goat-flow install . --agent <id> --force-path <file>`. The local file is preserved.

### Security

- **Policy hooks reject malformed output** - The launcher uses the provider's unavailable response when an evaluator returns invalid UTF-8.

- **Hook startup limits** - Policy hooks refuse provider requests over 2 MiB before parsing them. When locating the project root, hook commands also limit Git lookup time and output. Run `goat-flow hooks sync`, then review and trust the updated hooks in your agent.

- **Cmd caret escapes no longer hide blocked commands** - Policies recognize caret-space and caret-tab forms of publication, merge and deletion commands.

- **Stop hooks check binaries for known token and private-key patterns** - The scanner checks worktree files and staged blobs, including UTF-16 text. A recognized private-key header blocks in a binary file. In a recognized compiled program, the scanner also requires nearby matching key data. Run `goat-flow hooks sync` to update existing installs.

- **Native PowerShell policy inspection** - Both policies now inspect literal commands; unresolved dynamic execution and session-state changes remain blocked. Run `goat-flow hooks sync` to update existing installs.

- **Windows GitHub CLI paths stay protected** - GitHub write protection recognizes Windows executable names and paths while preserving read and comment exceptions.
- **Antigravity CLI file tools are covered by secret protection** - The policy and the Antigravity hook registration now include `read_file`, `write_file` and `edit_file`. Run `goat-flow hooks sync` to update existing installs.
- **Node guards inspect more shell command forms** - Quotes in comments, ANSI-C strings, case arms, arithmetic-like command substitutions and functions with subshell bodies no longer hide a later delete or push. Dynamic Git verbs and uninspectable xargs subcommands are refused; known Git executable variables stay tracked through nested shells and pipelines.
- **Node guards inspect wrapper option values and refuse unreadable Git aliases** - Sudo, Bash and env option operands no longer hide the command being checked. Git alias lookup follows env directory changes and refuses lookup failures; `git send-email` counts as publication.

- **Claude blocks a command when a policy hook cannot run** - Both PreToolUse policy registrations carry `onFailure: "block"`, so Claude Code 2.1.295 or later refuses the command when the hook fails to start, times out or exits with an unexpected status instead of letting it through. Run `goat-flow hooks sync` to add the field to an existing installation.

### Fixed

- **Native hook cleanup** - The launcher stops its evaluator on catchable cancellation signals and can stop supervised helpers left running when the evaluator exits before the deadline.
- **Gruff reports partial coverage for mixed edits** - Findings from scanned files stay visible alongside warnings for files outside the selected install. A file named through a symlinked directory or a Windows short name is analysed and counted once.

- **Guardrails troubleshooting** - Recovery guidance names Node prerequisites and explains refusals for uninspectable native PowerShell commands.

- **Antigravity hooks start on Windows** - Hook commands now survive cmd.exe parsing; run `goat-flow hooks sync` to repair existing installs.
- **Node hook verification** - Native registration audits use the configured hook filename, and policy self-tests fail when no cases run or the declared case count is wrong.
- **Hook status shows local problems first** - The Hooks page and audit report a missing, outdated or untrusted local install before a provider-evidence warning, which previously hid it.
- **Windows file-tool denials name the file** - When a file tool on Windows reads a protected file, the secret-file denial now names it, for example `.env`, instead of showing the path with its backslashes removed. Run `goat-flow hooks sync` to update existing installs.
- **Copilot hooks start on Windows** - Copilot's PowerShell hook commands now parse, so goat-flow hooks run instead of failing on every tool call; run `goat-flow hooks sync` to repair existing installs.
- **Unchanged binary files no longer block every Stop** - The first Stop that skips a binary still blocks. If the only gaps on the continued Stop are the same unchanged binaries, it can finish with an incomplete-scan warning, including for staged assets over 256 MiB. A finding, changed binary or other skipped file still blocks. Run `goat-flow hooks sync` to update existing installs.
- **goat-review continues when a `worktree` snapshot is refused** - On Git LFS or `text=auto` repositories, or Git for Windows with `core.autocrlf` set, the skill re-selects `staged` or explicit paths instead of stopping for a waiver, and the `review snapshot` refusal names the converting path and attribute or the `core.autocrlf` value.

## v1.18.0 - 2026-10-11

### Added

- **Content-audit coverage** - Text, Markdown and JSON name the three scanners and explain that a pass does not verify project facts.
- **Writing playbook cleanup** - Upgrades remove renamed copies after replacement, keep user-owned copies and list stale instruction references.
- **Verified install summaries** - Name replaced local content and hook changes, preserve disabled choices, and pin the remaining check commands.
- **Quality rerun spread** - History, diff and the dashboard show sample size, median and range, with controlled and observational groups labelled and kept apart by assessment scope.
- **Ranked repeat problems in `stats`** - Text and Markdown show ten unguarded candidates across lessons and footguns, ordered by incident severity and frequency with remainder counts. JSON keeps every candidate, its rank, and any verified enforcement link; existing checks stay report-only.
- **Changed-file checks for contributors** - `npm run check:touched` runs applicable formatting, lint, type, quality and guidance checks on working-tree changes, including deletion and rename triggers, with per-check timings and a failing exit status when a check fails; owning tests and preflight remain required.
- **Invisible-control detection** - Changed text checks report literal invisible controls by file, position and code point, with escaped diagnostic filenames and no rewrites; visible Unicode, emoji, joining characters and leading BOMs stay valid.
- **Readiness lines in `plans check`** - Unstarted milestones print `ready:`, or `waiting:` with the unfinished prerequisite, cap or lane that holds them; `ready:` never trusts an invalid dependency or status, a duplicate milestone ID, or an invalid lane above cap one.

### Changed

- **Decisions guides receive managed updates** - Upgrades refresh recognised released copies and keep inherited custom guides until named-path adoption; broad force does not replace them.
- **BREAKING: `/api/quality/analyse` removed** - Call `/api/quality/evaluate`; the deprecated alias and its `Deprecation` headers no longer ship.
- **Quality config keys removed** - `quality.fixture-path` and `quality.additional-fixtures` are ignored; delete them from `.goat-flow/config.yaml`.
- **Stable project headings** - Setup keeps project headings and product versions; removing an old goat-flow release suffix needs instruction-file review.
- **BREAKING: new quality findings require a concern** - Add `concern` using `context`, `constraints`, `verification`, `recovery`, or `feedback-loop`; history and diff count missing legacy values as unclassified. Optional assessor-verified fixes retain committed or captured workspace evidence and warn when references disappear. Shipped prompts supply the new rubric revision 3 contract; older saved reports remain readable.
- **Quality assessments distinguish evidence from inference** - Prompts accept zero findings, prioritize up to five supported improvements by user benefit, and separate static inspection from runtime proof; finding comparisons distinguish assessor continuity claims from exact-ID matches.
- **Quality score comparisons** - Reruns omit prior scores, accept integer axes from 0 to 25, and show history deltas only within the same rubric and scope.
- **Writing playbooks check both directions** - The prose pass keeps a qualifier that changes what the evidence supports, sentence diagnostics flag labels the reader cannot decode, and structure diagnostics keep prose that states a table's pattern and rejoin arguments split into bullets.
- **Instruction tests include the mirror failure** - `writing-agent-facing-instructions.md` asks near-miss testing to cover the opposite excess a corrective rule can produce.
- **BREAKING: strict plan checks require one final milestone** - `plans check --strict` fails a plan with open work that ends in more than one milestone and names each ending; add a final milestone that depends on them. Finished plans get a warning instead; join advice waits until dependency links and statuses are valid and each milestone number names one file.
- **Read-only prose reviews load the prose playbook** - goat-clarity diagnoses selected documentation the same way with or without edit permission.
- **Three writing rules** - No invented reasons or conditions; prose judges see the source and score fidelity apart; a removed dash never becomes a semicolon.

### Removed

- **`strands_agents` analyzer detection** - Install and `hooks enable` no longer write a `binaries` entry for `strands_agents/.venv/bin/gruff-py`, and setup detection no longer reports Python from a `strands_agents/` folder alone; set `hooks.gruff-code-quality.binaries.<lang>` yourself when a project needs an override.

### Fixed

- **Patch installs refresh the project version** - Older releases now refresh the config version while preserving comments and choices. Install refuses newer, unrankable or unsafe-to-refresh saved versions before target writes, including with force. Status shows the project and CLI versions separately; JSON retains `version` for the CLI and adds `projectVersion`.
- **Setup names missing credential denies** - Current projects reach reviewed repair while preserving permission choices.
- **Permission upgrades settle in one install** - Claude preserves allow/ask choices, and Claude and Codex print actual permission changes.
- **Recall warns about stale citations** - Text and JSON identify missing, moved or gitignored evidence without hiding entries or changing their order.
- **Recall and indexes skip resolved history** - `goat-flow recall` no longer returns the last active entry for citations under `## Resolved Entries`, and its INDEX reading cost excludes them.
- **Cmd caret escapes retain command policy** - Escaped executable, verb and path words receive the same deny checks as plain spellings while escaped operators stay literal.
- **Gruff health notices deduplicate on WSL network paths** - Health-marker directories are created relative to the verified project root, avoiding Git Bash absolute-path failures.
- **Gruff preserves completed analysis when health state is inaccessible** - Unreadable or unwritable markers no longer discard the result.
- **Scoped cleanup recovery** - Unsafe `rm -r` denials explain how to remove already-approved literal file targets and empty directories while preserving secret restrictions and confirmation requirements.
- **Changed-file diagnostics** - `check:touched` preserves tool output and recognizes completed commands when a sandbox attaches `EPERM` metadata.
- **Guidance-test execution** - Dispatcher and review fixtures accept completed Git results in managed sandboxes, and the ShellCheck setup fixture avoids a stalled script-input pipe.
- **CLI test output** - Help, plan, quality, redaction, install-status, hook-recovery, hook-registration and claim-recovery tests preserve child-process output in managed sandboxes while retaining their exit and output assertions.
- **Test input delivery** - Policy, saved-handler, Gruff, quality-save and redaction tests use finite stdin files to prevent hangs in managed sandboxes while preserving their assertions and explicit Windows pipe cases. The preflight ESLint-verdict fixture also supplies finite input.
- **Gruff warning gate** - The ratchet preserves analyzer JSON in managed sandboxes and checks completed process status before interpreting `EPERM` metadata; warning, debt and coverage rules remain enforced.
- **Post-turn hook registration** - Valid Git projects remain eligible when a managed sandbox attaches `EPERM` metadata to a successful root lookup; failed lookups still leave the hook unregistered.
- **Post-turn hook on Windows checkouts of WSL projects** - When Git for Windows refuses a `\\wsl.localhost` checkout, the Stop result names the dubious-ownership cause and the `safe.directory` remedy, blocks once, then ends the turn instead of re-prompting the agent indefinitely.
- **Codex Stop retries a failed safety scan once per turn** - When the scan cannot run, the hook blocks once, on native Windows too, then ends the turn with a visible "no clean scan" warning; findings, skipped content and malformed input still block.
- **Strict checks reject `Status: unknown`** - `plans check --strict` reports a written `unknown` as unsupported; a blank Status still reports `missing status`.
- **`hooks verify` no longer passes a Stop hook that did not scan** - The `post-turn-hook` scenario reports a blocking unavailable reply or a "no clean scan was recorded" warning as unavailable instead of clean or as a safety finding.

### Security

- **Claude file tools deny `credentials.json`** - New settings protect the exact filename while leaving `credentials.ts` and `credentials.json.example` usable; existing settings need reviewed reconciliation.
- **Block abbreviated forced Git cleanup** - The Git write guard recognizes `git clean --f`, `--fo`, `--for`, `--forc` and bundled `-f`, including aliases, without mistaking exclude patterns or paths after `--` for force flags.
- **Keep denial messages free of unsafe option text** - Unrecognized Git global-option denials no longer echo supplied tokens, keeping embedded display controls out of terminal and provider messages.

## v1.17.0 - 2026-09-28

### Added

- **Command-specific help** - Each command's `--help` shows its usage, subcommands, flags and examples without executing it.
- **Learning commands** - `goat-flow recall <path> [path...]` finds active entries by evidence path; `goat-flow learn new` validates entries and refreshes indexes, with `--dry-run` for previews. Indexes show dates and token cost; `stats` proposes graduation after two incidents.
- **Review snapshots and intermediate validation** - `review snapshot` captures review scope without creating Git tree objects for staged changes; `review validate-draft` and `review validate-ledger` check findings before the final report.
- **Batch hook verification** - `goat-flow hooks verify <path> --agent <id> --scenario all --trusted-target` retains every verdict and exits `1` unless all pass; JSON uses `goat-flow.hook-runtime-batch.v1`.
- **Separate Git and GitHub write protection** - The **Deny Git and GitHub writes** choice controls `deny-git-mutations` independently of dangerous-command protection; upgrades inherit the previous combined choice once. Proven GraphQL reads join REST reads and approved comment exceptions; mixed-policy upgrades require separate dashboard Hooks consent.
- **Coordinated writes and abandoned-claim recovery** - Writers claim paths under `.goat-flow/state/locks/`; inspect a stale claim with `goat-flow claims inspect <project> --target <path>`, then confirm no writer remains before `goat-flow claims recover <project> --target <path> --marker-sha256 <digest> --confirm-abandoned`. Changed or unsafe markers remain untouched.
- **Opt-in parallel plan lanes** - `plans check --max-active <n>` permits one active milestone per `Lane` within the chosen cap; the default stays one, and dependencies must still be complete.

### Changed

- **BREAKING: path audits require `audit`** - Replace `goat-flow <path>` with `goat-flow audit <path>`; unknown commands now exit `2`.
- **BREAKING: shared installation state** - `.goat-flow/install-state/<agent>.json` baselines merge into `.goat-flow/state/install/managed.json`. Stop and upgrade every writer, then run `goat-flow install . --agent <id>`; conflicting baselines, unsafe state or occupied destinations stop migration. Use `goat-flow status . --format json` for repairs, or `goat-flow install . --agent <id> --migrate-state-only` before dashboard policy review to move bookkeeping alone. Never run older writers afterward; the legacy installer refuses managed projects.
- **BREAKING: strict checks require exceptional-status reasons** - `plans check --strict` now requires one `Status reason:` for `blocked`, `abandoned`, `superseded` and `deferred`, and none for ordinary states; add or remove the field before resuming an in-flight plan.
- **BREAKING: strict checks enforce plain plan summaries** - The existing 70–120-character sentence rule for `What problem are we solving` and `Who benefits and how` now fails `plans check --strict` when violated; rewrite summaries without milestone IDs, ADR numbers, versions, flags or internal paths. Legacy headings and completed milestones retain advisory prose findings; structural and lifecycle errors still block.
- **BREAKING: new quality reports require refutations and score evidence** - Supply `refuted_candidates` (use `[]` when empty) and per-axis `evidence`/`deduction` in `score_rationale`; shipped prompts include both. Historical reports remain readable by `validate`, `history` and `diff`.
- **BREAKING: `redact --output` never overwrites** - Use a fresh project-local path; existing files, linked parents and outside-project paths are refused.
- **BREAKING: critique reports use a coverage ledger** - Replace `## Rubric Coverage Gaps` with `## Rubric Coverage`, marking each dimension `finding`, `checked-clean` or `unassessed`; include stable finding IDs, source agent IDs, host verification and separate `HUMAN-PENDING` evidence. Recommendations cite surviving finding IDs; `CLEAN` never grants clearance. Leaks and missing fields share one replacement allowance before coverage is incomplete.
- **BREAKING: critique meta-audits bind to report revisions** - Match `audited_revision` to `report_revision` and use current check names; one correction batch permits one recheck, and later edits need remaining allowance or an unaudited label. Host scores cannot substitute for the meta-audit.
- **BREAKING: writing guidance splits by audience** - Replace 1.16.0 `writing-style.md` instruction references with `writing-human-facing-prose.md` or `writing-agent-facing-instructions.md`; install preserves the old copy for review before removal.
- **Audits distinguish coverage warnings and check skill inventories** - `hookCoverage.status` adds `warning` alongside `pass` and `fail`; `audit --check-content` also checks explicit skill inventories in architecture, code-map and glossary against the manifest.
- **`/goat` extends direct execution to two-file hotfixes** - Obvious changes spanning one or two files can skip planning; larger or unclear changes still route through `/goat-plan`.
- **`/goat-plan` resumes existing plans explicitly** - `start`, `resume` or `implement` with an existing plan confirms the milestone and continues to authorized implementation without creating new milestones.
- **Planning requests save files only when asked** - Direct plan and design requests stay inline until you request plan files; builds routed from `/goat` still save a plan, begin implementation and pause for sign-off after each milestone.
- **Forecasts use narrower, measured ranges** - Before three eligible measured milestones, `/goat-plan` and `plans check` use `1.0-2.5-6 min/unit`, replacing `0.5-2.5-10`; faster measured histories use their low/high rates with a `1.00 min/unit` likely floor labelled `likely floored`. Saved forecasts retain their values; `unit growth:` distinguishes registered additions from unrecorded checklist growth.
- **Plans track replaced and deferred scope** - New `superseded` and `deferred` states move estimates to `excluded:`, permit open checkboxes and paused receipts without `Actual`, and cannot satisfy dependencies of active or complete work; superseded reasons must identify resolvable successors. Added milestones link through the previous terminal milestone and recalculate `ISSUE.md` totals.
- **Source milestones require a clarity pass** - Run `/goat-clarity` once on the source paths written by each milestone before completing it.
- **Setup accepts frontmatter skill triggers** - A frontmatter `Use when` trigger can satisfy skill setup without a separate `When to Use` section.
- **Skill retirement requires comparative evidence** - Qualification now requires repeated provider/model/config ablations and retained regression cases before retiring a skill.
- **Gruff follows the selected project** - Claude resolves Gruff from the session project after directory changes; changed-line selection uses each file's repository, non-Git files receive whole-file analysis, and nested `hooks.gruff-code-quality.enabled: false` is honored. Setup also detects a project-local Python analyzer.
- **Gruff accepts v2 results and checks older capabilities** - `gruff.hook.v2` findings, warnings and failures work directly; older analyzers receive `file` scope only when they advertise support. Run `goat-flow hooks sync .` to refresh installed launchers.
- **Full reviews reach spec-drift and optional refuters** - Refuters require enforced execution boundaries and fall back to local-only review when unavailable; automated-review matching strips one trailing `[bot]`, uses semantic locations and preserves unknown authors.
- **Clarity follows explicit documentation intent** - Update/edit/fix permits documentation edits and report/review/check withholds them before the `documentation` keyword is considered; approved private moves within one writable file need no repeat approval, and inventory and test-case accounting precede naming and comment changes.
- **`/goat-clarity` replies in plain language** - Interactive runs summarize changes, preserved code, checks and limitations; full receipts remain available on request and in delegated or headless runs.
- **QA reports retain disproved candidates** - `/goat-qa` rechecks candidates before gated or final output and records excluded claims under `Refuted Candidates`.
- **Security reports retain supported findings despite coverage gaps** - Bounded passive inspection is available for explicitly trusted components; Quick reports use eight sections and remain `coverage-degraded`. Posture is `block`, `needs-decision`, `accepted-risk`, `watch` or `none`; conclusion is `confident` or `coverage-degraded`, with `tool-limited` as a degradation flag.
- **Security scans gather leads before verification** - Authorized dependency audits run before finding verification; execution-control gaps report `execution-withheld`, while approval-only gaps report `scanner-withheld`.
- **Approved security reports save through the redactor** - Use fresh target-local `.goat-flow/logs/security/` paths; persistence reports written, skipped or cleanup-needed outcomes.

### Fixed

- **Windows verification preserves evidence** - Hook replay keeps quoted commands intact, preflight lints nested policy modules, and test failures retain bounded diagnostics.
- **Windows trusted audits allow bounded smoke startup** - The smoke prerequisite gets two minutes on Windows; timeouts still fail the audit.
- **Windows Stop recovery ends repeated infrastructure failures** - Matching continuation state works with native ACLs instead of synthetic POSIX mode bits.
- **Review snapshots honor effective Git settings** - An overridden global line-ending setting no longer rejects a locally valid raw-byte comparison.
- **Pipeline-stage denials print one reason** - A policy denial no longer appends a misleading hook-unavailable message or asks for setup to run again.
- **Browser-tool cleanup normalizes Windows paths** - `--force` refuses native-path ancestors of the checkout and home before removing a venv.
- **Quality prompts name the selected target** - Focused prompts use the target project's path for audit commands and omit targets the request did not select.
- **`quality diff` keeps each finding on one row** - A saved summary containing a line break no longer prints as an extra, forged finding row.
- **Install checks required dependencies before writing** - Missing `js-yaml` stops setup with the package root and `npm install`/reinstall instructions.
- **Dashboard selections survive interrupted writes** - Project identity, registry and active-plan selections use atomic replacement.
- **Copilot skips Claude hook registrations** - Cross-loaded Claude rows no longer execute alongside Copilot's native hooks.
- **Codex hooks preserve the working directory on Windows** - Upgrade from 1.16.0 with `goat-flow hooks sync .`, then restart Codex.
- **Preflight uses stable tests and bounded audits** - Default to `test:fast` when available; run experimental coverage separately with `npm run test:coverage`. Failed Tests rows show the first assertion/error; dependency audits time out after 120 seconds, adjustable with `GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS=N` (`0` disables only the timeout).
- **Secret-access denials offer recovery** - Denials direct agents to checked-in examples or sanitized fields.
- **Browser guidance detects the installed interface** - Read `browser-use --help` before choosing Python-stdin or legacy commands.

### Security

- **Claude native PowerShell tools fail closed** - Enabled deny hooks match `Bash|PowerShell` and direct native PowerShell requests back to Bash; run `goat-flow hooks sync .` and restart the session to refresh existing registrations. This is containment, not full PowerShell-language support.
- **Windows-hosted writes receive policy checks** - Covered writes, deletions and secret reads stay blocked through cmd, PowerShell, WSL and `xargs`, including `call`, `start` and `for` launches; printing command text stays allowed. Unrecognized host options and `Invoke-Expression` receive a recovery denial.
- **GraphQL checks preserve endpoint spelling on Windows** - `/graphql` mutations remain denied with explicit GET; read queries remain available.
- **Review validation preserves its input** - `--output` refuses the same file, symbolic/hard links and aliased redirected stdin.
- **Credential rules protect home and project copies** - Claude adds home-directory protection alongside existing project-local store denies; upgrades print and add each missing location partner.
- **Managed setup paths reject terminal controls** - Installation state refuses control characters that could disguise a managed path in terminal output.
- **Setup refuses linked legacy guides** - Commit-guide migration leaves symbolic links and outside-project sources untouched.
- **Git guards deny more history writers** - `merge`, `rebase`, `pull`, `filter-branch`, `filter-repo`, `fast-import` and mutating `notes` modes deny like `commit`, with messages naming the blocked command; notes reads, prune previews, exact recovery flags, `merge --squash` and `merge --no-ff --no-commit` remain available.
- **Git LFS guards cover uploads and remote locks** - Deny `lfs push`, `lfs pre-push`, `lfs lock` and `lfs unlock`, including case variants of the LFS executable, aliases and direct `git-lfs` commands; upload previews, help and lock listings remain available.
- **Explicit Windows Git executables receive policy checks** - Classify `git.exe` and `git-*.exe`, including mixed-case names, quoted Windows paths, wrappers and Git-hosted commands; read-only commands and literal command text remain allowed.
- **Secret guards distinguish literal text from file access** - Allow piped or redirected `echo`/`printf` data; deny protected redirection targets and wrapper files, including compact `<.env>/dev/null` reads.
- **Git guards protect more branch and ref operations** - Deny soft resets, forced branch changes/copies, fetch mappings to local branches, stdin-fed fetch refspecs, revision resets with an empty pathspec, symbolic-ref writes, replacement refs, tag deletion/replacement, forced submodule operations and remote removal.
- **Git guards cover more ways to discard work** - Deny bulk or directory `restore`/`checkout`, forced `checkout`/`switch`, `stash drop`/`clear`, `reflog expire`/`delete`, forced `rm`/`checkout-index`, `read-tree -u --reset` and forced worktree removal; single-file restores, including route paths such as `app/[id]/page.tsx`, and `restore --staged` remain allowed.
- **Git-hosted commands and aliases receive policy checks** - Inspect `bisect run`, `submodule foreach`, `difftool --extcmd`, temporary/saved aliases and explicit pager, editor, SSH and filesystem-monitor commands; read-only controls stay allowed.
- **Command-hosting Git environment variables are inspected** - A `GIT_EXTERNAL_DIFF`, `GIT_PAGER`/`PAGER`, `GIT_SSH_COMMAND`, `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `GIT_PROXY_COMMAND` or `GIT_ASKPASS` value set for a git command is now classified the same as its `-c` config key, whether set as a prefix, through `env`, or exported, so it can no longer carry a commit or publication command past the hook; harmless values such as `GIT_PAGER=cat` stay allowed.
- **GitHub guards cover more writes** - Deny `discussion comment`, `agent-task create`, `gist rename`, `codespace rebuild`, `codespace ports visibility`, `skill publish` and `repo autolink create`/`delete`, including built-in spellings such as `agent create`, `issue new` and `ext install`; explicit skill dry runs stay allowed, while `--fix` writes stay blocked.
- **GitHub guards cover gh aliases, extensions and settings** - Deny `alias set`/`import`/`delete`, `config set`, `auth switch` and running a saved alias, extension or unrecognized gh command, because the hook cannot see what it runs; gh commands newer than this release stay denied until goat-flow lists them.
- **Shell guards inspect more executable syntax** - Catch unquoted IFS expansion, pipeline `eval`, subshells, background commands, direct lockfile redirects and additional process-launch forms in Perl, Ruby, Python, PHP and Deno; quoted evidence, `yq eval` and JavaScript regex `.exec()` remain allowed.
- **Git global options cannot conceal writes** - Policy checks consume option values before identifying the Git command and deny unrecognized global options.
- **Relocating Git's configuration source is denied** - A chained or prefixed `HOME`, `XDG_CONFIG_HOME`, `GIT_DIR` or `GIT_COMMON_DIR` reassignment now blocks a following git across every form that reaches it — `export`, `read`/`printf -v`, `declare`/`typeset`/`readonly`/`local`, a `for` loop and a `+=` append; command-scoped prefix assignments on non-git commands and an unexported `declare` of a config source stay allowed. Git-alias denials after a dynamic `cd` now name the repository or destructive policy instead of the secret scope.
- **Policy hook crashes deny execution** - Unexpected child exits, including `1` and `127`, return a denial in Claude, Antigravity and Copilot without leaking partial output.
- **Quality reports reject terminal controls** - `quality save` refuses escape and text-direction characters in finding summaries, refuted claims and reasons, and multi-line file paths, preventing disguised `history`, `diff` and prompt output.

## v1.16.0 - 2026-08-20

1.16.0 adds `/goat-clarity`, makes audits static by default, preserves local setup edits during upgrades, strengthens hooks across Windows and non-Git workspaces, and sharpens review, QA, planning, and security workflows.

- **BREAKING: audits run target hooks only when you opt in** - Audit, setup, quality, and `hooks verify` stay static; use `--trusted-target --agent <id>` for runtime proof. `--untrusted-target` stays a static alias through v1.16.x.
- **New `/goat-clarity` tidies comments, docs, and private names** - Use a PR, uncommitted files, folders, or files; behaviour and tests stay intact.
- **`/goat-clarity` asks before editing documentation** - Say update or report in the request, or answer "Report only, or update the documentation?". Bugs still go to debug; named arguments and serialized keys go to planning.
- **Clarity reviews changed tests without editing them** - Each gets a report-only keep, consolidate, move, prune/drop, restore, or replace label.
- **Upgrades preserve local edits when templates are unchanged** - Install applies the rest; drift reports distinguish behind from diverged files.
- **Install previews show every write** - Use `--force-path` or `--force-managed`; replacing user-owned files also needs `--force-user-owned`.
- **Install keeps a one-line `hooks: { ... }` mapping valid** - Missing managed hooks go inside the braces; your choices and comments stay as written.
- **Misspelled `.goat-flow/config.yaml` keys warn** - Unknown keys, including under `quality`, are reported instead of silently defaulting.
- **Claude hooks now start on Windows and duplicate entries are removed** - Run `hooks sync` or reinstall once; your custom hooks stay intact.
- **Projects view discovers nearby workspaces** - Refresh setup status without a full audit or new identity marker.
- **Projects can be archived and restored** - A deleted folder still archives, and a project stays one row even after its git remote changes.
- **Broken guardrails fail safely** - Missing hooks block or report unverified; invalid limits are refused or reset. Node is required.
- **Deny hooks catch more publication and secret-path forms** - Quoted/escaped Git aliases, `send-pack`, and Windows credential paths are blocked.
- **Read-only queries stop tripping the deny hook** - `git log`, `grep`, `jq`/`yq`, and multiline quoted text stay usable; key files remain protected.
- **Post-turn scans support non-Git workspaces** - List the repositories in `hooks.post-turn-safety.scan-roots`, written out (no YAML aliases).
- **Code checks cover the full function you edit** - Gruff finds configured/package-local analyzers and refuses binaries outside the project.
- **Audits distinguish drift from deliberate policy** - `--check-drift` compares sibling instructions; ambiguous Claude rules stay advisory.
- **Quality tools stop overstating results** - Diffs say `absent`, not fixed; `skill doctor` separates static eligibility from runtime registration.
- **Security reports expose incomplete coverage** - `/goat-security` marks missing threat evidence as coverage-degraded and withholds clearance.
- **`/goat-qa` tests every recommendation for value** - It checks risk, impact, overlap, and stable behaviour; thin evidence is `UNRESOLVED`.
- **`/goat-review` keeps small reports focused** - It omits inapplicable integrity rows while retaining degradation flags and its conclusion.
- **`/goat-plan` explains the problem and payoff** - Standard milestones and `ISSUE.md` say what stays broken and what users gain.
- **Skill quality scores include the guidance actually loaded** - Preambles, conventions, references, and report-only write safety all count.
- **Writing workflows make fewer speculative edits** - Candidate phrases stay optional, and “comments only” stays distinct from no behaviour change.
- **Comment and changelog guidance includes runnable checks** - Copyable commands flag comment width, prose runs, and overlong release bullets.

## v1.15.1 - 2026-08-10

- **Hook support claims expire automatically** - Dated provider evidence expires, so setup, audit, and dashboard report support as unverified.
- **Codex project hooks have live delivery proof** - Interactive and exec runs of PostToolUse and Stop hooks carry dated trust and response evidence.
- **Codex feedback and Stop hooks now install** - Setup uses `apply_patch`, a 90-second host limit, bounded results, and preserves custom hooks.
- **Hook launcher failures reach the active model** - Timeouts, malformed output, and flooded output return bounded unavailable context.
- **Packed hook canaries exercise release bytes** - Source and npm archives prove launcher timeouts return Codex feedback before its host limit.
- **Hook result migration fails visibly** - Legacy output stays intact; malformed, partial, oversized, or block-weakening envelopes are rejected.
- **Gruff feedback distinguishes failure from clean work** - Claude and Copilot get bounded findings; analysis gaps stay explicit.
- **Hook coverage names causal gaps** - Audit, hook listing, and dashboard separate local drift from provider delivery and omit impossible repairs.
- **Hook verification covers all managed commands** - Fixed deny, post-turn, and Gruff scenarios replay each agent's exact configured command.
- **Antigravity Gruff is no longer registered** - Its PostToolUse channel cannot return feedback; setup removes stale optional registrations.
- **Post-turn scan failures block cleanly** - Missing roots, parser errors, and failed scan commands now fail closed on native and Bash 3 paths.
- **Post-turn scans no longer skip declared changes** - Oversized tracked hunks stream; binary and oversized untracked paths block as incomplete.
- **BREAKING: new secrets cannot use inline allow markers** - Use split fixtures or leave reviewed fixtures unchanged; self-suppression was unsafe.
- **Post-turn token coverage matches current formats** - CRLF conflicts and segmented provider tokens block without printing token bodies.
- **Stop retries are bounded** - One exact repeated command failure may end loudly; findings, coverage gaps, and malformed payloads still block.
- **Post-turn hooks have an installed self-test** - `--self-test` checks clean, finding, incomplete, and Bash 3 outcomes; unknown options fail.
- **Managed hooks run safely outside Git** - Launchers find a verified Goat Flow root, reject redirected files, and stop timed-out process trees.
- **Hook setup converges on one launcher** - Installs, sync, audits, and 1.15.0 upgrades repair stale commands without `git init`.
- **Fresh Codex install is pinned** - Run `npx @blundergoat/goat-flow@1.15.1 install . --agent codex`; Git is optional.
- **1.15.0 hook repair is explicit** - Run `npx @blundergoat/goat-flow@1.15.1 hooks sync .` elsewhere, then restart Codex.
- **goat-debug keeps onboarding investigative** - Investigate mode no longer inherits bug hypotheses, reproduction, or minimisation.
- **Clean critiques stay truthful** - A 100/100 meta-audit keeps its results section and states that no checks failed.
- **Plans keep issue templates read-only** - Standard+ creates `ISSUE.md` beside milestones instead of overwriting shared guidance.
- **goat-review honours the configured PR base** - Reviews resolve `skills.goat-review.local_pr_base` before remote default-branch discovery.
- **Hook registration checks fit consumer projects** - Verification scans present configs, shows file names, and fails when none exist.
- **Plan forecasts expose inputs** - Exports retain work units, strict checks reject stale scope math, and measured receipts trigger reforecasting.
- **Published README links stay usable** - npm packages now include the guardrails and coding-standards pages linked from the project index.
- **Deny hooks inspect wrapped commands** - Git/GitHub writes, credential paths, curl files, and executable downloads block through known wrappers.

## v1.15.0 - 2026-08-07

- **Dashboard audits no longer run target hooks** - APIs use static evidence. Upgrade v1.9-v1.14 before checking an untrusted project.
- **Trusted CLI audits retain runtime hook proof** - `audit --agent <id>` runs configured hooks; `--untrusted-target` keeps it static.
- **Managed hook launches reject redirected scripts** - Hooks fail closed on symlinks, non-files, extra hard links, or root escapes.
- **Post-turn scans catch terminated credentials** - Native and Bash 3 scanners detect `KEY="value";` without scanning later expressions.
- **Managed hook names must match exactly** - Setup, drift, and smoke checks no longer mistake `custom-post-turn-safety.sh` for a managed hook.
- **Review parsing follows CommonMark** - Closing ATX markers and indented headings can no longer hide or invent review state.
- **Preflight and CI ratchet Gruff debt** - Stable IDs make new, growing, worsened, stale, or uncovered warning debt fail both gates.
- **Accepted Gruff debt stays visible** - Green runs list accepted warning identities, occurrences, coverage, and advisory totals.
- **Windows install discovery finds Git Bash** - Standard machine and per-user Git paths work when PATH exposes only the WSL shim.
- **Install previews use real Windows admission** - `--dry-run` reports the same missing-Bash blocker as a real install.
- **Managed hooks use the resolved Windows shell** - Node launches discovered Git Bash instead of relying on bare `bash`.
- **Preflight cleanup waits for observable readiness** - Its escaped-output fixture signals readiness before escalation, removing the CI race.
- **Windows post-turn scans finish in under a second** - Batched scans take 0.655s on Git Bash and 0.027s on Linux for 25 files.
- **Stop scans fail closed through Bash 3** - A 60-second budget blocks incomplete scans; path decoding and hook sync remain safe.
- **Review validation matches workflow guidance** - Wrapped lists and code examples parse correctly; degraded reviews cannot overstate verdicts.
- **Review degradation lists stay unambiguous** - Validation rejects empty entries and `none` combined with a real degradation flag.
- **Plan effort estimates are checkable** - Strict mode requires derived estimates and structured Actuals; ~70/20/10 remains advisory.
- **Plan evidence fails closed** - Timing rejects invalid or conflicting receipts while previews redact rationale and preserve user files.
- **Plan timing states its concurrency boundary** - The atomic-write contract distinguishes ordinary editor saves from hostile ancestor mutation.
- **Milestone timing starts only during active work** - Start requires one rendered `in-progress` or `testing-gate` status; recovery stays available.
- **Strict plan checks validate lifecycle and dependencies** - Missing sections, bad dependencies, and invalid human-review states fail.
- **Plan exports include proof and stop conditions** - Exports normalize proof headings, kill criteria, and competing sections.
- **goat-plan budgets the smallest complete result** - Milestones require outcomes, tasks, proof, exits, and stop conditions.
- **Milestone timing uses durable receipts** - UTC spans track open and invalid clocks; strict checks require reconciled final Actuals.
- **Actuals declare provenance** - Measured values require final receipts; retrospective, unavailable, and incomplete avoid invented precision.
- **Forecast calibration stays optional** - Three measured milestones enable ratio bounds; smaller samples remain uncalibrated.
- **Unclaimed legacy receipts stay advisory** - Only measured Actuals and active clocks require valid, reconciled receipt shapes.
- **goat-debug verifies the reported bug** - D4 reruns the original reproduction and cleans approved diagnostics without deleting user files.
- **goat-debug docs match behavior** - Guidance includes D1.5 minimization, both approvals, and the dashboard Fix Bug flow.
- **Commit guidance gets a clearer filename** - New installs use `git-commit-message.md`; the legacy filename remains valid. See ADR-051.
- **Dashboard terminals preserve access mode** - Reporting and workspace modes survive defaults, retries, and session rehydration.
- **Reporting terminals close with their runner** - POSIX and Windows expose no fallback shell; delayed prompts cancel after early exits.
- **Codex reporting sessions enforce read-only tracking** - Profiles allow reads and ignored outputs while denying tracked edits and secrets.
- **Codex quality reports follow workflow ownership** - Process/skills write only in the controller; agent-setup/harness write only in the target.
- **Claude reporting sessions enforce read-only tracking** - Session overlays allow approved reads and ignored paths but deny tracked edits.
- **`quality save` owns report destinations** - It redacts and validates stdin, selects an ignored filename, and rejects caller outputs.
- **Quality dates reject impossible current runs** - New reports require real calendar days; invalid legacy dates load but cannot extend streaks.
- **Quality findings require relevant evidence** - Assessors check who a standard binds, ADRs, agent authorship, and actionable factual errors.
- **Prior quality findings are re-tested** - Unavailable probes are disclosed without carrying unverified claims forward or claiming they were fixed.
- **Locked quality reviews degrade honestly** - Denied probes are recorded; reviewers continue with read-only evidence instead of guessing.
- **Staged quality reports fail closed** - Reviewers pre-check draft and receipt names, disclose residual ambiguity, and survive write-locked modes.
- **Claude assessments persist without writable shells** - The dashboard validates drafts; finalized reports stay read-only. See ADR-044.
- **Report capture fails closed through recovery** - Private staging, atomic claims, and receipts prevent unsafe duplicate persistence.
- **QA templates load on demand** - `/goat-qa` loads Standard or Audit templates only when rendering.
- **Skill checks name their evidence** - Preflight labels static checks accurately and verifies progressive QA mirrors and manifest references.
- **Runtime boundaries cover the shipped surface** - Instructions, maps, and learning records cover server, setup, hooks, and multi-root access.
- **Cross-harness prompts require approval** - Agent CLI prompts are Ask First; probes and native sub-agents remain unrestricted. See ADR-042.
- **Shared references load as documented** - `skill-conventions.md` loads only at full depth, never through `/goat`.
- **Setup guidance includes the prose-style trigger** - Shipped instructions include `prose style`; customized agent files keep local wording.
- **goat-* prose edits preserve meaning and plan controls** - Style edits protect facts, status, uncertainty, human prose, and approved milestones.
- **Orientation docs cover the dashboard** - Code maps cover CLI-server and dashboard modules; architecture reflects the TypeScript surface.
- **Evidence anchors resolve** - The glossary targets the live quality command; deny-hook evidence distinguishes shipped and unbuilt proof.
- **Content audits validate durable Markdown evidence** - Anchors, fences, readiness answers, and excluded work roots are checked correctly.
- **Deny hooks separate report data from commands** - Quoted save/redact heredocs avoid false blocks while executable heredocs remain inspected.
- **Deny policies share one parsed command context** - Destructive, secret, and repository checks reuse one tokenized command segment.
- **Review and debug dispositions stay coherent** - Explicit fix authorization is accepted; integrity totals include `ADJUSTED`.
- **Version-skew audits fail safely** - Older CLIs suppress unsafe relative findings; hook sync rejects newer hooks and malformed versions.
- **`scripts/gruff-ts.sh` emits parseable output** - The wrapper runs from repo root, forwards arguments, and preserves analyzer exit classes.
- **gruff-ts findings clear without weaker rules** - Code and test fixes remove false findings; config excludes only generated logs.
- **Test fixtures explain purpose and effects** - Plain-English comments make fixture intent visible without reading implementation files.
- **Contract failures name their surface** - File- and rule-named TAP cases expose drift without reducing behavioral coverage.
- **Multi-step sweeps use named helpers** - Review, timing, terminal, audit, and quality sweeps report the missing concern or format.

## v1.14.0 - 2026-07-19

- **BREAKING: skill scaffolding now requires failing RED evidence** - Capture `.goat-flow/logs/sessions/YYYY-MM-DD-<name>-tdd.md` first and pass it with `skill new --red-log`; playbook scaffolding and draft validation are unchanged.
- **PR review overlap reads inline bot findings** - `/goat-review` fetches paginated pull-request comments with file positions and normalizes the actual Copilot and GitHub Advanced Security identities.
- **Plan assumption examples stay non-evidence** - The shipped assumption block now sits inside its illustrative-scenario boundary, and the contract covers every installed mirror.
- **Content audits catch standalone harness totals** - Harness-completeness count claims no longer need an `across N concerns` suffix to be checked against the live registry.
- **Instruction release headers are gated** - Version bumps stamp release dates, and instruction parity rejects headers that disagree with the current changelog release.
- **Skill evidence and QA audit contracts stay coherent** - Hot-path evidence rules carry the shipped-example exception, and QA preserves Blocking/High-value/Defer tiers after its audit gate.
- **QA and critique outputs remain exhaustive without fabrication** - Risk/coverage matrices route every gap, clean delegated critiques use verified attestations, and shipped issue examples are explicitly non-evidence placeholders.
- **Simple questions skip dispatcher ceremony** - Direct factual answers bypass learning-loop gathering and Route Snapshots while real skill and execution routes keep both gates.
- **Quality reports redact before disk** - Generated prompts stream completed JSON through `goat-flow redact` before validation instead of teaching a raw file write.
- **Learning-loop warnings preserve signal** - Missing optional guidance remains visible in JSON, malformed supplied metadata still warns, and templates define measured, observed, and external evidence labels.
- **Local writers reject redirected project paths** - Evidence logs and plan exports refuse symlinked directory components and symlinked or hardlinked destinations; untrusted hook verification writes no target evidence, and forced setup cannot admit an invalid baseline.
- **Audit remediation matches executable behavior** - The managed gitignore check enforces last-match-safe ordering, and setup sends content failures to content-audit findings instead of claiming setup reruns the scan.
- **Managed setup supports dry-run previews** - Reports classify drift; writes require safe destinations, baselines, and `--force` when ambiguous.
- **Installer replacements are atomic** - Sibling staging preserves destinations and exposes failures; unsafe paths and non-atomic legacy moves fail.
- **Static readiness gives a repair order** - `diagnostics readiness` reports qualified concern labels and three file-backed repairs without project execution.
- **Redacted support bundles replace evidence commands** - `diagnostics bundle` emits allowlisted summaries and hash-only fingerprints with parseable failures.
- **Threat posture is statically reviewable** - `diagnostics threat-model` reports evidence-backed shell, network, write, push, secret, and logging surfaces without execution.
- **Managed hooks gain deep verification** - `hooks verify` runs bounded probes with honest verdicts and metadata-only events, disclaiming external delivery.
- **Claude deny rules repaired** - Templates/upgrades replace unmatched `Write`/`NotebookEdit`/`Glob` rules with `Edit`/`Read`; audit flags survivors without weakening secret coverage.
- **`.env.example` stays readable** - Concrete env denies replace the shadowing wildcard; upgrades preserve allows while `.env*` writes remain blocked.
- **Commits and pushes remain user-operated** - Agents refuse both; GitHub comments require current-session approval, never forwarded third-party authorization.
- **Durable text can be scrubbed pre-write** - `goat-flow redact` removes common secret shapes, preserves benign references, and disclaims perfect DLP.
- **Mutating diagnostics and external refuters require approval** - Debug bisect and external review disclose risks first; declining preserves the completed local review.
- **Milestones support local preview/export** - `plans export` preserves structure in redacted Markdown/JSON and requires `--force` to overwrite.
- **Skill doctor explains static eligibility** - Reports manifest discovery, mirrors, blockers, and repairs as text/Markdown/JSON without model auto-trigger claims.
- **Static context pressure is measurable** - `diagnostics context` ranks instruction, skill, playbook, and memory surfaces with credential-free token estimates.
- **Install ownership is explicit** - Manifest classes protect unclassified/custom files; audit reports retired hooks and repair commands.
- **Runner comparisons disclose proof strength** - Enforcement Matrix assurance classes reject unsupported hard claims and document external-delivery limits.
- **Harness scores disclose structural evidence limits** - Audit/UI qualify Verification and Recovery, reject unusable storage, accept valid empty directories, and keep Quality focused.
- **Selected-agent audits stay scoped; fresh loops pass** - Drift ignores other profiles; lifecycle fixtures cover consumer setup, audit, quality, and cleanup.
- **Drift audits reject ambiguous guidance** - Drift/content checks catch missing, duplicate, mismatched, undeclared, stale, traversing, or local-state skill resources.
- **Quoted policy searches remain read-only** - Quote-aware pipeline scanning permits benign evidence searches while blocking wrapped, nested, or piped history/publication commands.
- **Preflight shows bounded Tests progress** - Interactive 10-second heartbeats preserve captured output, CI silence, statuses, timeout escalation, and cleanup.
- **Preflight timeouts survive escaped output holders** - An independent deadline prevents detached hangs; a regression covers the observed failure.
- **Optional handoff receipts support resumption** - Installs include a conditional, redacted, gitignored receipt template that never replaces milestones.
- **Planning interviews end at handoff** - Step 0 bounds questions, supplies defaults, and separates planning from implementation permission.
- **Planning handoffs detect drift; reviews separate opportunities** - Standard+ plans capture evidence/boundaries; reconciliation stays local and delegated review remains independent and bounded.
- **Planning transitions and local-state guidance are clear** - Milestones await approval, scratchpads resolve locally, and agent sessions use sanctioned hook self-tests.
- **Quality workflows honor depth and evaluator** - Routing, security depth, refuter consent, and skill-TDD stay scoped and forbid agent commits.
- **Optional orchestration requires evidence** - Repeated passes need a Budget Ledger covering novelty, independence, scope, caps, ownership, and stopping.
- **Canonical skills state executable limits** - Workflows use `NEVER`/`ALWAYS`/`DEFER TO`; quality accepts them and flags vague or gaming prose.
- **Quality closeout uses supported comparisons** - `quality diff` accepts `<from-id>:<to-id>` or the latest `--agent`/`--mode` pair, not file paths.
- **Learning-loop health is machine-readable** - Stats expose metadata/warnings; templates require search-first Extract, Consolidate, or Skip decisions.
- **Local evidence gets privacy/promotion budgets** - Architecture defines evidence/trust limits; guidance/tests enforce provenance and forbidden payload keys.
- **Cross-agent fixtures expose profile drift** - Installs, damages, diagnoses, and repairs profiles while preserving content and testing portable invocation.
- **Hook-policy playbook shipped** - Standardizes self-tests, classifier/push probes, parity, registration, and reproduction evidence across installs.
- **Built-in playbooks have an authoring contract** - Enforces boundaries, frontmatter, discovery, mirrors, ownership, installation, audit registration, and word budgets.

## v1.13.1 - 2026-07-05

Patch release for deny-dangerous interpreter-pipe precision and comment-playbook clarity.

- **`deny-dangerous` local-data interpreter pipes are more precise** - Read-only local producers such as `cat`, `tail`, `jq`, `rg`, `grep`, `printf`, and `echo` can feed inline interpreter snippets or checked-in interpreter script files where stdin stays data, while command-capable producers such as `sed` and `awk`, raw interpreter stdin, `-`, `/dev/stdin`, `python -m ...`, shell consumers, downloader pipelines, and unlisted upstream producers remain blocked.
- **Code-comment playbook states the desired comment types up front** - `code-comments.md` now makes the user-perspective standard explicit: 3-8 line class/file descriptions, 1-3 line method descriptions, self-documenting UI vocabulary names, concise comments that keep `@param` / `@return` contracts, null/empty meaning on tags, user-journey anchors at flow entry points, and brief context lines above branches, loops, and null/empty checks.

## v1.13.0 - 2026-07-04

Guardrail false-positive precision, per-repo gruff analyzer configuration, preflight robustness, dashboard learning-loop visibility, learning-loop feedback closure, and documentation consistency.

- **Removed hook cleanup also runs on direct toggles** - `goat-flow hooks enable|disable <hook>` and dashboard single-hook toggles now prune stale removed-hook tombstones before applying the requested hook state, matching `hooks sync`. Upgrading from 1.12.0 no longer leaves old `plan-checkbox-guard` launcher entries or config blocks behind when an operator only toggles `post-turn-safety`.
- **Credential-assignment scanning is scoped to env/config surfaces** - The generic assignment heuristic now runs only for env/config-shaped files such as `.env*`, shell scripts, YAML, TOML, INI, properties, and Dockerfiles, and no longer treats uppercase/Pascal-case config references such as `SETTINGS.API_TOKEN1` and `Config.DEFAULT_PASSWORD1` as hardcoded credentials. Camel/Pascal-case keys such as `clientSecret`, `authToken`, and `refreshToken` normalize to the same key-segment rules without restoring broad substring matching. Dockerfiles cover both equals and space-separated `ARG`/`ENV` forms, including multi-assignment `ENV SAFE=x API_TOKEN=...` instructions. Plural secret/password keys such as `CLIENT_SECRETS` and `DB_PASSWORDS` are scanned in those config surfaces, while interpolated double-quoted expressions such as `API_KEY="${PREFIX}..."` are not treated as literal hardcoded secrets. Provider-specific token detectors and private-key detection are unchanged and still run everywhere.
- **`post-turn-safety` quoted credential false positives reduced** - Quoted credential values now skip config references and template interpolations such as Symfony `%env(...)%` / `%parameter%`, shell `${VAR}` / `$(...)`, Twig/Jinja/Helm delimiters, and ERB `<% ... %>` forms instead of treating them as hardcoded secrets. Quoted values containing whitespace are treated as prose, so translation strings like `password: 'Please enter your password'` and `token: 'Your verification token has expired'` no longer wedge Stop hooks. Opaque quoted tokens with no spaces and no template syntax still block. Merge-conflict detection now requires the real ordered `<<<<<<<` / `=======` / `>>>>>>>` triple in one file, so Markdown setext headings such as `Section` followed by `=======` pass. Lines with explicit allow markers such as `goat-flow-allow-secret` can carry intentional fixtures without disabling the hook.
- **Local data pipes into inline interpreters are allowed without reopening download-to-execute bypasses** - `deny-dangerous` now permits simple local data producers (`cat`, `printf`, `echo`) piped into visible inline interpreter code such as `node -e` or `python3 -c`, so read-only JSON/text inspection does not trip the "pipe to interpreter" rule. Raw interpreter execution (`cat script.py | python3`), direct network producers (`curl ... | python3 -c ...`), and filtered downloader pipelines such as `curl ... | cat | python3 -c ...` remain blocked, with clearer remediation copy.
- **Preflight test runs have an internal timeout** - `scripts/preflight-checks.sh` wraps the test/coverage command in a process-group timeout (`GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS`, default 600; `0` disables), flushes captured output before reporting the child exit status, and reports a timed-out test phase instead of depending on an outer harness kill when a suite hangs. Retry runs use the same timeout.
- **Upgrade cleanup and generated indexes are more exact** - The standalone installer compacts removed `plan-guard` config blocks correctly in CRLF files, config block removal ignores unsafe internal keys instead of building a dynamic regex from them, and generated decision indexes can display a dedicated `**Superseded:**` date without overwriting an ADR's original acceptance date.
- **Dashboard learning-loop health shows without a perfect setup score** - The Home learning-loop panel, LEARNING LOOP pill, and regenerate-index button were gated on every setup check passing, so a single failing check (for example a missing post-turn hook) hid real learning-loop data behind "Setup first". They now show footgun/lesson counts, index freshness, and index regeneration whenever learning-loop records exist; the NA state appears only when no records exist yet and points at setup as what creates them.
- **`goat-flow stats` surfaces feedback-loop graduation candidates** - Active footgun/lesson entries carrying a line-start `**Recurrence update` marker (the recorded mistake happened again after the entry was written) are listed in the stats report with per-entry recurrence counts, as a prompt to promote the prevention to a structural gate (preflight check, CI step, deny pattern) or resolve the entry. Report-only by design: candidates never appear in or fail `stats --check`, resolved entries are skipped, and a corpus without recurrence markers renders no extra output.
- **CI gates learning-loop hygiene** - The CI workflow now runs `stats --check` after the audit step, so stale generated indexes, stale evidence refs, oversized buckets, and malformed ADRs fail pull requests instead of surfacing only in local preflight runs (which already gated this via the Learning-Loop Schema section). A new root `README_LOOPS.md` documents every feedback loop in the repo - trigger, closing mechanism, and where each one runs.
- **`gruff-code-quality` analyzer binaries can be configured per repo** - Monorepos whose analyzer lives outside the standard install locations (for example a nested `strands_agents/.venv/bin/gruff-py`) no longer need every agent session to export `GRUFF_PY_BIN`: a committed `hooks.gruff-code-quality.binaries.<lang>` entry in `.goat-flow/config.yaml` names the executable once for all agents. Config values must be repo-relative, resolve inside the repo, and point at an executable file; the `GRUFF_<LANG>_BIN` env override still wins, arbitrary nested venvs are still never auto-discovered (ADR-032), and an override that is set but wrong prints a specific diagnostic (non-existent, non-executable, or non-repo-relative path) instead of silently falling back to discovery. Dashboard hook toggles and `hooks sync` preserve the `binaries` block instead of rewriting it away, the missing-binary diagnostic now names the config key alongside the env var, and the hook self-test covers config acceptance, env-beats-config precedence, quoted/CRLF config parsing, and each rejection diagnostic.
- **Orientation docs match live dashboard and audit behaviour** - Architecture/code-map route inventories now include `dashboard-index-routes.ts`, and frontend coding standards now state that `audit --harness` failures contribute to the overall audit status and exit code.
- **Compact guidance, preflight timing, and settings-glob traps are consistent** - Instruction files and the shared skill conventions now state the same compact trigger (~60% context or after 15+ turns), preflight section timing clamps negative wall-clock deltas so a PASS run cannot render `-1.0s`, and a new `agent-settings` footgun records that settings-layer deny globs match guarded phrases quoted inside benign read-only commands while the deny hook itself correctly allows them.

## v1.12.1 - 2026-06-14

Patch release for hook-surface honesty and `post-turn-safety` precision after the 1.12.0 Stop-hook changes.

- **Plan checkbox guard removed from shipped hooks** - `plan-checkbox-guard` no longer installs, registers, appears in `hooks list`, or contributes dashboard/audit state. `hooks sync` and setup prune stale guard registrations, stale central/per-agent scripts, `hooks.plan-checkbox-guard`, the `plan-guard` config block, and the old `plan-guard-state` ignore entry while leaving `post-turn-safety` as the only shipped Stop hook. Historical ADR/changelog entries remain as release history; no replacement reminder hook ships in this patch.
- **Generic credential-assignment scanning now requires literal secrets** - `scan_env_assignment` no longer treats source-code expressions such as `tokens = re.findall(...)`, `token_count = len(items)`, `next_token = page["next_token"]`, `access_token = get_token()`, `tokenizer = build_tokenizer(cfg)`, or `password_field = form["password"]` as hardcoded credentials. It now classifies credential-shaped keys by key segments and suffix exclusions, then blocks only quoted string literals or bare credential-shaped tokens with enough entropy. Provider-specific token detectors, private-key detection, and merge-conflict scanning are unchanged.

## v1.12.0 - 2026-06-13

Verification scoring, universal post-turn safety, Codex Workspace preflight reliability, jq compatibility, and worked examples in the skill handoffs.

- **Default post-turn hook is universal safety, not project validation** - `post-turn-safety` now installs by default for Claude Stop events and scans tracked diffs, staged diffs, and untracked non-ignored files for obvious secrets, private keys, credential assignments, and merge conflict markers without requiring project toolchain setup. Gitignored local state is skipped unless it is force-staged. Codex and Antigravity are excluded because their Stop-hook delivery is unverified (Codex registered Stop hooks did not fire under codex exec 0.139.0; Antigravity hook trust gates execution and no Stop payload was captured firing).
- **Plan checkbox guard added as workflow hygiene** - `plan-checkbox-guard` installs beside `post-turn-safety` and blocks only when repo changes move while the active plan still has open checkboxes and the plan file stayed unchanged; it writes ignored local state under `.goat-flow/logs/plan-guard-state.json`, appears as workflow/planning support in the hooks page, and does not count as safety or validation evidence. It registers for Claude only: the Stop-payload spike verified Claude's `session_id`/`transcript_path`/`cwd`/`stop_hook_active` fields, while Codex Stop delivery never fired headlessly (codex exec 0.139.0) and Antigravity's payload could not be captured behind its hook-trust gate, so both are skipped with an explicit reason until verified.
- **Project-validation Stop hook removed** - goat-flow no longer ships `post-turn-validate` or `toolchain.post-turn-fast`; project-specific build, test, lint, typecheck, and format commands stay explicit verification gates instead of automatic default hook behaviour.
- **Copilot is no longer capped for a hook event it cannot host** - Agents with `supportsPostTurnHook=false` are skipped for `post-turn-hook-integrity`, while supported agents still lose Verification points for missing, masked, or no-validation hooks.
- **`goat-flow audit --untrusted-target` skips executing the target's hook code** - The deny-mechanism runtime smoke runs the audited checkout's own configured launcher and managed hook script, which is unsafe for a checkout you don't trust. The new `--untrusted-target` flag downgrades that to static deny checks only; the default audit is unchanged.
- **Codex Workspace terminals can run preflight** - Dashboard-launched Codex sessions now start with `--sandbox danger-full-access`, so `scripts/preflight-checks.sh` can run nested Node/git/npm subprocesses and npm registry checks instead of failing with sandbox `EPERM` and DNS errors.
- **`gruff-code-quality` supports stock distro jq 1.6** - Payload-range extraction no longer binds a jq keyword as a variable, and CI now runs the hook self-test against a pinned jq 1.6 binary so Ubuntu 22.04 and Debian 12 installs stay covered.
- **`goat` dispatcher routes ambiguous requests more concretely** - The dispatcher now records `target-files=unknown` when no files are named and gives Route Snapshot examples for explicit skill calls, symptoms, auth reviews, and ordered multi-intent requests.
- **`goat-plan` handoffs are more executable** - The planning skill now includes concrete Path-Only Intake and File-Write examples with expected plan artifacts, `.active` one-line pointer behavior, no-write outcomes, and stakeholder-facing `ISSUE.md` guidance instead of placeholders.
- **`goat-debug` is clearer at the first fork** - The debugging skill now gives deterministic Quick vs Full depth criteria, requires D1.5 minimisation before any quick-path D2 root-cause claim unless the reproduction is already minimal, and includes a portable worked D1-to-D2 example.
- **`goat-critique` examples and fresh-eyes rules are more concrete** - The skill now documents Agent C as a fresh-eyes control group with schema-compatible lens fields but no per-lens quota, keeps `## Outcomes` out of the initial Phase 5 gate response until the human chooses A/B/C/D, and replaces synthetic rubric examples with real goat-flow evidence plus a Phase 2 context-leak walkthrough.
- **`goat-security` report calibration is clearer** - The skill now includes a concrete confirmed-finding example, a false-positive removal example, and sharper guidance that `project-policy-template.md` is loaded only when creating or revising `.goat-flow/security-policy.md`, not during normal security reviews. The source template and all installed mirrors stay aligned.
- **`goat-review` reports review integrity more explicitly** - The skill now gives systemic patterns a dedicated output slot, mirrors automated-review and cross-model refuter summaries in Review Integrity, carries the matching degradation flags, and includes concrete refutation and finding-format examples across all installed mirrors.
- **`goat-qa` gives testers a concrete gap-analysis handoff** - The skill now includes a worked Standard Mode example, spells out Regression Guard handoff steps, and says Audit Mode creates no plan file unless separately approved.
- **Upgrade note** - Existing projects should rerun `goat-flow setup` or `goat-flow hooks sync` to install the default safety hook, remove stale validation-hook residue, and refresh agent hook registrations.

## v1.11.0 - 2026-06-11

Harness hardening release: hook guardrails now run from the active checkout, gruff diagnostics are less brittle in monorepos, learning-loop memory is indexed and visible, and skill/playbook authoring has stronger routing checks before stale guidance ships.

- **Hook guardrails resolve the active checkout** - Launchers run hooks from the current repo root; gruff startup failures skip rather than deny; version-stamped dispatchers flag partial upgrades.
- **`deny-dangerous` blocks pipeline and `xargs` bypasses** - Catches destructive payloads like `find ... | xargs rm -rf` or piped `git commit`; safe pipelines stay allowed.
- **Gruff hook diagnostics are safer in monorepos** - Scoped to edited paths, not blanket git changes; honours ignored files and reports timeout/config errors.
- **Learning-loop indexes are generated, checked, and visible** - `goat-flow index` regenerates `INDEX.md` files, `stats --check` flags stale ones, dashboard shows freshness.
- **goat-* Step 0 retrieval is observable** - Functional skills must emit `Relevant prior learnings:` (or `none found`), exposing skipped retrieval.
- **Skill/playbook authoring routes harder cases correctly** - `quality candidacy` and `skill new` now distinguish skills, playbooks, instruction rules, and learning-loop entries.
- **Reference/playbook quality gates are tighter** - Word-budget enforcement covers top-level playbooks, preflight warns near caps, and stale `skill-playbooks/` paths fail content checks.
- **PR review follow-ups** - Gruff hook timeout raised to 90s, `doc-paths-resolve` fails on missing `architecture.md`, and dashboard staleness/timer guards added.
- **Breaking changes** - None. Re-run `goat-flow setup` or `hooks sync` for hooks, and `goat-flow index` after editing learning-loop entries.

## v1.10.1 - 2026-06-09

Patch: upgrades now prune the stale Claude `MultiEdit` deny rules 1.10.0 left in existing projects, land dormant `gruff.hook.v1` analyzer-contract groundwork, back out the premature Reviews dashboard stub (deferred to 1.20.0), and make an internal docs pass.

- **Stale `MultiEdit` deny rules pruned on upgrade, not just on fresh installs** - 1.10.0 cleaned `MultiEdit(...)` only on fresh/`--force` installs, so upgrades kept warning `matches no known tool` on every launch. `goat-flow setup`/`install` now strips retired-tool deny rules while preserving valid and user-added ones - 13 stale to 0, `Read`/`Edit`/`Write` secret-path coverage intact, with a `setup-install.test.ts` regression.
- **`gruff-code-quality` hook gains `gruff.hook.v1` contract support (dormant until analyzers ship it)** - When an analyzer advertises the `gruff.hook.v1` capability, the PostToolUse hook renders its `hook`-subcommand envelope directly, so the analyzer - not Bash - owns scoping, metadata, and remediation. Pre-contract analyzers keep the unchanged `analyse` path, so it stays dormant until an analyzer ships the contract, then `goat-flow hooks sync`/`setup` enables it. Detection is timeout-guarded and shape-validated; bash before 4.4 now fails soft with `requires bash 4.4+`.

## v1.10.0 - 2026-06-07

Directory migration release: goat-flow now installs a coherent `.goat-flow/` layout with plans, learning-loop memory, central hooks, and grouped skill docs. Also includes `deny-dangerous` false-positive fixes and clears stale Claude Code `MultiEdit` permission rules that warned on every launch.

- **`.goat-flow/` folder layout migrated in one upgrade path** - Fresh installs now use `.goat-flow/plans/` instead of `.goat-flow/tasks/`, `.goat-flow/learning-loop/{decisions,footguns,lessons,patterns}/` instead of top-level learning-loop buckets, `.goat-flow/hooks/` instead of `hook-lib/` plus fat per-agent hook copies, and `.goat-flow/skill-docs/` for shared skill doctrine and playbooks. Upgrade migration preserves `.goat-flow/plans/.active`, existing local milestone subdirs, custom config path overrides, user-authored learning-loop entries, and same-named collision files by leaving old entries in place rather than overwriting new content. Dashboard plan APIs, the deprecated `/api/tasks` alias, `goat-plan` routing, setup templates, audit guidance, and hook sync now point at the new layout.

- **Command substitution with control operators no longer over-blocks** - A read-only `$(...)` containing `&&`, `||`, `;`, or a newline (e.g. `v=$(grep -m1 version "$f" 2>/dev/null || echo MISSING)` inside a `for` loop) was wrongly denied with `Policy destructive: Complex command substitution`. The command-segment splitter tracked quotes but not parenthesis depth, so an operator inside an unquoted substitution split `$( ... )` across two segments and left an orphan `$(` that the residual catch-all blocked. The splitter is now command/process-substitution aware (`$(`, `<(`, `>(` open a no-split region); operators inside a substitution are still policy-checked by recursing into the interior, and plain `( ... )` subshells stay splittable so `(cmd && rm -rf /)` cannot bypass the guard. Dangerous substitutions (`$(... | bash)`, backtick substitution, `$(true || rm -rf /)`, `$(git push ...)`) still block - and now report the accurate reason (e.g. `rm -r without safe scoping`) instead of the generic substitution message. The chained-segment cap is enforced at nested substitution depths too. (Deeply nested but benign substitutions such as `echo $(dirname $(dirname $(dirname $(pwd))))` are allowed - each interior segment is still policy-checked, so depth itself is not blocked.)
- **Arithmetic expansion is no longer mistaken for command substitution** - `echo $((1 + 2))`, `n=$((COUNT + 1))`, `$(( (1 + 2) * 3 ))`, and nested forms like `$(( $(( 1 )) ))` were denied with the same `Complex command substitution` message because the scanner only recognised `$( )`. Arithmetic `$(( ))` is now masked before the catch-all; a command substitution nested inside arithmetic is still stripped and policy-checked first, so `$(( $(rm -rf /) ))` still blocks.
- **Reading `.env.example` with a redirect is no longer treated as a write** - `ls -la .env.example 2>&1` and `cat .env.example 2>/dev/null` were denied as `.env.example ... read-only inspection only`, because any redirect on a command touching `.env.example` was classified as a write. Only a redirect whose target is `.env.example` itself now counts as a write; a stderr dup, a stderr discard, or a redirect to another file stays a read. Writes to `.env.example` still block - bare, clobber, append, and path-prefixed targets alike (`echo X > .env.example`, `printf x >.env.example`, `... >> .env.example`, `> ./.env.example`, `> sub/.env.example`) - as does all real secret-file access (`.env`, SSH/AWS/GCP keys, credentials). A broad `*.env*` glob was never blocked on its own.
- **Self-test corpus closed the gap** - The central `deny-dangerous` self-test now exercises every false-positive class above plus its dangerous counterpart on both sides; smoke and full modes stay green. New `.goat-flow/learning-loop/footguns/deny-dangerous.md` (a dedicated footgun bucket split out of the oversized `hooks.md`) and `.goat-flow/learning-loop/lessons/hook-testing.md` entries record the splitter parenthesis-depth trap and the `.env.example` redirect-classification trap. The change lands through the central `.goat-flow/hooks/deny-dangerous.sh` dispatcher and `.goat-flow/hooks/deny-dangerous/` policy modules, with workflow templates kept in sync. Existing projects pick up the fix by re-running `goat-flow setup` or `goat-flow hooks sync`.
- **Stale `MultiEdit` permission rules removed (Claude Code v2.x)** - Claude Code removed the `MultiEdit` tool, so the shipped `.claude/settings.json` printed `Permission deny rule "MultiEdit(**/.env*)" matches no known tool` warnings on every launch. The 13 redundant `MultiEdit(...)` secret-path deny rules are dropped from the Claude template and installed settings - every path keeps its `Read`/`Edit`/`Write` deny, so secret-path coverage is unchanged - and the dead `MultiEdit` gruff PostToolUse matcher is removed from `src/cli/server/hooks-registry.ts`, `.claude/settings.json`, and `.codex/hooks.json` (now `Edit`/`Write`). `workflow/hooks/README.md` and the gruff hook self-test fixture updated to match. Existing projects pick this up via `goat-flow hooks sync`.
- **Home setup CTA launches the generated setup prompt** - The Home "Fix with <runner>" setup action now fetches the same `/api/setup` output as the Setup page and launches that generated prompt through the selected runner, instead of pasting the literal `goat-flow setup . --agent <runner>` command. The Home preview copy now labels the generated setup prompt honestly, stale unused Home prompt builders were removed, and focused regressions cover generated setup launch, same-project request supersession, setup-generation failure handling without duplicate toasts, and harness runner-vs-target separation.
- **Review/security artifact contract spike** - Added typed review/security artifact contracts, a validating security fixture, and a read-only Reviews dashboard stub that renders the fixture posture and findings. The `goat-security` skill now documents `--emit json --output <path>` headless artifact behaviour across the workflow template and installed skill mirrors. Claude proved the security-target producer path by writing a contract-valid `SecurityResult` artifact after continuing with `claude -p -c --permission-mode acceptEdits`; the plain `claude -p` scan reached a write-permission prompt, so the 1.10.0 job runner must encode that non-interactive permission requirement. `codex exec` parity remains a recorded timeout gap.

## v1.9.1 - 2026-06-05

Guardrail hotfix for 1.9.0 hook regressions and release-safety gaps.

- **`deny-dangerous` nested-pipe bypass fixed** - The shell parser now preserves outer pipeline context while inspecting nested `bash -c` payloads, so commands like `bash -c "echo safe" | python3 -c "x"` are denied instead of being allowed by the benign nested shell segment. Bare `--self-test` now runs the full self-test suite by default, and the full suite includes the nested-pipe regression.
- **No-`jq` JSON extraction fails closed** - Copilot-style hook payload parsing now has a shell fallback for escaped JSON strings when `jq` is unavailable. Escaped-quote payloads are inspected instead of truncated, and unsupported escape forms fail closed for shell and secret-path hooks.
- **Submodule and bare-repo launcher hardening** - Agent launcher templates distinguish linked worktree gitdirs from absorbed submodule gitdirs and guard every `git rev-parse --show-toplevel` fallback. A missing worktree root now exits through the policy hook's deny path instead of falling through as an unguarded command failure.
- **Hook launcher no longer wedges sessions that leave the repo** - The PreToolUse launcher resolved its guard path with `git rev-parse` run in the agent's current working directory and failed closed when that directory was outside any git repo. A session that `cd`'d into `/tmp` (e.g. to stage scratch files) then had every Bash blocked with `BLOCKED: Policy hook unavailable: git repository root unavailable.` - including the `cd` back into the repo, since the guard runs before the command's own `cd` - leaving the shell permanently wedged while Read/Edit/Write still worked. The `--git-common-dir` worktree hardening did not help: it also fails from `/tmp`. Launchers in `src/cli/server/agent-hook-writer.ts`, `workflow/hooks/agent-config/claude.json`, `workflow/hooks/agent-config/antigravity-hooks.json`, and `workflow/install-goat-flow.sh` now fall back to the cwd-independent `$CLAUDE_PROJECT_DIR` (the project root Claude Code exports to hooks) before failing closed, and fail closed only when no `deny-dangerous.sh` is found by either the git root or that env var. They also `cd "$root"` before invoking the guard, because `deny-dangerous.sh` re-resolves its own `.goat-flow/hooks/deny-dangerous` root via `git rev-parse` from cwd - resolving only the script path left the guard failing closed from `/tmp` anyway; `cd` failure also fails closed. Git resolution still runs first, so worktree/submodule checkouts are unaffected; the guard still executes, so enforcement is unchanged. Only Claude exports `$CLAUDE_PROJECT_DIR`, so other agents still fail closed outside a repo until their own root env var is wired in. Existing projects re-run `goat-flow setup` or `goat-flow hooks sync` to pick up the new launcher. New `.goat-flow/learning-loop/footguns/hooks.md` and `.goat-flow/learning-loop/lessons/agent-behavior.md` entries record the trap and the `!cd <repo>` recovery.
- **Clearer hook failure copy** - Launcher startup failures now say `Policy hook unavailable` with the concrete root-resolution cause, deny responses identify the specific policy scope, and audit failures distinguish path mismatches from commands that exit before the managed hook script starts.
- **Audit validates the configured launcher path** - `runConfiguredHookCommandSmoke` now executes the registered launcher string rather than bypassing it with `bash <script>`, and per-agent self-tests use the installed dispatcher through `GOAT_DENY_DANGEROUS_HOOK`. Audit also flags stale 1.8.0 split guardrail files left behind after migration.
- **Hook sync and install migration fixes** - Dashboard/CLI hook sync now adds the `.goat-flow/.gitignore` exceptions required for committed `hook-lib/` policy files. The installer preserves a disabled split-guardrail toggle when collapsing legacy guard hooks into `deny-dangerous`.
- **Codex permission profiles launch again** - Codex configs now extend the built-in `:workspace` permission profile and add secret-path `deny` rules, instead of rebuilding workspace access with the older `:workspace_roots`/`none` shape that made shell commands fail before startup with `bwrap: execvp .../vendor/.../codex: No such file or directory` on Codex 0.136. `goat-flow install . --agent codex` migrates preserved `.codex/config.toml` files in place and keeps custom deny entries as `deny`.
- **Review artifacts moved out of scratchpad** - `/goat-review` now writes refutation ledgers and cross-model refuter JSON under `.goat-flow/logs/review/`, with setup, manifest, and gitignore support for the new local-only log bucket. `.goat-flow/scratchpad/` remains generic WIP.
- **Quality-report follow-ups** - Shell validation now covers `scripts/installers/*.sh` in hot-path commands and preflight, learning-loop `(search: ...)` validation accepts both backtick and double-quoted needles, and stale `SBAO` / full-depth critique wording was aligned with current `goat-critique` and `goat-plan` behavior.
- **Release command safety** - Removed `critique`, `fix`, and `eval` command aliases now return explicit migration guidance, and `npm publish` runs the existing `publish:check` gate through `prepublishOnly`.
- **PR review follow-ups** - Deny-hook fallback JSON parsing now preserves unsafe escape status, gruff changed-range fallback includes staged hunks, ADR-028 `gh comment` body-file coverage is restored, and audit rejects configured deny launchers that point at the wrong registered script.

## v1.9.0 - 2026-06-01

Worktree-safe hook launchers - Claude and Antigravity guardrails now run correctly inside `git worktree add` checkouts.

- **Single `deny-dangerous` guardrail hook** - The three split PreToolUse guardrails are consolidated back into one user-facing `deny-dangerous.sh` per agent. The CLI/dashboard hook registry now exposes exactly one required "Deny dangerous hook" instead of separate destructive-shell, secret-path, and repository-write entries, while keeping the same block/allow coverage for destructive shell commands, direct secret-path access, `git commit` / `git push`, destructive git flags, and GitHub CLI writes.
- **Shared hook policy store** - Shared guard logic now lives once per project in the committed `.goat-flow/hooks/deny-dangerous/` store (`patterns-shell.sh`, `patterns-paths.sh`, `patterns-writes.sh`, and `deny-dangerous-self-test.sh`). Fresh installs copy the dispatcher plus the store, chmod the scripts, and add `!hooks/` plus `!hooks/**` to `.goat-flow/.gitignore` so fresh clones keep the policy modules tracked.
- **Hook upgrade cleanup** - `goat-flow install` now prunes old per-agent `guard-common.sh`, `guard-destructive-shell.sh`, `guard-secret-paths.sh`, `guard-repository-writes.sh`, `guardrails-self-test.sh`, and legacy `deny-dangerous.self-test.sh` files from canonical agent hook directories. Existing hook config files are migrated in place: stale `guard-*` / old deny registrations are removed, the canonical `deny-dangerous.sh` registration is added, and `.goat-flow/config.yaml` aliases old guard hook toggles to `deny-dangerous`.
- **Fail-closed hook startup and verification** - Missing or unreadable `.goat-flow/hooks/deny-dangerous/` now denies with an agent-shaped failure instead of falling through to exit 127. Audit and preflight check the dispatcher, the shared store, and registered guard-script paths for Claude, Codex, Antigravity, and Copilot.
- **Release-review guardrail gaps** - The 1.9.0 review caught two pre-tag blockers: `runConfiguredHookCommandSmoke` still runs `bash <extracted-script-path>` instead of the configured launcher string, so wrapper resolver, shell syntax, or executable-bit failures can pass audit; and `hooks enable` / `hooks sync` copies `.goat-flow/hooks/deny-dangerous/` without appending the installer's `!hooks/` `.goat-flow/.gitignore` exceptions, leaving required policy modules local-only in projects with old templates.
- **Guardrails work inside git worktrees** - The shipped Claude/Antigravity launcher resolved `$root` with `git rev-parse --show-toplevel`, which inside a worktree returns the worktree's working directory (e.g. `<project>/.claude/worktrees/<branch>/`) instead of the main repo. With `.claude/` (or `.agents/`) gitignored in most projects, `git worktree add` checked out no hook scripts and every Bash failed before any guard could run, with errors like `bash: <worktree>/.claude/hooks/<guard>.sh: No such file or directory`. Launchers in `workflow/hooks/agent-config/claude.json`, `workflow/hooks/agent-config/antigravity-hooks.json`, the dashboard hook writer in `src/cli/server/agent-hook-writer.ts`, and the installer template in `workflow/install-goat-flow.sh` now resolve via `git rev-parse --git-common-dir` (whose parent is the main repo root in both main and worktree checkouts) and fall back to `--show-toplevel` only when `--git-common-dir` returns a relative `.git` from the main checkout's working directory. Existing projects need to re-run `goat-flow setup` or `goat-flow hooks sync` to pick up the new launcher; their old `$(git rev-parse --show-toplevel)/...` launchers will keep failing inside worktrees until updated.
- **Audit still recognises the registered script** - `normalizeHookPath` in `src/cli/facts/agent/hooks.ts` now strips both `$(...)/<path>.sh` (legacy) and `$root/<path>.sh` / `${root}/<path>.sh` (new) prefixes, so `goat-flow audit` and the dashboard report the canonical `.claude/hooks/<script>.sh` value across both launcher generations.
- **Documented as a learning-loop footgun** - New entry in `.goat-flow/learning-loop/footguns/hooks.md` records the worktree symptom, the `--show-toplevel`-vs-`--git-common-dir` root cause, and the invariant any future launcher edit must satisfy. `workflow/hooks/README.md` is rewritten to describe the new resolution flow.
- **One commit-conventions file, IDE-readable** - commit guidance now lives only at `docs/coding-standards/git-commit.md`; the removed `.github/git-commit-instructions.md` was never auto-read by IDEs (VS Code and JetBrains read `.github/copilot-instructions.md`), so its rules went unseen. The auto-read instruction files now carry a `## Commit Messages` summary pointing to the canonical doc and add a branch-prefix rule (a `feat/<digits>` branch → `#<digits>` subject prefix). The `commit-guidance` harness check and the Copilot `agent-instruction` bridge now require the docs location plus the instruction-file reference, and `src/cli/prompt/commit-guidance.ts` seeds the doc on install. See ADR-051.
- **gruff hook honours `paths.ignore`** - The `gruff-code-quality` PostToolUse hook now reads the analyzer's own `ignoredPaths` / `paths.skipped` output: when an agent edits a file ignored by the project's `.gruff-*.yaml` config, the hook prints a single `skipped <path> - out of scope` line and surfaces no findings, instead of pushing the agent to "fix" a file the project excludes. The verdict comes from gruff itself - the hook never re-derives ignore rules, so there is a single source of truth - and the change lands in both the active `.goat-flow/hooks/gruff-code-quality.sh` and the installed template `workflow/hooks/gruff-code-quality.sh` (kept byte-identical). All five analyzers (`gruff-go`, `gruff-rs`, `gruff-ts`, `gruff-php`, `gruff-py`) now apply `paths.ignore` to explicitly-passed file paths and diff/changed-range modes (verified against the `gruff-workspace` checkouts on 2026-05-30; the earlier `gruff-ts` explicit-arg bypass is fixed), so this hook is active, not a no-op. A new `.goat-flow/learning-loop/lessons/gruff-cleanup.md` entry records the historical explicit-arg bypass.
- **gruff hook explains config-schema rejections** - When the project's `.gruff-*.yaml` is missing the `schemaVersion:` line that `gruff-rs`, `gruff-ts`, and `gruff-php` now require, `analyse` exits non-zero with an empty findings payload. The hook previously discarded gruff's error and printed a misleading `produced non-JSON output` note to stderr, so the agent never learned the cause. The `gruff-code-quality` hook now detects the schema rejection and relays gruff's own message - including its `<binary> init --force` remediation - to stdout, while never editing the project's gruff config itself. Applied identically across all five shipped hook copies (`.claude`, `workflow`, `.github`, `.codex`, `.agents`); covered by a new smoke-test case.
- **gruff-ts cleanup follow-up** - Low-risk modernisation, naming, comment, assertion-constant, and test-readability findings were fixed across CLI, dashboard, scripts, and tests while leaving disputed rule families as explicit accepted debt instead of weakening gruff configuration. The full `gruff-ts analyse --fail-on none` snapshot now reports 428 findings, down from the 717-finding baseline for this pass, with `error=0`.
- **gruff-ts size cleanup** - The remaining `size` findings were fixed by splitting oversized CLI, audit, quality, server-route, dashboard, and test modules into focused files instead of raising analyzer thresholds. Dashboard classic-script assets now load through smaller fragments, terminal-launch tests moved into a subfolder suite, and long audit/quality/skill test filenames were shortened with grouped unit-test folders.
- **CI uses the split test contract** - GitHub Actions now runs `npm run test:full` instead of duplicating a raw `node --test` glob, so split audit-drift and dashboard integration suites use the same fast/serial-slow invocation as local verification. This keeps standalone test modules importing their helper scope and prevents stateful dashboard tests from racing each other.
- **Learning-loop index prototype** - 1.9.0 now includes a hand-built `.goat-flow/learning-loop/footguns/INDEX.md` prototype covering 69 active footguns with grep-friendly `(search: "...")` anchors. The spike measured 311 active/indexed learning-loop entries overall, rejected always-loaded index content as too large, chose per-bucket indexes plus mandatory Step 0 read, and moved the generator/freshness/emission work to `tasks/1.10.0/learning-loop/`.

## v1.8.0 - 2026-05-28

Antigravity replaces Gemini CLI as the third supported runner; the dashboard gains hook management with a guardrail split; report-only skills require a four-class proof tag on every finding; three new on-demand playbooks ship (observability, code comments, gruff code quality); and a wide learning-loop pass adds seven footguns, ten lessons, eight patterns, and two new ADRs.

- **Antigravity replaces Gemini CLI** - new third supported runner backed by `agy 1.0.1` (OAuth persistence verified on a fresh shell), sharing `AGENTS.md` and `.agents/skills/` with Codex; `--agent gemini` removed; dashboard composer-ready detection backed by a captured PTY fixture. See ADR-020.
- **Dashboard hook management + guardrail split** - new `/hooks` dashboard page and `goat-flow hooks <list|enable|disable|sync>` CLI manage shipped hooks across Claude, Codex, Antigravity, and Copilot via `.goat-flow/config.yaml`. The monolithic `deny-dangerous*` files are replaced by three togglable guardrails (`guard-destructive-shell.sh`, `guard-secret-paths.sh`, `guard-repository-writes.sh`) with one central `guardrails-self-test.sh`, plus an opt-in `gruff-code-quality.sh` PostToolUse hook that only surfaces findings on changed lines.
- **Proof class required on every finding** - `goat-critique`, `goat-qa`, and `goat-security` now tag every sub-agent finding, validated finding, and recommended change with one of `RUNTIME | CONTRACT-GREP | STATIC | NOT-REPRODUCED` alongside the existing OBSERVED/INFERRED/UNVERIFIED evidence quality; new contract tests pin the requirement.
- **Codex install migrates filesystem permissions** - `goat-flow install . --agent codex` rewrites the legacy `:project_roots` anchor to `:workspace_roots` and converts invalid glob `none` entries into the canonical shape Codex 0.131 accepts, with a post-install validator that aborts on any remaining unsupported form.
- **Dashboard awaiting-input badge: asymmetric trust** - after five rounds of output-driven heuristics failed, the badge is now SET from runner output but CLEARED only by input-side signals (keystrokes, programmatic sends, Ctrl+V paste, session lifecycle). New PTY fixtures cover Claude, Codex, Antigravity, and Copilot startup/running states.
- **Three new on-demand playbooks** - `.goat-flow/skill-docs/playbooks/observability.md` (logs / metrics / span events / trace context), `code-comments.md` (when and why to write a comment, portable across TS/Python/Go/Rust/shell), and `gruff-code-quality.md` (triage and verification for the gruff-* analyzer family).
- **GitHub CLI read-only by default (ADR-028)** - the deny hook now blocks `gh` write paths (issue/PR comments, releases, workflow runs, repo edits, gists, secrets, keys, `gh api` writes) while keeping `gh issue view`, `gh pr view/diff/checks`, `gh search`, `gh repo view`, and read-only `gh api` available.
- **Gruff-ts cleanup pass across ~80 files** - the new playbook applied to goat-flow's own TypeScript surface: JSDoc added to exported interfaces and functions, short identifiers renamed to domain terms across `src/cli/audit/`, `src/cli/server/`, `src/cli/quality/`, `src/cli/manifest/`, `src/cli/stats/`, `src/cli/prompt/`, `src/cli/detect/`, `src/cli/evidence/`, `src/cli/facts/`, and `src/dashboard/`. No runtime behaviour changes.
- **goat-review automated-reviewer overlap (PR mode)** - `/goat-review` in PR mode now ingests existing findings from common GitHub review bots and tags each Pass 2 finding `[overlap:<reviewer>]` or `[new]` via a same-file + Jaccard-token heuristic, with a new Review Integrity line summarising overlap and net-new counts.
- **ADR-029 two-ceiling runaway protection** - any orchestrated long-lived resource (PTY session, batch worker, scheduled remote agent) must ship with both a resource-layer ceiling and a consumer-loop ceiling, with the consumer ceiling firing strictly first so it can wind down through normal control flow before the resource is reaped.
- **Learning-loop expansion** - seven new footguns (`agent-output-trust.md`, `caching.md`, `cleanup-layering.md`, `config.md`, `internal-run-isolation.md`, `sentinels.md`, plus a `cli.md` extension), ten lessons (including new `external-pr-learnings.md` and a local-incident "never disable gruff-ts rules" rule), and eight patterns spanning a new `dependencies.md` plus appends to `architecture.md`, `refactoring.md`, and `verification.md`.

## v1.7.1 - 2026-05-21

Upgrade cleanup patch for stale skill reference files.

- **Stale reference pruning** - `goat-flow install` now removes manifest-unlisted Markdown files from installed per-skill `references/` directories before copying current templates, preventing merged or renamed reference packs from leaving old guidance behind.
- **Audit detection** - Agent setup audit now fails `agent-skills` when installed goat skill references are not listed in `workflow/manifest.json`, with remediation pointing back to `goat-flow install . --agent <id>`.
- **Setup guidance and regression coverage** - Setup and final-verification docs now require reference-pack pruning checks, with installer and audit tests covering the stale `goat-security` v1.6.0-to-v1.7.0 reference merge case.

## v1.7.0 - 2026-05-20

Machine-readable audit output, manifest-driven agent setup, a Plans dashboard view, and wider deny-hook coverage.

- **Clearer audits** - `audit --format sarif` adds CI-friendly output, and audit reports now say what is proven, limited, or agent-specific.
- **Agent settings from the manifest** - Agent setup now comes from `workflow/manifest.json`; aggregate audit covers Claude, Codex, Gemini, and Copilot by default.
- **Dashboard Plans** - New Plans view reads `.goat-flow/plans/`, previews milestones, tracks progress, and sets the active plan.
- **Workspace terminal handling** - Terminal sessions track waiting/running/detached states, keep the selected project separate from the goat-flow workspace, harden Codex startup, accept image drops, and detect input prompts from Claude and terminal titles.
- **Dashboard input and rendering hardening** - Tightened path checks, command execution, Markdown rendering, uploads, assets, project identity, navigation, and Quality page loading.
- **Shorter prompt context** - Quality and setup prompts now get selected lessons, footguns, patterns, and decisions instead of whole files, with stale items filtered out.
- **Stronger guardrails** - Deny hooks block GitHub writes through `gh`, tighten `.env.example` and heredoc checks, and expand self-tests across agent mirrors.
- **Skill and release cleanup** - `goat-critique`, `goat-qa`, and `goat-review` now state what evidence they require; package, config, manifest, docs, templates, and fixtures move to 1.7.0.

## v1.6.4 - 2026-05-12

Dashboard cold-load and Skills evaluator release.

- **Faster setup detection** - `/api/setup/detect` now checks common project files first, so large repos do not stall before the first dashboard render.
- **More reliable terminal assets** - xterm assets load from a local cache, preload earlier, and clean up failed loads before retrying.
- **Faster terminal launch** - Terminal startup now loads xterm and creates the backend session at the same time, then cleans up failed starts safely.
- **Faster Quality page load** - The Quality page can use cached audit data on first paint instead of forcing a fresh audit every time.
- **Clearer Skills evaluator** - The Skills page now puts draft-skill and Markdown-bundle evaluation front and center, while keeping installed-skill audits available.
- **Safer browser-use installer** - `scripts/install-browser-tools.sh` now writes visible wrappers, checks they work through the real CLI path, handles root containers, and cleans up browser-use daemons.
- **Regression coverage** - Tests now cover setup detection, faster Quality loading, terminal startup, xterm retry cleanup, asset routes, and Skills page behavior.

## v1.6.3 - 2026-05-12

Dashboard terminal UX release for setup launches and cold-start visibility.

- **Claude setup paste-submit reliability** - Claude Code v2.1.139 can drop an Enter sent in the same redraw burst as its `[Pasted text #N +M lines]` composer marker. Claude now follows the same short commit-delay path as Gemini: paste the multiline prompt, wait for the pasted-text marker, pause briefly, then submit. This prevents Setup prompts from sitting in Claude's collapsed paste composer until the user manually presses Enter.
- **Workspace terminal loading overlay** - New terminal sessions now carry per-session loading state (`connecting`, `loading`, `ready`, `error`) and render an in-viewport overlay above the xterm pane until the first PTY output arrives. The overlay shows runner-specific startup text, a braille spinner, a 3s cold-start hint, and a 10s Retry action.
- **Terminal retry recovery** - Sessions that fail or stall before first output can be retried from the overlay. Retry cleans up the old backend session, preserves the original runner, prompt, cwd, target path, and prompt label, then relaunches a fresh terminal session.
- **Session-safe loading state** - Loading state is stored on each local session, so switching between terminal sessions mid-start preserves each session's own overlay phase instead of leaking global state across tabs.
- **Regression coverage and smoke proof** - Added focused unit coverage for loading escalation timers, fast first output, per-session switching, retry preservation, and overlay rendering. Dashboard integration tests and a rebuilt-dashboard browser smoke confirmed terminal sessions reach first PTY output without a stale overlay.

## v1.6.2 - 2026-05-12

Dashboard terminal reliability release for setup-page runner launches.

- **Gemini setup launch reliability** - Setup page launches with runner `gemini` now wait for Gemini CLI's real composer marker (`Type your message or @path/to/file`) instead of letting generic fallback timers consume the queued setup prompt during the auth/status splash. Multiline Gemini prompts now follow the same paste-then-submit contract as Claude, including detection of Gemini's `[Pasted Text: ...]` marker and a short delayed Enter submit after the TUI commits the collapsed paste.
- **Terminal paste-submit hardening** - Browser-side terminal sends now retry delayed Enter submits when the WebSocket is briefly unavailable, keep queued pastes behind a pending submit, normalize CRLF line endings, and strip embedded bracketed-paste markers from prompt bodies before wrapping them. This prevents setup/quality prompts from landing as inert pasted text or being truncated by accidental paste terminators.
- **Self-hosted xterm assets** - The dashboard no longer fetches xterm.js and the fit addon from jsDelivr on first terminal open. `@xterm/xterm` and `@xterm/addon-fit` are bundled through `scripts/build-dashboard-assets.mjs` and served from local `/assets/xterm.css`, `/assets/xterm.js`, and `/assets/addon-fit.js` routes, avoiding CDN latency/failure for a local dashboard.
- **Setup-page terminal prewarm** - Opening either Workspace or Setup now warms xterm assets when terminal support is available, reducing visible delay before `Run Setup in Terminal` can render the terminal pane.
- **Regression coverage and browser proof** - Added focused terminal-launch tests for Gemini auth readiness, Gemini pasted-text submission, WebSocket retry, paste-body normalization, setup/workspace xterm warming, and local xterm asset routes. Browser verification covered Gemini setup launch through auth to `Thinking...` after receiving `goat-flow audit . --harness --agent gemini`.

## v1.6.1 - 2026-05-11

Windows compatibility consolidation, dashboard Skills polish, runner launch reliability, skill evaluator shape detection and report export, skill-quality config toggles, goat-security reference consolidation, and pre-ship correctness fixes.

- **Skills sidebar scope** - Dashboard Skills filters to real installed skills; stale selections clear when filtered out; sidebar, counts, and copy updated.
- **Runner launch reliability** - Promptless session creation with browser-side send on readiness or short after-output cap (replaces 6s blanket fallback); pasted-text echo gate ends `[Pasted text #N]` stalls; new `terminalWaitingForRunner` indicator replaces the silent launch button.
- **Windows compatibility** - Fixes `npx install` on native Windows where PowerShell collapsed backslash paths (`C:\Users\…\install.sh` → `CUsers…install.sh`) or hung on WSL `bash.exe`. New `install-invocation.ts` normalises paths, picks Git Bash / MSYS2 ahead of WSL bash, and centralises runner-shim preference + PATH probing (314-line test suite). `toShellProjectPath` also preserves UNC roots so quality prompts no longer misroute `QUALITY_DIR=…` to a local absolute.
- **Skill evaluator shape detection** - New `detectedShape` / `shapeConfidence` / `shapeMismatch` flag "packaged as skill, reads like playbook" cases; fallback-only subtype matches drop confidence; browser/MCP commands count as tool dependencies; uploads score on explicit gates rather than preamble inheritance.
- **Skill evaluator clipboard report** - New "Copy report" emits a markdown summary; `copyTextToClipboard` prefers `navigator.clipboard.writeText` with `execCommand("copy")` boolean fallback, so blocked writes surface a real "Copy failed" toast.
- **Skill-quality config + scope toggles** - Workflow-completeness reads human-stop vocabulary from `quality-config`; `scanDisk` gates disk-side reference resolution; `prefetch` suppresses stale dashboard prompts on artifact switch.
- **goat-security reference consolidation** - `auth-authz.md`, `dependency-and-supply-chain.md`, and `secrets-and-data-exposure.md` merged into `identity-and-data.md` and an expanded `supply-chain-and-cicd.md` across all four skill mirrors.
- **Pre-ship correctness fixes** - Setup template Router Table splits skill-reference (meta) and skill-playbooks (tools); `docs/skills.md`, `.goat-flow/code-map.md`, and `workflow/setup/06-final-verification.md` aligned on canonical paths; launch-prompt fallback JSDoc documents the ungated cap as intentional.
- **UI polish, gitignore, regression coverage** - Consistent max-widths and disabled-state styling across dashboard views with an SVG dropzone icon; `.gitignore` template exposes `.goat-flow/skill-docs/playbooks/`; new unit coverage for Skills filtering, after-output cap, paste fallback, copy-feedback timer, `install-invocation`, and `scanDisk`.

## v1.6.0 - 2026-05-10

Skill authoring, quality assessment, and playbook/reference cleanup.

- **Skills workbench** - The dashboard Skills page audits installed artifacts, evaluates drafts, and launches qualitative runner assessments.
- **Draft evaluation** - `/api/quality/evaluate` is now canonical, with the old analyse route kept as a one-release deprecated alias.
- **Multi-file bundles** - Draft evaluation accepts Markdown bundles, composes sibling files, and reports every source in `composedFrom`.
- **Skill authoring CLI** - `goat-flow skill new` scaffolds from descriptions, drafts, or interactive prompts without silently choosing the wrong artifact type.
- **Configurable rubric** - Skill-quality scoring now supports project config for subtype profiles, gates, walk roots, composition, and fixtures.
- **Candidacy checks** - `goat-flow quality candidacy` recommends whether a request belongs as a skill, playbook, instruction rule, learning-loop entry, CLI command, or no artifact.
- **Semantic assessments** - Runner prompts now require anti-bias guidance, scored semantic dimensions, scope checks, final gate decisions, and a fenced JSON verdict.
- **Reference/playbook split** - Shared meta references stay in `.goat-flow/skill-docs/`; standalone tool and authoring playbooks live in `.goat-flow/skill-docs/playbooks/`.
- **Prime patterns** - Browser-use recovery, active-testing authorization, proof tables, trigger-only descriptions, API skill guardrails, and frontend guidance were folded into existing surfaces.
- **Release cleanup** - Version surfaces, docs, fixtures, stale path guidance, snapshot facts, and scratchpad link handling now agree for the 1.6.0 release.

## v1.5.1 - 2026-05-08

Installer config registration fix and release propagation.

- **Existing config agent registration** - `workflow/install-goat-flow.sh` now preserves an existing `.goat-flow/config.yaml` while registering the requested agent in `agents:`. Second-agent installs no longer leave aggregate dashboard audits scoped to the first installed agent, and the updater handles missing, null, inline, and block-list agent configs without duplicating entries. (`workflow/install-goat-flow.sh`, `test/integration/setup-install.test.ts`)
- **Brand-new project setup smoothing** - Full setup, upgrade, and migration prompts now name both required audit gates (`audit --agent` and `audit --agent --harness`), `stats --check` treats fresh empty footgun/lesson directories as warnings instead of forcing invented entries, setup docs include copyable skill-reference snippets plus earlier workspace-boundary and commit-guidance requirements, and terminal launch prompts are chunked through PTY input while staying out of runner argv/env. (`src/cli/prompt/compose-setup.ts`, `src/cli/stats/stats.ts`, `workflow/setup/`, `src/cli/server/terminal.ts`, `test/unit/audit-command/main.test.ts`, `test/integration/stats-command.test.ts`, `test/unit/terminal-spawn.test.ts`)
- **Codex hooks flag migration** - Codex installs now non-destructively migrate existing `.codex/config.toml` files from deprecated `codex_hooks` to `hooks` without overwriting unrelated user settings, and `audit --agent codex` fails `agent-settings` when deprecated or disabled hook feature flags would prevent Codex hooks from running. (`workflow/install-goat-flow.sh`, `src/cli/facts/agent/settings.ts`, `src/cli/audit/check-agent-setup.ts`, `test/integration/setup-install.test.ts`, `test/unit/audit-command/main.test.ts`)
- **Release propagation** - Package/config/manifest, instruction files, skill templates and installed mirrors, shared references, security reference packs, hook templates and installed hooks, fixtures, docs sample output, and manifest snapshot catalog bumped to 1.5.1. Manifest snapshot `v1.5.1.json` frozen.

## v1.5.0 - 2026-05-06

Local dashboard control-plane hardening and honest harness/install signals.

- **Dashboard API authorization** - Dashboard HTML now receives a per-process token, `/api/*` routes require it, side-effectful browser requests are Origin-checked, and terminal WebSocket attaches reject missing tokens. The visible URL is cleaned after boot so the token does not linger in the address bar or persisted dashboard state. (`src/cli/server/dashboard.ts`, `src/cli/server/dashboard-routes.ts`, `test/integration/dashboard-server.test.ts`)
- **Terminal runner hygiene** - Unknown runners now return a 400 instead of falling back to another CLI, dashboard startup uses passive runner detection by default, and one-shot prompt environment variables are cleared before the persistent shell is handed to the user. (`src/cli/server/terminal.ts`, `src/dashboard/dashboard-terminal.ts`, `test/smoke/dashboard-endpoints.test.ts`)
- **Harness signal honesty** - Audit results now expose `displayStatus`, `impact`, `evidenceKind`, `assurance`, and framework-vs-target evidence paths. Metric-only degradation stays visible as score-only evidence, no-post-turn-hook Verification lowers the concern score instead of rendering as full readiness, and script-only deny coverage is labelled with limited assurance where settings/file-read deny is unavailable. (`src/cli/audit/audit.ts`, `src/cli/audit/types.ts`, `src/cli/audit/harness/`, `src/dashboard/views/home.html`)
- **Learning-loop and doc-path diagnostics** - `audit --harness` now reflects invalid/stale learning-loop evidence, feedback-loop copy names entries across files, and `doc-paths-resolve` reports exact unresolved literals while ignoring npm scopes, home paths, and known external glossary tokens. (`src/cli/audit/harness/check-feedback-loop.ts`, `src/cli/audit/harness/check-context.ts`, `src/cli/audit/harness/helpers.ts`)
- **Managed-agent coverage** - Configured-but-missing agents are represented in aggregate audit even when their instruction file is absent, explicit `--agent` selection wins over config filtering, and dependent skills/settings/deny checks no longer pass vacuously when the selected agent's primary instruction file is missing. (`src/cli/facts/orchestrator.ts`, `src/cli/audit/check-agent-setup.ts`, `src/cli/server/dashboard-routes.ts`)
- **Install upgrade controls** - `goat-flow install` and the deterministic installer now support `--update-config-version` for version-only config updates and `--clean-deprecated` for stale skill directory cleanup. Upgrade/setup guidance points v0.9/outdated projects at those targeted flags, audit remediation names the config-version command, and preserved settings now warn when a freshly copied deny hook still needs registration. (`src/cli/cli.ts`, `workflow/install-goat-flow.sh`, `src/cli/audit/check-agent-setup.ts`, `src/cli/prompt/compose-setup.ts`)
- **goat-plan file-write cleanup** - The dashboard "Break Into Milestones" preset now permits task-file creation, ADR-014 no longer cites gitignored task workspace files as durable future-work evidence, and the verification lessons capture the rule against using gitignored workspace files in durable learning-loop or decision artifacts. (`src/dashboard/preset-prompts.json`, `.goat-flow/learning-loop/decisions/ADR-014-optional-project-calibration-config.md`, `.goat-flow/learning-loop/lessons/verification.md`)
- **Quality and setup prompt fixes** - Quality prompts no longer claim lean config requires `line-limits`; quality history IDs for null-line findings now include a summary-text slug for stable disambiguation (existing history entries use the old format, so the first quality diff after upgrade may show phantom new/resolved findings - re-run once to reset the baseline); setup footgun status vocabulary now matches the linter-enforced `active | resolved` contract. (`src/cli/prompt/compose-quality.ts`, `src/cli/quality/ids.ts`, `workflow/setup/reference/footguns-readme.md`)
- **Package README contract** - Packed docs/assets are included and `npm pack --dry-run --json` link validation now runs in preflight/`publish:check` so README links in the npm package point at shipped files or stable external URLs. (`package.json`, `scripts/check-package-readme-links.mjs`, `scripts/preflight-checks.sh`, `test/unit/package-readme-links.test.ts`)
- **Release propagation** - Package/config/manifest, instruction files, skill templates and installed mirrors, shared references, security reference packs, hook templates and installed hooks, fixtures, docs sample output, and manifest snapshot catalog bumped to 1.5.0. Manifest snapshot `v1.5.0.json` frozen.

## v1.4.3 - 2026-05-04

Dashboard install-readiness scoring, setup prompt truthfulness, and `/api/setup` latency fixes.

- **Install readiness donut** - Home now labels the install donut as `READINESS` and calculates it from both the install checklist and harness average. The breakdown text shows the two inputs (`Install X% / Harness Y%`) so a partial install can no longer render as an unexplained 100% harness average. (`src/dashboard/views/home.html`, `src/dashboard/styles.css`)
- **Install checklist detail** - Failed install checklist rows now show the underlying audit failure message. Stale skills, config-version drift, and settings/config failures are visible directly under rows like "Skills installed and current" and "Verification gates configured" instead of hiding behind a red icon. (`src/dashboard/views/home.html`)
- **Setup target scoring** - Setup target cards now score setup scope, selected-agent install scope, and harness scope together instead of showing harness-only percentages. This keeps Setup card grades aligned with the project install state. (`src/dashboard/app.ts`, `src/dashboard/views/setup.html`)
- **Full-scope dashboard setup prompts** - The `/api/setup` route now generates prompts from the full audit scope instead of the harness-card prompt scope, so setup and agent install failures no longer produce "All audit checks pass" on the Setup page. (`src/cli/server/dashboard-routes.ts`, `src/cli/prompt/compose-setup.ts`)
- **Outdated install issue detail** - Upgrade and migration setup prompts now include a `Detected install issues` section before the install steps, listing concrete config-version, skill-version, and other install failures when audit data is available. (`src/cli/prompt/compose-setup.ts`)
- **Setup endpoint latency** - `/api/setup` now uses dashboard-summary facts, skips stack detection, and runs static deny-hook evidence instead of shelling out to `deny-dangerous.sh --self-test`. Local rebuilt-dashboard smoke measured setup prompt calls at about 0.06s for both healthy and stale synthetic targets. (`src/cli/server/dashboard-routes.ts`, `src/cli/audit/check-agent-setup.ts`)
- **Static deny evidence mode** - Audit gained a `denyMechanismEvidenceLevel: "static"` mode for dashboard routes. It still checks deny hook presence, syntax, patterns, and template version, while leaving runtime self-tests to explicit full validation paths. (`src/cli/audit/audit.ts`, `src/cli/audit/types.ts`, `src/cli/audit/check-agent-setup.ts`)
- **Regression coverage** - Added tests for Home readiness scoring, Setup target card scoring, full-scope setup prompt behavior, outdated prompt issue details, and `/api/setup` self-test avoidance. (`test/integration/dashboard-server.test.ts`, `test/unit/audit-command/main.test.ts`)
- **Verification lesson** - Recorded the lesson that behavior-scope changes need matching assertion updates before the first focused run, after an initial stale test assertion caught the old harness-only expectation. (`.goat-flow/learning-loop/lessons/verification.md`)
- **Release propagation** - Package/config/manifest, skill mirrors, shared references, hooks, fixtures, docs sample output, instruction files, and manifest snapshot catalog bumped to 1.4.3. Manifest snapshot `v1.4.3.json` frozen.
- **Verification run** - Rechecked with focused setup endpoint tests, compose setup unit tests, preset prompt tests, `npm run typecheck`, full `bash scripts/preflight-checks.sh`, browser-use Home/Setup smoke, and curl timing smoke.

## v1.4.2 - 2026-05-04

Dashboard agent-targeting fix, audit scope consistency for setup prompts, harness-card prompt scope, and a harness fix prompt rework.

- **Dashboard agent targeting** - Home "Fix First" card, harness fix prompts, and action commands now resolve the target agent from audit data (`failingHarnessAgent()`) instead of always using `activeRunner`. Prevents misleading `--agent claude` commands when a different agent (e.g. codex at 93%) has the actual failing harness check. Quality pill label now shows which agent the score belongs to. (`src/dashboard/views/home.html`)
- **Audit scope consistency** - The `/api/setup` route now runs audit with `harness: true` and requests `harness-card` prompt scope, matching the harness-scored grades shown on Setup target cards. Previously the route used `harness: false` while the display used harness scores, producing contradictory pass/fail signals on the same page. (`src/cli/server/dashboard-routes.ts`)
- **Harness-card prompt scope** - New `SetupPromptScope` type (`"full" | "harness-card"`) in `compose-setup.ts`. Harness-card scope isolates status and failed-check collection to `scopes.harness` only (excluding metrics and acknowledged checks), with a dedicated pass renderer (`renderHarnessCardPass`) and scope-aware re-run commands that include `--harness`. Full scope now collects failures from all three audit scopes (setup + agent + harness) instead of omitting harness.
- **Harness fix prompt rework** - `harnessFixPrompt()` in the Home view now targets `failingHarnessAgent()`, includes agent-scope and harness-scope check failures alongside concern findings, filters out metrics and acknowledged checks, and provides a safe empty-scores fallback that asks the agent to re-run audit before proposing fixes.
- **Setup cache invalidation** - Fresh audit loads now clear cached `setupOutputs` and reset the project-path tracker, triggering prompt regeneration when the Setup view is active. Prevents stale prompts from persisting after a re-audit. (`src/dashboard/app.ts`)
- **Footgun: runner-vs-target agent confusion** - New entry in `.goat-flow/learning-loop/footguns/dashboard.md` documenting the `activeRunner` vs failing-agent conflation and the audit-scope mismatch, with real evidence from 2026-05-03 (a real downstream project) and three prevention rules.
- **goat-plan skill wording** - Clarified that `/goat-critique` is invoked as the delegated alternatives pass before writing milestone files. Updated across all 4 agent skill copies.
- **Test coverage** - 2 new `/api/setup` integration tests for harness-card pass-through and failure remediation, with a ~100-line `makeDashboardSetupPromptProject()` factory. 2 new `composeSetup` unit tests for scope-aware routing. 1 new `dashboardGenerateSetupPrompt` unit test verifying cache invalidation on project-path change. `makeAuditReport()` helper extended with `harnessChecks` parameter.
- **Release propagation** - Package/config/manifest, skill mirrors, shared references, security reference packs, fixtures, hooks, and instruction files bumped to 1.4.2. Manifest snapshot `v1.4.2.json` frozen.

## v1.4.1 - 2026-05-03

Instruction file quality guards, execution loop skill integration, deny-dangerous search command blocking, harness audit expansion, and shared tool-playbook discoverability.

- **Instruction file quality guards** - `preflight-checks.sh` gained four guards: line count against the configured target, router table parity across instruction files and setup templates, encyclopedia/downstream detection (flagging verbatim setup-template content in live instruction files), and Quality Bar template presence.
- **Deterministic parity guard** - New `scripts/check-instruction-parity.mjs` validates canonical section order and required phrases across all four instruction files and their setup templates, catching structural drift between what setup generates and what the live files contain.
- **Execution loop skill integration** - goat-* skills now declare mode/depth at Step 0, replacing READ. SCOPE gates on write phases (e.g. `/goat-plan` Phase 2, `/goat-debug` D3) require explicit approval before file writes. Added to all four instruction files and setup agent templates.
- **Deny-dangerous search command blocking** - New `strip_shell_quotes_for_path_scan()` catches secret paths split or quoted with shell tricks (`cat '.'env`). Search command operand analysis blocks attempts to read secrets via search tool arguments or pattern files (`grep foo .env`, `grep -f .env`). Self-test suite expanded with search and quoting scenarios across all 6 hook copies.
- **Harness audit expansion** - Verification concern now scans for recent (≤14-day) validation artifacts in `.goat-flow/logs/`. Recovery concern tracks unchecked milestone items, next-action clarity, testing-gate status, and archive state. Constraints concern gathers its facts through a single explicit pass, and audit test coverage grows to match.
- **Skill-reference discoverability** - Generated and maintained instruction files now append the READ rule that agents must check `.goat-flow/skill-docs/` before declaring a tool or capability unavailable, and their Router Tables point at the tool playbooks directory.
- **Skill Reference Index** - Installs `.goat-flow/skill-docs/README.md` from `workflow/skills/reference/README.md`, with a ToolSearch/harness-only anti-pattern callout, available-reference table, authoring guidance for new references, and browser-use incident provenance.
- **Audit enforcement** - Added the default setup check [`instruction-file-skill-docs-pointer`](docs/audit-checks.md#setup-scope-14). When `.goat-flow/skill-docs/` exists, audit fails if the README index is missing or any present instruction file lacks a literal `.goat-flow/skill-docs/` pointer; projects without the directory get a skipped check.
- **Instruction file budget** - Line target raised from 120 to 125 across `config.yaml`, `compose-quality.ts`, and the Copilot template to accommodate skill-reference and execution-loop additions.
- **Release propagation** - Package/config/manifest, skill mirrors, shared references, security reference packs, fixtures, hooks, and instruction files bumped to 1.4.1. Manifest snapshot `v1.4.1.json` frozen.

## v1.4.0 - 2026-05-02

Cross-rater skill quality audit, skill hardening, deny-dangerous security fixes, structural reorg, dispatcher rewrite, and v1.3.3 features rolled in.

- **Cross-rater skill quality audit** - Three independent raters (Claude, Codex, Gemini) scored all 6 skills on a 10-axis rubric. Average improved from 76/100 to 87/100. All 6 skills now have Excuse/Reality tables grounded in real incidents.
- **Skill hardening** - goat-review gained Proof Capsule (4-class classification), Refutation Ledger, Blast Radius Rule, Ship Verdict, Step 0.5 Intent Reconstruction, and Pass 3 Cross-Model Refuter. goat-debug gained Debug Integrity and D1.5 Minimise. goat-security gained Security Assessment Integrity, Phase 5.5 Exploit Chaining, and Persist Gate. goat-critique gained Phase 5.5 meta-audit, Phase 5.6 outcome capture, and integration hooks. goat-qa gained A1.5 Scope-Size Gate, Verification Integrity with OBSERVED/INFERRED/UNVERIFIED tagging, and Coverage Depth vocabulary.
- **Deny-dangerous security fixes** - `rm_is_safely_scoped` hardened against trailing-slash bypass (`rm -rf src/`), multi-path bypass (`rm -rf src/old /`), and tilde-path bypass (`rm -rf ~/.ssh`). Restored accidentally-removed `sudo` prefix stripping and `env -S`/`--split-string` parsing for git-push enforcement. 18 new self-test cases across all 6 hook copies.
- **goat-critique context leak scan** - Scan now only flags references absent from the input artifact, preventing false positives when critiquing goat-flow itself.
- **Browser-use installer** - Added `browser-use` CLI wrapper alongside `browser-use-python` so `browser-use doctor` and subcommands work after install.
- **Dashboard session pruning** - `dashboardEndAllSessions` now prunes `_projectActiveSession` alongside other session structures, preventing stale mappings to deleted sessions.
- **Structural reorg** - Patterns directory split into 5 categorised buckets. 5 skill-specific reference packs relocated from shared `skill-reference/` to per-skill `references/` subdirectories. DDT layer removed (ADR-023).
- **Dispatcher rewrite** - Route Snapshot output contract, multi-intent decomposition, GATHER checklist, no-inspect constraint, degraded-routing fallback. ADR-023 amended.
- **Page-capture shared reference** - New `page-capture.md` for batch Playwright MCP capture. Wired into installer, drift checks, preflight sync, and content-quality audit.
- **Project-stack detection** - Separated test frameworks from app frameworks. Added 30+ framework/language/deploy/formatter signals. Fixed Jinja false-positive. Added Docker Compose V2 filenames.
- **Dashboard** - Workspace sidebar collapse, harness percentage parity (metric checks excluded from scores), aggregate boundary scoring, path-only task intake guard, ISSUE.md auto-creation in goat-plan, configurable goat-review local PR base.
- **Quality-report evidence** - `prior_report_id` for delta tracking, `delta_tag` validation, per-finding evidence fields.
- **Release propagation** - Package/config/manifest, skill mirrors, shared references, security reference packs, fixtures, hooks, and instruction files bumped to 1.4.0. Backfilled v1.3.1 and v1.3.2 manifest snapshots.

## v1.3.2 - 2026-05-01

Release-readiness hardening for decision records, dashboard audit performance, harness model alignment, and quality-report evidence.

- **Decision-record quality gate** - `.goat-flow/learning-loop/decisions/README.md` and the setup template now define a hard ADR filter, routing table, anti-patterns, required structure, and pre-write checklist. `goat-flow stats --check` fails non-`README.md` / non-`ADR-NNN-kebab-case-title.md` files and malformed ADRs missing `**Status:**`, `**Date:**`, `## Context`, `## Decision`, or a trade-off section, with routing guidance back to tasks, footguns, lessons, scratchpad, or issues.
- **Non-destructive decisions migration** - Fresh installs get the stricter decisions README, while existing projects keep customised `.goat-flow/learning-loop/decisions/README.md` files because the installer now uses `copy_if_missing` for that template. The old `.goat-flow/learning-loop/decisions/.gitkeep` anchor is removed.
- **Decision coverage and warning cleanup** - Content-quality audit now dynamically discovers current `ADR-NNN-*.md` files instead of relying on a hard-coded ADR list. The noisy `decision-metadata` warning stream for missing recommended `Author(s)` / `Ticket/Context` fields is removed; those fields remain recommended in the README but no longer pollute every `stats --check` run.
- **Dashboard audit fact profiles** - Audit now supports `full` and `dashboard-summary` fact profiles. Aggregate dashboard audits skip stack detection, stack-dependent checks must declare `requiresStack`, and regression tests pin that dashboard-summary audits do not call `detectStack` or read unavailable stack facts.
- **Dashboard audit cache and profiler** - `/api/audit?quality=true` caches eligible packaged aggregate reports using package version, config version, and high-impact input signatures; `fresh=true` bypasses the cache. Cache writes are synchronous to avoid the CI race fixed in this PR, and `scripts/profile-dashboard-audit.mjs` is published through `npm run profile:dashboard-audit`.
- **Filesystem and stack-detection performance** - `ReadonlyFS` gains `existsGlob()` for first-match recursive probes, and stack detection uses it for existence-only checks instead of materialising full glob result arrays on hot paths.
- **Five-concern harness model** - Removed `workspace_boundary` as a separate 6th harness concern. The `boundary-guidance-present` check (whether instruction files distinguish the controlling workspace from the selected target) moves to Context as an advisory check. The `boundary-path-separation` metric is removed. The harness model is now 5 concerns (context, constraints, verification, recovery, feedback loop) with 17 checks, matching the public harness engineering literature (Hashimoto, Bockeler, Anthropic, HumanLayer, LangChain).
- **Harness scoring honesty** - Metric checks no longer inflate concern score denominators or numerators in the CLI backend or the dashboard frontend. Dashboard `agentScore()` calculations in home, quality, and setup views now exclude metric checks from the pass/total ratio, matching how concern scores already worked. The test-runner metric now reports `fail` when no configured test command exists while still remaining informational.
- **Setup prompt verification gate** - The audit-pass setup prompt now says "Run now" instead of "Next step (recommended)" for the `--harness` command, preventing agents from skipping the harness verification gate.
- **Quality-report evidence contract** - Quality prompts and schema now carry `prior_report_id` so `delta_tag` has an explicit same-agent baseline. Runtime-backed findings can include compact evidence fields such as command, exit code, warning count, summary, and excerpt without pasting raw terminal blocks into JSON.
- **Package and release metadata** - Package version/config/manifest/installed skill and hook surfaces are bumped to `1.3.2`; npm description and keywords now position goat-flow as an AI harness engineering framework, and the dashboard audit profiler script is included in the published package.
- **Release regressions** - Added or expanded coverage for dashboard-summary no-stack behavior, dashboard audit cache speed/invalidation/cleanliness, existing-project decisions README compatibility, legacy decision-note failure guidance, dynamic ADR discovery, `existsGlob()`, harness concern model alignment, quality schema evidence fields, and stale-version strings in synthetic project fixtures.

## v1.3.1 - 2026-04-29

- **Commit-message guidance rewritten** - `.github/git-commit-instructions.md` and its mirror `docs/coding-standards/git-commit.md` now name the failure mode directly: ban weak-verb subjects (*enhance, improve, streamline, clarify, update, tweak, polish*), prescribe concrete verbs (*add, remove, replace, rename, fix, deny, gate, harden, cache*), require a body whenever the subject names more than one axis or has a non-obvious motivation, and include three bad→good rewrites built from the actual recent log. Adds a `type` selection table, drops the redundant typecheck/test/shellcheck list (preflight already runs them), and corrects the `.goat-flow/` what-not-to-commit list. Both files are now byte-equivalent below their preambles. New lesson `.goat-flow/learning-loop/lessons/agent-behavior.md` "Commit subjects paraphrased the diff with weak verbs" records the audit of the last 10 commits that motivated the rewrite.
- **Windows Workspace terminal fix** - `src/cli/server/terminal.ts` now builds PTY launch specs per platform, using PowerShell on native Windows while preserving the existing POSIX interactive-shell flow for Linux, WSL, and macOS. Windows runner detection now prefers runnable `.exe` / `.cmd` shims over extensionless npm wrapper files, fixing `Open terminal` failures such as `File not found` on the Workspace page.
- **Workspace terminal launch responsiveness** - The dashboard now creates the backend terminal session before waiting on xterm CDN assets, shows an immediate `Launching terminal...` state on the Workspace button, warms xterm in the background when the Workspace view opens, and cleans up the backend session if xterm asset loading still fails after creation.
- **Terminal regression coverage** - `test/smoke/dashboard-endpoints.test.ts` now pins the Windows runner-shim preference plus both Windows and POSIX PTY launch plans. The same file's path-validation assertion now uses `fileURLToPath(import.meta.url)` so the smoke suite exercises the intended "not a directory" branch on Windows too.
- **Cross-platform dashboard build scripts** - `package.json` now uses `node:fs` helpers for build cleanup, chmod, and dashboard asset copy steps instead of shell-specific `rm`, `mkdir`, `cp`, and `chmod` chains. `npm run build` / `npm run dashboard` now work under native Windows `cmd.exe` instead of failing at `mkdir -p dist/dashboard` with `The syntax of the command is incorrect.`
- **Dashboard Home audit latency fix** - Home-summary `/api/audit` loads now request presence-only deny-hook evidence so the page no longer pays four per-agent `deny-dangerous.sh --self-test` runs on Windows before rendering. Deeper verification paths such as explicit per-agent audits and quality/setup flows still keep full runtime deny-hook validation.
- **Audit-route regression coverage** - `test/integration/dashboard-server.test.ts` now pins the `/api/audit` summary contract that skips deny-hook self-tests during dashboard summary loads, while `test/integration/audit-build.test.ts` keeps the deeper quality/setup audit isolation checks in place.
- **Learning-loop guidance** - `.goat-flow/learning-loop/patterns.md` now captures the rule behind the dashboard latency fix: summary surfaces should use cheap evidence, while drill-in routes keep the expensive runtime proofs.

## v1.3.0 - 2026-04-27

Plan completion protocol, browser-use shared reference, hook/push enforcement, dashboard prompt/quality upgrades, instruction artifact routing, harness-score honesty, request-scoped caching, reference-version auditability, harness docs, and README rewrite.

- **Browser-use shared reference** - Browser-use guidance consolidated from per-skill copies into `.goat-flow/skill-docs/browser-use.md`. `/goat-debug` now detects UI bugs at Step 0, uses browser-use for D1 hypothesis testing and D4 post-fix verification, and offers installation guidance when unavailable. Manifest, install, drift, preflight, and quality checks treat browser-use as shared doctrine.
- **Hook and push enforcement** - ADR-025 blocks all agent-initiated `git push` across README, Help, harness, hook, and settings surfaces. Deny hooks gained no-space redirect detection (`echo foo>.env`), escaped regex dots to prevent false positives, `npm token delete/revoke` blocking, command-parsing fixes, and aggregate audit-scope support. New hook version comparison audit and hook drift detection in `check-drift.ts`; `bump-version.sh` syncs hook templates to all installed mirrors.
- **goat-plan Phase 4 - Plan Complete** - Formal completion protocol requiring an AI verification gate (every milestone, task, exit criterion, and testing gate evidenced from the current session) and a blocking human verification gate before close-out. Agents must not self-destruct plan artifacts or delete files without approval. Added to `skill-conventions.md` as shared doctrine.
- **Skill protocol hardening** - `/goat-plan` adds a mid-implementation proof checkpoint. `/goat-review` discovers PR base dynamically instead of assuming `origin/main` and separates reporting-only DoD from implementation DoD. `/goat-qa` includes Verification Integrity in first gap-analysis output. `/goat-critique` checks sub-agent output completeness before trusting self-report. Delegation-consent and interruption-freeze wording tightened across skill and instruction surfaces.
- **Quality modes and reporting** - `goat-flow quality . --mode <mode>` for mode-specific prompts, history, and diffs. Dashboard quality page adds GOAT Flow Process, Agent Installation, Harness Engineering, and Skills modes with the same persistence and validation contract as agent setup. Report contract enforces provenance fields (`scope`, `rubric_version`, `quality_mode`, per-finding `evidence_method`); dashboard uses injected package version.
- **Dashboard upgrades** - Custom prompt library with create/edit/delete, favorites, and global-safety gating. Preset catalog carries richer metadata (route, source, prerequisites, write risk, cost tier) with dry-run launch tests. Home/Workspace views improve cached-audit age display (minutes to hours to days) and tighten terminal/session handling for project switching. "Agent Setup Quality" renamed to "Agent Installation."
- **Performance** - Request-scoped read cache in `createFS` eliminates redundant disk reads across audit passes. `runAuditBatch()` shares config across aggregate and per-agent passes, removing the N+1 re-parse pattern. Quality history scans newest-first and stops at the first valid match. Agent detection and learning-loop enrichment cached with TTL. Audit cache writes switched to async fire-and-forget.
- **Reference version auditability** - Shared skill references, goat-security reference packs, and fixtures now carry `goat-flow-reference-version` frontmatter. `bump-version.sh`, `check-versions.mjs`, preflight, quality prompts, and contract tests verify reference docs alongside `SKILL.md` frontmatter.
- **Harness scoring honesty** - Feedback-loop checks now fail on stale footgun/lesson file references instead of treating them as informational. Recovery harness reports milestone checkbox progress as informational context rather than failing on unchecked gitignored files. Workspace Boundary treated as qualitative cross-cutting risk, not a deterministic harness score.
- **Instruction artifact routing** - `CLAUDE.md`, `AGENTS.md`, `GEMINI.md`, Copilot instructions, setup templates, and skill preamble now route "add a footgun/lesson/decision/pattern" requests to documentation artifacts instead of runtime code. README guidance added to footgun and lesson buckets.
- **Harness engineering site** - Standalone harness engineering page with structured data, SEO metadata, and OG imagery. Landing assets moved under `docs/site/`; footer and redundant-link copy cleaned up.
- **Learning loop** - `sizeBytes` property in bucket stats; `stats --check` warns when any bucket exceeds 40KB. Home view handles missing `footgunCount`/`lessonCount` gracefully. New lessons for deny-hook probe coverage and preflight-as-release-gate failures; new footguns for portable PR base selection and shared-reference drift. Stale local-path evidence rewritten.
- **README rewrite** - Dashboard-first positioning with view-by-view descriptions (Home, Setup, Prompts, Workspace, Projects, Quality) replacing the previous execution-loop framing. Updated getting-started and feature comparison table.

## v1.2.5 - 2026-04-24

CLI silently exited without running when invoked through a symlink - which is every `npx goat-flow`, `./node_modules/.bin/goat-flow`, and npm `scripts` invocation. Fixed the main-module guard and added a regression test.

- **fix: CLI no-op via symlink** - The ESM main-module guard compared `resolve(process.argv[1])` against `fileURLToPath(import.meta.url)`. `path.resolve()` does not follow symlinks, but Node's ESM loader resolves symlinks for `import.meta.url` by default. When the CLI was launched through the `node_modules/.bin/goat-flow` symlink (the standard npm/npx path), the two sides never matched, `main()` never ran, and the process exited 0 with zero output. The fix wraps both sides in `fs.realpathSync()` via an `isMainModule()` helper, with a try/catch for synthetic `argv[1]` values. Introduced in 918ca3e (v1.2.4).
- **regression test** - `test/integration/main-guard.test.ts` creates a temp-dir symlink to `dist/cli/cli.js` and verifies `--version` produces output through both the symlink and the real path. This is the exact invocation path that broke.
- **footgun** - New `.goat-flow/learning-loop/footguns/cli.md`: "ESM main-module guard breaks under symlinks" documents the structural trap and prevention rules.
- **lesson** - `.goat-flow/learning-loop/lessons/verification.md`: "Test suite must exercise the published invocation path" - all 359 tests passed while the CLI was broken for every real consumer, because no test went through the `.bin/` symlink.

## v1.2.4 - 2026-04-23

Quality report fixes, node-pty as optional dependency, configurable terminal timeout, dashboard settings/export, QA prompt improvements, preset prompt library expansion, ADR-024 semantic anchors, manifest snapshot backfill, and lesson line-ref validation.

- **node-pty optional** - Moved from `dependencies` to `optionalDependencies`. Install no longer fails on Linux/WSL without C++ build tools. Dashboard terminal banner now shows platform-specific install guidance.
- **Terminal timeout** - Configurable idle timeout via `config.yaml` `terminal.idle-timeout` (default 8 hours, was hardcoded 60 min). `0` disables auto-kill. Dashboard settings view shows current value.
- **Session export** - Export button on workspace sessions downloads terminal output as `.txt`.
- **Deny hook fix** - Quoted literal backticks (e.g. `printf 'use \` here'`) no longer trigger false-positive command-substitution blocks.
- **Content quality audit** - Setup templates excluded from legacy execution-loop detection. ADR-021/022/023 added to target list and decisions README.
- **Instruction file retrieval** - All four agent instruction files now include `.goat-flow/learning-loop/decisions/` in retrieval for architecture/policy/setup tasks.
- **goat-qa skill** - Standard mode output template split into Phase 2 (gap analysis, presented at gate) and Phase 3 (testing plan, gated by approval). Step 0 retrieval now includes patterns.md and decisions.
- **Preset prompts** - 23 to 28 presets. Five new: Critique a Plan, Critique an Artifact, Pressure-Test a Skill, Mermaid Flow Diagram, Test Plan vs Code Changes. Existing presets sharpened with change-type-first probing, tester-voice, output format hints, and security lenses.
- **docs/skills.md** - Planning Route corrected (File-Write default at Standard+). goat-critique sub-agent count corrected to 3. goat-qa Standard trigger clarified.
- **ADR-024: Semantic anchors over line numbers** - Line numbers banned from footgun/lesson evidence. All entries migrated to grep-friendly `(search: "pattern")` anchors. Instruction files (CLAUDE.md, AGENTS.md, GEMINI.md, copilot-instructions.md) and evaluation templates updated. `stats --check` validates search anchors against file content, catching stale evidence that line-number validation never could. Propagation sweep: `compose-quality.ts` quality prompt, `harness-quality.md`, `harness-audit.md`, setup templates (footguns-readme, 05-customise, 06-final-verification), `skill-conventions.md` entry templates, `glossary.md`, `architecture.md`, `code-map.md`, `README.md`, `goat-flow-landing.html`, and `help.html` all updated. Live-work contexts (skill-preamble, execution-loop VERIFY, adversarial-framing, review/debug/security/critique skills) correctly retain `file:line` for fresh code citation. Glossary Evidence Standard entry updated to describe both modes.
- **Manifest snapshot backfill** - Frozen v1.2.0–v1.2.4 snapshots added to `workflow/manifest-snapshots/`. Snapshot test expanded from single-version to all-release coverage (v1.1.0–v1.2.4). README updated with version table.
- **Lesson line-ref validation** - `invalidLineRefs` added to lesson facts in `stats --check` (was footguns-only). Lessons with out-of-bounds `file:line` refs now surface in health checks.
- **Decisions directory** - `.gitkeep` replaced with `README.md` containing ADR writing guidance. Installer copies the template; manifest and audit check updated for the new anchor file.
- **Quality prompt hardening** - `compose-quality.ts` adds a CRITICAL write-verification step: agents must `ls` the output file after writing to confirm it persists. `docs/audit-and-quality.md` corrected from "runs 7 skill invocations" to file-analysis-preferred approach.
- **Content-drift Round 3** - 3 findings from independent Copilot quality reports resolved: `docs/skills.md` /goat-plan summary, quality assessment invocation language, and architecture hot-path listing now includes `copilot-instructions.md`.
- **Learning loop** - 3 new lessons: fresh-eyes critique leak-scan citation format, line-number evidence debt (ADR-024 origin), snapshot fixture metadata beyond typed contract. 5 bucket files reviewed (2026-04-24).
- **Ask First boundary** - `.goat-flow/skill-docs/` added to CLAUDE.md Ask First boundaries. Shared doctrine loaded by every skill now requires approval before edits.
- **Presenting Findings format** - `skill-conventions.md` gains a "Presenting Findings" section standardising summary/problem/solution one-liner format for tasks, findings, and recommendations.
- **GEMINI.md cleanup** - Removed stale `.github/instructions/` from local-instruction checklist. Footgun evidence guidance updated to semantic anchors.

## v1.2.3 - 2026-04-22

`.env.example` read-only handling, richer dashboard presets, dashboard audit caching, reporting-only quality prompts, active-plan local-state handling, goat-critique contract tightening, terminal fixes, prompt-label tracking, deployment scripts, prompt-loading polish, shared-reference doc cleanup, widened dashboard lint coverage, and goat-qa gate clarification. 19 commits, 92 files changed, 2,584 insertions, 708 deletions.

- **Secret-file guardrails** - `.env.example` allowed for read-only inspection; real `.env`/`.env.*` and other secret paths stay blocked. All `deny-dangerous.sh` copies, agent settings, and ignore files updated with self-tests for the distinction.
- **Dashboard** - Richer preset prompts with explicit scope/evidence/handoff framing. Audit caching for packaged installs (keyed by version, `fresh=true` bypass). Dedicated loading states for setup/quality. Prompt labels now carry the runner name so terminal sessions show which agent launched them.
- **Terminal fixes** - Per-runner prompt flag (`-i`) for Copilot/Gemini sessions. Fixed duplicate paste from browser default handler firing alongside xterm clipboard write.
- **Landing page and deployment** - Standalone product page (`docs/goat-flow-landing.html`). New `deploy-landing.sh` (S3/CloudFront/ACM/Route 53) and `bump-version.sh` (version bump across all files in one pass).
- **Quality prompts** - "Reporting-only" mode replaces strict read-only language, allowing gitignored validation artifacts while forbidding tracked-file writes. Walkthrough comment prompt added. Execution-loop and footgun evidence corrected.
- **Skill contracts** - goat-critique: explicit invocation binding (no triviality bypass), tighter retrieval/rubric handling, context-leak scanning, per-agent tool budgets. goat-qa: Phase 2 is now a blocking gate awaiting human decision before producing the test plan.
- **Active plan semantics** - `.goat-flow/plans/.active` treated as an advisory local pointer, not a setup invariant. Missing/stale markers fall back to listing task dirs and asking. ADR-017, glossary, code-map, and quality prompt aligned.
- **Shared-reference docs** - Explicit `skill-quality-testing` split-file references replace brace shorthand. goat-security project-policy template documented across all agent skill copies.
- **Preflight coverage** - ESLint widened to `src/dashboard` in preflight and CI. Dashboard lint config and cleanup so the wider gate passes.
- **Cross-doc cleanup** - Router tables, code-map script listings, and instruction-file references synced to match current filesystem state.

## v1.2.2 - 2026-04-21

Dashboard browser-code split, release metadata bump, and CLI documentation corrections.

- **Dashboard app split** - `src/dashboard/app.ts` is now the Alpine state/composition layer, with readers, projects, prompts, setup/quality, and terminal flows moved into focused classic browser scripts loaded before `app.js`.
- **Asset coverage** - Dashboard integration tests now assert the split script tags and asset endpoints. Knip ignores cover the classic script entry points so unused-export checks do not treat script-tag globals as dead code.
- **Docs + release metadata** - README and public docs now consistently show `npx goat-flow` for package usage. Package, manifest, config, instruction headers, skill frontmatter, and current test stubs are bumped to v1.2.2.
- **Cleanup** - Removed dead type imports exposed by full typecheck and formatted the prompts view so preflight remains clean after the split.

## v1.2.1 - 2026-04-20

Dashboard project rename, `gh`-powered PR/issue intake for `goat-review` and `goat-qa`, install anchors for `decisions/` and `logs/sessions/`, and follow-up doc/footgun/lesson fixes.

- **Dashboard project rename** - Inline header rename (double-click name or ✎ button) with user-supplied titles persisted alongside paths/favorites in `.goat-flow/dashboard-state.json`. New `decodeProjectTitles` server-boundary decoder (120-char cap, whitespace-only drops the override so clearing round-trips to the path-derived fallback). `displayNameFor(path)` replaces path-basename derivation across sorting, projects page, and sessions rail. Project accent color is now hashed from path (not display name) so renames don't shift the color.
- **External context sources (shared preamble)** - New section in `.goat-flow/skill-docs/skill-preamble.md` making `gh` (when installed and authenticated) the preferred channel for issues, PRs, Dependabot alerts, and CI runs. Fetched content is treated as citable evidence; when `gh` is missing the user is asked to paste rather than have the skill fabricate.
- **goat-review PR intake** - "PR mode" now asks for a PR URL or number first (`gh pr view --json` + `gh pr diff`) instead of the base-branch prompt - one input collapses base, head, description, and linked issues. Base-branch-vs-fetch flow retained as fallback when no PR link is supplied or `gh` is unavailable. Updated across `.claude/`, `.agents/`, `.github/`, and `workflow/` skill copies.
- **goat-qa PR / issue intake** - Step 0 Intake now asks for the linked PR or issue (`gh pr view` / `gh issue view`) so gap analysis maps against stated acceptance criteria rather than code shape alone. New `no-intent-spec` degradation flag in Verification Integrity when the spec is unavailable. Updated across all four skill copies.
- **Install + manifest anchors** - New `touch_anchor` helper in `workflow/install-goat-flow.sh` seeds `.goat-flow/learning-loop/decisions/.gitkeep` and `.goat-flow/logs/sessions/.gitkeep` on install so the learning-loop + continuity-note directories exist in fresh projects. `workflow/manifest.json` adds both anchors to required paths.
- **Preset prompts** - "Testing Gap Analysis" renamed to "Testing Gap & Overlap Analysis" with a new PR-scoped prompt body: overlap audit that excludes work already covered by PHPStan / Doctrine / CI access-control scanner / PHPUnit / Cypress / dev notes / Copilot review comments, then four grounding questions (A. entry points, B. production data shape, C. access control, D. prior incidents) with VERIFIED/INFERRED labels, then a time-budgeted residual test plan ranked by signal-per-minute, a sufficiency verdict, and one "action required on PR" item when testing can't compensate for a code-level issue. Description updated to match.
- **Docs + footguns** - `README.md` switches from `npx goat-flow` to `goat-flow` in usage examples (expects a global install). `docs/audit-and-quality.md` satellite-agents example corrected (`.gemini/skills/` → `.github/skills/`). New footgun in `.goat-flow/learning-loop/footguns/docs-and-crossrefs.md`: **Prose examples for agent-specific paths drift from the manifest** - name-based inference (`gemini` → `.gemini/skills/`) is wrong by default because codex and gemini both share `.agents/skills/`, and `doc-paths-resolve` only checks existence, so a plausible-but-wrong path that happens to exist passes the audit silently. Prevention: grep `workflow/manifest.json` before hand-writing agent-specific paths. `goat-plan` Excuse/Reality table drops the "team is experienced, spike is overkill" row.
- **Lesson + auditor footgun** (`1899366`) - Preflight's sanitization pipeline (`| grep -oE '^[0-9]+$' | tail -1`) could turn non-empty node output into empty output for the first time; `setup_count` was only assigned inside the `[[ -n "$build_count" ]]` branch but referenced unconditionally later, crashing under `set -u` with `unbound variable`. New lesson in `.goat-flow/learning-loop/lessons/agent-behavior.md` on tracing downstream references when adding output filters, and a matching auditor footgun update.

## v1.2.0 - 2026-04-20

Skill renames, Copilot CLI support, audit subsystem expansion (drift/content/manifest), proof-gate verification, structured learning loop, and a quality-report follow-up wave that closed a CRITICAL Bash secret-read gap. 324 files changed, 86 commits.

- **Renames** - `goat-sbao`→`goat-critique`, `goat-test`→`goat-qa`, CLI `critique`→`quality`. Old names recorded in `workflow/manifest.json:stale_names`. Dashboard view, `/api/critique`→`/api/quality`, `critique.html`→`quality.html`, `docs/audit-and-critique.md`→`docs/audit-and-quality.md`.
- **Copilot CLI** - 4th agent (ADR-020). `.github/skills/`, `.github/hooks/`, `.copilotignore`, standalone `.github/copilot-instructions.md`. `deny-dangerous.sh` emits `permissionDecision` JSON for all four agents.
- **Audit + manifest** - New `audit --check-drift` (installed vs template skills), `audit --check-content` (cold-path linter for docs/footguns/lessons), `goat-flow manifest` (validate/list/show). Factual + snapshot claim checks against `workflow/manifest.json`. Dead-CLI-command scanning in fenced code blocks. `getProjectStructure()` removed; callers use `loadManifest()`.
- **Harness typing** - 16 checks split into `integrity`/`advisory`/`metric`. Score reflects integrity + unacknowledged advisory only. `harness.acknowledge: [check-id]` opts out deliberate skips. `Notification`/`compact` hook removed (never a real Claude Code event).
- **Hallucination red-flags** - 5 rules added to CLAUDE.md VERIFY: tests-pass needs terminal output, completion needs files-list, fix needs reproduction steps, no hedged claims, check-passed needs verbatim output.
- **Proof-gate + skill hardening** - Shared evidence gate (file:line, exit codes, transcripts) across `goat-debug`/`goat-qa`/`goat-review`/`goat-security`. goat-review: two-pass reading, severity (BLOCK/WARN/NOTE) + action (FIX/INVESTIGATE/ACCEPT) tags, spec-drift lane, Review Integrity self-check. goat-qa audit mode: A1 scope→A2 inventory→A3 coverage→A4 gap report. goat-critique locked to delegated-only mode (ADR-021).
- **goat-security** - 7 per-topic reference packs: auth-authz, cicd-and-agent-surfaces, common-threats, dependency-and-supply-chain, file-upload-and-paths, project-policy-template, secrets-and-data-exposure (ADR-023).
- **Learning loop** - `last_reviewed` frontmatter on footguns/lessons/decisions. New `goat-flow stats --check` with per-bucket freshness bands + search-anchor resolution. Active-plan marker `.goat-flow/plans/.active` disambiguates live vs archived plans. 6 glossary terms added.
- **Quality reports** - Agents write JSON directly to `.goat-flow/logs/quality/` (HHMM+rand5 filename); `quality capture` removed. Schema v2 adds per-finding `evidence_method` + optional `scope`/`rubric_version`. New `goat-flow quality validate` and dashboard quality-history view.
- **Dashboard** - Dedicated Prompts page with category filters, Sessions rail (cap=10), quality-history view. Server split into `dashboard.ts` + `dashboard-routes.ts` + `dashboard-terminal.ts` + `setup-detect.ts` + `dashboard-assets.ts`. Presets moved to `src/dashboard/preset-prompts.json`, stack tables to `workflow/project-stack-data.json`. State persistence in `.goat-flow/dashboard-state.json` (was port-scoped localStorage).
- **goat-critique overhaul** - Conversational Phase 4 gate (question-first format with defaults), top-of-output Verdict block, SKEPTIC/ANALYST/STRATEGIST as explicit per-finding sub-fields, rubric coverage gates, Phase 3 budget cap (max 3 cross-exam agents) + early-exit on consensus, Agent C isolation hardening, Phase 3 persistence to `.goat-flow/logs/critiques/`, sharpened Agent B (ranked alternatives + must-surface-one).
- **follow-ups** - CRITICAL: `deny-dangerous.sh` now blocks Bash reads of `.env*`/`.ssh/`/`.aws/`/credentials/`*.pem`/`*.key` across all 4 hook dirs (settings.json Read() deny doesn't bind Bash). Server-boundary runtime decoders (`src/cli/server/decoders.ts`) for every HTTP/WS ingress. `loadConfig` fail-closed on validation error. Agent-id canonical source: `AgentId` union + `KNOWN_AGENT_IDS` tuple (ADR-020). Dashboard under TS bar. CLI ESLint 20→0 warnings. `npm test`: 307/307.

## v1.1.0 - 2026-04-17

Scanner/rubric system removed. Replaced by deterministic audit with 16 build checks (12 project setup + 4 per-agent) and 16 advisory harness checks across 5 concerns. Deterministic install script. Dashboard overhaul with dynamic recommended actions. 528 files changed.

- **Critique Fixes** - Dual-critique synthesis resolved 10 findings. Fixed architecture.md build check count (17→16). Removed stop-lint.sh from core (project-specific concern, will revisit in a later version). Resolved 3 stale footgun entries (advisory hooks, swallows failures, dispatcher verb gap). Removed dead goat-review "code-review instruction file" reference. Reworded goat-test "multi-model" to actionable "cross-agent verification". Added analyse/evaluate/critique verbs to dispatcher disambiguation table. Added 7 refinements to the critique prompt: no-mutation warning, audit PASS caveat, severity definitions, scoped tool guidance, footgun currency checks, numeric claim verification, skill testing clarification.
- **Audit System** - Replaced scanner/rubric engine (79 checks + 12 anti-patterns, point-based scoring) with audit system. 12 project-wide setup checks (config, directories, required files) are agent-agnostic. 4 per-agent checks (instruction file, skills, settings, deny-dangerous hook) run independently per agent. Advisory harness scoring (`--harness`) grades 5 concerns with 16 checks total: context, constraints, verification, recovery, feedback loop. Audit became the sole evaluation engine.
- **Install Script** - `workflow/install-goat-flow.sh` handles all mechanical file copying: 7 skill templates, hooks, settings, templates, reference files, config scaffold. Deterministic, agent-aware (`--agent claude|codex|gemini`), idempotent. A separate migration script existed during v1.1.0 and was later removed as unused.
- **Setup Prompts** - Stripped stack/toolchain info, signal-driven tasks, stale artifact cleanup, multi-agent consistency directives. Setup prompt now: run install script → follow numbered setup steps → verify with audit. Upgrade prompt (v0.9/v1.0) structured as numbered steps with scripts first.
- **Dashboard** - Dynamic recommended actions panel: setup failing → fix wizard + fix agent buttons; harness checks failing → fix harness buttons; quality < 100% → fix harness buttons with per-concern recommendations; healthy → review/test/security presets. Per-agent harness score cards with grade, concern bars, and expandable recommendations. Projects page sorts alphabetically, clicks navigate to home view.
- **Config Agent Filtering** - Auditor respects `config.yaml` agents list. Project setup checks are agent-agnostic. Per-agent checks only run for agents with instruction files present. Config always lists all three agents (claude, codex, gemini) - setup is per-agent, not project-locked.
- **CLI Renames** - `--quality` → `--harness`. `quality-checks.ts` → `harness-checks.ts`. `build-checks.ts` → `agent-setup-checks.ts`. Dashboard label "AI Harness Checks" → "Agent Setup Checks".
- **Critique** - `goat-flow critique . --agent claude` generates agent-driven review prompts from audit data. Separate from audit (subjective vs deterministic).
- **Security** - `execSync` → `execFileSync` in hook syntax validator (shell injection fix). Host header validation on all dashboard API routes.
- **Skills** - 7 canonical skills (goat, goat-debug, goat-plan, goat-review, goat-sbao, goat-security, goat-test). Quick/full depth modes. Conversational structure with Step 0 adaptive gate. Skills installed verbatim from templates - project-specific context comes from instruction file and `.goat-flow/` docs.
- **Setup Flow** - 6 numbered steps (system overview → instruction file → install skills → architecture/code-map → customise → verification). Agent-specific configs in `workflow/setup/agents/`. Upgrade paths for v0.9 and v1.0 projects.
- **Hooks** - `deny-dangerous.sh` supports stdin and argv input, `--self-test` flag, blocks `rm -rf`, force push, `--no-verify`, `chmod 777`, pipe-to-interpreter patterns. Post-turn lint hook removed from core - project-specific concern (see `workflow/hooks/README.md`).
- **Templates** - 5 project templates (feature-brief, mob-elaboration, compliance-checklist, flow-diagram-guide, requirements-template) remain in `workflow/templates/` as reference material. Removed from core install (no longer copied to `.goat-flow/templates/`).
- **Tests** - 51 tests across unit, integration, and contract suites. Config filtering, scope coverage, quality concern coverage, cross-agent consistency.

## v1.0.0 - 2026-04-05

Version bump from v0.10.0 for semver compatibility (`^0.9.x` won't resolve to `0.10.0`).

- **CLI** - Removed `--no-open` flag and auto-open browser logic from dashboard. Removed `spawn` import. Dashboard always prints URL, user opens manually.
- **Dependencies** - `ws` moved from optionalDependencies to dependencies (required for dashboard WebSocket). `node-pty` stays optional.
- **Keywords** - Added `ai-agent`, `claude-code`, `copilot`, `dashboard`, `llm`, `scanner` to package.json for npm discoverability.

## v0.10.0 - 2026-04-05

SBAO Phase 3, dashboard redesign, rubric priority grading, security hardening, copilot support, 48-file CLI refactor. 115 checks + 20 anti-patterns. 1,166 tests.

- **Dashboard Redesign** - Neutral zinc palette (#1a1a1e/#111114/#27272a), CSS extracted to `styles.css`, JS extracted to `app.js` (index.html 89 lines). Dark/light themes with `gf-*` design token classes. Live reload dev mode (`npm run dev`).
- **Home Page** - Action-driven: dynamic "What to do next" cards (issues → fix/details/workspace, passing → code review/test/security with play icons). Scanner-style 4-column agent cards with color-coded tier bars (green >80%, orange 50-80%, red <50%). Agents table with per-agent terminal launch. Welcome state for unconfigured projects.
- **Scanner** - Single-page with inline detail expansion (no separate detail page). Hover states via CSS classes. Severity badges themed for light mode.
- **Workspace** - Prompt preview on sidebar click (right panel shows prompt text + Launch button). Run state tracking (amber running, green pass). Category-colored filter pills. Round outline play/send buttons.
- **Setup** - Left column card (title + agents + detected config), right prompt card with dark code background. "Formatter" label. Page heading.
- **Config** - Two-row layout (path picker + role selector). userRole toggle (click to select, click again to deselect). Local-only (not in committed config). "Open Setup Wizard" button when config.yaml missing.
- **Header** - Centered nav, goat emoji, green project name. "Terminal:" agent selector with disabled state during session. Green dot on Workspace nav when terminal running.
- **Copilot** - Agent detection, terminal sessions, Runner type, RUNNER_BINARIES. Dashboard showed a dimmed card when not scanned. This experiment was later removed.
- **Security** - Host header validation on all API routes (DNS rebinding). Write/Edit deny for 12 sensitive file patterns. Terminal resize validation (`clampDim`). Session map cleanup on kill.
- **persona→userRole** - Renamed across config reader, types, facts, rubric, prompts, tests, fixtures. Added `tester` to schema.
- **SBAO** - goat-plan Phase 3 rewritten as multi-agent critique: 2 core trio + 1 fresh-context (never split perspectives). Bold reminder in skill file. SBAO routing in dispatcher.
- **Presets** - all 19 rewritten to `/goat [plain language]`. Guided forms removed.
- **Rubric** - priority field (required/recommended/optional) on all checks. Grade: A=all req+rec, B=all req+80% rec, C=all req. Full tier bonus-only. 24 checks hidden. `telemetry` in KNOWN_TOP_LEVEL_KEYS.
- **Scanner** - hook honesty, router validation, severity-grouped output. GOAT_FLOW_INLINE_SETUP dead code removed.
- **CLI** - 48 files refactored, 45→0 complexity violations. `setup/`→`workflow/setup/`, `ai/`→`.goat-flow/`. Server logging (errors, host blocks, dev request log).
- **Learning Loop** - category bucket files. Alpine.js `:style` footgun documented. SBAO agent structure lesson (3 recurrences). Checkbox discipline lesson (3 recurrences).
- **Tests** - 275→1,166. Terminal idle timeout updated for session deletion. Tautological/dead assertions fixed. deny-dangerous.sh hardened (long-form flags, pipe-to-interpreter).
- **Structure** - `docs/skills/` with Mermaid diagrams, `.goat-flow/glossary.md`, preflight with decimal timing. Footer: "Built by BlunderGOAT · v0.10.0".

## v0.9.4 - 2026-04-02

Scanner honesty, config file, directory restructure, embedded terminal, dashboard UX. Driven by 6 cross-project reviews + real-project testing. 275 tests.

- **Scanner** - stop faking Codex enforcement facts, remove harmful AP2, fix goat-goat derivation bug, new AP20/AP21, `.env` Edit/Write deny check, devDeps-only JS detection
- **Config** - `.goat-flow/config.yaml` with `js-yaml`, directory-based footguns/lessons (YAML frontmatter entries), committed vs local split, migration scripts
- **Restructure** - `docs/lessons/`→`.goat-flow/learning-loop/lessons/`, `docs/decisions/`→`.goat-flow/learning-loop/decisions/`, `agent-evals/`→`.goat-flow/evals/`, `ai/instructions/`→`.goat-flow/coding-standards/`, `tasks/`→`.goat-flow/plans/` (gitignored)
- **Skills** - all 5 check footguns in Step 0, dispatcher enriched with modes/chaining, version sync to 0.9.4
- **Setup** - stale skill cleanup (8 old names), router rewrite, static CI template, format hook wires into settings.json
- **Terminal** - `node-pty` + `ws` as optionalDeps, `TerminalManager` with multi-runner (claude/codex/gemini), REST API (create/list/delete/health), WebSocket streaming, idle timeout, Origin check. xterm.js lazy-loaded from CDN, Launch button on preset cards, Setup Launcher panel (pick agent + runner), session indicator, Ctrl+Shift+D exit
- **Dashboard** - dark mode toggle fixed, copy feedback on cards, Escape collapses checks, agent switch preserves tab, Reset filters, brighter focus rings, anti-patterns hidden during search. Deep Critique preset added (6-phase system review)
- **Tests** - 239→275 (+36). New: eval parser/loader, serve-dashboard API, terminal server

## v0.9.3 - 2026-03-30

Skill consolidation, scanner improvements, enforcement hardening. Driven by cross-project reviews from consumer projects. 101 checks + 17 anti-patterns. 216 tests.

- **Skills (9→6)** - goat-investigate/simplify/refactor merged into goat-debug/review/plan as modes. goat-security expanded with compliance + dependency audit. Dispatcher added as 6th canonical skill. All synced across 3 agent dirs. 1,790→1,067 lines.
- **Scanner** - AP deductions in default output. AP18 (ADAPT comments), AP19 (absolute paths in hooks). Fabrication detection validates file:line ranges. CI patterns hardened to invocation matching.
- **Enforcement** - `.env` Edit/Write deny. Format hook skips agent config dirs. guard-write-size.sh template. `--dangerously-skip-permissions` bypass documented.
- **Setup** - Migration fragments include router + CI sync. Python subdirectory detection fix. Ask First short/full forms. Dispatcher disambiguation + target-aware routing.

## v0.9.2 - 2026-03-30

Post-publish fixes. README restructured as dashboard-first. npm package description updated. Dashboard removed auto-open browser. Setup prompt "9 skills" wording fixed.

## v0.9.1 - 2026-03-30

Dashboard, full coding-standards wiring, skill conversation enforcement, npm publish. 103 checks + 16 anti-patterns. 191 tests.

- **Dashboard** - `goat-flow dashboard` local server with live scanning, 4 tabs, dark mode, ARIA accessibility. Alpine.js + Tailwind CSS v4 via CDN. `--format html/markdown` for reports.
- **Coding Standards** - All 57 templates routed (was 25). Framework detection: Laravel, Symfony, Django, FastAPI, Rails, Spring, Express, Cypress. 21 new fragment map entries.
- **Skills** - All 9 synced across 3 agent dirs (27 files). Step 0 adaptive gate. 100% conversational compliance (was 80%). Restored audit/onboard/hypothesis features.
- **Scanner** - Removed 2.2.5g (package mutation deny). Dispatcher counted for evaluation diversity. XSS fix, CORS wildcard removed.
- **npm** - Published as `@blundergoat/goat-flow`. 197 files, 300KB packed. Source maps excluded. `--output` flag.

## v0.9.0 - 2026-03-29

Dispatcher skill, coding-standards refresh, scanner hardening, telemetry, signal-aware setup. 104 checks + 16 anti-patterns. 167 tests.

- **Coding Standards** - Backend: Go/DRF/Rust/Spring/.NET/TS Node. Frontend: 9-framework routing. Security: llm-security, phi-compliance, 5 framework-specific. DevOps: terraform, packer.
- **Scanner** - Dispatcher + Shared Conventions checks. AP16 deprecated skills (-5), AP17 dangling refs (-3). Signal follow-through (LLM, PHI, formatter). Eval frontmatter enforcement.
- **Setup** - `mapSignalsToTemplates()` auto-routes phi/llm templates. `renderSignals()` produces tasks. `scan-logger.ts` per-agent JSONL.
- **Skills** - Dispatcher + Shared Conventions across all dirs. Preflight: headers, skills, templates, dual-agent consistency. Format hook (prettier), deny hooks (package + cloud).

## v0.8.0 - 2026-03-28

Skill model cleanup (10→8), setup prompt fix, documentation alignment, rubric scoring cleanup. 97 checks + 15 anti-patterns. 138 tests.

- **Rubric** - Advisory checks converted to scored. Zero-point checks removed. Empty decisions dir moved to AP16. Handoff template requires all 5 sections.
- **Skills (10→8)** - goat-reflect/audit→goat-review, goat-onboard→goat-debug, goat-context removed. goat-investigate/simplify/refactor merged as modes. Deprecated dirs deleted. This was later subsumed by the 9→6 consolidation.
- **Setup** - Fragment map fix (add-skill-* no longer resolve to goat-debug). `--agent all` removed. Language mapper expanded to 10 languages.
- **Docs** - 21 stale "10 skills" refs fixed across README, docs/, setup/, src/cli/. CI template fixed to canonical 8 skills. Setup prompts remained reference-based.
- **Tests** - 96→138. Full-pass fixture updated. 9-project audit: all score A (96-100%).

## v0.7.0 - 2026-03-26

Reference-based setup prompts, scanner accuracy, CLI simplification. Setup output ~860→~90 lines. 92 checks + 12 anti-patterns.

- **Setup** - ~90-line prompts with template path tables. Agent-branched tables, language mapper, `GOAT_FLOW_INLINE_SETUP=1` rollback.
- **Scanner** - 3.3.4 sync Jaccard ≥0.85. Lessons strips HTML comments. AP11 fires on EITHER empty. Check 2.2.7 removed with the ask-first-guard rollback.
- **Templates** - enforcement.md jq/sed guidance. docs-seed.md concrete commands. execution-loop.md DoD gate.
- **Removed** - `fix`/`audit` CLI commands. ask-first-guard hooks. 77→96 tests.

## v0.6.0 - 2026-03-24

10 skills, 49 coding standards, eval runner, multi-agent infra, CLI quality overhaul. 94 checks + 12 anti-patterns.

- **Scanner** - 4 new checks, 3 new APs. Confidence-weighted scoring. Deny hook security audit. Projects drop from 100% to 92-99%.
- **Skills** - 10 skills (+goat-onboard/reflect/resume). 49 coding standards (backend 13, frontend 14, security 12). Eval runner with YAML frontmatter.
- **CLI** - 0 ESLint warnings, 0 knip exports. 6 god functions split. JSDoc on all 35 files. Strict tsconfig.
- **Infra** - .codex/ dir, composite GitHub Action. Deny hooks hardened. CODEOWNERS, CONTRIBUTING, SECURITY added.

## v0.5.0 - 2026-03-22

All 7 skills rewritten with conversational structure. 84 checks. All 3 agents score A 100%.

- **Skills** - goat-preflight→goat-security. Conversational choices at every phase. goat-debug recurrence, goat-plan kill criteria, goat-test Track 0, goat-review diff-aware.
- **Scanner** - Quality threshold unified at 0.8. New: skill chaining (2.1.14), structured choices (2.1.15).
- **Infra** - Preflight rewritten. CLAUDE.md compressed to 119 lines. Copilot bridge file.

## v0.4.0 - 2026-03-22

CLI scanner + prompt generator, local context system. 80 checks. All 6 projects score A (93-98%).

- **Scanner** - 80-check rubric (3 tiers + 9 APs), 90 prompt fragments. `scan`/`fix`/`setup`/`audit` commands. `--min-score` CI gate. 78 tests.
- **Local Context** - `.goat-flow/coding-standards/` with router. Copilot bridge files. 11 workflow templates. Migration guide.
- **Fixes** - 9 new quality checks. Phantom paths, stale refs fixed across 6 projects. ProjectShape/confusion-log removed.

## v0.3.0 - 2026-03-21

Multi-agent alignment. First public release under MIT license.

- **Tri-Agent** - Claude Code, Gemini CLI, Codex with unified `.agents/skills/`. 7 skills with YAML frontmatter. goat-research→goat-debug, created goat-plan/goat-test.
- **Safety** - Reverted Gemini overwrites. `mv -n` enforcement. Overwrite protection in Never tier.
- **Public** - MIT LICENSE, README rewrite. CI validates router tables + skill dirs. 3 footguns, 2 lessons logged.

## v0.2.0 - 2026-03-21

Workflow deployed across 7 projects. Multi-agent support. 11 diagnostic rounds.

- **Loop** - 6-step: READ→CLASSIFY→SCOPE→ACT→VERIFY→LOG. Complexity budgets. Debug gate. LOG triggers on VERIFY failure + human correction.
- **Skills (7)** - goat-plan (triangular tension), goat-test (3-track doer-verifier). goat-review depth requirement.
- **Enforcement** - 5-item Ask First checklist. deny-dangerous covers Edit/Write. Content-preserving write guard (>80% blocked).
- **Multi-Agent** - Codex + Gemini CLI. Truth order defined. Data honesty labels. Context rot defense (40-60%).

---

## v0.1.0 - 2026-03-20

First release. Complete workflow system.

- **System** - 5-layer architecture. 6-step execution loop with SCOPE. 3-layer enforcement (permissions→hooks→rules). Autonomy tiers. DoD (6 gates). Doer-verifier testing.
- **Skills (6)** - preflight, debug, audit, research, review, plan. Planning playbooks (feature brief, mob elaboration, SBAO, implementation checklists). Testing playbooks (doer-verifier, 3 tracks).
- **Docs** - system-spec, five-layers, six-steps, getting-started, design-rationale. Cross-agent comparison. CI context validation.
