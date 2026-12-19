---
category: cli
last_reviewed: 2026-12-19
---

## Footgun: An additive classification rule can silently delete a published state value

**Status:** active | **Created:** 2026-08-16 | **Evidence:** ACTUAL_MEASURED

**Prevention:** After adding or reordering any branch in a classifier whose output is a published contract, grep the repo for every sibling value and confirm each still has a producer. A value with no producer is a contract removal, not dead code, and needs the same doc, fixture, and changelog treatment as any breaking change. Anchors: `src/cli/managed-setup-preview.ts` (search: `classifyManagedSetupFile`) and `test/unit/managed-setup-preview.test.ts` (search: `name: "local-preserved"`).

**Symptoms:** A milestone item reads as purely additive, "add state X before blocker aggregation", and the implementation is one branch. Nothing warns that a sibling state became unreachable: no test constructs the classifier's inputs looking for absence, and the type union still lists it, so the dead value stays in the JSON contract and user docs until someone greps.

**Why it happens:** A classifier is a chain of guarded returns. Adding a branch changes the reachability of every branch below it that shares a condition, and TypeScript checks exhaustiveness of the union, not reachability of its members.

**Evidence:** The 1.16.0 change added `local-preserved` to `src/cli/managed-setup-preview.ts` (search: `The package has nothing new to deliver here`). That branch owns `newExpectedSha256 === oldExpectedSha256`, the only producer of `local-edited`, which stayed exported in `ManagedSetupFileState`, listed in `BLOCKING_STATES`, documented in `docs/cli.md`, and asserted by three fixtures. Removing it meant repointing those fixtures at `both-changed`, the only managed conflict that still blocks.

## Footgun: Host-native paths leak into user-visible CLI output on Windows

**Status:** active | **Created:** 2026-05-11 | **Evidence:** ACTUAL_MEASURED

**Prevention:**
1. Treat every `path.*` result that reaches a string as a candidate for `.replace(/\\/g, "/")`: prompt text, audit findings, JSON output, dashboard URLs and labels, log messages, and shell snippets. `fs` calls can stay native; the rule is about display, not use.
2. When joining a host-native project path with a POSIX sub-path, prefer `path.posix.join(projectPath, sub).replace(/\\/g, "/")` so `path.resolve` cannot prepend a drive letter.
3. Test stubs that pattern-match on path strings must normalize incoming paths the same way; `test/unit/audit-command/helpers.ts` (search: `export function stubFS`) is the canonical example.
4. The Windows CI job (`.github/workflows/ci.yml`, search: `windows-hook-contracts`) runs hook spawn, path-claim, deny-hook drift, and one packaged-install contract, not path-emission tests, so probe emission changes on a Windows host before release.

**Symptoms:** Windows users see `C:\Users\developer\...` paths in setup prompts, audit `evidence` fields, skill scaffold output, glob results, and the `getCliCommand()` re-run hint. An agent that runs such a path inside a Bash subshell sees the backslashes act as escapes, and POSIX-shaped test assertions fail; a full-suite run on 2026-05-11 had 25 failures rooted here.

**Why it happens:** `path.join`, `path.resolve`, and `path.relative` use OS-native separators, and `node:fs` accepts either, so the bug is invisible until output is rendered.

**Evidence:** The retired Bash installer converted arguments with `toBashPath` in src/cli/install-invocation.ts at `d4da28d1`. Current code converts paths for setup prompts in `src/cli/prompt/compose-setup.ts` (search: `function displayTemplatePath`), CLI commands in `src/cli/paths.ts` (search: `function getCliCommand`) and audit findings in `src/cli/audit/check-agent-deny-runtime.ts` (search: `function evidencePath`).

The same conversion applies to glob results in `src/cli/facts/fs.ts` (search: `results.push(relative`), skill records in `src/cli/quality/skill-quality-content.ts` (search: `function relPosix`) and scaffold destinations in `src/cli/skill-author.ts` (search: `const proposedPath =`).

---

## Footgun: ESM main-module guard breaks under symlinks

**Status:** active | **Created:** 2026-04-24 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Never compare `resolve(process.argv[1])` directly to `fileURLToPath(import.meta.url)`; wrap both in `realpathSync()`. Run `test/integration/main-guard.test.ts` after any change to the entry-point guard. When Node 24+ becomes the minimum, replace the guard with `import.meta.main`.

**Symptoms:** The CLI exits 0 with no output and no stderr. Only `node dist/cli/cli.js` works, and scripts that spawn the CLI see the child die without a diagnostic.

**Why it happens:** npm installs `node_modules/.bin/goat-flow` as a symlink. `process.argv[1]` is the symlink path and `resolve()` does not follow it, while Node's ESM loader resolves `import.meta.url` to the real file, so the guard compares two different paths and `main()` never runs.

**Evidence:** `src/cli/cli.ts` (search: `isMainModule`) applies `realpathSync()` to both sides; `test/integration/main-guard.test.ts` (search: `launched through a symlink`) creates a temp-dir symlink and asserts output. Commit 918ca3e introduced the broken guard.

---

## Footgun: Diagnostic logs to stdout corrupt structured-output modes

**Status:** active | **Created:** 2026-05-25 | **Evidence:** EXTERNAL_REFERENCE

