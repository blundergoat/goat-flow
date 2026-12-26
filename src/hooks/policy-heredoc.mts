/**
 * Classifies heredoc consumers and hides only confirmed inert quoted bodies before the policy hooks inspect a command.
 *
 * For example, an agent saving a long report with `goat-flow quality save . <<'JSON'` keeps that JSON body out of the command checks.
 * Any construct it cannot confirm stays visible, so a doubtful body is still checked as commands.
 */
import {
  firstPolicyWordBase,
  policyHeredocEndsAtBracket,
  policyLiteralLineEnds,
  splitIfs,
} from "./policy-words.mjs";
import {
  countPolicySubstitutionOpeners,
  normalizePolicyCommandCandidate,
  stripUnquotedPolicyShellComments,
} from "./policy-syntax.mjs";

/** Recognize existing non-shell stdin consumers before later opener and substitution inspection. */
const inertConsumers = new Set(
  (
    "cat tac tee head tail sort uniq wc nl rev cut tr fold fmt column paste join comm expand unexpand strings iconv " +
    "base64 base32 xxd hexdump od md5sum sha1sum sha256sum sha512sum cksum " +
    "grep egrep fgrep rg ag sed gsed awk gawk mawk nawk jq yq xq mlr " +
    "python python2 python3 php node nodejs deno ruby perl lua " +
    "psql mysql mariadb sqlite3 mongosh mongo redis-cli cqlsh duckdb " +
    "echo printf true false : mail mailx sendmail less more"
  ).split(" "),
);

/**
 * Classify one normalized basename; interpreter-language behavior remains outside shell policy.
 *
 * @param firstWord - normalized consumer basename at the executable position
 * @returns true if the recognized command reads heredoc data without evaluating it
 */
export function isInertHeredocConsumer(firstWord: string): boolean {
  return inertConsumers.has(firstWord);
}

/**
 * Trust stdin only for the three existing Goat Flow data commands, after caller normalization.
 *
 * @param command - normalized shell segment that contains the Goat Flow invocation
 * @returns true for a recognized data command whose stdin is inert
 */
export function goatFlowCliConsumesHeredocData(command: string): boolean {
  const separator = command.search(/[ \t\r\n\v\f]/u);
  const word = separator < 0 ? command : command.slice(0, separator);
  if (word.slice(word.lastIndexOf("/") + 1) !== "goat-flow") return false;
  const args = command.slice(word.length).replace(/^[ \t\r\n\v\f]+/u, "");
  return /^(quality[ \t\r\n\v\f]+save|review[ \t\r\n\v\f]+validate|redact)([ \t\r\n\v\f]|$)/u.test(
    args,
  );
}

/** One escaped character or one quoted span, matched left to right so an apostrophe inside double quotes opens nothing. */
const quotedSpan = /\\[^\n]|'[^'\n]*'|"(?:[^"\\\n]|\\[^\n])*"/gu;
const quotedWord = "__goat_quoted_word__";
const processSubstitution = /[<>]\(([^()]*)\)/u;
const leadingSpace = /^[ \t\n\v\f\r]+/u;
const literalSetupCommand =
  /^(?:mkdir|cp|mv|ls|diff|touch|date|rmdir|ln)(?=[ \t\r\n\v\f]|$)/u;

/** Accept inert stdin consumers and literal setup commands; unresolved wrappers remain inspectable. */
function openerStageIsInert(
  segment: string,
  literalSetupAllowed: boolean,
): boolean {
  if (segment === "") return true;
  const normalized = normalizePolicyCommandCandidate(segment);
  if (normalized === null) return false;
  // The named setup utilities do not interpret the note as shell input.
  if (
    !/[$\x60]/u.test(segment) &&
    (normalized === "" ||
      firstPolicyWordBase(normalized) === "cd" ||
      (literalSetupAllowed &&
        literalSetupCommand.test(segment) &&
        literalSetupCommand.test(normalized)))
  )
    return true;
  return (
    isInertHeredocConsumer(firstPolicyWordBase(normalized)) ||
    goatFlowCliConsumesHeredocData(normalized)
  );
}

/**
 * Decide whether every stage on a heredoc opener leaves its quoted body as data,
 * e.g. `cat > out.json <<'EOF'` qualifies while `cat <<'EOF' | bash` and `cat <<'EOF' > >(sh)` do not.
 * A quoted span becomes a placeholder word first, because Bash still runs `'bash' '-s' cat`. Each process-substitution interior must
 * qualify on its own.
 *
 * @param opener - the logical opener line as the agent typed it
 * @returns true only when every stage is inert; unresolved normalization, unknown commands and exceeded bounds return false
 */
export function heredocCommandListIsInert(opener: string): boolean {
  return commandListIsInert(opener, true);
}

/** Shell expansion or a PATH assignment makes a setup name untrustworthy. */
function openerAllowsLiteralSetup(opener: string): boolean {
  return !/[$\x60]/u.test(opener) && !/(?:^|[;&| \t])PATH[ \t]*=/u.test(opener);
}

