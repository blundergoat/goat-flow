---
goat-flow-reference-version: "1.22.0"
---
# goat-qa Execution

Read this reference before goat-qa runs a command, drives a browser, replays a fix, or captures a screenshot. The skill decides when a run happens; this file says how to run it and what to record.

## Existing Checks

For named checks only, select the requested checks and any required by project policy. Keep the same approval, mutation and failure rules below. Do not infer a change to analyse.

1. **Select** from the target project's instruction Essential Commands, `package.json` scripts, or documented runner: focused tests for the changed behaviour plus checks the project marks required. Skip optional suites unless requested; ask before a required check that is slow, networked, or credentialed. Name each check skipped.
2. **Run** each check from the selected target's root. Use the harness root when the user selects the harness repository. Never edit, add, skip, or delete tests or application code, or change configuration to pass. Before the first check, record fingerprints for existing untracked files. Before and after each check, compare tracked status and diff. After each check, also compare the original untracked fingerprints. Stop and report any tracked change or any file from the original untracked baseline that changed or disappeared.
3. **Record** command, directory, exit status, and unverified scope. For tests, include runner pass/fail/skip counts. Record cancellations separately in `Unverified scope`. A test run with zero tests or no counts is unverified. For other checks, use exit status and output.
4. **New failure:** stop dependent work, keep the output, and hand off to `/goat-debug`. Never fix, rerun until green, or hide skips.

## Browser Checks

The shared preamble already sends browser-visible work to `.goat-flow/skill-docs/playbooks/browser-use.md`. When execution is authorized and the change alters a page or flow, exercise must-test journeys first, then should-test journeys in priority order (Blocking then High-value in Audit). Classify journeys before opening pages. Leave low-impact wording edits to an unchanged interaction unopened. List each already-covered or safe-to-skip journey as `untested` with its reason, even when it would be quick to visit. Record these browser decisions separately from recommendations about adding automated tests. Run the required existing checks. Record browser coverage as follows:

1. **Prepare** with `references/manual-testing.md`: prove the environment, account and served code before the first step.
2. **Record** per journey: page, steps, expected, observed, evidence, and status `verified`, `failed`, `blocked`, or `untested`.
3. **Unobserved:** a journey with no usable browser or approved target is `blocked` or `untested`, with the reason. A passing test suite never stands in for an unobserved journey.

When browser execution is authorized and the user requests a recording, follow `.goat-flow/skill-docs/playbooks/manual-test-gif.md` to link a reviewed GIF from the journey result. Set `TESTED_SIZE` to the size the check uses, and take any screenshot the row needs from the same run.

## Fix Replay

Use this for an explicit request to verify a claimed fix. It replaces Phases 1-3. For an analysis-only request, report the claim as unverified and skip replay and regressions.

1. **Find** the fix's recorded reproduction: a bug report, issue, failing test, or earlier report with steps, input, and the expected and observed results.
2. **Replay** those steps on the current code, following Browser Checks when the original failure was browser-visible, and record what you observe against the recorded original failure.
3. **Regressions:** run the existing checks that own the behaviour, following Existing Checks.
4. **Verdict:** Mark the tested checkout `verified` only when the replay shows the expected result and those checks pass. Report a demonstrated failure as `failed` and missing evidence as `unverified`. If the tested code differs from the requested revision or its identity is unknown, keep that revision `unverified` unless you demonstrate equivalence for the replay and regression checks. Account for local changes even at the same commit. Report local results separately.
5. **No recorded reproduction:** report the claim `unverified` and ask for the steps. Never write a reproduction and present it as the original.

## Screenshot Evidence

Unless the tester requests a capture, take a screenshot only when a claim needs visible state, layout, an original visual symptom, or a failure record. A value or text claim needs no screenshot.

1. **Destination:** when the request names a plan, save under that plan's `evidence/<milestone>-<scenario-slug>-<YYYYMMDDTHHMMZ>/screenshots/<step>-<page-or-flow>-<observed-state>-<width>x<height>.png`; take the stamp from `date -u '+%Y%m%dT%H%MZ'` and add a collision suffix rather than replace a file. For approved scenarios outside a named plan, save under `evidence/r<N>/screenshots/` beside the results file, with the same file name. `<N>` is that file's round, `1` for `SCENARIOS_TESTED.md`. For anything else, use the session destination in `.goat-flow/skill-docs/playbooks/page-capture.md`. Put a GIF in `recordings/` beside that `screenshots/` folder. Create a folder only when it will hold a file, except the round folder claimed before testing. Never infer or change `.active`.
2. **Frame the full viewport:** capture the full viewport (`full_page=False`) at the size the check used, even `1024x768` or a mobile size. With no tested size, use a desktop viewport of at least `1280x800`, e.g. `1440x900`. Capture headless with a usable browser, or follow `page-capture.md`, writing to a temporary path first. Scroll the failing area into view so navigation, page headings or tabs, the active account, and surrounding sections orient a reader at a glance. Do not crop tightly to a lone modal, error banner, search box, or small element, and avoid tall full-document captures that shrink the defect unless proving whole-page layout; use the saved image's actual pixel dimensions for `<width>x<height>`.
3. **Mark the evidence.**
   - **Approved scenario rows:** number the evidence on each failure and each requested pass, as `.goat-flow/skill-docs/playbooks/page-capture.md` → Numbered Callouts for goat-qa says. Do this even when the defect looks obvious. If that image cannot be made, keep the reviewed screenshot, put the notes in the report, and say why the callouts are missing. The bullets below cover every other screenshot.
   - For any other requested screenshot of a passing row or check, draw a high-contrast box around the visible proof and add a short label beside it.
   - **Call out the problem:** on a failure screenshot where the defect is not unmistakable at a glance on the full viewport (such as a missing or unexpected button, wrong badge, text mismatch across two areas, empty search result, or contrasting rows), draw crisp, bold, high-contrast, non-overlapping highlight boxes and short legible labels on the captured image (for example, a red box and short label for the defect, and a green box and label for an adjacent working comparison when helpful).
   - Place labels beside the target without covering UI controls or text. Annotate the saved PNG after capture (or remove any temporary page overlay immediately after capture so the app stays unchanged).
4. **Keep test data readable:** follow `references/manual-testing.md` → Sensitive Data. Do not mask or block out non-secret synthetic or seeded test data, fixture accounts, UI labels, or non-secret route paths and error text. Mask real user or production data, and any credentials, passwords, tokens, session IDs, auth headers, or one-time codes (or do not capture pages showing real user or production data or secrets).
5. **Review** each final image before saving it: confirm the claimed state is clear, a reader unfamiliar with the run can tell which page and result are shown, callouts do not cover key text, and no real personal data or secrets appear. Recapture if cropped too tightly, unreadable, or over-masked; keep only a reviewed capture at its final path.
6. **Record** a `meta.json` in the run folder with target, full sanitized page URL (scheme, host, and path, redacting sensitive path or query values and removing credentials, tokens, or session IDs), capture time, viewport, browser and headless mode, step, and expected versus observed. Include kept GIFs. Link each kept file from the chat reply with its page URL and what it shows. A results file made for pasting names the attachment instead, with its sanitized page URL and `Shows:` caption, and no local path. If a capture fails, keep the observation, and say which evidence is missing and why.
7. **Preserve** earlier evidence: never overwrite or delete an existing capture.
