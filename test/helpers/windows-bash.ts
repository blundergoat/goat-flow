/**
 * Find Git for Windows Bash for the cleared Git environment control.
 * The control passes native Windows paths to Git and relies on the Git for Windows filesystem layout.
 * Unit fixtures supply Windows discovery results without changing the test process's environment.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

/** Omitted probes use the Windows host so the integration control exercises real Git discovery. */
interface WindowsBashDiscoveryOptions {
  environment?: NodeJS.ProcessEnv;
  pathExists?: (candidate: string) => boolean;
  runWhere?: (executable: "bash" | "git") => readonly string[];
}

/**
 * Identify launchers that would pass native Windows paths into WSL.
 *
 * @param candidate - Bash path from Windows discovery
 * @returns true for the System32 or WindowsApps WSL launcher
 */
export function isWslBashPath(candidate: string): boolean {
  const normalized = candidate.replace(/\//g, "\\").toLowerCase();
  return (
    normalized.includes("\\system32\\bash.exe") ||
    normalized.includes("\\windowsapps\\bash.exe")
  );
}

/**
 * Preserve PATH preference among native shells.
 *
 * @param candidates - Bash paths in discovery order, including possible WSL launchers
 * @returns first nonempty native path, or null if none was found
 */
export function pickWindowsBashPath(
  candidates: readonly string[],
): string | null {
  for (const candidate of candidates) {
    const path = candidate.trim();
    if (path && !isWslBashPath(path)) return path;
  }
  return null;
}

/**
 * Resolve the Windows lookup utility without searching the current directory.
 *
 * @param environment - host folders supplied by Windows or the fixture
 * @returns absolute System32 path, or null to skip PATH lookup
 */
export function windowsWhereExecutablePath(
  environment: NodeJS.ProcessEnv,
): string | null {
  const root = environment.SystemRoot || environment.WINDIR || "";
  return win32.isAbsolute(root)
    ? win32.join(root, "System32", "where.exe")
    : null;
}

/**
 * Look up Bash or Git through the system copy of where.exe.
 *
 * @param executable - program to locate on the host PATH
 * @param environment - Windows directories used to resolve where.exe
 * @returns paths in lookup order, or an empty list when lookup is unavailable
 */
function whereWindowsExecutable(
  executable: "bash" | "git",
  environment: NodeJS.ProcessEnv,
): string[] {
  const where = windowsWhereExecutablePath(environment);
  if (where === null) return [];
  try {
    return execFileSync(where, [executable], {
      encoding: "utf-8",
      timeout: 5000,
    })
      .split(/\r?\n/)
      .map((path) => path.trim())
      .filter(Boolean);
  } catch {
    // A missing PATH entry is routine. The control reports a failure only if standard locations also yield no Git Bash.
    return [];
  }
}

/**
 * Locate a candidate Bash when only Git appears on PATH.
 *
 * @param gitExecutablePath - location reported by Windows for git.exe
 * @returns neighboring Bash path to check, or null for an unfamiliar layout
 */
function bashBesideWindowsGit(gitExecutablePath: string): string | null {
  const directory = win32.dirname(gitExecutablePath.trim());
  const folder = win32.basename(directory).toLowerCase();
  if (folder === "bin") return win32.join(directory, "bash.exe");
  // Git for Windows exposes cmd/git.exe on PATH while Bash lives in the sibling bin directory.
  if (folder === "cmd") {
    return win32.join(win32.dirname(directory), "bin", "bash.exe");
  }
  return null;
}

/**
 * Include per-user and system installations that Windows PATH may omit.
 *
 * @param environment - installation roots exposed by the host
 * @returns candidate locations to check on disk
 */
function standardWindowsGitBashLocations(
  environment: NodeJS.ProcessEnv,
): string[] {
  const locations: string[] = [];
  for (const key of ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"]) {
    const root = environment[key];
    if (root) locations.push(win32.join(root, "Git", "bin", "bash.exe"));
  }
  if (environment.LOCALAPPDATA) {
    locations.push(
      win32.join(
        environment.LOCALAPPDATA,
        "Programs",
        "Git",
        "bin",
        "bash.exe",
      ),
    );
  }
  locations.push("C:\\Program Files\\Git\\bin\\bash.exe");
  return locations;
}

/**
 * Search PATH, then Git installations where Bash may be absent from PATH.
 *
 * @param options - optional fixture inputs, defaulting to the current Windows host
 * @returns paths in discovery order, including WSL launchers that callers must exclude before execution
 */
export function discoverWindowsBashCandidates(
  options: WindowsBashDiscoveryOptions = {},
): string[] {
  const environment = options.environment ?? process.env;
  const pathExists = options.pathExists ?? existsSync;
  const runWhere =
    options.runWhere ??
    ((executable) => whereWindowsExecutable(executable, environment));
  const candidates = [
    ...runWhere("bash"),
    ...runWhere("git")
      .map(bashBesideWindowsGit)
      .filter((path): path is string => path !== null && pathExists(path)),
    ...standardWindowsGitBashLocations(environment).filter(pathExists),
  ];
  return Array.from(
    new Map(candidates.map((path) => [path.toLowerCase(), path])).values(),
  );
}

/**
 * Choose a native Bash whose installation provides /cmd/git.exe for the cleared environment control.
 *
 * @param options - optional Windows discovery inputs for host-independent tests
 * @returns Git for Windows Bash path, or null when the control cannot run
 */
export function findGitForWindowsBash(
  options: WindowsBashDiscoveryOptions = {},
): string | null {
  const pathExists = options.pathExists ?? existsSync;
  return pickWindowsBashPath(
    discoverWindowsBashCandidates(options).filter((candidate) =>
      pathExists(win32.join(win32.dirname(candidate), "..", "cmd", "git.exe")),
    ),
  );
}
