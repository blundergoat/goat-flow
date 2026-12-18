/**
 * Build the Linux sandbox that a scanner runs in, and hold the private folder and lock that one scan needs.
 *
 * Each scan gets a private home and a read-only copy of its inputs. It cannot use the host network, environment, home folder or sockets.
 * When any control is missing the scan is withheld. There is no option to run without one.
 */
import { spawnSync } from "node:child_process";
import {
  type Stats,
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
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
  programDigest,
  replaceableByOthers,
  type TrustedProgram,
} from "./tool-discovery.js";

const BWRAP = "/usr/bin/bwrap";
const PRLIMIT = "/usr/bin/prlimit";
const FLOCK = "/usr/bin/flock";
export const SYSTEM_GIT = "/usr/bin/git";

/** Paths the scanner sees; they are the same for every project, so neither the project's path nor the private folder's reaches its output. */
export const SANDBOX_PATHS = {
  source: "/scan/src",
  rules: "/scan/rules.yml",
  home: "/tmp/home",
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
  programDigests: Readonly<Record<string, string>> | null;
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
 * @returns reasons to withhold the scan, or an empty list when the required programs pass inspection and can proceed to the sandbox test
 */
export function missingControls(
  platform: NodeJS.Platform,
  userId: number | undefined,
): string[] {
  // Local scans need Linux user and file ownership checks. Other hosts can still import a report.
  if (platform !== "linux" || userId === undefined)
    return ["Scans need a Linux or WSL2 sandbox; this platform has none."];
  const problems: string[] = [];
  // Report every missing prerequisite together so the user can address them before previewing again.
  for (const control of [BWRAP, PRLIMIT, FLOCK]) {
    try {
      const path = realpathSync(control);
      accessSync(path, constants.X_OK);
      const replaceable = replaceableByOthers(path, 0);
      // A working tool still blocks the scan if another account can replace it.
      if (replaceable !== null) problems.push(`${replaceable}.`);
    } catch {
      // A missing installation or lost execute permission appears in the list of problems without stopping the other checks.
      problems.push(`${control} is missing or inaccessible.`);
    }
  }
  return problems;
}

/** Bind system programs read-only and recreate the links that most distributions keep at the root. */
function systemMounts(): string[] {
  const mounts = ["--ro-bind", "/usr", "/usr"];
  // Tools may look for the same system libraries under different root paths.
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
      // Keep HOME on the same capped filesystem as TMPDIR so their combined use stays within the preview.
      "--dir",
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
 * Signal that a run could not reproduce the approved program in its private workspace.
 *
 * A package update can change a program after preview.
 * The command withholds the scan and asks for fresh approval without printing the underlying filesystem error.
 */
export class ProgramCopyError extends Error {
  /** Keep filesystem details out of the refusal. */
  constructor() {
    super(
      "The approved programs could not be copied and verified. Preview and approve the scan again.",
    );
  }
}

/**
 * Check the program path during preview and again before copying it into the sandbox.
 * A package update between those steps can replace the executable with a link.
 *
 * @param path - path that the sandbox builder will copy
 * @returns nothing when the path names a regular file this user can execute
 * @throws {Error} for missing paths, links, non-regular files or insufficient permissions
 */
export function requireExecutableFile(path: string): void {
  if (!lstatSync(path).isFile()) throw new ProgramCopyError();
  accessSync(path, constants.X_OK);
}

/**
 * Mount only bytes that match the approved preview, even if a package update replaces the installation during setup.
 * Writes one executable beside the private source copy. The workspace owns cleanup on success and on failure.
 *
 * @param request - private copy and the hashes bound into the approved preview
 * @param name - program key from that preview
 * @param source - installed program to copy
 * @param destination - path the program must occupy inside the sandbox
 * @returns read-only mount from the verified copy to the execution path
 * @throws {ProgramCopyError} when copying fails or the approved bytes differ
 */
function programMount(
  request: SandboxRequest | GitleaksSandboxRequest,
  name: "entry" | "core" | "interpreter" | "gitleaks" | "git",
  source: string,
  destination = source,
): readonly [string, string] {
  const copy = join(dirname(request.copyRoot), name);
  try {
    requireExecutableFile(source);
    // Changing the Python installation behind Semgrep can change what runs even when the launcher is unchanged.
    if (
      name === "interpreter" &&
      "program" in request &&
      realpathSync(join(request.program.installation, "bin", "python")) !==
        source
    )
      throw new ProgramCopyError();
    copyFileSync(source, copy, constants.COPYFILE_EXCL);
    chmodSync(copy, 0o500);
    // A missing approval hash or a changed copy prevents this program from running.
    if (programDigest(copy) !== request.programDigests?.[name])
      throw new ProgramCopyError();
    return [copy, destination];
  } catch {
    // A package update can remove a file mid-copy. Ask for a new preview without exposing filesystem details.
    throw new ProgramCopyError();
  }
}

/**
 * Build the complete command for one sealed Semgrep scan.
 *
 * The scanner's folders retain their real paths. Verified executable copies overlay the files at those paths.
 *
 * @param request - trusted programs, private copies and the adapter's fixed arguments
 * @returns program and arguments ready to start without a shell
 * @throws {ProgramCopyError} when a program differs from the approved preview
 */
export function sandboxCommand(request: SandboxRequest): SandboxCommand {
  const { program } = request;
  const mounts = [
    [program.installation, program.installation] as const,
    ...program.interpreterMounts,
    programMount(request, "entry", program.entryPath),
    programMount(request, "core", program.corePath),
    programMount(request, "interpreter", program.interpreterPath),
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
  programDigests: Readonly<Record<string, string>> | null;
  history: boolean;
  programPath: string;
  copyRoot: string;
  scannerArguments: readonly string[];
  limits: ScanLimits;
}

/**
 * Prepare the sandbox for a Gitleaks files or history scan.
 *
 * A history scan also mounts a verified copy of Git at its system path.
 * Git ignores system and user settings and cannot prompt for a password.
 *
 * @param request - trusted program, private copy and the adapter's fixed arguments
 * @returns program and arguments ready to start without a shell
 * @throws {ProgramCopyError} when a program differs from the approved preview
 */
export function gitleaksSandboxCommand(
  request: GitleaksSandboxRequest,
): SandboxCommand {
  return sealed({
    mounts: [
      programMount(
        request,
        "gitleaks",
        request.programPath,
        SANDBOX_PATHS.gitleaks,
      ),
      // Only history scans need a verified copy of the Git program listed in the approval.
      ...(request.history ? [programMount(request, "git", SYSTEM_GIT)] : []),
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
      // Read original committed contents and ancestry even when the copied repository contains replacement refs.
      GIT_NO_REPLACE_OBJECTS: "1",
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
  // A link or a directory owned by someone else could redirect a private scan copy.
  if (!stats.isDirectory() || (stats.uid !== userId && stats.uid !== 0))
    return `${path} must be a directory owned by this user or root, without links.`;
  // The folder containing source copies must be private to the account running the scan.
  if (
    privateFolder &&
    (stats.uid !== userId || (stats.mode & 0o7777) !== 0o700)
  )
    return `${path} must be a private folder owned by this user with mode 0700.`;
  // This component passed. The caller still checks whether other users can change entries inside it.
  return null;
}

/** Inspect ancestors before their children so a linked directory stops the walk before anything below it is read. */
function directoryChain(folder: string): string[] {
  const parents: string[] = [];
  // Keep every parent in the check, including those above a user-selected cache location.
  for (let path = folder; ; path = dirname(path)) {
    parents.push(path);
    // Include the filesystem root once, even for a cache directly beneath it.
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
  // A cache under the project would put private scan copies back inside the selected tree.
  if (isInside(targetRoot, folder))
    return "The private scan folder must be outside the target.";
  // Changing directories between preview and run must never redirect the copy.
  if (!isAbsolute(folder))
    return "The private scan folder needs an absolute path.";
  let writableParent: string | null = null;
  // Check from the root down so a link cannot send the scan into another directory.
  for (const path of directoryChain(folder)) {
    let stats;
    try {
      stats = lstatSync(path, { throwIfNoEntry: false });
    } catch {
      // If an account loses permission to inspect its cache, the preview names the directory that blocks the scan.
      return `Cannot inspect the private scan folder at ${path}.`;
    }
    // For a new cache, the first missing name is safe to create only if other users cannot claim it in the parent.
    if (!stats) return writableParent;
    const problem = directoryProblem(path, stats, path === folder);
    // Stop at the first unsafe directory so the preview can point to the path that needs attention.
    if (problem) return problem;
    writableParent =
      (stats.mode & 0o022) === 0 ? null : `${path} is writable by other users.`;
    // A sticky directory can protect an existing entry. Without that protection, another user could replace it.
    if (writableParent && (stats.mode & 0o1000) === 0) return writableParent;
  }
  // The existing cache passed all checks, so this path adds no reason to withhold the scan.
  return null;
}

/**
 * Check the open file so the test applies to the exact descriptor passed to flock.
 *
 * @throws {Error} when the file is shared, linked elsewhere or owned by another account
 */
function assertPrivateLock(descriptor: number): void {
  const stats = fstatSync(descriptor);
  // A shared lock file could let a different account interfere with this user's scans.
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
 * Reserve the approved cache before making any copies.
 *
 * The CLI creates the cache and lock file if missing and starts `flock` once. Every scan locks the same file.
 * Linux shares the open file description with `flock`, so the CLI holds the lock through cleanup and releases it on exit.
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
  // A cache that changed since preview can block the run before it writes anything.
  if (problem) throw new Error(problem);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const createdProblem = workspaceProblem(targetRoot, folder);
  // Check the actual folder before using it in case another process created it first.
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
    // Descriptor 3 is the first slot after stdin, stdout and stderr. Pass the checked file directly to flock.
    const result = spawnSync(
      FLOCK,
      ["--nonblock", "--conflict-exit-code", "75", "3"],
      {
        stdio: ["ignore", "ignore", "ignore", descriptor],
        env: {},
      },
    );
    // Exit 75 is the one busy signal that asks the user to wait for an existing scan.
    if (result.status === 75) return null;
    // If the locking program cannot start, waiting for another scan would give the wrong advice.
    if (result.error || result.status !== 0)
      throw new Error("Could not acquire the scan lock with /usr/bin/flock.");
    held = true;
    return {
      /** Let the next scan start only after this scan has cleaned up. */
      release: () => {
        closeSync(descriptor);
      },
    };
  } finally {
    // A caller that never received a lock has no way to close the file later.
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
 * @returns the new folder, cleanup for that folder only and a list that is empty when no earlier copies were found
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
    /** Clean up this run without deleting leftovers the user may need to inspect. */
    remove: () => {
      rmSync(path, { recursive: true, force: true });
    },
  };
}
