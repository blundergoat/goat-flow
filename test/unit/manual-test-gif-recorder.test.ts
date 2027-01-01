/**
 * Checks the GIF recorder that goat-flow installs beside the manual-test GIF playbook, which an agent runs when a tester asks for a recording.
 *
 * - The recorded journey runs only once, so a recorder that fails to start or runs the journey when the clip cannot be saved loses that recording.
 * - No test here starts a browser or ffmpeg: stand-in files stop each run first, so the suite stays fast and needs only Python 3.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

// Python that replaces playwright.sync_api: it opens no browser and writes each call an agent's journey makes to CALL_LOG on exit.
const STAND_IN_BROWSER = `
import atexit
import contextlib
import json
import os

calls = []


@atexit.register
def write_calls():
    with open(os.environ["CALL_LOG"], "w") as log:
        json.dump(calls, log)


class Screencast:
    def start(self, on_frame, quality, size):
        calls.append(["clip", size["width"], size["height"]])
        on_frame({"data": b"first"})
        on_frame({"data": b"second"})

    def stop(self):
        pass


class Page:
    def __init__(self, viewport):
        calls.append(["page", viewport["width"], viewport["height"]])
        self.screencast = Screencast()
        self.closed = False

    def act(self):
        calls.append(["action"])

    def screenshot(self, path=None):
        calls.append(["still"])
        if path:
            with open(path, "wb") as image:
                image.write(b"still pixels")
        return b"still pixels"

    def is_closed(self):
        return self.closed

    def close(self):
        self.closed = True

    def goto(self, url):
        pass

    set_content = wait_for_timeout = goto


class Browser:
    def new_page(self, viewport={"width": 1280, "height": 720}):
        return Page(viewport)

    def new_context(self, viewport):
        self.new_page = lambda: Page(viewport)
        return self

    def close(self):
        pass


class Playwright:
    class chromium:
        launch = staticmethod(lambda channel=None: Browser())


@contextlib.contextmanager
def sync_playwright():
    yield Playwright
`;

describe("manual-test GIF recorder script", () => {
  const recorderSource = "workflow/skills/playbooks/manual-test-gif-capture.py";
  const installedRecorder = `.goat-flow/skill-docs/playbooks/${basename(recorderSource)}`;

  /**
   * Find a Python 3 interpreter by absolute path, so a test that replaces PATH can still start it.
   * It spawns each command name once and stops at the first that is Python 3.
   *
   * @returns the interpreter's absolute path; undefined when neither `python3` nor `python` is Python 3, and the calling test skips
   */
  function findPython3(): string | undefined {
    // Either name can be the Python 3 interpreter; the probe prints nothing for a `python` that is Python 2.
    for (const command of ["python3", "python"]) {
      const probe = spawnSync(
        command,
        [
          "-c",
          "import sys; print(sys.executable if sys.version_info[0] == 3 else '')",
        ],
        { encoding: "utf8" },
      );
      // A missing command or a Python 2 leaves this empty, and the loop tries the next name.
      const executable = probe.status === 0 ? probe.stdout.trim() : "";
      if (executable !== "") return executable;
    }
    return undefined;
  }

  /**
   * Copy this process's environment with one search path and no recording settings, so a run sees only what its fixture provides.
   *
   * @param pathDirectory - the only directory on the returned PATH
   */
  function environmentWithPath(pathDirectory: string): NodeJS.ProcessEnv {
    // A contributor who just recorded a check in this shell may still have its optional settings exported.
    const dropped = [
      "GIF_BROWSER_CHANNEL",
      "REVIEW_PNG",
      "STATUS",
      "STILL_ON_PASS",
      "TAKE_STILL_PATH",
      "TESTED_SIZE",
      "PATH",
    ];
    // Windows copies the inherited search path as `Path`; drop every spelling so `pathDirectory` is the only one the recorder sees.
    const inherited = Object.entries(process.env).filter(
      ([name]) => !dropped.includes(name.toUpperCase()),
    );
    return { ...Object.fromEntries(inherited), PATH: pathDirectory };
  }

  /**
   * Make the recorder find ffmpeg and ffprobe without running the real ones.
   * Filesystem side effects: writes two executable stubs into `directory`.
   *
   * @param directory - existing fixture folder that a run gets as its whole PATH
   * @param exitStatus - what each stub exits with; 1 stands for a failed conversion
   */
  function writeConverterStubs(directory: string, exitStatus: number): void {
    // On Windows, Python's shutil.which matches only PATHEXT extensions, so an extensionless stub would not count as on PATH.
    for (const tool of ["ffmpeg", "ffprobe"]) {
      if (process.platform === "win32")
        writeFileSync(
          join(directory, `${tool}.cmd`),
          `@exit /b ${exitStatus}\r\n`,
        );
      else
        writeFileSync(
          join(directory, tool),
          `#!/bin/sh\nexit ${exitStatus}\n`,
          { mode: 0o755 },
        );
    }
  }

  // Agents follow the installed playbook, which install copies from the workflow source, so both copies must name the installed recorder.
  // The audit's reference check skips fenced commands, so nothing else notices a playbook command naming a moved script.
  for (const playbookPath of [
    "workflow/skills/playbooks/manual-test-gif.md",
    ".goat-flow/skill-docs/playbooks/manual-test-gif.md",
  ]) {
    it(`runs the installed recorder in ${playbookPath}`, () => {
      const content = readFileSync(join(process.cwd(), playbookPath), "utf8");
      assert.ok(
        content
          .split("\n")
          .includes(`browser-use-python -E ${installedRecorder}`),
        playbookPath,
      );
    });
  }

  // The recorder once used an option that the oldest Playwright named in the guide lacks. The probe passed, then the recording failed.
  it("probes with every recording option the recorder uses", () => {
    /** Return the option names in a file's first screencast.start call, in a stable order so the guide and recorder can be compared. */
    const optionNames = (path: string): string[] => {
      const call = /screencast\.start\(([\s\S]*?)\)\n\s+try:/u.exec(
        readFileSync(join(process.cwd(), path), "utf8"),
      )?.[1];
      assert.ok(call, `${path}: no screencast.start call`);
      return [...call.matchAll(/\b([a-z_]+)=/gu)]
        .map((match) => match[1] ?? "")
        .sort();
    };
    assert.deepEqual(
      optionNames("workflow/skills/playbooks/manual-test-gif.md"),
      optionNames(recorderSource),
    );
  });

  /**
   * Fixture purpose: no Python linter covers the shipped recorder, so a syntax slip would reach every project unseen.
   * Process side effects: spawns Python up to three times; the built-in `compile` writes no bytecode beside the source.
   */
  it("compiles the shipped recorder as Python 3", (testContext) => {
    const python = findPython3();
    // Without Python 3 the test is skipped, not failed, so a contributor without Python can still run the suite.
    if (python === undefined) {
      testContext.skip("no Python 3 on PATH");
      return;
    }

    const result = spawnSync(
      python,
      [
        "-c",
        "import sys; compile(open(sys.argv[1], encoding='utf-8').read(), sys.argv[1], 'exec')",
        join(process.cwd(), recorderSource),
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
  });

  // A Python project's own lint reaches the installed copy; 79 columns is the pycodestyle and flake8 default, the strictest in common use.
  it("keeps the shipped recorder within Python's default line length", () => {
    const longLines = readFileSync(join(process.cwd(), recorderSource), "utf8")
      .split("\n")
      .flatMap((line, index) =>
        line.length > 79 ? [`line ${index + 1}: ${line.length} columns`] : [],
      );

    assert.deepEqual(longLines, []);
  });

  /**
   * Fixture purpose: the journey runs once, so the recorder must stop before it when the clip could not be saved.
   *
   * - A stand-in Playwright and a journey file each exit with their own message, which shows how far a run got.
   * - Filesystem/process side effects: creates and removes one temp root and spawns Python once per case.
   */
  it("stops before the journey when the clip could not be saved", (testContext) => {
    const python = findPython3();
    // Skipped, not failed, without Python 3, as in the compile test.
    if (python === undefined) {
      testContext.skip("no Python 3 on PATH");
      return;
    }

    const fixtureRoot = mkdtempSync(join(tmpdir(), "goat-flow-gif-recorder-"));
    const converters = join(fixtureRoot, "converters");
    const noConverters = join(fixtureRoot, "no-converters");
    const journeyDir = join(fixtureRoot, "journey");
    const standInPlaywright = join(fixtureRoot, "stand-in", "playwright");
    const takenGif = join(fixtureRoot, "taken.gif");
    const newGif = join(fixtureRoot, "new.gif");

    /**
     * Run the recorder as an agent would; it spawns Python with the stand-in Playwright first on the import path.
     *
     * @param pathDirectory - the only directory on PATH: `converters` holds stub ffmpeg and ffprobe, `noConverters` holds neither
     * @param reviewGif - the REVIEW_GIF value; the recorder treats an empty string as unset, like a shell call that never exported it
     * @param options - optional recorder variables, such as TESTED_SIZE; left out, the run uses the defaults
     * @returns the recorder's trimmed error output, naming the first problem found or the stand-in that stopped the run
     */
    function runRecorder(
      pathDirectory: string,
      reviewGif: string,
      options: Record<string, string> = {},
    ): string {
      const result = spawnSync(
        python as string,
        [join(process.cwd(), recorderSource)],
        {
          encoding: "utf8",
          env: {
            ...environmentWithPath(pathDirectory),
            PYTHONPATH: join(fixtureRoot, "stand-in"),
            JOURNEY_DIR: journeyDir,
            APPROVED_URL: "about:blank",
            REVIEW_GIF: reviewGif,
            ...options,
          },
        },
      );
      assert.equal(result.status, 1, result.stderr);
      return result.stderr.trim();
    }

    try {
      // `noConverters` stays empty: a PATH with no ffmpeg or ffprobe on it.
      for (const directory of [
        converters,
        noConverters,
        journeyDir,
        standInPlaywright,
      ]) {
        mkdirSync(directory, { recursive: true });
      }
      // The recorder only looks the converters up on PATH before the journey, so a stub executable is enough.
      writeConverterStubs(converters, 0);
      // Each stand-in stops the run where it is reached; journey.py loads before Playwright starts, so a run past the checks ends there.
      writeFileSync(join(standInPlaywright, "__init__.py"), "");
      writeFileSync(
        join(standInPlaywright, "sync_api.py"),
        'def sync_playwright():\n    raise SystemExit("browser started")\n',
      );
      writeFileSync(
        join(journeyDir, "journey.py"),
        'raise SystemExit("journey loaded")\n',
      );
      // An earlier clip at the GIF path, which the recorder must leave untouched.
      writeFileSync(takenGif, "earlier clip");

      const gifPathRefusal =
        "REVIEW_GIF must be a new absolute path in an existing directory. The journey was not run.";
      // Example: the agent exported REVIEW_GIF in an earlier shell call, so this one starts without it.
      assert.equal(
        runRecorder(converters, ""),
        "REVIEW_GIF not set. The journey was not run.",
      );
      assert.equal(
        runRecorder(noConverters, newGif),
        "ffmpeg and ffprobe not on PATH. The journey was not run.",
      );
      // Example: the agent reused the path of an earlier clip, which must survive the refusal.
      assert.equal(runRecorder(converters, takenGif), gifPathRefusal);
      assert.equal(readFileSync(takenGif, "utf8"), "earlier clip");
      assert.equal(
        runRecorder(converters, join(fixtureRoot, "missing", "new.gif")),
        gifPathRefusal,
      );
      // A bare file name would save into the folder the agent ran from, usually the project root.
      assert.equal(runRecorder(converters, "new.gif"), gifPathRefusal);
      // The still follows the same rule, so an earlier screenshot survives too.
      assert.equal(
        runRecorder(converters, newGif, { REVIEW_PNG: takenGif }),
        "REVIEW_PNG must be a new absolute path in an existing directory. The journey was not run.",
      );
      // One path for both would keep the still and lose the clip after the only run.
      assert.equal(
        runRecorder(converters, newGif, { REVIEW_PNG: newGif }),
        "REVIEW_GIF and REVIEW_PNG are the same path. The journey was not run.",
      );
      // A mistyped size must not fall back to the default, because the journey would then run at a size nobody asked for.
      for (const TESTED_SIZE of [
        "1024",
        "1024x",
        "0x768",
        "-1024x768",
        "1024 x 768",
        "1024x768x2",
        "99999x768",
        "1024x768\n",
        "wide",
      ])
        assert.equal(
          runRecorder(converters, newGif, { TESTED_SIZE }),
          "TESTED_SIZE must be a width and height such as 1024x768. The journey was not run.",
          TESTED_SIZE,
        );
      // Control: with nothing in the way the same run reaches the journey, so the stops above came from the check.
      assert.equal(runRecorder(converters, newGif), "journey loaded");
      assert.equal(
        runRecorder(converters, newGif, {
          TESTED_SIZE: "1024x768",
          REVIEW_PNG: join(fixtureRoot, "new.png"),
        }),
        "journey loaded",
      );
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });

  /**
   * Fixture purpose: a layout can break at one window size only, so the probe, the recorder and the fallback must all open the tested size.
   *
   * - A stand-in Playwright writes down each page size, clip size, action and still, so the test reads real values without a browser.
   * - Its ffmpeg always fails, which also shows what a tester keeps when the GIF cannot be made after the journey ran.
   * - The journey's status comes from STATUS, because only a failure keeps a still the tester did not ask for.
   * - Filesystem/process side effects: creates and removes one temp root and spawns Python once per run.
   */
  it("runs the journey once at the tested size and keeps its still when conversion fails", (testContext) => {
    const python = findPython3();
    // Skipped, not failed, without Python 3, as in the compile test.
    if (python === undefined) {
      testContext.skip("no Python 3 on PATH");
      return;
    }

    const fixtureRoot = mkdtempSync(join(tmpdir(), "goat-flow-gif-size-"));
    const converters = join(fixtureRoot, "converters");
    const journeyDir = join(fixtureRoot, "journey");
    const standInPlaywright = join(fixtureRoot, "stand-in", "playwright");
    const callLog = join(fixtureRoot, "calls.json");
    const still = join(fixtureRoot, "still.png");
    const gif = join(fixtureRoot, "clip.gif");
    // The guide holds two Python programs that an agent pastes: the probe, then the run without a recording.
    const [probe, fallback] = [
      ...readFileSync(
        join(process.cwd(), "workflow/skills/playbooks/manual-test-gif.md"),
        "utf8",
      ).matchAll(/<<'PY'\n([\s\S]*?)\nPY\n/gu),
    ].map((match) => match[1] ?? "");
    assert.ok(probe && fallback, "the guide holds a probe and a fallback");

    /**
     * Run one program against the stand-in browser and return how it ended.
     * Filesystem/process side effects: spawns Python once, which rewrites the call log when it exits.
     *
     * @param program - Python source to pipe in; undefined runs the shipped recorder file
     * @param options - variables for this run, such as TESTED_SIZE; left out, the defaults apply
     */
    function runProgram(
      program?: string,
      options: Record<string, string> = {},
    ): SpawnSyncReturns<string> {
      return spawnSync(
        python as string,
        [program === undefined ? join(process.cwd(), recorderSource) : "-"],
        {
          cwd: journeyDir,
          encoding: "utf8",
          input: program ?? "",
          env: {
            ...environmentWithPath(converters),
            PYTHONPATH: join(fixtureRoot, "stand-in"),
            CALL_LOG: callLog,
            JOURNEY_DIR: journeyDir,
            APPROVED_URL: "about:blank",
            REVIEW_GIF: gif,
            REVIEW_PNG: still,
            ...options,
          },
        },
      );
    }

    /**
     * Run one program and return what it did in the stand-in browser, in order.
     * A run that stopped early could leave the same calls behind, so this also checks the printed result and how the run ended.
     * Filesystem/process side effects: deletes the previous run's still and call log, then spawns Python once.
     *
     * @param program - Python source to pipe in; undefined runs the shipped recorder file
     * @param options - variables for this run, such as TESTED_SIZE; left out, the defaults apply
     */
    function browserCalls(
      program?: string,
      options: Record<string, string> = {},
    ): unknown {
      for (const leftover of [still, callLog])
        rmSync(leftover, { force: true });
      const run = runProgram(program, options);
      if (program === undefined) {
        assert.equal(run.status, 1, run.stderr);
        assert.match(run.stderr, /ffmpeg.* returned non-zero exit status 1/u);
      } else assert.equal(run.status, 0, run.stderr);
      if (program !== probe) assert.match(run.stdout, /total covered/u);
      return JSON.parse(readFileSync(callLog, "utf8"));
    }

    try {
      for (const directory of [converters, journeyDir, standInPlaywright])
        mkdirSync(directory, { recursive: true });
      writeConverterStubs(converters, 1);
      writeFileSync(
        join(journeyDir, "journey.py"),
        [
          "import os",
          "def exercise(page):",
          "    page.act()",
          "    if os.environ.get('CLOSE_PAGE'):",
          "        page.close()",
          "    if os.environ.get('TAKE_STILL_PATH'):",
          "        with open(os.environ['REVIEW_PNG'], 'w') as taken:",
          "            taken.write('earlier evidence')",
          "    return (os.environ.get('STATUS', 'failed'), 'total covered')",
          "",
        ].join("\n"),
      );
      writeFileSync(join(standInPlaywright, "__init__.py"), "");
      writeFileSync(join(standInPlaywright, "sync_api.py"), STAND_IN_BROWSER);

      const defaultPage = ["page", 1280, 800];
      const narrowPage = ["page", 1024, 768];
      assert.deepEqual(browserCalls(probe), [defaultPage, ["clip", 960, 600]]);
      assert.deepEqual(browserCalls(probe, { TESTED_SIZE: "1024x768" }), [
        narrowPage,
        ["clip", 1024, 768],
      ]);
      assert.deepEqual(browserCalls(), [
        defaultPage,
        ["clip", 960, 600],
        ["action"],
        ["still"],
      ]);
      assert.deepEqual(browserCalls(undefined, { TESTED_SIZE: "1024x768" }), [
        narrowPage,
        ["clip", 1024, 768],
        ["action"],
        ["still"],
      ]);
      // ffmpeg failed after the action, so the tester keeps the still and gets no half-made GIF.
      assert.equal(readFileSync(still, "utf8"), "still pixels");
      assert.equal(existsSync(gif), false);
      // Playwright rounds an odd clip size down and shrinks the page to fit, so the recorder asks for the next even size.
      assert.deepEqual(browserCalls(undefined, { TESTED_SIZE: "375x667" }), [
        ["page", 375, 667],
        ["clip", 376, 668],
        ["action"],
        ["still"],
      ]);
      assert.deepEqual(browserCalls(fallback), [
        defaultPage,
        ["action"],
        ["still"],
      ]);
      assert.deepEqual(browserCalls(fallback, { TESTED_SIZE: "1024x768" }), [
        narrowPage,
        ["action"],
        ["still"],
      ]);
      // A closed page cannot be photographed, so the tester must hear why a failure has no picture. A pass needs none.
      for (const [STATUS, warning] of [
        ["failed", "The journey closed its page, so there is no still."],
        ["verified", ""],
      ] as const) {
        rmSync(still, { force: true });
        const closed = runProgram(fallback, { CLOSE_PAGE: "1", STATUS });
        assert.equal(closed.status, 0, closed.stderr);
        assert.match(closed.stdout, /total covered/u);
        assert.equal(closed.stderr.trim(), warning, STATUS);
        assert.equal(existsSync(still), false);
      }
      for (const program of [undefined, fallback]) {
        const name = program === undefined ? "recorder" : "fallback";
        // Only a failure keeps an image nobody asked for; a requested one is kept whatever the outcome.
        for (const STATUS of ["verified", "blocked", "untested"]) {
          browserCalls(program, { STATUS, STILL_ON_PASS: "0" });
          assert.equal(existsSync(still), false, `${name}: ${STATUS}`);
          browserCalls(program, { STATUS, STILL_ON_PASS: "1" });
          assert.equal(readFileSync(still, "utf8"), "still pixels", name);
        }
        // A file that appears at the path while the journey runs is someone's evidence.
        rmSync(still);
        runProgram(program, { TAKE_STILL_PATH: "1" });
        assert.equal(readFileSync(still, "utf8"), "earlier evidence", name);
      }
      // The recorder refuses these paths and the guide then allows this run, so it must stop before the journey too.
      for (const REVIEW_PNG of [
        still,
        "relative.png",
        join(fixtureRoot, "missing", "still.png"),
      ]) {
        assert.equal(
          runProgram(fallback, { REVIEW_PNG }).stderr.trim(),
          "REVIEW_PNG must be a new absolute path in an existing directory. The journey was not run.",
          REVIEW_PNG,
        );
        assert.deepEqual(JSON.parse(readFileSync(callLog, "utf8")), []);
      }
      assert.equal(readFileSync(still, "utf8"), "earlier evidence");
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });
});
