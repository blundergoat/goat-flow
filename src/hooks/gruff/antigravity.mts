/** Antigravity accepts only {} after an edit. Defer the scan to its next model invocation. */
import { createHash, randomUUID } from "node:crypto";
import {
  accessSync,
  constants,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isEdit, type EditRequest } from "./scope.mjs";

const expiryMs = 10 * 60_000;
const maxMarkerBytes = 16_384;
const marker = /^[a-f0-9]{64}-[a-f0-9-]{36}\.json$/u;

/**
 * Create the queue inside this checkout, refusing redirected parents before descending into them.
 *
 * Writes any missing queue directories under the resolved checkout.
 *
 * @param root - checkout whose portable queue records successful edits
 * @returns the physical local queue path
 * @throws when the root cannot be resolved or a queue component cannot be created or is not a directory
 */
function queueDirectory(root: string): string {
  let path = realpathSync(root);
  for (const part of [".goat-flow", "state", "gruff-antigravity"]) {
    path = join(path, part);
    mkdirSync(path, { recursive: true, mode: 0o700 });
    const entry = lstatSync(path);
    if (!entry.isDirectory()) throw new Error("Invalid Gruff queue directory");
  }
  return path;
}

/**
 * Claim a marker once. An empty list means the edit could not supply paths.
 * A null result belongs to another invocation or an expired edit and needs no warning.
 *
 * Mutates the filesystem by renaming the marker to claim it and removing the claim afterward.
 *
 * @param directory - queue that contains the marker and claim
 * @param file - existing marker path
 * @param expired - whether to discard an old marker even if its payload is readable
 * @returns its retained paths, an empty list for an unusable edit, or null if expired or already claimed
 * @throws when a claim or its cleanup fails for a reason other than an already claimed marker
 */
function claimPaths(
  directory: string,
  file: string,
  expired: boolean,
): string[] | null {
  const claim = join(directory, randomUUID() + ".claimed");
  try {
    renameSync(file, claim);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  try {
    const info = lstatSync(claim);
    if (expired) return null;
    if (!info.isFile() || info.nlink !== 1 || info.size > maxMarkerBytes)
      return [];
    const values: unknown = JSON.parse(readFileSync(claim, "utf8"));
    if (!Array.isArray(values)) return [];
    return values.every(
      (value) => typeof value === "string" && value.length > 0,
    )
      ? values
      : [];
  } catch {
    // A damaged marker must not discard the paths already claimed for this conversation.
    return [];
  } finally {
    unlinkSync(claim);
  }
}

/** Discard expired markers from any conversation. Fresh edits belong only to the conversation that made them. */
function claimConversationEdit(
  directory: string,
  name: string,
  prefix: string,
): string[] | null {
  const file = join(directory, name);
  const info = lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.nlink !== 1) return null;
  const expired = Date.now() - info.mtimeMs > expiryMs;
  if (!expired && !name.startsWith(prefix)) return null;
  return claimPaths(directory, file, expired);
}

/** Claim each edit once even when two model calls overlap. Only paths pass to Gruff's normal scope check. */
function takePaths(directory: string, prefix: string) {
  const paths = new Set<string>();
  let missedEdits = 0;
  for (const name of readdirSync(directory)) {
    if (!marker.test(name)) continue;
    const claimed = claimConversationEdit(directory, name, prefix);
    if (!claimed) continue;
    if (claimed.length === 0) missedEdits++;
    for (const path of claimed) paths.add(path);
  }
  return { paths: [...paths], missedEdits };
}

/**
 * Publish a complete path list, never a partially written tool event.
 *
 * Writes a private staging file and renames it to publish the marker atomically.
 *
 * @param root - owning checkout whose queue receives the record
 * @param key - hashed conversation prefix used by the next invocation
 * @param paths - edited paths; an empty or oversized list is recorded as missing scope
 * @returns nothing once the marker has been published
 * @throws when the queue or marker cannot be created or published
 */
function recordEdit(root: string, key: string, paths: string[]): void {
  // PostToolUse can only acknowledge the edit. Queue an empty list when the paths are missing or too large to retain.
  const encodedPaths = JSON.stringify(paths);
  const directory = queueDirectory(root);
  const stagingPath = join(directory, randomUUID() + ".tmp");
  writeFileSync(
    stagingPath,
    Buffer.byteLength(encodedPaths) > maxMarkerBytes ? "[]" : encodedPaths,
    {
      mode: 0o600,
      flag: "wx",
    },
  );
  renameSync(stagingPath, join(directory, key + randomUUID() + ".json"));
}

/**
 * Save successful edits for this conversation or collect them for a single scan.
 * No prompt, file contents, analyzer output or raw conversation ID is persisted.
 *
 * @returns the queued paths, null when no scan is due, or invalid-event for a missing identity or unsupported event
 * @throws Error if the local edit queue cannot be accessed safely
 * @param root - owning checkout containing the queue
 * @param request - normalized provider event and any edited paths
 */
export function antigravityEdit(
  root: string,
  request: EditRequest,
): (EditRequest & { missedEdits: number }) | "invalid-event" | null {
  const { hookEventName, conversationId, error } = request.payload;
  if (
    typeof conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(conversationId)
  )
    return "invalid-event";
  const key = createHash("sha256").update(conversationId).digest("hex") + "-";
  if (hookEventName === "PostToolUse") {
    if (error) return null;
    if (!request.tool) recordEdit(root, key, []);
    else if (isEdit(request)) recordEdit(root, key, request.paths);
    return null;
  }
  if (hookEventName !== "PreInvocation") return "invalid-event";
  // A read-only checkout can lose the edit before any marker exists. Verify the queue is usable before reporting an empty batch.
  const directory = queueDirectory(root);
  accessSync(directory, constants.W_OK);
  const { paths, missedEdits } = takePaths(directory, key);
  if (paths.length + missedEdits === 0) return null;
  return {
    ...request,
    tool: "edit_file",
    session: conversationId,
    paths,
    missedEdits,
    patches: [],
  };
}
