/** Attribute only changed source lines, keeping a failed Git query distinct from no repository. */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { git, object, type EditRequest } from "./scope.mjs";

export interface EditRanges {
  text: string;
  status: "ready" | "whole-file" | "none" | "clean" | "missing" | "failed";
  /** Only proven no-change cases can complete without starting the analyzer. */
  noneReason?: "deleted-file" | "rename-only" | "deleted-lines";
  /** Ranges came from Claude's own edit event, so the analyzer may receive them through its changed-ranges flag. */
  fromClaudeEvent?: boolean;
}

/**
 * Reads a file and returns a range covering all of its lines, for a new file or one outside any Git repository.
 *
 * @param path - absolute path of the file to read
 * @returns `1-<line count>`, or an empty string when the file is empty or cannot be read
 */
export function wholeFile(path: string): string {
  try {
    const text = readFileSync(path, "utf8");
    const count =
      text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
    return count > 0 ? `1-${count}` : "";
  } catch {
    return "";
  }
}

function hunkRanges(diff: string): string {
  return [
    ...diff.matchAll(/^@@ -[0-9]+(?:,[0-9]+)? \+([0-9]+)(?:,([0-9]+))? @@/gmu),
  ]
    .flatMap((match) => {
      const start = Number(match[1]);
      const count = match[2] === undefined ? 1 : Number(match[2]);
      return count > 0 ? [`${start}-${start + count - 1}`] : [];
    })
    .join(",");
}

/** Git's zero-length new side is the evidence that a hunk only removed lines. */
function hasDeletedLines(diff: string): boolean {
  return /^@@ -[0-9]+(?:,[1-9][0-9]*)? \+[0-9]+,0 @@/mu.test(diff);
}

function payloadRanges(request: EditRequest): string {
  const call = object(request.payload.toolCall);
  return [
    request.payload.tool_input,
    call.args,
    request.payload.toolArgs,
    request.payload.tool_args,
  ]
    .flatMap((value) => {
      let row = object(value);
      if (typeof value === "string") {
        try {
          row = object(JSON.parse(value));
        } catch {
          return [];
        }
      }
      const ranges = row.changed_ranges ?? row.changedRanges;
      if (!Array.isArray(ranges)) return [];
      return ranges.flatMap((value) => {
        const range = object(value);
        const start = Number(range.startLine ?? range.start ?? range.line);
        const end = Number(range.endLine ?? range.end ?? range.line ?? start);
        return start > 0 && end >= start ? [`${start}-${end}`] : [];
      });
    })
    .join(",");
}

function patchRanges(
  request: EditRequest,
  path: string,
  absolute: string,
): EditRanges | null {
  for (const patch of request.patches) {
    const sections = [
      ...patch.matchAll(/^\*\*\* (Add|Update|Delete) File: (.+)$/gmu),
    ];
    for (const [index, section] of sections.entries()) {
      if (section[2] !== path) continue;
      if (section[1] === "Delete")
        return { text: "", status: "none", noneReason: "deleted-file" };
      if (section[1] === "Add") {
        const text = wholeFile(absolute);
        return { text, status: text ? "ready" : "none" };
      }
      const sectionDiff = patch.slice(
        section.index,
        sections[index + 1]?.index,
      );
      const text = hunkRanges(sectionDiff);
      if (text) return { text, status: "ready" };
      // Hunks without line numbers give no range here; unless the section only deletes lines, a later source such as Git supplies it.
      if (deletionOnlyPatch(sectionDiff))
        return { text, status: "none", noneReason: "deleted-lines" };
    }
  }
  return null;
}

/** An apply_patch section may also contain hunks without line numbers. Keep any added lines in scope. */
function deletionOnlyPatch(section: string): boolean {
  return (
    hasDeletedLines(section) && /^-/mu.test(section) && !/^\+/mu.test(section)
  );
}

interface LineRange {
  start: number;
  end: number;
}

function validCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/** Unchanged context advances both sides of a hunk. Only additions extend an edited range. */
function addedLines(lines: unknown[], start: number, ranges: LineRange[]) {
  let line = start;
  let oldCount = 0;
  for (const row of lines) {
    if (typeof row !== "string") return null;
    if (row === "\\ No newline at end of file") continue;
    switch (row[0]) {
      case "+": {
        const previous = ranges.at(-1);
        if (previous?.end === line - 1) previous.end = line;
        else ranges.push({ start: line, end: line });
        line++;
        break;
      }
      case " ":
        line++;
        oldCount++;
        break;
      case "-":
        oldCount++;
        break;
      default:
        return null;
    }
  }
  return { addedSide: line - start, originalSide: oldCount };
}

