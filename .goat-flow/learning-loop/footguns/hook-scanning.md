---
category: hook-scanning
last_reviewed: 2027-01-02
---

**Scope:** What a hook-driven scanner can and cannot see: changed-file enumeration, diff and rename detection, gitignore and gitattribute interactions, and language or block parsing. Hook registration, launcher runtime, and policy-module behaviour live in `hooks.md`; execution cost lives in `hook-performance.md`; installation and per-agent config live in `hook-installation.md`.

## Footgun: Destination-only Git pathspecs disguise renames as full-file additions

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Resolve rename identity before deriving edit ranges from a path-limited diff.
**Incident count:** 2 | **Latest occurrence:** 2026-12-06
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Read Git's NUL-delimited rename records, then pass both paths to the diff with rename detection enabled. In `src/hooks/gruff/ranges.mts`, see `headDiff`. The regression in `test/integration/gruff-code-quality-contract.test.ts` (search: `completes a rename without source changes`) also checks that the analyzer never started.

**Symptoms:** A diff limited to a rename destination hides the source path and renders an unchanged rename as a full-file addition, so edit-time analysis treats every line as user-authored and reports a clean scan or unrelated debt instead of a not-applicable rename.

**Recurrence 2026-12-06:** Renaming a tracked TypeScript file to `résumé.ts` started Gruff even though the bytes were identical. Git's text output quoted the destination and escaped its accented characters, so the hook could not match it to the event path. The rename test reproduced the extra analyzer invocation with `core.quotePath=true`.

## Footgun: Changed-range scoping makes a quality hook structurally blind to file-level rules

**Status:** active | **Created:** 2026-08-05 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 5 | **Latest occurrence:** 2026-08-10
**Decision changed:** Keep edit-time attribution and release-time repository enforcement as separate layers: the hook reports findings attributable to touched files/ranges, while preflight owns a full-repository accepted-debt ratchet.
**Trigger phase:** SCOPE
**Caught at:** VERIFY

**Prevention:** Keep PostToolUse fast and attributable, but expose incomplete coverage explicitly when the analyzer is missing, times out, emits invalid JSON, or reports zero analyzed files. In preflight, run the repo-local analyzer once in JSON mode and compare findings by `stableIdentity` against reviewed accepted debt; fail on analyzer errors, new warnings, worsened size metadata, stale baseline state, or degraded scan coverage while reporting unchanged accepted findings. Never use the composite grade or raw finding count as the ratchet, and never clear the gate by disabling rules or raising thresholds. A change that eliminates a warning reconciles the accepted-debt manifest in the same proof pass. Anchors: `scripts/preflight-checks.sh` (search: `No gruff-ts rules disabled (satisfy or tune)`), `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: "Prefer `stableIdentity` for finding diffs"), `.gruff-ts.yaml` (search: `size.file-length`), `scripts/gruff-warning-ratchet-checks.mjs` (search: `The finding is gone`).

**Symptoms:** Every edit to an oversized file reports clean, so the file keeps growing and no warning is ever emitted for an agent to ignore. Measured 2026-08-05: editing `test/unit/hook-registrar.test.ts` at 1,139 lines against a 750 threshold produced no hook output while `gruff-ts analyse` reported `size.file-length` immediately, and twenty files had crossed the gate that way.

**Recurrence 2026-08-05 (preflight):** A full-repository scan the same day found 36 findings while preflight reported `PASS   79 checks · 0 warnings`, because its Gruff Policy check only rejects disabled rules and never runs the analyzer.

**Why it happens:** `size.file-length`, `docs.missing-file-overview`, and `design.circular-import` report at line 1 with `scope=file`, and `--changed-ranges` makes the analyzer drop them before the hook sees them. The fix requests the whole file and selects scopes in the hook, keeping `scope=file` and `scope=project` findings unconditionally while confining line and symbol findings to edited ranges; symbol widening is lost, and the legacy `analyse` path still delegates ranges to analyzers that cannot express scope. Anchors: `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `hook_contract_report`) and (search: `A file-scope finding describes the file the agent is editing right now`).

