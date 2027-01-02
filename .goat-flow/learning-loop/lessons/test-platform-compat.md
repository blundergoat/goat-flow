---
category: test-platform-compat
last_reviewed: 2026-12-28
---

**Scope:** Platform and runtime differences that break tests - CI Node versions older than local, Windows path/URL shapes and symlink privileges, filesystem-clock skew, time zones, and npm scripts that assume a POSIX shell. Choosing and invoking the runner is [test-execution-environment.md](test-execution-environment.md); shell and process behaviour under a test is [test-shell-environment.md](test-shell-environment.md).

## Lesson: Test runners need CI-runtime reproduction when local Node is newer

**Status:** active | **Created:** 2026-06-07 | **Incident count:** 14 | **Latest occurrence:** 2026-12-07
**Severity:** INTEGRATION

**Prevention:** When changing test infrastructure or platform-sensitive runtime code, reproduce the package's minimum supported Node path or the exact CI runner before treating local output as release evidence. Prefer CLI-shaped `node --import tsx --test ...` execution when CI already proves that form, and keep `scripts/run-tests.mjs` aligned with the `engines.node` floor. For shell-wrapped binaries, put the alternate Node on `PATH`; do not pass the wrapper to Node. Timing overrides must define zero explicitly and include a future-timestamp fixture instead of assuming the filesystem clock never leads `Date.now()`. A Windows path comparison that decides ownership or containment must handle aliases by proven filesystem identity, not case and separators alone. Evidence anchors: `scripts/run-tests.mjs` (search: `--import`), `test/unit/quality-draft-capture.test.ts` (search: `disables the mtime gate when the stability window is zero`), and `test/unit/hook-registrar-surfaces.test.ts` (search: `uses directory identity when Windows aliases have different spellings`).

**What happened:** PR #48 local verification ran on Node 22 and passed the programmatic `node:test` runner path. GitHub Actions ran Node 20.20.2 and failed every `.ts` test with `TypeError [ERR_UNKNOWN_FILE_EXTENSION]: Unknown file extension ".ts"` because the programmatic runner's `execArgv: ["--import", "tsx"]` path did not behave like the CLI preload path on the supported minimum Node version.

**Incident ledger:**

- **Recurrence 2026-12-07:** The complete native preflight proved a timed-out evaluator and its child had stopped, then the test fixture's immediate recursive cleanup raised Windows `EPERM`; the same case passed alone. Keep the process-tree assertions unchanged and give only the Windows temporary-directory removal a bounded retry window, while all persistent and non-Windows cleanup errors still fail the test. Evidence: `test/unit/hook-launch.test.ts` (search: `maxRetries`).

- **Recurrence 2026-12-07:** The configured-audit transport fixture repeated both native Windows Unicode-path failures: direct recursive `cpSync()` left the managed hook root incomplete, and its generated missing-evaluator scenario used single-file `rmSync()`. Stage the hook tree under the ASCII parent before renaming it into place, and use `unlinkSync()` for the executed evaluator. Evidence: `test/integration/hook-native-audit-configured.test.ts` (search: `stagedHooks`).

- **Recurrence 2026-12-07:** Under the native Windows `--import tsx` test runner, `cpSync()` returned success but copied zero entries when its recursive destination was beneath a path containing the goat emoji. Copy the hook tree to an ASCII sibling first, then rename that complete directory into the Unicode fixture path; retain the Unicode path because it is part of the transport contract. The embedded missing-dispatcher transition also uses `unlinkSync()` so it exercises absence rather than the single-file `rmSync()` defect. Evidence: `test/integration/hook-native-audit-discovery.test.ts` (search: `stagedHooks`).

- **Recurrence 2026-12-07:** A native Windows audit fixture executed an `.mjs` file beneath a path containing the goat emoji, then `rmSync()` returned without removing that one file. The intended unavailable-dispatcher assertion therefore exercised the still-installed dispatcher and received `null`. Use `unlinkSync()` for this single-file transition; the same measured fixture removed the file immediately and reached the unavailable branch. Because the operation runs in a generated child runner, its embedded import list must own `unlinkSync`; changing only the outer test import produced a measured `ReferenceError`. Evidence: `test/integration/hook-native-audit-mechanism.test.ts` (search: `unlinkSync(dispatcher)`).

