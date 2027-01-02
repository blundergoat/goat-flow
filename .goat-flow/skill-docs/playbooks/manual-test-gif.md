---
goat-flow-reference-version: "1.22.0"
---
# Record a manual browser test as a GIF

Use this when the user requests a recording of an authorized browser journey. Keep one action and its visible outcome in each clip. For routine QA, follow the skill's existing browser and screenshot rules.

## Availability Check

Recording needs Python with Playwright 1.61 or later, plus FFmpeg. `browser-use-python` is a wrapper some machines have. Find it with the check in [browser-use.md](./browser-use.md), which also looks outside PATH. If it is missing, use any Python that can run `from playwright.sync_api import sync_playwright`. Put the path you use in place of `browser-use-python` in every command below.

Make a private temporary folder and write `journey.py` in it, as [Prepare the journey](#prepare-the-journey) shows. Read it through before you run it. Export `JOURNEY_DIR` as that folder's absolute path. The probe and the fallback run there, and the recorder reads `journey.py` from it. All three ignore inherited Python paths.

Use Playwright's managed Chromium by default. Leave `GIF_BROWSER_CHANNEL` unset for that browser, or export it as `chrome` to use the installed Google Chrome with an empty profile. Keep the same selection for the probe, capture and fallback.

When the check depends on a window size, or the user names one, export `TESTED_SIZE` as that size, such as `1024x768`. The probe, capture and fallback all open the page at it, so a layout failure shows where the tester found it. It sets the window size only, not touch or a phone browser. Leave it unset for a check at no particular size.

Probe the viewport frame stream and system FFmpeg before visiting the target:

```bash
(
  set -eu
  cd -- "${JOURNEY_DIR:?}"
  command -v browser-use-python
  command -v ffmpeg
  command -v ffprobe
  filters=$(ffmpeg -hide_banner -filters 2>/dev/null)
  grep -qw palettegen <<<"$filters"
  grep -qw paletteuse <<<"$filters"
  browser-use-python -E - <<'PY'
import os
from playwright.sync_api import sync_playwright
def size(text):
    width, height = map(int, text.split("x"))
    return {"width": width, "height": height}
tested = os.environ.get("TESTED_SIZE")
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("GIF_BROWSER_CHANNEL") or None)
    page = browser.new_page(viewport=size(tested or "1280x800"))
    frames = []
    page.screencast.start(
        on_frame=lambda frame: frames.append(bool(frame["data"])),
        quality=90, size=size(tested or "960x600"))
    try:
        page.set_content("<p>Recording probe</p>")
        page.wait_for_timeout(500)
    finally:
        page.screencast.stop()
        browser.close()
    assert any(frames), "No viewport frame received"
PY
)
```

The probe records with the same options as the recorder. If it reports an unexpected `size` argument, Playwright is older than 1.61.

Ask before installing tools, connecting to a user's browser or changing the approved context. If Playwright reports a missing managed Chromium executable, offer `browser-use-python -m playwright install --only-shell chromium`. After an approved install, rerun the probe once. If recording is still unavailable, use **Missing recording** below.

## Prepare the journey

Use a login-free test page with safe visible data. Follow the project's account and target checks before recording. If sign-in or private content would appear, unset `REVIEW_PNG` and use **Missing recording**, so no image is taken. Capture the page viewport only.

Export `APPROVED_URL` as the verified starting page. The reviewed `exercise(page)` function performs the approved steps **once**, reads the visible outcome, and returns the QA status and observation, including a failed expectation. Put the status first: `verified`, `failed`, `blocked` or `untested`. Keep credentials out of those values. Illustrative example:

```python
def exercise(page):
    page.get_by_role("button", name="Save").click()
    shown = page.get_by_role("status").inner_text()
    return ("verified" if shown == "Saved" else "failed", shown)
```

Export `REVIEW_GIF` as a fresh absolute filename in a task-owned private temporary directory. When a failed check needs a screenshot, or the user asked for one, also export `REVIEW_PNG` as a fresh absolute filename there. The outcome is unknown until the journey runs, so export it for any check whose failure would need one. A `verified`, `blocked` or `untested` result saves no still. When the user asked for a still of the check, also export `STILL_ON_PASS=1`, which saves one for every outcome.

## Capture and convert

With `TESTED_SIZE`, the page and the clip both use that size. Without it, the recorder opens the page at 1280 × 800, so it shows the normal desktop layout, and saves the clip at 960 × 600 so it stays small. It records eight frames per second and holds the outcome for over a second after `exercise` returns. Aim for a clip of around four seconds with legible controls. Shorten a large clip by trimming waits in the journey.

Run the installed recorder from the project root, in the same shell call that exports `JOURNEY_DIR`, `APPROVED_URL` and `REVIEW_GIF`. It loads `exercise` from `journey.py` in `JOURNEY_DIR` and nothing else from that directory, so keep the journey in that one file. It prints the journey's result, then the GIF's frame count, duration and size, and saves the clip to `REVIEW_GIF`. With `REVIEW_PNG` set, it saves the still from the same page before closing it. Never run the journey again for a still or a clip:

```bash
browser-use-python -E .goat-flow/skill-docs/playbooks/manual-test-gif-capture.py
```

If it prints `The journey was not run`, correct the cause it names and rerun, or use **Missing recording**. If `exercise` raises, it prints the error, saves the clip up to that point and exits 1. Review that clip before deciding the status. If it reports a missing still, keep the result and the clip, and give the reason in the report.

## Review and report

Open the candidate and review the entire animation. Confirm multiple decoded frames, the actual input or click, the legible outcome and the absence of sensitive content throughout. Discard a rejected candidate. Clean up the private review directory on success, failure or interruption. The recorder's context and raw frames are scoped to the capture command.

For a named plan, keep a reviewed clip under `evidence/<milestone>-<scenario-slug>-<YYYYMMDDTHHMMZ>/recordings/` inside that plan. Use the UTC capture time. When goat-qa is testing approved scenarios, use the folder its Screenshot Evidence rules name. Otherwise use `.goat-flow/logs/sessions/<date>-<label>/recordings/`. Choose a descriptive filename and create the destination exclusively. If it exists, use a fresh suffix. Link the GIF relative to the manual test report. In a report made for pasting into an issue, name the GIF as an attachment instead of linking a local path. Record target revision, journey, expected and observed outcome, QA status, headless browser and viewport, and UTC capture time in the report or linked run metadata.

## Missing recording

If the recorder or converter is unavailable **before the journey**, run the approved check once with recording off. Use the same browser selection, `TESTED_SIZE`, `REVIEW_PNG`, `STILL_ON_PASS` and reviewed journey.

```bash
(
  cd -- "${JOURNEY_DIR:?}" || exit 1
  browser-use-python -E - <<'PY'
import os
import sys
from playwright.sync_api import sync_playwright
from journey import exercise

# Windows Python fails to print some characters to a pipe unless it writes UTF-8.
sys.stdout.reconfigure(encoding="utf-8")
width, height = map(int, (os.environ.get("TESTED_SIZE") or "1280x800").split("x"))
still = os.environ.get("REVIEW_PNG")
# Check before the journey, because it runs only once.
if still and (not os.path.isabs(still) or os.path.lexists(still)
              or not os.path.isdir(os.path.dirname(still))):
    raise SystemExit("REVIEW_PNG must be a new absolute path in an existing directory. The journey was not run.")
result = None
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("GIF_BROWSER_CHANNEL") or None)
    try:
        page = browser.new_page(viewport={"width": width, "height": height})
        page.goto(os.environ["APPROVED_URL"])
        try:
            result = exercise(page)
            print(result, flush=True)
        finally:
            status = result[0] if isinstance(result, (tuple, list)) and result else ""
            wanted = (os.environ.get("STILL_ON_PASS") == "1"
                      or status not in ("verified", "blocked", "untested"))
            if still and wanted and page.is_closed():
                print("The journey closed its page, so there is no still.", file=sys.stderr, flush=True)
            elif still and wanted:
                image = page.screenshot()
                # "xb" never replaces a file created during the journey.
                with open(still, "xb") as output:
                    output.write(image)
    finally:
        browser.close()
PY
)
```

If the browser itself cannot run, ask the user for a screenshot and the visible result, as [browser-use.md](./browser-use.md) describes. If conversion, review or saving fails **after the action**, keep the observation already made. Name the missing GIF and the reason in the report. Keep the journey's actual status and any permitted [screenshot evidence](./page-capture.md). A journey without an observation stays blocked or untested.
