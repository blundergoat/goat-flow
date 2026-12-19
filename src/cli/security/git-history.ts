/**
 * Choose the Git history for one Gitleaks history scan and copy exactly those objects and refs into a clean repository.
 *
 * The project's own `.git` folder can name programs for Git to start: hooks, filters, `fsmonitor`, pagers and more.
 * The scan never sees it. It sees a new bare repository holding only object files, refs, and a configuration and attributes goat-flow wrote.
 * Selection reads files only, so a preview starts no Git process.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { readProjectFileBytes, readProjectTextFile } from "../project-file.js";
import { canonicalDigest } from "./contract.js";
import { isInside } from "./tool-discovery.js";

/** Ceilings for one history copy. A change here changes the preview digest, so an older approval stops working. */
export const HISTORY_LIMITS = {
  objectBytes: 256 * 1024 * 1024,
  objectFiles: 50_000,
  refs: 10_000,
} as const;

const SMALL_FILE_BYTES = 64 * 1024;
const REF_LIST_BYTES = 16 * 1024 * 1024;
const OBJECT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u;
// Allow nested names such as `refs/heads/release/v1.22`. The separate component checks reject dot prefixes and lock suffixes.
const REF_NAME = /^refs\/(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+$/u;
const SYMBOLIC_PREFIX = "ref: ";
const LOOSE_FOLDER = /^[a-f0-9]{2}$/u;
const LOOSE_FILE = /^(?:[a-f0-9]{38}|[a-f0-9]{62})$/u;
const PACK_FILE = /^pack-(?:[a-f0-9]{40}|[a-f0-9]{64})\.(?:pack|idx|rev)$/u;
const BORROWED_OBJECTS = [
  "commondir",
  "objects/info/alternates",
  "objects/info/http-alternates",
];

/** One ref and what it points at: an object id, or `ref: <name>` for a symbolic ref. */
interface HistoryRef {
  name: string;
  id: string;
}

/** One object file bound to the bytes that were read. */
interface HistoryObject {
  path: string;
  bytes: number;
  sha256: string;
}

/** The preview trims HEAD and loose ref values but keeps the original text of the optional Git lists. */
interface RefState {
  head: string;
  refs: readonly HistoryRef[];
  packedRefs: string | null;
  /** Git's shallow boundary, or null when no shallow file was detected. */
  shallowCommits: string | null;
}

/**
 * The history preview records the ref state and hashes of the object files that the approved scan will copy.
 * Sorting loose refs and object paths keeps directory listing order out of the digest.
 * Repacking the same commits can still change the digest because the files themselves change.
 */
export interface HistorySelection extends RefState {
  /** Count names once even when a loose ref overrides an older packed value. */
  refCount: number;
  objects: readonly HistoryObject[];
  objectBytes: number;
  /** True when the repository is a shallow clone, so commits older than its boundary are missing. */
  shallow: boolean;
  digest: string;
}

/** Hash object bytes for comparison between the preview and the copy. */
function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Check for a directory entry without following a link. This probe reads metadata only. */
function canInspectEntry(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    // Both a missing entry and denied access return false. Callers cannot distinguish those cases from this probe alone.
    return false;
  }
}

/** Express a path inside `.git` with forward slashes, as Git names refs and object files. */
function gitPath(git: string, path: string): string {
  // A backslash on POSIX belongs to the filename and must reach validation unchanged.
  return relative(git, path).split(sep).join("/");
}

/** Keep Git's dot and lock exclusions consistent across loose, packed and symbolic refs. */
function isSupportedRef(name: string): boolean {
  return (
    REF_NAME.test(name) &&
    !name.includes("..") &&
    !name.endsWith(".") &&
    !name
      .split("/")
      .some((part) => part.startsWith(".") || part.endsWith(".lock"))
  );
}

/** Apply the same name check to the target of HEAD and other symbolic refs. */
function isSymbolicRef(text: string): boolean {
  return (
    text.startsWith(SYMBOLIC_PREFIX) &&
    isSupportedRef(text.slice(SYMBOLIC_PREFIX.length))
  );
}

/**
 * Require the project's own `.git` folder, which holds the history in place.
 *
 * @throws {Error} when `.git` is missing, a link, or a file that points at a worktree or submodule folder elsewhere
 */
