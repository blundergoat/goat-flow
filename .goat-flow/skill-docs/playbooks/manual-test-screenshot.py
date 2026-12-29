"""Number the evidence on a manual test screenshot and explain it below.

goat-qa runs this on a reviewed screenshot of one approved scenario;
page-capture.md, beside this file, owns the procedure around it.

    browser-use-python -E <path to this file>
        --input <still.png> --spec <spec.json> --output <new.png>

Any Python with Playwright works in place of browser-use-python. The script
draws on a blank offline page and visits nothing. GIF_BROWSER_CHANNEL picks
the browser, as it does for the GIF recorder.

The spec describes the row in plain text. Illustrative example:

    {
      "scenario": "S3",
      "round": 1,
      "title": "The Completed filter shows unfinished work",
      "outcome": "fail",
      "viewport": "1440x900",
      "expected": "Only the three completed milestones appear.",
      "observed": "M04 appears as a fourth row.",
      "regions": [
        {"role": "defect", "note": "M04 is still in progress.",
         "box": {"x": 734, "y": 756, "width": 125, "height": 32}},
        {"role": "context", "note": "The filter is set to Completed.",
         "box": {"x": 1161, "y": 357, "width": 211, "height": 39}}
      ]
    }

- outcome: "fail" or "pass", as the row was observed. A blocked, partial or
  unrun row has no such image, because it would look like a verdict.
- viewport: the browser window in CSS pixels. The still can hold more pixels
  on a high-density screen, and must show that one window.
- regions: one to five, numbered in this order. A fail starts with "defect"
  and may add "context" and "comparison", something in the same view that
  works. A pass starts with "proof" and may add "context".
- box: CSS pixels from the window's top left, as Playwright's bounding_box()
  returns them after scrolling.

What the tester gets back:
- A problem with the inputs, the browser or the layout: the reason and "No
  image was written", exit 1. The reason never repeats text from the spec.
- Otherwise: the new image, and one line of JSON with its sizes and where
  each mark sits. Every pixel of the still outside those marks is unchanged.
  "covered_regions" lists each region at the window's edge whose outline
  may hide its own text or icons, so look there first.
"""

import argparse
import base64
import json
import math
import os
import re
import struct
from html import escape
from pathlib import Path

NOT_WRITTEN = "No image was written."

# The footer repeats each colour's meaning in words, so the image still reads
# in greyscale. The second colour is a tint that is legible on the footer.
ROLES = {
    "defect": ("Defect", "#D32F46", "#FF9AA8"),
    "context": ("Context", "#2464DB", "#9CBEFF"),
    "comparison": ("Comparison", "#087E56", "#7FE0B8"),
    "proof": ("Proof", "#087E56", "#7FE0B8"),
}
# Each verdict: its word, colour, icon path, first role and other roles.
VERDICTS = {
    "fail": (
        "FAIL",
        "#D32F46",
        "M3 3 13 13M13 3 3 13",
        "defect",
        ("defect", "context", "comparison"),
    ),
    "pass": (
        "PASS",
        "#087E56",
        "M2 8.5 6.5 13 14 4",
        "proof",
        ("proof", "context"),
    ),
}
FONTS = (
    '-apple-system, "Segoe UI", Roboto, "Noto Sans",'
    ' "Liberation Sans", system-ui, sans-serif'
)

