/**
 * Choose the source files for one scan and copy exactly those bytes to a private folder.
 *
 * Preview records each selected path, size and content hash. The run checks the bytes again before copying each file.
 * The scanner sees the private copy, which excludes links, version control folders and scanner settings.
 */
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  opendirSync,
  realpathSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import {
  basename,
  dirname,
  extname,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

import { readProjectFileBytes } from "../project-file.js";
import { UNSAFE_SINGLE_LINE_CHARACTER } from "../terminal-safe-text.js";
import { canonicalDigest, SCAN_LIMITS, type ScanLimits } from "./contract.js";
import { isInside } from "./tool-discovery.js";

/** Semgrep selects files in its packaged rule languages. Gitleaks reads all eligible file types. */
export type SelectionProfile = "semgrep" | "gitleaks";

/** File types that Semgrep assigns to the three packaged rule languages. */
const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ".ts": "typescript",
  ".tsx": "typescript",
  ".py": "python",
  ".pyi": "python",
  ".php": "php",
  ".phtml": "php",
  ".tpl": "php",
};

/** Folder exclusions apply to explicit scopes and to entries found during traversal. */
const SKIPPED_FOLDERS: Readonly<Record<string, ExclusionReason>> = {
  ".git": "version-control",
  ".hg": "version-control",
  ".svn": "version-control",
  node_modules: "dependency-folder",
  vendor: "dependency-folder",
  ".venv": "dependency-folder",
  venv: "dependency-folder",
};

/** Folders one scanner must not see; a Semgrep copy writes its own empty ignore file, which a folder with that name would block. */
const SCANNER_FOLDERS: Readonly<Record<SelectionProfile, readonly string[]>> = {
  semgrep: [".semgrepignore"],
  gitleaks: [],
};

/** Exclude project settings and ignore lists that would change what a scanner reports. */
const SCANNER_SETTINGS: Readonly<
  Record<SelectionProfile, ReadonlySet<string>>
> = {
  semgrep: new Set(),
  gitleaks: new Set([".gitleaks.toml", ".gitleaksignore"]),
};

type ExclusionReason =
  | "version-control"
  | "dependency-folder"
  | "scanner-setting"
  | "link"
  | "special-file"
  | "too-large"
  | "unsafe-name"
  | "unsupported-type";

/** One file approved for scanning, bound to the bytes that were read. */
interface SelectedFile {
  path: string;
  bytes: number;
  sha256: string;
}

/** Files selected for the private copy and counts that explain the preview's coverage. */
export interface ScanSelection {
  /** Profile the files were chosen for; it decides which file types count and what the copy adds. */
  profile: SelectionProfile;
  scopes: readonly string[];
  files: readonly SelectedFile[];
  totalBytes: number;
  languages: Readonly<Record<string, number>>;
  /** Entries left out, counted by reason; a skipped folder counts once. */
  excluded: Readonly<Record<string, number>>;
  /** Digest of the sorted file records. The preview digest also covers the requested scopes and exclusion counts. */
  digest: string;
}

/** Working totals while the selected scopes are read. */
interface SelectionProgress {
  targetRoot: string;
  explicitPaths: ReadonlySet<string>;
  profile: SelectionProfile;
  limits: ScanLimits;
  files: Map<string, SelectedFile>;
  totalBytes: number;
  excluded: Map<ExclusionReason, number>;
  skippedFolders: Set<string>;
}

