---
goat-flow-reference-version: "1.22.0"
---
# Gruff Code Quality

Use for `gruff-go`, `gruff-rs`, `gruff-ts`, `gruff-php`, `gruff-py` or [edit hook feedback](#edit-hook-feedback). Gruff supplements tests, typecheck, lint and maintainer judgment.

A reviewer should be able to predict a call's result from its signature and comment, then check that prediction against the code. After security and correctness, start with [missing parameter and return comments](#documentation-findings).

## Availability Check

Set `target` for the requested language. Verify that exact tool.

Check `hooks.gruff-code-quality.binaries.<go|rs|ts|php|py>` in `.goat-flow/config.yaml` first. When configured, it must name an executable inside the project by relative path. Report invalid settings without falling back. Inspect wrappers in `bin/`, `bin/test/`, `scripts/` and package scripts. Prefer them for supported operations. Wrappers can preserve working directory, config and exit behaviour, but may not forward `--version`, `--help` or `--format`.

Availability discovery only inspects wrappers and existing executable paths. It never invokes a package resolver, installer, init command, or dependency-fetching wrapper. Run a wrapper only after inspection proves it uses an already-present executable.

```bash
target=gruff-ts  # gruff-go | gruff-rs | gruff-ts | gruff-php | gruff-py
wrapper=
for candidate in "bin/test/$target.sh" "bin/$target.sh" "scripts/$target.sh"; do
  if [ -x "$candidate" ]; then wrapper="$PWD/$candidate"; break; fi
done

found=
for candidate in \
  "$PWD/target/release/$target" \
  "$PWD/bin/$target" \
  "$PWD/vendor/bin/$target" \
  "$PWD/vendor/blundergoat/$target/bin/$target" \
  "$PWD/node_modules/.bin/$target" \
  "$PWD/node_modules/@blundergoat/$target/bin/$target" \
  "$PWD/.venv/bin/$target" \
  "$PWD/.cargo-tools/bin/$target" \
  "$HOME/.local/bin/$target" \
  "$target"
do
  if [ -x "$candidate" ]; then found="$candidate"; break; fi
  if command -v "$candidate" >/dev/null 2>&1; then found="$(command -v "$candidate")"; break; fi
done
echo "wrapper: ${wrapper:-none}"
test -n "$found" || { printf '%s\n' 'No direct Gruff program found'; exit 1; }
analyzer=("$found")
# Windows gruff-ts shims hit ERR_UNSUPPORTED_ESM_URL_SCHEME; through a junction its CLI exits silently.
case "$target:$(uname -s)" in gruff-ts:MINGW*|gruff-ts:MSYS*|gruff-ts:CYGWIN*)
  for pkg in "${found%/*}/../@blundergoat/gruff-ts" "${found%/*}/node_modules/@blundergoat/gruff-ts" "${found%/*}/.."; do
    grep -q '"name": *"@blundergoat/gruff-ts"' "$pkg/package.json" 2>/dev/null && cli="$(realpath -e "$pkg/src/cli.ts")" &&
      loader="$(node -p 'require("url").pathToFileURL(require.resolve("tsx",{paths:[process.argv[1]]})).href' "$cli")" &&
      analyzer=(node --import "$loader" "$cli") && break
  done;;
esac
printf 'analyzer:'; printf ' %q' "${analyzer[@]}"; echo
# Otherwise these can fill the gruff-ts loader cache with empty files and slow later scans.
TSX_DISABLE_CACHE=1 "${analyzer[@]}" --version
TSX_DISABLE_CACHE=1 "${analyzer[@]}" --help
```

Run this from the selected project or owning subproject root. Start every later Gruff command with the words printed after `analyzer:`, or with the printed wrapper once inspected. Do not recursively execute name-matched binaries. Configure an exact repo-relative path for a nested tool.

If neither is found, say gruff is unavailable and use the project's normal lint/typecheck/tests. Do not resolve tooling or invent gruff findings.

## Project Authority

Project-owned Gruff configuration and accepted quality conventions control analyzer vocabulary, thresholds, wrappers, and suppressions. If no designated project standard covers a choice, use this playbook's generic default. Explicit current instructions and the authoritative project hierarchy take precedence. Configuration and defaults cannot override safety, accepted architecture, verified facts, evidence requirements, or verification gates.

## Intent

Judge each fix from the reviewer's perspective. For review-only requests, report findings without edits. Never call a finding fixed without a targeted rerun.

## Tool vs Target

In "use X to check Y", X is the Gruff tool and Y the target code. Resolve ambiguous paths with the user before planning or editing.

## Command Selection

Choose the smallest applicable command. Substitute the detected analyzer for `gruff-ts`.

- Orientation: `gruff-ts summary`
- Findings while fixing: `gruff-ts analyse src/payments/charge.ts`
- Findings in uncommitted work, new files included: `gruff-ts analyse --diff working-tree`
- Every finding, fix advice, exact counts: `gruff-ts analyse --format json src/payments/charge.ts`
- One rule or the full catalogue: `gruff-ts list-rules <rule-id>` or `gruff-ts list-rules --format json`
- Verify ignores before CONFIGURE or SKIP-CODEBASE with `gruff-ts check-ignore src/generated/schema.ts`

Run from the config directory to avoid silently scanning with defaults. Use `--no-interaction` to avoid prompts. Use `dashboard` or `report` only for requested artifacts when supported.

Text can omit findings (`Omitted:`) and fix advice. Before fixing a rule, read JSON `remediation` or, if empty, `list-rules <rule-id>`.

For `gruff-rs`, pass the changed files as paths. Only `--diff` modes that run Git require `--diff-git-unsafe`. `--diff -` reads a patch from standard input.

`gruff-php` writes a `.gruff-cache/` folder unless you pass `--no-cache`.

Exit `1` can mean findings. Exit `2` signals a diagnostic, such as a parse error, missing path or rejected config. Confirm the threshold flag against `analyse --help`, run with the same variable. Use its reporting-only value, such as `--fail-on none`, when supported.

## JSON Triage

1. Capture stdout alone from `analyse --format json <paths>` in a fresh, permission-restricted temporary file outside tracked source. Never pipe output to an inline interpreter where policy forbids that. Discard raw JSON after comparison and redact summaries before saving.
2. Bind every comparison to target, source state, analyzer version, trusted base revision, scope, and settings (config, severities, thresholds, profiles, ignores, display filters).
3. Parse JSON structurally. Check `schemaVersion` and top-level keys for this port.
4. Reconcile the rows you extracted with the report's own total (for `gruff.analysis.v3`, `summary.findings.total`). Keep duplicate `stableIdentity` rows.
5. Group by `ruleId`, file, pillar, and symbol. Prefer `stableIdentity` for finding diffs. Line numbers and `fingerprint` move with edits.

Before reading zero findings as clean, check `paths.analysedFiles`, ignored/missing paths, `diagnostics`, and display filtering (`minimumSeverity`, show/hide selectors, lowered severities, profiles). Equal file counts between runs can hide a swapped file: compare `paths.extensions.<go|rs|ts|php|py>.paths.scanned` where published; otherwise rely on the counts and report that limit. Mark empty, malformed, stale, incomplete, incomparable or unreconciled output **unverified**.

## Documentation Findings

For `docs.*`, load [`code-comments.md`](./code-comments.md) first for wording and layout.

**When a `docs.*` rule flags code you are adding or changing, or were asked to document, write the comment.** Even an obvious private function gets one short purpose sentence plus parameter and return descriptions. Report findings on other code without editing it.

For unflagged code, write a comment when project or language canon requires documentation, when the symbol is a public/exported API, or when a file/module/class boundary has a non-obvious contract.

Write comments for caller-visible contracts. Cover all applicable parts in one edit. A summary alone can trigger additional findings for missing details. Explain constraints, compatibility and non-obvious reasons when they affect callers. Give each tag meaning beyond the type signature.

- **Function:** the caller's goal.
- **Parameter:** what it controls, including units, limits, defaults and effects of empty or null inputs.
- **Return value:** result, units, order and meaning of null or empty.
- If a function **completes without a value**, say so and explain what changed or finished before control returns to the caller.
- If a function **never returns normally**, explain why. For example, it always throws, exits the process or loops indefinitely.
- **Error:** when it happens and what the caller must handle.
- **Side effect:** what it writes, sends, changes or starts.
- **Test:** the mistake it catches.

Illustrative example

```ts
// Avoid empty descriptions like @param limit - the limit.
/**
 * Lists a customer's orders for the account page.
 *
 * @param limit - maximum orders to show, with 0 showing none
 * @returns newest orders first, empty for a zero limit, no orders or a failed lookup
 */
```

Should a failed lookup look like no orders? The return description makes that decision visible.

- **Test by prediction.** Can a reader predict the result from the signature and comment alone? If unsure, revise.
- Establish intent from callers, tests and the request. Paraphrasing the body hides mistakes.
- Resolve disagreements before editing. Fix stale comments. If the code breaks a documented promise, keep the promise and report the bug.
- If intent is unclear, explain the conflicting readings and name the missing evidence. Never invent reasons, limits or empty cases.
- Meet the block shape and the applicable formatter or fallback ceiling. Do not add marker words or filler to silence the analyzer.

Check rule IDs under `docs.*` in the `documentation` pillar. All five tools can flag private functions by default. `gruff-php` and `gruff-py` also flag tests. For unflagged tests, descriptive names and assertions often suffice.

Skip a per-dependency finding only for an obvious non-null service-only constructor whose intent is already documented. A scalar, optional, configured, or side-effectful input still needs its comment.

## Comment and Documentation Passes

Edit only comments and doc blocks in one reviewable subsystem. No renames, extraction, signature or structural changes.

1. Run Gruff on the exact paths and keep the before-edit JSON.
2. Check each comment against its own declaration, the code, and a caller or test. Watch for tags copied from a neighbouring function.
3. Repair only what is missing or wrong. Do not realign or reflow the rest. Keep suppression directives next to the code they cover.
4. Rerun on the same paths and compare introduced, removed, and unchanged `stableIdentity` values. Aggregate equality is not proof. One finding can replace another.

A clean Gruff run does not prove comment meaning. Check each claim against its target.

Give each introduced stable identity its own disposition. When applying project authority introduces a finding, read the rule and look for a form that satisfies both. If none exists, project authority wins, the receipt records the identity, conflict and reason, and the finding stays visible. Never silently revert a correct edit.

## Triage Actions

Classify high-volume rules before individual edits.

| Action | Use it when |
|---|---|
| APPLY | The finding is right and small. Fix in batches. |
| APPLY-WITH-CHECK | The rule has false positives. Sample first, then verify each edit. |
| DISPUTE | The claim is false. Record the target, source state and contrary code or test evidence. Keep the finding visible for human review. Recheck on file changes. Disputes grant no exception and never measure rule precision. |
| CONFIGURE | A different project setting is valid. Propose it with rationale. |
| BASELINE | What remains is accepted debt. Propose it only after cleanup, with notes. |
| LARGER-REFACTOR | The fix requires design work. Report it and defer the refactor. |
| SKIP-CODEBASE | A written project convention conflicts with the rule. Cite it. |
| UNRESOLVED | You cannot tell yet. Name the missing evidence. |

"Obvious", "boilerplate" and "too many" are not reasons to dispute or skip a finding.

Never set or propose `enabled: false`, and never baseline mid-cleanup. Threshold, exclusion, severity, profile, allowlist, suppression and baseline changes stay proposals until a person approves them, even when the task is to "fix".

Before CONFIGURE or BASELINE, run one exact true positive and one known-good negative control with the same executable, command shape, and proposed config. The positive must emit the expected rule ID and target identity exposed by the installed port, and the negative control emits no finding for that rule. Stop on any unexpected change.

## Cluster Choice

Fix one verifiable cluster: one file, one rule family across adjacent files, one public contract with tests, or one config/generated-path decision. Unless the project ranks them differently, take them in this order:

1. Security and correctness, including wrong comments and unsafe modernisation.
2. Missing parameter and return comments, then other missing comments.
3. Files and functions that are too long.
4. Low-signal tests.
5. Confusing names, complexity, then the rest.

Accepted debt can dominate the composite score. Prioritize verified repairs.

## Fix Loop

1. Scan the whole files and save the result. A diff scan can select different code after you edit.
2. Read source, nearby tests and the finding's `remediation`. Read rule source for high-volume, surprising, security-sensitive, or potentially breaking findings.
3. Fix the root cause. Rename or restructure only when separately authorized.
4. Write comments last, then check them against the finished code.
5. Rerun Gruff on the same files. Compare removed and introduced findings by rule and `stableIdentity`, keeping duplicates. Renames can change identities without fixing findings.
6. Pass the [Verification Gate](#verification-gate).
7. Stop when targeted Gruff is clean or each remaining finding has a [triage action](#triage-actions) other than APPLY or APPLY-WITH-CHECK.

## Naming Findings

For `naming.*`, load [`naming-and-placement.md`](./naming-and-placement.md). A Gruff finding never authorizes a rename or structural change. Propose `allowlists.acceptedAbbreviations` for accepted project vocabulary.

## Finding-Specific Guardrails

**Size and complexity**

- Just over the limit, put new work in a separate function when authorized. For larger excesses, split by step only when clearer, safer and authorized. Otherwise report LARGER-REFACTOR.
- Simplify paths with early returns, merged branches and fewer flags. Preserve output and order, especially in renderers and parsers.
- Report a documentation-caused size finding such as `size.file-length` or `size.class-length`. During a documentation pass, do not trim requested meaning, and do not smuggle in a file split or a rename.

**Tests**

- Name the wrong result that would make the test fail. If there is none, propose merging or removing it under [`test-selection.md`](./test-selection.md).
- Watch for a discarded comparison, a matcher that is never called, or a value compared with itself.
- Do not add no-op helpers, fake SUT calls, wrappers, or extra tests to clear a finding.
- Put near-identical tests in one data-driven test where each row asserts behaviour. Do not split one to clear a loop finding.
- Assert spy arguments or observable results. Replacing `createMock` with `createStub` alone proves nothing.

**Other**

- Run the type checker after modernisation. Narrow generics only with a known contract.
- In PHP, replace `$callable()` with `$callable->__invoke()` only for known invokable objects.
- Check entropy warnings on paths, MIME types, rule strings and metric names for false positives. Preserve readability.
- Empty/silent catches need real handling plus rationale if swallowing is intentional.
- Never copy a possible secret into a report or comment.

## Baselines and Reports

Baselines track accepted debt. Reports never replace repairs or reruns.

```bash
<gruff-binary> analyse --generate-baseline gruff-baseline.json
<gruff-binary> analyse --baseline gruff-baseline.json
<gruff-binary> analyse --no-baseline
```

Check for an automatically loaded `gruff-baseline.json`. Use `--no-baseline` to bypass it. Generate only from a full, unfiltered scan.

## Progress Reporting

Lead with what reviewers can check. Report tool version, scope, removed and introduced findings, and remaining project debt. Classify each disappearance as verified repair (rerun, tests, applicable replay and no substitution), static improvement (rerun only), deletion or rename, approved policy, substitution, or unverified. Keep ambiguous matches unresolved.

## Verification Gate

Before reporting results, complete these checks.

1. Show the fresh targeted rerun for every touched cluster (never a historical report or hook summary alone) with comparable scope, `paths.analysedFiles`, scanned files where published, clean `diagnostics`, and before/after counts by rule and `stableIdentity`.
2. Show compile/typecheck, lint/format, and focused tests for the edited code, replaying the original failing case for behaviour claims. Confirm no test was weakened or skipped.
3. Confirm no `enabled: false`, mid-cleanup baseline, or unapproved settings change against the trusted base, `minimumSeverity` included.
4. For doc findings, check changed comments against `code-comments.md` and their code. Report untouched compliant counts, whitespace churn and size findings.
5. For authorized renames, list each rename, follow `naming-and-placement.md` and grep the old identifier.
6. For CONFIGURE or BASELINE, show both control results.
7. Report remaining, disputed, approved-exception, and unresolved findings by explicit disposition, never as "fixed".

## Edit Hook Feedback

Read the `gruff-code-quality` reply after each edit. For missing fix advice, read JSON `remediation`. `ADVISORY` describes delivery, regardless of severity.

| Result | Meaning | Action |
|---|---|---|
| Silent scan | No applicable source, findings or changed lines, or a missing config named earlier this session. The hook can skip `.mts` and `.cts` without config or stable `gruff-ts` 0.7.0+. | Carry on. If you expected a scan, run Gruff once. |
| `ADVISORY` | Findings with `path:line` or `path` and any omitted count. Binary, empty, missing or ignored files may give `analysis-not-applicable`. | Fix findings you caused and apply [Documentation Findings](#documentation-findings) to flagged code you changed. Report the rest. Notices need no action. |
| `INCOMPLETE` | Unreadable file (`edited-file-unreadable`), outside install (`edited-path-outside-project`), expired/unreadable Antigravity queue (`expired-edit-queue`, `incomplete-edit-queue`), Git failure, timeout, unreadable output or zero files analysed. | Check read access if needed. Run the analyzer directly and report unchecked files. |
| `UNAVAILABLE` | Missing/ambiguous config, invalid project, unusable executable, failed probe/analyzer, or incompatible protocol | Follow the named repair within scope. Repeated advice shortens. Ask before installing software. |

One hook covers its install. Claude Code prefers the session folder's install. Otherwise check the Git root, then search upwards from the working directory. Nested installs supply their own settings.

- **Owning install:** nearest ancestor `.goat-flow/config.yaml`. If `hooks.gruff-code-quality.enabled` is `false`, files beneath are skipped with no parent fallback.
- **Analyzer config:** nearest ancestor `.gruff-<lang>.yaml` or `.yml`.
- **Executable:** `GRUFF_<LANG>_BIN`, then `hooks.gruff-code-quality.binaries.<lang>`. Invalid paths, missing executables or unsupported wrappers stop discovery. Otherwise search `vendor/bin`, `node_modules/.bin`, `bin`, `.venv/bin` (config folder, owning install, entry install), then `~/.local/bin` and `PATH`.
- **Changed lines:** Claude Edit/Write uses analyzer-attributed ranges. Otherwise use supplied ranges or the Git diff (whole file outside Git). Git failures give `INCOMPLETE`.
- **Analyzer protocol:** `gruff.hook.v1` or `gruff.hook.v2`. Run the suggested diagnostic on probe failure. Upgrade analyzers missing `hook` or goat-flow for newer protocols.
- **Antigravity:** edits queue for the next `PreInvocation`. Interrupted claims recover next call. Claims last two minutes, paths ten minutes and owner-only expiry notices 24 hours.

Fresh installs default off. Enable with `goat-flow hooks enable gruff-code-quality`. `goat-flow hooks verify . --agent <id> --scenario gruff-hook --trusted-target` checks the hook reply. Verify the analyzer separately.

## Troubleshooting

- **Comment exists but finding remains:** it may sit on the wrong declaration, restate syntax, or leave out a parameter, return, error, side effect or ordering. Read the rule before rewording it again.
- **A dead-code finding vanishes in a one-file `gruff-rs` scan:** some of those checks need the whole project. Confirm with a full scan.
- **Ignore seems broken:** a config ignore also covers a file you name, so zero findings there proves nothing. Git ignores may not. Check with `check-ignore`.
- **Exit `2` naming `schemaVersion` or a config key:** the config is probably from an older release. If supported, preview `migrate-config --config <old-file> --dry-run`, then substitute `--output <new-file>` for `--dry-run` and compare before replacing. Otherwise run `init` in a temporary directory and copy schema fields manually. Never run `init --force` in the project.

## Related References

[`code-comments.md`](./code-comments.md), [`naming-and-placement.md`](./naming-and-placement.md), [`test-selection.md`](./test-selection.md), and [`observability.md`](./observability.md) when a fix touches logs, metrics, or spans.