**Incident ledger:**
- **Recurrence 2026-08-08:** shortening `src/cli/cli-handlers.ts` from 759 to 747 lines made preflight fail on stale accepted identity `4348d703d920ab92` until that baseline entry was removed; `src/cli/prompt/commit-guidance.ts` (search: `emitCommitGuidanceInstallResult`) later took the guidance reporting when the threshold was crossed again on 2026-08-10.
- **Recurrence 2026-08-09:** a changed-range scan showed three advisories while full preflight found three task-local file-length warnings, cleared by moving matrix checks into `test/unit/hook-registrar.helpers.ts` (search: `verifyAgentHookRegistrationMatrix`) and compacting `src/cli/audit/check-agent-deny-runtime.ts` (search: `configuredRuntimeProbes`).
- **Recurrence 2026-08-10:** a whole-file scan measured the edited adapter and launcher at 827 and 836 lines; moving lifecycle capture and timeout selection into `workflow/hooks/hook-launch-runtime.mjs` (search: `captureHookProcessUntilDeadline`) restored 742 and 746, pinned by `test/integration/packaged-hook-install.test.ts` (search: `npm archive must contain the candidate launch runtime bytes`).

## Footgun: Blocking Stop scanners can wedge on gitignored local state

**Status:** active | **Created:** 2026-06-14 | **Evidence:** OBSERVED

**Prevention:** For default blocking Stop hooks, define "changed content" as committable content: tracked diffs, staged diffs, and untracked non-ignored files. Do not add `git ls-files --others -i --exclude-standard` scans unless the hook is opt-in or advisory, keep staged-diff scanning so `git add -f .env` still blocks, and pair every scanner expansion with one real staged hazard that must block and one ignored local-state fixture that must not wedge the agent.

**Symptoms:** A Claude turn cannot stop although the tracked and staged changes are safe. The Stop hook keeps reporting findings under ignored output, scratch material, caches, or mutation-test sandboxes, and every "holding" response re-runs it.

**Why it happens:** A blocking Stop hook runs at turn end, not commit time, so scanning ignored files treats local runtime state, including real local `.env` files and coverage output, as work the agent must fix before it can yield.

**Evidence:** 2026-06-14 live loop: `post-turn-safety` scanned ignored mutation-test sandbox copies of an environment example and blocked placeholders such as `NOTION_TOKEN="ntn_your_notion_token_here"`. `src/hooks/post-turn/scanner.mts` (search: `scanTrackedChanges`), `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `scan_untracked_changes`) scan committable changes only; `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `allows ignored env files that are not staged`) and (search: `blocks ignored env files once they are force-staged`) lock the boundary.

## Footgun: Gitignored local artifacts make repository scans diverge between local and CI

**Status:** active | **Created:** 2026-08-07 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-09-04

**Prevention:** A shared scan contract covers only files every environment can reproduce. Build declared generated artifacts before the scan in every environment, verify accepted-debt paths against tracked or deliberately generated inputs, and reproduce the gate from a clean tracked-tree fixture instead of trusting an existing developer build.

**Symptoms:** Local `dist/cli/cli.js` satisfied the package binary check while a fresh CI checkout ran the warning ratchet before building `dist/` and reported `design.package-bin-missing`.

**Why it happens:** A full-repository analyzer silently depends on gitignored local state that the developer tree has and a clean checkout lacks.

**Evidence:** Measured from a clean `git archive` on 2026-08-07: the ratchet emitted stable identity `75483f7900f8f4f6` before the build and passed after `npm run build` with 449 analysed files. Anchors: `scripts/check-gruff-warning-ratchet.mjs` (search: `minimumAnalysedFiles`) and `.github/workflows/ci.yml` (search: `Build package binary`). **Recurrence 2026-09-04:** the installer round-trip fixture copied the live checkout and inherited its gitignored managed-install receipt, so the disposable repo failed its first-install assumption at the admission guard; the fixture now excludes the install-state directory, per `test/integration/audit-drift.helpers.ts` (search: `setupInstallRoundTripFixture`).

