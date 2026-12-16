/**
 * Find a scanner that ships as one static Go program, and decide whether goat-flow may start it, without starting anything.
 *
 * Such a program's version comes from the Go build record inside the file, so nothing has to run to learn it.
 * A program is trusted only when neither the scanned project nor another user of this computer could have replaced it.
 */
import {
  closeSync,
  fstatSync,
  openSync,
  readSync,
  realpathSync,
} from "node:fs";
import { basename } from "node:path";

import {
  findOnPath,
  isInside,
  missingScannerNotice,
  OUTSIDE_RANGE_NOTICE,
  replaceableByOthers,
  UNKNOWN_VERSION_NOTICE,
  type DiscoveryRequest,
} from "./tool-discovery.js";

const MAX_PROGRAM_BYTES = 256 * 1024 * 1024;
const BUILD_INFO_MAGIC = Buffer.from("\xff Go buildinf:", "latin1");
const BUILD_INFO_ALIGNMENT = 16;
const BUILD_INFO_HEADER_BYTES = 32;
// Go 1.18 and later store the record's strings inline; older programs point elsewhere and are not read.
const INLINE_STRINGS = 0x2;
const MODULE_FRAME_BYTES = 16;

/** How one scanner names and versions itself inside its program file. */
export interface GoProgramSpec<Name extends string> {
  /** Program name looked up on PATH. */
  name: Name;
  /** Name shown in messages. */
  label: string;
  /** Checked range, as shown to the user; `isSupported` enforces it, so change both together. */
  supportedVersions: string;
  /** Read the version from the build record's module lines; null when they name none. */
  versionFrom: (lines: string) => string | null;
  isSupported: (version: string) => boolean;
}

/** What discovery learned about one Go scanner, including why it cannot be used. */
export interface GoProgramDiscovery<Name extends string> {
  name: Name;
  state: "available" | "unavailable" | "unsupported" | "untrusted";
  path: string | null;
  version: string | null;
  /** Always null: a Go program is checked by its own file, whoever installed it. */
  installer: null;
  supportedVersions: string;
  problems: string[];
  /** Set only when the state is `available`. Invariant: the path is absolute, resolved through links and outside the scanned project. */
  program: { programPath: string } | null;
}

/** Read one Go length prefix; null means the bytes end first or the number is too large to be a length. */
function readLength(
  bytes: Buffer,
  offset: number,
): readonly [length: number, next: number] | null {
  let length = 0;
  for (let index = offset, shift = 0; shift <= 28; index += 1, shift += 7) {
    const byte = bytes[index];
    if (byte === undefined) return null;
    length += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return [length, index + 1];
  }
  return null;
}

/** Read one length-prefixed string; null means it runs past the end of the file. */
function readString(
  bytes: Buffer,
  offset: number,
): readonly [text: string, next: number] | null {
  const prefix = readLength(bytes, offset);
  if (prefix === null) return null;
  const [length, start] = prefix;
  if (start + length > bytes.length) return null;
  return [
    bytes.subarray(start, start + length).toString("latin1"),
    start + length,
  ];
}

/** A marker alone can appear before the build record. Read the first aligned header with both inline strings. */
function moduleRecord(bytes: Buffer): string | null {
  for (
    let offset = bytes.indexOf(BUILD_INFO_MAGIC);
    offset !== -1;
    offset = bytes.indexOf(BUILD_INFO_MAGIC, offset + 1)
  ) {
    if (offset % BUILD_INFO_ALIGNMENT !== 0) continue;
    if (((bytes[offset + 15] ?? 0) & INLINE_STRINGS) === 0) continue;
    const goVersion = readString(bytes, offset + BUILD_INFO_HEADER_BYTES);
    if (!goVersion?.[0]) continue;
    const modules = readString(bytes, goVersion[1]);
    if (modules?.[0]) return modules[0];
  }
  return null;
}

/**
 * Read the module lines a Go program records about itself: its path, its module versions and its build flags.
 *
 * @param bytes - complete program file
 * @returns the lines without Go's framing markers, or null when no record on a 16-byte boundary holds them
 */
export function readGoModuleLines(bytes: Buffer): string | null {
  const framed = moduleRecord(bytes);
  if (framed === null) return null;
  const isFramed =
    framed.length > 2 * MODULE_FRAME_BYTES &&
    framed[framed.length - MODULE_FRAME_BYTES - 1] === "\n";
  return isFramed
    ? framed.slice(MODULE_FRAME_BYTES, -MODULE_FRAME_BYTES)
    : framed;
}

