/** Exercises the browser installer as releases switch, upgrade, or reuse a browser cache. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { exerciseBrowserInstaller as exercise } from "./install-browser-tools.helpers.js";

describe("install-browser-tools release maintenance", () => {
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
      /Removed old Playwright browsers: chromium-a\.\r?\n/u,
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
receipt = tools.base / active.decode().strip() / tools.PENDING_GC
saved = receipt.read_bytes()
assert saved.count(b"\n") == 2 and b"\r" not in saved
receipt.write_bytes(saved.replace(b"\n", b"\r\n"))  # Resume an older Windows installation.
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
});
