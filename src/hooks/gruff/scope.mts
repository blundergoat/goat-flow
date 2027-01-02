/**
 * Finds the source files and Gruff settings that apply to an agent edit.
 *
 * Use when an edit names files or the hook must ask Git which files changed.
 * It respects the selected project and identifies files this install cannot check.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import {
  basename,
  dirname,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";

const yaml = createRequire(import.meta.url)("../vendor/js-yaml.cjs") as {
  /**
   * Parse the project configuration before checking its hook settings.
   *
   * @param text - contents of the owning project's config.yaml
   * @returns the YAML value, whose shape the caller must validate
   * @throws {Error} when the document is invalid YAML
   */
  load(text: string): unknown;
};
const pathKeys = [
  "file_path",
  "filePath",
  "Path",
  "path",
  "AbsolutePath",
  "absolutePath",
  "TargetFile",
  "targetFile",
  "FilePath",
  "SearchPath",
  "searchPath",
];
const nestedKeys = ["files", "paths", "edits", "changes", "operations"];
const skippedDirectories =
  /(^|\/)(node_modules|vendor|\.goat-flow|dist|build|coverage|\.git|target|\.venv|\.mypy_cache|\.pytest_cache|\.ruff_cache)(\/|$)/u;

/** A decoded provider or config object whose fields still need individual validation. */
export type JsonObject = Record<string, unknown>;
/** A patch operation and the file its new-side lines belong to. */
interface PatchSection {
  operation: string;
  path: string;
  movedFrom: string | undefined;
  diff: string;
}
/** Provider fields normalized for dispatch, path attribution, and session-specific feedback. */
export interface EditRequest {
  payload: JsonObject;
  tool: string;
  /** Relative file names belong to the edit event, even if the launcher started at the project root. */
  cwd?: string;
  paths: string[];
  patches: PatchSection[];
  /** Path selection records aliases so range attribution uses the same physical files. */
  patchAliases?: Map<string, string>;
  wrappedPatch: boolean;
  session: string;
}
/** One file paired with the nearest analyzer config that controls its scan. */
export interface AnalyzerTarget {
  root: string;
  path: string;
  config: string;
}

/**
 * Non-object optional fields contribute no configuration or provider arguments.
 *
 * @param candidate - an optional provider field or decoded config section
 * @returns the object as supplied, or an empty object if the field is absent or not an object
 */
export function object(candidate: unknown): JsonObject {
  return candidate !== null &&
    typeof candidate === "object" &&
    !Array.isArray(candidate)
    ? (candidate as JsonObject)
    : {};
}

/**
 * Choose the first nonempty provider field in precedence order.
 *
 * @param values - candidate fields ordered from most to least specific
 * @returns the first nonempty string, or an empty string when none is usable
 */
function stringValue(...values: unknown[]): string {
  return (
    values.find(
      (value): value is string => typeof value === "string" && value.length > 0,
    ) ?? ""
  );
}

/**
 * Accept provider arguments encoded as JSON as well as native objects.
 *
 * @param argumentPayload - arguments read from the provider's tool call
 * @returns a decoded object; malformed, missing, and non-object inputs contribute no fields
 */
function argumentObject(argumentPayload: unknown): JsonObject {
  if (typeof argumentPayload !== "string") return object(argumentPayload);
  try {
    return object(JSON.parse(argumentPayload));
  } catch {
    return {};
  }
}

/**
 * Collect edits from provider fields that may hold a single path or nested operations.
 *
 * @param pathPayload - path field, operation object, array, or JSON-encoded equivalent
 * @returns reported path strings before scope checks and deduplication
 */
function collectPaths(pathPayload: unknown): string[] {
  if (typeof pathPayload === "string") {
    try {
      return collectPaths(JSON.parse(pathPayload));
    } catch {
      return [pathPayload];
    }
  }
  if (Array.isArray(pathPayload)) return pathPayload.flatMap(collectPaths);
  if (pathPayload === null || typeof pathPayload !== "object") return [];
  const row = object(pathPayload);
  return [
    ...pathKeys.flatMap((key) =>
      typeof row[key] === "string" ? [row[key]] : [],
    ),
    ...nestedKeys.flatMap((key) => collectPaths(row[key])),
  ];
}

