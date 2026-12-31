---
category: review-bot-evidence
last_reviewed: 2026-12-31
---

**Scope:** Weighing an automated reviewer's output - sandbox reruns that reach different conclusions, position-independent ordering findings, an "addressed" marker that proves nothing, and a bot finding that contradicts a passing test. Human and multi-agent critique is [review-feedback.md](review-feedback.md).

**Verification correction (2026-11-01):** Comment-only equivalence must include text used as test input, not just executable tokens.

The PR #69 clarity pass changed two headings in `scripts/setup-initial.sh`; the ShellCheck fixture then extracted an empty section and failed.
Restoring those headings preserved the fixture. Search the original text before editing; see
[contract-pinned-wording.md](contract-pinned-wording.md).

Evidence: `test/contract/documented-shellcheck-command.test.ts` (search: `setupScript.indexOf("# 5. Install shellcheck")`).

## Lesson: Reproduce review findings through the production parser before mutating parsed fixtures

**Status:** active | **Created:** 2026-09-21 | **Evidence:** ACTUAL_MEASURED
**Severity:** CORRECTNESS
**Decision changed:** Serialize suspect input and run the production parser before testing a downstream consumer's response to it.
**Trigger phase:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-11-01

**Prevention:** Trace validation before accepting an automated finding. A fixture changed after parsing can construct a state the application rejects and cannot deliver to the consumer. Test malformed source through the real parser and assert its acceptance status before interpreting downstream output.

**What happened:** During PR #61 triage, an in-memory forecast mutation appeared to show invalid revisions inflating growth. Double-checking the authored Markdown through the forecastContext.method = null branch in src/cli/plans-export.ts at Git revision 64389d44 showed that semantic validation disabled the forecast first. The proposed runtime change was unnecessary and was removed. At that revision, the “invalid revisions” case in test/unit/plans-check-growth.test.ts exercised the production parser. The registered-additions report and its regression case have since been retired.

**Verification correction:** The same response pass replaced shell-body extraction and initially lost ANSI-C quote handling. Full self-tests reported `FAIL: shell should block ansi-c bash-c recursive rm (exit=0)` and the equivalent Git publication failure. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `raw_shell_body`) now preserves that handling, while `workflow/hooks/deny-dangerous/corpus.json` (search: `shell forwarding with empty argv zero`) covers the adjacent positional-argument case. Run the full parser corpus after an extraction change; a passing incident-only probe is insufficient.

**Recurrence 2026-09-25:** A PR #61 goat-review confirmed a Codex claim that `learn new` could publish an entry into an unindexed bucket after a mid-run config edit. The confirmation rested on `src/cli/learn-scaffold.ts` (search: `function regenerateLearningLoopIndexes`) alone. A double-check traced the paths through `src/cli/config/reader.ts` (search: `old path overrides are ignored`), which always keeps the canonical learning-loop paths, and the re-issued report withdrew the finding. Trace how a consumer's input is produced before confirming a bot claim about that consumer.

**Recurrence 2026-10-31:** The PR #69 feedback review promoted a mirror-equality claim to a merge blocker after comparing a frozen scanner with the live installed copy. The owning assertion actually calls `hookTreeRoot("installed")`: that argument selects the directory layout, while the default selection still follows `GOAT_FLOW_HOOK_UNDER_TEST=reference`. Replaying those exact helper calls resolved both files below `test/fixtures/hooks-bash` and returned `equal=true`; the blocker was withdrawn. Trace arguments, defaults and environment through the real producer before comparing downstream artifacts. Evidence: `test/helpers/hook-entrypoint.ts` (search: `layout: HookLayout`), `test/integration/post-turn-safety-hook-scanning.test.ts` (search: `the installed mirror matches the workflow hook source`). A structural report-validation PASS did not validate the comparison or its severity.

**Recurrence 2026-11-01:** A parity regression test tried to inject a launch failure by changing the reference root to a missing directory. Fixture materialization supplied a different working directory, so Bash started and returned a completed script error; the test failed with `Missing expected exception.` Setting the row's `setup.cwd` to a missing directory exercised the actual spawn failure and verified that report mode still throws. Follow the producer into the final process options before choosing fault injection. Evidence: ~~`scripts/hook-parity-reference-command.mjs` (search: `cwd: request.cwd`), `scripts/check-hook-parity.mjs` (search: `Frozen launch failed`), and `test/integration/hook-parity-reference.test.ts` (search: `setup: { ...changed.setup, cwd:`)~~ (retired at commit `2cc5b6d2`).

