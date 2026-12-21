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

PINS = ("1.0.12", "1.66.0")  # browser-use, playwright
CLI, PYTHON = "browser-use", "browser-use-python"
MARKER = "goatflow-browser-tools-wrapper"
WINDOWS = os.name == "nt"
HOME = Path.home().resolve()
REPO = Path(__file__).resolve().parents[1]
DEV = HOME / ".local/share/devgoat/browser-tools"
DEV_HINT = ("DevGoat manages these commands. Enable browser-use and Python Playwright + Chromium "
            "under Stacks & Tools > Browser Automation, save, then run Update tools and System Check.")
REPAIR_HINT = "Run -Repair on Windows or --repair on Unix."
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
    return Path(os.path.abspath(value))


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


def default_bin():
    local = HOME / ".local/bin"
    if not WINDOWS and str(local) not in os.get_exec_path() and not any(os.path.lexists(local / n) for n in NAMES):
        for folder in (HOME / "bin", Path("/usr/local/bin")):
            if str(folder) in os.get_exec_path() and folder.is_dir() and os.access(folder, os.W_OK):
                return folder
    return local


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
            'if [[ -f "$base/current.txt" ]]; then read -r release < "$base/current.txt"; base="$base/$release"; fi']
    if name == PYTHON and not WINDOWS:
        body += ['if [[ -z "${IN_DOCKER:-}" && $EUID == 0 ]]; then export IN_DOCKER=true; fi']
    body.append(f'exec "$base/{relative.as_posix()}" "$@"')
    return ("\n".join(body) + "\n").encode()


