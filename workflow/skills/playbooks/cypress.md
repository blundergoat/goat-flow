---
goat-flow-reference-version: "1.22.0"
---
# Cypress

Use [Cypress Cloud](#cypress-cloud) to investigate a recorded run that failed, stalled or became flaky. Use [Local Cypress](#local-cypress) to reproduce a failure or verify a change. For spec design or code review, see [Writing reliable specs](#writing-reliable-specs).

## Availability Check

Decide what the calling skill allows before checking any tool.

| Request | Action |
|---|---|
| Review-only, planning or no-run | Read the specs, configuration and evidence the user supplied. Do not run tests or either CLI. |
| Investigate a recorded run | Run Cloud CLI queries only when the task allows both command execution and network access. |
| Reproduce or verify | A local run executes the project's tests. Follow the calling skill's rules for running checks. |

Agents never install, update or remove Cypress, the Cloud CLI or `jq`, and never sign in for the user. If a tool is missing, explain what the user can run, review the available evidence and report which checks remain unverified.

**Cloud.** The examples use Bash, the [Cloud CLI](https://docs.cypress.io/cloud/integrations/cloud-cli) and `jq`. Treat `cy-cloud status` and data queries as network activity. The CLI can send usage events to Cypress even when a command fails.

For every Cloud query, suppress stderr from both commands. Diagnostics can contain sensitive data that bypasses the JSON filter. Keep `pipefail` enabled so a failed query returns a nonzero status even if `jq` succeeds. On failure, discard the result and report only the operation and exit status.

When permitted, check the sign-in without printing credentials.

```bash
set -o pipefail
command -v cy-cloud && command -v jq &&
  cy-cloud status 2>/dev/null | jq 2>/dev/null '{authenticated, method, expiresAt, rateLimit}'
```

If `command -v cy-cloud` finds nothing, check `node_modules/.bin/cy-cloud`, `$(npm prefix -g)/bin/cy-cloud` and `~/.local/bin/cy-cloud`, because agent shells often start without the user's Node version manager. Use the executable from the trusted project or user installation. If `jq` is missing, work from supplied, sanitised evidence until you can filter the output. Continue only when `authenticated` is true. A signed-out browser says nothing about the CLI session, so check the CLI before asking the user to sign in or send screenshots.

Flags and output fields differ between CLI releases. Before querying run data, read `cy-cloud <command> --help` and `cy-cloud <command> --schema` for each command you plan to use. These local checks show which flags and `jq` fields to use. If a command lacks `--runUrl`, take the project ID and run number from the URL and replace `--runUrl "${run_url:?}"` with `--projectId "${project_id:?}" --runNumber "${run_number:?}"`. Tell the user when the installed CLI differs from the documentation.

For setup, an organisation admin enables **Integrations → Cloud CLI**. The user can then run `npm install --global @cypress/cloud` and `cy-cloud login`.

**Local.** Check the project's package scripts or documented runner first. For a standard installation, run `env -u CYPRESS_CLOUD_TOKEN node_modules/.bin/cypress version` from the package directory and confirm that both the package and binary versions print. Use the project's equivalent for another layout. If the package or binary is missing, stop the local check and report it as unverified. Do not fall back to `npx cypress`, which can download Cypress.

## Project Authority

Project testing conventions govern selectors, fixtures, data setup, retries, timeouts and the runner to use. When no project standard answers a question, use this playbook's generic default. Explicit current instructions and the authoritative project hierarchy stay higher. Project conventions and these defaults cannot override safety, accepted architecture, verified facts, evidence requirements or verification gates.

## Cypress Cloud

Select only the fields you need with `jq`. Keep raw responses, logs, request bodies, credentials and personal data out of output and files. Error messages and stack traces can contain sensitive values even when truncated. Reuse safe summaries to avoid repeat queries. Never print `CYPRESS_CLOUD_TOKEN`.

**Start with the requested run.** Set `run_url` to its Cypress Cloud URL.

```bash
set -o pipefail
cy-cloud run get --runUrl "${run_url:?}" 2>/dev/null |
  jq 2>/dev/null '{runNumber, gitSha, branch, status, createdAt, completedAt, failedCount, passedCount,
    skippedCount, pendingCount, detailsUnavailable: (.detailsUnavailable != null)}'
```

Treat null counts as unknown. If `detailsUnavailable` is true, report the gap and use available CI evidence. Missing details alone cannot establish a stalled run.

Compare `gitSha` with the revision under investigation before attributing a failure to a change. If it is missing, take it from the CI job that recorded the run. Timestamps can narrow the candidates but cannot identify the revision. Without a commit hash, report the revision as unverified. Recorded times are UTC.

If you only have a branch, set `project_id` from the Cypress configuration or CI and `branch` to the recorded branch name. The CLI splits `--branch` on commas. If the name contains a comma, omit `--branch "${branch:?}"` and let `jq` match the exact name across project pages.

```bash
set -o pipefail
cy-cloud run list --projectId "${project_id:?}" --branch "${branch:?}" --limit 10 2>/dev/null |
  jq 2>/dev/null --arg branch "${branch:?}" \
    '{pagination, runs: [.runs[] | select(.branch == $branch) | {runNumber, status, createdAt}]}'
```

Take `run_number` from the list and use the project ID and run number together in later queries. For every list, check `pagination` and request further pages with `--page` before reporting totals. When filtering locally, count matches across pages even if one page has none.

**Narrow down a branch regression.** Find the last passing run and the first failing run. Verify that both `run get` results name the requested branch before setting `last_passing_sha` and `first_failing_sha` from their `gitSha` values. A rerun can target an older commit. List changes only when the passing commit is a distinct ancestor of the failing commit.

```bash
test "${last_passing_sha:?}" != "${first_failing_sha:?}" &&
  git merge-base --is-ancestor "$last_passing_sha" "$first_failing_sha" &&
  git log --oneline "${last_passing_sha}..${first_failing_sha}" --
```

For the same commit, compare attempts and environments. If ancestry fails or history is incomplete, report the range as unverified and look for a passing run on the failing commit's history.

**Check every failed attempt, including passing retries.** Start with the unfiltered test list. `--status failed` hides tests that passed on retry. For each affected test, record which attempts failed and its final result.

```bash
set -o pipefail
cy-cloud test list --runUrl "${run_url:?}" 2>/dev/null |
  jq 2>/dev/null '{pagination, tests: [.tests[] | {specFilepath, browserName, testId, status, flaky,
    attempts: [.attempts[]? | {attemptNumber, errorName,
      hasErrorDetails: (.errorName != null or .errorMessage != null or .stackTrace != null)}]}]}'
```

Include `testName` in the list filter only when titles are safe to display. A missing error name or attempt history does not prove a pass. Report unclear attempt outcomes as unverified. `--onlyFlaky` requires a Cloud plan with flaky test management.

**Check storage before fetching test details.** `cy-cloud test get` can cache completed test results, including error messages and stacks, before `jq` filters the output. Skip it if the data may be sensitive or local storage is unapproved. Otherwise, for missing attempts, use `test get --testId "${test_id:?}"` and select the same attempt fields from the single test object. If its help lists `--previousRuns`, use that option to check whether a failure recurs.

**Check for a stalled run** when a run did not pass but lists no failed tests, or took far longer than its recent runs. To find other affected runs, add `--status running,timedOut,cancelled,errored` to the branch query. List the run’s specs with `spec list`, then sample `timedOut` specs with `spec get`. Missing `startedAt` suggests no machine picked up the spec. Report this as a lead until CI logs confirm it. Check the runners before changing a test or raising a timeout.

**Use Test Replay only when needed.** The first replay query for a test downloads that spec's replay data and caches it locally. Later queries read the cache. Skip Replay if the recording may contain sensitive data or local storage is not approved. Select the failed `test_id` and the one-based `attempt`. Without `--attempt`, the CLI uses the last attempt.

```bash
set -o pipefail
cy-cloud replay timeline --testId "${test_id:?}" --attempt "${attempt:?}" --commands --aroundFailure 5 --network XHR,Fetch 2>/dev/null |
  jq 2>/dev/null '.events[] | if .category == "network" then {method, status: .response.status}
      elif .category == "command" then {name, state} else empty end'
```

Find the first unexpected event before the failure. Match it to the spec and application at the recorded revision. Check what the user action actually did before changing the test.

## Local Cypress

Prefer the project's runner. Keep `CYPRESS_CLOUD_TOKEN` out of its environment, including any wrapper scripts. Confirm the expected revision and safe test data, then check whether the runner resets data, sends messages or records to Cloud. For end-to-end tests, verify the app is served at the intended test URL.

For a local-only run, use a non-recording command or stop. A wrapper can still upload results with `--record` and a key from `CYPRESS_RECORD_KEY` or `--key` even when `CYPRESS_CLOUD_TOKEN` is unset.

By default, `cypress run` [clears the screenshots, videos and downloads folders](https://docs.cypress.io/app/references/configuration#trashAssetsBeforeRuns). Inspect the configured folders even when planning a run. Use `--config trashAssetsBeforeRuns=false` and verify that any wrapper forwards it. If files could still be cleared or overwritten, use fresh output directories for each run or stop and report the risk. Keep earlier artifacts separate from this run's evidence.

These [Cypress app CLI](https://docs.cypress.io/app/references/command-line) examples run end-to-end specs. For component specs, replace `--e2e` with `--component`. Check that the spec matches the selected mode's `specPattern`.

- **Interactive debugging.** Run `env -u CYPRESS_CLOUD_TOKEN node_modules/.bin/cypress open --e2e`, select the spec and inspect the Command Log around the first unexpected result.
- **Headless verification.** Set `spec` to the project-relative file path. Add `--browser <name>` to match CI when that browser is installed.

```bash
env -u CYPRESS_CLOUD_TOKEN node_modules/.bin/cypress run --e2e --spec "${spec:?}" --config trashAssetsBeforeRuns=false
```

Reproduce the symptom, then rerun the same command after the fix. If only CI fails, compare the Cypress and browser versions printed at the top of the CI log, the configuration, the number of parallel machines and shared data. A single local pass leaves a parallel failure unverified.

## Writing reliable specs

Before adding a spec, apply `test-selection.md` and look for an existing spec that covers the behaviour.

- Test one meaningful behaviour. Keep setup independent of test order, reset state before each test, and use unique records when parallel machines share data.
- Use existing helpers for routine setup and login. Exercise the UI for the behaviour under test, and keep straightforward steps inline.
- Prefer stable selectors such as `[data-cy="save"]`. Match visible text when the wording matters. Identify the intended record instead of relying on grid position.
- Make every assertion able to fail. Check that the starting state cannot satisfy it. An assertion that the URL includes a prefix of the page being visited always passes.
- Never write a branch that passes when its data is missing. Create the data or fail.
- Let [Cypress retry queries and assertions](https://docs.cypress.io/app/core-concepts/retry-ability). Re-query after actions that can redraw the page. When a request matters, register `cy.intercept()` before the action and wait on its alias. Click once, then wait for the observable result.
- Avoid fixed sleeps, routine forced clicks and extra retries that hide a failure.
- Ignore only known, named application errors. A global `uncaught:exception` handler that returns `false` can hide unexpected application errors, and handlers added with `Cypress.on` stay active for every test.
- Split a spec that runs close to the CI time limit on its own. Parallel load is likely to push it over.

**Illustrative example, shape only and not incident evidence.** A test account starts with compact mode off. The settings page saves on a button click. Check that the setting survives a reload, since a successful request alone cannot prove that.

```js
cy.intercept('PUT', '/api/preferences').as('savePreferences')
cy.get('[data-cy="compact-mode"]').should('not.be.checked').check()
cy.get('[data-cy="save"]').click()
cy.wait('@savePreferences')
cy.reload()
cy.get('[data-cy="compact-mode"]').should('be.checked')
```

See [Cypress best practices](https://docs.cypress.io/app/core-concepts/best-practices) for more examples.

## Report the result

- **For Cloud runs**, give the run, recorded revision or `unverified`, spec, test, attempt and first observed failure. Distinguish confirmed causes from leads, including in tables. Identify the result as historical CI evidence. It cannot establish current behaviour or prove test coverage.
- **For local runs**, give the command, environment, browser, exit status and actual pass, fail and skip counts. A run with zero executed tests, or a typecheck alone, cannot confirm a fix.
- State what remains unverified, including any CI condition you could not reproduce.

## Related References

- `test-selection.md` - whether a new or existing spec earns its place.
- `browser-use.md` - one-off browser observation, such as a screenshot of a page.
