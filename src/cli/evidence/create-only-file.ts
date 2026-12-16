/**
 * Save one private project file that must not already exist.
 *
 * `goat-flow redact` and `goat-flow security report` share this writer, so both refuse links, replaced folders and existing files alike.
 * The caller supplies scrubbed text. The writer appends one newline, encodes the result as UTF-8 and checks the final byte count.
 */
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  openSync,
  realpathSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { CLIError } from "../cli-error.js";

/** One checked parent directory plus its project-relative diagnostic label. */
interface OutputDirectory {
  path: string;
  display: string;
}

/** One requested file and the command name shown in front of every refusal. */
interface CreateOnlyRequest {
  /** Command the person ran, for example `redact`. */
  label: string;
  projectPath: string;
  outputPath: string;
  /** Scrubbed text without its final newline, which the writer adds. */
  text: string;
}

/**
 * Resolve the selected project before creating output so every parent check starts at the same real directory.
 *
 * @throws {CLIError} when the path is missing, unreadable or not a directory
 */
function resolveProjectRoot(label: string, projectPath: string): string {
  try {
    if (!statSync(projectPath).isDirectory()) throw new Error();
    return realpathSync(projectPath);
  } catch {
    throw new CLIError(
      `${label}: selected project must be an existing directory.`,
      2,
    );
  }
}

/**
 * Keep the destination relative to the project path the user supplied, then apply that relative path to the resolved project root.
 *
 * @throws {CLIError} when the output path is not inside the selected project
 */
function resolveProjectOutput(
  request: CreateOnlyRequest,
  projectRoot: string,
): { outputPath: string; relativeOutputPath: string } {
  const relativeOutputPath = relative(
    resolve(request.projectPath),
    resolve(request.outputPath),
  );
  if (
    relativeOutputPath.length === 0 ||
    relativeOutputPath === ".." ||
    relativeOutputPath.startsWith(`..${sep}`) ||
    isAbsolute(relativeOutputPath)
  ) {
    throw new CLIError(
      `${request.label}: --output must stay inside the selected project.`,
      2,
    );
  }
  return {
    outputPath: join(projectRoot, relativeOutputPath),
    relativeOutputPath,
  };
}

/** List parents from the project root down, with relative names for error messages. A file at the root needs only the root check. */
function outputDirectories(
  projectRoot: string,
  relativeOutputPath: string,
): OutputDirectory[] {
  const directories: OutputDirectory[] = [{ path: projectRoot, display: "." }];
  const relativeParent = dirname(relativeOutputPath);
  if (relativeParent === ".") return directories;

  let cursor = projectRoot;
  const displaySegments: string[] = [];
  for (const segment of relativeParent.split(sep)) {
    cursor = join(cursor, segment);
    displaySegments.push(segment);
    directories.push({ path: cursor, display: displaySegments.join("/") });
  }
  return directories;
}

/**
 * Inspect a parent without following links. A missing parent returns null so `ensureDirectories` can create it.
 *
 * @throws {CLIError} when a component cannot be inspected for any reason other than being absent
 */
