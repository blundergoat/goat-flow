/**
 * Stops a `worktree` or `unstaged` review snapshot when Git would show the reviewer different bytes from the file on disk.
 * `goat-flow review snapshot` runs it before reading live files, for example when goat-review is asked to check uncommitted edits.
 *
 * The capture is refused when:
 * - a selected file has a `filter` or `working-tree-encoding` attribute;
 * - a `text` or `eol` rule would change a live file, such as a CRLF save under `* text=auto eol=lf`;
 * - the effective `core.autocrlf` is anything other than `false`.
 *
 * LF-only files still capture, and so does a file exactly as Git checked it out, such as an untouched `.ps1` under `text eol=crlf`.
 *
 * The message names the first converting file and attribute, or the `core.autocrlf` value, so the reviewer can pick `staged` or explicit paths.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { liveState, nulRecords, readGit } from "./review-validate-anchors.js";
import {
  rawHash,
  requireAuthority,
  ReviewAuthorityError,
  type FileState,
  type GitContext,
} from "./review-validate-common.js";

// Git attributes that can make a checked-out file differ from its stored copy, so each one is checked before a live review.
const CONVERTING_ATTRS = ["filter", "working-tree-encoding", "text", "eol"];
// `text` and `eol` only rewrite CRLF line endings, so they refuse a review only when a live file actually has endings Git would change.
const LINE_ENDING_ATTRS = new Set(["text", "eol"]);

/**
 * Spots a name that Git's line-based path reader would change, so its hash could describe a different file.
 * Git reads one name per line, unquotes a name that starts with `"` and drops a trailing CR.
 * For example, a CRLF file named `"a"` beside an LF file named `a` would be hashed as `a`.
 */
function isUnhashable(path: string): boolean {
  return path.includes("\n") || path.startsWith('"') || path.endsWith("\r");
}

/**
 * Finds the live files Git would rewrite under their `text` or `eol` rules, by asking Git rather than copying its rules.
 * For example, an LF-only file under `* text=auto eol=lf` passes, while the same file saved with CRLF endings is returned.
 *
 * @param context - repository the reviewer selected; its attributes and config decide the conversion
 * @param paths - tracked files whose only active converting attributes are `text` or `eol`
 * @returns files whose live bytes differ from what Git would store, plus any name Git cannot hash; empty when nothing would be rewritten
 * @throws ReviewAuthorityError when Git cannot hash the selected files
 */
function pathsChangedByLineEndings(
  context: GitContext,
  paths: string[],
): Set<string> {
  // A deleted file has no live bytes, and Git never converts a symlink, so only regular files on disk are compared.
  const regularFiles = paths.filter((path) =>
    lstatSync(join(context.root, path), { throwIfNoEntry: false })?.isFile(),
  );
  const unhashable = regularFiles.filter(isUnhashable);
  const hashable = regularFiles.filter((path) => !isUnhashable(path));
  // With nothing Git can hash, only the unhashable names can refuse; an empty list would also leave Git nothing to print.
  if (hashable.length === 0) return new Set(unhashable);
  const pathLines = `${hashable.join("\n")}\n`;
  // The first run applies each file's attributes and the second hashes the raw bytes; neither run stores an object.
  const convertedHashes = readGit(
    context.root,
    ["hash-object", "--stdin-paths"],
    pathLines,
  )
    .toString()
    .split("\n");
  const rawHashes = readGit(
    context.root,
    ["hash-object", "--no-filters", "--stdin-paths"],
    pathLines,
  )
    .toString()
    .split("\n");
  return new Set([
    ...unhashable,
    ...hashable.filter(
      (_, index) => convertedHashes[index] !== rawHashes[index],
    ),
  ]);
}

/**
 * Keeps the attributes Git reports as active, meaning set or given a value, in Git's output order.
 *
 * @param attributes - `git check-attr -z` output split into repeating path, attribute and value fields
 * @returns `[path, attribute, value]` records; empty when every attribute is unset or unspecified, so no file is converted
 */
function activeAttributeRecords(
  attributes: string[],
): [string, string, string][] {
  const records: [string, string, string][] = [];
  // Git prints three fields per attribute; a short trailing group cannot name an active attribute, so the loop stops before it.
  for (let index = 0; index + 2 < attributes.length; index += 3) {
    // The defaults only satisfy the type checker, because the loop condition already guarantees all three fields.
    const [path = "", attribute = "", value = "unspecified"] = attributes.slice(
      index,
      index + 3,
    );
    // An unset or unspecified attribute leaves the file's bytes alone, so it can never refuse the review.
    if (value === "unspecified" || value === "unset") continue;
    records.push([path, attribute, value]);
  }
  return records;
}

/**
 * Accepts a file Git rewrites only when the live file is exactly what Git writes when it checks out the compared version.
 * For example, an untouched CRLF `run.ps1` matches, while an edited, mixed-ending or newly executable copy does not.
 *
 * Callers must refuse `filter` attributes first, because this asks Git to apply the file's checkout conversion.
 *
 * @param context - repository the reviewer selected; its attributes decide the conversion
 * @param path - tracked file whose line endings Git would change
 * @param prior - the same file in the index or base commit; undefined when that side never held it
 * @returns the state a checkout would leave on disk, or null when the live file is not proven to match it
 * @throws ReviewAuthorityError when the live file cannot be read safely or changes while it is read
 */
