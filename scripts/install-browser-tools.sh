#!/usr/bin/env bash
# Linux, WSL and macOS entry point. Keep browser_tools.py beside this script.
set -euo pipefail

for option in "$@"; do
    case "$option" in
        -h|--help)
            cat <<'HELP'
Usage: bash scripts/install-browser-tools.sh [MODE] [OPTIONS]

Default: install, repair or move the goat-flow standalone pair up to the pinned
browser-use and Playwright versions. Each pin is a minimum: a working install at or
above it is reused, and a newer package is never downgraded.
After a verified switch, unused Chromium builds and the old single venv's
packages are removed. The previous versioned release is kept.
Then new shells get the command folder on PATH: a marked block is added to the
startup files your shells read, unless they already add it.
  --check     Read-only diagnostics: versions, command locations, PATH and startup
              files. Runs no startup file and changes nothing.
  --repair    Restore missing or broken components. Keep a working pair at its installed versions.
  --upgrade   Same as the default.
  --no-modify-path    Leave shell startup files unchanged. --no-shell-config is an alias.
  --with-system-deps  Install missing Chromium libraries, ffmpeg (includes ffprobe) and
                      Python venv support with apt. Default on WSL. May request sudo.
  --no-system-deps    Skip system packages even on WSL.
  --require-gif       Fail if viewport capture or the five-frame GIF check fails.
  --help, -h          Show this help.

Requires Python 3.11+ and venv. Native Windows uses install-browser-tools.ps1.
browser-use controls an approved user/system Chrome or explicit CDP endpoint.
browser-use-python exposes Python Playwright and its managed Chromium.
DevGoat is optional. The default also upgrades verified complete DevGoat pairs.
For split or partial installs, run DevGoat Update tools.
Unknown commands are never replaced.
Checks use a private headless browser and loopback page. GIF support is optional.

Overrides:
  BROWSER_TOOLS_HOME     Default ~/.local/share/goatflow-browser-tools
  BROWSER_TOOLS_VENV     Default $BROWSER_TOOLS_HOME/venv (holds releases)
  BROWSER_TOOLS_BIN_DIR  Default ~/.local/bin. An existing pair in ~/bin stays there.

Exit codes: 0 ready, 1 check/install failed, 2 usage, 3 conflict or busy lock,
            4 unsafe path or version, 5 working but off PATH or shadowed,
            6 upgrade requires the owning installer.
HELP
            exit 0 ;;
    esac
done

script_dir=$(CDPATH='' cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# Prefer a Python that can build a venv. One without venv support still runs --check and
# DevGoat detection. browser_tools.py stops it before any install step that needs a venv.
fallback=
for python in python3.13 python3.12 python3.11 python3 python; do
    command -v "$python" >/dev/null || continue
    "$python" -I -B -c 'import sys; sys.exit(sys.version_info < (3, 11))' 2>/dev/null || continue
    if "$python" -I -B -c 'import ensurepip, venv' 2>/dev/null; then
        exec "$python" -I -B "$script_dir/browser_tools.py" "$@"
    fi
    fallback=${fallback:-$python}
done
if [[ -n "$fallback" ]]; then
    exec "$fallback" -I -B "$script_dir/browser_tools.py" "$@"
fi
echo 'Python 3.11 or newer is required.' >&2
exit 1
