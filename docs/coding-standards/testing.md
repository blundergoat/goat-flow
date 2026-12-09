# Testing and verification

Run these commands from the goat-flow repository root. Installed target projects use their own toolchain.

## Choose a command

| Need | Command | What it covers |
| --- | --- | --- |
| Re-run one test file | `node --import tsx --test test/unit/provenance-types.test.ts` | Replace the filename with the owning `*.test.ts` file. |
| Get feedback on working-tree changes | `npm run check:touched` | Selects checks from changed paths and reads working-tree content. Run the owning tests and preflight as well. |
| Run the fast suite | `npm test` | Runs the same test files as `npm run test:preflight`. |
| Run the slow suite | `npm run test:slow` | Builds the project and runs the slow test files serially. |
| Run both suites | `npm run test:full` | Runs the fast and slow suites. Use it for release-sensitive changes. |
| Run the repository gate | `bash scripts/preflight-checks.sh` | Runs the fast test selection plus build, lint, dependency, drift, and link checks. |

Pass explicit files to Node for focused runs. `npm test -- <file>` still runs the fast suite.
The [test runner](../../scripts/run-tests.mjs) owns file discovery and the fast/slow split. [Test invocation lesson](../../.goat-flow/learning-loop/lessons/test-execution-environment.md#lesson-directory-targets-can-break-nodes-test-runner)

If staged and unstaged edits differ, interpret `check:touched` as evidence about the files on disk.
Use the repository's commands for broad checks so their flags and configuration stay intact. [Verification flags lesson](../../.goat-flow/learning-loop/lessons/verification-gate-runs.md#lesson-preserve-repository-owned-verification-flags)

## Verify the changed behavior

- Run the owning test that exercises the changed behavior. Use the [test selection playbook](../../.goat-flow/skill-docs/playbooks/test-selection.md) to choose the test level and check existing coverage.
- For changes to the published CLI entry point or package contents, exercise the packed command through its installed bin and inspect the user-facing output. [Published invocation lesson](../../.goat-flow/learning-loop/lessons/test-execution-environment.md#lesson-test-suite-must-exercise-the-published-invocation-path)
- Record the command, its exit status, and the relevant output. A passing summary must agree with the exit status. [Preflight status lesson](../../.goat-flow/learning-loop/lessons/verification-preflight.md#lesson-preflight-pass-output-still-needs-exit-status-proof)
