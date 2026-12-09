<#
.SYNOPSIS
Install browser-use, Python Playwright, Playwright's managed Chromium and ffmpeg on native Windows.

.DESCRIPTION
Windows counterpart of scripts/install-browser-tools.sh. It creates a user-local Python venv with two
deliberately separate entry points: browser-use controls an approved user/system Chrome or explicit CDP
endpoint; browser-use-python exposes Python Playwright and its managed Chromium.

- Default install root: %LOCALAPPDATA%\goatflow-browser-tools, with the venv in its venv folder.
- Wrappers go to %USERPROFILE%\.local\bin: a .cmd file for PowerShell and cmd, plus an extensionless Bash
  script for Git Bash, which does not run .cmd files by their bare name.
- The wrapper folder is added to the user PATH unless -NoModifyPath is passed.
- ffmpeg (which ships ffprobe) is installed with winget for GIF recording unless -NoSystemDeps is passed.
  Missing GIF tools only produce a warning; browser-use and Playwright still count as installed.
- Every run rebuilds the venv and rewrites all four wrappers, replacing ones another installer wrote (for
  example uv or pipx), so a rerun always repairs a broken or partial install. It still refuses to delete a
  venv path that is not a Python venv or that contains the profile folder or checkout, and refuses to
  replace a folder, symbolic link, junction or hard link at a wrapper path.
- Relative BROWSER_TOOLS_* folders are resolved against the current folder before any path is built.
- The install fails unless browser-use and browser-use-python resolve by name to its wrappers.
- WSL, Linux and macOS use scripts/install-browser-tools.sh instead.

Exit codes: 0 installed and verified; 1 install, command lookup or Chromium verification failed; 3 a
folder or link sits at a wrapper path; 4 the venv path is unsafe to remove.

.EXAMPLE
powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-browser-tools.ps1
#>
[CmdletBinding()]
param(
    [switch]$NoSystemDeps,
    [switch]$NoModifyPath,
    [switch]$Help
)

Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Show-Usage {
    @'
Usage: scripts\install-browser-tools.ps1 [-NoSystemDeps] [-NoModifyPath] [-Help]

Options:
  -NoSystemDeps   Skip installing ffmpeg with winget; GIF recording then reports unavailable.
  -NoModifyPath   Leave the user PATH alone and print the folder to add instead.
  -Help           Show this help.

Every run rebuilds the venv and rewrites the browser-use and browser-use-python
wrappers, including ones uv or pipx wrote.

Environment overrides (a relative folder is resolved against the current folder):
  BROWSER_TOOLS_HOME     Install root. Default: %LOCALAPPDATA%\goatflow-browser-tools
  BROWSER_TOOLS_VENV     Virtualenv path. Default: %BROWSER_TOOLS_HOME%\venv
  BROWSER_TOOLS_BIN_DIR  Wrapper folder. Default: %USERPROFILE%\.local\bin
'@ | Write-Host
}

if ($Help) {
    Show-Usage
    exit 0
}

function Write-Step([string]$Message) { Write-Host $Message -ForegroundColor Cyan }
function Write-Ok([string]$Message) { Write-Host $Message -ForegroundColor Green }
function Write-Warn([string]$Message) { Write-Host $Message -ForegroundColor Yellow }
function Write-Fail([string]$Message) { [Console]::Error.WriteLine($Message) }

