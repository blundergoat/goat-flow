/** Split executable segments, inspect native launches and blocks, and track Git context and temporary-path variables without executing shell text. */
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";
import { asciiLowerCase } from "./policy-input.mjs";
import {
  isGitConfigSourceVariable,
  isGitConfigSourceAmbientlyExported,
  gitConfigSourceWords,
} from "./policy-git.mjs";
import {
  joinPolicyShellWords,
  isPolicyAnsiQuoteStart,
  isPolicyShellCommentBoundary,
  splitPolicyShellWords,
  isPolicyShift,
  type PolicyHeredocName,
  policyHeredocLinesEnd,
  policySpanEnd,
  readPolicyHeredocName,
} from "./policy-words.mjs";
import {
  findPolicyNativeCommandGroup,
  findPolicyNativeShellCommand,
  type PolicyNativeCommands,
  type PolicyReadOnlyContext,
} from "./policy-syntax.mjs";

/**
 * What preparation learned about one segment, shared by every rule that inspects it.
 * `trimmed` is the comment- and subshell-stripped text without leading whitespace; `normalized` peels wrappers to the command
 * that really runs. `unquoted` drops quoted spans so operators inside strings are ignored, and `lower` is the ASCII-lowercased
 * stripped text; both keep its leading whitespace. `inlineCommandHost` names the applicable native shell, or is empty for POSIX syntax.
 */
export interface PolicySegmentContext extends PolicyReadOnlyContext {
  trimmed: string;
  normalized: string;
  unquoted: string;
  lower: string;
  depth: number;
  inlineCommandHost: string;
  /** Variables that can only hold a literal path below a temporary folder when this segment runs. */
  temporaryPaths?: ReadonlyMap<string, string>;
}

/** Quote and escape state that decides whether a PowerShell brace opens a script block. */
interface BlockQuoteState {
  quote: string;
  escaped: boolean;
}

/** Escaped and quoted braces remain argument data rather than executable block boundaries. */
function consumeBlockQuote(state: BlockQuoteState, char: string): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.quote !== "'" && char === "\x60") {
    state.escaped = true;
    return true;
  }
  if (state.quote !== "") {
    if (char === state.quote) state.quote = "";
    return true;
  }
  if (char === "'" || char === '"') {
    state.quote = char;
    return true;
  }
  return false;
}

const printedBlockCommand =
  /^[ \t\r\n\v\f]*(?:write-output|echo)(?:[ \t\r\n\v\f]|$)/u;

/** A printed block runs only when expression context, invocation or the caller's pipeline mode exposes it. */
function policyBlockWouldRun(
  input: string,
  tail: string,
  parentheses: number,
  keepOutputInert: boolean,
): boolean {
  return (
    !keepOutputInert ||
    !printedBlockCommand.test(asciiLowerCase(input)) ||
    parentheses !== 0 ||
    tail.replace(/^[ \t\r\n\v\f]+/u, "").startsWith(".")
  );
}

/**
 * List top-level PowerShell block bodies in order; unresolved means a block has no complete boundary.
 *
 * @param input - native command text in source order
 * @param keepOutputInert - whether a block printed as text should stay inert
 * @param host - normalized native shell used for quote handling
 * @returns discovered bodies, an absent result, or the unresolved boundary
 */
export function findPolicyNativeScriptBlockBodies(
  input: string,
  keepOutputInert: boolean,
  host = "pwsh",
): PolicyNativeCommands {
  const commands: string[] = [];
  const quote: BlockQuoteState = { quote: "", escaped: false };
  let parentheses = 0;
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (consumeBlockQuote(quote, char)) continue;
    if (char === "(") parentheses++;
    else if (char === ")") parentheses--;
    if (char !== "{") continue;
    const group = findPolicyNativeCommandGroup(input.slice(index), host);
    if (!group) return { kind: "unresolved" };
    if (policyBlockWouldRun(input, group.tail, parentheses, keepOutputInert))
      commands.push(group.body);
    index = input.length - group.tail.length - 1;
  }
  return { kind: "commands", commands };
}

const cmdStartValues = new Set(["/d", "/node", "/affinity"]);

/** Read one raw launch switch using the reference's ASCII token boundaries. */
function nativeLaunchWord(input: string): string {
  return input.split(/[ \t\r\n\v\f]/u, 1)[0] ?? "";
}

/** cmd start's first quoted operand is a window title; recognized value switches precede the executable. */
function readPolicyCmdStart(input: string): PolicyNativeCommands {
  if (input.startsWith('"')) {
    const end = input.indexOf('"', 1);
    if (end < 0) return { kind: "unresolved" };
    input = input.slice(end + 1);
  }
  for (;;) {
    input = input.replace(/^[ \t\r\n\v\f]+/u, "");
    if (!input.startsWith("/")) break;
    const option = nativeLaunchWord(input);
    input = input.slice(option.length);
    if (cmdStartValues.has(asciiLowerCase(option))) {
      input = input.replace(/^[ \t\r\n\v\f]+/u, "");
      input = input.slice(nativeLaunchWord(input).length);
    }
  }
  return { kind: "commands", commands: input === "" ? [] : [input] };
}

