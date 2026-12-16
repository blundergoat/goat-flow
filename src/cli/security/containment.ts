/**
 * Build the Linux sandbox that a scanner runs in, and hold the private folder and lock that one scan needs.
 *
 * The sandbox has no network, host environment, home folder or sockets. It sees system programs, its own installation and one copy of the source.
 * When any control is missing the scan is withheld. There is no option to run without one.
 */
import { spawnSync } from "node:child_process";
import {
  type Stats,
  accessSync,
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

import type { ScanLimits } from "./contract.js";
import {
  isInside,
  replaceableByOthers,
  type TrustedProgram,
} from "./tool-discovery.js";

const BWRAP = "/usr/bin/bwrap";
const PRLIMIT = "/usr/bin/prlimit";
const FLOCK = "/usr/bin/flock";

/** Paths the scanner sees; they are the same for every project, so neither the project's path nor the private folder's reaches its output. */
export const SANDBOX_PATHS = {
  source: "/scan/src",
  rules: "/scan/rules.yml",
  home: "/scan/home",
  gitleaks: "/scan/bin/gitleaks",
} as const;

/** One fixed program and argument list; nothing in it comes from a shell string. */
export interface SandboxCommand {
  program: string;
  argv: readonly string[];
}

/**
 * Inputs for one sandboxed Semgrep scan.
 * Invariant: both host paths are private copies outside the project, never the project itself.
 */
export interface SandboxRequest {
  program: TrustedProgram;
  copyRoot: string;
  rulesPath: string;
  scannerArguments: readonly string[];
  limits: ScanLimits;
}

/**
 * Explain which sandbox program is missing or unsafe, reading files only.
 *
 * @param platform - operating system that would run the scan
 * @param userId - user who runs goat-flow; undefined means the platform has no such identity
 * @returns reasons a scan must be withheld; an empty list means all required programs can be used
 */
export function missingControls(
  platform: NodeJS.Platform,
  userId: number | undefined,
): string[] {
  if (platform !== "linux" || userId === undefined)
    return ["Scans need a Linux or WSL2 sandbox; this platform has none."];
  const problems: string[] = [];
  for (const control of [BWRAP, PRLIMIT, FLOCK]) {
    try {
      const path = realpathSync(control);
      accessSync(path, constants.X_OK);
      const replaceable = replaceableByOthers(path, 0);
      if (replaceable !== null) problems.push(`${replaceable}.`);
    } catch {
      problems.push(`${control} is missing or inaccessible.`);
    }
  }
  return problems;
}

/** Bind system programs read-only and recreate the links that most distributions keep at the root. */
function systemMounts(): string[] {
  const mounts = ["--ro-bind", "/usr", "/usr"];
  for (const name of ["bin", "lib", "lib64"])
    mounts.push("--symlink", `usr/${name}`, `/${name}`);
  // The loader cache only speeds up library lookups; the sandbox still works on a system without one.
  mounts.push("--ro-bind-try", "/etc/ld.so.cache", "/etc/ld.so.cache");
  return mounts;
}

/** Start every sandbox with the same isolation, whatever program runs inside. */
function isolation(limits: ScanLimits): string[] {
  return [
    `--cpu=${limits.cpuSeconds}`,
    `--fsize=${limits.scratchBytes}`,
    "--nofile=4096",
    "--core=0",
    "--",
    BWRAP,
    "--unshare-all",
    "--die-with-parent",
    "--new-session",
    "--clearenv",
    ...systemMounts(),
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--size",
    String(limits.scratchBytes),
    "--tmpfs",
    "/tmp",
  ];
}

/**
 * Build the command that proves this host can create the sandbox, before any scanner starts in it.
 *
 * @param limits - ceilings used by the scan that follows
 * @returns command that runs `/usr/bin/true` in the same isolation
 */
export function sandboxSelfTest(limits: ScanLimits): SandboxCommand {
  return { program: PRLIMIT, argv: [...isolation(limits), "/usr/bin/true"] };
}

/** What one sealed command adds to the shared isolation: read-only mounts, its whole environment and the command inside. */
interface SealedCommand {
  mounts: ReadonlyArray<readonly [host: string, inside: string]>;
  environment: Readonly<Record<string, string>>;
  command: readonly string[];
  limits: ScanLimits;
}

/** Wrap one command in the shared isolation, a private home folder and read-only mounts, with no environment but the one given. */
function sealed(request: SealedCommand): SandboxCommand {
  return {
    program: PRLIMIT,
    argv: [
      ...isolation(request.limits),
      "--size",
      String(request.limits.scratchBytes),
      "--tmpfs",
      SANDBOX_PATHS.home,
      ...request.mounts.flatMap(([host, inside]) => [
        "--ro-bind",
        host,
        inside,
      ]),
      ...Object.entries(request.environment).flatMap(([name, text]) => [
        "--setenv",
        name,
        text,
      ]),
      "--chdir",
      "/scan",
      ...request.command,
    ],
  };
}

/**
 * Build the complete command for one sealed Semgrep scan.
 *
 * The scanner's own folder and its Python are mounted read-only at their real paths, because their files name each other by those paths.
 *
 * @param request - trusted programs, private copies and the adapter's fixed arguments
 * @returns program and arguments ready to start without a shell
 */
export function sandboxCommand(request: SandboxRequest): SandboxCommand {
  const { program } = request;
  const mounts = [
    [program.installation, program.installation] as const,
    ...program.interpreterMounts,
    [request.copyRoot, SANDBOX_PATHS.source] as const,
    [request.rulesPath, SANDBOX_PATHS.rules] as const,
  ];
  const environment = {
    PATH: `${program.installation}/bin:/usr/bin:/bin`,
    HOME: SANDBOX_PATHS.home,
    TMPDIR: "/tmp",
    LANG: "C.UTF-8",
    PYTHONDONTWRITEBYTECODE: "1",
    PYTHONNOUSERSITE: "1",
    SEMGREP_SEND_METRICS: "off",
    SEMGREP_ENABLE_VERSION_CHECK: "0",
    // Semgrep stops at startup without a certificate list, although this sandbox has no network.
    ...(program.certificatesPath === null
      ? {}
      : { SSL_CERT_FILE: program.certificatesPath }),
  };
  return sealed({
    mounts,
    environment,
    command: [
      `${program.installation}/bin/python`,
      program.entryPath,
      ...request.scannerArguments,
    ],
    limits: request.limits,
  });
}

/**
 * Inputs for one sandboxed Gitleaks scan.
 * Invariant: the copy is a private folder or bare repository outside the project, never the project itself.
 */
interface GitleaksSandboxRequest {
  programPath: string;
  copyRoot: string;
  scannerArguments: readonly string[];
  limits: ScanLimits;
}

/**
 * Build the complete command for one sealed Gitleaks scan.
 *
 * Gitleaks is one static program, mounted at a fixed path. A history scan starts the system Git from `/usr`,
 * so Git is told to read no system or user configuration and never to ask for a password.
 *
 * @param request - trusted program, private copy and the adapter's fixed arguments
 * @returns program and arguments ready to start without a shell
 */
export function gitleaksSandboxCommand(
  request: GitleaksSandboxRequest,
): SandboxCommand {
  return sealed({
    mounts: [
      [request.programPath, SANDBOX_PATHS.gitleaks],
      [request.copyRoot, SANDBOX_PATHS.source],
    ],
    environment: {
      PATH: "/usr/bin:/bin",
      HOME: SANDBOX_PATHS.home,
      TMPDIR: "/tmp",
      LANG: "C.UTF-8",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_TERMINAL_PROMPT: "0",
    },
    command: [SANDBOX_PATHS.gitleaks, ...request.scannerArguments],
    limits: request.limits,
  });
}

/**
 * Ignore a relative XDG setting because it would make the approved destination depend on the caller's working directory.
 *
 * @returns the cache path shown in the preview, without creating it
 */
export function workspaceFolder(): string {
  const cache = process.env.XDG_CACHE_HOME;
  return join(
    cache && isAbsolute(cache) ? cache : join(homedir(), ".cache"),
    "goat-flow",
    "security",
  );
}

/** Return the first ownership or permission problem with an existing component of the private folder path. */
function directoryProblem(
  path: string,
  stats: Stats,
  privateFolder: boolean,
): string | null {
  const userId = process.getuid?.();
  if (!stats.isDirectory() || (stats.uid !== userId && stats.uid !== 0))
    return `${path} must be a directory owned by this user or root, without links.`;
  if (
    privateFolder &&
    (stats.uid !== userId || (stats.mode & 0o7777) !== 0o700)
  )
    return `${path} must be a private folder owned by this user with mode 0700.`;
  return null;
}

/** Inspect ancestors before their children so a linked directory stops the walk before anything below it is read. */
function directoryChain(folder: string): string[] {
  const parents: string[] = [];
  for (let path = folder; ; path = dirname(path)) {
    parents.push(path);
    if (path === dirname(path)) break;
  }
  return parents.reverse();
}

/**
 * Check the private cache path without creating it. Preview and run both refuse a location inside the project.
 * A sticky ancestor protects an existing entry, but it cannot reserve a missing name for this user.
 *
 * @param targetRoot - real path of the project being scanned
 * @param folder - absolute location shown in the preview
 * @returns the reason to withhold the scan, or null when the folder is private or can be created privately
 */
export function workspaceProblem(
  targetRoot: string,
  folder: string,
): string | null {
  if (isInside(targetRoot, folder))
    return "The private scan folder must be outside the target.";
  if (!isAbsolute(folder))
    return "The private scan folder needs an absolute path.";
  let writableParent: string | null = null;
  for (const path of directoryChain(folder)) {
    let stats;
    try {
      stats = lstatSync(path, { throwIfNoEntry: false });
    } catch {
      return `Cannot inspect the private scan folder at ${path}.`;
    }
    if (!stats) return writableParent;
    const problem = directoryProblem(path, stats, path === folder);
    if (problem) return problem;
    writableParent =
      (stats.mode & 0o022) === 0 ? null : `${path} is writable by other users.`;
    if (writableParent && (stats.mode & 0o1000) === 0) return writableParent;
  }
  return null;
}

/**
 * Check the open file so the test applies to the exact descriptor passed to flock.
 * @throws {Error} when the file is shared, linked elsewhere or owned by another account
 */
function assertPrivateLock(descriptor: number): void {
  const stats = fstatSync(descriptor);
  if (
    !stats.isFile() ||
    stats.uid !== process.getuid?.() ||
    stats.nlink !== 1 ||
    (stats.mode & 0o077) !== 0
  )
    throw new Error("The scan lock must be a private file owned by this user.");
}

/** A held lock owns one open descriptor. Closing it after cleanup lets the next scan start. */
interface ScanLock {
  release: () => void;
}

/**
 * Create the approved folder and take its lock before making any scan copies.
 * Linux shares the open file description with flock, so the CLI keeps the lock after the helper exits and through interrupt cleanup.
 * The kernel releases the lock if the CLI dies.
 *
 * Side effects: creates the cache and lock file if missing and starts flock once.
 * Leave the file in place so every scan locks the same inode.
 *
 * @param targetRoot - real path of the project being scanned
 * @param folder - private cache folder from the approved preview
 * @returns a held lock, or null only when another scan holds it
 * @throws {Error} when the folder, lock file or locking program cannot be used
 */
export function acquireScanLock(
  targetRoot: string,
  folder: string,
): ScanLock | null {
  const problem = workspaceProblem(targetRoot, folder);
  if (problem) throw new Error(problem);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const createdProblem = workspaceProblem(targetRoot, folder);
  if (createdProblem) throw new Error(createdProblem);
  const descriptor = openSync(
    join(folder, "scan.lock"),
    constants.O_CREAT |
      constants.O_RDWR |
      constants.O_NOFOLLOW |
      constants.O_NONBLOCK,
    0o600,
  );
  let held = false;
  try {
    assertPrivateLock(descriptor);
    // Descriptor 3 is the first slot after stdin, stdout and stderr. Only exit 75 means another scan owns the lock.
    const result = spawnSync(
      FLOCK,
      ["--nonblock", "--conflict-exit-code", "75", "3"],
      {
        stdio: ["ignore", "ignore", "ignore", descriptor],
        env: {},
      },
    );
    if (result.status === 75) return null;
    if (result.error || result.status !== 0)
      throw new Error("Could not acquire the scan lock with /usr/bin/flock.");
    held = true;
    return {
      release: () => {
        closeSync(descriptor);
      },
    };
  } finally {
    if (!held) closeSync(descriptor);
  }
}

/** Private folder for one scan's copy of the source and rules. */
interface ScanWorkspace {
  path: string;
  leftovers: string[];
  remove: () => void;
}

/**
 * Reserve space for one scan while the caller holds the lock. Earlier copies may belong to interrupted runs.
 * Side effects: reads the cache directory and creates one empty folder. Cleanup removes only that folder and its contents.
 *
 * @param base - verified cache folder where this scan holds the lock
 * @returns folder for this scan, earlier leftovers and the matching cleanup
 * @throws {Error} when the folder cannot be read or a new copy cannot be created
 */
export function openScanWorkspace(base: string): ScanWorkspace {
  const leftovers = readdirSync(base)
    .filter((name) => name.startsWith("scan-"))
    .map((name) => join(base, name));
  const path = mkdtempSync(join(base, "scan-"));
  return {
    path,
    leftovers,
    remove: () => {
      rmSync(path, { recursive: true, force: true });
    },
  };
}
