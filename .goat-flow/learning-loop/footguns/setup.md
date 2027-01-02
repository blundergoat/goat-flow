---
category: setup
last_reviewed: 2027-01-02
---

## Footgun: An interrupted upgrade can lose an agent before its first receipt

**Status:** active | **Created:** 2026-12-13 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Test upgrade retries with agents identified only by older install records. Check their files and receipts before accepting a current verdict.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Severity:** CORRECTNESS

**Prevention:** Use the installer's migration evidence to rebuild the list of agents. Before the first receipt, a remaining per-agent record can identify an agent even when a newer version won every shared file. Only the installer can verify the files and save a receipt.

**Symptoms:** After the Codex skill write failed, the retry upgraded Claude alone and exited 0. The next preview reported `current` while Codex still had the 1.16.0 skill. An earlier interruption during marker publication left the retry with no agents. Checking shared history alone also missed Antigravity when Codex 1.16.0 superseded its 1.15.1 skill.

**Why it happens:** `src/cli/managed-setup-preview.ts` (`prepareManagedInstallStateForApply`) publishes the shared record before the markers. `src/cli/upgrade-apply.ts` (`installReviewedAgents`) verifies each agent later. Hook registrations can hide the gap in tests.

**Evidence:** `src/cli/upgrade-preview.ts` (`enrolledAgents`) uses `managedInstallMigratedAgents` from `src/cli/managed-setup-preview.ts`. `test/integration/setup-install-upgrade.test.ts` (search: `keeps record-only agents on retry`) interrupts both writes and checks the retry list, verified receipts and shared skill bytes.

---

## Footgun: Repository mirror syncs leave stale install hashes behind

**Status:** active | **Created:** 2026-11-03 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Compare this repository's installed hook mirrors with the canonical `workflow/` bytes before trusting hash-gated cleanup to remove them.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Severity:** INTEGRATION

**Prevention:** After copying a file from `workflow/` into an installed mirror by hand, run `npm run refresh:install-records`. Before retiring a shipped file, check each installed mirror against the canonical file at `HEAD` and against its saved hash. A mirror that matches `HEAD` but not its saved hash was copied by a repository sync step, not edited by a person; remove it with an approved tracked deletion instead of waiting for the installer.
**Enforced-by:** `scripts/bump-version.sh` (search: `refresh-install-records.mjs`) re-records the hashes after its own copies; `test/unit/managed-setup-refresh.test.ts` (search: `re-records a synced template copy`) checks that a synced copy is re-recorded and an edited copy is not. A copy made outside the bump script is not covered.

**Symptoms:** An installer dry run in this repository planned to remove only 4 of 10 retired hook copies. It kept the other 6 as edited or unclassified bytes, although all 10 matched the canonical files exactly.

**Why it happens:** `src/cli/installer/retired-runtime.ts` (search: `A filename alone never authorizes removal`) removes a retired file only when its bytes match the hash saved in `.goat-flow/state/install/managed.json`. `scripts/bump-version.sh` (search: `Syncing installed mirrors`) refreshes the installed mirrors with `cp`, and until 2026-12-04 nothing wrote that state file afterwards, so its hashes kept describing older bytes. A hand copy still leaves them stale. Consumer installs record hashes as they write, so this drift belongs to repositories that sync their own mirrors.

**Evidence:** Measured 2026-11-03: the saved hash for the retired `deny-dangerous.sh` matched an earlier commit's bytes, while the installed copy matched the canonical file at `HEAD`; the dry run listed six such copies as `preserve`. Measured 2026-12-04: 75 files per agent matched their template while the state file recorded an older hash; one refresh re-recorded 123 rows and left none.

---

## Footgun: Raw JSON matching misses quoted runtime dependencies

**Status:** active | **Created:** 2026-10-23 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Decode provider JSON before checking commands for retired runtime dependencies.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Severity:** SECURITY

**Prevention:** Inspect parsed command strings. Preserve dependencies when provider configuration cannot be read safely; malformed JSON is not evidence that a dependency is unused.

