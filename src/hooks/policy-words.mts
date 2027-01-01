/** Inspect shell word and parenthesis boundaries without executing proposed command text. */
import { asciiLowerCase } from "./policy-input.mjs";

const ignoredEnvOptionPrefixes = [
  /^--(?:ignore-environment|null|debug)(?:[ \t\r\n\v\f]+|$)/u,
  /^-[i0v]+(?:[ \t\r\n\v\f]+|$)/u,
  /^--[ \t\r\n\v\f]+/u,
];

/** One shell expansion: `$name`, `${...}`, `$(...)` or backticks. An unclosed one runs to the end of the text. */
const shellExpansion =
  /^(?:\$(?:[A-Za-z_][A-Za-z0-9_]*|[0-9@*#?$!-]|\{[^}]*(?:\}|$)|\([^)]*(?:\)|$))|`[^`]*(?:`|$))/u;

/**
 * Read the expansion at the start of decoded text, e.g. `${n}` in `${n}GLOBAL`.
 *
 * @param text - decoded shell text whose first character may start an expansion
 * @returns the expansion as written, or an empty string when the text starts with something else
 */
export function leadingPolicyExpansion(text: string): string {
  return shellExpansion.exec(text)?.[0] ?? "";
}

/** Read the first word without its quotes.
 *
 * @param command - original shell text starting at the word to inspect
 * @returns the decoded first word, or an empty string when no word is present
 */
export function decodedFirstWord(command: string): string {
  const end = firstPolicyShellWordEnd(command);
  return (
    splitPolicyShellWords(end < 0 ? command : command.slice(0, end))[0] ?? ""
  );
}

/** Whether decoded text holds expansions only, so its value could be anything. */
function isOnlyPolicyExpansions(text: string): boolean {
  let rest = text;
  for (let next = "."; next !== "" && rest !== "";) {
    next = leadingPolicyExpansion(rest);
    rest = rest.slice(next.length);
  }
  return text !== "" && rest === "";
}

/**
 * Remove one setting in front of the command that `env` or `sudo` runs, e.g. `A-b=1 ` from `A-b=1 git status`.
 * Both programs treat every word with `=` as a setting, including names a shell would reject. A word that is only an
 * expansion may be a setting too, so the words after it are judged as the command.
 *
 * @param command - text after the wrapper and its options, without leading whitespace
 * @returns the text after the setting, or null when the first word is the command
 */
export function stripPolicyWrapperSetting(command: string): string | null {
  const afterAssignment = stripPolicyAssignmentPrefix(command);
  if (afterAssignment !== null) return afterAssignment;
  const word = decodedFirstWord(command);
  if (word.startsWith("-")) return null;
  const rest = dropFirstPolicyShellWord(command);
  if (word.includes("=")) return rest;
  // `env "$tool" --version` runs the tool. An option can never follow a setting here.
  return hasPolicyShellWordExpansion(command) &&
    isOnlyPolicyExpansions(word) &&
    /^[^-]/u.test(rest)
    ? rest
    : null;
}

/**
 * Remove the quotes in a wrapper option, so `"-i" git status` and `-"i" git status` are read like `-i git status`.
 * An option such as `--chdir="my dir"` keeps its quotes, because callers can already read it.
 *
 * @param command - text after the wrapper, without leading whitespace
 * @returns the text with a plain first option, unchanged text for any other word, or null when a fully quoted option needs its quotes
 */
export function unquotePolicyWrapperOption(command: string): string | null {
  if (!/^[^ \t\r\n\v\f]*["'\\$]/u.test(command)) return command;
  const word = decodedFirstWord(command);
  if (!word.startsWith("-")) return command;
  if (!/^[-A-Za-z0-9_=.,:/@+]+$/u.test(word))
    return command.startsWith("-") ? command : null;
  return `${word} ${dropFirstPolicyShellWord(command)}`.trimEnd();
}

/** Skip recognized env settings; null leaves the remaining payload or uncertain option visible. */
function stripPolicyEnvOption(
  command: string,
  visitDirectory: ((directory: string) => void) | undefined,
): string | null {
  for (const prefix of ignoredEnvOptionPrefixes) {
    const match = prefix.exec(command);
    if (match) return command.slice(match[0].length);
  }
  const unset =
    /^(?:--unset(?:=|[ \t\r\n\v\f]+)|-u[ \t\r\n\v\f]*)(?=[^ \t\r\n\v\f])/u.exec(
      command,
    );
  if (unset) return dropFirstPolicyShellWord(command.slice(unset[0].length));
  const directory =
    /^(?:--chdir(?:=|[ \t\r\n\v\f]+)|-[cC][ \t\r\n\v\f]+)/u.exec(command);
  if (!directory) return null;
  const operand = command.slice(directory[0].length);
  visitDirectory?.(splitPolicyShellWords(operand)[0] ?? "");
  return dropFirstPolicyShellWord(operand);
}

/**
 * Reveal env's child and report its directory operands; unknown option arity refuses inspection.
 *
 * @param command - raw shell text whose executable may be env
 * @param visitDirectory - optional callback for directory operands that alter the child's context
 * @returns the remaining command, or absent or unresolved when a child cannot be established
 */
export function normalizePolicyEnvPrefix(
  command: string,
  visitDirectory?: (directory: string) => void,
): PolicyWrapperPayload {
  let remaining = command;
  for (;;) {
    const plain = unquotePolicyWrapperOption(
      remaining.replace(/^[ \t\r\n\v\f]+/u, ""),
    );
    if (plain === null) return { kind: "unresolved" };
    remaining = plain;
    const afterOption = stripPolicyEnvOption(remaining, visitDirectory);
    if (afterOption !== null) {
      remaining = afterOption;
      continue;
    }
    const split = /^(?:-[sS]|--split-string)(?:=|[ \t\r\n\v\f]+)/u.exec(
      remaining,
    );
    if (split) {
      remaining = remaining.slice(split[0].length);
      // Decode the split-string operand once, preserving its inner shell quotes and later argv.
      const payload = splitPolicyShellWords(remaining)[0] ?? "";
      const rest = dropFirstPolicyShellWord(remaining);
      remaining = rest === "" ? payload : payload + " " + rest;
      continue;
    }
    const afterSetting = stripPolicyWrapperSetting(remaining);
    if (afterSetting !== null) {
      remaining = afterSetting;
      continue;
    }
    if (
      remaining.startsWith("-") &&
      !/^--(?:help|version)(?:[ \t\r\n\v\f]|$)/u.test(remaining)
    )
      return { kind: "unresolved" };
    return { kind: "command", command: remaining };
  }
}

/**
 * Remove one leading assignment word; null means the command has no assignment prefix.
 *
 * @param command - shell text before one leading assignment is removed
 * @returns the residual command text, or null when the first word is not an assignment
 */
export function stripPolicyAssignmentPrefix(command: string): string | null {
  return startsWithPolicyAssignment(command)
    ? dropFirstPolicyShellWord(command)
    : null;
}

/**
 * Tell whether a variable is set in front, as in `NAME=x ls`.
 *
 * @param command - shell text with leading whitespace removed
 * @returns true when the first word is an assignment
 */
export function startsWithPolicyAssignment(command: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*\+?=/u.test(command);
}

/**
 * Match read -ra with the non-whitespace ASCII separators used by policy rules.
 *
 * @param input - text to separate with read -ra semantics
 * @param separators - non-whitespace ASCII delimiter characters
 * @returns the fields before any caller-specific filtering
 */
export function splitIfs(input: string, separators: string): string[] {
  const line = input.split("\n", 1)[0] ?? "";
  if (!line) return [];
  const fields: string[] = [];
  let field = "";
  for (const char of line) {
    if (separators.includes(char)) {
      fields.push(field);
      field = "";
    } else field += char;
  }
  if (field) fields.push(field);
  return fields;
}

/**
 * Read the first basename using C-locale whitespace; callers own quote and wrapper normalization.
 *
 * @param command - normalized shell segment whose first word names the executable
 * @returns its first basename, or an empty string for an empty command
 */
export function firstPolicyWordBase(command: string): string {
  const trimmed = command.replace(/^[ \t\r\n\v\f]+/u, "");
  const separator = trimmed.search(/[ \t\r\n\v\f]/u);
  const word = separator < 0 ? trimmed : trimmed.slice(0, separator);
  return word.slice(word.lastIndexOf("/") + 1);
}

/**
 * Normalize explicit Windows Git executable names while preserving assignments and other programs.
 *
 * @param word - first word or assignment operand before Git classifier dispatch
 * @returns a normalized explicit Git spelling, or the original word when it names something else
 */
export function normalizePolicyGitExecutableWord(word: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)) return word;
  const path = word.replaceAll("\\", "/");
  const slash = path.lastIndexOf("/");
  const base = asciiLowerCase(path.slice(slash + 1));
  if (base !== "git.exe" && !(base.startsWith("git-") && base.endsWith(".exe")))
    return word;
  return path.slice(0, slash + 1) + base.slice(0, -4);
}

/**
 * Preserve Windows GitHub executable paths before shell decoding consumes their backslashes.
 *
 * @param word - raw executable spelling that may contain a Windows path
 * @returns the normalized GitHub CLI executable spelling or the original word
 */
export function normalizePolicyGhExecutableWord(word: string): string {
  if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)) return word;
  const path = word.replaceAll("\\", "/");
  const slash = path.lastIndexOf("/");
  const base = asciiLowerCase(path.slice(slash + 1));
  if (!/^gh(?:\.(?:exe|com|cmd|bat))?$/u.test(base)) return word;
  return path.slice(0, slash + 1) + "gh";
}

/** Quoting state used to tell whether a position starts a shell word or comment. */
interface BoundaryQuoteState {
  inSingle: boolean;
  inDouble: boolean;
  escaped: boolean;
  ansiQuote?: boolean;
}

/**
 * An unescaped dollar immediately before this quote opens a Bash ANSI-C string.
 *
 * @param input - original shell text
 * @param index - offset of the candidate apostrophe
 * @returns true when an unescaped dollar directly opens ANSI-C quoting here
 */
export function isPolicyAnsiQuoteStart(input: string, index: number): boolean {
  if (input.charAt(index) !== "'" || input.charAt(index - 1) !== "$")
    return false;
  let backslashes = 0;
  for (let before = index - 2; input.charAt(before) === "\\"; before--)
    backslashes++;
  return backslashes % 2 === 0;
}

/**
 * A comment starts at an unescaped word boundary; escaped whitespace remains part of its word.
 *
 * @param input - shell text immediately preceding a possible comment marker
 * @returns true when the marker would begin an unescaped word
 */
export function isPolicyShellCommentBoundary(input: string): boolean {
  if (input === "") return true;
  if (!/[ \t\r\n\v\f]$/u.test(input)) return false;
  let slashes = 0;
  for (let index = input.length - 2; input.charAt(index) === "\\"; index--)
    slashes++;
  return slashes % 2 === 0;
}

const ansiEscapes: Record<string, string> = {
  a: "\x07",
  b: "\b",
  e: "\x1b",
  E: "\x1b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  "'": "'",
  '"': '"',
  "?": "?",
};

/**
 * Decode ANSI-C quoting without interpreting unrelated shell syntax.
 *
 * @param escape - character or escape operand after a backslash
 * @returns decoded text, preserving the fallback for escapes outside the known forms
 */
function decodePolicyAnsiEscape(escape: string): string {
  if (/^c.$/su.test(escape)) {
    const char = escape.charCodeAt(1);
    return String.fromCharCode(char === 63 ? 127 : char & 31);
  }
  const numeric = /^(?:u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8})$/u.test(escape);
  if (!numeric) return ansiEscapes[escape] ?? "\\" + escape;
  const code = Number.parseInt(escape.slice(1), 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : "\\" + escape;
}

/** Consecutive octal and hexadecimal escapes encode bytes of one UTF-8 word. */
function readPolicyAnsiBytes(
  input: string,
  start: number,
): { value: string; end: number } | null {
  const encoded = /^(?:\\(?:x[0-9a-fA-F]{1,2}|[0-7]{1,3}))+/u.exec(
    input.slice(start),
  )?.[0];
  if (!encoded) return null;
  const bytes = [...encoded.matchAll(/\\(x[0-9a-fA-F]{1,2}|[0-7]{1,3})/gu)].map(
    (match) => {
      const word = match[1] ?? "";
      return word.startsWith("x")
        ? Number.parseInt(word.slice(1), 16)
        : Number.parseInt(word, 8);
    },
  );
  return {
    value: Buffer.from(bytes).toString("utf8"),
    end: start + encoded.length - 1,
  };
}

/**
 * Read a complete ANSI-C string before returning its Bash-decoded word content.
 *
 * @param input - original shell text carrying the quoted string
 * @param start - offset of the dollar sign in the opening delimiter
 * @returns decoded content and closing offset, or null when the string cannot be closed
 */
function readPolicyAnsiString(
  input: string,
  start: number,
): { value: string; end: number } | null {
  let decodedText = "";
  for (let index = start + 2; index < input.length; index++) {
    const char = input.charAt(index);
    if (char === "'")
      return { value: decodedText.split("\0", 1)[0] ?? "", end: index };
    if (char !== "\\") {
      decodedText += char;
      continue;
    }
    const bytes = readPolicyAnsiBytes(input, index);
    if (bytes) {
      decodedText += bytes.value;
      index = bytes.end;
      continue;
    }
    const escape = /^(?:u[0-9a-fA-F]{1,4}|U[0-9a-fA-F]{1,8}|c.|.)/su.exec(
      input.slice(index + 1),
    )?.[0];
    if (escape === undefined) return null;
    decodedText += decodePolicyAnsiEscape(escape);
    index += escape.length;
  }
  return null;
}

/**
 * Recognize ANSI-C strings only in the unquoted part of a shell word.
 *
 * @param input - original shell word text
 * @param index - current character offset
 * @param state - quoting and escape state before this character
 * @returns the decoded string and closing offset, or null when no eligible opener is present
 */
function readUnquotedPolicyAnsiString(
  input: string,
  index: number,
  state: BoundaryQuoteState,
) {
  return !state.inSingle &&
    !state.inDouble &&
    !state.escaped &&
    input.startsWith("$'", index)
    ? readPolicyAnsiString(input, index)
    : null;
}

/** Consume quote and escape transitions; true keeps this byte inside the current shell boundary. */
function consumeBoundaryQuote(
  state: BoundaryQuoteState,
  char: string,
  ansiStart = false,
): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.inSingle) {
    if (state.ansiQuote && char === "\\") {
      state.escaped = true;
      return true;
    }
    state.inSingle = char !== "'";
    return true;
  }
  switch (char) {
    case "\\":
      state.escaped = true;
      return true;
    case "'":
      if (!state.inDouble) state.inSingle = true;
      state.ansiQuote = ansiStart;
      return true;
    case '"':
      state.inDouble = !state.inDouble;
      return true;
    default:
      return state.inDouble;
  }
}