# Sizes use rem, which the page sets to 16 CSS pixels of the still, so the
# text matches the screenshot above it on any screen density.
STYLE = """
* { box-sizing: border-box; margin: 0; padding: 0;
  overflow-wrap: anywhere; }
html, footer { background: #141C2A; color: #F5F7FA; }
footer { padding: 1.15rem 1.25rem 1.4rem; line-height: 1.4; }
header { display: flex; flex-wrap: wrap; align-items: center;
  gap: .5rem 1rem; padding-bottom: 1.1rem;
  border-bottom: .0625rem solid #465064; }
.verdict { display: flex; align-items: center; gap: .5rem; color: #FFF;
  font-weight: 700; border-radius: .375rem; padding: .35rem .8rem; }
.verdict svg { width: .9rem; height: .9rem; fill: none; stroke: #FFF;
  stroke-width: 2.4; }
.id { font-size: 1.35rem; font-weight: 700; color: #C3CBD9; }
h1 { flex: 1 1 0; min-width: min(18rem, 100%); font-size: 1.4rem;
  line-height: 1.3; }
.run { font-size: .9rem; color: #C3CBD9; }
main { display: grid; gap: 1.25rem; padding-top: 1.2rem; }
ol { list-style: none; display: grid; gap: .7rem; align-content: start; }
li { display: grid; grid-template-columns: 1.6rem 1fr; gap: 0 .8rem; }
b { grid-row: span 2; width: 1.6rem; height: 1.6rem; border-radius: 50%;
  color: #FFF; display: grid; place-items: center; font-size: .95rem; }
.role { font-weight: 600; white-space: nowrap; }
dt { font-size: .8rem; font-weight: 700; letter-spacing: .08em;
  color: #C3CBD9; }
dd { font-size: 1.05rem; }
dd + dt { margin-top: .7rem; }
footer.wide { padding-inline: 2.25rem; }
.wide main { grid-template-columns: 1fr 1fr; gap: 0; }
.wide ol { padding-right: 2.25rem; column-gap: .8rem;
  grid-template-columns: 1.6rem max-content 1fr; }
.wide li { display: contents; }
.wide b { grid-row: auto; }
.wide dl { padding-left: 2.25rem; border-left: .0625rem solid #465064; }
"""