**Evidence:** `src/cli/installer/retired-runtime.ts` (`retiredRegistrationConfigs`, `containsRetiredRuntime`; formerly `hasRetiredRegistration`) previously searched serialized JSON. A command with a quoted script path was missed because JSON inserted a backslash before its closing quote. `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `keeps registrations and dependencies while a runtime customization awaits migration consent`) now retains the quoted command and its dependencies until review.

## Footgun: Non-exclusive staging copies follow a raced payload symlink

**Status:** active | **Created:** 2026-10-23 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Create staged copy payloads exclusively and validate their file type before publication.
**Trigger phase:** ACT | **Caught at:** VERIFY
**Severity:** SECURITY

**Prevention:** Use `COPYFILE_EXCL` when copying into a new staging payload, reject non-regular or multiply linked payloads before publication, and check the staging directory identity before cleanup. A random private staging directory does not make a later non-exclusive copy safe.

**Evidence:** A controlled fixture inserted a payload symlink immediately before `copyFileSync`; the default copy overwrote the separate target file. `src/cli/installer/atomic-files.ts` (search: `constants.COPYFILE_EXCL`, `stagingIdentity`) now refuses that copy. `test/integration/setup-install-atomic-staging.test.ts` (search: `refuses a raced payload symlink without overwriting its target`) verifies both the destination and the symlink target retain their original bytes, with no staging residue.


## Footgun: A preview-layer classification change is inert until apply consumes the decision

**Status:** active | **Created:** 2026-08-15 | **Evidence:** ACTUAL_MEASURED
**Incident count:** 5 | **Latest occurrence:** 2026-12-07

**Prevention:** When changing what a preview row means, follow the decision to the code that writes the file. The change is done only when `src/cli/install-command.ts` (search: `preservePaths: installPreview.files`) passes the per-path decision and `src/cli/installer/apply.ts` (search: `preserved.has(destination)`) honours it at the write. Prove it with an integration fixture that runs the public CLI and asserts on target bytes, in the shape of `test/integration/setup-install-upgrade-1150.test.ts` (search: `the upgrade must preserve project content under an unchanged template`). Never classify the path again in the writer; one decision, passed along, is the rule for this surface.

**Symptoms:** Dry-run shows the new row, the verdict and exit code change, and the user's file is still overwritten. Every classifier unit test passes, and typecheck reports nothing.

**Why it happens:** Preview classification, admission, and authority run before the write and in separate modules from it. Nothing in the type system, the linter, or a classifier unit test checks that the writer uses the decision. In the original failure the writer was a Bash script, so the two halves did not even share a language.

**Evidence:** While implementing the 1.16.0 `local-preserved` rule on 2026-08-15, `classifyManagedSetupFile` changed and `install` exited 0, but the retired Bash installer still replaced every system-owned destination. The fix was a decision channel: `src/cli/install-command.ts` (search: `preservePaths: installPreview.files`) now passes those per-row decisions to `applyInstaller`; `src/cli/installer/apply.ts` (search: `preserved.has(destination)`) honors them at the write. The retired Bash installer used the same decision channel as flags.

**Reporting recurrence 2026-10-09 (ACTUAL_MEASURED):** Closing output must distinguish requested state from completed writes across the same boundary. The summary fixture initially inferred registration removal from a disabled deny choice, but the installer retained its neutral registration. `scripts/generate-managed-hook-desired-state.mjs` (search: `retainRegistrationWhenDisabled`) publishes that retention contract; Stop registration does not have that retention. A non-Git fixture also lacked a Stop registration before apply, so absence afterward could not prove removal. `test/integration/setup-install-upgrade-summary.test.ts` (search: `names replaced local content and disabled registration removals after verification`) now establishes the initial registration in a Git fixture, verifies actual Stop removal and deny retention, and couples the closing output to target bytes. `src/cli/install-summary.ts` (search: `completedHookChanges`) compares registry readings before and after apply rather than treating preview edit phrases or flags as results. For failure injection, ensure a changed baseline or missing selected receipt reaches the required write: preservable local edits and identical state bytes legitimately skip those failure boundaries.

**Claim recurrence 2026-11-28 (ACTUAL_MEASURED):** The PR #71 fix initially let a preserved retired symlink through admission, but the public installer still requested a write claim for the path and refused the install. Use the same preserved-retirement predicate for admission and the claim set. Verify the ordinary install preserves the link and that explicit force still fails. Evidence: `src/cli/managed-setup-admission.ts` (search: `isPreservedRetiredPath`), `src/cli/install-command.ts` (search: `acquireManagedInstallClaims`), and `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `preserves a retired playbook symlink`).

