/**
 * Safety regressions for the browser-tool venv rebuild, plus the wrapper-replacement and browser-download order of every run.
 *
 * Every candidate path stays inside a suite-owned temporary directory.
 * Python, sudo and apt-get shims log or refuse instead of installing, so the tests never reach the network or a user environment.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { describe, it } from "node:test";

const installerPath = resolve(
  import.meta.dirname,
  "..",
  "..",
  "scripts",
  "install-browser-tools.sh",
);

/**
 * Write the minimum Python discovery shim; any attempted venv creation exits 99.
 * Filesystem side effects: creates one directory and executable inside the caller's disposable fixture.
 *
 * @param fixtureRoot - suite-owned temporary root that contains the shim
 * @returns the fixture-local binary directory to prepend to PATH
 */
function writePythonShim(fixtureRoot: string): string {
  const binaryDirectory = join(fixtureRoot, "bin");
  const pythonPath = join(binaryDirectory, "python3.13");
  mkdirSync(binaryDirectory, { recursive: true });
  writeFileSync(
    pythonPath,
    `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "-c" ]]; then
  if [[ "\${2:-}" == *"print("* ]]; then printf '3.11\\n'; fi
  exit 0
fi
exit 99
`,
  );
  chmodSync(pythonPath, 0o755);
  return binaryDirectory;
}

describe("install-browser-tools venv rebuild cleanup", () => {
  for (const protectedRelation of ["checkout", "home"] as const) {
    it(`refuses a venv target that is an ancestor of the ${protectedRelation}`, () => {
      const fixtureRoot = mkdtempSync(
        join(tmpdir(), "goatflow-browser-force-"),
      );
      const protectedTarget = join(fixtureRoot, "protected-target");
      const checkoutPath =
        protectedRelation === "checkout"
          ? join(protectedTarget, "checkout")
          : join(fixtureRoot, "checkout");
      const homePath =
        protectedRelation === "home"
          ? join(protectedTarget, "home")
          : join(fixtureRoot, "home");
      const installRoot = join(fixtureRoot, "install-root");
      const wrapperDirectory = join(fixtureRoot, "wrappers");
      const sentinelPath = join(protectedTarget, "keep.txt");

      try {
        mkdirSync(checkoutPath, { recursive: true });
        mkdirSync(homePath, { recursive: true });
        mkdirSync(installRoot, { recursive: true });
        writeFileSync(join(protectedTarget, "pyvenv.cfg"), "home = fixture\n");
        writeFileSync(sentinelPath, "keep\n");
        const shimDirectory = writePythonShim(fixtureRoot);

        const result = spawnSync("bash", [installerPath, "--no-system-deps"], {
          cwd: checkoutPath,
          encoding: "utf-8",
          env: {
            ...process.env,
            HOME: homePath,
            PATH: `${shimDirectory}${delimiter}${process.env.PATH ?? ""}`,
            BROWSER_TOOLS_HOME: installRoot,
            BROWSER_TOOLS_VENV: protectedTarget,
            BROWSER_TOOLS_BIN_DIR: wrapperDirectory,
          },
        });

        assert.equal(result.status, 4, result.stderr || result.stdout);
        assert.match(result.stderr, /Refusing to remove broad venv path/u);
        assert.equal(
          existsSync(sentinelPath),
          true,
          "validation must stop before recursive cleanup",
        );
      } finally {
        rmSync(fixtureRoot, { recursive: true, force: true });
      }
    });
  }
});

/**
 * Run the installer over an earlier install: an old venv holding a sentinel file, and a browser-use wrapper another installer wrote.
 * Filesystem/process side effects: creates and removes one temp root. The PATH Python shim creates the new venv as a logging shim
 * whose `playwright install-deps` exits 100, the way apt-get does when a package source fails; `sudo` and `apt-get` shims refuse.
 * The fixture installs no browser-use entry point, so a run that gets through the install stops at that check with exit 1.
 *
 * @param systemDepsFlag - the installer's system-dependency option for this run
 * @returns the installer result, the new venv's Python calls in order, and whether the old venv's sentinel survived
 */
