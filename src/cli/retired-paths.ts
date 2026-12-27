/**
 * Files an earlier goat-flow release installed and the current package no longer ships, measured from real projects' install records.
 *
 * A name here never authorizes deletion by itself.
 * Install deletes a file only when its bytes match the project's own record or `--force-path` names it, and forgets the record once the file is gone.
 */
import { load } from "js-yaml";
import type { ReadonlyFS } from "./types.js";

const HOOKS = ".goat-flow/hooks";
const PLAYBOOKS = ".goat-flow/skill-docs/playbooks";
const PLAYBOOK_INDEX = `${PLAYBOOKS}/README.md`;

/**
 * Each Bash runtime file with its direct replacement. Combined policy tests need separate local and framework commands.
 */
const RETIRED_RUNTIME: readonly (readonly [string, string | null])[] = [
  ["deny-dangerous.sh", `node ${HOOKS}/deny-dangerous.mjs`],
  ["deny-git-mutations.sh", `node ${HOOKS}/deny-git-mutations.mjs`],
  ["post-turn-safety.sh", `node ${HOOKS}/post-turn-safety.mjs`],
  ["gruff-code-quality.sh", `node ${HOOKS}/gruff-code-quality.mjs`],
  ["run-with-bash.mjs", `${HOOKS}/run-hook.mjs`],
  ["deny-dangerous/guard-runtime.sh", null],
  ["deny-dangerous/patterns-shell.sh", null],
  ["deny-dangerous/patterns-paths.sh", null],
  ["deny-dangerous/patterns-writes.sh", null],
  ["deny-dangerous/deny-dangerous-self-test.sh", null],
];

/** The optional reminder has no replacement. The owner still controls the clock. */
export const RETIRED_TIMING_PATHS: readonly string[] = [
  `${HOOKS}/milestone-timing.mjs`,
  `${HOOKS}/milestone-timing-state.mjs`,
];

/** Install removes matching copies once no provider still runs them. */
export const RETIRED_RUNTIME_PATHS: readonly string[] = [
  ...RETIRED_RUNTIME.map(([name]) => `${HOOKS}/${name}`),
  ...RETIRED_TIMING_PATHS,
];

/** Each old playbook path mapped to the playbook that replaced it. */
export const RENAMED_PLAYBOOKS: ReadonlyMap<string, string> = new Map([
  [
    `${PLAYBOOKS}/writing-for-agents.md`,
    `${PLAYBOOKS}/writing-agent-facing-instructions.md`,
  ],
  [
    `${PLAYBOOKS}/writing-style.md`,
    `${PLAYBOOKS}/writing-human-facing-prose.md`,
  ],
  // Two guides became one, so both old copies point at it.
  [
    `${PLAYBOOKS}/writing-sentence-diagnostics.md`,
    `${PLAYBOOKS}/writing-diagnostics.md`,
  ],
  [
    `${PLAYBOOKS}/writing-structure-diagnostics.md`,
    `${PLAYBOOKS}/writing-diagnostics.md`,
  ],
  // This one only helped goat-flow's own maintainers. The index tells a project how to add its own playbook.
  [`${PLAYBOOKS}/skill-playbook-authoring-sync.md`, PLAYBOOK_INDEX],
]);

/** Every retired path whose file install may delete and whose record it forgets. */
export const RETIRED_PATHS: readonly string[] = [
  ...RETIRED_RUNTIME_PATHS,
  ...RENAMED_PLAYBOOKS.keys(),
];

/**
 * Decide whether an old playbook's YAML frontmatter marks it user-owned, which opts it out of cleanup. Ownership text in the body,
 * or frontmatter that does not parse, does not count.
 * Error behavior: never throws; a YAML parse error returns false.
 *
 * @param content - complete playbook text
 * @returns true only for a top-level `goat-flow-ownership: user-owned` frontmatter value
 */
export function isUserOwnedPlaybook(content: string): boolean {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(content);
  let metadata: unknown;
  try {
    metadata = load(frontmatter?.[1] ?? "");
  } catch {
    // Unparsable frontmatter claims nothing, so the copy is treated as goat-flow's.
    return false;
  }
  return Boolean(
    metadata &&
    typeof metadata === "object" &&
    "goat-flow-ownership" in metadata &&
    metadata["goat-flow-ownership"] === "user-owned",
  );
}

