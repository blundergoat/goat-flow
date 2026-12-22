/**
 * Check changes a user could commit before the agent ends its turn.
 *
 * Scan tracked edits, staged changes and new files Git would include. Report likely secrets and unresolved merge conflicts by path.
 * Completed binary checks can end the turn with a warning when only full-text coverage is missing.
 */
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  readSync,
  type Stats,
} from "node:fs";
import { credentialAssignmentFamilies } from "./assignments.mjs";
import {
  binaryCheckWarning,
  recordBinaryChecks,
  recordPostTurnResultFinding,
  type PostTurnContext,
} from "./context.mjs";
import {
  clearStopReentryState,
  finishInfrastructureFailure,
  readBinaryBlocks,
  readStagedBlob,
  remainingScanMs,
  runScanGit,
  stagedBlobIds,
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
// Longest unbroken binary run held in memory; a longer run is scanned, then trimmed to its tail.
const BINARY_LINE_WINDOW_CHARS = 1_048_576;
// Tail kept after a trim; longer than any detector needs, so a token cut by the trim still matches.
const BINARY_LINE_OVERLAP_CHARS = 4_096;
// Key data near a private-key header inside a compiled program; one pattern serves the header's own line and the lines after it.
//
// - Shape: 32 or more base64 characters with an upper-case letter, a lower-case letter and a digit, or the legacy encrypted-PEM marker.
// - Start: the way encoded key bytes begin: "M" then "A" to "P" (PEM), "b3Blbn" (OpenSSH), or "l" or "x" (PGP). A build path rarely begins so.
// - Position: at the start of a stretch of base64 text, or right after a line break written as an escape: \n, `n, %0A, \u000a, \x0a or \012.
const KEY_DATA_NEAR_HEADER =
  /(?:(?<![A-Za-z0-9+/])|(?<=\\[nr]|`[nr]|%0[AaDd]|\\u000[AaDd]|\\x0[AaDd]|\\01[25]))(?:(?=[A-Za-z0-9+/]*[a-z])(?=[A-Za-z0-9+/]*[A-Z])(?=[A-Za-z0-9+/]*[0-9])(?=M[A-P]|b3Blbn|[lx])[A-Za-z0-9+/]{32,}|Proc-Type: 4,ENCRYPTED)/u;
// Lines after a bare header in a compiled program that may still hold its key data, enough to pass several PGP "Comment:" lines.
const KEY_BODY_SEARCH_RUNS = 8;
// One line of binary text worth checking: a run of at least 20 bytes between newlines or NUL bytes.
// Shorter runs cannot hold a finding, because the shortest detectable secret (an AWS access key) is 20 characters.
const BINARY_TEXT_RUN = /[^\n\0]{20,}/gu;

// Global patterns: every match on a line is checked, so a placeholder earlier on the line cannot hide a real token.
const AWS_TOKEN = /(AKIA|ASIA)[A-Z0-9]{16}/gu;
const GITHUB_TOKEN =
  /gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{20,}/gu;
const NPM_TOKEN = /npm_[A-Za-z0-9]{36,}/gu;
const SLACK_TOKEN = /xox[baprs]-[A-Za-z0-9-]{20,}/gu;
const API_TOKEN = /sk-[A-Za-z0-9][A-Za-z0-9_-]{31,}/gu;
// A provider label anywhere before an `sk-` token marks it as an API key, even when the token is glued to other text.
const API_TOKEN_LABEL = /OPENAI|ANTHROPIC|API_KEY|TOKEN/u;
// A character that makes an unlabelled `sk-` match part of a longer word rather than a standalone token.
const WORD_CHARACTER = /[A-Za-z0-9_]/u;
// Encrypted PKCS#8 and PGP key blocks expose key material too, so they block like the other private-key headers.
const PRIVATE_KEY =
  /-----BEGIN[ \t\n\v\f\r](RSA[ \t\n\v\f\r]|DSA[ \t\n\v\f\r]|EC[ \t\n\v\f\r]|OPENSSH[ \t\n\v\f\r]|ENCRYPTED[ \t\n\v\f\r])?PRIVATE[ \t\n\v\f\r]KEY-----|-----BEGIN[ \t\n\v\f\r]PGP[ \t\n\v\f\r]PRIVATE[ \t\n\v\f\r]KEY[ \t\n\v\f\r]BLOCK-----/u;
// Text examined for key data after a header and at the start of each later line; it bounds the cost of one check on hostile input.
const KEY_DATA_SEARCH_CHARS = 1_024;
// First four bytes of an ELF, Mach-O, Java class or WebAssembly file, read as one big-endian number.
const PROGRAM_SIGNATURES = new Set([
  0x7f454c46, 0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe,
  0x0061736d,
]);
const PLACEHOLDER_ALL_X = /^(gh[pousr]_|github_pat_|npm_|sk-)?x+$/u;
const PLACEHOLDER_MARKER =
  /(^|[_-])(example|placeholder|changeme|change-me|change_me|dummy|fake|sample|test|redacted|xxxx|your-token|your_token|your-key|your_key|your-api-key|your_api_key|not-a-secret)([_-]|$)/u;

// Keep lines that can trigger a detector and the headers needed to attribute findings to a file.
const DIFF_GLOBAL_CANDIDATE =
  /^diff --git |^\+\+\+ |^\+<<<<<<< |^\+.*(-----BEGIN|(AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{36,}|xox[baprs]-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9][A-Za-z0-9_-]{31,})|^\+>>>>>>> /su;
const DIFF_STEM_CANDIDATE =
  /^\+.*(token|secret|password|api[-_]?key|private[-_]?key)/isu;
const CONTENT_GLOBAL_CANDIDATE =
  /^<<<<<<< |^>>>>>>> |-----BEGIN|(AKIA|ASIA)[A-Z0-9]{16}|gh[pousr]_[A-Za-z0-9_]{30,}|github_pat_[A-Za-z0-9_]{20,}|npm_[A-Za-z0-9]{36,}|xox[baprs]-[A-Za-z0-9-]{20,}|sk-[A-Za-z0-9][A-Za-z0-9_-]{31,}/u;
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
  const detail = oversized
    ? `${message} in ${path} (${state.fileSizes.get(path)} bytes; limit ${state.maxFileBytes}; review the file and raise GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES if appropriate)`
    : `${path}: ${message}`;
  state.coverageGaps.set(key, {
    path,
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

/**
 * Use the path and hazard family as a fingerprint so repeated matches produce one finding without disclosing the matching text.
 */
function reportFinding(state: ScanState, path: string, family: string) {
  const fingerprint = `${path}|${family}`;
  // One warning per path and family covers repeated matches, including the staged and working copies.
  if (state.reported.has(fingerprint)) return;
  state.reported.add(fingerprint);
  state.findings += 1;
  recordPostTurnResultFinding(
    state.context,
    "safety-hazard",
    `Blocked ${family} in changed content`,
    path,
  );
  // Direct terminal use shows capped findings; managed mode keeps them in JSON without duplicate diagnostics.
  if (!state.context.managedResultMode && state.findings <= state.maxFindings)
    process.stderr.write(`post-turn-safety: blocked ${family} in ${path}\n`);
}

// Reset ordered conflict-marker state when scanning moves to another file.
function resetMergeConflictScan(state: ScanState, path: string) {
  state.conflictPath = path;
  state.isConflictOpen = false;
}

/**
 * Report a closing conflict marker that follows an opening one in the same file.
 *
 * The `=======` separator is not required. When it matches a heading underline, Git reports it as an unchanged line.
 * A heading underline alone never reports.
 */
function scanMergeConflictMarker(state: ScanState, path: string, line: string) {
  // A new file cannot complete a conflict sequence started in the previous file.
  if (state.conflictPath !== path) resetMergeConflictScan(state, path);
  // An opening marker starts a possible conflict. It warrants no warning on its own.
  if (line.startsWith("<<<<<<< ")) state.isConflictOpen = true;
  // A closing marker ends the sequence so later lines cannot complete a different conflict.
  else if (line.startsWith(">>>>>>> ")) {
    if (state.isConflictOpen)
      reportFinding(state, path, "merge conflict marker");
    state.isConflictOpen = false;
  }
}

// Apply every detector to one changed line the user authored.
function scanLine(state: ScanState, path: string, rawLine: string) {
  // A Windows-edited line carries one trailing CR; remove it before user-facing detectors run.
  const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
  scanMergeConflictMarker(state, path, line);
  scanTokens(state, path, line);
  // Config-shaped files also receive literal credential-assignment checks.
  if (isEnvAssignmentFile(path))
    // One config line can expose more than one kind of credential. Name every affected family.
    for (const family of credentialAssignmentFamilies(
      path,
      line,
      isPlaceholderToken,
    ))
      reportFinding(state, path, family);
}

/**
 * Report private-key headers and provider token shapes in one line, skipping obvious placeholders.
 *
 * @param state - scan state that records findings for the user
 * @param path - repository path named in any finding
 * @param line - one line of changed content; empty finds nothing
 * @param options - binary-run context; empty means an ordinary text line, where a key header alone blocks
 */
function scanTokens(
  state: ScanState,
  path: string,
  line: string,
  options: TokenScanOptions = {},
) {
  // In text a private-key header means the file can expose a key block; a binary run is judged by its file kind in scanBinaryRun.
  if (!options.isBinaryRun && PRIVATE_KEY.test(line))
    reportFinding(state, path, "private key block");
  reportFirstRealToken(state, path, "AWS access key", AWS_TOKEN, line);
  // Both legacy and fine-grained GitHub tokens share one user-facing family.
  reportFirstRealToken(state, path, "GitHub token", GITHUB_TOKEN, line);
  reportFirstRealToken(state, path, "npm token", NPM_TOKEN, line);
  reportFirstRealToken(state, path, "Slack token", SLACK_TOKEN, line);
  // Without binary-run context no label was trimmed away, so a label counts only when it is on this line.
  reportFirstRealApiToken(state, path, line, options.isLabelEarlier ?? false);
}

/**
 * Report an `sk-` API key that is labelled earlier in the line or stands alone, skipping obvious placeholders.
 *
 * @param state - scan state that records findings for the user
 * @param path - repository path named in the finding
 * @param line - one line of changed content; empty finds nothing
 * @param isLabelEarlier - true when a provider label was trimmed out of this line before the scanned text
 */
function reportFirstRealApiToken(
  state: ScanState,
  path: string,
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
      reportFinding(state, path, "API token");
      break;
    }
  }
}

/**
 * Report a token family when any match on the line is real, so an example value earlier on the line cannot hide a real secret.
 *
 * @param state - scan state that records findings for the user
 * @param path - repository path named in the finding
 * @param family - user-facing token family, such as "GitHub token"
 * @param pattern - global token pattern for this family
 * @param line - one line of changed content; empty finds nothing
 */
function reportFirstRealToken(
  state: ScanState,
  path: string,
  family: string,
  pattern: RegExp,
  line: string,
): void {
  // The first match that is not an obvious placeholder is enough to block the Stop.
  for (const match of line.matchAll(pattern)) {
    // A placeholder or example value is skipped, so a real token later on the line still reports.
    if (!isPlaceholderToken(match[0])) {
      reportFinding(state, path, family);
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
  // Keep headers and possible secrets or conflicts in every file, regardless of its extension.
  if (DIFF_GLOBAL_CANDIDATE.test(line)) return "global";
  // Other lines only need a closer look when they could assign credentials in a config file.
  return DIFF_STEM_CANDIDATE.test(line) ? "stem" : null;
}

// Scan one Git diff stream in the user's file and line order; empty added content produces no finding.
function scanDiffStream(state: ScanState, stream: string) {
  const section: DiffSection = {
    path: "",
    isScanningFile: false,
    isConfigFile: false,
    isExpectingHeader: false,
  };
  // Follow Git's order so each added line is checked against its own file's settings.
  for (const line of stream.split("\n")) {
    const candidate = diffCandidateKind(line);
    // Ordinary diff lines cannot select a file or trigger any of the checks below.
    if (candidate === null) continue;
    // A timeout leaves the rest of the diff unchecked, even if earlier files had no findings.
    if (!budgetCheck(state)) return;
    // A header names the file for later findings. Its own text is outside the user's added lines.
    if (candidate === "global" && consumeDiffHeader(state, section, line))
      continue;
    // After the destination header every '+' line is added content, including text that itself starts with '++'.
    if (!section.isScanningFile || !line.startsWith("+")) continue;
    // A generic password field triggers extra checks only in configuration and shell files.
    if (candidate === "global" || section.isConfigFile)
      scanLine(state, section.path, line.slice(1));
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
 * @returns False if Git failed or the budget ran out, so some added lines are unchecked
 */
function scanAddedLines(
  state: ScanState,
  diffCommand: string[],
  paths: string[],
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
  scanDiffStream(state, stream.toString("latin1"));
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
      for (const line of content.split("\n")) {
        const isGlobal = CONTENT_GLOBAL_CANDIDATE.test(line);
        // Skip lines without a possible finding. Only configuration and shell files need the extra assignment checks.
        if (!isGlobal && !(isConfigFile && CONTENT_STEM_CANDIDATE.test(line)))
          continue;
        // A long file can use up the remaining time before the next batch begins.
        if (!budgetCheck(state)) return;
        scanLine(state, path, line);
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
    reported: new Set<string>(),
    conflictPath: "",
    isConflictOpen: false,
    isBailed: false,
    incompleteKind: "",
    incompleteReason: "",
    binaryPaths: new Set<string>(),
    coverageGaps: new Map<
      string,
      { path: string; message: string; detail: string }
    >(),
    fileClasses: new Map<string, FileClass>(),
    fileSizes: new Map<string, number>(),
  };
}

// Check tracked edits first so the next pass can skip staged copies that contain exactly the same changes.
function scanTrackedChanges(
  state: ScanState,
  worktreePaths: string[],
  hasHead: boolean,
) {
  const scanned = new Set<string>();
  // Collect each tracked path once, including files already added to a repository with no commits.
  for (const path of worktreePaths)
    // With a baseline, Git supplies the changes. Before the first commit each file needs a full-content check.
    if (hasHead || admitWholeFile(state, path, "unborn worktree"))
      scanned.add(path);
  // Avoid starting a scan that has already timed out.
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
  for (const { path, message, detail } of state.coverageGaps.values()) {
    recordPostTurnResultFinding(state.context, "coverage-gap", message, path);
    // Direct runs print each gap here. Managed runs include it in the provider response.
    if (!state.context.managedResultMode)
      process.stderr.write(`post-turn-safety: scan incomplete. ${detail}\n`);
  }
}

// Remember provider labels trimmed from long lines. Binary files use a separate check for private-key headers.
interface TokenScanOptions {
  isLabelEarlier?: boolean;
  isBinaryRun?: boolean;
}

/**
 * One text reading of binary bytes, carried from chunk to chunk.
 *
 * - `pending` holds the line still waiting for its newline or NUL.
 * - `isLabelEarlier` remembers a provider label that a window trim removed from that line.
 * - `keyHeaderRunsLeft` counts how many more runs may still hold key data after a bare header in a compiled program; 0 means none is open.
 * - `isProgram` is true when the file is a compiled program, where a header needs key data before it is reported.
 */
interface BinaryTextView {
  pending: string;
  isLabelEarlier: boolean;
  keyHeaderRunsLeft: number;
  isProgram: boolean;
}

/**
 * Begin one reading of the byte stream before its first chunk identifies the file kind.
 *
 * @returns independent state for raw, even-position, or odd-position text
 */
function emptyBinaryTextView(): BinaryTextView {
  return {
    pending: "",
    isLabelEarlier: false,
    keyHeaderRunsLeft: 0,
    isProgram: false,
  };
}

/**
 * Tell whether bytes start a Python bytecode file: a two-byte version, CR LF, then a flags word that uses only its two lowest bits.
 *
 * @param bytes - the first bytes of the file; at least 8
 * @returns true when the bytes carry that header
 */
function isPythonBytecode(bytes: Buffer): boolean {
  return bytes.readUInt16BE(2) === 0x0d0a && bytes.readUInt32LE(4) <= 3;
}

/**
 * Tell whether bytes start a Windows program: "MZ", with the position of a "PE" signature stored at byte 60.
 *
 * @param bytes - the first bytes of the file; fewer than 64 means not a Windows program
 * @returns true when the stored position holds the signature inside these bytes
 */
function isWindowsProgram(bytes: Buffer): boolean {
  // An "MZ" start alone is two ordinary letters, so the signature it points to must be present too.
  if (bytes.length < 64 || bytes.readUInt16BE(0) !== 0x4d5a) return false;
  const signatureAt = bytes.readUInt32LE(60);
  return (
    signatureAt + 4 <= bytes.length &&
    bytes.readUInt32BE(signatureAt) === 0x50450000
  );
}

/**
 * Tell whether a file is a compiled program, library or bytecode file, judged by the signature in its first bytes.
 *
 * Such a file often holds key-header text in its string table with no key, so its headers need key data before they are reported.
 * Every other binary file is treated like text, where a header alone is reported.
 *
 * @param bytes - the first bytes of the file; fewer than 8 means not a program
 * @returns true for an ELF, Windows PE, Mach-O, static library, Java class, WebAssembly or Python bytecode file
 */
function isCompiledProgram(bytes: Buffer): boolean {
  // A file too short to hold a signature is not a program.
  if (bytes.length < 8) return false;
  return (
    // ELF, Mach-O, Java class and WebAssembly files start with a fixed four-byte number.
    PROGRAM_SIGNATURES.has(bytes.readUInt32BE(0)) ||
    // A static library is an ar archive, which starts with this text.
    bytes.toString("latin1", 0, 8) === "!<arch>\n" ||
    isPythonBytecode(bytes) ||
    isWindowsProgram(bytes)
  );
}

/**
 * Check whether a header in a compiled program has nearby key data on the same line.
 *
 * A Go program can embed a full credential in JSON with escaped newlines.
 * Unrelated text in a compiled program can also contain the header alone.
 *
 * @param run - one run of binary text that contains at least one key header
 * @returns True when at least one header has nearby text matching the key data pattern.
 */
function hasKeyDataOnHeaderRun(run: string): boolean {
  let rest = run;
  let header = PRIVATE_KEY.exec(rest);
  // Every header on the run is checked, so bare header text earlier on the line cannot hide a real key after it.
  while (header !== null) {
    rest = rest.slice(header.index + header[0].length);
    // Nearby text matching the key data pattern is enough to flag a possible embedded key.
    if (KEY_DATA_NEAR_HEADER.test(rest.slice(0, KEY_DATA_SEARCH_CHARS)))
      return true;
    header = PRIVATE_KEY.exec(rest);
  }
  return false;
}

/**
 * Check a section of binary text for likely secrets.
 *
 * A compiled library can contain a private-key header as ordinary text, so flag it only when nearby text also resembles key data.
 * Other binary files use the same header check as plain text.
 *
 * @param state - scan state that records findings for the user
 * @param path - repository path named in any finding
 * @param view - text view that remembers an open key header between runs
 * @param run - binary text between breaks or a window into a long line. An empty final line supplies no new matches.
 * @param isLabelEarlier - true when a provider label was trimmed out of this run's line
 */
function scanBinaryRun(
  state: ScanState,
  path: string,
  view: BinaryTextView,
  run: string,
  isLabelEarlier: boolean,
): void {
  // A bare header on an earlier run of a compiled program is still waiting for its key data.
  if (view.keyHeaderRunsLeft > 0) {
    // Text resembling key data soon after the header warrants a warning about a possible embedded key.
    if (KEY_DATA_NEAR_HEADER.test(run.slice(0, KEY_DATA_SEARCH_CHARS)))
      reportFinding(state, path, "private key block");
    view.keyHeaderRunsLeft -= 1;
  }
  // A header in a compiled library may be part of the program's ordinary strings.
  if (PRIVATE_KEY.test(run)) {
    // Outside a compiled program a header alone is reported, as in text; in a program a one-line key carries its data on the header's run.
    if (!view.isProgram || hasKeyDataOnHeaderRun(run)) {
      reportFinding(state, path, "private key block");
    } else {
      // A bare header in a program opens a short search for its key data; header text in a string table normally has none.
      view.keyHeaderRunsLeft = KEY_BODY_SEARCH_RUNS;
    }
  }
  scanTokens(state, path, run, { isLabelEarlier, isBinaryRun: true });
}

/**
 * Scan one chunk of a binary text view line by line, keeping an unfinished line for the next chunk.
 * Used for both the working file and its staged copy.
 *
 * @param state - scan state that records findings and the time budget
 * @param path - repository path named in any finding the user sees
 * @param view - text view whose unfinished line carries across chunks
 * @param text - next chunk of this view as latin1 text; empty adds nothing
 * @returns false when the time budget ran out, which leaves the turn blocked
 */
function scanBinaryView(
  state: ScanState,
  path: string,
  view: BinaryTextView,
  text: string,
): boolean {
  const combined = view.pending + text;
  const lastBreak = Math.max(
    combined.lastIndexOf("\n"),
    combined.lastIndexOf("\0"),
  );
  const carriedLabel = view.isLabelEarlier;
  view.pending = combined.slice(lastBreak + 1);
  // Only runs long enough to hold a secret are visited, so zero-padded assets and short binary fragments scan quickly.
  for (const match of combined
    .slice(0, Math.max(lastBreak, 0))
    .matchAll(BINARY_TEXT_RUN)) {
    // A spent budget stops here, and the user's turn stays blocked.
    if (!budgetCheck(state)) return false;
    // Only the run that finishes the carried line inherits a label trimmed from that line.
    scanBinaryRun(
      state,
      path,
      view,
      match[0],
      carriedLabel && match.index === 0,
    );
  }
  // A line break ended the carried line, so its trimmed label no longer applies.
  if (lastBreak >= 0) view.isLabelEarlier = false;
  // A huge run with no line break is scanned in windows, so a large asset is neither skipped nor held whole in memory.
  if (view.pending.length > BINARY_LINE_WINDOW_CHARS) {
    scanBinaryRun(state, path, view, view.pending, view.isLabelEarlier);
    // Remember a label about to be trimmed; the slice reaches a little into the kept tail, so a label cut in half still counts.
    view.isLabelEarlier ||= API_TOKEN_LABEL.test(
      view.pending.slice(0, -BINARY_LINE_OVERLAP_CHARS + 16),
    );
    view.pending = view.pending.slice(-BINARY_LINE_OVERLAP_CHARS);
  }
  return true;
}

/**
 * Check alternating bytes for ASCII characters stored as UTF-16, such as text saved by a Windows tool.
 *
 * Keep a byte only beside a NUL, as in A followed by a zero byte in UTF-16LE.
 * Separate other bytes so unrelated fragments from a library's symbol table cannot combine into a token.
 *
 * @param bytes - bytes to split; the byte after the last emitted one serves only as lookahead
 * @param offset - file position of `bytes[0]`; it keeps both views aligned across chunks
 * @param previousByte - the file byte just before `bytes`; -1 at the start of the file
 * @param end - number of leading bytes to emit; 0 emits nothing
 * @returns even-position and odd-position text, with NUL characters as separators
 */
function utf16Views(
  bytes: Buffer,
  offset: number,
  previousByte: number,
  end: number,
): [string, string] {
  const evenBytes = Buffer.allocUnsafe(Math.ceil(end / 2) + 1);
  const oddBytes = Buffer.allocUnsafe(Math.ceil(end / 2) + 1);
  let evenLength = 0;
  let oddLength = 0;
  // Each emitted byte goes to the view that matches its position in the whole file, not just in this chunk.
  for (let index = 0; index < end; index += 1) {
    const byte = bytes[index] as number;
    const before = index > 0 ? (bytes[index - 1] as number) : previousByte;
    const after = index + 1 < bytes.length ? (bytes[index + 1] as number) : -1;
    // Only a non-NUL byte with a NUL neighbour is a UTF-16 character; anything else becomes a separator.
    const decodedByte = byte !== 0 && (before === 0 || after === 0) ? byte : 0;
    // Even file positions carry UTF-16LE text that starts on an even byte, or UTF-16BE text that starts one byte later.
    if ((offset + index) % 2 === 0) evenBytes[evenLength++] = decodedByte;
    else oddBytes[oddLength++] = decodedByte;
  }
  return [
    evenBytes.toString("latin1", 0, evenLength),
    oddBytes.toString("latin1", 0, oddLength),
  ];
}

/**
 * Check one binary byte stream for secrets as raw text and as UTF-16 in either byte order.
 * Feed it each chunk in file order, then finish it; any false result leaves the agent's turn blocked.
 *
 * @param state - scan state that records findings and the time budget
 * @param path - repository path named in any finding the user sees
 * @returns feed and finish steps that report false when the time budget ran out
 */
function createBinaryTextScan(state: ScanState, path: string) {
  const raw = emptyBinaryTextView();
  const even = emptyBinaryTextView();
  const odd = emptyBinaryTextView();
  let isFirstChunk = true;
  // The last byte of each chunk waits for the next chunk, because its UTF-16 status depends on the byte after it.
  let heldBytes: Buffer = Buffer.alloc(0);
  let previousByte = -1;
  let offset = 0;
  // Emit the UTF-16 views for `block`, all but its last byte unless this is the end of the file.
  const scanUtf16 = (block: Buffer, isEnd: boolean): boolean => {
    const end = isEnd ? block.length : Math.max(block.length - 1, 0);
    const [evenText, oddText] = utf16Views(block, offset, previousByte, end);
    offset += end;
    // Remember the byte before the held one, so the next chunk can judge it.
    if (end > 0) previousByte = block[end - 1] as number;
    heldBytes = block.subarray(end);
    return (
      scanBinaryView(state, path, even, evenText) &&
      scanBinaryView(state, path, odd, oddText)
    );
  };
  return {
    /**
     * Check a chunk using each binary text view while retaining any character that crosses chunks.
     *
     * @param bytes - next consecutive block from the same open file
     * @returns true while the scan remains within its time budget
     */
    feed(bytes: Buffer): boolean {
      // The first chunk starts the file, so its leading bytes tell whether this is a compiled program.
      if (isFirstChunk) {
        isFirstChunk = false;
        const isProgram = isCompiledProgram(bytes);
        // All three readings of the file share the answer.
        for (const view of [raw, even, odd]) view.isProgram = isProgram;
      }
      // The caller reuses its read buffer, so the held byte is copied before the next read overwrites it.
      const block = Buffer.concat([heldBytes, bytes]);
      return (
        scanBinaryView(state, path, raw, bytes.toString("latin1")) &&
        scanUtf16(block, false)
      );
    },
    /**
     * Flush the final pending byte and any unterminated text lines before accepting coverage.
     *
     * @returns false when the budget prevents the final text from being checked
     */
    finish(): boolean {
      // The held last byte of the file has no byte after it, so it is judged here.
      if (!scanUtf16(heldBytes, true)) return false;
      // A spent budget means the last lines were never checked, so the turn stays blocked.
      if (!budgetCheck(state)) return false;
      // The file's last line has no terminator, so each view checks it here.
      for (const view of [raw, even, odd])
        scanBinaryRun(state, path, view, view.pending, view.isLabelEarlier);
      return true;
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
 * Choose what to compare staged text with, so that only lines a commit would add are checked.
 *
 * Starts Git to find the committed copy.
 *
 * @param state - scan state that records failures and the time budget
 * @param path - repository path of the staged text
 * @param blob - staged blob id; its length shows which hash the repository uses
 * @returns `HEAD` when the last commit holds text, or an empty tree when every staged line is new.
 * "unchanged" means the staged copy matches the commit. Null means Git failed.
 */
function stagedTextBaseline(
  state: ScanState,
  path: string,
  blob: string,
): string | null {
  const change = runGit(
    state,
    [
      "--literal-pathspecs",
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
  if (change.length === 0) return "unchanged";
  const emptyTree =
    blob.length === EMPTY_TREE_SHA256.length
      ? EMPTY_TREE_SHA256
      : EMPTY_TREE_SHA1;
  // Example record: ":100644 100644 <old blob> <new blob> M". A new file has mode 000000 and a submodule has 160000.
  const committedBlob = /^:1[02]0[0-7]{3} [0-7]{6} ([0-9a-f]+) /u.exec(
    change.toString("latin1"),
  )?.[1];
  if (committedBlob === undefined) return emptyTree;
  const start = readBlobStart(state, committedBlob);
  if (start === null) return null;
  // A binary copy has no earlier lines. Skipping it also keeps Git from printing a large old asset.
  return start.includes(0) ? emptyTree : "HEAD";
}

/**
 * Check the added lines of staged text that Git reports as binary, the way an ordinary staged file is checked.
 *
 * Text committed earlier cannot block an unrelated edit.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param path - repository path of the staged text
 * @param blob - staged blob id from the index; never empty
 * @returns False if Git could not supply the added lines. The turn remains blocked until they can be checked.
 */
function scanHiddenStagedText(
  state: ScanState,
  path: string,
  blob: string,
): boolean {
  const baseline = stagedTextBaseline(state, path, blob);
  if (baseline === null) return false;
  if (baseline === "unchanged") return true;
  return scanAddedLines(
    state,
    ["--literal-pathspecs", "diff", "--cached", "--text", baseline],
    [path],
  );
}

/**
 * Start Git to read the staged version through a pipe on Windows or a private temporary file on POSIX.
 *
 * This lets a user stage a large scene export without loading the entire asset into the hook's memory.
 *
 * @param state - scan state that records findings, failures and the time budget
 * @param path - repository path named in any finding the user sees
 * @param blob - staged blob id from the index; never empty
 * @returns False if the copy or scan cannot finish. The turn remains blocked until the staged version can be checked.
 */
async function scanStagedBlob(
  state: ScanState,
  path: string,
  blob: string,
): Promise<boolean> {
  if (!budgetCheck(state)) return false;
  const scan = createBinaryTextScan(state, path);
  const staged = { hasNulByte: false };
  try {
    const complete = await readStagedBlob(state, blob, (bytes) => {
      staged.hasNulByte ||= bytes.includes(0);
      return budgetCheck(state) && scan.feed(bytes);
    });
    if (complete === "timeout") markTimeout(state);
    if (!budgetCheck(state)) return false;
    if (complete) {
      if (!scan.finish()) return false;
      // Without a NUL byte the staged copy is text whose diff Git hides, so it also needs the line checks.
      return staged.hasNulByte || scanHiddenStagedText(state, path, blob);
    }
  } catch {
    // A broken pipe or an unavailable private directory can also consume the last of the budget.
    if (!budgetCheck(state)) return false;
  }
  markScanIncomplete(state, "command", "Git binary blob read failed");
  return false;
}

// A file replaced or touched during the read cannot support a completed check.
function isSameBinaryFile(before: Stats, after: Stats): boolean {
  return (
    after.isFile() &&
    after.size === before.size &&
    after.dev === before.dev &&
    after.ino === before.ino &&
    after.mtimeMs === before.mtimeMs &&
    after.ctimeMs === before.ctimeMs
  );
}

// Retain the working file's identity until all working and staged reads have finished.
function scanWorkingBinary(
  state: ScanState,
  path: string,
): Stats | "missing" | null {
  try {
    const before = lstatSync(path, { throwIfNoEntry: false });
    if (before === undefined) return "missing";
    // A path now pointing to a link or directory no longer identifies a readable asset.
    if (!before.isFile()) return null;
    const descriptor = openSync(path, "r");
    try {
      // If an editor replaced the file while it was opening, the scan cannot certify the original version.
      if (!isSameBinaryFile(before, fstatSync(descriptor))) return null;
      const scan = createBinaryTextScan(state, path);
      const result = readBinaryBlocks(
        descriptor,
        (bytes) => budgetCheck(state) && scan.feed(bytes),
      );
      if (!result || !scan.finish()) return null;
      // Git also reports suppressed text diffs as binary. Only a real NUL byte qualifies.
      return result.total === before.size && result.hasNulByte ? before : null;
    } finally {
      closeSync(descriptor);
    }
  } catch {
    // A user may have moved the asset after Git listed it. Report the gap once when the working copy check fails.
    return null;
  }
}

// A file can change or disappear while the scanner reads its staged copy or another file.
function workingBinaryIsStable(path: string, before: Stats): boolean {
  try {
    return isSameBinaryFile(before, lstatSync(path));
  } catch {
    // An asset deleted while another file was being checked invalidates the earlier result. Stop will ask for a retry.
    return false;
  }
}

// Keep the working file's identity for the final check, or give the user the reason to retry.
async function scanBinaryCopies(
  state: ScanState,
  path: string,
  blob: string | undefined,
): Promise<Stats | string> {
  const before = scanWorkingBinary(state, path);
  // Check the staged asset even if the user removed the working copy or replaced it with text.
  if (blob !== undefined && !(await scanStagedBlob(state, path, blob)))
    return process.platform === "win32"
      ? "binary check could not finish for the staged copy. Check that Git can read the staged file."
      : "binary check could not finish for the staged copy. Check that Git can read the staged file and that temporary storage is available.";
  // A changing file or text with its Git diff disabled needs review before the turn can end.
  if (before === null)
    return "binary check could not finish for the working copy. Check that the file is stable and readable. For text, check the Git diff attributes.";
  if (before === "missing")
    return "The working copy is missing. Restore the file or update the index if you intended to delete it, then retry.";
  return before;
}

// A check applies to this invocation only. Never infer completion from Git classification or a previous Stop.
async function checkBinaryFiles(state: ScanState): Promise<void> {
  const paths = [...state.binaryPaths];
  const batches = chunksOf(paths);
  // Either lookup can exhaust the budget. Keep that separate from an unreadable index.
  const lookup = (step: "identify" | "verify") => {
    const ids = stagedBlobIds(state, batches, GIT_OUTPUT_LIMIT_BYTES);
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
  // Confirm both views at the end, including files read early in a long batch.
  const current = lookup("verify");
  if (current === null) return;
  const unstable = checked.find(
    ({ path, before }) =>
      current.get(path) !== blobs.get(path) ||
      !workingBinaryIsStable(path, before),
  );
  // If a user saves or stages another version during the scan, ask them to retry against the new content.
  if (unstable) {
    markCoverageGap(
      state,
      unstable.path,
      "binary check could not finish. The file changed or became unavailable. Retry when it is stable and readable.",
    );
    return;
  }
  // A timeout or a finding still blocks this turn even if all the file identities match.
  if (!budgetCheck(state) || state.findings > 0) return;
  recordBinaryChecks(state.context, state.binaryPaths);
}

// Finish any eligible binary checks before recording the coverage and findings for this Stop.
async function recordScanCoverage(state: ScanState): Promise<void> {
  const context = state.context;
  // Run the extra binary checks only when they are the last obstacle to ending the turn.
  if (
    state.binaryPaths.size > 0 &&
    state.findings === 0 &&
    !state.isBailed &&
    state.coverageGaps.size === 0
  )
    await checkBinaryFiles(state);
  context.detectedFindings = state.findings;
  context.incomplete = state.isBailed;
  context.coverageGap =
    state.coverageGaps.size > 0 || state.binaryPaths.size > 0;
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
    process.stderr.write(
      "post-turn-safety: fix or remove the flagged changed content before stopping.\n",
    );
    return 2;
  }
  // When only full-text coverage is missing, completed binary checks let the turn finish with a warning.
  if (context.binaryFilesChecked !== undefined) {
    // Print one terminal warning for direct runs. Managed runs deliver the count through the provider.
    if (!context.managedResultMode)
      process.stderr.write(
        `post-turn-safety: ${binaryCheckWarning(context.binaryFilesChecked)}\n`,
      );
    return 0;
  }
  return context.coverageGap || state.isBailed ? 2 : 0;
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
