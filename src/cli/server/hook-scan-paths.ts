/**
 * Physical path and Git-root checks used when the post-turn scan hook is registered.
 *
 * They keep each scan path inside the selected project, so enabling the hook for one project never covers another.
 * For example, a scan path that climbs out through `..` or a link is refused before the hook is saved.
 */
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  closeSync,
  fstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";

/**
 * Resolve a project or scan folder to its physical path before checking coverage.
 * Missing folders, non-directories and filesystem failures return null so callers can show an invalid-root state.
 *
 * @param directoryPath - candidate directory; missing or unreadable paths are invalid facts
 *
 * @returns physical directory path, or `null` after any filesystem lookup failure
 * @throws Never; filesystem lookup errors are converted to `null`
 */
export function physicalDirectory(directoryPath: string): string | null {
  try {
    // A selected file cannot serve as a project or post-turn scan folder.
    if (!statSync(directoryPath).isDirectory()) return null;
    return realpathSync(directoryPath);
  } catch {
    // A folder may be moved or become unreadable after selection; report no usable physical root.
    return null;
  }
}

/** The Git process could not start or finish, so its exit cannot classify the folder. */
export const GIT_CHECK_FAILED = Symbol("Git check failed");
type GitTopLevel = string | null | typeof GIT_CHECK_FAILED;

/** A completed Git process can carry EPERM metadata in a restricted environment. Its exit status still applies. */
function gitProcessFailed(result: SpawnSyncReturns<string>): boolean {
  const error: NodeJS.ErrnoException | undefined = result.error;
  return (
    result.status === null ||
    result.signal !== null ||
    (error !== undefined && error.code !== "EPERM")
  );
}

/** Largest Git output or error text read back; anything longer cannot be a usable answer. */
const GIT_CAPTURE_LIMIT_BYTES = 16_384;

/** Git's message for a folder outside every work tree. Older Git releases capitalise "Not". */
const NOT_A_GIT_REPOSITORY = /not a git repository/iu;

/**
 * Build Git's environment with messages in the C locale, so the non-Git message reads the same in every user language.
 *
 * @returns a copy of the current environment with LC_ALL set to C; read per call so a changed PATH still applies
 */
function gitCLocaleEnv(): NodeJS.ProcessEnv {
  return { ...process.env, LC_ALL: "C" };
}

/**
 * Classify a completed Git exit that printed no work-tree root.
 *
 * @param stderr - Git's error text in the C locale
 * @returns null when Git says the folder is outside every repository; GIT_CHECK_FAILED for any other Git error, such as an unreadable config
 */
function classifyGitError(stderr: string): null | typeof GIT_CHECK_FAILED {
  return NOT_A_GIT_REPOSITORY.test(stderr) ? null : GIT_CHECK_FAILED;
}

/**
 * Return the physical Git top-level for one directory.
 * Spawns one read-only Git process with a five-second deadline; private output files stay outside the selected project.
 * Uses bounded pipes when the temporary directory is inside the project. Both capture paths distinguish a failed process from a completed Git exit.
 *
 * @param directoryPath - existing directory Git should classify without modifying it
 * @returns physical work-tree root, null when Git says the folder is outside every repository or prints no usable root, or GIT_CHECK_FAILED when
 *   Git could not run or exited with any other error
 */
export function gitTopLevel(directoryPath: string): GitTopLevel {
  try {
    // Capture outside the selected project so a read-only lookup never adds project files.
    const temporaryRoot = physicalDirectory(tmpdir());
    if (temporaryRoot === null) return GIT_CHECK_FAILED;
    if (
      !relativePathEscapesRoot(
        relative(realpathSync(directoryPath), temporaryRoot),
      )
    ) {
      return pipeGitTopLevel(directoryPath);
    }
    const directory = mkdtempSync(
      join(temporaryRoot, "goat-hook-root-output-"),
    );
    try {
      return fileGitTopLevel(directoryPath, directory);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } catch {
    // A capture or cleanup failure prevents the registrar from verifying the Git result.
    return GIT_CHECK_FAILED;
  }
}

/**
 * Capture Git's output and error text in private files inside a temporary directory outside the project.
 *
 * @param directoryPath - existing directory Git should classify
 * @param captureDirectory - private temporary directory for the two capture files; the caller removes it
 * @returns the same three outcomes as gitTopLevel
 * @throws when a capture file cannot be created, read or closed; gitTopLevel reports that as a failed check
 */
function fileGitTopLevel(
  directoryPath: string,
  captureDirectory: string,
): GitTopLevel {
  const outputPath = join(captureDirectory, "stdout");
  const errorPath = join(captureDirectory, "stderr");
  const outputDescriptor = openSync(outputPath, "wx", 0o600);
  let errorDescriptor: number | null = null;
  try {
    errorDescriptor = openSync(errorPath, "wx", 0o600);
    const result = spawnSync(
      "git",
      ["-C", directoryPath, "rev-parse", "--show-toplevel"],
      {
        encoding: "utf-8",
        shell: false,
        timeout: 5_000,
        env: gitCLocaleEnv(),
        stdio: ["ignore", outputDescriptor, errorDescriptor],
      },
    );
    if (gitProcessFailed(result)) return GIT_CHECK_FAILED;
    if (result.status !== 0) {
      // Only Git's own message can say the folder is outside a repository, so an oversized message stays unclassified.
      if (fstatSync(errorDescriptor).size > GIT_CAPTURE_LIMIT_BYTES)
        return GIT_CHECK_FAILED;
      return classifyGitError(readFileSync(errorPath, "utf-8"));
    }
    if (fstatSync(outputDescriptor).size > GIT_CAPTURE_LIMIT_BYTES) return null;
    const output = readFileSync(outputPath, "utf-8").trim();
    return output.length === 0 ? null : physicalDirectory(output);
  } finally {
    closeSync(outputDescriptor);
    if (errorDescriptor !== null) closeSync(errorDescriptor);
  }
}

/**
 * Detect a scan path outside its selected root before post-turn registration can include another project.
 * @param relativePath - candidate path relative to the selected root
 * @returns whether the path escapes that root
 */
export function relativePathEscapesRoot(relativePath: string): boolean {
  return (
    relativePath === ".." ||
    relativePath.startsWith(`..${String.fromCharCode(47)}`) ||
    relativePath.startsWith(`..${String.fromCharCode(92)}`) ||
    isAbsolute(relativePath)
  );
}

/**
 * Use bounded in-memory output when no capture file can stay outside the project.
 * It spawns `git rev-parse --show-toplevel` with a five-second timeout.
 */
function pipeGitTopLevel(directoryPath: string): GitTopLevel {
  const result = spawnSync(
    "git",
    ["-C", directoryPath, "rev-parse", "--show-toplevel"],
    {
      encoding: "utf8",
      shell: false,
      timeout: 5_000,
      maxBuffer: GIT_CAPTURE_LIMIT_BYTES,
      env: gitCLocaleEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  if (gitProcessFailed(result)) return GIT_CHECK_FAILED;
  if (result.status !== 0) return classifyGitError(result.stderr);
  const output = result.stdout.trim();
  return output.length === 0 ? null : physicalDirectory(output);
}