def legacy_wrapper(name):
    exe = binary(base, name)
    if name.endswith(".cmd"):
        return f'@echo off\r\nrem {MARKER}\r\n"{exe}" %*\r\nexit /b %ERRORLEVEL%\r\n'.encode()
    body = "#!/usr/bin/env bash\n# " + MARKER + "\n"
    if name == PYTHON and not WINDOWS:
        body += r"""# browser-use uses IN_DOCKER to decide whether Chrome needs --no-sandbox.
# Root shells in some containers do not expose /.dockerenv or cgroup hints, so
# set the hint at wrapper time before browser_use.config is imported.
if [[ -z "${IN_DOCKER:-}" ]] && [[ "$(id -u)" -eq 0 ]]; then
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
    if data in (wrapper(path.name), legacy_wrapper(path.name)):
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


def discover():
    """Reject shadows and mixed installations before any package or file changes."""
    kinds = {name: owner(bindir / name) for name in NAMES}
    for name, kind in kinds.items():
        if kind == "foreign":
            raise Problem(f"Refusing to replace another installer's command or link: {bindir / name}", 3)
    for name in (CLI, PYTHON):
        dest = bindir / (name + SUFFIX)
        visible = shutil.which(name)
        if visible and Path(visible).absolute() != dest:
            raise Problem(f"{name} resolves to {visible}. Check PATH and BROWSER_TOOLS_BIN_DIR ({bindir}).", 3)
        if not visible and args.mode == "check":
            if kinds[dest.name] == "missing":
                hint = DEV_HINT if "DevGoat" in kinds.values() else REPAIR_HINT
                raise Problem(f"{name} is missing from PATH and {bindir}. {hint}")
            raise Problem(f"{name} is missing from PATH. Check execute permissions and add {bindir} to PATH.")
    providers = set(kinds.values()) - {"missing"}
    if len(providers) > 1:
        raise Problem("Mixed providers. Resolve the conflicting wrappers before installing.", 3)
    if "DevGoat" in providers or (not providers and bindir == HOME / ".local/bin" and DEV.exists()):
        if "missing" in kinds.values() or not providers:
            raise Problem("DevGoat installation is incomplete. " + DEV_HINT, 3)
        return "DevGoat", kinds
    return "standalone", kinds


def active_environment(kinds):
    if os.path.lexists(pointer):
        if not plain_file(pointer):
            raise Problem("Refusing an unrecognized current.txt.", 4)
        name = pointer.read_text().strip()
        if not re.fullmatch(r"release\.[a-zA-Z0-9_-]+", name):
            raise Problem("Invalid release name in current.txt.", 4)
        env = base / name
        marker = env / ".goat-flow-owner"
        if redirected(env) or not plain_file(marker) or marker.read_text() != MARKER:
            raise Problem("Cannot establish ownership of the selected release.", 4)
        return env
    # A killed first install leaves only owned folders. They must not block the next attempt.
    if base.is_dir() and any(p.name != ".install.lock" and not owned_folder(p) for p in base.iterdir()):
        if "standalone" in kinds.values() and plain_file(base / "pyvenv.cfg"):
            return base
        raise Problem(f"{base} is not a recognizable Python venv owned by goat-flow, so it was left alone. "
                      "If an earlier goat-flow run created it, delete it and run again, "
                      "or set BROWSER_TOOLS_VENV to an empty folder.", 4)
    return None


def owned_folder(path):
    """Return whether path is a release or publish folder that this installer created."""
    if redirected(path) or not path.is_dir():
        return False
    if path.name.startswith(".gf-release-"):
        return all(p.name in ("incoming", "previous") and plain_file(p) for p in path.iterdir())
    marker = path / ".goat-flow-owner"
    return path.name.startswith("release.") and plain_file(marker) and marker.read_text() == MARKER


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
            match = re.search(r"browser-use\s+(\d+\.\d+\.\d+)", version.stdout)
            if match:
                versions[0] = match.group(1)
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


def build(env):
    run([sys.executable, "-I", "-m", "venv", str(env)], "Creating standalone venv")
    python = binary(env, PYTHON)
    run([python, "-I", "-m", "pip", "install", "--no-input", "--disable-pip-version-check",
         "browser-use==" + PINS[0], "playwright==" + PINS[1]],
        "Installing pinned browser-use and Playwright (can take a few minutes)")
    run([python, "-I", "-m", "pip", "check"], "Checking package dependencies")
    install_playwright_chromium(python)
    status = probe(binary(env, CLI), python)
    if status[:2] != PINS:
        raise Problem("Candidate browser-use or Playwright version differs from the pinned versions.")
    if args.require_gif and status[2] != "ready":
        raise Problem("Candidate recording failed: " + status[2])


def snapshot(path):
    if owner(path) == "missing":
        return None
    if owner(path) != "standalone":
        raise Problem(f"Command ownership changed: {path}", 3)
    return path.read_bytes(), stat.S_IMODE(path.stat().st_mode)


def publish(candidate, initial, previous):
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
            incoming.write_bytes((candidate.name + "\n").encode())
        if previous:
            (Path(links) / "previous").write_bytes(previous)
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


def prune(keep, drop_legacy):
    """Free space after a verified switch. Only folders owned by this installer are removed.

    Args:
        keep: Release names to retain: the active one and the one it replaced, which a running session may still use.
        drop_legacy: Remove the migrated venv layout at the base folder, once two switches have passed.
    """
    targets = []
    with contextlib.suppress(OSError):
        targets = [p for p in base.iterdir() if p.name not in keep and owned_folder(p)]
        if drop_legacy and plain_file(base / "pyvenv.cfg"):
            targets += [base / name for name in (*VENV_LAYOUT, "pyvenv.cfg") if os.path.lexists(base / name)]
    for path in targets:
        try:
            if path.is_dir() and not redirected(path):
                shutil.rmtree(path)
            else:
                path.unlink()
        except OSError as error:
            print(f"Could not remove unused {path} ({type(error).__name__}).", file=sys.stderr)


def read_pointer():
    if not os.path.lexists(pointer):
        return None
    if not plain_file(pointer):
        raise Problem("Unexpected release pointer.", 4)
    return pointer.read_bytes()


@contextlib.contextmanager
def install_lock():
    base.mkdir(parents=True, exist_ok=True)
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
            raise Problem("Another browser setup is running. Retry after it finishes.") from error
        yield


def update(expected):
    with install_lock():
        validate_paths()
        provider, kinds = discover()
        if provider != "standalone" or active_environment(kinds) != expected:
            raise Problem("The installation changed during the check. Run again.", 4)
        initial = {bindir / name: snapshot(bindir / name) for name in NAMES}
        previous = read_pointer()
        if not expected:
            ensure_venv_support()  # A fresh install always builds, so fail before any system package step.
        prepare_recording()
        if args.require_gif and not (shutil.which("ffmpeg") and shutil.which("ffprobe")):
            raise Problem("Install FFmpeg with ffprobe or allow system dependencies.")
        ensure_driver()
        if expected:
            try:
                status = probe(binary(expected, CLI), binary(expected, PYTHON))
            except Problem as error:
                print(f"Standalone repair needed. {error}", file=sys.stderr)
            else:
                if args.mode != "upgrade" or status[:2] == PINS:
                    if args.require_gif and status[2] != "ready":
                        raise Problem("Recording check failed: " + status[2])
                    return publish(None, initial, previous)
            ensure_venv_support()
        validate_paths()
        candidate = Path(tempfile.mkdtemp(prefix="release.", dir=base))
        try:
            (candidate / ".goat-flow-owner").write_text(MARKER)
            build(candidate)
            status = publish(candidate, initial, previous)
        finally:
            # Never remove a prior venv, or a release if activation survived interruption.
            if (base.resolve() == base and candidate.parent == base and not redirected(candidate)
                    and candidate.is_dir() and read_pointer() != (candidate.name + "\n").encode()):
                shutil.rmtree(candidate)
        # read_pointer() returns the raw pointer bytes, so decode before comparing them with folder names.
        prune({candidate.name, previous.decode().strip() if previous else None}, drop_legacy=previous is not None)
        return status


def main():
    validate_paths()
    provider, kinds = discover()
    cli, python = bindir / (CLI + SUFFIX), bindir / (PYTHON + SUFFIX)
    if provider == "DevGoat":
        print("DevGoat detected. Leaving its commands, packages and browser cache unchanged.")
        try:
            report(probe(cli, python, external=True))
        except Problem as error:
            raise Problem(f"{error} {DEV_HINT}") from error
        if args.mode in ("repair", "upgrade"):
            print(DEV_HINT)
        return
    active = active_environment(kinds)
    if active and "missing" not in kinds.values():
        try:
            status = probe(cli, python)
        except Problem as error:
            if args.mode == "check":
                raise Problem(f"{error} {REPAIR_HINT}") from error
            print(error, file=sys.stderr)
        else:
            upgrade = args.mode == "upgrade" and status[:2] != PINS
            recording = args.deps and status[2] != "ready" and args.install_recording
            if not upgrade and not recording:
                report(status)
                if status[:2] != PINS:
                    print("Use -Upgrade on Windows or --upgrade on Unix to adopt the pinned versions.")
                return
    elif args.mode == "check":
        raise Problem("Standalone install incomplete. " + REPAIR_HINT)
    report(update(active))


def interrupted(signum, frame):
    raise KeyboardInterrupt


def stop(message, code):
    """Report a failed run and keep the package logs for diagnosis."""
    print(message, file=sys.stderr)
    if LOGS:
        print(f"Package logs: {LOGS}", file=sys.stderr)
    sys.exit(code)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, interrupted)
    if hasattr(signal, "SIGHUP"):
        signal.signal(signal.SIGHUP, interrupted)
    try:
        args = options()
        parent = Path(os.environ["LOCALAPPDATA"]) if WINDOWS else HOME / ".local/share"
        root = location("BROWSER_TOOLS_HOME", parent / "goatflow-browser-tools")
        base = location("BROWSER_TOOLS_VENV", root / "venv")
        pointer = base / "current.txt"
        bindir = location("BROWSER_TOOLS_BIN_DIR", default_bin())
        main()
        if LOGS:
            shutil.rmtree(LOGS, ignore_errors=True)
        if not WINDOWS and str(bindir) not in os.get_exec_path():
            print("Add the command directory to PATH: export PATH=" + shlex.quote(str(bindir)) + ':"$PATH"')
    except Problem as error:
        stop(error, error.code)
    except KeyboardInterrupt:
        stop("Browser setup interrupted.", 130)
    except (OSError, ValueError, RuntimeError) as error:
        stop(f"Setup stopped. Check paths, available space and permissions ({type(error).__name__}).", 1)