/** Consume only path-scan quote delimiters; their contents remain visible to path matching. */
function consumePathScanQuote(
  state: BoundaryQuoteState,
  char: string,
): boolean {
  if (!state.inSingle && char === "\\") {
    state.escaped = true;
    return true;
  }
  if (!state.inDouble && char === "'") {
    state.inSingle = !state.inSingle;
    return true;
  }
  if (!state.inSingle && char === '"') {
    state.inDouble = !state.inDouble;
    return true;
  }
  return false;
}

/**
 * Keep input redirection distinct from quoted text, heredocs and process substitutions.
 *
 * @param input - shell text whose operator is being checked
 * @param index - candidate input redirect offset
 * @param state - quote state at the candidate
 * @returns true only for a standalone input redirect the path scanner should retain
 */
function isPathScanInputRedirect(
  input: string,
  index: number,
  state: BoundaryQuoteState,
): boolean {
  return (
    !state.inSingle &&
    !state.inDouble &&
    input.charAt(index) === "<" &&
    !/[<&(]/u.test(input.charAt(index + 1)) &&
    input.charAt(index - 1) !== "<"
  );
}

/**
 * Reveal path text while retaining the reference's distinction between input redirects and quoted data.
 *
 * @param input - shell text before file operands are inspected
 * @returns revealed path text with actual input-redirection markers preserved
 */
export function stripPolicyShellQuotesForPathScan(input: string): string {
  const state: BoundaryQuoteState = {
    inSingle: false,
    inDouble: false,
    escaped: false,
  };
  let output = "";
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (state.escaped) {
      output += char;
      state.escaped = false;
      continue;
    }
    if (consumePathScanQuote(state, char)) continue;
    output += isPathScanInputRedirect(input, index, state) ? "< " : char;
  }
  return output + (state.escaped ? "\\" : "");
}

