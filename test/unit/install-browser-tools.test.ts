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
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  createBrowserInstallerFixture as fixture,
  exerciseBrowserInstaller as exercise,
  installerPath,
} from "./install-browser-tools.helpers.js";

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
            USERPROFILE: homePath,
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
folder = tools.HOME / ".local/bin"
for line in ('PATH="$HOME/.local/bin:$PATH" # tools', "path+=(~/.local/bin)", "fish_add_path ~/.local/bin"):
    assert tools.mentions(line, folder), line
for line in ('export PYTHONPATH="$HOME/.local/bin"', 'PATH="/usr/bin:$PATH" # TODO add $HOME/.local/bin'):
    assert not tools.mentions(line, folder), line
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

  // Root can write a read-only file, so only an ordinary user sees this failure.
  it(
    "finishes past a read-only startup file and never writes through a linked folder",
    { skip: process.platform === "win32" || process.getuid?.() === 0 },
    (t) => {
      const { stderr } = exercise(
        t,
        `
tools.args.shell_config = True
os.environ["SHELL"] = "/usr/bin/fish"
dotfiles = tools.HOME / "dotfiles"
(dotfiles / "fish").mkdir(parents=True)
(tools.HOME / ".config").symlink_to(dotfiles)
profile, bashrc = tools.HOME / ".profile", tools.HOME / ".bashrc"
profile.write_text("# mine\\n")
profile.chmod(0o444)
bashrc.write_text("# mine\\n")
tools.main()
assert profile.read_text() == "# mine\\n"
assert tools.BLOCK[0] in bashrc.read_text()
assert not any((dotfiles / "fish").iterdir())
import contextlib, io
(dotfiles / "fish/conf.d").mkdir()
(dotfiles / "fish/conf.d/browser-tools-path.fish").write_text(tools.startup_block(tools.bindir, "fish"))
with contextlib.redirect_stderr(io.StringIO()) as again:
    tools.main()
assert "browser-tools-path.fish" not in again.getvalue(), again.getvalue()
`,
      );
      assert.match(
        stderr,
        /\.profile unchanged \(PermissionError\)\. Add these lines/u,
      );
      assert.match(
        stderr,
        /browser-tools-path\.fish unchanged because its folder leads somewhere else/u,
      );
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
        (folder / ".forge-pair-v1").write_bytes(b"3.12\n1.0.12\n1.66.1\n")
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