/**
 * Read a whole program file through one descriptor, refusing anything that is not a bounded regular file.
 *
 * @throws {Error} when the file is not regular, is too large, or the read fails
 */
function readProgram(path: string): Buffer {
  const descriptor = openSync(path, "r");
  try {
    const stats = fstatSync(descriptor);
    if (!stats.isFile() || stats.size > MAX_PROGRAM_BYTES)
      throw new Error("The program is not a regular file of a usual size.");
    const bytes = Buffer.alloc(stats.size);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(
        descriptor,
        bytes,
        length,
        bytes.length - length,
        length,
      );
      if (count === 0) break;
      length += count;
    }
    return bytes.subarray(0, length);
  } finally {
    closeSync(descriptor);
  }
}

/** Describe a version problem, or return null when the version is in the checked range. */
function versionProblem<Name extends string>(
  spec: GoProgramSpec<Name>,
  version: string | null,
): string | null {
  if (version === null) return `The program records no ${spec.label} version.`;
  return spec.isSupported(version)
    ? null
    : `${spec.label} ${version} is outside the supported range ${spec.supportedVersions}.`;
}

/** Fields every discovery starts from, before anything about the program is known. */
function unknownProgram<Name extends string>(
  spec: GoProgramSpec<Name>,
): Omit<GoProgramDiscovery<Name>, "state"> {
  return {
    name: spec.name,
    path: null,
    version: null,
    installer: null,
    supportedVersions: spec.supportedVersions,
    problems: [],
    program: null,
  };
}

/**
 * Classify the program that PATH selected.
 * Error behavior: an unreadable program is reported as untrusted rather than thrown.
 */
function inspectCandidate<Name extends string>(
  candidate: string,
  request: DiscoveryRequest,
  userId: number,
  spec: GoProgramSpec<Name>,
): GoProgramDiscovery<Name> {
  const base = unknownProgram(spec);
  try {
    const programPath = realpathSync(candidate);
    const details = { ...base, path: programPath };
    if (
      isInside(request.targetRoot, candidate) ||
      isInside(request.targetRoot, programPath)
    )
      return {
        ...details,
        state: "untrusted",
        problems: [
          `${programPath} is inside the target, which could replace it.`,
        ],
      };
    const lines = readGoModuleLines(readProgram(programPath));
    const version = lines === null ? null : spec.versionFrom(lines);
    const unsupported = versionProblem(spec, version);
    if (unsupported !== null)
      return {
        ...details,
        version,
        state: "unsupported",
        problems: [
          unsupported,
          version === null ? UNKNOWN_VERSION_NOTICE : OUTSIDE_RANGE_NOTICE,
        ],
      };
    const replaceable = replaceableByOthers(programPath, userId);
    return replaceable === null
      ? { ...details, version, state: "available", program: { programPath } }
      : {
          ...details,
          version,
          state: "untrusted",
          problems: [`${replaceable}.`],
        };
  } catch {
    return {
      ...base,
      path: basename(candidate),
      state: "untrusted",
      problems: ["The program could not be inspected."],
    };
  }
}

/**
 * Find one Go scanner and decide whether it may be started, reading files only.
 *
 * The first match on PATH decides. A rejected first match is reported instead of skipped, so the user learns which copy their shell would run.
 *
 * @param request - project, PATH and user facts captured by the command
 * @param spec - the scanner's name and how its build record shows a supported version
 * @returns scanner details; `program` is set only when the state is `available`
 */
export function discoverGoProgram<Name extends string>(
  request: DiscoveryRequest,
  spec: GoProgramSpec<Name>,
): GoProgramDiscovery<Name> {
  const base = unknownProgram(spec);
  // Other platforms can still preview and import; they have no supported sandbox for a scan.
  if (request.platform !== "linux" || request.userId === undefined)
    return {
      ...base,
      state: "unsupported",
      problems: ["goat-flow starts scanners only on Linux and WSL2."],
    };
  const candidate = findOnPath(request.searchPath, spec.name);
  if (candidate === null)
    return {
      ...base,
      state: "unavailable",
      problems: [
        `No ${spec.name} program was found on PATH.`,
        missingScannerNotice(spec.label),
      ],
    };
  return inspectCandidate(candidate, request, request.userId, spec);
}
