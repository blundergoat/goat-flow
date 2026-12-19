---
category: security-scanners
last_reviewed: 2026-12-18
---

## Footgun: Gitleaks exits normally after reading less than it was given

**Status:** active | **Created:** 2026-12-15 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a Gitleaks exit status of 0 or 3 and a parsed report are enough to call a scan complete.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Treat any Gitleaks error output as incomplete evidence, and pass no `--max-target-megabytes` to a history scan. A clean run at `--log-level=error` writes nothing to stderr, so the check costs no false alarms.

**Symptoms:** A history scan of a repository missing one blob, or holding a committed file of 2 MB or more, returns `complete`.

**Why it happens:** In Gitleaks 8.30.1 a failed `git log` is logged as `fatal: unable to read` and `stderr is not empty`, but the exit status stays 0. `--max-target-megabytes` compares whole megabytes, so a value of 1 skips every change of 2,000,000 bytes or more and logs the skip only at debug level.

**Evidence:** Real Gitleaks 8.30.1 with a CANARY-only probe rule reported a 1.9 MB committed file and skipped 2.1 MB and 3 MB files. A copy with one blob removed exited 0 with an empty report; through goat-flow it was `complete` with 121 error bytes discarded. Owners: `src/cli/security-command.ts` (search: `Gitleaks reported errors`) and `src/cli/security/gitleaks-adapter.ts` (search: `No size limit is passed either`).

---

## Footgun: Suites that share a scan cache compete for the same lock

**Status:** active | **Created:** 2026-12-15 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether two test files that run `goat-flow security run` may run at the same time.
**Trigger phase:** VERIFY

**Prevention:** Give each suite a separate private `XDG_CACHE_HOME` and keep it unchanged between preview and run. Run cases that share a cache one at a time unless they test contention.

**Symptoms:** A run case fails now and then with state `withheld`, exit 2 and the reason `Another security scan is already running.`

**Why it happens:** `runApproved` keeps the lock on `scan.lock` through cleanup. A second scan using the same cache is withheld. A separate temporary folder alone does not change the lock location.

**Evidence:** Under the earlier per-user socket, `test/integration/security-command.test.ts` and `test/integration/security-gitleaks-command.test.ts` failed 2 of 3 runs with `--test-concurrency=2`. At concurrency 1 the same suites and the other security and contract tests passed 228 of 228. The cache lock is now checked in `test/integration/security-command.test.ts` (search: `isolates concurrent caches`) and held by `src/cli/security/containment.ts` (search: `function acquireScanLock`).

---

## Footgun: A saved scanner report is untrusted input when goat-flow reads it back

**Status:** active | **Created:** 2026-12-16 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Check both the format of saved fields and what the report's origin can establish.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-12-18
**Severity:** CORRECTNESS

**Prevention:** Give every value that leaves the reader a fixed form: a digest, a version, a rule name or a word from a list. Where any text is legal, such as a path, cap its length and escape it again. Skip the whole file when a value does not fit, and never quote that value in the reason.

For imports, validate the fields before clearing the local run's approval, time, scope, revision and digests. Keep commits attached to individual leads. Test the reader by editing the saved Markdown because the writer already removes local run details from imports.

**Symptoms:** `goat-flow security compare` prints a sentence someone typed into a report's version or state field, and an agent reads it as part of goat-flow's own result.

**Why it happens:** The writer escapes everything it saves, but a project can contain a report the writer never made. Matching the report's layout proves only that a field is in the right place. Recomputing a lead's identity does not help either, because whoever edits the rule can also recompute the identity.

**Evidence:** The first reader checked the layout and each lead's identity. Seven reports with CANARY text planted by hand were then compared, and six put it in the result: version, state, revision, digest, a hidden direction character and a prose rule name. Only the repeated field was refused. With fixed forms, all seven are skipped. Owners: `src/cli/security/saved-reports.ts` (search: `function patternValue`) and `test/unit/security-history.test.ts` (search: `planted by hand`).

**Recurrence 2026-12-18:** Changing only `Evidence` from `executed` to `imported` left `src` and a full revision in the comparison alongside a message that imports have no scope. The reader now clears both and still rejects an impossible date. See `src/cli/security/saved-reports.ts` (`readReport`) and `test/unit/security-history.test.ts` (search: `shows why an import or an empty scan`).

---

## Footgun: An unrelated packed tag can hide the revision in a file preview

**Status:** active | **Created:** 2026-12-18 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Apply the history copier's ref restrictions only when selecting history.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** When the current branch has no loose ref, read the bounded packed list and match the exact branch name and a full object ID. History scans must still validate every ref they copy.

**Evidence:** Adding the Git-valid tag `refs/tags/@scope/package@1` changed a file preview's revision to `unresolved` because the lookup validated every name against the copier's narrower rules. The same fixture now resolves the branch and still refuses history selection. See `src/cli/security/git-history.ts` (`packedBranchRevision`, `isPackedRefLine`) and `test/unit/security-git-history.test.ts` (search: `resolves only the current packed branch`).

---

## Footgun: A trimmed lead list turns into evidence that a lead is gone

**Status:** active | **Created:** 2026-12-16 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Whether a later command may read meaning into a lead that an edited list does not contain.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Record how many items the producer returned and refuse a list of any other length, both when the report is saved and when it is read back. Tell the reviewer to mark an unwanted lead `refuted` instead of deleting it.

**Symptoms:** The scanner returned one lead in both scans. After the second review dropped it, the saved report said `The scanner returned no leads` and `goat-flow security compare` said `not-reported`.

**Why it happens:** A person or an agent edits the JSON between `run` and `report`. Once an empty place in a list has a meaning, deleting a line becomes a claim. Every remaining field was still valid, so no check failed.

**Evidence:** Reproduced with two approved scans by the test stand-in for Semgrep. With `leadCount`, the trimmed JSON is refused with exit 2 and the lead stays `reported`. Owners: `src/cli/security/security-report.ts` (search: `document.leadCount !== leads.length`) and `src/cli/security/saved-reports.ts` (search: `does not hold every lead`).

---

## Resolved Entries

On 2026-12-16 we evaluated Trivy 0.77.0 for local use. [ADR-080](../decisions/ADR-080-choose-local-security-scanners.md) leaves these checks to project CI. These observations describe the evaluation fixtures.

- **Project settings changed the result.** With the fixture’s `trivy.yaml` in effect, the report contained no results. The same run with empty settings and ignore-file arguments reported six lodash advisories. The evaluation used `--ignorefile=` in `src/cli/security/trivy-adapter.ts` and excluded `.trivyignore.yaml` in `src/cli/security/scan-snapshot.ts`.
- **A normal exit hid incomplete coverage.** Trivy logged a parse error for a malformed `main.tf` and exited 0. Beside a valid lockfile, a malformed `package-lock.json` disappeared from the report. In the evaluation, `src/cli/security/trivy-adapter.ts` distinguished the expected `Falling back to embedded checks` message from errors and reported selected lockfiles missing from the results.
- **Inline exclusions hid configuration results.** A single comment took both the Terraform and CloudFormation fixtures from nine leads to zero. A Dockerfile check disappeared without a log message. The evaluation counted these files with `TRIVY_IGNORE_COMMENT` in `src/cli/security/scan-snapshot.ts`. The message in `src/cli/security-command.ts` named `trivy:ignore` and `tfsec:ignore` and marked coverage partial.

The learning-loop check reported six stale references when these evaluation notes used live search anchors. It checks the whole bucket, including resolved history. Keep historical identifiers in the account of the trial and point current guidance at live owners (`src/cli/stats/stats.ts`, search: `collectBucketFindings`).