# Runs in the blank page: outlines and numbers the regions, then appends the
# footer. It returns the finished PNG, or why no clear layout exists.
COMPOSE = """
async ({ still, footer, regions, scale, fonts }) => {
  const decode = async (data) => {
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    return createImageBitmap(new Blob([bytes], { type: "image/png" }), {
      colorSpaceConversion: "none", premultiplyAlpha: "none" });
  };
  let page;
  try {
    page = await decode(still);
  } catch {
    return { problem: "The still is damaged" };
  }
  const notes = await decode(footer);
  const { width, height } = page;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height + notes.height;
  // Frequent reads keep the canvas off the graphics card, whose rounding
  // could change a pixel of the still.
  const draw = canvas.getContext("2d", { willReadFrequently: true });
  draw.imageSmoothingEnabled = false;
  draw.drawImage(page, 0, 0);
  draw.drawImage(notes, 0, height);
  const pixels = draw.getImageData(0, 0, width, height).data;

  // Text and icons change colour sharply between neighbouring pixels. A
  // faint divider or a soft background does not, and may be drawn over.
  const sharp = (x, y) => {
    const at = (y * width + x) * 4;
    const right = x + 1 < width ? at + 4 : at;
    const below = y + 1 < height ? at + width * 4 : at;
    for (let c = 0; c < 3; c += 1) {
      if (Math.abs(pixels[at + c] - pixels[right + c]) > 40) return true;
      if (Math.abs(pixels[at + c] - pixels[below + c]) > 40) return true;
    }
    return false;
  };
  const px = (css) => Math.max(1, Math.round(css * scale));
  const line = px(3);
  const edge = px(1.5);
  const band = line + 2 * edge;
  const grow = ([l, t, r, b], by) => [l - by, t - by, r + by, b + by];

  const holds = (a, b) =>
    a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3];
  const meets = (a, b) =>
    a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

  // Outline each region outside its box. Of three distances, take the one
  // that covers the least neighbouring text without cutting into a region
  // beside it. A region inside another one is meant to sit within it.
  const ring = (box) => {
    const beside = regions.filter(({ box: other }) =>
      !holds(box, other) && !holds(other, box));
    let best;
    for (const css of [4, 2, 0]) {
      const gap = Math.round(css * scale);
      const inner = grow(box, gap);
      // At the edge of the screen the outline moves in to stay visible.
      inner[0] = Math.max(inner[0], band);
      inner[1] = Math.max(inner[1], band);
      inner[2] = Math.min(inner[2], width - band);
      inner[3] = Math.min(inner[3], height - band);
      const outer = grow(inner, band);
      if (beside.some(({ box: other }) => meets(outer, other))) continue;
      let covered = 0;
      let hidesOwn = false;
      for (let y = outer[1]; y < outer[3]; y += 1) {
        for (let x = outer[0]; x < outer[2]; x += 1) {
          const inside = x >= inner[0] && x < inner[2]
            && y >= inner[1] && y < inner[3];
          if (inside) x = inner[2] - 1;
          else if (sharp(x, y)) {
            covered += 1;
            // Only an outline moved in from the window's edge reaches the
            // region's own pixels. Its outermost ones are just its border.
            const pixel = [x, y, x + 1, y + 1];
            if (holds(grow(box, -1), pixel)) hidesOwn = true;
          }
        }
      }
      if (!best || covered < best.covered) {
        best = { inner, outer, covered, hidesOwn };
      }
    }
    return best;
  };
  const marks = regions.map(({ box }) => ring(box));
  const crowded = marks.findIndex((mark) => !mark) + 1;
  if (crowded > 0) {
    const problem = `Region ${crowded} is too close to another region`;
    return { problem: `${problem}. Use one region for both` };
  }
  for (const [index, { inner }] of marks.entries()) {
    const [l, t, r, b] = regions[index].box;
    if (inner[2] - inner[0] < (r - l) / 2
      || inner[3] - inner[1] < (b - t) / 2) {
      return { problem: `Region ${index + 1} is too small to outline` };
    }
  }

  // A number goes at a corner, then along an edge, then inside a large box.
  // It must sit on clear space, off every other mark and region.
  const reach = 17 * scale;
  const spots = ([l, t, r, b]) => {
    const out = reach * Math.SQRT1_2;
    // sharp() also reads the pixel to the right and the one below. Without
    // this extra pixel, a number above or left of a region meets its edge.
    const off = reach + 1;
    const list = [[l - out, t - out], [r + out, t - out],
      [l - out, b + out], [r + out, b + out]];
    for (const part of [0.5, 0.25, 0.75]) {
      const x = l + (r - l) * part;
      const y = t + (b - t) * part;
      list.push([l - off, y], [r + off, y], [x, t - off], [x, b + off]);
    }
    if (r - l >= 7 * reach && b - t >= 4 * reach) {
      const within = reach * 1.5;
      list.push([r - within, t + within], [l + within, t + within],
        [r - within, b - within], [l + within, b - within]);
    }
    return list;
  };
  const clear = ([cx, cy], index) => {
    const around = [Math.floor(cx - reach), Math.floor(cy - reach),
      Math.ceil(cx + reach), Math.ceil(cy + reach)];
    if (!holds([0, 0, width, height], around)) return false;
    for (const [other, mark] of marks.entries()) {
      if (other === index) continue;
      if (mark.badge && meets(around, mark.badge)) return false;
      const nested = holds(mark.inner, marks[index].outer);
      if (nested ? !holds(mark.inner, around) : meets(around, mark.outer)) {
        return false;
      }
    }
    for (let y = around[1]; y < around[3]; y += 1) {
      for (let x = around[0]; x < around[2]; x += 1) {
        const near = Math.hypot(x + 0.5 - cx, y + 0.5 - cy) <= reach;
        if (near && sharp(x, y)) return false;
      }
    }
    return around;
  };
  for (const [index, mark] of marks.entries()) {
    for (const spot of spots(regions[index].box)) {
      const badge = clear(spot, index);
      if (badge) {
        Object.assign(mark, { spot, badge });
        break;
      }
    }
    if (!mark.badge) {
      const problem = `Number ${index + 1} has no clear space beside it`;
      return { problem: `${problem}. Use fewer or other regions` };
    }
  }

  const fillRing = (colour, inner, by, radius) => {
    const [l, t, r, b] = grow(inner, by);
    draw.fillStyle = colour;
    draw.beginPath();
    draw.roundRect(l, t, r - l, b - t, radius + by);
    draw.roundRect(inner[0], inner[1], inner[2] - inner[0],
      inner[3] - inner[1], radius);
    draw.fill("evenodd");
  };
  // Close neighbours share the space between them. Region 1 is drawn last, so
  // the defect or proof keeps its whole outline.
  for (const [index, { inner }] of [...marks.entries()].reverse()) {
    fillRing("#FFFFFF", inner, band, 0);
    fillRing(regions[index].colour, grow(inner, edge), line, edge);
  }
  draw.textAlign = "left";
  draw.font = `700 ${15 * scale}px ${fonts}`;
  for (const [index, { spot }] of marks.entries()) {
    const [x, y] = spot;
    for (const [colour, radius] of [
      ["#FFFFFF", 16], [regions[index].colour, 14]]) {
      draw.fillStyle = colour;
      draw.beginPath();
      draw.arc(x, y, radius * scale, 0, 2 * Math.PI);
      draw.fill();
    }
    const text = String(index + 1);
    const size = draw.measureText(text);
    draw.fillStyle = "#FFFFFF";
    draw.fillText(text,
      x - (size.actualBoundingBoxRight - size.actualBoundingBoxLeft) / 2,
      y + (size.actualBoundingBoxAscent
        - size.actualBoundingBoxDescent) / 2);
  }
  return {
    png: canvas.toDataURL("image/png").split(",")[1],
    size: [width, height],
    marks: marks.map(({ inner, outer, badge }) => ({ inner, outer, badge })),
    covered: marks.flatMap(({ hidesOwn }, index) =>
      hidesOwn ? [index + 1] : []),
  };
}
"""


