/**
 * Shell syntax primitives the Node deny hooks use to find the command an agent's shell line would really run.
 * They strip redirections, comments and subshell parentheses, count command substitutions, read what cmd, PowerShell and WSL
 * launchers or `if` statements would execute, and compose the wrapper parsers from policy-prefixes.mts and policy-words.mts.
 *
 * The exported helpers port functions of the Bash guard under workflow/hooks/deny-dangerous/, which stays the reference until
 * the Node runtime replaces it. Nothing here executes text or expands shell syntax: when a shape cannot be read safely the
 * helpers return null, "unresolved" or -1 so the hook can refuse the command with a reason instead of guessing what would run.
 */
import {
  dropFirstPolicyShellWord,
  isPolicyAnsiQuoteStart,
  isPolicyShellCommentBoundary,
  isPolicySubshellCommandSubstitution,
  joinPolicyShellWords,
  policyArgvAfter,
  splitPolicyCommandWords,
  splitPolicyShellWords,
  splitPolicyShellWordsAfter,
  normalizeLeadingPolicyWord,
  normalizePolicyGitExecutableWord,
  normalizePolicyGhExecutableWord,
  normalizePolicyEnvPrefix,
  startsWithPolicyAssignment,
  stripPolicyAssignmentPrefix,
  stripPolicyXargsPayload,
  stripPolicyWatchPayload,
  stripPolicyParallelPayload,
  unquotePolicyWrapperOption,
  type PolicyWrapperPayload,
  type PolicyWordJoinMode,
  policySpanEnd,
} from "./policy-words.mjs";
import { asciiLowerCase } from "./policy-input.mjs";
import {
  normalizePolicyTimePrefix,
  normalizePolicySudoPrefix,
  normalizePolicyExecPrefix,
  normalizePolicyTimeoutPrefix,
  normalizePolicySetsidPrefix,
  normalizePolicyStdbufPrefix,
  normalizePolicyIonicePrefix,
  normalizePolicyTasksetPrefix,
  normalizePolicyChrtPrefix,
  normalizePolicyFlockPrefix,
} from "./policy-prefixes.mjs";

/** Refusal for a command whose program the guards cannot find. An unquoted variable after a wrapper is its most common cause. */
export const syntaxRefusal =
  "Cannot inspect command syntax; use a literal executable and supported wrapper options. " +
  'After a wrapper such as timeout, put a variable in double quotes, e.g. timeout 60 "$BIN" --version.';

// A redirection word on its own (`2>`, `{fd}>`, `&>>`) takes the next word as its target; an attached form (`>out`) is complete by itself.
const redirectionOperatorWord =
  /^(?:(?:[0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:<<<|<<-|<<|<>|>>\||>>|>\||>&|<&|>|<)|&>>|&>)$/u;
const redirectionAttachedWord =
  /^(?:(?:[0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})?(?:<<<|<<-|<<|<>|>>\||>>|>\||>&|<&|>|<)|&>>|&>).+$/su;

/**
 * Reveal the command that follows leading redirections, e.g. `2>err >out git status` is judged as `git status`.
 * The remaining words are re-joined as plain text, so their quoting is dropped: `>f git 'a b'` becomes `git a b`, as in the Bash guard.
 *
 * @param command - one shell command segment; empty text, or a segment with no leading redirection, yields "absent"
 * @returns "command" with the text after the redirections, or "absent" when nothing was stripped or no command word remains
 */
export function stripLeadingPolicyShellRedirections(
  command: string,
): PolicyWrapperPayload {
  // No redirection starts with a letter, so an ordinary command is not read to its end.
  if (/^[A-Za-z_]/u.test(command)) return { kind: "absent" };
  const words = splitPolicyCommandWords(command);
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    // A separate operator with no target word is incomplete syntax, so there is no command to reveal.
    if (redirectionOperatorWord.test(word)) {
      if (index + 1 >= words.length) return { kind: "absent" };
      index += 2;
    } else if (redirectionAttachedWord.test(word)) index++;
    else break;
  }
  return index > 0 && index < words.length
    ? {
        kind: "command",
        command: joinPolicyShellWords(
          splitPolicyShellWordsAfter(command, index),
          0,
        ),
      }
    : { kind: "absent" };
}

/** Quote and backslash-escape state carried while one command is scanned character by character. */
interface RedirectQuoteState {
  quote: string;
  escaped: boolean;
  ansiQuote?: boolean;
  /** Set once the end of quoted text or a substitution could not be found. */
  flat?: boolean;
}

/**
 * Track quotes and backslash escapes so an operator inside `'>'` or after `\` stays argument text instead of becoming a redirection.
 *
 * @param state - quote and escape state carried across characters; updated in place
 * @param char - the current character
 * @param ansiStart - whether this quote follows an unescaped dollar
 * @returns true when the character was quote or escape bookkeeping that the caller must not interpret
 */
function consumeRedirectQuote(
  state: RedirectQuoteState,
  char: string,
  ansiStart = false,
): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if ((state.quote !== "'" || state.ansiQuote) && char === "\\") {
    state.escaped = true;
    return true;
  }
  if (state.quote !== "") {
    if (char === state.quote) state.quote = "";
    return true;
  }
  if (char === "'" || char === '"') {
    state.quote = char;
    state.ansiQuote = ansiStart;
    return true;
  }
  return false;
}

/**
 * Drop one redirection operator and its target word from the front of the text, e.g. `>out --jq .name` becomes `--jq .name`.
 * Heredocs and process substitutions have their own parsers, and an operator with no target cannot be read, so those return null.
 *
 * @param input - text starting at the redirection operator
 * @returns the text after the target word, or null when the shape is not a plain redirection or has no target
 */
function skipPolicyRedirectTarget(input: string): string | null {
  if (
    input.startsWith("<<") ||
    input.startsWith("<(") ||
    input.startsWith(">(")
  )
    return null;
  const operator = /^(?:&>>|>>|>&|<&|<>|>\||&>|[<>])/u.exec(input);
  if (operator === null) return null;
  const target = input
    .slice(operator[0].length)
    .replace(/^[ \t\r\n\v\f]+/u, "");
  return target === "" ? null : dropFirstPolicyShellWord(target);
}

/**
 * Tell whether the character at this position opens a redirection (`<`, `>` or `&>`); callers have already excluded quoted text.
 *
 * @param input - the command text being scanned
 * @param index - character position to test
 * @returns true when a redirection operator starts here
 */
function isPolicyRedirectStart(input: string, index: number): boolean {
  const char = input.charAt(index);
  return char === "<" || char === ">" || input.slice(index, index + 2) === "&>";
}

/**
 * Remove every redirection from a request line so a rule sees only the words the tool itself receives,
 * e.g. `gh api repos >out 2>&1` becomes `gh api repos`, and a bare descriptor number such as `2` goes with its operator.
 * Quoted and escaped operators stay as data; a heredoc, process substitution, dangling operator or unfinished quote returns null.
 *
 * @param command - one request command line
 * @returns the line with each redirection replaced by a space, or null when it cannot be read safely and the hook must refuse it
 */