**Apply recurrence 2026-11-28 (ACTUAL_MEASURED):** A hard-linked retired playbook passed admission but stopped the public installer during cleanup. Apply recognized symlinks separately and still ran write-target validation on hard links. Keep unsafe or unreadable retired files when cleanup inspects them. Evidence: `src/cli/installer/apply.ts` (search: `retireOldPlaybook`) and `test/integration/setup-install-retired-runtime-cleanup.test.ts` (search: `preserves a hard-linked retired playbook`).

**Audit recurrence 2026-12-07 (ACTUAL_MEASURED):** The 2026-10-09 fix corrected the closing summary, but the Copilot drift check and the install preview still read a disabled deny choice as removal. In issue #72, turning a policy off made the audit report drift on the hook file that install and `hooks sync` had just written, and the preview announced registration removals that install never made. A reader that predicts or checks a registration takes the decision from the writer's own rule, `deriveManagedHookDesiredState` in `src/cli/server/agent-hook-writer.ts`, never from the saved choice alone. Prove it with a fixture whose hook file the writer produced. Evidence: `src/cli/audit/check-drift-hooks.ts` (search: `applyExplicitHookToggle`), `src/cli/install-command.ts` (search: `hookRegistrationIsAllowed`), `test/integration/audit-drift-checkdrift-hook-templates.test.ts` (search: `accepts the retained Copilot row of a disabled`) and `test/integration/setup-install-preview.test.ts` (search: `previews no removal of an enrolled provider's disabled Git policy row`).

## Footgun: Optional-hook agent profiles break when installer treats hooks as universal

**Status:** active | **Created:** 2026-05-24 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Installer profile validation requires `skills_dir` for every agent, but hook fields only when a hook-related destination is present. Do not fix a hookless-agent failure by removing the agent from round-trip coverage; that hides installer regressions for future capability-limited profiles.

**Symptoms:** The installer round-trip test fails for a valid agent profile that has no project-local hook mechanism yet. PR #44 hit this in `test/integration/audit-drift-checkdrift-installer-round-trip-fixture.test.ts` (search: `install for ${agentId} should pass`) when Antigravity was temporarily modelled as hookless.

**Why it happens:** `workflow/manifest.json` allows agents without project-local hook fields, but the Bash installer once required `hooks_dir` and `deny_hook` for every profile, so "no hook mechanism documented yet" looked like a corrupt profile.

**Evidence:** `src/cli/manifest/types.ts` (search: `upstream runtime has no documented project-local hook wiring`) documents optional `deny_mechanism` and `hook_events`; `src/cli/installer/apply.ts` (search: `function copyManifestTemplates`) copies the hook group separately from skills and references; the round-trip test above keeps every manifest agent in coverage.

## Footgun: New-harness contributions can bypass the manifest-driven installer and modify shared core surfaces

**Status:** active | **Created:** 2026-05-26 | **Evidence:** OBSERVED

**Prevention:**
1. Add a harness in two places, or `--agent <id>` rejects it: its ID in `src/cli/types.ts` (search: `export const KNOWN_AGENT_IDS`) and its `workflow/manifest.json` agent entry. ADR-020 explains the pair. Then add its hook config in `workflow/hooks/agent-config/` when hooks are supported, registration of any new instruction file in `scripts/check-instruction-parity.mjs` `LIVE_FILES`, then `node --import tsx src/cli/cli.ts install <temp-dir> --agent <id>` and a parity run.
2. Reject a PR that forks a shared instruction file (`AGENTS.md`, `CLAUDE.md`) or hardcodes a harness-specific branch inside the installer (`src/cli/installer/apply.ts`). "I need a separate file" is the wrong fix.
3. Before merging any new harness, run `scripts/check-path-integrity.sh` and `scripts/check-instruction-parity.mjs`.