/** Keep inert readers eligible when prior lines make setup names untrustworthy. */
function commandListIsInert(
  opener: string,
  allowLiteralSetup: boolean,
): boolean {
  const literalSetupAllowed =
    allowLiteralSetup && openerAllowsLiteralSetup(opener);
  let scan = opener
    .replace(quotedSpan, (span) => (span.startsWith("\\") ? span : quotedWord))
    .replace(/\n+$/u, "");
  // Bound the recursive interior checks so a long submitted opener cannot stall the hook.
  if (countPolicySubstitutionOpeners(scan) > 32) return false;
  for (let iterations = 1; ; iterations++) {
    const match = processSubstitution.exec(scan);
    if (match === null) break;
    if (
      iterations > 32 ||
      !commandListIsInert(match[1] ?? "", allowLiteralSetup)
    )
      return false;
    // A reviewed interior becomes a placeholder so the outer opener splits without rescanning it.
    scan = scan.replace(match[0], " __goat_ps__ ");
  }
  const segments = splitIfs(scan.replaceAll("\n", ";"), ";&|");
  if (segments.length === 0 || segments.length > 64) return false;
  return segments.every((segment) =>
    openerStageIsInert(segment.replace(leadingSpace, ""), literalSetupAllowed),
  );
}

/** Contexts that change how Bash reads a heredoc operator; `<(` closes into the same word, unlike a plain subshell. */
type HeredocFrame =
  "'" | "$'" | '"' | "\x60" | "$(" | "<(" | "(" | "((" | "a(" | "${" | "$[";

/** A delimiter and opener already accepted as heredoc syntax, used to mask its body. */
interface ConfirmedHeredoc {
  delimiter: string;
  stripTabs: boolean;
  operatorLine: number;
  depth: number;
}

/** Tracks shell quoting and pending heredocs while deciding which text can execute. */
interface HeredocScan {
  input: string;
  index: number;
  line: number;
  frames: HeredocFrame[];
  wordStart: boolean;
  pending: ConfirmedHeredoc | null;
  pipelineInspection?: boolean;
}

type HeredocStep = "next" | "newline" | "ambiguous";

const commandFrameOpeners: ReadonlyArray<readonly [string, HeredocFrame]> = [
  ["$((", "(("],
  ["$(", "$("],
  ["${", "${"],
  ["$[", "$["],
  ["$'", "$'"],
  ['$"', '"'],
  ["<(", "<("],
  [">(", "<("],
  ["((", "(("],
  ["(", "("],
  ["'", "'"],
  ['"', '"'],
  ["\x60", "\x60"],
];
const doubleQuoteFrameOpeners = commandFrameOpeners.filter(([text]) =>
  ["$((", "$(", "${", "$[", "\x60"].includes(text),
);
const expansionFrameOpeners = commandFrameOpeners.filter(([text]) =>
  ["$((", "$(", "${", "$[", "\x60", "'", '"'].includes(text),
);

/** Move past consumed text, counting physical lines so confirmed bodies line up with the masker's line numbers. */
function advanceHeredocScan(scan: HeredocScan, width: number): void {
  const end = Math.min(scan.index + width, scan.input.length);
  for (let index = scan.index; index < end; index++)
    if (scan.input.charAt(index) === "\n") scan.line++;
  scan.index = end;
}

/** Enter the first matching context; a subshell or substitution starts a fresh command word. */
function openHeredocFrame(
  scan: HeredocScan,
  openers: ReadonlyArray<readonly [string, HeredocFrame]>,
): boolean {
  const opener = openers.find(([text]) =>
    scan.input.startsWith(text, scan.index),
  );
  if (opener === undefined) return false;
  scan.frames.push(opener[1]);
  scan.wordStart = ["$(", "<(", "("].includes(opener[1]);
  advanceHeredocScan(scan, opener[0].length);
  return true;
}

/** Leave a context; the next character joins the surrounding word unless a plain subshell closed. */
function closeHeredocFrame(scan: HeredocScan, width: number): HeredocStep {
  scan.wordStart = scan.frames.pop() === "(";
  advanceHeredocScan(scan, width);
  return "next";
}

/** Bash keeps single-quoted delimiter text literally; double-quoted text qualifies only without escapes or expansions. */
function isLiteralHeredocDelimiter(text: string, quote: string): boolean {
  if (text === "" || text.includes("\n")) return false;
  return quote === "'" || !/[\\$\x60]/u.test(text);
}

/** Read the `'EOF'` or `"EOF"` delimiter word exactly; partial quoting, escapes, expansions and empty words return null. */
function readQuotedHeredocDelimiter(
  input: string,
  start: number,
): { text: string; end: number } | null {
  let index = start;
  while (input.charAt(index) === " " || input.charAt(index) === "\t") index++;
  const quote = input.charAt(index);
  const close =
    quote === "'" || quote === '"' ? input.indexOf(quote, index + 1) : -1;
  if (close < 0) return null;
  const text = input.slice(index + 1, close);
  // A word that continues after its closing quote, such as 'EO'"F", ends where this reader does not look.
  if (
    !isLiteralHeredocDelimiter(text, quote) ||
    !/^[ \t\n;&|()<>]?$/u.test(input.charAt(close + 1))
  )
    return null;
  return { text, end: close + 1 };
}