function appendHunk(entry: unknown, ranges: LineRange[]): boolean {
  const { newStart, newLines, oldLines, lines } = object(entry);
  if (
    !validCount(newStart) ||
    !validCount(newLines) ||
    !validCount(oldLines) ||
    (newStart === 0 && newLines > 0) ||
    !Array.isArray(lines)
  )
    return false;
  const count = addedLines(lines, newStart, ranges);
  return (
    count !== null &&
    count.addedSide === newLines &&
    count.originalSide === oldLines
  );
}

/** A malformed hunk invalidates the complete patch, so partial ranges never reach Gruff. */
function structuredRanges(patch: unknown): string | null {
  const ranges: LineRange[] = [];
  if (
    !Array.isArray(patch) ||
    !patch.every((entry) => appendHunk(entry, ranges))
  )
    return null;
  return ranges.map(({ start, end }) => `${start}-${end}`).join(",");
}

/** Without a patch, only a unique single replacement locates the tool's own edit. */
function replacementRange(absolute: string, inserted: string): string | null {
  if (!inserted) return null;
  let source: string;
  try {
    source = readFileSync(absolute, "utf8");
  } catch {
    return null;
  }
  const at = source.indexOf(inserted);
  if (at < 0 || at !== source.lastIndexOf(inserted)) return null;
  const start = source.slice(0, at).split("\n").length;
  const length = inserted.replace(/\n$/u, "").split("\n").length;
  return `${start}-${start + length - 1}`;
}

function isClaudeFileEdit(request: EditRequest): boolean {
  const provider = process.env.GOAT_FLOW_HOOK_PROVIDER;
  const claude = provider
    ? provider === "claude"
    : request.payload.hook_event_name === "PostToolUse";
  return (
    claude &&
    ["Edit", "Write"].includes(request.tool) &&
    request.paths.length === 1
  );
}

function claudeRanges(
  request: EditRequest,
  root: string,
  absolute: string,
): EditRanges | null {
  if (!isClaudeFileEdit(request)) return null;
  const input = object(request.payload.tool_input);
  const response = object(request.payload.tool_response);
  if (
    typeof input.file_path !== "string" ||
    request.paths[0] !== input.file_path
  )
    return null;
  if (
    typeof response.filePath === "string" &&
    resolve(root, response.filePath) !== resolve(root, input.file_path)
  )
    return null;
  return claudeEditLines(request.tool, input, response, absolute);
}

/** An empty creation or a context-only patch cannot establish a deletion. */
function claudeLineResult(text: string, removedLines = false): EditRanges {
  if (!text && removedLines)
    return {
      text,
      status: "none",
      noneReason: "deleted-lines",
      fromClaudeEvent: true,
    };
  return { text, status: text ? "ready" : "none", fromClaudeEvent: true };
}

function claudeEditLines(
  tool: string,
  input: Record<string, unknown>,
  response: Record<string, unknown>,
  absolute: string,
): EditRanges | null {
  if (tool === "Write" && response.type === "create")
    return claudeLineResult(wholeFile(absolute));
  const patch = response.structuredPatch;
  const text = structuredRanges(patch);
  if (text !== null) {
    const removed =
      Array.isArray(patch) &&
      patch.some((hunk) => hunk.oldLines > hunk.newLines);
    return claudeLineResult(text, removed);
  }
  if (
    tool !== "Edit" ||
    input.replace_all === true ||
    typeof input.new_string !== "string"
  )
    return null;
  const replacement = replacementRange(absolute, input.new_string);
  return replacement === null ? null : claudeLineResult(replacement);
}

function noRepository(directory: string, absolute: string): EditRanges {
  for (
    let current = directory;
    current.length > 0;
    current = dirname(current)
  ) {
    if (
      existsSync(join(current, ".git/HEAD")) ||
      (() => {
        try {
          return statSync(join(current, ".git")).isFile();
        } catch {
          return false;
        }
      })()
    )
      return { text: "", status: "failed" };
    if (dirname(current) === current) break;
  }
  const text = wholeFile(absolute);
  return { text, status: text ? "whole-file" : "none" };
}

