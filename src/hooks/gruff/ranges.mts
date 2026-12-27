/** Attribute only changed source lines, keeping a failed Git query distinct from no repository. */
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import {
  editDirectory,
  git,
  hasRepositoryMarker,
  object,
  physicalPath,
  type EditRequest,
} from "./scope.mjs";

/** New-side lines attributed to a single edit, or the reason no line range could be established. */
export interface EditRanges {
  text: string;
  status:
    | "ready"
    | "whole-file"
    | "whole-file-move"
    | "none"
    | "clean"
    | "missing"
    | "unreadable"
    | "failed";
  /** Only proven no-change cases can complete without starting the analyzer. */
  noneReason?: "deleted-file" | "rename-only" | "deleted-lines";
  /** Ranges came from Claude's own edit event, so the analyzer may receive them through its changed-ranges flag. */
  fromClaudeEvent?: boolean;
}

/**
 * Reads a file and returns a range covering all of its lines, for a new file or one outside any Git repository.
 *
 * @param path - absolute path of the file to read
 * @returns `1-<line count>`, an empty string for an empty or missing file, or null if the read failed
 */
export function wholeFile(path: string): string | null {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return object(error).code === "ENOENT" ? "" : null;
  }
  if (!text) return "";
  const count = text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
  return `1-${count}`;
}

/** Keep a failed read distinct from an edit with no lines to check. */
function wholeFileRanges(
  path: string,
  status: "ready" | "whole-file" | "whole-file-move" = "ready",
): EditRanges {
  const text = wholeFile(path);
  if (text === null) return { text: "", status: "unreadable" };
  return { text, status: text ? status : "none" };
}

/** Read both hunk sizes so a later insertion cannot leave earlier ranges at stale offsets. */
function numberedHunks(diff: string) {
  return [
    ...diff.matchAll(
      /^@@ -[0-9]+(?:,([0-9]+))? \+([0-9]+)(?:,([0-9]+))? @@/gmu,
    ),
  ].map(([, oldCount, start, count]) => ({
    start: Number(start),
    count: Number(count ?? 1),
    oldCount: Number(oldCount ?? 1),
  }));
}

/** Only the new side of a hunk can contain lines for Gruff to check. */
function hunkRanges(hunks: ReturnType<typeof numberedHunks>): string {
  return hunks
    .flatMap(({ start, count }) =>
      count > 0 ? [`${start}-${start + count - 1}`] : [],
    )
    .join(",");
}

/** Git's zero-length new side is the evidence that a hunk only removed lines. */
function hasDeletedLines(diff: string): boolean {
  return /^@@ -[0-9]+(?:,[1-9][0-9]*)? \+[0-9]+,0 @@/mu.test(diff);
}

/**
 * Read compatible range fields from the provider's tool arguments.
 *
 * @param request - normalized edit event containing provider-specific arguments
 * @returns serialized ranges supplied by the tool, or an empty string
 */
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

/** Follow a file back through its old names, stopping at creation or an earlier occupant of the same path. */
function editsForDestination(
  root: string,
  { patches, patchAliases }: EditRequest,
  directory: string | null,
  absolute: string,
): EditRequest["patches"] {
  // Physical aliases are project-relative. A moved-away name still belongs to the original edit directory.
  const key = (path: string) => {
    const alias = patchAliases?.get(path);
    if (alias !== undefined) return resolve(root, alias);
    if (isAbsolute(path)) return resolve(path);
    return directory === null ? null : resolve(directory, path);
  };
  const edits: EditRequest["patches"] = [];
  let name = absolute;
  for (let index = patches.length - 1; index >= 0; index--) {
    const section = patches[index];
    if (!section) continue;
    if (key(section.path) !== name) {
      if (section.movedFrom && key(section.movedFrom) === name) break;
      continue;
    }
    edits.push(section);
    if (section.operation === "Add") break;
    if (section.movedFrom) {
      const previous = key(section.movedFrom);
      if (previous === null) break;
      name = previous;
    }
  }
  return edits.reverse();
}

/**
 * Combine all updates at one destination without borrowing a sibling's hunks.
 *
 * @param sections - patch operations for this destination, in edit order
 * @param absolute - scan target used to count lines for a newly added file
 * @returns new-side ranges, a recognized deletion, or null when later evidence must supply scope
 */
