/** Checkout-local opt-in selections and once-per-receipt pre-tool advice. */
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  readdirSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { parseTimingReceiptMarkdown } from "../cli/plans-time-receipt.js";
import {
  maskNonRenderedMarkdown,
  readRenderedMarkdownFieldValues,
} from "../cli/rendered-markdown.js";

type TimingProvider = "claude" | "codex";
const STATE_DIRECTORY = ".goat-flow/state/milestone-timing";
const WORK_TOOLS = new Set([
  "Read",
  "Edit",
  "Write",
  "MultiEdit",
  "Grep",
  "Glob",
  "Bash",
  "exec_command",
  "exec",
  "apply_patch",
]);
const SHELL_TOOLS = new Set(["Bash", "exec_command", "exec"]);
const SESSION_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;
const MAX_MILESTONE_BYTES = 2 * 1024 * 1024;

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function sessionKey(provider: TimingProvider, session: string): string {
  if (!["claude", "codex"].includes(provider) || !SESSION_PATTERN.test(session))
    throw new Error("Invalid timing session.");
  return hash(provider + "/" + session);
}

/** Relative paths across a volume or above the selected checkout have no local authority. */
function escapesCheckout(rel: string): boolean {
  return isAbsolute(rel) || rel === ".." || rel.startsWith(".." + sep);
}

