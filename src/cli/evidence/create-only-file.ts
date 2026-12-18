/**
 * Save scrubbed text for `goat-flow redact --output` and `goat-flow security report` without replacing an existing file.
 * Both commands write in a private staging directory beside the destination. They flush the file and check its identity and UTF-8 byte count.
 * A hard link gives the finished file its requested name. If another writer claimed that name first, their file stays intact.
 */
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import type { Stats } from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

import { CLIError } from "../cli-error.js";

/** Keep the directory's identity for later checks and a short label for CLI errors. */
interface OutputDirectory {
  path: string;
  display: string;
  identity?: Stats;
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
 * Remember each parent's identity on the first check and recheck it during writing and cleanup.
 *
 * @throws {CLIError} when a parent cannot be inspected, is missing, redirected or not a directory
 */
function assertDirectories(
  label: string,
  directories: readonly OutputDirectory[],
): void {
  for (const directory of directories) {
    const stats = directoryStats(label, directory);
    if (
      !stats ||
      !isRealDirectory(stats) ||
      (directory.identity && !sameFile(directory.identity, stats))
    )
      throw unsafeDirectory(label, directory);
    directory.identity ??= stats;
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
  payload: string;
  descriptor: number;
  identity?: Stats;
}

/**
 * Check that the path still names the open file, first while it is empty and again after flushing the encoded text.
 *
 * @throws {CLIError} if inspection fails or a directory, file identity, link count or byte count differs from what the writer expects
 */
function assertAllocation(allocation: Allocation, expectedSize: number): void {
  assertDirectories(allocation.label, allocation.directories);
  try {
    const descriptorStats = fstatSync(allocation.descriptor);
    allocation.identity ??= descriptorStats;
    if (
      !isExpectedAllocation(
        descriptorStats,
        lstatSync(allocation.payload),
        expectedSize,
      )
    ) {
      throw new Error("output allocation changed");
    }
  } catch (error) {
    if (error instanceof CLIError) throw error;
    // Losing the staging path between checks leaves no proof that it still names the open file. Stop before linking it.
    throw new CLIError(
      `${allocation.label}: output allocation changed before persistence completed.`,
      2,
    );
  }
}

/** Match a private staging directory or file even when publishing changes its link count. */
function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino;
}

/** Preserve native cleanup errors while making non-Error throws safe to propagate. */
function normalizeCleanupError(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error("output cleanup failed with a non-Error value");
}

/**
 * A failed discard still needs a flush and a close. Attempt each step and retain the first error, or null if all steps succeeded.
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

/** Preserve the original refusal when a subsequent cleanup operation also fails. */
function persistenceError(label: string, error: unknown): CLIError {
  if (error instanceof CLIError) return error;
  return new CLIError(`${label}: could not persist scrubbed text.`, 2);
}

/**
 * Claim the destination without overwriting it. Never fall back to a copy that could expose a partial file.
 * @throws {CLIError} when the destination exists or the filesystem refuses the link
 */
function linkOutput(allocation: Allocation, destination: string): void {
  try {
    linkSync(allocation.payload, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST")
      throw existingDestination(allocation.label);
    throw new CLIError(
      `${allocation.label}: could not create the output link. Check that the filesystem supports hard links and you have permission to create them.`,
      2,
    );
  }
}

/**
 * Only the staging file receives writes. The hard link publishes it after the flush and final identity check.
 * On failure, try to erase the rejected text and close the descriptor. After publication the caller closes it without truncating the file.
 *
 * @throws {Error} when the write, allocation checks, publication or cleanup fail
 */
function publishAllocation(
  allocation: Allocation,
  destination: string,
  text: string,
): void {
  const { descriptor, label } = allocation;
  try {
    assertAllocation(allocation, 0);
    const serialized = `${text}\n`;
    writeFileSync(descriptor, serialized, { encoding: "utf8" });
    fsyncSync(descriptor);
    assertAllocation(allocation, Buffer.byteLength(serialized, "utf8"));
    linkOutput(allocation, destination);
  } catch (error) {
    // A transient first inspection can fail before we know which pathname is ours. Only trust the still-open descriptor.
    let cleanupError = attemptCleanupStep(null, () => {
      allocation.identity ??= fstatSync(descriptor);
    });
    cleanupError = attemptCleanupStep(cleanupError, () => {
      ftruncateSync(descriptor, 0);
    });
    cleanupError = attemptCleanupStep(cleanupError, () => {
      fsyncSync(descriptor);
    });
    cleanupError = attemptCleanupStep(cleanupError, () => {
      closeSync(descriptor);
    });
    if (cleanupError)
      throw new CLIError(
        `${persistenceError(label, error).message} Also could not discard a rejected output allocation.`,
        2,
      );
    throw error;
  }
}

/**
 * Remove the staging name only if it still identifies the file we opened.
 * Leave unknown files in place so the directory removal fails and the CLI reports the folder for inspection.
 *
 * @throws {Error} when inspecting or removing the staging file fails
 */
function unlinkStagedFile(allocation: Allocation | undefined): void {
  if (!allocation?.identity) return;
  const current = lstatSync(allocation.payload, { throwIfNoEntry: false });
  if (current?.isFile() && sameFile(allocation.identity, current))
    unlinkSync(allocation.payload);
}

/**
 * Create a private staging directory on the destination filesystem and try to remove it after every write attempt.
 * If cleanup fails, report the directory to inspect alongside the original failure or the publication notice.
 *
 * @throws {Error} when staging, publication or cleanup fails
 */
function stageOutput(
  request: CreateOnlyRequest,
  directories: readonly OutputDirectory[],
  output: { outputPath: string; relativeOutputPath: string },
): void {
  const { label } = request;
  const display = JSON.stringify(output.relativeOutputPath);
  const publicationMessage = `${label}: published output at ${display}.`;
  const folder = mkdtempSync(
    join(dirname(output.outputPath), ".goat-flow-write-"),
  );
  const parents: OutputDirectory[] = [
    ...directories,
    { path: folder, display: "private staging directory" },
  ];
  const payload = join(folder, "payload");
  let allocation: Allocation | undefined;
  let published = false;
  let failure: CLIError | undefined;
  try {
    assertDirectories(label, parents);
    allocation = {
      label,
      directories: parents,
      payload,
      descriptor: openSync(payload, "wx", 0o600),
    };
    publishAllocation(allocation, output.outputPath, request.text);
    // From here on the descriptor also names the user's file. Never truncate it or retry a failed close.
    published = true;
    closeSync(allocation.descriptor);
  } catch (error) {
    failure = published
      ? new CLIError(
          `${publicationMessage} Could not close the file. Check the output before retrying.`,
          2,
        )
      : persistenceError(label, error);
  }

  try {
    assertDirectories(label, parents);
    unlinkStagedFile(allocation);
    rmdirSync(folder);
  } catch {
    throw new CLIError(
      `${failure?.message ?? publicationMessage} Cleanup pending. Inspect ${basename(folder)} beside ${display} before removing any staging files.`,
      2,
    );
  }
  if (failure) throw failure;
}

/** Use the same refusal whether the destination existed at first or appeared during the write. */
function existingDestination(label: string): CLIError {
  return new CLIError(
    `${label}: output already exists; choose a fresh create-only destination.`,
    2,
  );
}

/**
 * Write scrubbed text to a new file in the selected project, creating missing parent directories as needed.
 * A close or cleanup error can occur after publication. Check the reported path before retrying.
 *
 * @param request - command label, selected project, destination and scrubbed text
 * @returns nothing on success. The new file contains the supplied text followed by one newline.
 * @throws {CLIError} for invalid or unsafe paths, an existing destination or a failed write, publication, close or cleanup
 */
export function writeCreateOnlyFile(request: CreateOnlyRequest): void {
  const { label } = request;
  const projectRoot = resolveProjectRoot(label, request.projectPath);
  const output = resolveProjectOutput(request, projectRoot);
  const directories = outputDirectories(projectRoot, output.relativeOutputPath);
  ensureDirectories(label, directories);

  try {
    if (lstatSync(output.outputPath, { throwIfNoEntry: false }))
      throw existingDestination(label);
    stageOutput(request, directories, output);
  } catch (error) {
    throw persistenceError(label, error);
  }
}