function runOverEarlierInstall(
  systemDepsFlag: "--no-system-deps" | "--with-system-deps",
): {
  result: ReturnType<typeof spawnSync>;
  calls: string[];
  oldVenvSentinelSurvived: boolean;
} {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "goatflow-browser-rerun-"));
  const venvPath = join(fixtureRoot, "venv");
  const oldVenvSentinel = join(venvPath, "old-install.txt");
  const wrapperDirectory = join(fixtureRoot, "wrappers");
  const shimDirectory = join(fixtureRoot, "shims");
  const callLog = join(fixtureRoot, "venv-python-calls.log");

  try {
    mkdirSync(venvPath, { recursive: true });
    writeFileSync(join(venvPath, "pyvenv.cfg"), "home = fixture\n");
    writeFileSync(oldVenvSentinel, "old\n");
    mkdirSync(wrapperDirectory, { recursive: true });
    writeFileSync(
      join(wrapperDirectory, "browser-use"),
      '#!/usr/bin/env bash\nexec /opt/other-tool/browser-use "$@"\n',
    );
    mkdirSync(shimDirectory, { recursive: true });
    const shims: Record<string, string> = {
      "python3.13": `#!/usr/bin/env bash
set -euo pipefail
if [[ "\${1:-}" == "-c" ]]; then
  if [[ "\${2:-}" == *"print("* ]]; then printf '3.11\\n'; fi
  exit 0
fi
if [[ "\${1:-}" == "-m" && "\${2:-}" == "venv" ]]; then
  mkdir -p "$3/bin"
  printf 'home = fixture\\n' > "$3/pyvenv.cfg"
  cat > "$3/bin/python" <<'VENV'
#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$BROWSER_TOOLS_TEST_LOG"
if [[ "\${1:-} \${2:-} \${3:-}" == "-m playwright install-deps" ]]; then exit 100; fi
if [[ "\${1:-}" == "-m" && ( "\${2:-}" == "pip" || "\${2:-}" == "playwright" ) ]]; then exit 0; fi
exit 99
VENV
  chmod +x "$3/bin/python"
  exit 0
fi
exit 99
`,
      sudo: "#!/usr/bin/env bash\nexit 1\n",
      "apt-get": "#!/usr/bin/env bash\nexit 1\n",
    };
    for (const [name, body] of Object.entries(shims)) {
      writeFileSync(join(shimDirectory, name), body);
      chmodSync(join(shimDirectory, name), 0o755);
    }

    const result = spawnSync("bash", [installerPath, systemDepsFlag], {
      cwd: fixtureRoot,
      encoding: "utf-8",
      env: {
        ...process.env,
        HOME: fixtureRoot,
        PATH: `${shimDirectory}${delimiter}${process.env.PATH ?? ""}`,
        BROWSER_TOOLS_HOME: join(fixtureRoot, "install-root"),
        BROWSER_TOOLS_VENV: venvPath,
        BROWSER_TOOLS_BIN_DIR: wrapperDirectory,
        BROWSER_TOOLS_TEST_LOG: callLog,
      },
    });
    const calls = existsSync(callLog)
      ? readFileSync(callLog, "utf-8").trim().split("\n")
      : [];
    return {
      result,
      calls,
      oldVenvSentinelSurvived: existsSync(oldVenvSentinel),
    };
  } finally {
    rmSync(fixtureRoot, { recursive: true, force: true });
  }
}

describe("install-browser-tools rerun over an earlier install", () => {
  it("replaces another installer's wrapper and rebuilds the venv", () => {
    const { result, calls, oldVenvSentinelSurvived } =
      runOverEarlierInstall("--no-system-deps");
    const output = `${String(result.stdout)}${String(result.stderr)}`;

    assert.match(output, /Replacing wrapper from another installer/u);
    assert.doesNotMatch(output, /Refusing/u);
    assert.equal(oldVenvSentinelSurvived, false, output);
    assert.deepEqual(
      calls.filter((call) => call.startsWith("-m playwright")),
      ["-m playwright install chromium"],
    );
    assert.equal(result.status, 1, output);
    assert.match(output, /Expected browser-use entry point was not installed/u);
  });

  // A failing third-party apt source made `playwright install --with-deps` exit 100 before downloading, with every library present.
  it("downloads the browser before system libraries and survives a failed library install", () => {
    const { result, calls } = runOverEarlierInstall("--with-system-deps");
    const output = `${String(result.stdout)}${String(result.stderr)}`;

    assert.deepEqual(
      calls.filter((call) => call.startsWith("-m playwright")),
      ["-m playwright install chromium", "-m playwright install-deps chromium"],
    );
    assert.match(output, /Could not install Chromium's system libraries/u);
    assert.equal(result.status, 1, output);
    assert.match(output, /Expected browser-use entry point was not installed/u);
  });
});
