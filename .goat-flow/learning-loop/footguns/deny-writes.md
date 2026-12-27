---
category: deny-writes
last_reviewed: 2026-11-30
---

Git command-policy traps: publication, remote locks, aliases and commands hosted by Git. History writers the commit guard must name are in `deny-git-history.md`.

Sibling buckets: `deny-git-history.md`, `deny-github.md`, `deny-shell.md`, `deny-secrets.md`.

## Footgun: Git push deny checks must normalize shell wrappers and control bodies

**Status:** active | **Created:** 2026-04-27 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Incident count:** 10 | **Latest occurrence:** 2026-12-27

**Prevention:**
1. Normalize to the command word before calling `is_git_push`, and read "command word" as every unquoting layer the target program applies, not only the shell's. Do not add one-off regexes for the latest bypass.
2. Probe every push-deny edit at runtime with env options, quoted assignments, `if`/`then` bodies, function bodies, `sh`/`bash -c` and `-lc` wrappers, and Git alias values.
3. Keep the workflow hook source and the installed `.goat-flow/hooks` mirror byte-identical after policy changes.
4. Fail closed when wrapper option arity is unknown, and apply the full policy to each pipeline stage. Preserve `xargs` context: its input can supply recursive-delete targets absent from the visible payload.
5. Parse the entire provider response as one JSON object, and end the parent on any nested denial: JSON providers deny with exit 0 and the captured decision is forwarded once; text providers deny with exit 2, which exits the parent instead of reaching the unavailable-result message.
6. Remove only one outer quote layer from an env split-string payload; preserve inner executable quotes for ordinary word normalization.

**Recurrence 2026-12-27:** Both guards allowed `env A-b=1 rm -rf /`, `env "A$n=1" git push` and `sudo "-n" git push`. The prefix reader accepted only names a shell would accept, but `env` and `sudo` treat any word with `=` as a setting. It also matched options against raw text, so a quoted `"-n"` looked like the command. The same quoted-option gap existed in `command`, `builtin`, `time` and `nohup`. The first repair looked for quotes only at the start of the word, so `time -"p" git push` still passed. It also treated `export "$k=$v"` as a Git setting and refused a later `git status`. Match a wrapper's own grammar, after quote removal. Probe each wrapper with an odd setting name and with quotes before and after the dash, then run everyday commands through the old and new hooks to catch new refusals. Owners: `src/hooks/policy-words.mts` (search: `stripPolicyWrapperSetting`) and (search: `unquotePolicyWrapperOption`).

**Recurrence 2026-08-19:** The same class reappeared one layer down, in an alias value. Git runs an alias through its own `split_cmdline`, which removes a second quoting layer, so `git -c 'alias.publish="push"' publish` reached the guard as the unrecognised command word `"push"` and was allowed, while `git -c 'alias.publish=push' publish` was denied. The Bash fix it describes has since been replaced; commit `802c9bc6` records the incident.

**Recurrence 2026-10-17:** Classifier-only checks returned exit 0 for `env -S '"git" push'`, while `env -S 'git push'` returned exit 2. No Git command ran. In `src/hooks/policy-words.mts` (search: `normalizePolicyEnvPrefix`), two independent quote branches remove an outer single quote and then an inner executable double quote. The unmatched closing quote hides the verb. Use mutually exclusive outer-quote removal and retain a quoted read control beside the publication regression. The production repair is pending; the frozen reference remains historical evidence.

**Symptoms:** The hook blocks a direct `git push` and allows the same push through `env -i`, a quoted assignment such as `FOO='a b'`, an `if true; then ... fi` body, a function body, `bash -lc '...'`, or a Git alias whose value carries a second quoting layer.

**Why it happens:** A token check that normalizes only the start of a simple command misses shell grammar around the command word. Git also runs an alias through its own `split_cmdline`, which removes a second layer of quotes, so `git -c 'alias.publish="push"' publish` reached the guard as the unrecognised word `"push"` while the unquoted form denied.