- **Recurrence 2026-12-07:** Native Windows fast tests rejected Gruff's valid PowerShell retry command because three assertions required the POSIX-only sequence `gruff-ts hook`. The runtime deliberately emits the resolved executable as `& '<path>\gruff-ts' hook`; verify the executable and literal argument suffix without assuming one shell's quoting. Evidence: `src/hooks/gruff/analyzer.mts` (search: `Format the selected executable and literal arguments for a retry`) and `test/integration/gruff-code-quality-failures.test.ts` (search: `limits analyzer stderr to three lines`).

- **Recurrence 2026-10-23 (native controller):** The manual Windows matrix rejected configured scan roots while Linux passed. The native port compared path strings even though the CLI already recognized aliases by directory identity. A controlled alias fixture reproduced that rejection and verified acceptance only for matching directory IDs; other directories, files, missing paths and zero IDs remain rejected. Carry the identity contract into runtime ports and rerun the actual Windows job before claiming host coverage. Evidence: `src/hooks/post-turn/controller.mts` (search: `samePhysicalDirectory`); `test/integration/post-turn-safety-controller.test.ts` (search: `uses directory identity when an alias`).

- **Recurrence 2026-10-17:** Node 20.12.0 CI exposed two fixture assumptions: WSL reached a 250 ms hook deadline before the descendant-start marker, and Windows raised initial-directory EBUSY despite configured rmSync retries. Reproductions confirmed both. Keep the marker and prompt-return assertion with enough startup time; explicitly retry only transient Windows EBUSY and propagate persistent errors. Inspect the floor runtime's failing filesystem path instead of assuming an option covers it. Evidence: `test/unit/hook-registrar.helpers.ts` (search: `withTempProject`).

- **Recurrence 2026-08-01:** PR #57's Node 20 CI failures came from treating `stableMs: 0` as an active mtime check. Future filesystem timestamps suppressed fresh drafts. Zero now disables the check, with a future-mtime regression in `test/unit/quality-draft-capture.test.ts` (search: `disables the mtime gate when the stability window is zero`).

- **Recurrence 2026-08-02:** Passing Gruff's POSIX wrapper to Node as JavaScript caused a false `SyntaxError`. Put the alternate Node on `PATH` and execute the wrapper normally; this proved `gruff-ts 0.4.0` ran. The npm invocation is owned by `package.json` (search: `"gruff-ts": "gruff-ts"`).

- **Recurrence 2026-08-18:** PR #60's Windows jobs failed three post-turn cases because the root gate compared directory spellings, suppressing Stop registration for another alias of the same Git root. Keep the spelling fast path, then compare device and inode/file ID. The alias regression is in `test/unit/hook-registrar-surfaces.test.ts` (search: `uses directory identity when Windows aliases have different spellings`); the exact Windows job remains the release proof.

- **Recurrence 2026-10-17:** Node 24.21.0 failed nine native audit/probe cases that passed on Node 22.22.1 and 20.11.0: `--import tsx` started esbuild inside the restricted child, and the guard refused it. Build first with the producer runtime, then import built CLI JavaScript; keep the compiler outside the consumer allowlist. Evidence: `test/helpers/spawn-guard.mjs` (search: `GOAT_TEST_SPAWN_DENIED`), `test/integration/hook-direct-native-probe.test.ts` (search: `PROBE_MODULE`) and `test/integration/hook-native-audit-mechanism.test.ts` (search: `MECHANISM_MODULE`).

- **Recurrence 2026-10-17:** The hosted hook matrix lacked supported Bash on macOS and jq in WSL. Windows expanded short fixture paths, omitted the admitted PowerShell directory from restricted PATH and reported EPERM during timeout teardown. Provision retained controls' tools, use native physical paths, include admitted executable directories on PATH and bound cleanup retries. Local WSL proof did not cover the other hosts. Evidence: `.github/workflows/ci.yml` (search: `Prepare macOS Bash controls`), `test/integration/hook-command-native-replay.test.ts` (search: `realpathSync.native`), `test/helpers/restricted-consumer-env.ts` (search: `powershellDirectory`) and `test/unit/hook-registrar.helpers.ts` (search: `maxRetries`).

