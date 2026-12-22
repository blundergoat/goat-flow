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
  /**
   * Create a disposable home whose path contains a space, with the installer's folders redirected inside it.
   *
   * @param t - the running test, which removes the folder when it ends
   * @returns the folder paths, the environment, and a runner for the bash launcher with that environment
   */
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

  /**
   * Ask a real shell where it finds browser-use, starting from a bare PATH and the fixture's home.
   *
   * @param root - the fixture home whose startup files the shell reads
   * @param shell - the shell and the flags that pick login, interactive or non-interactive startup
   * @returns the resolved path, or null when the shell cannot find the command by name
   */
  function resolveIn(root: string, shell: string[]): string | null {
    const [program, ...flags] = shell;
    const result = spawnSync(
      program ?? "bash",
      [...flags, "command -v browser-use"],
      {
        encoding: "utf8",
        env: { HOME: root, PATH: "/usr/bin:/bin", TERM: "dumb" },
        stdio: ["ignore", "pipe", "pipe"],
        timeout: 10_000,
      },
    );
    return result.status === 0 ? result.stdout.trim() : null;
  }

  /**
   * Spawns bash from a bare PATH and the fixture's home, and counts the command folder's entries in the PATH that
   * its startup files leave.
   *
   * @param root - the fixture home whose startup files bash reads
   * @param flags - bash's startup flags, such as -lic for an interactive login shell
   * @returns how many PATH entries name the fixture's ~/.local/bin
   */
  function folderEntries(root: string, flags: string): number {
    const result = spawnSync("bash", [flags, 'printf "%s" "$PATH"'], {
      // Ubuntu's update-motd.sh runs an unquoted `touch $HOME/...` in interactive login shells, which splits this
      // fixture's spaced home into stray files. MOTD_SHOWN skips it, and the fixture cwd keeps other stray writes.
      cwd: root,
      encoding: "utf8",
      env: { HOME: root, PATH: "/usr/bin:/bin", TERM: "dumb", MOTD_SHOWN: "1" },
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10_000,
    });
    const folder = join(root, ".local", "bin");
    return result.stdout.split(":").filter((entry) => entry === folder).length;
  }

  // Ubuntu's ~/.profile runs ~/.bashrc and then always prepends ~/.local/bin, and a WSL terminal is an interactive login shell.
  it(
    "lists the command folder once in every bash shell when ~/.profile runs ~/.bashrc and adds the folder itself",
    { skip: process.platform === "win32" },
    (t) => {
      const { root } = exercise(
        t,
        `
tools.args.shell_config = True
tools.bindir = tools.HOME / ".local/bin"
os.environ["PATH"] = "/usr/bin:/bin"
(tools.HOME / ".profile").write_text('''if [ -n "$BASH_VERSION" ]; then
    if [ -f "$HOME/.bashrc" ]; then
        . "$HOME/.bashrc"
    fi
fi
if [ -d "$HOME/.local/bin" ] ; then
    PATH="$HOME/.local/bin:$PATH"
fi
''')
(tools.HOME / ".bashrc").write_text('''case $- in
    *i*) ;;
      *) return;;
esac
''')
tools.main()
assert (tools.HOME / ".bashrc").read_text().count(tools.BLOCK[0]) == 1
`,
      );
      assert.equal(folderEntries(root, "-lic"), 1, "WSL's login terminal");
      assert.equal(folderEntries(root, "-ic"), 1, "an editor's terminal");
      assert.equal(folderEntries(root, "-lc"), 1, "bash login shell");
    },
  );

  // Without the login file's own PATH line, interactive login shells get the folder only from the ~/.bashrc block.
  it(
    "keeps the ~/.bashrc block for login shells when the login file runs ~/.bashrc but cannot add the folder",
    { skip: process.platform === "win32" },
    (t) => {
      const { root } = exercise(
        t,
        `
tools.args.shell_config = True
tools.bindir = tools.HOME / ".local/bin"
os.environ["PATH"] = "/usr/bin:/bin"
dotfiles = tools.HOME / "dotfiles"
dotfiles.mkdir()
(dotfiles / "profile").write_text('''if [ -n "$BASH_VERSION" ] && [ -f "$HOME/.bashrc" ]; then
    . "$HOME/.bashrc"
fi
''')
(tools.HOME / ".profile").symlink_to(dotfiles / "profile")
(tools.HOME / ".bashrc").write_text("# interactive settings\\n")
tools.main()
assert tools.BLOCK[0] not in (dotfiles / "profile").read_text()
assert "shopt" not in (tools.HOME / ".bashrc").read_text()
`,
      );
      assert.equal(folderEntries(root, "-lic"), 1, "WSL's login terminal");
    },
  );

  // Other installers recognise this layout byte for byte, so a change must bump the fixture's version and be announced.
  it(
    "keeps the launcher, owner, pointer and lock contract in the versioned fixture",
    { skip: process.platform === "win32" },
    (t) => {
      const contract = readFileSync(
        join(
          import.meta.dirname,
          "../fixtures/browser-tools/launcher-contract.json",
        ),
        "utf8",
      );
      exercise(
        t,
        `
import json, re
contract = json.loads(${JSON.stringify(contract)})
assert contract["version"] == 2 and contract["marker"] == tools.MARKER
assert tools.startup_block(tools.HOME / contract["defaultBin"], "sh") == contract["pathBlock"]
for alias in ("pathOptOut", "pathAlias"):
    with patch.object(sys, "argv", ["installer", contract[alias]]):
        assert not tools.options().shell_config
assert contract["exitCodes"]["offPath"] == 5 and contract["exitCodes"]["ownerAction"] == 6
real_base = tools.base
tools.base = Path(contract["base"])
assert {name: tools.wrapper(name).decode() for name in contract["launchers"]} == contract["launchers"]
tools.base = real_base
tools.main()
release = tools.pointer.read_text()
assert re.fullmatch(contract["pointerPattern"], release), release
assert tools.pointer.name == contract["pointerFile"]
assert (tools.base / release.strip() / contract["ownerFile"]).read_bytes() == contract["ownerText"].encode()
assert (tools.base / contract["lockFile"]).is_file()
`,
      );
    },
  );

  it(
    "adds the command folder to new shells' startup files once and recognises existing settings",
    { skip: process.platform === "win32" },
    (t) => {
      const { root } = exercise(
        t,
        `
tools.args.shell_config = True
tools.bindir = tools.HOME / ".local/bin"
os.environ["PATH"] = "/usr/bin:/bin"
profile, bashrc, login = (tools.HOME / name for name in (".profile", ".bashrc", ".bash_profile"))
profile.write_text('''# set PATH so it includes user's private bin if it exists
if [ -d "$HOME/.local/bin" ] ; then
    PATH="$HOME/.local/bin:$PATH"
fi
''')
login.write_text('[ -f ~/.profile ] && . ~/.profile\\n')
kept = {p: p.read_bytes() for p in (profile, login)}
tools.main()
assert {p: p.read_bytes() for p in (profile, login)} == kept
text = bashrc.read_text()
assert text.count(tools.BLOCK[0]) == 1 and '"$HOME/.local/bin"' in text and str(tools.HOME) not in text, text
after = {p: p.read_bytes() for p in (profile, login, bashrc)}
for _ in range(2):
    tools.main()
assert {p: p.read_bytes() for p in (profile, login, bashrc)} == after
`,
      );
      const command = join(root, ".local", "bin", "browser-use");
      assert.equal(
        resolveIn(root, ["bash", "-lc"]),
        command,
        "bash login shell",
      );
      assert.equal(
        resolveIn(root, ["bash", "-ic"]),
        command,
        "interactive bash",
      );
      // A POSIX sh login shell reads only ~/.profile.
      assert.equal(resolveIn(root, ["sh", "-lc"]), command, "sh login shell");
      // A non-interactive shell reads no startup file, which is why agents use the playbook's discovery check.
      assert.equal(resolveIn(root, ["bash", "-c"]), null);
    },
  );

  it(
    "quotes custom folders, follows the user's shell and leaves files it must not edit unchanged",
    { skip: process.platform === "win32" },
    (t) => {
      const { root, stdout, stderr } = exercise(
        t,
        `
import shutil
tools.args.shell_config = True
os.environ["PATH"] = "/usr/bin:/bin"
profile = tools.HOME / ".profile"
tools.bindir = tools.HOME / "my tools" / "bin"
tools.main()
assert '"$HOME/my tools/bin"' in profile.read_text()
tools.bindir = tools.HOME / "other $bin"
tools.main()
text = profile.read_text()
assert text.count(tools.BLOCK[0]) == 1 and '"$HOME/other \\\\$bin"' in text and "my tools" not in text, text
os.environ["SHELL"] = "/usr/bin/zsh"
tools.main()
assert '"$HOME/other \\\\$bin"' in (tools.HOME / ".zshenv").read_text()
os.environ["SHELL"] = "/usr/bin/fish"
tools.main()
fish = (tools.HOME / ".config/fish/conf.d/browser-tools-path.fish").read_text()
assert 'if not contains -- "$HOME/other \\\\$bin" $PATH' in fish, fish
os.environ["SHELL"] = "/bin/bash"
dotfiles = tools.HOME / "dotfiles"
dotfiles.mkdir()
(dotfiles / "bashrc").write_text("# managed elsewhere\\n")
(tools.HOME / ".bashrc").unlink()
(tools.HOME / ".bashrc").symlink_to(dotfiles / "bashrc")
zshenv = tools.HOME / ".zshenv"
zshenv.write_text(zshenv.read_text() + tools.BLOCK[0] + "\\n")
startup = [p for p in tools.HOME.rglob("*") if p.is_file() and "venv" not in p.parts and "browsers" not in p.parts]
kept = {p: p.read_bytes() for p in startup}
tools.main()
outside = tools.HOME.parent / (tools.HOME.name + " outside")
try:
    tools.bindir = outside
    tools.main()
    tools.args.shell_config = False
    tools.bindir = tools.HOME / "third"
    tools.main()
finally:
    shutil.rmtree(outside, ignore_errors=True)
assert {p: p.read_bytes() for p in startup} == kept
assert (tools.HOME / ".bashrc").is_symlink()
`,
      );
      assert.match(
        stderr,
        /\.bashrc unchanged because it is a link, perhaps from a dotfile manager\. Add these lines/u,
      );
      assert.match(
        stderr,
        /\.zshenv unchanged because its browser-tools PATH markers are incomplete or repeated/u,
      );
      assert.match(stdout, /outside your home folder\./u);
      assert.match(
        stdout,
        /Shell startup files were left unchanged \(--no-shell-config\)\./u,
      );
      assert.match(stdout, /run: export PATH='[^']+ outside':"\$PATH"/u);
      assert.equal(
        resolveIn(root, ["bash", "-lc"]),
        join(root, "other $bin", "browser-use"),
      );
      const zsh = spawnSync(
        "sh",
        ["-c", '. "$HOME/.zshenv" && command -v browser-use'],
        {
          encoding: "utf8",
          env: { HOME: root, PATH: "/usr/bin:/bin" },
        },
      );
      assert.equal(
        zsh.stdout.trim(),
        join(root, "other $bin", "browser-use"),
        zsh.stderr,
      );
    },
  );

  // --check must change nothing and run no startup file, and its result must say which of four states applies.
  it(
    "checks missing, broken, conflicting and off-PATH installs without running or changing any file",
    { skip: process.platform === "win32" },
    (t) => {
      const { root, stdout } = exercise(
        t,
        `
tools.args.mode = "check"
def tree():
    found = {}
    for folder, dirs, files in os.walk(tools.HOME):
        for name in dirs + files:
            path = Path(folder) / name
            info = path.lstat()
            found[str(path)] = (info.st_mtime_ns, path.read_bytes() if path.is_file() else None)
    return found
def outcome():
    try:
        tools.main()
    except tools.Problem as error:
        return error.code, str(error)
    return 0, ""
(tools.HOME / ".profile").write_text('touch "$HOME/profile-ran"\\n')
code, message = outcome()
assert code == 1 and "missing from PATH and" in message, message
tools.args.mode = "auto"
tools.main()
tools.args.mode = "check"
os.environ["PATH"] = "/usr/bin:/bin"
before = tree()
code, message = outcome()
assert code == 5 and "work, but" in message and "not on this shell's PATH" in message, message
assert "Call them by full path" in message and "export PATH=" in message, message
tools.probe = lambda *a, **kw: (_ for _ in ()).throw(tools.Problem("Failed headless Chromium launch."))
code, message = outcome()
assert code == 1 and "Chromium" in message and tools.REPAIR_HINT in message, message
other = tools.HOME / "other"
other.mkdir()
(other / "browser-use").write_text("#!/bin/sh\\n")
(other / "browser-use").chmod(0o755)
os.environ["PATH"] = f"{other}:/usr/bin:/bin"
code, message = outcome()
assert code == 3 and "another install comes first on PATH" in message, message
(other / "browser-use").unlink()
other.rmdir()
assert tree() == before
assert not (tools.HOME / "profile-ran").exists()
`,
      );
      assert.match(
        stdout,
        /browser-use: .+ \(not reachable by name: its folder is not on PATH\)/u,
      );
      assert.match(stdout, /Provider: standalone\. Command folder: /u);
      assert.match(
        stdout,
        /\.profile \(login shells\): does not add the command folder/u,
      );
      assert.ok(!existsSync(join(root, "profile-ran")));
    },
  );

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
    return (*tools.PINS, "ready") if cli.parent.parent.name != old.decode().strip() and cli.parent != tools.bindir else ("1.0.0", "1.0.0", "ready")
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

  // Older installers delete the whole base folder when they find its pyvenv.cfg, so the legacy venv must go once the
  // switch is verified, and a failed switch or post-cleanup check must keep it for the rollback.
  it("removes the legacy venv only after the switch, cleanup and recheck all pass", (t) => {
    exercise(
      t,
      `
tools.base.mkdir()
sentinel = tools.base / "pyvenv.cfg"
sentinel.write_text("home = fixture")
(tools.base / "lib/packages").mkdir(parents=True)
(tools.base / "lib/packages/package.py").write_text("old")
old_bin = "Scripts" if tools.WINDOWS else "bin"
(tools.base / old_bin).mkdir()
(tools.base / old_bin / "old-command").write_text("old")
if not tools.WINDOWS:
    (tools.base / "lib64").symlink_to("lib")
    (tools.base / "lib/elsewhere").symlink_to(tools.bindir)
# Python 3.13 venvs write this file, and pip can add a share folder.
(tools.base / ".gitignore").write_text("# Created by venv; see https://docs.python.org/3/library/venv.html\\n*\\n")
(tools.base / "share").mkdir()
keep = tools.base / "notes.txt"
keep.write_text("keep")
cache = Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"])
(cache / ".links").mkdir(parents=True)
for name in tools.NAMES:
    path = tools.bindir / name
    path.write_bytes(tools.legacy_wrapper(name))
    path.chmod(0o755)
failing = {"publish", "recheck"}
cleaned = []
real_remove = tools.remove_replaced_browsers
def remove(replaced, active):
    cleaned.append(replaced)
    return real_remove(replaced, active)
tools.remove_replaced_browsers = remove
def legacy_probe(cli, python):
    if cli.parent.parent == tools.base or (cli.parent == tools.bindir and not tools.pointer.exists()):
        return ("0.13.14", "1.65.3", "ready")
    if cli.parent == tools.bindir:
        stage = "recheck" if cleaned else "publish"
        if stage in failing:
            failing.discard(stage)
            raise tools.Problem(stage + " probe failed")
    return (*tools.PINS, "ready")
tools.probe = legacy_probe
for expected in ("publish probe failed", "recheck probe failed", None):
    cleaned.clear()
    try:
        tools.main()
    except tools.Problem as error:
        assert expected and expected in str(error), error
    else:
        assert expected is None, "a failing check passed"
    receipt = tools.base / ".pending-legacy"
    assert receipt.exists() == (expected == "recheck probe failed")
    if expected == "recheck probe failed":
        saved = sentinel.with_name("old-config")
        sentinel.rename(saved)
        sentinel.write_text("replacement")
        tools.main()
        assert receipt.is_file() and sentinel.read_text() == "replacement" and len(cleaned) == 1
        saved.replace(sentinel)
    for name in ("pyvenv.cfg", "lib", "lib/packages/package.py", old_bin + "/old-command", ".gitignore", "share"):
        assert (tools.base / name).exists() == (expected is not None), (name, expected)
assert tools.pointer.is_file() and keep.read_text() == "keep"
assert not (tools.base / "lib64").is_symlink()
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

  it("retains any release containing the configured Chromium cache", (t) => {
    exercise(
      t,
      String.raw`
tools.main()
active = tools.base / tools.pointer.read_text().strip()
for native in (False, True):
    folder = (tools.DEV if native else tools.base) / "release.retired"
    cache = folder / "custom cache"
    cache.mkdir(parents=True)
    browser = cache / "chromium"
    browser.write_text("still required")
    if native:
        (folder / ".forge-pair-v1").write_text("3.12\n1.0.12\n1.66.1\n")
        (folder / "pyvenv.cfg").touch()
    else:
        (folder / ".goat-flow-owner").write_text(tools.MARKER)
    for location in (str(cache), str(tools.HOME / "other-cache")):
        os.environ["PLAYWRIGHT_BROWSERS_PATH"] = location
        if native:
            tools.prune_native(tools.DEV, set())
        else:
            tools.prune({active.name})
        assert browser.is_file() == (location == str(cache)), location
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
    return (*tools.PINS, "ready") if fresh else ("1.0.0", "1.0.0", "ready")
tools.probe = versions
tools.args.mode = "upgrade"
releases = []
for _ in range(3):
    tools.update(tools.active_environment(tools.discover()[1]))
    releases.append(tools.pointer.read_text().strip())
    present = sorted(p.name for p in tools.base.glob("release.*"))
    assert present == sorted(releases[-2:]), present
    assert not (tools.base / "pyvenv.cfg").exists() and not layout.exists()
assert (tools.base / "keep.txt").read_text() == "fixture"
`,
    );
  });

  // Every switch must delete the browser builds only the replaced release used, keep builds that the new release or
  // another tool shares, and never fail the switch itself. The stand-in follows Playwright 1.66's cache rules: a
  // .links file names a package, the package lists its builds, and cleanup deletes builds no live link lists.
  it("removes the replaced release's browsers under Playwright's lock after each switch", (t) => {
    const result = exercise(
      t,
      `
cache = Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"])
links = cache / ".links"
links.mkdir(parents=True)
def package(env):
    return env / ("Lib" if os.name == "nt" else "lib") / "site-packages/playwright/driver/package"
def register(name, pkg, builds):
    pkg.mkdir(parents=True, exist_ok=True)
    (pkg / "browsers").write_text(" ".join(builds))
    (links / name).write_text(str(pkg))
register("other", tools.root.parent / "other-tool" / "package", ["chromium-shared"])
(cache / "chromium-shared").mkdir()
plan = ["chromium-a", "chromium-shared", "chromium-shared", "chromium-d"]
seen = set()
def versions(cli, python, **kwargs):
    # An environment reports the pins only during its build, so every update replaces it.
    if cli.parent == tools.bindir:
        return (*tools.PINS, "ready")
    env = cli.parent.parent
    fresh = env not in seen
    seen.add(env)
    return (*tools.PINS, "ready") if fresh else ("1.0.0", "1.0.0", "ready")
tools.probe = versions
failing = False
cleanups = []
def playwright(cmd, label, *args, **kwargs):
    calls.append([str(arg) for arg in cmd])
    if cmd[-2:] != ["install", "chromium"]:
        return
    env = Path(cmd[0]).parent.parent
    assert kwargs["env"]["PLAYWRIGHT_BROWSERS_PATH"] == str(cache)
    if kwargs["env"].get("PLAYWRIGHT_SKIP_BROWSER_GC"):
        register(env.name, package(env), [plan[step]])
        (cache / plan[step]).mkdir(exist_ok=True)
        return
    cleanups.append(env)
    if failing:
        raise tools.Problem("gc exit 1")
    register(env.name, package(env), (package(env) / "browsers").read_text().split())
    used = set()
    for link in list(links.iterdir()):
        listed = Path(link.read_text()) / "browsers"
        if listed.is_file():
            used |= set(listed.read_text().split())
        else:
            link.unlink()
    for build in cache.iterdir():
        if build.name != ".links" and build.name not in used:
            build.rmdir()
tools.run = playwright
for step in range(4):
    failing = step == 3
    replaced = tools.active_environment(tools.discover()[1])
    before = tools.pointer.read_text() if replaced else None
    tools.update(replaced)
    assert tools.pointer.read_text() != before
    if replaced:
        assert cleanups[-1] == tools.base / tools.pointer.read_text().strip(), "the active release must run the cleanup"
        assert all(Path(link.read_text()) != package(replaced) for link in links.iterdir())
assert len(cleanups) == 3
assert sorted(p.name for p in cache.iterdir() if p.name != ".links") == ["chromium-d", "chromium-shared"]
assert (links / "other").is_file()
`,
    );
    assert.match(
      result.stdout,
      /Removed old Playwright browsers: chromium-a\.\n/u,
    );
    assert.match(
      result.stderr,
      /Could not remove old Playwright browsers now\. gc exit 1/u,
    );
  });

  // Most people run the installer without flags, so a plain run must move a working install to the pins.
  it("moves a working install to the pins by default and only reports it under --check", (t) => {
    const result = exercise(
      t,
      `
tools.main()
old = tools.pointer.read_text().strip()
def stale(cli, python, **kwargs):
    # The first release reports older versions, like an install from an earlier checkout.
    env = tools.pointer.read_text().strip() if cli.parent == tools.bindir else cli.parent.parent.name
    return ("1.0.0", "1.0.0", "ready") if env == old else (*tools.PINS, "ready")
tools.probe = stale
tools.args.mode = "check"
tools.main()
assert tools.pointer.read_text().strip() == old
tools.args.mode = "repair"
tools.main()
assert tools.pointer.read_text().strip() == old, "repair must keep a working older release"
tools.args.mode = "auto"
tools.main()
new = tools.pointer.read_text().strip()
assert new != old
calls.clear()
tools.main()
assert not calls and tools.pointer.read_text().strip() == new
`,
    );
    assert.match(
      result.stdout,
      /Run the installer without -Check or --check to move to the pinned versions\./u,
    );
    assert.match(result.stdout, /Upgrading to browser-use .+ and Playwright /u);
  });

  // Each pin is a minimum. An older installer checkout must not churn a newer install, and a rebuild for one stale or
  // broken package must keep the other package's newer version, even when only pip's records can say what it was.
  it("treats each pin as a minimum per package and never downgrades", (t) => {
    exercise(
      t,
      `
import re
tools.main()
first = tools.pointer.read_text()
real_pins = tools.PINS
tools.PINS = ("1.0.11", "1.66.0")
for _ in range(2):
    calls.clear()
    tools.main()
    assert not calls and tools.pointer.read_text() == first, calls
tools.PINS = real_pins
requested = {}
def install(cmd, *args, **kwargs):
    calls.append([str(arg) for arg in cmd])
    if "pip" in cmd and "install" in cmd:
        env = Path(cmd[0]).parent.parent
        requested[env] = tuple(re.sub(r".*==", "", str(arg)) for arg in cmd[-2:])
tools.run = install
state = {"installed": ("1.0.13", "1.66.0")}
def versions(cli, python, **kwargs):
    env = cli.parent.parent if cli.parent != tools.bindir else tools.base / tools.pointer.read_text().strip()
    if env in requested:
        return (*requested[env], "ready")
    if state["installed"] is None:
        raise tools.Problem("broken interpreter")
    return (*state["installed"], "ready")
tools.probe = versions
tools.main()
assert list(requested.values())[-1] == ("1.0.13", real_pins[1]), requested
broken = tools.base / tools.pointer.read_text().strip()
site = broken / ("Lib" if os.name == "nt" else "lib/python3.12") / "site-packages"
for folder in ("browser_use-1.0.14.dist-info", "playwright-1.65.0.dist-info"):
    (site / folder).mkdir(parents=True)
requested.pop(broken)
state["installed"] = None
tools.args.mode = "repair"
tools.main()
assert list(requested.values())[-1] == ("1.0.14", real_pins[1]), requested
`,
    );
  });

  it("refuses sudo, another layout's selector and foreign launchers with steps that name no project", (t) => {
    const result = exercise(
      t,
      `
problems = []
def attempt():
    try:
        tools.main()
    except tools.Problem as error:
        problems.append((error.code, str(error)))
    else:
        sys.exit("an unsafe state passed")
if os.name != "nt":
    os.environ["SUDO_USER"] = "someone"
    with patch.object(tools.os, "geteuid", return_value=0):
        attempt()
    del os.environ["SUDO_USER"]
    assert problems[-1][0] == 2 and "without sudo" in problems[-1][1]
    assert not tools.base.exists() and not list(tools.bindir.iterdir())
tools.base.mkdir()
(tools.base / "current").symlink_to(tools.base) if os.name != "nt" else (tools.base / "current").mkdir()
attempt()
assert problems[-1][0] == 4 and "'current' entry" in problems[-1][1]
assert not tools.pointer.exists()
(tools.base / "current").unlink() if os.name != "nt" else (tools.base / "current").rmdir()
cli = tools.bindir / "browser-use"
cli.write_text("#!/usr/bin/env bash\\n# " + tools.MARKER + "\\nexec /elsewhere/browser-use \\"$@\\"\\n")
attempt()
assert problems[-1][0] == 3 and "another copy or version of the installer" in problems[-1][1]
assert "installer that created them" in problems[-1][1] and "move both commands" in problems[-1][1]
for code, message in problems:
    print(message)
`,
    );
    assert.doesNotMatch(result.stdout, /goat-flow|DevGoat/iu);
  });

  it(
    "keeps the relative symlink, owner and original wrappers through repair and upgrade",
    { skip: process.platform === "win32" },
    (t) => {
      exercise(
        t,
        String.raw`
tools.pointer = tools.base / "current"
env = tools.base / "release.original"
env.mkdir(parents=True)
marker = env / ".example-owner"
marker.write_text("Example standalone browser tools")
tools.pointer.symlink_to(env.name)
for name in tools.NAMES:
    launcher = tools.bindir / name
    launcher.write_bytes(tools.wrapper(name))
    launcher.chmod(0o755)
initial = {p: (p.stat().st_ino, p.read_bytes()) for p in tools.bindir.iterdir()}
def versions(cli, python, **kwargs):
    active = tools.pointer.resolve() if cli.parent == tools.bindir else cli.parent.parent
    return ("1.0.11", "1.66.1", "ready") if active == env else (*tools.PINS, "ready")
tools.probe = versions
for mode in ("check", "repair"):
    tools.args.mode = mode
    tools.main()
    assert tools.pointer.resolve() == env and not calls
tools.args.mode = "auto"
tools.main()
assert tools.pointer.is_symlink() and tools.pointer.resolve() != env
assert (tools.pointer / marker.name).read_bytes() == marker.read_bytes()
assert not (tools.base / "current.txt").exists()
assert initial == {p: (p.stat().st_ino, p.read_bytes()) for p in tools.bindir.iterdir()}
(tools.base / "current.txt").write_text(env.name + "\n")
try:
    tools.main()
except tools.Problem as error:
    assert error.code == 4
else:
    sys.exit("conflicting selectors accepted")
`,
      );
    },
  );

  it(
    "serializes first installs, rejects incomplete native tools and checks both old launchers",
    { skip: process.platform === "win32" },
    (t) => {
      exercise(
        t,
        String.raw`
def refused():
    try:
        tools.main()
    except tools.Problem as error:
        assert error.code == 3, error
        return
    sys.exit("another install was overwritten")
with tools.directory_lock(tools.HOME):
    refused()
tools.DEV.mkdir(parents=True)
refused()
tools.args.mode = "check"
refused()
assert not calls and not tools.base.exists()
for short in (True, False):
    for name in tools.NAMES:
        launcher = tools.bindir / name
        launcher.write_bytes(tools.legacy_wrapper(name, short))
        assert tools.owner(launcher) == "standalone"
`,
      );
    },
  );

  it(
    "repairs either standalone selector beside an empty Forge folder and respects a busy lock",
    { skip: process.platform === "win32" },
    (t) => {
      for (const selector of ["current", "current.txt"]) {
        exercise(
          t,
          `
tools.DEV.mkdir(parents=True)
tools.pointer = tools.base / "${selector}"
release = tools.base / "release.verified"
release.mkdir(parents=True)
if tools.pointer.name == "current":
    (release / ".example-owner").write_text("Example standalone browser tools")
    tools.pointer.symlink_to(release.name)
else:
    (release / ".goat-flow-owner").write_text(tools.MARKER)
    (tools.base / ".install.lock").touch()
    tools.pointer.write_text(release.name + "\\n")
tools.args.mode = "repair"
def conflict():
    try:
        tools.main()
    except tools.Problem as error:
        assert error.code == 3, error
    else:
        sys.exit("expected a conflict")
    assert not any((tools.bindir / name).exists() for name in tools.NAMES)
with tools.install_lock():
    conflict()
native = tools.DEV / "pyvenv.cfg"
native.touch()
conflict()
native.unlink()
tools.main()
assert tools.active_environment(tools.discover()[1]) == release
assert all((tools.bindir / n).read_bytes() == tools.wrapper(n) for n in tools.NAMES)
assert not calls and not any(tools.DEV.iterdir())
`,
        );
      }
    },
  );

  it(
    "upgrades a complete native pair on a plain run and rolls back a failed publication",
    { skip: process.platform !== "linux" },
    (t) => {
      exercise(
        t,
        String.raw`
tools.bindir = tools.HOME / ".local/bin"
tools.bindir.mkdir(parents=True)
os.environ["PATH"] = str(tools.bindir) + os.pathsep + os.environ["PATH"]
os.environ.pop("XDG_CACHE_HOME", None)
env = tools.DEV / "release.initial"
env.mkdir(parents=True)
(env / "pyvenv.cfg").touch()
selector = tools.DEV / "current"
selector.symlink_to(env.name)
policy = env / ".forge-pair-v1"
cli = tools.bindir / tools.CLI
py = tools.bindir / tools.PYTHON
chrome = tools.bindir / "devgoat-headless-chrome"
cli.write_text('#!/usr/bin/env bash\nset -e\nexport BH_CHROME_PATH="$HOME/.local/bin/devgoat-headless-chrome"\n'
               '# devgoat-browser-use-wrapper\nexec "$HOME/.local/share/devgoat/browser-tools/release.initial/bin/browser-use" "$@"\n')
chrome.write_bytes(tools.FORGE_CHROME)
quoted = lambda path: str(path).replace(" ", "\\ ")
py.write_text(tools.FORGE_PYTHON.replace("@CACHE@", quoted(tools.HOME / ".cache/ms-playwright"))
              .replace("@PYTHON@", quoted(selector / "bin/python")))
for p in (cli, py, chrome):
    p.chmod(0o755)
initial = {p: p.read_bytes() for p in (cli, py, chrome)}
fail = True
def versions(command, python, external=False):
    if external and selector.resolve() == env:
        return ("1.0.20", "1.66.0", "ready")
    if external and fail:
        raise tools.Problem("publication probe")
    return ("1.0.20", tools.PINS[1], "ready")
tools.probe = versions
policy.write_text("partial\n")
tools.main()
assert not calls and not tools.forge_pair()
policy.write_text("3.12\n1.0.12\n1.66.0\n")
cli.write_bytes(initial[cli].replace(b"release.initial", b"release.split"))
tools.main()
assert not calls and not tools.forge_pair()
cli.write_bytes(initial[cli])
def build(candidate, versions, interpreter):
    assert versions == ("1.0.20", tools.PINS[1])
    (candidate / "pyvenv.cfg").touch()
tools.build = build
with patch.object(tools.Path, "is_file", lambda p, real=tools.Path.is_file:
                  True if str(p) == "/usr/bin/python3.12" else real(p)), \
     patch.object(tools.os, "access", lambda p, mode, real=tools.os.access:
                  True if str(p) == "/usr/bin/python3.12" else real(p, mode)):
    try:
        tools.main()
    except tools.Problem as error:
        assert "publication probe" in str(error), error
    else:
        sys.exit("failed publication accepted")
    assert selector.resolve() == env and list(tools.DEV.glob("release.*")) == [env]
    assert {p: p.read_bytes() for p in initial} == initial
    fail = False
    expired = tools.DEV / "release.expired"
    unknown = tools.DEV / "release.unknown"
    for folder in (expired, unknown):
        folder.mkdir()
        (folder / "pyvenv.cfg").touch()
    (expired / ".forge-pair-v1").write_bytes(policy.read_bytes())
    tools.main()
    assert not expired.exists() and unknown.exists() and env.exists()
assert selector.resolve() != env and selector.resolve().name in cli.read_text()
assert py.read_bytes() == initial[py] and chrome.read_bytes() == initial[chrome]
assert tools.forge_pair() and not tools.base.exists()
`,
      );
    },
  );

  it(
    "reports the actual Windows shim ahead of a healthy Linux pair without reinstalling",
    { skip: process.platform !== "linux" },
    (t) => {
      exercise(
        t,
        String.raw`
tools.main()
original = tools.pointer.read_bytes()
windows = tools.HOME / "Windows commands"
windows.mkdir()
for name, exe in ((tools.CLI, "browser-use"), (tools.PYTHON, "python")):
    path = windows / name
    path.write_text("#!/usr/bin/env bash\n# " + tools.MARKER + "\nset -e\nbase='C:/Some User/tools'\n"
                    + tools.TEXT_SELECTOR + f'\nexec "$base/Scripts/{exe}.exe" "$@"\n')
    path.chmod(0o755)
os.environ["PATH"] = str(windows) + os.pathsep + os.environ["PATH"]
tools.args.mode = "check"
calls.clear()
try:
    tools.main()
except tools.Problem as error:
    assert error.code == 5 and str(windows) in str(error) and "export PATH=" in str(error), error
else:
    sys.exit("the Windows shim is first, but check reported the Linux pair ready")
tools.args.mode = "auto"
tools.main()
assert tools.pointer.read_bytes() == original and not calls
`,
      );
    },
  );

  it(
    "recovers a custom environment from the CLI when its Python launcher is missing",
    { skip: process.platform === "win32" },
    (t) => {
      exercise(
        t,
        String.raw`
tools.main()
original = tools.pointer.read_bytes()
(tools.bindir / tools.PYTHON).unlink()
for key in ("BROWSER_TOOLS_HOME", "BROWSER_TOOLS_VENV"):
    os.environ.pop(key, None)
assert tools.select_base(tools.HOME / "other") == tools.base, "lost the CLI's custom base"
tools.args.mode = "repair"
calls.clear()
tools.main()
assert tools.pointer.read_bytes() == original and not calls
assert (tools.bindir / tools.PYTHON).read_bytes() == tools.wrapper(tools.PYTHON)
`,
      );
    },
  );

  it("retries deferred Chromium cleanup on reuse without replacing the working pair", (t) => {
    exercise(
      t,
      String.raw`
tools.main()
previous = tools.base / tools.pointer.read_text().strip()
cache = Path(os.environ["PLAYWRIGHT_BROWSERS_PATH"])
links = cache / ".links"
links.mkdir(parents=True)
package = previous / ("Lib" if os.name == "nt" else "lib") / "site-packages/playwright/driver/package"
package.mkdir(parents=True)
registration = links / "previous"
registration.write_text(str(package))
lock = cache / "__dirlock"
lock.mkdir()
def versions(cli, python, **kwargs):
    env = tools.base / tools.pointer.read_text().strip() if cli.parent == tools.bindir else cli.parent.parent
    return ("1.0.0", "1.66.0", "ready") if env == previous else (*tools.PINS, "ready")
tools.probe = versions
tools.main()
active = tools.pointer.read_bytes()
assert active.decode().strip() != previous.name and registration.is_file()
lock.rmdir()
calls.clear()
tools.args.mode = "check"
tools.main()
assert not calls and registration.is_file()
tools.args.mode = "auto"
tools.main()
assert not registration.exists(), "previous release is still registered after retry"
assert len(calls) == 1 and calls[0][-2:] == ["install", "chromium"]
assert tools.pointer.read_bytes() == active
tools.main()
assert len(calls) == 1, "cleanup repeated after success"
`,
    );
  });

  // An unversioned native install stays with Forge.
  it(
    "checks DevGoat's own Chromium folder, reports its versions against the minimum and leaves its files alone",
    { skip: process.platform === "win32" },
    (t) => {
      const result = exercise(
        t,
        `
tools.bindir = tools.HOME / ".local/bin"
tools.bindir.mkdir(parents=True)
os.environ["PATH"] = str(tools.bindir) + os.pathsep + os.environ["PATH"]
dev = tools.DEV / "bin"
cli = tools.bindir / "browser-use"
cli.write_text('#!/usr/bin/env bash\\nset -e\\nexport BH_CHROME_PATH="$HOME/.local/bin/devgoat-headless-chrome"\\n'
               'exec "$HOME/.local/share/devgoat/browser-tools/bin/browser-use" "$@"\\n')
python = tools.bindir / "browser-use-python"
# DevGoat writes both paths with printf %q, which escapes the fixture home's space with a backslash.
quoted = lambda path: str(path).replace(" ", "\\\\ ")
python.write_text("\\n".join(["#!/usr/bin/env bash", "# devgoat-browser-use-python-wrapper: managed",
    "# Creates no files or directories", 'if [ -z "\${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then',
    f"  export PLAYWRIGHT_BROWSERS_PATH={quoted(tools.HOME / '.cache/ms-playwright')}", "fi",
    f'exec {quoted(dev / "python")} "$@"']) + "\\n")
for path in (cli, python):
    path.chmod(0o755)
before = {p: p.read_bytes() for p in (cli, python)}
for installed in (("1.0.11", "1.66.1"), ("1.0.13", "1.66.1")):
    tools.probe = lambda *a, installed=installed, **kw: (*installed, "ready")
    tools.main()
tools.probe = lambda *a, **kw: ("unknown", "1.66.1", "ready")
for mode, code in (("check", 1), ("auto", 6), ("upgrade", 6)):
    tools.args.mode = mode
    try:
        tools.main()
    except tools.Problem as error:
        assert error.code == code and "Could not verify" in str(error), error
    else:
        sys.exit("unverified version reported as ready")
assert tools.native_cli_version(cli) is None
(tools.DEV / "lib/python3.12/site-packages/browser_use-1.0.20.dist-info").mkdir(parents=True)
(tools.DEV / "pyvenv.cfg").touch()
assert tools.native_cli_version(cli) == "1.0.20"
# The installed wrapper records its Chromium folder, so a shell with another cache setting must not redirect the check.
dev.mkdir()
(dev / "browser-use").write_text("""#!/bin/sh
echo "browser-use 1.0.13 accepts browser-use <<'PY' and page_info()"
""")
(dev / "python").write_text("""#!/bin/sh
printf %s "$PLAYWRIGHT_BROWSERS_PATH" > "$HOME/checked"
echo PACKAGES 1.0.13 1.66.1
echo GIF=ready
""")
for path in dev.iterdir():
    path.chmod(0o755)
tools.subprocess.run, tools.probe, tools.args.mode = real_subprocess_run, real_probe, "check"
chosen = os.environ.pop("PLAYWRIGHT_BROWSERS_PATH")
os.environ["XDG_CACHE_HOME"] = str(tools.HOME / "moved")
tools.main()
checked = (tools.HOME / "checked").read_text()
assert checked == str(tools.HOME / ".cache/ms-playwright"), checked
os.environ["PLAYWRIGHT_BROWSERS_PATH"] = chosen
tools.main()
assert (tools.HOME / "checked").read_text() == chosen
assert {p: p.read_bytes() for p in (cli, python)} == before
assert not tools.base.exists() and not calls
`,
      );
      assert.match(
        result.stdout,
        /These are older than this installer's minimum versions.+Update tools/u,
      );
      assert.match(
        result.stdout,
        /These meet this installer's minimum versions.+Nothing to update\./u,
      );
    },
  );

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