**Symptoms:** A PR copies skill files into a new `.harness-x/` directory, hand-edits an instruction file, or patches the installer with a harness-specific branch. It works on the proposer's machine and creates a divergent install surface that no parity check defends.

**Why it happens:** The per-harness model is invisible to a first-time contributor: the manifest declares each agent's `skills_dir`, `hooks_dir`, `hook_config_file`, and `local_pattern`; the installer reads it and writes mirrors; the parity script enforces shared sections. No document walks that path, so contributors reach for the direct mechanism.

**Evidence:**
- `workflow/manifest.json` (search: `"agents"`) declares every supported agent; `src/cli/installer/apply.ts` (search: `manifest.agents[options.agent]`) writes the selected agent's mirrors from it; `scripts/check-instruction-parity.mjs` (search: `LIVE_FILES`) enforces shared sections only for registered files.
- `scripts/installers/*.sh` install the agent CLIs themselves and never call the goat-flow installer, so they are not where a harness is added.
- External corroboration: obra/superpowers PR #1586 ("feat: add DeepSeek TUI harness support") was closed for bypassing the plugin install mechanism and turning a symlinked `AGENTS.md` into a file.

---

## Footgun: The installer integration helpers report a spawn timeout as a content assertion failure

**Status:** active | **Created:** 2026-09-08 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a wall of failing `setup-install-agent-matrix` cases is a regression in the bytes you just changed. Check each case's `status` and time one installer run before diagnosing the content; on a slow host every case that spawned a child can time out, and none of those is about your change.
**Trigger phase:** VERIFY

**Prevention:**
1. When `setup-install-*` cases fail, read `status` and `error` before diagnosing content, and check which helper ran. A timeout needs a child process and gives `status: null`.
   - `runCliInstaller` always spawns the CLI and allows 120 seconds on Windows and 30 elsewhere. Copied-package fixtures must retain that platform budget. `test/integration/setup-install.helpers.ts` (search: `process.platform === "win32" ? 120_000 : 30_000`).
   - `runNodeInstaller` calls the writer in the test's own process, so a failure is `status: 1` with the writer's message in `stderr`, not a timeout. It spawns a child with a fixed 30-second limit only when the fixture passes environment overrides: `test/integration/setup-install.helpers.ts` (search: `Object.keys(environment).length > 0`).
2. Time one install directly before blaming a diff: `node --import tsx src/cli/cli.ts install <temp-dir> --agent claude`. A run near or above the limit explains only the cases that returned `status: null`. A case with `status: 1` failed for its own reason, so read its message.
3. Do not treat these suites as a gate for a guidance-text change on a slow host. They belong to the `slow` group, which `npm run test:slow` runs single-concurrency after a build; the `fast` group is the default `npm test`.

**Symptoms:** Twenty-five of twenty-six `cross-agent install smoke matrix` cases fail with a bare `null !== 0` under an install log that shows every step succeeding, each case taking almost exactly 30 seconds. The message reads like an exit-code assertion about installed content, so the natural next move is to hunt the diff.

**Why it happens:** The incident used a fixed `timeout: 30000`; `runCliInstaller` now gives Windows a larger budget. `spawnSync` reports a killed child as `status: null`, and the assertion compares that to `0`, so a wall-clock problem reads as a content failure. Copying hundreds of small files is slow on Windows Git Bash, as recorded in `.goat-flow/learning-loop/footguns/hook-performance.md` (search: `Per-item subprocess spawning in hooks is ~40x more expensive on Windows Git Bash`).

