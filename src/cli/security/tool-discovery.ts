/**
 * Find an installed Semgrep and decide whether goat-flow may start it, without starting anything.
 *
 * The version comes from the installation's own folders, because even `semgrep --version` contacts the network by default.
 * A scanner is trusted only when neither the scanned project nor another user of this computer could have replaced it.
 * The Gitleaks discovery reuses this module's PATH and trust checks and its missing-scanner and version notices.
 */
import {
  accessSync,
  closeSync,
  constants,
  lstatSync,
  openSync,
  readdirSync,
  readFileSync,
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

import { hashDescriptorSha256 } from "../project-file.js";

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

/** Host facts that decide which scanner is found; the command reads them once so a preview and its run agree. */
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
 * Invariant: every path is absolute, resolved through links and outside the scanned project.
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
 * A sticky folder such as `/tmp` is accepted, because only an entry's owner may replace that entry, and the walk checks that owner too.
 *
 * @param path - real path of a program or folder
 * @param userId - user who runs goat-flow
 * @returns reason to show the user, or null when every folder down to the path is safe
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
 * Return the first runnable program with this name on PATH, as a shell would choose it.
 * Error behavior: swallows missing and non-runnable candidates and moves to the next folder.
 *
 * @param searchPath - PATH value to search; undefined finds nothing
 * @param name - program file name, such as `semgrep`
 * @returns absolute path as PATH spells it, or null when no folder holds a runnable file with that name
 */
export function findOnPath(
  searchPath: string | undefined,
  name: string,
): string | null {
  for (const folder of (searchPath ?? "").split(delimiter)) {
    // A relative entry depends on the current folder, which is often the project being scanned.
    if (!isAbsolute(folder)) continue;
    const candidate = join(folder, name);
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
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
 * Work out which folders the scanner's Python needs inside the sandbox.
 *
 * Only system Python and the version folders managed by uv or pyenv are accepted, because each holds one Python and nothing else.
 * A Python such as `~/bin/python3` would require mounting a personal folder, so it returns null.
 * Error behavior: returns null when the configuration or its folder cannot be read.
 */
function interpreterMounts(
  installation: string,
  interpreterPath: string,
): Array<readonly [string, string]> | null {
  if (isInside("/usr", interpreterPath)) return [];
  try {
    const path = join(installation, "pyvenv.cfg");
    if (statSync(path).size > MAX_CONFIG_BYTES) return null;
    const home = /^home\s*=\s*(\/\S.*)$/mu.exec(readFileSync(path, "utf8"));
    const recorded = dirname(home?.[1]?.trim() ?? "/");
    const real = realpathSync(recorded);
    const isManaged = /\/(?:uv\/python|\.pyenv\/versions)\/[^/]+$/u.test(real);
    if (!isManaged || !isInside(real, interpreterPath)) return null;
    // The installation may name Python through a versionless link, which must also resolve inside the sandbox.
    return recorded === real
      ? [[real, real]]
      : [
          [real, real],
          [real, recorded],
        ];
  } catch {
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
  const unreadable: Installation = { installer, version: null, program: null };
  const [pythonFolder] = pythonFolders;
  if (pythonFolders.length !== 1 || pythonFolder === undefined)
    return unreadable;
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
    return { ...unreadable, version };
  }
}

/** Explain which part of the installation falls outside the contract; an empty list means it can be used. */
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
 * The first match on PATH decides. A rejected first match is reported instead of skipped, so the user learns which copy their shell would run.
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
 * Error behavior: an unreadable installation is reported as untrusted rather than thrown.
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
    return {
      ...base,
      path: basename(candidate),
      state: "untrusted",
      problems: ["The installation could not be inspected."],
    };
  }
}