function headDiff(root: string, path: string) {
  const options = ["diff", "--no-ext-diff", "--no-textconv", "--find-renames"];
  const names = git(root, [
    ...options,
    "--name-status",
    "--diff-filter=R",
    "-z",
    "HEAD",
    "--",
  ]);
  if (names.status !== 0) return null;
  // NUL-delimited rename records contain status, source and destination, with neither path quoted.
  const fields = names.stdout.split("\0");
  let source: string | undefined;
  for (let index = 0; index + 2 < fields.length; index += 3) {
    if (fields[index + 2] === path) {
      source = fields[index + 1];
      break;
    }
  }
  // Diffing a renamed file together with its old path lets Git pair them, so only lines changed after the move count as the edit.
  return git(root, [
    ...options,
    "HEAD",
    "--unified=0",
    "--",
    ...(source ? [source] : []),
    path,
  ]);
}
function diffRanges(
  diff: ReturnType<typeof git> | null,
  hasHead: boolean,
): EditRanges {
  if (!diff || diff.status !== 0) return { text: "", status: "failed" };
  // An empty diff proves no change only against a commit; before the first commit the range stays unknown.
  if (diff.stdout === "")
    return { text: "", status: hasHead ? "clean" : "missing" };
  const text = hunkRanges(diff.stdout);
  if (text) return { text, status: "ready" };
  if (/^deleted file mode /mu.test(diff.stdout))
    return { text, status: "none", noneReason: "deleted-file" };
  if (
    /^similarity index 100%$/mu.test(diff.stdout) &&
    /^rename to /mu.test(diff.stdout)
  )
    return { text, status: "none", noneReason: "rename-only" };
  if (hasDeletedLines(diff.stdout))
    return { text, status: "none", noneReason: "deleted-lines" };
  // A diff with no line hunks, such as a mode-only or binary change, leaves Gruff no lines to check.
  return { text, status: "none" };
}

function trackedRanges(
  root: string,
  path: string,
  allowCached: boolean,
): EditRanges {
  const head = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  if (head.status === 0) return diffRanges(headDiff(root, path), true);
  // Exit 1 means the branch has no commit yet; any other failure leaves the range unknown.
  if (head.status !== 1) return { text: "", status: "failed" };
  const options = ["diff", "--no-ext-diff", "--no-textconv"];
  const diff = git(root, [...options, "--unified=0", "--", path]);
  // Before the first commit, a file with no unstaged change can still be scoped by its staged lines when the caller allows it.
  if (diff.status === 0 && diff.stdout === "" && allowCached)
    return diffRanges(
      git(root, [...options, "--cached", "--unified=0", "--", path]),
      false,
    );
  return diffRanges(diff, false);
}
function repositoryRanges(
  root: string,
  directory: string,
  absolute: string,
  allowCached: boolean,
): EditRanges {
  const prefix = git(directory, ["rev-parse", "--show-prefix"]);
  if (prefix.status !== 0) return { text: "", status: "failed" };
  const path =
    prefix.stdout.trimEnd() +
    relative(directory, absolute).replaceAll("\\", "/");
  const tracked = git(root, ["ls-files", "--", path]);
  if (tracked.status !== 0) return { text: "", status: "failed" };
  if (!tracked.stdout.trim()) {
    // A staged deletion has already left the index. Missing untracked paths still need a notice.
    if (!existsSync(absolute)) {
      const deleted = git(root, [
        "diff",
        "--cached",
        "--no-ext-diff",
        "--no-textconv",
        "--diff-filter=D",
        "--name-only",
        "--",
        path,
      ]);
      if (deleted.status !== 0) return { text: "", status: "failed" };
      if (deleted.stdout)
        return { text: "", status: "none", noneReason: "deleted-file" };
    }
    // An untracked file is new to Git, so all of its lines are the edit.
    const text = wholeFile(absolute);
    return { text, status: text ? "ready" : "none" };
  }
  return trackedRanges(root, path, allowCached);
}
function gitRanges(absolute: string, allowCached: boolean): EditRanges {
  let directory = dirname(absolute);
  while (!existsSync(directory) && dirname(directory) !== directory)
    directory = dirname(directory);
  const repository = git(directory, ["rev-parse", "--show-toplevel"]);
  if (repository.status !== 0 || !repository.stdout.trim())
    return noRepository(directory, absolute);
  return repositoryRanges(
    repository.stdout.trim(),
    directory,
    absolute,
    allowCached,
  );
}

/** Flat provider ranges apply to one file only; multi-file edits derive each file's own Git range. */
export function changedRanges(
  request: EditRequest,
  root: string,
  path: string,
  count: number,
  allowCached: boolean,
): EditRanges {
  const absolute = resolve(root, path);
  const patch = patchRanges(request, path, absolute);
  if (patch) return patch;
  const text = count <= 1 ? payloadRanges(request) : "";
  if (text) return { text, status: "ready" };
  const event = count === 1 ? claudeRanges(request, root, absolute) : null;
  return event ?? gitRanges(absolute, allowCached);
}
