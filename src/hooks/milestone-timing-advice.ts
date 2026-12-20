/**
 * Remind the session owner to start or resume the selected milestone's clock. The hook never changes the clock.
 *
 * Claude and Codex check for local work before a tool runs. Antigravity checks before the model runs, even if it never calls a tool.
 * A saved marker suppresses repeat reminders for the same selection and receipt state.
 */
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

/** Agents whose sessions can select a milestone and receive clock reminders. */
type TimingProvider = "claude" | "codex" | "antigravity";

/** Private per-checkout folder holding each session's selection file and its sent-reminder markers. */
const STATE_DIRECTORY = ".goat-flow/state/milestone-timing";

/** Claude and Codex check these tools for local work before sending a reminder. */
const WORK_TOOLS = new Set([
  "Read",
  "Edit",
  "Write",
  "Grep",
  "Glob",
  "Bash",
  "exec_command",
  "exec",
  "apply_patch",
]);

/** Shell tools count as work only when their command looks like project work, not clock management. */
const SHELL_TOOLS = new Set(["Bash", "exec_command", "exec"]);

/** Session IDs the hosts send; anything else is rejected before it can name a state file. */
const SESSION_PATTERN = /^[A-Za-z0-9_-]{1,128}$/u;

/** Limit how much milestone text the hook reads on each eligible event. */
const MAX_MILESTONE_BYTES = 2 * 1024 * 1024;

/** Hashes a session or receipt identifier for use in a checkout-local filename. */
function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/**
 * Builds the filename key that keeps two providers' sessions separate in the same project.
 *
 * @param provider - agent that owns the session
 * @param session - host session ID; empty or unusual characters are rejected
 * @returns a hex key used in the session's selection and marker filenames
 * @throws When the provider or session ID cannot identify a supported session.
 */
function sessionKey(provider: TimingProvider, session: string): string {
  // An empty or unrecognized session cannot own a saved milestone selection.
  if (
    !["claude", "codex", "antigravity"].includes(provider) ||
    !SESSION_PATTERN.test(session)
  )
    throw new Error("Invalid timing session.");
  return hash(provider + "/" + session);
}

/** Checks whether a relative path points outside the selected checkout. */
function escapesCheckout(relativePath: string): boolean {
  return (
    isAbsolute(relativePath) ||
    relativePath === ".." ||
    relativePath.startsWith(".." + sep)
  );
}

/**
 * Checks each directory between the checkout and the requested path.
 * Writes missing state directories to disk when a user selects a milestone for the first time.
 *
 * @param root - physical checkout root; a symlinked root is refused
 * @param path - directory inside the checkout to verify
 * @param create - only selection creates missing folders. Other calls receive ENOENT if the timing state is absent.
 * @returns the verified directory path
 * @throws When the path leaves the checkout or a directory cannot be created or verified.
 */
function checkedDirectory(root: string, path: string, create = false): string {
  const relativePath = relative(root, path);
  // A redirected root or a path outside it must never receive this checkout's timing state.
  if (realpathSync(root) !== root || escapesCheckout(relativePath))
    throw new Error("Timing path escapes checkout.");
  let current = root;
  // Verify every parent directory before opening or creating state beneath it.
  for (const part of relativePath.split(sep).filter(Boolean)) {
    current = join(current, part);
    // Selecting a first milestone can require creating the project's private timing directory.
    if (create) {
      try {
        mkdirSync(current, { mode: 0o700 });
      } catch (error) {
        // Reuse an existing folder such as `.goat-flow`. A read-only checkout can prevent selection, so let other errors reach the CLI.
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      }
    }
    // A file or symlink in place of a directory makes the saved location unusable.
    if (!lstatSync(current).isDirectory())
      throw new Error("Timing directory is redirected or unavailable.");
  }
  return current;
}

/**
 * Reads a size-limited milestone or selection file after verifying that the opened file is the one it checked.
 *
 * @param path - milestone or selection file to read
 * @param limit - largest accepted size in bytes
 * @returns The file text. An empty selection cannot identify a milestone, and an empty milestone has no status to trigger a reminder.
 * @throws When the file is missing, linked, too large, or replaced before reading.
 */