/** Pipeline inspection also recognizes plain literal delimiters; unresolved quoting stays a refusal rather than hiding later commands. */
function readPipelineHeredocDelimiter(
  input: string,
  start: number,
): { text: string; end: number } | null {
  const quoted = readQuotedHeredocDelimiter(input, start);
  if (quoted !== null) return quoted;
  let index = start;
  while (input.charAt(index) === " " || input.charAt(index) === "\t") index++;
  const match = /^[^ \t\n;&|()<>'"\\$\x60]+/u.exec(input.slice(index));
  if (match === null) return null;
  const end = index + match[0].length;
  if (!/^[ \t\n;&|()<>]?$/u.test(input.charAt(end))) return null;
  return { text: match[0], end };
}

/** Record one quoted heredoc operator, skip a here-string, and refuse any delimiter whose body boundary is uncertain. */
function scanHeredocOperator(scan: HeredocScan): HeredocStep {
  const { input, index } = scan;
  // A here-string feeds one word on stdin and never starts a heredoc body.
  if (input.charAt(index + 2) === "<") {
    scan.wordStart = true;
    advanceHeredocScan(scan, 3);
    return "next";
  }
  const stripTabs = input.charAt(index + 2) === "-";
  const readDelimiter = scan.pipelineInspection
    ? readPipelineHeredocDelimiter
    : readQuotedHeredocDelimiter;
  const delimiter = readDelimiter(input, index + (stripTabs ? 3 : 2));
  // A second body on one command line is outside this masker's one-body model.
  if (delimiter === null || scan.pending !== null) return "ambiguous";
  scan.pending = {
    delimiter: delimiter.text,
    stripTabs,
    operatorLine: scan.line,
    depth: scan.frames.length,
  };
  scan.wordStart = false;
  advanceHeredocScan(scan, delimiter.end - index);
  return "next";
}

/** Skip a comment to the end of its physical line; heredoc-like text inside one stops confirmation altogether. */
function skipHeredocComment(scan: HeredocScan): HeredocStep {
  const end = scan.input.indexOf("\n", scan.index);
  const stop = end < 0 ? scan.input.length : end;
  if (
    !scan.pipelineInspection &&
    scan.input.slice(scan.index, stop).includes("<<")
  )
    return "ambiguous";
  advanceHeredocScan(scan, stop - scan.index);
  return "next";
}

/** End one command line; a pending body whose opening context already closed has no reliable start. */
function endHeredocCommandLine(scan: HeredocScan): HeredocStep {
  if (scan.pending !== null && scan.frames.length < scan.pending.depth)
    return "ambiguous";
  scan.wordStart = true;
  advanceHeredocScan(scan, 1);
  return "newline";
}

/** Escapes keep the next character literal; backslash-newline joins the next physical line into the same command. */
function skipHeredocEscape(scan: HeredocScan): HeredocStep {
  if (scan.input.charAt(scan.index + 1) !== "\n") scan.wordStart = false;
  advanceHeredocScan(scan, 2);
  return "next";
}

/** Arithmetic commands and case patterns inside parentheses close unlike the contexts tracked here, so they stop confirmation. */
function startsUntrackedSyntax(
  scan: HeredocScan,
  frame: HeredocFrame | undefined,
): boolean {
  if (scan.input.startsWith("((", scan.index)) return !scan.pipelineInspection;
  return (
    frame !== undefined &&
    scan.wordStart &&
    scan.input.startsWith("case", scan.index) &&
    /^[ \t\n]?$/u.test(scan.input.charAt(scan.index + 4))
  );
}

/** Scan one character where Bash reads commands: top level, subshells and command or process substitutions. */
function scanHeredocCommandCharacter(
  scan: HeredocScan,
  frame: HeredocFrame | undefined,
): HeredocStep {
  const char = scan.input.charAt(scan.index);
  if (char === "\\") return skipHeredocEscape(scan);
  if (char === "\n") return endHeredocCommandLine(scan);
  if (char === "#" && scan.wordStart) return skipHeredocComment(scan);
  if (scan.input.startsWith("<<", scan.index)) return scanHeredocOperator(scan);
  if (startsUntrackedSyntax(scan, frame)) return "ambiguous";
  if (openHeredocFrame(scan, commandFrameOpeners)) return "next";
  if (char === ")" && frame !== undefined) return closeHeredocFrame(scan, 1);
  scan.wordStart = /^[ \t;&|()<>]$/u.test(char);
  advanceHeredocScan(scan, 1);
  return "next";
}

/** Scan quoted or backquoted text, where only the closing character and escapes matter. */
function scanHeredocQuotedCharacter(
  scan: HeredocScan,
  frame: "'" | "$'" | '"' | "\x60",
): HeredocStep {
  const char = scan.input.charAt(scan.index);
  const close = frame === "$'" ? "'" : frame;
  if (char === "\\" && frame !== "'") {
    advanceHeredocScan(scan, 2);
    return "next";
  }
  if (char === close) return closeHeredocFrame(scan, 1);
  if (frame === '"' && openHeredocFrame(scan, doubleQuoteFrameOpeners))
    return "next";
  advanceHeredocScan(scan, 1);
  return "next";
}

/** Track parentheses inside arithmetic, which closes only on `))`; a lone parenthesis means the scan no longer matches Bash. */
function scanHeredocArithmeticParen(
  scan: HeredocScan,
  frame: "((" | "a(",
  char: string,
): HeredocStep | null {
  if (char === "(") {
    scan.frames.push("a(");
    advanceHeredocScan(scan, 1);
    return "next";
  }
  if (char !== ")") return null;
  if (frame === "a(") return closeHeredocFrame(scan, 1);
  return scan.input.charAt(scan.index + 1) === ")"
    ? closeHeredocFrame(scan, 2)
    : "ambiguous";
}

const expansionClosers: Readonly<Record<string, string>> = {
  "${": "}",
  "$[": "]",
};

/** Scan arithmetic, parameter and legacy arithmetic expansions, which close on their own delimiters. */
function scanHeredocExpansionCharacter(
  scan: HeredocScan,
  frame: "((" | "a(" | "${" | "$[",
): HeredocStep {
  const char = scan.input.charAt(scan.index);
  if (char === "\\") {
    advanceHeredocScan(scan, 2);
    return "next";
  }
  if (char === expansionClosers[frame]) return closeHeredocFrame(scan, 1);
  if (openHeredocFrame(scan, expansionFrameOpeners)) return "next";
  const arithmetic =
    frame === "((" || frame === "a("
      ? scanHeredocArithmeticParen(scan, frame, char)
      : null;
  if (arithmetic !== null) return arithmetic;
  advanceHeredocScan(scan, 1);
  return "next";
}

/** Command contexts share operator rules; quoted and arithmetic contexts read the same bytes as data. */
function isHeredocCommandFrame(
  frame: HeredocFrame | undefined,
): frame is undefined | "$(" | "<(" | "(" {
  return (
    frame === undefined || frame === "$(" || frame === "<(" || frame === "("
  );
}

/** Dispatch one character by its innermost context; heredoc-like text outside a command context stops confirmation. */
function scanHeredocCharacter(scan: HeredocScan): HeredocStep {
  const frame = scan.frames.at(-1);
  if (isHeredocCommandFrame(frame))
    return scanHeredocCommandCharacter(scan, frame);
  if (!scan.pipelineInspection && scan.input.startsWith("<<", scan.index))
    return "ambiguous";
  if (frame === "'" || frame === "$'" || frame === '"' || frame === "\x60")
    return scanHeredocQuotedCharacter(scan, frame);
  return scanHeredocExpansionCharacter(scan, frame);
}

/**
 * Skip one quoted body to its delimiter line, as Bash reads it, tab-stripped for `<<-`. False when it ends on the line of the closing
 * bracket, as in `$(cat <<'EOF' ... EOF)`: commands can follow there, so that body must stay visible.
 */
function skipHeredocBody(
  scan: HeredocScan,
  heredoc: ConfirmedHeredoc,
): boolean {
  const inSubstitution = scan.frames.some(
    (frame) => frame === "$(" || frame === "<(",
  );
  while (scan.index < scan.input.length) {
    const end = scan.input.indexOf("\n", scan.index);
    const line = scan.input.slice(scan.index, end < 0 ? undefined : end);
    const candidate = heredoc.stripTabs ? line.replace(/^\t+/u, "") : line;
    if (
      inSubstitution &&
      policyHeredocEndsAtBracket(candidate, heredoc.delimiter)
    ) {
      const tabs = line.length - candidate.length;
      advanceHeredocScan(scan, tabs + heredoc.delimiter.length);
      return false;
    }
    advanceHeredocScan(
      scan,
      (end < 0 ? scan.input.length : end + 1) - scan.index,
    );
    // The delimiter line ends the quoted body, so scanning resumes with the command text after it.
    if (candidate === heredoc.delimiter) break;
  }
  return true;
}

/**
 * Find quoted heredoc bodies Bash would really read, keyed by their first body line.
 * Scanning stops at the first ambiguous construct, so every later opener stays unconfirmed and its body visible.
 */
function findConfirmedQuotedHeredocs(
  input: string,
): Map<number, ConfirmedHeredoc> {
  const scan: HeredocScan = {
    input,
    index: 0,
    line: 0,
    frames: [],
    wordStart: true,
    pending: null,
  };
  const confirmed = new Map<number, ConfirmedHeredoc>();
  while (scan.index < input.length) {
    const step = scanHeredocCharacter(scan);
    if (step === "ambiguous") break;
    if (step === "newline" && scan.pending !== null) {
      const { line, pending } = scan;
      if (skipHeredocBody(scan, pending)) confirmed.set(line, pending);
      scan.pending = null;
      scan.wordStart = true;
    }
  }
  return confirmed;
}

/** State for joining executable pipeline continuations without touching quoted data. */
interface PipelineLineScan {
  syntax: HeredocScan;
  pendingPipe: boolean;
  joins: number;
  edits: { start: number; end: number; text: string }[];
}

/** Only an executable pipe can continue a pipeline; comments and quoted or escaped pipe text remain data. */
function rememberPipelineToken(state: PipelineLineScan, char: string): void {
  const scan = state.syntax;
  if (char === "#" && scan.wordStart) {
    const newline = scan.input.indexOf("\n", scan.index);
    state.edits.push({
      start: scan.index,
      end: newline < 0 ? scan.input.length : newline,
      text: "",
    });
    return;
  }
  if (/^[ \t\n]$/u.test(char)) return;
  if (char === "&" && scan.input.charAt(scan.index - 1) === "|") return;
  state.pendingPipe =
    char === "|" &&
    scan.input.charAt(scan.index - 1) !== "|" &&
    scan.input.charAt(scan.index + 1) !== "|";
}

/** Mark continuation newlines before advancing the shared syntax scan; a heredoc cannot supply the missing consumer. */
function scanPipelineLineCharacter(state: PipelineLineScan): HeredocStep {
  const scan = state.syntax;
  const index = scan.index;
  if (isHeredocCommandFrame(scan.frames.at(-1)))
    rememberPipelineToken(state, scan.input.charAt(index));
  const step = scanHeredocCharacter(scan);
  if (step !== "newline" || !state.pendingPipe) return step;
  if (scan.pending !== null) return "ambiguous";
  state.edits.push({ start: index, end: index + 1, text: " " });
  state.joins++;
  return step;
}

/**
 * Join executable pipeline continuations while preserving heredoc bodies and quoted text.
 * Comments on joined lines are removed; unresolved body or syntax boundaries return null for a policy refusal.
 *
 * @param input - shell command text before continuation processing
 * @returns joined executable lines with bodies preserved, or null when parsing cannot establish them
 */
export function joinPolicyPipelineLines(input: string): string | null {
  if (!/\|&?[ \t]*(?:#[^\n]*)?\n/u.test(input)) return input;
  const syntax: HeredocScan = {
    input,
    index: 0,
    line: 0,
    frames: [],
    wordStart: true,
    pending: null,
    pipelineInspection: true,
  };
  const state: PipelineLineScan = {
    syntax,
    pendingPipe: false,
    joins: 0,
    edits: [],
  };
  while (syntax.index < input.length) {
    const step = scanPipelineLineCharacter(state);
    if (step === "ambiguous") return null;
    if (step === "newline" && syntax.pending !== null) {
      skipHeredocBody(syntax, syntax.pending);
      syntax.pending = null;
      syntax.wordStart = true;
      state.pendingPipe = false;
    }
  }
  if (syntax.frames.length > 0) return null;
  if (state.joins === 0) return input;
  const chunks: string[] = [];
  let cursor = 0;
  for (const edit of state.edits) {
    chunks.push(input.slice(cursor, edit.start), edit.text);
    cursor = edit.end;
  }
  chunks.push(input.slice(cursor));
  return chunks.join("");
}

const singleQuotedOpener = /(<<-?)[ \t\n\v\f\r]*'([^']+)'/u;
const doubleQuotedOpener = /(<<-?)[ \t\n\v\f\r]*"([^"]+)"/u;
const oddTrailingBackslashes = /(?:^|[^\\])(?:\\\\)*\\$/u;

