/**
 * Check the shipped script that numbers the evidence on a manual test screenshot and explains it in a footer.
 *
 * - A developer may see only this image, so a mark on the wrong control or a clipped note would misreport the test.
 * - The drawing tests decode real output. They skip without a Python that can start a Playwright browser, and a skip proves nothing.
 * - The refusal tests need only Python 3, because every input is checked before a browser starts.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { deflateSync, inflateSync } from "node:zlib";

type Colour = readonly [number, number, number];
/** Gives the colour of the pixel at a column and row. */
type Paint = (column: number, row: number) => Colour;
type Edges = readonly [number, number, number, number];
type Region = { role: string; note: string; box: unknown };
type Spec = Record<string, unknown> & { regions: Region[] };
type Outcome = { refused?: string; printed?: string };
type Details = {
  viewport: [number, number];
  source: [number, number];
  footer_height: number;
  output: [number, number];
  marks: { inner: Edges; outer: Edges; badge: Edges }[];
  covered_regions: number[];
};
type Picture = {
  width: number;
  height: number;
  at: Paint;
};

const sourceScript = "workflow/skills/playbooks/manual-test-screenshot.py";
const installedScript =
  ".goat-flow/skill-docs/playbooks/manual-test-screenshot.py";

const PAPER: Colour = [250, 250, 252];
const INK: Colour = [28, 36, 51];
const FOOTER: Colour = [20, 28, 42];
const RED: Colour = [211, 47, 70];
const BLUE: Colour = [36, 100, 219];
const GREEN: Colour = [8, 126, 86];

// Runs the script once per argument list in one process, so a table of cases costs one Python start.
const RUN_CASES = `
import contextlib
import importlib.util
import io
import json
import sys

path, without_playwright = sys.argv[1:]
# The import would otherwise leave a compiled copy beside the source, where npm would package it.
sys.dont_write_bytecode = True
if without_playwright == "yes":
    sys.modules["playwright"] = None
spec = importlib.util.spec_from_file_location("screenshot", path)
script = importlib.util.module_from_spec(spec)
spec.loader.exec_module(script)
outcomes = []
for arguments in json.load(sys.stdin):
    sys.argv = [path, *arguments]
    printed = io.StringIO()
    try:
        with contextlib.redirect_stdout(printed):
            script.main()
        outcomes.append({"printed": printed.getvalue()})
    except SystemExit as stop:
        outcomes.append({"refused": str(stop)})
print(json.dumps(outcomes))
`;

// Printing a word proves the browser started, not just that Playwright is installed.
const BROWSER_PROBE = `
from playwright.sync_api import sync_playwright
with sync_playwright() as playwright:
    playwright.chromium.launch().close()
print("ready")
`;

/**
 * Find a Python command whose probe program prints "ready".
 * Filesystem/process side effects: starts each candidate once until one works, and a browser probe leaves its own cache files.
 *
 * @param probe - Python source that prints "ready" when the command can run a test
 * @returns the command, or undefined when none works and the calling test skips
 */
function findPython(probe: string): string | undefined {
  return ["browser-use-python", "python3", "python"].find((command) => {
    const run = spawnSync(command, ["-c", probe], { encoding: "utf8" });
    return run.status === 0 && run.stdout.trim() === "ready";
  });
}

/** Compute the checksum that PNG requires; zlib's own crc32 is missing from the oldest Node 20 this package supports. */
function checksum(bytes: Buffer): number {
  let remainder = 0xffffffff;
  for (const byte of bytes) {
    remainder ^= byte;
    for (let bit = 0; bit < 8; bit += 1)
      remainder = (remainder >>> 1) ^ (remainder & 1 ? 0xedb88320 : 0);
  }
  return ~remainder >>> 0;
}

/** Wrap one PNG chunk's data with its length, name and checksum. */
function pngChunk(name: string, content: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(name, "latin1"), content]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(content.length, 0);
  body.copy(chunk, 4);
  chunk.writeUInt32BE(checksum(body), body.length + 4);
  return chunk;
}

/**
 * Make a screenshot whose every pixel the test knows.
 *
 * @param width - image width in pixels
 * @param height - image height in pixels
 * @param paint - gives the colour of each pixel
 * @returns an uncompressed-row RGB PNG
 */
