/**
 * Publishes installer files through a staging file beside each destination, with no copy fallback.
 *
 * Each write checks the destination path first, so a link or non-file there stops install instead of being followed.
 * The payload is renamed into place only when complete, so a user never sees a half-written file.
 */
import {
  chmodSync,
  constants,
  copyFileSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { basename, dirname, isAbsolute, join, win32 } from "node:path";

/** Reject path spellings that can leave the selected project. */
function isUnsafeDestination(relative: string): boolean {
  return (
    !relative ||
    isAbsolute(relative) ||
    win32.isAbsolute(relative) ||
    relative.includes("\\") ||
    relative.includes("\0") ||
    relative.split("/").some((part) => !part || part === "." || part === "..")
  );
}

/** Parents must be directories; an existing destination must be a single-link regular file. */
function destinationProblem(stats: Stats, isParent: boolean): string | null {
  if (stats.isSymbolicLink()) return "symlink component";
  if (isParent) return stats.isDirectory() ? null : "non-directory component";
  return stats.isFile() && stats.nlink === 1
    ? null
    : "destination is not a single-link regular file";
}

/**
 * Reject redirects and non-files before a selected project receives installer bytes.
 *
 * @param project - Project root the destination must stay inside.
 * @param relative - Project-relative destination path.
 * @returns the absolute destination path, once every existing component has been checked
 * @throws {Error} when the destination is not a project-relative path or one of its components is unsafe
 */
export function installerDestination(
  project: string,
  relative: string,
): string {
  const parts = relative.split("/");
  if (isUnsafeDestination(relative)) {
    throw new Error(
      `unsafe installer destination '${relative}': expected a project-relative path`,
    );
  }
  let current = project;
  for (const [index, part] of parts.entries()) {
    current = join(current, part);
    const stats = lstatSync(current, { throwIfNoEntry: false });
    if (!stats) continue;
    const reason = destinationProblem(stats, index < parts.length - 1);
    if (reason)
      throw new Error(`unsafe installer destination '${relative}': ${reason}`);
  }
  return current;
}

/**
 * Create a project directory and its missing parents, checking every component before and after creation so a swapped-in link throws.
 * It mutates the filesystem by creating each missing folder.
 *
 * @param project - Project root the directory must stay inside.
 * @param relative - Project-relative directory path.
 * @returns the absolute directory path, which exists once this returns
 * @throws {Error} when the path is not project-relative, one of its components is unsafe, or the directory cannot be created
 */
export function installerDirectory(project: string, relative: string): string {
  installerDestination(project, `${relative}/.goat-flow-directory-check`);
  const directory = join(project, relative);
  mkdirSync(directory, { recursive: true });
  installerDestination(project, `${relative}/.goat-flow-directory-check`);
  return directory;
}

/**
 * Windows sharing violations get a short bounded retry; other failures remain immediate.
 * It renames the payload over the destination on the filesystem.
 *
 * @throws the rename error, once it is not a Windows sharing violation or three retries are spent
 */
function renamePayload(source: string, destination: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(source, destination);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (
        process.platform !== "win32" ||
        attempt >= 3 ||
        !["EACCES", "EPERM", "EBUSY"].includes(code ?? "")
      )
        throw error;
      Atomics.wait(
        new Int32Array(new SharedArrayBuffer(4)),
        0,
        0,
        25 * (attempt + 1),
      );
    }
  }
}

/**
 * Recovery advice for a project whose filesystem cannot hard-link, which every create-only write needs.
 * Windows Node measured `ENOTSUP` for a WSL checkout opened through `\\wsl.localhost`, where rename and exclusive open still work.
 */
export const HARD_LINK_UNSUPPORTED_ADVICE =
  "This filesystem cannot create hard links, which goat-flow needs to create new files without replacing yours. For a WSL project opened from Windows (\\\\wsl.localhost\\...), run goat-flow inside WSL instead.";

/**
 * Check before an install writes anything whether the project's filesystem can hard-link, so a fresh install cannot stop halfway.
 * It creates one private probe directory in `directory` and removes only what it created.
 *
 * @param directory - Existing project directory that will receive create-only writes.
 * @returns true only when a probe link failed with `ENOTSUP`; false when linking works or the probe could not start, so the write itself reports any other failure
 */
export function lacksHardLinkSupport(directory: string): boolean {
  let probe: string;
  try {
    probe = mkdtempSync(join(directory, ".goat-flow-link-probe."));
  } catch {
    // An unwritable root fails the same way at the first real write, with that write's own error.
    return false;
  }
  const identity = lstatSync(probe);
  const source = join(probe, "payload");
  const link = join(probe, "link");
  try {
    writeFileSync(source, "", { flag: "wx" });
    linkSync(source, link);
    return false;
  } catch (error) {
    // Only a refused link proves missing hard-link support; a failed probe write is left for the real write to report.
    return (
      lstatSync(source, { throwIfNoEntry: false }) !== undefined &&
      (error as NodeJS.ErrnoException).code === "ENOTSUP"
    );
  } finally {
    if (lstatSync(link, { throwIfNoEntry: false })) unlinkSync(link);
    cleanStaging(probe, source, identity);
  }
}

/** How one installer write publishes its bytes: as a create that loses to any existing file, and with which file mode. */
export interface InstallerFileOptions {
  /** A user seed must lose a race to any existing destination. */
  createOnly?: boolean;
  mode?: number;
}

