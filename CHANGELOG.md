# Changelog

For the full notes through 1.19.0, see the [archived changelog](https://github.com/blundergoat/goat-flow/blob/v1.19.0/CHANGELOG.md).

## Unreleased

### Added

- The end-of-turn check now blocks Stripe live secret and restricted keys, Google API keys and passwords in database connection URLs.
- When the end-of-turn check finds a possible credential, Claude Code and interactive Codex sessions tell you which file to check and to revoke or rotate it. A file or folder name that appears to contain a credential, or hidden characters that could scramble the warning, shows as `[redacted path]` after the folders above it.
- `goat-flow hooks check "<command>" [project-path]` previews both packaged policies without running the command or project hooks.
- The [Cypress guide](workflow/skills/playbooks/cypress.md) covers Cloud failures, local runs that preserve screenshots and spec reviews.
- The [UI/UX design playbook](workflow/skills/playbooks/ui-ux-design.md) guides web UI work.
- Browser tool installers add `--check`, `--repair` and `--require-gif` (`-Check`, `-Repair`, `-RequireGif` on Windows). Checks change no files.
- `scripts/install-browser-tools.sh` adds its command folder to your shell startup files when PATH lacks it. `--no-shell-config` skips this.

### Changed

- **BREAKING: `goat-flow audit` fails until your instruction files include the web UI rule.** After upgrading, add the rule it prints to each file it names.
- **BREAKING: `goat-flow audit --check-content` fails when a decision record cites a missing file.** It and `stats --check` also check each quoted phrase joined by `and`, `or` or `;`, and paths with no extension such as `scripts/build`. Update the citation, or strike it through with `~~` if it is history.
- **BREAKING: Browser tool installers delete the old single venv after the first verified upgrade.** Call `browser-use-python`, not that venv's own Python.
- **BREAKING: Browser tool installers no longer replace another installer's `browser-use` or `browser-use-python`.** They exit `3`: move those commands aside.
- A plain installer run raises browser-use and Playwright to the pins, keeps newer versions and deletes Chromium builds only the old release used.
- **BREAKING: Installed policy hooks now ship only smoke cases.** Bare `--self-test` and `--self-test=full` exit `1` on installed copies. Use `--self-test=smoke` locally. For full coverage, run both [full suites](workflow/skills/playbooks/hook-policy-testing.md#changing-the-rules) in a matching framework checkout.
- **BREAKING: Command guards limit recursive deletion to literal paths in recognized build output and caches.** Use `git rm -r` for tracked project folders or run the delete yourself.
- Refusals from the command guards name the real cause and a form that works, for heredocs sent with other commands, `gh api` reads, recursive deletes and variables after `timeout`. They no longer repeat words from a refused command that touches a protected file.
- Command guards refuse an unquoted variable, or a list such as `"$@"`, in front of or in place of the command that `timeout`, `nice`, `flock` or a similar program starts. Quote single values, as in `timeout "$LIMIT" npm test`.
- `goat-flow hooks list` and the Hooks page show each hook’s name, ID and setup status. The list groups repairs by project agent and warns when Sync could replace a customized command. Use `--format json` for the full diagnostics.
- Command guards now block commands and suggest a repair when a guard is empty or missing its exit instruction. Commands can still run if Codex's `run-hook.mjs` is damaged or Antigravity's `antigravity-hook-bootstrap.cjs` is missing or damaged.
- Re-sync on the Hooks page skips the disable prompt for hooks already off.
- In Claude Code, Gruff runs after edits and writes, and no longer after every shell command. Upgrade or run `hooks sync` to switch an existing project.
- In Copilot CLI 1.0.63 and later, only edit tools start Gruff. Older versions still run it after every tool. Upgrade goat-flow or run `hooks sync` to update an existing project.
- Gruff usually starts the analyzer once per edited file. In this repository the wait fell from about 0.9 to 0.5 seconds.
- Gruff reports a language without a config once per session, then stays quiet for that language. The notice no longer suggests a setting that also turns off the other languages in the folder.
- The Hooks page, `hooks enable gruff-code-quality` and `hooks --help` list the analyzer and config file that Gruff needs. [Guide](docs/cli.md#setting-up-gruff-feedback)
- `/goat-clarity` tightens repetitive comments and runs read-only checks across code, tests and docs without prompting for edits.
- `/goat-clarity` updates stale in-scope comments after code renames and reports stale mentions in unselected files without editing them.
- `/goat-clarity` leaves test-value audits to `/goat-qa` and hides full snapshots in chat until asked. [Guide](docs/skills.md#goat-clarity)
- `/goat-clarity` edits when you ask it to check and shorten. It saves drafts you cannot recover from Git before editing, including in folders without Git. It skips files it cannot protect or where it finds credentials, other than obvious samples.
- [`/goat`](docs/skills.md#goat---dispatcher) omits defaults, numbers separate requests and keeps only permitted follow-ups with the named skill.
- `/goat` answers a single factual question directly only when it needs no investigation.
- `/goat` sends manual test requests to `/goat-qa`, and rewording of text in data files to `/goat-clarity`. It also says which quality assessments need a goat-flow checkout. [Guide](docs/skills.md#goat---dispatcher)
- Agents can reuse a check from earlier in the same session if everything it covered is still unchanged. Required final checks still run.
- `/goat-clarity` rewords text you name in a data file or table and leaves the rest of the file unchanged. [Guide](docs/skills.md#goat-clarity)
- `/goat-clarity` takes pasted text, at the length or tone you ask for. It lists any facts it left out and changes a file only if you ask. [Guide](docs/skills.md#goat-clarity)
- Agents can choose `/goat-clarity` themselves for pasted text and for wording in data files.
- `/goat-clarity` keeps to the lines you changed when you ask it to, and reports problems in older comments without editing them.
- `/goat-clarity` reports on a pull request without editing when one of its files has uncommitted changes, and names those files.
- `/goat-clarity` runs Gruff before and after editing in projects set up for it, and says which findings it fixed, moved or left.
- In edit mode, `/goat-clarity` adds missing comments that Gruff flags on selected code, including private helpers and renamed functions.
- `/goat-clarity` leads with failed checks and what they leave in doubt. Check-only replies list assessed files by directory, including clean files.
- The [comment guide](workflow/skills/playbooks/code-comments.md) keeps limits such as “for now” and “may” when agents shorten comments.
- The [writing guide](workflow/skills/playbooks/writing-human-facing-prose.md) asks agents to flag gaps in your notes, avoid making promises for you and put warnings at the start of irreversible steps in runbooks.
- `/goat-review` offers once to download the matching goat-flow version when it cannot find one. It asks first, installs nothing globally and never runs a copy supplied by a pull request. If you decline, it gives you the command to run before retrying.
- `/goat-review` answers PR bot comments only when you ask, and never takes that as permission to post.
- `/goat-review` can say YES when checks were not needed, passed elsewhere or were not approved, or when callers were searched only as text. It opens with the verdict, how much was reviewed and the checks. [Guide](docs/skills.md#goat-review)
- **BREAKING: `goat-flow review validate` rejects some reports saved by older versions.** They listed paths out of order, gave YES WITH CONDITIONS with unread changes, or lowered the verdict only because callers were searched as text. Run `/goat-review` again if you still need one.
- `/goat-critique` replies say what happened, every must-fix and optional change and what you need to do, usually in 200 words or fewer. The evidence is in the saved report. [Guide](docs/skills.md#goat-critique)
- `/goat-critique` follows your format or length limit for the whole reply, so JSON-only replies contain no extra text.
- `/goat-critique` offers to plan the fixes in stages with `/goat-plan` when there are more than five.
- `/goat-critique` lets you choose "Show the full report" when it could not save one, so the findings are not lost.
- `/goat-critique` offers "Start the plan" when a plan already covers the must-fix changes, so the same work is not done twice.
- `/goat-critique` asks every question as clickable multiple choice when your app supports it, including in planning interviews. For open choices, pick one alternative, both, neither or Skip, or type your own answer.
- `/goat-critique` finishes its report before asking you anything, then asks every question together. The reply says what it assumed for each open choice.
- `/goat-critique` leaves out any change that depends on a choice you skipped, even from a plan.
- `/goat-critique` asks nothing at the end when the report was saved and there is nothing to change or decide.
- `/goat-critique` starts without asking you to confirm the criteria or a comparison with a recent critique. It still asks when the target is unclear.
- `/goat-critique` runs `/goat-clarity` on its questions and final reply before you see them.
- `/goat-critique` leaves phase numbers, gate names and status codes out of chat.
- `/goat-critique` reviewers rate problems on one shared scale, from LOW to CRITICAL, with a stated meaning for each level. [Guide](docs/skills.md#goat-critique)
- `/goat-critique` gives two of its three reviewers the source files a plan names and up to two matching playbooks, such as the web UI guide for a UI plan. The third still reviews the work without them.
- `/goat-critique` no longer says CLEAN while a must-fix change is open. The verdict is at least CONCERNS.
- `/goat-critique` makes small, low-risk fixes straight away when your request also asks for them, such as "critique this plan, then fix it". Bigger changes still wait for your answer. If you also say "no questions", it makes every must-fix change that needs no approval.
- After a `/goat-critique`, "Make every change" includes the optional changes and "Make the must-fix changes" leaves them out.
- `/goat-critique` can change a protected file on one click when its reply named the file, what was checked and how to undo it. Otherwise it asks again.
- `/goat-critique` checks each edit after you choose, then tells you what changed, what could not be changed and what is left.
- `/goat-critique` checks a serious finding against the source again when its evidence fails, before listing it as an open question.
- `/goat-critique` brings disputes it cannot settle to you, and they do not set the verdict.
- `/goat-critique` follows "no questions" by listing open decisions with defaults, and "no edits" by writing no file. Either works alone.
- `/goat-critique` reviewers say when an input was missing or cut off, and the report marks that part as not assessed.
- `/goat-critique` reports nine pass or fail checks instead of a score out of 100, and adds a fact check when you ask about stale facts.
- The [release notes guide](workflow/skills/playbooks/release-notes.md) sets one GitHub release format with 3-10 one-line highlights, and adds a command to check drafts.
- The [test selection guide](workflow/skills/playbooks/test-selection.md) asks agents to name the wrong result each test would catch, and shows weak tests beside better ones.
- The [Gruff guide](workflow/skills/playbooks/gruff-code-quality.md) compares scanned file lists as well as counts, where the analyzer publishes them.
- The Gruff guide now asks agents to document flagged functions they add or change, including private helpers, and explain what an empty result means.
- The [Gitleaks](workflow/skills/playbooks/gitleaks.md), [Semgrep](workflow/skills/playbooks/semgrep.md) and [runtime evidence](workflow/skills/playbooks/passive-runtime-evidence.md) guides let an approved report or capture stay where it is. Agents never copy its secrets or raw output.
- The [security test guide](workflow/skills/playbooks/security-regression-testing.md) accepts records that a request was denied. CI-only scans no longer need a verified finding.
- The [skill trial guide](workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md) allows 20 tool calls for runs that must complete a task and five for runs that only decide.
- Agents open their own headless browser without asking when a task needs one. Using your Chrome still needs approval. [Guide](workflow/skills/playbooks/browser-use.md)
- One approval covers every page and retry when `gh` reads the same repository’s approved Dependabot alert data on `api.github.com`. [Guide](workflow/skills/playbooks/dependabot.md)
- Agents keep detailed records of [test](workflow/skills/playbooks/test-selection.md) and [comment](workflow/skills/playbooks/code-comments.md) changes only for reviews and audits, not for ordinary edits.
- When Playwright is missing, agents capture pages with browser-use and tell you, without stopping to ask. [Guide](workflow/skills/playbooks/page-capture.md)
- The [playbook index](workflow/skills/playbooks/README.md) groups guides by task and shows how to add your own.
- All `/goat-*` skills are told to check the playbook index for guides that match the files and tools in use, even when you do not name one.
- The [hooks README](workflow/hooks/README.md) is less than half as long. It starts with what each hook blocks, how to check it and how to turn it off. [Delivery history](workflow/hooks/delivery-history.md) has its own page.
- The [hook policy guide](workflow/skills/playbooks/hook-policy-testing.md) starts with why a command was blocked and what you can do about it.
- One [writing diagnostics guide](workflow/skills/playbooks/writing-diagnostics.md) replaces two. Upgrades delete unedited old copies and list instruction files that still name them.
- The [image guide](workflow/skills/playbooks/ai-image-creation.md) starts from what you asked for: a prompt, a review or an image. Agents trace bodies and buildings for parts that do not join or hold up, and follow new rules for reference images, sets and crops.
- The [actionlint guide](workflow/skills/playbooks/actionlint.md) also checks scripts in `run:` steps when ShellCheck or Pyflakes is installed.
- The [GIF guide](workflow/skills/playbooks/manual-test-gif.md) records pages at desktop width, so menus that small screens hide stay visible. Recording now needs Playwright 1.61 or later.
- The [agent instructions guide](workflow/skills/playbooks/agent-instruction-files.md) also covers Copilot and Antigravity, and lists the files each agent reads.
- The [review comments guide](workflow/skills/playbooks/answering-review-comments.md) shows how to fetch comments left on specific lines.
- `/goat-debug` can start from a symptom alone. It searches the project first and asks only for what it cannot find. [Guide](docs/skills.md#goat-debug)
- `/goat-debug` code tours no longer load the diagnosis reference, and compare current with expected behaviour only when an expectation exists.
- `/goat-debug` runs a test you name without asking, but only once if it is slow or uses the network or credentials. It still asks before production actions, changes to existing data and unclear effects. [Guide](docs/skills.md#goat-debug)
- `/goat-debug` says when a recent change introduced the bug.
- `/goat-qa` includes a flow diagram when you ask or when branching makes the steps hard to follow.
- `/goat-qa` testing plans list "Already covered" apart from "Safe to skip", naming the covering test and any required check still to run. [Guide](docs/skills.md#goat-qa)
- `/goat-qa` offers to write the tests it plans, including after an audit, and suggests `/goat-plan` only when the work needs several milestones. [Guide](docs/skills.md#goat-qa)
- `/goat-qa` testing plans point out tests that cover the wrong risks. They name who made the change and who tests it, without rating how independent they are.
- Agents can choose `/goat-qa` themselves when you ask to test a change by hand.
- `/goat-qa` gives skipped tests no coverage credit, and tests that only import or construct something no credit for behaviour.
- `/goat-qa` no longer waits for a yes on changes above 20 files or 3,000 lines, or on audits above 20 files. It covers the most important part, calls the result partial and names what it left out.
- `/goat-qa` pauses a review with a short reply covering the biggest testing gaps, what could break, the most useful check and what ran. Ask for the full evidence when you want it.
- `/goat-qa` manual test results open with Failed, Incomplete or Passed, and separate what to fix before shipping from what can wait. You can approve test scenarios from the chat reply. [Guide](docs/skills.md#goat-qa)
- `/goat-qa` screenshots and GIFs keep the window size the check used, so a layout that breaks at one size shows in the evidence. Without a tested size, screenshots use a desktop size of at least 1280×800.
- `/goat-qa` remembers captures you ask for when approving, such as `S2 with a GIF`. Files sit beside the results in `evidence/r1/`, `evidence/r2/` and so on. Two sessions testing the same scenarios each take their own round, so their evidence never mixes. [Guide](docs/skills.md#goat-qa)
- `/goat-qa` numbers the evidence on screenshots of failed scenarios and of passing ones you ask for. A footer gives the result, what was expected and what was seen. Without Python Playwright, the notes go in the report. [Guide](docs/skills.md#goat-qa)
- The [GIF guide](workflow/skills/playbooks/manual-test-gif.md) can save a still from the same run as the clip, so the test never runs twice for evidence. A passing check saves one only if you ask.
- `/goat-plan` links milestones to relevant project coding standards and playbooks and explains how they apply.
- `/goat-plan` saves plan files when you ask for a plan, including after a planning interview. Questions about approach, and plans you ask for in chat, save nothing. [Guide](docs/skills.md#goat-plan)
- `/goat-plan` tells you when its `goat-flow` command is missing and asks before downloading it. Work starts only after the plan check passes. It corrects totals that do not add up and tells you, and asks about any other error.
- `/goat-plan` checks each promised file before handoff. A request to verify an existing file needs no edit.
- `/goat-plan` ends planning with the saved paths and the next authorized step, or what blocks it. It no longer says it is ready to build when you only asked for a plan.
- `/goat-plan` records why active work is blocked, pauses the timer and stops without asking. Your request to resume counts as the approval to continue. Waiting for your answer only pauses the timer.
- `/goat-plan` can close a plan whose agreed answer is to change nothing, without ticking work that never ran.
- `/goat-plan` drops its word targets for milestones, tasks and progress entries. Line and heading limits no longer count the generated timing table.
- `/goat-plan` records learnings only after a failed check, a change of course or your request, not after every milestone.
- `goat-flow plans check` starts with active milestones, what can start and what must wait, including why work is blocked. Estimates and calibration follow. [Guide](docs/cli.md#goat-flow-plans-check-plan-path---strict---verbose---max-active-n---band-quantiles-lowhigh)
- `goat-flow plans check` lists individual calibration samples only with `--verbose`, and leaves the calibration summaries out until a milestone is complete.
- The plan total in `goat-flow plans check` leaves out abandoned milestones, as it already did for superseded and deferred ones.
- `goat-flow plans time start` puts a new Timing Receipt at the end of the milestone, below the objective and tasks. Existing receipts stay where they are.
- Agents no longer checkpoint after 15 turns. Context compaction still triggers one. Existing instruction files keep the old rule until you edit them.
- For a milestone with a forecast basis, `goat-flow plans check` prints corrected lines to paste when its range is missing, or its range or item count is wrong.
- `goat-flow stats --check` warns, without failing, from 14 days before `audit --harness` fails a lesson or footgun file for an old review.
- New installs let a build request continue after planning without an LGTM, and count required learning-loop entries as in scope.

### Removed

- **BREAKING** The Kilo CLI installer and uninstaller scripts are gone. Use `npm install -g @kilocode/cli` or `npm uninstall -g @kilocode/cli` and manage the LM Studio configuration separately.
- **BREAKING** The milestone reminder hook and `plans time select` and `release` commands are gone. [Start and stop the clock](docs/cli.md#start-and-stop-the-clock) directly. Upgrades keep existing receipts and remove reminder registrations and saved selections.
- goat-flow no longer installs `skill-playbook-authoring-sync.md`, which only helped its own maintainers. [Add your own playbook](workflow/skills/playbooks/README.md#add-your-own)

### Fixed

- Syncing or disabling a hook preserves custom registrations for scripts with the same name outside goat-flow’s hook folders.
- In Antigravity projects, installing, syncing or disabling a hook keeps commands you added inside a goat-flow entry.
- The dashboard’s UI debugging prompt asks for a screenshot or console output if the browser guide is missing.
- Setup instructions and dashboard prompts use the [browser guide](workflow/skills/playbooks/browser-use.md#availability-check) to find tools outside `PATH`. In existing projects, run `goat-flow upgrade .` with this release to update the guide. Then replace the `command -v` browser check in your agent instructions with a link to the Availability Check in `.goat-flow/skill-docs/playbooks/browser-use.md`.
- `/goat-security` starts a Quick review for uncommitted changes or a named folder. It distinguishes an empty checkout from an incomplete inventory and requires independent evidence before applying a policy from local edits. [Guide](docs/skills.md#goat-security)
- `/goat-security` rates severity separately from confidence and describes unproven Critical or High impact as a possibility.
- `goat-flow security run` stops promptly when you press Ctrl+C or a scan hits a limit while starting up. It could hang and leave the scanner running.
- If a security test passes before the fix, the [regression guide](workflow/skills/playbooks/security-regression-testing.md) now asks you to check the code path, test data and assertions.
- `/goat-review` reviews your uncommitted or unstaged edits when the project also holds untouched Windows scripts with CRLF line endings. It used to stop on the first one. [Guide](docs/cli.md#goat-flow-review-snapshot-request-file)
- `goat-flow review snapshot` gives the same fingerprint when reviewers list the same files, folders or area sample in a different order.
- `/goat-review` gives PARTIAL when selected changes went unread. A clean review of one file out of five used to get YES WITH CONDITIONS.
- `goat-flow review validate` prints the text that fixes three rejected-report errors: an evidence anchor with unescaped characters such as `<`, an unresolved finding with missing parts, and skipped checks without an accepted reason. It also refuses anchors with blank search text.
- `/goat-review` keeps a bug it proved when a second model could not check it. The report checker used to reject that unless the bug was marked "Unconfirmed".
- `/goat-review` offers a second model only when that model can read the exact code under review.
- `/goat-review` compares a pull request with that pull request's own base before trying a configured one.
- `goat-flow review validate` prints the scope labels to use when a report gets them wrong, including for a list of files. [Guide](docs/cli.md#goat-flow-review-validate-ledgervalidate-draftvalidate-input-file---output-path)
- `/goat-review` checks findings in PR review summaries even without inline comments and counts only distinct issues still present.
- `goat-flow review validate` rejects bot-comment counts in a report that says the comments could not be fetched.
- Reconnecting to a dashboard terminal, or returning to its project, no longer leaves a running session behind the loading screen. After a reconnect, Retry there would end it.
- A dashboard terminal no longer hides a running session behind a startup error that the agent only quoted. Retry there ended the session.
- After a long disconnect, a dashboard terminal shows the newest output and marks where older output was dropped. It used to lose the newest.
- `audit --harness` skips the JSON permission-rule check for agents without JSON settings. Codex used to get a pass for it.
- With default settings, `gruff-ts` 0.8.0 now reports 74 fewer missing parameter and return descriptions in `.goat-flow/hooks/`.
- Gruff resolves relative edits from the agent’s working folder and checks Copilot writes made with `create` and `str_replace_editor`.
- When a batch runs out of time, Gruff returns the finished findings and tells you how many files remain unchecked.
- Gruff no longer writes health markers through linked folders or files.
- `hooks verify` now fails when the end-of-turn hook rejects valid input. Text output explains why a check did not run.
- `hooks verify` reports the end-of-turn check as `incomplete` when a binary file was only checked for embedded secrets. It used to say `clean`.
- `audit` says that the command guard also checks file-tool requests in Copilot and Antigravity. It used to say they had no file-read protection.
- Audit and `--check-drift` no longer recommend Sync for outdated scripts used only by disabled hooks. They still report missing files that Sync can restore.
- A turn can now end during an unfinished Git merge. Each Stop gives one warning with the number of unmerged files. Secrets in those files and conflict markers elsewhere still block the turn. Text findings include the first matching line and ask the agent to preserve changes that may belong to someone else.
- Claude Code shows the guard's refusal reason on its own. `Policy unchecked:` explains what the guard could not read. Long commands report their segment count, and PowerShell refusals name the syntax that stopped inspection.
- The guard [protects saved logins](docs/guardrails.md#protected-files), in any letter case or with extra slashes, and `.p12` bundles. It also blocks `.env*` in common commands that read or copy files. It checks Copilot search paths and treats filenames such as `mkfs.md` as paths. A tool description can no longer change the reply format.
- Command guards allow [read-only checks](docs/guardrails.md#read-only-checks) with quoted variables in `gh api` paths, checks for `.env` and simple PowerShell field lists and filters.
- The `git stash` refusal explains how stashing can hide another session’s changes in a shared checkout.
- Command guards allow long quoted notes after safe file commands such as `mkdir`, and long data input to `redact` and review validation, when the heredoc ends the call.
- Command guards accept quoted reports with backticks sent through `npx --no -- @blundergoat/goat-flow@<version>`. Run that save as its own first-line command.
- Command guards block `parallel` from feeding targets to a recursive delete, as they already do for `xargs`.
- Command guards catch a recursive delete when its option is quoted or a folder name follows `--`, such as `rm '-rf' src`.
- Command guards let `tar` and `rsync` leave out protected files by name, such as `tar czf app.tgz --exclude=.env .`.
- Command guards catch commands hidden by a quoted shell name, brackets (including brackets around a heredoc), a comment ending in a backslash, a nested `case` list, a looked-up value or a value that holds several commands, such as `x=$(a; b)`. Examples are `(./gen.sh | bash)`, `(cat<server.key)` and `git -C $(git rev-parse --show-toplevel) push`.
- Command guards catch a command that follows quoted text with an apostrophe or a line break in it, such as `echo "it's" | rm -rf '/etc'`. They also stop refusing some harmless commands after such text.
- Command guards check the commands a heredoc runs after an apostrophe or `#`, such as `Don't run $(git push)` under `<<EOF`. To keep that as plain text, write `<<'EOF'`.
- Command guards allow downloads into a checksum.
- Command guards find the command after `env` or `sudo` when a setting has an unusual name or an option is quoted, such as `env A-b=1 rm -rf /` or `sudo "-n" git push`. They also read quoted options after `time`, `command`, `builtin` and `nohup`. All of these used to pass unchecked.
- Command guards refuse a Git command after `export` sets a Git configuration variable through a partly computed name, such as `export "${n}GLOBAL=file"`.
- Command guards allow PowerShell output piped into a Bash filter, such as `powershell -Command "Get-Date" | grep '[0-9]'`.
- The end-of-turn check finds a credential beside a changed file that it cannot open, or in a file with a name such as `:memory:`. It names the file it could not open.
- A turn can end after you update a text file marked `binary` or `-diff` in `.gitattributes`, or remove a stray NUL byte. Clean text in such a file used to block every turn.
- In Claude Code, a missing or broken end-of-turn scanner file blocks once, then the turn ends with a warning. It used to block every time.
- `goat-flow stats --check` and `audit --harness` reject a `last_reviewed` date that does not exist or is over a day in the future. Correct the date to clear it.
- `goat-flow audit --check-content` no longer tells you to replace an old goat-flow guide that you marked as your own.
- `stats --check` and `audit --check-content` no longer report a bare `build.sh` or `app.mjs` as missing. They already skipped names such as `app.ts`.
- `goat-flow audit` no longer reports a shared rule as missing when it wraps across lines in one instruction file.
- Gruff follows moved files through later edits and checks a replacement created at the old path. It also recognizes supported `.mts` and `.cts` edits.
- The [browser-use guide](workflow/skills/playbooks/browser-use.md) finds `browser-use` and `browser-use-python` when PATH misses their folder.
- The [page-capture guide](workflow/skills/playbooks/page-capture.md) uses your own Python for the capture when `browser-use-python` cannot import Playwright.
- The browser-use guide works with browser-use 1.0.12. Its version check used to report that release as unsupported.
- The [skill reference guide](workflow/skills/reference/README.md) names the settings that change the shared preamble and conventions paths. It used to name one that goat-flow ignores.
- The [observability guide](workflow/skills/playbooks/observability.md) recommends a log inside the active span. OpenTelemetry no longer advises span events for new code.
- The [guide to writing agent instructions](workflow/skills/playbooks/writing-agent-facing-instructions.md) asks for skill descriptions that say only when to use the skill, as the other guides do. Log samples in the observability guide use `exception.type`.
- The [changelog guide](workflow/skills/playbooks/changelog.md) finds long entries under `## [Unreleased]` and linked versions, in `*` lists and in files with Windows line endings.
- `goat-flow upgrade` lists instruction, script, workflow and `package.json` lines that still name a removed file. Only `install` did.
- `goat-flow install` no longer tells you to replace lines that name an old guide you marked as your own.
- `goat-flow setup` prompts preview the install first. They name Markdown you added to a goat skill's `references/` folder before any install command can delete it.
- `install --dry-run` and `audit` name Markdown you added to a goat skill's `references/` folder, which `install` deletes, and say how to keep it. For a folder it cannot read, `audit` lists what to check.
- The [Gruff guide](workflow/skills/playbooks/gruff-code-quality.md#baselines-and-reports) saves a baseline as `gruff-baseline.json`, which Gruff loads by itself. Rename an old `.gruff-baseline.json`.
- Browser tool installers stop under `sudo` with exit `2` instead of installing into root's home folder.
- Stop blocks merge conflicts and literal config-file passwords in staged text that Git treats as binary, such as files marked `-diff`.
- Stop blocks a merge conflict beside a heading underlined with `=======`. A new opening and closing marker now block even without a separator.
- Stop finds literal passwords in config files whose names contain a space together with a quote, backslash or tab.
- `goat-flow plans time` keeps notes you write in the Timing Receipt section. Starting or stopping the clock used to delete them. Tables and commands you add there no longer stop the clock from working.
- `goat-flow plans check --strict` rejects a checklist item in the Timing Receipt section, where no other check counts it. Put it under its own `##` heading.
- `goat-flow plans time stop --finalize` updates an `Actual:` that shares the estimate line. It used to add a second one, which failed the strict check.
- `goat-flow plans time` keeps Windows line endings. It used to save its own lines with Unix ones.
- `goat-flow plans time` handles emoji in comments and code examples. It used to insert the receipt in the middle of a line, then refuse to stop the clock.
- `goat-flow plans time` changes nothing when an unclosed code fence or HTML comment would hide the receipt, or when a receipt row has lost its opening or closing pipe.
- `goat-flow plans time start` reopens a finished receipt that has an HTML comment beside its state or totals. It used to call the receipt invalid.
- `goat-flow plans check` no longer runs terminal codes pasted into an `Actual:` explanation, a `Status:`, an estimate or a forecast. They could recolour or reorder the report. Errors now spell them out.
- `goat-flow plans check` shows recorded time on milestones that have no estimate. It used to leave them out of the report.
- `goat-flow plans check` says "no matching section" when a milestone has only one plain-language summary. It used to blame an old heading that was not there.
- `goat-flow plans check` accepts correct forecasts it used to reject by a minute, such as 25 items at 2.30 minutes each. The corrected lines it prints now match.
- `goat-flow plans check` rejects a forecast basis or range that has no `Effort estimate:` line. It used to pass such a milestone as an older plan.
- `goat-flow plans check` no longer asks for a forecast basis that is already in the file. It did this beside fixed proof time when the estimate was missing, or when the estimate or basis could not be read.
- New installs no longer get a stop rule that reads backwards. If your instruction file says "Never: Freeze writes if interrupted", change it to "Do not keep writing after an interruption".

## v1.22.0 - 2026-12-19

### Added

- `/goat-security` can use Semgrep CE and Gitleaks offline on Linux and WSL2 without an account or code upload. Use `goat-flow security` to preview a scan, approve it and save reviewed results. [Guide](docs/cli.md#goat-flow-security-toolspreviewrunimportreportcompare-path)
- Gitleaks checks files and Git history for leaked credentials with separate approval for each scan. Reviewers use the reported location and independent evidence without reading the flagged text. Saved reports put rotation or revocation first for confirmed credentials.
- On macOS and Windows, use `goat-flow security import` to read JSON reports from either scanner. Imports require neither scanner and stay marked `UNVERIFIED`.
- When you ask for a fix after `/goat-security` verifies a finding, the agent tests permitted and refused actions and checks for unintended changes. It reports local results separately from deployment and retesting in the affected environment. [Guide](workflow/skills/playbooks/security-regression-testing.md)
- `/goat-security` can review HAR files, test traces and ZAP reports you already produced. It never crawls or attacks your application, and it keeps cookies, tokens and request bodies out of chat and reports. [Guide](docs/skills.md#goat-security)
- `/goat-security` can review a Dependabot alert or queue, flag missing evidence and draft dismissal recommendations. You decide what to change in GitHub. [Guide](workflow/skills/playbooks/dependabot.md)
- `/goat-security` can prepare a confidential handoff for external vulnerability reports and draft separate replies for your review without sending them. [Guide](workflow/skills/playbooks/vulnerability-report-triage.md)
- For a suspected incident, `/goat-security` can prepare a private handoff showing what’s known, what still needs checking and who can decide whether recovery is complete. [Guide](workflow/skills/playbooks/security-incident-handoff.md)
- `goat-flow security compare .` shows which leads a later scan still reports, which may have moved and which it can’t match reliably. Only comparable, complete scans you approved can mark a lead `not-reported`. That result doesn’t prove a fix. [Guide](docs/cli.md#goat-flow-security-toolspreviewrunimportreportcompare-path)
- The security testing playbook now covers optional CI scans that report leads without blocking merges and treat a failed scan as a broken check, not a clean result. goat-flow adds no CI job. [Guide](workflow/skills/playbooks/security-regression-testing.md#opt-in-ci-checks)
- Setup now tells you that goat-flow works without Semgrep CE and Gitleaks, and points to a new Optional tools guide. The guide lists the supported versions and explains how to install, update or skip each tool, all without an account. When a scanner is missing or its version is unsupported, `goat-flow security` says what will be skipped and shows your version beside the supported range. [Guide](workflow/skills/playbooks/README.md#optional-tools)
- Agents get a guide for checking GitHub Actions workflows before you push. It runs actionlint only if you already have it, only on the files in scope and without starting ShellCheck or Pyflakes. Without actionlint, the agent reviews the workflow by hand and says what it could not check. [Guide](workflow/skills/playbooks/actionlint.md)
- `goat-flow events tail` shows which settings files hook registration wrote during installs, upgrades, Sync and toggles. The `hook.registration` history can have gaps and cannot prove who approved a change.
- Ask your agent to check `AGENTS.md` and `CLAUDE.md` for stale commands, conflicting permissions and missing project links. The [guide](workflow/skills/playbooks/agent-instruction-files.md) also works when you use just one of these files.
- Open [Instruction Evaluator](docs/dashboard.md#instruction-evaluator) under **Managers** to find missing npm scripts and conflicting permissions in the project’s root `AGENTS.md` and `CLAUDE.md`. Check coverage alongside the score, then edit and copy a review prompt for your agent.
- Ask for ticket notes at kick-off, during development, at walk-through or after deployment. You can also turn a saved review into a draft comment that keeps the original verdict. [Guide](workflow/skills/playbooks/ticket-notes.md)

### Changed

- **BREAKING: `goat-flow redact --output` now requires hard links.** This keeps unfinished files private. On filesystems without hard links, omit `--output` to read the scrubbed text on stdout. Saving with `goat-flow security report` also requires hard links.
- `/goat-security` now asks reviewers to check whether access controls share a single point of failure and to verify service health separately from credential retirement.
- Stop lets the turn finish with a warning when all binary checks finish without findings and only full-text coverage is missing. The result stays `incomplete`. Other coverage gaps still block the turn.
- Audit and the Hooks page flag edited launcher commands and tell you to review local changes before Sync replaces them.
- The Hooks page labels delivery checks from earlier builds. Current Windows and WSL delivery remains unverified for Claude, Codex, Antigravity and Copilot.
- `/goat-qa` names who ran earlier checks and the current tests, records the browser mode and gives a next step for each untested item. Requested screenshots of passing rows highlight the evidence and the results explain what each image shows.
- `/goat-qa` shows the full viewport and a sanitized page URL for each failure screenshot.
- `/goat-qa` gives unexecuted plans no coverage credit and reports cancelled tests separately from skips.
- `/goat-review` distinguishes a spec comparison you skipped from one it could not run.

### Fixed

- Antigravity Gruff recovers queued edits after an interruption. If an edit expires, the conversation that made it gets a warning.
- Stop counts each repository once and limits retries after repeated infrastructure failures, even if another repository finished its binary checks.
- Run Sync to remove the retired `MultiEdit` trigger from existing Claude milestone reminders. New registrations already omit it.
- For agents limited to script checks, audit now points to the native secret-path rule instead of a retired Bash helper.
- The setup quality prompt now asks agents to check BAD/GOOD examples only when the instruction file includes them.
- When `goat-flow quality history` finds no reports, the suggested command keeps your agent and mode filters and shows `<project>` in place of `.`.
- On Windows, `goat-flow install` and `goat-flow setup --apply` for a WSL project opened through `\\wsl.localhost` stop before changing any files when they need to create a file you own, and tell you to run goat-flow inside WSL. Previously a first install wrote the shared docs, then failed and left the project without hooks.

### Security

- On Windows, Stop reads staged files directly from Git without writing a temporary copy. On POSIX systems, including WSL, Stop uses a private temporary directory and cleans up only copies it owns.

## v1.21.0 - 2026-12-12

### Added

- `goat-flow upgrade .` reviews all enrolled agents together. Type Y, answer your coding agent or apply from the dashboard. It identifies receipt-only repairs and warns about local edits and replacements without an install baseline. Inherited decisions guides with unknown content require separate adoption. [Guide](docs/cli.md#goat-flow-upgrade-path---format-textjson)
- Antigravity CLI can resume once to address post-turn safety findings. Enable Gruff to receive feedback on the next invocation in the same conversation, or select a milestone by conversation ID to receive clock reminders.

### Changed

- `/goat-qa` keeps earlier manual test results: a re-test writes `SCENARIOS_TESTED_r2.md`, then `SCENARIOS_TESTED_r3.md`, instead of overwriting `SCENARIOS_TESTED.md`. Each round records its approved scenarios.
- `/goat-qa` shows setup in short, labelled bullets and lists numbered steps with expected results so testers can review scenarios before approval.
- `/goat-clarity` replaces em dashes with spaced hyphens only in sentences it edits or you select for punctuation cleanup. It preserves quotations and code.
- The install menu explains that Yes can discard local edits to conflicting managed files. Return or No keeps those edits.
- In Claude Code projects, the Hooks page shows each enabled hook as `scenario unverified` and `audit` warns about hook coverage until `goat-flow hooks verify . --agent claude --scenario all --trusted-target` passes. Fresh Windows and WSL captures with Claude Code 2.1.346 cover both policy hooks, Gruff, Stop and milestone reminders. [Coverage and limits](workflow/hooks/delivery-history.md#windows-and-wsl-delivery-captures)

### Fixed

- When you retry an interrupted upgrade, `goat-flow upgrade .` still includes agents identified only by older install records.
- `install` keeps Claude deny rules you restored after migrating to 1.17.0 or later.
- **Sync official hooks** recognizes unchanged hooks from older install records. It tells you when a retired hook with local edits will stop running and keeps the file on disk.
- `install --dry-run` with `--force`, `--force-managed` or `--force-path` now reports conflicts that apply would replace as a warning, not `blocked`.
- The dashboard Projects view no longer logs a console error for a project without saved aliases.
- The Gruff edit hook skips untracked files that Git ignores, even when an agent names them, and still checks eligible files in the same edit.
- The Gruff edit hook runs the TypeScript launcher declared by the package and names the selected analyzer when its language differs from the file's. If `hooks.gruff-code-quality.binaries.ts` points to `node_modules/@blundergoat/gruff-ts/bin/gruff-ts`, set it to `node_modules/.bin/gruff-ts` or remove the override to use discovery.
- `audit` now checks the installed Stop hook in Antigravity projects. Gruff reports missing edit paths and still checks the other files in the conversation.
- You can install goat-flow on a new project after syncing or toggling hooks. Projects with pre-1.0 skills and no config must install 1.18.0 first.
- `setup` and the config version audit now recommend installing 1.18.0 first for projects older than 1.16.0.
- `audit --check-content` compares release counts with goat-flow snapshots only in the goat-flow checkout.
- The gitignore audit recommends an install preview and explains how to preserve local edits to `.goat-flow/.gitignore`.
- In Codex and Antigravity projects, the Hooks page shows `verified on an earlier build` for both shell policy hooks, Gruff, Stop and milestone reminders. `hooks verify` checks the installed handlers. Confirming delivery on this build requires fresh Windows and WSL captures. [Coverage and limits](workflow/hooks/delivery-history.md#windows-and-wsl-delivery-captures)
- Harness assessments in consumer projects use the matching npm release for `audit` and `stats` without requiring a goat-flow source checkout.
- Skill quality reports now credit verification checklists and direct requests for supporting evidence in playbooks.
- `install` keeps a guard switched off under a retired name such as `guard-destructive-shell`. It used to stop with `Policy configuration is invalid or unavailable`. With no saved `deny-git-mutations` choice, the Git guard is saved off too.
- `upgrade` warns when it will save a running Git guard off because `deny-git-mutations` has no saved choice and `deny-dangerous` is off. When no policy file changes, the warning gives the `hooks enable` command that keeps the guard on.
- `install` and `upgrade` name the hook config file when its invalid JSON stops them from adding Git protection.
- `install` leaves a hand-formatted provider settings file as it is when no hook registration changed. It used to reprint the file.

### Security

- When Codex sends built-in GitHub connector calls to **Deny Git and GitHub writes**, the hook allows only reviewed reads and blocks writes, including comments. Live delivery of connector calls remains unverified. For a Bash-only registration, run `goat-flow hooks sync .` with the updated CLI and start a new trusted session. [Hook coverage](workflow/hooks/README.md#codex-permissions)

## v1.20.0 - 2026-12-10

### Added

- `/goat-qa` replays recorded failures and flags PR checkout mismatches. Fixes without a reproduction stay unverified. Approve `SCENARIOS_PLAN.md` rows with `all`, `musts`, or row IDs. QA runs only approved scenarios and writes `SCENARIOS_TESTED.md`. [QA guide](docs/skills.md#goat-qa)
- `scripts/install-browser-tools.ps1` sets up browser-use, Playwright Chromium, and ffmpeg on native Windows. Browser QA can record GIFs or save screenshots and `meta.json` in a plan’s `evidence/` folder.
- `/goat-critique` interviews before planning or checks plans for stale facts. `/goat-review` rechecks fixes and keeps open defect IDs.
- `install --dry-run` previews writes, permissions, and retired hook registrations. Install retries keep the backup in `.goat-flow/state/install-before-upgrade/`. [Upgrade guide](docs/cli.md#upgrading-to-1200)
- Print a review fingerprint with `goat-flow review snapshot --fingerprint-only`.

### Changed

- **BREAKING: Gruff requires the hook protocol.** Upgrade to gruff-ts 0.3.2, gruff-go 0.3.0, gruff-py 0.3.1, gruff-rs 0.3.0, or gruff-php 0.3.1 or later. The `analyse` fallback is gone.
- **BREAKING: Stopping a milestone span over two hours exits 2.** Use `--confirm-long-span` to record it or `--discard-open` to discard it.
- **BREAKING: `--force-path <path>` can delete an edited retired hook.** Once the last provider switches, install deletes the file if it matches the preview. Use `--force-managed` to switch registrations and keep it.
- **BREAKING: Standard `/goat-qa` runs existing checks by default.** Ask for analysis only to skip checks, browser journeys, and fix replay.
- **BREAKING: `scripts/install-browser-tools.sh` drops `--force` (exit 2).** Reruns rebuild the venv and replace `browser-use` and `browser-use-python` wrappers.
- **BREAKING: `quality --mode process` and `--mode skills` require a goat-flow checkout.** Elsewhere they exit 2. Use `--mode agent-setup` or `--mode harness`.
- Gruff focuses on the current Claude edit, even in a file with earlier changes.
- Older Windows and WSL hook captures show `verified on an earlier build`. Codex keeps its stale-capture warning.

### Removed

- **BREAKING: Contextual forecasts are retired.** `plans check` reads live checklists and `plans export` drops `forecastContext`. Keep archived records in their original milestones and use `Forecast basis:` and `Forecast range:`.
- **BREAKING: Rate drift no longer triggers reforecast advice.** Reforecast when scope changes. Scripts can read the `work-unit calibration:` line.
- **BREAKING: Remove `--untrusted-target` from scripts.** `audit`, `setup`, `quality`, and `hooks verify` default to static inspection. Deprecated in 1.16.0.

### Security

- On Windows, Codex and Antigravity block destructive PowerShell commands and execution policy changes to `Unrestricted` or `Bypass`. Policy hooks inspect commands in Claude WebSocket `Monitor` requests. The launcher blocks when a policy guard is unavailable in timing mode. Run `goat-flow hooks sync`.

### Fixed

- Hook audit ignores custom registrations and formatting.
- Install and hook status report Git errors during project discovery.
- Quality prompts and QA checks use the selected project. Page capture reports HTTP 4xx and 5xx as failures.

## v1.19.0 - 2026-11-22

### Added

- Clarity compares substantial prose edits with their sources to catch lost claims and unsupported additions. Instruction audit warns about ambiguous checkbox reminders, agent commit or push instructions, and retired Bash self-tests.

### Changed

- **BREAKING: Node 20.12.0 is the new minimum.** Upgrade from 20.11.0 before installing or running this release.
- **BREAKING: Direct upgrades start at 1.16.0.** From an earlier release, install 1.18.0 first, then 1.19.0. Downgrades to Bash-based releases are unsupported.
- Hooks now run on Node. After upgrading, restart your agent and switch project instructions to the [Node self-tests](docs/guardrails.md#verification). Claude and Codex Stop hooks default to 4 MiB per whole file. Override with `GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES`.
- On Windows and WSL, live runs confirmed that Claude received Gruff and Stop replies and Copilot received Gruff replies. Policy hooks and all Codex hooks had stale captures. Linux and macOS passed compatibility checks only. [Capture matrix](workflow/hooks/delivery-history.md#windows-and-wsl-delivery-captures)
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