function gitFolder(targetRoot: string): string {
  const path = join(targetRoot, ".git");
  let isFolder: boolean;
  try {
    isFolder = lstatSync(path).isDirectory();
  } catch {
    throw new Error(
      "History scans need the project's own .git folder, and this project has none.",
    );
  }
  if (!isFolder)
    throw new Error(
      "The project's .git is not a folder, so its history lives elsewhere. History scans need the project's own .git folder.",
    );
  return path;
}

/**
 * Refuse repositories whose objects, settings or format a plain copy cannot reproduce.
 *
 * @throws {Error} for a missing, linked or shared object store, a linked worktree, or unreadable or unsupported Git settings
 */
function assertPlainRepository(targetRoot: string, git: string): void {
  if (!lstatSync(join(git, "objects")).isDirectory())
    throw new Error("The Git object store must be a directory without links.");
  if (BORROWED_OBJECTS.some((path) => canInspectEntry(join(git, path))))
    throw new Error(
      "The repository keeps objects in another repository, which a history scan cannot bind.",
    );
  const config = readProjectTextFile(
    targetRoot,
    ".git/config",
    SMALL_FILE_BYTES,
  );
  // Format extensions change how objects and refs are stored, and partial clones are one of them; a plain copy could not read either.
  if (
    /^\s*\[\s*extensions\b/imu.test(config) ||
    /^\s*repositoryformatversion\s*=\s*[1-9]/imu.test(config)
  )
    throw new Error(
      "The repository uses Git format extensions, which a history scan does not support.",
    );
}

/**
 * A lock can already contain a valid object ID while Git is still updating the branch. Ask for a fresh preview after Git finishes.
 *
 * @throws {Error} when the entry is a lock, link or unsupported ref name
 */
function assertLooseRef(name: string, isFile: boolean): void {
  if (isFile && name.endsWith(".lock"))
    throw new Error(
      "Found a Git ref lock (.lock). Retry the history preview after Git finishes.",
    );
  if (!isFile || !isSupportedRef(name))
    throw new Error(
      "The repository has a ref that is a link or has an unusual name.",
    );
}

/**
 * Read every loose ref under `.git/refs`, refusing links and unexpected names or contents.
 * Invariant: the list is sorted by name, so equal refs always give the same digest.
 *
 * @throws {Error} when a ref is a link, has an unusual name or content, or there are too many refs
 */
function readRefs(targetRoot: string, git: string): HistoryRef[] {
  const refs: HistoryRef[] = [];
  const pending = [join(git, "refs")];
  for (let folder = pending.pop(); folder; folder = pending.pop()) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      const path = join(folder, entry.name);
      if (entry.isDirectory()) {
        pending.push(path);
        continue;
      }
      const name = gitPath(git, path);
      assertLooseRef(name, entry.isFile());
      const id = readProjectTextFile(targetRoot, path, SMALL_FILE_BYTES).trim();
      if (!OBJECT_ID.test(id) && !isSymbolicRef(id))
        throw new Error("The repository has a ref with unexpected content.");
      refs.push({ name, id });
      if (refs.length > HISTORY_LIMITS.refs)
        throw new Error(
          `The repository has more than ${HISTORY_LIMITS.refs} refs.`,
        );
    }
  }
  return refs.sort((left, right) => (left.name < right.name ? -1 : 1));
}

/**
 * Accept a packed ref, its peeled tag record or a header. Git permits more names than the history copier supports.
 *
 * @throws {Error} when the record names a ref the history copier cannot safely reproduce
 */
function isPackedRefLine(line: string): boolean {
  if (line === "" || line.startsWith("# pack-refs with:")) return true;
  if (line.startsWith("^")) return OBJECT_ID.test(line.slice(1));
  const [id = "", name = "", ...extra] = line.split(" ");
  if (!OBJECT_ID.test(id) || extra.length !== 0) return false;
  if (!isSupportedRef(name))
    throw new Error(
      "Unsupported packed ref name. History scans accept only ASCII letters, digits, dots, hyphens, underscores and slashes.",
    );
  return true;
}

/**
 * Read an optional Git list for the history copy. A present but empty list still creates an empty file in the copy.
 *
 * @returns the original text, or null if the initial metadata check found no accessible entry
 * @throws {Error} if the file fails the bounded read or any line fails validation
 */
function readListFile(
  targetRoot: string,
  git: string,
  name: string,
  isValidLine: (line: string) => boolean,
): string | null {
  if (!canInspectEntry(join(git, name))) return null;
  const text = readProjectTextFile(targetRoot, `.git/${name}`, REF_LIST_BYTES);
  if (!text.split("\n").every(isValidLine))
    throw new Error(`The repository's ${name} file has an unexpected line.`);
  return text;
}