export function stripPolicyShellRedirections(command: string): string | null {
  let input = command;
  let output = "";
  let wordStart = 0;
  let index = 0;
  const state: RedirectQuoteState = { quote: "", escaped: false };
  while (index < input.length) {
    const char = input.charAt(index);
    if (consumeRedirectQuote(state, char, isPolicyAnsiQuoteStart(input, index)))
      output += char;
    else if (isPolicyRedirectStart(input, index)) {
      // A word made only of digits right before the operator is its descriptor (`2>`), not an argument, so it goes too.
      if (/^[0-9]+$/u.test(output.slice(wordStart)))
        output = output.slice(0, wordStart);
      const rest = skipPolicyRedirectTarget(input.slice(index));
      if (rest === null) return null;
      // Scanning restarts on the text after the target, with a space marking where the redirection was.
      input = rest;
      index = 0;
      output += " ";
      wordStart = output.length;
      continue;
    } else {
      output += char;
      if (/[ \t\r\n\v\f]/u.test(char)) wordStart = output.length;
    }
    index++;
  }
  // An open quote or trailing backslash means the line is incomplete, and incomplete syntax is never judged as safe.
  return state.quote !== "" || state.escaped ? null : output;
}

/** One parenthesised or braced native group split into the text inside it and the text after its closer. */
export interface PolicyNativeCommandGroup {
  body: string;
  tail: string;
}

// Opening delimiter to its closer; only these two group shapes are inspected.
const nativeGroupClosers = new Map([
  ["(", ")"],
  ["{", "}"],
]);

/**
 * Track native shell quoting while scanning for a group delimiter: cmd escapes with `^` and quotes only with `"`,
 * while PowerShell escapes with a backtick and also quotes with `'`.
 *
 * @param state - quote and escape state carried across characters; updated in place
 * @param char - the current character
 * @param escape - the host's escape character, `^` for cmd or a backtick for PowerShell
 * @returns true when the character was quote or escape bookkeeping and cannot open or close a group
 */
function consumeNativeGroupQuote(
  state: RedirectQuoteState,
  char: string,
  escape: string,
): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.quote !== "'" && char === escape) {
    state.escaped = true;
    return true;
  }
  if (state.quote !== "") {
    if (char === state.quote) state.quote = "";
    return true;
  }
  if (char === '"' || (escape === "\x60" && char === "'")) {
    state.quote = char;
    return true;
  }
  return false;
}

/**
 * Split a cmd or PowerShell group that starts at the first character, e.g. `(echo safe) rest` into body `echo safe` and tail ` rest`.
 * Nested groups and quoted or escaped delimiters stay inside the body, so a later recursive check judges the whole branch.
 *
 * @param input - text whose first character should be `(` or `{`
 * @param host - `cmd` or `cmd.exe` selects caret escaping; any other value, including the empty default, uses PowerShell rules
 * @returns the body and tail, or null when the text does not start a group or the group never closes
 */
export function findPolicyNativeCommandGroup(
  input: string,
  host = "",
): PolicyNativeCommandGroup | null {
  const open = input.charAt(0);
  const close = nativeGroupClosers.get(open);
  if (close === undefined) return null;
  const escape = host === "cmd" || host === "cmd.exe" ? "^" : "\x60";
  const state: RedirectQuoteState = { quote: "", escaped: false };
  let depth = 0;
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (consumeNativeGroupQuote(state, char, escape)) continue;
    if (char === open) depth++;
    else if (char === close) {
      depth--;
      // Depth zero means this closer matches the opening character, so the group and its tail are known.
      if (depth === 0)
        return { body: input.slice(1, index), tail: input.slice(index + 1) };
    }
  }
  return null;
}

/** Quote state for substitution counting, where single and double quotes have different meanings. */
interface SubstitutionQuoteState {
  single: boolean;
  double: boolean;
  escaped: boolean;
  ansiQuote?: boolean;
}

/**
 * Track quoting for substitution counting: single quotes and escapes hide `$(`, while double quotes keep it executable.
 *
 * @param state - single, double and escape flags carried across characters; updated in place
 * @param char - the current character
 * @returns true when the character must not be counted, either as bookkeeping or because it sits inside single quotes
 */
function substitutionBackslashStarts(
  state: SubstitutionQuoteState,
  char: string,
): boolean {
  return (!state.single || state.ansiQuote === true) && char === "\\";
}

/**
 * Advance quote state before testing whether a substitution opener is executable.
 *
 * @param state - quote state carried between shell characters
 * @param char - character currently being inspected
 * @param ansiStart - whether this apostrophe begins ANSI-C quoting
 * @returns true when the character was consumed by quote or escape handling
 */
function consumeSubstitutionQuote(
  state: SubstitutionQuoteState,
  char: string,
  ansiStart = false,
): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (substitutionBackslashStarts(state, char)) {
    state.escaped = true;
    return true;
  }
  if (!state.double && char === "'") {
    state.single = !state.single;
    state.ansiQuote = state.single && ansiStart;
    return true;
  }
  if (!state.single && char === '"') {
    state.double = !state.double;
    return true;
  }
  return state.single;
}

/**
 * Count the `$(`, `<(` and `>(` openers that can run nested commands, so the hook can cap how many it inspects recursively.
 * Arithmetic is skipped; separately closed subshell parentheses count as executable substitution.
 * An opener inside single quotes or after a backslash is literal text.
 *
 * @param input - one command text
 * @returns the number of executable substitution openers; zero for plain text
 */
export function countPolicySubstitutionOpeners(input: string): number {
  const state: SubstitutionQuoteState = {
    single: false,
    double: false,
    escaped: false,
  };
  let count = 0;
  for (let index = 0; index < input.length; index++) {
    if (
      consumeSubstitutionQuote(
        state,
        input.charAt(index),
        isPolicyAnsiQuoteStart(input, index),
      )
    )
      continue;
    const pair = input.slice(index, index + 2);
    if (
      pair === "$(" &&
      (input.charAt(index + 2) !== "(" ||
        isPolicySubshellCommandSubstitution(
          Buffer.from(input),
          Buffer.byteLength(input.slice(0, index)),
        ))
    )
      count++;
    else if (pair === "<(" || pair === ">(") count++;
  }
  return count;
}

/** Return the end of double-quoted text or a substitution that opens here, or -1 when quotes must be paired one by one. */
function nestedSpanEnd(
  state: RedirectQuoteState,
  input: string,
  index: number,
): number {
  if (state.flat || state.escaped || state.quote !== "") return -1;
  const end = policySpanEnd(input, index);
  state.flat = end === -1;
  return end ?? -1;
}

/**
 * Cut a trailing shell comment so `git status # later` is judged as `git status`, while `echo '#'` and `safe#word` keep their hashes.
 * A `#` starts a comment only at an unescaped word boundary, outside quotes.
 *
 * @param input - one command text
 * @returns the text before the comment with trailing ASCII whitespace removed; empty when the whole line was a comment
 */
export function stripUnquotedPolicyShellComments(input: string): string {
  const state: RedirectQuoteState = { quote: "", escaped: false };
  let output = "";
  for (let index = 0; index < input.length; index++) {
    const end = nestedSpanEnd(state, input, index);
    if (end >= 0) {
      output += input.slice(index, end + 1);
      index = end;
      continue;
    }
    const char = input.charAt(index);
    if (
      !consumeRedirectQuote(
        state,
        char,
        isPolicyAnsiQuoteStart(input, index),
      ) &&
      char === "#"
    ) {
      if (isPolicyShellCommentBoundary(output)) break;
    }
    output += char;
  }
  return output.replace(/[ \t\r\n\v\f]+$/u, "");
}