/**
 * Explain what a kept old file means and how to finish removing it.
 *
 * @param path - retired path install kept because it is edited, unrecorded or linked
 * @param isRegularFile - false for a symlink or unreadable path, which `--force-path` cannot delete
 * @returns one sentence for install output, the closing summary and the preview
 */
export function keptRetiredFileAdvice(
  path: string,
  isRegularFile: boolean,
): string {
  const replacement = RENAMED_PLAYBOOKS.get(path);
  // A renamed playbook points at its replacement; a retired hook file has none, because the Node hooks replaced the whole runtime.
  // The next upgrade overwrites the replacement too, so edits belong in a playbook that the project owns.
  const consequence = replacement
    ? `it will not be updated. Use ${replacement} instead. Save needed edits as your own playbook, as ${PLAYBOOK_INDEX} explains`
    : "it no longer runs, is not registered and will not be updated. Carry over needed edits";
  // Install never deletes a linked or unreadable path, so only a regular file can be finished with --force-path.
  return isRegularFile
    ? `${consequence}, then delete it or rerun install with --force-path ${path}`
    : `${consequence}, then delete it yourself; install never deletes a linked or unreadable path`;
}

/** One line in a project file that calls a retired path. */
export interface RetiredPathReference {
  /** 1-based line number */
  line: number;
  /** the retired path, option or glob as written, without a leading `./` */
  token: string;
  /** the command or path to use instead; null when nothing replaces it, and `note` says what to do */
  replacement: string | null;
  /** a full sentence for a reference with no replacement; null when `replacement` is set */
  note: string | null;
}

/** What to use instead of one retired reference: a command or path, or a sentence saying why none exists. */
type RetiredReplacement = Pick<RetiredPathReference, "replacement" | "note">;