/**
 * Stage complete bytes before exposing them; remove only this operation's own payload.
 *
 * @throws {Error} when the destination is unsafe, staging cannot be created, the staged payload is not a single-link regular file, or the copy or
 *   atomic rename fails
 */
function publish(
  project: string,
  relative: string,
  fill: (payload: string) => void,
  options: InstallerFileOptions,
): void {
  const destination = installerDestination(project, relative);
  const parent = dirname(relative);
  if (parent !== ".") installerDirectory(project, parent);
  installerDestination(project, relative);
  let staging: string;
  try {
    staging = mkdtempSync(
      join(dirname(destination), `.goat-flow-stage.${basename(destination)}.`),
    );
  } catch (error) {
    throw new Error(
      `could not create adjacent staging directory for '${relative}'; previous destination was preserved`,
      { cause: error },
    );
  }
  const payload = join(staging, "payload");
  const stagingIdentity = lstatSync(staging);
  try {
    try {
      fill(payload);
      const staged = lstatSync(payload);
      if (!staged.isFile() || staged.nlink !== 1)
        throw new Error("staged payload is not a single-link regular file");
      if (options.mode !== undefined) chmodSync(payload, options.mode);
    } catch (error) {
      throw new Error(
        `staging copy failed for '${relative}'; previous destination was preserved`,
        { cause: error },
      );
    }
    installerDestination(project, relative);
    try {
      if (options.createOnly) linkSync(payload, destination);
      else renamePayload(payload, destination);
    } catch (error) {
      throw atomicPublishError(relative, options.createOnly === true, error);
    }
  } finally {
    cleanStaging(staging, payload, stagingIdentity);
  }
}

/**
 * Describe a failed atomic publish; a create-only write on a filesystem without hard links fails for every seed, so it names the cause and the recovery.
 *
 * @param relative - Project-relative destination that kept its previous state.
 * @param createOnly - Whether the failed operation was a create-only link rather than a replacing rename.
 * @param cause - The link or rename error.
 * @returns the error to throw, carrying `cause`
 */
function atomicPublishError(
  relative: string,
  createOnly: boolean,
  cause: unknown,
): Error {
  const advice =
    createOnly && (cause as NodeJS.ErrnoException).code === "ENOTSUP"
      ? ` ${HARD_LINK_UNSUPPORTED_ADVICE}`
      : "";
  return new Error(
    `atomic ${createOnly ? "create" : "replacement"} failed for '${relative}'; previous destination was preserved and no non-atomic fallback was attempted.${advice}`,
    { cause },
  );
}

/** Remove only the directory allocated by this operation, preserving replacements and unexpected files. */
function cleanStaging(staging: string, payload: string, identity: Stats): void {
  const current = lstatSync(staging, { throwIfNoEntry: false });
  if (
    !current?.isDirectory() ||
    current.dev !== identity.dev ||
    current.ino !== identity.ino
  )
    return;
  if (lstatSync(payload, { throwIfNoEntry: false })) unlinkSync(payload);
  rmdirSync(staging);
}

/**
 * Copy a package template without exposing partially copied destination bytes.
 *
 * @param project - Project root that receives the file.
 * @param relative - Project-relative destination path.
 * @param source - Package template to copy.
 * @param options - Whether the copy only creates, and the file mode to use.
 * @returns nothing; the destination holds the complete template once this returns
 */
export function copyInstallerFile(
  project: string,
  relative: string,
  source: string,
  options: InstallerFileOptions = {},
): void {
  publish(
    project,
    relative,
    (payload) => {
      copyFileSync(source, payload, constants.COPYFILE_EXCL);
    },
    options,
  );
}

/**
 * Publish generated or transformed content, retaining an existing destination's mode.
 * It writes a temporary payload beside the destination, then renames it over the destination, or links it into place for a create-only write.
 *
 * @param project - Project root that receives the file.
 * @param relative - Project-relative destination path.
 * @param bytes - Complete content to publish.
 * @param options - Whether the write only creates, and the file mode to use.
 * @returns nothing; the destination holds the complete content once this returns
 * @throws {Error} when the destination is unsafe, staging fails, or the atomic replacement or create-only link fails
 */
export function writeInstallerFile(
  project: string,
  relative: string,
  bytes: string | Uint8Array,
  options: InstallerFileOptions = {},
): void {
  const destination = installerDestination(project, relative);
  const mode =
    options.mode ?? lstatSync(destination, { throwIfNoEntry: false })?.mode;
  publish(
    project,
    relative,
    (payload) => {
      writeFileSync(payload, bytes, { flag: "wx" });
    },
    {
      ...options,
      ...(mode === undefined ? {} : { mode }),
    },
  );
}

/**
 * Leave unchanged transformations byte-for-byte and inode-for-inode intact.
 *
 * @param project - Project root that holds the file.
 * @param relative - Project-relative path of the file to transform.
 * @param transform - Pure function from the current text to the new text.
 * @returns true when the transform changed the text and the file was rewritten, false when the file was left untouched
 */
export function transformInstallerFile(
  project: string,
  relative: string,
  transform: (content: string) => string,
): boolean {
  const destination = installerDestination(project, relative);
  const before = readFileSync(destination, "utf8");
  const after = transform(before);
  if (before === after) return false;
  writeInstallerFile(project, relative, after);
  return true;
}