/**
 * Find the first `)` that closes nothing, which marks where a subshell segment ends once its opening `(` has been removed.
 * The offset is in UTF-8 bytes to match the Bash guard's C-locale indexing, so callers slice with Buffer rather than string indexes.
 *
 * @param input - one command text
 * @param ignored - byte offsets of `)` characters to read past, such as one that ends a `case` pattern
 * @returns the byte offset of the unmatched closer, or -1 when every closer is matched, quoted or escaped
 */
export function findUnmatchedPolicyClosingParen(
  input: string,
  ignored: ReadonlySet<number> = new Set(),
): number {
  const bytes = Buffer.from(input, "utf8");
  const quoteInput = bytes.toString("latin1");
  const state: RedirectQuoteState = { quote: "", escaped: false };
  let depth = 0;
  for (let byteIndex = 0; byteIndex < bytes.length; byteIndex++) {
    const end = nestedSpanEnd(state, quoteInput, byteIndex);
    if (end >= 0) {
      byteIndex = end;
      continue;
    }
    // Multi-byte UTF-8 continuation bytes never equal a quote, backslash or parenthesis, so byte-wise scanning is safe.
    const char = String.fromCharCode(bytes[byteIndex] ?? 0);
    if (
      consumeRedirectQuote(
        state,
        char,
        isPolicyAnsiQuoteStart(quoteInput, byteIndex),
      )
    )
      continue;
    if (char === "(") depth++;
    else if (char === ")" && !ignored.has(byteIndex)) {
      depth--;
      if (depth < 0) return byteIndex;
    }
  }
  return -1;
}