## Footgun: A `-diff` gitattribute blinds content scanners that enumerate changed paths

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED

**Prevention:** To keep a generated file out of review noise without blinding scanners, use `text linguist-generated=true`, which collapses the GitHub diff while leaving numstat counts intact; reserve `-diff` for unreadable content. After changing a lockfile attribute, confirm real counts with `git diff --numstat -- <path>`. A scanner that reads `git log -p` from a copy of a repository must write the copy's own `info/attributes`, because committed attributes still apply there.

To check the hidden lines, ask Git for them with `--text`, and only for content without a NUL byte. Compare with an empty tree when the committed copy is binary, or Git prints that whole file too. Treat a failed lookup of the committed copy as a failed scan, never as a file that is not there.

**Symptoms:** A post-turn or pre-commit scanner reports a plain-text path as unscannable and refuses to claim coverage, and marking it `text` alone does not clear the report. A history scan reports no leads for files a committed `-diff` or `binary` line covers.

**Why it happens:** `binary` is shorthand for `-text -diff`, and `-diff`, not `-text`, makes numstat report `-\t-\t<path>`, so a numstat-driven scanner cannot tell a binary from text whose diff is merely suppressed.

**Evidence:** `src/hooks/post-turn/scanner.mts` (search: `recordBinaryPaths`) builds its inventory from `git diff --numstat`; `.gitattributes` (search: `package-lock.json`) previously carried `binary`, so numstat emitted `-\t-\tpackage-lock.json` while `file` reported JSON text with zero NUL bytes. Switching to `text -diff` did not fix it; only removing `-diff` restored `2\t2\tpackage-lock.json`. Current Node owner: `src/hooks/post-turn/scanner.mts` (search: `recordBinaryPaths`).

On 2026-12-22, Stop released a staged merge conflict and a literal password in a `-diff` file whose working copy was binary. `src/hooks/post-turn/scanner.mts` (search: `scanHiddenText`) now checks those lines. Since 2027-01-02 it checks working text the same way. Before that, clean text blocked every Stop after a `-diff` lock file update or after an edit removed a NUL byte. Review of the first version found that a failed Git lookup read as "no committed copy" and still ended with "No action required". See `test/integration/post-turn-safety-binary-gap.test.ts` (search: `blocks clean hidden text when Git cannot`).

A bare copy does not escape it: Git 2.43 reads a bare repository's attributes from HEAD. With `* -diff` or `* binary` committed, real Gitleaks 8.30.1 scanning goat-flow's history copy exited 0 with no leads. Writing `* diff` to the copy's `info/attributes`, which outranks committed files, restored every change, binary files included. Owner: `src/cli/security/git-history.ts` (search: `COPY_ATTRIBUTES`).

---

## Footgun: Gruff `docs.*` rules prove a comment exists, not that it describes the symbol beneath it

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a clean or near-clean `gruff-ts analyse` result counts as evidence that a file's doc comments are attributed to the right symbol and factually true.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Read the declaration and body below every comment you touch. Under ADR-059, write the comment when a Gruff `docs.*` rule flags code you add, change or were asked to document. A clean Gruff scan cannot tell you whether the comment is true or belongs to that symbol. If two blocks sit together, find which symbol each describes. Check each repeated tag against its own function, including private helpers. When `docs.stale-param-tag` fires, compare the tags with the signature before editing because the reported symbol may already be correct.

**Symptoms:** A docblock that drifted onto a neighbouring function, or a copy-pasted `@param` line still describing its donor, satisfies every enabled rule and reads as clean.

