/** Inspect commands that substitutions run before the outer command, using UTF-8 byte offsets like the frozen policy. */
import type { PolicyDenial } from "./policy-input.mjs";
import {
  findMatchingPolicyShellParen,
  isPolicyAnsiQuoteStart,
  isPolicySubshellCommandSubstitution,
  policySpanEnd,
} from "./policy-words.mjs";

/**
 * Evaluate one nested command with the complete segment policy, e.g. the `rm -rf build` inside `echo $(rm -rf build)`.
 * The policy may read saved Git aliases under the hook deadline, so evaluation is asynchronous.
 *
 * @param command - the substitution interior exactly as the agent typed it
 * @param depth - the nesting depth of that interior; the outer command is depth zero
 * @returns the nested denial with its own scope, or null when the nested command is allowed
 */
export type PolicySegmentEvaluator = (
  command: string,
  depth: number,
) => Promise<PolicyDenial | null>;

/** The outer command uses this inert marker where a substitution supplies text or a descriptor. */
export interface PolicySubstitutionOutput {
  marker: string;
  command: string;
  kind: "command" | "input" | "output";
}

/** Byte span to replace with an inert marker after inspecting the enclosed command. */
interface SubstitutionOutputRange {
  start: number;
  end: number;
  command: string;
  kind: PolicySubstitutionOutput["kind"];
}

/** Quote state and collected spans for one traversal of nested shell substitutions. */
interface SubstitutionScan {
  bytes: Uint8Array;
  index: number;
  depth: number;
  scope: string;
  evaluate: PolicySegmentEvaluator;
  commandCandidates: string;
  processCandidates: string;
  text: string;
  inSingle: boolean;
  inDouble: boolean;
  /** Offset of the quote that closes the current double-quoted text; quotes before it belong to a nested value. */
  doubleEnd: number;
  /** False once such a quote could not be found; the rest then pairs quotes one by one. */
  readsNesting: boolean;
  /** True in heredoc lines. They read like text that stays inside double quotes, where a `"` closes nothing. */
  isHeredoc: boolean;
  escaped: boolean;
  ansiQuote: boolean;
  outputs: SubstitutionOutputRange[];
}

const decoder = new TextDecoder();

/**
 * Treat a backslash as an escape outside ordinary single quotes and within ANSI-C quoting.
 *
 * @param scan - quote state at the substitution candidate
 * @param char - current input character
 * @returns true when the character starts an escape
 */
function substitutionBackslashStarts(
  scan: SubstitutionScan,
  char: string,
): boolean {
  return (!scan.inSingle || scan.ansiQuote) && char === "\\";
}

/** Open or close double quotes, ignoring quotes that belong to a value nested inside them, e.g. `"${x:-"it's"}"`. */
function toggleSubstitutionDouble(scan: SubstitutionScan): void {
  if (scan.isHeredoc) {
    appendSubstitutionMarker(scan, '"');
    return;
  }
  if (scan.index < scan.doubleEnd) return;
  scan.inDouble = !scan.inDouble;
  if (!scan.inDouble || !scan.readsNesting) return;
  scan.doubleEnd = policySpanEnd(scan.text, scan.index) ?? -1;
  scan.readsNesting = scan.doubleEnd >= 0;
}

/** Track escapes and quotes; an escaped character separates adjacent opener text unless it is a removed backslash-newline. */
function consumeSubstitutionQuote(
  scan: SubstitutionScan,
  char: string,
  ansiStart = false,
): boolean {
  if (scan.escaped) {
    if (char !== "\n") appendSubstitutionMarker(scan, "__goat_escaped__");
    scan.escaped = false;
    return true;
  }
  if (substitutionBackslashStarts(scan, char)) scan.escaped = true;
  else if (!scan.inDouble && char === "'") {
    scan.inSingle = !scan.inSingle;
    scan.ansiQuote = scan.inSingle && ansiStart;
  } else if (!scan.inSingle && char === '"') toggleSubstitutionDouble(scan);
  else return false;
  return true;
}

/** Record inspected text: command substitutions also run inside double quotes, process substitutions only outside them. */
function appendSubstitutionMarker(scan: SubstitutionScan, text: string): void {
  scan.commandCandidates += text;
  if (!scan.inDouble) scan.processCandidates += text;
}