function encodePng(width: number, height: number, paint: Paint): Buffer {
  const stride = 1 + width * 3;
  const rows = Buffer.alloc(height * stride);
  for (let row = 0; row < height; row += 1)
    for (let column = 0; column < width; column += 1)
      rows.set(paint(column, row), row * stride + 1 + column * 3);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(rows, { level: 1 })),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

/**
 * Decode an 8-bit PNG without the browser that drew it, so a drawing fault cannot hide itself.
 *
 * @param png - an RGB or RGBA image, the two kinds a browser canvas writes
 * @returns the image size and a reader for single pixels
 */
function decodePng(png: Buffer): Picture {
  const packedParts: Buffer[] = [];
  for (let start = 8; start < png.length; start += png.readUInt32BE(start) + 12)
    if (png.toString("latin1", start + 4, start + 8) === "IDAT")
      packedParts.push(
        png.subarray(start + 8, start + 8 + png.readUInt32BE(start)),
      );
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  assert.equal(png[24], 8, "8 bits per channel");
  assert.equal(png[28], 0, "not interlaced");
  const step = png[25] === 6 ? 4 : 3;
  const stride = width * step;
  const packed = inflateSync(Buffer.concat(packedParts));
  const pixels = Buffer.alloc(stride * height);
  /** Read a decoded byte, or 0 beyond the left or top edge, as the PNG filters define. */
  const decoded = (row: number, offset: number): number =>
    row < 0 || offset < 0 ? 0 : (pixels[row * stride + offset] ?? 0);
  for (let row = 0; row < height; row += 1) {
    const filter = packed[row * (stride + 1)] ?? 0;
    for (let offset = 0; offset < stride; offset += 1) {
      const left = decoded(row, offset - step);
      const above = decoded(row - 1, offset);
      const corner = decoded(row - 1, offset - step);
      // The Paeth filter predicts from whichever neighbour is nearest to left + above - corner.
      const guess = left + above - corner;
      const nearest = [left, above, corner].reduce((best, next) =>
        Math.abs(guess - next) < Math.abs(guess - best) ? next : best,
      );
      const average = (left + above) >> 1;
      const predicted = [0, left, above, average, nearest][filter] ?? 0;
      const stored = packed[row * (stride + 1) + 1 + offset] ?? 0;
      pixels[row * stride + offset] = stored + predicted;
    }
  }
  return {
    width,
    height,
    at: (column, row) => {
      const start = column * step;
      return [
        decoded(row, start),
        decoded(row, start + 1),
        decoded(row, start + 2),
      ];
    },
  };
}

/** Report whether a pixel sits inside a mark's left, top, right and bottom edges. */
function within(
  [left, top, right, bottom]: Edges,
  column: number,
  row: number,
): boolean {
  return column >= left && column < right && row >= top && row < bottom;
}

/** Compare two colours exactly, because one changed pixel in a screenshot counts. */
function same(actual: Colour, wanted: Colour): boolean {
  return actual.every((channel, index) => channel === wanted[index]);
}

/** Paint 2-pixel stripes, which look like text to the script: sharp changes that a mark must not cover. */
function stripes(column: number): Colour {
  return column % 4 < 2 ? INK : PAPER;
}

/** Turn x, y, width and height into the box shape that Playwright's bounding_box() returns. */
function box(left: number, top: number, width: number, height: number) {
  return { x: left, y: top, width, height };
}

