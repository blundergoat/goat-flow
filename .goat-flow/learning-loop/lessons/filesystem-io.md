---
category: filesystem-io
last_reviewed: 2027-01-02
---

**Scope:** File paths and I/O across runtimes - repeated-row and Unicode text replacement, Windows extended paths, non-fatal IO contracts, and Node wrapper typing. Fixtures that create the files a test asserts are [test-fixtures.md](test-fixtures.md).

## Lesson: Repeated documentation rows need section-scoped replacements

**Status:** active | **Created:** 2026-10-17
**Severity:** INTEGRATION
**Decision changed:** Bind repeated documentation rows to their owning sections and verify each section's inventory after edits.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 1 | **Latest occurrence:** 2026-10-17

**Prevention:** Transform an unchanged source once, or replace within explicit section bounds. Count the expected entries in each section; a whole-file count cannot prove placement. Preflight catches only part of this: it drops duplicate rows before comparing, and it does not compare the `src/hooks/` list.

**What happened:** Repeated first-match replacements added `policy-segments.mjs` twice under the workflow hook tree and omitted the installed hook tree. Isolated preflight rejected the installed inventory. A single pass over the original lines placed one entry in each of the three source/runtime trees.

**Evidence:** `.goat-flow/code-map.md` (search: `## workflow/`, `## .goat-flow/`) and `scripts/preflight-checks.sh` (search: `listed_hook_members`).

---

## Lesson: Probe WSL registry paths before choosing PowerShell path helpers

**Status:** active | **Created:** 2026-09-26
**Decision changed:** Use .NET path and file APIs for WSL VHDX discovery, and probe the actual registered paths before shipping the menu.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Build WSL VHDX paths with `[IO.Path]::Combine`, then inspect them with `[IO.File]` and `[IO.FileInfo]`. Test discovery against the registered WSL 2 distributions without shutting them down. Evidence: `scripts/wsl-compact.sh` (search: `$vhdPath = [IO.Path]::Combine`).

**What happened:** The first compaction-menu implementation used PowerShell `Join-Path`. A read-only Windows PowerShell probe raised `PSArgumentNullException` for one registration whose `BasePath` began with `\\?\`. After switching to the .NET APIs, the probe found the VHDX files for all three WSL 2 registrations on this machine on 2026-09-26. On 2027-01-02, `Join-Path` still raised that exception for an ordinary Windows folder written with the prefix.

**Root cause:** I assumed the path helper accepted every filesystem path form returned by the WSL registry without probing the registered values.

---

## Lesson: UTF-8 punctuation sweeps need post-replacement grep

**Status:** active | **Created:** 2026-05-23

**Prevention:** After any repo-wide Unicode punctuation rewrite, search the tracked files for the exact character. For an em dash in Bash, run `git ls-files -z | xargs -0 rg -n $'\u2014'`. In Perl, match the UTF-8 bytes with `s/\xE2\x80\x94/-/g`, or add `-CSD` so that `s/\x{2014}/-/g` works. Without `-CSD`, that second form exits 0 and changes nothing. All of these were replayed on 2027-01-02.

**What happened:** During a repo-wide em-dash-to-hyphen replacement, the first command exited zero but changed nothing because Perl's default byte-mode input did not match the Unicode codepoint pattern.

**Root cause:** I treated a successful bulk-rewrite command as evidence that a UTF-8 character replacement happened before checking the target character again.

---

## Lesson: Non-fatal filesystem tests should assert behavior before errno text

**Status:** active | **Created:** 2026-05-17

**Prevention:** For defensive filesystem tests, assert the stable contract first (`ok === false`, warning emitted, no throw) and keep errno matching broad enough for equivalent failure modes such as `EEXIST`, `ENOTDIR`, or "not a directory". Evidence anchors: `test/unit/evidence-envelope.test.ts` (search: `keeps append failures non-fatal`), `src/cli/evidence/envelope.ts` (search: `appendEvidenceEnvelope`).

**What happened:** While adding evidence-envelope tests, the first focused run failed because the non-fatal append-failure test expected `ENOTDIR` or "not a directory". The actual Node error for a file blocking `mkdirSync(..., { recursive: true })` was `EEXIST: file already exists`. The production behavior was correct: `appendEvidenceEnvelope()` returned `{ ok: false }` and emitted a warning without throwing, but the assertion overfit one possible filesystem errno.

On 2026-07-19 a new directory check began rejecting the blocked folder before `mkdirSync` runs, with its own message: `src/cli/evidence/envelope.ts` (search: `must be a project-local directory`). The error pattern had to be widened again. The assertions on `ok` and the warning did not change.

**Root cause:** I asserted incidental OS/Node error text instead of the behavioral contract. For non-fatal IO paths, the important proof is that the caller receives a failure result and the operation does not throw; the errno depends on which path segment is a file. On Linux with Node 22, a recursive `mkdirSync` gives `EEXIST` when that file is the target itself and `ENOTDIR` when it is a parent.

---

## Lesson: Overloaded Node filesystem helpers need concrete wrapper return types

**Status:** active | **Created:** 2026-07-19
**Decision changed:** When a wrapper narrows an overloaded Node filesystem API to one runtime shape, declare that concrete result instead of deriving the union with `ReturnType`.
**Trigger phase:** ACT
**Caught at:** VERIFY

**Prevention:** Type filesystem wrappers from the behavior they expose (`Stats | null` here), then run typecheck before treating runtime tests as proof. Evidence: `src/cli/skill-author.ts` (search: `function lstatIfPresent`) and `src/cli/skill-author.ts` (search: `type Stats`).

**What happened:** The change wrapped `lstatSync` as `ReturnType<typeof lstatSync> | null`. The first `npm run typecheck` reported the returned stats as possibly `undefined` because Node's overload set includes the `throwIfNoEntry: false` result, even though the wrapper never calls that overload.

**Root cause:** `ReturnType` reflected the overloaded declaration surface instead of the wrapper's stronger contract: return concrete `Stats`, return `null` for `ENOENT`, and throw for every other inspection failure.
