/**
 * Look for secrets in the bytes of one binary file, such as a compiled library or a design asset.
 *
 * Git shows no text diff for these files, so the scanner feeds their bytes here before it lets a turn end with a warning.
 * The scanner decides which files to check, reads staged copies and reports what could not be covered.
 */
import { closeSync, fstatSync, lstatSync, openSync, type Stats } from "node:fs";
import { readBinaryBlocks } from "./recovery.mjs";

// Longest unbroken binary run held in memory; a longer run is scanned, then trimmed to its tail.
const BINARY_LINE_WINDOW_CHARS = 1_048_576;
// Repeat enough text for a connection URL or key to match even if the previous window ended mid-host or mid-key.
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
// The shortest connection URL needs a scheme, user, password and dotted host, which fit in 11 characters.
const BINARY_TEXT_RUN = /[^\n\0]{11,}/gu;
// A provider label anywhere before an `sk-` token marks it as an API key, even when the token is glued to other text.
export const API_TOKEN_LABEL = /OPENAI|ANTHROPIC|API_KEY|TOKEN/u;
// Encrypted PKCS#8 and PGP key blocks expose key material too, so they block like the other private-key headers.
export const PRIVATE_KEY =
  /-----BEGIN[ \t\n\v\f\r](RSA[ \t\n\v\f\r]|DSA[ \t\n\v\f\r]|EC[ \t\n\v\f\r]|OPENSSH[ \t\n\v\f\r]|ENCRYPTED[ \t\n\v\f\r])?PRIVATE[ \t\n\v\f\r]KEY-----|-----BEGIN[ \t\n\v\f\r]PGP[ \t\n\v\f\r]PRIVATE[ \t\n\v\f\r]KEY[ \t\n\v\f\r]BLOCK-----/u;
// Text examined for key data after a header and at the start of each later line; it bounds the cost of one check on hostile input.
const KEY_DATA_SEARCH_CHARS = 1_024;
// First four bytes of an ELF, Mach-O, Java class or WebAssembly file, read as one big-endian number.
const PROGRAM_SIGNATURES = new Set([
  0x7f454c46, 0xfeedface, 0xfeedfacf, 0xcefaedfe, 0xcffaedfe, 0xcafebabe,
  0x0061736d,
]);