- **Recurrence 2026-10-17:** Windows/20.11.0 hook CI stopped reporting progress while the same suites passed on Linux, macOS and Windows/24.21.0. A native Windows probe isolated an upstream filesystem defect: creating an emoji directory returned ENOENT, and recursive creation hung until the parent's three-second timeout. The same recursive probe and focused launcher checks passed on 20.12.0. Keep the Unicode-path assertions and seek approval for a runtime-floor amendment rather than hiding the gap with ASCII fixtures. Evidence: `test/unit/hook-launch.test.ts` (search: `project '$& 🐐`), `test/integration/hook-command-native-replay.test.ts` (search: `native's flow & (quoted) [fixture] 🐐`), `package.json` (search: `"engines"`) and the [upstream Windows filename incident and 20.12.0 backport](https://github.com/nodejs/node/issues/48673). The bounded local reproduction establishes the filesystem defect; it does not establish the complete hosted job's state.

**Root cause:** Local verification did not reproduce the supported runtime, host tools, path aliases or filesystem timing. A local pass could therefore miss failures in CI's actual environment.

---

## Lesson: `node --import <abs-path>` on Windows needs a file:// URL

**Status:** active | **Created:** 2026-05-11 | **Evidence:** ACTUAL_MEASURED
**Trigger phase:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-12-07

**Prevention:**
1. Any caller that spawns Node with `--import`, `--loader`, or `--experimental-loader` and passes an absolute path must convert it via `pathToFileURL` first.
2. Same rule applies to dynamic `import()` of absolute paths in production code on Windows. `import("D:\\...\\foo.js")` will throw; `import(pathToFileURL("D:\\...\\foo.js").href)` works.
3. On `ERR_UNSUPPORTED_ESM_URL_SCHEME`, check the loader argument before changing analyzer or CLI behavior.

**What happened:** Two `runCLI` test helpers (`test/unit/quality-command.test.ts`, `test/integration/quality-history-diff.test.ts`) passed `join(PROJECT_ROOT, "node_modules", "tsx", "dist", "loader.mjs")` to `spawnSync(process.execPath, ["--import", TSX_LOADER_PATH, ...])`. On Windows the path is `D:\dev-lab\...\loader.mjs`. Node's ESM loader rejected it with `ERR_UNSUPPORTED_ESM_URL_SCHEME: Only URLs with a scheme in: file, data, and node are supported by the default ESM loader. On Windows, absolute paths must be valid file:// URLs. Received protocol 'd:'.` Every test that shelled out via the helper failed with exit 1 - the failures looked like CLI bugs but came from the spawn shape. The 25-test full-suite failure baseline on 2026-05-11 included these as 7-8 of the original count.

**Root cause:** Node's `--import` flag goes through the ESM loader, which parses the value as a URL. Drive-letter `D:` looks like a scheme. POSIX absolute paths happen to be valid `file://`-less URLs on Linux/macOS so the bug never surfaces there.

**Fix:** Convert the loader path via `pathToFileURL(...).href` before passing to `--import`:
```ts
import { pathToFileURL } from "node:url";
const TSX_LOADER_URL = pathToFileURL(
  join(PROJECT_ROOT, "node_modules", "tsx", "dist", "loader.mjs"),
).href;
spawnSync(process.execPath, ["--import", TSX_LOADER_URL, CLI_PATH, ...args], ...);
```

**Recurrence 2026-10-23:** Native Windows Node 20.12.0 rejected the npm analyzer loader with protocol `c:` during a Windows proof run. `src/hooks/gruff/analyzer.mts` (search: `packagedGruffCommand`) passed an absolute `tsx` filename to `--import`; the existing case in `test/integration/gruff-code-quality-quiet-feedback.test.ts` (search: `launches the installed Gruff npm package through Node without its shell wrapper`) exposed the failure. Convert the loader with `pathToFileURL(loader).href` and repeat the native package launch.