/**
 * Look up the branch named by HEAD when it has no loose ref.
 * A file preview needs only this branch. History selection validates every ref it copies.
 *
 * @param targetRoot - real path of the selected project
 * @param branch - full branch ref from HEAD
 * @returns the commit ID or `unresolved` if the list cannot be located, the branch is absent or its matching record has an invalid ID
 * @throws {Error} if the project lacks its own .git directory or the packed list fails the bounded read
 */
export function packedBranchRevision(
  targetRoot: string,
  branch: string,
): string {
  if (!canInspectEntry(join(gitFolder(targetRoot), "packed-refs")))
    return "unresolved";
  const packed = readProjectTextFile(
    targetRoot,
    ".git/packed-refs",
    REF_LIST_BYTES,
  );
  // Match the complete ref field so a branch such as topic-old cannot supply the revision for topic.
  const suffix = ` ${branch}`;
  for (const line of packed.split("\n")) {
    if (!line.endsWith(suffix)) continue;
    const id = line.slice(0, -suffix.length);
    return OBJECT_ID.test(id) ? id : "unresolved";
  }
  return "unresolved";
}

/**
 * Read HEAD and loose refs to identify the starting points for the scan.
 * Include packed refs and the shallow boundary when present. Either file can be absent in a valid repository.
 *
 * @throws {Error} if HEAD or the refs directory is unavailable, or a selected file fails reading or validation
 */
function readRefState(targetRoot: string, git: string): RefState {
  const head = readProjectTextFile(
    targetRoot,
    ".git/HEAD",
    SMALL_FILE_BYTES,
  ).trim();
  if (!isSymbolicRef(head) && !OBJECT_ID.test(head))
    throw new Error("The repository's HEAD is not a branch or a commit.");
  return {
    head,
    refs: readRefs(targetRoot, git),
    packedRefs: readListFile(targetRoot, git, "packed-refs", isPackedRefLine),
    shallowCommits: readListFile(
      targetRoot,
      git,
      "shallow",
      (line) => line === "" || OBJECT_ID.test(line),
    ),
  };
}

/** Working totals while object files are read. */
interface ObjectProgress {
  targetRoot: string;
  git: string;
  objects: HistoryObject[];
  bytes: number;
}

/**
 * Read one object file into the selection.
 *
 * @throws {Error} when the file cannot be read safely, or the objects exceed their file or byte limit
 */