function readRegularFile(path: string, limit: number): string {
  const before = lstatSync(path);
  // Only ordinary, size-limited files with a single link can supply milestone or selection data.
  if (!before.isFile() || before.nlink !== 1 || before.size > limit)
    throw new Error("Invalid timing file.");
  const fileDescriptor = openSync(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW,
  );
  try {
    const after = fstatSync(fileDescriptor);
    // A file replaced, hard-linked or grown past the limit after the `lstat` check is refused instead of read.
    if (
      !after.isFile() ||
      after.nlink !== 1 ||
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      after.size > limit
    )
      throw new Error("Timing file changed.");
    return readFileSync(fileDescriptor, "utf8");
  } finally {
    closeSync(fileDescriptor);
  }
}

/**
 * Resolves a milestone selected by the user and checks that its path belongs to this project's plans directory.
 *
 * @param root - physical checkout root
 * @param path - milestone path as typed or saved, absolute or relative to the checkout
 * @returns the absolute milestone path
 * @throws When the filename or parent directory cannot identify a local milestone.
 */
function checkedMilestone(root: string, path: string): string {
  const plans = join(root, ".goat-flow", "plans");
  const target = resolve(root, path);
  // Only milestone Markdown files beneath this project's plans directory can be selected.
  if (
    !target.startsWith(plans + sep) ||
    !/^M[0-9].*[.]md$/iu.test(basename(target)) ||
    /[\x00-\x1f\x7f]/u.test(target)
  )
    throw new Error("Select a milestone inside this checkout.");
  checkedDirectory(root, dirname(target));
  return target;
}

/**
 * Writes the milestone selected for this session so the next eligible hook event can inspect its clock.
 *
 * @param root - Physical root of the selected checkout.
 * @param provider - Agent that owns the session.
 * @param session - Provider session ID supplied during selection.
 * @param milestone - Path to the existing milestone, absolute or relative to the checkout.
 * @param mode - explicit selections request a fresh generation. Automatic retries keep a matching binding and its sent markers.
 * @returns Whether a new selection replaced the previous one or an automatic retry kept it.
 * @throws When the milestone cannot be read or the selection cannot be saved.
 */