function patchRanges(
  sections: EditRequest["patches"],
  absolute: string,
): EditRanges | null {
  if (!sections.length) return null;
  if (sections.some(({ operation }) => operation === "Delete"))
    return sections.length === 1
      ? { text: "", status: "none", noneReason: "deleted-file" }
      : null;
  if (sections.some(({ operation }) => operation === "Add"))
    return wholeFileRanges(absolute);
  return updateRanges(sections);
}

/** Return null if any update lacks coordinates or a later edit could shift an earlier range. */
function updateRanges(sections: EditRequest["patches"]): EditRanges | null {
  const ranges: string[] = [];
  for (const { diff } of sections) {
    const hunks = numberedHunks(diff);
    if (
      !hunks.length ||
      hunks.length !== [...diff.matchAll(/^@@/gmu)].length ||
      (ranges.length && hunks.some(({ count, oldCount }) => count !== oldCount))
    )
      return null;
    const text = hunkRanges(hunks);
    if (text) ranges.push(text);
    else if (!deletionOnlyPatch(diff)) return null;
  }
  return ranges.length
    ? { text: ranges.join(","), status: "ready" }
    : { text: "", status: "none", noneReason: "deleted-lines" };
}

/** An apply_patch section may also contain hunks without line numbers. Keep any added lines in scope. */
function deletionOnlyPatch(section: string): boolean {
  return (
    hasDeletedLines(section) && /^-/mu.test(section) && !/^\+/mu.test(section)
  );
}

/** Inclusive new-side line interval used for serialized edit attribution. */
interface LineRange {
  start: number;
  end: number;
}

/**
 * Reject fractional or unsafe line counts before using them to calculate patch intervals.
 *
 * @param candidateCount - untrusted count or offset from a structured hunk
 * @returns true when the candidate is a nonnegative safe integer
 */
function validCount(candidateCount: unknown): candidateCount is number {
  return (
    typeof candidateCount === "number" &&
    Number.isSafeInteger(candidateCount) &&
    candidateCount >= 0
  );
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

/**
 * Validate a structured patch hunk before assigning any of its ranges to the edit.
 *
 * @param entry - untrusted structured hunk reported by the provider
 * @param ranges - receiver for valid new-side changed lines
 * @returns true when the hunk shape and recorded counts agree
 */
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
  const insertionOffset = source.indexOf(inserted);
  if (insertionOffset < 0 || insertionOffset !== source.lastIndexOf(inserted))
    return null;
  const start = source.slice(0, insertionOffset).split("\n").length;
  const length = inserted.replace(/\n$/u, "").split("\n").length;
  return `${start}-${start + length - 1}`;
}

/**
 * Require a Claude file event before assigning its tool response special attribution authority.
 *
 * @param request - event containing tool name and any provider hint
 * @returns true for a recognized Claude Edit or Write completion
 */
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

/**
 * Bind Claude's supplied patch evidence to the exact file named by the tool.
 *
 * @param request - normalized provider event and original arguments
 * @param directory - physical edit directory, or null when unavailable
 * @param absolute - selected physical file whose ranges are requested
 * @returns the current edit's exact ranges, or null when the event cannot prove them
 */