**Evidence:** Measured 2026-09-08 on Windows 11 Pro 10.0.26200 while changing Markdown, one JSON string and two test files. Run serially with `--test-concurrency=1` and nothing else touching the tree, the two suites returned `# tests 51`, `# pass 2`, `# fail 49` - 25 of 26 cases in `setup-install-agent-matrix.test.ts` and 24 of 25 in `setup-install-migrations.test.ts` - each failure around `duration_ms: 30016` with error `null !== 0`. A default-concurrency run returned the same totals, so concurrency is not the cause. A single `bash workflow/install-goat-flow.sh <temp-dir> --agent claude` on the same tree exited 0 in 46 seconds, above the helpers' 30-second budget. That Bash installer was removed at commit `2cc5b6d2`.

---

## Footgun: An ownership flip to system-owned blocks upgrades from install state that never recorded the path

**Status:** active | **Created:** 2026-10-11 | **Evidence:** ACTUAL_MEASURED
**Incident count:** 2 | **Latest occurrence:** 2026-10-11
**Decision changed:** Before changing a manifest path from `user-owned` to `system-owned`, add a transfer rule and an upgrade test that starts from the previous release's install state; a fresh-install test cannot catch the block.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Treat an ownership flip as an upgrade migration, not a manifest edit. Install state records rows only for system-owned files, so after the flip the path has no baseline row in any install written by the previous release. Test the flip from that release's install state with both a pristine and a customised copy, and decide how each is classified before shipping.

**Symptoms:** A change made `.goat-flow/learning-loop/decisions/README.md` system-owned and copied it with `copy_file`. Its new install test, which started from a project with no install state, passed. A review then showed from the classifier code that every CLI-managed 1.17.0 project would be blocked on upgrade, even with an unedited README, because the template had changed since 1.17.0.

**Why it happens:** With a loaded baseline, no row for the path, and current bytes that differ from the new template, the managed preview classifies the file `unmanaged`, which protects it and blocks the install. Without any install state, the classifier returns `adopted`, which replaces a customised copy with only a warning. Neither path knows the file used to belong to the user.

**Evidence:** `src/cli/managed-setup-state.ts` (search: `if (file.ownership !== "system-owned") continue;`), `src/cli/managed-setup-authority.ts` (search: `function loadedBaselineProtectsExistingDifferentTarget`) and `src/cli/managed-setup-preview.ts` (search: `export function classifyManagedSetupFile`) own the ordinary rules. The decisions guide now has a narrow transfer exception in `src/cli/decisions-readme-transfer.ts` (search: `readDecisionsReadmeTransfer`); other ownership flips still need their own migration decision and evidence.

**Recurrence 2026-10-11:** The old `.goat-flow/decisions/README.md` appeared absent at its new destination during preview. Bash then moved and overwrote it, exited 0 and recorded a full receipt. Inspect migration sources before classification. `src/cli/decisions-readme-transfer.ts` (search: `readInheritedGuide`) now does so; `test/integration/setup-install-decisions-readme.test.ts` (search: `preserves a legacy-folder custom guide`) reproduces the loss and verifies preservation.

## Footgun: `playwright install --with-deps` skips the browser download when any apt source fails

**Status:** active | **Created:** 2026-12-08 | **Evidence:** OBSERVED
**Decision changed:** Download Playwright's browser with `playwright install chromium` first, then run `playwright install-deps chromium` as a separate step whose failure is reported rather than fatal, and let a launch check decide.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep the browser download and the system-library install as separate commands, browser first. Verify an installer change on the path users get by default. On WSL that is the system-dependency path, which an isolated `--no-system-deps` run never exercises; the change that hit this trap was verified only that way.

**Symptoms:** On a WSL workspace with no `~/.cache/ms-playwright`, `bash scripts/install-browser-tools.sh` reached its repair step, which then used `--with-deps`. Playwright ran `apt-get update`, which exited 100 because the `ondrej/php` PPA had changed its Label and apt wanted that accepted explicitly. Playwright printed "Failed to install browsers" and downloaded nothing, although `dpkg-query` showed all 33 packages listed by `playwright install-deps --dry-run chromium` already installed.

**Why it happens:** `--with-deps` installs operating-system packages before browsers, and that step starts with `apt-get update`. A failure in any configured source, including third-party sources unrelated to Chromium, aborts the whole command.