def stop(reason):
    """End the run before anything is saved.

    Args:
        reason: what was wrong, without any text from the spec.

    Raises:
        SystemExit: always.
    """
    raise SystemExit(f"{reason}. {NOT_WRITTEN}")


def plain_text(row, name, limit, where="The spec"):
    """Read one text field as a single line.

    Args:
        row: the JSON object that holds the field.
        name: the field to read.
        limit: the most characters a reader can take in at a glance.
        where: what the object is called in a refusal.

    Returns:
        The text with each run of spaces and line breaks as one space.

    Raises:
        SystemExit: the field is missing, empty, too long or not text.
    """
    value = row.get(name)
    text = " ".join(value.split()) if isinstance(value, str) else ""
    if not 1 <= len(text) <= limit:
        stop(f"{where} needs {name} as text of 1 to {limit} characters")
    return text


def read_box(region, number, viewport):
    """Read where one region sits in the browser window.

    Args:
        region: the region's JSON object.
        number: its number in the image.
        viewport: the window's width and height in CSS pixels.

    Returns:
        The left, top, right and bottom edges in CSS pixels.

    Raises:
        SystemExit: a side is not a number, or the box is empty or reaches
            outside the window.
    """
    box = region.get("box")
    names = ("x", "y", "width", "height")
    sides = [box.get(name) for name in names] if isinstance(box, dict) else []
    # In Python True counts as a number. JSON input can also hold NaN, or a
    # number too long for later arithmetic. No window is a million pixels.
    usable = [
        side
        for side in sides
        if type(side) in (int, float) and abs(side) < 1_000_000
    ]
    if len(usable) != 4:
        stop(f"Region {number} needs a box with x, y, width and height")
    x, y, width, height = usable
    right, bottom = x + width, y + height
    # A browser can report an edge a fraction of a pixel past the window.
    fits = x >= -0.5 and y >= -0.5
    fits = fits and right <= viewport[0] + 0.5 and bottom <= viewport[1] + 0.5
    if width <= 0 or height <= 0 or not fits:
        stop(f"Region {number} is empty or reaches outside the window")
    return x, y, right, bottom


def read_regions(spec, outcome, viewport):
    """Read the regions to number, in order.

    Args:
        spec: the whole spec.
        outcome: "fail" or "pass".
        viewport: the window's width and height in CSS pixels.

    Returns:
        One dict for each region with its role, note and box.

    Raises:
        SystemExit: there are none or more than five, or a role contradicts
            the outcome.
    """
    regions = spec.get("regions")
    if not isinstance(regions, list) or not 1 <= len(regions) <= 5:
        stop("The spec needs one to five regions")
    first, allowed = VERDICTS[outcome][3:]
    read = []
    for number, region in enumerate(regions, 1):
        if not isinstance(region, dict):
            stop(f"Region {number} is not a JSON object")
        role = region.get("role")
        # A "proof" on a failure would tell the reader the opposite result.
        if role not in allowed or (number == 1 and role != first):
            rest = ", ".join(allowed)
            rule = f"A {outcome} starts with {first} and allows {rest}"
            stop(f"Region {number} has the wrong role. {rule}")
        note = plain_text(region, "note", 160, f"Region {number}")
        box = read_box(region, number, viewport)
        read.append({"role": role, "note": note, "box": box})
    return read


