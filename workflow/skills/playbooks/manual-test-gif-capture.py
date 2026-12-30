"""Record one reviewed browser journey as a GIF for a manual test report.

An agent runs this when a tester asks for a recording of a browser check;
manual-test-gif.md, beside this file, owns the procedure around it.

    browser-use-python -E <path to this file>

Any Python with Playwright 1.61 or later works in place of
browser-use-python.

Environment:
    JOURNEY_DIR          absolute path of the private directory holding the
                         reviewed journey.py
    APPROVED_URL         verified starting page
    REVIEW_GIF           fresh absolute path for the candidate GIF, in an
                         existing directory; an existing file is refused
    REVIEW_PNG           optional; fresh absolute path for a still of the
                         outcome, taken from the same page before it closes.
                         A journey that returns "verified", "blocked" or
                         "untested" first gets none
    STILL_ON_PASS        optional; set to 1 when the user asked for a still,
                         so every outcome gets one
    TESTED_SIZE          optional; the window size the check uses, such as
                         1024x768. Page and clip both take it, because some
                         layout failures appear at one size only
    GIF_BROWSER_CHANNEL  optional; unset uses Playwright's managed Chromium,
                         "chrome" an approved system Chrome
    PATH                 must include ffmpeg and ffprobe

What the tester gets back, after exercise(page) in journey.py runs once:
- A problem found before the journey: "The journey was not run", exit 1.
- A journey that raises, even after closing its tab: its error and the clip
  up to that point, exit 1.
- A journey that changes nothing on screen: its result but no GIF, exit 1.
- A still that could not be saved: the reason, the result and the GIF, exit 1.
- Otherwise: the result, then the GIF's frame count, duration and size.
"""

import importlib.util
import os
import re
import shutil
import subprocess
import sys
import traceback
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic

from playwright.sync_api import sync_playwright

NOT_RUN = "The journey was not run."

# With no TESTED_SIZE, the page opens at desktop width, so a menu or sidebar
# that small screens hide stays visible. The clip is saved smaller to keep the
# file light.
PAGE_SIZE = {"width": 1280, "height": 800}
CLIP_SIZE = {"width": 960, "height": 600}


def read_sizes():
    """Read the page and clip sizes this run must use.

    Returns:
        The page size, then the clip size; the defaults without TESTED_SIZE.

    Raises:
        SystemExit: TESTED_SIZE is not a width and height in pixels.
    """
    tested = os.environ.get("TESTED_SIZE")
    if not tested:
        return PAGE_SIZE, CLIP_SIZE
    match = re.fullmatch(r"([1-9][0-9]{1,3})x([1-9][0-9]{1,3})", tested)
    # A mistyped size stops the run. The default could hide the failure.
    if match is None:
        rule = "must be a width and height such as 1024x768"
        raise SystemExit(f"TESTED_SIZE {rule}. {NOT_RUN}")
    width, height = map(int, match.groups())
    # Playwright rounds an odd clip size down and shrinks the page to fit.
    # The next even size keeps every pixel: 375x667 stays 375x667.
    clip = {"width": width + width % 2, "height": height + height % 2}
    return {"width": width, "height": height}, clip


def new_file_path(name):
    """Return the path in one variable after checking nothing is there yet.

    Args:
        name: the environment variable that holds the path.

    Raises:
        SystemExit: the path is taken, relative or in a missing directory.
    """
    path = Path(os.environ[name])
    new_file = path.is_absolute() and not os.path.lexists(path)
    # A relative path would save into the folder the agent ran from, usually
    # the project root; an existing file is earlier evidence to keep.
    if not new_file or not path.parent.is_dir():
        rule = "must be a new absolute path in an existing directory"
        raise SystemExit(f"{name} {rule}. {NOT_RUN}")
    return path