function directoryStats(
  label: string,
  directory: OutputDirectory,
): Stats | null {
  try {
    return lstatSync(directory.path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new CLIError(
      `${label}: cannot inspect output directory ${directory.display}.`,
      2,
    );
  }
}

/** Tell a real directory apart from a link, a file or an absent path. */
function isRealDirectory(stats: Stats | null): boolean {
  return stats?.isDirectory() === true && !stats.isSymbolicLink();
}

/** Build the refusal shown when a parent is missing, redirected or not a directory. */
function unsafeDirectory(label: string, directory: OutputDirectory): CLIError {
  return new CLIError(
    `${label}: output parent ${directory.display} must be a real project-local directory.`,
    2,
  );
}

/**
 * Recheck each parent before trusting the output path during writing or cleanup.
 *
 * @throws {CLIError} when a parent cannot be inspected, is missing, redirected or not a directory
 */
function assertDirectories(
  label: string,
  directories: readonly OutputDirectory[],
): void {
  for (const directory of directories) {
    if (!isRealDirectory(directoryStats(label, directory)))
      throw unsafeDirectory(label, directory);
  }
}

/**
 * Create missing parents in order so each directory is checked before it is used for the next one.
 *
 * Side effects: writes only missing filesystem directories in the selected project.
 *
 * @throws {CLIError} when a parent cannot be inspected, exists but is not a real directory, cannot be created, or is replaced by something else
 */
function ensureDirectories(
  label: string,
  directories: readonly OutputDirectory[],
): void {
  for (const directory of directories) {
    const initialStats = directoryStats(label, directory);
    if (initialStats !== null) {
      if (isRealDirectory(initialStats)) continue;
      throw unsafeDirectory(label, directory);
    }
    try {
      mkdirSync(directory.path, { mode: 0o700 });
    } catch (error) {
      // Another writer may have created the directory since the first check. Inspect what appeared before continuing.
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
        throw new CLIError(
          `${label}: could not create output directory ${directory.display}.`,
          2,
        );
      }
    }
    if (!isRealDirectory(directoryStats(label, directory)))
      throw unsafeDirectory(label, directory);
  }
  assertDirectories(label, directories);
}

/** Match one open descriptor to its expected single-link pathname and byte count. */
function isExpectedAllocation(
  descriptorStats: Stats,
  pathStats: Stats,
  expectedSize: number,
): boolean {
  return (
    descriptorStats.isFile() &&
    pathStats.isFile() &&
    descriptorStats.nlink === 1 &&
    pathStats.nlink === 1 &&
    descriptorStats.dev === pathStats.dev &&
    descriptorStats.ino === pathStats.ino &&
    descriptorStats.size === expectedSize &&
    pathStats.size === expectedSize
  );
}

/** One open create-only file and the directories that must not change while it is written. */
interface Allocation {
  label: string;
  directories: readonly OutputDirectory[];
  outputPath: string;
  descriptor: number;
}

/**
 * Check that the path still names the open file, first while it is empty and again after flushing the encoded text.
 *
 * @throws {CLIError} when the directory chain or the allocation's identity changed
 */
function assertAllocation(allocation: Allocation, expectedSize: number): void {
  assertDirectories(allocation.label, allocation.directories);
  try {
    if (
      !isExpectedAllocation(
        fstatSync(allocation.descriptor),
        lstatSync(allocation.outputPath),
        expectedSize,
      )
    ) {
      throw new Error("output allocation changed");
    }
  } catch (error) {
    if (error instanceof CLIError) throw error;
    throw new CLIError(
      `${allocation.label}: output allocation changed before persistence completed.`,
      2,
    );
  }
}

/** Compare two snapshots before removing a rejected create-only allocation. */
function snapshotsMatch(left: Stats, right: Stats): boolean {
  return (
    left.isFile() &&
    right.isFile() &&
    left.nlink === 1 &&
    right.nlink === 1 &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.ctimeMs === right.ctimeMs &&
    left.size === right.size
  );
}

/** Preserve native cleanup errors while making non-Error throws safe to propagate. */
function normalizeCleanupError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error("output cleanup failed with a non-Error value");
}

/**
 * Run one cleanup operation even when an earlier operation already failed.
 * Error behavior: return the first failure for the caller to report, or null while all steps succeed.
 */
function attemptCleanupStep(
  priorError: Error | null,
  step: () => void,
): Error | null {
  try {
    step();
    return priorError;
  } catch (error) {
    return priorError ?? normalizeCleanupError(error);
  }
}

/**
 * Check whether the path still names the rejected file while its descriptor is open.
 * Error behavior: if inspection fails or the path has changed, return null so cleanup leaves the path alone.
 */