/** Match provider and patch spellings without resolving traversal through a parent directory. */
function patchPath(path: string): string {
  return path.replaceAll("\\", "/").replace(/^\.\//u, "");
}

/** Keep both patch formats in execution order so a later edit can recreate a moved source. */
function patchSections(patch: string): PatchSection[] {
  let inPatch = false;
  // A quoted patch can end mid-command, so its last line may carry shell syntax such as `';` or `' &&`.
  const headers = [
    ...patch.matchAll(
      /^(?:\*\*\* (?:(Add|Update|Delete) File: (.+)|End Patch\b.*)|\+\+\+ (?:b\/)?(.+))$/gmu,
    ),
  ].filter(([, operation, , unified]) => {
    // Inside apply_patch, an added line starting with "++ " is source text.
    if (unified) return !inPatch && unified !== "/dev/null";
    inPatch = !!operation;
    return true;
  });
  return headers.flatMap((header, index) => {
    const [, operation, source, unified] = header;
    if (unified)
      return [
        {
          operation: "Unified",
          path: patchPath(unified),
          movedFrom: undefined,
          diff: "",
        },
      ];
    if (!operation || !source) return [];
    const diff = patch.slice(
      header.index + header[0].length,
      headers[index + 1]?.index,
    );
    const destination =
      operation === "Update"
        ? /^\r?\n\*\*\* Move to: ([^\r\n]+)/u.exec(diff)?.[1]
        : undefined;
    return [
      {
        operation,
        path: patchPath(destination ?? source),
        movedFrom: destination ? patchPath(source) : undefined,
        diff,
      },
    ];
  });
}

/** Keep only the names still in use after the patch, including any recreated source files. */
function remainingPaths(
  paths: string[],
  patches: PatchSection[],
  root?: string,
): string[] {
  if (!patches.length) return paths;
  /** Resolve absolute, relative and linked names together once the edit directory is known. */
  const key = (path: string) => (root ? movedName(root, path) : path);
  const movedAway = new Set<string>();
  for (const { path, movedFrom } of patches) {
    if (movedFrom) movedAway.add(key(movedFrom));
    // A later section can create a different file at a vacated name.
    movedAway.delete(key(path));
  }
  return paths.filter((path) => !movedAway.has(key(path)));
}

/** Name a file by its real folder, because the file itself may have moved. macOS opens `/var` as `/private/var`. */
function movedName(directory: string, path: string): string {
  const absolute = resolve(directory, path);
  try {
    return join(realpathSync.native(dirname(absolute)), basename(absolute));
  } catch {
    // The folder may be gone too, so compare the name as written.
    return absolute;
  }
}

/**
 * Decode the whole provider document; invalid JSON never becomes a partial edit request.
 *
 * Stable path ordering and deduplication keep attribution consistent across providers.
 *
 * @param bytes - original bytes supplied by the configured hook event
 * @returns normalized tool, session, paths and patch sections for the supported provider layouts
 * @throws when the input is invalid UTF-8, malformed JSON, or a top-level non-object
 */
export function parseEditRequest(bytes: Uint8Array): EditRequest {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const decoded: unknown = JSON.parse(text);
  if (decoded === null || typeof decoded !== "object" || Array.isArray(decoded))
    throw new Error("Edit payload must be an object");
  const payload = object(decoded);
  const call = object(payload.toolCall);
  const args = [
    payload.tool_input,
    call.args,
    payload.toolArgs,
    payload.tool_args,
  ];
  const patchTexts = args.flatMap((value) => {
    const row = argumentObject(value);
    return [row.patch, row.command].filter(
      (item): item is string => typeof item === "string" && item.length > 0,
    );
  });
  const patches = patchTexts.flatMap(patchSections);
  const paths = [...args, payload.result, payload]
    .flatMap(collectPaths)
    .map((path) => (patches.length ? patchPath(path) : path))
    .filter(Boolean);
  for (const { path } of patches)
    if (path && path !== "/dev/null") paths.push(path);
  return {
    payload,
    cwd: stringValue(payload.cwd),
    tool: stringValue(
      payload.tool_name,
      payload.toolName,
      call.name,
      payload.name,
    ),
    paths: [...new Set(remainingPaths(paths, patches))].sort(),
    patches,
    wrappedPatch: patchTexts.some(
      (patch) =>
        patch.includes("apply_patch") && patch.includes("*** Begin Patch"),
    ),
    session: stringValue(
      payload.session_id,
      payload.sessionId,
      object(payload.session).id,
      payload.conversation_id,
      payload.conversationId,
    ),
  };
}

/**
 * Admit direct file edits and patch-bearing wrappers to the edit scan.
 *
 * @param request - normalized event with the provider tool name and any patch text
 * @returns true for a recognized editor or a payload carrying an apply_patch block
 */
export function isEdit(request: EditRequest): boolean {
  const tool = request.tool.toLowerCase();
  // Copilot also uses this editor to view files. Only its writing commands warrant a scan.
  if (tool === "str_replace_editor") {
    const command = stringValue(
      ...[
        request.payload.toolArgs,
        request.payload.tool_args,
        request.payload.tool_input,
        object(request.payload.toolCall).args,
      ].map((value) => argumentObject(value).command),
    );
    return ["create", "str_replace", "insert", "undo_edit"].includes(command);
  }
  return (
    [
      "create",
      "edit",
      "write",
      "multiedit",
      "apply_patch",
      "write_file",
      "edit_file",
      "write_to_file",
      "replace_file_content",
      "multi_replace_file_content",
    ].includes(tool) || request.wrappedPatch
  );
}

/**
 * Identify the two suffixes that require a compatible gruff-ts release.
 *
 * @param path - source path from an edit or Git inventory
 * @returns true for an .mts or .cts candidate, even before the hook knows its owner
 */
export function isTypeScriptModule(path: string): boolean {
  const extension = extname(path);
  return extension === ".mts" || extension === ".cts";
}

/**
 * Name the Gruff analyzer that can check a file, or "" when none does.
 *
 * Module candidates still need the selected analyzer's capability advertisement.
 *
 * @param path - source path whose final suffix selects the analyzer
 * @returns the Gruff command name, or an empty string if this hook does not route the extension
 */
export function variant(path: string): string {
  const extension = extname(path).slice(1);
  if (
    isTypeScriptModule(path) ||
    ["ts", "tsx", "js", "jsx", "mjs", "cjs"].includes(extension)
  )
    return "gruff-ts";
  return (
    (
      {
        php: "gruff-php",
        go: "gruff-go",
        rs: "gruff-rs",
        py: "gruff-py",
      } as Record<string, string>
    )[extension] ?? ""
  );
}

/**
 * Decide whether the edit hook can route a candidate path to an analyzer.
 *
 * @param path - edited path, which may still have Windows separators
 * @returns true when the suffix has an analyzer and the path avoids skipped directories
 */
export function supported(path: string): boolean {
  return (
    variant(path) !== "" && !skippedDirectories.test(path.replaceAll("\\", "/"))
  );
}

/**
 * Check lexical containment before the hook accepts a path in a project.
 *
 * @param path - candidate file or directory to compare
 * @param root - directory that must strictly contain the candidate
 * @returns true for descendants; the root itself and paths on another volume return false
 */
export function beneath(path: string, root: string): boolean {
  const rel = relative(root, path);
  return (
    rel !== "" &&
    rel !== ".." &&
    !rel.startsWith(`..${sep}`) &&
    !isAbsolute(rel)
  );
}

// Each hook process handles one event. Git and the analyzers share 60 seconds of the launcher's 75-second limit.
export const analysisDeadline = performance.now() + 60_000;

/** Stop the current check while keeping results already collected for this edit. */
export class AnalyzerBudgetExceeded extends Error {}

/**
 * Git is the only external dependency of scope discovery; failed queries retain their status.
 *
 * Spawns a bounded Git subprocess for the scope lookup.
 *
 * @param root - directory from which Git resolves the checkout
 * @param args - literal arguments for the scope query
 * @returns captured output and exit status, including a failed or timed-out query
 * @throws {AnalyzerBudgetExceeded} when the entire edit has run out of time
 */
export function git(root: string, args: string[]) {
  const remaining = Math.ceil(analysisDeadline - performance.now());
  if (remaining <= 0) throw new AnalyzerBudgetExceeded();
  const result = spawnSync("git", ["-C", root, ...args], {
    encoding: "utf8",
    timeout: Math.min(5000, remaining),
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
    env: {
      ...process.env,
      GIT_EXTERNAL_DIFF: "",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_ATTR_NOSYSTEM: "1",
    },
  });
  if (performance.now() >= analysisDeadline) throw new AnalyzerBudgetExceeded();
  return result;
}

/**
 * After a failed Git query, a repository or worktree marker rules out the fallback for files outside Git.
 *
 * @param directory - starting directory for the enclosing repository search
 * @returns true when an enclosing checkout has a Git HEAD or worktree marker file
 */
export function hasRepositoryMarker(directory: string): boolean {
  for (let current = directory; ; current = dirname(current)) {
    const marker = join(current, ".git");
    if (existsSync(join(marker, "HEAD"))) return true;
    try {
      if (statSync(marker).isFile()) return true;
    } catch {
      // A missing marker here still leaves the parent directories to check.
    }
    if (dirname(current) === current) return false;
  }
}

/** Missing paths still need range lookup to distinguish a deletion from an unknown file. */
function namedPathStatus(
  root: string,
  path: string,
): "included" | "ignored" | "failed" {
  const absolute = resolve(root, path);
  if (!existsSync(absolute)) return "included";
  const directory = dirname(absolute);
  const { status } = git(directory, [
    "check-ignore",
    "-q",
    "--",
    `./${basename(absolute)}`,
  ]);
  if (status === 0) return "ignored";
  if (status === 1) return "included";
  return hasRepositoryMarker(directory) ? "failed" : "included";
}

/**
 * Find the default project for requests without a more specific owner.
 * Spawns a Git root query from the hook's working directory.
 *
 * @returns the launcher's project directory, or the enclosing checkout for a standalone invocation
 */
export function entryRoot(): string {
  // The managed launcher starts in the selected install, which can be one package within a larger repository.
  if (process.env.GOAT_FLOW_HOOK_PROVIDER) return process.cwd();
  const result = git(process.cwd(), ["rev-parse", "--show-toplevel"]);
  return result.status === 0 && result.stdout.trim()
    ? resolve(result.stdout.trim())
    : process.cwd();
}

/**
 * Find which goat-flow installation controls the edited file.
 *
 * @param root - outer project root and limit of the ancestor search
 * @param path - edited file resolved against the outer root
 * @returns the nearest containing directory with a goat-flow config, or the outer root
 */
export function ownerRoot(root: string, path: string): string {
  let directory = dirname(resolve(root, path));
  while (beneath(directory, root)) {
    if (existsSync(join(directory, ".goat-flow/config.yaml"))) return directory;
    directory = dirname(directory);
  }
  return root;
}

/**
 * Missing configuration retains the enabled default; malformed owner choices are unavailable.
 *
 * @param root - goat-flow checkout likely to own the edited file
 * @returns its normalized hook choice and language overrides; invalid config supplies no overrides
 */
export function ownerSettings(root: string): {
  choice: "enabled" | "disabled" | "invalid";
  binaries: JsonObject;
} {
  const file = join(root, ".goat-flow/config.yaml");
  if (!existsSync(file)) return { choice: "enabled", binaries: {} };
  try {
    const config = object(yaml.load(readFileSync(file, "utf8")));
    const hook = object(object(config.hooks)["gruff-code-quality"]);
    const configuredChoice = hook.enabled;
    const choice =
      configuredChoice === undefined || configuredChoice === true
        ? "enabled"
        : configuredChoice === false
          ? "disabled"
          : "invalid";
    return { choice, binaries: object(hook.binaries) };
  } catch {
    return { choice: "invalid", binaries: {} };
  }
}

/**
 * Reads the filesystem upward from an edited file to find the nearest analyzer config inside its owning project.
 *
 * @param root - selected project root that the edited path is resolved against
 * @param path - edited file path
 * @param binary - Gruff analyzer name, such as `gruff-ts`, which names its `.yaml` or `.yml` config
 * @param owner - root of the project that owns the file; the upward search stops there
 * @returns the config's directory, the file's path relative to it and the config file; `ambiguousRoot` when both spellings exist; null when none
 */
export function analyzerTarget(
  root: string,
  path: string,
  binary: string,
  owner: string,
): AnalyzerTarget | { ambiguousRoot: string } | null {
  const absolute = resolve(root, path);
  let directory = dirname(absolute);
  while (directory === owner || beneath(directory, owner)) {
    const paths = [
      join(directory, `.${binary}.yaml`),
      join(directory, `.${binary}.yml`),
    ];
    const configs = paths.filter((file) => {
      try {
        return statSync(file).isFile();
      } catch {
        return false;
      }
    });
    if (configs.length > 1) return { ambiguousRoot: directory };
    if (configs[0])
      return {
        root: directory,
        path: relative(directory, absolute).replaceAll("\\", "/"),
        config: configs[0],
      };
    if (directory === owner) break;
    directory = dirname(directory);
  }
  return null;
}

/** Only Claude uses this environment setting to limit an install to part of a checkout. */
function claudeProjectDirectory(): string | undefined {
  return (process.env.GOAT_FLOW_HOOK_PROVIDER ?? "claude") === "claude"
    ? process.env.CLAUDE_PROJECT_DIR
    : undefined;
}

/** Compare the selected file and Claude's project boundary by physical path. */
function withinProvider(path: string): boolean {
  const project = claudeProjectDirectory();
  if (!project) return true;
  try {
    const boundary = realpathSync.native(project);
    return path === boundary || beneath(path, boundary);
  } catch {
    return false;
  }
}

/**
 * Resolve the edit folder before selecting files or queuing them for a later invocation.
 *
 * @param root - the selected install's project boundary
 * @param request - provider event, with an optional working folder
 * @returns the edit folder, the project root if omitted, or null if the folder cannot be trusted
 */
export function editDirectory(
  root: string,
  request: EditRequest,
): string | null {
  if (!request.cwd) return root;
  try {
    const base = realpathSync.native(root);
    const directory = physicalPath(base, request.cwd);
    if (!withinProvider(directory)) return null;
    if (directory === base) return root;
    if (!beneath(directory, base) || !statSync(directory).isDirectory())
      return null;
    return directory;
  } catch {
    // A removed or inaccessible directory cannot justify checking a same-named file at the root.
    return null;
  }
}

/**
 * A missing folder leaves relative names unresolved. Keep them separate so a root namesake cannot receive the edit.
 *
 * @param root - project directory used by the launcher
 * @param request - tool event with the original folder and any moves in the patch
 * @returns the base for usable names, those names and the relative paths whose base is unknown
 */
export function namedEdits(root: string, request: EditRequest) {
  const directory = editDirectory(root, request);
  const paths = remainingPaths(
    request.paths,
    request.patches,
    directory ?? undefined,
  );
  if (directory) return { directory, named: paths, unresolved: [] };
  return {
    directory: root,
    named: paths.filter(isAbsolute),
    unresolved: paths.filter((path) => !isAbsolute(path)),
  };
}

/** Unsupported files and projects that opted out of Gruff contribute no coverage warning. */
function enabledSource(base: string, path: string): boolean {
  return (
    supported(path) &&
    ownerSettings(ownerRoot(base, path)).choice !== "disabled"
  );
}

/**
 * Resolve filesystem links before interpreting trailing parent components.
 *
 * @param directory - base directory for a relative path
 * @param path - provider path with its parent components intact
 * @returns the existing physical path
 * @throws when the filesystem cannot resolve the path
 */
export function physicalPath(directory: string, path: string): string {
  return realpathSync.native(
    isAbsolute(path) ? path : `${directory}${sep}${path}`,
  );
}

/**
 * Require a supported path contained by the install that would scan it.
 *
 * @param root - project boundary for both named and Git-reported paths
 * @param directory - base for relative names. Git inventories always start at the project root.
 * @param path - candidate reported by the edit or a Git inventory
 * @returns a normalized relative path, or null for an unsupported path, outside target, or disabled owner
 */
function eligiblePath(
  root: string,
  path: string,
  directory = root,
): string | null {
  const normalized = patchPath(path);
  if (process.platform !== "win32" && /^[A-Za-z]:\//u.test(normalized))
    return null;
  let base = resolve(root);
  let absolute = resolve(directory, normalized);
  const lexicallyInside = beneath(absolute, base);
  // A symlinked directory or a Windows short name can spell a file inside the root differently from Git's toplevel.
  // The native call asks the OS for the final path, which expands 8.3 short names that the JavaScript realpath keeps.
  try {
    const physicalBase = realpathSync.native(base);
    const physicalAbsolute = physicalPath(directory, normalized);
    base = physicalBase;
    absolute = physicalAbsolute;
  } catch {
    // A newly named file may not exist yet. Keep only its already-contained lexical spelling.
    if (!lexicallyInside || normalized.split("/").includes("..")) return null;
  }
  // Only a file whose real path is inside the root belongs to this install; a link out of it is still refused.
  if (!beneath(absolute, base) || !withinProvider(absolute)) return null;
  const rel = relative(base, absolute).replaceAll("\\", "/");
  return enabledSource(base, rel) ? rel : null;
}

/** Files selected for one hook request and coverage details from Git scope discovery. */
export interface PathSelection {
  paths: string[];
  failed: boolean;
  /** A multi-file edit cannot use a single supplied range even if Git ignores every other file. */
  namedCount?: number;
  /** Keep these paths in coverage so a failed lookup never hides a sibling's findings. */
  gitFailures?: Set<string>;
}

/**
 * Named paths never fall back to unrelated dirty files; pathless edit tools use all three Git inventories.
 *
 * @param root - entry checkout against which paths and Git queries resolve
 * @param request - provider event that receives the resolved aliases for its patch sections
 * @returns eligible files and any per-file or whole-inventory Git failure information
 */
export function selectedPaths(
  root: string,
  request: EditRequest,
): PathSelection {
  if (request.paths.length > 0) {
    const { directory, named, unresolved } = namedEdits(root, request);
    const eligible = new Set<string>();
    const targets = new Set(unresolved);
    request.patchAliases = new Map();
    for (const name of named) {
      const path = eligiblePath(root, name, directory);
      if (path !== null) {
        eligible.add(path);
        // Even an unchanged relative name can come from a symlink to the project root.
        request.patchAliases.set(name, path);
        targets.add(resolve(root, path));
      } else {
        // An unsupported sibling still makes a flat range ambiguous.
        targets.add(resolve(directory, patchPath(name)));
      }
    }
    const paths: string[] = [];
    const gitFailures = new Set<string>();
    for (const path of eligible) {
      const status = namedPathStatus(root, path);
      if (status === "ignored") continue;
      if (status === "failed") gitFailures.add(path);
      paths.push(path);
    }
    return { paths, failed: false, namedCount: targets.size, gitFailures };
  }
  const commands = [
    [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--name-only",
      "--relative",
      "--diff-filter=ACMR",
      "-z",
      "--",
    ],
    [
      "diff",
      "--no-ext-diff",
      "--no-textconv",
      "--cached",
      "--name-only",
      "--relative",
      "--diff-filter=ACMR",
      "-z",
      "--",
    ],
    ["ls-files", "--others", "--exclude-standard", "-z", "--"],
  ];
  const results = commands.map((args) => git(root, args));
  if (results.some((result) => result.status !== 0))
    return { paths: [], failed: true };
  return {
    paths: [
      ...new Set(
        results
          .flatMap((result) => result.stdout.split("\0"))
          .map((path) => eligiblePath(root, path))
          .filter((path): path is string => path !== null),
      ),
    ],
    failed: false,
  };
}

/**
 * Identify source edits inside the agent's project that this Gruff install cannot check.
 *
 * @param request - The edit event. An empty path list gives no named files to report as outside this install.
 * @returns Paths to report as unchecked. An empty list adds no coverage warning.
 * @param root - install root used to resolve the edit's reported paths and the default agent boundary
 */
export function unattributedPaths(
  root: string,
  request: EditRequest,
): string[] {
  // Use Claude's project boundary when available. An unset or empty value uses the selected root.
  const boundary = resolve(claudeProjectDirectory() || root);
  const { directory, named, unresolved } = namedEdits(root, request);
  // This install cannot establish module support for an unreachable owner.
  const candidates = named.filter((path) => !isTypeScriptModule(path));
  return [
    ...unresolved.filter(
      (path) => supported(path) && !isTypeScriptModule(path),
    ),
    ...new Set(
      candidates.flatMap((path) => {
        // Skip unsupported file types and files already eligible for this install's own checks.
        if (!variant(path) || eligiblePath(root, path, directory) !== null)
          return [];
        const absolute = resolve(directory, path.replaceAll("\\", "/"));
        let base = boundary;
        let selected = absolute;
        const lexicallyInside = beneath(selected, base);
        // A link or a Windows short name may make a file in the agent's project appear to be outside it.
        try {
          const physicalBase = realpathSync.native(base);
          const physicalSelected = physicalPath(directory, patchPath(path));
          base = physicalBase;
          selected = physicalSelected;
        } catch {
          // A removed file cannot be resolved through a link; keep only an already-contained lexical spelling.
          if (!lexicallyInside) return [];
        }
        // Leave files outside the agent's project out of its coverage count.
        if (!beneath(selected, base)) {
          // A path spelled inside the project but linked out is still an unchecked named edit.
          return lexicallyInside && supported(path) ? [absolute] : [];
        }
        const rel = relative(base, selected).replaceAll("\\", "/");
        return enabledSource(base, rel) ? [absolute] : [];
      }),
    ),
  ];
}