def check_before_journey():
    """Stop before the journey when its clip could not be recorded or saved.

    The journey runs once, so a problem found after it would leave the
    action done and no recording of it.

    Returns:
        The GIF path, the still path, and the ffmpeg and ffprobe paths. Only
        the still path can be None, when no still was asked for.

    Raises:
        SystemExit: a variable is unset, ffmpeg or ffprobe is missing, or
            a path is taken, relative, in a missing directory or used twice.
    """
    names = ("JOURNEY_DIR", "APPROVED_URL", "REVIEW_GIF")
    unset = [name for name in names if not os.environ.get(name)]
    # Example: the agent exported these in an earlier shell call, and a new
    # call starts without them. An exported empty value counts as unset.
    if unset:
        raise SystemExit(f"{', '.join(unset)} not set. {NOT_RUN}")
    tools = {tool: shutil.which(tool) for tool in ("ffmpeg", "ffprobe")}
    missing = [tool for tool, path in tools.items() if path is None]
    # Example: a Windows machine without ffmpeg. Stopping here keeps the
    # journey for a run that can record it.
    if missing:
        raise SystemExit(f"{' and '.join(missing)} not on PATH. {NOT_RUN}")
    review_gif = new_file_path("REVIEW_GIF")
    wants_still = os.environ.get("REVIEW_PNG")
    review_png = new_file_path("REVIEW_PNG") if wants_still else None
    # The still is saved first, so with one path for both the clip is lost.
    if review_png and review_png.resolve() == review_gif.resolve():
        problem = "REVIEW_GIF and REVIEW_PNG are the same path"
        raise SystemExit(f"{problem}. {NOT_RUN}")
    return review_gif, review_png, tools["ffmpeg"], tools["ffprobe"]


def load_exercise():
    """Load exercise(page) from the reviewed journey.py by path.

    Python searches this script's folder for imports, not the journey
    directory. Loading the one file by path means nothing else in that
    directory is imported.

    Returns:
        The journey's exercise function.

    Raises:
        FileNotFoundError: JOURNEY_DIR holds no journey.py.
        AttributeError: journey.py defines no exercise. Either stops the
            run before the browser starts.
    """
    path = Path(os.environ["JOURNEY_DIR"]) / "journey.py"
    spec = importlib.util.spec_from_file_location("journey", path)
    journey = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(journey)
    return journey.exercise


def stop_screencast(page):
    """Stop the screencast, unless the journey's tab has already closed.

    A journey can close its tab, on purpose or on its way to a failure. The
    frames saved before the close still make the clip.

    Args:
        page: the journey's Playwright page.

    Raises:
        Exception: stopping failed while the tab was still open.
    """
    if page.is_closed():
        return
    try:
        page.screencast.stop()
    except Exception:
        # Example: the tab closed while the stop was in flight. Any other
        # failure still stops the run.
        if not page.is_closed():
            raise


def save_new_file(path, content):
    """Save evidence without replacing a file or leaving half of one.

    Args:
        path: where to save it.
        content: the image's bytes.

    Raises:
        OSError: a file appeared there since the first check, or this one
            could not be filled.
    """
    # "xb" never replaces a file, even one created since the first check.
    output = path.open("xb")
    try:
        with output:
            output.write(content)
    except OSError:
        # Example: the disk is full. Windows deletes only a closed file.
        path.unlink()
        raise


def wants_still_of(result):
    """Decide whether this outcome needs its still.

    Args:
        result: what the journey returned; its QA status comes first.

    Returns:
        False for a check that passed or could not run, unless the user
        asked for a still. A failure, an error or an unknown status keeps
        one, because the journey cannot be repeated for it.
    """
    if os.environ.get("STILL_ON_PASS") == "1":
        return True
    status = result[0] if isinstance(result, (tuple, list)) and result else ""
    return status not in ("verified", "blocked", "untested")


def save_still(page, review_png):
    """Save the outcome from the journey's own page, so nothing is repeated.

    The still is written before the GIF is made, so it survives a failed
    conversion.

    Args:
        page: the journey's Playwright page, after the journey ran.
        review_png: where to save the still.

    Returns:
        Why the still is missing, or None once it is saved.
    """
    if page.is_closed():
        return "The journey closed its page, so there is no still."
    try:
        save_new_file(review_png, page.screenshot())
    except Exception as error:
        # Example: the tab crashed or the disk is full. The journey already
        # ran, so its result and clip still count.
        return f"The still was not saved: {error}"
    return None