const failure: Spec = {
  scenario: "S3",
  round: 1,
  title: "The Completed filter shows unfinished work",
  outcome: "fail",
  viewport: "1440x900",
  expected: "Only the three completed milestones appear.",
  observed: "M04 appears as a fourth row.",
  regions: [
    {
      role: "defect",
      note: "M04 is still in progress.",
      box: box(734, 756, 125, 32),
    },
    {
      role: "context",
      note: "The filter is set to Completed.",
      box: box(1161, 357, 211, 39),
    },
    {
      role: "comparison",
      note: "M03 is complete and belongs in this list.",
      box: box(734, 670, 124, 32),
    },
  ],
};
const longNote = `${"The total stays readable after the list expands. ".repeat(3)}Yes.`;
const phonePass: Spec = {
  ...failure,
  scenario: "S2",
  round: 2,
  outcome: "pass",
  viewport: "390x844",
  // An unbroken word is the hardest text to wrap on a narrow screen.
  expected: `${"Every line item and the total fit the window. ".repeat(4)}${"x".repeat(110)}`,
  regions: [
    { role: "proof", note: longNote, box: box(16.25, 300.5, 200.5, 48.25) },
  ],
};
// Text beside a region: the first corner a number would take must stay readable.
const LABEL: Edges = [690, 726, 726, 752];
// Text that starts at the window's left edge, where an outline has no room outside it.
const EDGE_TEXT: Edges = [0, 500, 40, 530];

// The three controls that the failure's regions point at, in the same order, and their fills.
const CONTROLS: readonly Edges[] = [
  [734, 756, 859, 788],
  [1161, 357, 1372, 396],
  [734, 670, 858, 702],
];
const CONTROL_FILLS: readonly Colour[] = [
  [253, 240, 213],
  [235, 238, 244],
  [227, 245, 236],
];

/** Paint a desktop page with a dark bar, a filled control for each region, a label beside the first one and text at the left edge. */
function desktopPage(column: number, row: number): Colour {
  if (row < 46) return INK;
  if (within(LABEL, column, row) || within(EDGE_TEXT, column, row))
    return stripes(column);
  const control = CONTROLS.findIndex((edges) => within(edges, column, row));
  return CONTROL_FILLS[control] ?? PAPER;
}

// Controls that fill one side of a phone window leave room for a number on one side only: above the bar, and left of the rail.
const PINNED: Readonly<Record<string, Edges>> = {
  "bottom-bar": [0, 788, 390, 844],
  "right-rail": [330, 0, 390, 844],
};