const RETIRED_COMMAND =
  /(?<![\w./-])(?:\.\/)?(\.goat-flow\/(?:hooks|skill-docs\/playbooks)\/[\w.*/-]*[\w*])["']?(?:[ \t]+(--(?:self-test(?:=(?:smoke|full))?|check))(?![\w-]))?/gu;
const GLOB_NOTE =
  "This glob targets retired Bash hooks. To check the Node hooks, use `.goat-flow/hooks/**/*.mjs`.";
const INTERNAL_NOTE =
  "This file was an internal part of the retired Bash runtime and has no direct replacement; remove the call.";

/**
 * Explain how to replace a full policy check when the installed corpus only supports smoke tests.
 *
 * @param script - normalized hook path without its extension
 * @param option - original self-test or check option, if present
 * @returns local and framework commands, or null if the caller can keep its option
 */
export function retiredPolicyTestAdvice(
  script: string,
  option?: string,
): string | null {
  const combined =
    script === `${HOOKS}/deny-dangerous/deny-dangerous-self-test`;
  if (!combined && option !== "--self-test" && option !== "--self-test=full")
    return null;
  const policy =
    /^(\.\/)?\.goat-flow\/hooks\/(deny-dangerous|deny-git-mutations)$/u.exec(
      script,
    );
  if (!combined && !policy) return null;
  const names = policy ? [policy[2]] : ["deny-dangerous", "deny-git-mutations"];
  // Give each entrypoint its own copyable command, including for the former combined suite.
  const commands = (root: string, mode: string) =>
    names
      .map((name) => `\`node ${root}/${name}.mjs --self-test=${mode}\``)
      .join(" and ");
  return `Run ${commands((policy?.[1] ?? "") + HOOKS, "smoke")} locally. For full coverage, run ${commands("workflow/hooks", "full")} in a framework checkout.`;
}

/**
 * Only the installed policy hooks lost full self-tests. The framework still supports them.
 *
 * @param line - one script, workflow or instruction line
 * @returns unsupported commands and their replacements, without the surrounding text
 */
export function installedFullTests(line: string) {
  // In package.json scripts, quotes around the hook or its project directory are escaped.
  const command = line.replaceAll('\\"', '"');
  // The launcher accepts one --root before or after the mode, including a quoted directory.
  const matches = command.matchAll(
    /(?:^|[\s`"'])((?:\.\/)?\.goat-flow[\\/]hooks[\\/](?:deny-dangerous|deny-git-mutations))\.mjs["']?[ \t]+(?:--root(?:=|[ \t]+)(?:"[^"]+"|'[^']+'|[^\s"';|&]+)[ \t]+)?(--self-test(?:=full)?)(?=$|[\s`"';|&).,])/gu,
  );
  const tests = [];
  for (const [, path, option] of matches) {
    if (!path || !option) continue;
    const script = path.replaceAll("\\", "/");
    const note = retiredPolicyTestAdvice(script, option);
    if (note) tests.push({ token: `${script}.mjs ${option}`, note });
  }
  return tests;
}

/**
 * Say what replaces one retired path, keeping a self-test or check option when supported.
 *
 * @param path - retired path from the shared table
 * @param option - `--self-test`, `--self-test=smoke|full` or `--check` written after the path, when present
 * @returns the replacement command or path, or a note when an internal runtime file has none
 */
function replacementFor(
  path: string,
  option: string | undefined,
): RetiredReplacement {
  if (RETIRED_TIMING_PATHS.includes(path))
    return {
      replacement: null,
      note: "Remove the retired reminder call. Use goat-flow plans time to manage the clock.",
    };
  const playbook = RENAMED_PLAYBOOKS.get(path);
  // A renamed playbook is replaced by the playbook that took its content.
  if (playbook) return { replacement: playbook, note: null };
  const note = retiredPolicyTestAdvice(path.replace(/\.sh$/u, ""), option);
  if (note) return { replacement: null, note };
  const runtime =
    RETIRED_RUNTIME.find(([name]) => `${HOOKS}/${name}` === path)?.[1] ?? null;
  // Internal runtime files had no callers of their own in a supported setup, so the advice is to remove the call.
  if (runtime === null) return { replacement: null, note: INTERNAL_NOTE };
  const keepsOption = option !== undefined && runtime.startsWith("node ");
  return {
    replacement: keepsOption ? `${runtime} ${option}` : runtime,
    note: null,
  };
}

/**
 * Find retired paths and full self-tests that no longer run in installed projects.
 * Report a hook glob when it covers the retired inventory and has no matches outside it.
 * Skip a guide the project marked as its own: install keeps that file, so the line still works.
 *
 * @param text - complete file text
 * @param includeBarePlaybookNames - true for instruction files, where agents are told to read a playbook by name alone
 * @param fs - project filesystem used to find local hook globs and guides the project owns
 * @returns references in line order; empty when the file calls no retired path
 */
export function findRetiredPathReferences(
  text: string,
  includeBarePlaybookNames: boolean,
  fs: Pick<ReadonlyFS, "glob" | "readFile">,
): RetiredPathReference[] {
  const references: RetiredPathReference[] = [];
  for (const [index, raw] of text.split(/\r?\n/u).entries()) {
    const found = retiredReferencesOnLine(raw, includeBarePlaybookNames, fs);
    // Each reference keeps its line so the report points the user at the exact place to change.
    for (const reference of found) {
      if (namesProjectOwnedPlaybook(reference.token, fs)) continue;
      references.push({ line: index + 1, ...reference });
    }
  }
  return references;
}

/** Check whether a reference names an old playbook that the project keeps as its own. */
function namesProjectOwnedPlaybook(
  token: string,
  fs: Pick<ReadonlyFS, "readFile">,
): boolean {
  // Instruction files can name a guide by file name alone, so match the end of the path.
  const path = [...RENAMED_PLAYBOOKS.keys()].find(
    (oldPath) => oldPath === token || oldPath.endsWith(`/${token}`),
  );
  return path !== undefined && isUserOwnedPlaybook(fs.readFile(path) ?? "");
}

/** List the retired paths, globs and bare playbook names one line calls, each with its replacement. */
function retiredReferencesOnLine(
  line: string,
  includeBarePlaybookNames: boolean,
  fs: Pick<ReadonlyFS, "glob">,
): (RetiredReplacement & { token: string })[] {
  const found: (RetiredReplacement & { token: string })[] = [];
  for (const test of installedFullTests(line))
    found.push({ ...test, replacement: null });
  for (const [, path, option] of line.matchAll(RETIRED_COMMAND)) {
    // The pattern always captures a path; this guard only narrows the type.
    if (path === undefined) continue;
    if (isRetiredHookGlob(path, fs))
      found.push({ token: path, replacement: null, note: GLOB_NOTE });
    else if (RETIRED_PATHS.includes(path))
      found.push({ token: path, ...replacementFor(path, option) });
  }
  // Mask full paths so bare names elsewhere on the same line remain visible.
  if (includeBarePlaybookNames)
    found.push(...barePlaybookReferences(line.replace(RETIRED_COMMAND, " ")));
  return found;
}

/** Use the project's glob results to protect callers of local shell files. */
function isRetiredHookGlob(
  path: string,
  fs: Pick<ReadonlyFS, "glob">,
): boolean {
  if (
    !path.startsWith(`${HOOKS}/`) ||
    !path.endsWith(".sh") ||
    !path.includes("*")
  )
    return false;
  // Collapse each run of `*` that is not a `**/` segment into one, so `************x.sh` cannot backtrack for minutes.
  const glob = path
    .replace(/\*+(?!\/)/gu, "*")
    .split(/(\*\*\/|\*)/u)
    .map((part) => {
      if (part === "**/") return "(?:[^/]+/)*";
      if (part === "*") return "[^/]*";
      return part.replaceAll(".", "\\.");
    })
    .join("");
  const pattern = new RegExp(`^${glob}$`, "u");
  return (
    RETIRED_RUNTIME_PATHS.some((retired) => pattern.test(retired)) &&
    fs.glob(path).every((match) => RETIRED_RUNTIME_PATHS.includes(match))
  );
}

/** List each renamed playbook a line names by file name alone, with the playbook that replaced it. */
function barePlaybookReferences(
  line: string,
): (RetiredReplacement & { token: string })[] {
  return [...RENAMED_PLAYBOOKS]
    .map(([oldPath, newPath]) => ({
      token: oldPath.slice(PLAYBOOKS.length + 1),
      replacement: newPath,
      note: null,
    }))
    .filter(({ token }) =>
      new RegExp(
        `(?<![\\w./-])${token.replaceAll(".", "\\.")}(?![\\w/-]|\\.[\\w])`,
        "u",
      ).test(line),
    );
}

/** A shell script: a `.sh`, `.bash`, `.zsh` or `.ps1` file, or a file named without an extension, as executables often are. */
const SHELL_SCRIPT = /(?:^|\/)[^/.]+$|\.(?:sh|bash|zsh|ps1)$/u;
/** A GitHub Actions workflow definition. */
const WORKFLOW_FILE = /\.ya?ml$/u;

/**
 * List the project files that can call a retired path: `package.json`, shell scripts under `scripts/` and workflow files under
 * `.github/workflows/`. Learning-loop entries and documentation prose are not callers. Source files such as `.mjs` are skipped too,
 * because a path inside a string literal there is as often test data as a command.
 * The list is sorted, so the report order is stable.
 *
 * @param fs - read-only project filesystem
 * @returns sorted project-relative paths that exist; empty when the project has none of them
 */
export function retiredPathCallerFiles(fs: ReadonlyFS): string[] {
  const files = fs.exists("package.json") ? ["package.json"] : [];
  // Walk each caller folder a few levels deep; deeper trees are generated or vendored, not project scripts.
  files.push(
    ...listFilesUnder(fs, "scripts", 4).filter((path) =>
      SHELL_SCRIPT.test(path),
    ),
    ...listFilesUnder(fs, ".github/workflows", 2).filter((path) =>
      WORKFLOW_FILE.test(path),
    ),
  );
  return files.sort();
}

/** Recursively list the files below one folder, skipping dependency folders and stopping at the given depth. */
function listFilesUnder(
  fs: ReadonlyFS,
  folder: string,
  depth: number,
): string[] {
  // A missing or unreadable folder, or one past the depth limit, contributes nothing.
  if (depth === 0 || !fs.isReadableDirectory(folder)) return [];
  return fs.listDir(folder).flatMap((name) => {
    const path = `${folder}/${name}`;
    // Installed dependencies are not the project's own callers.
    if (name === "node_modules") return [];
    return fs.isReadableDirectory(path)
      ? listFilesUnder(fs, path, depth - 1)
      : [path];
  });
}
