# ADR-069: A capture row pins the runtime files its own hook loads

**Status:** Accepted
**Date:** 2026-11-11
**Updated:** 2027-01-02 - file and row counts are dated measurements, not part of the rule. 2026-12-07 - a row's version stamp lines are compared as the release it captured.

## Context

Each reviewed Windows or WSL capture row records the SHA256 of every hook runtime file shipped when it was captured. Before this decision the captures guard required every row to match every current file. On 2026-11-11 that meant 41 files and 18 rows, so one changed byte in any file invalidated all 18.

A fix on 2026-11-08 changed only the secret scanner and still forced a recapture of all 18 rows: live sessions with four providers on two hosts, each reviewed twice, spread over three days. Another scanner-only fix followed on 2026-11-11. The scanner is loaded by one hook: `src/cli/server/hooks-registry.ts` (search: `"post-turn/scanner.mjs"`) lists it for `post-turn-safety` alone, and no other runtime entry imports it. Fourteen of the 18 rows observe hooks that never run that file.

The rule was amended on 2026-12-07. A release rewrites the `// goat-flow-hook-version:` line in each runtime file that carries one, 37 files at that time, so the 1.20.0 version bump alone made every row differ from the current files. Setting that line back to the recorded `1.19.0` rebuilt the captured bytes of every file that had changed in nothing else: for the twelve rows captured on 2026-11-22, 24 of 41 files matched their recorded hash, against 3 as they stood.

## Decision

A verified capture row must match every runtime file its own hook loads, apart from the file's version stamp line. Hashes it records for other files stay as captured.

1. "The files a hook loads" means the hook's registered `scriptFiles`. A row attached to several hooks must match each of them.
2. Every row keeps the hash of every runtime file shipped at its capture. Nothing is dropped from a row; only the comparison narrows.
3. The registered list must cover everything a hook loads. Starting from the launcher and the hook's entry script, the guard follows every quoted relative path passed to `import`, `require` or `new URL`, file by file, and requires each file it reaches to be registered.
4. Rows captured on different bytes use their own constant in `src/cli/hook-provider-captures.ts` (search: `RUNTIME_SHA256_WITH_EARLIER_SCANNER`).
5. The guard is `test/integration/hook-provider-captures.test.ts` (search: `recapture the rows whose hook loads a changed runtime file`). Its failure names every stale row at once.
6. Before a file is hashed, its `// goat-flow-hook-version:` line is set to the `hookVersion` the row recorded. Any other changed byte still makes the row stale, including a comment or a renamed parameter.

## Failure Mode Comparison

| Option | What fails | Verdict |
| --- | --- | --- |
| Keep the whole-tree rule | Strongest case: a row attests the entire shipped tree, so no reasoning about load paths is needed. Every scanner-only change means recapturing 14 rows whose hooks never run the scanner, and each security fix waits behind them | Rejected |
| Drop runtime hashes from rows | Strongest case: no recapture is ever forced. A row would then say nothing about which bytes it observed | Rejected |
| Pin the files each hook loads | A row no longer attests bytes its hook never ran. A file loaded but missing from the registered list would escape the pin, which the import check in the guard covers for quoted relative paths only | Accepted by the maintainer on 2026-11-11 |
| Read the version stamp as the captured release | A row no longer attests its files' stamp lines. The stamp's value is the version a hook reports and the installed version the CLI reads, so a release bump changes that string and no other behaviour | Accepted by the maintainer on 2026-12-07 |
| Pin only the launcher, the adapter and each hook's entry file | Strongest case: a policy-rule or scanner edit would force no recapture. Of the 14 commits that made a row stale after this rule was adopted, 6 would have forced no recapture. Two of those six changed text an agent displays: a Windows secret denial began naming the path, and input above 2 MiB gained a refusal message. Antigravity's bootstrap file starts every Antigravity hook and sits outside that list | Rejected by the maintainer on 2026-12-07 |

## Consequences

- A release that changes only stamp lines recaptures nothing. A comment or naming cleanup in a pinned file still recaptures its rows, because a byte comparison cannot tell it from a behaviour change.
- A scanner-only change recaptures only the Stop rows. A change to a launcher or adapter file still recaptures every row, because every hook loads those files.
- A file loaded through a computed path is not seen by the import check. Such a file must be added to the registered list by hand.
- Support applicability is unchanged: the records still do not match an installed host, provider version or runtime hash at run time.

## Reversibility

Two-way. Restoring the comparison of every recorded hash brings the whole-tree rule back. Rows that keep an earlier scanner hash would then need recapturing. Removing the stamp rule restores the exact-byte comparison, and every row captured on an earlier release then needs recapturing.
