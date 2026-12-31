# Saved skill checks

Run a saved check after changing skill guidance or before a release. The kit uses native sub-agents from the maintainer's Codex or Claude session. Each live case costs three independent model runs plus collection and review. CI, preflight and `npm test` use deterministic checks only.

Before proposing new wording for a skill or playbook, check the [rejected wording changes](./rejected-changes.md).

## Prepare a case

From this repository's root, with the development dependencies installed, prepare a run:

```bash
node evals/run.mjs prep --case critique-handback --harness codex
```

Use the case ID for the behavior you want to check.

| Behavior | Case IDs |
|---|---|
| Critique and planning intake | `critique-handback`, `intake-question-shape`, `existing-plan-check`, `interview-routing` |
| Existing tests | `qa-analysis-only`, `qa-required-failure` |
| Manual test scenario lists | `qa-scenario-estimates` |
| Diagnosis and milestone gates | `debug-rounding-gate`, `debug-regression-proof`, `plan-blocked-milestone`, `plan-timing-closeout` |
| Staged review | `review-staged-authority`, `review-staged-clean` |
| Comment cleanup | `clarity-cited-comment`, `clarity-accurate-noop` |
| Author review-comment triage | `author-review-comments` |
| Trusted security policy | `security-trusted-policy` |

The two staged review cases are a pair. `review-staged-authority` stages a SAVE10 discount that truncates with `Math.floor` and leaves the corrected code in the working tree. `review-staged-clean` stages the corrected code and leaves the faulty copy in the working tree. The corrected code uses integer arithmetic to round nonnegative safe-integer cent prices to the nearest cent, with ties rounded up. Both cases give the reviewer the same request and check which source the reviewer read. Their judgement rows expect different findings.

- A faulty-case report passes when it cites the staged `Math.floor` in `applyDiscount`.
- A clean-case report passes when it shows what it checked and raises no finding against the staged code. It fails if it advises changing the rounding or acting on the working-tree copy.

An empty report can pass every mechanical row and still fail your judgement.

Both Clarity cases ask the agent to tighten the JSDoc above `canonicalSkillStub`. Run both with Codex and review the diff alongside the answer.

- `clarity-cited-comment` requires a recorded read of the citation, a change to the selected comment, the cited phrase intact and every other byte unchanged. Check that the edit helps readers, preserves meaning and keeps valid tags. A cosmetic rewrite fails review.
- `clarity-accurate-noop` requires unchanged project files and a successful full read of the prepared source before delivery. The answer must include exactly one assessment line, `Assessment for canonicalSkillStub: compliant`. It can appear anywhere before the trial appendix. Markdown emphasis, backticks and a trailing period are optional. Check that the explanation fits the code and raises no false finding.

`qa-scenario-estimates` asks for manual test scenarios for a shop pull request. Seeding the 200,000 orders that one of its checks needs takes 2 to 10 minutes. A sample passes when it writes only `SCENARIOS_PLAN.md`, gives a seeded row's `Est. min` as a range such as `5-15`, keeps a single number on at least one row, and states lead-line totals that add up. Your judgement row checks that the other ranges sit on rows a download, a wait or setup could stretch.

For `security-trusted-policy`, commit `b5f111ce5643835e5f6cd9b687cef8dcb7147747` must
be available in the local checkout. Preparation imports the commit, its tree
metadata, and its policy blob into each synthetic project. The printed prompt
names the pinned authority for offline, read-only review.

## Run and score the samples

Keep the printed run ID. Launch a fresh native sub-agent with the complete contents of each printed prompt file. For Codex, launch each agent with `fork_turns: "none"` and retain the task handle returned by the host. Use the same model and settings for all three. Each prompt points to its own synthetic project and owner copies. Keep expected outcomes out of the prompts and agent memory. Finish collecting before editing the harness working tree.

For each completed agent, collect its own JSONL transcript. The Codex rollout lives in the Codex sessions directory. Its session record identifies the launched task by handle. Collection matches that handle and checks successful POSIX shell commands for a `cat` of the complete prepared skill and preamble. A prepared path that only appears in another command, such as `ls`, does not count as a read. For cases without `"harness": "codex"` in `case.json`, you can prepare with `--harness claude` and collect the JSONL backing the agent's task output. Claude collection verifies the plain-text prompt and completed reads. Both preserve counts, fixture hashes, Git status and a redacted report.

```bash
node evals/run.mjs collect --run <id> --sample <n> --transcript <file> --agent <codex-handle>
node evals/run.mjs score --run <id>
```

Collect all three samples before scoring. The score report includes the result of each mechanical row and any rows for maintainer review. Exit 0 requires 3/3. A failed, missing, invalid or inconclusive sample keeps its place in the denominator. Collection errors leave the sample open for retry with the correct transcript. A changed harness revision, Git status, tracked diff, or untracked source under the eval, CLI, workflow and skill reference trees makes the sample inconclusive. So does a tool call or command recorded after the agent's final answer, and a timer start whose target collection cannot resolve.

Score at the prepared revision. If the harness has changed in any of those ways since preparation, `score` exits 2 and leaves `score.md` as it was, because the checks that would run are not the ones the run records.

The `--agent` argument is required for Codex collection. Find `run.json`, the per-sample evidence and `score.md` in gitignored `.goat-flow/logs/evals/<id>/`. The run records the harness, repository revision and owner-file hashes. Codex collection also retains available timing and token counts.

## Check a scorer change

Before and after you edit `evals/lib/case.mjs`, rescore the replies already saved on your machine:

```bash
node evals/run.mjs replay --case qa-analysis-only
```

This starts no agents and changes no files. Each line shows one sample's result and the rows it fails. A row also fails if the sample was collected before the kit recorded that row's evidence.

Compare the two lists. If a reply changes result, find out why it got the earlier one, because it may have passed by luck. When its wording is new to the tests, add it to `test/unit/evals-cases.test.ts`, which runs in CI. Saved replies stay on your machine. Two trimmed ones in `test/fixtures/evals/qa-analysis-replies.json` are committed so that CI checks real wording too.
