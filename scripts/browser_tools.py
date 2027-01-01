"""Shared installer for Bash and PowerShell. Only the probe needs third-party packages."""

import argparse
import contextlib
import ctypes
import importlib.util
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile

PINS = ("1.0.12", "1.66.1")  # browser-use, playwright
CLI, PYTHON = "browser-use", "browser-use-python"
MARKER = "goatflow-browser-tools-wrapper"
WINDOWS = os.name == "nt"
HOME = Path.home().resolve()
# A single-file distribution supplies its Bash script name before the options.
ENTRY = Path(sys.argv.pop(1) if __file__ == "<stdin>" else __file__).resolve()
REPO = ENTRY.parents[1] if ENTRY.parent.name == "scripts" else ENTRY.parent
TEXT_SELECTOR = 'if [[ -f "$base/current.txt" ]]; then read -r release < "$base/current.txt"; base="$base/$release"; fi'
LINK_SELECTOR = 'if [[ -L "$base/current" ]]; then base="$base/current"; fi'
DEV = HOME / ".local/share/devgoat/browser-tools"
DEV_HINT = ("DevGoat manages these commands. Enable browser-use and Python Playwright + Chromium "
            "under Stacks & Tools > Browser Automation, save, then run Update tools and System Check.")
REPAIR_HINT = "Run -Repair on Windows or --repair on Unix."
FOREIGN_HINT = ("Nothing was changed. Update or repair these commands with the installer that created them. "
                "To use this installer instead, move both commands out of that folder and run it again.")
PACKAGES = ("browser-use", "Playwright")
# One marked block per shell startup file. The markers let a later run find, update or leave its own block.
BLOCK = ("# >>> browser-tools PATH >>>", "# <<< browser-tools PATH <<<")
SUFFIX = ".cmd" if WINDOWS else ""
NAMES = (CLI, PYTHON) + ((CLI + SUFFIX, PYTHON + SUFFIX) if WINDOWS else ())
# What python -m venv creates. A migrated venv keeps these beside current.txt until they are pruned.
VENV_LAYOUT = ("Include", "Lib", "Scripts") if WINDOWS else ("bin", "include", "lib", "lib64")
LOGS = None  # Private folder for package output, created by the first run() call


class Problem(Exception):
    def __init__(self, message, code=1):
        super().__init__(message)
        self.code = code


def options():
    parser = argparse.ArgumentParser(allow_abbrev=False)
    modes = parser.add_mutually_exclusive_group()
    for mode in ("check", "repair", "upgrade"):
        modes.add_argument("--" + mode, dest="mode", action="store_const", const=mode)
    deps = parser.add_mutually_exclusive_group()
    deps.add_argument("--with-system-deps", dest="deps", action="store_true")
    deps.add_argument("--no-system-deps", dest="deps", action="store_false")
    parser.add_argument("--require-gif", action="store_true")
    parser.add_argument("--no-modify-path", "--no-shell-config", dest="shell_config", action="store_false")
    parser.set_defaults(mode="auto", deps=None)
    args = parser.parse_args()
    if args.mode == "check" and args.deps:
        parser.error("--check cannot install system dependencies")
    args.install_recording = args.deps is True or args.mode == "repair" or args.require_gif
    if args.deps is None:
        args.deps = WINDOWS or "microsoft" in os.uname().release.lower() or "WSL_DISTRO_NAME" in os.environ
    args.deps = args.deps and args.mode != "check"
    return args


def location(name, default):
    value = os.environ.get(name) or str(default)
    if any(c in value for c in "\r\n") or (WINDOWS and any(c in value for c in '%"')):
        raise Problem(f"Invalid directory in {name}.", 4)
    if not Path(value).is_absolute() or ".." in Path(value).parts:
        raise Problem(f"{name} must be a safe absolute path.", 4)
    return Path(value)


def cache_dir():
    override = os.environ.get("PLAYWRIGHT_BROWSERS_PATH")
    if override:
        return "0" if override == "0" else os.path.abspath(override)
    if WINDOWS:
        parent = Path(os.environ["LOCALAPPDATA"])
    elif sys.platform == "darwin":
        parent = HOME / "Library/Caches"
    else:
        parent = Path(os.environ.get("XDG_CACHE_HOME") or HOME / ".cache")
    return str(parent / "ms-playwright")


def final(version):
    """Return the numeric parts of a final release, or None for a prerelease or text that is not a version."""
    return tuple(map(int, version.split("."))) if re.fullmatch(r"\d+(\.\d+)*", version or "") else None


def older(left, right):
    """Return whether final release `left` is older than `right`. A missing part counts as zero."""
    width = max(len(left), len(right))
    return left + (0,) * (width - len(left)) < right + (0,) * (width - len(right))


def behind(versions):
    """Return whether an installed package is older than its pin.

    Each pin is a minimum. A newer package is kept, and so is one whose version is not a final release, because this
    installer cannot order it and must never downgrade a working pair.
    """
    return any(final(have) and older(final(have), final(pin)) for have, pin in zip(versions, PINS))


def targets(installed):
    """Refuse to guess how an unorderable version compares with a stable minimum."""
    if any(v is not None and not final(v) for v in installed):
        raise Problem("Cannot rebuild over a non-final package version. Review the installed versions.", 4)
    return tuple(have if have and older(final(pin), final(have)) else pin for have, pin in zip(installed, PINS))


def recorded_versions(env):
    """Read the installed versions from the folders pip leaves in an environment, without running its Python.

    A broken interpreter cannot report versions, and its repair must still keep a newer package.
    """
    found = []
    for package in ("browser_use", "playwright"):
        folders = [p for site in (*env.glob("lib/python*/site-packages"), env / "Lib/site-packages")
                   for p in site.glob(package + "-*.dist-info")]
        if len(folders) > 1 or any(p.resolve() != p or not p.is_dir() for p in folders):
            raise Problem(f"Ambiguous {package} metadata. Repair the original environment first.", 4)
        version = folders[0].name[len(package) + 1:-len(".dist-info")] if folders else None
        found.append(version)
    return tuple(found)


def windows_command(path):
    """Recognise this installer's Git Bash templates when a Windows PATH reaches WSL."""
    if WINDOWS or not path.is_file() or path.is_symlink() or path.stat().st_size > 4096:
        return False
    lines = path.read_bytes().decode(errors="replace").splitlines()
    if len(lines) != 6 or lines[:3] != ["#!/usr/bin/env bash", "# " + MARKER, "set -e"]:
        return False
    try:
        tokens = shlex.split(lines[3].removeprefix("base="))
    except ValueError:
        return False
    exe = "python" if path.name == PYTHON else CLI
    return (len(tokens) == 1 and re.fullmatch(r"[A-Za-z]:/[^\r\n]+", tokens[0])
            and lines[3] == "base=" + shlex.quote(tokens[0]) and lines[4] == TEXT_SELECTOR
            and lines[5] == f'exec "$base/Scripts/{exe}.exe" "$@"')


def visible_command(name):
    path = shutil.which(name)
    if path and windows_command(Path(path)):
        # Look past the Windows shim for a real Linux command, including foreign shadows.
        for folder in os.get_exec_path():
            candidate = Path(folder) / name
            if candidate.is_file() and os.access(candidate, os.X_OK) and not windows_command(candidate):
                return str(candidate)
        return None
    return path


def default_bin():
    """Keep a discovered pair in its existing directory, including an off-PATH ~/bin."""
    local = HOME / ".local/bin"
    if WINDOWS:
        return local
    folders = [local, HOME / "bin"]
    for name in NAMES:
        visible = visible_command(name)
        if visible and HOME in Path(visible).absolute().parents:
            folders.append(Path(visible).absolute().parent)
    found = {p for p in folders if any(os.path.lexists(p / n) for n in NAMES)}
    if len(found) > 1:
        raise Problem("Multiple command folders. Resolve the conflict before installing.", 3)
    return next(iter(found), local)


def select_base(default):
    """Read the literal venv path without sourcing a wrapper. Discovery still verifies both commands."""
    if WINDOWS or os.environ.get("BROWSER_TOOLS_VENV") or os.environ.get("BROWSER_TOOLS_HOME"):
        return default
    # Either launcher can be the one that needs repairing. Use the survivor's literal path.
    for name, exe in ((PYTHON, "python"), (CLI, CLI)):
        path = bindir / name
        if not plain_file(path):
            continue
        lines = path.read_text(errors="replace").splitlines()
        if len(lines) < 3 or lines[1] != "# " + MARKER:
            continue
        legacy = re.fullmatch(r'exec "(/[^"$`\\\r\n]+?)/bin/' + exe + r'" "\$@"', lines[-1])
        if legacy:
            candidate = Path(legacy[1])
        elif len(lines) >= 4 and lines[3].startswith("base="):
            try:
                words = shlex.split(lines[3][5:])
            except ValueError:
                continue
            if len(words) != 1:
                continue
            candidate = Path(words[0])
        else:
            continue
        if HOME in candidate.parents and ".." not in candidate.parts:
            return candidate
    return default