## Lesson: External code-review bots that re-run verification commands in their own sandbox produce false-positive Critical findings

**Status:** active | **Created:** 2026-05-24

**Prevention:**
1. Triage bot review findings into two buckets: (a) "bot read the code and named a defect" → verify by reading the code; (b) "bot ran a command and reported failure" → rerun the command locally before accepting. On PR #44 every category-a finding from the Codex bot held up; every category-b finding from CodeRabbit was wrong.
2. Hallucination red-flag #1 in CLAUDE.md ("do not claim tests pass without the literal pass/fail line") cuts both ways - do not accept a bot's failure claim either without re-running and quoting the line yourself.
3. Bot environment claims about project-wide tooling (typecheck, test, lint) are systematically unreliable because the bot's environment is not the project's environment. Treat the finding as "worth running the command yourself" not as evidence of a defect.
4. Stale bot findings: bots reviewing one commit at a time produce findings that were valid at that snapshot but stale by the time of triage. Always check the current HEAD before acting (e.g. PR #44's `acme/example` and "v1.7.1 / v1.8.0 mismatch" findings were both already fixed in later commits).

**What happened:** On PR #44, CodeRabbit raised three findings tagged Critical 🔴 / Major 🟠 across multiple inline comments:
- `npm run typecheck` exits non-zero with `TS2307: Cannot find module 'node:fs'` (cited as "blocks acceptance" on three different files).
- `npm test` fails immediately with `ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'`.
- `scripts/preflight-checks.sh` fails shellcheck SC2329 because `_on_exit` and `_emit_footer` are "never invoked".

All three were wrong. Locally: `npm run typecheck` exits 0, `npm test` passes 833/833, `shellcheck` v0.9.0 on the cited script exits 0. `_on_exit` is registered with `trap '_on_exit' EXIT` at line 242 and calls `_emit_footer` at line 233 - both clearly used. Same PR also had Codex bot findings about the Codex install migration regex (search: `invalidNoneEntryPattern`) that were all correct on inspection.

**Root cause:** CodeRabbit runs verification commands in an ephemeral sandbox without the project's dev dependencies (`@types/node`, `tsx`) and reports the missing-module output as a project failure. Its shellcheck pass may also be a different version or invoked without project context, so it cannot see the `trap '_on_exit' EXIT` registration that satisfies SC2329.

---

## Lesson: A bot finding that contradicts a passing test is a design question, not a bug

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED
**Severity:** INTEGRATION
**Incident count:** 2 | **Latest occurrence:** 2026-12-31

**Prevention:** Before acting on any review finding, grep the test suite and self-test for the behaviour it wants changed. Run the full suite after each guard edit rather than at the end - the 22-failure spike localised both mistakes immediately. Prefer narrowing a fix to the unsafe input (`/dev`, `/proc`, `-`) over removing a whole capability; the codebase usually already owns that predicate. Evidence anchors: `src/hooks/deny-dangerous/patterns-shell.mts` (search: `isShellName`), `workflow/hooks/deny-dangerous/corpus.json` (search: `stdin rcfile before bash script`).

**What happened:** Among 41 automated review comments triaged on PR #58, two Codex findings were mechanically correct about the code yet wrong to act on. Codex reported that the managed hook launcher walks past a nested Git root and adopts an enclosing project's install. The code confirmed it. Applying the suggested reorder (explicit host root before the ancestor walk, walk bounded at the Git root) turned 2 test failures into 22, because `test/unit/hook-registrar.test.ts` (search: `selects Git first, then the nearest complete managed ancestor`) creates a plain `git init` directory inside a managed root and asserts the launcher still resolves the outer install. The reported hazard and the asserted behaviour are the same behaviour. Separately, blanket-rejecting `--rcfile` in the shell exemption to close a real `bash --rcfile /dev/stdin -i script.sh` bypass also broke `printf payload | bash --rcfile scripts/bashrc scripts/import-data.sh`, a legitimate checked-in startup file the self-test already covered.

**What this means:** Verifying the mechanism is only half the triage. A finding can describe real code accurately and still be a proposal to change intended behaviour. The deciding evidence is whether a test, ADR, or self-test case already asserts the current behaviour on purpose - if one does, the finding is a design question for the owner, not a defect to fix in a review-response pass. When a guard's parser skips an option to reach a safe operand, the fix is to validate that option's operand with the checker already in the file (`script_file_word_is_safe`), not to reject the option and lose its valid uses.

**Recurrence 2026-12-31:** A PR summary called a CodeRabbit finding real because a test row expected the verdict the bot disputed. The row was deliberate. In `test/unit/review-validate-integrity.test.ts` (search: `only a whole file was left unopened for context`), `files-not-opened` means full files stayed closed for context, while unread changes also need `chunked-partial`, which already caps the verdict at PARTIAL. The accepted plan asked for exactly that result. The mistake was caught before any edit. Read the commit that added a disputed test row before telling the owner the row is wrong.

## Lesson: For a guard rewrite, run the base build - reading the base diff cannot tell a message change from a verdict change

**Status:** active | **Created:** 2026-08-11 | **Evidence:** ACTUAL_MEASURED

**Prevention:** When the reviewed surface is a guard, parser, or classifier with an observable verdict, extract the base version into a scratch directory and run one probe matrix against base and head, printing both exit codes side by side. Build the matrix from the suspicions, one row each, and label each row `same`, `newly-blocked`, or `newly-allowed`; the labels do the triage. Reserve the technique for behavioural surfaces - it proves nothing about code with no runnable verdict. This extends the "Regression without a baseline read" trap in `workflow/skills/goat-review/references/review-traps.md` (search: `Regression without a baseline read`), which asks for a baseline read; for guards, reading is not enough.

**What happened:** Reviewing the deny-policy rewrite in PR #58, Pass 1 raised four regression suspicions from the diff alone. The new `is_inert_download_pipe_consumer` rule appeared to newly block `curl` piped into `tar`, `sha256sum`, `sed`, `base64`, `less`, and `gunzip`. Dropping the trailing-slash requirement in `is_secret_path_touch` appeared to newly deny any command mentioning `secrets`. Removing two legacy pipe-to-shell regexes appeared to drop coverage. Adding `vendor` and `target` to the disposable-path list appeared to newly permit deleting real directories. Extracting the base-OID policy files into a scratch directory and running the same probe matrix against both builds refuted all four: every verdict was identical at base and head. The download rules changed the deny message, not the decision. `ls secrets` and `git log --grep secrets` were already denied. `rm -rf target` was already permitted by the existing no-slash rule, so the list addition changed nothing. Only `watch` and `parallel` unwrapping was a real behaviour change, and it moved in the safe direction.

**Root cause:** A guard rewrite changes the text of nearly every branch, so a diff of the source shows large movement whether or not any verdict moved. Reading `git show <base>:<file>` answers what the code used to say, not what it used to decide. For policy code the decision is the contract, and only executing both builds against the same inputs distinguishes a refactor from a regression. Four of thirteen refutations in that review came from this one technique; without it, the report would have carried four false regressions against a release that is strictly safer than its base.

---

## Lesson: A review bot's own "addressed" marker is not evidence the fix landed

**Status:** active | **Created:** 2026-08-10 | **Evidence:** ACTUAL_MEASURED

**Prevention:** Triage automated review comments against the current checkout, never against the comment text. Check the file content for "addressed" claims and re-read the cited symbol for open ones. Evidence anchors: `docs/coding-standards/git-commit-message.md` (search: `Keep the entire header at 72 characters or fewer`), `CLAUDE.md` (search: `Conventional `).

**What happened:** On PR #58, CodeRabbit appended `✅ Addressed in commits d40df9d to 5924750` to its finding that `docs/coding-standards/git-commit-message.md` contradicted the repository's 72-character subject rule. The file still read `No hard character limit` at review time, while `CLAUDE.md`, `AGENTS.md`, and `.github/copilot-instructions.md` all stated `≤72 chars`. Two other bot findings were the inverse: stale rather than unfixed. Codex reported that the release artifacts still identified as 1.15.0 and that the evidence contract had no production consumer, but `package.json`, `workflow/manifest.json`, and `CHANGELOG.md` were already at 1.15.1 and three server modules already imported the contract. Both classes are produced by bots reviewing an older commit than the branch head.

**What this means:** Resolution markers and finding bodies both describe the commit the bot last read, not the working tree. Every finding needs re-verification against current `HEAD` before it is accepted or dismissed, in both directions - a marker claiming a fix landed, and a finding claiming a defect exists.
