/**
 * Check changes a user could commit before the agent ends its turn.
 *
 * Scan tracked edits, staged copies and new files Git would include. Text findings identify their first matching line.
 * A completed scan can end the turn with a warning about Git's unmerged files or limited binary coverage.
 */
import {
  closeSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  type Stats,
} from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { credentialAssignmentFamilies } from "./assignments.mjs";
import {
  API_TOKEN_LABEL,
  PRIVATE_KEY,
  createBinaryTextScan,
  scanWorkingBinary,
  workingBinaryIsStable,
  type BinaryScanChecks,
} from "./binary.mjs";
import {
  binaryCheckWarning,
  findingOwnershipAdvice,
  ownerCredentialReply,
  recordBinaryChecks,
  recordPostTurnResultFinding,
  rotationAdvice,
  unmergedFileWarning,
  type PostTurnContext,
} from "./context.mjs";
import {
  clearStopReentryState,
  collectIndexStages,
  finishInfrastructureFailure,
  readIndexStages,
  readStagedBlob,
  remainingScanMs,
  runScanGit,
  type IndexStages,
} from "./recovery.mjs";

// Limit the number of paths per Git command to reduce command-line length on Windows.
const CHUNK_SIZE = 64;
// An oversized Git response leaves coverage incomplete instead of exhausting hook memory.
const GIT_OUTPUT_LIMIT_BYTES = 268_435_456;
// Sample the start of an oversized or committed file to tell text from a binary asset.
const BINARY_PROBE_BYTES = 32_768;
// Git's built-in IDs for a tree with no files, one per hash. Git accepts them in every repository without storing them.
const EMPTY_TREE_SHA1 = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const EMPTY_TREE_SHA256 =
  "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321";

// Global patterns: every match on a line is checked, so a placeholder earlier on the line cannot hide a real token.
const AWS_TOKEN = /(AKIA|ASIA)[A-Z0-9]{16}/gu;
const GITHUB_TOKEN =
  /gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{20,}/gu;