/** A bracket pair in the outline: a subshell, command substitution or process substitution. `end` stays -1 until it closes. */
interface OutlineGroup {
  opener: string;
  start: number;
  end: number;
}

/**
 * The commands of a request without the text Bash treats as data: quoted spans become one placeholder word, while comments and
 * heredoc bodies are left out. `notes` maps the first body line of each heredoc to the place of its operator in `text`.
 */
interface CommandOutline {
  text: string;
  groups: OutlineGroup[];
  notes: Map<number, number>;
  /** Lines whose final backslash is literal, because it ends a comment or sits in single quotes. */
  literalLineEnds: Set<number>;
  /** Lines that start inside quoted text or an expansion, so the line alone does not show which command runs. */
  dataLineStarts: Set<number>;
  /** The line where the scan met syntax it cannot follow; nothing from there on is known. */
  stoppedAt: number;
  /** Literal line ends for use from that line on, read by a second scan; null when that one fails too. */
  laterLiteralLineEnds: Set<number> | null;
}

/** Stands for the note's output where another command uses it as a word, e.g. in `bash -c "$(cat <<'EOF' ...)"`. */
const noteWord = "__goat_note__";
/** A receiver that no rule accepts, used when a side bracket could run a shell. */
const unknownReceiver = " | __goat_unknown__ ";

