/**
 * Exercise the real wrapper files and release switch in disposable directories.
 * Only package commands and the browser session are simulated.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  symlinkSync,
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

        const result = spawnSync("bash", [installerPath, "--no-system-deps"], {
          cwd: checkoutPath,
          encoding: "utf-8",
          env: {
            ...process.env,
            HOME: homePath,
            PIP_NO_INDEX: "1",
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

describe("install-browser-tools ownership and activation", () => {
  function fixture(t: import("node:test").TestContext) {
    const root = mkdtempSync(join(tmpdir(), "gf browser "));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const bin = join(root, "bin");
    const base = join(root, "venv");
    mkdirSync(bin);
    const env = {
      ...process.env,
      HOME: root,
      PATH: [
        bin,
        process.platform === "win32" ? process.env.PATH : "/usr/bin:/bin",
      ].join(delimiter),
      BROWSER_TOOLS_HOME: join(root, "tools"),
      BROWSER_TOOLS_VENV: base,
      BROWSER_TOOLS_BIN_DIR: bin,
      PIP_NO_INDEX: "1",
    };
    const run = (...args: string[]) =>
      spawnSync("bash", [installerPath, ...args], {
        cwd: root,
        encoding: "utf8",
        env,
      });
    return { root, bin, base, run, env };
  }

  it("leaves foreign wrappers and the previous venv intact even on upgrade", (t) => {
    const { bin, base, run } = fixture(t);
    mkdirSync(base);
    writeFileSync(join(base, "pyvenv.cfg"), "home = fixture\n");
    const sentinel = join(base, "old.txt");
    writeFileSync(sentinel, "keep");
    const cli = join(bin, "browser-use");
    writeFileSync(cli, "# goatflow-browser-tools-wrapper\nexit 98\n");
    const result = run("--upgrade", "--no-system-deps");
    assert.equal(result.status, 3, result.stderr);
    assert.equal(readFileSync(sentinel, "utf8"), "keep");
    assert.match(readFileSync(cli, "utf8"), /exit 98/u);
    assert.equal(existsSync(join(base, ".install.lock")), false);
  });

  it("check and conflicting flags never create an environment", (t) => {
    const { base, run } = fixture(t);
    assert.equal(run("--check").status, 1);
    assert.equal(run("--check", "--upgrade").status, 2);
    assert.equal(run("--with-system-deps", "--no-system-deps").status, 2);
    assert.equal(run("--force").status, 2);
    assert.equal(existsSync(base), false);
  });

  it(
    "refuses even a dangling wrapper symlink",
    { skip: process.platform === "win32" },
    (t) => {
      const { bin, base, run } = fixture(t);
      symlinkSync("missing", join(bin, "browser-use-python"));
      const result = run("--repair", "--no-system-deps");
      assert.equal(result.status, 3, result.stderr);
      assert.equal(existsSync(base), false);
    },
  );

  // The real Python module owns the filesystem transaction. Refuse all external
  // commands so a fixture cannot download a package, elevate or launch Chrome.
  function exercise(t: import("node:test").TestContext, scenario: string) {
    const { root, env } = fixture(t);
    const program = String.raw`
import importlib.util, os, sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
spec = importlib.util.spec_from_file_location("tools", sys.argv[1])
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)
tools.root = Path(os.environ["BROWSER_TOOLS_HOME"])
tools.base = Path(os.environ["BROWSER_TOOLS_VENV"])
tools.bindir = Path(os.environ["BROWSER_TOOLS_BIN_DIR"])
tools.pointer = tools.base / "current.txt"
tools.args = SimpleNamespace(deps=False, mode="auto", require_gif=False, install_recording=False)
tools.subprocess.run = lambda *a, **kw: sys.exit("unexpected subprocess")
tools.ensure_driver = lambda: None
calls = []
def packages(cmd, *args, **kwargs):
    calls.append([str(arg) for arg in cmd])
    if "install-deps" in cmd:
        raise tools.Problem("apt exit 100")
tools.run = packages
def smoke(cli, python, **kwargs):
    if cli.parent == tools.bindir:
        assert cli.is_file() and python.is_file()
    return (*tools.PINS, "ready")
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
    return result;
  }

  it("downloads the browser before system libraries and survives a failed library install", (t) => {
    const result = exercise(
      t,
      `
tools.args.deps = True
tools.shutil.which = lambda name: "/fake/" + name if name in ("ffmpeg", "ffprobe") else None
tools.main()
ops = [cmd[-2:] for cmd in calls if "playwright" in cmd]
assert ops == ([["install", "chromium"], ["install-deps", "chromium"]] if sys.platform.startswith("linux") else [["install", "chromium"]])
assert tools.pointer.is_file()
`,
    );
    if (process.platform === "linux")
      assert.match(result.stderr, /apt exit 100/u);
  });

  it("reuses the release, repairs one launcher and rejects a check off PATH", (t) => {
    exercise(
      t,
      `
tools.main()
assert [cmd[-2:] for cmd in calls if "playwright" in cmd] == [["install", "chromium"]]
old = tools.pointer.read_bytes()
cli = tools.bindir / "browser-use"
before = cli.stat().st_mtime_ns
calls.clear()
tools.main()
assert cli.stat().st_mtime_ns == before
(tools.bindir / "browser-use-python").unlink()
tools.args.mode = "repair"
tools.main()
assert not calls and tools.pointer.read_bytes() == old
assert (tools.bindir / "browser-use-python").exists()
tools.args.mode = "check"
tools.shutil.which = lambda name: None
try:
    tools.main()
except tools.Problem as error:
    assert "PATH" in str(error)
else:
    sys.exit("check accepted invisible wrappers")
`,
    );
  });

  it("restores the previous release on a failed download or post-switch smoke", (t) => {
    exercise(
      t,
      `
tools.main()
old = tools.pointer.read_bytes()
before = {p.name: p.read_bytes() for p in tools.bindir.iterdir()}
tools.args.mode = "upgrade"
def upgrade_probe(cli, python):
    if cli.parent == tools.bindir and tools.pointer.read_bytes() != old:
        raise tools.Problem("published probe failed")
    return (*tools.PINS, "ready") if cli.parent.parent.name != old.decode().strip() and cli.parent != tools.bindir else ("old", "old", "ready")
tools.probe = upgrade_probe
for stage in ("download", "publication"):
    try:
        with patch.object(tools, "install_playwright_chromium", side_effect=tools.Problem("download") if stage == "download" else None):
            tools.main()
    except tools.Problem as error:
        assert str(error) == ("download" if stage == "download" else "published probe failed")
    else:
        sys.exit("upgrade unexpectedly succeeded")
    assert tools.pointer.read_bytes() == old
    assert len(list(tools.base.glob("release.*"))) == 1
    assert before == {p.name: p.read_bytes() for p in tools.bindir.iterdir()}
`,
    );
  });

  it("honours an explicit recording repair without downloading Python packages", (t) => {
    exercise(
      t,
      `
tools.main()
calls.clear()
tools.probe = lambda *a: (*tools.PINS, "system ffmpeg or ffprobe unavailable")
sys.argv = ["installer", "--with-system-deps"]
tools.args = tools.options()
with patch.object(tools, "prepare_recording") as prepare:
    tools.main()
    prepare.assert_called_once()
sys.argv.append("--require-gif")
tools.args = tools.options()
with patch.object(tools, "prepare_recording"), patch.object(tools.shutil, "which", return_value=None):
    try:
        tools.main()
    except tools.Problem as error:
        assert "ffprobe" in str(error)
    else:
        sys.exit("a missing command passed a required recording check")
assert not calls
`,
    );
  });

  it("migrates legacy launchers without deleting the old environment", (t) => {
    exercise(
      t,
      `
tools.base.mkdir()
sentinel = tools.base / "pyvenv.cfg"
sentinel.write_text("home = fixture")
for name in tools.NAMES:
    path = tools.bindir / name
    path.write_bytes(tools.legacy_wrapper(name))
    path.chmod(0o755)
tools.args.mode = "upgrade"
def legacy_probe(cli, python):
    if cli.parent.parent == tools.base or (cli.parent == tools.bindir and not tools.pointer.exists()):
        return ("0.13.14", "1.65.3", "ready")
    return (*tools.PINS, "ready")
tools.probe = legacy_probe
tools.main()
assert tools.pointer.is_file() and sentinel.read_text() == "home = fixture"
assert all((tools.bindir / n).read_bytes() == tools.wrapper(n) for n in tools.NAMES)
`,
    );
  });

  it("rolls back the first wrapper when the second write fails", (t) => {
    exercise(
      t,
      `
replace = os.replace
def fail_second(src, dest):
    if dest.name == "browser-use-python":
        raise OSError("second write")
    replace(src, dest)
try:
    with patch.object(os, "replace", fail_second):
        tools.main()
except OSError as error:
    assert str(error) == "second write"
else:
    sys.exit("expected publication failure")
assert not tools.pointer.exists()
assert not list(tools.bindir.iterdir())
assert not list(tools.base.glob("release.*"))
`,
    );
  });
});