function selectObject(progress: ObjectProgress, path: string): void {
  const bytes = readProjectFileBytes(
    progress.targetRoot,
    path,
    HISTORY_LIMITS.objectBytes,
  );
  progress.objects.push({
    path: gitPath(progress.git, path),
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
  progress.bytes += bytes.length;
  if (
    progress.objects.length > HISTORY_LIMITS.objectFiles ||
    progress.bytes > HISTORY_LIMITS.objectBytes
  )
    throw new Error(
      `The repository holds more than ${HISTORY_LIMITS.objectFiles} object files or ${HISTORY_LIMITS.objectBytes} bytes of objects.`,
    );
}

/**
 * Git can read history without caches, graphs and temporary files, so copy only loose objects and pack files.
 * Skipping a link in place of an expected object could leave the scanner with incomplete history.
 * Invariant: the list is sorted by path, so equal objects always give the same digest.
 *
 * @throws {Error} when an object file cannot be read safely or a limit is exceeded
 */
function readObjects(targetRoot: string, git: string): ObjectProgress {
  const progress: ObjectProgress = { targetRoot, git, objects: [], bytes: 0 };
  const objects = join(git, "objects");
  for (const folder of readdirSync(objects, { withFileTypes: true })) {
    const isPackFolder = folder.name === "pack";
    if (!isPackFolder && !LOOSE_FOLDER.test(folder.name)) continue;
    if (!folder.isDirectory())
      throw new Error("Git object folders must be directories without links.");
    const accept = isPackFolder ? PACK_FILE : LOOSE_FILE;
    const path = join(objects, folder.name);
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      if (!accept.test(entry.name)) continue;
      if (!entry.isFile())
        throw new Error("Git objects must be regular files without links.");
      selectObject(progress, join(path, entry.name));
    }
  }
  progress.objects.sort((left, right) => (left.path < right.path ? -1 : 1));
  return progress;
}

/** Hash the ref state alone, which a run compares again before it copies anything. */
function refDigest(state: RefState): string {
  const { head, refs, packedRefs, shallowCommits } = state;
  return canonicalDigest({ head, refs, packedRefs, shallowCommits });
}

/**
 * Bind the preview to the selected ref values, optional list contents and object file hashes.
 * Read the files directly because starting Git could run programs named in the project's configuration.
 *
 * @param targetRoot - real path of the selected project
 * @returns refs, object files and one digest over all of them
 * @throws {Error} when the repository is missing, borrowed, extended, unusual or larger than the history limits
 */
export function selectHistory(targetRoot: string): HistorySelection {
  const git = gitFolder(targetRoot);
  assertPlainRepository(targetRoot, git);
  const state = readRefState(targetRoot, git);
  const names = new Set(state.refs.map((ref) => ref.name));
  for (const line of (state.packedRefs ?? "").split("\n")) {
    // Only records starting with an object ID name a ref. A peeled tag line belongs to the record above it.
    if (!/^[a-f0-9]/u.test(line)) continue;
    names.add(line.slice(line.indexOf(" ") + 1));
    if (names.size > HISTORY_LIMITS.refs)
      throw new Error(
        `The repository has more than ${HISTORY_LIMITS.refs} refs.`,
      );
  }
  const { objects, bytes } = readObjects(targetRoot, git);
  return {
    ...state,
    refCount: names.size,
    objects,
    objectBytes: bytes,
    shallow: state.shallowCommits !== null,
    digest: canonicalDigest({ refs: refDigest(state), objects }),
  };
}

/** The plain configuration of every copy; nothing in it names a program, a path or a remote. */
const COPY_CONFIG = "[core]\n\trepositoryformatversion = 0\n\tbare = true\n";
// Git reads a bare repository's attributes from its HEAD commit, where `-diff` or `binary` would hide changes from the scan.
// `info/attributes` outranks every committed file, and `diff` makes Git show each change as text, binary files included.
const COPY_ATTRIBUTES = "* diff\n";

/**
 * Write one file into the copy, creating its folders privately.
 * Side effects: writes one new private file; an existing file is never replaced.
 * @throws {Error} if the path leaves the copy or the file cannot be created
 */
function writeCopy(
  destination: string,
  path: string,
  bytes: Buffer | string,
): void {
  const copy = resolve(destination, path);
  if (!isInside(destination, copy))
    throw new Error("A history file must stay inside the copy.");
  mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
  writeFileSync(copy, bytes, { flag: "wx", mode: 0o600 });
}

/**
 * This step writes approved refs and objects to a private bare repository, preserving any shallow boundary.
 * The copy uses its own configuration and diff attributes. The project's hooks, index and logs stay behind.
 * Check the refs before creating the destination and verify each object's hash before writing its bytes.
 *
 * @param targetRoot - real path of the selected project
 * @param selection - history from the preview that was rebuilt for this run
 * @param destination - path that does not exist yet, outside the project
 * @returns nothing on success. The scanner can read the bare repository at the destination.
 * @throws {Error} if a ref or object check fails, a source file cannot be read or a destination file cannot be written
 */
export function copyHistory(
  targetRoot: string,
  selection: HistorySelection,
  destination: string,
): void {
  const git = gitFolder(targetRoot);
  if (refDigest(readRefState(targetRoot, git)) !== refDigest(selection))
    throw new Error("The repository's refs changed after it was previewed.");
  mkdirSync(destination, { mode: 0o700 });
  writeCopy(destination, "config", COPY_CONFIG);
  writeCopy(destination, "info/attributes", COPY_ATTRIBUTES);
  writeCopy(destination, "HEAD", `${selection.head}\n`);
  mkdirSync(join(destination, "refs", "heads"), {
    recursive: true,
    mode: 0o700,
  });
  for (const ref of selection.refs)
    writeCopy(destination, ref.name, `${ref.id}\n`);
  if (selection.packedRefs !== null)
    writeCopy(destination, "packed-refs", selection.packedRefs);
  if (selection.shallowCommits !== null)
    writeCopy(destination, "shallow", selection.shallowCommits);
  mkdirSync(join(destination, "objects"), { mode: 0o700 });
  for (const object of selection.objects) {
    const bytes = readProjectFileBytes(
      targetRoot,
      join(git, object.path),
      HISTORY_LIMITS.objectBytes,
    );
    if (sha256(bytes) !== object.sha256)
      throw new Error("A history object changed after it was previewed.");
    writeCopy(destination, object.path, bytes);
  }
}
