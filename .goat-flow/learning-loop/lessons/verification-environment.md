---
category: verification-environment
last_reviewed: 2027-01-02
---

**Scope:** Whether the build, tree, or sandbox that produced the evidence is the one the claim is about - a published package standing in for local source, a mutation sandbox that is not the checkout, and suite results taken while another session writes the tree. What counts as proof in general is [verification.md](verification.md); what a test must establish is [verification-testing.md](verification-testing.md).

## Lesson: Git can skip a successful patch replay under the repository scratchpad

**Status:** active | **Created:** 2026-12-28 | **Evidence:** OBSERVED
**Decision changed:** Before replaying a saved diff, check which repository Git sees and compare the patched files with the expected bytes.
**Trigger phase:** VERIFY

**Prevention:** From the replay folder, check `git rev-parse --show-toplevel`. Run `git apply` at the root of a disposable checkout or in an extracted tree outside any repository. Verify each target with `cmp` or a recorded hash. If a file stays unchanged, `git apply --verbose --check` can show which paths Git skipped.

**What happened:** A Gruff trial replay extracted the original files under `.goat-flow/scratchpad/`. Both the check and apply commands exited zero. The copy of `workflow/skills/playbooks/gruff-code-quality.md` still matched the old guide. Git treated the scratch folder as a subdirectory of the surrounding checkout and skipped the paths in the diff. A fresh replay outside the checkout reproduced both guide files, both adapters and the two tests. Reversing the hook patch also restored all four original files.

## Lesson: Stryker sandboxes need local-state ignores and mutation-safe test selection

**Status:** active | **Created:** 2026-05-15 | **Merged during:** learning-loop consolidation
**Incident count:** 2 | **Latest occurrence:** 2026-12-17

**Prevention:** For mutation-test helpers, run `bash scripts/mutation-test.sh '<target>' -- --dryRunOnly` before a full campaign. Keep Stryker sandbox inputs focused on committed anchors, ignore the local contents of `.goat-flow/logs/`, `.goat-flow/scratchpad/`, and `.goat-flow/plans/`, and keep post-turn and generated-output scanners scoped to committable content rather than gitignored local state. Use mutation-safe test selection for source-text and built-dist guards. Evidence anchors: `scripts/mutation-test.sh` (search: `ignorePatterns`), `scripts/mutation-test.sh` (search: `--test-skip-pattern`), `test/fixtures/hooks-bash/workflow/hooks/post-turn-safety.sh` (search: `scan_untracked_changes`).

**What happened:** The first audit-engine run failed before mutation testing because Stryker copied gitignored scratchpad content into its sandbox. After local-state ignores were added, the dry run still failed because instrumented source broke learning-loop semantic-anchor checks and the sandbox lacked the built CLI entry for the main-module guard. On 2026-06-14 `post-turn-safety` also looped Claude Stop by scanning ignored sandbox env examples copied from scratchpad material.

**Recurrence 2026-12-17:** On Node 20.12.0, Stryker instrumented the target but the first test run rejected `--test-skip-pattern`.
A positive name filter also ran excluded cases nested in matching suites. Test the selection on the oldest supported Node version.

On Node 20.12.0, use `--tests` to select files without excluded cases. Use Node 22 for the full suite or a selection that needs the filter.
See `scripts/mutation-test.sh` (search: `test_filter`).

**Root cause:** Mutation sandboxes are not the live checkout; they copy and instrument files, so repo self-inspection tests and local working artifacts break before a campaign begins.

---

## Lesson: Browser-verifying local source needs `npm run dev`, not `npx goat-flow dashboard`

**Status:** active | **Created:** 2026-05-09

**Prevention:** Before browser-verifying a dashboard or CLI source change, confirm the running process is the local build rather than the published package: `ps aux | grep "node dist/cli/cli.js"` should show the local `dist/` path, and an `~/.npm/_npx/...` path means your edits are invisible. Use `npm run dev`, which builds and serves the local source. Evidence anchors: `package.json` (search: `"dev":`), `src/cli/server/dashboard-assets.ts` (search: `loadDashboardAsset`).

**What happened:** Verifying a new dashboard skill-quality workbench in a browser through `npx goat-flow dashboard .`, the Quality view loaded but the artifact list stayed empty, because a loader method just added to `src/dashboard/app.ts` was missing from the served `/assets/app.js`; counting the method name in the served JavaScript returned 0. After `npm run dev` the same count returned 2 and the workbench rendered.

**Root cause:** `npx goat-flow` resolves the published package rather than the local source tree and serves that package's own compiled assets, so local source edits cannot reach it.

---

## Lesson: A full-suite result is not attributable when another session is mutating the tree

**Status:** active | **Created:** 2026-08-18
**Severity:** CORRECTNESS
**Decision changed:** In a checkout another session or verification command is writing to, say whose failure it is only after a baseline run or a traced dependency shows it.
**Trigger phase:** VERIFY
**Incident count:** 8 | **Latest occurrence:** 2027-01-02

**Prevention:** Keep a written list of the files you actually edited; that list, not `git diff`, is your change set. The file named in a failure does not settle whose it is, because a test you never touched can depend on code you changed. Before you call a failure pre-existing or another session's, reproduce it on the baseline or trace what the failing check reads back to a file you did not write. If the files changed while the suite ran, the result mixes revisions: rerun it on a stable tree first. Until then, report the cause as not established. Run the focused contracts covering your change as the gate you claim, and report any full-suite number separately with its attribution stated. Treat build commands that replace shared outputs such as `dist` as writers, and run package or archive tests only after those builds finish. Never `git stash` to isolate, because a second session can commit between the stash and the pop. Write contention on the same file is a different failure, covered by `.goat-flow/learning-loop/lessons/verification-environment.md` (search: `Parallel sessions need concurrency-safe file patterns`).