**Why it happens:** The documentation rules ask whether a comment exists and whether a docblock's tag list matches its signature, never whether the prose describes the symbol below it. A docblock stacked directly above another still satisfies the presence rule for the symbol below, and `docs.missing-param-tag` and `docs.stale-param-tag` fire only on an `export function` that already carries a `/** */`.

**Evidence:** Measured 2026-08-16 at HEAD `4bed4404`: `gruff-ts analyse src --format json` over 224 files returned 17 findings with no attribution or accuracy defect, while a direct scan found three docblocks above the wrong symbol (only one produced a finding, as a side-effect `docs.missing-internal-function-doc` on the orphaned function) and twelve copies of one `@param _warnings` line in `src/cli/config/reader-validators.ts`, seven naming a parameter that does not exist, none reported because those validators are internal; the rule fired once in `src/`, as a false positive on the exported `validateFindingLine`. All were corrected in the same session. Anchors: `src/cli/cli-parser.ts` (search: `Return whether a raw \`parseArgs\` boolean flag was explicitly set`), `src/cli/config/reader-validators.ts` (search: `accumulator this block's unrecognized nested keys are appended to`), `src/cli/review-validate-anchors.ts` (search: `export function validateFindingLine`), `.gruff-ts.yaml` (search: `docs.stale-param-tag`).

## Footgun: A blocking Stop scanner loops on a gap the agent cannot fix

**Status:** active | **Created:** 2026-11-03 | **Evidence:** OBSERVED
**Decision changed:** Separate completed binary secret checks from unfinished scans before deciding whether the turn must continue.
**Trigger phase:** SCOPE

**Prevention:** Check the working file and staged copy on each Stop. When all binary checks finish without findings and only full text coverage is missing, warn once and keep the result incomplete. Preserve blocks for findings, unstable files, unreadable bytes and every other content gap. A previous warning cannot establish current coverage.

**Symptoms:** A consumer project added two GLB model files. Every Stop reported `binary untracked path not scanned` and blocked again, fourteen times, with no change and no hazard. Staging the files only changed the message to `binary changed path not scanned`.

**Why it happens:** A blocking Stop hook rescans on every continued Stop. A gap with a permanent cause, such as bytes the text detectors cannot read, blocks the same way each time, so the agent has no action that ends the turn.

**Evidence:** Replays with GLB headers in direct, Claude legacy, managed Claude and Codex modes and a two-root controller originally blocked every callback. The first repair let unchanged retries end. A later Codex replay with 15 staged images and fonts reproduced the next fresh turn blocking again. See `test/integration/post-turn-safety-hook.test.ts` (search: `warns once per registered Claude and Codex Stop` and `blocks a real finding beside a binary`). `src/hooks/post-turn/scanner.mts` (search: `checkBinaryFiles`) checks each copy before `finishScan` can end with a warning.

An unfinished Git merge also kept the turn open. With one unmerged file, the Claude launcher exited 2, Codex answered `block` and Antigravity answered `continue`. Check the index for the specific path before classifying its conflict markers. Once the user stages that path, any markers still in its added lines must block again. The registered launcher replay lives in `test/integration/post-turn-safety-hook.test.ts` (search: "registered Stop with an unfinished merge"). The staging transition lives in `test/integration/post-turn-safety-hook-scanning.test.ts` (search: "underline and blocks the markers once staged").

Git left an unmerged image out of the diff while its working copy matched `HEAD`. Editing the image then made Stop reject all three index stages. Check each distinct version and compare the stages with the initial conflict list before allowing the turn to end. A missing index entry during the first lookup once produced “No action required”. See `test/integration/post-turn-safety-binary-gap.test.ts` (search: "unmerged binary files").

Stop also blocked on a submodule conflict because it tried to read a commit as a file. Keep mode `160000` entries in the index comparison and skip them when reading file contents. See `src/hooks/post-turn/scanner.mts` (search: "distinctBlobs") and `test/integration/post-turn-safety-binary-gap.test.ts` (search: "warns once for a submodule conflict").