**Evidence:** `src/hooks/deny-dangerous/git-command.mts` (search: `isGitPush`) blocks push and destructive Git mutations, and `src/hooks/deny-dangerous/patterns-writes.mts` (search: `normalizeGitAliasExpansion`) decodes the complete alias, including quoted flags, while read-only aliases remain allowed; `workflow/hooks/deny-dangerous/corpus.json` (search: `sudo git push`) covers wrapper prefixes. Before the 2026-04-27 fix, `--check` returned exit 0 for `env -i git push origin main`, `FOO='a b' git push origin main`, `if true; then git push origin main; fi`, `f(){ git push origin main; }; f`, and the `-lc` wrappers. On 2026-08-19 at `81636441`, alias values `"push"`, `'push'`, `"send-pack"`, `pu"sh"`, and `"!git push origin main"` all returned exit 0 before the alias fix.

**Recurrence 2026-09-20:** Attached nice options and accepted long-option abbreviations in timeout, stdbuf, setsid, ionice, taskset and xargs reached a harmless printf payload but hid denied commands from the classifier. `src/hooks/policy-syntax.mts` (search: `normalizePolicyCommandCandidate`), `src/hooks/policy-evaluation.mts` (search: `preparePolicySegment`) now propagates uncertain arity and checks complete pipeline-stage policy. VERIFY caught two incomplete repairs: peeling xargs lost stdin-supplied recursive-delete targets, and checking only downstream uncertainty missed supported nice options. Retain the outer xargs candidate while inspecting nested wrappers, and run both full policy corpora after each change. `workflow/hooks/deny-dangerous/corpus.json` (search: `additional wrapper Git write payload`), (search: `additional downstream wrapper destructive payload`) pins the new denials beside read-only controls.

**Recurrence 2026-09-20:** The pipeline subshell contained provider denial's successful exit, so Antigravity received deny followed by allow and Git pipeline probes produced duplicate deny objects. Both full self-tests still passed because they searched for a deny substring. Retaining the original xargs payload also left `xargs nice -n1 git commit -m fix` and `xargs timeout --signal=TERM 5 git commit -m fix` allowed. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `wrapper_pipeline_output`) forwards the nested decision and exits the parent; `src/hooks/policy-syntax.mts` (search: `xargsPrefix = policyXargsOuterPrefix`) retains xargs options and stdin-target semantics around the normalized child. `src/hooks/policy-corpus.mts` (search: `provider JSON as values`), `workflow/hooks/deny-dangerous/corpus.json` (search: `nested xargs stdin deletion targets`) pins whole-response parsing, the reproduced denials and harmless literal controls. The new assertions failed seven cases before the runtime repair and passed afterwards.

**Recurrence 2026-09-27:** In text mode a stage denial printed its `BLOCKED:` line and exited 2 inside the pipeline subshell; the parent returned that status to the runtime tail, which added `Policy hook unavailable: … could not evaluate the command. Re-run goat-flow setup.` A publication verb after a `cat` pipe printed both lines under `--check` and through the Claude PreToolUse launcher; at top level it printed one. The Git-hosted sites already exited on a child status of 2; the pipeline loop did not. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `wrapper_pipeline_status`) now applies that rule, and `workflow/hooks/deny-dangerous/corpus.json` (search: `pipeline-stage publication copy`) pins one-line denials via the forbidden-reason argument of `expect_block_message`; exit-only rows had passed with two lines.

**Recurrence 2026-10-01:** The classifier allowed `cmd //c git pu^sh origin main`, escaped PR merge, deletion and secret paths. `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Decode cmd word escapes`) repairs word escapes; its self-test keeps `cmd caret-obfuscated publication` and `cmd escaped ampersand stays literal after word normalization`.