/**
 * Text that keeps spaces inside one shell word, as its opening and closing characters, e.g. `$(echo a; echo b)`. `"${` stands for a
 * value such as `"${x:-it's}"`, where an apostrophe is plain text because the value is already inside double quotes. `sum(` stands
 * for the `$(` of `$((`, `let(` for the second bracket of a `((x = 1))` command, and `array(` for the bracket of a list such as `a=(x y)`.
 */
const wordSpans = new Map([
  ["$(", ")"],
  ["<(", ")"],
  [">(", ")"],
  ["(", ")"],
  ["sum(", ")"],
  ["let(", ")"],
  ["array(", ")"],
  ["${", "}"],
  ['"${', "}"],
  ["$'", "'"],
  ["'", "'"],
  ['"', '"'],
]);

/** Count the characters that open a span at its own offset. The quote in `"${` was read earlier. */
function spanOpenerLength(opener: string): number {
  if (opener === "sum(" || opener === '"${') return 2;
  return /^[a-z]/u.test(opener) ? 1 : opener.length;
}

/** Name the substitution at this offset, `sum(` when a second bracket follows, as in `$((`. */
function substitutionSpan(input: string, index: number): string {
  return input.startsWith("$((", index) ? "sum(" : "$(";
}

/**
 * Bash lets apostrophes quote text inside a value, even in double quotes, e.g. `"${x:-'"'}"` or `"${x%'"'}"`. A single one, as in
 * `"${x:-it's}"`, is plain text in `sh` and an error in Bash.
 */
function valueUsesQuotes(input: string, index: number): boolean {
  const unescapedText = input.slice(index, index + 200).replace(/\\[^]/gu, "");
  return (unescapedText.split("}", 1)[0] ?? "").split("'").length % 2 === 1;
}

/** Inside double quotes only commands and values open a span, and a quote only inside such a value. */
function openingSpanInDouble(
  input: string,
  index: number,
  current: string,
): string {
  const pair = input.slice(index, index + 2);
  if (pair === "$(") return substitutionSpan(input, index);
  if (pair === "${") return valueUsesQuotes(input, index) ? pair : '"${';
  return current !== '"' && pair.startsWith('"') ? '"' : "";
}

/** Name the plain bracket at this offset. It belongs to the word only inside a substitution, so elsewhere the name is empty. */
function plainBracketSpan(
  input: string,
  index: number,
  current: string,
): string {
  if (!current.endsWith("(")) return "";
  const before = input.charAt(index - 1);
  if (before === "=") return "array(";
  return current === "(" && before === "(" ? "let(" : "(";
}

/** Return the opening characters of a span that starts here, or an empty string; double quotes keep only expansions active. */
function openingWordSpan(
  input: string,
  index: number,
  current: string,
): string {
  if (current.endsWith("'")) return "";
  if (current.startsWith('"'))
    return openingSpanInDouble(input, index, current);
  const pair = input.slice(index, index + 2);
  const char = pair.charAt(0);
  if (char === "(") return plainBracketSpan(input, index, current);
  if (pair === "$(") return substitutionSpan(input, index);
  return [pair, char].find((opener) => wordSpans.has(opener)) ?? "";
}

/**
 * Tell whether `<<` after this text is a shift, as in `$(( (1) <<2 ))`, `y[1<<2]=3` or `${y:1<<2}`, and not a heredoc.
 *
 * @param text - the command up to the operator
 * @returns true when the nearest bracket still open around it holds a number
 */