**Recurrence 2026-12-01:** On Windows the Gruff warning ratchet ran gruff-ts 0.6.0's `bin/gruff-ts` sh shim through Git Bash, and the shim passes tsx's absolute path to `--import`, so every run exited 2 with `ERR_UNSUPPORTED_ESM_URL_SCHEME` (protocol `c:`). The ratchet passed no loader itself; the dependency's wrapper carried the defect. Start the package CLI through Node with a file-URL loader instead of running its shell wrapper. Evidence: `scripts/check-gruff-warning-ratchet.mjs` (search: `pass tsx as a file URL`) and `test/integration/gruff-warning-ratchet.test.ts` (search: `launches the installed analyzer through the production ratchet`).

**Recurrence 2026-12-07:** On Windows, the Gruff playbook's availability check found `node_modules/.bin/gruff-ts`, the same sh shim, and its `--version` call failed with `ERR_UNSUPPORTED_ESM_URL_SCHEME`. Gruff was installed: launching the package CLI through Node with tsx as a file URL, as the ratchet does, ran the before-and-after comparison cleanly. A failed shim call on Windows is this loader defect, not a missing tool. Evidence: `.goat-flow/skill-docs/playbooks/gruff-code-quality.md` (search: `"$PWD/node_modules/.bin/$target"`) and `scripts/check-gruff-warning-ratchet.mjs` (search: `pass tsx as a file URL`).

---

## Lesson: Windows test runs require explicit EPERM handling for symlink fixtures

**Status:** active | **Created:** 2026-05-11 | **Trigger phase:** ACT | **Incident count:** 7 | **Latest occurrence:** 2026-12-27
**Severity:** INTEGRATION
**Caught at:** VERIFY

**Prevention:**
1. Isolate a privileged link operation before treating its EPERM as a capability skip; unexpected setup failures must propagate.
2. The skip message must name the platform constraint so a reader knows why coverage dropped, not just that it dropped.
3. Do not decide a capability skip from process.platform; probe the operation because privileges depend on the host context. A supported equivalent fixture, such as a Windows directory junction, can retain the invariant without a skip.
4. Capture the underlying error name, code, syscall, path and destination before a saver wraps it. Distinguish symlink refusal from rename or open failure, and name a capable host that runs any skipped security invariant.
5. Split mixed fixtures before adding a capability skip. A symlink limitation must not suppress hard-link checks or unrelated revision and receipt assertions.

**What happened:** Three tests (`main-module guard via symlink`, `skips symlink entries in skill walk roots`, `rejects upload paths that escape through symlinked components`) call `fs.symlinkSync()` to build fixtures. On Windows without Developer Mode (or admin rights), `symlinkSync` throws `EPERM: operation not permitted`. The tests failed because they treated the fixture setup as guaranteed; the production code under test is correct on all platforms, but the test harness can't reach it.

**Root cause:** Windows blocks unprivileged symlink creation by default. Test fixtures need to be defensive about platform capabilities. Plain `assert.fail`-on-error is wrong because the test infrastructure - not the code under test - is unreachable.

**Fix:** Wrap `symlinkSync` in a helper that catches `EPERM` and calls `t.skip(...)`:
```ts
function symlinkOrSkip(t: TestContext, target: string, link: string): boolean {
  try { symlinkSync(target, link); return true; }
  catch (err) {
    if (err instanceof Error && (err as NodeJS.ErrnoException).code === "EPERM") {
      t.skip("Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)");
      return false;
    }
    throw err;
  }
}
```
Each test that uses `symlinkSync` accepts a `TestContext` arg (`(t) => { ... }`) and bails early when the helper returns false. Evidence: `test/integration/main-guard.test.ts` (search: `symlinkOrSkip`), `test/unit/skill-quality/helpers.ts` (search: `symlinkOrSkip`), `test/unit/terminal-uploads.test.ts` (search: `symlinkOrSkip`).

Incident ledger: distinguish a missing fixture capability from a product failure, and keep unrelated assertions running.

- **Recurrence 2026-12-27:** The instruction-evaluator test stopped at its first file link with Windows `EPERM`. A directory junction let the same host exercise both rejected paths and the oversized-file assertion. The isolated test passed with zero skips. `test/unit/instruction-evaluator.test.ts` (search: `reports rejected reads and unsafe references`).