# Resolve a folder setting against the caller's current folder, so the wrappers and PATH entry work from any directory.
# A drive root keeps its separator: without it, C: would mean the current folder on drive C.
function Resolve-FolderSetting([string]$Path) {
    $resolved = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path))
    if ($resolved -eq [IO.Path]::GetPathRoot($resolved)) {
        return $resolved
    }
    return $resolved.TrimEnd([char[]]@('\', '/'))
}

$UserHome = [Environment]::GetFolderPath('UserProfile')
$LocalAppData = [Environment]::GetFolderPath('LocalApplicationData')
$InstallRoot = Resolve-FolderSetting $(if ($env:BROWSER_TOOLS_HOME) { $env:BROWSER_TOOLS_HOME } else { Join-Path $LocalAppData 'goatflow-browser-tools' })
$VenvDir = Resolve-FolderSetting $(if ($env:BROWSER_TOOLS_VENV) { $env:BROWSER_TOOLS_VENV } else { Join-Path $InstallRoot 'venv' })
$BinDir = Resolve-FolderSetting $(if ($env:BROWSER_TOOLS_BIN_DIR) { $env:BROWSER_TOOLS_BIN_DIR } else { Join-Path $UserHome '.local\bin' })
$WrapperMarker = 'goatflow-browser-tools-wrapper'
$VenvPython = Join-Path $VenvDir 'Scripts\python.exe'
$VenvBrowserUse = Join-Path $VenvDir 'Scripts\browser-use.exe'
$WrapperPyCmd = Join-Path $BinDir 'browser-use-python.cmd'
$WrapperPySh = Join-Path $BinDir 'browser-use-python'
$WrapperBuCmd = Join-Path $BinDir 'browser-use.cmd'
$WrapperBuSh = Join-Path $BinDir 'browser-use'
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

# Run a native command with its output streaming to the console and return its exit code.
# Windows PowerShell 5.1 turns native stderr into terminating errors under 'Stop', so the call runs under 'Continue'.
function Invoke-Streaming {
    param([string]$FilePath, [string[]]$Arguments = @())
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        & $FilePath @Arguments | Out-Host
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
}

# Run a native command and return its combined stdout and stderr with the exit code; InputText, when given, is sent to stdin.
function Invoke-Captured {
    param([string]$FilePath, [string[]]$Arguments = @(), [string]$InputText)
    $previous = $ErrorActionPreference
    $ErrorActionPreference = 'Continue'
    try {
        if ($PSBoundParameters.ContainsKey('InputText')) {
            $lines = $InputText | & $FilePath @Arguments 2>&1
        } else {
            $lines = & $FilePath @Arguments 2>&1
        }
        $code = $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $previous
    }
    $text = (@($lines) | ForEach-Object { "$_" }) -join "`n"
    return [pscustomobject]@{ ExitCode = $code; Output = $text }
}

function Confirm-NativeSuccess([int]$ExitCode, [string]$Step) {
    if ($ExitCode -ne 0) {
        Write-Fail "$Step failed with exit code $ExitCode."
        exit 1
    }
}

function Write-TextFile([string]$Path, [string]$Text) {
    [IO.File]::WriteAllText($Path, $Text, $Utf8NoBom)
}

function Get-NormalPath([string]$Path) {
    $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    return [IO.Path]::GetFullPath($resolved).TrimEnd([char[]]@('\', '/'))
}

# Report whether removing the candidate would also remove the protected location; a drive root contains everything.
function Test-SameOrAncestor([string]$Candidate, [string]$Protected) {
    $candidatePath = Get-NormalPath $Candidate
    $protectedPath = Get-NormalPath $Protected
    if ($candidatePath -match '^[A-Za-z]:$') {
        return $true
    }
    return ($protectedPath -ieq $candidatePath) -or
        $protectedPath.StartsWith($candidatePath + '\', [StringComparison]::OrdinalIgnoreCase)
}

function Find-Python {
    $candidates = New-Object System.Collections.Generic.List[object]
    foreach ($version in '3.13', '3.12', '3.11') {
        $candidates.Add(@{ File = 'py'; Prefix = @("-$version") })
    }
    foreach ($name in 'python3.13', 'python3.12', 'python3.11', 'python3', 'python') {
        $candidates.Add(@{ File = $name; Prefix = @() })
    }
    foreach ($candidate in $candidates) {
        if (-not (Get-Command $candidate.File -CommandType Application -ErrorAction SilentlyContinue)) {
            continue
        }
        # The Microsoft Store alias for python.exe exits non-zero when given arguments, so it fails this probe.
        $probeArguments = $candidate.Prefix + @('-c', 'import sys; print(sys.executable) if sys.version_info >= (3, 11) else sys.exit(1)')
        $probe = Invoke-Captured -FilePath $candidate.File -Arguments $probeArguments
        $printed = @($probe.Output -split "`n" | Where-Object { $_.Trim() })
        if ($probe.ExitCode -ne 0 -or $printed.Count -eq 0) {
            continue
        }
        $executable = $printed[-1].Trim()
        if (Test-Path -LiteralPath $executable -PathType Leaf) {
            return $executable
        }
    }
    return $null
}

# Stop with exit 3 when a folder or link sits at a wrapper path: writing through a link would change the file it points to.
# Returns whether a plain file is there. The attributes describe the entry itself, so a link whose target is gone is still refused.
# A hard link carries no link attribute; Get-Item reports it by its extra names.
function Confirm-WrapperEntry([string]$Path) {
    try {
        $attributes = [IO.File]::GetAttributes($Path)
    } catch [IO.FileNotFoundException], [IO.DirectoryNotFoundException] {
        return $false
    }
    if ($attributes -band [IO.FileAttributes]::ReparsePoint) {
        Write-Fail "Refusing to replace a link at a wrapper path: $Path"
        exit 3
    }
    if ($attributes -band [IO.FileAttributes]::Directory) {
        Write-Fail "Refusing to overwrite directory: $Path"
        exit 3
    }
    if ((Get-Item -LiteralPath $Path -Force).LinkType -eq 'HardLink') {
        Write-Fail "Refusing to replace a hard-linked file at a wrapper path: $Path"
        exit 3
    }
    return $true
}

# Report what an existing wrapper is before this run replaces it; a folder or link at the wrapper path stops the install.
# Wrappers from this script are recognized by the marker or by naming the current install root; anything else came from another installer.
function Confirm-WrapperReplaceable([string]$Path) {
    if (-not (Confirm-WrapperEntry $Path)) {
        return
    }
    $content = [IO.File]::ReadAllText($Path)
    if ($content.Contains($WrapperMarker)) {
        return
    }
    foreach ($spelling in ($InstallRoot + '\'), ($InstallRoot.Replace('\', '/') + '/')) {
        if ($content.IndexOf($spelling, [StringComparison]::OrdinalIgnoreCase) -ge 0) {
            Write-Warn "Upgrading wrapper from previous install: $Path"
            return
        }
    }
    Write-Warn "Replacing wrapper from another installer: $Path"
}

# Write one wrapper after checking its entry again: package installation runs between the preflight and these writes.
function Write-Wrapper([string]$Path, [string]$Text) {
    $null = Confirm-WrapperEntry $Path
    Write-TextFile $Path $Text
}

# Refuse broad or unrecognizable venv targets before the installer replaces an existing browser environment.
function Confirm-SafeVenvRemoval {
    $checkoutRoot = Join-Path $PSScriptRoot '..'
    if (Get-Command git -CommandType Application -ErrorAction SilentlyContinue) {
        $topLevel = Invoke-Captured -FilePath 'git' -Arguments @('-C', $PSScriptRoot, 'rev-parse', '--show-toplevel')
        if ($topLevel.ExitCode -eq 0 -and $topLevel.Output.Trim()) {
            $checkoutRoot = $topLevel.Output.Trim()
        }
    }
    $workingDirectory = (Get-Location -PSProvider FileSystem).Path
    foreach ($protected in $UserHome, $InstallRoot, $workingDirectory, $checkoutRoot) {
        if (Test-SameOrAncestor $VenvDir $protected) {
            Write-Fail "Refusing to remove broad venv path: $(Get-NormalPath $VenvDir)"
            exit 4
        }
    }
    # Without Python's venv marker this may be an ordinary user folder rather than a disposable environment.
    if (-not (Test-Path -LiteralPath (Join-Path $VenvDir 'pyvenv.cfg') -PathType Leaf)) {
        Write-Fail "Refusing to remove $VenvDir because it is not a recognizable Python venv"
        Write-Fail "Expected marker: $(Join-Path $VenvDir 'pyvenv.cfg')"
        exit 4
    }
}

# The GIF recording playbook encodes frames with ffmpeg's palettegen and paletteuse filters and inspects the result with ffprobe.
# Returns 'ready', 'missing' (ffmpeg or ffprobe not on PATH) or 'no-filters'.
function Test-GifTools {
    $ffmpeg = Get-Command ffmpeg -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    $ffprobe = Get-Command ffprobe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $ffmpeg -or -not $ffprobe) {
        return 'missing'
    }
    $filters = Invoke-Captured -FilePath $ffmpeg.Source -Arguments @('-hide_banner', '-filters')
    if ($filters.ExitCode -eq 0 -and $filters.Output -match '\bpalettegen\b' -and $filters.Output -match '\bpaletteuse\b') {
        return 'ready'
    }
    return 'no-filters'
}

# winget adds its command-links folder to the user PATH; reload PATH so this session finds ffmpeg without a new terminal.
function Update-SessionPath {
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $user = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = (@($env:Path, $machine, $user) | Where-Object { $_ }) -join ';'
}

# Install ffmpeg only when winget exists and -NoSystemDeps is absent; any other outcome is reported in the summary instead of failing the install.
function Install-GifTools {
    if ((Test-GifTools) -eq 'ready') {
        Write-Ok 'ffmpeg and ffprobe already installed'
        return
    }
    if ($NoSystemDeps) {
        return
    }
    $winget = Get-Command winget -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $winget) {
        return
    }
    Write-Step 'Installing ffmpeg for GIF recording (winget package Gyan.FFmpeg)'
    # winget exits non-zero when the package is already installed, so the follow-up check decides the outcome.
    $null = Invoke-Streaming -FilePath $winget.Source -Arguments @(
        'install', '--id', 'Gyan.FFmpeg', '--exact', '--silent',
        '--accept-package-agreements', '--accept-source-agreements'
    )
    Update-SessionPath
}

function Test-PathListContains([string]$PathList, [string]$Directory) {
    $target = Get-NormalPath $Directory
    foreach ($entry in ($PathList -split ';')) {
        if (-not $entry.Trim()) {
            continue
        }
        try {
            if ((Get-NormalPath ([Environment]::ExpandEnvironmentVariables($entry.Trim()))) -ieq $target) {
                return $true
            }
        } catch {
            continue
        }
    }
    return $false
}

# Prepend the folder to the user PATH, keeping other entries unexpanded (for example %USERPROFILE%) as REG_EXPAND_SZ.
function Add-UserPathEntry([string]$Directory) {
    $key = Get-Item -LiteralPath 'HKCU:\Environment'
    $raw = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    if (Test-PathListContains $raw $Directory) {
        return $false
    }
    $entries = @($Directory) + @($raw -split ';' | Where-Object { $_ })
    Set-ItemProperty -LiteralPath 'HKCU:\Environment' -Name 'Path' -Value ($entries -join ';') -Type ExpandString
    # Setting and clearing a throwaway user variable makes Windows broadcast the change, so new terminals see the PATH.
    $broadcastName = 'goatflow-browser-tools-' + [guid]::NewGuid().ToString()
    [Environment]::SetEnvironmentVariable($broadcastName, '1', 'User')
    [Environment]::SetEnvironmentVariable($broadcastName, [NullString]::Value, 'User')
    return $true
}

function Get-FreeLoopbackPort {
    $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, 0)
    $listener.Start()
    try {
        return $listener.LocalEndpoint.Port
    } finally {
        $listener.Stop()
    }
}

function Test-UrlReady([string]$Url, [int]$Attempts) {
    for ($attempt = 0; $attempt -lt $Attempts; $attempt++) {
        try {
            Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 1 | Out-Null
            return $true
        } catch {
            Start-Sleep -Milliseconds 100
        }
    }
    return $false
}

function Stop-ProcessTree($Process) {
    if ($null -eq $Process -or $Process.HasExited) {
        return
    }
    $null = Invoke-Captured -FilePath 'taskkill.exe' -Arguments @('/PID', "$($Process.Id)", '/T', '/F')
}

function Format-ProcessArgument([string]$Value) {
    return '"' + $Value + '"'
}

$LaunchProbe = @'
from playwright.sync_api import sync_playwright
import sys

try:
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        page = browser.new_page()
        page.goto("data:text/html,<h1>ok</h1>")
        title = page.content()
        browser.close()
        if "ok" in title:
            print("Chromium launched and rendered a page successfully")
        else:
            print("Chromium launched but page content was unexpected", file=sys.stderr)
            sys.exit(1)
except Exception as e:
    print(f"Chromium failed to launch: {e}", file=sys.stderr)
    sys.exit(1)
'@

$ScreencastProbe = @'
from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    try:
        page = browser.new_page()
        frames = []
        page.screencast.start(on_frame=lambda frame: frames.append(bool(frame["data"])))
        try:
            page.set_content("<p>Recording probe</p>")
            # A slow host can take over a second to deliver the first frame, so wait up to 5 seconds for one.
            for _ in range(50):
                if any(frames):
                    break
                page.wait_for_timeout(100)
        finally:
            page.screencast.stop()
    finally:
        browser.close()
if not any(frames):
    raise SystemExit("Playwright screencast delivered no viewport frames")
print("Playwright screencast delivered viewport frames")
'@

# Keeps an isolated Playwright Chromium open with a loopback CDP endpoint until the stop file appears (or five minutes pass).
$CdpBrowser = @'
import os
import sys
import time

from playwright.sync_api import sync_playwright

port, stop_file = sys.argv[1], sys.argv[2]
deadline = time.monotonic() + 300
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(
        headless=True,
        args=[
            "--remote-debugging-address=127.0.0.1",
            f"--remote-debugging-port={port}",
        ],
    )
    while not os.path.exists(stop_file) and time.monotonic() < deadline:
        time.sleep(0.1)
    browser.close()
'@

$BrowserUseSmoke = @'
import os

drain_events()
new_tab(os.environ["BROWSER_USE_SMOKE_URL"])
wait_for_load()
events = drain_events()
console_error_count = sum(
    event.get("method") == "Runtime.exceptionThrown"
    or (
        event.get("method") == "Runtime.consoleAPICalled"
        and (event.get("params") or {}).get("type") == "error"
    )
    for event in events
)
print(page_info())
print(js("document.title"))
print(capture_screenshot())
print(f"console_errors={console_error_count}")
'@

# Smoke the generated browser-use wrapper against a localhost page through an isolated loopback CDP browser.
# Returns an object with Ok and Message; every process and file it starts is removed before it returns.
function Test-BrowserUseCli([string]$WorkDir) {
    $help = Invoke-Captured -FilePath $WrapperBuCmd -Arguments @('--help')
    if ($help.ExitCode -ne 0) {
        return [pscustomobject]@{ Ok = $false; Message = $help.Output }
    }
    if (-not ($help.Output.Contains("browser-use <<'PY'") -and $help.Output.Contains('page_info()'))) {
        return [pscustomobject]@{ Ok = $false; Message = "Installed browser-use does not expose the required CLI 3.0 stdin-Python interface.`n$($help.Output)" }
    }

    $smokeDir = Join-Path $WorkDir 'smoke'
    $smokeFile = Join-Path $smokeDir 'browser-use-smoke.html'
    $cdpScript = Join-Path $WorkDir 'cdp-browser.py'
    $stopFile = Join-Path $WorkDir 'cdp-browser.stop'
    New-Item -ItemType Directory -Force -Path $smokeDir, (Join-Path $WorkDir 'home'), (Join-Path $WorkDir 'runtime'), (Join-Path $WorkDir 'tmp') | Out-Null
    Write-TextFile $smokeFile '<!doctype html><title>goat-flow browser-use smoke</title><h1>ok</h1><script>console.error("goat-flow smoke error")</script>'
    Write-TextFile $cdpScript $CdpBrowser
    $httpPort = Get-FreeLoopbackPort
    $cdpPort = Get-FreeLoopbackPort
    $cdpUrl = "http://127.0.0.1:$cdpPort"
    $smokeUrl = "http://127.0.0.1:$httpPort/browser-use-smoke.html"

    $smokeEnvironment = @{
        BROWSER_USE_SMOKE_URL = $smokeUrl
        BH_HOME = (Join-Path $WorkDir 'home')
        BH_RUNTIME_DIR = (Join-Path $WorkDir 'runtime')
        BH_TMP_DIR = (Join-Path $WorkDir 'tmp')
        BU_CDP_URL = $cdpUrl
    }
    $savedEnvironment = @{}
    foreach ($name in $smokeEnvironment.Keys) {
        $savedEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
        [Environment]::SetEnvironmentVariable($name, $smokeEnvironment[$name], 'Process')
    }

    $httpProcess = $null
    $cdpProcess = $null
    try {
        $httpProcess = Start-Process -FilePath $VenvPython -PassThru -NoNewWindow `
            -ArgumentList @('-m', 'http.server', "$httpPort", '--bind', '127.0.0.1', '--directory', (Format-ProcessArgument $smokeDir)) `
            -RedirectStandardOutput (Join-Path $WorkDir 'http.log') -RedirectStandardError (Join-Path $WorkDir 'http.err.log')
        $cdpProcess = Start-Process -FilePath $VenvPython -PassThru -NoNewWindow `
            -ArgumentList @((Format-ProcessArgument $cdpScript), "$cdpPort", (Format-ProcessArgument $stopFile)) `
            -RedirectStandardOutput (Join-Path $WorkDir 'chromium.log') -RedirectStandardError (Join-Path $WorkDir 'chromium.err.log')

        if (-not (Test-UrlReady $smokeUrl 50)) {
            return [pscustomobject]@{ Ok = $false; Message = 'Local browser-use smoke page did not become ready.' }
        }
        if (-not (Test-UrlReady "$cdpUrl/json/version" 100)) {
            return [pscustomobject]@{ Ok = $false; Message = 'Isolated Playwright Chromium did not expose its loopback CDP endpoint.' }
        }

        $cli = Invoke-Captured -FilePath $WrapperBuCmd -InputText $BrowserUseSmoke
        if ($cli.ExitCode -ne 0) {
            return [pscustomobject]@{ Ok = $false; Message = $cli.Output }
        }
        if (-not $cli.Output.Contains('goat-flow browser-use smoke')) {
            return [pscustomobject]@{ Ok = $false; Message = "browser-use CLI title check returned unexpected output: $($cli.Output)" }
        }
        if (-not $cli.Output.Contains('console_errors=1')) {
            return [pscustomobject]@{ Ok = $false; Message = "browser-use CLI console-event check returned unexpected output: $($cli.Output)" }
        }
        return [pscustomobject]@{ Ok = $true; Message = 'browser-use CLI 3.0 opened, read, and captured an isolated local page successfully' }
    } finally {
        $null = Invoke-Captured -FilePath $WrapperBuCmd -Arguments @('--reload')
        Write-TextFile $stopFile 'stop'
        if ($null -ne $cdpProcess -and -not $cdpProcess.WaitForExit(10000)) {
            Stop-ProcessTree $cdpProcess
        }
        Stop-ProcessTree $httpProcess
        foreach ($name in $savedEnvironment.Keys) {
            [Environment]::SetEnvironmentVariable($name, $savedEnvironment[$name], 'Process')
        }
    }
}

Write-Step 'Installing browser tools for local browser automation'

$PythonCmd = Find-Python
if (-not $PythonCmd) {
    Write-Fail 'Python 3.11+ is required for browser-use.'
    Write-Fail 'Install Python 3.11+ first (for example: winget install --id Python.Python.3.13 --exact), then rerun this script.'
    exit 1
}
Write-Ok "Python found: $PythonCmd"
Write-Ok "Wrapper dir: $BinDir"

# Fail fast if a folder blocks a wrapper path, before doing the expensive install.
foreach ($wrapper in $WrapperPyCmd, $WrapperPySh, $WrapperBuCmd, $WrapperBuSh) {
    Confirm-WrapperReplaceable $wrapper
}

# A fresh venv on every run repairs a broken or partial earlier install without a separate switch.
if (Test-Path -LiteralPath $VenvDir) {
    Confirm-SafeVenvRemoval
    Write-Warn "Removing existing venv: $VenvDir"
    Remove-Item -LiteralPath $VenvDir -Recurse -Force
}

New-Item -ItemType Directory -Force -Path $InstallRoot, $BinDir | Out-Null

if (-not (Test-Path -LiteralPath $VenvPython -PathType Leaf)) {
    Write-Step "Creating venv: $VenvDir"
    Confirm-NativeSuccess (Invoke-Streaming -FilePath $PythonCmd -Arguments @('-m', 'venv', $VenvDir)) 'Creating the venv'
}

Write-Step 'Upgrading packaging tools'
Confirm-NativeSuccess (Invoke-Streaming -FilePath $VenvPython -Arguments @('-m', 'pip', 'install', '--upgrade', '--quiet', 'pip', 'setuptools', 'wheel')) 'Upgrading packaging tools'

Write-Step 'Installing browser-use CLI 3.0 and Python Playwright'
# Same compatibility bound as the Bash installer: the wrappers and smoke below use browser-use's 0.13 CLI 3.0 stdin-Python
# contract, so a future CLI migration fails here instead of silently invalidating the installed instructions.
Confirm-NativeSuccess (Invoke-Streaming -FilePath $VenvPython -Arguments @('-m', 'pip', 'install', '--upgrade', '--quiet', 'browser-use~=0.13.8', 'playwright')) 'Installing browser-use and Playwright'

Write-Step 'Installing Playwright Chromium browser'
Confirm-NativeSuccess (Invoke-Streaming -FilePath $VenvPython -Arguments @('-m', 'playwright', 'install', 'chromium')) 'Installing Playwright Chromium'

Install-GifTools

if (-not (Test-Path -LiteralPath $VenvBrowserUse -PathType Leaf)) {
    Write-Fail "Expected browser-use entry point was not installed: $VenvBrowserUse"
    exit 1
}

# npm uses the same pair: .cmd for PowerShell and cmd, an extensionless script for Git Bash.
Write-Wrapper $WrapperPyCmd "@echo off`r`nrem $WrapperMarker`r`n`"$VenvPython`" %*`r`nexit /b %ERRORLEVEL%`r`n"
Write-Wrapper $WrapperBuCmd "@echo off`r`nrem $WrapperMarker`r`n`"$VenvBrowserUse`" %*`r`nexit /b %ERRORLEVEL%`r`n"
Write-Wrapper $WrapperPySh "#!/usr/bin/env bash`n# $WrapperMarker`nexec `"$($VenvPython.Replace('\', '/'))`" `"`$@`"`n"
Write-Wrapper $WrapperBuSh "#!/usr/bin/env bash`n# $WrapperMarker`nexec `"$($VenvBrowserUse.Replace('\', '/'))`" `"`$@`"`n"

Write-Step 'Updating PATH'
$userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
$onUserPath = Test-PathListContains ([string]$userPath) $BinDir
if (-not $onUserPath -and -not $NoModifyPath) {
    if (Add-UserPathEntry $BinDir) {
        Write-Ok "Added $BinDir to the user PATH; terminals opened from now on find the wrappers."
    }
    $onUserPath = $true
}
if (-not (Test-PathListContains $env:Path $BinDir)) {
    $env:Path = "$BinDir;$env:Path"
}

Write-Step 'Verifying CLI wrappers are visible'
$resolvedBu = Get-Command browser-use -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
$resolvedPy = Get-Command browser-use-python -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
if (-not $resolvedBu -or -not $resolvedPy) {
    Write-Fail 'browser-use wrappers were installed but Get-Command cannot find them.'
    Write-Fail "Expected CLI wrapper: $WrapperBuCmd"
    Write-Fail "Expected Python wrapper: $WrapperPyCmd"
    exit 1
}
# Another command found first by name would run instead of these wrappers, so a mismatch fails the install and leaves that command alone.
$shadowed = $false
foreach ($lookup in @(
        @{ Name = 'browser-use'; Found = $resolvedBu.Source; Expected = $WrapperBuCmd },
        @{ Name = 'browser-use-python'; Found = $resolvedPy.Source; Expected = $WrapperPyCmd })) {
    if ((Get-NormalPath $lookup.Found) -ine (Get-NormalPath $lookup.Expected)) {
        Write-Fail "$($lookup.Name) resolves to $($lookup.Found), not this installer's wrapper $($lookup.Expected)."
        $shadowed = $true
    }
}
if ($shadowed) {
    Write-Fail "Remove or rename the other command, or move $BinDir ahead of its folder in PATH, then rerun this installer."
    exit 1
}
Write-Ok "Get-Command browser-use -> $($resolvedBu.Source)"
Write-Ok "Get-Command browser-use-python -> $($resolvedPy.Source)"

$WorkDir = Join-Path ([IO.Path]::GetTempPath()) ('goatflow-browser-tools-' + [guid]::NewGuid().ToString())
New-Item -ItemType Directory -Force -Path $WorkDir | Out-Null
$BrowserOk = $true
$GifProblem = ''
$GifNext = ''
try {
    Write-Step 'Verifying Python modules'
    # Windows PowerShell 5.1 does not escape embedded double quotes in native arguments, so this Python uses single quotes.
    $modules = Invoke-Captured -FilePath $VenvPython -Arguments @('-c', 'import browser_use, playwright; print(''browser-use and Playwright import ok'')')
    if ($modules.ExitCode -ne 0) {
        Write-Fail $modules.Output
        exit 1
    }
    Write-Ok $modules.Output

    Write-Step 'Verifying Chromium launches'
    $launchScript = Join-Path $WorkDir 'launch-probe.py'
    Write-TextFile $launchScript $LaunchProbe
    $launch = Invoke-Captured -FilePath $VenvPython -Arguments @($launchScript)
    if ($launch.ExitCode -eq 0) {
        Write-Ok $launch.Output
    } else {
        $BrowserOk = $false
        Write-Fail 'Chromium failed to launch.'
        Write-Fail $launch.Output
        Write-Fail 'Try re-downloading the browser, or rerun this installer to rebuild the venv:'
        Write-Fail "  & `"$VenvPython`" -m playwright install chromium"
    }

    if ($BrowserOk) {
        Write-Step 'Verifying browser-use CLI launches'
        $cliResult = Test-BrowserUseCli $WorkDir
        if ($cliResult.Ok) {
            Write-Ok $cliResult.Message
        } else {
            $BrowserOk = $false
            Write-Fail 'browser-use CLI failed to launch a browser.'
            Write-Fail $cliResult.Message
        }
    }

    # GIF recording is an optional capability: its problems reach the summary but never change the exit status.
    if (-not $BrowserOk) {
        $GifProblem = 'Chromium cannot launch'
        $GifNext = 'fix the browser errors above, then rerun this installer'
    } else {
        Write-Step 'Verifying screen recording frames'
        $screencastScript = Join-Path $WorkDir 'screencast-probe.py'
        Write-TextFile $screencastScript $ScreencastProbe
        $frames = Invoke-Captured -FilePath $VenvPython -Arguments @($screencastScript)
        if ($frames.ExitCode -eq 0) {
            Write-Ok $frames.Output
        } else {
            Write-Fail $frames.Output
            $GifProblem = 'Playwright screencast delivered no viewport frames'
            $GifNext = 'read the probe error above'
        }
    }
    if (-not $GifProblem) {
        switch (Test-GifTools) {
            'missing' {
                $GifProblem = 'ffmpeg or ffprobe is not on PATH'
                $GifNext = 'run winget install --id Gyan.FFmpeg --exact (or rerun without -NoSystemDeps), then open a new terminal'
            }
            'no-filters' {
                $GifProblem = 'ffmpeg lacks the palettegen and paletteuse filters'
                $GifNext = 'install a full build: winget install --id Gyan.FFmpeg --exact'
            }
        }
    }
} finally {
    Remove-Item -LiteralPath $WorkDir -Recurse -Force -ErrorAction SilentlyContinue
}

Write-Host ''
if ($BrowserOk) {
    Write-Ok 'Browser tools installed and verified successfully.'
} else {
    Write-Warn 'Browser tools installed but Chromium cannot launch yet (see above).'
}
if (-not $GifProblem) {
    Write-Ok 'GIF recording:  ready (Playwright screencast, ffmpeg and ffprobe)'
} else {
    Write-Warn "GIF recording:  unavailable - $GifProblem"
    Write-Host "  Next: $GifNext"
}
Write-Host 'browser-use controls an approved user/system Chrome or explicit CDP endpoint.'
Write-Host 'browser-use-python exposes Python Playwright and its managed Chromium.'
Write-Host "CLI wrapper:    $WrapperBuCmd (Git Bash: $WrapperBuSh)"
Write-Host "Python wrapper: $WrapperPyCmd (Git Bash: $WrapperPySh)"
Write-Host 'Run diagnostics:'
Write-Host '  Get-Command browser-use'
Write-Host '  browser-use --doctor'

if (-not $onUserPath) {
    Write-Host ''
    Write-Warn "$BinDir is not on your user PATH."
    Write-Host 'Add it under Start > "Edit environment variables for your account", or rerun without -NoModifyPath.'
}

if (-not $BrowserOk) {
    exit 1
}