/** What the scanner supplies for one file, so binary text gets the same token checks, findings and time budget as ordinary text. */
export interface BinaryScanChecks {
  isWithinBudget: () => boolean;
  reportFinding: (family: string) => void;
  scanTokens: (
    run: string,
    isLabelEarlier: boolean,
    isPartial: boolean,
  ) => void;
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
 * @param checks - token checks, findings and time budget for this file
 * @param view - text view that remembers an open key header between runs
 * @param run - binary text between breaks or a window into a long line. An empty final line supplies no new matches.
 * @param isLabelEarlier - true when a provider label was trimmed out of this run's line
 * @param isPartial - true when the next window will repeat this run's tail and supply the next character
 */
function scanBinaryRun(
  checks: BinaryScanChecks,
  view: BinaryTextView,
  run: string,
  isLabelEarlier: boolean,
  isPartial = false,
): void {
  // Only a connection URL can match below 20 characters. Short strings must not use up the search for data after a private-key header.
  if (run.length < 20) {
    if (run.includes("://")) checks.scanTokens(run, false, false);
    return;
  }
  // A bare header on an earlier run of a compiled program is still waiting for its key data.
  if (view.keyHeaderRunsLeft > 0) {
    // Text resembling key data soon after the header warrants a warning about a possible embedded key.
    if (KEY_DATA_NEAR_HEADER.test(run.slice(0, KEY_DATA_SEARCH_CHARS)))
      checks.reportFinding("private key block");
    view.keyHeaderRunsLeft -= 1;
  }
  // A header in a compiled library may be part of the program's ordinary strings.
  if (PRIVATE_KEY.test(run)) {
    // Outside a compiled program a header alone is reported, as in text; in a program a one-line key carries its data on the header's run.
    if (!view.isProgram || hasKeyDataOnHeaderRun(run)) {
      checks.reportFinding("private key block");
    } else {
      // A bare header in a program opens a short search for its key data; header text in a string table normally has none.
      view.keyHeaderRunsLeft = KEY_BODY_SEARCH_RUNS;
    }
  }
  checks.scanTokens(run, isLabelEarlier, isPartial);
}

/**
 * Scan one chunk of a binary text view line by line, keeping an unfinished line for the next chunk.
 * Used for both the working file and its staged copy.
 *
 * @param checks - token checks, findings and time budget for this file
 * @param view - text view whose unfinished line carries across chunks
 * @param text - next chunk of this view as latin1 text; empty adds nothing
 * @returns false when the time budget ran out, which leaves the turn blocked
 */
function scanBinaryView(
  checks: BinaryScanChecks,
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
    if (!checks.isWithinBudget()) return false;
    // Only the run that finishes the carried line inherits a label trimmed from that line.
    scanBinaryRun(checks, view, match[0], carriedLabel && match.index === 0);
  }
  // A line break ended the carried line, so its trimmed label no longer applies.
  if (lastBreak >= 0) view.isLabelEarlier = false;
  // A huge run with no line break is scanned in windows, so a large asset is neither skipped nor held whole in memory.
  if (view.pending.length > BINARY_LINE_WINDOW_CHARS) {
    scanBinaryRun(checks, view, view.pending, view.isLabelEarlier, true);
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
 * @param checks - token checks, findings and time budget for this file
 * @returns feed and finish steps that report false when the time budget ran out
 */
export function createBinaryTextScan(checks: BinaryScanChecks) {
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
      scanBinaryView(checks, even, evenText) &&
      scanBinaryView(checks, odd, oddText)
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
        scanBinaryView(checks, raw, bytes.toString("latin1")) &&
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
      if (!checks.isWithinBudget()) return false;
      // The file's last line has no terminator, so each view checks it here.
      for (const view of [raw, even, odd])
        scanBinaryRun(checks, view, view.pending, view.isLabelEarlier);
      return true;
    },
  };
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

/**
 * Check the working copy and keep its identity until all working and staged reads have finished.
 *
 * @param checks - token checks, findings and time budget for this file
 * @param path - repository path of the working copy
 * @returns The file's identity and whether it holds a NUL byte, "missing" when it is absent, or null when it could not be fully read.
 */
export function scanWorkingBinary(
  checks: BinaryScanChecks,
  path: string,
): { identity: Stats; hasNulByte: boolean } | "missing" | null {
  try {
    const before = lstatSync(path, { throwIfNoEntry: false });
    if (before === undefined) return "missing";
    // A path now pointing to a link or directory no longer identifies a readable asset.
    if (!before.isFile()) return null;
    const descriptor = openSync(path, "r");
    try {
      // If an editor replaced the file while it was opening, the scan cannot certify the original version.
      if (!isSameBinaryFile(before, fstatSync(descriptor))) return null;
      const scan = createBinaryTextScan(checks);
      const result = readBinaryBlocks(
        descriptor,
        (bytes) => checks.isWithinBudget() && scan.feed(bytes),
      );
      if (!result || !scan.finish() || result.total !== before.size)
        return null;
      // Git also reports text as binary, for example after an edit removed its only NUL byte. The caller checks such text line by line.
      return { identity: before, hasNulByte: result.hasNulByte };
    } finally {
      closeSync(descriptor);
    }
  } catch {
    // A user may have moved the asset after Git listed it. Report the gap once when the working copy check fails.
    return null;
  }
}

/**
 * Tell whether the working copy is still the checked file. It can change or disappear while the scanner reads its staged copy or another file.
 *
 * @param path - repository path of the working copy
 * @param before - identity kept when the file was checked
 * @returns False when the file changed or is gone, so the turn stays blocked until a retry.
 */
export function workingBinaryIsStable(path: string, before: Stats): boolean {
  try {
    return isSameBinaryFile(before, lstatSync(path));
  } catch {
    // An asset deleted while another file was being checked invalidates the earlier result. Stop will ask for a retry.
    return false;
  }
}