def redirected(path):
    return path.is_symlink() or (WINDOWS and os.path.lexists(path)
                                and path.lstat().st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def validate_paths():
    for path in (root, base, bindir):
        if (path == Path(path.anchor) or path in (HOME, REPO, Path.cwd(), DEV)
                or path in HOME.parents or path in REPO.parents or path in Path.cwd().parents
                or REPO in path.parents or DEV in path.parents or path in DEV.parents):
            raise Problem(f"Refusing to remove broad venv path or use protected destination: {path}", 4)
        if redirected(path) or path.resolve() != path or (path.exists() and not path.is_dir()):
            raise Problem(f"Refusing a redirected or invalid destination: {path}", 4)
        if not WINDOWS and path in (Path("/tmp"), Path("/usr"), Path("/opt")):
            raise Problem("Refusing a shared system directory.", 4)
        if path.exists() and not WINDOWS and path.stat().st_uid != os.getuid():
            raise Problem(f"Expected a directory owned by this user: {path}", 4)
    if (base == root or base in root.parents or base == bindir or base in bindir.parents
            or bindir in base.parents or root == bindir):
        raise Problem("The environment, installation root and command paths overlap.", 4)


def binary(env, name):
    tool = "python" if name.removesuffix(".cmd") == PYTHON else CLI
    return env / "Scripts" / (tool + ".exe") if WINDOWS else env / "bin" / tool


def wrapper(name):
    """Launchers use the legacy venv until current.txt selects a verified release."""
    relative = binary(Path(), name)
    if name.endswith(".cmd"):
        return (f'@echo off\r\nrem {MARKER}\r\nsetlocal DisableDelayedExpansion\r\n'
                f'set "base={base}"\r\nset "release=."\r\n'
                'if exist "%base%\\current.txt" set /p "release="<"%base%\\current.txt"\r\n'
                f'"%base%\\%release%\\{relative}" %*\r\nexit /b %ERRORLEVEL%\r\n').encode()
    body = ["#!/usr/bin/env bash", "# " + MARKER, "set -e", "base=" + shlex.quote(base.as_posix()),
            LINK_SELECTOR if pointer.name == "current" else TEXT_SELECTOR]
    if name == PYTHON and not WINDOWS:
        body += ['if [[ -z "${IN_DOCKER:-}" && $EUID == 0 ]]; then export IN_DOCKER=true; fi']
    body.append(f'exec "$base/{relative.as_posix()}" "$@"')
    return ("\n".join(body) + "\n").encode()


def legacy_wrapper(name, short=False):
    exe = binary(base, name)
    if name.endswith(".cmd"):
        return f'@echo off\r\nrem {MARKER}\r\n"{exe}" %*\r\nexit /b %ERRORLEVEL%\r\n'.encode()
    body = "#!/usr/bin/env bash\n# " + MARKER + "\n"
    if name == PYTHON and not WINDOWS:
        if short:
            body += "# A root shell may lack the usual container markers. Set the hint before browser-use chooses how to launch Chrome.\n"
        else:
            body += """# browser-use uses IN_DOCKER to decide whether Chrome needs --no-sandbox.
# Root shells in some containers do not expose /.dockerenv or cgroup hints, so
# set the hint at wrapper time before browser_use.config is imported.
"""
        body += r"""if [[ -z "${IN_DOCKER:-}" ]] && [[ "$(id -u)" -eq 0 ]]; then
    export IN_DOCKER=true
fi
"""
    return (body + f'exec "{exe.as_posix()}" "$@"\n').encode()


def plain_file(path):
    return (not redirected(path) and path.is_file() and path.stat().st_nlink == 1
            and path.stat().st_size <= 4096 and (WINDOWS or path.stat().st_uid == os.getuid()))


def owner(path):
    if not os.path.lexists(path):
        return "missing"
    if not plain_file(path):
        return "foreign"
    data = path.read_bytes()
    if data == wrapper(path.name) or (not os.path.lexists(pointer)
                                      and data in (legacy_wrapper(path.name), legacy_wrapper(path.name, short=True))):
        return "standalone"
    if WINDOWS or path.parent != HOME / ".local/bin":
        return "foreign"
    if path.name == CLI:
        pattern = (rb'#!/usr/bin/env bash\nset -e\nexport BH_CHROME_PATH="\$HOME/\.local/bin/devgoat-headless-chrome"\n'
                   rb'(# devgoat-browser-use-wrapper\n)?exec "\$HOME/\.local/share/devgoat/browser-tools/'
                   rb'(release\.[a-zA-Z0-9]+/)?bin/browser-use" "\$@"\n')
        if re.fullmatch(pattern, data):
            return "DevGoat"
    else:
        lines = data.decode(errors="replace").splitlines()
        if (len(lines) == 7 and lines[0] == "#!/usr/bin/env bash"
                and lines[1].startswith("# devgoat-browser-use-python-wrapper:")
                and lines[2].startswith("# Creates no files or directories")
                and lines[3] == 'if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then'
                and lines[4].startswith("  export PLAYWRIGHT_BROWSERS_PATH=")
                and lines[5] == "fi" and lines[6].startswith("exec ") and lines[6].endswith(' "$@"')):
            cache = shlex.split(lines[4].strip().split("=", 1)[1])
            executable = shlex.split(lines[6])[1:-1]
            if (len(cache) == 1 and Path(cache[0]).is_absolute()
                    and executable in ([str(DEV / "bin/python")], [str(DEV / "current/bin/python")])
                    and re.fullmatch(r"[a-zA-Z0-9_./\\ -]+", lines[4].split("=", 1)[1])
                    and re.fullmatch(r"[a-zA-Z0-9_./\\ -]+", lines[6][5:-5])):
                return "DevGoat"
    return "foreign"


def windows_shadow():
    """Discovery can ignore Windows shims in WSL, but the user's shell still finds the first executable."""
    if not WINDOWS:
        for name in (CLI, PYTHON):
            path = shutil.which(name)
            if path and windows_command(Path(path)):
                return path
    return None


def foreign(path):
    """Explain why a command was left alone and what to do next, without naming any other project."""
    detail = ""
    with contextlib.suppress(OSError):
        if plain_file(path) and ("# " + MARKER).encode() in path.read_bytes().splitlines():
            detail = (" It carries this installer's marker in a layout this version does not write, "
                      "so another copy or version of the installer made it.")
    return f"Refusing to replace another installer's command or link: {path}.{detail} {FOREIGN_HINT}"


def discover():
    """Reject shadows and mixed installations before any package or file changes."""
    kinds = {name: owner(bindir / name) for name in NAMES}
    for name, kind in kinds.items():
        if kind == "foreign":
            raise Problem(foreign(bindir / name), 3)
    for name in (CLI, PYTHON):
        dest = bindir / (name + SUFFIX)
        visible = visible_command(name)
        if visible and Path(visible).absolute() != dest:
            raise Problem(f"{name} resolves to {visible}, so another install comes first on PATH. Nothing was changed. "
                          f"Keep using that install, or take its folder off PATH and run again. If this installer "
                          f"made it, set BROWSER_TOOLS_BIN_DIR to {Path(visible).parent}.", 3)
        if not visible and args.mode == "check" and "DevGoat" not in kinds.values() and not (
                DEV.exists() and all(v == "missing" for v in kinds.values())):
            hint = DEV_HINT if "DevGoat" in kinds.values() else REPAIR_HINT
            if kinds[dest.name] == "missing":
                raise Problem(f"{name} is missing from PATH and {bindir}. {hint}")
            if not os.access(dest, os.X_OK):
                raise Problem(f"{dest} is not executable. {hint}")
            # The command exists and only its folder is off PATH. The check goes on by full path and reports the fix.
    providers = set(kinds.values()) - {"missing"}
    if len(providers) > 1:
        raise Problem(f"The commands in {bindir} come from different installers. Nothing was changed. Keep one "
                      "installer's pair: move the other commands out of that folder, then run again.", 3)
    if not providers and not WINDOWS and os.path.lexists(DEV):
        # Forge can leave an empty folder before it publishes its first command. A validated
        # standalone selector still owns the missing pair and can recreate both commands.
        if (DEV.is_dir() and DEV.resolve() == DEV and DEV.stat().st_uid == os.getuid()
                and not any(DEV.iterdir()) and os.path.lexists(pointer) and active_environment(kinds)):
            return "standalone", kinds
        if os.path.lexists(pointer):
            raise Problem("Both a standalone selector and a nonempty or redirected DevGoat folder exist. "
                          "Check the two locations before restoring either pair. Nothing was changed.", 3)
        providers.add("DevGoat")
    if "DevGoat" in providers:
        if "missing" in kinds.values():
            raise Problem("DevGoat installation is incomplete. Wait for an active install to finish, then retry. " + DEV_HINT, 3)
        if args.mode == "check" and any(not os.access(bindir / n, os.X_OK) for n in kinds):
            raise Problem(f"A DevGoat command is not executable. {DEV_HINT}")
        return "DevGoat", kinds
    return "standalone", kinds


def installed_marker(env):
    """Validate one release, including the original relative-link format."""
    if not re.fullmatch(r"release\.[A-Za-z0-9_-]+", env.name) or env.parent != base:
        raise Problem("Invalid release name.", 4)
    if redirected(env) or not env.is_dir() or (not WINDOWS and env.stat().st_uid != os.getuid()):
        raise Problem("Unverified release directory.", 4)
    files = list(env.glob(".*-owner"))
    if len(files) != 1 or not plain_file(files[0]):
        raise Problem("Cannot establish ownership of the selected release.", 4)
    marker = files[0]
    value = marker.read_bytes()
    if pointer.name == "current":
        match = re.fullmatch(rb"([A-Za-z][A-Za-z0-9_-]{0,63}) standalone browser tools", value)
        if match and marker.name == "." + match[1].decode().lower() + "-owner" and marker.name != ".goat-flow-owner":
            return marker.name, value
    elif marker.name == ".goat-flow-owner" and value == MARKER.encode():
        return marker.name, value
    raise Problem("Release marker does not match its selector.", 4)


def active_environment(kinds):
    raw = read_pointer()
    if raw:
        env = base / raw.decode().strip()
        installed_marker(env)
        if redirected(env / ("Scripts" if WINDOWS else "bin")):
            raise Problem("The selected release redirects its command directory.", 4)
        if not WINDOWS and pointer.name == "current.txt" and not plain_file(base / ".install.lock"):
            raise Problem("Missing or invalid .install.lock. Restore the original lock before updating.", 4)
        return env
    if base.is_dir() and any(p.name != ".install.lock" and not owned_folder(p) for p in base.iterdir()):
        if ("standalone" in kinds.values() and plain_file(base / "pyvenv.cfg")
                and not redirected(binary(base, PYTHON).parent)):
            return base
        raise Problem(f"{base} is not a recognizable Python venv created by this installer, so it was left alone. "
                      "Use the original installer or set BROWSER_TOOLS_VENV to an empty folder.", 4)
    return None


def owned_folder(path):
    """Recognise only the current provider's releases and private staging folders."""
    if redirected(path) or not path.is_dir():
        return False
    if path.name.startswith(".gf-release-"):
        return all(p.name in ("incoming", "previous") and plain_file(p) for p in path.iterdir())
    try:
        name, value = installed_marker(path)
        if pointer.name == "current":
            return (name, value) == installed_marker(base / os.readlink(pointer))
        return True
    except (Problem, OSError):
        return False


# This program runs inside the selected Playwright interpreter. All HTTP and CDP traffic
# for the test is loopback only. No connection to an existing desktop browser is needed.
PROBE = r'''
import contextlib
import http.server
import os
from pathlib import Path
import importlib.metadata as metadata
import socket
import subprocess
import sys
import threading

cli = sys.argv[1]

class Page(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "text/html")
        self.end_headers()
        self.wfile.write(b'<title>goat-flow local smoke</title><h1>ok</h1><script>console.error("intentional")</script>')


def verify_browser_use_cli(port):
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), Page) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        env = dict(os.environ, BU_CDP_URL=f"http://127.0.0.1:{port}",
                   BROWSER_USE_SMOKE_URL=f"http://127.0.0.1:{server.server_port}/probe.html")
        code = """
import os
from pathlib import Path
drain_events()
new_tab(os.environ["BROWSER_USE_SMOKE_URL"])
wait_for_load()
events = drain_events()
errors = sum(event.get("method") == "Runtime.exceptionThrown"
             or (event.get("method") == "Runtime.consoleAPICalled"
                 and (event.get("params") or {}).get("type") == "error") for event in events)
assert page_info()["url"] == os.environ["BROWSER_USE_SMOKE_URL"]
# Browser Harness 0.1.16 marks the tab it drives with a horse prefix.
assert js("document.title").removeprefix("\\U0001f434 ") == "goat-flow local smoke"
shot = Path(capture_screenshot())
assert shot.is_file() and shot.stat().st_size > 0
assert errors == 1
print(f"GOAT_FLOW_SMOKE_OK console_errors={errors}")
"""
        try:
            result = subprocess.run([cli], input=code, text=True, capture_output=True, timeout=40, env=env)
            if result.returncode or "GOAT_FLOW_SMOKE_OK console_errors=1" not in result.stdout.splitlines():
                raise RuntimeError("stdin probe failed")
        finally:
            server.shutdown()
            thread.join(timeout=3)
            with contextlib.suppress(Exception):
                subprocess.run([cli, "--reload"], env=env, timeout=8, capture_output=True)


def verify_recording(browser):
    page = browser.new_page()
    frames = []
    page.screencast.start(on_frame=lambda frame: frames.append(bool(frame["data"])))
    try:
        page.set_content("<p>Recording probe</p>")
        for _ in range(50):
            if any(frames):
                break
            page.wait_for_timeout(100)
    finally:
        page.screencast.stop()
    if not any(frames):
        return "no viewport frames"
    try:
        filters = subprocess.check_output(["ffmpeg", "-hide_banner", "-filters"], timeout=10)
        if not all(name in filters.split() for name in (b"palettegen", b"paletteuse")):
            return "FFmpeg lacks GIF palette filters"
        subprocess.run(["ffprobe", "-version"], capture_output=True, check=True, timeout=10)
    except (OSError, subprocess.SubprocessError):
        return "system ffmpeg or ffprobe unavailable"
    images = []
    for index in range(5):
        page.set_content(f"<h1>Frame {index}</h1>")
        images.append(page.screenshot(clip={"x": 0, "y": 0, "width": 200, "height": 90}))
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-f", "image2pipe", "-framerate", "5",
                    "-i", "pipe:0", "-filter_complex", "split[a][b];[a]palettegen[p];[b][p]paletteuse",
                    "test.gif"], input=b"".join(images), capture_output=True, timeout=20, check=True)
    frames = subprocess.check_output(["ffprobe", "-v", "error", "-count_frames", "-select_streams", "v:0",
                                      "-show_entries", "stream=codec_name,nb_read_frames",
                                      "-of", "csv=p=0", "test.gif"], timeout=10)
    return "ready" if frames.strip() == b"gif,5" else "incorrect GIF format or frame count"


stage = "Python Playwright import"
try:
    from playwright.sync_api import sync_playwright
    # The historical CLI --version may show the harness version alone.
    print("PACKAGES", metadata.version("browser-use") if sys.argv[2] == "own" else "external",
          metadata.version("playwright"))
    stage = "Playwright driver startup (on Ubuntu check libatomic1)"
    with sync_playwright() as pw:
        stage = "headless Chromium launch"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        browser = pw.chromium.launch(headless=True, timeout=25000,
            args=["--remote-debugging-address=127.0.0.1", f"--remote-debugging-port={port}"])
        try:
            stage = "browser-use local CDP, title, screenshot and console check"
            verify_browser_use_cli(port)
            try:
                gif = verify_recording(browser)
            except Exception:
                gif = "capture or GIF encoding failed"
        finally:
            browser.close()
    print("GIF=" + gif)
except Exception:
    print("FAILED=" + stage)
    sys.exit(1)
'''


def native_cli_version(cli):
    """Read the CLI launcher's own wheel when --version gives no usable response."""
    if owner(cli) != "DevGoat":
        return None
    match = re.search(rb'/browser-tools/(?:(release\.[a-zA-Z0-9]+)/)?bin/browser-use" "\$@"\n\Z', cli.read_bytes())
    if not match:
        return None
    env = DEV / match[1].decode() if match[1] else DEV
    if (env.resolve() != env or not env.is_dir() or env.stat().st_uid != os.getuid()
            or not plain_file(env / "pyvenv.cfg")):
        return None
    return recorded_versions(env)[0]


def probe(cli, python, external=False):
    """Use real wrapper entry points with disposable daemon, profile and recording state."""
    for executable in (cli, python):
        if not executable.is_file() or not os.access(executable, os.X_OK):
            raise Problem(f"Missing executable: {executable}")
    with tempfile.TemporaryDirectory(prefix="gf-bu-") as directory:
        work = Path(directory)
        # DevGoat resolves the installed launcher relative to HOME.
        env = dict(HOME=str(HOME if external else work), PATH=os.environ["PATH"], LANG="C.UTF-8",
                   BH_HOME=str(work / "home"), BH_RUNTIME_DIR=str(work / "run"), BH_TMP_DIR=str(work / "tmp"),
                   BU_NAME="gfprobe", XDG_CONFIG_HOME=str(work / "config"), XDG_DATA_HOME=str(work / "data"),
                   XDG_CACHE_HOME=str(work / "cache"), TMPDIR=directory, PYTHONDONTWRITEBYTECODE="1",
                   BROWSER_USE_NO_UPDATE_CHECK="1", ANONYMIZED_TELEMETRY="false", BH_TELEMETRY="0",
                   PLAYWRIGHT_BROWSERS_PATH=cache_dir(), NO_PROXY="localhost,127.0.0.1")
        # DevGoat's wrapper records its own Chromium folder and uses it when the caller names none.
        if external and not os.environ.get("PLAYWRIGHT_BROWSERS_PATH"):
            del env["PLAYWRIGHT_BROWSERS_PATH"]
        if WINDOWS:
            for key in ("SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "SYSTEMDRIVE", "USERNAME"):
                if key in os.environ:
                    env[key] = os.environ[key]
            env.update(TEMP=directory, TMP=directory, USERPROFILE=directory, LOCALAPPDATA=directory,
                       APPDATA=directory, PYTHONUTF8="1")

        def launch(command, timeout):
            try:
                return subprocess.run(command, env=env, cwd=work, text=True, capture_output=True,
                                      errors="replace", stdin=subprocess.DEVNULL, timeout=timeout)
            except (OSError, subprocess.TimeoutExpired) as error:
                raise Problem(f"Could not finish {command[0].name} probe ({type(error).__name__}).") from error

        help_result = launch([cli, "--help"], 20)
        if help_result.returncode or not all(s in help_result.stdout for s in ("browser-use <<'PY'", "page_info()")):
            raise Problem("browser-use lacks the required stdin Python interface.")
        # A file keeps multiline Python and quotes out of cmd.exe argument processing.
        script = work / "probe.py"
        script.write_text(PROBE, encoding="utf-8")
        result = launch([python, "-I", "-B", script, cli, "external" if external else "own"], 135)
        output = result.stdout.splitlines()
        versions = next((line.split()[1:] for line in output if line.startswith("PACKAGES ")), [])
        gif = next((line[4:] for line in output if line.startswith("GIF=")), None)
        if result.returncode or len(versions) != 2 or not gif:
            reason = next((line[7:] for line in output if line.startswith("FAILED=")), "Python wrapper or browser probe")
            hint = ""
            if reason == "headless Chromium launch":
                hint = " Check PLAYWRIGHT_BROWSERS_PATH and Chromium libraries."
            raise Problem(f"Failed {reason}.{hint}")
        if external:
            version = launch([cli, "--version"], 12)
            match = re.search(r"browser-use\s+(\d+\.\d+\.\d+\S*)", version.stdout)
            if not version.returncode and match:
                versions[0] = match.group(1)
            else:
                versions[0] = native_cli_version(cli) or "unknown"
        print(f"browser-use {versions[0]}, Playwright {versions[1]}", flush=True)
        return (*versions, gif)


def report(status):
    print("Private browser-use page, screenshot and console checks passed.")
    if status[2] == "ready":
        print("GIF recording: ready (Playwright screencast, ffmpeg and ffprobe). Verified five frames.")
    else:
        print(f"GIF recording: unavailable - {status[2]}. Check FFmpeg and ffprobe on PATH.", file=sys.stderr)
        if args.require_gif:
            raise Problem("GIF recording is required.")


def redact(line):
    """Hide URL credentials and query strings. Private package indexes can carry tokens in either."""
    line = re.sub(r"(\w+://)[^\s/@]+@", r"\1<redacted>@", line)
    return re.sub(r"(\w+://[^\s?#]*)[?#]\S*", r"\1?<redacted>", line)


def run(command, label, timeout=600, **kwargs):
    """Bound a package operation and log its output privately.

    Agents run this installer and keep its terminal output, so a failure shows only a redacted tail.
    """
    global LOGS
    if LOGS is None:
        LOGS = Path(tempfile.mkdtemp(prefix="gf-browser-setup-"))
    log = LOGS / (re.sub(r"[^a-z0-9]+", "-", label.split(" (")[0].lower()).strip("-") + ".log")
    print(label + "...", flush=True)
    try:
        with log.open("ab") as output:
            subprocess.run(command, check=True, timeout=timeout, stdin=subprocess.DEVNULL,
                           stdout=output, stderr=subprocess.STDOUT, **kwargs)
    except (OSError, subprocess.SubprocessError) as error:
        tail = []
        with contextlib.suppress(OSError):
            tail = log.read_text(errors="replace").splitlines()[-12:]
        shown = "".join("\n  " + redact(line) for line in tail if line.strip())
        raise Problem(f"{label} failed ({type(error).__name__}).{shown}\n"
                      "Check network, package sources and permissions.") from error


def apt(package):
    if not args.deps or not shutil.which("apt-get"):
        raise Problem(f"Ubuntu package {package} requires system dependency installation.")
    prefix = [] if os.geteuid() == 0 else ["sudo"]
    command = prefix + ["env", "DEBIAN_FRONTEND=noninteractive", "apt-get", "-o", "DPkg::Lock::Timeout=60"]
    install = command + ["install", "-y", "--no-install-recommends", package]
    try:
        run(install, "Installing " + package)
    except Problem:
        run(command + ["update"], "Refreshing apt metadata")
        run(install, "Retrying " + package)


def ensure_driver():
    # On minimal Ubuntu the bundled Node executable can fail before install-deps runs.
    if sys.platform.startswith("linux") and shutil.which("apt-get"):
        try:
            ctypes.CDLL("libatomic.so.1")
        except OSError:
            if not args.deps:
                raise Problem("Playwright requires libatomic.so.1. Install libatomic1 or enable system dependencies.")
            apt("libatomic1")


def venv_supported():
    importlib.invalidate_caches()  # apt may have just added the module
    return all(importlib.util.find_spec(name) for name in ("ensurepip", "venv"))


def ensure_venv_support():
    """Debian and Ubuntu ship ensurepip in a separate python3.X-venv package."""
    if venv_supported():
        return
    package = "python%d.%d-venv" % sys.version_info[:2]
    if args.deps and shutil.which("apt-get"):
        apt(package)
        if venv_supported():
            return
    fix = (f"sudo apt install {package}, or rerun with --with-system-deps" if shutil.which("apt-get")
           else "install the venv and ensurepip modules for it")
    raise Problem(f"{sys.executable} cannot create a virtual environment. Fix: {fix}. "
                  "Another Python 3.11+ also works.")


def prepare_recording():
    if not args.deps or (shutil.which("ffmpeg") and shutil.which("ffprobe")):
        return
    try:
        if WINDOWS and shutil.which("winget"):
            # winget can exit nonzero for an existing install. Recheck the refreshed PATH either way.
            try:
                run(["winget", "install", "--id", "Gyan.FFmpeg", "--exact", "--silent",
                     "--accept-package-agreements", "--accept-source-agreements"], "Installing FFmpeg")
            except Problem as error:
                print(f"{error} Checking existing FFmpeg commands.", file=sys.stderr)
            # The current process predates winget's PATH update.
            import winreg
            for hive, key in ((winreg.HKEY_CURRENT_USER, "Environment"),
                              (winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment")):
                with contextlib.suppress(OSError), winreg.OpenKey(hive, key) as handle:
                    os.environ["PATH"] += os.pathsep + os.path.expandvars(winreg.QueryValueEx(handle, "Path")[0])
        elif sys.platform.startswith("linux") and shutil.which("apt-get"):
            apt("ffmpeg")
    except Problem as error:
        print(f"Optional recording support: {error}", file=sys.stderr)


def install_playwright_chromium(python):
    # Old builds are removed only after a verified switch, so a failed build never deletes a working browser.
    # A broken third-party apt source must not prevent the browser download.
    settings = dict(os.environ, PLAYWRIGHT_BROWSERS_PATH=cache_dir(), PLAYWRIGHT_SKIP_BROWSER_GC="1")
    run([python, "-I", "-m", "playwright", "install", "chromium"],
        "Installing Playwright Chromium (can take a few minutes)", env=settings)
    if args.deps and sys.platform.startswith("linux"):
        try:
            run([python, "-I", "-m", "playwright", "install-deps", "chromium"],
                "Installing Chromium system libraries", env=settings)
        except Problem as error:
            print(f"Could not install Chromium's system libraries. {error} Testing launch anyway.", file=sys.stderr)


def browser_builds():
    """Return the browser build folders in the shared Playwright cache, or none when each package keeps its own."""
    cache = cache_dir()
    with contextlib.suppress(OSError):
        if cache != "0":
            return {p.name for p in Path(cache).iterdir() if p.is_dir() and not p.name.startswith(".")}
    return set()


def registered_by(link, env):
    """Return whether a Playwright cache registration names the Playwright package inside one environment.

    Only the environment's own venv folders count, so a legacy venv at the base folder never claims the releases
    stored beside it.
    """
    target = os.path.normcase(os.path.realpath(link.read_text(encoding="utf-8").strip()))
    relative = os.path.relpath(target, os.path.normcase(os.path.realpath(env)))
    return bool(re.fullmatch(r"lib/(?:python3\.\d+/)?site-packages/playwright/driver/package",
                             Path(relative).as_posix(), re.IGNORECASE if WINDOWS else 0))


def remove_replaced_browsers(replaced, active):
    """Delete the browser builds that only the replaced environments used.

    The replaced environments' cache registrations are removed first. The active release's own `playwright install`
    then runs Playwright's cleanup while it holds the cache lock, so a download by another tool that shares the cache
    is never cut short. Every build that a live install still uses is kept, the active release and other tools
    included. A failure is printed, never fatal, because the new release already works, and the next Playwright
    install in this cache finishes the cleanup.

    Args:
        replaced: The environments that this run retired.
        active: The environment now selected.

    Returns:
        Whether cleanup ran, so the caller checks the active browser again.
    """
    cache = cache_dir()
    links = Path(cache) / ".links"
    if cache == "0" or not os.path.lexists(links):
        # No shared registration to retire. Still recheck before retiring a legacy venv.
        return True
    if Path(cache).resolve() != Path(cache) or redirected(links) or not links.is_dir():
        return False
    if os.environ.get("PLAYWRIGHT_SKIP_BROWSER_GC"):
        print("PLAYWRIGHT_SKIP_BROWSER_GC is set, so old Playwright browsers were kept.")
        return False
    if os.path.lexists(Path(cache) / "__dirlock"):
        print("Playwright is busy. Kept the previous browser registration.", file=sys.stderr)
        return False
    before = browser_builds()
    for link in links.iterdir():
        with contextlib.suppress(OSError, UnicodeDecodeError, ValueError):
            if plain_file(link) and any(registered_by(link, env) for env in replaced):
                link.unlink()
    try:
        run([binary(active, PYTHON), "-I", "-m", "playwright", "install", "chromium"], "Removing old Playwright browsers",
            timeout=180, env=dict(os.environ, PLAYWRIGHT_BROWSERS_PATH=cache))
    except Problem as error:
        print(f"Could not remove old Playwright browsers now. {error} "
              "The next Playwright browser install in this cache removes them.", file=sys.stderr)
        return False
    removed = sorted(before - browser_builds())
    if removed:
        print("Removed old Playwright browsers: " + ", ".join(removed) + ".")
    return True


def build(env, versions, interpreter=sys.executable):
    """Create a candidate release with the chosen package versions and verify it before it can be published.

    Args:
        env: The empty release folder to build in.
        versions: The browser-use and Playwright versions to install, from targets().
        interpreter: The workspace Python for a managed pair, otherwise this installer's Python.
    """
    run([interpreter, "-I", "-m", "venv", str(env)], "Creating browser tools venv")
    python = binary(env, PYTHON)
    run([python, "-I", "-m", "pip", "install", "--no-input", "--disable-pip-version-check",
         "browser-use==" + versions[0], "playwright==" + versions[1]],
        "Installing browser-use and Playwright (can take a few minutes)")
    run([python, "-I", "-m", "pip", "check"], "Checking package dependencies")
    install_playwright_chromium(python)
    status = probe(binary(env, CLI), python)
    if status[:2] != tuple(versions):
        raise Problem("Candidate browser-use or Playwright version differs from the requested versions.")
    if args.require_gif and status[2] != "ready":
        raise Problem("Candidate recording failed: " + status[2])


def snapshot(path):
    if owner(path) == "missing":
        return None
    if owner(path) != "standalone":
        raise Problem(f"Command ownership changed: {path}", 3)
    return path.read_bytes(), stat.S_IMODE(path.stat().st_mode)


def legacy_identity():
    """Identify the original venv across a deferred cleanup without storing a path."""
    if not plain_file(base / "pyvenv.cfg"):
        return None
    folder, config = base.stat(), (base / "pyvenv.cfg").stat()
    return f"{folder.st_dev}:{folder.st_ino}\n{config.st_dev}:{config.st_ino}\n".encode()


def publish(candidate, initial, previous, legacy=None):
    """Prepare every wrapper first. Restore the previous pointer and commands on failure."""
    validate_paths()
    bindir.mkdir(parents=True, exist_ok=True)
    changed = []
    with tempfile.TemporaryDirectory(dir=bindir, prefix=".gf-bin-") as tmp, \
            tempfile.TemporaryDirectory(dir=base, prefix=".gf-release-") as links:
        for path, original in initial.items():
            new = Path(tmp) / path.name
            new.write_bytes(wrapper(path.name))
            new.chmod(0o755)
            if original:
                backup = Path(tmp) / ("prior-" + path.name)
                backup.write_bytes(original[0])
                backup.chmod(original[1])
        incoming = Path(links) / "incoming"
        if candidate:
            stage_pointer(incoming, (candidate.name + "\n").encode())
        if previous:
            stage_pointer(Path(links) / "previous", previous)
        try:
            validate_paths()
            if discover()[0] != "standalone" or read_pointer() != previous:
                raise Problem("Installation changed concurrently. Retry.", 3)
            for path, original in initial.items():
                if snapshot(path) != original:
                    raise Problem(f"Command changed concurrently: {path}", 3)
                if original and original[0] == wrapper(path.name) and os.access(path, os.X_OK):
                    continue
                changed.append(path)
                os.replace(Path(tmp) / path.name, path)
            if candidate:
                os.replace(incoming, pointer)
            status = probe(bindir / (CLI + SUFFIX), bindir / (PYTHON + SUFFIX))
            if args.require_gif and status[2] != "ready":
                raise Problem("Published commands could not record a GIF.")
            if legacy:
                if legacy_identity() != legacy:
                    raise Problem("The original venv changed during the upgrade. Retry.", 3)
                receipt = base / ".pending-legacy"
                if os.path.lexists(receipt):
                    if not plain_file(receipt) or receipt.read_bytes() != legacy:
                        raise Problem("Cannot verify the pending legacy cleanup.", 4)
                else:
                    with receipt.open("xb") as stream:
                        stream.write(legacy)
            return status
        except BaseException:
            if candidate and read_pointer() == (candidate.name + "\n").encode():
                if previous:
                    os.replace(Path(links) / "previous", pointer)
                else:
                    pointer.unlink()
            for path in reversed(changed):
                if not plain_file(path) or path.read_bytes() != wrapper(path.name):
                    continue
                if initial[path]:
                    os.replace(Path(tmp) / ("prior-" + path.name), path)
                else:
                    path.unlink()
            raise


def legacy_left():
    """A selector and an unrelated pyvenv.cfg alone do not prove a migration."""
    receipt = base / ".pending-legacy"
    if read_pointer() is None or not os.path.lexists(receipt):
        return False
    if not plain_file(receipt) or receipt.read_bytes() != legacy_identity():
        print("The legacy venv identity changed. Its contents were kept.", file=sys.stderr)
        return False
    return True


def removable(folder):
    """Check the actual directory and avoid crossing child mounts during recursive deletion."""
    if folder.resolve(strict=True) != folder or not folder.is_dir():
        return False
    cache = cache_dir()
    if cache != "0":
        # A custom cache can live under a retired release. Keep both its
        # configured location and its resolved target available to the new pair.
        for path in (Path(cache).absolute(), Path(cache).resolve()):
            if folder == path or folder in path.parents:
                return False
    if os.name != "nt" and folder.stat().st_uid != os.getuid():
        return False
    if sys.platform.startswith("linux"):
        with open("/proc/self/mountinfo", encoding="utf8") as mounts:
            for line in mounts:
                mount = Path(re.sub(r"\\([0-7]{3})", lambda m: chr(int(m[1], 8)), line.split()[4]))
                if mount == folder or folder in mount.parents:
                    return False
    return True


def retire_legacy(folder):
    """Remove the old Python tree, leaving sibling releases, locks and unrelated files alone."""
    config = folder / "pyvenv.cfg"
    if not removable(folder) or not plain_file(config):
        raise OSError("Unverified legacy environment")
    for name in (*VENV_LAYOUT, "share"):
        path = folder / name
        if path.is_symlink():
            path.unlink()
        elif os.path.lexists(path):
            if not removable(path):
                raise OSError("Unverified legacy directory")
            shutil.rmtree(path)
    ignore = folder / ".gitignore"
    if plain_file(ignore) and ignore.read_text(errors="replace").splitlines() == [
        "# Created by venv; see https://docs.python.org/3/library/venv.html", "*"
    ]:
        ignore.unlink()
    config.unlink()


def prune_native(root, keep):
    """Only full, versioned Forge releases with a known policy are eligible."""
    for release in root.glob("release.*"):
        if release.name in keep or not re.fullmatch(r"release\.[a-zA-Z0-9]+", release.name):
            continue
        policy = release / ".forge-pair-v1"
        if (release.is_symlink() or not release.is_dir() or not plain_file(policy)
                or not re.fullmatch(rb"3\.\d+\n\d+\.\d+\.\d+\n\d+\.\d+\.\d+\n", policy.read_bytes())
                or not plain_file(release / "pyvenv.cfg") or os.path.lexists(release / ".browser-tools-pending-gc")
                or not removable(release)):
            continue
        shutil.rmtree(release)


def prune(keep, drop_legacy=False):
    """Free space after a verified switch. Only folders owned by this installer are removed.

    Args:
        keep: Release names to retain: the active one and the one it replaced, which a running session may still use.
        drop_legacy: Also remove the migrated venv layout at the base folder.
    """
    stale = []
    with contextlib.suppress(OSError):
        stale = [p for p in base.iterdir() if p.name not in keep and owned_folder(p)]
    if drop_legacy and legacy_left():
        try:
            retire_legacy(base)
            (base / ".pending-legacy").unlink()
            print("Removed the old single Python environment.")
        except OSError as error:
            print(f"Could not finish removing the old environment in {base}: {error}", file=sys.stderr)
    for path in stale:
        try:
            if not redirected(path) and removable(path) and owned_folder(path):
                shutil.rmtree(path)
        except OSError as error:
            print(f"Could not remove unused {path} ({type(error).__name__}).", file=sys.stderr)


def read_pointer():
    """Return canonical selector bytes and refuse competing or redirected selectors."""
    linked = pointer.name == "current"
    other = base / ("current.txt" if linked else "current")
    if os.path.lexists(other):
        raise Problem(f"Conflicting '{other.name}' entry. Preserve the installation and check both selectors.", 4)
    if not os.path.lexists(pointer):
        if linked:
            raise Problem("Missing 'current' entry.", 4)
        return None
    if linked:
        if WINDOWS or not pointer.is_symlink() or pointer.lstat().st_uid != os.getuid():
            raise Problem("Unsafe 'current' entry.", 4)
        data = (os.readlink(pointer) + "\n").encode()
    elif plain_file(pointer):
        data = pointer.read_bytes()
    else:
        raise Problem("Unexpected release pointer.", 4)
    if not re.fullmatch(rb"release\.[A-Za-z0-9_-]+\n", data):
        raise Problem(f"Invalid '{pointer.name}' entry.", 4)
    return data


def stage_pointer(path, data):
    """Use the installed selector format for publication and rollback."""
    if pointer.name == "current":
        path.symlink_to(data.decode().strip())
    else:
        path.write_bytes(data)


@contextlib.contextmanager
def directory_lock(folder):
    """All Unix writers lock the home directory first, then the selected provider."""
    import fcntl
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise Problem("Another browser setup is running. Retry after it finishes.", 3) from error
        yield
    finally:
        os.close(fd)


@contextlib.contextmanager
def install_lock():
    base.mkdir(parents=True, exist_ok=True)
    if pointer.name == "current" or (not WINDOWS and plain_file(base / "pyvenv.cfg")):
        with directory_lock(base):
            if pointer.name == "current":
                yield
                return
            with file_lock():
                yield
                return
    with file_lock():
        yield


@contextlib.contextmanager
def file_lock():
    lock = base / ".install.lock"
    if os.path.lexists(lock) and not plain_file(lock):
        raise Problem("Invalid installation lock.", 4)
    with lock.open("a+b") as handle:
        try:
            if WINDOWS:
                import msvcrt
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise Problem("Another browser setup is running. Retry after it finishes.", 3) from error
        yield


PENDING_GC = ".browser-tools-pending-gc"


def remember_replaced(candidate, previous):
    """Keep a retry record in the new release until Playwright can reclaim the old builds."""
    if previous and previous != base:
        info = previous.stat()
        (candidate / PENDING_GC).write_bytes(f"{previous.name}\n{info.st_dev}:{info.st_ino}\n".encode("ascii"))


def pending_release(active, native):
    """A retry may only retire the same sibling directory we replaced, never the active one."""
    record = active / PENDING_GC
    if not os.path.lexists(record):
        return None
    # Older Windows releases wrote the same receipt with CRLF.
    match = plain_file(record) and re.fullmatch(rb"(release\.[A-Za-z0-9_-]+)\r?\n(\d+):(\d+)\r?\n", record.read_bytes())
    if match:
        previous = active.parent / match[1].decode()
        if previous != active and previous.is_dir() and not redirected(previous):
            info = previous.stat()
            same = (info.st_dev, info.st_ino) == (int(match[2]), int(match[3]))
            if same and (plain_file(previous / "pyvenv.cfg") if native else owned_folder(previous)):
                return previous
    print(f"Skipping cleanup because the retired release cannot be verified from {record}.", file=sys.stderr)
    return None


def update(expected):
    with install_lock():
        validate_paths()
        provider, kinds = discover()
        if provider != "standalone" or active_environment(kinds) != expected:
            raise Problem("The installation changed during the check. Run again.", 4)
        initial = {bindir / name: snapshot(bindir / name) for name in NAMES}
        previous = read_pointer()
        legacy = legacy_identity() if expected == base else None
        if expected == base and not legacy:
            raise Problem("Cannot verify the original single venv.", 4)
        if not expected:
            ensure_venv_support()  # A fresh install always builds, so fail before any system package step.
        prepare_recording()
        if args.require_gif and not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
            raise Problem("Install FFmpeg with ffprobe or allow system dependencies.")
        ensure_driver()
        versions = PINS
        if expected:
            try:
                status = probe(binary(expected, CLI), binary(expected, PYTHON))
            except Problem as error:
                print(f"Standalone repair needed. {error}", file=sys.stderr)
                # A broken interpreter cannot report versions, so the repair reads what pip recorded.
                versions = targets(recorded_versions(expected))
            else:
                # Each pin is a minimum. A working release keeps its place unless a package is older than its pin.
                if args.mode == "repair" or not behind(status[:2]):
                    if args.require_gif and status[2] != "ready":
                        raise Problem("Recording check failed: " + status[2])
                    return settle(publish(None, initial, previous), expected)
                versions = targets(status[:2])
            ensure_venv_support()
        validate_paths()
        candidate = Path(tempfile.mkdtemp(prefix="release.", dir=base))
        try:
            name, value = installed_marker(expected) if pointer.name == "current" else (".goat-flow-owner", MARKER.encode())
            (candidate / name).write_bytes(value)
            build(candidate, versions)
            remember_replaced(candidate, expected)
            status = publish(candidate, initial, previous, legacy)
        finally:
            # Never remove a prior venv, or a release if activation survived interruption.
            if (base.resolve() == base and candidate.parent == base and not redirected(candidate)
                    and candidate.is_dir() and read_pointer() != (candidate.name + "\n").encode()):
                shutil.rmtree(candidate)
        if expected is None:
            # A killed first install can leave marked candidates but no active pointer.
            prune({candidate.name})
            return status
        return settle(status, candidate)


def settle(status, active, native=False):
    """Recheck a published pair after cleanup. Keep the retry record if the cache is busy."""
    if active == base:
        return status
    previous = pending_release(active, native)
    if not previous and os.path.lexists(active / PENDING_GC):
        return status
    replaced = [previous] if previous else []
    if not native and legacy_left():
        replaced.append(base)
    if not replaced:
        return status
    cleaned = remove_replaced_browsers(replaced, active)
    if cleaned:
        try:
            cli, python = bindir / (CLI + SUFFIX), bindir / (PYTHON + SUFFIX)
            status = probe(cli, python, external=True) if native else probe(cli, python)
            if args.require_gif and status[2] != "ready":
                raise Problem("Recording check failed: " + status[2])
        except Problem as error:
            raise Problem(f"The active release failed its check after browser cleanup, so the old venv was kept. "
                          f"{error} {REPAIR_HINT}") from error
        if previous:
            (active / PENDING_GC).unlink()
            if native:
                try:
                    selected = forge_pair()
                    if selected and selected[0] == active:
                        prune_native(DEV, {active.name, previous.name})
                except OSError as error:
                    print(f"Could not finish removing old DevGoat releases: {error}", file=sys.stderr)
    if not native and cleaned:
        prune({active.name, *(env.name for env in replaced)}, drop_legacy=base in replaced)
    return status


FORGE_CHROME = rb'''#!/usr/bin/env bash
set -e
PROFILE_DIR="$HOME/.local/share/devgoat/chrome-profile"
mkdir -p "$PROFILE_DIR"
exec /usr/bin/google-chrome-stable \
  --headless=new \
  --disable-dev-shm-usage \
  --no-first-run \
  --no-default-browser-check \
  --remote-debugging-address=127.0.0.1 \
  --remote-debugging-port=0 \
  --user-data-dir="$PROFILE_DIR" \
  "$@"
'''
FORGE_PYTHON = r'''#!/usr/bin/env bash
# devgoat-browser-use-python-wrapper: written by DevGoat Forge; runs the browser-tools venv Python.
# Creates no files or directories, because sandboxed harnesses mount / read-only.
if [ -z "${PLAYWRIGHT_BROWSERS_PATH:-}" ]; then
  export PLAYWRIGHT_BROWSERS_PATH=@CACHE@
fi
exec @PYTHON@ "$@"
'''


def forge_pair():
    """Return a snapshot only for a complete, co-located native release with both tools selected."""
    selector = DEV / "current"
    if (WINDOWS or bindir != HOME / ".local/bin" or bindir.resolve() != bindir or DEV.resolve() != DEV
            or not selector.is_symlink() or selector.lstat().st_uid != os.getuid()
            or DEV.stat().st_uid != os.getuid() or os.path.lexists(DEV / "current.txt")):
        return None
    name = os.readlink(selector)
    if not re.fullmatch(r"release\.[A-Za-z0-9]+", name):
        return None
    env = DEV / name
    if (not env.is_dir() or redirected(env) or env.stat().st_uid != os.getuid()
            or redirected(env / "bin") or not plain_file(env / "pyvenv.cfg")):
        return None
    cli, python, chrome = (bindir / n for n in (CLI, PYTHON, "devgoat-headless-chrome"))
    if not all(plain_file(p) and os.access(p, os.X_OK) for p in (cli, python, chrome)):
        return None
    if chrome.read_bytes() != FORGE_CHROME or owner(cli) != "DevGoat" or owner(python) != "DevGoat":
        return None
    body = cli.read_bytes()
    if (b"# devgoat-browser-use-wrapper\n" not in body
            or not body.endswith(f'/browser-tools/{name}/bin/browser-use" "$@"\n'.encode())):
        return None  # A Playwright-only Forge update can leave the CLI on a separate release.
    def quoted(path):
        return str(path).replace(" ", "\\ ")

    cache = Path(os.environ.get("XDG_CACHE_HOME") or HOME / ".cache") / "ms-playwright"
    expected = FORGE_PYTHON.replace("@CACHE@", quoted(cache)).replace("@PYTHON@", quoted(selector / "bin/python"))
    if python.read_bytes() != expected.encode():
        return None
    saved = env / ".standalone-bin"
    if os.path.lexists(saved) and (not plain_file(saved) or saved.read_bytes() != str(bindir).encode()):
        return None
    policy = env / ".forge-pair-v1"
    if os.path.lexists(policy):
        if not plain_file(policy):
            return None
        data = policy.read_bytes()
        if not re.fullmatch(rb"3\.\d+\n\d+\.\d+\.\d+\n\d+\.\d+\.\d+\n", data):
            return None
    else:
        # Older Forge releases have no policy. Require both packages and the exact paired templates.
        match = re.search(r"(?m)^version = (3\.\d+)\.\d+$", (env / "pyvenv.cfg").read_text())
        if not match or not all(recorded_versions(env)):
            return None
        data = ("\n".join((match[1], *PINS)) + "\n").encode()
    return env, data, saved.exists(), body


def upgrade_forge(snapshot, installed):
    """Build a native sibling release, switch both entry points and restore them on a failed probe."""
    previous, policy, migrated, body = snapshot
    version, *floors = policy.decode().splitlines()
    interpreter = Path("/usr/bin/python" + version)
    if not interpreter.is_file() or not os.access(interpreter, os.X_OK):
        raise Problem(f"The workspace Python {version} is missing. {DEV_HINT}", 6)
    chosen = targets(installed)
    versions = tuple(max(values, key=final) for values in zip(chosen, targets(recorded_versions(previous)), floors))
    selector, cli = DEV / "current", bindir / CLI
    with directory_lock(DEV):
        if forge_pair() != snapshot:
            raise Problem("DevGoat commands changed during the check. Retry.", 3)
        # Native releases and their CLI targets use alphanumeric suffixes only.
        candidate = DEV / ("release." + os.urandom(8).hex())
        candidate.mkdir(mode=0o700)
        try:
            (candidate / ".forge-pair-v1").write_bytes(policy)
            if migrated:
                (candidate / ".standalone-bin").write_bytes(str(bindir).encode())
            args.deps = False  # Only Forge provisions workspace system packages.
            build(candidate, versions, interpreter)
            remember_replaced(candidate, previous)
            with tempfile.TemporaryDirectory(dir=DEV) as links, tempfile.TemporaryDirectory(dir=bindir) as stage:
                incoming, backup = Path(links) / "new", Path(links) / "old"
                incoming.symlink_to(candidate.name)
                backup.symlink_to(previous.name)
                new, old = Path(stage) / "new", Path(stage) / "old"
                new.write_bytes(body.replace(previous.name.encode(), candidate.name.encode()))
                old.write_bytes(body)
                for file in (new, old):
                    file.chmod(stat.S_IMODE(cli.stat().st_mode))
                written = new.stat()
                if discover()[0] != "DevGoat" or forge_pair() != snapshot:
                    raise Problem("DevGoat selection changed during the build. Retry.", 3)
                try:
                    os.replace(new, cli)
                    os.replace(incoming, selector)
                    status = probe(cli, bindir / PYTHON, external=True)
                    if status[:2] != versions or (args.require_gif and status[2] != "ready"):
                        raise Problem("Could not verify the published DevGoat pair.")
                except BaseException:
                    if selector.is_symlink() and os.readlink(selector) == candidate.name:
                        os.replace(backup, selector)
                    if plain_file(cli) and os.path.samestat(written, cli.stat()):
                        os.replace(old, cli)
                    raise
        finally:
            if (selector.is_symlink() and os.readlink(selector) == previous.name and plain_file(cli)
                    and cli.read_bytes() == body and candidate.resolve() == candidate):
                shutil.rmtree(candidate)
        return settle(status, candidate, native=True)


def main():
    # Cover discovery, first publication and PATH writes under the same per-user lock as Forge.
    with directory_lock(HOME) if not WINDOWS and args.mode != "check" else contextlib.nullcontext():
        manage()


def manage():
    # Under sudo the home folder, file owners and PATH are root's, not the user's. A root container has no SUDO_USER.
    if not WINDOWS and os.geteuid() == 0 and os.environ.get("SUDO_USER"):
        raise Problem("Run this installer as your own user, without sudo. It installs into your home folder and asks "
                      "for sudo itself only for system packages.", 2)
    validate_paths()
    provider, kinds = discover()
    active = active_environment(kinds) if provider == "standalone" else None
    if not WINDOWS and os.environ.get("BROWSER_TOOLS_BIN_DIR"):
        other = default_bin()
        if bindir != other and any(os.path.lexists(other / name) for name in NAMES):
            raise Problem("The command folder conflicts with BROWSER_TOOLS_BIN_DIR.", 3)
    cli, python = bindir / (CLI + SUFFIX), bindir / (PYTHON + SUFFIX)
    if sys.platform.startswith("linux") and not shutil.which("bwrap"):
        print("The optional read-only harness requires bubblewrap.", file=sys.stderr)
    if provider == "DevGoat":
        if not all(os.access(p, os.X_OK) for p in (bindir / "devgoat-headless-chrome", Path("/usr/bin/google-chrome-stable"))):
            print("DevGoat Chrome launcher or browser missing. Testing only the private CDP route.", file=sys.stderr)
        print("DevGoat detected. Checking the installed commands.")
        try:
            status = probe(cli, python, external=True)
        except Problem as error:
            snapshot = forge_pair() if args.mode != "check" else None
            if not snapshot:
                raise Problem(f"{error} {DEV_HINT}", 1 if args.mode == "check" else 6) from error
            status = upgrade_forge(snapshot, recorded_versions(snapshot[0]))
        else:
            if status[0] in ("unknown", "external", None):
                raise Problem(f"Could not verify the installed browser-use version. {DEV_HINT}",
                              1 if args.mode == "check" else 6)
            if args.mode != "check" and not behind(status[:2]) and os.path.lexists(DEV / "current" / PENDING_GC):
                with directory_lock(DEV):
                    snapshot = forge_pair()
                    if snapshot:
                        status = settle(status, snapshot[0], native=True)
        if args.mode in ("auto", "upgrade") and behind(status[:2]):
            snapshot = forge_pair()
            if snapshot:
                status = upgrade_forge(snapshot, status[:2])
            elif args.mode == "upgrade":
                raise Problem("This pair requires DevGoat Update tools. " + DEV_HINT, 6)
        report(status)
        minimum = f"this installer's minimum versions, browser-use {PINS[0]} and Playwright {PINS[1]}"
        if not all(final(v) for v in status[:2]):
            print(f"Cannot compare non-final packages with {minimum}. Review the installed versions.")
        elif behind(status[:2]):
            print(f"These are older than {minimum}. {DEV_HINT}")
        else:
            print(f"These meet {minimum}. Nothing to update.")
        finish("DevGoat")
        return
    if active and "missing" not in kinds.values():
        try:
            status = probe(cli, python)
        except Problem as error:
            if args.mode == "check":
                raise Problem(f"{error} {REPAIR_HINT}") from error
            print(error, file=sys.stderr)
        else:
            # An explicit repair leaves a healthy release at its existing versions.
            stale = behind(status[:2])
            upgrade = args.mode in ("auto", "upgrade") and stale
            recording = args.deps and status[2] != "ready" and args.install_recording
            if not upgrade and not recording:
                if args.mode != "check" and (legacy_left() or os.path.lexists(active / PENDING_GC)):
                    with install_lock():
                        if active_environment(discover()[1]) != active:
                            raise Problem("Installation changed during verification. Retry.", 3)
                        status = settle(status, active)
                report(status)
                if stale:
                    print("Run the installer without -Check or --check to move to the pinned versions.")
                finish("standalone")
                return
            if upgrade:
                chosen = targets(status[:2])
                print(f"Upgrading to browser-use {chosen[0]} and Playwright {chosen[1]}. "
                      "A package newer than its pin is kept.", flush=True)
    elif args.mode == "check":
        raise Problem("Standalone install incomplete. " + REPAIR_HINT)
    report(update(active))
    finish("standalone")


def user_shell():
    """Return the name of the user's login shell, from SHELL or else the account database."""
    shell = os.environ.get("SHELL", "")
    if not shell and not WINDOWS:
        with contextlib.suppress(ImportError, KeyError):
            import pwd
            shell = pwd.getpwuid(os.getuid()).pw_shell
    return Path(shell).name


def startup_files():
    """List the startup files that new shells read, as (path, syntax, which shells read it).

    A bash login shell reads the first of .bash_profile, .bash_login and .profile, and an interactive non-login bash
    reads only .bashrc. Every zsh reads .zshenv, and fish reads its conf.d snippets. Other shells' files are listed
    only when the user uses that shell, so the installer creates no file a shell would never read.
    """
    shell, files = user_shell(), []
    login = next((HOME / name for name in (".bash_profile", ".bash_login") if os.path.lexists(HOME / name)), None)
    if os.path.lexists(HOME / ".profile") or not login:
        files.append((HOME / ".profile", "sh", "login shells"))
    if login:
        files.append((login, "sh", "bash login shells"))
    if os.path.lexists(HOME / ".bashrc") or shell == "bash":
        files.append((HOME / ".bashrc", "sh", "interactive bash shells"))
    zdot = Path(os.environ.get("ZDOTDIR") or HOME)
    if shell == "zsh" or any(os.path.lexists(zdot / name) for name in (".zshenv", ".zshrc", ".zprofile")):
        files.append((zdot / ".zshenv", "sh", "every zsh shell"))
    fish = Path(os.environ.get("XDG_CONFIG_HOME") or HOME / ".config") / "fish"
    if shell == "fish" or fish.is_dir():
        files.append((fish / "conf.d" / "browser-tools-path.fish", "fish", "fish shells"))
    return files


# PATH itself, zsh's path array or fish's helpers. PYTHONPATH and PIPX_BIN_PATH do not help a shell find commands.
PATH_SETTING = re.compile(r"\bpath\b|\bfish_(?:add|user)_paths?\b", re.IGNORECASE)


def mentions(text, folder):
    """Return whether a non-comment line of a startup file already puts the folder on PATH, in a common spelling.

    The text is read, never run, so a check stays read-only and no startup file can hang or change anything. A line
    that names the folder in a PATH setting counts, conditional or not, which misses only unusual spellings: those
    get a harmless extra block that tests PATH before adding anything.
    """
    spellings = {folder.as_posix()}
    with contextlib.suppress(ValueError):
        rest = folder.relative_to(HOME).as_posix()
        spellings |= {f"$HOME/{rest}", f"${{HOME}}/{rest}", f"~/{rest}"}
    pattern = re.compile("|".join(re.escape(s) + r"(?=$|[\s:\"';)}])" for s in spellings))
    # A comment is not a setting, whether it fills the line or follows one.
    settings = (re.sub(r"(?:^|\s)#.*", "", line) for line in text.splitlines())
    return any(PATH_SETTING.search(line) and pattern.search(line) for line in settings)


def sources_profile(text):
    """Return whether a bash login file runs ~/.profile, so that file's PATH settings reach bash login shells too."""
    return bool(re.search(r"^[^#\n]*(?:^|[\s;&])(?:\.|source)\s+[\"']?(?:~|\$HOME|\$\{HOME\})/\.profile[\"']?(?=$|[\s;&|)])",
                          text, re.MULTILINE))


def startup_block(folder, syntax, login_guard=False):
    """Return this installer's PATH block for one shell syntax. It adds the folder only when PATH lacks it.

    The folder is written relative to $HOME, so the block holds no user name, and quoted so spaces stay safe.

    Args:
        folder: The command folder, inside the home folder.
        syntax: "sh" or "fish".
        login_guard: Skip the block in bash login shells, for a ~/.bashrc whose login file adds the folder itself.
    """
    rest = folder.relative_to(HOME).as_posix()
    notes = ["# Lets new shells find browser-use and browser-use-python. The browser tools installer maintains this block."]
    if syntax == "fish":
        value = "$HOME/" + re.sub(r'([\\"$])', r"\\\1", rest)
        body = [f'if not contains -- "{value}" $PATH', f'    set -gx PATH "{value}" $PATH', "end"]
    else:
        value = "$HOME/" + re.sub(r'([\\"$`])', r"\\\1", rest)
        body = ['case ":${PATH:-}:" in', f'    *:"{value}":*) ;;', f'    *) export PATH="{value}${{PATH:+:${{PATH}}}}" ;;',
                "esac"]
    if login_guard:
        notes.append("# Bash login shells skip it, because their login file already adds the folder.")
        body = ["if ! shopt -q login_shell 2>/dev/null; then", *("    " + line for line in body), "fi"]
    return "\n".join([BLOCK[0], *notes, *body, BLOCK[1]]) + "\n"


def peek(path):
    """Return a startup file's text for reading only, following a link, or "" when it cannot be read."""
    with contextlib.suppress(OSError, UnicodeDecodeError):
        return path.read_text(encoding="utf-8")
    return ""


def adds_folder(text, folder):
    """Return whether startup-file text puts the folder on PATH, through this installer's current block or another line."""
    lines = text.splitlines(keepends=True)
    with contextlib.suppress(ValueError):
        span = block_lines(lines)
        if span and "".join(lines[span[0]:span[1] + 1]).rstrip("\n") == startup_block(folder, "sh").rstrip("\n"):
            return True
    return mentions(text, folder)


def login_covers(folder):
    """Return whether bash login shells get the folder from their login file, the first of the three that bash reads.

    Ubuntu's stock ~/.profile runs ~/.bashrc and then always prepends ~/.local/bin. A WSL terminal is an interactive
    login shell, so an unguarded ~/.bashrc block would list the folder twice there.
    """
    login = next((HOME / name for name in (".bash_profile", ".bash_login", ".profile") if os.path.lexists(HOME / name)),
                 None)
    if login is None:
        return False
    text = peek(login)
    return adds_folder(text, folder) or (login.name != ".profile" and sources_profile(text)
                                         and adds_folder(peek(HOME / ".profile"), folder))


def read_startup(path):
    """Read a startup file this installer may edit, or explain why it must be left alone.

    Returns:
        (text, None) for a missing or editable file, else (None, reason). Links, linked folders, hard links and other
        users' files often belong to a dotfile manager or another account.
    """
    if os.path.islink(path):
        return None, "it is a link, perhaps from a dotfile manager"
    if os.path.realpath(path.parent) != str(path.parent):
        return None, "its folder leads somewhere else, perhaps through a dotfile manager's link"
    if not path.exists():
        return "", None
    info = path.stat()
    if not path.is_file() or info.st_nlink != 1 or info.st_uid != os.getuid():
        return None, "it is not a plain file of yours"
    try:
        return path.read_text(encoding="utf-8"), None
    except (OSError, UnicodeDecodeError):
        return None, "it could not be read as text"


def block_lines(lines):
    """Return the first and last line numbers of this installer's block, None when absent, or raise when damaged."""
    opens = [i for i, line in enumerate(lines) if line.rstrip("\r\n") == BLOCK[0]]
    closes = [i for i, line in enumerate(lines) if line.rstrip("\r\n") == BLOCK[1]]
    if not opens and not closes:
        return None
    if len(opens) != 1 or len(closes) != 1 or closes[0] < opens[0]:
        raise ValueError("its browser-tools PATH markers are incomplete or repeated")
    return opens[0], closes[0]


def startup_state(path, syntax, folder):
    """Describe, without changing anything, whether new shells that read this file will find the folder."""
    text, reason = read_startup(path)
    if text is None:
        return f"cannot be checked: {reason}"
    if not text and not path.exists():
        return "does not exist"
    try:
        span = block_lines(text.splitlines(keepends=True))
    except ValueError as error:
        return f"needs attention: {error}"
    if span or mentions(text, folder):
        return "adds the command folder"
    if syntax == "sh" and path.name in (".bash_profile", ".bash_login") and sources_profile(text):
        return "runs ~/.profile"
    return "does not add the command folder"


def persist(path, syntax, folder):
    """Add or update this installer's PATH block in one startup file.

    A file that already puts the folder on PATH is left as it is, and so is our own block when it is current. A new
    block is appended, so the rest of the file keeps its bytes, inode and mode.

    Returns:
        (changed, message). The message is None when nothing needed saying.
    """
    # startup_files() lists the login files first, so a block just added to one of them counts here.
    block = startup_block(folder, syntax, path == HOME / ".bashrc" and login_covers(folder))
    text, reason = read_startup(path)
    manual = f"Add these lines to {path} yourself:\n{block}"
    if text is None:
        # Someone who already added the lines by hand needs no reminder.
        if adds_folder(peek(path), folder):
            return False, None
        return False, f"Left {path} unchanged because {reason}. {manual}"
    lines = text.splitlines(keepends=True)
    try:
        span = block_lines(lines)
    except ValueError as error:
        return False, f"Left {path} unchanged because {error}. {manual}"
    if span:
        old = "".join(lines[span[0]:span[1] + 1])
        if old.rstrip("\n") == block.rstrip("\n"):
            return False, None
        updated = "".join(lines[:span[0]]) + block + "".join(lines[span[1] + 1:])
        mode = stat.S_IMODE(path.stat().st_mode)
        handle, temporary = tempfile.mkstemp(dir=path.parent, prefix=f".{path.name}.")
        try:
            with os.fdopen(handle, "w", encoding="utf-8", newline="") as output:
                output.write(updated)
            os.chmod(temporary, mode)
            os.replace(temporary, path)
        except BaseException:
            with contextlib.suppress(OSError):
                os.unlink(temporary)
            raise
        return True, f"Updated the browser tools PATH block in {path}."
    if mentions(text, folder):
        return False, None
    if syntax == "sh" and path.name in (".bash_profile", ".bash_login") and sources_profile(text) and \
            any(p == HOME / ".profile" for p, _, _ in startup_files()):
        return False, None
    if path.exists():
        with path.open("a", encoding="utf-8", newline="") as output:
            output.write(("" if not text else "\n" if text.endswith("\n") else "\n\n") + block)
    else:
        path.parent.mkdir(parents=True, exist_ok=True)
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644), "w", encoding="utf-8",
                       newline="") as output:
            output.write(block)
    return True, f"Added the command folder to PATH in {path}."


def export_line():
    """Return the command that puts the command folder on PATH in the current terminal, for the user's shell."""
    if user_shell() == "fish":
        return f"set -gx PATH {shlex.quote(str(bindir))} $PATH"
    return f'export PATH={shlex.quote(str(bindir))}:"$PATH"'


def finish(provider):
    """Make the verified commands usable by name, or under --check only report how they resolve."""
    if args.mode == "check":
        check_path(provider)
    else:
        setup_path(provider)


def check_path(provider):
    """Report where each command resolves and whether new shells will find it. Files are read, never run.

    Raises:
        Problem: when the commands work but this shell's PATH cannot find them by name.
    """
    shadow = windows_shadow()
    hidden = [name for name in (CLI, PYTHON) if not visible_command(name)]
    for name in (CLI, PYTHON):
        print(f"{name}: {bindir / (name + SUFFIX)}" + (" (not reachable by name: its folder is not on PATH)"
                                                       if name in hidden else ""))
    print(f"Provider: {provider}. Command folder: {bindir}.")
    inside = HOME in bindir.parents
    if not WINDOWS and inside:
        states = [(path, purpose, startup_state(path, syntax, bindir)) for path, syntax, purpose in startup_files()]
        for path, purpose, state in states:
            print(f"  {path} ({purpose}): {state}")
        if any(state.startswith(("does not add", "does not exist")) for _, _, state in states):
            print("Some new shells may not find the commands. Run the installer without --check to add the folder "
                  "to those startup files.")
    if shadow:
        raise Problem(f"The Linux tools work, but the Windows launcher {shadow} comes first on PATH. "
                      f"Use the full paths above or run: {export_line()}", 5)
    if hidden:
        if WINDOWS:
            fix = f"Run the installer without -Check to add {bindir} to your user PATH, then open a new terminal."
        else:
            fix = (f"Run: {export_line()}" + (". Run the installer without --check to add it to your shell startup "
                                              "files." if inside else ""))
        raise Problem(f"{' and '.join(hidden)} work, but {bindir} is not on this shell's PATH. Call them by full path, "
                      f"for example {bindir / (PYTHON + SUFFIX)}. {fix}", 5)


def setup_path(provider):
    """Persist the command folder on PATH for new shells and print how to use the commands in this terminal now.

    Only files inside the home folder are edited, and only when the command folder is inside it too. A system folder
    already has its PATH setting, and a custom folder elsewhere is the user's choice. The PowerShell launcher sets
    the Windows user PATH itself.
    """
    if WINDOWS:
        return
    # The installer calls every command by full path, so its own PATH needs no change.
    shadow = windows_shadow()
    visible = not shadow and all(shutil.which(name) for name in (CLI, PYTHON))
    if not args.shell_config:
        if not visible:
            print("Shell startup files were left unchanged (--no-shell-config).")
    elif HOME not in bindir.parents:
        if not visible:
            print(f"Shell startup files were left unchanged because {bindir} is outside your home folder.")
    else:
        # The install lock keeps two runs from both appending a block. DevGoat's install has no folder of ours to lock.
        lock = install_lock() if provider == "standalone" else contextlib.nullcontext()
        try:
            with lock:
                for path, syntax, _ in startup_files():
                    if HOME not in path.parents:
                        print(f"Left {path} unchanged because it is outside your home folder.")
                        continue
                    # The tools already work, so one unwritable file must not fail the run or skip the other files.
                    try:
                        changed, message = persist(path, syntax, bindir)
                    except OSError as error:
                        changed, message = False, (f"Left {path} unchanged ({type(error).__name__}). "
                                                   f"Add these lines to it yourself:\n{startup_block(bindir, syntax)}")
                    if message:
                        print(message, file=sys.stdout if changed else sys.stderr)
        except Problem as error:
            print(f"Shell startup files were left unchanged. {error}", file=sys.stderr)
    if shadow:
        print(f"Windows launcher {shadow} comes first. To use the Linux commands, run: {export_line()}")
    elif not visible:
        print(f"This terminal cannot find the commands by name yet. Open a new terminal, or run: {export_line()}")


def interrupted(signum, frame):
    raise KeyboardInterrupt


def stop(message, code):
    """Report a failed run and keep the package logs for diagnosis."""
    print(message, file=sys.stderr)
    if LOGS:
        print(f"Package logs: {LOGS}", file=sys.stderr)
    sys.exit(code)


if __name__ == "__main__":
    # Agents read stdout and stderr merged. A piped stdout is block-buffered, which would print warnings and errors
    # before the report lines they follow.
    sys.stdout.reconfigure(line_buffering=True)
    signal.signal(signal.SIGTERM, interrupted)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, interrupted)
    try:
        args = options()
        parent = Path(os.environ["LOCALAPPDATA"]) if WINDOWS else HOME / ".local/share"
        root = location("BROWSER_TOOLS_HOME", parent / "goatflow-browser-tools")
        bindir = location("BROWSER_TOOLS_BIN_DIR", HOME / ".local/bin") if os.environ.get("BROWSER_TOOLS_BIN_DIR") else default_bin()
        base = select_base(location("BROWSER_TOOLS_VENV", root / "venv"))
        pointer = base / ("current" if not WINDOWS and os.path.lexists(base / "current") else "current.txt")
        main()
        if LOGS:
            shutil.rmtree(LOGS, ignore_errors=True)
    except Problem as error:
        stop(error, error.code)
    except KeyboardInterrupt:
        stop("Browser setup interrupted.", 130)
    except (OSError, ValueError, RuntimeError) as error:
        stop(f"Setup stopped. Check paths, available space and permissions ({type(error).__name__}).", 1)
