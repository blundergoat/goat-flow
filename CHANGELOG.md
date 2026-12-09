# Changelog

For the full notes through 1.19.0, see the [archived changelog](https://github.com/blundergoat/goat-flow/blob/v1.19.0/CHANGELOG.md).

## Unreleased

### Added

- `scripts/install-browser-tools.ps1` sets up browser-use, Playwright's Chromium and ffmpeg on native Windows. It adds its wrapper folder to your user PATH unless you pass `-NoModifyPath`, and its wrappers run from PowerShell, cmd and Git Bash. It stops without writing when a wrapper path holds a folder or a link, resolves relative `BROWSER_TOOLS_*` folders against the folder you run it from, and fails if another `browser-use` or `browser-use-python` command would run instead of its wrappers.
- Both browser installers prepare GIF recording. They install ffmpeg (apt with system dependencies, winget on Windows), check that Playwright screen recording produces frames, and end with a `GIF recording:` ready or unavailable line. Missing ffmpeg is a warning, not a failure.
- Ask `/goat-qa` for manual test scenarios and it writes `SCENARIOS_PLAN.md`: a ranked table of scenarios that existing coverage does not prove, with minutes per row. Reply with `all`, `musts` or row IDs. It tests only approved rows, then writes `SCENARIOS_TESTED.md` to paste into the issue.

### Changed

- **BREAKING: `scripts/install-browser-tools.sh` no longer accepts `--force`.** Every run rebuilds the browser venv and replaces existing `browser-use` and `browser-use-python` wrappers, including ones uv or pipx wrote, so rerunning repairs a broken install. Drop `--force` from any script that passes it; it now exits 2.
- **BREAKING: `quality --mode process` and `--mode skills` run only on a goat-flow checkout.** Both assess goat-flow itself, so for any other folder they now exit 2; before, they saved a framework review as that project's report. Use `--mode agent-setup` or `--mode harness` for your own project.
- `/goat-qa` pauses on size at a stated number: above 20 files or 3000 changed lines (20 files for an area audit) it ranks a slice and asks before continuing. The trigger used to be "if too large".
- Setup lists stale goat-flow skills it finds in other agents' folders and leaves them in place; it used to delete them and edit that agent's instruction file. It also stops asking for a skill-authoring Router Table row that no instruction template has.

### Fixed

- The browser installer downloads Playwright's Chromium even when `apt-get update` fails on an unrelated package source. A failed system-library install is a warning, and the launch check reports whether anything is missing.
- The dashboard's Browser Verification preset no longer tells agents in other projects to run an installer script that exists only in the goat-flow repository.
- The manual-test GIF playbook records with one command, running a recorder installed at `.goat-flow/skill-docs/playbooks/manual-test-gif-capture.py`; goat-flow's hooks refused the playbook's inline recorder. The recorder stops before the journey when a variable is unset, ffmpeg is missing or the GIF path is taken, and it keeps the clip when a journey fails part-way, even if the journey closed its tab. On Windows a result with characters outside the system code page no longer crashes it. Rerun install to add the script to an existing project; until then `audit` lists it as a missing required file.
- Hook status and install no longer report a Git project as a non-Git workspace when Git fails on it, for example on a broken Git config. They tell you to run `git rev-parse --show-toplevel` in the project, or in the scan root they name, and fix the error it prints.
- `audit` no longer turns on drift checks by default for a project whose only instruction file is `AGENTS.md`. Codex and Antigravity share that file, so it was counted as two agents.
- Quality prompts from the CLI give one way to save a report, the `quality save` command; they no longer also tell the assessor to write the file itself. They also pick learning-loop entries that match a required hook `audit` reports as not effective.
- `/goat-plan` answers an inline "how would you plan this" request without opening the active plan pointer or asking about unrelated plans. Only resume, reconcile and file requests read `.active`.
- Setup guides use `goat-flow index` and `goat-flow stats --check` where they named commands that exist only in the goat-flow repository, and check hooks with `node --check` where they required execute permission. Instruction file templates gain the pointer to the rationalisations to reject.
- Preflight's path-integrity check fails when a hook config names a hook file that does not exist. It had matched only `.sh` hooks, so it skipped every current `.mjs` hook.
- `audit` from an older CLI no longer rates the hook protections of a project on a newer goat-flow release. It cannot judge that install's hooks, so the report leaves out the Agent Enforcement Matrix and keeps only the version mismatch.

## v1.20.0 - 2026-12-05

### Added

- `goat-flow review snapshot --fingerprint-only` prints one fingerprint. Quality prompts give the command to compare it before and after a review.
- `/goat-qa` can replay the failure behind a claimed fix. `Tested:` names the checkout and flags a mismatch with the PR head. `Assessed:` means no checks ran. Without a recorded reproduction, the fix stays unverified.
- Browser QA checks the served build, account and route before testing. It starts with higher-risk journeys and records which passed, failed, were blocked or went untested. Ask for a reviewed GIF, or name a plan to save screenshots and `meta.json` under its `evidence/` folder. With approval, QA can start an installed Chrome headlessly.
- Ask `/goat-critique` to interview you before planning or to check an existing plan for stale facts. It asks three to five questions at a time. Ask explicitly to save a new plan or change an existing one.
- Bug-fix plans save one redacted report per bug in `investigation-notes/` and link it from the milestones that fix it. With only a symptom, the plan starts with reproduction. Retrying a save reuses the report. Request revisions explicitly.
- `/goat-review` can recheck a repair against its earlier report. Open defects keep their IDs. To close one, the reviewer traces its callers and checks the repair or reruns the original test. You can also ask it to handle bot comments locally and leave posting to you.
- Codex and Claude can remind you when a milestone clock is paused or missing. You still control the timer. Forecasts draw on up to 40 measured milestones, including archived work, or use 0.5 / 2.5 / 6 minutes per work unit with insufficient history. A `[FIXED]` proof estimate counts once in each bound.
- Before upgrading, save local edits. Install backs up its records in `.goat-flow/state/install-before-upgrade/` and keeps the first backup on retry. To roll back, restore tracked files from Git and install records from that backup.
- `install --dry-run` lists proposed writes, permission changes and registrations that still use retired hooks. The final summary identifies tracked deletions to stage and mode-only changes. Install and content audit also point out scripts and workflows that still call retired files.
- Audit lists missing Claude deny rules, warns about missing attribution settings, and flags goat-flow release stamps in instruction headings. On WSL, audit and hook verification warn when Antigravity cannot find Node.
- The npm package now includes this changelog.
- Contributors can look up rejected skill edits in `evals/rejected-changes.md`. The image playbook covers private references, keeping earlier versions and checking the finished image.

### Changed

- **BREAKING: Gruff requires the hook protocol.** The legacy `analyse` fallback is gone. For edit-time findings, use gruff-ts 0.3.2, gruff-go 0.3.0, gruff-py 0.3.1, gruff-rs 0.3.0, or gruff-php 0.3.1 or later. Failures name the setting to fix or the command to retry. Repeated advice keeps the coverage warning.
- Gruff can isolate the current Claude Edit or Write in a file with earlier uncommitted changes. Findings show `path:line` when available and count omissions. Gruff stays quiet for unchanged Git content, deletion-only edits, renames without edits and findings below the severity floor. New health markers clear markers older than seven days.
- Hook replies show coverage counts for incomplete scans. Byte counts appear when a run stops early or error output was shortened on a failed or blocked check. A denied quoted heredoc containing literal backticks now explains that it needs its own tool call.
- **BREAKING: Long milestone sessions need confirmation.** Stopping an open span over two hours exits 2. Check its duration, then use `--confirm-long-span` or `--discard-open`.
- **BREAKING: `--force-path <path>` can delete an edited retired hook.** Once its last provider switches, install deletes the file if it still matches the preview. Use `--force-managed` to switch registrations and keep the file.
- **BREAKING: Standard `/goat-qa` runs existing checks by default.** Ask for analysis only to skip checks, browser journeys and fix replay. Reports include exit status, pass, fail and skip counts, and changes to pre-existing untracked files.
- Milestone totals include recorded minutes when some work went untimed. A retrospective figure survives resume and finalize. Pause for human input, unrelated work or passive waits expected to exceed about five minutes. Handoffs compare budget with actual time.
- Suggested fix commands pin the running release as `npx @blundergoat/goat-flow@<version>`. A dry-run reports `ready` for pending safe writes and `pass` when only generated files need rebuilding. `feedback-loop-active` lists all failures in one run.
- Large reviews continue in chunks above 20 files or 3,000 changed lines. Conflicting repairs for a proven blocker keep its severity and require a decision. Reviews use the selected Git sides and redact external replies before writing them. Claude Code skips the refuter when a safe reply channel is unavailable.
- Hooks whose delivery was captured live on Windows and WSL before a later hook change report `verified on an earlier build`, with each host, agent version and date, in place of the stale-capture warning. `audit` stops counting them as ineffective and adds a `verifiedEarlier` count to `hookCoverage.summary`. Codex hooks keep the warning.
- A live hook capture stays current across a release that changes only the version stamp in the hook files, so a version bump alone no longer makes delivery evidence stale.
- `/goat-debug` reports a regression test’s failing and passing runs, or says which is missing. Requests to verify an already-applied fix go to QA. Plan progress notes get a short prose check and redaction. Their timing line appears only when a receipt covers the work.

### Removed

- **BREAKING: Contextual forecasts have been retired.** `plans check` reads live checklists. `plans export` drops `forecastContext`. Keep archived records in the original milestone and use `Forecast basis:` and `Forecast range:` for current estimates.
- **BREAKING: Rate drift no longer triggers reforecast advice.** Reforecast when scope changes. Scripts can read measured rates from the `work-unit calibration:` line.
- **BREAKING: Remove `--untrusted-target` from scripts.** Static inspection is the default for `audit`, `setup`, `quality` and `hooks verify`. The alias was deprecated in 1.16.0.

### Security

- On Windows, Codex and Antigravity block PowerShell deletes (`Remove-Item`, `rd`, `del`, `erase`, and recursive `rmdir` or `ri`), `Clear-Disk`, `Format-Volume`, `Stop-Computer`, `Restart-Computer`, and `Set-ExecutionPolicy` with `Unrestricted` or `Bypass`. Plain `rm`, `rmdir` and `ri` retain their Bash meaning. Run `goat-flow hooks sync` to update existing installs.

### Fixed

- Harness audit detects missing enforcement for recursive deletion, Git push, world-writable chmod and piping a download into a shell. Hook status and install point to Git when it fails to start or times out while locating a post-turn scan root.
- Quality prompts run Git, audit and stats in the selected project, including paths with spaces. Cache-miss commands name the project and agent. Previous finding IDs preserve numbered filenames and line numbers. Prior scores stay hidden. Reviewers list a passing check only when it rules out a suspected problem.
- Skills verify the cached `npx --no -- @blundergoat/goat-flow@<release>` version before using it to redact reports. Setup links original project docs, asks before removing them and reports stale paths outside its write scope.
- By default, install keeps edited or unrecorded retired files and hooks still used by another provider. Retrying a resolved `--force-path` warns and continues. The summary names rewritten registrations, reminds you to restart agents and recommends `hooks verify --scenario all`.
- Hook verification accepts disabled optional groups and still requires both policy hooks. Locally edited registered hooks report `installed-content-diverged`. The Hooks page explains when goat-flow needs to refresh provider evidence in a release. An older CLI reports the project version mismatch and skips hook repairs.
- Turning off `deny-dangerous` or `deny-git-mutations` no longer makes `audit` report drift in `.github/hooks/hooks.json`, and `install --dry-run` no longer says install will remove that policy's hook registrations. A turned-off policy keeps its registrations so its hook can read the off choice.
- `audit` no longer counts registrations for your own hooks, or formatting such as Windows line endings, as drift in `.github/hooks/hooks.json`. It names the goat-flow hook whose registration is missing, left over or changed, or says to fix invalid JSON by hand.
- Claude WebSocket `Monitor` calls work without a shell command. Gruff skips unsupported `.mts` and `.cts` files. Run `goat-flow hooks sync` to pick up these changes.
- On Windows, agents following the Gruff playbook can now run an npm-installed gruff-ts. Before this fix, it failed to start with `ERR_UNSUPPORTED_ESM_URL_SCHEME`.
- Content audit skips ignored Markdown and nested checkouts. `stats --check`, `recall` and content audit catch deleted citations and check each search term in grouped evidence anchors.
- `review snapshot` accepts `worktree` and `unstaged` under `* text=auto` when Git would preserve the bytes. Files subject to conversion, Git LFS, filters or enabled `core.autocrlf` still require another selection.
- Quality prompts use the selected agent’s skill syntax and the project’s preflight command. QA runs in the selected root and explains skipped tests. Page capture records HTTP 4xx and 5xx as failures.

## v1.19.0 - 2026-11-22

### Added

- Clarity compares substantial prose edits with their sources to catch lost claims and unsupported additions. Instruction audit warns about ambiguous checkbox reminders, agent commit or push instructions, and retired Bash self-tests.

### Changed

- **BREAKING: Node 20.12.0 is the new minimum.** Upgrade from 20.11.0 before installing or running this release.
- **BREAKING: Direct upgrades start at 1.16.0.** From an earlier release, install 1.18.0 first, then 1.19.0. Downgrades to Bash-based releases are unsupported.
- Hooks now run on Node. After upgrading, restart your agent and switch project instructions to the [Node self-tests](docs/guardrails.md#verification). Claude and Codex Stop hooks default to 4 MiB per whole file. Override with `GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES`.
- On Windows and WSL, live runs confirmed that Claude received Gruff and Stop replies and Copilot received Gruff replies. Policy hooks and all Codex hooks had stale captures. Linux and macOS passed compatibility checks only. [Capture matrix](workflow/hooks/README.md#windows-and-wsl-delivery-captures)
- Quality retains the full report after a failed save and tells you how to retry. Milestone reviews precede acceptance. New plans separate notes, evidence and scripts. Existing plans can opt in.

### Deprecated

- The Prompts and Workspace pages are under consideration for removal. [Tell us how you use them](https://github.com/blundergoat/goat-flow/issues/70).

### Removed

- **BREAKING: The Bash installer is gone.** Replace `workflow/install-goat-flow.sh` with `goat-flow install . --agent <id>`.
- **BREAKING: Managed Bash hooks and their launcher are retired.** Install removes matching copies and preserves local edits. If a provider still uses a changed or unrecorded file, review the change on the Hooks page or run `goat-flow install . --agent <id> --force-path <file>`. In 1.19.0 this keeps the local file.

### Security

- Run `goat-flow hooks sync`, then review and trust the hooks in your agent. The policies now inspect native PowerShell, more shell and Git command forms, and Antigravity file tools. Requests over 2 MiB and malformed evaluator output are refused. Claude Code 2.1.295 or later blocks commands when a policy hook cannot run.
- Stop scans now check binary files and staged blobs for known token and private-key patterns, including UTF-16 text. Recognized compiled programs require nearby matching key data for a private-key header.

### Fixed

- Copilot and Antigravity hooks start on Windows. Status shows local install problems before stale delivery evidence. Gruff keeps findings from scanned files when other files could not be checked.
- An unchanged binary that was the only gap can finish a continued Stop with an incomplete-scan warning. Changed binaries, other gaps and findings still block. Reviews can switch to staged files or explicit paths when Git would convert working-tree bytes.

## v1.18.0 - 2026-10-11

### Added

- `plans check` shows which milestones can start and what holds up the rest. `stats` ranks up to ten recurring problems without a verified guard. Quality history shows sample size, median and range, grouped by assessment scope.
- `npm run check:touched` selects working-tree checks for edits, deletions and both sides of renames. It flags invisible controls without rewriting text. Owning tests and preflight are still required.

### Changed

- **BREAKING: Use `/api/quality/evaluate`.** The deprecated `/api/quality/analyse` and its `Deprecation` headers are gone. Remove the ignored `quality.fixture-path` and `quality.additional-fixtures` config keys.
- **BREAKING: Each new quality finding needs a `concern`.** Use `context`, `constraints`, `verification`, `recovery` or `feedback-loop`. Older findings remain readable and count as unclassified. Reruns hide prior scores and compare like rubrics and scopes.
- **BREAKING: An open plan needs one final milestone.** If `plans check --strict` names several endings, add a final milestone that depends on them. Finished plans get a warning.

### Removed

- A `strands_agents/` directory alone no longer selects Python or its Gruff binary. Set `hooks.gruff-code-quality.binaries.<lang>` for a project override.

### Fixed

- Patch installs refresh the project version while preserving permission choices and comments. Unsafe, newer or unrankable versions stop install before it writes. Status JSON adds `projectVersion` alongside the CLI’s `version`.
- Recall warns about stale citations and skips resolved history. Gruff keeps completed results when health markers are inaccessible.
- Codex Stop retries an unavailable safety scan once per turn, including on Windows. The next reply warns that no clean scan ran. Findings, skipped content and malformed input still block. `hooks verify` distinguishes unavailable scans from clean ones.

### Security

- Claude settings protect `credentials.json` while allowing `credentials.ts` and `credentials.json.example`. Existing settings need reviewed reconciliation. Git guards recognize abbreviated force flags for cleanup and keep untrusted option text out of denials.

## v1.17.0 - 2026-09-28

### Added

- Each command has its own `--help`. Use `goat-flow recall <path> [path...]` to find learning entries by evidence path, or `goat-flow learn new --dry-run` to preview one.
- `review snapshot` captures staged work without creating Git tree objects. `review validate-draft` and `review validate-ledger` check a report before you save it.
- To check every hook scenario, run `goat-flow hooks verify <path> --agent <id> --scenario all --trusted-target`. It reports every verdict and exits 1 unless all pass. Git and GitHub write protection can be enabled separately from dangerous-command protection.
- `plans check --max-active <n>` allows one active milestone per lane, up to the cap. The default is one. Inspect a stale write claim with `goat-flow claims inspect <project> --target <path>`. After confirming the writer is gone, recover it with `goat-flow claims recover <project> --target <path> --marker-sha256 <digest> --confirm-abandoned`.

### Changed

- **BREAKING: Path audits need an explicit command.** Replace `goat-flow <path>` with `goat-flow audit <path>`. Unknown commands exit 2.
- **BREAKING: All writers now share install state.** `.goat-flow/install-state/<agent>.json` moves to `.goat-flow/state/install/managed.json`. Stop and upgrade them all, then run `goat-flow install . --agent <id>`. To migrate bookkeeping before policy review, add `--migrate-state-only`. Conflicting baselines stop migration. Check `goat-flow status . --format json` for repairs and retire older writers.
- **BREAKING: Exceptional milestone states need one `Status reason:`.** Add it for `blocked`, `abandoned`, `superseded` and `deferred`. Remove it for ordinary states.
- **BREAKING: Strict plan checks enforce plain-language summaries.** Write one 70–120-character sentence each for `What problem are we solving` and `Who benefits and how`. Omit internal IDs, paths, versions and flags. Prose findings stay advisory for legacy headings and completed milestones.
- **BREAKING: New quality reports must justify their scores.** Supply `refuted_candidates` (`[]` if empty) and per-axis `evidence` and `deduction` in `score_rationale`. Historical reports remain readable.
- **BREAKING: `redact --output` requires a fresh project-local path.** It refuses existing files, linked parents and destinations outside the project.
- **BREAKING: Critique reports need a coverage ledger.** Replace `## Rubric Coverage Gaps` with `## Rubric Coverage`. Mark each dimension `finding`, `checked-clean` or `unassessed`. Include finding and agent IDs, host verification, and separate `HUMAN-PENDING` evidence. Recommendations cite surviving findings. `CLEAN` alone does not clear a release.
- **BREAKING: Critique meta-audits apply to one revision.** Match `audited_revision` to `report_revision` and use the current check names. One correction batch permits one recheck. Mark later revisions unaudited if the allowance is spent.
- **BREAKING: Replace `writing-style.md` references.** Choose `writing-human-facing-prose.md` or `writing-agent-facing-instructions.md` by audience. Install keeps the old copy for review.
- Ask to save plan files when you want them. Existing plans can resume directly. Source-changing milestones get one clarity pass on the files they changed. Before three measured milestones, forecasts use 1.0 / 2.5 / 6 minutes per work unit.
- Gruff follows the selected project across directory changes and accepts `gruff.hook.v2` results. QA records disproved candidates. Security reports keep supported findings and identify coverage gaps. Clarity edits documentation when asked and reports findings on review-only requests.

### Fixed

- On Windows, Codex hooks preserve the working directory. After upgrading from 1.16.0, run `goat-flow hooks sync .` and restart Codex. Copilot skips Claude hook registrations. Dashboard project and plan selections survive an interrupted save.
- **Preflight uses stable tests and bounded audits.** Run `npm run test:coverage` separately. Dependency audits time out after 120 seconds. Set `GOAT_FLOW_PREFLIGHT_AUDIT_TIMEOUT_SECONDS=0` to disable the timeout.
- Quality prompts target the selected project. `quality diff` keeps a multiline summary on one finding row. A missing `js-yaml` now stops install before it writes.

### Security

- Git and GitHub hooks cover more history changes, bulk discards, uploads, aliases, Windows executables and hosted commands. Read-only queries remain available. Policy crashes deny execution in Claude, Antigravity and Copilot.
- Run `goat-flow hooks sync .` and restart Claude to pick up native PowerShell protection. **Credential rules protect home and project copies.** Upgrades name and add missing Claude deny rules for either location. Quality reports reject terminal control characters. Review validation refuses output paths that would overwrite its input.

## v1.16.0 - 2026-08-20

- **BREAKING: Audits are static by default.** For runtime proof, pass `--trusted-target --agent <id>` to the relevant command. `--untrusted-target` remains a static alias through 1.16.x.
- `/goat-clarity` reviews comments, private names, documentation and test value across a PR, working tree or named paths. Ask it to edit documentation explicitly. Test assessments are report-only.
- Install preserves local edits when the template is unchanged. Preview writes before choosing `--force-path` or `--force-managed`. Replacing user-owned files also requires `--force-user-owned`. Unknown config keys now warn.
- Run `hooks sync` or reinstall to repair Claude hooks on Windows and remove duplicate registrations. For non-Git workspaces, list repositories under `hooks.post-turn-safety.scan-roots`. Gruff checks the whole edited function.
- The Projects page discovers, archives and restores workspaces. Security reports flag missing coverage, QA weighs proposed tests, and quality diffs label findings absent when a fix hasn’t been proved.

## v1.15.1 - 2026-08-10

- **BREAKING: New secrets cannot use inline allow markers.** Split test fixtures or leave previously reviewed fixtures unchanged.
- For a fresh Codex install, run `npx @blundergoat/goat-flow@1.15.1 install . --agent codex`. To repair 1.15.0 registrations, run `npx @blundergoat/goat-flow@1.15.1 hooks sync .`, then restart Codex. Git is optional.
- Codex edit and Stop hooks now return bounded feedback. Packaged timeout checks delivered it within the 90-second host limit. Timeouts and malformed output report what failed. Dated provider evidence expires, and hook status distinguishes a local install problem from missing delivery proof.
- Post-turn scans block on findings or skipped content. One identical repeat of a failed scan command can end with a warning. Run `--self-test` on the installed post-turn hook. Setup removes Antigravity’s Gruff registration because its edit hook cannot return feedback.
- Reviews honor `skills.goat-review.local_pr_base`. Plans create their own `ISSUE.md` beside milestones and keep the shared template intact.

## v1.15.0 - 2026-08-07

- Dashboard audits inspect files without running target hooks. Upgrade dashboard versions 1.9–1.14 before checking an untrusted project. In this release, CLI `audit --agent <id>` still runs configured hooks unless you pass `--untrusted-target`.
- Windows installs find Git Bash even when PATH exposes only WSL. A 25-file post-turn scan took 0.655s on Git Bash and 0.027s on Linux. Scans that exceed the 60-second budget block the turn.
- Milestone clocks start only for `in-progress` or `testing-gate` work. Strict checks reconcile final timing receipts, lifecycle and dependencies. Three measured milestones enable forecast calibration. Exports include proof and stop conditions.
- Dashboard reporting terminals keep tracked files read-only and close with their runner. `quality save` reads stdin, redacts and validates the report, and chooses its ignored destination. Earlier findings must be rechecked before claiming a fix.
- Review validation handles CommonMark headings and wrapped lists. Preflight and CI report accepted Gruff warnings and fail on new or worsening debt. External agent CLI prompts require approval.
- New installs use `git-commit-message.md`. Existing commit guides keep working. Hook sync refuses newer hooks, and an older CLI suppresses findings it cannot reliably assess.

## v1.14.0 - 2026-07-19

- **BREAKING: `skill new` requires a failing trial.** Save the evidence in `.goat-flow/logs/sessions/YYYY-MM-DD-<name>-tdd.md` and pass `--red-log`. Playbook scaffolding and draft validation keep their existing behavior.
- Preview setup with `--dry-run`. Install preserves custom files and rejects unsafe destinations. `diagnostics readiness` gives a repair order, `diagnostics threat-model` describes exposure, and `diagnostics bundle` exports a redacted summary.
- `hooks verify` replays managed hook commands. Local results do not establish provider delivery. Claude installs repair obsolete secret-deny rules and keep `.env.example` readable.
- `plans export` writes redacted Markdown or JSON and needs `--force` to overwrite. `skill doctor` explains static eligibility. `diagnostics context` estimates what instruction files, skills and memory cost to read.
- PR reviews pick up inline bot findings. `quality diff` accepts `<from-id>:<to-id>` or the latest `--agent`/`--mode` pair. Quality prompts redact reports before saving. Interactive preflight shows progress every ten seconds.

## v1.13.1 - 2026-07-05

- Read-only local data can feed an inline interpreter or a checked-in script. Download-to-execute pipelines and raw interpreter input remain blocked. The comment guide explains where to document user actions, parameters and empty results.

## v1.13.0 - 2026-07-04

- Stop scans distinguish literal credentials from config references, template expressions and translation strings. Markdown underlines no longer look like merge conflicts.
- Set `hooks.gruff-code-quality.binaries.<lang>` to an executable inside the repo. `GRUFF_<LANG>_BIN` takes precedence. Toggling a hook also cleans up retired registrations.
- Home shows learning-loop records even if setup has other failures. `stats` lists recurring problems that may need an automated check. CI runs `stats --check`.
- Preflight times out stalled tests after 600 seconds by default. Set `GOAT_FLOW_PREFLIGHT_TEST_TIMEOUT_SECONDS` to change the limit, or `0` to disable it.

## v1.12.1 - 2026-06-14

- Removed `plan-checkbox-guard` from installs, registrations and scoring. Stop scans no longer mistake source expressions for literal credential assignments.

## v1.12.0 - 2026-06-13

- Claude’s default `post-turn-safety` hook checks changed files. It replaces `post-turn-validate` and `toolchain.post-turn-fast`. Keep project-specific checks in your own workflow. Run `goat-flow setup` or `goat-flow hooks sync` after upgrading.
- A separate `plan-checkbox-guard` checks milestone progress. Copilot scoring skips the Stop event it cannot host. Use `audit --untrusted-target` to inspect a checkout without running its configured hook.
- Dashboard-launched Codex sessions can run preflight. Gruff supports stock jq 1.6. Planning, review, debugging, security and QA guides gained worked handoffs.

## v1.11.0 - 2026-06-11

- Hooks resolve the active checkout. Gruff checks edited paths, honors ignores, reports configuration or timeout errors and allows 90 seconds for analysis. Rerun `goat-flow setup` or `hooks sync` to refresh hooks.
- Run `goat-flow index` after editing learning entries. `stats --check` flags stale indexes. Skills show which prior lessons they found.

## v1.10.1 - 2026-06-09

- Rerun setup or install to remove obsolete Claude `MultiEdit` deny rules from existing settings while preserving user rules.
- Gruff supports analyzers that advertise `gruff.hook.v1`. Older analyzers keep using `analyse`. Sync or rerun setup when a compatible analyzer becomes available.

## v1.10.0 - 2026-06-07

- Install moved tasks to `.goat-flow/plans/`, learning records to `.goat-flow/learning-loop/`, hooks to `.goat-flow/hooks/` and shared guidance to `.goat-flow/skill-docs/`. Upgrades preserve active milestones, custom paths and user entries, and leave name collisions in place.
- Read-only command substitution, arithmetic and redirected reads of `.env.example` no longer trigger false denials. Home now launches the same setup prompt as the Setup page.

## v1.9.1 - 2026-06-05

- Fixed launcher failures in submodules, bare repositories and sessions that change directory. Startup errors identify the root lookup that failed. Audit exercises the registered launcher.
- `goat-flow install . --agent codex` repairs permission profiles for Codex 0.136 while preserving custom deny entries. Review artifacts moved to `.goat-flow/logs/review/`.
- The deny hook handles nested pipes and malformed input without jq. Retired `critique`, `fix` and `eval` aliases explain how to migrate.

## v1.9.0 - 2026-06-01

- Claude and Antigravity hooks work in linked Git worktrees. Install consolidated three guards into `deny-dangerous` and migrated old registrations and toggles. A missing shared policy stops the command.
- Gruff honors analyzer ignore paths and explains rejected config schemas. Commit guidance moved to `docs/coding-standards/git-commit.md`.
- **gruff-ts cleanup follow-up** reduced findings from 717 to 428, with zero errors. The **gruff-ts size cleanup** split oversized modules without raising thresholds.
- **CI uses the split test contract.** GitHub Actions runs `npm run test:full` so stateful dashboard tests run in sequence.
- At release review, configured-launcher smoke coverage and nested-shell pipeline inspection still had gaps. Both were addressed in 1.9.1.

## v1.8.0 - 2026-05-28

- Antigravity (`agy 1.0.1`) replaced Gemini CLI as the third supported runner. Manage hooks on the dashboard or with `goat-flow hooks list`, `enable`, `disable` and `sync`.
- Rerun `goat-flow install . --agent codex` to migrate `:project_roots` to `:workspace_roots` for Codex 0.131. GitHub CLI writes are denied by default.
- Critique, QA and security findings identify their proof as `RUNTIME`, `CONTRACT-GREP`, `STATIC` or `NOT-REPRODUCED`. PR reviews identify overlap with bot findings.

## v1.7.1 - 2026-05-21

- Install removes stale Markdown from installed skill reference directories. Audit flags references missing from `workflow/manifest.json` and tells you how to repair them.

## v1.7.0 - 2026-05-20

- `audit --format sarif` exports findings for CI. Aggregate audit covers Claude, Codex, Gemini and Copilot using agent settings from the manifest.
- The dashboard Plans page previews milestones, tracks progress and selects the active plan. Workspace terminals show waiting, running and detached sessions. Setup and quality prompts include relevant learning entries.

## v1.6.4 - 2026-05-12

- Setup checks common project files first, Quality can open from cached audit data, and terminal assets load while the session starts. The Skills page opens on draft and Markdown-bundle evaluation.

## v1.6.3 - 2026-05-12

- Workspace shows startup progress for each terminal and lets you retry a stalled session. Claude Code setup prompts now submit reliably after a multiline paste.

## v1.6.2 - 2026-05-12

- Gemini setup waits for its prompt before sending text. Terminals retry interrupted submissions and load xterm from the dashboard itself, so opening a session no longer requires a CDN.

## v1.6.1 - 2026-05-11

- Fixed native Windows `npx` installs with backslashes in the path. The Skills page lists installed skills, flags drafts that read like playbooks and lets you copy the evaluation as Markdown.

## v1.6.0 - 2026-05-10

- The Skills page evaluates drafts and multi-file Markdown bundles. Use `goat-flow skill new` to scaffold a skill or `goat-flow quality candidacy` to choose the right format. Projects can configure the scoring rubric.
- `/api/quality/evaluate` became the main evaluation route. The old `/api/quality/analyse` remained as a deprecated alias. Standalone playbooks moved under `.goat-flow/skill-docs/playbooks/`.

## v1.5.1 - 2026-05-08

- Installing a second agent preserves existing configuration and registers both for audit. Codex installs migrate `codex_hooks` to `hooks`. On a fresh project, `stats --check` warns about empty footgun and lesson directories.
- Setup prompts name both required checks, `audit --agent` and `audit --agent --harness`.

## v1.5.0 - 2026-05-06

- Dashboard API calls and terminal connections require a per-process token. Unknown runners return HTTP 400. Audit identifies missing configured agents and distinguishes measured evidence from limited checks.
- Use `--update-config-version` for a version-only upgrade or `--clean-deprecated` for stale skill directories. If the first quality diff shows spurious new or resolved findings after this upgrade, rerun once to reset the baseline.

## v1.4.3 - 2026-05-04

- Home readiness combines installation and harness checks. Expand a failed row for its cause. Setup prompts list the issues for the selected agent, and the Setup page can open without running hook self-tests.

## v1.4.2 - 2026-05-04

- Home’s fix buttons now target the agent whose audit failed. Harness-card prompts show the relevant failures and refresh after a new audit.

## v1.4.1 - 2026-05-03

- Preflight checks that agent instructions agree. Skills select their mode before writing. Audit checks recent verification evidence and flags missing guidance through [`instruction-file-skill-docs-pointer`](docs/audit-checks.md).
- Shell protection recognizes quoted secret paths. Installed instruction files direct agents to the skill reference index before declaring a tool unavailable.

## v1.4.0 - 2026-05-02

- Reviews show the evidence for each finding and a ship verdict. The dispatcher handles requests with several intents. Critique avoids flagging context already supplied by the user.
- The browser installer exposes `browser-use`, and a new guide covers batch page capture. Project detection distinguishes test frameworks from app frameworks and recognizes Docker Compose V2 filenames.

## v1.3.2 - 2026-05-01

- Packaged dashboard audits cache aggregate results. Use `fresh=true` to refresh. Metric-only checks no longer inflate harness scores. Quality reports identify the prior report used for comparisons.
- Fresh installs receive the new decision-record guide. Upgrades preserve custom copies, and content audit discovers decision records by name.

## v1.3.1 - 2026-04-29

- Workspace launches native Windows terminals through PowerShell and shows startup progress while assets load. Home checks for hook presence without running each agent’s self-test.

## v1.3.0 - 2026-04-27

- Plan completion requires milestone and test verification. PR reviews discover the base branch. `goat-flow quality . --mode <mode>` selects assessment scope, history and comparisons.
- The dashboard adds custom and favorite prompts. Guards block agent-initiated Git pushes. `stats --check` warns when a learning bucket exceeds 40 KB.

## v1.2.5 - 2026-04-24

- Fixed silent exits when launching the CLI through a symlink, including `npx goat-flow`, npm scripts and `node_modules/.bin`.

## v1.2.4 - 2026-04-23

- `node-pty` is optional, so Linux and WSL installs can succeed without C++ build tools. Export terminal output as text. Set `terminal.idle-timeout` to change the new eight-hour default, or `0` to disable it.
- Learning entries use searchable evidence anchors. `stats --check` validates them. Standard QA now presents gap analysis before asking for approval to write a test plan.

## v1.2.3 - 2026-04-22

- Agents can read `.env.example` while real secret files remain protected. Dashboard audit results can be refreshed with `fresh=true`. Terminal paste no longer duplicates text.
- Quality assessments may write ignored evidence. A missing or stale `.goat-flow/plans/.active` pointer no longer fails setup.

## v1.2.2 - 2026-04-21

- The dashboard loads separate scripts for projects, prompts, setup and terminals. Public usage examples now use `npx goat-flow`.

## v1.2.1 - 2026-04-20

- Rename a project from its dashboard header. Review accepts a PR number or URL, and QA can read acceptance criteria from a linked PR or issue using authenticated `gh`.
- New installs include directories for decisions and session logs.

## v1.2.0 - 2026-04-20

- Copilot CLI joined as the fourth agent. `goat-sbao` became `goat-critique`, `goat-test` became `goat-qa`, and the CLI’s `critique` command became `quality`.
- `audit --check-drift` compares installed skills with templates. `audit --check-content` checks documentation and learning records. `stats --check` reports stale evidence. Quality reports use schema v2 and replace `quality capture`.

## v1.1.0 - 2026-04-17

- Deterministic audit replaced the scanner rubric, with 12 project setup checks, four per-agent checks and 16 advisory harness checks. Replace `--quality` with `--harness`.
- `workflow/install-goat-flow.sh` installs the selected agent’s skills, settings and hooks. Setup has six steps. The dashboard recommends actions from audit results, and `goat-flow critique . --agent claude` creates a separate review prompt.

## v1.0.0 - 2026-04-05

- The dashboard prints a URL for you to open. Remove `--no-open`. WebSockets (`ws`) are required and `node-pty` stays optional. The major version changed because `^0.9.x` does not resolve to `0.10.0`.

## v0.10.0 - 2026-04-05

- Home recommends the next action, Workspace previews prompts before launch, and the scanner expands findings inline. `persona` became `userRole` and gained `tester`.
- This release tried Copilot terminal support. The dashboard began validating request hosts and terminal sizes. Setup moved to `workflow/setup/` and local guidance to `.goat-flow/`.

## v0.9.4 - 2026-04-02

- The dashboard gained embedded Claude, Codex and Gemini terminals. Project settings moved to `.goat-flow/config.yaml`, with learning records and local plans under `.goat-flow/`. The scanner stopped reporting unsupported Codex enforcement.

## v0.9.3 - 2026-03-30

- Debugging, review and planning absorbed narrower skills as modes. Security gained dependency and compliance checks. The scanner shows score deductions, checks cited line ranges and flags absolute paths in hooks.

## v0.9.2 - 2026-03-30

- Starting the dashboard no longer opens a browser automatically. The README now starts with the dashboard, and setup prompts corrected the skill count.

## v0.9.1 - 2026-03-30

- Published on npm as `@blundergoat/goat-flow`. `goat-flow dashboard` serves a local four-tab dashboard with live scanning. Setup routes all 57 coding-standard templates. This release fixed an XSS issue and removed wildcard CORS.

## v0.9.0 - 2026-03-29

- The dispatcher routes requests to skills. Setup selects coding standards from detected languages, frameworks and privacy requirements. Scan telemetry records results per agent.

## v0.8.0 - 2026-03-28

- Setup fixes skill-template routing and removes `--agent all`. The skill set shrank from ten to eight. Rubric scoring now includes formerly advisory checks.

## v0.7.0 - 2026-03-26

- Setup prompts shrank from about 860 lines to 90. Set `GOAT_FLOW_INLINE_SETUP=1` to restore inline prompts. Removed the `fix` and `audit` CLI commands and the Ask First guard hooks.

## v0.6.0 - 2026-03-24

- Added onboarding, reflection and resume skills, an evaluation runner, 49 coding standards and a composite GitHub Action. Scanner scores began accounting for confidence.

## v0.5.0 - 2026-03-22

- Renamed `goat-preflight` to `goat-security`. All seven skills gained conversational choices at each phase. The scanner uses a common quality threshold of 0.8.

## v0.4.0 - 2026-03-22

- The CLI scanner and prompt generator shipped with `scan`, `fix`, `setup` and `audit`. Use `--min-score` to set a CI threshold. Projects gained local coding standards and a migration guide.

## v0.3.0 - 2026-03-21

- First public release under the MIT license. Claude Code, Gemini CLI and Codex share skills in `.agents/skills/`. Overwrite protection was added after Gemini overwrote files.

## v0.2.0 - 2026-03-21

- The workflow reached seven projects and added Codex and Gemini CLI support. Complexity budgets, a debug gate, a five-item approval checklist and write protection became part of the six-step loop.

## v0.1.0 - 2026-03-20

- First release of the six-step workflow, with permissions, hooks and rules governing agent actions. Six skills covered preflight, debugging, auditing, research, review and planning.