def read_spec(path):
    """Read and check the row's description before a browser starts.

    Args:
        path: the JSON file.

    Returns:
        The checked description, with viewport as a width and height.

    Raises:
        SystemExit: the file or one of its fields is unusable.
    """
    try:
        spec = json.loads(Path(path).read_text(encoding="utf-8"))
    except (OSError, RecursionError, ValueError):
        # Python raises RecursionError for JSON nested thousands deep.
        stop("The spec is not a readable JSON file")
    if not isinstance(spec, dict):
        stop("The spec is not a JSON object")
    scenario = spec.get("scenario")
    if not re.fullmatch(r"S[1-9][0-9]{0,2}", str(scenario)):
        stop("The spec needs the scenario ID, such as S3")
    test_round = spec.get("round")
    if type(test_round) is not int or not 1 <= test_round <= 99:
        stop("The spec needs the round as a number from 1 to 99")
    outcome = spec.get("outcome")
    # Any other status must stay in the report: this image shows a verdict.
    if outcome not in ("fail", "pass"):
        stop("Only a fail or a pass gets this image. Report another status")
    size = str(spec.get("viewport"))
    match = re.fullmatch(r"([1-9][0-9]{1,3})x([1-9][0-9]{1,3})", size)
    if match is None:
        stop("The spec needs the viewport, such as 1440x900")
    viewport = tuple(map(int, match.groups()))
    return {
        "scenario": scenario,
        "round": test_round,
        "outcome": outcome,
        "viewport": viewport,
        "title": plain_text(spec, "title", 120),
        "expected": plain_text(spec, "expected", 300),
        "observed": plain_text(spec, "observed", 300),
        "regions": read_regions(spec, outcome, viewport),
    }


def read_still(path, viewport):
    """Read the still and work out its screen density.

    Args:
        path: the reviewed PNG.
        viewport: the window's width and height in CSS pixels.

    Returns:
        The PNG's bytes, its width in pixels, and image pixels for each CSS
        pixel.

    Raises:
        SystemExit: the file is not a PNG, or does not show that one window.
    """
    try:
        still = Path(path).read_bytes()
    except OSError:
        stop("The still could not be read")
    if still[:8] != b"\x89PNG\r\n\x1a\n" or len(still) < 24:
        stop("The still is not a PNG")
    width, height = struct.unpack(">II", still[16:24])
    scale = width / viewport[0]
    # A crop, a full-page capture or a capture at another size has another
    # shape, and its boxes would land on the wrong controls. Each side may
    # be one pixel out, because browsers round a fractional density.
    slack = 1 + viewport[1] / viewport[0]
    same_shape = abs(height - viewport[1] * scale) <= slack
    if not same_shape or not 1 <= scale <= 5:
        stop("The still does not show one full window at the spec's viewport")
    return still, width, scale


def footer_page(spec, scale):
    """Build the notes that go below the still.

    Args:
        spec: the checked description.
        scale: image pixels for each CSS pixel.

    Returns:
        An HTML page that holds only the footer. Text from the spec is
        escaped, so markup in it shows as typed.
    """
    word, colour, icon = VERDICTS[spec["outcome"]][:3]
    width, height = spec["viewport"]
    rows = []
    for number, region in enumerate(spec["regions"], 1):
        name, fill, tint = ROLES[region["role"]]
        rows.append(
            f'<li><b style="background:{fill}">{number}</b>'
            f'<span class="role" style="color:{tint}">{name}</span>'
            f'<span dir="auto">{escape(region["note"])}</span></li>'
        )
    # Two columns need room for a full sentence in each.
    layout = "wide" if width >= 800 else "narrow"
    return f"""<!doctype html><meta charset="utf-8"><style>
html {{ font: 400 {16 * scale}px {FONTS}; }}{STYLE}</style>
<footer class="{layout}"><header>
<span class="verdict" style="background:{colour}">
<svg viewBox="0 0 16 16"><path d="{icon}"/></svg>{word}</span>
<span class="id">{spec["scenario"]}</span>
<h1 dir="auto">{escape(spec["title"])}</h1>
<span class="run">goat-qa · Round {spec["round"]} ·
{width} × {height} viewport</span></header>
<main><ol>{"".join(rows)}</ol><dl>
<dt>EXPECTED</dt><dd dir="auto">{escape(spec["expected"])}</dd>
<dt>OBSERVED</dt><dd dir="auto">{escape(spec["observed"])}</dd>
</dl></main></footer>"""


