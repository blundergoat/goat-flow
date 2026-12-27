/**
 * Checks the GIF recorder that goat-flow installs beside the manual-test GIF playbook, which an agent runs when a tester asks for a recording.
 *
 * - The recorded journey runs only once, so a recorder that fails to start or runs the journey when the clip cannot be saved loses that recording.
 * - No test here starts a browser or ffmpeg: stand-in files stop each run first, so the suite stays fast and needs only Python 3.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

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
   * - Filesystem/process side effects: creates and removes one temp root and spawns Python up to eight times.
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
     * @returns the recorder's trimmed error output, naming the first problem found or the stand-in that stopped the run
     */
    function runRecorder(pathDirectory: string, reviewGif: string): string {
      // Windows copies the inherited search path as `Path`; drop every spelling so `pathDirectory` is the only one the recorder sees.
      const inherited = Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => name.toUpperCase() !== "PATH",
        ),
      );
      const result = spawnSync(
        python as string,
        [join(process.cwd(), recorderSource)],
        {
          encoding: "utf8",
          env: {
            ...inherited,
            PATH: pathDirectory,
            PYTHONPATH: join(fixtureRoot, "stand-in"),
            JOURNEY_DIR: journeyDir,
            APPROVED_URL: "about:blank",
            REVIEW_GIF: reviewGif,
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
      // On Windows, Python's shutil.which matches only PATHEXT extensions, so an extensionless stub would not count as on PATH.
      for (const tool of ["ffmpeg", "ffprobe"]) {
        if (process.platform === "win32")
          writeFileSync(join(converters, `${tool}.cmd`), "@exit /b 0\r\n");
        else
          writeFileSync(join(converters, tool), "#!/bin/sh\n", { mode: 0o755 });
      }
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
      // Control: with nothing in the way the same run reaches the journey, so the stops above came from the check.
      assert.equal(runRecorder(converters, newGif), "journey loaded");
    } finally {
      rmSync(fixtureRoot, { recursive: true, force: true });
    }
  });
});