const cmdForHeader =
  /^for[ \t\r\n\v\f]+(?:(?:\/[dl]|\/f(?:[ \t\r\n\v\f]+"[^"]*")?|\/r(?:[ \t\r\n\v\f]+[^% \t\r\n\v\f]+)?)[ \t\r\n\v\f]+)*%%?[a-z][ \t\r\n\v\f]+in[ \t\r\n\v\f]*\(/u;
const cmdForCommand =
  /^for[ \t\r\n\v\f]+(?:(?:\/[dl]|\/f(?:[ \t\r\n\v\f]+"[^"]*")?|\/r(?:[ \t\r\n\v\f]+[^% \t\r\n\v\f]+)?)[ \t\r\n\v\f]+)*%%?[a-z][ \t\r\n\v\f]+in[ \t\r\n\v\f]*\(([^)]*)\)[ \t\r\n\v\f]*do[ \t\r\n\v\f]+/u;

/** Quoted for /f sets execute their original-cased command as well as the loop's do action. */
function readPolicyCmdFor(input: string): PolicyNativeCommands {
  const lower = asciiLowerCase(input);
  const loop = cmdForCommand.exec(lower);
  if (!loop) return { kind: "unresolved" };
  const commands = [input.slice(loop[0].length)];
  const prefix = loop[0].split("%", 1)[0] ?? "";
  if (prefix.includes("/f")) {
    const header = cmdForHeader.exec(lower);
    if (!header) return { kind: "unresolved" };
    const set = input
      .slice(header[0].length, header[0].length + (loop[1] ?? "").length)
      .replace(/^[ \t\r\n\v\f]+|[ \t\r\n\v\f]+$/gu, "");
    const quote = set.charAt(0);
    if ((quote === "'" || quote === "\x60") && set.endsWith(quote))
      commands.push(set.slice(1, -1));
  }
  return { kind: "commands", commands };
}

/** cmd launch keywords expose their literal child, while unknown loop headers remain unresolved. */
function readPolicyCmdLaunch(input: string): PolicyNativeCommands {
  if (input.startsWith("@"))
    return { kind: "commands", commands: [input.slice(1)] };
  const lower = asciiLowerCase(input);
  const call = /^call(?:[ \t\r\n\v\f]+|$)/u.exec(lower);
  if (call)
    return { kind: "commands", commands: [input.slice(call[0].length)] };
  const start = /^start(?:[ \t\r\n\v\f]+|$)/u.exec(lower);
  if (start) return readPolicyCmdStart(input.slice(start[0].length));
  return /^for[ \t\r\n\v\f]/u.test(lower)
    ? readPolicyCmdFor(input)
    : { kind: "absent" };
}

const powerShellStarts = new Set(["start", "saps", "start-process"]);
const powerShellEvaluation = new Set(["iex", "invoke-expression"]);

/** Literal positional launches expose a child; dynamic evaluation and named argument assembly require refusal. */
function readPolicyPowerShellLaunch(input: string): PolicyNativeCommands {
  const dot = /^\.[ \t\r\n\v\f]+/u.exec(input);
  if (dot) return { kind: "commands", commands: [input.slice(dot[0].length)] };
  const word = asciiLowerCase(nativeLaunchWord(input));
  const verb = word.slice(word.lastIndexOf("/") + 1);
  if (powerShellEvaluation.has(verb)) return { kind: "unresolved" };
  if (!powerShellStarts.has(verb)) return { kind: "absent" };
  const words = splitPolicyShellWords(input);
  if (words.slice(1).some((word) => word.startsWith("-")))
    return { kind: "unresolved" };
  return {
    kind: "commands",
    commands: words.length < 2 ? [] : [joinPolicyShellWords(words, 1)],
  };
}

/**
 * Return native launch actions, absent ordinary commands, or unresolved nonliteral launch syntax.
 *
 * @param input - native command text that may start another program
 * @param host - shell whose launcher syntax is recognized
 * @returns literal launch actions, absent when no launch occurs, or unresolved syntax
 */
export function findPolicyNativeLaunchedCommands(
  input: string,
  host: string,
): PolicyNativeCommands {
  input = input.replace(/^[ \t\r\n\v\f]+/u, "");
  if (host === "cmd" || host === "cmd.exe") return readPolicyCmdLaunch(input);
  if (/^(?:powershell|pwsh)(?:\.exe)?$/u.test(host))
    return readPolicyPowerShellLaunch(input);
  return { kind: "absent" };
}

/** Executable shell segments with their background flag, or the native construct that prevented splitting. */
export type PolicySegmentSplit =
  | { kind: "segments"; segments: string[]; background: boolean }
  | { kind: "unresolved"; reason: "script-block" | "native-conditional" };

/**
 * Phrase an unreadable native group as the user-facing refusal the splitter's callers return.
 *
 * @param reason - unresolved native group category from the splitter
 * @returns the explanation returned to the agent as a refusal
 */
export function policyUnresolvedSplitRefusal(
  reason: "script-block" | "native-conditional",
): string {
  return reason === "script-block"
    ? "Cannot inspect this PowerShell script block. Use separate literal commands through Bash."
    : "Cannot inspect this native conditional. Use separate literal commands through Bash.";
}

/** Quote, substitution and separator state while collecting one command list. */
interface SegmentScan {
  input: string;
  host: string;
  index: number;
  current: string;
  segments: string[];
  quote: string;
  ansiQuote: boolean;
  escaped: boolean;
  escape: string;
  /** False once the end of quoted text or a substitution could not be found; the rest then pairs quotes one by one. */
  readsNesting: boolean;
  /** Heredocs named on the current line; their lines follow it. */
  heredocs: PolicyHeredocName[];
  substitutionDepth: number;
  background: boolean;
}

const powerShellHost = /^(?:powershell|pwsh)(?:\.exe)?$/u;
const cmdHost = /^cmd(?:\.exe)?$/u;
const nativeConditionalStart = /^[ \t\r\n\v\f]*if(?:[ \t\r\n\v\f(]|$)/u;

/**
 * Recognize escape syntax only while the current shell and quote mode give it meaning.
 *
 * @param scan - host-specific escape and quote state
 * @param char - candidate escape character
 * @returns true when the next character should be treated as escaped
 */
function isSegmentEscape(scan: SegmentScan, char: string): boolean {
  return (
    (scan.quote !== "'" || scan.ansiQuote) &&
    char === scan.escape &&
    !(scan.escape === "^" && scan.quote === '"')
  );
}

/**
 * Use Bash quote decoding only for the shell escape mode that recognizes it.
 *
 * @param scan - shell and current source offset before entering a quote
 * @returns true when this quote starts an ANSI-C string in the selected mode
 */
function segmentAnsiQuoteStarts(scan: SegmentScan): boolean {
  return scan.escape === "\\" && isPolicyAnsiQuoteStart(scan.input, scan.index);
}

/** Return the end of double-quoted text or a substitution that opens here, or -1 when quotes must be paired one by one. */
function nestedSegmentEnd(scan: SegmentScan): number {
  if (!scan.readsNesting || scan.substitutionDepth > 0) return -1;
  const end = policySpanEnd(scan.input, scan.index);
  scan.readsNesting = end !== -1;
  return end ?? -1;
}

/** Start quoted text here. Double-quoted text or a substitution that reads cleanly is consumed at once, with everything in it. */
function openSegmentQuote(scan: SegmentScan, char: string): boolean {
  const end = nestedSegmentEnd(scan);
  if (end >= 0) {
    scan.current += scan.input.slice(scan.index, end + 1);
    scan.index = end;
    return true;
  }
  if (char === '"' || (char === "'" && !cmdHost.test(scan.host))) {
    scan.quote = char;
    scan.ansiQuote = segmentAnsiQuoteStarts(scan);
    scan.current += char;
    return true;
  }
  return false;
}

/**
 * Handle quoted or escaped text before a character may count as a command separator.
 *
 * @param scan - current shell quoting state to update
 * @param char - next character from the original segment
 * @returns true when the character was consumed as quoted text or an escape
 */
function consumeSegmentQuotedCharacter(
  scan: SegmentScan,
  char: string,
): boolean {
  if (scan.escaped) {
    scan.current += char;
    scan.escaped = false;
    return true;
  }
  if (isSegmentEscape(scan, char)) {
    const next = scan.input.charAt(scan.index + 1);
    // Retain cmd syntax escapes for later passes; spaces and tabs lose the caret too.
    // Keep line breaks unchanged: inline /c stops there, unlike batch-file continuation.
    if (scan.escape !== "^" || '&|<>()^"\r\n'.includes(next))
      scan.current += char;
    scan.escaped = true;
    return true;
  }
  if (scan.quote !== "") {
    if (char === scan.quote) scan.quote = "";
    scan.current += char;
    return true;
  }
  return openSegmentQuote(scan, char);
}

/**
 * Recognize native groups whose boundaries must be inspected by the native handler.
 *
 * @param scan - scanner state with the current shell and segment prefix
 * @param char - unquoted character that may open a group
 * @returns the native construct that prevents ordinary splitting, or null
 */
function nativeGroupReason(
  scan: SegmentScan,
  char: string,
): "script-block" | "native-conditional" | null {
  if (powerShellHost.test(scan.host) && char === "{") return "script-block";
  if (!nativeConditionalStart.test(asciiLowerCase(scan.current))) return null;
  if (
    char === "(" &&
    (powerShellHost.test(scan.host) || cmdHost.test(scan.host))
  )
    return "native-conditional";
  return null;
}

/**
 * Keep a multiline PowerShell conditional together until its block can be classified.
 *
 * @param scan - current segment prefix and host
 * @param char - potential continuation newline
 * @returns true when this newline belongs to a pending PowerShell conditional
 */
function continuesPowerShellConditional(
  scan: SegmentScan,
  char: string,
): boolean {
  if (char !== "\n" || !powerShellHost.test(scan.host)) return false;
  const prefix = scan.current.replace(/[ \t\r\n\v\f]+$/u, "");
  if (!nativeConditionalStart.test(asciiLowerCase(prefix))) return false;
  const tail = asciiLowerCase(
    scan.input.slice(scan.index + 1).replace(/^[ \t\r\n\v\f]+/u, ""),
  );
  return (
    prefix.endsWith(")") ||
    /(?:^|[ \t\r\n\v\f}])(?:if|elseif|else)[ \t\r\n\v\f]*$/u.test(
      asciiLowerCase(prefix),
    ) ||
    /^else(?:if)?(?:[ \t\r\n\v\f{(]|$)/u.test(tail)
  );
}

/**
 * Keep substitution delimiters inside the enclosing command instead of ending its segment.
 *
 * @param scan - scanner state that tracks nesting depth
 * @param char - character at the current source offset
 * @returns true when the character opens or closes a nested substitution
 */
function consumeSegmentSubstitution(scan: SegmentScan, char: string): boolean {
  const next = scan.input.charAt(scan.index + 1);
  if (next === "(" && (char === "$" || char === "<" || char === ">")) {
    scan.current += char + next;
    scan.substitutionDepth++;
    scan.index++;
    return true;
  }
  if (scan.substitutionDepth === 0) return false;
  if (char === "(") scan.substitutionDepth++;
  else if (char === ")") scan.substitutionDepth--;
  scan.current += char;
  return true;
}

/**
 * Distinguish asynchronous list separators from pipeline and redirect operators.
 *
 * @param scan - source position used to inspect neighboring characters
 * @param char - candidate separator
 * @returns true for a standalone background separator
 */
function isBackgroundSeparator(scan: SegmentScan, char: string): boolean {
  const next = scan.input.charAt(scan.index + 1);
  const previous = scan.input.charAt(scan.index - 1);
  return (
    char === "&" &&
    next !== ">" &&
    previous !== ">" &&
    previous !== "<" &&
    previous !== "|"
  );
}

/**
 * Preserve operator width while splitting only the separators selected by the caller.
 *
 * @param scan - scanner position and shell context
 * @param char - potential operator start
 * @param splitPipelines - whether top-level pipes also end the current stage
 * @returns the number of characters consumed, or zero when no separator begins here
 */
function segmentSeparatorWidth(
  scan: SegmentScan,
  char: string,
  splitPipelines: boolean,
): number {
  const next = scan.input.charAt(scan.index + 1);
  if (/^(?:&&|\|\|)$/u.test(char + next)) return 2;
  if (splitPipelines && char === "|") return next === "&" ? 2 : 1;
  if (isBackgroundSeparator(scan, char)) return 1;
  return /^[;\n]$/u.test(char) ? 1 : 0;
}

/**
 * Commit the current segment and carry whether its list was backgrounded.
 *
 * @param scan - active segment buffer and finished segment list
 * @param char - candidate separator at the current position
 * @param splitPipelines - whether a pipe is a boundary for this caller
 * @returns true when a separator ended the current segment
 */
function consumeSegmentSeparator(
  scan: SegmentScan,
  char: string,
  splitPipelines: boolean,
): boolean {
  const width = segmentSeparatorWidth(scan, char, splitPipelines);
  if (width === 0) return false;
  scan.background ||= width === 1 && isBackgroundSeparator(scan, char);
  scan.index += width - 1;
  scan.segments.push(scan.current);
  scan.current = "";
  return true;
}

/**
 * Skip comments only at real word boundaries in shells that recognize them.
 *
 * @param scan - scanner state with the text accumulated on this line
 * @param char - potential comment marker
 * @returns true when scanning advanced to the line ending or end of input
 */
function consumeSegmentComment(scan: SegmentScan, char: string): boolean {
  if (
    char !== "#" ||
    cmdHost.test(scan.host) ||
    !isPolicyShellCommentBoundary(scan.current)
  )
    return false;
  const newline = scan.input.indexOf("\n", scan.index);
  scan.index = newline < 0 ? scan.input.length : newline - 1;
  return true;
}

/** Remember a heredoc named here. A bracket in quoted text, as in `grep '[' <<EOF`, does not make `<<` a shift. */
function noteSegmentHeredoc(scan: SegmentScan): void {
  const heredoc = readPolicyHeredocName(scan.input, scan.index);
  if (
    heredoc &&
    !isPolicyShift(policyTextOutsideQuotes(scan.current, scan.host))
  )
    scan.heredocs.push(heredoc);
}

/** Split the lines of a heredoc by themselves, so an apostrophe in them, as in `it's done`, cannot hide the command that follows. */
function consumeSegmentHeredoc(
  scan: SegmentScan,
  char: string,
  splitPipelines: boolean,
): boolean {
  if (char === "<" && scan.escape === "\\") noteSegmentHeredoc(scan);
  if (char !== "\n" || scan.heredocs.length === 0) return false;
  const nested = scan.substitutionDepth > 0;
  const end = policyHeredocLinesEnd(
    scan.input,
    scan.index,
    scan.heredocs.splice(0),
    nested,
  );
  if (end < 0) return false;
  if (nested) scan.current += scan.input.slice(scan.index, end + 1);
  else {
    const lines = scan.input.slice(scan.index + 1, end);
    const split = splitPolicyCommandSegments(lines, scan.host, splitPipelines);
    if (split.kind === "unresolved") return false;
    scan.segments.push(scan.current, ...split.segments);
    scan.background ||= split.background;
    scan.current = "";
  }
  scan.index = end;
  return true;
}

/**
 * Apply quote, comment and substitution rules before treating text as an executable boundary.
 *
 * @param scan - current position and accumulated segment state
 * @param splitPipelines - whether the caller requests individual pipeline stages
 * @returns the native construct requiring separate inspection, or null to continue scanning
 */
function scanSegmentCharacter(
  scan: SegmentScan,
  splitPipelines: boolean,
): "script-block" | "native-conditional" | null {
  const char = scan.input.charAt(scan.index);
  if (consumeSegmentQuotedCharacter(scan, char)) return null;
  if (consumeSegmentComment(scan, char)) return null;
  if (consumeSegmentHeredoc(scan, char, splitPipelines)) return null;
  const reason = nativeGroupReason(scan, char);
  if (reason) {
    const group = findPolicyNativeCommandGroup(
      scan.input.slice(scan.index),
      scan.host,
    );
    if (!group) return reason;
    const end = scan.input.length - group.tail.length;
    scan.current += scan.input.slice(scan.index, end);
    scan.index = end - 1;
    return null;
  }
  if (continuesPowerShellConditional(scan, char)) scan.current += char;
  else if (
    !consumeSegmentSubstitution(scan, char) &&
    !consumeSegmentSeparator(scan, char, splitPipelines)
  )
    scan.current += char;
  return null;
}

/** Start a scan with the escape character of the selected shell; only a POSIX shell nests quotes inside `"$( )"`. */
function startSegmentScan(input: string, host: string): SegmentScan {
  const native = powerShellHost.test(host) || cmdHost.test(host);
  return {
    input,
    host,
    index: 0,
    current: "",
    segments: [],
    quote: "",
    ansiQuote: false,
    escaped: false,
    escape: powerShellHost.test(host) ? "\x60" : native ? "^" : "\\",
    readsNesting: !native,
    heredocs: [],
    substitutionDepth: 0,
    background: false,
  };
}

/**
 * Drop quoted text, so an operator that is left really acts, e.g. `echo "it's" | wc 'a|b'` becomes `echo  | wc `.
 *
 * @param input - one command segment
 * @param host - shell whose quoting and escapes apply
 * @returns the text outside quotes, also inside each substitution; text after a quote that never closes is kept
 */
export function policyTextOutsideQuotes(input: string, host = ""): string {
  const scan = startSegmentScan(input, host);
  let text = "";
  let opened = 0;
  for (; scan.index < input.length; scan.index++) {
    const start = scan.index;
    const wasQuoted = scan.quote !== "";
    consumeSegmentQuotedCharacter(scan, input.charAt(start));
    if (wasQuoted) continue;
    if (scan.index > start) {
      if (input.charAt(start) !== '"')
        text += `${input.slice(start, start + 2)}${policyTextOutsideQuotes(input.slice(start + 2, scan.index), host)})`;
      continue;
    }
    if (scan.quote === "") text += input.charAt(start);
    else opened = start;
  }
  return scan.quote === "" ? text : text + input.slice(opened);
}

/**
 * Split executable boundaries using the selected host's quotes and escapes; retained text is never executed.
 *
 * @param input - source text whose executable boundaries must be established
 * @param host - shell that supplies quoting and escape rules
 * @param splitPipelines - whether to include pipes as separate stage boundaries
 * @returns parsed segments and background state, or an unresolved native group
 */
export function splitPolicyCommandSegments(
  input: string,
  host = "",
  splitPipelines = false,
): PolicySegmentSplit {
  const scan = startSegmentScan(input, host);
  for (; scan.index < input.length; scan.index++) {
    const reason = scanSegmentCharacter(scan, splitPipelines);
    if (reason) return { kind: "unresolved", reason };
  }
  scan.segments.push(scan.current);
  return {
    kind: "segments",
    segments: scan.segments,
    background: scan.background,
  };
}

/**
 * Include top-level pipeline stages while keeping nested and escaped pipes inside their command.
 *
 * @param input - command list that may contain top-level pipeline stages
 * @param host - shell whose quoting and escapes apply
 * @returns the stage split or the native syntax that prevented it
 */
export function splitPolicyTopLevelPipelineStages(
  input: string,
  host = "",
): PolicySegmentSplit {
  return splitPolicyCommandSegments(input, host, true);
}

/** A literal pipeline stage contributes exactly one complete script block, with no extra output operands. */
function literalPowerShellPipelineBlock(
  input: string,
  prefix: RegExp,
  host: string,
): string | null {
  const match = prefix.exec(asciiLowerCase(input));
  if (!match) return null;
  const text = input.slice(match[0].length);
  if (!text.startsWith("{")) return null;
  const group = findPolicyNativeCommandGroup(text, host);
  return group && group.tail.trim() === "" ? group.body : null;
}

/**
 * Bind the only consumer to the literal block emitted by the preceding stage; arbitrary pipeline values remain unknown.
 *
 * @param input - native pipeline whose consumer may receive a script block
 * @param host - shell selected for both stages
 * @returns literal block source when the producer and consumer are known, otherwise null
 */
export function policyPowerShellPipelineSource(
  input: string,
  host: string,
): string | null {
  if (!powerShellHost.test(host)) return null;
  const split = splitPolicyTopLevelPipelineStages(input, host);
  if (split.kind !== "segments" || split.segments.length !== 2) return null;
  const source = split.segments[0] ?? "";
  const producer = literalPowerShellPipelineBlock(
    source,
    /^[ \t\r\n]*(?:echo|write-output)[ \t\r\n]+/u,
    host,
  );
  const consumer = literalPowerShellPipelineBlock(
    split.segments[1] ?? "",
    /^[ \t\r\n]*(?:%|foreach-object)[ \t\r\n]+/u,
    host,
  );
  if (producer === null || consumer === null) return null;
  return /^[ \t\r\n]*&[ \t\r\n]+\$_[ \t\r\n]*$/u.test(consumer) ? source : null;
}

/** PowerShell's immutable boolean/null values are data, unlike named or interpolated variables. */
function powerShellConstantLength(input: string, index: number): number {
  const previous = index === 0 ? " " : input.charAt(index - 1);
  if (!/[ \t\r\n({;|&]/u.test(previous)) return 0;
  return (
    /^\$(?:true|false|null)(?=[ \t\r\n)};|&]|$)/u.exec(
      asciiLowerCase(input.slice(index)),
    )?.[0].length ?? 0
  );
}

/** Find a complete inert string; interpolation and unterminated strings have no inspectable literal boundary. */
function powerShellLiteralEnd(
  input: string,
  start: number,
): number | { cause: string } {
  const quote = input.charAt(start);
  const alternateQuote =
    quote === "'" ? /[\u2018-\u201b]/u : /[\u201c-\u201f]/u;
  for (let index = start + 1; index < input.length; index++) {
    const char = input.charAt(index);
    if (alternateQuote.test(char)) return { cause: "a typographic quote" };
    if (quote === '"' && char === "$")
      return { cause: "a variable ($) inside a quoted string" };
    if (quote === '"' && char === "`")
      return { cause: "a backtick escape inside a quoted string" };
    if (char !== quote) continue;
    if (input.charAt(index + 1) !== quote) return index;
    index++;
  }
  return { cause: "an unterminated quoted string" };
}

/** Only these ASCII tokens and the non-ASCII delimiters below interrupt literal scanning. */
const powerShellTokenCauses = new Map([
  ["$", "a variable or subexpression ($)"],
  ["`", "a backtick escape"],
  ["@", "an @ expression"],
  ["[", "square brackets"],
  ["]", "square brackets"],
  ["<", "the < token"],
]);
const powerShellNonAsciiDelimiter =
  /[\u0085\u00a0\u1680\u2000-\u200a\u2013-\u201f\u2028\u2029\u202f\u205f\u3000\ufeff]/u;

/** Identify only the unquoted delimiters that the literal reader rejects. */
function powerShellDelimiterCause(char: string): string | undefined {
  return (
    powerShellTokenCauses.get(char) ??
    (powerShellNonAsciiDelimiter.test(char)
      ? "a non-ASCII delimiter"
      : undefined)
  );
}

/** Keep literal strings inert while rejecting syntax that would assemble executable PowerShell at runtime. */
function powerShellLiteralProjection(
  input: string,
): string | { cause: string } {
  let projection = "";
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if ("\"'".includes(char)) {
      const end = powerShellLiteralEnd(input, index);
      if (typeof end !== "number") return end;
      projection += " ".repeat(end - index + 1);
      index = end;
      continue;
    }
    if (char === "#" && isPolicyShellCommentBoundary(projection)) {
      const newline = input.indexOf("\n", index);
      index = newline < 0 ? input.length : newline - 1;
      continue;
    }
    const length = char === "$" ? powerShellConstantLength(input, index) : 0;
    if (length !== 0) {
      projection += " ".repeat(length);
      index += length - 1;
      continue;
    }
    const cause = powerShellDelimiterCause(char);
    if (cause) return { cause };
    projection += char;
  }
  return projection;
}

const untrackedPowerShellCommands = new Set([
  "set-alias",
  "new-alias",
  "sal",
  "nal",
  "remove-alias",
  "set-item",
  "new-item",
  "si",
  "ni",
  "set-variable",
  "new-variable",
  "remove-variable",
  "sv",
  "nv",
  "rv",
  "set-location",
  "push-location",
  "pop-location",
  "cd",
  "chdir",
  "sl",
  "pushd",
  "popd",
  "import-module",
  "remove-module",
  "ipmo",
  "rmo",
  "add-pssnapin",
  "invoke-command",
  "icm",
  "add-type",
  "new-object",
  "invoke-item",
  "ii",
  "invoke-history",
  "ihy",
  "r",
  "start-job",
  "sajb",
  "start-threadjob",
  "new-psdrive",
  "remove-psdrive",
  "function",
  "filter",
  "class",
  "configuration",
  "workflow",
  "data",
  "foreach",
  "for",
  "while",
  "do",
  "switch",
  "try",
  "trap",
  "param",
  "using",
  "return",
  "throw",
  "exit",
  "break",
  "continue",
  "begin",
  "process",
  "end",
  "clean",
  "dynamicparam",
  "enum",
]);

/** Expressions in command arguments can run commands; only the existing conditional parser owns top-level parentheses. */
function hasUninspectedPowerShellExpression(projection: string): boolean {
  if (/^[ \t\r\n]*if[ \t\r\n]*\(/u.test(asciiLowerCase(projection)))
    return false;
  let braces = 0;
  for (const char of projection) {
    if (char === "{") braces++;
    else if (char === "}") braces--;
    else if (char === "(" && braces === 0) return true;
  }
  return false;
}

/** Reject group boundaries that cannot be passed intact to the native command readers. */
function unbalancedPowerShellGroup(projection: string): string | null {
  const stack: string[] = [];
  for (const char of projection) {
    if ("({".includes(char)) stack.push(char);
    else if (")}".includes(char)) {
      if (stack.pop() !== (char === ")" ? "(" : "{"))
        return char === "}"
          ? "unmatched script-block braces"
          : "unmatched parentheses";
    }
  }
  if (stack.length === 0) return null;
  return stack.includes("{")
    ? "an unclosed script block"
    : "unclosed parentheses";
}

// Check commas on the complete stage after splitting the pipeline. Other verbs
// can use them to pass several file names to a reader as a single argument.
const powerShellFieldList =
  /^(?:select-object|select|format-table|ft|format-list|fl|sort-object|sort)[ \t]+[a-z0-9]+(?:[ \t]*,[ \t]*[a-z0-9]+)+(?:[ \t]+-(?:autosize|descending))?$/u;

/** Keep the location control while refusing operators whose executable value is not literal. */
function powerShellOperatorCause(source: string): string | null {
  const projection = powerShellLiteralProjection(source);
  if (typeof projection !== "string") return projection.cause;
  if (
    projection.includes(",") &&
    !powerShellFieldList.test(asciiLowerCase(source))
  )
    return "a comma-separated argument list";
  if (projection.includes("--%")) return "the stop-parsing token (--%)";
  if (projection.includes("+")) return "the + operator";
  if (/(?:^|[^&])&[ \t\r\n]*\(/u.test(projection))
    return "a computed command after &";
  return powerShellExpressionCause(source, projection);
}

/** Identify expressions and member calls after excluding the supported literal location query. */
function powerShellExpressionCause(
  source: string,
  projection: string,
): string | null {
  const literalLocation =
    /^[ \t\r\n]*\([ \t]*get-location[ \t]*\)\.path[ \t\r\n]*$/u.test(
      asciiLowerCase(source),
    );
  if (literalLocation) return null;
  if (/[)}][ \t\r\n]*\./u.test(projection)) return "a member access";
  if (!hasUninspectedPowerShellExpression(projection)) return null;
  return /\.[a-zA-Z_][a-zA-Z0-9_]*[ \t]*\(/u.test(projection)
    ? "a method call"
    : "a parenthesized expression";
}

/** A native child shell must expose a command body, unless it only prints help or its version. */
function hidesPowerShellChildScript(
  verb: string,
  words: readonly string[],
  segment: string,
): boolean {
  if (!powerShellHost.test(verb)) return false;
  if (findPolicyNativeShellCommand(segment).kind === "command") return false;
  return !(
    words.length === 2 &&
    ["-version", "--version", "-help", "-?"].includes(
      asciiLowerCase(words[1] ?? ""),
    )
  );
}

/** A property comparison has no executable body. Other shorthand can invoke a member. */
function hasUninspectedPowerShellMemberCall(
  segment: string,
  words: readonly string[],
  verb: string,
): boolean {
  if (
    /^(?:where-object|\?)[ \t]+[a-z][a-z0-9]*[ \t]+-(?:eq|ne|gt|ge|lt|le|like|notlike)[ \t]+[a-z0-9][a-z0-9._-]*$/u.test(
      asciiLowerCase(segment),
    )
  )
    return false;
  return (
    ["foreach-object", "%", "where-object", "?"].includes(verb) &&
    !segment
      .slice(words[0]?.length ?? 0)
      .trimStart()
      .startsWith("{")
  );
}

/** A dot-sourced or child script needs a body visible to the policy reader. */
function isUninspectedPowerShellSegment(
  words: readonly string[],
  word: string,
  verb: string,
  segment: string,
): boolean {
  return (
    (words[0] === "." && (word === "" || word.startsWith("("))) ||
    /\.(?:ps1|psm1|psd1)$/u.test(verb) ||
    hidesPowerShellChildScript(verb, words, segment)
  );
}

/** Return the rejected part of one pipeline stage without including its arguments. */
function powerShellSegmentCause(input: string): string | null {
  const segment = input.trim();
  const operator = powerShellOperatorCause(segment);
  if (operator !== null) return operator;
  const words = splitPolicyShellWords(segment);
  const dot = words[0] === ".";
  const word = asciiLowerCase(words[dot ? 1 : 0] ?? "").replaceAll("\\", "/");
  const verb = word.slice(word.lastIndexOf("/") + 1);
  if (hasUninspectedPowerShellMemberCall(segment, words, verb))
    return "a member invocation";
  if (untrackedPowerShellCommands.has(verb)) return `the ${verb} command`;
  return isUninspectedPowerShellSegment(words, word, verb, segment)
    ? "a script invocation"
    : null;
}

/**
 * Recognize only balanced, literal command syntax; unknown dispatch and session-state changes stay refused.
 *
 * @param input - raw PowerShell command inspected before general segment splitting
 * @returns a refusal for unsupported syntax, or null when it can be inspected
 */
export function inspectPolicyPowerShellSyntax(input: string): string | null {
  // Keep the recovery advice beside the syntax that stopped this inspection.
  function refusal(cause: string): string {
    return `Cannot inspect native PowerShell syntax (${cause}). Use separate literal commands with explicit arguments.`;
  }
  const source = policyPowerShellPipelineSource(input, "powershell") ?? input;
  const projection = powerShellLiteralProjection(source);
  if (typeof projection !== "string") return refusal(projection.cause);
  const unbalanced = unbalancedPowerShellGroup(projection);
  if (unbalanced !== null) return refusal(unbalanced);
  const split = splitPolicyCommandSegments(source, "powershell", true);
  if (split.kind === "unresolved")
    return refusal(
      split.reason === "script-block" ? "a script block" : "a conditional",
    );
  for (const segment of split.segments) {
    const cause = powerShellSegmentCause(segment);
    if (cause !== null) return refusal(cause);
  }
  return null;
}

/**
 * Inspect script blocks passed as output to a later pipeline stage.
 *
 * @param stages - top-level stages in pipeline order
 * @param host - PowerShell host for block parsing
 * @returns literal commands represented by producer stages, or the unresolved boundary
 */
function collectPrintedPipelineBlocks(
  stages: readonly string[],
  host: string,
): PolicyNativeCommands {
  const commands: string[] = [];
  // The pipeline walker owns ordinary stages; only output blocks passed onward need this extra inspection.
  for (const stage of stages.slice(0, -1)) {
    if (!printedBlockCommand.test(asciiLowerCase(stage))) continue;
    const bodies = findPolicyNativeScriptBlockBodies(stage, false, host);
    if (bodies.kind === "unresolved") return bodies;
    if (bodies.kind === "commands") commands.push(...bodies.commands);
  }
  return commands.length > 0
    ? { kind: "commands", commands }
    : { kind: "absent" };
}

/**
 * Collect executable PowerShell blocks, including printed blocks passed to a later pipeline stage.
 *
 * @param input - native shell text that may carry executable blocks
 * @param host - shell that controls block and pipeline syntax
 * @returns collected commands or the parse status that prevented inspecting them
 */
export function findPolicyNativeScriptBlockCommands(
  input: string,
  host: string,
): PolicyNativeCommands {
  if (!powerShellHost.test(host) || !input.includes("{"))
    return { kind: "absent" };
  const split = splitPolicyTopLevelPipelineStages(input, host);
  if (split.kind === "unresolved") return { kind: "unresolved" };
  if (split.segments.length !== 1)
    return collectPrintedPipelineBlocks(split.segments, host);
  const bodies = findPolicyNativeScriptBlockBodies(input, true, host);
  return bodies.kind === "commands" && bodies.commands.length === 0
    ? { kind: "absent" }
    : bodies;
}

/** Directory, background and CDPATH facts carried to later Git segments. */
export interface PolicyGitDirectoryContext {
  directory: string;
  unknown: boolean;
  background: boolean;
  cdPath: string;
}

type DirectoryAction =
  | { kind: "unchanged" }
  | { kind: "unknown" }
  | { kind: "cd"; target: string; inlineCdPath: boolean };

/**
 * Skip leading assignments while retaining a command-scoped directory search path.
 *
 * @param words - decoded words from one chained shell segment
 * @returns the command offset and whether nonempty CDPATH precedes it
 */
function directoryCommandStart(words: readonly string[]): {
  index: number;
  inlineCdPath: boolean;
} {
  let index = 0;
  let inlineCdPath = false;
  while (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(words[index] ?? "")) {
    inlineCdPath ||= /^CDPATH=.+/su.test(words[index] ?? "");
    index++;
  }
  return { index, inlineCdPath };
}

/**
 * Extract a standalone directory change before updating later Git inspection.
 *
 * @param segment - one shell segment after comments and outer group markers were handled
 * @returns a literal directory change, an unresolved change, or an unrelated command
 */
function readDirectoryAction(segment: string): DirectoryAction {
  const words = splitPolicyShellWords(segment);
  const start = directoryCommandStart(words);
  let index = start.index;
  const inlineCdPath = start.inlineCdPath;
  const verb = words[index++];
  if (verb === "pushd" || verb === "popd") return { kind: "unknown" };
  if (verb !== "cd") return { kind: "unchanged" };
  while (["-L", "-P", "--"].includes(words[index] ?? "")) index++;
  const target = words[index] ?? "";
  if (
    words.length !== index + 1 ||
    target === "" ||
    /^(?:~|-?$)|[$\x60]/u.test(target)
  )
    return { kind: "unknown" };
  return { kind: "cd", target, inlineCdPath };
}

/**
 * Confirm a literal directory before allowing later Git checks to rely on it.
 *
 * @param directory - candidate filesystem destination of a shell directory change
 * @returns true for an accessible directory; failures retain location uncertainty
 */
function literalDirectoryExists(directory: string): boolean {
  try {
    return statSync(directory).isDirectory();
  } catch {
    // Missing or inaccessible directories leave the later Git command's location uncertain.
    return false;
  }
}

/**
 * Carry a literal cd into later segments; dynamic, backgrounded or unavailable destinations leave location unknown.
 *
 * @param segment - completed shell segment whose directory effects apply to later segments
 * @param context - previous directory and shell search-path facts
 * @returns the retained or updated directory; uncertainty is carried separately
 */
export function trackPolicyGitShellDirectory(
  segment: string,
  context: PolicyGitDirectoryContext,
): PolicyGitDirectoryContext {
  if (!/(?:cd|pushd|popd)/u.test(segment)) return context;
  const action = readDirectoryAction(segment);
  if (action.kind === "unchanged") return context;
  if (action.kind === "unknown" || context.background)
    return { ...context, unknown: true };
  let directory = action.target;
  if (!isAbsolute(directory)) {
    if (context.unknown || action.inlineCdPath || context.cdPath !== "")
      return { ...context, unknown: true };
    directory = context.directory + "/" + directory;
  }
  return literalDirectoryExists(directory)
    ? { ...context, directory, unknown: false }
    : { ...context, unknown: true };
}

/**
 * Recognize Git configuration variables changed by a declaration or assignment.
 *
 * @param word - decoded shell word after the declaration verb
 * @param append - whether the declaration accepts append assignments
 * @returns the case-sensitive variable name when it can select Git config, or null
 */
function exportedConfigName(word: string, append: boolean): string | null {
  if (/^[-+]/u.test(word)) return null;
  const match = append
    ? /^([A-Za-z_][A-Za-z0-9_]*)(?:\+?=|$)/u.exec(word)
    : /^([A-Za-z_][A-Za-z0-9_]*)(?:=|$)/u.exec(word);
  const name = match?.[1] ?? "";
  return isGitConfigSourceVariable(name) ? name : null;
}

/**
 * Track declarations that can persist an environment change beyond the current segment.
 *
 * @param words - declaration options and operands after its verb
 * @returns true when a declared Git config variable remains visible to later commands
 */
function declarationChangesGitConfig(words: readonly string[]): boolean {
  const exports = words.some(
    (word) => word.startsWith("-") && word.includes("x"),
  );
  return words.some((word) => {
    const name = exportedConfigName(word, true);
    return (
      name !== null && (exports || isGitConfigSourceAmbientlyExported(name))
    );
  });
}

/**
 * Account for shell builtins whose operand names can change Git's source environment.
 *
 * @param verb - decoded builtin name
 * @param words - operands and options after the builtin name
 * @returns true when a recognized operand can persist a configuration-source change
 */
function builtinChangesGitConfig(
  verb: string,
  words: readonly string[],
): boolean {
  switch (verb) {
    case "export":
      return words.some((word) => exportedConfigName(word, false) !== null);
    case "read":
    case "mapfile":
    case "readarray":
      return words.some((word) => isGitConfigSourceVariable(word));
    case "printf":
      return words.some(
        (word, index) =>
          (word.startsWith("-v") && isGitConfigSourceVariable(word.slice(2))) ||
          (words[index - 1] === "-v" && isGitConfigSourceVariable(word)),
      );
    case "for":
      return isGitConfigSourceAmbientlyExported(words[0] ?? "");
    default:
      return (
        ["declare", "typeset", "readonly", "local"].includes(verb) &&
        declarationChangesGitConfig(words)
      );
  }
}

/**
 * Distinguish prefix assignments from the command that owns their scope.
 *
 * @param words - decoded word list for the completed segment
 * @returns the command offset and whether a Git config assignment appeared before it
 */
function configCommandStart(words: readonly string[]): {
  index: number;
  sourceAssignment: boolean;
} {
  let index = 0;
  let sourceAssignment = false;
  for (;;) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)\+?=/u.exec(words[index] ?? "");
    if (!match) break;
    sourceAssignment ||= isGitConfigSourceVariable(match[1] ?? "");
    index++;
  }
  return { index, sourceAssignment };
}

/**
 * Remember persistent Git configuration-source assignments while leaving command-scoped assignments local.
 *
 * @param segment - completed segment that may change a Git config source
 * @param unresolved - whether an earlier segment already made the config source uncertain
 * @param nullConfigIsFinal - whether the request never gives the config-file variables a value other than `/dev/null`
 * @returns whether later Git inspection must retain the config-source uncertainty
 */
export function trackPolicyGitConfigEnvironment(
  segment: string,
  unresolved = false,
  nullConfigIsFinal?: boolean,
): boolean {
  if (unresolved) return true;
  while (/^(?:\(|\{(?:[ \t\r\n\v\f]|$))/u.test(segment))
    segment = segment.slice(1).replace(/^[ \t\r\n\v\f]+/u, "");
  if (!/(?:HOME|GIT_DIR|GIT_COMMON_DIR|GIT_CONFIG)/u.test(segment))
    return false;
  const words = gitConfigSourceWords(segment, nullConfigIsFinal);
  const { index, sourceAssignment } = configCommandStart(words);
  const command = words[index] ?? "";
  if (sourceAssignment && command === "") return true;
  return builtinChangesGitConfig(
    command.slice(command.lastIndexOf("/") + 1),
    words.slice(index + 1),
  );
}

/** `/tmp` and the macOS folder for one user, e.g. `/var/folders/ab/c1d2/T/`. macOS also shows both with `/private` in front. */
const posixTemporaryFolder =
  /^(?:\/private)?\/(?:tmp|var\/folders\/[A-Za-z0-9_]{2}\/[A-Za-z0-9_]+\/T)\//u;
/** The Windows folder for one user as `C:/Users/...`, `/c/Users/...` in Git Bash or `/mnt/c/Users/...` in WSL, in any letter case. */
const windowsTemporaryFolder =
  /^(?:[a-z]:|(?:\/mnt)?\/[a-z])\/users\/[a-z0-9_][a-z0-9_.~-]*\/appdata\/local\/temp\//iu;

/**
 * Recognise a literal path below a temporary folder, e.g. `/tmp/work/log.txt`. The temporary folder itself, the hidden system folders
 * in it, Git data and paths that climb are not temporary work.
 *
 * @param path - decoded path operand
 * @returns true when deleting or emptying the path only affects temporary files
 */
export function isPolicyTemporaryPath(path: string): boolean {
  const folder =
    posixTemporaryFolder.exec(path) ?? windowsTemporaryFolder.exec(path);
  return (
    folder !== null &&
    /^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9._-]+)*$/u.test(
      path.slice(folder[0].length),
    ) &&
    !/\/(?:\.\.?|\.git)(?:\/|$)/iu.test(path)
  );
}

/**
 * Replace a leading `$NAME` or `${NAME}` that is known to hold a temporary path, e.g. `"$T/logs"` becomes `/tmp/work/logs`.
 * `${NAME:?}`, which stops the command when the variable is empty, reads the same value.
 *
 * @param word - one raw shell word, still quoted
 * @param paths - variables already proven to hold a path below a temporary folder
 * @returns the word with the value filled in, or the unchanged word when single quotes, escapes or an unknown name leave it unproven
 */
export function resolvePolicyTemporaryPath(
  word: string,
  paths: ReadonlyMap<string, string> = new Map(),
): string {
  const variable =
    /^"?\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)(?::\?)?\})/u.exec(
      word,
    );
  const knownPath = paths.get(variable?.[1] ?? variable?.[2] ?? "");
  if (variable === null || knownPath === undefined || /['\\]/u.test(word))
    return word;
  return knownPath + word.slice(variable[0].length).replaceAll('"', "");
}

/** Block, function and heredoc syntax: an assignment after any of it may be skipped, run in another shell or be plain text. */
const blockSyntax =
  /<<|(?<![$<>])\(|(?<!\$)\{|(?:^|[^A-Za-z0-9_$./-])(?:if|then|elif|else|for|while|until|select|case|do|function|coproc)(?![A-Za-z0-9_./=-])/u;
/** An operator, with an optional comment after it, that makes the next line part of the same command. */
const continuedLine = /(?:&&?|\|\|?|\\)[ \t]*(?:#.*)?$/u;
/** `eval`, `source` and `.` run text that this check cannot see. */
const hiddenShellCode =
  /(?:^|[;&|\n(){!\x60]|(?:^|[^A-Za-z0-9_])(?:if|then|elif|else|while|until|do|time|builtin|command|exec)[ \t])[ \t]*(?:[A-Za-z_][A-Za-z0-9_]*=[^ \t\n;&|]*[ \t]+)*(?:\.|source|eval)[ \t]/u;
/** A builtin that sets a variable whose name is itself held in a variable, e.g. `read -r "$name"`, or a `trap` that runs unseen code. */
const dynamicVariableWrite =
  /(?:^|[^A-Za-z0-9_$./-])(?:(?:read|readarray|mapfile|getopts|unset|let|declare|typeset|local|readonly|export)[ \t](?:[^;&|\n<]*[ \t])?|trap[ \t]+|printf[ \t]+-v[ \t]*|wait[ \t]+-p[ \t]*)[^ \t\n;&|<=]*[$\x60]/u;

/** Tell whether an assignment always runs in the current shell: not in a block, after `&&` or `||`, in a pipe or in the background. */
function assignmentAlwaysRuns(before: string, after: string): boolean {
  if (blockSyntax.test(before) || !/(?:^|[;\n])[ \t]*$/u.test(before))
    return false;
  // A later `&` puts the whole `&&` or `||` list in the background, including an assignment at its start.
  if (
    !/^[ \t]*(?:$|[;\n#]|(?:&&|\|\|)(?![^]*(?<![&<>|])&(?![&>])))/u.test(after)
  )
    return false;
  if (/;[ \t]*$/u.test(before)) return true;
  // A blank or comment line does not end a list, so `false && # note` still controls the assignment below it.
  for (const line of before.split("\n").reverse()) {
    if (continuedLine.test(line)) return false;
    if (!/^[ \t]*(?:#|$)/u.test(line)) return true;
  }
  return true;
}

/**
 * Tell whether text uses a variable's name in a way that makes its value uncertain. Any use that could set it counts, e.g. `for T in`,
 * `unset T`, `T+=x` or `printf -vT`; only longer names, path parts and hyphenated words are ignored.
 *
 * @param text - command text before or after the assignment
 * @param name - the variable name
 * @param readsAreSafe - false for text that runs before the variable is set
 * @returns true when the value can no longer be trusted
 */
function variableIsUncertain(
  text: string,
  name: string,
  readsAreSafe: boolean,
): boolean {
  for (
    let index = text.indexOf(name);
    index >= 0;
    index = text.indexOf(name, index + 1)
  ) {
    // Only the neighbouring characters matter, and a long command may repeat a short name thousands of times.
    const before = text.slice(Math.max(0, index - 40), index);
    const after = text.slice(index + name.length, index + name.length + 2);
    if (/^[A-Za-z0-9_]/u.test(after)) continue;
    if (/\$\{?$/u.test(before)) {
      if (readsAreSafe) continue;
      return true;
    }
    if (/(?:^|[ \t])-[A-Za-z]*[apv]$/u.test(before)) return true;
    if (
      !/[A-Za-z0-9_/.:@%-]$/u.test(before) &&
      !/^(?:[/.:@%]|-(?!-))/u.test(after)
    )
      return true;
  }
  return false;
}

/** A heredoc whose text was replaced by the inert-data placeholder, from its operator to its closing word. */
const inertHeredoc =
  /(?<!<)<<-?[ \t]*(["'])([^"'\n]+)\1[^\n]*\n__goat_quoted_heredoc_body__\n\t*\2(?=\n|$)/gu;

/** Join continued lines and drop quoting, because `"T"=x` and `re\ad T` still change `T`. */
function plainShellText(text: string): string {
  return text.replaceAll("\\\n", "").replace(/["'\\]/gu, "");
}

/**
 * Tell whether a command list could change a variable without naming it: hidden code, a name built at run time or altered word splitting.
 * A heredoc that is still visible counts too, because its lines may run in another shell, e.g. `ssh host <<'EOF'`.
 */
function hidesVariableWrites(input: string): boolean {
  const plain = plainShellText(input);
  return (
    /\$'|(?:^|[ \t=;(])\$"|IFS/u.test(input) ||
    /(?<!<)<<(?!<)/u.test(input.replace(inertHeredoc, "")) ||
    hiddenShellCode.test(plain) ||
    dynamicVariableWrite.test(plain)
  );
}

/** Variables that Bash changes by itself, e.g. `PWD` after `cd` or `REPLY` after `read`, so a value set by hand may not last. */
const shellManagedVariable =
  /^(?:_|BASH[A-Z0-9_]*|COMP_[A-Z]+|COPROC|DIRSTACK|EPOCH[A-Z]+|E?UID|FUNCNAME|GROUPS|HISTCMD|LINENO|MAPFILE|(?:OLD)?PWD|OPT[A-Z]+|PIPESTATUS|PPID|S?RANDOM|READLINE_[A-Z]+|REPLY|SECONDS|SHELLOPTS|SHLVL)$/u;

/** Read a segment that only sets one variable to a path below a temporary folder, e.g. `T=/tmp/work` or `D="$T/logs"`; anything else is null. */
function readTemporaryAssignment(
  assignment: string,
  paths: ReadonlyMap<string, string>,
): { name: string; path: string } | null {
  const match = /^([A-Za-z_][A-Za-z0-9_]*)=([^]+)$/u.exec(assignment);
  if (match === null || shellManagedVariable.test(match[1] ?? "")) return null;
  const path = resolvePolicyTemporaryPath(match[2] ?? "", paths).replace(
    /^(["'])(.*)\1$/u,
    "$2",
  );
  return isPolicyTemporaryPath(path) ? { name: match[1] ?? "", path } : null;
}

/** Tell whether an assignment is the only place in its command list that decides the variable, and runs before every use. */
function assignmentIsFinal(
  input: string,
  assignment: string,
  name: string,
): boolean {
  const start = input.indexOf(assignment);
  const before = input.slice(0, start);
  const after = input.slice(start + assignment.length);
  // Quotes both hide a name (`"T"=x`) and end one (`"$T"x`), so the text is checked with and without them.
  return (
    assignmentAlwaysRuns(before, after) &&
    ![before, plainShellText(before)].some((text) =>
      variableIsUncertain(text, name, false),
    ) &&
    ![after, plainShellText(after)].some((text) =>
      variableIsUncertain(text, name, true),
    )
  );
}

/**
 * Find variables that can only hold a literal path below a temporary folder, e.g. `T` in `T=/tmp/work; rm -rf "$T"`. The value must be set once,
 * by an assignment that always runs before every use, in a command list that cannot change it out of sight. Anything unclear leaves
 * the variable out, so a rule still sees `$T` and refuses it.
 *
 * @param input - one complete command list
 * @param segments - the same list split into its segments
 * @param depth - nesting depth; nested lists prove nothing, because in `bash -c "T=/tmp/a; ls $T"` the outer shell expands `$T` first
 * @returns each proven variable name with its path
 */
export function findPolicyTemporaryPaths(
  input: string,
  segments: readonly string[],
  depth: number,
): Map<string, string> {
  const paths = new Map<string, string>();
  if (
    depth > 0 ||
    !/\/(?:tmp|temp|T)\//iu.test(input) ||
    hidesVariableWrites(input)
  )
    return paths;
  for (const segment of segments) {
    const assignment = segment.replace(/^[ \t\n]+|[ \t\n]+$/gu, "");
    const found = readTemporaryAssignment(assignment, paths);
    if (found !== null && assignmentIsFinal(input, assignment, found.name))
      paths.set(found.name, found.path);
  }
  return paths;
}
