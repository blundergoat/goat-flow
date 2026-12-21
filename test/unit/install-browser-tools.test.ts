/**
 * Exercise the real wrapper files and release switch in disposable directories.
 * Only package commands and the browser session are simulated.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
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

  // Ubuntu's stock Python can lack venv support. --check must still run, and a capable Python must win.
  // The test writes stand-in interpreters to the wrapper folder and spawns the launcher twice.
  it(
    "prefers a Python that can build a venv and otherwise still runs the helper",
    { skip: process.platform === "win32" },
    (t) => {
      const { root, bin, run } = fixture(t);
      const real = spawnSync(
        "python3",
        ["-I", "-c", "import sys; print(sys.executable)"],
        { encoding: "utf8" },
      ).stdout.trim();
      const ran = join(root, "ran");
      // Writes an executable stand-in that answers the venv probe itself, records when it runs the helper and
      // delegates the rest to the real interpreter.
      const standIn = (name: string, venv: boolean) => {
        const path = join(bin, name);
        writeFileSync(
          path,
          [
            "#!/usr/bin/env bash",
            `case "$*" in *ensurepip*) exit ${venv ? 0 : 1} ;; esac`,
            `case "$*" in *browser_tools.py*) echo "\${0##*/}" >> ${JSON.stringify(ran)} ;; esac`,
            `exec ${JSON.stringify(real)} "$@"`,
            "",
          ].join("\n"),
        );
        chmodSync(path, 0o755);
      };
      for (const name of [
        "python3.13",
        "python3.12",
        "python3.11",
        "python3",
        "python",
      ])
        standIn(name, false);
      const fallback = run("--check");
      assert.equal(fallback.status, 1, fallback.stderr);
      assert.match(fallback.stderr, /missing from PATH/u);
      standIn("python3.12", true);
      assert.equal(run("--check").status, 1);
      assert.equal(readFileSync(ran, "utf8"), "python3.13\npython3.12\n");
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

  it(
    "reports or installs venv support before any other package step",
    { skip: process.platform === "win32" },
    (t) => {
      exercise(
        t,
        `
tools.venv_supported = lambda: False
tools.shutil.which = lambda name: "/usr/bin/apt-get" if name == "apt-get" else None
package = "python%d.%d-venv" % sys.version_info[:2]
for deps in (False, True):
    tools.args.deps = deps
    calls.clear()
    try:
        tools.main()
    except tools.Problem as error:
        assert "sudo apt install " + package in str(error), error
    else:
        sys.exit("an interpreter without venv support passed")
    assert [cmd[-1] for cmd in calls] == ([package] if deps else []), calls
    assert not list(tools.base.glob("release.*"))
`,
      );
    },
  );

  it("recovers from an interrupted first install and names a folder it cannot claim", (t) => {
    exercise(
      t,
      `
tools.base.mkdir()
(tools.base / ".install.lock").touch()
stale = tools.base / "release.stale"
stale.mkdir()
(stale / ".goat-flow-owner").write_text(tools.MARKER)
publishing = tools.base / ".gf-release-stale"
publishing.mkdir()
(publishing / "incoming").write_text("release.stale\\n")
note = tools.base / "notes.txt"
note.write_text("keep")
try:
    tools.main()
except tools.Problem as error:
    assert error.code == 4 and str(tools.base) in str(error) and "BROWSER_TOOLS_VENV" in str(error), error
else:
    sys.exit("an unrecognized file did not stop the install")
assert stale.is_dir() and note.read_text() == "keep"
note.unlink()
tools.main()
assert tools.pointer.is_file() and not stale.exists() and not publishing.exists()
`,
    );
  });

  it("keeps only the active and replaced environments after each switch", (t) => {
    exercise(
      t,
      `
tools.base.mkdir()
for name in ("pyvenv.cfg", "keep.txt"):
    (tools.base / name).write_text("fixture")
layout = tools.base / tools.VENV_LAYOUT[0]
layout.mkdir()
for name in tools.NAMES:
    path = tools.bindir / name
    path.write_bytes(tools.legacy_wrapper(name))
    path.chmod(0o755)
seen = {tools.base}
def versions(cli, python, **kwargs):
    # An environment reports the pins only on its first probe, during its build, so every upgrade builds again.
    if cli.parent == tools.bindir:
        return (*tools.PINS, "ready")
    env = cli.parent.parent
    fresh = env not in seen
    seen.add(env)
    return (*tools.PINS, "ready") if fresh else ("old", "old", "ready")
tools.probe = versions
tools.args.mode = "upgrade"
releases = []
for _ in range(3):
    tools.update(tools.active_environment(tools.discover()[1]))
    releases.append(tools.pointer.read_text().strip())
    present = sorted(p.name for p in tools.base.glob("release.*"))
    assert present == sorted(releases[-2:]), present
    assert (tools.base / "pyvenv.cfg").exists() == (len(releases) == 1)
assert (tools.base / "keep.txt").read_text() == "fixture" and not layout.exists()
`,
    );
  });

  it("keeps package output in a private log and shows only a redacted tail", (t) => {
    exercise(
      t,
      `
import stat
tools.subprocess.run = real_subprocess_run
secret = "https://user:s3cret@index.invalid/simple?token=t0ken"
try:
    real_run([sys.executable, "-c", f"print('fetch {secret} failed'); raise SystemExit(3)"],
             "Installing pinned browser-use and Playwright (can take a few minutes)")
except tools.Problem as error:
    text = str(error)
else:
    sys.exit("a failing command passed")
try:
    assert "s3cret" not in text and "t0ken" not in text, text
    assert "https://<redacted>@index.invalid/simple?<redacted>" in text, text
    assert secret in (tools.LOGS / "installing-pinned-browser-use-and-playwright.log").read_text()
    if os.name != "nt":
        assert stat.S_IMODE(tools.LOGS.stat().st_mode) == 0o700
finally:
    tools.shutil.rmtree(tools.LOGS)
`,
    );
  });
});