- **Recurrence 2026-08-22 (ACTUAL_MEASURED):** Three managed-shape fixtures and an existing scan-root fixture raised symlink `EPERM`; hard-linked variants ran. Guard only link mutations at their owning `TestContext`, preserving other filesystem failures. Anchors: `test/unit/hook-registrar-surfaces.test.ts` (search: `mutateOrSkip`) and `test/unit/hook-registrar.helpers.ts` (search: `MANAGED_SHAPE_MUTATIONS`).
- **Recurrence 2026-08-22 (ACTUAL_MEASURED):** Focused ADR-053 suites passed, but the native fast suite failed on unguarded symlinks and a `C:\...` hook path whose backslashes Bash consumed, returning 127. Anchors: `test/unit/hooks-runtime-evidence.test.ts` (search: `still executes a regular in-checkout hook script`).
- **Recurrence 2026-08-27 (ACTUAL_MEASURED):** Gruff smoke reached 18 passes and six failures: two symlink refusals and four synthetic Windows mode-bit mismatches. Launcher tests reached 34 passes with three symlink failures; seven focused timeout/path/output controls and the Gruff provider suites passed. Anchors: `test/integration/gruff-code-quality-smoke.test.ts` (search: `accepts a contained configured analyzer symlink`) and `test/fixtures/hooks-bash/workflow/hooks/gruff-code-quality.sh` (search: `non-executable config override diagnostic failed`).
- **Recurrence 2026-09-13:** The change passed save but failed three race fixtures: symlink refusal after two successful renames and rename refusal with an open descriptor. Junctions preserved the redirect assertions; a separate rename probe skipped only that syscall's EPERM, while Linux ran all assertions. Anchors: `test/unit/quality-subcommands.test.ts` (search: `DIRECTORY_LINK_TYPE`, `first-save race replaces an existing ancestor`, `allocation follows a swapped parent`), `test/unit/quality-save-safety.test.ts` (search: `rename-probe`, `allocated report parent moves during writing`), and `src/cli/quality/quality-command.ts` (search: `could not persist the validated report`).
- **Recurrence 2026-09-27:** The native 1.17.0 assessment reported 71 failures across product defects and assumptions about privileges, modes, signals and paths. The capability probe and platform-specific assertions preserve surrounding behavior checks. A recheck separated incompatible revisions and hard-link receipts from symlink skips. Anchors: `test/helpers/symlink-capability.ts` (search: `symlinkTestOptions`), `test/unit/quality-draft-staging.test.ts` (search: `win32`), `test/unit/review-validate.helpers.ts` (search: `ETIMEDOUT`), `test/integration/review-validate-authority.test.ts` (search: `refuses incompatible execution views without requiring symlinks`), and `test/unit/quality-draft-capture.test.ts` (search: `receipt destination`). Run the complete native suite after focused repairs.

---

## Lesson: Archive tools need shell-native relative paths on Windows

**Status:** active | **Created:** 2026-08-27 | **Trigger phase:** VERIFY | **Incident count:** 2 | **Latest occurrence:** 2026-10-25
**Severity:** INTEGRATION

**Prevention:** Give shell-oriented archive tools relative paths from an explicit `cwd` when a fixture controls both locations. This avoids drive-letter parsing and works on POSIX too. Re-run the complete archived-package canary after correcting the transport; do not replace it with a source-tree test. Evidence anchor: `test/integration/packaged-hook-install.test.ts` (search: `basename(packedArchivePath)`).

**What happened:** The archived-package canary failed before it could execute Goat Flow. Node passed GNU tar an absolute `C:\...` archive path; tar interpreted the drive-letter colon as its remote-archive syntax and reported `Cannot connect to C: resolve failed`. Both package tests failed even though `npm pack` had produced the archive correctly.

**Root cause:** A child process can start successfully while still receiving paths in the wrong dialect. Git for Windows supplied a POSIX-oriented tar, but the native Node parent passed a Windows drive path to tar's `-f` argument.