**Recurrence 2026-10-23:** Node also allowed caret-space/tab forms. Native cmd confirmed both; inline /c stops at newline, unlike batch continuation. `src/hooks/policy-segments.mts` (search: `consumeSegmentQuotedCharacter`) retains syntax/newline carets; `test/integration/deny-native-shells.test.ts` (search: `cmd caret whitespace`) pins eight deny/read pairs. RED failed eight protections; GREEN passed 156 cases.

**Recurrence 2026-10-22 (Node review):** Probes exposed comments, ANSI-C strings, case arms, functions, wrapper options and dynamic Git forms. Further checks caught lost nested-variable state, env directory context and duplicate shell-body decoding. Repairs: `src/hooks/policy-segments.mts` (search: `consumeSegmentComment`), `src/hooks/policy-words.mts` (search: `readPolicyAnsiString`, `normalizePolicyEnvPrefix`, `isPolicySubshellCommandSubstitution`), `src/hooks/policy-syntax.mts` (search: `stripPolicyCasePrefix`), `src/hooks/policy-prefixes.mts` (search: `sudoValuePrefix`), `src/hooks/policy-evaluation.mts` (search: `assignedGitExecutables`, `commandStringBody`) and `src/hooks/deny-dangerous/git-command.mts` (search: `projectAssignedGitExpansions`, `gitSubcommandMayComeFromStdin`, `stageOptions`). `src/hooks/deny-dangerous/patterns-writes.mts` (search: `send-email`) guards publication. `test/integration/deny-reviewed-protections.test.ts` keeps controls; `test/fixtures/hooks-bash/policy-reference.json` preserves original outcomes beside `review-gap-` expectations.

---

## Footgun: Git publication policy omitted the http-push verb

**Status:** active | **Created:** 2026-09-25 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Decision changed:** Check lower-level remote-ref writers against `is_git_publication_target` when changing the publication guard; test direct and alias forms beside a read-only Git control.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 4 | **Latest occurrence:** 2026-09-27

**Prevention:** Inventory sibling commands that upload repository objects, update remote refs or change shared server locks. Test direct and alias writes beside read-only controls; prove dry-run exemptions from the final parsed Boolean value.

**Symptoms:** Both installed hooks returned exit 0 for `git http-push --force https://example.invalid/repo.git main`, and the Git policy also allowed an alias expanding to that command. The same policy denied `git send-pack origin main` with exit 2. Git 2.43's `git-http-push` manual says the command updates a remote branch and `--force` disables its fast-forward check; the executable is installed in this workspace. No remote command was executed during classification.

**Why it happens:** `is_git_publication_target` listed `push`, `send-pack` and shell aliases as publication targets, so a third installed Git ref publisher missed the hook's developer-only publication rule.

**Evidence:** `src/hooks/deny-dangerous/patterns-writes.mts` (search: `isGitPublicationTarget`) now includes `http-push`; `workflow/hooks/deny-dangerous/corpus.json` (search: `git http-push publication`) pins the direct write beside alias and read-only controls. The [Git 2.43 manual](https://git-scm.com/docs/git-http-push/2.43.0.html) describes the remote-ref write. Current Node owner: `src/hooks/deny-dangerous/patterns-writes.mts` (search: `"http-push"`).

**Recurrence 2026-09-25:** The same classifier still allowed `git svn dcommit` and `git p4 submit`, which publish through optional Git bridges. `is_git_publication_target` now names both, and the corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `Git SVN publication`) tests direct and alias forms beside `svn fetch` and `p4 sync` controls. The local hook verdict was measured; bridge execution was not available in this workspace.

**Recurrence 2026-09-27:** `git lfs push origin main` and its aliases exited 0. `src/hooks/deny-dangerous/patterns-writes.mts` (search: `isGitLfsWriteTarget`) classifies uploads while preserving dry runs. The shared corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `Git LFS publication`) covers cancelled previews and alias arguments. Probes classified text; Git LFS was not installed.