/** Verify each directory before using it, including checkout-local state owned by the hook. */
function checkedDirectory(root: string, path: string, create = false): string {
  const rel = relative(root, path);
  if (realpathSync(root) !== root || escapesCheckout(rel))
    throw new Error("Timing path escapes checkout.");
  let current = root;
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    if (create) {
      try {
        mkdirSync(current, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    if (!lstatSync(current).isDirectory())
      throw new Error("Timing directory is redirected or unavailable.");
  }
  return current;
}

function readRegularFile(path: string, limit: number): string {
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1 || before.size > limit)
    throw new Error("Invalid timing file.");
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const after = fstatSync(fd);
    if (
      !after.isFile() ||
      after.nlink !== 1 ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      after.size > limit
    )
      throw new Error("Timing file changed.");
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function checkedMilestone(root: string, path: string): string {
  const plans = join(root, ".goat-flow", "plans");
  const target = resolve(root, path);
  if (
    !target.startsWith(plans + sep) ||
    !/^M[0-9].*[.]md$/iu.test(basename(target)) ||
    /[\x00-\x1f\x7f]/u.test(target)
  )
    throw new Error("Select a milestone inside this checkout.");
  checkedDirectory(root, dirname(target));
  return target;
}

/** Replace the selection atomically so callbacks see one complete generation. */
export function selectTimingMilestone(
  root: string,
  provider: TimingProvider,
  session: string,
  milestone: string,
): void {
  const key = sessionKey(provider, session);
  const target = checkedMilestone(root, milestone);
  readRegularFile(target, MAX_MILESTONE_BYTES);
  const state = checkedDirectory(root, join(root, STATE_DIRECTORY), true);
  const generation = randomUUID();
  const temp = join(state, generation + ".tmp");
  writeFileSync(
    temp,
    JSON.stringify({ root, path: relative(root, target), generation }),
    { flag: "wx", mode: 0o600 },
  );
  try {
    renameSync(temp, join(state, key + ".json"));
  } catch (error) {
    unlinkSync(temp);
    throw error;
  }
}

/** Release a checkout/session binding without modifying the user’s milestone. */
export function releaseTimingMilestone(
  root: string,
  provider: TimingProvider,
  session: string,
): void {
  const key = sessionKey(provider, session);
  try {
    const state = checkedDirectory(root, join(root, STATE_DIRECTORY));
    unlinkSync(join(state, key + ".json"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Remove only timing-owned bindings and episode markers after an admitted opt-out. */
export function clearTimingSelections(root: string): void {
  let state: string;
  try {
    state = checkedDirectory(root, join(root, STATE_DIRECTORY));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  for (const entry of readdirSync(state, { withFileTypes: true })) {
    if (
      !entry.isFile() ||
      !/^[0-9a-f]{64}(?:[.]json|-[0-9a-f]{64}[.]sent)$/u.test(entry.name)
    )
      continue;
    try {
      unlinkSync(join(state, entry.name));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

interface PreToolInput {
  cwd?: string;
  session_id?: string;
  hook_event_name?: string;
  tool_name?: string;
  tool_input?: {
    cmd?: string;
    command?: string;
    file_path?: string;
    path?: string;
    workdir?: string;
  };
}

/** Locate a rendered receipt without interpreting examples as live state. */
function receiptBody(content: string): string | null {
  const masked = maskNonRenderedMarkdown(content);
  const headings = Array.from(
    masked.matchAll(/^ {0,3}##[ \t]+Timing Receipt(?:[ \t]+#+)?[ \t]*$/gimu),
  );
  if (!headings.length) return null;
  const heading = headings[0];
  if (headings.length !== 1 || !heading)
    throw new Error("Ambiguous Timing Receipt.");
  const start = heading.index + heading[0].length;
  const end = masked.slice(start).search(/^ {0,3}##(?:[ \t]+|$)/mu);
  return content.slice(start, end < 0 ? content.length : start + end).trim();
}

function receiptEpisode(content: string): string | null {
  const statuses = readRenderedMarkdownFieldValues(content, "Status");
  if (
    statuses.length !== 1 ||
    !["in-progress", "testing-gate"].includes(statuses[0]?.toLowerCase() ?? "")
  )
    return null;
  const body = receiptBody(content);
  if (body === null) return "missing";
  const warnings: string[] = [];
  const receipt = parseTimingReceiptMarkdown(body, warnings);
  if (
    warnings.length ||
    receipt?.state !== "paused" ||
    receipt.segments.some((segment) => segment.state === "open")
  )
    return null;
  return "paused-" + hash(JSON.stringify(receipt.segments));
}

/** Validate local binding data before it is used to resolve a path or allocate a marker. */
function readSelection(
  bytes: string,
  root: string,
): { path: string; generation: string } | null {
  const binding = JSON.parse(bytes) as {
    root?: unknown;
    path?: unknown;
    generation?: unknown;
  } | null;
  if (
    binding?.root !== root ||
    typeof binding.path !== "string" ||
    typeof binding.generation !== "string" ||
    !/^[a-f0-9-]{36}$/u.test(binding.generation)
  )
    return null;
  return { path: binding.path, generation: binding.generation };
}

function isWorkCommand(command: unknown): boolean {
  if (typeof command !== "string" || /\bplans[ \t]+time\b/iu.test(command))
    return false;
  return /(?:^|[;&|][ \t]*)(?:cat|rg|grep|ls|git|sed|head|tail|find|npm|npx|pnpm|yarn|node|python3?|pytest|cargo|go|make|cmake|tsc|shellcheck|bash|sh|Get-Content|Get-ChildItem)(?:[ \t]|$)/iu.test(
    command.trim(),
  );
}

/** A nested repository or worktree owns its files even when its path is below the bound root. */
function isCheckoutWorkPath(root: string, path: string): boolean {
  const rel = relative(root, path);
  if (escapesCheckout(rel)) return false;
  let current = root;
  for (const part of rel.split(sep).filter(Boolean)) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break; // A Write may name a file that does not exist yet.
    if (entry.isSymbolicLink()) return false;
    if (
      entry.isDirectory() &&
      lstatSync(join(current, ".git"), { throwIfNoEntry: false })
    )
      return false;
  }
  return true;
}

function isLocalWorkCall(
  root: string,
  workdir: string,
  input: PreToolInput,
): boolean {
  const cwd = checkedDirectory(root, resolve(workdir));
  if (!isCheckoutWorkPath(root, cwd)) return false;
  const tool = input.tool_input ?? {};
  const operand = tool.file_path ?? tool.path ?? tool.workdir;
  if (
    typeof operand === "string" &&
    !isCheckoutWorkPath(root, resolve(cwd, operand))
  )
    return false;
  return (
    !SHELL_TOOLS.has(input.tool_name ?? "") ||
    isWorkCommand(tool.command ?? tool.cmd)
  );
}

/** Return context once for an eligible work call. Invalid or absent state never grants or denies permission. */
export function preToolTimingAdvice(
  root: string,
  provider: TimingProvider,
  input: PreToolInput,
): string | null {
  try {
    if (
      input.hook_event_name !== "PreToolUse" ||
      !input.cwd ||
      !input.session_id ||
      !WORK_TOOLS.has(input.tool_name ?? "")
    )
      return null;
    if (!isLocalWorkCall(root, input.cwd, input)) return null;
    return claimTimingAdvice(root, provider, input.session_id);
  } catch {
    // A concurrent duplicate or an unreadable selection is silent. Tool policy owns admission.
    return null;
  }
}

/** Claim the selected receipt episode before returning advice to the current host. */
function claimTimingAdvice(
  root: string,
  provider: TimingProvider,
  session: string,
): string | null {
  const state = checkedDirectory(root, join(root, STATE_DIRECTORY));
  const key = sessionKey(provider, session);
  const selection = join(state, key + ".json");
  const selectedBytes = readRegularFile(selection, 8192);
  const binding = readSelection(selectedBytes, root);
  if (!binding) return null;
  const path = checkedMilestone(root, binding.path);
  const episode = receiptEpisode(readRegularFile(path, MAX_MILESTONE_BYTES));
  if (!episode) return null;
  const marker = join(
    state,
    key + "-" + hash(binding.generation + "/" + episode) + ".sent",
  );
  writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  if (readRegularFile(selection, 8192) !== selectedBytes) return null;
  const quotedPath = "'" + path.replaceAll("'", "'\\''") + "'";
  return (
    "Start the selected milestone clock before work. For product work, run goat-flow plans time start " +
    quotedPath +
    " --category product. For verification, use --category proof. For administration, use --category other."
  );
}