**Prevention:**
1. When adding or changing a CLI mode that emits structured stdout, detect the mode in `src/cli/cli.ts` before the logger is imported and route every log level to stderr for that mode. Detection must precede any import that could initialise logging.
2. Capture subprocess stdout and stderr separately; never merge a child's stdout into the parent's structured stream.
3. For every structured-output mode, keep a test that exercises a path known to log (cache miss, version check) and asserts the captured stdout still parses.

**Symptoms:** A command emits JSON, SARIF, JSONL, or CSV for a downstream parser, and the consumer fails, sometimes silently (jq returns nothing) and sometimes loudly ("unexpected token at line N"). The failure is intermittent because it needs a code path that logs during emission.

**Why it happens:** Loggers default every level to stdout, and any module imported anywhere can log during initialisation. A set-once env-var fix works only when it runs before the logger module is first imported.

**Evidence:** External: promptfoo PR #9329, where `code-scan --format sarif|json` printed through `console.log` while Winston's Console transport had no `stderrLevels`, so cache, telemetry, and update-check logs interleaved with the SARIF payload and GitHub Code Scanning rejected the upload; the fix set `PROMPTFOO_LOG_TO_STDERR=1` before the logger import. Local surfaces with the same shape: `src/cli/audit/render.ts` (search: "renderAuditJson") and `src/cli/audit/sarif.ts` (search: "renderAuditSarif"), plus JSON quality report exports under `src/cli/quality/`. The source-grep guardrail for banning stray `console.log` lives in `.goat-flow/learning-loop/patterns/verification.md` (search: `Source-grep guardrail`).

---

## Footgun: Number file identities lose precision on Windows NTFS

**Status:** active | **Created:** 2026-09-26 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Compare `dev` and `ino` only from stats read with `{ bigint: true }`. Number `Stats` round large NTFS file IDs, so a same-file check can accept a different file. On Windows, `constants.O_NOFOLLOW` and `constants.O_NONBLOCK` are undefined and OR to 0, so a post-read identity check is the only guard against a swapped final path component there. From WSL, probe Windows behaviour by running `/mnt/c/Program Files/nodejs/node.exe` against a built `dist/`.

**Symptoms:** Linux CI stays green because ext4 inode numbers fit in a JavaScript number. On Windows nothing fails visibly: two files whose IDs round to the same number pass a `dev`/`ino` comparison.

**Why it happens:** NTFS file IDs carry a sequence number in their high bits, which puts them near 1e17. A JavaScript number is exact only up to 2^53 (about 9e15), and at 1e17 adjacent representable values are 16 apart.

**Evidence:** Windows Node v24.9.0 on 2026-09-26: 5 of 6 fresh `%TEMP%` files returned a number `ino` different from the bigint `ino`, for example exact `87257242780323374` against number `87257242780323380`; the same probe showed both open flags undefined. Bigint identity checks: `src/cli/project-file.ts` (search: `hasSameFileIdentity`), `src/cli/path-write-claim.ts` (search: `isSameInspectedFile`), `src/cli/review-validate-anchors.ts` (search: `requireLiveContainment`).

## Footgun: Create-only writes need hard links that Windows cannot create on a WSL network path

**Status:** active | **Created:** 2026-12-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a command will publish a create-only file, probe hard-link support before its first write, and never answer `ENOTSUP` with a copy fallback.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:**
1. Before the first write, call `lacksHardLinkSupport` on the target when the plan contains a create-only publish, and stop with `HARD_LINK_UNSUPPORTED_ADVICE`.
2. Keep create-only publication on `linkSync`. A copy or exclusive-open fallback can expose a half-written seed, and an interrupted copy leaves a truncated file that later installs treat as user-owned.
3. Treat only `ENOTSUP` as missing hard-link support. Other link errors keep their own diagnosis.

**Symptoms:** From Windows, `goat-flow install '\\wsl.localhost\<distro>\<path>' --agent codex` wrote the skill docs and playbooks, then stopped with `atomic create failed for '.goat-flow/security-policy.md'`. The project kept those docs and empty hook folders, but had no hook dispatchers or agent registrations. The Claude profile failed at the same file.

**Why it happens:** User-owned seeds are published with `linkSync(payload, destination)`, so each one loses any race to an existing file and never appears half-written. Install writes system files before its first seed, so the failure appears only after those writes. Windows reaches WSL files through the `\\wsl.localhost` redirector, which supports rename and exclusive open but not hard links.

**Evidence:** Measured 2026-12-19 with Windows Node 24.9.0 against a WSL2 checkout. `linkSync` failed with `ENOTSUP` (`operation not supported on socket`), while `renameSync` and `openSync(path, "wx")` succeeded; the same link probe succeeded on NTFS. v1.20.0 and v1.21.0 carry the same create-only link. Install now stops before any write: `src/cli/install-command.ts` (search: `assertSeedsCanBeCreated`), `src/cli/installer/atomic-files.ts` (search: `lacksHardLinkSupport`), `test/integration/setup-install-atomic-staging.test.ts` (search: `stops a fresh CLI install before any write when the project cannot hard-link`). A Windows refresh of an existing WSL install that seeds nothing still completes. `goat-flow redact --output` and `goat-flow security report` publish through `linkSync` in `src/cli/evidence/create-only-file.ts` (search: `could not create the output link`); they were not measured on this path.

---

## Resolved Entries

> Historical record. These entries are no longer active traps.