**Verification:** Recheck working files after the staged reads. A change during that interval previously produced a “No action required” warning. See `test/integration/post-turn-safety-binary-gap.test.ts` (search: `blocks a working file changed`). When testing the diagnostic cap, use separate gaps. Grouped binary files count as one row per repository. See `test/integration/post-turn-safety-controller.test.ts` (search: `keeps a deciding later-child finding`).

On 2027-01-02 a test changed a staged binary while its working file was unreadable. Stop reported only the read failure and missed the change to the index. Skip the working file's identity check only. Always compare the staged versions again before allowing a repeated Stop to end. See `test/integration/post-turn-safety-binary-gap.test.ts` (search: "rechecks a staged binary") and `src/hooks/post-turn/scanner.mts` (search: "scanBinaryCopies").

After regenerating the Stop hook, `test/integration/hook-provider-captures.test.ts` (search: `reports the December Claude Stop deliveries`) identified four more changed runtime files. Check the exact list against the generated files. Keep those captures labelled as earlier builds until a new capture verifies delivery.

## Footgun: A Git command stopped on Windows can leave its index.lock behind

**Status:** active | **Created:** 2026-12-25 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Let a Git command that a hook no longer needs run to its end, and stop it only when it hangs.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** `git diff` does not only read. If a file looks edited but has the same content, Git updates its index at the end, and takes a lock for that. When you drop a question, let Git finish, and stop it only after a few seconds. The time limit in `src/hooks/post-turn/recovery.mts` (search: `export function runScanGit`) ends Git in the same way, so keep that limit far above a normal run.

**Symptoms:** The next `git add` or `git commit` fails, because `index.lock` exists and Git thinks that another Git is still running.

**Why it happens:** On Linux, Git removes its lock when it is asked to stop. Windows cannot ask. It ends the program at once, and the lock stays.

**What was measured:** On 2026-12-25, in a checkout of 1,478 files with Git 2.56.1 on native Windows, stopping `ucrt64\bin\git.exe diff` part-way left the lock in 182 of 647 tries. Stopping `cmd\git.exe` left none in 327, because that program only starts the real one, which ran on. Linux left none in 371. The end-of-turn hook itself left none in 90 runs, so this is a danger and not a failure that a user reported.

## Resolved Entries

> Historical record. These entries are no longer active traps.

## Footgun: Nested template literals can blind the gruff-ts block scanner to everything after them

**Status:** resolved | **Created:** 2026-08-07 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Treat a suspiciously clean gruff result on a file with nested template literals as unparsed, not clean. Prefer plain concatenation or an extracted variable over templates nested inside interpolations, and when a size or complexity finding names a function far smaller than the reported span, suspect scanner blinding before refactoring that function.

**Symptoms:** A template nested inside another template's `${...}`, such as `` `${JSON.stringify({ reason: `text ${value}` })}` ``, makes gruff-ts 0.4.0 read the inner backtick as closing the outer template, misread the following braces, and attribute the rest of the file to the enclosing function, so findings in the blinded region never appear.

**Evidence:** Measured 2026-08-07: with nested templates in `reportUnavailable`, the analyzer reported `size.function-length` of 226 lines for a roughly 40-line function and zero process-exec findings for the file; replacing the nesting with concatenation removed the phantom finding and surfaced the file's real `spawnSync` warning. Anchors: `test/fixtures/hooks-bash/workflow/hooks/run-with-bash.mjs` (search: `a template literal`) and (search: `const windowsTreeKillResult = spawnSync`).

**Resolution:** gruff-ts 0.6.0 fixed this; its release notes say nested `${...}` template literals no longer desynchronise masking. goat-flow installs a later version. On 2027-01-02 version 0.9.0 gave the same findings for a sample with nested templates and for its plain copy.
