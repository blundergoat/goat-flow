/** Disposable browser installer homes and the wrapper and Python runners used to exercise them. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import type { TestContext } from "node:test";

export const installerPath = resolve(
  import.meta.dirname,
  "..",
  "..",
  "scripts",
  "install-browser-tools.sh",
);

/**
 * Create a disposable home whose path contains a space, with the installer's folders redirected inside it.
 *
 * @param t - the running test, which removes the folder when it ends
 * @returns the folder paths, the environment, and a runner for the bash launcher with that environment
 */
export function createBrowserInstallerFixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "gf browser "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const bin = join(root, "bin");
  const base = join(root, "venv");
  mkdirSync(bin);
  const env = {
    ...process.env,
    HOME: root,
    USERPROFILE: root,
    PATH: [
      bin,
      process.platform === "win32" ? process.env.PATH : "/usr/bin:/bin",
    ].join(delimiter),
    BROWSER_TOOLS_HOME: join(root, "tools"),
    BROWSER_TOOLS_VENV: base,
    BROWSER_TOOLS_BIN_DIR: bin,
    // A developer's own Playwright cache and shell must never reach a fixture.
    PLAYWRIGHT_BROWSERS_PATH: join(root, "browsers"),
    // This setting keeps old browsers, so the cleanup cases would fail for a developer who has it set.
    PLAYWRIGHT_SKIP_BROWSER_GC: undefined,
    SHELL: "/bin/bash",
    // GitHub's runners set XDG_CONFIG_HOME. Either variable moves a shell's startup file outside this home.
    XDG_CONFIG_HOME: join(root, ".config"),
    ZDOTDIR: root,
    PIP_NO_INDEX: "1",
  };
  /**
   * Spawns the Bash launcher in the disposable home and returns its result, including expected non-zero exit codes.
   *
   * @param args - installer flags for the operation the test is exercising
   * @returns captured launcher status and output for the test to assert
   */
  const run = (...args: string[]) =>
    spawnSync("bash", [installerPath, ...args], {
      cwd: root,
      encoding: "utf8",
      env,
    });
  return { root, bin, base, run, env };
}

/**
 * Spawns Python to exercise the real install transaction inside the fixture home.
 * The stand-ins deny external commands so a fixture cannot download a package, elevate or launch Chrome.
 *
 * @param t - running test that cleans up the home
 * @param scenario - Python case appended after the test doubles are installed
 * @returns captured Python result and the disposable home for assertions
 */
export function exerciseBrowserInstaller(t: TestContext, scenario: string) {
  const { root, env } = createBrowserInstallerFixture(t);
  const program = String.raw`
import importlib.util, os, sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("tools", sys.argv[1])
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)
assert tools.HOME == Path(os.environ["HOME"]).resolve(), "installer escaped the disposable home"
tools.root = Path(os.environ["BROWSER_TOOLS_HOME"])
tools.base = Path(os.environ["BROWSER_TOOLS_VENV"])
tools.bindir = Path(os.environ["BROWSER_TOOLS_BIN_DIR"])
tools.pointer = tools.base / "current.txt"
tools.args = SimpleNamespace(deps=False, mode="auto", require_gif=False, install_recording=False, shell_config=False)
real_subprocess_run = tools.subprocess.run
tools.subprocess.run = lambda *a, **kw: sys.exit("unexpected subprocess")
tools.ensure_driver = lambda: None
tools.venv_supported = lambda: True
calls = []
def packages(cmd, *args, **kwargs):
    calls.append([str(arg) for arg in cmd])
    if "install-deps" in cmd:
        raise tools.Problem("apt exit 100")
real_run = tools.run
tools.run = packages
def smoke(cli, python, **kwargs):
    if cli.parent == tools.bindir:
        assert cli.is_file() and python.is_file()
    return (*tools.PINS, "ready")
real_probe = tools.probe
tools.probe = smoke
`;
  const result = spawnSync(
    process.platform === "win32" ? "python" : "python3",
    [
      "-I",
      "-B",
      "-c",
      program + scenario,
      join(import.meta.dirname, "../../scripts/browser_tools.py"),
    ],
    { cwd: root, env, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return Object.assign(result, { root });
}