/** Decode the interior between an opener and its matching close, both given as byte offsets. */
function substitutionInterior(
  scan: SubstitutionScan,
  start: number,
  close: number,
): string {
  return decoder.decode(scan.bytes.subarray(start, close));
}

/** Arithmetic can nest command substitutions, so its interior is scanned again at the same depth. */
async function inspectArithmetic(
  scan: SubstitutionScan,
): Promise<PolicyDenial | null | undefined> {
  const close = findMatchingPolicyShellParen(scan.bytes, scan.index + 1, true);
  if (close === null) return undefined;
  const check = scan.isHeredoc
    ? checkPolicyHeredocSubstitutions
    : checkPolicyCommandSubstitutions;
  const denial = await check(
    substitutionInterior(scan, scan.index + 3, close),
    scan.depth,
    scan.scope,
    scan.evaluate,
  );
  if (denial !== null) return denial;
  appendSubstitutionMarker(scan, "__goat_arith__");
  scan.index = close;
  return null;
}

/** A command or process substitution runs its interior first, so a nonempty interior gets its own policy verdict. */
async function inspectNestedCommand(
  scan: SubstitutionScan,
  marker: "__goat_subst__" | "__goat_proc_subst__",
): Promise<PolicyDenial | null | undefined> {
  const close = findMatchingPolicyShellParen(scan.bytes, scan.index + 1);
  if (close === null) return undefined;
  const inner = substitutionInterior(scan, scan.index + 2, close);
  const denial =
    inner === "" ? null : await scan.evaluate(inner, scan.depth + 1);
  if (denial !== null) return denial;
  scan.outputs.push({
    start: scan.index,
    end: close + 1,
    command: inner,
    kind:
      scan.bytes[scan.index] === 0x24
        ? "command"
        : scan.bytes[scan.index] === 0x3c
          ? "input"
          : "output",
  });
  appendSubstitutionMarker(scan, marker);
  scan.index = close;
  return null;
}

/** Inspect a complete opener at the current byte; undefined means no complete substitution starts here. */
async function inspectSubstitutionOpener(
  scan: SubstitutionScan,
  char: string,
): Promise<PolicyDenial | null | undefined> {
  const pair = char + String.fromCharCode(scan.bytes[scan.index + 1] ?? 0);
  if (
    pair === "$(" &&
    scan.bytes[scan.index + 2] === 0x28 &&
    !isPolicySubshellCommandSubstitution(scan.bytes, scan.index)
  )
    return inspectArithmetic(scan);
  if (pair === "$(") return inspectNestedCommand(scan, "__goat_subst__");
  if (!scan.inDouble && (pair === "<(" || pair === ">("))
    return inspectNestedCommand(scan, "__goat_proc_subst__");
  return undefined;
}

/**
 * Give every command, arithmetic and process substitution interior its own verdict before the outer command,
 * e.g. `echo $(rm -rf build)` is judged on `rm -rf build`, while `echo '$(id)'` stays literal text.
 * Double quotes still run command substitutions but keep process substitutions literal; an escaped opener is never executable.
 * Any opener left without a complete close, and any executable backtick, is refused with an instruction to write the command directly.
 *
 * @param remaining - the command text to inspect
 * @param depth - the nesting depth of `remaining`; nested interiors are evaluated at depth + 1
 * @param scope - the protection named by this checker's own refusals; nested denials keep their own scope
 * @param evaluate - the complete segment policy used for each nonempty interior
 * @param inspectOutputs - optional policy for output used by the outer command; receives inert markers with outer quoting intact
 * @returns the first interior, syntax or output-flow denial, or null when every applicable check allows the command
 */
export async function checkPolicyCommandSubstitutions(
  remaining: string,
  depth: number,
  scope: string,
  evaluate: PolicySegmentEvaluator,
  inspectOutputs?: (
    projection: string,
    outputs: readonly PolicySubstitutionOutput[],
  ) => PolicyDenial | null,
): Promise<PolicyDenial | null> {
  const scan = startSubstitutionScan(remaining, depth, scope, evaluate, false);
  const denial = await scanSubstitutions(scan);
  if (denial !== null) return denial;
  const reason = unresolvedSubstitutionReason(scan);
  if (reason !== null) return { scope, reason };
  if (!inspectOutputs || scan.outputs.length === 0) return null;
  return inspectSubstitutionOutputs(scan, remaining, inspectOutputs);
}

