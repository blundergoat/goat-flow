---
goat-flow-reference-version: "1.22.0"
---
# Page Capture Reference

Use this when a task requires visiting a list of pages in a real browser, capturing a screenshot of each, and emitting a markdown record per page. Typical triggers: documenting new pages after a feature ships, capturing a UI baseline before a release, recording before/after evidence across multiple pages, or producing an audit-style page snapshot.

For one quick look at a single page, use `browser-use.md` instead if the `browser-use` CLI is installed. Without it, use the commands under [A Few Pages Without a Script](#a-few-pages-without-a-script-tier-23). A quick look needs no record or index.

## Availability Check

Prefer Playwright for batches. Check these tiers in order and use the first that works.

**Tier 1 - Playwright MCP** (best: native tool calls, no script needed)

Check if these tools are callable: `browser_navigate`, `browser_take_screenshot`, `browser_snapshot`, `browser_evaluate`, `browser_resize`, `browser_wait_for`, `browser_console_messages`, `browser_network_requests`. Tool names differ between server versions; match a missing name by its job before treating this tier as unavailable. If available, use them directly - the per-page loop in Step 2 maps to these tool calls.

**Tier 2 - Project-local Playwright** (good: carries project config, fixtures, and browser version expectations)

Run this from the directory where the Node capture script will run, and use the package that resolves.

```bash
node -p "require.resolve('playwright')" 2>/dev/null || node -p "require.resolve('@playwright/test')"
```

If neither package resolves, continue to Tier 3. Avoid package runners such as `npx` and `pnpm dlx` for discovery because they can fetch missing packages.

For JS/TS projects, prefer this tier over the Python wrapper - project-local Playwright may carry storage-state conventions, browser version pins, or test fixtures that the generic Python path won't have. The agent writes a Node.js capture script and executes it.

**Tier 3 - Python Playwright** (good: works for any coding agent that can run shell commands)

Run the discovery check under `Availability Check` in [browser-use.md](./browser-use.md). Set `BROWSER_USE_PYTHON` to the printed `browser-use-python` path, including when the result says `folder not on PATH`.

```bash
"$BROWSER_USE_PYTHON" -c "from playwright.sync_api import sync_playwright; print('ok')"
```

If the wrapper is missing or its import fails, run the same `-c` probe with the intended Python interpreter. If neither can import Playwright, use tier 4. If `browser-use` is missing too, offer to install Playwright in a user-approved environment with that interpreter's `-m pip install playwright` and `-m playwright install chromium`. Keep other tools' managed environments untouched.

For a few pages, use Playwright's own command line. For more, write a script with `playwright.sync_api`. Run either with the same absolute interpreter or wrapper path that passed the probe. Both are shown below.

**Tier 4 - browser-use CLI** (fallback: no project Playwright config or fixtures)

Use the `browser-use` path from the same discovery check. Set `BROWSER_USE_CLI` to that absolute path.

```bash
"$BROWSER_USE_CLI" --help
```

Use browser-use for batch capture only when no Playwright path (MCP, Node or Python) works. Tell the user, and note in the index that the project's Playwright config and fixtures were not used. Read `browser-use.md` and get the approval it asks for before you control the user's own browser.

Choose the interface from that help output and keep using the same quoted path in every shell.

- **Python-stdin harness:** follow the task-tab rules in `browser-use.md`. Check `wait_for_load()` and the content anchor. Use `capture_screenshot(path, full=True)` with a fresh temporary path per page when supported. Verify full-page coverage. The default call reuses a viewport screenshot path.
  For an isolated run, clear `drain_events()` before navigation. Count only `Runtime.consoleAPICalled` errors for the task's CDP session ID. Report uncaught exceptions separately. If the shared buffer overflowed, another helper drained it or attribution is uncertain, mark the count incomplete.
- **Legacy commands:** use `"$BROWSER_USE_CLI" open`, `"$BROWSER_USE_CLI" state`, and `"$BROWSER_USE_CLI" screenshot` only when help lists those subcommands. Record `Console errors: not captured (legacy commands)`.
- **Unknown shape:** do not guess. Use manual fallback or ask how to proceed.

**Tier 5 - Manual fallback** (last resort: human provides evidence)

See "Fallback When No Playwright Path Is Available" at the bottom.

**If all automated tiers fail,** state which checks were run and their output. Do not silently fall back to a less capable tool.

## Intent

The output is one markdown record per page with a screenshot that exists on disk, how the page load was checked, a count of console errors, and an index that shows any page that failed.

## Boundary

| Job | Tool | Reference |
|---|---|---|
| Single observation, mid-skill, agent decides what to look at | `browser-use` CLI | `browser-use.md` |
| Visit N known pages, screenshot each, emit structured MD | Playwright (any integration) | this file |
| Test-suite-driven evidence (assertion -> screenshot -> record on fail) | Playwright Test + custom reporter | not in goat-flow; see Playwright reporter docs |
| Crawl/discover pages an agent hasn't seen | `browser-use` with agent loop | `browser-use.md` |

If the task fits row 1 or row 4 and the `browser-use` CLI is installed, stop and load `browser-use.md` instead. If the task fits row 3, document it as a project-level test-runner concern, not a goat-flow workflow.

## A Few Pages Without a Script (Tier 2/3)

Recent Playwright versions include a command line made for agents. Use it for a short list of pages. Write a script for a long list or a run you will repeat.

```bash
"$BROWSER_USE_PYTHON" -m playwright cli -s=capture open --browser=chromium https://example.com
"$BROWSER_USE_PYTHON" -m playwright cli -s=capture resize 1280 800
"$BROWSER_USE_PYTHON" -m playwright cli -s=capture screenshot --full-page --filename=/tmp/page.png
"$BROWSER_USE_PYTHON" -m playwright cli -s=capture console
"$BROWSER_USE_PYTHON" -m playwright cli -s=capture close
```

- With a project-local Node install, start each line with `npx --no-install playwright cli` instead.
- `--browser=chromium` uses the Chromium that Playwright installed. Without it, `open` needs Google Chrome.
- Use `goto <url>` for the next page and `state-load <file>` for a saved login.
- `open` and `goto` print the page title, the number of console errors and the HTTP status of a page that failed.
- Each run leaves a git-ignored `.playwright-cli/` folder in the current directory. Delete it when you finish. If it was there before you started, delete only the files your run added.
- If Playwright does not know the `cli` command, the installed version is too old. Write a script.

## Writing a Capture Script (Tier 2/3)

Illustrative Python example for one page. Supply the approved URL and expected selector. Use a fresh page for each URL so error counts stay separate.

```python
from pathlib import Path
from tempfile import mkdtemp

def capture(page, url, selector):
    error_count = 0

    def count_error(message):
        nonlocal error_count
        if message.type == "error":
            error_count += 1

    page.on("console", count_error)
    response = page.goto(url)
    if response is not None and 400 <= response.status < 600:
        raise RuntimeError(f"HTTP {response.status}")
    page.wait_for_selector(selector, timeout=10000)
    path = Path(mkdtemp(prefix="page-capture-")) / "page.png"
    page.screenshot(path=path, full_page=True)
    return path, page.title(), error_count
```

In the loop, create the page with `ctx.new_page()`. Record a failure and try the Step 2 failure capture before closing that page. Close it in `finally` and continue. Review each temporary image before moving it to its final destination.

**Storage state by tier:**
- Tier 1 (MCP): context-level configuration, tool-dependent
- Tier 2 (Node): `browser.newContext({ storageState: "path/to/state.json" })`
- Tier 3 (Python): `browser.new_context(storage_state="path/to/state.json")`
- Tier 4 (browser-use): the Python-stdin harness uses the approved local Chrome/CDP session. Profile selection is available on the legacy branch only when help lists `--profile`. Run `"$BROWSER_USE_CLI" --profile <name>` only with approval for that profile.

## Project Reference Pattern

Keep what you learn about driving this project's app in the project's own playbook, `.goat-flow/skill-docs/playbooks/<project>-playwright.md`:

- Put `goat-flow-ownership: "user-owned"` in its frontmatter, so goat-flow upgrades leave it alone.
- Link it from the project's instruction file, so every agent finds it.
- If an older copy sits in `.goat-flow/learning-loop/patterns/`, move it here. The learning-loop index cannot list a how-to file.

Dated incidents and recurring traps still belong in the learning loop. The project playbook usually covers:

- Auth flow specifics - login URL, 2FA, storage state path
- Framework gotchas - debug toolbars to hide, JS init waits, dropdown libraries that bypass native events, editor models that hide their value
- Selector conventions - data attributes, class patterns, ID conventions
- Viewport conventions if the project tests at non-default sizes
- Pages or routes to exclude - admin, destructive, slow, flaky

Before capturing, read that playbook if it exists and run the INDEX-first learning-loop search from `skill-preamble.md` for the target area.

## Capture Workflow

### Step 0 - Intake

Confirm before proceeding. Ask only what's missing.

1. **Page list** - explicit URLs, manifest path, or a diff to derive from
2. **Auth** - required? If yes: storage state path, login flow, or none
3. **Viewport** - default `1280x800` desktop unless stated; `390x844` for mobile checks
4. **Output dir** - keep records and the index in `<output_dir>`, normally `.goat-flow/logs/sessions/<date>-<label>/` (gitignored, local-only). Use `<output_dir>/screenshots/` as `<screenshot_dir>`. When goat-qa names a plan, use the Screenshot Evidence path under the plan's gitignored `evidence/` folder. **NEVER write captures to the project root, `captures/`, or any tracked directory.** Page captures are session artifacts, not committed project files
5. **Project reference** - read `.goat-flow/skill-docs/playbooks/<project>-playwright.md` if it exists, then run the INDEX-first search above
6. **Playwright tier** - run the availability check; record which tier will be used

If any answer is unclear, ask. Do not guess URLs or auth flow.

### Step 1 - Pre-flight

- Set viewport once. Consistency across captures matters; do not resize per page.
- If auth is required:
  - Storage state path -> load it before navigating (see per-tier instructions above)
  - Login flow -> run it once at the start and reuse its storage state for the rest of the run. That file holds live login cookies, so keep it in a private temporary folder outside the repository and delete it when you finish
  - Never paste credentials, tokens, or session IDs into MD output

### Step 2 - Per-Page Loop

For each URL:

1. **Navigate** - load the URL and retain the main response status when the integration exposes it
2. **Verify load** - treat HTTP 4xx/5xx as failed, then wait for an anchor before screenshotting. In order of preference:
  - Wait for expected text (best - anchored to content)
  - Wait for CSS selector (good - anchored to structure)
  - Network idle polling (fallback)
  - Fixed time delay (last resort; mark capture's load as INFERRED)
3. **Apply project reference fixes** - hide debug toolbars, dismiss banners, wait for app-specific JS init, anything documented in the project reference
4. **Screenshot** - capture the full page to a fresh private temporary path. Playwright MCP refuses a path outside the project, so leave the filename out and use the file it saves in `.playwright-mcp/`. When you finish, delete the files this run added there, and the folder if it is then empty. Review the pixels before saving to `<screenshot_dir>/<slug>.png` or the goat-qa plan destination. Derive a safe slug from the route shape, omitting identifiers, query values and fragments. Use numeric suffixes for collisions. After recording a load failure, try one capture. If capture or safe retention is impossible, record `screenshot: not captured (<reason>)`.
5. **Capture metadata** - sanitised URL and title, viewport, UTC ISO 8601 timestamp and console error count. Record `not captured (<tier>)` or `incomplete (<reason>)` for missing or partial counts.
6. **Write MD record** to `<output_dir>/<slug>.md` using the output format below

Timeouts and HTTP 4xx/5xx fail the page. Console errors remain counted evidence unless the project reference defines a project-defined failure predicate for a specific class or source. Record every failure and continue; successful records require a screenshot, while failed records may explicitly say `screenshot: not captured`.

### Step 3 - Index

After all pages processed, write `<output_dir>/index.md`:

```markdown
# Page Capture - <run_label>

**Captured:** <UTC timestamp>
**Viewport:** <W>x<H>
**Auth:** authenticated / unauthenticated
**Tool:** <tier used, e.g. "Python Playwright via browser-use-python" or "Playwright MCP">
**Pages:** <N total>, <N succeeded>, <N failed>

## Pages

| # | Page | Status | Record |
|---|------|--------|--------|
| 1 | <title> | ok / failed | [<slug>.md](./<slug>.md) |

## Failures

<list each failure with URL and reason, or "None">
```

## Verification Gate

After the per-page loop and index step, verify before claiming the run complete:

- Every URL in the input list has a corresponding MD file or a recorded failure
- Every successful record has a screenshot path that resolves; each failed record has either a resolving path or an explicit `screenshot: not captured (<reason>)` state
- Index file exists and lists every record
- No credentials, tokens, or PII appear in any MD file (grep the output dir before closing)

State the count: "Captured N/M pages successfully. Index at `<path>`." If any verification step fails, state which and stop. This is the Proof Gate from `skill-preamble.md` applied to the capture run - every claim ("captured", "succeeded") must be substantiated by a file on disk in this session, not by a tool call return value.

## Diff-Driven Mode

When the task is "capture pages affected by these changes," map diff to pages via a manifest:

- Project ships a manifest mapping routes to source files (e.g. `<project>-playwright.config` listing `{ route, source_paths }`)
- Match the comparison to the request. Use `git diff --name-status` for unstaged changes, `git diff --cached --name-status` for staged changes, or the selected PR diff. For the whole working tree, combine `git diff --name-status HEAD` with `git ls-files --others --exclude-standard`. Check both paths of a rename.
- Intersect changed source paths with manifest entries
- Capture matching routes; report unmatched changed paths so the manifest can be updated

Heuristic mode (infer routes from changed file paths without a manifest) is possible but lower confidence. Mark such captures' page selection as INFERRED until a human confirms route coverage.

## Output Format

One MD file per page:

```markdown
# <Page title>

**URL:** <url>
**Captured:** <UTC ISO 8601>
**Viewport:** <W>x<H>
**Status:** ok / failed
**Load verification:** text / selector / network-idle / time (INFERRED)
**Console errors:** <count / not captured (tier) / incomplete (reason)>

**Screenshot:** [<page title>](<relative-path-from-output-dir-to-screenshot>) / not captured (<reason>)

## Notes

<one or two sentences describing what's on the page - visible headings, primary action, anything notable. OBSERVED only. Leave blank if nothing noteworthy.>

## Failure

<only present when status: failed. Include the reason (timeout, HTTP 4xx/5xx, or a project-defined console predicate) and the wait condition that did not resolve. No stack traces or full error bodies.>
```

## Discipline

- **Output location:** follow Step 0 item 4. When a goat-qa run saves screenshots under a plan's `evidence/` folder, the session records and index link to them.
- **Artifact routing:** build each narrative MD record and index in memory, then send it through the version-compatible redactor from `.goat-flow/skill-docs/skill-preamble.md`; only the redactor destination becomes durable. Keep raw console/network machine diagnostics in a fresh bounded temporary file only long enough to extract sanitized fields. Screenshots are binary evidence: review them for sensitive content before moving them from a temporary path; do not claim a prose redactor reviewed pixels.
- Screenshot evidence is OBSERVED. Any post-capture interpretation in the Notes section is INFERRED unless mapped to a `file + semantic anchor` or repeatable reproduction.
- Record every failure. Never drop a page silently.
- Read-only navigation. Do not click buttons that mutate state, submit forms, or follow destructive links unless the task explicitly requires it (e.g. capturing a confirmation page after submission).
- Keep the viewport, login and browser version the same for every page in one run.

## Security Cautions

- Never paste cookies, tokens, auth headers, session IDs, or credential-bearing URLs into MD output or screenshots' surrounding text
- Console output may contain stack traces with secrets - record error counts and sanitised class names, never raw bodies
- Network requests may contain auth headers - when summarising, give method, route shape, status; never headers or bodies
- Screenshots may render sensitive content (PII, account data, internal IDs) - save to a temporary path until reviewed; only move to a shared location after review
- For healthcare or regulated contexts, use synthetic accounts; never capture pages logged in as a real user

## Fallback When No Playwright Path Is Available

If neither Playwright nor tier 4 is available, ask for a reviewed screenshot, sanitised title and headings, and a console error count. For network symptoms request only the method, route shape and status. Keep console logs and HAR files local. Mark the run manual in the index and distinguish observed evidence from interpretation.

## Troubleshooting

- **Playwright works in one shell but capture fails in another** - repeat the Tier 2 probe from the capture script's directory or launch the script with the exact Python path that passed the Tier 3 probe.
- **Page seems loaded but screenshot is blank** - JS init not complete. Wait for a known late-rendered element from the project reference, or wait for a network idle window
- **Screenshot crops the modal or content** - viewport too short. Resize to `1280x800` or larger and re-capture; document the size used
- **Auth state not persisting between pages** - storage state file path wrong, or login session has IP/UA binding. Recapture storage state at run start
- **Console errors on every page** - likely third-party (analytics, tracking). Filter by source URL before deciding the page failed; document filter in the project reference
- **Same slug for two URLs** - append `-2`, `-3` deterministically. Do not silently overwrite
- **Diff-driven mode captures wrong pages** - manifest is stale. Surface the unmatched changed paths and ask the user to update the manifest before relying on the run

## Related References

- `.goat-flow/skill-docs/playbooks/browser-use.md` - single-observation probe; load this instead when the task is mid-skill spot-check
- `.goat-flow/skill-docs/skill-preamble.md` - Proof Gate, OBSERVED/INFERRED tagging, evidence discipline that all goat-flow output inherits
- `.goat-flow/skill-docs/skill-conventions.md` - footgun and lesson entry shapes for project-level traps that recur with evidence
- `.goat-flow/skill-docs/playbooks/<project>-playwright.md` - the project's own notes on login, selectors and framework quirks, if the project has them.