const NPM_TOKEN = /npm_[A-Za-z0-9]{36,}/gu;
const SLACK_TOKEN = /xox[baprs]-[A-Za-z0-9-]{20,}/gu;
const STRIPE_LIVE_KEY = /\b[sr]k_live_[A-Za-z0-9]{24,}/gu;
const GOOGLE_API_KEY = /\bAIza[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/gu;
// Bound the scheme, user, password and host so they fit together in the binary reader's 4,096-character overlap.
// The user can be empty, as in a Redis URL that has only a password.
const CONNECTION_URL =
  /[A-Za-z][A-Za-z0-9+.-]{0,31}:\/\/([^:/?#@"'\x00-\x20]{0,255}):([^/?#@"'<>{}\[\]\x00-\x20]{1,2048})@([A-Za-z0-9._-]{1,253})(?![A-Za-z0-9._-])/gu;
// A subdomain of example.org is a sample. An unrelated domain can also have a host named "example".
const SAMPLE_HOST =
  /^(127\.0\.0\.1|host\.docker\.internal)$|(^|\.)example\.[^.]+$|\.(test|invalid)$/iu;
// Documentation names a password (`your_password`, `mypassword`, `secret`), masks it (`***`, `...`) or leaves a value to fill in (`$NAME`, `\$NAME`,
// `$$NAME`, `%s`, `%2$s`).
const SAMPLE_PASSWORD_NAME =
  /^(?:db[_-]|my[_-]?|your[_-]?(?:[a-z]+[_-])*)?(?:password|pass|pwd)(?:[_-]here)?$|^(?:secret|\*+|\.{3,})$/iu;
const SAMPLE_PASSWORD_VARIABLE =
  /^(?:\\?\${1,2}(?:env:)?[A-Za-z_][A-Za-z0-9_]*|\$[0-9]|\${1,2}\(.+\)|%[A-Za-z_][A-Za-z0-9_]*%|%(?:[0-9]+\$)?[sv]|%\([A-Za-z_][A-Za-z0-9_]*\)s)$/iu;
const API_TOKEN = /sk-[A-Za-z0-9][A-Za-z0-9_-]{31,}/gu;
// A character that makes an unlabelled `sk-` match part of a longer word rather than a standalone token.
const WORD_CHARACTER = /[A-Za-z0-9_]/u;
const PLACEHOLDER_ALL_X =
  /^(gh[pousr]_|github_pat_|npm_|sk-|[sr]k_live_|aiza)?x+$/u;
const PLACEHOLDER_MARKER =
  /(^|[_-])(example|placeholder|changeme|change-me|change_me|dummy|fake|sample|test|redacted|xxxx|your-token|your_token|your-key|your_key|your-api-key|your_api_key|not-a-secret)([_-]|$)/u;

// Characters that can split or reorder a warning on the owner's screen.
// Keep this list the same as `src/cli/terminal-safe-text.ts`, which an installed hook cannot import.
const UNSAFE_PATH_CHARACTER =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;
// An AWS access key, the shortest key the scanner knows, has 20 characters, so a shorter folder name cannot hold a key.
const SHORTEST_KEY_LENGTH = 20;
// Filenames join words with underscores, so a key there can lack the word boundary that the content checks expect.
const JOINED_KEY_START = /(?=[sr]k_live_|AIza)|(?<=_)(?=sk-)/gu;
// In `<key>_backup.json` the characters after a Google key could belong to it, so the content check above does not match.
const GOOGLE_KEY_IN_PATH = /AIza[A-Za-z0-9_-]{35}/u;
// A filename such as `PASSWORD=value.ini` can carry the credential itself.
const PATH_ASSIGNMENT =
  /(?:token|secret|password|api[-_]?key|private[-_]?key)[^/]*[:=]/iu;

// Use the same filters for added diff lines and untracked files so a secret cannot disappear when the user stages it.
const CONTENT_GLOBAL_CANDIDATE =
  /^<<<<<<< |^>>>>>>> |-----BEGIN|(AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{36,}|xox[baprs]-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9][A-Za-z0-9_-]{31,}|[sr]k_live_|AIza|:\/\//u;
const CONTENT_STEM_CANDIDATE =
  /token|secret|password|api[-_]?key|private[-_]?key/iu;
const ENV_ASSIGNMENT_FILE =
  /^(\.env.*|.*\.env|.*\.env\..*|dockerfile|dockerfile\..*|.*\.dockerfile|.*\.sh|.*\.bash|.*\.zsh|.*\.ksh|.*\.yaml|.*\.yml|.*\.ini|.*\.toml|.*\.properties|.*\.conf|.*\.cfg)$/su;

// Final whole-file classes: scannable, oversized text, binary, unavailable, excluded symlink.
type FileClass =
  "scannable" | "oversized" | "binary" | "unavailable" | "symlink";

/** Counters and coverage evidence shared by every pass over one repository. */
type ScanState = ReturnType<typeof createScanState>;

/**
 * Read the user's scan limits as nonnegative decimal integers.
 *
 * @param configuredLimit - value from the scanner's environment. A missing or empty setting uses the fallback.
 * @param fallback - effective budget when the setting is missing or malformed
 * @returns the configured nonnegative count or the fallback
 */
function numericSetting(configuredLimit: string | undefined, fallback: number) {
  // A blank or malformed limit uses the default. An explicit zero is a valid setting.
  return configuredLimit !== undefined &&
    /^(0|[1-9][0-9]*)$/u.test(configuredLimit)
    ? Number(configuredLimit)
    : fallback;
}

// A helper can stop the scan, so recheck the current outcome before crediting coverage.
function hasBailed(state: ScanState): boolean {
  return state.isBailed;
}

// Preserve the first failure that explains why the user's scan stopped.
function markScanIncomplete(state: ScanState, kind: string, reason: string) {
  // Later failures must not replace the first actionable explanation shown to the user.
  if (state.incompleteReason === "") {
    state.incompleteKind = kind;
    state.incompleteReason = reason;
  }
  state.isBailed = true;
}

// Record one declared changed path that cannot receive a complete text scan for the user.
function markCoverageGap(state: ScanState, path: string, message: string) {
  const key = `${path}|${message}`;
  // Staged and worktree views of one path should give the user one gap message.
  if (state.coverageGaps.has(key)) return;
  const oversized = message.startsWith("oversized");
  const target = findingTarget(path);
  const detail = oversized
    ? `${message} in ${target} (${state.fileSizes.get(path)} bytes; limit ${state.maxFileBytes}; review the file and raise GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES if appropriate)`
    : `${target}: ${message}`;
  state.coverageGaps.set(key, {
    target,
    message: oversized ? detail : message,
    detail,
  });
}

// A timed-out query has no usable result, even if Git returned successful output.
function markTimeout(state: ScanState): null {
  const reason = `Scan budget ${state.maxSeconds}s exceeded. Retry the scan or raise GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS.`;
  markScanIncomplete(state, "budget", reason);
  return null;
}

// Stop work on expiry without replacing an earlier failure.
function budgetCheck(state: ScanState): boolean {
  if (!state.isBailed && remainingScanMs(state) <= 0) markTimeout(state);
  return !state.isBailed;
}

/**
 * Starts Git with a bounded output buffer and returns null after recording any failure that stopped the scan.
 */
function runGit(state: ScanState, args: string[], failureReason: string) {
  const result = runScanGit(state, args, { maxBuffer: GIT_OUTPUT_LIMIT_BYTES });
  if (!result) return markTimeout(state);
  // A failed Git command or an oversized reply leaves coverage incomplete even when no paths were returned.
  if (result.error || result.status !== 0) {
    markScanIncomplete(state, "command", failureReason);
    return null;
  }
  return result.stdout;
}

// Split NUL-delimited Git paths; a changed name Node cannot pass back to Git byte-for-byte stays a coverage gap.
function decodePathList(
  state: ScanState,
  output: Buffer,
  isChangeInventory: boolean,
): string[] {
  const paths: string[] = [];
  let start = 0;
  // Git separates filenames with NUL bytes so a newline in a name cannot turn one user file into two.
  for (
    let index = output.indexOf(0);
    index >= 0;
    index = output.indexOf(0, start)
  ) {
    const bytes = output.subarray(start, index);
    const path = bytes.toString("utf8");
    // Use a path only when it can be passed back to Git without changing which file gets checked.
    if (Buffer.from(path, "utf8").equals(bytes)) paths.push(path);
    // A lookup list only filters paths already collected, so an undecodable name there is not changed content.
    else if (isChangeInventory)
      markCoverageGap(
        state,
        bytes.toString("latin1"),
        "changed path name is not valid UTF-8",
      );
    start = index + 1;
  }
  return paths;
}

// Collect a NUL-delimited Git path inventory without losing unusual user filenames.
function collectPaths(
  state: ScanState,
  args: string[],
  isChangeInventory = true,
): string[] {
  const output = runGit(state, args, "Git path inventory failed");
  // A failed inventory leaves this batch empty. The saved failure prevents a clean result.
  return output === null
    ? []
    : decodePathList(state, output, isChangeInventory);
}

/**
 * Keep batches of Git path arguments below the command-line budget.
 *
 * @param paths - paths to pass literally to Git. An empty list needs no command.
 * @returns Ordered batches within the path limit, or no batches when there are no changes.
 */
function chunksOf(paths: string[]): string[][] {
  const chunks: string[][] = [];
  // Split a long change list without changing the order in which the user sees findings.
  for (let index = 0; index < paths.length; index += CHUNK_SIZE)
    chunks.push(paths.slice(index, index + CHUNK_SIZE));
  return chunks;
}

// Read leading bytes for the binary check; an unreadable file is unavailable rather than clean.
function readLeadingBytes(path: string, length: number): Buffer | null {
  try {
    const descriptor = openSync(path, "r");
    try {
      const bytes = Buffer.alloc(length);
      return bytes.subarray(0, readSync(descriptor, bytes, 0, length, 0));
    } finally {
      closeSync(descriptor);
    }
  } catch {
    // If the user removes a file after Git lists it, report the missing coverage through the file classification.
    return null;
  }
}

// Classify one full-content path before the scanner reads user-authored lines.
function classifyFile(state: ScanState, path: string): FileClass {
  let size: number;
  try {
    const entry = lstatSync(path);
    // Untracked symlinks are deliberately not followed outside the user's repository.
    if (entry.isSymbolicLink()) return "symlink";
    // A directory or special file cannot supply ordinary file contents for a scan.
    if (!entry.isFile()) return "unavailable";
    size = entry.size;
    state.fileSizes.set(path, size);
  } catch {
    // A file moved after Git listed it leaves a coverage gap at its original path.
    return "unavailable";
  }
  // Look for binary data throughout files within the size limit. A sample is enough to classify larger files.
  const probe = readLeadingBytes(
    path,
    Math.max(1, size <= state.maxFileBytes ? size : BINARY_PROBE_BYTES),
  );
  // Without a readable sample, even a small file cannot be cleared as text.
  if (probe === null) return "unavailable";
  // Empty user files contain no text findings but still count as completely inspected.
  if (size === 0) return "scannable";
  // A NUL byte marks content the text detectors cannot read, as grep -I treats it.
  if (probe.includes(0)) return "binary";
  return size <= state.maxFileBytes ? "scannable" : "oversized";
}

// Give every full-content path an explicit admission or exclusion result.
function gateScannableFiles(state: ScanState, paths: string[]) {
  // Group file probes so a large set of new files cannot delay every time check until the end.
  for (const chunk of chunksOf(paths)) {
    // Once the budget runs out, the remaining files stay unverified.
    if (!budgetCheck(state)) return;
    // Remember which paths can be read as text and which require separate coverage checks.
    for (const path of chunk)
      state.fileClasses.set(path, classifyFile(state, path));
  }
}

// Keep documented placeholder values usable in examples and setup screens.
function isPlaceholderToken(token: string): boolean {
  const lowercaseToken = token.toLowerCase();
  // An empty value or a documented sample key in setup instructions should not block the turn.
  if (
    lowercaseToken === "" ||
    lowercaseToken === "akiaiosfodnn7example" ||
    lowercaseToken === "asiaiosfodnn7example"
  )
    return true;
  return (
    PLACEHOLDER_ALL_X.test(lowercaseToken) ||
    PLACEHOLDER_MARKER.test(lowercaseToken)
  );
}

// Admit only config-shaped files to generic credential-assignment checks.
function isEnvAssignmentFile(path: string): boolean {
  const lowerPath = path.toLowerCase();
  return ENV_ASSIGNMENT_FILE.test(
    lowerPath.slice(lowerPath.lastIndexOf("/") + 1),
  );
}

// A password with no recognizable shape or label still counts as safe to show.
function isPathSafeToShow(path: string): boolean {
  if (
    UNSAFE_PATH_CHARACTER.test(path) ||
    PATH_ASSIGNMENT.test(path) ||
    GOOGLE_KEY_IN_PATH.test(path)
  )
    return false;
  let isSafe = true;
  scanTokens(path.replace(JOINED_KEY_START, " "), () => {
    isSafe = false;
  });
  return isSafe;
}

/**
 * Keep credentials and unsafe display characters in filenames out of owner and agent messages.
 * The short, safe folders before the first hidden name stay visible, so a blocked owner knows where to look.
 *
 * @param path - repository path of the reported file, with `/` separators
 * @returns the path unchanged when it is safe to show, otherwise its safe leading folders and `[redacted path]`
 */
export function findingTarget(path: string): string {
  if (isPathSafeToShow(path)) return path;
  let folder = "";
  // Stop at the first unsafe folder. The filename is never shown here, even when only a folder was unsafe.
  for (const name of path.split("/").slice(0, -1)) {
    // The key check misses a key joined to a word, so also stop at a name long enough to hold one.
    if (
      name.length >= SHORTEST_KEY_LENGTH ||
      !isPathSafeToShow(`${folder}${name}/`)
    )
      break;
    folder += `${name}/`;
  }
  return `${folder}[redacted path]`;
}

/**
 * Invariant: one finding per path and family, even when the index and working copy both match.
 * The first credential leads the list, and Codex adds rotation advice to it. Merge conflicts still block without advice.
 */
function reportFinding(
  state: ScanState,
  path: string,
  family: string,
  lineNumber?: number,
) {
  const fingerprint = `${path}|${family}`;
  if (state.reported.has(fingerprint)) return;
  state.reported.add(fingerprint);
  state.findings += 1;
  const target = findingTarget(path);
  const isCredential = family !== "merge conflict marker";
  const firstCredential = isCredential && state.credentialPaths.size === 0;
  if (isCredential) state.credentialPaths.add(path);
  // Codex displays the blocking reason in its interactive terminal.
  const advice =
    firstCredential &&
    state.context.environment.GOAT_FLOW_HOOK_PROVIDER === "codex"
      ? `. ${rotationAdvice}`
      : "";
  const location = lineNumber === undefined ? "" : ` (line ${lineNumber})`;
  recordPostTurnResultFinding(
    state.context,
    "safety-hazard",
    `Blocked ${family} in changed content${location}${advice}`,
    target,
    firstCredential,
  );
  // Direct terminal use shows capped findings; managed mode keeps them in JSON without duplicate diagnostics.
  if (!state.context.managedResultMode && state.findings <= state.maxFindings)
    process.stderr.write(
      `post-turn-safety: blocked ${family} in ${target}${location}\n`,
    );
}

// Reset ordered conflict-marker state when scanning moves to another file.
function resetMergeConflictScan(state: ScanState, path: string) {
  state.conflictPath = path;
  state.conflictStartLine = 0;
}

/**
 * Report a closing conflict marker that follows an opening one in the same file.
 *
 * The `=======` separator is not required. When it matches a heading underline, Git reports it as an unchanged line.
 * A heading underline alone never reports.
 */
function scanMergeConflictMarker(
  state: ScanState,
  path: string,
  line: string,
  lineNumber: number,
) {
  // Git owns the conflict in these files. Their added lines still pass through every secret check.
  if (state.unmergedPaths.has(path)) return;
  // A new file cannot complete a conflict sequence started in the previous file.
  if (state.conflictPath !== path) resetMergeConflictScan(state, path);
  // An opening marker starts a possible conflict. It warrants no warning on its own.
  if (line.startsWith("<<<<<<< ")) state.conflictStartLine ||= lineNumber;
  // A closing marker ends the sequence so later lines cannot complete a different conflict.
  else if (line.startsWith(">>>>>>> ")) {
    if (state.conflictStartLine > 0)
      reportFinding(
        state,
        path,
        "merge conflict marker",
        state.conflictStartLine,
      );
    state.conflictStartLine = 0;
  }
}

// Check one line of the selected copy. Its author is unknown.
function scanLine(
  state: ScanState,
  path: string,
  rawLine: string,
  lineNumber: number,
  tokenFamilies?: ReadonlySet<string>,
) {
  // A Windows-edited line carries one trailing CR; remove it before user-facing detectors run.
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  if (tokenFamilies === undefined)
    scanMergeConflictMarker(state, path, line, lineNumber);
  // A full staged-blob lookup only locates token families already detected while streaming its bytes.
  scanTokens(line, (family) => {
    if (tokenFamilies === undefined || tokenFamilies.has(family))
      reportFinding(state, path, family, lineNumber);
  });
  if (tokenFamilies !== undefined) return;
  // Config-shaped files also receive literal credential-assignment checks.
  if (isEnvAssignmentFile(path))
    // One config line can expose more than one kind of credential. Name every affected family.
    for (const family of credentialAssignmentFamilies(
      path,
      line,
      isPlaceholderToken,
    ))
      reportFinding(state, path, family, lineNumber);
}

/**
 * Report private-key headers, provider keys and passwords in connection URLs, skipping obvious placeholders.
 *
 * @param line - one line of changed content; empty finds nothing
 * @param report - reports a matched family for the caller's text line or binary path
 * @param options - binary-run context; empty means an ordinary text line, where a key header alone blocks
 */
function scanTokens(
  line: string,
  report: (family: string) => void,
  options: TokenScanOptions = {},
) {
  // In text a private-key header means the file can expose a key block; a binary run is judged by its file kind in binary.mts.
  if (!options.isBinaryRun && PRIVATE_KEY.test(line))
    report("private key block");
  reportFirstRealToken(report, "AWS access key", AWS_TOKEN, line);
  // Both legacy and fine-grained GitHub tokens share one user-facing family.
  reportFirstRealToken(report, "GitHub token", GITHUB_TOKEN, line);
  reportFirstRealToken(report, "npm token", NPM_TOKEN, line);
  reportFirstRealToken(report, "Slack token", SLACK_TOKEN, line);
  reportFirstRealToken(report, "Stripe live key", STRIPE_LIVE_KEY, line);
  reportFirstRealToken(
    report,
    "Google API key",
    GOOGLE_API_KEY,
    line,
    options.isPartial,
  );
  if (hasConnectionPassword(line, options.isPartial))
    report("database password");
  // Without binary-run context no label was trimmed away, so a label counts only when it is on this line.
  reportFirstRealApiToken(report, line, options.isLabelEarlier ?? false);
}

// A window can end halfway through a sample hostname or just before a character that makes a Google key too long.
// In that case the next window contains the complete match, including its right boundary.
function* completeMatches(line: string, pattern: RegExp, isPartial = false) {
  for (const match of line.matchAll(pattern)) {
    if (isPartial && match.index + match[0].length === line.length) break;
    yield match;
  }
}

// A sample URL can share a line with a live connection. Check each password separately and keep all URL components out of the finding.
function hasConnectionPassword(line: string, isPartial?: boolean): boolean {
  if (!line.includes("://")) return false;
  const urls = completeMatches(line, CONNECTION_URL, isPartial);
  for (const [, user, password, host] of urls) {
    if (!host || !password || isSampleHost(host)) continue;
    if (password === user || isSamplePassword(password)) continue;
    if (!isPlaceholderToken(password)) return true;
  }
  return false;
}

// A documented name, a mask or a variable stands in for a password that the reader supplies.
function isSamplePassword(password: string): boolean {
  return (
    SAMPLE_PASSWORD_NAME.test(password) ||
    SAMPLE_PASSWORD_VARIABLE.test(password)
  );
}

// A trailing DNS dot on a local or example host must not turn a sample into a finding.
function isSampleHost(host: string): boolean {
  const hostname = host.replace(/\.$/u, "");
  return !hostname.includes(".") || SAMPLE_HOST.test(hostname);
}

/**
 * Report an `sk-` API key that is labelled earlier in the line or stands alone, skipping obvious placeholders.
 *
 * @param report - records the matched family for the caller's line or binary path
 * @param line - one line of changed content; empty finds nothing
 * @param isLabelEarlier - true when a provider label was trimmed out of this line before the scanned text
 */
function reportFirstRealApiToken(
  report: (family: string) => void,
  line: string,
  isLabelEarlier: boolean,
): void {
  // A line with no provider label leaves -1, so only a trimmed-away label or a standalone key can match.
  const labelAt = API_TOKEN_LABEL.exec(line)?.index ?? -1;
  // Each `sk-` match is an API key when a label came earlier in the line or when it stands alone, not glued to a word.
  for (const match of line.matchAll(API_TOKEN)) {
    const isLabelled =
      isLabelEarlier || (labelAt >= 0 && labelAt < match.index);
    const isStandalone =
      match.index === 0 || !WORD_CHARACTER.test(line.charAt(match.index - 1));
    // The first real labelled or standalone key blocks the Stop; one finding per family is enough.
    if ((isLabelled || isStandalone) && !isPlaceholderToken(match[0])) {
      report("API token");
      break;
    }
  }
}

/**
 * Report a token family when any match on the line is real, so an example value earlier on the line cannot hide a real secret.
 *
 * @param report - records the matched family for the caller's line or binary path
 * @param family - user-facing token family, such as "GitHub token"
 * @param pattern - global token pattern for this family
 * @param line - one line of changed content; empty finds nothing
 * @param isPartial - defer a match at the edge of a binary window when the next character can disqualify it
 */
function reportFirstRealToken(
  report: (family: string) => void,
  family: string,
  pattern: RegExp,
  line: string,
  isPartial?: boolean,
): void {
  // The first match that is not an obvious placeholder is enough to block the Stop.
  for (const match of completeMatches(line, pattern, isPartial)) {
    // A placeholder or example value is skipped, so a real token later on the line still reports.
    if (!isPlaceholderToken(match[0])) {
      report(family);
      break;
    }
  }
}

// Decode a Git-quoted path so findings show the actual filename, including non-ASCII names and escapes.
function unquoteGitPath(encoded: string): string {
  const escapes: Record<string, number> = {
    a: 7,
    b: 8,
    f: 12,
    n: 10,
    r: 13,
    t: 9,
    v: 11,
  };
  const body = encoded.replace(/^"/u, "").replace(/"$/u, "");
  const bytes: number[] = [];
  // Reassemble the original filename byte by byte so a diagnostic can identify a path containing escapes.
  for (let index = 0; index < body.length; index += 1) {
    const character = body.charCodeAt(index);
    // Ordinary characters already match the name Git recorded.
    if (body[index] !== "\\") {
      bytes.push(character);
      continue;
    }
    const octal = /^[0-7]{1,3}/u.exec(body.slice(index + 1))?.[0];
    // Git can encode a non-ASCII filename as octal bytes. Restore those bytes before decoding the name.
    if (octal !== undefined) {
      bytes.push(Number.parseInt(octal, 8) & 0xff);
      index += octal.length;
      continue;
    }
    // A trailing escape has no following character to identify a named control code.
    const escaped = body[index + 1] ?? "";
    // Keep the literal character for quoted punctuation such as a backslash in the filename.
    bytes.push(escapes[escaped] ?? escaped.charCodeAt(0));
    index += 1;
  }
  return Buffer.from(bytes).toString("utf8");
}

// Turn a diff destination header into the repository path the user sees, or null for a deletion.
function diffDestination(header: string): string | null {
  // Git ends a name that contains a space with a tab, even when it also quotes the name.
  const destination = header.slice("+++ ".length).replace(/\t$/u, "");
  // Git uses this destination for a removed file, which has no new lines to inspect.
  if (destination === "/dev/null") return null;
  // The stream is read as Latin-1 so detectors see raw bytes; paths convert back to their UTF-8 names.
  const decoded = destination.startsWith('"')
    ? unquoteGitPath(destination)
    : Buffer.from(destination, "latin1").toString("utf8");
  return decoded.replace(/^b\//u, "");
}

/** Path and line-range state used while scanning one file's added diff content. */
interface DiffSection {
  path: string;
  isScanningFile: boolean;
  isConfigFile: boolean;
  isExpectingHeader: boolean;
  nextLine: number;
}

// Track Git section and destination headers; true means the line was a header rather than added content.
function consumeDiffHeader(
  state: ScanState,
  section: DiffSection,
  line: string,
): boolean {
  // A real Git section header resets path attribution before added user text.
  if (line.startsWith("diff --git ")) {
    section.isExpectingHeader = true;
    section.isScanningFile = false;
    section.nextLine = 0;
    return true;
  }
  // Only the first destination header after a section starts can select a file for the user's findings.
  if (!section.isExpectingHeader || !line.startsWith("+++ ")) return false;
  section.isExpectingHeader = false;
  const destination = diffDestination(line);
  // A deleted file has no added content for the safety scanner to inspect.
  section.isScanningFile = destination !== null;
  if (destination === null) return true;
  section.path = destination;
  section.isConfigFile = isEnvAssignmentFile(destination);
  resetMergeConflictScan(state, destination);
  return true;
}

// Choose checks for a diff line. A null result skips ordinary text with no detector match.
function diffCandidateKind(line: string): "global" | "stem" | null {
  if (!line.startsWith("+")) return null;
  const content = line.slice(1);
  if (CONTENT_GLOBAL_CANDIDATE.test(content)) return "global";
  // Other lines only need a closer look when they could assign credentials in a config file.
  return CONTENT_STEM_CANDIDATE.test(content) ? "stem" : null;
}

// Read hunk offsets in the destination file. Removed lines have no destination number, while additions and context both advance it.
function destinationLineNumber(section: DiffSection, line: string): number {
  if (line.startsWith("@@ ")) {
    const hunk = /^@@ -[0-9]+(?:,[0-9]+)? \+([0-9]+)(?:,[0-9]+)? @@/u.exec(
      line,
    );
    section.nextLine = Number(hunk?.[1] ?? 0);
    return 0;
  }
  if (section.nextLine === 0 || !(line.startsWith("+") || line.startsWith(" ")))
    return 0;
  return section.nextLine++;
}

// Scan one Git diff stream in the user's file and line order; empty added content produces no finding.
function scanDiffStream(
  state: ScanState,
  stream: string,
  tokenFamilies?: ReadonlySet<string>,
) {
  const section: DiffSection = {
    path: "",
    isScanningFile: false,
    isConfigFile: false,
    isExpectingHeader: false,
    nextLine: 0,
  };
  // Follow Git's order so each added line is checked against its own file's settings.
  for (const line of stream.split("\n")) {
    if (consumeDiffHeader(state, section, line) || !section.isScanningFile)
      continue;
    const lineNumber = destinationLineNumber(section, line);
    if (lineNumber === 0) continue;
    const candidate = diffCandidateKind(line);
    if (candidate === null) continue;
    if (!budgetCheck(state)) return;
    // A generic password field triggers extra checks only in configuration and shell files.
    if (candidate === "global" || section.isConfigFile)
      scanLine(state, section.path, line.slice(1), lineNumber, tokenFamilies);
  }
}

// Git provides no added text hunks for these paths. Check each distinct file after text scanning.
function recordBinaryPaths(state: ScanState, inventory: Buffer) {
  // Inspect each Git record separately so unusual filenames still identify the right binary asset.
  for (const record of inventory.toString("utf8").split("\0")) {
    // Git omits both line counts for binary files and for text whose diff is disabled. Verify the working copy before warning.
    if (record.startsWith("-\t-\t")) state.binaryPaths.add(record.slice(4));
  }
}

/**
 * Start one Git diff and scan the lines it adds. Pinned prefixes keep personal Git settings from changing attribution.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param diffCommand - `diff` with the options and revision that select the user's changes
 * @param paths - repository paths to compare
 * @param tokenFamilies - previously detected byte-scan families to locate. Omit for a normal added-line scan.
 * @returns False if Git failed or the budget ran out, so some added lines are unchecked
 */
function scanAddedLines(
  state: ScanState,
  diffCommand: string[],
  paths: string[],
  tokenFamilies?: ReadonlySet<string>,
): boolean {
  const stream = runGit(
    state,
    [
      "-c",
      "core.quotepath=off",
      "-c",
      "diff.noprefix=false",
      "-c",
      "diff.mnemonicprefix=false",
      "-c",
      "diff.srcprefix=a/",
      "-c",
      "diff.dstprefix=b/",
      ...diffCommand,
      "--no-ext-diff",
      "--no-textconv",
      "--no-color",
      "--unified=0",
      "--",
      ...paths,
    ],
    "Git diff command failed",
  );
  if (stream === null) return false;
  // A failed binary probe can leave the file's type unknown. A forced diff with any NUL byte cannot supply text locations.
  if (tokenFamilies === undefined || !stream.includes(0))
    scanDiffStream(state, stream.toString("latin1"), tokenFamilies);
  return budgetCheck(state);
}

// Check one worktree or staged path batch, pairing the text diff with a list of the files Git left out of it.
function runDiffBatch(
  state: ScanState,
  mode: "worktree" | "cached",
  paths: string[],
) {
  // A staged check reads the version the user added to Git, which can differ from the working copy.
  const cachedFlag = mode === "cached" ? ["--cached"] : [];
  const headRevision = mode === "cached" ? [] : ["HEAD"];
  // Keep each binary inventory paired with the text diff for the same set of files.
  for (const chunk of chunksOf(paths)) {
    // A spent budget leaves the remaining paths in this batch unverified.
    if (!budgetCheck(state)) return;
    const inventory = runGit(
      state,
      ["-c", "core.quotepath=off", "diff", ...cachedFlag]
        .concat([
          "--no-ext-diff",
          "--no-textconv",
          "--no-color",
          "--numstat",
          "--no-renames",
        ])
        .concat(["--diff-filter=ACMRT", "-z", ...headRevision, "--", ...chunk]),
      "Git binary inventory failed",
    );
    // Without the inventory, a file omitted from the text diff could be missed entirely.
    if (inventory === null) return;
    recordBinaryPaths(state, inventory);
    // A failed diff leaves these paths unchecked even if Git listed their binary files successfully.
    if (!scanAddedLines(state, ["diff", ...cachedFlag, ...headRevision], chunk))
      return;
  }
}

// Scan eligible files in full before the first commit or when Git has no diff for a new file.
function scanContentFiles(state: ScanState, paths: string[]) {
  // Check newly added files in batches so the shared time limit applies even to many small files.
  for (const chunk of chunksOf(paths)) {
    // Do not start another batch once a previous error or timeout has left the scan incomplete.
    if (!budgetCheck(state)) return;
    // Each file starts a separate conflict check so markers in different files cannot combine.
    for (const path of chunk) {
      let content: string;
      try {
        content = readFileSync(path).toString("latin1");
      } catch {
        // An editor may have moved the file since classification. Report the failed read once through the incomplete scan result.
        markScanIncomplete(state, "command", "content candidate grep failed");
        return;
      }
      const isConfigFile = isEnvAssignmentFile(path);
      resetMergeConflictScan(state, path);
      // Read the file in order so a merge conflict can span several added lines.
      for (const [index, line] of content.split("\n").entries()) {
        const isGlobal = CONTENT_GLOBAL_CANDIDATE.test(line);
        // Skip lines without a possible finding. Only configuration and shell files need the extra assignment checks.
        if (!isGlobal && !(isConfigFile && CONTENT_STEM_CANDIDATE.test(line)))
          continue;
        // A long file can use up the remaining time before the next batch begins.
        if (!budgetCheck(state)) return;
        scanLine(state, path, line, index + 1);
      }
    }
  }
}

// Select text for full-file scanning and account separately for binary, unavailable and oversized files.
function admitWholeFile(state: ScanState, path: string, scope: string) {
  const fileClass = state.fileClasses.get(path);
  // A readable text file within the limit can receive the full set of checks.
  if (fileClass === "scannable") return true;
  // Tell the user which file exceeded the limit so they can review it or adjust the budget.
  if (fileClass === "oversized")
    markCoverageGap(state, path, `oversized ${scope} text not scanned`);
  // A binary asset may still qualify for a separate check before the turn ends.
  else if (fileClass === "binary") state.binaryPaths.add(path);
  // A missing or unreadable file leaves a gap the user must address.
  else if (fileClass === "unavailable")
    markCoverageGap(state, path, `${scope} path unavailable`);
  return false;
}

/**
 * Start one repository scan with the active Stop request and its configured budgets.
 *
 * @param context - request state that receives coverage, findings and recovery outcomes
 * @returns independent inventory, deduplication and budget state for the repository
 */
function createScanState(context: PostTurnContext) {
  const environment = context.environment;
  return {
    context,
    maxFileBytes: numericSetting(
      environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES,
      1_048_576,
    ),
    maxFindings: numericSetting(
      environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_FINDINGS?.replace(
        /^0+(?=[0-9])/u,
        "",
      ),
      20,
    ),
    maxSeconds: numericSetting(
      environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_SECONDS?.replace(
        /^0+(?=[0-9])/u,
        "",
      ),
      60,
    ),
    findings: 0,
    credentialPaths: new Set<string>(),
    reported: new Set<string>(),
    unmergedPaths: new Map<string, IndexStages>(),
    conflictPath: "",
    conflictStartLine: 0,
    isBailed: false,
    incompleteKind: "",
    incompleteReason: "",
    binaryPaths: new Set<string>(),
    unreadablePaths: new Set<string>(),
    coverageGaps: new Map<
      string,
      { target: string; message: string; detail: string }
    >(),
    fileClasses: new Map<string, FileClass>(),
    fileSizes: new Map<string, number>(),
  };
}

// Git gives up on a whole batch when it cannot open one changed file. A deleted file, link or submodule needs no opening.
function canGitRead(path: string): boolean {
  try {
    const entry = lstatSync(path, { throwIfNoEntry: false });
    return !entry?.isFile() || readLeadingBytes(path, 1) !== null;
  } catch {
    // A parent directory may deny access. Leave this path out of the batch and report it after scanning the other files.
    return false;
  }
}

// Check tracked edits first so the next pass can skip staged copies that contain exactly the same changes.
function scanTrackedChanges(
  state: ScanState,
  worktreePaths: string[],
  hasHead: boolean,
) {
  const scanned = new Set<string>();
  // Collect each tracked path once, including files already added to a repository with no commits.
  for (const path of worktreePaths) {
    if (!budgetCheck(state)) return scanned;
    // Leave an unreadable file out of the Git batch, so a secret in another file of that batch is still found.
    if (hasHead && !canGitRead(path)) state.unreadablePaths.add(path);
    // With a baseline, Git supplies the changes. Before the first commit each file needs a full-content check.
    else if (hasHead || admitWholeFile(state, path, "unborn worktree"))
      scanned.add(path);
  }
  // The last file probe can use up the remaining time.
  if (!budgetCheck(state)) return scanned;
  // Compare against the last commit so a large existing file only needs its added lines checked.
  if (hasHead) runDiffBatch(state, "worktree", [...scanned]);
  else scanContentFiles(state, [...scanned]);
  return scanned;
}

// Skip staged content only when it matches worktree content already scanned, so no finding is lost.
function scanStagedChanges(
  state: ScanState,
  cachedPaths: string[],
  scanned: Set<string>,
  hasHead: boolean,
) {
  // An empty index change list needs no second pass, and a previous failure already left coverage incomplete.
  if (state.isBailed || cachedPaths.length === 0) return;
  // Skip a staged copy only after Git confirms that its contents match a working file already checked.
  const dirtyVsIndex = new Set(
    hasHead
      ? collectPaths(state, ["diff", "--name-only", "-z", "--"], false)
      : [],
  );
  // A failed comparison cannot establish which staged files match the versions already checked.
  if (hasBailed(state)) return;
  const candidates = cachedPaths.filter(
    (path) => !hasHead || dirtyVsIndex.has(path) || !scanned.has(path),
  );
  runDiffBatch(state, "cached", candidates);
}

// Print the incomplete-scan explanations the user needs before the final decision.
function reportIncompleteScan(state: ScanState) {
  // Overlapping staged and working paths make a partial inventory unreliable as a file count.
  if (state.isBailed && state.incompleteKind === "budget") {
    process.stderr.write(
      `post-turn-safety: scan incomplete. ${state.incompleteReason}\n`,
    );
  }
  // For a failed tool call, tell the operator which step stopped the scan.
  else if (state.isBailed)
    process.stderr.write(
      `post-turn-safety: scan incomplete (${state.incompleteReason}).\n`,
    );
  // Record gaps after hazards so a long list of skipped files cannot displace the blocking finding.
  for (const { target, message, detail } of state.coverageGaps.values()) {
    recordPostTurnResultFinding(state.context, "coverage-gap", message, target);
    // Direct runs print each gap here. Managed runs include it in the provider response.
    if (!state.context.managedResultMode)
      process.stderr.write(`post-turn-safety: scan incomplete. ${detail}\n`);
  }
}

// Remember provider labels trimmed from long lines. Binary files use a separate check for private-key headers.
interface TokenScanOptions {
  isLabelEarlier?: boolean;
  isBinaryRun?: boolean;
  isPartial?: boolean;
}

// Give one binary file the same token checks, findings and time budget as ordinary text.
function binaryChecks(
  state: ScanState,
  report: (family: string) => void,
): BinaryScanChecks {
  return {
    isWithinBudget: () => budgetCheck(state),
    reportFinding: report,
    scanTokens: (run, isLabelEarlier, isPartial) => {
      scanTokens(run, report, { isLabelEarlier, isPartial, isBinaryRun: true });
    },
  };
}

/**
 * Start Git to read the first bytes of one committed file, enough to tell text from a binary asset.
 *
 * @param state - scan state that records failures and the time budget
 * @param blob - blob id from the last commit; never empty
 * @returns The first bytes, or null when Git failed or the budget ran out
 */
function readBlobStart(state: ScanState, blob: string): Buffer | null {
  const result = runScanGit(state, ["cat-file", "blob", blob], {
    maxBuffer: BINARY_PROBE_BYTES,
  });
  if (!result) return markTimeout(state);
  const { error, status, stdout } = result;
  // Git stops at the size limit but still returns the first bytes, which are enough here. Any other error is a failure.
  if (error && "code" in error && error.code === "ENOBUFS") return stdout;
  if (!error && status === 0) return stdout;
  markScanIncomplete(state, "command", "Git committed copy read failed");
  return null;
}

/**
 * Choose what to compare hidden text with, so that only added lines are checked.
 *
 * Starts Git to find the committed copy.
 *
 * @param state - scan state that records failures and the time budget
 * @param path - repository path of the text
 * @param blob - blob id from the index; its length shows which hash the repository uses
 * @param cached - true to compare the staged copy, false for the working copy
 * @returns HEAD for prior text, the empty tree for new text, "unchanged" to skip a matching staged copy, or null if Git failed or timed out
 */
function hiddenTextBaseline(
  state: ScanState,
  path: string,
  blob: string,
  cached: boolean,
): string | null {
  const change = runGit(
    state,
    [
      "diff",
      "--cached",
      "--raw",
      "--no-abbrev",
      "--no-ext-diff",
      "--no-renames",
      "-z",
      "--",
      path,
    ],
    "Git staged comparison failed",
  );
  if (change === null) return null;
  const isIndexCommitted = change.length === 0;
  if (isIndexCommitted && cached) return "unchanged";
  const emptyTree =
    blob.length === EMPTY_TREE_SHA256.length
      ? EMPTY_TREE_SHA256
      : EMPTY_TREE_SHA1;
  // Example record: ":100644 100644 <old blob> <new blob> M". A new file has mode 000000 and a submodule has 160000.
  const committedBlob = isIndexCommitted
    ? blob
    : /^:1[02]0[0-7]{3} [0-7]{6} ([0-9a-f]+) /u.exec(
        change.toString("latin1"),
      )?.[1];
  if (committedBlob === undefined) return emptyTree;
  const start = readBlobStart(state, committedBlob);
  if (start === null) return null;
  // A binary copy has no earlier lines. Skipping it also keeps Git from printing a large old asset.
  return start.includes(0) ? emptyTree : "HEAD";
}

/**
 * Check text that Git reports as binary. Only a resolved file can supply a staged diff.
 *
 * The coverage contract requires added lines for resolved files and a direct check of each unresolved version.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param path - repository path of the text
 * @param blob - blob id from the index; never empty
 * @param families - token families already found in this copy whose line numbers may still be missing
 * @param cached - true for the staged copy, false for the working copy
 * @returns False if Git cannot supply the required text or the scan runs out of time. Stop keeps the turn open.
 */
function scanHiddenText(
  state: ScanState,
  path: string,
  blob: string,
  families: ReadonlySet<string>,
  cached: boolean,
): boolean {
  if (cached && state.unmergedPaths.has(path))
    return scanConflictText(state, path, blob);
  const baseline = hiddenTextBaseline(state, path, blob, cached);
  if (baseline === null) return false;
  if (
    baseline !== "unchanged" &&
    !scanAddedLines(
      state,
      ["diff", ...(cached ? ["--cached"] : []), "--text", baseline],
      [path],
    )
  )
    return false;
  return locateByteScanFindings(state, path, families, cached);
}

// Locate already-detected tokens when Git hid the text diff or the byte scan also saw a token outside the added lines.
function locateByteScanFindings(
  state: ScanState,
  path: string,
  families: ReadonlySet<string>,
  cached: boolean,
): boolean {
  if (![...families].some((family) => !state.reported.has(`${path}|${family}`)))
    return true;
  // The empty tree makes every destination line available. Git supplies the correct object ID for the repository's hash format.
  const emptyTree = runGit(
    state,
    ["hash-object", "-t", "tree", "--stdin"],
    "Git empty tree lookup failed",
  );
  if (emptyTree === null) return false;
  const command = [
    "diff",
    ...(cached ? ["--cached"] : []),
    "--text",
    emptyTree.toString("ascii").trim(),
  ];
  return scanAddedLines(state, command, [path], families);
}

// A conflict can have a text version behind a binary working copy. Git's cached diff cannot supply lines for an unresolved stage.
function scanConflictText(
  state: ScanState,
  path: string,
  blob: string,
): boolean {
  const result = runScanGit(state, ["cat-file", "blob", blob], {
    maxBuffer: Math.min(state.maxFileBytes, GIT_OUTPUT_LIMIT_BYTES),
  });
  if (!result) {
    markTimeout(state);
    return false;
  }
  if (result.error || result.status !== 0) return false;
  for (const [index, line] of result.stdout
    .toString("latin1")
    .split("\n")
    .entries()) {
    if (!budgetCheck(state)) return false;
    scanLine(state, path, line, index + 1);
  }
  return true;
}

/**
 * Start Git to read the staged version through a pipe on Windows or a private temporary file on POSIX.
 *
 * This lets a user stage a large scene export without loading the entire asset into the hook's memory.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param path - repository path named in any finding the user sees
 * @param blob - staged blob id from the index; never empty
 * @param limitedPaths - optional set for binary stages behind a text working copy
 * @returns False if the copy or scan cannot finish. The turn remains blocked until the staged version can be checked.
 */
async function scanStagedBlob(
  state: ScanState,
  path: string,
  blob: string,
  limitedPaths?: Set<string>,
): Promise<boolean> {
  if (!budgetCheck(state)) return false;
  // Git can hide a text diff behind a binary attribute. Keep only family names until the stream establishes which copy it read.
  const families = new Set<string>();
  const scan = createBinaryTextScan(
    binaryChecks(state, (family) => families.add(family)),
  );
  const staged = { hasNulByte: false };
  try {
    const complete = await readStagedBlob(state, blob, (bytes) => {
      staged.hasNulByte ||= bytes.includes(0);
      return budgetCheck(state) && scan.feed(bytes);
    });
    if (complete === "timeout") {
      markTimeout(state);
      return false;
    }
    if (complete) {
      if (!scan.finish()) return false;
      if (staged.hasNulByte) {
        limitedPaths?.add(path);
        return true;
      }
      return scanHiddenText(state, path, blob, families, true);
    }
  } catch {
    // A broken pipe or an unavailable private directory can also consume the last of the budget.
    if (!budgetCheck(state)) return false;
  } finally {
    // Preserve detections from a binary or interrupted read. A text finding located above already has its line.
    for (const family of families) reportFinding(state, path, family);
  }
  markScanIncomplete(state, "command", "Git binary blob read failed");
  return false;
}

// Mode 160000 points to a commit in another repository. Only file blobs have content to scan here.
function distinctBlobs(stages: IndexStages | undefined): Set<string> {
  const blobs = new Set<string>();
  for (const { mode, id } of stages?.values() ?? [])
    if (mode !== "160000") blobs.add(id);
  return blobs;
}

/**
 * Check the copy on disk, and check its lines too when it is text that Git reports as binary.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param path - repository path of the file
 * @param blob - any version of the file in the index; undefined for an untracked file
 * @returns the checked copy, "missing" when it is absent, or null when the user has to retry
 */
function checkWorkingCopy(
  state: ScanState,
  path: string,
  blob: string | undefined,
): ReturnType<typeof scanWorkingBinary> {
  const families = new Set<string>();
  let working = scanWorkingBinary(
    binaryChecks(state, (family) => families.add(family)),
    path,
  );
  if (working !== null && working !== "missing" && !working.hasNulByte) {
    // An untracked file was binary when the scan began, so without a NUL byte it has changed since.
    if (
      blob === undefined ||
      !scanHiddenText(state, path, blob, families, false)
    )
      working = null;
  }
  if (working === null) locateByteScanFindings(state, path, families, false);
  for (const family of families) reportFinding(state, path, family);
  return working;
}

/**
 * Check every distinct staged blob even if the working file cannot be read.
 * Return the working file's identity for the stability check, or a reason to block the turn.
 * A null result leaves a known read failure to Stop recovery. The caller still verifies that the staged copies did not change.
 */
async function scanBinaryCopies(
  state: ScanState,
  path: string,
  stages: IndexStages | undefined,
): Promise<Stats | null | string> {
  const blobs = distinctBlobs(stages);
  const working = checkWorkingCopy(state, path, [...blobs][0]);
  const binaryStages = new Set<string>();
  // Two stages can refer to the same bytes. Check each distinct version even if the working copy was removed.
  for (const blob of blobs) {
    if (await scanStagedBlob(state, path, blob, binaryStages)) continue;
    return process.platform === "win32"
      ? "binary check could not finish for the staged copy. Check that Git can read the staged file."
      : "binary check could not finish for the staged copy. Check that Git can read the staged file and that temporary storage is available.";
  }
  // Only the known read failure can use Stop recovery. A failed staged check above always requires a retry.
  if (working === null && state.unreadablePaths.has(path)) return null;
  if (working === null)
    return "binary check could not finish for the working copy. Check that the file is stable and readable.";
  if (working === "missing")
    return "The working copy is missing. Restore the file or update the index if you intended to delete it, then retry.";
  // Every line of this text was available, so it must not add a warning about limited binary coverage.
  if (!working.hasNulByte && binaryStages.size === 0)
    state.binaryPaths.delete(path);
  return working.identity;
}

/** Read each distinct conflict stage that the ordinary text diffs omit. */
async function checkTextConflicts(
  state: ScanState,
  paths: string[],
  limitedPaths: Set<string>,
): Promise<void> {
  for (const path of paths) {
    for (const blob of distinctBlobs(state.unmergedPaths.get(path))) {
      if (await scanStagedBlob(state, path, blob, limitedPaths)) continue;
      if (state.incompleteKind !== "budget")
        markCoverageGap(state, path, "could not scan a Git conflict stage");
      return;
    }
  }
}

/** A staged resolution revokes the marker exemption used by the text diff. */
function verifyTextConflictStages(state: ScanState, paths: string[]): void {
  const current = readIndexStages(
    state,
    chunksOf(paths),
    GIT_OUTPUT_LIMIT_BYTES,
  );
  if (current === "timeout") {
    markTimeout(state);
    return;
  }
  if (current === null) {
    markCoverageGap(state, "project", "could not verify Git conflict stages");
    return;
  }
  for (const path of paths) {
    if (!isDeepStrictEqual(current.get(path), state.unmergedPaths.get(path)))
      markCoverageGap(
        state,
        path,
        "Git conflict stages changed; retry the scan",
      );
  }
}

// A check applies to this invocation only. Never infer completion from Git classification or a previous Stop.
async function checkBinaryFiles(state: ScanState): Promise<void> {
  const paths = [...state.binaryPaths];
  const batches = chunksOf(paths);
  // Either lookup can exhaust the budget. Keep that separate from an unreadable index.
  const lookup = (step: "identify" | "verify") => {
    const ids = readIndexStages(state, batches, GIT_OUTPUT_LIMIT_BYTES);
    if (ids === "timeout") return markTimeout(state);
    if (ids === null) {
      const reason = `could not ${step} staged binary files`;
      markCoverageGap(state, "project", reason);
    }
    return ids;
  };
  const blobs = lookup("identify");
  if (blobs === null) return;
  const checked = [];
  // Check each distinct path against both the working file and any staged version.
  for (const path of paths) {
    const before = await scanBinaryCopies(state, path, blobs.get(path));
    if (state.incompleteKind === "budget") return;
    if (typeof before === "string") {
      markCoverageGap(state, path, before);
      return;
    }
    checked.push({ path, before });
  }
  // The user can resolve a conflict between the initial inventory and the first lookup, or while a different file is being checked.
  const current = lookup("verify");
  if (current === null) return;
  const unstable = checked.find(({ path, before }) => {
    const stages = blobs.get(path);
    const conflict = stages?.has(0) ? undefined : stages;
    return (
      !isDeepStrictEqual(conflict, state.unmergedPaths.get(path)) ||
      !isDeepStrictEqual(stages, current.get(path)) ||
      (before !== null && !workingBinaryIsStable(path, before))
    );
  });
  // If a user saves or stages another version during the scan, ask them to retry against the new content.
  if (unstable) {
    markCoverageGap(
      state,
      unstable.path,
      "binary check could not finish. The file changed or became unavailable. Retry when it is stable and readable.",
    );
    return;
  }
}

/**
 * Name the files that could not be opened, after every other file has been checked.
 *
 * This counts as a failed command, not as a coverage gap. The agent often cannot repair such a file, for example one that root owns.
 * So an unchanged repeat may end the turn, while a coverage gap would block every time.
 *
 * @param state - finished scan with the files left out of the Git batches
 * @param binaryPaths - files that would count as limited coverage; emptied when their checks are complete
 */
function markUnreadableFiles(state: ScanState, binaryPaths: Set<string>): void {
  const [first] = state.unreadablePaths;
  if (first === undefined || state.isBailed) return;
  // Without this, a changed binary beside the unreadable file would count as a gap and block every Stop.
  if (state.coverageGaps.size === 0) binaryPaths.clear();
  const others = state.unreadablePaths.size - 1;
  const more = others > 0 ? ` and ${others} more` : "";
  markScanIncomplete(
    state,
    "command",
    `could not read ${findingTarget(first)}${more}`,
  );
}

// Finish any eligible binary checks before recording the coverage and findings for this Stop.
async function recordScanCoverage(state: ScanState): Promise<void> {
  const context = state.context;
  const textConflicts = [...state.unmergedPaths.keys()].filter(
    (path) => !state.binaryPaths.has(path),
  );
  const limitedPaths = new Set<string>();
  if (!state.isBailed)
    await checkTextConflicts(state, textConflicts, limitedPaths);
  /** Both the content checks and the final identity checks share the Stop budget. */
  const canFinish = () =>
    budgetCheck(state) && state.findings === 0 && state.coverageGaps.size === 0;
  // Run the extra binary checks only when they are the last obstacle to ending the turn.
  if (state.binaryPaths.size > 0 && canFinish()) await checkBinaryFiles(state);
  if (!state.isBailed) verifyTextConflictStages(state, textConflicts);
  const binaryPaths = new Set([...state.binaryPaths, ...limitedPaths]);
  markUnreadableFiles(state, binaryPaths);
  if (binaryPaths.size > 0 && canFinish())
    recordBinaryChecks(context, binaryPaths);
  context.detectedFindings = state.findings;
  const [firstCredentialPath] = state.credentialPaths;
  if (firstCredentialPath !== undefined)
    context.credentials = {
      target: findingTarget(firstCredentialPath),
      files: state.credentialPaths.size,
    };
  context.incomplete = state.isBailed;
  context.coverageGap = state.coverageGaps.size > 0 || binaryPaths.size > 0;
  // Preserve the specific failure so the agent can distinguish a timeout from a failed command.
  if (state.incompleteReason !== "") context.detail = state.incompleteReason;
  reportIncompleteScan(state);
}

// A finding or unfinished scan always takes precedence over limited binary coverage.
async function finishScan(
  state: ScanState,
  root: string,
  variant: string,
): Promise<number> {
  await recordScanCoverage(state);
  const context = state.context;
  // Only a command failure with no findings or content gaps can use infrastructure recovery.
  if (
    state.incompleteKind === "command" &&
    state.findings === 0 &&
    !context.coverageGap
  )
    return finishInfrastructureFailure(
      context,
      root,
      `${variant}:${state.incompleteReason}`,
    );
  clearStopReentryState(context, root);
  // A detected hazard requires repair even if some other files could not be checked.
  if (state.findings > 0) {
    // Tell the user how many distinct findings exceed the output limit.
    if (state.findings > state.maxFindings)
      process.stderr.write(
        `post-turn-safety: ${state.findings - state.maxFindings} additional finding(s) hidden by output cap.\n`,
      );
    process.stderr.write(`post-turn-safety: ${findingOwnershipAdvice}\n`);
    // Claude takes the blocking reason from stderr and the owner's warning from stdout.
    if (
      !context.managedResultMode &&
      context.stopPayloadPresent &&
      context.credentials
    )
      process.stdout.write(ownerCredentialReply(context.credentials));
    return 2;
  }
  return finishScanWarnings(state);
}

// Emit a merge or binary warning only after findings and infrastructure recovery have been handled.
function finishScanWarnings(state: ScanState): number {
  const context = state.context;
  if (
    (context.coverageGap || state.isBailed) &&
    context.binaryFilesChecked === undefined
  )
    return 2;
  const warnings: string[] = [];
  if (context.binaryFilesChecked !== undefined)
    warnings.push(binaryCheckWarning(context.binaryFilesChecked));
  if (state.unmergedPaths.size > 0) {
    context.unmergedFiles = state.unmergedPaths.size;
    const message = unmergedFileWarning(context.unmergedFiles);
    warnings.push(message);
    // A binary warning already accounts for the repository via its own finding.
    if (context.binaryFilesChecked === undefined)
      recordPostTurnResultFinding(
        context,
        "unmerged-files",
        message,
        "project",
      );
  }
  if (!context.managedResultMode && warnings.length > 0)
    process.stderr.write(`post-turn-safety: ${warnings.join(" ")}\n`);
  return 0;
}

/**
 * Starts Git to find a baseline for comparing edits. Exit 128 selects the scan used before the first commit.
 */
function inspectHead(state: ScanState): boolean {
  const head = runScanGit(state, ["rev-parse", "--verify", "HEAD"], {
    stdio: "ignore",
  });
  if (!head) {
    markTimeout(state);
    return false;
  }
  // Only the expected no-commit status permits a full-file fallback after a failed Git lookup.
  if (head.status !== 0 && head.status !== 128)
    markScanIncomplete(state, "command", "Git HEAD inspection failed");
  return head.status === 0;
}

// Collect worktree, staged and non-ignored untracked paths; later inventories stop once the path set is untrustworthy.
function collectInventories(state: ScanState, hasHead: boolean) {
  /**
   * Leave subsequent inventories empty once a prior Git query made coverage unreliable.
   *
   * @param args - literal arguments for the next path inventory query
   * @returns Matching paths. An empty list can mean no changes or a failed query, so callers also check the scan status.
   */
  const collect = (args: string[]) =>
    hasBailed(state) ? [] : collectPaths(state, args);
  if (
    !collectIndexStages(collect(["ls-files", "-u", "-z"]), state.unmergedPaths)
  )
    markScanIncomplete(state, "command", "Git conflict inventory failed");
  // Git may leave our binary unchanged on disk. A diff against HEAD then omits the path despite the other versions in the index.
  for (const path of state.unmergedPaths.keys()) {
    if (!budgetCheck(state)) break;
    if (classifyFile(state, path) === "binary") state.binaryPaths.add(path);
  }
  // Worktree inventory runs first so later staged deduplication knows what was scanned.
  const worktreePaths = collect(
    hasHead
      ? ["diff", "--name-only", "-z", "--diff-filter=ACMRT", "HEAD", "--"]
      : ["ls-files", "-z"],
  );
  const cachedPaths = collect([
    "diff",
    "--cached",
    "--name-only",
    "-z",
    "--diff-filter=ACMRT",
    "--",
  ]);
  // Ignore local build output and scratch files covered by Git's ignore rules. Force-staged paths still receive the staged check.
  const untrackedPaths = collect([
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  return { worktreePaths, cachedPaths, untrackedPaths };
}

/**
 * Scan tracked, staged and non-ignored untracked changes from the entered Git root and return the Stop status.
 *
 * @param context - current Stop request that owns the scan limits and eventual findings
 * @param root - selected Git repository whose changes may be committed
 * @returns the Stop exit status, including the bounded incomplete replay outcome when applicable
 */
export async function scanChangedContent(
  context: PostTurnContext,
  root: string,
): Promise<number> {
  const state = createScanState(context);
  const hasHead = inspectHead(state);
  const { worktreePaths, cachedPaths, untrackedPaths } = collectInventories(
    state,
    hasHead,
  );
  const changedCount =
    worktreePaths.length + cachedPaths.length + untrackedPaths.length;
  // With no changes, clear old recovery state and let the user finish without scan batches.
  if (
    budgetCheck(state) &&
    changedCount === 0 &&
    state.unmergedPaths.size === 0 &&
    state.coverageGaps.size === 0
  ) {
    clearStopReentryState(context, root);
    return 0;
  }
  // New files and repositories without a first commit need full-content admission; tracked edits stream added hunks.
  if (!hasBailed(state))
    gateScannableFiles(
      state,
      hasHead ? untrackedPaths : [...worktreePaths, ...untrackedPaths],
    );
  const scanned = scanTrackedChanges(state, worktreePaths, hasHead);
  scanStagedChanges(state, cachedPaths, scanned, hasHead);
  // Check non-ignored new files last so added content is covered.
  if (!hasBailed(state)) {
    scanContentFiles(
      state,
      untrackedPaths.filter((path) => admitWholeFile(state, path, "untracked")),
    );
  }
  const variant =
    context.environment.GOAT_FLOW_POST_TURN_SAFETY_FORCE_BASH3_FALLBACK === "1"
      ? "fallback"
      : "native";
  return finishScan(state, root, variant);
}
