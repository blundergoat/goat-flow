---
category: test-snapshots
last_reviewed: 2026-12-24
---

**Scope:** Keeping asserted values true - snapshot files and tables, metadata contracts beyond the typed shape, and which field a check should assert. Building the fixtures themselves is [test-fixtures.md](test-fixtures.md); choosing and invoking the runner is [test-execution-environment.md](test-execution-environment.md); getting a checker's own counting right is [verification-validators.md](verification-validators.md).

## Lesson: New blocking checks can break passing fixtures even when the scanner is correct

**Status:** historical | **Created:** 2026-04-03 | **Reason:** ADR-013 removed the scanner and its rubric, and the disk-backed fixtures named below no longer exist. Checking passing fixtures before adding a required check still applies to audit checks, which share `test/fixtures/projects/index.ts`.

**Prevention:** When adding a new required check, audit both failure fixtures and passing baselines. For a new or stricter check, verify in this order: (1) focused regression, (2) passing fixtures, (3) failing fixtures, (4) full suite. If a passing fixture starts to fail, update the fixture input first, not the expected result.

**What happened:** Added a new deny-hook check for pipe-to-shell blocking. The focused scanner regression passed, but the next full-suite run dropped both disk-backed `passing-minimal` and `passing-full` from `100` to `99`.
**Root cause:** The new rubric requirement was correct, but the "passing" fixture baseline still used settings-based deny rules that blocked `rm -rf`, force push, and `chmod 777` without also blocking `curl | bash` / `wget | sh`. Positive fixtures are just as sensitive to new honesty checks as failing fixtures.

---

## Lesson: Snapshot fixtures can carry metadata beyond the typed numeric contract

**Status:** active | **Created:** 2026-04-24

**Prevention:**
1. When adding repo-integration tests for parsed JSON fixtures, inspect the real file shape before using `deepEqual` on a narrowed TypeScript view.
2. For historical compatibility tests, verify the required semantic fields and tolerate additive metadata unless the test is explicitly enforcing exact wire format.

**What happened:** A backfill for missing v1.2.0–v1.2.4 manifest snapshots added a repo-integration test that `deepEqual`ed `loadSnapshotFacts()` output against numeric expectations. The first verification run failed because the historical `v1.1.0` snapshot already includes an extra `_note` key inside `snapshot_facts`, so the runtime payload was broader than the narrowed TypeScript interface used by the checker.

**Root cause:** I treated the snapshot loader as if it returned only the typed numeric fields, but the JSON contract in the repository also carries human-facing metadata that survives parsing.

**Fix:** Assert the numeric fields individually and allow extra metadata keys in historical snapshot fixtures.

---

## Lesson: Snapshot-table updates must verify the snapshot files, not infer from live state

**Status:** active | **Created:** 2026-05-02

**Prevention:** Before writing a past release's count into a test, changelog or release note, open that version's file in `workflow/manifest-snapshots/` and copy the value from `snapshot_facts`. Never edit a snapshot after its release. Change the current release's snapshot only after confirming that the catalog or check change belongs to that release. Evidence anchors: `workflow/manifest-snapshots/README.md` (search: `Finding release counts`), `src/cli/audit/check-snapshot-claims.ts` (search: `loadSnapshotFacts`), `workflow/manifest-snapshots/v1.3.2.json` (search: `"checks_harness": 16`), `workflow/manifest-snapshots/v1.4.0.json` (search: `"presets_count": 26`).

**What happened:** While updating the preset catalog contract after intentionally removing built-in prompts, I added v1.3.1, v1.3.2, and v1.4.0 to the snapshot-claim test expectations. I inferred the v1.3.2 harness count from current live state and set it to 17, but the frozen `workflow/manifest-snapshots/v1.3.2.json` file records 16 harness checks. The focused snapshot test failed until I reread the snapshot file and corrected the expectation and the README table, which has since been removed.

**Root cause:** I mixed live manifest facts with frozen release-snapshot facts. Snapshot tests are supposed to preserve historical release state, so current repo counts are the wrong source unless the current release snapshot itself is being updated.

---

## Lesson: Audit check tests should assert the public failure field

