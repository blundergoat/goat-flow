<#
.SYNOPSIS
Install or check goat-flow browser tools on native Windows with Python 3.11+.
.DESCRIPTION
Keep browser_tools.py beside this entry point. Linux, WSL and macOS use install-browser-tools.sh.
browser-use controls an approved user/system Chrome or explicit CDP endpoint.
browser-use-python exposes Python Playwright and its managed Chromium.
.EXAMPLE
.\scripts\install-browser-tools.ps1 -Check
#>
[CmdletBinding()]
param(
    [switch]$Check,
    [switch]$Repair,
    [switch]$Upgrade,
    [switch]$RequireGif,
    [switch]$NoSystemDeps,
    [switch]$NoModifyPath,
    [switch]$Help
)
Set-StrictMode -Version 3.0
$ErrorActionPreference = 'Stop'

if ($Help) {
    @'
Usage: scripts\install-browser-tools.ps1 [-Check | -Repair | -Upgrade] [OPTIONS]

Default: install, repair or move the managed .cmd and Git Bash wrappers up to the
pinned browser-use and Playwright versions. Each pin is a minimum: a working install
at or above it is reused, and a newer package is never downgraded.
After a verified switch, unused Chromium builds and the old single venv's
packages are removed. The previous versioned release is kept.
  -Check          Read-only diagnostics: versions, command locations and PATH.
  -Repair         Repair broken components. Leave a working pair at its installed versions.
  -Upgrade        Same as the default.
  -RequireGif     Require viewport capture, FFmpeg and a verified five-frame GIF.
  -NoSystemDeps   Skip winget installation of FFmpeg (includes ffprobe).
  -NoModifyPath   Leave the user PATH unchanged.
  -Help           Show this help.

Overrides (relative directories resolve against the current folder):
  BROWSER_TOOLS_HOME     Default %LOCALAPPDATA%\goatflow-browser-tools
  BROWSER_TOOLS_VENV     Default %BROWSER_TOOLS_HOME%\venv (holds releases)
  BROWSER_TOOLS_BIN_DIR  Default %USERPROFILE%\.local\bin

Unknown commands are preserved. GIF support is optional unless -RequireGif is set.
Exit codes: 0 ready, 1 check/install failed, 2 usage, 3 conflict or busy lock,
            4 unsafe path or version, 5 working but off PATH or shadowed,
            6 upgrade requires the owning installer.
'@ | Write-Host
    exit 0
}

function Resolve-FolderSetting([string]$Path) {
    $resolved = [IO.Path]::GetFullPath($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path))
    if ($resolved -eq [IO.Path]::GetPathRoot($resolved)) {
        return $resolved
    }
    return $resolved.TrimEnd([char[]]@('\', '/'))
}

function Get-NormalPath([string]$Path) {
    $resolved = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Path)
    return [IO.Path]::GetFullPath($resolved).TrimEnd([char[]]@('\', '/'))
}

function Find-Python {
    # Windows PowerShell 5.1 turns redirected native stderr into a terminating error under 'Stop', so one missing
    # version would end the search. This setting applies only inside the function.
    $ErrorActionPreference = 'Continue'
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
        $probeArguments = $candidate.Prefix + @('-I', '-B', '-c', 'import sys; print(sys.executable) if sys.version_info >= (3, 11) else sys.exit(1)')
        $printed = @(& $candidate.File @probeArguments 2>$null)
        if ($LASTEXITCODE -ne 0 -or $printed.Count -eq 0) {
            continue
        }
        $executable = $printed[-1].Trim()
        if (Test-Path -LiteralPath $executable -PathType Leaf) {
            return $executable
        }
    }
    return $null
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

$options = @()
if ($Check) { $options += '--check' }
if ($Repair) { $options += '--repair' }
if ($Upgrade) { $options += '--upgrade' }
if ($RequireGif) { $options += '--require-gif' }
if ($NoSystemDeps) { $options += '--no-system-deps' }
$python = Find-Python
if (-not $python) {
    [Console]::Error.WriteLine('Python 3.11+ with venv is required.')
    exit 1
}

# PowerShell's current directory can differ from the native process directory.
$profileDir = if ($env:USERPROFILE) { $env:USERPROFILE } else { [Environment]::GetFolderPath('UserProfile') }
$bin = Resolve-FolderSetting $(if ($env:BROWSER_TOOLS_BIN_DIR) { $env:BROWSER_TOOLS_BIN_DIR } else {
    Join-Path $profileDir '.local\bin'
})
foreach ($name in 'browser-use', 'browser-use-python') {
    $found = Get-Command $name -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found -and ($found.CommandType -ne 'Application' -or $found.Source -ine (Join-Path $bin "$name.cmd"))) {
        [Console]::Error.WriteLine("Another command shadows $name. Check your PATH and BROWSER_TOOLS_BIN_DIR.")
        exit 3
    }
}

# Give Python the same absolute paths that PowerShell used for discovery.
# Restore process settings even when called from an existing terminal.
$originalFolders = @{}
try {
    foreach ($name in 'BROWSER_TOOLS_HOME', 'BROWSER_TOOLS_VENV', 'BROWSER_TOOLS_BIN_DIR') {
        $value = [Environment]::GetEnvironmentVariable($name, 'Process')
        if ($value) {
            $originalFolders[$name] = $value
            [Environment]::SetEnvironmentVariable($name, (Resolve-FolderSetting $value), 'Process')
        }
    }
    & $python -I -B (Join-Path $PSScriptRoot 'browser_tools.py') @options
    $result = $LASTEXITCODE
} finally {
    foreach ($name in $originalFolders.Keys) {
        [Environment]::SetEnvironmentVariable($name, $originalFolders[$name], 'Process')
    }
}
if ($result -ne 0 -or $Check) { exit $result }

# Never persist a path to a failed installation.
if (-not $NoModifyPath -and (Add-UserPathEntry $bin)) {
    Write-Host "Added $bin to your user PATH. Open a new terminal to use the wrappers."
} elseif (-not (Test-PathListContains $env:Path $bin)) {
    Write-Host "Add $bin to your PATH to use the wrappers by name."
}
exit 0