**Recurrence 2026-10-25:** A native Windows Node 20.12.0 package canary passed five cases, then the pinned 1.18.0 upgrade failed before extraction: GNU tar 1.35 parsed the absolute archive drive letter as a remote host and returned 128. The same archive listed successfully with a relative filename and explicit working directory on Node 20.12.0 and 24.21.0. Windows bsdtar 3.8.9 accepted both forms, so a probe must match the suite-selected archive tool. Evidence: test/integration/packaged-hook-install.test.ts (search: "upgrades a complete pinned 1.18.0 install while preserving disabled choices and user files").

---

## Lesson: Shared npm build scripts must avoid shell builtins on Windows

**Status:** active | **Created:** 2026-04-29

**Prevention:** For shared npm scripts that create, remove, copy, discover, or glob files, prefer `node:fs` or an explicit cross-platform helper instead of raw `rm -rf`, `mkdir -p`, `cp`, `chmod`, shell command substitution, or shell-expanded globs in `package.json`. Evidence anchors: `package.json` (search: `require('node:fs').rmSync`), reproduction command `cmd /d /c "mkdir -p dist/dashboard"` -> `The syntax of the command is incorrect.`

**What happened:** `npm run dashboard` failed on Windows during `build:dashboard` with `The syntax of the command is incorrect.` even though Git's Unix tools were available on `PATH`. Reproducing the subcommand under `cmd.exe` showed `mkdir -p dist/dashboard` failing before the later copy steps ran.

**Root cause:** npm uses `cmd.exe` by default on Windows when `script-shell` is unset. Mixed shell chains are only partially portable in that setup: external GNU helpers such as `rm`, `cp`, and `chmod` may resolve from Git for Windows, but `cmd` still intercepts builtins like `mkdir` and applies Windows syntax rules.

**Updated 2026-06-07:** Windows preflight exposed the same portability class in test scripts: `npm run test:fast` failed before the suite started because `cmd.exe` parsed the Bash-only `$(find ... | sort)` expression as a Windows command, producing `'sort)' is not recognized as an internal or external command`. The fix moved test discovery into `scripts/run-tests.mjs` (search: `filesForMode`) and changed `package.json` (search: `node scripts/run-tests.mjs fast`) so `test:fast`, `test:coverage`, `test:slow`, and `test:performance` no longer depend on npm's shell.

---

## Lesson: Query WSL identity before changing its version

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Query the installed WSL version before requesting a conversion, and require hosted execution evidence after changing provisioning.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Use `wsl --list --verbose` to inspect the target distribution and check the command status. Convert only when the requested version is absent, then query again. Keep the kernel check and fail on unavailable identity or a failed conversion. A conversion command is a state change, not an idempotent readiness probe.

**What happened:** PR #69's `hook-port-controls-wsl` job installed Ubuntu and successfully launched its echo command. The subsequent unconditional `wsl --set-version Ubuntu-22.04 2` reported that the distribution was already the requested version, followed by `WSL_E_VM_MODE_INVALID_STATE`. The workflow threw `WSL2 conversion failed` before reaching its identity listing or restricted controls. Treating an already-satisfied conversion as a safe probe blocked the intended proof.

