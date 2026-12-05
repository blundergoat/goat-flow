/**
 * Stops a `worktree` or `unstaged` review snapshot when Git would show the reviewer different bytes from the file on disk.
 * `goat-flow review snapshot` runs it before reading live files, for example when goat-review is asked to check uncommitted edits.
 *
 * The capture is refused when:
 * - a selected file has a `filter` or `working-tree-encoding` attribute;
 * - a `text` or `eol` rule would change a live file, such as a CRLF save under `* text=auto eol=lf` (LF-only files still capture);
 * - the effective `core.autocrlf` is anything other than `false`.
 *
 * The message names the first converting file and attribute, or the `core.autocrlf` value, so the reviewer can pick `staged` or explicit paths.
 */
import { lstatSync } from "node:fs";
import { join } from "node:path";
import { nulRecords, readGit } from "./review-validate-anchors.js";
import {
  requireAuthority,
  ReviewAuthorityError,
  type GitContext,
} from "./review-validate-common.js";

// Git attributes that can make a checked-out file differ from its stored copy, so each one is checked before a live review.
const CONVERTING_ATTRS = ["filter", "working-tree-encoding", "text", "eol"];
// `text` and `eol` only rewrite CRLF line endings, so they refuse a review only when a live file actually has endings Git would change.
const LINE_ENDING_ATTRS = new Set(["text", "eol"]);

/**
 * Finds the live files Git would rewrite under their `text` or `eol` rules, by asking Git rather than copying its rules.
 * For example, an LF-only file under `* text=auto eol=lf` passes, while the same file saved with CRLF endings is returned.
 *
 * @param context - repository the reviewer selected; its attributes and config decide the conversion
 * @param paths - tracked files whose only active converting attributes are `text` or `eol`
 * @returns files that would refuse the review; empty when every live file already matches what Git stores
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
  // Git reads one name per line, unquotes a name that starts with `"` and drops a trailing CR, so it would hash a different file.
  // Such a file cannot be checked and refuses the review, for example a CRLF file named `"a"` beside an LF file named `a`.
  const isUnhashable = (path: string) =>
    path.includes("\n") || path.startsWith('"') || path.endsWith("\r");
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
 * Picks the attribute the refusal message names, checking filters and encodings before any file is hashed.
 *
 * @param context - repository the reviewer selected, used to hash files under line-ending rules
 * @param records - active attribute records in Git's output order
 * @returns the record to name, such as `README.md` with `text=auto` for a CRLF save; undefined when no live file would change
 */
function firstConvertingRecord(
  context: GitContext,
  records: [string, string, string][],
): [string, string, string] | undefined {
  const filterOrEncoding = records.find(
    ([, attribute]) => !LINE_ENDING_ATTRS.has(attribute),
  );
  // A filter or encoding can rewrite any file, so the first one refuses the review without hashing anything.
  if (filterOrEncoding !== undefined) return filterOrEncoding;
  // Otherwise only a line-ending rule that would change a live file refuses; an LF-only file under `* text=auto eol=lf` passes.
  const changedFiles = pathsChangedByLineEndings(context, [
    ...new Set(records.map(([path]) => path)),
  ]);
  return records.find(([path]) => changedFiles.has(path));
}

/**
 * Refuses a `worktree` or `unstaged` review when Git would show different bytes from the files on disk.
 * `staged`, commit and range reviews read Git's stored copies, so they never call this check.
 *
 * @param context - repository the reviewer selected; its attributes and config decide the conversion
 * @param paths - every tracked file in the review; empty means there are no bytes to convert
 * @returns nothing; a normal return means the review can compare the raw bytes on disk
 * @throws ReviewAuthorityError when a filter or encoding is set, a line-ending rule would change a live file, or `core.autocrlf` converts;
 *   the message names the file and attribute, or the `core.autocrlf` value, so the reviewer can choose `staged` or explicit paths
 */
export function requireRawComparison(
  context: GitContext,
  paths: string[],
): void {
  // A repository with nothing tracked yet, such as one reviewed before its first `git add`, has no bytes Git could convert.
  if (paths.length === 0) return;
  const convertingRecord = firstConvertingRecord(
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
  );
  // For example, a CRLF save of `README.md` under `* text=auto` is reported as `README.md has text=auto`.
  if (convertingRecord !== undefined)
    throw new ReviewAuthorityError(
      "authority-unsupported",
      `live comparison requires unsupported content conversion: ${convertingRecord[0]} has ${convertingRecord[1]}=${convertingRecord[2]}; select staged or explicit raw paths`,
    );
  // Read the setting Git actually uses, so a local `false` wins over a global `true` the reviewer has already overridden.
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
}