/** Scanner facts from just before one step, needed to tell what that step read. */
interface OutlineStep {
  line: number;
  depth: number;
  frame: HeredocFrame | undefined;
  comment: boolean;
  pending: ConfirmedHeredoc | null;
  note: { position: number };
}

/** Remember the line facts that one scan step reveals. */
function recordOutlineLines(
  outline: CommandOutline,
  scan: HeredocScan,
  before: OutlineStep,
  consumed: string,
): void {
  const singleQuoted = before.frame === "'" || before.frame === "$'";
  const endsLine = consumed.endsWith("\n");
  if (before.comment || (singleQuoted && endsLine))
    outline.literalLineEnds.add(before.line);
  if (endsLine && !isHeredocCommandFrame(scan.frames.at(-1)))
    outline.dataLineStarts.add(scan.line);
}

/** Marks the judged note's place in one outline level; the outline itself never holds this character. */
const noteMark = "\u0001";

/** Add one consumed piece of a command to the outline; an escaped character can never act as syntax. */
function outlineCommandText(consumed: string): string {
  if (consumed === noteMark) return "_";
  if (!consumed.startsWith("\\")) return consumed;
  return consumed.endsWith("\n") ? "" : "_";
}

/** Record a bracket that the last step opened or closed, or the quoted span it started. */
function outlineFrameChange(
  outline: CommandOutline,
  open: (OutlineGroup | null)[],
  scan: HeredocScan,
  before: OutlineStep,
  consumed: string,
): void {
  if (scan.frames.length < before.depth) {
    const group = open.pop() ?? null;
    if (group === null) return;
    group.end = outline.text.length;
    outline.text += ")";
    return;
  }
  if (!isHeredocCommandFrame(scan.frames.at(-1))) {
    open.push(null);
    if (isHeredocCommandFrame(before.frame)) outline.text += quotedWord;
    return;
  }
  const group = { opener: consumed, start: outline.text.length, end: -1 };
  open.push(group);
  outline.groups.push(group);
  outline.text += consumed;
}

/** Add the text one scan step read; brackets, notes and comments each leave something else in the outline. */
function outlineStepText(
  outline: CommandOutline,
  open: (OutlineGroup | null)[],
  scan: HeredocScan,
  before: OutlineStep,
  consumed: string,
): void {
  if (scan.frames.length !== before.depth)
    outlineFrameChange(outline, open, scan, before, consumed);
  else if (scan.pending !== before.pending) {
    before.note.position = outline.text.length;
    outline.text += " ";
  } else if (isHeredocCommandFrame(before.frame) && !before.comment)
    outline.text += outlineCommandText(consumed);
}