**Recurrence 2026-09-27:** `git lfs pre-push origin` and its alias still exited 0 after `lfs push` was guarded. The bounded LFS command inventory also exposed `lock` and `unlock --force`, both allowed despite changing shared server state. The [LFS pre-push manual](https://github.com/git-lfs/git-lfs/blob/main/docs/man/git-lfs-pre-push.adoc) identifies object uploads; the [unlock manual](https://github.com/git-lfs/git-lfs/blob/main/docs/man/git-lfs-unlock.adoc) identifies removal of other users' locks. `src/hooks/deny-dangerous/patterns-writes.mts` (search: `isGitLfsWriteTarget`) now covers `pre-push`; `src/hooks/deny-dangerous/git-command.mts` (search: `isGitLfsLockMutation`) classifies remote lock changes with a distinct denial. The shared corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `LFS pre-push uploads objects`), (search: `LFS remote lock creation`) pins aliases, wrappers, effective preview/help flags and read controls. Replaying all seven reproduction cases after the repair matched their expected exits. These were classifier probes; no Git LFS command or remote mutation ran.

---

## Footgun: Direct Git helper executables bypassed the shared Git parser

**Status:** active | **Created:** 2026-09-25 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Decision changed:** Treat `git-<verb>` executable names as Git commands in both repository policy and hosted-command inspection.
**Trigger phase:** ACT
**Caught at:** VERIFY
**Incident count:** 2 | **Latest occurrence:** 2026-09-27

**Prevention:** Normalize an executable's basename before parsing Git globals and apply the same helper predicate when selecting hosted-command inspection. Keep direct, absolute-path and read-only helper cases next to the ordinary `git <verb>` policy assertions. A direct `git-config` setting with an executable value must reach its owning policy. Re-run both policies because they share the parser.

**Symptoms:** The installed Git policy returned exit 0 for direct `git-push`, `git-send-pack`, `git-http-push`, `git-commit` and `git-clean -fd` command text, including an absolute path to the installed HTTP push executable. Equivalent `git <verb>` forms were denied. After normalizing those helpers, direct `git-config imap.tunnel 'rm -rf .'` still passed the destructive policy because hosted-command inspection checked only `CMD_VERB=git`. The direct `git-status` and absolute `git-log` read controls remained allowed. No publishing, committing or cleanup command was executed.

**Why it happens:** `__goat_git_strip_globals` accepted only a first word whose basename was exactly `git`, and `check_git_hosted_commands` was called only when `CMD_VERB` was exactly `git`. Git's installed `git-<verb>` entrypoints therefore missed repository classification or nested command inspection.

**Evidence:** `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `Direct git-<verb> helpers can install executable config values`) now calls hosted-command inspection for helpers as well as `git`; the same file's `__goat_git_strip_globals` normalizes helper names before classification. `workflow/hooks/deny-dangerous/corpus.json` (search: `direct Git config helper saves destructive IMAP tunnel`) pins the saved-setting denial beside publication, history, cleanup and read controls. The local Git exec directory contained the tested helper names. Current Node owner: `src/hooks/policy-words.mts` (search: `export function normalizePolicyGitExecutableWord`).

**Recurrence 2026-09-27:** The installed classifier missed 11 required denials in a 20-case executable-name probe, including `git-lfs.exe pre-push origin`, `git.exe lfs unlock --force file.bin`, mixed-case executable names and Git-hosted destructive commands. Quoted native Windows paths also passed; wrapper reconstruction lost spaces in the executable path. No guarded command was executed, and this was Linux classifier evidence, not a native Windows run.

**Fix and prevention:** `src/hooks/policy-words.mts` (search: `normalizePolicyGitExecutableWord`) normalizes Git `.exe` basenames before policy and environment checks. Preserve backslashes that remain literal inside double quotes. `join_shell_words_from` preserves argument boundaries only for direct-execution wrappers; shell payloads and parser comparison strings retain their text form. Applying quoting to every caller caused nine full-suite regressions, so both full policies and neighbouring reads must verify this shared change. The corpus in `workflow/hooks/deny-dangerous/corpus.json` (search: `Windows LFS executable publication`), (search: `wrapped native Windows Git path`), (search: `watch shell payload publication`) covers those boundaries.

---

## Footgun: Git alias expansions bypass every guarded form the parser does not record

**Status:** active | **Created:** 2026-09-15 | **Evidence:** ACTUAL_MEASURED
**Severity:** SECURITY
**Decision changed:** Every guarded Git class reads the recorded alias expansions as well as the visible subcommand, and an unrecognised first word resolves through one bounded `git config --get alias.<word>` lookup before classification.
**Trigger phase:** ACT
**hallucination-risk:** high
**Incident count:** 8 | **Latest occurrence:** 2026-09-26

**Prevention:**
1. Classify the complete decoded alias expansion, never the invoked word alone: route every `-c alias.<name>=<expansion>` operand through `src/hooks/deny-dangerous/patterns-writes.mts` (search: `recordGitAliasConfig`), (search: `normalizeGitAliasExpansion`) so publication, commit and destructive expansions each set their own flag, and let `record_git_persistent_alias` resolve a saved alias when the first word is not a Git builtin. Decode quoting in flags as well as the command word.
4. Cover every builtin that relocates git's config source or hosts a git command, not only the forms already listed: treat `declare`/`typeset`/`readonly`/`local`/`for`/`+=` targeting an ambiently-exported config-source name as unresolved, accept `+=` in the assignment-prefix regexes, and inspect each command-hosting Git environment variable value with the same policy as its `-c` config key.
2. Add a denied alias case and a neighbouring benign alias control for each guarded class in `workflow/hooks/deny-dangerous/corpus.json` (search: `git alias commit`), and give saved-alias fixtures their own `GIT_CONFIG_GLOBAL` file so no result depends on the host's aliases.
3. Keep the canonical modules and the installed `.goat-flow/hooks/deny-dangerous` mirror byte-identical, and list every new parser helper in the runtime's required-function check so a partially installed store fails closed instead of allowing.

**Symptoms:** On 2026-09-14 at `55233485`, `git -c alias.c=commit c -m x`, `git -c alias.nuke='reset --hard' nuke`, `git -c 'alias.wipe=clean -fdx' wipe` and a saved `record = commit` alias all exited 0 under `deny-git-mutations` while the direct commands exited 2; push aliases already denied.

**Why it happens:** `__goat_git_strip_globals` recorded only publication expansions in `__goat_git_aliased_push`, so `is_git_commit` and `is_git_destructive` compared the invoked word alone, and nothing read aliases saved in Git config. Git ignores an alias that shadows a builtin, so the lookup skips builtins; shell-form `!` aliases keep the existing publication denial, including benign ones.

**Evidence:** `src/hooks/deny-dangerous/git-command.mts` (search: `recordGitPersistentAlias`) and `src/hooks/deny-dangerous/patterns-writes.mts` (search: `isGitCommitTarget`) hold the repair; `test/integration/deny-dangerous-policy.test.ts` (search: `persistent Git aliases`) and the corpus cases above pin both the denials and the allow controls.

**Recurrence 2026-09-17:** A saved commit alias denied in its own repository but allowed when the command selected it with `git -C` or `--git-dir`.
The lookup discarded the selected repository and temporary config. Retain those options for the read-only lookup and pair denied aliases with reads.
Evidence: `test/fixtures/hooks-bash/workflow/hooks/deny-dangerous/guard-runtime.sh` (search: `alias_config_options`) and
`workflow/hooks/deny-dangerous/corpus.json` (search: `selected repository commit alias`), (search: `temporary config overrides saved alias`).

**Recurrence 2026-09-18:** `git -c 'alias.nuke=reset "--hard"' nuke` and `clean "-fdx"` aliases returned 0 while their unquoted controls returned 2. The helper stripped quotes only from the first word. Complete inert word decoding now denies both forms and retains quoted `status "--short"` inspection. Evidence: `src/hooks/deny-dangerous/patterns-writes.mts` (search: `normalizeGitAliasExpansion`) and the corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `git alias quoted hard-reset argument`, `saved alias quoted forced-clean argument`).
**Recurrence 2026-09-25:** An alias that expands to another Git global-option sequence concealed commit and push aliases. Replay each expansion as a complete Git command, retaining the selected repository, temporary config and arguments, with the existing recursion bound. `src/hooks/deny-dangerous/git-command.mts` (search: `consumeGlobalOptions`), (search: `expandHostedAlias`) owns the reconstruction; `workflow/hooks/deny-dangerous/corpus.json` (search: `nested alias commits`), (search: `nested alias reads`) pairs the denied writes with a status control.
**Recurrence 2026-09-26:** Both installed hooks allowed a saved publication alias selected by visible `HOME`, `XDG_CONFIG_HOME`, or `GIT_DIR` assignments; the Git hook also allowed it after `cd` into the alias-owning repository. The lookup used the hook's environment and cwd instead of the proposed command's. `src/hooks/deny-dangerous/git-command.mts` (search: `recordGitPersistentAlias`) now uses the tracked literal shell directory, refuses an unresolved dynamic directory for an unknown Git word, and refuses the tested config-source selectors; the corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `HOME-selected saved publication alias`, `saved read alias after shell cd`) pairs denials with ordinary commands and a read alias.
**Recurrence 2026-09-26 (config-source tracker and denial label):** Beyond that saved-alias selector fix, a separate cross-segment route stayed open: `GIT_COMMON_DIR`, `local -x GIT_CONFIG_*`, bare `HOME=x; git`, split `GIT_DIR=…; export GIT_DIR; git`, `read`/`printf -v` into a config variable, and `{ … }` or subshell forms each reached git with relocated config, and a git-alias-after-`cd` denial in `deny-dangerous` mislabelled `Policy secret`. `src/hooks/policy-segments.mts` (search: `trackPolicyGitConfigEnvironment`) now flags config-source assignments across chained and grouped segments, riding the subshell push/pop stack `track_git_shell_directory` already maintains so an isolated `(HOME=x); git` stays allowed while `(HOME=x; git)` is denied; the alias-after-cd and nesting-depth denials reset scope to destructive. `workflow/hooks/deny-dangerous/corpus.json` (search: `bare HOME reassignment relocates config`), (search: `isolated subshell HOME assignment`) pairs each block with a prefix and isolated-subshell allow control. Local classifier results; no Git command ran.
**Recurrence 2026-09-26 (builtin config-source forms):** A sibling route survived the tracker fix above: `declare`/`typeset`/`readonly HOME=x`, `for HOME in …; do git`, and `HOME+=x` (chained and prefix) kept HOME exported and relocated config while the tracker recorded only bare, `export`, `read` and `printf -v` forms.

**Recurrence 2026-09-26 (command-hosting env vars):** A second sibling route also survived: command-hosting Git environment variables (`GIT_EXTERNAL_DIFF`, `GIT_PAGER`/`PAGER`, `GIT_SSH_COMMAND`, `GIT_EDITOR`, `GIT_SEQUENCE_EDITOR`, `GIT_PROXY_COMMAND`, `GIT_ASKPASS`) ran a commit or publication value uninspected though the matching `-c core.pager`/`diff.external` keys already denied. `src/hooks/policy-git.mts` (search: `isGitConfigSourceAmbientlyExported`), (search: `checkGitCommandEnvironment`) now flags the exported builtin forms and inspects each env value like its `-c` config key, and `strip_one_assignment_prefix` accepts `+=`; the corpus `workflow/hooks/deny-dangerous/corpus.json` (search: `declared HOME reassignment keeps an exported target`, `external diff environment variable hosts destructive shell`) pairs each denial with an unexported-declare and safe-value allow control, and `git-mutations-hook` gains a `repository-environment-command` scenario (`src/cli/hooks-runtime-evidence.ts`). Local classifier results; no Git command ran.

## Resolved Entries