function untouchedCheckout(
  context: GitContext,
  path: string,
  prior: FileState | undefined,
): FileState | null {
  // A script staged for the first time has no earlier version to compare with, so it counts as an edit.
  if (prior?.kind !== "file" || prior.blob === undefined) return null;
  // Names Git cannot hash keep refusing, so this allowance never depends on which file Git actually read.
  if (isUnhashable(path)) return null;
  let checkoutBytes: Buffer;
  try {
    checkoutBytes = readGit(context.root, [
      "cat-file",
      "--filters",
      `--path=${path}`,
      prior.blob,
    ]);
  } catch (error) {
    // Output past the read limit proves nothing about the file, so the reviewer gets the usual advice to pick another selection.
    if (error instanceof ReviewAuthorityError) return null;
    throw error;
  }
  const checkout: FileState = {
    kind: "file",
    from: "live",
    mode: prior.mode,
    sha256: rawHash(checkoutBytes),
  };
  const live = liveState(context.root, path);
  return live.kind === "file" &&
    live.mode === checkout.mode &&
    live.sha256 === checkout.sha256
    ? checkout
    : null;
}

/**
 * Refuses the review for the first file Git would really show differently, checking filters and encodings before any file is hashed.
 *
 * @param context - repository the reviewer selected, used to hash and convert files under line-ending rules
 * @param records - active attribute records in Git's output order
 * @param before - the side the review compares with, by path
 * @returns checkout states of the files proven untouched, by path; empty when Git would rewrite no live file
 * @throws ReviewAuthorityError naming the first file and attribute that convert, such as `README.md` with `text=auto` for a CRLF save;
 *   also when Git or a live file cannot be read
 */
function requireUntouchedConversions(
  context: GitContext,
  records: [string, string, string][],
  before: Map<string, FileState>,
): Map<string, FileState> {
  // A filter or encoding can rewrite any file, so the first one refuses before Git is asked to convert anything.
  const filterOrEncoding = records.find(
    ([, attribute]) => !LINE_ENDING_ATTRS.has(attribute),
  );
  if (filterOrEncoding !== undefined) throw conversionRefusal(filterOrEncoding);
  const rewritten = pathsChangedByLineEndings(context, [
    ...new Set(records.map(([path]) => path)),
  ]);
  const untouched = new Map<string, FileState>();
  // Every rewritten file must prove itself, so an untouched script cannot hide a real edit later in the list.
  for (const record of records) {
    const [path] = record;
    // A file can carry both `text` and `eol`; its first record already settled it.
    if (!rewritten.has(path) || untouched.has(path)) continue;
    const checkout = untouchedCheckout(context, path, before.get(path));
    if (checkout === null) throw conversionRefusal(record);
    untouched.set(path, checkout);
  }
  return untouched;
}

/** Names the converting file and attribute, for example `README.md has text=auto`, and points at the selections that still work. */
function conversionRefusal([path, attribute, value]: [
  string,
  string,
  string,
]): ReviewAuthorityError {
  return new ReviewAuthorityError(
    "authority-unsupported",
    `live comparison requires unsupported content conversion: ${path} has ${attribute}=${value}; select staged or explicit raw paths`,
  );
}

/**
 * Refuses a `worktree` or `unstaged` review when Git would show different bytes from the files on disk.
 * `staged`, commit and range reviews read Git's stored copies, so they never call this check.
 *
 * @param context - repository the reviewer selected; its attributes and config decide the conversion
 * @param paths - every tracked file in the review; empty means there are no bytes to convert
 * @param before - the index or base commit the review compares with, by path
 * @returns the on-disk state of each file that differs from its stored copy only because Git checked it out, by path;
 *   compare these files with that state, and every other file with its raw stored bytes
 * @throws ReviewAuthorityError when a filter or encoding is set, a line-ending rule would change an edited file, or `core.autocrlf` converts;
 *   the message names the file and attribute, or the `core.autocrlf` value, so the reviewer can choose `staged` or explicit paths.
 *   Also thrown when Git or a live file cannot be read
 */
export function requireRawComparison(
  context: GitContext,
  paths: string[],
  before: Map<string, FileState>,
): Map<string, FileState> {
  // A repository with nothing tracked yet, such as one reviewed before its first `git add`, has no bytes Git could convert.
  if (paths.length === 0) return new Map();
  // This setting refuses every live review, so check it before starting a Git process for each converted file.
  // Read the value Git actually uses, so a local `false` wins over a global `true` the reviewer has already overridden.
  const autocrlf = readGit(context.root, [
    "config",
    "--default",
    "false",
    "--get",
    "core.autocrlf",
  ])
    .toString()
    .trim();
  // Parse only the effective value: Git's typed --get also parses shadowed entries, so a global input can reject a local false.
  // An empty stdin config lets Git own boolean spellings without re-reading those overridden values.
  requireAuthority(
    autocrlf !== "input" &&
      readGit(
        context.root,
        [
          "config",
          "--file",
          "-",
          "--type=bool",
          "--default",
          autocrlf,
          "--get",
          "core.autocrlf",
        ],
        "",
      )
        .toString()
        .trim() === "false",
    `live comparison requires unsupported content conversion: core.autocrlf=${autocrlf}; select staged or explicit raw paths`,
    "authority-unsupported",
  );
  return requireUntouchedConversions(
    context,
    activeAttributeRecords(
      nulRecords(
        readGit(
          context.root,
          ["check-attr", "-z", "--stdin", ...CONVERTING_ATTRS],
          `${paths.join("\0")}\0`,
        ),
      ),
    ),
    before,
  );
}
