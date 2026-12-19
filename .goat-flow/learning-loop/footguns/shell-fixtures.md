---
category: shell-fixtures
last_reviewed: 2026-12-19
---

## Footgun: Temp roots and resolved paths spell the same file differently on macOS and Windows

**Status:** active | **Created:** 2026-12-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Canonicalize both sides with `realpathSync.native` before comparing a temp-directory path with one that TypeScript, Git or the OS resolved.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** When a test builds a path under `tmpdir()` and compares it with a path a tool resolved, pass both through `realpathSync.native` before `relative` or an equality check. The plain `realpathSync` follows the macOS link but keeps a Windows short name. A Linux pass does not cover this trap: rerun the test with `TMPDIR` set to a symlinked directory, and run the platform CI jobs, which start only on schedule or manual dispatch.

**Symptoms:** The weekly platform run on 2026-12-15 failed `runs fresh install through the archived CLI bin` on macOS and Windows with both Node versions. On macOS the declaration paths began with `../../../../../private/var/folders/`. On Windows the guard rejected `C:/Users/runneradmin/AppData/Local/Temp/...` as outside the package. Ubuntu and WSL passed.

**Why it happens:** On macOS `/var` links to `/private/var`, and TypeScript reports the resolved path. Windows runners spell the temp directory with a short name such as `RUNNER~1`, which TypeScript expands and the JavaScript `realpathSync` keeps.

**Evidence:** `test/integration/packaged-hook-canary.helpers.ts` (search: `canonicalPackageRoot`) and (search: `realpathSync.native(root)`) hold the fix. With `TMPDIR` set to a symlink, the single test failed on Linux with the macOS assertion shape before the fix and passed after it. A real directory passed both times. `test/integration/restricted-env-controls.test.ts` (search: `expands a Windows short temp name`) and `src/hooks/gruff/scope.mts` (search: `expands 8.3 short names`) document the same Windows trap. No platform run has yet confirmed the Windows half.

## Footgun: Shell startup can put real commands ahead of fixture mocks

**Status:** active | **Created:** 2026-10-24 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Establish mock precedence inside the launched shell and assert that the intended mock handled the request.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Prepend the fixture directory after shell startup, using quoted arguments to preserve paths. Verify mock calls in both success and failure cases; the parent's PATH alone does not establish which executable the child uses.

**Symptoms:** The landing-only deployment contract reached its readback check, then failed with `live landing page does not match tracked source after cache invalidation` on native Windows.

**Why it happens:** In the observed Windows environment, Bash startup put `/ucrt64/bin` before the fixture directory. AWS still resolved to its mock, but `curl` resolved to a real binary and read the live page. The comparison therefore used unrelated bytes instead of the fixture's copy of the tracked page.

**Evidence:** `test/contract/command-phrases.test.ts` (search: `keeps landing-only deployment bounded and proof-backed`) reproduced the failure on native Node 20.12.0. Reasserting the mock directory inside Bash made the unchanged success probe return zero. The repaired contract records `mock-curl` calls in both branches; its native Windows suite reported 110 passes, zero failures and zero skips on 2026-10-24. `scripts/deploy-landing.sh` (search: `verify_live_landing`) owns the byte comparison and was unchanged.

The source of this host's startup PATH reordering was not traced. Selecting native Git Bash did not itself guarantee mock precedence.

## Footgun: Native Windows paths need absolute checks and shell-safe fixture tokens

**Status:** active | **Created:** 2026-10-20 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Use the host path API for absolute Git paths; normalize only fixture tokens entering shell command text.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Test drive-qualified directories on native Windows after changing Git context or bulk pathspec handling. Keep filesystem and environment values native; render injected command-token paths with forward slashes before shell tokenization. Run the complete candidate corpus in both locales and retain safe-command controls beside denied writes.

**Symptoms:** A native Windows parity check on Node 20.12.0 found eleven differences per locale on 2026-10-20: six bulk restores were allowed, three safe commands were refused, and two denials named the wrong reason. WSL parity had zero differences for the same source set.

**Why it happens:** Three slash-prefix checks treated drive-qualified absolute paths as relative. Separately, corpus materialization inserted native backslashes into command text, where the shell tokenizer consumed them as escapes. Normalizing filesystem or environment values would conflate these two boundaries.

**Evidence:** `src/hooks/policy-segments.mts` (search: "trackPolicyGitShellDirectory"), `src/hooks/deny-dangerous/git-command.mts` (search: "selectGitDirectory") and `src/hooks/deny-dangerous/patterns-writes.mts` (search: "isBulkResolvedGitPathspec") own directory and pathspec classification. `src/hooks/policy-corpus.mts` (search: "commandTokens") separates command substitution from cwd/environment substitution.