**What happened:** `npm test` reported 2066 pass and 0 fail after a playbook edit, then 2069 tests with 3 failures minutes later; the suite had grown and gained failures without the change set growing. `git diff --name-only test/` was useless for attribution because it returned the union of one edited file and eleven the other session had modified. Reading the failure messages and tracing their inputs settled it: both traceable failures asserted the gitignore template contract, and both that template and the local ignore file had been modified by the other session, while the six-file change set touched no gitignore.

**Root cause:** A whole-repo gate was used as proof of a scoped change. In a shared checkout the suite measures the tree rather than the diff, and `git status` and `git diff` describe that tree identically for every author, so neither separates authorship.

- **Recurrence 2026-08-23:** Another session changed twelve playbooks during a schema check. Check the session's exact paths and search the full diff for the retired vocabulary. See `src/cli/audit/skill-docs-contract.ts` (search: `.goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md`) and `workflow/skills/goat-plan/SKILL.md` (search: `mid-proof before switching modules`).
- **Recurrence 2026-08-24:** Commit `aa7a1e54` counted a third incident. It recorded no details for that date.
- **Recurrence 2026-08-27:** A build replaced `dist` during packaging. The archive lacked its declared CLI entry and one of 92 checks failed. Both canary checks passed after the build. See `package.json` (search: `rmSync('dist'`) and `test/integration/packaged-hook-install.test.ts` (search: `existsSync(declaredCliEntryPath)`).
- **Recurrence 2026-10-08:** I edited the installer during the suite. The repeat install hit a Bash syntax error. The final script passed `bash -n`. Keep executed scripts stable until the suite finishes. See `test/integration/setup-install-permission-convergence.test.ts` (search: `converges historical permissions once`).
- **Recurrence 2026-10-10:** The first preflight on PR #67 read unfinished fixtures. Formatting and `size.file-length` failed. Run both focused checks before preflight, then keep the files stable. See `scripts/preflight-checks.sh` (search: `Typecheck + build`) and `test/integration/gruff-warning-ratchet.test.ts` (search: `launches the installed analyzer through the production ratchet`).
- **Recurrence 2027-01-02:** A concurrent edit to the test selection guide, its installed copy and the changelog overlapped preflight. Two installation tests failed. One reported changed inputs in `src/cli/install-command.ts` (search: `revalidateManagedInstallPreview`). Both suites passed all 31 tests in isolation. A shared changelog edit also invalidated the review snapshot. Preserve the other entry, take a fresh snapshot and repeat the full gate.
- **Recurrence 2027-01-02:** I regenerated the launcher while the first installation suite was running. The saved Gruff opt-out test hit the stale file check in `src/cli/server/hook-operation.ts` (search: `revalidateAdmittedHookChange`). It passed in isolation once the generated files stopped changing. Keep the runtime stable through the last installation test.

---

## Lesson: Parallel sessions need concurrency-safe file patterns

**Status:** active | **Created:** 2026-04-05
**Severity:** INTEGRATION
**Incident count:** 3 | **Latest occurrence:** 2026-12-25
**Decision changed:** Before overlapping operations, compare their write sets and snapshot read sets. Serialize work on a shared file, and re-read immediately before a read-modify-write.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Run `git status --short` over the target directory before writing a learning-loop bucket. If the bucket is already modified by another session, do not append: record the entry in a bucket you own, or wait and re-read. Re-read the file immediately before each append rather than writing from a copy read earlier in the session, keep the append to one entry, and run the entry-order contract and `stats --check` afterwards so a clobbered or duplicated entry surfaces immediately. Per-entry files were considered and rejected: ADR-033 keeps category buckets, so the mitigation is sequencing, not file layout. Evidence anchors: `.goat-flow/learning-loop/lessons/README.md` (search: `Bucket Size`), `.goat-flow/learning-loop/footguns/learning-loop-extraction.md` (search: `Bulk learning-loop rewrites can duplicate entries`).

Treat a helper that snapshots a shared control record as owning that record until the helper exits. Finish and inspect a phase before a transport recorder or another writer updates its gate. A successful inner process does not prove that its wrapper accepted the phase.

**What happened:** Two agents wrote the same learning-loop file during parallel Claude sessions. The buckets under `.goat-flow/logs/`, `.goat-flow/learning-loop/lessons/`, and `.goat-flow/learning-loop/footguns/` are append-only by convention, but nothing prevents concurrent writes; session logs use date-slug filenames that reduce collisions, while category buckets are shared write targets.

**Root cause:** goat-flow was designed for single-agent sessions, so nothing serialises two appends to one bucket and a whole-file write from a stale read silently discards the other session's entry.

**Recurrence 2026-11-06:** An offline hook rehearsal matched all five checks, but the host started a transport recorder before the rehearsal wrapper exited. Both used the same capture record. The recorder changed it between the wrapper's snapshots, and the wrapper rejected the phase with `Capture record changed during the phase`. No provider task ran and no one-use claim was spent. Preserve the failed receipt and require a fresh serialized rehearsal rather than granting the gate from the inner result. `AGENTS.md` (search: `Stop-the-line`) owns the recovery rule.

**Recurrence 2026-12-25:** A trial patch passed every check on a copy of the code from the evening before. Overnight, another session committed an entry that cites a line which the patch replaces, so two preflight rows failed on the current code. A copy is a snapshot too: repeat `npm run check:touched` and preflight on the current commit before you hand over a patch. The entry is `.goat-flow/learning-loop/footguns/hook-performance.md` (search: `tsx-cache-$(id -u)`).