/** Outline a complete request with the same Bash-style scan that confirms heredoc bodies. */
function outlineCommands(input: string): CommandOutline {
  const scan: HeredocScan = {
    input,
    index: 0,
    line: 0,
    frames: [],
    wordStart: true,
    pending: null,
    pipelineInspection: true,
  };
  const outline: CommandOutline = {
    text: "",
    groups: [],
    notes: new Map(),
    literalLineEnds: new Set(),
    dataLineStarts: new Set(),
    stoppedAt: Number.POSITIVE_INFINITY,
    laterLiteralLineEnds: null,
  };
  const open: (OutlineGroup | null)[] = [];
  const note = { position: 0 };
  while (scan.index < input.length) {
    const start = scan.index;
    const frame = scan.frames.at(-1);
    const comment =
      isHeredocCommandFrame(frame) &&
      scan.wordStart &&
      input.charAt(start) === "#";
    const { line, pending } = scan;
    const before = {
      line,
      pending,
      frame,
      comment,
      note,
      depth: scan.frames.length,
    };
    const step = scanHeredocCharacter(scan);
    if (step === "ambiguous") {
      outline.stoppedAt = line;
      outline.laterLiteralLineEnds = policyLiteralLineEnds(input);
      outline.text += unknownReceiver;
      break;
    }
    const consumed = input.slice(start, scan.index);
    recordOutlineLines(outline, scan, before, consumed);
    outlineStepText(outline, open, scan, before, consumed);
    if (step !== "newline" || scan.pending === null) continue;
    outline.notes.set(scan.line, note.position);
    skipHeredocBody(scan, scan.pending);
    scan.pending = null;
    scan.wordStart = true;
  }
  return outline;
}

/** Matches a line that ends inside single quotes, e.g. `bash -c 'ls # note \`. */
const endsInSingleQuotes =
  /^(?:\\.|'[^']*'|"(?:[^"\\]|\\.)*"|[^'"\\])*'[^']*$/u;

/**
 * Tell whether Bash joins a line that ends in a backslash to the next one; it does not in a comment or in single quotes.
 * Without known literal line ends the line is judged alone, although its quotes may have opened on an earlier line.
 */
function joinsNextLine(
  literalLineEnds: Set<number> | null,
  line: number,
  logical: string,
): boolean {
  if (!oddTrailingBackslashes.test(logical)) return false;
  if (literalLineEnds !== null) return !literalLineEnds.has(line);
  return (
    !endsInSingleQuotes.test(logical) &&
    stripUnquotedPolicyShellComments(logical) === logical
  );
}

/** Tell whether Bash joins this line of the request to the next one, from the scan that could read this far. */
function lineContinues(
  outline: CommandOutline,
  line: number,
  logical: string,
): boolean {
  const literalLineEnds =
    line < outline.stoppedAt
      ? outline.literalLineEnds
      : outline.laterLiteralLineEnds;
  return joinsNextLine(literalLineEnds, line, logical);
}

/**
 * Join continued lines in text that an inner shell runs, e.g. `git clean \` and `-fd` in `bash -c '...'`.
 * The outer shell keeps them apart inside single quotes, but the inner shell joins them before it runs anything.
 *
 * @param input - POSIX shell text taken from inside another command
 * @returns the text as the inner shell reads it; lines that end in a comment or in its own single quotes stay apart
 */
export function joinPolicyContinuedLines(input: string): string {
  if (!input.includes("\\\n")) return input;
  const literalLineEnds = policyLiteralLineEnds(input);
  const lines = input.split("\n");
  const last = lines.pop() ?? "";
  return (
    lines
      .map((line, index) =>
        joinsNextLine(literalLineEnds, index, line)
          ? line.slice(0, -1)
          : line + "\n",
      )
      .join("") + last
  );
}

