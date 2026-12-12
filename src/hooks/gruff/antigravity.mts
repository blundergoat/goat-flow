/** Antigravity accepts only {} after an edit. Defer the scan to its next model invocation. */
import { createHash, randomUUID } from "node:crypto";
import {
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
const marker = /^[a-f0-9]{64}-[a-f0-9-]{36}\.json$/u;

/** Keep the queue in this checkout, refusing redirected parents. */
function queueDirectory(root: string, create: boolean): string | null {
  let path = realpathSync(root);
  for (const part of [".goat-flow", "state", "gruff-antigravity"]) {
    path = join(path, part);
    if (create) mkdirSync(path, { recursive: true, mode: 0o700 });
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return null;
    if (!entry.isDirectory()) throw new Error("Invalid Gruff queue directory");
  }
  return path;
}

/** Read only a regular, private marker after winning its atomic rename. */
function claimPaths(
  directory: string,
  file: string,
  expired: boolean,
): string[] {
  const claim = join(directory, randomUUID() + ".claimed");
  try {
    renameSync(file, claim);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  try {
    const info = lstatSync(claim);
    if (expired || !info.isFile() || info.nlink !== 1 || info.size > 16_384)
      return [];
    const values: unknown = JSON.parse(readFileSync(claim, "utf8"));
    if (!Array.isArray(values)) return [];
    return values.filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
  } finally {
    unlinkSync(claim);
  }
}

/** Claim each edit once even when two model calls overlap. Only paths pass to Gruff's normal scope check. */
function takePaths(directory: string, prefix: string): string[] {
  const paths = new Set<string>();
  for (const name of readdirSync(directory)) {
    if (!marker.test(name)) continue;
    const file = join(directory, name);
    const info = lstatSync(file, { throwIfNoEntry: false });
    if (!info?.isFile() || info.nlink !== 1) continue;
    const expired = Date.now() - info.mtimeMs > expiryMs;
    if (!expired && !name.startsWith(prefix)) continue;
    for (const path of claimPaths(directory, file, expired)) paths.add(path);
  }
  return [...paths];
}

/** Publish a complete path list, never a partially written tool event. */
function recordEdit(root: string, key: string, paths: string[]): void {
  const data = JSON.stringify(paths);
  if (!paths.length || Buffer.byteLength(data) > 16_384)
    throw new Error("Invalid Antigravity edit paths");
  const directory = queueDirectory(root, true);
  if (!directory) throw new Error("Missing Gruff queue");
  const temp = join(directory, randomUUID() + ".tmp");
  writeFileSync(temp, data, { mode: 0o600, flag: "wx" });
  renameSync(temp, join(directory, key + randomUUID() + ".json"));
}

/**
 * Save successful edits for this conversation or collect them for a single scan.
 * No prompt, file contents, analyzer output or raw conversation ID is persisted.
 */
export function antigravityEdit(
  root: string,
  request: EditRequest,
): EditRequest | null {
  const { hookEventName, conversationId, error } = request.payload;
  if (
    typeof conversationId !== "string" ||
    !/^[a-zA-Z0-9_-]{1,128}$/u.test(conversationId)
  )
    throw new Error("Missing Antigravity conversation");
  const key = createHash("sha256").update(conversationId).digest("hex") + "-";
  if (hookEventName === "PostToolUse") {
    if (!error && isEdit(request)) recordEdit(root, key, request.paths);
    return null;
  }
  if (hookEventName !== "PreInvocation")
    throw new Error("Unexpected Gruff event");
  const directory = queueDirectory(root, false);
  const paths = directory ? takePaths(directory, key) : [];
  return paths.length
    ? {
        ...request,
        tool: "edit_file",
        session: conversationId,
        paths,
        patches: [],
      }
    : null;
}