function captureOwnership(allocation: Allocation): Stats | null {
  try {
    assertDirectories(allocation.label, allocation.directories);
    const descriptorStats = fstatSync(allocation.descriptor);
    const pathStats = lstatSync(allocation.outputPath);
    return snapshotsMatch(descriptorStats, pathStats) ? pathStats : null;
  } catch {
    return null;
  }
}

/**
 * Recheck the path after closing the file. An absent file needs no cleanup, and a replacement belongs to another writer.
 * Error behavior: return null when removal succeeds or is skipped. Return other inspection or removal errors to the caller.
 */
function unlinkRejected(
  allocation: Allocation,
  ownedSnapshot: Stats | null,
): Error | null {
  if (ownedSnapshot === null) return null;
  try {
    assertDirectories(allocation.label, allocation.directories);
    const currentSnapshot = lstatSync(allocation.outputPath);
    if (snapshotsMatch(currentSnapshot, ownedSnapshot))
      unlinkSync(allocation.outputPath);
    return null;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? null
      : normalizeCleanupError(error);
  }
}

/**
 * Try to erase the rejected contents and close the file even if an earlier step failed.
 * Only remove the path if it still names the file we created.
 *
 * @throws the first cleanup error, after every cleanup step was attempted
 */
function discardRejected(allocation: Allocation): void {
  const { descriptor } = allocation;
  let cleanupError = attemptCleanupStep(null, () => {
    ftruncateSync(descriptor, 0);
  });
  cleanupError = attemptCleanupStep(cleanupError, () => {
    fsyncSync(descriptor);
  });
  const ownedSnapshot = captureOwnership(allocation);
  cleanupError = attemptCleanupStep(cleanupError, () => {
    closeSync(descriptor);
  });
  const unlinkError = unlinkRejected(allocation, ownedSnapshot);
  cleanupError ??= unlinkError;
  if (cleanupError !== null) throw cleanupError;
}

/**
 * Save the scrubbed text to a new file in the selected project. Refuse an existing destination before writing any bytes.
 *
 * Side effects: writes parent directories and one private output file to the filesystem.
 * Error behavior: if cleanup also fails, the CLI reports that failure because the rejected file may still exist.
 *
 * @param request - command label, selected project, destination and scrubbed text
 * @returns nothing; the new file holds the text and one final newline once this returns
 * @throws {CLIError} when the project or output path is invalid, the output already exists, a parent is not a real directory, a rejected allocation
 *   cannot be discarded, or the text cannot be persisted
 */
export function writeCreateOnlyFile(request: CreateOnlyRequest): void {
  const { label } = request;
  const projectRoot = resolveProjectRoot(label, request.projectPath);
  const output = resolveProjectOutput(request, projectRoot);
  const directories = outputDirectories(projectRoot, output.relativeOutputPath);
  ensureDirectories(label, directories);

  let descriptor: number | null = null;
  /** Describe the open file for identity checks and cleanup. */
  const allocation = (openDescriptor: number): Allocation => ({
    label,
    directories,
    outputPath: output.outputPath,
    descriptor: openDescriptor,
  });
  try {
    descriptor = openSync(output.outputPath, "wx", 0o600);
    assertAllocation(allocation(descriptor), 0);
    const serialized = `${request.text}\n`;
    writeFileSync(descriptor, serialized, { encoding: "utf8" });
    fsyncSync(descriptor);
    assertAllocation(
      allocation(descriptor),
      Buffer.byteLength(serialized, "utf8"),
    );
    closeSync(descriptor);
    descriptor = null;
  } catch (error) {
    if (descriptor !== null) {
      try {
        discardRejected(allocation(descriptor));
      } catch {
        throw new CLIError(
          `${label}: could not discard a rejected output allocation.`,
          2,
        );
      }
    }
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new CLIError(
        `${label}: output already exists; choose a fresh create-only destination.`,
        2,
      );
    }
    if (error instanceof CLIError) throw error;
    throw new CLIError(`${label}: could not persist scrubbed text.`, 2);
  }
}