def draw(spec, still, width, scale):
    """Draw the marks and the footer in a blank offline browser page.

    Args:
        spec: the checked description.
        still: the PNG's bytes.
        width: the still's width in pixels.
        scale: image pixels for each CSS pixel.

    Returns:
        The finished PNG's bytes and what COMPOSE reports about it.

    Raises:
        SystemExit: Playwright or its browser is unavailable, the still is
            damaged, or the marks do not fit without covering the evidence.
    """
    # Imported here so a mistake in the spec is reported without Playwright.
    try:
        from playwright.sync_api import Error, sync_playwright
    except ImportError:
        stop("This Python has no Playwright")
    # Outer edges round outwards, so a mark never cuts into its region.
    regions = [
        {
            "colour": ROLES[region["role"]][1],
            "box": [
                math.floor(region["box"][0] * scale),
                math.floor(region["box"][1] * scale),
                math.ceil(region["box"][2] * scale),
                math.ceil(region["box"][3] * scale),
            ],
        }
        for region in spec["regions"]
    ]
    try:
        with sync_playwright() as playwright:
            channel = os.environ.get("GIF_BROWSER_CHANNEL") or None
            browser = playwright.chromium.launch(channel=channel)
            try:
                page = browser.new_page(
                    offline=True, viewport={"width": width, "height": 600}
                )
                page.set_content(footer_page(spec, scale))
                footer = page.locator("footer").screenshot()
                result = page.evaluate(
                    COMPOSE,
                    {
                        "still": base64.b64encode(still).decode(),
                        "footer": base64.b64encode(footer).decode(),
                        "regions": regions,
                        "scale": scale,
                        "fonts": FONTS,
                    },
                )
            finally:
                browser.close()
    except Error as error:
        # Example: Playwright is installed but its browser never was.
        stop(f"The browser could not draw it: {error.message.splitlines()[0]}")
    if "problem" in result:
        stop(result["problem"])
    return base64.b64decode(result["png"]), result


def save(image, path):
    """Save the finished image without replacing or half-writing a file.

    Args:
        image: the PNG's bytes.
        path: the new file.

    Raises:
        SystemExit: the file could not be created or filled.
    """
    try:
        # "xb" never replaces a file created since main checked the path.
        output = path.open("xb")
        try:
            with output:
                output.write(image)
        except OSError:
            # Example: the disk is full. Half an image is not evidence, and
            # Windows deletes only a closed file.
            path.unlink()
            raise
    except OSError:
        stop("The output could not be saved")


def main():
    """Check everything, draw the image, save it and print its details."""
    parser = argparse.ArgumentParser(allow_abbrev=False)
    for name in ("--input", "--spec", "--output"):
        parser.add_argument(name, required=True)
    options = parser.parse_args()
    output = Path(options.output)
    # An existing file is earlier evidence, and a relative path could save
    # into the project.
    new_file = output.is_absolute() and not os.path.lexists(output)
    if not new_file or not output.parent.is_dir():
        stop("--output must be a new absolute path in an existing directory")
    spec = read_spec(options.spec)
    still, width, scale = read_still(options.input, spec["viewport"])
    image, result = draw(spec, still, width, scale)
    save(image, output)
    size = struct.unpack(">II", image[16:24])
    details = {
        "viewport": spec["viewport"],
        "source": result["size"],
        "footer_height": size[1] - result["size"][1],
        "output": size,
        "marks": result["marks"],
        "covered_regions": result["covered"],
    }
    print(json.dumps(details))


if __name__ == "__main__":
    main()