**Evidence:** `.github/workflows/ci.yml` (search: `Require WSL2`, `WSL2 conversion failed`); [failed hosted job](https://github.com/blundergoat/goat-flow/actions/runs/38199639896/job/114649958758). A disposable PowerShell branch fixture reproduced the old failure and exercised seven proposed success/refusal paths. That fixture does not establish hosted WSL2 kernel availability or passing restricted controls; rerun the original hosted job before accepting that proof.

---

## Lesson: Provision native build dependencies in fresh WSL distributions

**Status:** active | **Created:** 2026-10-12 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Inspect native dependency install scripts before treating a fresh WSL distribution as equivalent to a provisioned Linux CI runner.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Provision the build prerequisites required by locked native dependencies before installation. Preserve install-script output when diagnosing an optional package that disappears: a successful npm exit does not prove that every optional dependency installed.

**What happened:** I added the hosted WSL controls with curl, Git and archive tools, but omitted Python and a compiler toolchain. After the WSL identity correction, the [next hosted job](https://github.com/blundergoat/goat-flow/actions/runs/38208889365/job/114678400988) passed its identity and kernel checks, then failed compilation because `node-pty` was absent despite a successful `npm ci`.

**Evidence and limit:** `package.json` (search: `optionalDependencies`) pins `node-pty` 1.1.0. That package's install script falls back to `node-gyp rebuild` because it ships no Linux prebuild. In two disposable installs on Node 22.22.1/npm 10.9.4, making `make` unavailable produced exit zero with `node-pty` absent; the otherwise identical install with the compiler available retained the package. This proves the omission mechanism, not the hosted machine's exact failure: the hosted job used npm 11.19.0 and did not retain its optional-package failure detail. `.github/workflows/ci.yml` (search: `WSL floor and LTS controls`) owns provisioning; `src/cli/server/terminal.ts` (search: `type NodePtyModule`) still requires the package's types at build time. Hosted execution remains open.

---

## Lesson: Executable stubs need a PATHEXT name on Windows

**Status:** active | **Created:** 2026-12-19 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** When a test plants a fake executable for a PATH lookup, give it a `.cmd` name on Windows and remove every spelling of the inherited PATH key before setting a replacement.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** On Windows, name a stub executable with an extension the lookup accepts, such as a `.cmd` file containing `@exit /b 0`; keep the `#!/bin/sh` stub for POSIX. When the child environment spreads `process.env`, drop `Path` as well as `PATH` before adding the test's own search path, as [Windows environment filters need mixed-case native proof](platform-verification.md) requires. Run a PATH-dependent test natively on Windows before calling it portable, because CI runs the fast suite only on Ubuntu. Evidence anchor: `test/unit/manual-test-gif-recorder.test.ts` (search: `matches only PATHEXT extensions`).

**What happened:** On Windows, `stops before the journey when the clip could not be saved` failed. The recorder reported `ffmpeg and ffprobe not on PATH. The journey was not run.` where the test expected the `REVIEW_GIF` path refusal. The test had planted extensionless `#!/bin/sh` stubs for `ffmpeg` and `ffprobe`.

**Root cause:** On Windows, Python's `shutil.which` matched only names that end in a PATHEXT extension, so the converters directory behaved like the empty one. The spread `process.env` also kept Windows' `Path` key beside the test's `PATH`. On POSIX, `shutil.which` accepts any executable file, so the same stub is found there.

**Evidence:** Measured 2026-12-19 with Python 3.13.7 on Windows 11: `shutil.which("ffmpeg", path=<directory holding the extensionless stub>)` returned `None`. After the fix, the test file passed 5 of 5 on Windows with none skipped.

---

## Lesson: A test that expects a UTC date in a local-date filename fails in US time zones

**Status:** active | **Created:** 2026-12-28 | **Evidence:** ACTUAL_MEASURED
**Decision changed:** Start a test from a local time when it checks a local-date filename, and run it in a zone west of UTC before calling it portable.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** goat-flow names each event file by the local date. When a test expects one of those names, build its timestamp from a local time, such as `new Date(2026, 4, 17, 12).toISOString()`. That is noon on 17 May in every time zone, so the test can keep `2026-05-17.jsonl` written out. A fixed UTC timestamp can't do this. Midnight UTC is still the previous day in New York, and midday UTC is already the next day in New Zealand. Then run the test file with `TZ=America/New_York` as well as the usual zone.

**What happened:** Three tests passed in UTC and in the zones tried east of it, and failed in New York. Two in `test/unit/evidence-envelope.test.ts` wrote an event at midnight UTC and expected `2026-05-17.jsonl`. One in `test/unit/plans-time.test.ts` expected `1970-01-01.jsonl`. A run of all 318 test files with `TZ=America/New_York` on 2026-12-28 had these three failures out of 6,592 tests. Starting each test from local noon fixed them, and both files then passed in ten zones from 12 hours behind UTC to 14 ahead.

**Root cause:** The expected name was written as the timestamp's UTC date, but the product uses the local date. CI sets no time zone and passed, so nothing in the usual runs showed the mistake.

**Evidence:** `src/cli/evidence/envelope.ts` (search: `function localCalendarDate`), `test/unit/evidence-envelope.test.ts` (search: `LOCAL_NOON_TIMESTAMP`; `rejects a symlinked daily event file`; `rejects a hardlinked daily event file`) and `test/unit/plans-time.test.ts` (search: `records pause, category change, and finalization`).
