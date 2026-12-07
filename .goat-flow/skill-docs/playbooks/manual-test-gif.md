---
goat-flow-reference-version: "1.20.0"
---
# Record a manual browser test as a GIF

Use this when the user requests a recording of an authorized browser journey. Keep one action and its visible outcome in each clip. For routine QA, follow the skill's existing browser and screenshot rules.

## Availability Check

Check the browser mode and permissions in [browser-use.md](./browser-use.md). Export `JOURNEY_DIR` as the absolute path to the private directory containing the reviewed `journey.py`. Each snippet runs there and ignores inherited Python paths.

Use Playwright's managed Chromium by default. Leave `GIF_BROWSER_CHANNEL` unset for that browser, or export it as `chrome` to use an approved system Chrome. Keep the same selection for the probe, capture and fallback. Probe the viewport frame stream and system FFmpeg before visiting the target:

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
with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("GIF_BROWSER_CHANNEL") or None)
    page = browser.new_page()
    frames = []
    page.screencast.start(on_frame=lambda frame: frames.append(bool(frame["data"])))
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

Ask before installing tools, connecting to a user's browser or changing the approved context. If Playwright reports a missing managed Chromium executable, offer `browser-use-python -m playwright install --only-shell chromium`. After an approved install, rerun the probe once. If recording is still unavailable, use **Missing recording** below.

## Prepare the journey

Use a login-free test page with safe visible data. Follow the project's account and target checks before recording. If sign-in or private content would appear, use **Missing recording**. Capture the page viewport only.

Export `APPROVED_URL` as the verified starting page. The reviewed `exercise(page)` function performs the approved steps **once**, reads the visible outcome, and returns the QA status and observation, including a failed expectation. Keep credentials out of those values. Export `REVIEW_GIF` as a fresh absolute filename in a task-owned private temporary directory.

## Capture and convert

Start around four seconds at 640 × 360 and eight frames per second. Keep the controls legible and hold the outcome for at least a second. Compare the size for a similar page with the 29 KB checkout trial. Shorten a large clip before reducing text size.

Write this recorder unchanged to `capture.py` in `JOURNEY_DIR` with a file-writing tool, not a shell heredoc. Inline, its lines exceed the policy hooks' 50-segment inspection limit and the command is refused before it runs.

```python
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic
from playwright.sync_api import sync_playwright
from journey import exercise

with TemporaryDirectory() as temporary:
    work = Path(temporary)
    frames = []

    def receive(frame):
        name = f"frame-{len(frames):04}.jpg"
        (work / name).write_bytes(frame["data"])
        frames.append((name, monotonic()))

    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel=os.environ.get("GIF_BROWSER_CHANNEL") or None)
        context = browser.new_context(viewport={"width": 640, "height": 360})
        try:
            page = context.new_page()
            page.goto(os.environ["APPROVED_URL"])
            page.screencast.start(on_frame=receive, quality=90)
            try:
                page.wait_for_timeout(650)
                print(exercise(page), flush=True)
                page.wait_for_timeout(1250)
            finally:
                end = monotonic()
                page.screencast.stop()
        finally:
            context.close()
            browser.close()

    if len(frames) < 2:
        raise RuntimeError("Too few frames to show the journey")
    # Chrome can skip unchanged frames. Preserve the time that each view stayed visible.
    with (work / "frames.txt").open("w") as timeline:
        for index, (name, at) in enumerate(frames):
            until = frames[index + 1][1] if index + 1 < len(frames) else end
            print(f"file {name}\nduration {until - at:.6f}", file=timeline)
        print(f"file {frames[-1][0]}", file=timeline)

    gif = work / "candidate.gif"
    subprocess.run([
        "ffmpeg", "-v", "error", "-n", "-f", "concat", "-i", "frames.txt",
        "-filter_complex_threads", "1", "-filter_complex",
        "fps=8,split[a][b];[a]palettegen[p];[b][p]paletteuse",
        "-loop", "0", str(gif),
    ], cwd=work, check=True)
    subprocess.run(["ffmpeg", "-v", "error", "-xerror", "-i", str(gif),
                    "-f", "null", "-"], check=True)
    subprocess.run(["ffprobe", "-v", "error", "-count_frames", "-show_entries",
                    "stream=codec_name,width,height,nb_read_frames,duration:format=size",
                    "-of", "json", str(gif)], check=True)
    with gif.open("rb") as source, open(os.environ["REVIEW_GIF"], "xb") as candidate:
        shutil.copyfileobj(source, candidate)
```

Run it from the journey directory, where Python finds `journey.py` beside the script:

```bash
(
  cd -- "${JOURNEY_DIR:?}" || exit 1
  browser-use-python -E capture.py
)
```

## Review and report

Open the candidate and review the entire animation. Confirm multiple decoded frames, the actual input or click, the legible outcome and the absence of sensitive content throughout. Discard a rejected candidate. Clean up the private review directory on success, failure or interruption. The recorder's context and raw frames are scoped to the capture command.

For a named plan, keep a reviewed clip under `evidence/<milestone>-<scenario-slug>-<YYYYMMDDTHHMMZ>/recordings/` inside that plan. Use the UTC capture time. Otherwise use `.goat-flow/logs/sessions/<date>-<label>/recordings/`. Choose a descriptive filename and create the destination exclusively. If it exists, use a fresh suffix. Link the GIF relative to the manual test report. Record target revision, journey, expected and observed outcome, QA status, headless browser and viewport, and UTC capture time in the report or linked run metadata.

## Missing recording

If the recorder or converter is unavailable **before the journey**, run the approved check once with recording off. Use the same browser selection and reviewed journey.

```bash
(
  cd -- "${JOURNEY_DIR:?}" || exit 1
  browser-use-python -E - <<'PY'
import os
from playwright.sync_api import sync_playwright
from journey import exercise

with sync_playwright() as pw:
    browser = pw.chromium.launch(channel=os.environ.get("GIF_BROWSER_CHANNEL") or None)
    try:
        page = browser.new_page(viewport={"width": 640, "height": 360})
        page.goto(os.environ["APPROVED_URL"])
        print(exercise(page), flush=True)
    finally:
        browser.close()
PY
)
```

If the browser itself cannot run, use the approved manual fallback in [browser-use.md](./browser-use.md). If conversion, review or saving fails **after the action**, keep the observation already made. Name the missing GIF and the reason in the report. Keep the journey's actual status and any permitted [screenshot evidence](./page-capture.md). A journey without an observation stays blocked or untested.
