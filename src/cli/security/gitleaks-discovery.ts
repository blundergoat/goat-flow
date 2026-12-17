/**
 * Check Gitleaks before a user approves a scan. Discovery reads the program file without starting it.
 *
 * The installed program's Go build record can identify its version through either the module or the release build flags.
 * If neither names a version, the tools list explains why goat-flow cannot run this copy.
 */
import {
  discoverGoProgram,
  readGoModuleLines,
  type GoProgramDiscovery,
  type GoProgramSpec,
} from "./go-program.js";
import type { DiscoveryRequest } from "./tool-discovery.js";

const MINIMUM_MINOR = 30;
const MODULE_VERSION =
  /^mod\tgithub\.com\/zricethezav\/gitleaks(?:\/v\d+)?\tv(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)\t/mu;
const LINKED_VERSION =
  /^build\t-ldflags=.*-X[= ]github\.com\/zricethezav\/gitleaks(?:\/v\d+)?\/version\.Version=v?(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)(?=["\s]|$)/mu;

/** What discovery learned about Gitleaks, including why it cannot be used. */
export type GitleaksDiscovery = GoProgramDiscovery<"gitleaks">;

/**
 * Read the module version for a `go install` build or the linker flags for a release build.
 *
 * Return null when neither identifies a version that discovery can check.
 */
function gitleaksVersionFrom(lines: string): string | null {
  return (
    MODULE_VERSION.exec(lines)?.[1] ?? LINKED_VERSION.exec(lines)?.[1] ?? null
  );
}

/** Accept plain 8.x releases from 8.30.0 onward, the range supported by the current arguments and report parser. */
const GITLEAKS: GoProgramSpec<"gitleaks"> = {
  name: "gitleaks",
  label: "Gitleaks",
  supportedVersions: ">=8.30.0 <9.0.0",
  versionFrom: gitleaksVersionFrom,
  /** Reject release suffixes and other major versions even when the minor number looks recent enough. */
  isSupported: (version) => {
    const minor = /^8\.(\d+)\.\d+$/u.exec(version)?.[1];
    return minor !== undefined && Number(minor) >= MINIMUM_MINOR;
  },
};

/**
 * Read the Gitleaks version a Go program records about itself.
 *
 * @param bytes - complete program file
 * @returns recorded version including any release suffix, or null when no aligned record names one
 */
export function readGoBuildVersion(bytes: Buffer): string | null {
  const lines = readGoModuleLines(bytes);
  // Without a readable build record, discovery cannot establish that this version is supported.
  return lines === null ? null : gitleaksVersionFrom(lines);
}

/**
 * Find Gitleaks and decide whether it may be started, reading files only.
 *
 * @param request - project, PATH and user facts captured by the command
 * @returns scanner details and a program only when available. Otherwise the preview explains what blocks the run.
 */
export function discoverGitleaks(request: DiscoveryRequest): GitleaksDiscovery {
  return discoverGoProgram(request, GITLEAKS);
}
