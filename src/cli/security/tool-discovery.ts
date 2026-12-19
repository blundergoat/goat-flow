/**
 * Check whether goat-flow can use a local Semgrep installation without starting it.
 * Read the version from installer metadata so discovery never needs to run the candidate program.
 * Gitleaks discovery shares the PATH lookup, ownership checks and installation guidance.
 */
import {
  accessSync,
  closeSync,
  constants,
  lstatSync,
  openSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs";
import {
  basename,
  delimiter,
  dirname,
  isAbsolute,
  join,
  relative,
  sep,
} from "node:path";

import { hashDescriptorSha256, readProjectTextFile } from "../project-file.js";

/** Semgrep releases whose flags and JSON shape were checked; discovery and import both use this range. */
export const SEMGREP_VERSIONS = ">=1.128.0 <2.0.0";
const MINIMUM_MINOR = 128;
const MAX_CONFIG_BYTES = 64 * 1024;

/** Installed guide section that explains how to install, update or skip each optional scanner. */
const OPTIONAL_TOOLS_GUIDE =
  "Optional tools in .goat-flow/skill-docs/playbooks/README.md (added by goat-flow install)";

/**
 * Explain an absent optional scanner, which setup never installs: what is skipped and where the guide is.
 *
 * @param label - scanner name as people write it, such as `Gitleaks`
 * @returns one sentence pair added after the not-found problem
 */
export function missingScannerNotice(label: string): string {
  return `${label} is optional: without it no ${label} scan runs, and the review can still import a report or read the code. To install it, see ${OPTIONAL_TOOLS_GUIDE}.`;
}

/** Follows an out-of-range version; it names no direction, because the range can exclude a release that is too new as well as one too old. */
export const OUTSIDE_RANGE_NOTICE = `goat-flow starts only a release in that range. To scan, install a release in that range yourself; see ${OPTIONAL_TOOLS_GUIDE}. Until then, the review can still read the code.`;

/** Follows an unreadable version; it gives no install advice, because the installed release may already be supported. */
export const UNKNOWN_VERSION_NOTICE =
  "goat-flow cannot tell whether it is compatible, so it will not start it. The review can still read the code.";

/** Host and project details for one lookup. A run repeats discovery when it rebuilds the preview. */
export interface DiscoveryRequest {
  /** Real path of the project being scanned. */
  targetRoot: string;
  /** PATH value to search; undefined means nothing can be found. */
  searchPath: string | undefined;
  platform: NodeJS.Platform;
  /** Numeric user who runs goat-flow; undefined on platforms without one, where no scan may start. */
  userId: number | undefined;
}

/**
 * Programs and folders one trusted scan needs.
 * Invariant: program paths are resolved outside the project. A mount can also name the path recorded by the Python environment.
 */
export interface TrustedProgram {
  entryPath: string;
  corePath: string;
  interpreterPath: string;
  installation: string;
  /** Read-only folders the interpreter needs, as `[real folder, path inside the sandbox]`; empty when it lives under `/usr`. */
  interpreterMounts: ReadonlyArray<readonly [string, string]>;
  /** Public certificate list inside the installation; null when it has none, which makes real Semgrep stop at startup. */
  certificatesPath: string | null;
}

/** What discovery learned about one scanner, including why it cannot be used. */
export interface ScannerDiscovery {
  name: "semgrep";
  state: "available" | "unavailable" | "unsupported" | "untrusted";
  path: string | null;
  version: string | null;
  installer: "uv" | "pipx" | null;
  supportedVersions: string;
  problems: string[];
  program: TrustedProgram | null;
}

/**
 * Check containment by path segments, so `/work/app-old` is never mistaken for a child of `/work/app`.
 *
 * @param parent - absolute folder
 * @param child - absolute path to test
 * @returns true when the child is the folder itself or anything below it
 */
export function isInside(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === "" || (!isAbsolute(path) && path.split(sep)[0] !== "..");
}

/**
 * Explain why another user could replace a program, or return null when only root and the current user can.
 *
 * In a sticky directory such as `/tmp`, write permission alone does not allow replacing another user's entry.
 * The walk still checks who owns the directory and the entry.
 *
 * @param path - real path of a program or folder
 * @param userId - user who runs goat-flow
 * @returns the first ownership or permission problem, or null when the path and its parents pass these checks
 * @throws the filesystem error when a component cannot be inspected
 */
export function replaceableByOthers(
  path: string,
  userId: number,
): string | null {
  // Walk to the filesystem root: one writable parent is enough to swap everything below it.
  for (let current = path; ; current = dirname(current)) {
    const stats = lstatSync(current);
    if (stats.uid !== 0 && stats.uid !== userId)
      return `${current} belongs to another user`;
    const isSticky = stats.isDirectory() && (stats.mode & 0o1000) !== 0;
    if ((stats.mode & 0o022) !== 0 && !isSticky)
      return `${current} can be changed by group or other users`;
    if (dirname(current) === current) return null;
  }
}

/**
 * Hash one trusted program without loading it into memory.
 *
 * @param path - absolute program path
 * @returns lowercase SHA-256 hex digest
 * @throws the filesystem error when the program cannot be opened or read
 */
export function programDigest(path: string): string {
  const descriptor = openSync(path, "r");
  try {
    return hashDescriptorSha256(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

/**
 * Search absolute PATH entries in order. Relative entries could select a program from the current project.
 * Error behavior: skip missing or inaccessible candidates and keep searching.
 *
 * @param searchPath - PATH value to search; undefined finds nothing
 * @param name - program file name, such as `semgrep`
 * @returns the first executable file found before resolving links, or null when no absolute entry supplies one
 */
export function findOnPath(
  searchPath: string | undefined,
  name: string,
): string | null {
  for (const folder of (searchPath ?? "").split(delimiter)) {
    // An empty PATH entry can also mean the current directory.
    if (!isAbsolute(folder)) continue;
    const candidate = join(folder, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Missing commands are normal in a PATH search. Discovery reports one result after checking the remaining folders.
      continue;
    }
  }
  return null;
}

/** List one folder's entry names; a missing or unreadable folder has none. */
function entryNames(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    // An unreadable directory gives discovery no evidence of an installer, version or certificate bundle.
    return [];
  }
}

/** Compare a plain release version with the checked range; suffixes such as `rc1` are outside it. */
function isSupportedVersion(version: string): boolean {
  const match = /^(\d+)\.(\d+)\.\d+$/u.exec(version);
  return (
    match !== null && match[1] === "1" && Number(match[2]) >= MINIMUM_MINOR
  );
}

/**
 * Check a version against the same range for executed and imported evidence.
 *
 * @param version - value read from a scanner document, of any type
 * @returns true only for a plain release inside the supported range
 */
export function isSupportedSemgrepVersion(version: unknown): version is string {
  return typeof version === "string" && isSupportedVersion(version);
}

/** Read the version that the Python installer recorded in its folder names; two recorded versions mean neither is certain. */
function recordedVersion(sitePackages: string): string | null {
  const versions = entryNames(sitePackages)
    .map((name) => /^semgrep-([0-9][0-9A-Za-z.]*)\.dist-info$/u.exec(name)?.[1])
    .filter((version) => version !== undefined);
  return versions.length === 1 ? (versions[0] ?? null) : null;
}

/**
 * Choose the extra read-only mounts for the scanner's Python. System Python under `/usr` needs none.
 * Restrict other mounts to a uv or pyenv version folder containing the interpreter so a personal folder such as `~/bin` stays private.
 * Error behavior: return null if the configuration is unreadable or the layout is unsupported. Discovery then withholds the program.
 */
function interpreterMounts(
  installation: string,
  interpreterPath: string,
): Array<readonly [string, string]> | null {
  if (isInside("/usr", interpreterPath)) return [];
  try {
    const config = readProjectTextFile(
      installation,
      "pyvenv.cfg",
      MAX_CONFIG_BYTES,
    );
    const homeMatch = /^home\s*=\s*(\/\S.*)$/mu.exec(config);
    const configuredRoot = dirname(homeMatch?.[1]?.trim() ?? "/");
    const resolvedRoot = realpathSync(configuredRoot);
    const isManaged = /\/(?:uv\/python|\.pyenv\/versions)\/[^/]+$/u.test(
      resolvedRoot,
    );
    if (!isManaged || !isInside(resolvedRoot, interpreterPath)) return null;
    // The installation may name Python through a versionless link, which must also resolve inside the sandbox.
    return configuredRoot === resolvedRoot
      ? [[resolvedRoot, resolvedRoot]]
      : [
          [resolvedRoot, resolvedRoot],
          [resolvedRoot, configuredRoot],
        ];
  } catch {
    // A missing pyvenv.cfg or broken home link leaves no verified mount. Discovery reports the unsupported installation.
    return null;
  }
}

/** Facts read from one installation folder before trust is decided. */
interface Installation {
  installer: "uv" | "pipx" | null;
  version: string | null;
  program: TrustedProgram | null;
}

/**
 * Read a uv or pipx installation from its folders.
 * Error behavior: returns a null program when the layout is incomplete or its Python cannot be mounted safely.
 */
function readInstallation(entryPath: string): Installation {
  const installation = dirname(dirname(entryPath));
  const names = entryNames(installation);
  const installer = names.includes("uv-receipt.toml")
    ? "uv"
    : names.includes("pipx_metadata.json")
      ? "pipx"
      : null;
  const pythonFolders = entryNames(join(installation, "lib")).filter((name) =>
    /^python3\.\d+$/u.test(name),
  );
  const incompleteInstallation: Installation = {
    installer,
    version: null,
    program: null,
  };
  const [pythonFolder] = pythonFolders;
  if (pythonFolders.length !== 1 || pythonFolder === undefined)
    return incompleteInstallation;
  const sitePackages = join(installation, "lib", pythonFolder, "site-packages");
  const version = recordedVersion(sitePackages);
  try {
    const corePath = realpathSync(
      join(sitePackages, "semgrep", "bin", "semgrep-core"),
    );
    const interpreterPath = realpathSync(join(installation, "bin", "python"));
    const mounts = interpreterMounts(installation, interpreterPath);
    const program =
      mounts === null
        ? null
        : {
            entryPath,
            corePath,
            interpreterPath,
            installation,
            interpreterMounts: mounts,
            certificatesPath: entryNames(
              join(sitePackages, "certifi"),
            ).includes("cacert.pem")
              ? join(sitePackages, "certifi", "cacert.pem")
              : null,
          };
    return { installer, version, program };
  } catch {
    // A broken Python link or missing core prevents a run. Keep the recorded version for the installation diagnostic.
    return { ...incompleteInstallation, version };
  }
}

/** Explain incompatible versions or layouts. An empty list lets discovery proceed to the ownership and location checks. */
function unsupportedReasons(found: Installation): string[] {
  const reasons: string[] = [];
  if (found.installer === null)
    reasons.push("Only uv tool and pipx installations can be checked.");
  if (found.version === null)
    reasons.push(
      "The installation does not record one Semgrep version.",
      UNKNOWN_VERSION_NOTICE,
    );
  else if (!isSupportedVersion(found.version))
    reasons.push(
      `Semgrep ${found.version} is outside the supported range ${SEMGREP_VERSIONS}.`,
      OUTSIDE_RANGE_NOTICE,
    );
  if (found.program === null)
    reasons.push(
      "The scanner's core program is missing, or its Python is neither a system Python nor one managed by uv or pyenv.",
    );
  return reasons;
}

/** List every reason the project or another user could control the programs a scan would start. */
function untrustedReasons(
  program: TrustedProgram,
  request: DiscoveryRequest,
  userId: number,
): string[] {
  const paths = [
    program.entryPath,
    program.corePath,
    program.interpreterPath,
    ...program.interpreterMounts.map(([folder]) => folder),
  ];
  const reasons = new Set<string>();
  // Mounting a folder that holds the project would show the scanner files the preview never listed.
  const mounted = [
    program.installation,
    ...program.interpreterMounts.map(([folder]) => folder),
  ];
  if (mounted.some((folder) => isInside(folder, request.targetRoot)))
    reasons.add("The target is inside the scanner's installation.");
  for (const path of paths) {
    if (isInside(request.targetRoot, path))
      reasons.add(`${path} is inside the target, which could replace it.`);
    const replaceable = replaceableByOthers(path, userId);
    if (replaceable !== null) reasons.add(`${replaceable}.`);
  }
  return [...reasons];
}

/**
 * Find Semgrep and decide whether it may be started, reading files only.
 *
 * The first executable found in an absolute PATH entry decides. If discovery rejects it, the user sees why that copy was refused.
 *
 * @param request - project, PATH and user facts captured by the command
 * @returns scanner details; `program` is set only when the state is `available`
 */
export function discoverSemgrep(request: DiscoveryRequest): ScannerDiscovery {
  const base = {
    name: "semgrep" as const,
    path: null,
    version: null,
    installer: null,
    supportedVersions: SEMGREP_VERSIONS,
    problems: [] as string[],
    program: null,
  };
  // Other platforms can still preview and import; they have no supported sandbox for a scan.
  if (request.platform !== "linux" || request.userId === undefined) {
    return {
      ...base,
      state: "unsupported",
      problems: ["goat-flow starts scanners only on Linux and WSL2."],
    };
  }
  const candidate = findOnPath(request.searchPath, "semgrep");
  if (candidate === null) {
    return {
      ...base,
      state: "unavailable",
      problems: [
        "No semgrep program was found on PATH.",
        missingScannerNotice("Semgrep"),
      ],
    };
  }
  return inspectCandidate(candidate, request, request.userId, base);
}

/**
 * Classify the program that PATH selected.
 * Error behavior: missing installation metadata makes the program unsupported. A failed path or ownership check makes it untrusted.
 */
function inspectCandidate(
  candidate: string,
  request: DiscoveryRequest,
  userId: number,
  base: Omit<ScannerDiscovery, "state">,
): ScannerDiscovery {
  try {
    const entryPath = realpathSync(candidate);
    const isTargetCopy =
      isInside(request.targetRoot, candidate) ||
      isInside(request.targetRoot, entryPath);
    if (isTargetCopy) {
      return {
        ...base,
        path: entryPath,
        state: "untrusted",
        problems: [
          `${entryPath} is inside the target, which could replace it.`,
        ],
      };
    }
    const found = readInstallation(entryPath);
    const details = {
      ...base,
      path: entryPath,
      version: found.version,
      installer: found.installer,
    };
    const unsupported = unsupportedReasons(found);
    if (unsupported.length > 0 || found.program === null)
      return { ...details, state: "unsupported", problems: unsupported };
    const untrusted = untrustedReasons(found.program, request, userId);
    return untrusted.length > 0
      ? { ...details, state: "untrusted", problems: untrusted }
      : { ...details, state: "available", program: found.program };
  } catch {
    // If the executable disappears after the PATH lookup, report one inspection failure without exposing the filesystem error.
    return {
      ...base,
      path: basename(candidate),
      state: "untrusted",
      problems: ["The installation could not be inspected."],
    };
  }
}
