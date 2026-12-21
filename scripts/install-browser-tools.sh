#!/usr/bin/env bash
# Linux, WSL and macOS entry point. Keep browser_tools.py beside this script.
set -euo pipefail

for option in "$@"; do
    case "$option" in
        -h|--help)
            cat <<'HELP'
Usage: bash scripts/install-browser-tools.sh [MODE] [OPTIONS]

Default: reuse working tools or install/repair the goat-flow standalone pair.
  --check     Offline diagnostics only. Both commands must be on PATH.
  --repair    Restore missing or broken managed components.
  --upgrade   Move to the pinned browser-use and Playwright versions in a verified release.
  --with-system-deps  Install missing Chromium libraries, ffmpeg (includes ffprobe) and
                      Python venv support with apt. Default on WSL. May request sudo.
  --no-system-deps    Skip system packages even on WSL.
  --require-gif       Fail if viewport capture or the five-frame GIF check fails.
  --help, -h          Show this help.

Requires Python 3.11+ and venv. Native Windows uses install-browser-tools.ps1.
browser-use controls an approved user/system Chrome or explicit CDP endpoint.
browser-use-python exposes Python Playwright and its managed Chromium.
DevGoat installs remain externally managed. Unknown commands are never replaced.
Checks use a private headless browser and loopback page. GIF support is optional.

Overrides:
  BROWSER_TOOLS_HOME     Default ~/.local/share/goatflow-browser-tools
  BROWSER_TOOLS_VENV     Default $BROWSER_TOOLS_HOME/venv (holds releases)
  BROWSER_TOOLS_BIN_DIR  Default ~/.local/bin or a writable user bin on PATH

Exit codes: 0 ready, 1 check/install failed, 2 usage, 3 command conflict, 4 unsafe path.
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