/** Hash file bytes for comparison between the preview and the copy. */
function sha256(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** Express a project file with forward slashes, matching how scanners print paths. */
function projectPath(targetRoot: string, path: string): string {
  return relative(targetRoot, path).split(sep).join("/");
}

/** Count one entry left out of the scan so the preview can report it. */
function exclude(progress: SelectionProgress, reason: ExclusionReason): void {
  progress.excluded.set(reason, (progress.excluded.get(reason) ?? 0) + 1);
}

/** Name the reason one file stays out of the scan, or return null when the scanner should read it. */
function exclusionReason(
  progress: SelectionProgress,
  path: string,
  name: string,
): ExclusionReason | null {
  const { profile } = progress;
  if (SCANNER_SETTINGS[profile].has(basename(path))) return "scanner-setting";
  if (
    profile === "semgrep" &&
    LANGUAGE_BY_EXTENSION[extname(path)] === undefined
  )
    return "unsupported-type";
  // Control and direction characters could forge a line in a terminal or report, so such files are left out and counted.
  if (UNSAFE_SINGLE_LINE_CHARACTER.test(name) || name.includes("\\"))
    return "unsafe-name";
  return lstatSync(path).size > progress.limits.fileBytes ? "too-large" : null;
}

/**
 * Read one supported file into the selection.
 *
 * @throws {Error} when the file cannot be read safely, or the selection exceeds the file or byte limit
 */
function selectFile(progress: SelectionProgress, path: string): void {
  const name = projectPath(progress.targetRoot, path);
  if (progress.files.has(name)) return;
  const reason = exclusionReason(progress, path, name);
  if (reason !== null) {
    exclude(progress, reason);
    return;
  }
  const bytes = readProjectFileBytes(
    progress.targetRoot,
    path,
    progress.limits.fileBytes,
  );
  progress.files.set(name, {
    path: name,
    bytes: bytes.length,
    sha256: sha256(bytes),
  });
  progress.totalBytes += bytes.length;
  if (
    progress.files.size > progress.limits.files ||
    progress.totalBytes > progress.limits.totalBytes
  ) {
    throw new Error(
      `The scope holds more than ${progress.limits.files} files or ${progress.limits.totalBytes} bytes. Choose a narrower --scope.`,
    );
  }
}

/** A folder named constructor or toString is project content unless it appears in the exclusion list itself. */
function excludedFolder(
  name: string,
  profile: SelectionProfile,
): ExclusionReason | undefined {
  if (SCANNER_FOLDERS[profile].includes(name)) return "scanner-setting";
  return Object.hasOwn(SKIPPED_FOLDERS, name)
    ? SKIPPED_FOLDERS[name]
    : undefined;
}

/** Overlapping scopes can reach the same excluded folder through a walk and a directly named file. Count it once. */
function skipFolder(progress: SelectionProgress, path: string): boolean {
  const reason = excludedFolder(basename(path), progress.profile);
  if (!reason) return false;
  if (!progress.skippedFolders.has(path)) {
    progress.skippedFolders.add(path);
    exclude(progress, reason);
  }
  return true;
}

/** Check an explicitly named path from the project root and count only the first folder a directory walk would have skipped. */
function scopeIsExcluded(progress: SelectionProgress, folder: string): boolean {
  let path = progress.targetRoot;
  if (folder === path) return false;
  for (const name of relative(path, folder).split(sep)) {
    path = join(path, name);
    if (skipFolder(progress, path)) return true;
  }
  return false;
}

/** Sort a folder entry into a file to select, a folder to visit or a counted exclusion. */
function visitEntry(
  progress: SelectionProgress,
  folder: string,
  entry: Dirent,
  pending: string[],
): void {
  const path = join(folder, entry.name);
  if (entry.isSymbolicLink()) {
    exclude(progress, "link");
    return;
  }
  if (entry.isDirectory()) {
    if (!skipFolder(progress, path)) pending.push(path);
    return;
  }
  if (entry.isFile()) {
    // Explicit files were already counted, including any left out of the selection.
    if (!progress.explicitPaths.has(path)) selectFile(progress, path);
  } else exclude(progress, "special-file");
}

/**
 * Check one requested scope and return its real path.
 *
 * @throws {Error} when the scope is missing, leaves the project or passes through a link
 */
function resolveScope(targetRoot: string, scope: string): string {
  if (scope === "")
    throw new Error(
      "Each --scope needs a file or folder. Use . for the project root.",
    );
  const path = resolve(targetRoot, scope);
  if (UNSAFE_SINGLE_LINE_CHARACTER.test(scope) || !isInside(targetRoot, path))
    throw new Error("Each --scope must stay inside the selected project.");
  let real: string;
  try {
    real = realpathSync(path);
  } catch {
    throw new Error("A --scope path does not exist in the selected project.");
  }
  // A linked folder could lead anywhere, so the path as written and the real path must be the same.
  if (real !== path)
    throw new Error("A --scope path must not pass through a link.");
  return path;
}

/**
 * Return counts in name order.
 * Invariant: the same exclusions always produce the same preview digest, whatever order the folders were read in.
 */
function orderedCounts(
  counts: ReadonlyMap<string, number>,
): Record<string, number> {
  return Object.fromEntries(
    [...counts].sort(([left], [right]) => (left < right ? -1 : 1)),
  );
}

/** Only Semgrep selects files by language. */
function countLanguages(
  files: readonly SelectedFile[],
  profile: SelectionProfile,
): Record<string, number> {
  if (profile === "gitleaks") return {};
  const languages = new Map<string, number>();
  for (const file of files) {
    const language = LANGUAGE_BY_EXTENSION[extname(file.path)] ?? "other";
    languages.set(language, (languages.get(language) ?? 0) + 1);
  }
  return orderedCounts(languages);
}

/**
 * Walk each folder once across overlapping scopes. Count entries before filtering so even a tree of unsupported files has a limit.
 * @throws {Error} when a folder is unreadable or the scan would exceed its limits
 */
function visitFolders(progress: SelectionProgress, pending: string[]): void {
  const { limits } = progress;
  const visited = new Set<string>();
  let entriesVisited = 0;
  for (let folder = pending.pop(); folder; folder = pending.pop()) {
    // Overlapping scopes must not count the same folder's exclusions twice.
    if (visited.has(folder)) continue;
    visited.add(folder);
    // Reading one entry at a time lets a wide directory hit the limit without loading its full listing.
    const directory = opendirSync(folder);
    try {
      for (
        let entry = directory.readSync();
        entry;
        entry = directory.readSync()
      ) {
        entriesVisited += 1;
        if (entriesVisited > limits.directoryEntries) {
          throw new Error(
            `The scope contains more than ${limits.directoryEntries} directory entries. Choose a narrower --scope.`,
          );
        }
        visitEntry(progress, folder, entry, pending);
      }
    } finally {
      directory.closeSync();
    }
  }
}

/**
 * Read the requested scopes and bind every supported file to its current bytes.
 *
 * A `.gitignore` entry alone never excludes a file. Explicit scopes through links fail. Directory walks count links as skipped.
 * Invariant: overlapping scopes contribute each selected file once. An excluded folder counts once for its entire subtree.
 *
 * @param targetRoot - real path of the selected project
 * @param scopes - project-relative files or folders the person asked to scan
 * @param limits - oversized files are counted and skipped. Exceeding the directory entry, selected file or total byte limit stops selection.
 * @param profile - what the files are for; every profile leaves out its scanner's own settings
 * @returns sorted files, coverage counts and one digest over the sorted list of paths, byte counts and content hashes
 * @throws {Error} when a scope is unsafe, a path cannot be read safely or the traversal or selection exceeds its limits
 */
export function selectScanFiles(
  targetRoot: string,
  scopes: readonly string[],
  limits: ScanLimits = SCAN_LIMITS,
  profile: SelectionProfile = "semgrep",
): ScanSelection {
  // A request for both `src` and `./src` must produce the same preview as a single request for `src`.
  const explicitPaths = new Set(
    scopes.map((scope) => resolveScope(targetRoot, scope)),
  );
  const progress: SelectionProgress = {
    targetRoot,
    explicitPaths,
    profile,
    limits,
    files: new Map(),
    totalBytes: 0,
    excluded: new Map(),
    skippedFolders: new Set(),
  };
  const pending: string[] = [];
  for (const path of explicitPaths) {
    const isFolder = lstatSync(path).isDirectory();
    if (scopeIsExcluded(progress, isFolder ? path : dirname(path))) continue;
    if (isFolder) pending.push(path);
    else selectFile(progress, path);
  }
  visitFolders(progress, pending);
  const files = [...progress.files.values()].sort((left, right) =>
    left.path < right.path ? -1 : 1,
  );
  return {
    profile,
    scopes: [...explicitPaths]
      .map((path) => projectPath(targetRoot, path) || ".")
      .sort(),
    files,
    totalBytes: progress.totalBytes,
    languages: countLanguages(files, profile),
    excluded: orderedCounts(progress.excluded),
    digest: canonicalDigest(files),
  };
}

/**
 * Copy the approved bytes into a new private folder; a Semgrep copy also gets one empty ignore file.
 *
 * The empty file replaces Semgrep's built-in ignore list, which would otherwise skip test folders without saying so.
 * Side effects: writes the destination folder and one private file for each selected file to the filesystem.
 *
 * @param targetRoot - real path of the selected project
 * @param selection - files and digests from the preview that was rebuilt for this run
 * @param destination - path that does not exist yet, outside the project
 * @returns nothing; the destination holds every selected file once this returns
 * @throws {Error} when a file changed after it was selected, or the copy cannot be written
 */
export function copyScanSelection(
  targetRoot: string,
  selection: ScanSelection,
  destination: string,
): void {
  mkdirSync(destination, { mode: 0o700 });
  if (selection.profile === "semgrep")
    writeFileSync(join(destination, ".semgrepignore"), "", { flag: "wx" });
  for (const file of selection.files) {
    const bytes = readProjectFileBytes(
      targetRoot,
      join(targetRoot, file.path),
      SCAN_LIMITS.fileBytes,
    );
    if (sha256(bytes) !== file.sha256)
      throw new Error("A selected file changed before it could be copied.");
    const copy = join(destination, file.path);
    mkdirSync(dirname(copy), { recursive: true, mode: 0o700 });
    writeFileSync(copy, bytes, { flag: "wx", mode: 0o600 });
  }
}