/** One pipeline: everything up to `;`, a line end, `&&`, `||` or `&`. A line end after `|` does not finish it. */
const firstPipeline = /^(?:[<>]&|&>|\|(?!\|)&?[ \t\n]*|[^;&|\n])*/u;
/** Reserved words that may stand before a command, e.g. `if` in `if node check.mjs "$(cat ...)"; then`. */
const reservedPrefix =
  /^[ \t]*(?:(?:if|then|elif|else|while|until|do|time|!|\{)(?=[ \t])[ \t]*)*/u;

/** Tell whether every command in the first pipeline of `text` only reads data. */
function pipelineReadsData(text: string): boolean {
  const pipeline = (firstPipeline.exec(text)?.[0] ?? "")
    .replace(/[0-9]*[<>]&[0-9-]*/gu, " ")
    .replace(/&>/gu, ">")
    .replace(/\|&/gu, "|")
    .replace(reservedPrefix, "");
  return heredocCommandListIsInert(pipeline);
}

const blockOpeners = new Set("{ if for while until case select".split(" "));
const blockClosers = new Set("} fi done esac".split(" "));
/** Reserved words that a command may follow directly. */
const beforeCommand = new Set(
  "{ if while until then else elif do time !".split(" "),
);
const outlineToken = /([;&|\n()]+)|[^ \t;&|\n()]+/gu;
const bracketWord = "__goat_brackets__";

/** A brace group, loop, `if`, `case` or function body. `end` is the offset after its closing word, or -1 when it never closes. */
interface OutlineBlock {
  start: number;
  end: number;
  isFunction: boolean;
}

/** Open or close a block at one command word; a closing word that matches nothing makes everything before it uncertain. */
function trackOutlineBlock(
  blocks: OutlineBlock[],
  word: string,
  offset: number,
  isFunction: boolean,
): void {
  if (blockOpeners.has(word))
    blocks.push({ start: offset, end: -1, isFunction });
  if (!blockClosers.has(word)) return;
  const end = offset + word.length;
  const block = blocks.filter((candidate) => candidate.end < 0).at(-1);
  if (block === undefined) blocks.push({ start: -1, end, isFunction: true });
  else block.end = end;
}

/** List every block in one outline level, reading reserved words only where Bash does. */
function findOutlineBlocks(text: string): OutlineBlock[] {
  const blocks: OutlineBlock[] = [];
  let atCommand = true;
  let isFunction = false;
  for (const token of text.matchAll(outlineToken)) {
    const word = token[0];
    if (token[1] !== undefined) {
      atCommand = true;
      continue;
    }
    if (atCommand) trackOutlineBlock(blocks, word, token.index, isFunction);
    const afterBrackets = word.endsWith(bracketWord);
    // `name()` and `name ()` start a function, while brackets on their own are a subshell.
    isFunction = afterBrackets && !(atCommand && word === bracketWord);
    atCommand = afterBrackets || (atCommand && beforeCommand.has(word));
  }
  return blocks;
}

/**
 * Check what follows each block around the note, because `} | bash` runs everything the block prints.
 * A function's output goes wherever it is called, which this check does not follow, so a note inside one stays visible.
 */
function blockReceiversReadData(text: string, note: number): boolean {
  return findOutlineBlocks(text)
    .filter(
      (block) => block.start < note && (block.end < 0 || block.end > note),
    )
    .every(
      (block) =>
        block.end > 0 &&
        !block.isFunction &&
        pipelineReadsData("cat " + text.slice(block.end)),
    );
}

/** Replace a bracket group beside the note with one word; a process substitution that may run commands becomes an unknown receiver. */
function sideGroupWord(text: string, group: OutlineGroup): string {
  // The space keeps the brace apart in `show(){ ...; }`.
  if (group.opener === "(") return bracketWord + " ";
  if (group.opener === "$(") return quotedWord;
  const interior = text.slice(group.start + group.opener.length, group.end);
  return heredocCommandListIsInert(interior) ? quotedWord : unknownReceiver;
}

/** Write out one bracket level with each inner group reduced to a word, and the note, or the group that holds it, marked. */
function outlineLevel(
  text: string,
  groups: readonly OutlineGroup[],
  bounds: { start: number; end: number },
): string {
  const note = text.indexOf(noteMark);
  let level = "";
  let cursor = bounds.start;
  for (const group of groups) {
    if (group.start < cursor || group.start >= bounds.end) continue;
    level += text.slice(cursor, group.start);
    if (group.end < 0) return level + unknownReceiver;
    if (note < group.start || note > group.end)
      level += sideGroupWord(text, group);
    // A subshell passes the output on, so what follows it is judged like a plain `cat` of the note.
    else
      level += group.opener === "(" ? "cat " + noteMark : noteMark + noteWord;
    cursor = group.end + 1;
  }
  return level + text.slice(cursor, bounds.end);
}

/**
 * Judge the command that reads the note, or that uses its output as a word, with the rest of its pipeline and the blocks around it.
 * `readerIsChecked` means the opener line already proved the reading command inert, so only what follows it is judged.
 */
function levelReadsData(level: string, readerIsChecked: boolean): boolean {
  const note = level.indexOf(noteMark);
  const isWord = level.startsWith(noteWord, note + 1);
  const commandStart = level.slice(0, note).search(/[^;&|\n()]*$/u);
  const command = readerIsChecked
    ? "cat " + level.slice(note + 1)
    : level.slice(commandStart).replace(noteMark, isWord ? "" : " ");
  return pipelineReadsData(command) && blockReceiversReadData(level, note);
}

/**
 * Tell whether everything that receives a note only reads it: the command inside the brackets, the rest of its pipeline, each block
 * around it and each bracket around that, e.g. `( cat <<'EOF' ... ) | grep x` qualifies while `bash -c "$(cat <<'EOF' ...)"` does not.
 * Receivers must be on the list of inert consumers. An unclosed bracket or unread syntax counts as an unsafe receiver.
 * `lineShowsReader` is false when the opener line starts inside quoted text, so the line alone cannot prove which command reads the note.
 */
function noteOutputIsInert(
  outline: CommandOutline,
  bodyLine: number,
  lineShowsReader: boolean,
): boolean {
  const note = outline.notes.get(bodyLine);
  if (note === undefined) return false;
  const around = outline.groups.filter(
    (group) => group.start < note && (group.end < 0 || group.end > note),
  );
  if (around.length > 32 || around.some((group) => group.end < 0)) return false;
  const text =
    outline.text.slice(0, note) + noteMark + outline.text.slice(note + 1);
  const levels = around.map((group) => ({
    start: group.start + group.opener.length,
    end: group.end,
  }));
  return [{ start: 0, end: text.length }, ...levels].every((bounds) =>
    levelReadsData(
      outlineLevel(text, outline.groups, bounds),
      lineShowsReader && around.length === 0,
    ),
  );
}

/** A confirmed literal data span and the delimiters that bound it. */
interface HeredocBody {
  delimiter: string;
  stripTabs: boolean;
  mask: boolean;
  requiresFinalBody: boolean;
}

/** A quoted terminator must match the line Bash reads, including optional tab stripping. */
function isHeredocDelimiterLine(line: string, body: HeredocBody): boolean {
  return (
    line === body.delimiter ||
    (body.stripTabs && line.replace(/^\t+/u, "") === body.delimiter)
  );
}

/** A new setup-name body is masked only if no nonblank text follows its delimiter. */
function bodyHasNoFollowingText(
  lines: readonly string[],
  start: number,
  body: HeredocBody,
): boolean {
  for (let index = start; index < lines.length; index++) {
    if (isHeredocDelimiterLine(lines[index] ?? "", body))
      return lines.slice(index + 1).every((line) => line.trim() === "");
  }
  return false;
}

/** Apply the final-body restriction only to newly trusted setup names. */
function shouldMaskQuotedBody(
  body: HeredocBody,
  lines: readonly string[],
  index: number,
  outline: CommandOutline,
  start: number,
): boolean {
  return (
    body.mask &&
    (!body.requiresFinalBody || bodyHasNoFollowingText(lines, index, body)) &&
    noteOutputIsInert(outline, index, !outline.dataLineStarts.has(start))
  );
}

/** Copy one body until its delimiter line, collapsing a masked body to a single placeholder line. */
function appendHeredocBody(
  lines: readonly string[],
  start: number,
  body: HeredocBody,
  output: string[],
): number {
  let masked = false;
  for (let index = start; index < lines.length; index++) {
    const line = lines[index] ?? "";
    if (isHeredocDelimiterLine(line, body)) {
      output.push(`${line}\n`);
      return index + 1;
    }
    if (!body.mask) output.push(`${line}\n`);
    else if (!masked) output.push("__goat_quoted_heredoc_body__\n");
    masked ||= body.mask;
  }
  return lines.length;
}

/**
 * Replace each confirmed inert quoted heredoc body with one placeholder line so long report data is not counted as chained commands,
 * e.g. `cat > report.json <<'JSON'` plus its body becomes the opener, `__goat_quoted_heredoc_body__` and the closing `JSON` line.
 * A body stays visible unless the opener's consumers are inert, everything that receives their output only reads it, and an independent Bash-style scan
 * confirms the same opener, delimiter and body start;
 * a newly allowed setup name also requires the body to end the call.
 * here-strings, quoted or commented opener text, unquoted or partly quoted delimiters and nested arithmetic or case syntax therefore keep later lines inspectable.
 *
 * @param input - the complete multi-line command as the agent typed it
 * @returns the command with backslash-continued opener lines joined and confirmed inert bodies masked; other lines are unchanged
 */
export function maskSafeQuotedHeredocBodies(input: string): string {
  const lines = input.split("\n");
  const confirmed = findConfirmedQuotedHeredocs(input);
  const outline = outlineCommands(input);
  const output: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const start = index;
    let logical = lines[index++] ?? "";
    // Join only the lines Bash joins: a shell consumer on the next line must not hide behind the backslash, nor a command behind a comment.
    while (index < lines.length && lineContinues(outline, index - 1, logical))
      logical = logical.slice(0, -1) + (lines[index++] ?? "");
    output.push(`${logical}\n`);
    const body = heredocOpenerBody(logical, confirmed.get(index), start);
    if (body !== null) {
      body.mask = shouldMaskQuotedBody(body, lines, index, outline, start);
      index = appendHeredocBody(lines, index, body, output);
    }
  }
  return output.join("").slice(0, -1);
}