**Evidence:** `scripts/browser_tools.py` (search: `def install_playwright_chromium`) downloads first and reports a failed `install-deps`. `test/unit/install-browser-tools.test.ts` (search: `downloads the browser before system libraries`) simulates the exit 100.

## Footgun: The browser installer's piped output can print a warning before the report it follows

**Status:** active | **Created:** 2026-12-21 | **Evidence:** OBSERVED
**Decision changed:** Whether new output in the browser tools installer may rely on Python's default stdout buffering.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Keep stdout line-buffered at the start of the installer's main block, and check new messages by running the installer with both streams piped together, as an agent reads them.

**Symptoms:** A piped `--check` run printed its closing PATH error first and the version and probe lines after it, so the reader saw the conclusion before its evidence.

**Why it happens:** Python block-buffers stdout when it is a pipe and leaves stderr unbuffered, so stderr lines overtake stdout lines in merged output. A terminal hides this because stdout is line-buffered there.

**Evidence:** `scripts/browser_tools.py` (search: `Agents read stdout and stderr merged`) fixed the Linux order. A native Windows run captured from WSL still interleaves the two streams, which cross the interop layer as separate pipes; a native Windows console run has not been checked.

## Footgun: A ~/.bashrc PATH block lists ~/.local/bin twice in a WSL terminal

**Status:** active | **Created:** 2026-12-21 | **Evidence:** OBSERVED
**Decision changed:** Which bash startup modes a PATH change must be tested in before it ships.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Test PATH changes in `bash -lic` as well as `-lc`, `-ic` and `-c`, because a WSL terminal is an interactive login shell that reads both the login file and `~/.bashrc`. When the login file already adds the folder, guard the `~/.bashrc` block so login shells skip it. In tests, spawn `bash -lic` with `cwd` set to the fixture and `MOTD_SHOWN=1`, because Ubuntu's `/etc/profile.d/update-motd.sh` runs an unquoted `touch $stamp` that splits a spaced fixture home into stray files.

**Symptoms:** On stock Ubuntu, every new WSL terminal would list the command folder twice in PATH, while separate tests of login and interactive shells each showed one entry. The first `bash -lic` test also left empty `browser` and `/tmp/gf` files from its `/tmp/gf browser …` fixture home.

**Why it happens:** Ubuntu's stock `~/.profile` runs `~/.bashrc` first and then always prepends `~/.local/bin`. A `~/.bashrc` block therefore adds the folder before that line runs, and the line adds it again.

**Evidence:** `test/unit/install-browser-tools.test.ts` (search: `lists the command folder once in every bash shell`) found 2 entries in `bash -lic` until `scripts/browser_tools.py` (search: `def login_covers`) added the guard. The same file (search: `keeps the ~/.bashrc block for login shells`) catches a guard on every `~/.bashrc`.

## Footgun: `goat-flow upgrade` drops any installer message it does not recognise

**Status:** active | **Created:** 2026-12-24 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a new installer message that asks the user to act also needs a change in the upgrade code.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** When the installer gains or changes a message that the user needs to see, list every form it can take and compare each one with `FOLLOW_UP_LINE`. Test it with `upgrade`, not only with `install`, and with two agents, because their messages are joined into one list.

**Symptoms:** After `goat-flow upgrade` deleted a replaced guide, `CLAUDE.md` still told agents to read it, and neither the terminal nor the dashboard said so. `goat-flow install` listed the same line correctly, and its tests passed. The first fix matched `(kept:` and still dropped `(kept user-owned playbook`, so an upgrade told a project to replace a guide that it had just kept.

**Why it happens:** `install` prints every installer line. `upgrade` and the dashboard keep only the lines that match one pattern and drop the rest without a warning.

**Evidence:** `src/cli/upgrade-apply.ts` (search: `FOLLOW_UP_LINE`) is the filter. `test/integration/setup-install-upgrade.test.ts` (search: `lists the instruction line that still names a replaced guide`) failed until the filter let the list through. `says it kept the project's own guide` in the same file covers the second form.

## Resolved Entries

> Historical record. These entries are no longer active traps.