# Piped to an agent, Windows Python writes in the ANSI code page and fails
# on a character such as a tick mark after the journey ran; UTF-8 does not.
sys.stdout.reconfigure(encoding="utf-8")
review_gif, review_png, ffmpeg, ffprobe = check_before_journey()
page_size, clip_size = read_sizes()
exercise = load_exercise()
journey_raised = False
result = None
still_problem = None

with TemporaryDirectory() as temporary:
    work_dir = Path(temporary)
    frames = []

    def save_frame(frame):
        """Save a frame and when it arrived, so the GIF keeps its timing.

        Args:
            frame: one screencast frame from Playwright; "data" holds the
                image bytes.

        Returns:
            None; the frame's file name and arrival time join frames.
        """
        name = f"frame-{len(frames):04}.jpg"
        (work_dir / name).write_bytes(frame["data"])
        frames.append((name, monotonic()))

    with sync_playwright() as playwright:
        channel = os.environ.get("GIF_BROWSER_CHANNEL") or None
        browser = playwright.chromium.launch(channel=channel)
        context = browser.new_context(viewport=page_size)
        try:
            page = context.new_page()
            page.goto(os.environ["APPROVED_URL"])
            # Without a size, Playwright shrinks frames to fit 800 x 800.
            page.screencast.start(
                on_frame=save_frame, quality=90, size=clip_size
            )
            try:
                # Open on the starting page, so the clip shows where it began.
                page.wait_for_timeout(650)
                try:
                    result = exercise(page)
                    print(result, flush=True)
                except Exception:
                    # Example: the journey waits for a button that never
                    # appears. Keep recording: that clip shows the failure.
                    traceback.print_exc()
                    journey_raised = True
                if review_png is not None and wants_still_of(result):
                    still_problem = save_still(page, review_png)
                # Say so now: a later problem would end the run first.
                if still_problem is not None:
                    print(still_problem, file=sys.stderr, flush=True)
                # Hold the outcome on screen, so the last frames show it. A
                # journey that closed its tab has no screen left to hold.
                if not page.is_closed():
                    page.wait_for_timeout(1250)
            finally:
                end = monotonic()
                stop_screencast(page)
        finally:
            context.close()
            browser.close()

    # Chrome sends a new frame when the view changes, not at a fixed rate.
    # Example: a journey that only reads the page leaves too few for a clip.
    if len(frames) < 2:
        problem = "Too few frames to make a clip"
        raise SystemExit(f"{problem}. The journey ran; keep its result.")
    # Give each frame the time until the next one arrived, so a view that
    # stayed still keeps its real length in the GIF.
    with (work_dir / "frames.txt").open("w") as timeline:
        for index, (name, at) in enumerate(frames):
            until = frames[index + 1][1] if index + 1 < len(frames) else end
            print(f"file {name}\nduration {until - at:.6f}", file=timeline)
        # ffmpeg's concat reader ignores the last entry's duration, so the
        # last frame is named again to keep the final hold.
        print(f"file {frames[-1][0]}", file=timeline)

    built_gif = work_dir / "built.gif"
    # GIFs hold 256 colours, so take the palette from this clip's own frames.
    palette = "fps=8,split[a][b];[a]palettegen[p];[b][p]paletteuse"
    convert = [ffmpeg, "-v", "error", "-n", "-f", "concat"]
    convert += ["-i", "frames.txt", "-filter_complex_threads", "1"]
    convert += ["-filter_complex", palette, "-loop", "0", str(built_gif)]
    subprocess.run(convert, cwd=work_dir, check=True)

    # Decode the whole GIF once, so a damaged file fails here, not in review.
    decode = [ffmpeg, "-v", "error", "-xerror", "-i", str(built_gif)]
    subprocess.run([*decode, "-f", "null", "-"], check=True)

    # Print the frame count, duration and size for the agent's review.
    entries = "stream=codec_name,width,height,nb_read_frames,duration"
    probe = [ffprobe, "-v", "error", "-count_frames", "-of", "json"]
    probe += ["-show_entries", f"{entries}:format=size", str(built_gif)]
    subprocess.run(probe, check=True)

    save_new_file(review_gif, built_gif.read_bytes())

# The clip is saved; exit 1 so the run is not reported as a pass.
if journey_raised:
    raise SystemExit("The journey raised an error. The clip shows it.")
if still_problem is not None:
    raise SystemExit("The clip is saved without its still.")