/**
 * Matches the exact `npx` form goat-flow's skills use when the project has no matching install,
 * e.g. `npx --no -- @blundergoat/goat-flow@1.22.0 redact --output report.md <<'EOF'`.
 * It must be typed without quotes, up to and including the data subcommand.
 */
const pinnedNpxDataCommand =
  /^[ \t]*npx[ \t]+--no[ \t]+--[ \t]+@blundergoat\/goat-flow@[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?[ \t]+(?=(?:quality[ \t]+save|review[ \t]+validate|redact)(?:[ \t]|$))/u;

/** Matches a character that can add a second command to the line, e.g. the `;` in `npx ... redact </dev/null; 'bash' '-s' cat <<'X'`. */
const secondCommandSyntax = /[;&|()\x60]/u;

/** Keep the pinned npx transport only when its opener is the sole first-line command. */
function heredocConsumers(logical: string, start: number): string {
  return start === 0 && !secondCommandSyntax.test(logical)
    ? logical.replace(pinnedNpxDataCommand, "goat-flow ")
    : logical;
}

/** Preserve the old reader decision and mark a newly trusted setup name for a final-body check. */
function heredocMaskDecision(
  consumers: string,
  start: number,
  matchesReal: boolean,
): Pick<HeredocBody, "mask" | "requiresFinalBody"> {
  const priorMask = matchesReal && commandListIsInert(consumers, false);
  const newSetupMask =
    matchesReal &&
    !priorMask &&
    start === 0 &&
    commandListIsInert(consumers, true);
  return { mask: priorMask || newSetupMask, requiresFinalBody: newSetupMask };
}

/** Describe the body after a quoted opener; it is masked only when Bash would read the same body and every consumer is inert. */
function heredocOpenerBody(
  logical: string,
  real: ConfirmedHeredoc | undefined,
  start: number,
): HeredocBody | null {
  const opener =
    singleQuotedOpener.exec(logical) ?? doubleQuotedOpener.exec(logical);
  if (opener === null) return null;
  const delimiter = opener[2] ?? "";
  const stripTabs = opener[1] === "<<-";
  // Match the line as typed: the consumer check drops quoted words, so `npx '-c' 'bash' --no -- ...` would look pinned there.
  // It must be the first line and the only command on it: `redact` can print the report, and a line above could open a quote, loop or `{ ... } | bash` that runs it.
  const consumers = heredocConsumers(logical, start);
  const matchesReal =
    real?.delimiter === delimiter &&
    real.stripTabs === stripTabs &&
    real.operatorLine >= start;
  return {
    delimiter,
    stripTabs,
    ...heredocMaskDecision(consumers, start, matchesReal),
  };
}