function claudeRanges(
  request: EditRequest,
  directory: string | null,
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
  if (typeof response.filePath === "string") {
    if (directory === null && !isAbsolute(response.filePath)) return null;
    try {
      if (
        physicalPath(directory ?? dirname(absolute), response.filePath) !==
        physicalPath(dirname(absolute), absolute)
      )
        return null;
    } catch {
      return null;
    }
  }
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

/**
 * Prefer structured patch evidence, with whole-file attribution for a newly created file.
 *
 * @param tool - Claude file tool that produced the response
 * @param input - original edit parameters for the fallback replacement lookup
 * @param response - raw provider response including patch hunks when present
 * @param absolute - edited file used for whole-file or fallback matching
 * @returns new-side scope or null if the current edit cannot be proven
 */
function claudeEditLines(
  tool: string,
  input: Record<string, unknown>,
  response: Record<string, unknown>,
  absolute: string,
): EditRanges | null {
  if (tool === "Write" && response.type === "create")
    return { ...wholeFileRanges(absolute), fromClaudeEvent: true };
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

/**
 * Allow whole-file checking only after ruling out a failed lookup inside a repository.
 *
 * @param directory - nearest existing directory queried for a Git root
 * @param absolute - file to count when the checkout has no Git metadata
 * @returns whole-file scope, an empty or unreadable file, or a Git failure when a repository marker exists
 */
function noRepository(directory: string, absolute: string): EditRanges {
  if (hasRepositoryMarker(directory)) return { text: "", status: "failed" };
  return wholeFileRanges(absolute, "whole-file");
}

/**
 * Include both sides of a rename so Git can preserve a rename-only edit.
 *
 * @param root - Git checkout supplying the HEAD comparison
 * @param path - new spelling of the Git-relative target
 * @returns the captured diff query or null when the rename lookup failed
 */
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
/**
 * Distinguish a clean comparison from deleted lines, metadata-only edits and missing evidence.
 *
 * @param diff - completed Git query with unified diff output when successful
 * @param hasHead - whether an empty result was compared with a real commit
 * @returns new-side scope or a status explaining why it is unavailable
 */
function diffRanges(
  diff: ReturnType<typeof git> | null,
  hasHead: boolean,
): EditRanges {
  if (!diff || diff.status !== 0) return { text: "", status: "failed" };
  // An empty diff proves no change only against a commit; before the first commit the range stays unknown.
  if (diff.stdout === "")
    return { text: "", status: hasHead ? "clean" : "missing" };
  const text = hunkRanges(numberedHunks(diff.stdout));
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

/**
 * Use one HEAD comparison when possible and staged ranges only under the unborn-branch policy.
 *
 * @param root - repository that owns the tracked path
 * @param path - Git-relative path named by the current edit
 * @param allowCached - whether an unborn branch may fall back to the staged diff
 * @returns scoped new-side ranges, clean or no-line status, or a failed Git result
 */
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
/**
 * Distinguish tracked edits, staged deletions and newly untracked files before computing ranges.
 *
 * @param root - Git root reported for the target's directory
 * @param directory - nearest existing directory used to recover Git's prefix
 * @param absolute - file whose changed lines are being attributed
 * @param allowCached - whether unborn-branch attribution may consult the staged diff
 * @param moved - whether an untracked destination may include unchanged lines from the old file
 * @returns range evidence or a status identifying failed or inapplicable scope
 */
function repositoryRanges(
  root: string,
  directory: string,
  absolute: string,
  allowCached: boolean,
  moved: boolean,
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
    // Git sees every line as new even when a move preserved most of the file.
    return wholeFileRanges(absolute, moved ? "whole-file-move" : "ready");
  }
  return trackedRanges(root, path, allowCached);
}
/**
 * Use Git's owning root to avoid attributing another checkout's changes to the edit.
 *
 * @param absolute - file path whose nearest repository is queried
 * @param allowCached - whether a staged diff may provide scope before the first commit
 * @param moved - whether this path is the destination of a move
 * @returns Git-attributed ranges or the outside-Git fallback result
 */
function gitRanges(
  absolute: string,
  allowCached: boolean,
  moved: boolean,
): EditRanges {
  let directory = dirname(absolute);
  while (!existsSync(directory) && dirname(directory) !== directory)
    directory = dirname(directory);
  const repository = git(directory, ["rev-parse", "--show-toplevel"]);
  if (repository.status !== 0 || !repository.stdout.trim()) {
    const ranges = noRepository(directory, absolute);
    if (moved && ranges.status === "whole-file")
      ranges.status = "whole-file-move";
    return ranges;
  }
  return repositoryRanges(
    repository.stdout.trim(),
    directory,
    absolute,
    allowCached,
    moved,
  );
}

/**
 * Flat provider ranges apply to one file only; multi-file edits derive each file's own Git range.
 *
 * @param request - edit event carrying provider paths and any new-side ranges
 * @param root - project from which the edit path is resolved
 * @param path - selected repository-relative file
 * @param count - number of named targets that determines whether flat ranges are attributable
 * @param allowCached - whether staged lines may be used when there is no HEAD
 * @returns the most specific proven ranges and their scope status
 */
export function changedRanges(
  request: EditRequest,
  root: string,
  path: string,
  count: number,
  allowCached: boolean,
): EditRanges {
  const absolute = resolve(root, path);
  const directory = editDirectory(root, request);
  const sections = editsForDestination(root, request, directory, absolute);
  const moved = sections.some((section) => section.movedFrom !== undefined);
  // A unified edit can shift earlier hunks and flat provider ranges for this file.
  if (
    sections.length > 1 &&
    sections.some(({ operation }) => operation === "Unified")
  )
    return gitRanges(absolute, allowCached, moved);
  const patch = patchRanges(sections, absolute);
  if (patch) return patch;
  const text = count === 1 ? payloadRanges(request) : "";
  if (text) return { text, status: "ready" };
  const event = count === 1 ? claudeRanges(request, directory, absolute) : null;
  return event ?? gitRanges(absolute, allowCached, moved);
}