**Status:** active | **Created:** 2026-05-06
**Severity:** INTEGRATION
**Decision changed:** Assert each public result field according to its declared role before matching prose.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 3 | **Latest occurrence:** 2026-07-16

**Prevention:** For harness-audit regressions, assert the serialized/public `CheckResult` contract first: `status`, `displayStatus`, `impact`, `failure.message`, and `howToFix` when relevant. Only assert raw finding phrasing if that phrasing is intentionally part of the public contract. Evidence anchors: `src/cli/audit/harness-scoring.ts` (search: `Convert a harness check`), `src/cli/audit/harness/check-context.ts` (search: `missing step words inside the section`).

**What happened:** While tightening the execution-loop smoke check, the first focused run of `audit-command.test.ts`, since split into `test/unit/audit-command/`, failed because the new regression asserted that `CheckResult.failure.message` would contain the raw finding text `inside the section`. The implementation was already failing the check correctly; `failure.message` exposed the public recommendation text (`Add READ, SCOPE, ACT, VERIFY steps under the "Execution Loop" heading...`) instead.

**Root cause:** I wrote the test against an internal diagnostic phrase rather than the audit result field users and dashboard consumers actually receive.

**Recurrence (2026-07-13):** The ownership test matched a detailed validator finding against `ManifestValidationError.message`, but the public summary intentionally contains only the finding count. The validator was correct; the assertion now inspects `ManifestValidationError.findings`, matching existing manifest tests. Evidence anchor: `test/unit/manifest-file-ownership.test.ts` (search: `rejects ownership records without a usable source or generator`).

**Recurrence (2026-07-16):** The PR #56 recovery regression correctly received separate `recommendations` and `howToFix` arrays from `HarnessCheckResult`, but the first assertion looked for recommendation text in `howToFix`. The runtime fix was correct; the focused run reported `pass 161`, `fail 1` until the assertion was aligned with the public field contract. Evidence anchors: `src/cli/audit/harness/helpers.ts` (search: `Build a failing harness-check result with recommendations`), `test/integration/audit-quality.test.ts` (search: `reports an unreadable session-log listing without aborting the audit`).

---

## Lesson: Shared launch-command changes need every literal expectation synchronized

**Status:** active | **Created:** 2026-10-02 | **Evidence:** OBSERVED
**Severity:** INTEGRATION
**Decision changed:** Before verifying a shared launch-command change, search every test level for the old command text and include all dependent expectations in the write scope.
**Trigger phase:** SCOPE
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-10-02

**Prevention:** Search the full test tree for the previous shared command or cleanup operand list before editing its owner. Read each matching assertion, preserve its launch and cleanup contract, and update dependent expectations together. A dependent file outside the write list needs a scope decision before mutation. Run the owning suites and full repository gate after changing the literals. Evidence anchors: `src/cli/server/terminal-spawn.ts` (search: `POSIX_PROMPT_ENV_CLEANUP`), `test/unit/terminal-spawn.test.ts` (search: `carries exact prompt identity beside the bytes`), and `test/smoke/dashboard-endpoints.test.ts` (search: `builds a POSIX PTY launch that returns to the interactive shell`).

**What happened:** The change added `GOAT_QUALITY_ASSESSMENT_IDENTITY` to the shared POSIX environment cleanup and updated the adjacent unit coverage. Three smoke cases still pinned the preceding shell string. The 2026-10-02 `npm test` run completed with `# tests 3686`, `# pass 3676`, `# fail 3`; preflight reported the same three assertion failures. The literal diffs all showed the added cleanup operand. After explicit scope approval, only those three expectations changed. Their reduced reproduction reports `# pass 3`, `# fail 0`, and the owning smoke/spawn suites report `# pass 39`, `# fail 0`, both exit 0. The original failure and correction logs are temporary local continuity; the committed regression owners are cited below.

**Root cause:** The agent treated the adjacent unit suite as the full set of command consumers and missed literal expectations in the smoke owner. File-level evidence: `test/smoke/dashboard-endpoints.test.ts` (search: `launches Codex on POSIX with an explicit preflight-capable sandbox`; search: `injects POSIX launch prompts through PTY input instead of runner flags`).