/** A `case` word where a command can start: first, or after a pipe, a bracket, a keyword such as `do`, or `time` with its options. */
const caseListStart =
  /(?:^|[|&(){])[ \t\r\n\v\f]*(?:(?:do|then|else|if|elif|while|until|time|-p|--|coproc|!|\{)[ \t\r\n\v\f]+)*case(?=[ \t\r\n\v\f])/gu;

/** A header ending at `in` leaves the first pattern for the next nonempty segment. */
function endsWithCaseHeader(segment: string): boolean {
  // Bash also accepts a line break between the word and `in`.
  if (segment === "in") return true;
  for (const match of segment.matchAll(caseListStart)) {
    const word = segment.slice(match.index + match[0].length);
    if (dropFirstPolicyShellWord(word) === "in") return true;
  }
  return false;
}

/** Find the next segment after the separator at `end`. The splitter skips each comment through the end of its line. */
function nextSegmentOffset(input: string, end: number): number {
  if (input[end] === "#") {
    const newline = input.indexOf("\n", end);
    return newline < 0 ? input.length : newline + 1;
  }
  const pair = input.slice(end, end + 2);
  return end + (pair === "&&" || pair === "||" ? 2 : 1);
}

/**
 * Locate patterns that start their own segment. Only a case header or an arm terminator (`;;`, `;&`, `;;&`)
 * can introduce one. A newline inside the arm may instead introduce a subshell such as `(ls | sh)`.
 *
 * @param input - the command chain before splitting
 * @param segments - the splitter's original segments, including empty ones between adjacent separators
 * @returns indexes where the first word may be a case pattern
 */
export function policyCasePatternSegments(
  input: string,
  segments: readonly string[],
): Set<number> {
  const patterns = new Set<number>();
  if (!input.includes("case")) return patterns;
  let offset = 0;
  let pending = false;
  for (const [index, raw] of segments.entries()) {
    const start = input.indexOf(raw, offset);
    if (start < 0) break;
    const segment = raw.replace(/^[ \t\r\n\v\f]+|[ \t\r\n\v\f]+$/gu, "");
    const end = start + raw.length;
    const separator = input.slice(end, end + 2);
    if (segment !== "") {
      if (pending) patterns.add(index);
      pending =
        /^[#\n]/u.test(separator) &&
        segment.endsWith("in") &&
        endsWithCaseHeader(segment);
    }
    // The splitter leaves the separators out. Inspect their original spelling so blank lines never stand in for `;;`.
    if (separator === ";;" || separator === ";&") pending = true;
    offset = nextSegmentOffset(input, end);
  }
  return patterns;
}

/**
 * Tell whether a `)` ends the pattern of a `case` list, as in `do case $x in a) ls`. Without that bracket, `ls` reads as an argument.
 *
 * @param before - the command up to the bracket, from its start or from the unmatched bracket before it
 * @returns true only when the list stands where a command can start and this bracket is the first one that ends its pattern
 */
function endsPolicyCasePattern(before: string): boolean {
  for (const match of before.matchAll(caseListStart)) {
    const start = match.index + match[0].length - "case".length;
    const lead = before.slice(0, start);
    // Nothing is left only when this bracket, and not an earlier one, ends the pattern. In quoted text, `lead` hides the added bracket.
    if (
      stripPolicyCasePrefix(`${before.slice(start)})`) === "" &&
      findUnmatchedPolicyClosingParen(`${lead})`) === Buffer.byteLength(lead)
    )
      return true;
  }
  return false;
}

/**
 * Unwrap subshell parentheses so `(git status)` or `(( git status ))` is judged as `git status`.
 * Leading `(` characters are dropped and each unmatched `)` becomes a space; quoted, escaped and `$(` parentheses are untouched.
 * The `)` that ends the pattern of a `case` list stays, so the command after it can still be found.
 *
 * @param input - one command segment
 * @returns the unwrapped text with surrounding ASCII whitespace trimmed; a segment with no parentheses comes back unchanged
 */
export function stripPolicySubshellParentheses(input: string): string {
  let text = input.replace(/^[ \t\r\n\v\f]+/u, "");
  while (text.startsWith("("))
    text = text.slice(1).replace(/^[ \t\r\n\v\f]+/u, "");
  const kept = new Set<number>();
  let searched = 0;
  for (;;) {
    const closerByteOffset = findUnmatchedPolicyClosingParen(text, kept);
    if (closerByteOffset < 0) break;
    const bytes = Buffer.from(text, "utf8");
    const before = bytes.subarray(searched, closerByteOffset).toString("utf8");
    // The first unmatched `)` after a list starts ends its pattern, so the text before this one needs no second look.
    searched = closerByteOffset + 1;
    if (endsPolicyCasePattern(before)) {
      kept.add(closerByteOffset);
      continue;
    }
    text =
      bytes.subarray(0, closerByteOffset).toString("utf8") +
      " " +
      bytes.subarray(closerByteOffset + 1).toString("utf8");
  }
  return text.replace(/[ \t\r\n\v\f]+$/u, "");
}

/** What the dispatcher already knows about a segment: its verb, and whether a redirection or a pipe is present. */
export interface PolicyReadOnlyContext {
  verb: string;
  hasRedirect: boolean;
  hasPipe: boolean;
}

// Inspection commands that only read when run on their own; `sed` is handled separately because `-i` edits files in place.
const directReadOnlyVerbs = new Set([
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "ack",
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "wc",
  "file",
  "diff",
  "printf",
  "echo",
  "read",
  "ls",
  "stat",
  "test",
]);

/**
 * Decide whether a segment is a plain read such as `cat file` or `grep needle src`, so write-policy rules can skip it.
 * Any redirection or pipe disqualifies it, because `cat secrets > out` and `cat file | sh` are no longer just reading.
 * `sed` counts only without `-i` or `--in-place`, which would edit the file.
 *
 * @param command - the segment text, used only to look for sed's in-place options
 * @param context - the segment verb plus whether a redirect or pipe was seen; the verb is matched exactly, so `CAT` is not `cat`
 * @returns true when the segment only reads and may bypass write checks
 */
export function isUnredirectedUnpipedPolicyReadOnly(
  command: string,
  context: PolicyReadOnlyContext,
): boolean {
  if (context.hasRedirect || context.hasPipe) return false;
  if (directReadOnlyVerbs.has(context.verb)) return true;
  return (
    context.verb === "sed" &&
    !/sed[ \t\r\n\v\f]+(?:-[A-Za-z]*i|--in-place)/u.test(command)
  );
}

/**
 * Join the words a Windows host would run into one payload; an empty join means the host was given nothing visible to run.
 *
 * @param words - the host's split words
 * @param index - position of the first payload word; at or past the end yields "absent"
 * @param mode - how to re-join: `text` as typed, `argv` quoting every word, `wsl-shell` quoting only words that contain spaces
 * @returns "command" with the joined payload, or "absent" when nothing remains
 */
function nativePolicyPayload(
  words: readonly string[],
  index: number,
  mode: PolicyWordJoinMode,
): PolicyWrapperPayload {
  const command = joinPolicyShellWords(words, index, mode);
  return command === "" ? { kind: "absent" } : { kind: "command", command };
}

/**
 * Find the command `cmd` runs inline, e.g. `cmd /c git status` or `cmd /Cgit status` is judged as `git status`.
 * Display switches such as `/q`, `/v:on` or `/t:1` are skipped; `/?` only prints help; an unknown slash switch is "unresolved".
 * A first word that is not a switch at all (`cmd plain words`) gives cmd nothing inline, so it is "absent".
 *
 * @param words - the whole cmd command split into words, the executable first
 * @returns "command" with the inline text, "absent" when cmd runs nothing inline, "unresolved" for an unknown switch
 */
function readPolicyCmdPayload(words: readonly string[]): PolicyWrapperPayload {
  for (let index = 1; index < words.length; index++) {
    const rawWord = words[index] ?? "";
    // MSYS shells pass `//c` for `/c`, so a doubled slash is folded before matching.
    const option = asciiLowerCase(rawWord).replace(/^\/\//u, "/");
    if (option === "/c" || option === "/k")
      return nativePolicyPayload(words, index + 1, "text");
    // `/Cgit status` attaches the first word of the payload to the switch; the rest of the line follows as typed.
    if (/^\/[ck].+/su.test(option)) {
      const command = rawWord.replace(/^\/+/u, "").slice(1);
      const tail =
        index + 1 < words.length
          ? " " + joinPolicyShellWords(words, index + 1)
          : "";
      return { kind: "command", command: command + tail };
    }
    if (/^\/(?:[dsqau]|[tefv]:.*)$/su.test(option)) continue;
    if (option === "/?") return { kind: "absent" };
    return { kind: option.startsWith("/") ? "unresolved" : "absent" };
  }
  return { kind: "absent" };
}

// Full host option names with the shortest abbreviation PowerShell accepts, e.g. `-nop` for -NoProfile.
const powerShellOptionPrefixes = new Map([
  ["command", 1],
  ["noprofile", 3],
  ["noninteractive", 4],
  ["nologo", 3],
  ["executionpolicy", 2],
  ["file", 1],
  ["help", 1],
  ["version", 1],
]);
// Host options that take no value, and host options that take exactly one value which must be skipped before the payload.
const powerShellHostFlags = new Set([
  "-noprofile",
  "-noninteractive",
  "-nologo",
  "-noexit",
  "-sta",
  "-mta",
]);
const powerShellHostValues = new Set([
  "-executionpolicy",
  "-inputformat",
  "-outputformat",
  "-windowstyle",
]);

/**
 * Expand an abbreviated PowerShell host option to its full lowercase name, e.g. `-NoP`, `/nop` and `--noprofile` all become `-noprofile`.
 * `-ep` is -ExecutionPolicy and `-?` is -Help; a word that is not an option comes back lowercased so the caller treats it as the payload.
 *
 * @param rawOption - one word after the PowerShell executable
 * @returns the normalised `-name` spelling, or the lowercased word when it does not start with `-` or `/`
 */
function normalizePolicyPowerShellOption(rawOption: string): string {
  const option = asciiLowerCase(rawOption);
  if (!/^[-/]/u.test(option)) return option;
  const spelling = option.replace(/^[-/]/u, "").replace(/^[-/]/u, "");
  if (spelling === "ep") return "-executionpolicy";
  if (spelling === "?") return "-help";
  // The first full name the abbreviation prefixes wins; too short a spelling (`-no`) expands to nothing and stays unknown.
  for (const [full, minimum] of powerShellOptionPrefixes)
    if (spelling.length >= minimum && full.startsWith(spelling))
      return "-" + full;
  return "-" + spelling;
}

/**
 * Resolve the first word that is not a skippable host option into the payload PowerShell would run.
 * `-command text`, and bare text on powershell.exe, expose the text; `-file`, `-help` and `-version` run nothing inline so they are "absent".
 * `-` for stdin, an encoded command or any other unknown option cannot be read, so they are "unresolved" and the hook refuses.
 *
 * @param words - the whole PowerShell command split into words
 * @param index - position of this option or payload word
 * @param host - `powershell` treats bare text as a command; `pwsh` treats it as a script path and reports "absent"
 * @param option - the normalised option from normalizePolicyPowerShellOption
 * @returns the payload decision for this launch
 */
function finishPolicyPowerShellOption(
  words: readonly string[],
  index: number,
  host: string,
  option: string,
): PolicyWrapperPayload {
  if (option === "-command") {
    // `-command -` reads the script from stdin, which the hook cannot see.
    if (words[index + 1] === "-") return { kind: "unresolved" };
    return nativePolicyPayload(words, index + 1, "text");
  }
  if (option === "-help" || option === "-version") return { kind: "absent" };
  // A script file runs code the hook cannot inspect here, but `-file -` is stdin and must be refused rather than ignored.
  if (option === "-file")
    return { kind: words[index + 1] === "-" ? "unresolved" : "absent" };
  if (option.startsWith("-")) return { kind: "unresolved" };
  return host === "pwsh"
    ? { kind: "absent" }
    : nativePolicyPayload(words, index, "text");
}

/**
 * Walk PowerShell's host options to the payload, e.g. `powershell -NoProfile -ep Bypass -c 'git status'` is judged as `git status`.
 * powershell.exe accepts `-version N` and pwsh accepts `-workingdirectory DIR` as extra value options; each host rejects the other's.
 *
 * @param words - the whole PowerShell command split into words, the executable first
 * @param host - `powershell` or `pwsh`, already lowercased with any path and `.exe` removed
 * @returns "command" with the inline text, "absent" for script, help or version launches, "unresolved" when the payload cannot be read
 */
function readPolicyPowerShellPayload(
  words: readonly string[],
  host: string,
): PolicyWrapperPayload {
  for (let index = 1; index < words.length; index++) {
    const option = normalizePolicyPowerShellOption(words[index] ?? "");
    if (powerShellHostFlags.has(option)) continue;
    const hostOnlyValueOption =
      host === "powershell" ? "-version" : "-workingdirectory";
    if (powerShellHostValues.has(option) || option === hostOnlyValueOption) {
      index++;
      continue;
    }
    return finishPolicyPowerShellOption(words, index, host, option);
  }
  return { kind: "absent" };
}

const wslHostValues = new Set([
  "-d",
  "--distribution",
  "--distribution-id",
  "-u",
  "--user",
  "--cd",
]);
const wslHostQueries = new Set([
  "--help",
  "--version",
  "-v",
  "--status",
  "--list",
  "-l",
]);

// `-e`/`--exec` pass argv straight to Linux; `--system` and `~` change the session without taking a value.
const wslExecOptions = new Set(["-e", "--exec"]);
const wslHostFlags = new Set(["--system", "~"]);

/**
 * Read one word lowercased for option matching; a missing word reads as empty, exactly as the Bash guard's unset array read does.
 *
 * @param words - the host's split words
 * @param index - position to read; past the end yields an empty string
 * @returns the lowercased word, or an empty string
 */
function nativePolicyOption(words: readonly string[], index: number): string {
  return asciiLowerCase(words[index] ?? "");
}

/**
 * Apply a `--shell-type` value: `none` passes words as argv, `standard` and `login` keep shell re-parsing, anything else is unknown.
 *
 * @param word - the value after `--shell-type`, lowercased; empty means the option had no value
 * @param mode - the join mode in force before this option
 * @returns the join mode to continue with, or null when the value is unknown and the launch must be refused
 */
function policyWslShellMode(
  word: string,
  mode: PolicyWordJoinMode,
): PolicyWordJoinMode | null {
  if (word === "none") return "argv";
  return word === "standard" || word === "login" ? mode : null;
}

/**
 * Find the Linux command `wsl` runs, e.g. `wsl -d Ubuntu git status` is judged as `git status`.
 * By default WSL re-joins its words and the Linux shell parses them again, so a quoted `|` still pipes; `-e`/`--exec` and
 * `--shell-type none` pass argv literally, so the same `|` stays text. Distribution, user and directory options are skipped with their value.
 *
 * @param words - the whole wsl command split into words, the executable first
 * @returns "command" with the re-joined payload, "absent" for status, list, help or version queries, "unresolved" for unknown options
 */
function readPolicyWslPayload(words: readonly string[]): PolicyWrapperPayload {
  let mode: PolicyWordJoinMode = "wsl-shell";
  for (let index = 1; index < words.length; index++) {
    const option = nativePolicyOption(words, index);
    if (wslExecOptions.has(option))
      return nativePolicyPayload(words, index + 1, "argv");
    if (option === "--") return nativePolicyPayload(words, index + 1, mode);
    if (wslHostValues.has(option)) {
      index++;
      continue;
    }
    // `--shell-type` may appear more than once; the last value before the command decides how words are re-joined.
    if (option === "--shell-type") {
      const nextMode = policyWslShellMode(
        nativePolicyOption(words, ++index),
        mode,
      );
      if (nextMode === null) return { kind: "unresolved" };
      mode = nextMode;
      continue;
    }
    if (wslHostFlags.has(option)) continue;
    if (wslHostQueries.has(option)) return { kind: "absent" };
    if (option.startsWith("-")) return { kind: "unresolved" };
    return nativePolicyPayload(words, index, mode);
  }
  return { kind: "absent" };
}

/**
 * Reveal what a Windows shell launcher would run, e.g. `C:\Windows\System32\cmd.exe /c git status` is judged as `git status`.
 * The host is the first word's basename without `.exe`; anything other than cmd, PowerShell or WSL is "absent".
 *
 * @param command - one command segment starting with the launcher word; leading whitespace means no launcher is recognised
 * @returns the host's payload decision, or "absent" when the first word is not a Windows shell launcher
 */
export function findPolicyNativeShellCommand(
  command: string,
): PolicyWrapperPayload {
  const word = command.split(/[ \t\r\n\v\f]/u, 1)[0] ?? "";
  const host = asciiLowerCase(
    word.replaceAll("\\", "/").split("/").at(-1) ?? "",
  ).replace(/\.exe$/u, "");
  const words = splitPolicyShellWords(command);
  if (host === "cmd") return readPolicyCmdPayload(words);
  if (host === "powershell" || host === "pwsh")
    return readPolicyPowerShellPayload(words, host);
  if (host === "wsl") return readPolicyWslPayload(words);
  return { kind: "absent" };
}

/** Every executable part of a native `if`: the condition on PowerShell, each branch body, and any text after the statement. */
export type PolicyNativeCommands =
  { kind: "commands"; commands: string[] } | { kind: "absent" | "unresolved" };
const powerShellHosts = new Set([
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
]);
const cmdHosts = new Set(["cmd", "cmd.exe"]);
// cmd `if` conditions the parser understands: optional `/i` and `not`, then exist/defined/errorlevel/cmdextversion or a comparison.
const cmdUnaryCondition =
  /^(?:exist|defined|errorlevel|cmdextversion)[ \t\r\n\v\f]+("[^"]*"|[^ \t\r\n\v\f=]+)[ \t\r\n\v\f]+/u;
const cmdComparisonCondition =
  /^("[^"]*"|[^ \t\r\n\v\f=]+)(?:[ \t\r\n\v\f]*==[ \t\r\n\v\f]*|[ \t\r\n\v\f]+(?:equ|neq|lss|leq|gtr|geq)[ \t\r\n\v\f]+)("[^"]*"|[^ \t\r\n\v\f=]+)[ \t\r\n\v\f]+/u;

/** Preserve POSIX longest matching when condition keywords can also be comparison operands. */
function longestPolicyCmdCondition(input: string): number {
  const offsets = [0];
  const insensitive = /^\/i[ \t\r\n\v\f]+/u.exec(input);
  if (insensitive) offsets.push(insensitive[0].length);
  for (const offset of [...offsets]) {
    const negation = /^not[ \t\r\n\v\f]+/u.exec(input.slice(offset));
    if (negation) offsets.push(offset + negation[0].length);
  }
  let longest = 0;
  for (const offset of offsets) {
    for (const pattern of [cmdUnaryCondition, cmdComparisonCondition]) {
      const match = pattern.exec(input.slice(offset));
      if (match) longest = Math.max(longest, offset + match[0].length);
    }
  }
  return longest;
}

/**
 * Consume the condition of a native `if` and return where its first branch starts.
 * A PowerShell condition is itself executable (`if (Remove-Item x) {...}`), so it is recorded as a command; a cmd condition is not.
 *
 * @param input - text after the `if` keyword
 * @param host - lowercased launcher host
 * @param commands - list receiving the PowerShell condition body; updated in place
 * @returns the text starting at the first branch, or null when the condition is not a shape the parser can read
 */
function readPolicyNativeCondition(
  input: string,
  host: string,
  commands: string[],
): string | null {
  if (cmdHosts.has(host)) {
    // Matching on lowercased text keeps the keywords case-insensitive; ASCII lowercasing keeps the length, so the slice stays aligned.
    const length = longestPolicyCmdCondition(asciiLowerCase(input));
    return length > 0 ? input.slice(length) : null;
  }
  if (!input.startsWith("(")) return null;
  const group = findPolicyNativeCommandGroup(input, host);
  if (!group) return null;
  commands.push(group.body);
  const tail = group.tail.replace(/^[ \t\r\n\v\f]+/u, "");
  return tail.startsWith("{") ? tail : null;
}

/**
 * Record the `else`/`elseif` branch and anything after it, e.g. `else {git diff} tail` adds `git diff` and ` tail`.
 * `elseif` is re-queued as a fresh `if` so the caller inspects it again; a cmd `else` may be an ungrouped command, even an empty one.
 * A PowerShell `else` without a braced group, or an unclosed group on either host, is "unresolved".
 *
 * @param input - text after the first branch, with leading ASCII whitespace removed; empty means the statement ended there
 * @param host - lowercased launcher host
 * @param commands - list already holding the condition and first branch; updated in place
 * @returns "commands" with every recorded part, or "unresolved" when the alternate branch cannot be read
 */
function readPolicyNativeElse(
  input: string,
  host: string,
  commands: string[],
): PolicyNativeCommands {
  if (
    !cmdHosts.has(host) &&
    /^elseif(?:[ \t\r\n\v\f(]|$)/u.test(asciiLowerCase(input))
  ) {
    commands.push("if" + input.slice(6));
    return { kind: "commands", commands };
  }
  if (/^else(?:[ \t\r\n\v\f{(]|$)/u.test(asciiLowerCase(input))) {
    input = input.slice(4).replace(/^[ \t\r\n\v\f]+/u, "");
    const open = cmdHosts.has(host) ? "(" : "{";
    if (input.startsWith(open)) {
      const group = findPolicyNativeCommandGroup(input, host);
      if (!group) return { kind: "unresolved" };
      commands.push(group.body);
      input = group.tail;
    } else {
      // cmd lets `else git status` run an ungrouped command, and `else` at the end of the line runs an empty one; PowerShell allows neither.
      if (!cmdHosts.has(host)) return { kind: "unresolved" };
      commands.push(input);
      return { kind: "commands", commands };
    }
  }
  // Text after the last branch runs unconditionally, so it is judged too.
  if (input !== "") commands.push(input);
  return { kind: "commands", commands };
}

/**
 * List every command a cmd or PowerShell `if` could run, e.g. `if exist f (git status) else (git diff)` yields both commands.
 * Conditions are never evaluated, so every branch is judged. Text without a leading `if`, or a non-Windows host, is "absent".
 *
 * @param input - the payload text a Windows shell would run
 * @param host - lowercased launcher host such as `cmd`, `cmd.exe`, `powershell` or `pwsh`
 * @returns "commands" with each executable part, "absent" for ordinary text, "unresolved" when the conditional cannot be read
 */
export function findPolicyNativeConditionalCommands(
  input: string,
  host: string,
): PolicyNativeCommands {
  if (!powerShellHosts.has(host) && !cmdHosts.has(host))
    return { kind: "absent" };
  input = input.replace(/^[ \t\r\n\v\f]+/u, "");
  if (!/^if(?:[ \t\r\n\v\f(]|$)/u.test(asciiLowerCase(input)))
    return { kind: "absent" };
  const commands: string[] = [];
  const branch = readPolicyNativeCondition(
    input.slice(2).replace(/^[ \t\r\n\v\f]+/u, ""),
    host,
    commands,
  );
  if (branch === null) return { kind: "unresolved" };
  // cmd allows an ungrouped action (`if exist f git status`), which is the whole rest of the line.
  if (cmdHosts.has(host) && !branch.startsWith("("))
    return { kind: "commands", commands: [branch] };
  const group = findPolicyNativeCommandGroup(branch, host);
  if (!group) return { kind: "unresolved" };
  commands.push(group.body);
  return readPolicyNativeElse(
    group.tail.replace(/^[ \t\r\n\v\f]+/u, ""),
    host,
    commands,
  );
}

/** Text after a `)` that starts a command. An operator, a redirection, a comment, a closing brace or a closing keyword such as `then` never does. */
const commandAfterBracket =
  /^(?!\}|\{[A-Za-z_][A-Za-z0-9_]*\}[<>]|(?:then|do|done|else|elif|fi|esac)(?![A-Za-z0-9_]))[^<>|&)0-9#]/u;

/**
 * Peel a case header and arm without letting quoted parentheses become shell grammar.
 *
 * @param input - shell segment that may begin with a case header or arm
 * @returns the text after any recognized prefix, or the original segment when the grammar does not match
 */
export function stripPolicyCasePrefix(input: string): string {
  let arm = input;
  if (/^case[ \t\r\n\v\f]/u.test(arm)) {
    arm = dropFirstPolicyShellWord(dropFirstPolicyShellWord(arm));
    if (!/^in(?:[ \t\r\n\v\f]|$)/u.test(arm)) return input;
    arm = dropFirstPolicyShellWord(arm);
    if (arm === "") return "";
  }
  const pattern = arm.startsWith("(") ? arm.slice(1) : arm;
  const offset = findUnmatchedPolicyClosingParen(pattern);
  if (offset < 0) return input;
  const bytes = Buffer.from(pattern);
  const alternatives = bytes
    .subarray(0, offset)
    .toString("utf8")
    .replace(/[ \t]*\|[ \t]*/gu, "|");
  const command = bytes
    .subarray(offset + 1)
    .toString("utf8")
    .replace(/^[ \t\r\n\v\f]+/u, "");
  // `( $(fetch) | sh )` is a subshell. Without a `case` header, a built value is a pattern only when a command follows the bracket.
  const words =
    arm !== input || commandAfterBracket.test(command)
      ? splitPolicyCommandWords(alternatives)
      : splitPolicyShellWords(alternatives);
  return words.length === 1 ? command : input;
}

/**
 * Recover a command that also parses as a case pattern, e.g. `(cat<server.key)` or the pipeline in `(cd src && gen | sh)`.
 * Keep the ordinary segment check as well, since a command can follow the bracket in `if (x) then eval ls`.
 *
 * @param segment - a complete command segment, including any shell keywords
 * @param startsPattern - the preceding segment introduced a case arm
 * @returns the ambiguous text without its grouping parentheses, or null when no command was hidden
 */
export function policySubshellCommand(
  segment: string,
  startsPattern: boolean,
): string | null {
  if (!segment.includes(")")) return null;
  let command = startsPattern ? stripPolicyCasePrefix(segment) : segment;
  while (command !== "") {
    command = command.replace(/^(?:\([ \t\r\n\v\f]*)+/u, "");
    const tail = stripPolicyCasePrefix(command);
    if (tail !== command) {
      if (!/^case[ \t\r\n\v\f]/u.test(command))
        return stripPolicySubshellParentheses(
          command.slice(0, command.length - tail.length),
        );
      command = tail;
      continue;
    }
    // A loop or function can put both the case header and the subshell in this segment.
    const next = /^time[ \t\r\n\v\f]/u.test(command)
      ? normalizePolicyTimePrefix(command.slice(4))
      : stripControlPrefix(command);
    if (next === null) break;
    command = next.replace(/^[ \t\r\n\v\f]+/u, "");
  }
  return null;
}

// Shell grammar that can sit in front of the real command: negation, group openers, case arms, coproc, keywords and function headers.
const commandSyntaxPrefixes = [
  /^![ \t\r\n\v\f]+/u,
  /^[({]/u,
  /^coproc[ \t\r\n\v\f]+[A-Za-z_][A-Za-z0-9_]*[ \t\r\n\v\f]+\{[ \t\r\n\v\f]*/u,
  /^coproc[ \t\r\n\v\f]+/u,
  /^(?:then|do|else|if|elif|while|until|in)[ \t\r\n\v\f]+/u,
  /^[A-Za-z_][A-Za-z0-9_]*[ \t\r\n\v\f]*\(\)[ \t\r\n\v\f]*[({][ \t\r\n\v\f]*/u,
  /^function[ \t\r\n\v\f]+[A-Za-z_][A-Za-z0-9_]*(?:[ \t\r\n\v\f]*\(\))?[ \t\r\n\v\f]*\{[ \t\r\n\v\f]*/u,
];

/** Return the text after one shell keyword, group opener or function header in `command`, or null for an ordinary command. */
function stripControlPrefix(command: string): string | null {
  for (const prefix of commandSyntaxPrefixes) {
    const match = prefix.exec(command);
    if (match) return command.slice(match[0].length);
  }
  return null;
}

/** Drop the `--` that ends a wrapper's options, quoted or not, so the command after it is judged. */
function dropOptionTerminator(command: string): string {
  const text = command.replace(/^[ \t\r\n\v\f]+/u, "");
  return (unquotePolicyWrapperOption(text) ?? text).replace(
    /^--(?:[ \t\r\n\v\f]+|$)/u,
    "",
  );
}

/**
 * Peel one layer of shell grammar from the front of a segment so `if git status` or `{ git status` is judged as `git status`.
 * `command -p --` and `builtin --` lookups are removed too; other options after `command` stay, since they are not shell grammar.
 *
 * @param command - one command segment with leading ASCII whitespace removed
 * @returns the text after the peeled layer, or null when the segment starts with an ordinary word and nothing was peeled
 */
function stripPolicyCommandSyntax(command: string): string | null {
  const commandLookup = /^command[ \t\r\n\v\f]+/u.exec(command);
  if (commandLookup) {
    command = command
      .slice(commandLookup[0].length)
      .replace(/^[ \t\r\n\v\f]+/u, "");
    // Only `-p` and `--` belong to the lookup itself; `command -v git` keeps `-v git` so the verb check sees what really runs.
    for (;;) {
      command = unquotePolicyWrapperOption(command) ?? command;
      const option = /^(?:-p|--)[ \t\r\n\v\f]+/u.exec(command);
      if (!option) return command;
      command = command.slice(option[0].length);
    }
  }
  const builtinLookup = /^builtin[ \t\r\n\v\f]+/u.exec(command);
  if (builtinLookup)
    return dropOptionTerminator(command.slice(builtinLookup[0].length));
  const caseBody = stripPolicyCasePrefix(command);
  if (caseBody !== command) return caseBody;
  return stripControlPrefix(command);
}

/** A wrapper payload plus "terminal": the wrapper itself prints and exits, so the text is final and no further peeling applies. */
type PolicyNormalizationPayload =
  PolicyWrapperPayload | { kind: "terminal"; command: string };
const niceValueOptions = new Set(["-n", "--adjustment"]);
const wrapperQueries = new Set(["--help", "--version"]);

/**
 * Reveal the command `nice` runs at a changed priority, e.g. `nice -n 5 git status` is judged as `git status`.
 * `nice --help` or `--version` prints and exits, so the whole `nice ...` text is returned as "terminal" and normalization stops there.
 *
 * @param command - text after the `nice` word
 * @returns "command" with the argv-quoted child, "terminal" for help/version, "unresolved" for a missing value or unknown option
 */
function normalizePolicyNicePayload(
  command: string,
): PolicyNormalizationPayload {
  const words = splitPolicyCommandWords(command);
  let index = 0;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--") {
      index++;
      break;
    }
    if (niceValueOptions.has(word)) {
      if (index + 1 >= words.length) return { kind: "unresolved" };
      index += 2;
    } else if (/^(?:-n.+|--adjustment=.*|-[0-9].*)$/su.test(word)) index++;
    else if (wrapperQueries.has(word))
      return nicePayload(command, index, "terminal");
    else if (word.startsWith("-")) return { kind: "unresolved" };
    else break;
  }
  return nicePayload(command, index, "command");
}

/** Keep nice's option and child boundaries literal in both launch and information forms. */
function nicePayload(
  command: string,
  index: number,
  kind: "command" | "terminal",
): PolicyNormalizationPayload {
  const child = policyArgvAfter(command, index);
  if (child === null) return { kind: "unresolved" };
  return { kind, command: kind === "terminal" ? "nice " + command : child };
}

// Wrappers whose parser reads the text after the wrapper word and returns a structured payload.
const normalizedOptionWrappers = new Map<
  string,
  (command: string) => PolicyWrapperPayload
>([
  ["exec", normalizePolicyExecPrefix],
  ["timeout", normalizePolicyTimeoutPrefix],
  ["setsid", normalizePolicySetsidPrefix],
  ["stdbuf", normalizePolicyStdbufPrefix],
  ["ionice", normalizePolicyIonicePrefix],
  ["taskset", normalizePolicyTasksetPrefix],
  ["chrt", normalizePolicyChrtPrefix],
  ["flock", normalizePolicyFlockPrefix],
]);
// Wrappers that re-run their child per input line; their parsers read the whole segment, wrapper word included.
const repeatedCommandWrappers = new Map<
  string,
  (command: string) => PolicyWrapperPayload
>([
  ["xargs", stripPolicyXargsPayload],
  ["watch", stripPolicyWatchPayload],
  ["parallel", stripPolicyParallelPayload],
]);
// Wrappers whose parser returns plain text rather than a payload; nohup has no options besides `--`.
const textCommandWrappers = new Map<string, (command: string) => string | null>(
  [
    ["time", normalizePolicyTimePrefix],
    ["sudo", normalizePolicySudoPrefix],
    ["nohup", dropOptionTerminator],
  ],
);

/**
 * Remove a leading `KEY=value` assignment or an `env` prefix, e.g. `KEY=1 env -i git status` is judged as `git status`.
 * Only the real `env`, `/bin/env` and `/usr/bin/env` paths count; `/opt/env` is an ordinary command and is left alone.
 *
 * @param command - the full segment text
 * @returns "command" with the remaining text, "absent" when neither prefix is present, or env's own "unresolved" for an unknown option
 */
function readPolicyAssignmentOrEnv(
  command: string,
  preserveAssignments: boolean | undefined,
  visitDirectory: ((directory: string) => void) | undefined,
): PolicyWrapperPayload {
  const assignment = stripPolicyAssignmentPrefix(command);
  if (assignment !== null)
    return preserveAssignments
      ? { kind: "absent" }
      : { kind: "command", command: assignment };
  const envPrefix = /^(?:env|(?:\/usr)?\/bin\/env)(?:[ \t\r\n\v\f]|$)/u.exec(
    command,
  );
  return envPrefix
    ? normalizePolicyEnvPrefix(
        command.slice(envPrefix[0].length),
        visitDirectory,
      )
    : { kind: "absent" };
}

/**
 * Dispatch one wrapper word to the parser that knows its option grammar, falling back to assignment and env handling.
 *
 * @param base - the executable basename, e.g. `sudo` for `/usr/bin/sudo`
 * @param command - the full segment text, needed by wrappers that read their own word
 * @param rest - text after the executable word with leading whitespace removed; empty when the wrapper was given nothing
 * @param visitDirectory - report env directory operands to the caller before unwrapping its child
 * @param preserveAssignments - stop at assignment words so callers can track shell variables
 * @returns the wrapper's payload; "absent" ends normalization at this word
 */
function readPolicyNormalizationPayload(
  base: string,
  command: string,
  rest: string,
  preserveAssignments: boolean | undefined,
  visitDirectory: ((directory: string) => void) | undefined,
): PolicyNormalizationPayload {
  const textWrapper = textCommandWrappers.get(base);
  if (textWrapper) {
    const payload = textWrapper(rest);
    return payload === null
      ? { kind: "unresolved" }
      : { kind: "command", command: payload };
  }
  if (base === "nice") return normalizePolicyNicePayload(rest);
  const optionWrapper = normalizedOptionWrappers.get(base);
  if (optionWrapper) return optionWrapper(rest);
  const repeatedWrapper = repeatedCommandWrappers.get(base);
  return repeatedWrapper
    ? repeatedWrapper(command)
    : readPolicyAssignmentOrEnv(command, preserveAssignments, visitDirectory);
}

/**
 * Keep xargs and its own options, e.g. `xargs -0 ` from `xargs -0 sudo git status`, so the final result still shows the xargs launch.
 * The cut is measured in UTF-8 bytes because the payload is a byte suffix of the command, matching the Bash guard's C-locale substring.
 *
 * @param command - the full xargs segment text
 * @param payload - the child text xargs would run, as returned by its parser
 * @returns the leading text up to where the payload starts
 */
function policyXargsOuterPrefix(command: string, payload: string): string {
  const bytes = Buffer.from(command, "utf8");
  const prefixByteLength = bytes.length - Buffer.byteLength(payload, "utf8");
  return bytes
    .subarray(
      0,
      prefixByteLength < 0 ? bytes.length + prefixByteLength : prefixByteLength,
    )
    .toString("utf8");
}

/**
 * Read the first word split on ASCII whitespace only, before any quote decoding.
 *
 * @param command - segment text with leading whitespace removed
 * @returns the raw first word; empty for an empty segment
 */
function rawPolicyCommandWord(command: string): string {
  return command.split(/[ \t\r\n\v\f]/u, 1)[0] ?? "";
}

/**
 * Normalize GitHub executable spellings and decode quoted or escaped words so wrapper lookup sees the real name.
 * An unquoted `$IFS` in the word hides word boundaries the hook cannot resolve, so it returns null and the command is refused.
 * A variable set in front, as in `NAME="O'Neil" git status`, stays as typed: the reader that skips it next still needs its quotes.
 *
 * @param command - segment text with leading whitespace removed
 * @returns the command with its first word normalized, or null for unresolved IFS expansion
 */
function normalizePolicyExecutableCandidate(command: string): string | null {
  const word = rawPolicyCommandWord(command);
  const candidate =
    normalizePolicyGhExecutableWord(word) + command.slice(word.length);
  const decoded = /['"\\]|\$(?:IFS|\{IFS\})/u.test(
    rawPolicyCommandWord(candidate),
  )
    ? normalizeLeadingPolicyWord(candidate)
    : candidate;
  if (decoded === null) return null;
  if (startsWithPolicyAssignment(command)) return command;
  const decodedWord = rawPolicyCommandWord(decoded);
  return (
    normalizePolicyGhExecutableWord(decodedWord) +
    decoded.slice(decodedWord.length)
  );
}

/**
 * Peel every supported wrapper, redirection and shell keyword until the command the agent would really run is exposed,
 * e.g. `time -p sudo -n git status` and `exec -a name timeout 5 git status` are both judged as `git status`.
 * An xargs launch keeps its own options in front of the normalized child, so `xargs -0 sudo git status` becomes `xargs -0 git status`.
 *
 * @param input - one command segment as the agent typed it; empty text comes back empty
 * @param preserveAssignments - leave leading assignments visible for shell-variable tracking; omitted means peel them
 * @param visitDirectory - report each env directory operand in wrapper order
 * @returns the normalized command text, or null when a wrapper option, quoting or IFS expansion cannot be resolved and the hook must refuse
 */
export function normalizePolicyCommandCandidate(
  input: string,
  preserveAssignments?: boolean,
  visitDirectory?: (directory: string) => void,
): string | null {
  let command = input;
  let xargsPrefix = "";
  for (;;) {
    command = command.replace(/^[ \t\r\n\v\f]+/u, "");
    // Redirections in front of the command only move I/O; drop them and look at the words that follow.
    const redirected = stripLeadingPolicyShellRedirections(command);
    if (redirected.kind === "command") {
      command = redirected.command;
      continue;
    }
    const normalized = normalizePolicyExecutableCandidate(command);
    if (normalized === null) return null;
    command = normalized;
    // A keyword or group opener was peeled, so the text that follows is inspected as a fresh command.
    const syntax = stripPolicyCommandSyntax(command);
    if (syntax !== null) {
      command = syntax;
      continue;
    }
    const word = rawPolicyCommandWord(command);
    const executable = normalizePolicyGitExecutableWord(word);
    command = executable + command.slice(word.length);
    const base = executable.slice(executable.lastIndexOf("/") + 1);
    const rest = command
      .slice(executable.length)
      .replace(/^[ \t\r\n\v\f]+/u, "");
    const payload = readPolicyNormalizationPayload(
      base,
      command,
      rest,
      preserveAssignments,
      visitDirectory,
    );
    // An option the wrapper parser does not know could hide the real command, so the hook refuses rather than guesses.
    if (payload.kind === "unresolved") return null;
    if (payload.kind === "terminal") return xargsPrefix + payload.command;
    // Not a wrapper: this word is the command the rules will judge.
    if (payload.kind !== "command") break;
    // Only the outermost xargs keeps its options; a nested `xargs xargs sudo git status` still reports one xargs launch.
    if (base === "xargs" && xargsPrefix === "")
      xargsPrefix = policyXargsOuterPrefix(command, payload.command);
    command = payload.command;
  }
  return xargsPrefix + command;
}