describe("manual-test screenshot callouts", () => {
  let folder = "";
  let python: string | undefined;
  let drawn: Record<string, Outcome> = {};

  /** Name a file in the shared temporary folder. */
  const file = (name: string): string => join(folder, name);

  /**
   * Save a spec and list the arguments for one run.
   * Filesystem side effect: writes the spec into the shared temporary folder.
   *
   * @param name - names the spec and the output
   * @param still - screenshot file name in the shared folder
   * @param spec - the row description, valid or not
   */
  function runArguments(name: string, still: string, spec: unknown): string[] {
    const text = typeof spec === "string" ? spec : JSON.stringify(spec);
    writeFileSync(file(`${name}.json`), text);
    return [
      ...["--input", file(still)],
      ...["--spec", file(`${name}.json`)],
      ...["--output", file(`${name}.png`)],
    ];
  }

  /**
   * Run the shipped script once per argument list.
   * Process side effect: starts one Python, which saves an image for each accepted case.
   *
   * @param command - Python command to use
   * @param cases - argument lists, run in order
   * @param withoutPlaywright - hide Playwright, as on a machine that never installed it
   * @returns what each run printed, or the reason it refused
   */
  async function runScript(
    command: string,
    cases: string[][],
    withoutPlaywright = false,
  ): Promise<Outcome[]> {
    const child = spawn(command, [
      ...["-c", RUN_CASES, join(process.cwd(), sourceScript)],
      withoutPlaywright ? "yes" : "no",
    ]);
    child.stdin.end(JSON.stringify(cases));
    const output = { stdout: "", stderr: "" };
    child.stdout.on("data", (text) => (output.stdout += String(text)));
    child.stderr.on("data", (text) => (output.stderr += String(text)));
    await new Promise((resolve) => child.on("close", resolve));
    assert.notEqual(output.stdout, "", output.stderr);
    return JSON.parse(output.stdout) as Outcome[];
  }

  /** Read an accepted case's printed sizes and its decoded image; a refused case fails here with its reason. */
  function result(name: string): { details: Details; image: Picture } {
    const outcome = drawn[name];
    assert.equal(outcome?.refused, undefined, name);
    return {
      details: JSON.parse(outcome?.printed ?? "") as Details,
      image: decodePng(readFileSync(file(`${name}.png`))),
    };
  }

  /**
   * Check that a finished image keeps its screenshot and that every note fits.
   * One pass over the image covers both, because above the footer only marks may differ, and below it only the margins must stay empty.
   *
   * @param name - the drawn case
   * @param page - paints the screenshot the case started from
   * @param margin - footer padding in image pixels, where cut-off text would show
   */
  function assertKeepsEvidence(
    name: string,
    page: Paint,
    margin: number,
  ): void {
    const { details, image } = result(name);
    const [width, height] = details.source;
    assert.deepEqual(
      details.output,
      [width, height + details.footer_height],
      name,
    );
    assert.deepEqual([image.width, image.height], details.output, name);
    const changed: string[] = [];
    const cut: string[] = [];
    for (let row = 0; row < image.height; row += 1)
      for (let column = 0; column < width; column += 1) {
        const colour = image.at(column, row);
        if (row < height) {
          const marked = details.marks.some(
            ({ inner, outer, badge }) =>
              within(badge, column, row) ||
              (within(outer, column, row) && !within(inner, column, row)),
          );
          if (!marked && !same(colour, page(column, row)))
            changed.push(`${column},${row}`);
        } else if (
          column < margin ||
          column >= width - margin ||
          row >= image.height - margin
        ) {
          if (!same(colour, FOOTER)) cut.push(`${column},${row}`);
        }
      }
    assert.deepEqual(changed.slice(0, 5), [], `${name}: pixels outside marks`);
    assert.deepEqual(cut.slice(0, 5), [], `${name}: text in the margin`);
  }

  before(async () => {
    folder = mkdtempSync(join(tmpdir(), "goat-flow-callouts-"));
    python = findPython(BROWSER_PROBE);
    if (python === undefined) return;
    writeFileSync(file("desktop"), encodePng(1440, 900, desktopPage));
    writeFileSync(
      file("phone"),
      encodePng(780, 1688, () => PAPER),
    );
    for (const [name, edges] of Object.entries(PINNED)) {
      /**
       * Paints a blank page with one dark control inside the pinned edges.
       *
       * @param column - pixels from the left
       * @param row - pixels from the top
       * @returns the colour of that pixel
       */
      const page: Paint = (column, row) =>
        within(edges, column, row) ? INK : PAPER;
      writeFileSync(file(name), encodePng(390, 844, page));
    }
    writeFileSync(file("crowded"), encodePng(1440, 900, stripes));
    writeFileSync(
      file("damaged"),
      encodePng(1440, 900, desktopPage).subarray(0, 900),
    );
    /** Describe a blue region with its note and place; it can never come first on a failure. */
    const context = (note: string, place: unknown): Region => ({
      role: "context",
      note,
      box: place,
    });
    /** Pair the defect with a second control that starts at a column just to its right. */
    const beside = (left: number): Spec => ({
      ...failure,
      regions: [
        failure.regions[0],
        context("The next control.", box(left, 756, 60, 32)),
      ],
    });
    /** Mark a pinned control as the only defect on its page. */
    const pinned = ([left, top, right, bottom]: Edges): Spec => ({
      ...failure,
      viewport: "390x844",
      regions: [
        {
          role: "defect",
          note: "The control hides the total.",
          box: box(left, top, right - left, bottom - top),
        },
      ],
    });
    const [defect, filter, comparison] = failure.regions;
    const cases: [name: string, still: string, spec: unknown][] = [
      ["desktop", "desktop", failure],
      // These three differ from "desktop" in known places, which shows where each number and text is drawn.
      [
        "reordered",
        "desktop",
        { ...failure, regions: [defect, comparison, filter] },
      ],
      [
        "first-note-and-expected",
        "desktop",
        {
          ...failure,
          expected: "Only the seven completed milestones appear.",
          regions: [
            { ...defect, note: "M04 is still in review." },
            filter,
            comparison,
          ],
        },
      ],
      [
        "last-note-and-observed",
        "desktop",
        {
          ...failure,
          observed: "M09 appears as a fourth row.",
          regions: [
            defect,
            filter,
            {
              ...comparison,
              note: "M02 is complete and belongs in this list.",
            },
          ],
        },
      ],
      [
        "edge",
        "desktop",
        {
          ...failure,
          regions: [
            defect,
            context("Text at the window's edge.", box(0, 500, 40, 30)),
          ],
        },
      ],
      ["again", "desktop", failure],
      ["phone", "phone", phonePass],
      [
        "five",
        "desktop",
        {
          ...failure,
          title: "<i></i>",
          regions: [
            failure.regions[0],
            context("Flush with the top left.", box(0, 0, 200, 46)),
            context("Flush with the bottom right.", box(1240, 840, 200, 60)),
            context("The whole content area.", box(40, 80, 600, 400)),
            context("Inside that area.", box(200, 200, 80, 30)),
          ],
        },
      ],
      // Controls eight pixels apart leave room for one outline each. Touching ones, like tabs, do not.
      ["close", "desktop", beside(867)],
      ["touching", "desktop", beside(859)],
      ...Object.entries(PINNED).map(([name, edges]): [string, string, Spec] => [
        name,
        name,
        pinned(edges),
      ]),
      ["crowded", "crowded", failure],
      ["damaged", "damaged", failure],
      [
        "tiny",
        "desktop",
        {
          ...failure,
          regions: [{ ...failure.regions[0], box: box(0, 0, 4, 4) }],
        },
      ],
    ];
    const command = python;
    // Three processes share the drawing, so the suite waits for the slowest third only.
    await Promise.all(
      [0, 1, 2].map(async (part) => {
        const mine = cases.filter((_, index) => index % 3 === part);
        const outcomes = await runScript(
          command,
          mine.map((drawing) => runArguments(...drawing)),
        );
        for (const [index, [name]] of mine.entries())
          drawn[name] = outcomes[index] ?? {};
      }),
    );
  });

  after(() => {
    rmSync(folder, { recursive: true, force: true });
    drawn = {};
  });

  /**
   * Define a test that needs real drawing.
   *
   * @param name - test name
   * @param check - assertions over the images drawn before the tests
   */
  function drawingTest(name: string, check: () => void): void {
    it(name, (testContext) => {
      // Skipped, not failed: a machine without a Playwright browser gets the guide's fallback instead.
      if (python === undefined)
        testContext.skip("no Python with a Playwright browser");
      else check();
    });
  }

  drawingTest("keeps every screenshot pixel outside its marks", () => {
    assertKeepsEvidence("desktop", desktopPage, 18);
    assertKeepsEvidence("five", desktopPage, 18);
  });

  drawingTest("puts each number and colour on its own region", () => {
    const { details, image } = result("desktop");
    assert.deepEqual(details.viewport, [1440, 900]);
    for (const [index, { inner, outer, badge }] of details.marks.entries()) {
      const colour = [RED, BLUE, GREEN][index] ?? PAPER;
      const control = CONTROLS[index] ?? LABEL;
      const middle = Math.round((control[0] + control[2]) / 2);
      const line = Math.round((inner[3] + outer[3]) / 2);
      assert.deepEqual(image.at(middle, line), colour, `outline ${index + 1}`);
      // Above the digit, inside the filled circle.
      const centre = Math.round((badge[0] + badge[2]) / 2);
      const above = image.at(centre, badge[1] + 6);
      assert.deepEqual(above, colour, `number ${index + 1}`);
    }
    // No mark may cover a control it points at, or the text beside one.
    const covered: string[] = [];
    for (const [left, top, right, bottom] of [...CONTROLS, LABEL])
      for (let row = top; row < bottom; row += 1)
        for (let column = left; column < right; column += 1)
          if (!same(image.at(column, row), desktopPage(column, row)))
            covered.push(`${column},${row}`);
    assert.deepEqual(covered.slice(0, 5), []);
    // Reading down the footer's left edge: the verdict, then the numbers in the same order as the marks.
    const seen: Colour[] = [];
    for (let row = details.source[1]; row < image.height; row += 1) {
      const found = [RED, BLUE, GREEN].find((colour) =>
        same(image.at(41, row), colour),
      );
      if (found && !same(image.at(41, row - 1), found)) seen.push(found);
    }
    assert.deepEqual(seen, [RED, RED, BLUE, GREEN]);
  });

  drawingTest("draws a different number in each circle", () => {
    const first = result("desktop");
    const second = result("reordered");
    // The same control keeps its colour and place, and is number 2 in one image and 3 in the other.
    for (const [here, there] of [
      [1, 2],
      [2, 1],
    ] as const) {
      const badge = first.details.marks[here]?.badge;
      assert.ok(badge, "a numbered region");
      assert.deepEqual(second.details.marks[there]?.badge, badge);
      let changed = 0;
      for (let row = badge[1]; row < badge[3]; row += 1)
        for (let column = badge[0]; column < badge[2]; column += 1)
          if (!same(first.image.at(column, row), second.image.at(column, row)))
            changed += 1;
      assert.ok(changed > 5, `number ${here + 1}: ${changed} pixels`);
    }
  });

  drawingTest("shows each note and result in its own place", () => {
    const { details, image } = result("desktop");
    /** Find the footer rows that another wording changed in the left half (notes) or right half (results). */
    const changedRows = (name: string, half: 0 | 1): [number, number] => {
      const other = result(name).image;
      assert.equal(other.height, image.height, name);
      const middle = image.width / 2;
      const rows: number[] = [];
      for (let row = details.source[1]; row < image.height; row += 1)
        for (let column = 0; column < middle; column += 1) {
          const imageColumn = column + half * middle;
          if (same(image.at(imageColumn, row), other.at(imageColumn, row)))
            continue;
          rows.push(row);
          break;
        }
      assert.ok(rows.length > 0, `${name}: text missing from half ${half}`);
      return [rows[0] ?? 0, rows.at(-1) ?? 0];
    };
    // Notes follow their numbers down the left; Expected sits above Observed on the right.
    for (const half of [0, 1] as const) {
      const upper = changedRows("first-note-and-expected", half);
      const lower = changedRows("last-note-and-observed", half);
      assert.ok(upper[1] < lower[0], `half ${half}: ${upper} then ${lower}`);
    }
  });

  drawingTest("reports a region whose own text its outline hides", () => {
    assert.deepEqual(result("edge").details.covered_regions, [2]);
    // Regions flush with the window but without text there lose nothing.
    assert.deepEqual(result("five").details.covered_regions, []);
  });

  drawingTest(
    "maps window coordinates to a high-density phone screenshot",
    () => {
      assertKeepsEvidence("phone", () => PAPER, 30);
      const { details, image } = result("phone");
      assert.deepEqual(details.source, [780, 1688]);
      const mark = details.marks[0];
      assert.ok(mark, "one numbered region");
      // Edges round outwards: 16.25 and 216.75 window pixels are 32.5 and 433.5 image pixels.
      assert.ok(mark.inner[0] <= 32 && mark.inner[2] >= 434);
      assert.ok(mark.inner[1] <= 601 && mark.inner[3] >= 698);
      const line = Math.round((mark.inner[3] + mark.outer[3]) / 2);
      assert.deepEqual(image.at(233, line), GREEN);
    },
  );

  drawingTest("draws the same image from the same inputs", () => {
    assert.ok(
      readFileSync(file("desktop.png")).equals(readFileSync(file("again.png"))),
    );
  });

  drawingTest("shows markup in a title as typed text", () => {
    const { details, image } = result("five");
    let inked = 0;
    // The title sits right of the scenario ID. As markup, "<i></i>" would leave this space empty.
    const top = details.source[1];
    for (let row = top + 18; row < top + 52; row += 1)
      for (let column = 185; column < 260; column += 1)
        if (!same(image.at(column, row), FOOTER)) inked += 1;
    assert.ok(inked > 50, `${inked} title pixels`);
  });

  drawingTest("numbers a control pinned to the bottom or right edge", () => {
    for (const [name, control] of Object.entries(PINNED)) {
      const { details, image } = result(name);
      const badge = details.marks[0]?.badge;
      assert.ok(badge, `${name}: a numbered region`);
      const isAbove = badge[3] <= control[1];
      const isLeft = badge[2] <= control[0];
      assert.ok(isAbove || isLeft, `${name}: number at ${badge}`);
      const centre = Math.round((badge[0] + badge[2]) / 2);
      assert.deepEqual(image.at(centre, badge[1] + 6), RED, name);
    }
  });

  drawingTest("keeps each outline off a control beside it", () => {
    const { details, image } = result("close");
    const [defect, next] = details.marks;
    assert.ok(defect && next, "two numbered regions");
    assert.ok(defect.outer[2] <= 867, `defect outline to ${defect.outer[2]}`);
    assert.ok(next.outer[0] >= 859, `next outline from ${next.outer[0]}`);
    // The two outlines share the gap, and the defect's side must stay whole.
    const side = Math.round((defect.inner[2] + defect.outer[2]) / 2);
    for (let row = defect.inner[1]; row < defect.inner[3]; row += 1)
      assert.deepEqual(image.at(side, row), RED, `defect side at row ${row}`);
  });

  drawingTest("saves nothing when the marks or the screenshot fail", () => {
    const unusable = ["crowded", "damaged", "tiny", "touching"];
    assert.deepEqual(
      unusable.map((name) => drawn[name]?.refused),
      [
        "Number 1 has no clear space beside it. Use fewer or other regions. No image was written.",
        "The still is damaged. No image was written.",
        "Region 1 is too small to outline. No image was written.",
        "Region 1 is too close to another region. Use one region for both. No image was written.",
      ],
    );
    for (const name of unusable)
      assert.equal(existsSync(file(`${name}.png`)), false, name);
  });

  /**
   * Fixture purpose: one table holds every way a spec, screenshot or path can be wrong, with the reason an agent reads.
   *
   * - Playwright is hidden, so any case that got past the checks would report the missing browser instead of its own reason.
   * - A private address sits in the bad fields, because a refusal lands in chat and must not repeat it.
   */
  it("refuses unusable input before a browser starts and never repeats its text", async (testContext) => {
    const plainPython = findPython("print('ready')");
    // Skipped, not failed: a machine without Python 3 cannot run this script at all.
    if (plainPython === undefined) {
      testContext.skip("no Python 3 on PATH");
      return;
    }
    const secret = "alice@example.test";
    const [first] = failure.regions;
    /** Describe the valid failure with one field of its first region replaced. */
    const withFirst = (change: Record<string, unknown>): Spec => ({
      ...failure,
      regions: [{ ...first, ...change }],
    });
    const outside = "Region 1 is empty or reaches outside the window";
    const noBox = "Region 1 needs a box with x, y, width and height";
    const wrongShape =
      "The still does not show one full window at the spec's viewport";
    const verdict =
      "Only a fail or a pass gets this image. Report another status";
    const count = "The spec needs one to five regions";
    const failRole =
      "Region 1 has the wrong role. A fail starts with defect and allows defect, context, comparison";
    const specs: [string, unknown, string][] = [
      [
        "not JSON",
        `{ "title": "${secret}"`,
        "The spec is not a readable JSON file",
      ],
      // Python gives up on JSON nested this deeply, and on a number this long, with errors of their own.
      [
        "nested too deeply",
        "[".repeat(200_000),
        "The spec is not a readable JSON file",
      ],
      ["not an object", [secret], "The spec is not a JSON object"],
      [
        "no scenario",
        { ...failure, scenario: secret },
        "The spec needs the scenario ID, such as S3",
      ],
      [
        "round as text",
        { ...failure, round: "1" },
        "The spec needs the round as a number from 1 to 99",
      ],
      // A blocked or partial row must never look like a verdict.
      ...["blocked", "partial", "not run", "PASS", null].map(
        (outcome): [string, unknown, string] => [
          `outcome ${outcome}`,
          { ...failure, outcome },
          verdict,
        ],
      ),
      [
        "bad viewport",
        { ...failure, viewport: "1440 by 900" },
        "The spec needs the viewport, such as 1440x900",
      ],
      [
        "blank title",
        { ...failure, title: " \n " },
        "The spec needs title as text of 1 to 120 characters",
      ],
      [
        "long result",
        { ...failure, observed: secret.repeat(20) },
        "The spec needs observed as text of 1 to 300 characters",
      ],
      ["no regions", { ...failure, regions: [] }, count],
      ["six regions", { ...failure, regions: Array(6).fill(first) }, count],
      [
        "region as text",
        { ...failure, regions: [secret] },
        "Region 1 is not a JSON object",
      ],
      ["proof on a fail", withFirst({ role: "proof" }), failRole],
      ["context first", withFirst({ role: "context" }), failRole],
      [
        "defect on a pass",
        { ...failure, outcome: "pass" },
        "Region 1 has the wrong role. A pass starts with proof and allows proof, context",
      ],
      [
        "no note",
        withFirst({ note: 7 }),
        "Region 1 needs note as text of 1 to 160 characters",
      ],
      ["box as a list", withFirst({ box: [1, 2, 3, 4] }), noBox],
      [
        "box with true",
        withFirst({ box: { ...box(1, 2, 3, 4), x: true } }),
        noBox,
      ],
      [
        "box with a huge number",
        JSON.stringify(failure).replace(
          /"x":[\d.]+/u,
          `"x":1${"0".repeat(400)}`,
        ),
        noBox,
      ],
      ["empty box", withFirst({ box: box(10, 10, 0, 20) }), outside],
      ["box above", withFirst({ box: box(10, -5, 40, 20) }), outside],
      ["box below", withFirst({ box: box(10, 890, 40, 20) }), outside],
      ["other viewport", { ...failure, viewport: "1440x800" }, wrongShape],
    ];
    writeFileSync(
      file("plain"),
      encodePng(1440, 900, () => PAPER),
    );
    writeFileSync(file("notes.txt"), secret.repeat(9));
    writeFileSync(file("kept.png"), "earlier evidence");
    const valid = runArguments("valid", "plain", failure);
    /** Repeat the valid run with one argument replaced, counted from the start or, if negative, the end. */
    const withArgument = (position: number, argument: string): string[] =>
      valid.with(position, argument);
    const outcomes = await runScript(
      plainPython,
      [
        ...specs.map(([name, spec]) =>
          runArguments(name.replaceAll(" ", "-"), "plain", spec),
        ),
        withArgument(1, file("notes.txt")),
        withArgument(1, file("missing")),
        withArgument(-1, file("kept.png")),
        withArgument(-1, "relative.png"),
        // Control: nothing is wrong with the inputs, so only the missing Playwright stops this run.
        valid,
      ],
      true,
    );
    const path =
      "--output must be a new absolute path in an existing directory";
    assert.deepEqual(
      outcomes.map(({ refused }) => refused),
      [
        ...specs.map(([, , reason]) => reason),
        "The still is not a PNG",
        "The still could not be read",
        path,
        path,
        "This Python has no Playwright",
      ].map((reason) => `${reason}. No image was written.`),
    );
    assert.equal(readFileSync(file("kept.png"), "utf8"), "earlier evidence");
    assert.equal(existsSync("relative.png"), false);
    for (const [name] of specs)
      assert.equal(
        existsSync(file(`${name.replaceAll(" ", "-")}.png`)),
        false,
        name,
      );
    assert.ok(!JSON.stringify(outcomes).includes("alice"));
  });

  // Agents follow the installed guide, so both copies must name the installed script, not the source path.
  for (const guide of [
    "workflow/skills/playbooks/page-capture.md",
    ".goat-flow/skill-docs/playbooks/page-capture.md",
  ])
    it(`runs the installed script in ${guide}`, () => {
      const commands = readFileSync(join(process.cwd(), guide), "utf8")
        .split("\n")
        .filter((line) => line.includes("manual-test-screenshot.py --input"));
      assert.deepEqual(commands, [
        `"$BROWSER_USE_PYTHON" -E ${installedScript} --input "$STILL" --spec "$SPEC" --output "$CANDIDATE"`,
      ]);
    });

  it("keeps the shipped script within a Python project's default line length", () => {
    // The installed copy sits in other people's repositories, where their own lint can reach it.
    const long = readFileSync(join(process.cwd(), sourceScript), "utf8")
      .split("\n")
      .filter((line) => line.length > 79);
    assert.deepEqual(long, []);
  });
});
