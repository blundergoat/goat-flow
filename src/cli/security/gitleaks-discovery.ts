/**
 * Find an installed Gitleaks and decide whether goat-flow may start it, without starting anything.
 *
 * Gitleaks is one static Go program, so the shared Go discovery reads its version from the build record inside the file.
 * Only the patterns that find the Gitleaks version among the record's lines live here.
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
  /^mod\tgithub\.com\/zricethezav\/gitleaks\/v8\tv(8\.\d+\.\d+)\t/mu;
const LINKED_VERSION =
  /^build\t-ldflags=.*-X[= ]github\.com\/zricethezav\/gitleaks\/v8\/version\.Version=v?(8\.\d+\.\d+)(?=["\s]|$)/mu;

/** What discovery learned about Gitleaks, including why it cannot be used. */
export type GitleaksDiscovery = GoProgramDiscovery<"gitleaks">;

/**
 * Find the Gitleaks version among a build record's lines.
 *
 * A `go install` build names the module version. A release build names `command-line-arguments` and records the version in its
 * link flags instead, so both places are read.
 */
function gitleaksVersionFrom(lines: string): string | null {
  return (
    MODULE_VERSION.exec(lines)?.[1] ?? LINKED_VERSION.exec(lines)?.[1] ?? null
  );
}

/** Gitleaks releases whose flags and report were checked: a plain 8.x release at or above 8.30.0. */
const GITLEAKS: GoProgramSpec<"gitleaks"> = {
  name: "gitleaks",
  label: "Gitleaks",
  supportedVersions: ">=8.30.0 <9.0.0",
  versionFrom: gitleaksVersionFrom,
  isSupported: (version) => {
    const minor = /^8\.(\d+)\.\d+$/u.exec(version)?.[1];
    return minor !== undefined && Number(minor) >= MINIMUM_MINOR;
  },
};

/**
 * Read the Gitleaks version a Go program records about itself.
 *
 * @param bytes - complete program file
 * @returns plain version such as `8.30.1`, or null when no record on a 16-byte boundary names one
 */
export function readGoBuildVersion(bytes: Buffer): string | null {
  const lines = readGoModuleLines(bytes);
  return lines === null ? null : gitleaksVersionFrom(lines);
}

/**
 * Find Gitleaks and decide whether it may be started, reading files only.
 *
 * @param request - project, PATH and user facts captured by the command
 * @returns scanner details; `program` is set only when the state is `available`
 */
export function discoverGitleaks(request: DiscoveryRequest): GitleaksDiscovery {
  return discoverGoProgram(request, GITLEAKS);
}