/**
 * Give every command that Bash runs inside heredoc lines its own verdict, e.g. the `git push` in `Don't $(git push)`. The lines are read
 * like double-quoted text: quotes and `#` are plain text, and only a backslash keeps an opener from running.
 *
 * @param lines - the lines of a heredoc whose name is unquoted
 * @param depth - the nesting depth of the command that names the heredoc
 * @param scope - the protection named by this checker's own refusals; nested denials keep their own scope
 * @param evaluate - the complete segment policy used for each nonempty interior
 * @returns the first interior or syntax denial, or null when every command in the lines is allowed
 */
export async function checkPolicyHeredocSubstitutions(
  lines: string,
  depth: number,
  scope: string,
  evaluate: PolicySegmentEvaluator,
): Promise<PolicyDenial | null> {
  const scan = startSubstitutionScan(lines, depth, scope, evaluate, true);
  const denial = await scanSubstitutions(scan);
  if (denial !== null) return denial;
  const reason = unresolvedSubstitutionReason(scan);
  return reason === null ? null : { scope, reason };
}

/** Start a scan of command text, or of heredoc lines, which begin and stay inside double-quoted rules. */
function startSubstitutionScan(
  input: string,
  depth: number,
  scope: string,
  evaluate: PolicySegmentEvaluator,
  isHeredoc: boolean,
): SubstitutionScan {
  return {
    bytes: new TextEncoder().encode(input),
    text: Buffer.from(input).toString("latin1"),
    index: 0,
    depth,
    scope,
    evaluate,
    commandCandidates: "",
    processCandidates: "",
    inSingle: false,
    inDouble: isHeredoc,
    doubleEnd: -1,
    readsNesting: true,
    isHeredoc,
    escaped: false,
    ansiQuote: false,
    outputs: [],
  };
}

/** Judge each substitution in turn and collect the text around them; returns the first denial from an interior. */
async function scanSubstitutions(
  scan: SubstitutionScan,
): Promise<PolicyDenial | null> {
  const quoteInput = Buffer.from(scan.bytes).toString("latin1");
  for (; scan.index < scan.bytes.length; scan.index++) {
    const char = String.fromCharCode(scan.bytes[scan.index] ?? 0);
    if (
      consumeSubstitutionQuote(
        scan,
        char,
        isPolicyAnsiQuoteStart(quoteInput, scan.index),
      )
    )
      continue;
    if (!scan.inSingle) {
      const denial = await inspectSubstitutionOpener(scan, char);
      if (denial !== undefined) {
        if (denial !== null) return denial;
        continue;
      }
      appendSubstitutionMarker(scan, char);
    }
  }
  return null;
}

/** Preserve outer quoting while replacing inspected command and process expansions with collision-free inert words. */
function inspectSubstitutionOutputs(
  scan: SubstitutionScan,
  original: string,
  inspect: (
    projection: string,
    outputs: readonly PolicySubstitutionOutput[],
  ) => PolicyDenial | null,
): PolicyDenial | null {
  let prefix = "__goat_substitution_";
  while (original.includes(prefix)) prefix += "_";
  let projection = "";
  let cursor = 0;
  const outputs = scan.outputs.map((range, index) => {
    const marker = `${prefix}${index}__`;
    projection +=
      decoder.decode(scan.bytes.subarray(cursor, range.start)) + marker;
    cursor = range.end;
    return { marker, command: range.command, kind: range.kind };
  });
  projection += decoder.decode(scan.bytes.subarray(cursor));
  return inspect(projection, outputs);
}

/** An opener that never closed cannot be inspected, and a backtick hides its command from review. */
function unresolvedSubstitutionReason(scan: SubstitutionScan): string | null {
  if (
    scan.commandCandidates.includes("$(") ||
    /[<>]\(/u.test(scan.processCandidates)
  )
    return "Complex command substitution. Write the expanded command directly.";
  if (scan.isHeredoc && scan.commandCandidates.includes("\x60"))
    return "Backtick command substitution runs in this heredoc because its name is unquoted. To keep the backticks as text, write \\` or quote the name, e.g. <<'EOF'.";
  if (scan.commandCandidates.includes("\x60"))
    return "Backtick command substitution hides nested execution. If the backticks are literal text in a quoted heredoc, run the heredoc command in its own tool call with no other command on the opening line. You can also use a direct command or run an inline script from a file (e.g. node script.js).";
  return null;
}