export function selectTimingMilestone(
  root: string,
  provider: TimingProvider,
  session: string,
  milestone: string,
  mode: "explicit" | "automatic" = "explicit",
): "selected" | "unchanged" {
  const key = sessionKey(provider, session);
  const target = checkedMilestone(root, milestone);
  // Read the milestone once, so a missing, linked or oversized file fails before any selection is saved.
  const content = readRegularFile(target, MAX_MILESTONE_BYTES);
  if (mode === "automatic" && !hasActiveTimingStatus(content))
    throw new Error(
      "Automatic selection requires one active milestone status.",
    );
  const state = checkedDirectory(root, join(root, STATE_DIRECTORY), true);
  const selection = join(state, key + ".json");
  const path = relative(root, target);
  if (mode === "automatic") {
    try {
      const prior = readSelection(readRegularFile(selection, 8192), root);
      if (!prior) throw new Error("Invalid prior timing selection.");
      if (prior.path === path) return "unchanged";
    } catch (error) {
      // A first activation has no file. Preserve an unreadable or redirected binding for manual recovery.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  // A fresh generation ID gives the new selection its own reminder markers, so earlier reminders do not silence it.
  const generation = randomUUID();
  // Write a temp file and rename it into place, so a hook running at the same moment never reads a half-written selection.
  const pendingSelectionPath = join(state, generation + ".tmp");
  writeFileSync(
    pendingSelectionPath,
    JSON.stringify({ root, path, generation }),
    { flag: "wx", mode: 0o600 },
  );
  try {
    renameSync(pendingSelectionPath, selection);
  } catch (error) {
    // A directory named `<session key>.json` can block the rename. Discard the temporary file so `plans time select` can report the error.
    unlinkSync(pendingSelectionPath);
    throw error;
  }
  return "selected";
}

/**
 * Removes this session's saved selection when the user releases a milestone.
 *
 * @param root - Physical root of the selected checkout.
 * @param provider - Agent that owns the selection.
 * @param session - Provider session ID whose selection should be released.
 * @returns Nothing. Releasing a session with no selection is safe.
 * @throws When the session ID is invalid or its selection cannot be removed.
 */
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
    // Releasing a selection twice is harmless. A permissions failure still needs to reach the caller.
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/**
 * Removes this checkout's saved selections and sent-reminder markers when the user disables milestone timing.
 *
 * @param root - Physical root of the project where timing was disabled.
 * @returns Nothing. A checkout with no timing state needs no cleanup.
 * @throws When an existing timing directory cannot be inspected or a timing file cannot be removed.
 */
export function clearTimingSelections(root: string): void {
  let state: string;
  try {
    state = checkedDirectory(root, join(root, STATE_DIRECTORY));
  } catch (error) {
    // Disabling timing before the first selection leaves nothing to clear. Other errors still need to reach the caller.
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  // An opt-out clears saved timing state for all sessions in the selected checkout.
  for (const entry of readdirSync(state, { withFileTypes: true })) {
    // Other files in this directory may belong to the user and are left in place.
    if (
      !entry.isFile() ||
      !/^[0-9a-f]{64}(?:[.]json|-[0-9a-f]{64}[.]sent)$/u.test(entry.name)
    )
      continue;
    try {
      unlinkSync(join(state, entry.name));
    } catch (error) {
      // A session can release its selection during cleanup. Other removal errors still reach the caller.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

/** Claude and Codex supply tool details and a session ID. Antigravity supplies a conversation ID before tool selection. */
interface PreToolInput {
  agent_id?: unknown;
  agent_type?: unknown;
  conversationId?: string;
  hookEventName?: string;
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

/**
 * Reads the visible Timing Receipt section of the milestone, ignoring Markdown examples.
 *
 * @param content - full milestone Markdown
 * @returns The receipt text. A missing section (null) can trigger a start reminder, while an empty section stays silent.
 * @throws When multiple receipt headings make the active receipt ambiguous.
 */
function receiptBody(content: string): string | null {
  const masked = maskNonRenderedMarkdown(content);
  const headings = Array.from(
    masked.matchAll(/^ {0,3}##[ \t]+Timing Receipt(?:[ \t]+#+)?[ \t]*$/gimu),
  );
  // A milestone without a receipt may need its first clock reminder.
  if (!headings.length) return null;
  const heading = headings[0];
  // Two visible receipt headings leave the hook unable to pick the user's current clock.
  if (headings.length !== 1 || !heading)
    throw new Error("Ambiguous Timing Receipt.");
  const start = heading.index + heading[0].length;
  // The receipt ends at the next level-two heading, or at the end of the file.
  const end = masked.slice(start).search(/^ {0,3}##(?:[ \t]+|$)/mu);
  return content.slice(start, end < 0 ? content.length : start + end).trim();
}

/** Match the clock's Start rule for both automatic selection and reminder delivery. */
function hasActiveTimingStatus(content: string): boolean {
  const statuses = readRenderedMarkdownFieldValues(content, "Status");
  return (
    statuses.length === 1 &&
    ["in-progress", "testing-gate"].includes(statuses[0]?.toLowerCase() ?? "")
  );
}

/**
 * Identifies a missing or paused receipt for reminders on a milestone that is still in progress.
 *
 * @param content - full milestone Markdown
 * @returns A key shared by events that see the same receipt state, or null when no reminder applies.
 * @throws When multiple visible receipt headings prevent the hook from choosing a clock. The session continues without a reminder.
 */
function receiptEpisode(content: string): string | null {
  if (!hasActiveTimingStatus(content)) return null;
  const body = receiptBody(content);
  // Without a receipt heading, the hook can suggest starting the clock. An empty heading alone does not count.
  if (body === null) return "missing";
  const warnings: string[] = [];
  const receipt = parseTimingReceiptMarkdown(body, warnings);
  // A malformed receipt, running clock, or open segment cannot produce a paused-clock reminder.
  if (
    warnings.length ||
    receipt?.state !== "paused" ||
    receipt.segments.some((segment) => segment.state === "open")
  )
    return null;
  // The key changes whenever a segment is added, so each new pause earns one fresh reminder.
  return "paused-" + hash(JSON.stringify(receipt.segments));
}

/**
 * Checks whether a saved selection still identifies a milestone in this checkout.
 *
 * @param bytes - saved selection JSON. An empty file cannot identify a session's milestone and fails parsing.
 * @param root - physical checkout root the selection must name
 * @returns The milestone path and selection ID, or null when the saved fields do not match the checkout.
 * @throws When the saved selection is unreadable as JSON.
 */
function readSelection(
  bytes: string,
  root: string,
): { path: string; generation: string } | null {
  const binding = JSON.parse(bytes) as {
    root?: unknown;
    path?: unknown;
    generation?: unknown;
  } | null;
  // An invalid selection or a selection from another checkout cannot direct this session.
  if (
    binding?.root !== root ||
    typeof binding.path !== "string" ||
    typeof binding.generation !== "string" ||
    !/^[a-f0-9-]{36}$/u.test(binding.generation)
  )
    return null;
  return { path: binding.path, generation: binding.generation };
}

/** Recognizes shell commands that can count as project work and excludes commands that manage the clock. */
function isWorkCommand(command: unknown): boolean {
  // Managing the timer should never prompt the user to start it again.
  if (typeof command !== "string" || /\bplans[ \t]+time\b/iu.test(command))
    return false;
  // Only common read, build and test commands count as work; anything else leaves the clock quiet.
  return /(?:^|[;&|][ \t]*)(?:cat|rg|grep|ls|git|sed|head|tail|find|npm|npx|pnpm|yarn|node|python3?|pytest|cargo|go|make|cmake|tsc|shellcheck|bash|sh|Get-Content|Get-ChildItem)(?:[ \t]|$)/iu.test(
    command.trim(),
  );
}

/**
 * Checks whether a tool target belongs to this checkout, including a file the user is about to create.
 *
 * @param root - physical checkout root
 * @param path - absolute tool target or working directory
 * @returns false for a path outside the checkout, behind a symlink, or inside a nested repository
 */
function isCheckoutWorkPath(root: string, path: string): boolean {
  const relativePath = relative(root, path);
  // Work outside this checkout belongs to a different project.
  if (escapesCheckout(relativePath)) return false;
  let current = root;
  // Walk existing parents to catch links and nested checkouts before attributing the work.
  for (const part of relativePath.split(sep).filter(Boolean)) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    // An editor can create a new file, so only its existing parents need checking.
    if (!entry) break;
    // A symlink can send a tool into a different project.
    if (entry.isSymbolicLink()) return false;
    // A nested repository or worktree owns the files beneath it.
    if (
      entry.isDirectory() &&
      lstatSync(join(current, ".git"), { throwIfNoEntry: false })
    )
      return false;
  }
  return true;
}

/**
 * Checks the tool's working directory and target before attributing work to the selected milestone.
 *
 * @param root - physical checkout root
 * @param workdir - the host's reported working directory for this tool call
 * @param input - host event. Without tool details, only a file tool can qualify based on the working directory alone.
 * @returns true when the call works inside this checkout on something that counts as project work
 * @throws When the working directory is missing, outside the checkout or reached through a symlink. The session then continues without advice.
 */
function isLocalWorkCall(
  root: string,
  workdir: string,
  input: PreToolInput,
): boolean {
  const cwd = checkedDirectory(root, resolve(workdir));
  // Working from a nested checkout must not prompt for the outer project's milestone.
  if (!isCheckoutWorkPath(root, cwd)) return false;
  // Without tool details, a file call uses the working directory alone. A shell call still needs a recognizable command.
  const tool = input.tool_input ?? {};
  const operand = tool.file_path ?? tool.path ?? tool.workdir;
  // A tool can run here while explicitly targeting a different checkout.
  if (
    typeof operand === "string" &&
    !isCheckoutWorkPath(root, resolve(cwd, operand))
  )
    return false;
  // File tools always count as work here; a shell call counts only when its command looks like project work.
  return (
    !SHELL_TOOLS.has(input.tool_name ?? "") ||
    isWorkCommand(tool.command ?? tool.cmd)
  );
}

/** Check for a reminder when Antigravity starts a turn, before it chooses a tool. Null leaves the turn uninterrupted. */
function invocationAdvice(root: string, input: PreToolInput): string | null {
  // An Antigravity event without a conversation or working directory cannot identify which session to remind.
  if (
    input.hookEventName !== "PreInvocation" ||
    typeof input.conversationId !== "string" ||
    typeof input.cwd !== "string" ||
    !input.cwd
  )
    return null;
  const cwd = checkedDirectory(root, resolve(input.cwd));
  // Working from a nested repository or linked worktree must not spend the outer project's reminder.
  if (!isCheckoutWorkPath(root, cwd)) return null;
  return claimTimingAdvice(root, "antigravity", input.conversationId);
}

/** Claude sets agent_type for an owner started with --agent. Codex can send it alone for a child. */
function isDelegatedCall(
  provider: TimingProvider,
  input: PreToolInput,
): boolean {
  return "agent_id" in input || (provider === "codex" && "agent_type" in input);
}

/**
 * Check whether the selected milestone needs a reminder and claim it for this session.
 * Antigravity's PreInvocation event arrives before tool selection, so only the other providers can filter by tool and target.
 *
 * @param root - Physical root of the project where the hook is installed.
 * @param provider - Agent sending the event.
 * @param input - Host event with the working directory and session or conversation ID. Missing identity or directory leaves the hook silent.
 * @returns Clock advice for the host, or null when the event has no applicable reminder.
 */
export function preToolTimingAdvice(
  root: string,
  provider: TimingProvider,
  input: PreToolInput,
): string | null {
  try {
    // Antigravity can start a turn without calling a tool, so check the conversation before the model runs.
    if (provider === "antigravity") return invocationAdvice(root, input);
    if (isDelegatedCall(provider, input)) return null;
    // Only supported pre-tool events with a working directory and session can produce advice.
    if (
      input.hook_event_name !== "PreToolUse" ||
      !input.cwd ||
      !input.session_id ||
      !WORK_TOOLS.has(input.tool_name ?? "")
    )
      return null;
    // An unrelated command or a different project's file leaves the selected clock quiet.
    if (!isLocalWorkCall(root, input.cwd, input)) return null;
    return claimTimingAdvice(root, provider, input.session_id);
  } catch {
    // A session may have no saved selection (ENOENT), or another event may have claimed the reminder (EEXIST).
    // Timing advice is optional. The agent can continue even when the hook cannot read or save state.
    return null;
  }
}

/**
 * Writes a marker file for the current selection so later calls do not repeat the same clock reminder.
 *
 * @param root - physical checkout root
 * @param provider - agent that owns the selection
 * @param session - host session ID that selected the milestone
 * @returns A command for the selected milestone, or null if its receipt or selection no longer needs a reminder.
 * @throws When the selection or milestone cannot be read or checked, or this reminder's marker already exists (EEXIST).
 */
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
  // A stale or malformed selection leaves this session without a reminder target.
  if (!binding) return null;
  const path = checkedMilestone(root, binding.path);
  const episode = receiptEpisode(readRegularFile(path, MAX_MILESTONE_BYTES));
  // A running or ineligible milestone needs no clock reminder.
  if (!episode) return null;
  const marker = join(
    state,
    key + "-" + hash(binding.generation + "/" + episode) + ".sent",
  );
  // Opening with `wx` lets only the first eligible event claim this reminder, even if two events arrive together.
  writeFileSync(marker, "", { flag: "wx", mode: 0o600 });
  // If the user chose another milestone during this check, drop the old reminder. The new selection has its own marker.
  if (readRegularFile(selection, 8192) !== selectedBytes) return null;
  // Single-quote the path for a POSIX shell, so a milestone name with spaces or quotes stays one argument.
  const quotedPath = "'" + path.replaceAll("'", "'\\''") + "'";
  return (
    "Start the selected milestone clock before work. For product work, run goat-flow plans time start " +
    quotedPath +
    " --category product. For verification, use --category proof. For administration, use --category other."
  );
}