export function isPolicyShift(text: string): boolean {
  let closed = 0;
  for (let index = text.length - 1; index >= 0; index--) {
    const char = text.charAt(index);
    if (/[)\]}]/u.test(char)) closed++;
    else if (/[([{]/u.test(char) && --closed < 0) {
      const opener = text.charAt(index - 1) + char;
      // Only a subscript such as `y[` holds a number. `[ -t 0 <<EOF ]` is a command and `grep \[ <<EOF` a search for a bracket.
      if (/^(?:[A-Za-z0-9_$]\[|\(\(|\$\{)$/u.test(opener)) return true;
      if (/[$<>]\(/u.test(opener)) return false;
      closed = 0;
    }
  }
  return false;
}

/** A heredoc named on a command line, e.g. `<<-'EOF'`; its lines start after that line. */
export interface PolicyHeredocName {
  delimiter: string;
  stripTabs: boolean;
  /** True when any part of the name is quoted. Bash then leaves `$( )` and backticks in the lines as text. */
  isLiteral: boolean;
  /** Length of the operator with its delimiter. */
  length: number;
}

/** The operator, the name, and the quote that stopped a name this pattern cannot follow to its end. */
const heredocOperator =
  /<<(-?)(?:[ \t]|\\\n)*((?:'[^'\n]*'|"(?:[^"\\\n]|\\[^\n])*"|\\[^]|[^ \t\n;&|()<>'"\\])*)(['"]?)/uy;

/** Remove the quoting from a heredoc name as Bash does, e.g. `E` from `$'E'`, while `"a\b"` keeps its backslash. */
function unquoteHeredocName(name: string): string {
  return name.replace(
    /\$?'([^']*)'|\$?"((?:[^"\\]|\\[^])*)"|\\([^])/gu,
    (_match, single?: string, double?: string, escaped?: string) =>
      single ?? double?.replace(/\\([$\x60"\\])/gu, "$1") ?? escaped ?? "",
  );
}

/**
 * Read the heredoc operator that starts here. A name that holds a backtick, `$(`, a code such as `$'\x45'` or a line break is not
 * followed, so no line counts as its end and callers treat the heredoc as one that never closes.
 *
 * @param input - POSIX shell text, outside quotes at this offset
 * @param index - offset that may hold the first `<`
 * @returns the heredoc it names; null for any other text, including a here-string such as `<<< word`
 */
export function readPolicyHeredocName(
  input: string,
  index: number,
): PolicyHeredocName | null {
  if (!input.startsWith("<<", index) || input.charAt(index - 1) === "<")
    return null;
  heredocOperator.lastIndex = index;
  const [operator = "", dash, rawName = "", stopped = ""] =
    heredocOperator.exec(input) ?? [];
  if (rawName + stopped === "") return null;
  // Bash drops a backslash at a line end before it reads the name, so that one quotes nothing.
  const name = rawName.replace(/\\\n/gu, "");
  const next = input.charAt(index + operator.length);
  const isUnclear =
    stopped !== "" || /\x60|\$'[^']*\\|\$\($/u.test(name + next);
  return {
    // No line holds a line break, so this delimiter never matches one.
    delimiter: isUnclear ? "\n" : unquoteHeredocName(name),
    stripTabs: dash === "-",
    isLiteral: /['"\\]/u.test(name + stopped),
    length: operator.length,
  };
}

/**
 * Step over the lines of the heredocs that one command line names. They may hold any quote.
 *
 * @param input - shell text that holds the command line and what follows it
 * @param newline - offset of the line break that ends the command line
 * @param heredocs - the heredocs in the order they were named
 * @param inSubstitution - true inside `$( )` or `<( )`, where Bash also ends the lines at `EOF)`
 * @returns the offset of the last character that belongs to them; -1 when one never ends or nothing follows it
 */
export function policyHeredocLinesEnd(
  input: string,
  newline: number,
  heredocs: readonly PolicyHeredocName[],
  inSubstitution = false,
): number {
  let end = newline;
  for (const { delimiter, stripTabs } of heredocs)
    for (;;) {
      const start = end + 1;
      end = input.indexOf("\n", start);
      const raw = input.slice(start, end < 0 ? input.length : end);
      const line = stripTabs ? raw.replace(/^\t+/u, "") : raw;
      if (inSubstitution && policyHeredocEndsAtBracket(line, delimiter)) {
        end = start + raw.length - line.length + delimiter.length - 1;
        break;
      }
      if (end < 0) return -1;
      if (line === delimiter) break;
    }
  return end;
}

/**
 * Tell whether a heredoc inside `$( )` ends on the line of the closing bracket, e.g. `EOF)"`. Bash then goes on after the delimiter.
 *
 * @param line - one line of the heredoc, without the tabs that `<<-` strips
 * @param delimiter - the word that ends the heredoc
 * @returns true when the line starts with the delimiter and a closing bracket follows it
 */
export function policyHeredocEndsAtBracket(
  line: string,
  delimiter: string,
): boolean {
  return (
    delimiter !== "" &&
    line.startsWith(delimiter) &&
    line.includes(")", delimiter.length)
  );
}

/** Position in one span while its closing character is searched, with the heredocs whose lines start after the current line. */
interface WordSpanScan {
  input: string;
  index: number;
  spans: string[];
  heredocs: (PolicyHeredocName & { depth: number })[];
}

/** Step over an escaped character; false when none starts here. */
function skipSpanEscape(scan: WordSpanScan, current: string): boolean {
  if (scan.input.charAt(scan.index) !== "\\" || current === "'") return false;
  scan.index++;
  return true;
}

/** Return the innermost open span that is not one of the given brackets. */
function enclosingSpan(scan: WordSpanScan, brackets: RegExp): string {
  for (let depth = scan.spans.length - 1; depth >= 0; depth--) {
    const span = scan.spans[depth] ?? "";
    if (!brackets.test(span)) return span;
  }
  return "";
}

/**
 * Tell whether this place is inside `$((`. Bash finds the end of such text by its quotes and brackets alone, even when it turns out to
 * hold commands, so `#`, `<<` and `case` mean nothing special there.
 */
function isInSum(scan: WordSpanScan): boolean {
  return enclosingSpan(scan, /^(?:array|let)?\($/u) === "sum(";
}

/** Tell whether a comment inside brackets starts here, e.g. `$(ls # it's a list`. */
function spanCommentStarts(scan: WordSpanScan, current: string): boolean {
  const { input, index } = scan;
  return (
    input.charAt(index) === "#" &&
    current.endsWith("(") &&
    // An escaped space, as in `a\ #b`, keeps the `#` in its word, while a backslash at a line end leaves nothing behind.
    /[ \t\n;&|()]$/u.test(
      input
        .slice(Math.max(0, index - 40), index)
        .replace(/\\[^\n]/gu, "_")
        .replace(/\\\n/gu, ""),
    ) &&
    !isInSum(scan)
  );
}

/** Step over a comment, up to the end of its line. */
function skipSpanComment(scan: WordSpanScan): void {
  const newline = scan.input.indexOf("\n", scan.index);
  scan.index = (newline < 0 ? scan.input.length : newline) - 1;
}

/** Remember a heredoc named inside brackets, e.g. `$(cat <<'EOF'`; false when none starts here. A here-string is only stepped over. */
function readSpanHeredoc(scan: WordSpanScan, current: string): boolean {
  if (
    !current.endsWith("(") ||
    !scan.input.startsWith("<<", scan.index) ||
    isInSum(scan)
  )
    return false;
  if (scan.input.charAt(scan.index + 2) === "<") {
    scan.index += 2;
    return true;
  }
  const heredoc = readPolicyHeredocName(scan.input, scan.index);
  if (heredoc === null) return false;
  scan.heredocs.push({ ...heredoc, depth: scan.spans.length });
  scan.index += heredoc.length - 1;
  return true;
}

/** At the end of a line, step over the lines of the heredocs it named; they may hold any quote. False when one never ends. */
function skipSpanHeredocs(scan: WordSpanScan): boolean {
  const heredocs = scan.heredocs;
  scan.heredocs = [];
  const end = policyHeredocLinesEnd(scan.input, scan.index, heredocs, true);
  if (end >= 0) scan.index = end;
  return end >= 0;
}

/** Tell whether `<<` before this closing bracket was a shift, as in `((m = (1<<2)))`. In `((cat <<EOF) )` it names a heredoc. */
function closesShift(scan: WordSpanScan, closed: string): boolean {
  if (closed === "let(") return scan.input.charAt(scan.index + 1) === ")";
  const brackets = /^(?:array)?\($/u;
  return brackets.test(closed) && enclosingSpan(scan, brackets) === "let(";
}

/** Leave the innermost span. False when a heredoc named in it has no lines yet. */
function closeWordSpan(scan: WordSpanScan): boolean {
  const depth = scan.spans.length;
  const closed = scan.spans.pop() ?? "";
  const waiting = scan.heredocs.filter((heredoc) => heredoc.depth >= depth);
  scan.heredocs = scan.heredocs.filter((heredoc) => heredoc.depth < depth);
  return waiting.length === 0 || closesShift(scan, closed);
}

/**
 * Open or close a `case` list inside brackets; false when neither starts here. In `$(case x in a) ls;; esac)` the bracket after `a`
 * closes nothing, so the list is a span of its own that ends at `esac`. Its name ends with a bracket because commands run in it.
 * The word counts only where a command can start, so `echo \; case x)` and the array `a=(case x in)` open no list.
 * `endSpanCaseWord` then looks for `in`.
 */
function readSpanCase(scan: WordSpanScan, current: string): boolean {
  const { input, index } = scan;
  if (
    !current.endsWith("(") ||
    current === "array(" ||
    !/[ce]/u.test(input.charAt(index)) ||
    isInSum(scan)
  )
    return false;
  const word = /^(?:case(?:[ \t\n]|\\\n)+|esac(?![A-Za-z0-9_]))/u.exec(
    input.slice(index),
  )?.[0];
  if (
    word === undefined ||
    !/(?<!\\)[();&|\n][ \t]*(?:(?:do|then|else|if|elif|while|until|time|!|\{)[ \t\n]+)*$/u.test(
      input.slice(Math.max(0, index - 40), index),
    )
  )
    return false;
  if (word !== "esac") scan.spans.push("case");
  else if (current === "case(") scan.spans.pop();
  scan.index += word.length - 1;
  return true;
}

/**
 * At the end of the word after `case`, open the list if `in` follows. The word may hold a `;` or a line break, as in `case "a;b" in`.
 * The word is read in the same pass, because looking ahead for its end would double the work at each nested list.
 */
function endSpanCaseWord(scan: WordSpanScan): void {
  if (
    scan.spans.at(-1) !== "case" ||
    !/[ \t\n;&|()]/u.test(scan.input.charAt(scan.index))
  )
    return;
  scan.spans.pop();
  if (/^(?:[ \t\n]|\\\n)+in[ \t\n(]/u.test(scan.input.slice(scan.index)))
    scan.spans.push("case(");
}

/** Enter a span that opens inside the current one, if any. */
function openInnerWordSpan(scan: WordSpanScan, current: string): void {
  const inner = openingWordSpan(scan.input, scan.index, current);
  if (inner === "") return;
  scan.spans.push(inner);
  scan.index += spanOpenerLength(inner) - 1;
}

/** Read one step of a span; false when its end cannot be found reliably. */
function stepWordSpan(scan: WordSpanScan): boolean {
  endSpanCaseWord(scan);
  const current = scan.spans.at(-1) ?? "";
  const char = scan.input.charAt(scan.index);
  if (skipSpanEscape(scan, current)) return true;
  if (spanCommentStarts(scan, current)) {
    skipSpanComment(scan);
    return true;
  }
  if (readSpanHeredoc(scan, current) || readSpanCase(scan, current))
    return true;
  if (char === "\n" && current.endsWith("(")) return skipSpanHeredocs(scan);
  if (char === wordSpans.get(current)) return closeWordSpan(scan);
  openInnerWordSpan(scan, current);
  return true;
}

/** Find the character that closes this span when its text starts at `index`; -1 when it cannot be found. */
function openSpanEnd(input: string, index: number, opener: string): number {
  const scan: WordSpanScan = { input, index, spans: [opener], heredocs: [] };
  for (; scan.index < input.length; scan.index++) {
    if (!stepWordSpan(scan)) return -1;
    if (scan.spans.length === 0) return scan.index;
  }
  return -1;
}

/** Find the character that closes the span starting here, e.g. the last `)` of `$(echo "a )" (b))`; -1 when it cannot be found. */
function wordSpanEnd(input: string, start: number, opener: string): number {
  return openSpanEnd(input, start + spanOpenerLength(opener), opener);
}

/** Tell whether this step of the reader ended a line inside a comment or single quotes. */
function endsLiteralLine(text: string, quote: string): boolean {
  if (text.length > 1 && text.startsWith("#")) return true;
  return quote.endsWith("'") && text.endsWith("\n");
}

/**
 * Add the lines of each heredoc with a quoted name, where Bash keeps a final backslash as text. In `EOF)` the bracket is a command
 * again, so a backslash after it still joins.
 */
function addLiteralHeredocLines(
  lines: Set<number>,
  firstLine: number,
  input: string,
  newline: number,
  heredocs: readonly PolicyHeredocName[],
): void {
  let line = firstLine;
  let start = newline;
  for (const heredoc of heredocs) {
    const end = policyHeredocLinesEnd(input, start, [heredoc], true);
    const text = input.slice(start + 1, end + 1);
    const last = line + text.split("\n").length - 1;
    for (line++; line <= last; line++) if (heredoc.isLiteral) lines.add(line);
    line = last;
    start = end;
  }
}

/**
 * List the lines whose final backslash is plain text, because the line ends in a comment, inside single quotes or in a heredoc with a
 * quoted name. Bash does not join those to the next line, so a command after `ls # note \` still runs.
 *
 * @param input - complete POSIX shell text
 * @returns the line numbers, counted from zero; null when the quotes or brackets cannot be followed to the end
 */
export function policyLiteralLineEnds(input: string): Set<number> | null {
  // The whole text is read like the inside of a bracket, where commands run.
  const scan: WordSpanScan = {
    input: "( " + input,
    index: 2,
    spans: ["("],
    heredocs: [],
  };
  const lines = new Set<number>();
  let line = 0;
  for (; scan.index < scan.input.length; scan.index++) {
    const start = scan.index;
    const quote = scan.spans.at(-1) ?? "";
    const heredocs = scan.heredocs;
    if (!stepWordSpan(scan) || scan.spans.length === 0) return null;
    const text = scan.input.slice(start, scan.index + 1);
    if (text.length > 1 && text.startsWith("\n"))
      addLiteralHeredocLines(lines, line, scan.input, start, heredocs);
    if (endsLiteralLine(text, quote)) lines.add(line);
    line += text.split("\n").length - 1;
  }
  return scan.spans.length === 1 ? lines : null;
}

/**
 * Find the end of double-quoted text or of a substitution that opens here, stepping over the quotes, comments and heredoc lines
 * inside it. In `"$(echo "it's")"; ls` that is the last quote, so `ls` stays visible.
 *
 * @param input - POSIX shell text, outside quotes at this offset
 * @param start - offset where such text may open
 * @returns the offset of its last character; -1 when that cannot be found, e.g. because it never closes; null when nothing opens here
 */
export function policySpanEnd(input: string, start: number): number | null {
  const char = input.charAt(start);
  if (char === '"') return wordSpanEnd(input, start, char);
  if (!"$<>".includes(char) || input.charAt(start + 1) !== "(") return null;
  return wordSpanEnd(input, start, openingWordSpan(input, start, ""));
}

/**
 * Return the matching UTF-8 byte offset, or null when quoting or nesting leaves no complete close.
 *
 * @param input - original shell text containing a grouped command
 * @param openIndex - UTF-8 byte offset of the opening parenthesis
 * @param isSum - true to read the text as a sum, where `#`, `<<` and `case` mean nothing special
 * @returns the closing byte offset or null when it cannot be determined
 */
export function findMatchingPolicyShellParen(
  input: Uint8Array,
  openIndex: number,
  isSum = false,
): number | null {
  let depth = 0;
  const quoteState = { inSingle: false, inDouble: false, escaped: false };
  const text = Buffer.from(input).toString("latin1");
  // Any other group holds commands, so a plain bracket is read like a substitution. Quotes are paired one by one if that fails.
  const nested = openSpanEnd(text, openIndex + 1, isSum ? "sum(" : "$(");
  if (nested >= 0) return nested;
  for (let index = openIndex; index < text.length; index++) {
    const char = text.charAt(index);
    if (
      consumeBoundaryQuote(
        quoteState,
        char,
        isPolicyAnsiQuoteStart(text, index),
      )
    )
      continue;
    if (char === "(") depth++;
    else if (char === ")" && --depth === 0) return index;
  }
  return null;
}

/**
 * Bash reads `$((` as arithmetic only when its brackets pair up and it closes with `))`. Otherwise it is a command substitution that
 * starts with a subshell, e.g. `$((git status) )` or `$((git status) || true)`. A bracket in a comment also counts as one of the pair.
 *
 * @param input - original shell text carrying the ambiguous opener
 * @param start - offset of the candidate command substitution
 * @returns true when Bash runs the text as commands; false for a sum, and when its end cannot be found
 */
export function isPolicySubshellCommandSubstitution(
  input: Uint8Array,
  start: number,
): boolean {
  const inner = findMatchingPolicyShellParen(input, start + 2, true);
  return inner !== null && input[inner + 1] !== 0x29;
}

/** Find where the first raw word ends when its quotes are paired one by one, or -1 when nothing follows it. */
function flatPolicyShellWordEnd(input: string): number {
  const state = { inSingle: false, inDouble: false, escaped: false };
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (
      !consumeBoundaryQuote(
        state,
        char,
        isPolicyAnsiQuoteStart(input, index),
      ) &&
      /[ \t\r\n\v\f]/u.test(char)
    )
      return index;
  }
  return -1;
}

/**
 * Find where the first raw word ends, or -1 when nothing follows it. When the end of a span cannot be found, a substitution ends at its
 * first space, as plain text would, and quotes are paired one by one, so the command after them is still judged.
 */
function firstPolicyShellWordEnd(input: string): number {
  const space = /[ \t\r\n\v\f]/u;
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (space.test(char)) return index;
    const opener = openingWordSpan(input, index, "");
    if (char === "\\") index++;
    else if (opener !== "") {
      index = wordSpanEnd(input, index, opener);
      if (index < 0)
        return /['"]$/u.test(opener)
          ? flatPolicyShellWordEnd(input)
          : input.search(space);
    }
  }
  return -1;
}

/**
 * Skip one raw word, e.g. `x=$(cd src && pwd) git push` leaves `git push`; empty means no remaining argument was found.
 *
 * @param command - raw shell text before dropping its first word
 * @returns remaining argument text, or an empty string when there is none
 */
export function dropFirstPolicyShellWord(command: string): string {
  const trimmed = command.replace(/^[ \t\r\n\v\f]+/u, "");
  const end = firstPolicyShellWordEnd(trimmed);
  return end < 0 ? "" : trimmed.slice(end + 1).replace(/^[ \t\r\n\v\f]+/u, "");
}

/**
 * Decode the words after the first `count` raw words, e.g. the command that follows `timeout -k 5 10`.
 * Built values among them are split at their spaces again, because rules for that command look for risky words there.
 *
 * @param command - raw shell text that starts with the words to skip
 * @param count - number of raw words already read as options and their values
 * @returns decoded words of the remaining text; empty when nothing remains
 */
export function splitPolicyShellWordsAfter(
  command: string,
  count: number,
): string[] {
  let rest = command;
  for (let dropped = 0; dropped < count; dropped++)
    rest = dropFirstPolicyShellWord(rest);
  return splitPolicyShellWords(rest);
}

/**
 * Rebuild the command after the first `count` raw words, e.g. `git push` for `timeout 5 git push`, with each word quoted.
 * A built value that holds spaces, such as `$(git rev-parse --show-toplevel)`, stays as typed, so the command reads the same as without
 * the wrapper.
 *
 * @param command - raw shell text that starts with the wrapper's options and their values
 * @param count - number of raw words that belong to the wrapper
 * @returns the wrapped command, empty when none remains, or null when an expansion can change the wrapper boundary
 */
export function policyArgvAfter(command: string, count: number): string | null {
  const argv: string[] = [];
  let rest = command;
  for (let index = 0; ; index++) {
    rest = rest.replace(/^[ \t\r\n\v\f]+/u, "");
    if (rest === "") return argv.join(" ");
    const end = firstPolicyShellWordEnd(rest);
    const raw = end < 0 ? rest : rest.slice(0, end);
    if (index <= count && canAddPolicyShellWords(raw)) return null;
    const words = index < count ? [] : splitPolicyShellWords(raw);
    if (words.length > 1) argv.push(raw);
    else if (words.length === 1)
      argv.push(joinPolicyShellWords(words, 0, "argv"));
    rest = rest.slice(raw.length);
  }
}

/**
 * Detect expansion in one raw word while preserving quoted and escaped literal dollar signs.
 *
 * @param input - one raw shell word whose quoting has been preserved
 * @returns true when evaluating the word could produce an expanded value
 */
export function hasPolicyShellWordExpansion(input: string): boolean {
  const state = { inSingle: false, inDouble: false, escaped: false };
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (!state.escaped && !state.inSingle) {
      if (
        char === "`" ||
        (char === "$" && /[A-Za-z0-9_({?#!*$@-]/u.test(input.charAt(index + 1)))
      )
        return true;
      if (!state.inDouble && /[ \t\r\n\v\f]/u.test(char)) return false;
    }
    consumeBoundaryQuote(state, char, isPolicyAnsiQuoteStart(input, index));
  }
  return false;
}

/**
 * Whether an expansion in one raw word can become several words and so move the command a wrapper starts.
 * A double-quoted value stays one word. A list such as `"$@"` or `"${args[@]}"` does not, so a word with `@` counts as a list.
 */
function canAddPolicyShellWords(raw: string): boolean {
  const quotedOnly = /^(?:[^ \t\r\n\v\f$\x60"'\\]|"[^"\x60\\]*"|'[^']*')*$/u;
  return (
    hasPolicyShellWordExpansion(raw) &&
    (raw.includes("@") || !quotedOnly.test(raw))
  );
}

/** In-progress decoded shell word and its active quote or escape state. */
interface ShellWordState extends BoundaryQuoteState {
  current: string;
  started: boolean;
}

const doubleQuoteEscapes = new Set(["$", "`", '"', "\\", "\n"]);

/** Decode quotes and escapes without expansion; true consumes the character for the word reader. */
function consumeShellWordQuote(
  state: ShellWordState,
  char: string,
  next: string,
): boolean {
  if (state.escaped) {
    state.current += char;
    state.started = true;
    state.escaped = false;
    return true;
  }
  if (state.inSingle) {
    if (char === "'") state.inSingle = false;
    else state.current += char;
    state.started = true;
    return true;
  }
  switch (char) {
    case "\\":
      if (state.inDouble && !doubleQuoteEscapes.has(next)) {
        state.current += char;
        state.started = true;
      } else state.escaped = true;
      return true;
    case "'":
      state.current += state.inDouble ? char : "";
      state.inSingle = !state.inDouble;
      state.started = true;
      return true;
    case '"':
      state.inDouble = !state.inDouble;
      state.started = true;
      return true;
    default:
      return false;
  }
}

type PolicyWordMode = "plain" | "command" | "environment";

/** Read an active expansion according to the caller's word grammar. */
function readBuiltValue(
  input: string,
  index: number,
  state: ShellWordState,
  mode: PolicyWordMode,
): { value: string; end: number } | null {
  if (mode === "plain" || state.inSingle || state.escaped) return null;
  if (mode === "environment")
    return readEnvironmentNameExpansion(input, index, state);
  const opener = openingWordSpan(input, index, state.inDouble ? '"' : "");
  if (!/[({]$/u.test(opener)) return null;
  const end = wordSpanEnd(input, index, opener);
  return end < 0 ? null : { value: input.slice(index, end + 1), end };
}

/**
 * Decode raw shell words, retaining quoted empty operands and the existing trailing-escape semantics. A value such as
 * `$(cat server.key)` is split at its spaces, so rules that look for a risky word also find it there.
 *
 * @param input - raw shell segment whose argument boundaries still matter
 * @returns decoded words, including explicitly quoted empty arguments
 */
export function splitPolicyShellWords(input: string): string[] {
  return decodePolicyShellWords(input, "plain");
}

/**
 * Decode raw shell words with each built value kept whole, e.g. `$(git rev-parse --show-toplevel)` in `git -C $(...) push`.
 * Use it only to step over options and their values; read what follows them with
 * `splitPolicyShellWordsAfter` or `policyArgvAfter`.
 *
 * @param input - raw shell segment that starts with the command whose options are read
 * @returns decoded words; an unclosed value is split at its spaces
 */
export function splitPolicyCommandWords(input: string): string[] {
  return decodePolicyShellWords(input, "command");
}

/** A shell argument cannot contain NUL. Use it internally for an actual expansion in an environment name. */
export const environmentNameExpansion = "\0";

/** Decode environment operands while distinguishing an expanded name from literal dollar signs and backticks.
 *
 * @param input - raw segment containing environment assignments or declarations
 * @returns decoded words with markers for active expansions before the assignment separator
 */
export function splitPolicyEnvironmentWords(input: string): string[] {
  return decodePolicyShellWords(input, "environment");
}

/** Decode shell words in one pass using the caller's expansion rules. */
function decodePolicyShellWords(input: string, mode: PolicyWordMode): string[] {
  const words: string[] = [];
  const state: ShellWordState = {
    inSingle: false,
    inDouble: false,
    escaped: false,
    current: "",
    started: false,
  };
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    const span =
      readUnquotedPolicyAnsiString(input, index, state) ??
      readBuiltValue(input, index, state, mode);
    if (span) {
      state.current += span.value;
      state.started = true;
      index = span.end;
      continue;
    }
    if (consumeShellWordQuote(state, char, input.charAt(index + 1))) continue;
    if (!state.inDouble && /[ \t\r\n\v\f]/u.test(char)) {
      if (state.started) {
        words.push(state.current);
        state.current = "";
        state.started = false;
      }
      continue;
    }
    state.current += char;
    state.started = true;
  }
  if (state.escaped) state.current += "\\";
  if (state.started) words.push(state.current);
  return words;
}

/** Consume an active expansion as one name component, including any equals sign inside it. */
function readEnvironmentNameExpansion(
  input: string,
  index: number,
  state: ShellWordState,
): { value: string; end: number } | null {
  const char = input.charAt(index);
  if ((char !== "$" && char !== "`") || state.current.includes("="))
    return null;
  const opener = openingWordSpan(input, index, state.inDouble ? '"' : "");
  const end = ["`", "$(", "${"].includes(opener)
    ? wordSpanEnd(input, index, opener)
    : -1;
  const length =
    end >= 0
      ? end - index + 1
      : leadingPolicyExpansion(input.slice(index)).length;
  return length === 0
    ? null
    : { value: environmentNameExpansion, end: index + length - 1 };
}

/** Detect only unresolved unquoted IFS in the executable, preserving assignment-value handling. */
function hasAmbiguousLeadingIfs(
  input: string,
  index: number,
  word: string,
): boolean {
  if (/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word)) return false;
  const tail = input.slice(index);
  return tail.startsWith("${IFS}") || /^\$IFS([^A-Za-z0-9_]|$)/u.test(tail);
}

/** Keep decoded executable spaces inside their word before reattaching untouched arguments. */
function finishNormalizedLeadingWord(word: string, rest: string): string {
  const normalized = word.replace(/[ \t\r\n\v\f]/gu, "__goat_word_space__");
  const args = rest.replace(/^[ \t\r\n\v\f]+/u, "");
  return args ? normalized + " " + args : normalized;
}

/**
 * Normalize the executable word; null requires refusing unresolved unquoted IFS expansion.
 *
 * @param command - raw command segment before executable normalization
 * @returns the command with a normalized first word or null when expansion prevents a trusted interpretation
 */
export function normalizeLeadingPolicyWord(command: string): string | null {
  const input = command.replace(/^[ \t\r\n\v\f]+/u, "");
  const state: ShellWordState = {
    inSingle: false,
    inDouble: false,
    escaped: false,
    current: "",
    started: false,
  };
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    const ansi = readUnquotedPolicyAnsiString(input, index, state);
    if (ansi) {
      state.current += ansi.value;
      state.started = true;
      index = ansi.end;
      continue;
    }
    if (consumeShellWordQuote(state, char, input.charAt(index + 1))) continue;
    if (!state.inDouble && hasAmbiguousLeadingIfs(input, index, state.current))
      return null;
    if (!state.inDouble && /[ \t\r\n\v\f]/u.test(char))
      return finishNormalizedLeadingWord(state.current, input.slice(index + 1));
    state.current += char;
    state.started = true;
  }
  if (state.escaped) state.current += "\\";
  return finishNormalizedLeadingWord(state.current, "");
}

/** Command supplied by a recognized wrapper, or whether it is absent or unresolved. */
export type PolicyWrapperPayload =
  { kind: "command"; command: string } | { kind: "absent" | "unresolved" };

/** How a wrapper expects operands to be rebuilt before downstream shell inspection. */
export type PolicyWordJoinMode = "text" | "argv" | "wsl-shell";

const shellControlEscapes = new Map([
  [7, "\\a"],
  [8, "\\b"],
  [9, "\\t"],
  [10, "\\n"],
  [11, "\\v"],
  [12, "\\f"],
  [13, "\\r"],
  [27, "\\E"],
]);

/** Escape nonprinting bytes using Bash's C-locale ANSI-C word spelling. */
function quotePolicyAnsiByte(byte: number): string {
  const named = shellControlEscapes.get(byte);
  if (named !== undefined) return named;
  if (byte < 32 || byte >= 127) return "\\" + byte.toString(8).padStart(3, "0");
  const char = String.fromCharCode(byte);
  return char === "\\" || char === "'" ? "\\" + char : char;
}

/** Preserve argument boundaries with the reference's C-locale printf %q spelling. */
function quotePolicyArgvWord(word: string): string {
  if (word === "") return "''";
  const bytes = Buffer.from(word, "utf8");
  if (bytes.some((byte) => byte < 32 || byte >= 127))
    return "$'" + [...bytes].map(quotePolicyAnsiByte).join("") + "'";
  return [...bytes]
    .map((byte, index) => {
      const char = String.fromCharCode(byte);
      if (/[A-Za-z0-9_@%+=:./-]/u.test(char)) return char;
      if (char === "#" && index > 0) return char;
      if (char === "~" && index > 0 && !/[:=]/u.test(word.charAt(index - 1)))
        return char;
      return "\\" + char;
    })
    .join("");
}

/**
 * Rebuild wrapper payloads; only argv mode protects every operand from shell interpretation.
 *
 * @param words - decoded operands following a recognized shell wrapper
 * @param start - offset of the first operand belonging to that wrapper
 * @param mode - whether operands represent literal argv, shell text, or WSL shell input
 * @returns command text preserving the selected wrapper's interpretation
 */
export function joinPolicyShellWords(
  words: readonly string[],
  start: number,
  mode: PolicyWordJoinMode = "text",
): string {
  return words
    .slice(start)
    .map((word) => {
      if (mode === "argv") return quotePolicyArgvWord(word);
      if (mode === "wsl-shell" && /[ \t\r\n\v\f]/u.test(word))
        return '"' + word.replaceAll('"', '\\"') + '"';
      return word;
    })
    .join(" ");
}

/** Match a decoded executable basename without splitting a quoted path that contains spaces. */
function isPolicyWrapperExecutable(
  words: readonly string[],
  name: string,
): boolean {
  const executable = words[0] ?? "";
  return executable.slice(executable.lastIndexOf("/") + 1) === name;
}

const xargsFlagOptions = new Set([
  "-0",
  "--null",
  "-r",
  "--no-run-if-empty",
  "-t",
  "--verbose",
  "-p",
  "--interactive",
  "-x",
  "--exit",
  "--show-limits",
  "-e",
  "-i",
  "-l",
  "--eof",
  "--replace",
  "--max-lines",
]);
const xargsValueOptions = new Set([
  "-a",
  "--arg-file",
  "-I",
  "-L",
  "-n",
  "-P",
  "-s",
  "-E",
  "-d",
  "--max-args",
  "--max-procs",
  "--max-chars",
  "--delimiter",
  "--process-slot-var",
]);
const xargsAttachedOption =
  /^(?:-(?:a|I|i|L|l|n|P|s|E|e|d).+|--(?:arg-file|replace|max-lines|max-args|max-procs|max-chars|eof|delimiter|process-slot-var)=.*)$/su;
const xargsTerminalOptions = new Set(["--help", "--version"]);

/** Find xargs' first operand; uncertain option arity must remain a refusal for policy callers. */
function xargsPayloadIndex(words: readonly string[]): number | "unresolved" {
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--") return index + 1;
    if (xargsFlagOptions.has(word) || xargsAttachedOption.test(word)) index++;
    else if (xargsValueOptions.has(word)) {
      if (index + 1 >= words.length) return "unresolved";
      index += 2;
    } else if (xargsTerminalOptions.has(word)) return words.length;
    else return word.startsWith("-") ? "unresolved" : index;
  }
  return index;
}

/**
 * Recover xargs' raw payload, preserving its quotes and distinguishing absent from unresolved commands.
 *
 * @param command - raw shell segment whose executable may be xargs
 * @returns the xargs child command, or absent or unresolved when it cannot be established
 */
export function stripPolicyXargsPayload(command: string): PolicyWrapperPayload {
  // Count words the way `dropFirstPolicyShellWord` skips them, or `-P $(getconf X) -n 1 rm` would leave `-n 1 rm` as the command.
  const words = splitPolicyCommandWords(command);
  if (!isPolicyWrapperExecutable(words, "xargs")) return { kind: "absent" };
  const index = xargsPayloadIndex(words);
  if (index === "unresolved") return { kind: "unresolved" };
  if (index >= words.length) return { kind: "absent" };
  let payload = command;
  for (let dropped = 0; dropped < index; dropped++)
    payload = dropFirstPolicyShellWord(payload);
  return { kind: "command", command: payload };
}

const watchValueOptions = new Set([
  "-n",
  "--interval",
  "-q",
  "--equexit",
  "-s",
  "--shotsdir",
]);
const watchFlags = new Set([
  "-b",
  "--beep",
  "-c",
  "--color",
  "-C",
  "--no-color",
  "-d",
  "--differences",
  "-e",
  "--errexit",
  "-g",
  "--chgexit",
  "-p",
  "--precise",
  "-r",
  "--no-rerun",
  "-t",
  "--no-title",
  "-w",
  "--no-wrap",
]);
const watchTerminalOptions = new Set(["-h", "--help", "-v", "--version"]);
const watchExecOptions = new Set(["-x", "--exec"]);
const watchAttachedOption =
  /^(?:-(?:n|q|s).+|--(?:interval|equexit|shotsdir|differences)=.*)$/su;

/** Return a repeated command only when its operand index exists, including quoted empty payloads. */
function finishPolicyWrapperPayload(
  words: readonly string[],
  index: number,
  mode: PolicyWordJoinMode,
): PolicyWrapperPayload {
  return index < words.length
    ? { kind: "command", command: joinPolicyShellWords(words, index, mode) }
    : { kind: "absent" };
}

/** Watch display flags and attached values consume exactly one argument. */
function isWatchSingleOption(word: string): boolean {
  return watchFlags.has(word) || watchAttachedOption.test(word);
}

/** Return watch's command from word `index` on: separate arguments after `-x`, otherwise text that a shell reads again. */
function finishPolicyWatchPayload(
  command: string,
  index: number,
  mode: PolicyWordJoinMode,
): PolicyWrapperPayload {
  const child = policyArgvAfter(command, index);
  if (child === null) return { kind: "unresolved" };
  const words = splitPolicyShellWordsAfter(command, index);
  return mode === "argv" && words.length > 0
    ? { kind: "command", command: child }
    : finishPolicyWrapperPayload(words, 0, mode);
}

/** Keep watch's explicit exec mode separate from its default shell-text interpretation. */
function readPolicyWatchPayload(
  command: string,
  words: readonly string[],
): PolicyWrapperPayload {
  let index = 1;
  let mode: PolicyWordJoinMode = "text";
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--")
      return finishPolicyWatchPayload(command, index + 1, mode);
    if (watchValueOptions.has(word)) {
      if (index + 1 >= words.length) return { kind: "unresolved" };
      index += 2;
    } else if (isWatchSingleOption(word)) index++;
    else if (watchExecOptions.has(word)) {
      mode = "argv";
      index++;
    } else if (watchTerminalOptions.has(word)) return { kind: "absent" };
    else if (word.startsWith("-")) return { kind: "unresolved" };
    else return finishPolicyWatchPayload(command, index, mode);
  }
  return { kind: "absent" };
}

/**
 * Extract watch's repeated action; unresolved options must retain their policy refusal.
 *
 * @param command - raw segment that may wrap a repeated command with watch
 * @returns the repeated command or its absent or unresolved result
 */
export function stripPolicyWatchPayload(command: string): PolicyWrapperPayload {
  const words = splitPolicyCommandWords(command);
  const executable = words[0] ?? "";
  if (executable.slice(executable.lastIndexOf("/") + 1) !== "watch")
    return { kind: "absent" };
  return readPolicyWatchPayload(command, words);
}

const parallelValueOptions = new Set([
  "-j",
  "--jobs",
  "-S",
  "--sshlogin",
  "--sshloginfile",
  "--results",
  "--joblog",
  "--timeout",
  "--delay",
  "--retries",
  "--workdir",
  "--halt",
  "--tagstring",
]);
const parallelFlags = new Set([
  "--bar",
  "--eta",
  "--keep-order",
  "-k",
  "--line-buffer",
  "--ungroup",
  "--dry-run",
  "--tag",
  "--will-cite",
]);
const parallelAttachedOption =
  /^(?:-(?:j|S).+|--(?:jobs|sshlogin|sshloginfile|results|joblog|timeout|delay|retries|workdir|halt|tagstring)=.*)$/su;

/** Parallel flags and attached values consume one argument without hiding the executable action. */
function isParallelSingleOption(word: string): boolean {
  return parallelFlags.has(word) || parallelAttachedOption.test(word);
}

/**
 * Extract GNU parallel's shell-text payload while refusing uncertain option arity.
 *
 * @param command - raw segment that may contain GNU parallel's action
 * @returns the literal action, or absent or unresolved when its options do not establish it
 */
export function stripPolicyParallelPayload(
  command: string,
): PolicyWrapperPayload {
  const words = splitPolicyCommandWords(command);
  if (!isPolicyWrapperExecutable(words, "parallel")) return { kind: "absent" };
  /**
   * Read everything after parallel's own options as the action it runs.
   *
   * @param count - leading words to skip: parallel, its options and any `--`
   * @returns the action as shell text, or absent when no words remain
   */
  const payloadAfter = (count: number): PolicyWrapperPayload =>
    finishPolicyWrapperPayload(
      splitPolicyShellWordsAfter(command, count),
      0,
      "text",
    );
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--") return payloadAfter(index + 1);
    if (parallelValueOptions.has(word)) {
      if (index + 1 >= words.length) return { kind: "unresolved" };
      index += 2;
    } else if (isParallelSingleOption(word)) index++;
    else if (xargsTerminalOptions.has(word)) return { kind: "absent" };
    else if (word.startsWith("-")) return { kind: "unresolved" };
    else return payloadAfter(index);
  }
  return { kind: "absent" };
}
