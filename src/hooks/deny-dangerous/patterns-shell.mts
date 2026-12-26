/**
 * Checks patterns in shell commands an agent proposes to run.
 *
 * Use when a command could delete files, run a script, or send instructions to another tool.
 * The policy uses these classifications to explain when a command needs manual review.
 */
import { asciiLowerCase, type PolicyDenial } from "../policy-input.mjs";
import type { PolicySegmentEvaluator } from "../policy-substitutions.mjs";
import {
  isUnredirectedUnpipedPolicyReadOnly,
  normalizePolicyCommandCandidate,
  stripLeadingPolicyShellRedirections,
  stripPolicyShellRedirections,
} from "../policy-syntax.mjs";
import {
  isPolicyTemporaryPath,
  resolvePolicyTemporaryPath,
  splitPolicyCommandSegments,
  splitPolicyTopLevelPipelineStages,
  type PolicySegmentContext,
} from "../policy-segments.mjs";
import {
  dropFirstPolicyShellWord,
  firstPolicyWordBase,
  splitPolicyShellWords,
  splitIfs,
  stripPolicyXargsPayload,
  stripPolicyShellQuotesForPathScan,
} from "../policy-words.mjs";

/**
 * Require rm's basename and a recursive option, preserving the reference's short bundles.
 *
 * @param command - normalized shell command before recursive flag inspection
 * @returns true when rm has a recursive option in its arguments
 */
export function rmHasRecursive(command: string): boolean {
  if (firstPolicyWordBase(command) !== "rm") return false;
  return (
    /(^|[ \t\r\n\v\f])--recursive([ \t\r\n\v\f]|$)/u.test(command) ||
    /(^|[ \t\r\n\v\f])-[^- \t\r\n\v\f]*[rR][^ \t\r\n\v\f]*([ \t\r\n\v\f]|$)/u.test(
      command,
    )
  );
}

/** Folder names that hold generated output or temporary work. `bin`, `logs` and `views` are left out: people keep real files there. */
const disposableDirectories = new Set(
  (
    "node_modules vendor target dist out build coverage __pycache__ cache .cache .next .nuxt .turbo .venv venv .tox " +
    ".pytest_cache .mypy_cache .ruff_cache .gradle .terraform .svelte-kit .output .angular .parcel-cache .vite " +
    ".nyc_output test-results playwright-report storybook-static Pods DerivedData obj tmp scratchpad"
  ).split(" "),
);

/**
 * Allow a recursive delete only below a temporary folder or inside generated output, e.g. `/tmp/work` or `packages/app/dist`.
 *
 * @param target - decoded deletion operand
 * @returns true only for a literal target covered by the cleanup rule
 */
function cleanupTargetIsScoped(target: string): boolean {
  if (!target || /[$\x60*?\[]/u.test(target)) return false;
  if (/\{[^]*(?:,|\.\.)[^]*\}/u.test(target)) return false;
  if (/\/\.\.?\//u.test("/" + target + "/")) return false;
  if (isPolicyTemporaryPath(target)) return true;
  if (/^(?:\/|~|[A-Za-z]:[/\\])/u.test(target)) return false;
  const parts = target.split("/");
  return (
    !/(?:^|\/)\.git(?:\/|$)/iu.test(target) &&
    parts.some((part) => disposableDirectories.has(part))
  );
}

/**
 * Judge cleanup targets, ignoring redirections; wildcard spellings require manual review rather than filesystem expansion.
 *
 * @param command - recursive rm candidate with its original argument boundaries
 * @param paths - variables that can only hold a path below a temporary folder; any other variable is refused
 * @returns true when every target can be admitted as scoped cleanup
 */
export function rmIsSafelyScoped(
  command: string,
  paths?: ReadonlyMap<string, string>,
): boolean {
  const targets = stripPolicyShellRedirections(
    dropFirstPolicyShellWord(command),
  )?.replace(/^[ \t\r\n\v\f]+|[ \t\r\n\v\f]+$/gu, "");
  if (!targets) return false;
  for (const word of targets.split(/[ \t\n]+/u)) {
    let target = stripPolicyShellQuotesForPathScan(
      resolvePolicyTemporaryPath(word, paths),
    );
    if (target.startsWith("-")) continue;
    target = target.replace(/^\.\//u, "").replace(/\/+$/u, "");
    if (!cleanupTargetIsScoped(target)) return false;
  }
  return true;
}

const shellNames = new Set([
  "bash",
  "sh",
  "dash",
  "zsh",
  "ksh",
  "ksh93",
  "mksh",
  "ash",
  "yash",
]);
const interpreterNames = new Set(["python", "python3", "node", "perl", "ruby"]);
const localDataSources = new Set([
  "cat",
  "tac",
  "head",
  "tail",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "sort",
  "uniq",
  "cut",
  "tr",
  "wc",
  "nl",
  "jq",
  "yq",
  "column",
  "paste",
  "comm",
  "join",
  "printf",
  "echo",
]);

/**
 * Share the POSIX shell list between pipeline detection and explicit script-file checks.
 *
 * @param name - normalized executable basename
 * @returns true for a shell covered by POSIX checks
 */
export function isShellName(name: string): boolean {
  return shellNames.has(name);
}

/**
 * Recognize supported shell executables, including BusyBox's sh and ash applets.
 *
 * @param command - normalized stage before pipeline consumer classification
 * @returns true for a supported shell invocation, including a recognized BusyBox applet
 */
export function isShellCommand(command: string): boolean {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return false;
  const base = firstPolicyWordBase(normalized);
  if (base !== "busybox") return isShellName(base);
  const applet = normalized
    .replace(/^[ \t\r\n\v\f]+/u, "")
    .split(/[ \t\r\n\v\f]+/u)[1];
  return applet === "sh" || applet === "ash";
}

/**
 * Identify the interpreter set whose pipeline input needs a program-versus-data decision.
 *
 * @param command - candidate pipeline consumer and its arguments
 * @returns true for an interpreter whose stdin role needs inspection
 */
export function isInterpreterCommand(command: string): boolean {
  const normalized = normalizePolicyCommandCandidate(command);
  return (
    normalized !== null && interpreterNames.has(firstPolicyWordBase(normalized))
  );
}

/**
 * Identify known local data producers; unknown or network programs do not establish local input.
 *
 * @param command - upstream stage that provides input to a shell or interpreter
 * @returns true when the source is a known local data producer
 */
export function isLocalDataPipeSource(command: string): boolean {
  const normalized = normalizePolicyCommandCandidate(command);
  return (
    normalized !== null && localDataSources.has(firstPolicyWordBase(normalized))
  );
}

/**
 * Reject stdin/device programs and unresolved leading expansions before allowing a script operand.
 *
 * @param word - script operand after interpreter option parsing
 * @returns true for an explicit file operand whose source can be inspected
 */
export function scriptFileWordIsSafe(word: string): boolean {
  const path = stripPolicyShellQuotesForPathScan(word).replace(/\n+$/u, "");
  if (path === "-" || /^(?:\/dev\/|\/proc\/|[$\x60])/u.test(path)) return false;
  return path.includes("/") || /\.(?:py|js|mjs|cjs|rb|pl|ts)$/u.test(path);
}

/**
 * Account for a startup option before assuming the next word is a script path.
 *
 * @param words - decoded shell argv
 * @param index - current option offset
 * @param word - word selected at that offset
 * @returns the offset after the option, or null when the startup file cannot be admitted
 */
function shellStartupOptionEnd(
  words: readonly string[],
  index: number,
  word: string,
): number | null {
  if (word === "--init-file" || word === "--rcfile")
    return scriptFileWordIsSafe(words[index + 1] ?? "") ? index + 2 : null;
  if (/^--(?:init-file|rcfile)=/u.test(word))
    return scriptFileWordIsSafe(word.slice(word.indexOf("=") + 1))
      ? index + 1
      : null;
  return index;
}

/**
 * Locate the shell script only after ruling out inline and stdin programs.
 *
 * @param words - decoded shell argv with its executable at the start
 * @returns the script operand index, or null when no explicit file can be identified
 */
function shellScriptWordIndex(words: readonly string[]): number | null {
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (/^(?:-[^-]*c|-s)/u.test(word)) return null;
    if (word === "--") return index + 1;
    const afterStartup = shellStartupOptionEnd(words, index, word);
    if (afterStartup === null) return null;
    if (afterStartup !== index) index = afterStartup;
    else if (/^-[Oo]$/u.test(word)) index += 2;
    else if (word.startsWith("-")) index++;
    else break;
  }
  return index;
}

/**
 * Require an explicit script operand after shell options; stdin and inline programs stay untrusted.
 *
 * @param command - candidate shell command receiving pipeline input
 * @returns true when an explicit accepted script supplies the program
 */
export function isScriptFileShellCommand(command: string): boolean {
  const words = splitPolicyShellWords(command);
  const executable = words[0] ?? "";
  if (
    words.length < 2 ||
    !isShellName(executable.slice(executable.lastIndexOf("/") + 1))
  )
    return false;
  const index = shellScriptWordIndex(words);
  return (
    index !== null &&
    index < words.length &&
    scriptFileWordIsSafe(words[index] ?? "")
  );
}

const downloaderNames = new Set(["curl", "wget", "fetch", "http"]);

/**
 * Mark network producers whose output must not become a downstream program.
 *
 * @param command - upstream stage before downstream program checks
 * @returns true for a known network downloader
 */
export function isDownloaderPipeSource(command: string): boolean {
  const normalized = normalizePolicyCommandCandidate(command);
  return (
    normalized !== null && downloaderNames.has(firstPolicyWordBase(normalized))
  );
}

/** Programs that only hash or compare what they read, so a download cannot run through them. */
const digestNames = new Set([
  "sha1sum",
  "sha224sum",
  "sha256sum",
  "sha384sum",
  "sha512sum",
  "shasum",
  "md5sum",
  "cksum",
  "cmp",
]);

/**
 * Keep download display/transform consumers on the same allowlist as local data producers, plus checksum and compare tools.
 *
 * @param command - downstream stage receiving downloader output
 * @returns true when it is an allowed data-only consumer; a checksum tool given by path could be any program, so it is refused
 */
export function isInertDownloadPipeConsumer(command: string): boolean {
  return (
    isLocalDataPipeSource(command) ||
    digestNames.has(normalizedProgramWords(command)[0] ?? "")
  );
}

/**
 * Catch a download that the stage's own program name does not show, e.g. `bash -c 'curl …' | node x.js`.
 *
 * @param stage - upstream stage that is not itself a recognized downloader
 * @returns true when the stage names a downloader anywhere, runs a program held in a variable, or only closes a group or loop
 */
function mayHideDownload(stage: string): boolean {
  if (isLocalDataPipeSource(stage)) return false;
  // Groups are split at `;`, so `do curl …; done | node x.js` arrives here as only `done`, with the download already cut off.
  const closesEarlierGroup =
    /^[ \t\r\n\v\f]*(?:\}|(?:done|fi|esac)(?![A-Za-z0-9_-]))/u.test(stage) ||
    stage.split(")").length > stage.split("(").length;
  const programIsUnknown = (normalizedProgramWords(stage)[0] ?? "$").startsWith(
    "$",
  );
  return (
    closesEarlierGroup ||
    programIsUnknown ||
    stage
      .split(/[ \t\r\n\v\f(){}'"\x60;|&/]+/u)
      .some((word) => downloaderNames.has(word.replace(/\.exe$/iu, "")))
  );
}

/**
 * Keep unresolved executable normalization out of interpreter option matching.
 *
 * @param command - raw stage that may contain interpreter wrappers
 * @returns decoded program words, or an empty list if normalization cannot establish them
 */
function normalizedProgramWords(command: string): string[] {
  const normalized = normalizePolicyCommandCandidate(command);
  return normalized === null ? [] : splitPolicyShellWords(normalized);
}

/** Standalone flags whose next argument is the program, as `interpreter:flag`; Perl's `-c` only checks syntax, so it is not one. */
const inlineProgramFlag =
  /^(?:python3?:-c|node:(?:-e|--eval)|perl:-e|ruby:-e)$/u;

/**
 * Preserve the reference's exact standalone inline flags, including flags after other operands.
 *
 * @param command - normalized interpreter invocation to check for inline flags
 * @returns true when an argument selects an inline program
 */
export function isInlineInterpreterCommand(command: string): boolean {
  const words = normalizedProgramWords(command);
  const executable = words[0] ?? "";
  const base = executable.slice(executable.lastIndexOf("/") + 1);
  return words
    .slice(1)
    .some((word) => inlineProgramFlag.test(base + ":" + word));
}

/** How far the interpreter scan can advance before it may identify a script operand. */
export type InterpreterOptionAction =
  "reject" | "stop" | "positional" | "skip_next" | "skip";

/** Per-interpreter patterns that classify option arity and select or reject inline execution. */
interface InterpreterOptions {
  inline: RegExp;
  values: ReadonlySet<string>;
  attached: RegExp;
  flags: RegExp;
}

const pythonOptions: InterpreterOptions = {
  inline: /^-[cm]/u,
  values: new Set(["-W", "-X", "--check-hash-based-pycs"]),
  attached: /^-[WX][^]/u,
  flags: /^(?:--help|--version|-h|-V|-[bBdEhiIOqRsSuvVx]+)$/u,
};
const nodeOptions: InterpreterOptions = {
  inline: /^(?:-[ep]|--(?:eval|print)(?:=|$))/u,
  values: new Set([
    "-r",
    "--require",
    "--import",
    "--loader",
    "--experimental-loader",
    "--input-type",
    "--conditions",
    "-C",
    "--env-file",
    "--env-file-if-exists",
    "--inspect-port",
    "--icu-data-dir",
    "--openssl-config",
    "--redirect-warnings",
    "--diagnostic-dir",
    "--cpu-prof-dir",
    "--heap-prof-dir",
    "--snapshot-blob",
    "--test-reporter",
    "--test-name-pattern",
  ]),
  attached: /^-[rC][^]/u,
  flags:
    /^(?:--help|--version|-h|-v|--check|--watch|--test|--inspect|--inspect-brk|--(?:trace|experimental|no)-[^]*|--throw-deprecation|--enable-source-maps|--preserve-symlinks|--preserve-symlinks-main|--prof|--zero-fill-buffers)$/u,
};
const interpreterOptions = new Map<string, InterpreterOptions>([
  ["python", pythonOptions],
  ["python3", pythonOptions],
  ["node", nodeOptions],
  [
    "perl",
    {
      inline: /^-[eE]/u,
      values: new Set(["-I", "-M", "-m"]),
      attached: /^-[IMm][^]/u,
      flags: /^(?:-c|-w|-d|-T|-U|-W|-X|-v|--help|--version)$/u,
    },
  ],
  [
    "ruby",
    {
      inline: /^-e/u,
      values: new Set([
        "-I",
        "-r",
        "-E",
        "-K",
        "--encoding",
        "--external-encoding",
        "--internal-encoding",
      ]),
      attached: /^-[IrEK][^]/u,
      flags: /^(?:-c|-w|-d|-v|--help|--version)$/u,
    },
  ],
]);

/**
 * Recognize interpreter options whose values do not consume the next argument.
 *
 * @param options - option grammar for the current interpreter
 * @param word - argument being inspected before the script
 * @returns true when this option occupies only its current word
 */
function isSingleWordInterpreterOption(
  options: InterpreterOptions,
  word: string,
): boolean {
  return (
    options.attached.test(word) ||
    (word.startsWith("--") && word.includes("=")) ||
    options.flags.test(word)
  );
}

/**
 * Classify option arity before deciding which interpreter operand names the script.
 *
 * @param base - normalized interpreter basename
 * @param word - current argument before the script operand
 * @returns whether to consume just this word, consume another, stop, reject, or treat it as positional
 */
export function interpreterOptionAction(
  base: string,
  word: string,
): InterpreterOptionAction {
  if (word === "--") return "stop";
  if (!word.startsWith("-") || word.length < 2) return "positional";
  const options = interpreterOptions.get(base);
  if (!options || options.inline.test(word)) return "reject";
  if (options.values.has(word)) return "skip_next";
  if (isSingleWordInterpreterOption(options, word)) return "skip";
  return "reject";
}

/**
 * Locate an explicit interpreter script without mistaking option values or inline code for it.
 *
 * @param command - interpreter candidate before stdin role classification
 * @returns true when the explicit program operand is a safe script file
 */
export function isScriptFileInterpreterCommand(command: string): boolean {
  const words = normalizedProgramWords(command);
  const executable = words[0] ?? "";
  const base = executable.slice(executable.lastIndexOf("/") + 1);
  if (!interpreterNames.has(base)) return false;
  let optionsDone = false;
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    const action = optionsDone
      ? "positional"
      : interpreterOptionAction(base, word);
    if (action === "stop") optionsDone = true;
    else if (action === "skip_next") index++;
    else if (action === "reject") return false;
    else if (action === "positional") return scriptFileWordIsSafe(word);
  }
  return false;
}

/**
 * Read one inline program argument, retaining adjacent quote fragments and quoted empty programs.
 *
 * @param segment - shell segment with raw quote boundaries
 * @param flagMatch - match locating the standalone inline program flag
 * @returns decoded inline argument, including quoted fragments that form one program
 */
export function inlineInterpreterProgram(
  segment: string,
  flagMatch: string,
): string {
  const index = segment.indexOf(flagMatch);
  const program = segment
    .slice(index < 0 ? 0 : index + flagMatch.length)
    .replace(/^[ \t\r\n\v\f]+/u, "");
  return (splitPolicyShellWords("_" + program)[0] ?? "_").slice(1);
}

/** Tracks one quoted inline fragment and which parts remain visible to execution checks. */
interface InlineQuoteState {
  visible: string;
  quoted: string;
  quote: string;
  escaped: boolean;
  keepQuoted: boolean;
}

/**
 * Keep quoted fragments that still carry executable interpolation.
 *
 * @param state - scan state with the pending quote and visible code
 * @param interpolation - interpreter-specific expression marker when applicable
 * @returns nothing after the quote is committed or masked
 */
function closeInlineQuote(
  state: InlineQuoteState,
  interpolation: RegExp | null,
): void {
  const interpolates = state.quote === '"' && interpolation?.test(state.quoted);
  state.visible += state.keepQuoted || interpolates ? state.quoted : " ";
  state.quote = "";
  state.quoted = "";
}

/**
 * Track escaped characters before recognizing the end of an inline quote.
 *
 * @param state - active quote and escape state
 * @param char - next character from the inline program
 * @param interpolation - interpreter-specific rule for retaining a completed quote
 * @returns nothing after advancing the current fragment
 */
function appendInlineQuotedCharacter(
  state: InlineQuoteState,
  char: string,
  interpolation: RegExp | null,
): void {
  state.quoted += char;
  if (state.escaped) state.escaped = false;
  else if (char === "\\") state.escaped = true;
  else if (char === state.quote) closeInlineQuote(state, interpolation);
}

const inlineQuoting = new Map([
  [
    "perl",
    {
      operator: /(^|[^A-Za-z0-9_$@%&])qx[ \t\r\n\v\f]*$/u,
      interpolation: /[@$]\{/u,
    },
  ],
  ["ruby", { operator: /(^|[^A-Za-z0-9_])%x$/u, interpolation: /#\{/u }],
]);

/**
 * Hide complete ordinary strings but retain executable quoting, interpolation and unfinished text.
 *
 * @param program - literal inline interpreter text
 * @param interpreter - language whose quote and interpolation rules apply
 * @returns scan text with inert completed strings masked
 */
export function inlineProgramVisibleCode(
  program: string,
  interpreter = "",
): string {
  const quoting = inlineQuoting.get(interpreter);
  const state: InlineQuoteState = {
    visible: "",
    quoted: "",
    quote: "",
    escaped: false,
    keepQuoted: false,
  };
  for (const char of program) {
    if (state.quote)
      appendInlineQuotedCharacter(state, char, quoting?.interpolation ?? null);
    else if (char === '"' || char === "'") {
      state.quote = char;
      state.quoted = char;
      state.keepQuoted = quoting?.operator.test(state.visible) ?? false;
    } else state.visible += char;
  }
  return state.visible + state.quoted;
}

const shellExecutionPrimitive =
  /(os\.system|os\.popen|os\.exec|os\.spawn|pty\.spawn|child_process|system[ \t\r\n\v\f]*\(|(^|[^A-Za-z0-9_.])exec[ \t\r\n\v\f]*\(|popen|shell_exec)/u;
const interpreterExecutionPatterns = new Map<
  string,
  { module?: RegExp; bare?: RegExp; delimiter?: RegExp; pipe?: RegExp }
>([
  ["python", { module: /subprocess/u }],
  ["python2", { module: /subprocess/u }],
  ["python3", { module: /subprocess/u }],
  ["node", { module: /Deno\.(Command|run)/u }],
  ["nodejs", { module: /Deno\.(Command|run)/u }],
  ["deno", { module: /Deno\.(Command|run)/u }],
  [
    "perl",
    {
      bare: /(^|[^A-Za-z0-9_$@%&:>\-])(system|exec|readpipe)([ \t\r\n\v\f]|\(|$)/u,
      delimiter:
        /(^|[^A-Za-z0-9_$@%&])qx[ \t\r\n\v\f]*[^A-Za-z0-9_ \t\r\n\v\f]/u,
      pipe: /open[ \t\r\n\v\f]*\([^)]*[|]/u,
    },
  ],
  [
    "ruby",
    {
      bare: /(^|[^A-Za-z0-9_$@:\-])(system|exec|spawn)([ \t\r\n\v\f]|\(|$)/u,
      module: /Open3/u,
      delimiter: /(^|[^A-Za-z0-9_])%x[^A-Za-z0-9_ \t\r\n\v\f]/u,
    },
  ],
  [
    "php",
    {
      bare: /(^|[^A-Za-z0-9_$>])(passthru|proc_open|pcntl_exec)[ \t\r\n\v\f]*\(/u,
    },
  ],
]);

/** Check a syntax form only when the interpreter defines a pattern for it. Other configured forms can still match. */
function matchesOptionalExecutionPattern(
  pattern: RegExp | undefined,
  input: string,
): boolean {
  return pattern === undefined ? false : pattern.test(input);
}

/**
 * Detect command-launching APIs while retaining interpreter-specific quoting and regex controls.
 *
 * @param interpreter - normalized interpreter basename selecting execution patterns
 * @param segment - complete shell stage for its interpreter and argument context
 * @param program - decoded inline program to inspect
 * @returns true when the program contains a recognized command-launching call
 */
export function inlineProgramExecutesCommands(
  interpreter: string,
  segment: string,
  program: string,
): boolean {
  if (shellExecutionPrimitive.test(segment)) return true;
  const patterns = interpreterExecutionPatterns.get(interpreter);
  if (!patterns) return false;
  const visible = inlineProgramVisibleCode(program, interpreter);
  return (
    matchesOptionalExecutionPattern(patterns.module, segment) ||
    matchesOptionalExecutionPattern(patterns.bare, visible) ||
    matchesOptionalExecutionPattern(patterns.delimiter, visible) ||
    matchesOptionalExecutionPattern(patterns.pipe, program) ||
    (["perl", "ruby", "php"].includes(interpreter) && segment.includes("`"))
  );
}

/** Arguments that make an interpreter run its input, as `interpreter:argument`: `-`, a stdin device or an interactive flag. */
const pipedProgramArgument =
  /^(?:[^:]*:(?:-|(?:--[^=]*=|-[A-Za-z])?\/+(?:dev\/+(?:stdin|fd)|proc)(?:\/[^]*)?)|python3?:-[bBdEhIOqRsSuvVx]*i[bBdEhiIOqRsSuvVx]*|node:(?:-i|--interactive))$/u;

/**
 * Catch an interpreter that runs piped text although its arguments also hold a program, e.g. `python3 - -c x` or `python3 -i app.py`.
 *
 * @param command - interpreter invocation receiving pipeline input
 * @returns true when such an argument comes before the program; after it, `-` belongs to the program, e.g. `python3 app.py -`
 */
function runsPipedText(command: string): boolean {
  const words = normalizedProgramWords(command);
  const executable = words[0] ?? "";
  const base = executable.slice(executable.lastIndexOf("/") + 1);
  let isOptionOperand = false;
  for (const word of words.slice(1)) {
    if (pipedProgramArgument.test(base + ":" + word)) return true;
    const action = interpreterOptionAction(base, word);
    const startsProgram =
      action === "positional" || inlineProgramFlag.test(base + ":" + word);
    if (startsProgram && !isOptionOperand) return false;
    isOptionOperand = !isOptionOperand && action === "skip_next";
  }
  return false;
}

/**
 * Only explicit inline programs and checked script operands establish that stdin is data.
 *
 * @param command - consumer command whose program source is under inspection
 * @returns true when the program comes only from inspected inline text or an accepted script file
 */
export function interpreterTreatsStdinAsData(command: string): boolean {
  return (
    !runsPipedText(command) &&
    (isInlineInterpreterCommand(command) ||
      isScriptFileInterpreterCommand(command))
  );
}

/**
 * Remove SQL string data inside double-quoted shell arguments without hiding outer command text.
 *
 * @param input - raw shell segment that may contain SQL inside double quotes
 * @returns the command view with recognized SQL literal content masked
 */
export function stripSqlLiteralsInsideDoubleQuotes(input: string): string {
  let output = "";
  let inDouble = false;
  let escaped = false;
  for (let index = 0; index < input.length; index++) {
    const char = input.charAt(index);
    if (escaped) {
      output += char;
      escaped = false;
    } else if (char === "\\") {
      output += char;
      escaped = true;
    } else if (char === '"') {
      output += char;
      inDouble = !inDouble;
    } else if (inDouble && char === "'") {
      output += "''";
      index++;
      while (index < input.length && input.charAt(index) !== "'") index++;
    } else output += char;
  }
  return output;
}

/**
 * A top-level download followed by a shell script leaves no inspection step.
 *
 * @param input - whole shell chain before individual stages are inspected
 * @param depth - current nesting depth, with the provider command at zero
 * @returns a download-then-execute refusal or null when this check has no objection
 */
export function checkCommandChainPolicy(
  input: string,
  depth = 0,
): string | null {
  const download = /(^|[ \t\r\n\v\f])(curl|wget|fetch|http)([ \t\r\n\v\f]|$)/u;
  const execute =
    /(;|&&|\|\|)[ \t\r\n\v\f]*([^ \t\r\n\v\f;&|]*\/)?(bash|dash|zsh|ksh93|ksh|mksh|ash|yash|sh)[ \t\r\n\v\f]+[^ \t\r\n\v\f&|;]+/u;
  return depth === 0 && download.test(input) && execute.test(input)
    ? "Download-then-execute (curl/wget ... && bash file). Inspect the downloaded file before running it."
    : null;
}

/**
 * Retain legacy stage splitting without treating logical OR as a pipe.
 *
 * @param unquoted - shell text whose quoted spans have already been removed
 * @returns candidate pipeline stages in source order
 */
function legacyPipelineParts(unquoted: string): string[] {
  return splitIfs(unquoted.replaceAll("||", "__GOAT_OR__"), "|");
}

/**
 * Carry the known producer and input kind into consumer checks.
 *
 * @param current - downstream stage under inspection
 * @param sawDownload - whether its input was produced by a known download
 * @param explicitLocalInput - whether the producer established an allowed local data source
 * @param hiddenDownload - whether an upstream stage could contain a download that its program name does not show
 * @returns the downstream refusal, or null when this consumer is admitted
 */
function checkPipelineConsumer(
  current: string,
  sawDownload: boolean,
  explicitLocalInput: boolean,
  hiddenDownload: boolean,
): string | null {
  if (sawDownload && !isInertDownloadPipeConsumer(current))
    return "Downloaded content reaches an executable or unknown pipeline consumer. Save and inspect it before running it.";
  if (isShellCommand(current))
    return explicitLocalInput && isScriptFileShellCommand(current)
      ? null
      : "Pipe to shell. Download or inspect first, then run; to feed a local script, redirect from a file (cmd < file) instead of piping.";
  if (isInterpreterCommand(current))
    return !hiddenDownload && interpreterTreatsStdinAsData(current)
      ? null
      : "Pipe to interpreter. Download or inspect first, then run; to feed local data to inline interpreter code, redirect from a file (cmd < file) instead of piping.";
  return null;
}

/** Track download provenance through every filter before allowing a script or interpreter consumer. */
function checkPipelineParts(
  parts: readonly string[],
  depth: number,
): string | null {
  let sawDownload = false;
  let allLocal = true;
  let hiddenDownload = false;
  for (let index = 1; index < parts.length; index++) {
    const previous = parts[index - 1] ?? "";
    const current = parts[index] ?? "";
    sawDownload ||= isDownloaderPipeSource(previous);
    allLocal &&= isLocalDataPipeSource(previous);
    hiddenDownload ||= mayHideDownload(previous);
    const explicitLocalInput = depth === 0 && !sawDownload && allLocal;
    const reason = checkPipelineConsumer(
      current,
      sawDownload,
      explicitLocalInput,
      hiddenDownload,
    );
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Check actual pipeline stages under the selected shell's quoting rules; separate command lists do not share input.
 *
 * @param command - original command with real pipeline and quoting boundaries
 * @param depth - nesting level used for the current policy pass
 * @param host - shell grammar used to identify stages
 * @returns the first consumer refusal, or null when none is found
 */
export function checkPipelineShellConsumers(
  command: string,
  depth = 0,
  host = "",
): string | null {
  const commands = splitPolicyCommandSegments(command, host);
  if (commands.kind === "unresolved") return syntaxRefusal;
  for (const segment of commands.segments) {
    const pipeline = splitPolicyTopLevelPipelineStages(segment, host);
    if (pipeline.kind === "unresolved") return syntaxRefusal;
    if (!pipeline.segments[0]?.trim()) continue;
    const reason = checkPipelineParts(pipeline.segments, depth);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Recursive rm driven by xargs hides its actual targets from command-text inspection.
 *
 * @param command - stage that may drive rm through xargs
 * @returns a refusal for unresolved recursive deletion targets, or null
 */
export function checkXargsDestructivePayload(command: string): string | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const payload = stripPolicyXargsPayload(normalized);
  return payload.kind === "command" && rmHasRecursive(payload.command)
    ? "xargs feeding rm -r hides recursive deletion targets. Review the input list and run manually."
    : null;
}

/**
 * Inspect each legacy pipeline stage for xargs-driven recursive deletion.
 *
 * @param unquoted - command text projected into the legacy unquoted stage view
 * @returns the first xargs-driven deletion refusal, or null
 */
export function checkPipelineXargsDestructivePayloads(
  unquoted: string,
): string | null {
  for (const part of legacyPipelineParts(unquoted)) {
    const reason = checkXargsDestructivePayload(part);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Expose the program after leading redirects while retaining a normalization failure.
 *
 * @param stage - one top-level pipeline stage
 * @returns normalized executable text, or null when its stage remains unresolved
 */
function normalizedStageWithoutRedirections(stage: string): string | null {
  let normalized = normalizePolicyCommandCandidate(stage);
  while (normalized !== null) {
    const stripped = stripLeadingPolicyShellRedirections(normalized);
    if (stripped.kind !== "command") break;
    normalized = normalizePolicyCommandCandidate(stripped.command);
  }
  return normalized;
}

/**
 * Detect shell eval in real pipeline stages; null preserves unresolved parsing for the evaluator.
 *
 * @param command - original pipeline whose top-level stages must be inspected
 * @param host - shell grammar that owns its stage boundaries
 * @returns whether a stage evaluates shell code, or null when the pipeline could not be split
 */
export function pipelineContainsShellEvalStage(
  command: string,
  host = "",
): boolean | null {
  const split = splitPolicyTopLevelPipelineStages(command, host);
  if (split.kind === "unresolved") return null;
  for (const stage of split.segments) {
    const normalized = normalizedStageWithoutRedirections(stage);
    if (normalized === null) return null;
    if (firstPolicyWordBase(normalized) === "eval") return true;
  }
  return false;
}

/** What find's actions do: an `-exec` payload the policy denied, a deletion, or nothing destructive. */
export type FindActionInspection =
  | { kind: "denied"; denial: PolicyDenial }
  | { kind: "destructive" }
  | { kind: "clean" };

/** Return find's argv after wrapper normalization; any other command, including an unresolved one, returns null. */
function normalizedFindWords(command: string): string[] | null {
  const normalized = (normalizePolicyCommandCandidate(command) ?? "").replace(
    /\n+$/u,
    "",
  );
  return firstPolicyWordBase(normalized) === "find"
    ? splitPolicyShellWords(normalized)
    : null;
}

/** Collect one `-exec`/`-execdir` payload up to find's `;` or `+` terminator, returning the terminator's index. */
function findExecPayload(
  words: readonly string[],
  start: number,
): { command: string; end: number } {
  let end = start;
  const payload: string[] = [];
  while (end < words.length && words[end] !== ";" && words[end] !== "+")
    payload.push(words[end++] ?? "");
  return { command: payload.join(" "), end };
}

/**
 * Walk find's actions in order: `-delete` is destructive, and every `-exec`/`-execdir` payload first gets its own complete
 * verdict, e.g. `find . -exec git push \;` is judged on `git push`, then a recursive `rm` payload counts as deletion.
 *
 * @param command - the segment text; only a command whose normalized first word is `find` is inspected
 * @param depth - the nesting depth of `command`; payloads are evaluated at depth + 1
 * @param evaluate - the complete segment policy for each nonempty payload
 * @returns the first nested denial, `destructive` for a deletion action, or `clean`
 */
export async function findHasDestructiveAction(
  command: string,
  depth: number,
  evaluate: PolicySegmentEvaluator,
): Promise<FindActionInspection> {
  const words = normalizedFindWords(command);
  if (words === null) return { kind: "clean" };
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "-delete") return { kind: "destructive" };
    if (word !== "-exec" && word !== "-execdir") {
      index++;
      continue;
    }
    const payload = findExecPayload(words, index + 1);
    index = payload.end;
    const denial =
      payload.command === ""
        ? null
        : await evaluate(payload.command, depth + 1);
    if (denial !== null) return { kind: "denied", denial };
    if (rmHasRecursive(payload.command)) return { kind: "destructive" };
  }
  return { kind: "clean" };
}

const syntaxRefusal =
  "Cannot inspect command syntax; use a literal executable and supported wrapper options.";
const chmodCommand = /(?:^|[ \t\n\v\f\r])chmod(?:[ \t\n\v\f\r]|$)/u;
const chmodWorldWritable =
  /chmod[ \t\n\v\f\r]+(?:[^;&|]*[ \t\n\v\f\r])?0?777(?:[ \t\n\v\f\r]|$)/u;
const mkfsCommand =
  /(?:^|[ \t\n\v\f\r])mkfs(?:\.[^ \t\n\v\f\r]*)?(?:[ \t\n\v\f\r]|$)/u;
const ddCommand = /(?:^|[ \t\n\v\f\r])dd(?:[ \t\n\v\f\r]|$)/u;
const ddDeviceTarget = /(?:^|[ \t\n\v\f\r])of=\/dev\/([^ \t\n\v\f\r]+)/u;
const lockfileRedirect =
  /(?:>|>>)[ \t\n\v\f\r]*["']?(?:[^ \t\n\v\f\r<>|;&"']*\/)*(?:package-lock\.json|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|yarn\.lock)["']?(?:[ \t\n\v\f\r|;&]|$)/u;
const lockfileToolWrite =
  /(?:^|[ \t\n\v\f\r])(?:[^ \t\n\v\f\r]*\/)?(?:tee|sed[ \t\n\v\f\r]+-i)[ \t\n\v\f\r]+.*(?:package-lock\.json|pnpm-lock\.yaml|composer\.lock|Cargo\.lock|yarn\.lock)(?:[ \t\n\v\f\r|;&]|$)/su;
const bareRedirect = /^[ \t\n\v\f\r]*>[ \t\n\v\f\r]/u;
const nullCommandRedirect =
  /^[ \t\n\v\f\r]*(?::|true)[ \t\n\v\f\r]+>{1,2}\|?[ \t\n\v\f\r]*[^ \t\n\v\f\r<>]/u;
const devNullRedirect =
  /(?:^|[ \t\n\v\f\r])cat[ \t\n\v\f\r]+\/dev\/null[ \t\n\v\f\r]*>{1,2}\|?[ \t\n\v\f\r]*[^ \t\n\v\f\r<>]/u;
const emptyOutputRedirect =
  /(?:printf[ \t\n\v\f\r]+|echo[ \t\n\v\f\r]+(?:-n[ \t\n\v\f\r]+)?)(?:''|"")[ \t\n\v\f\r]*>\|?[ \t\n\v\f\r]+[^ \t\n\v\f\r]/u;
const truncateCommand = /truncate[ \t\n\v\f\r]/u;
const databaseClient =
  /(?:^|[ \t\n\v\f\r])(?:mysql|mariadb|psql|sqlite3|mongosh|cqlsh)(?:[ \t\n\v\f\r]|$)/u;
const databaseInlineFlag = /-e|-c|--command|--eval/u;
const databaseDestructiveStatement =
  /drop[ \t\n\v\f\r]+(?:database|table|schema|index|view)|truncate[ \t\n\v\f\r]+table|delete[ \t\n\v\f\r]+from|\.drop[ \t\n\v\f\r]*\(|\.deletemany[ \t\n\v\f\r]*\(|\.deleteone[ \t\n\v\f\r]*\(|\.remove[ \t\n\v\f\r]*\(/u;
// For example, a migration read from a file leaves the SQL outside the proposed command, so the user needs to review it.
const databaseFileInput =
  /(?:^|[ \t\n\v\f\r])(?:psql|mysql|mariadb|sqlite3|mongosh)[ \t\n\v\f\r]+.*-f[ \t\n\v\f\r]/su;
const npmTokenRevocation =
  /^npm[ \t\n\v\f\r]+token[ \t\n\v\f\r]+(?:delete|revoke)/u;
const interpreterEval =
  /(^|[ \t\n\v\f\r])(python|python2|python3|node|nodejs|deno|perl|ruby|php)([ \t\n\v\f\r]+-[a-zA-Z]+)*[ \t\n\v\f\r]+-(c|e|-eval|-execute)/u;
const phpEval =
  /(^|[ \t\n\v\f\r])(php)([ \t\n\v\f\r]+-[a-zA-Z]+)*[ \t\n\v\f\r]+-r/u;
const denoEval = /(^|[ \t\n\v\f\r])(deno)[ \t\n\v\f\r]+eval([ \t\n\v\f\r]|$)/u;
const shellHereString =
  /(?:^|[ \t\n\v\f\r])(?:ba)?sh(?:[ \t\n\v\f\r]+-[a-zA-Z]+)*[ \t\n\v\f\r]+<<</u;
const shellHereDocument =
  /(?:^|[ \t\n\v\f\r])(?:ba)?sh(?:[ \t\n\v\f\r]+-[a-zA-Z]+)*[ \t\n\v\f\r]+<<-?[ \t\n\v\f\r]*['"]?[A-Za-z_]/u;
const powerShellHosts = new Set([
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
]);
const powerShellDestructiveVerbs = new Set([
  "remove-item",
  "ri",
  "rm",
  "rmdir",
  "rd",
  "del",
  "erase",
  "clear-disk",
  "format-volume",
  "stop-computer",
  "restart-computer",
]);
/**
 * Destructive PowerShell names that no POSIX shell defines. On Windows, Codex and Antigravity run their generic shell tool
 * through PowerShell, so these are refused whatever host the request names; `rm`, `rmdir` and `ri` keep their POSIX meaning.
 */
const powerShellOnlyVerbs = new Set([
  "remove-item",
  "rd",
  "del",
  "erase",
  "clear-disk",
  "format-volume",
  "stop-computer",
  "restart-computer",
  "set-executionpolicy",
]);
/** Remove-Item aliases POSIX also defines; a recurse parameter, which POSIX `rmdir` and Ruby's `ri` lack, marks the PowerShell form. */
const powerShellRecursiveAliases = new Set(["ri", "rmdir"]);
const powerShellRecurseParameter =
  /[ \t]-r(?:e(?:c(?:u(?:r(?:se?)?)?)?)?)?(?=[ \t:]|$)/iu;
// PowerShell binds a parameter value after a colon too, as in `-ExecutionPolicy:Bypass`.
const powerShellUnsafePolicy =
  /(?:^|[ \t\n\v\f\r'":])(?:unrestricted|bypass)(?:[ \t\n\v\f\r'"]|$)/u;
/** `Module\Cmdlet` runs the named module's cmdlet, e.g. `Microsoft.PowerShell.Management\Remove-Item`. */
const powerShellModuleQualifiedName =
  /^[A-Za-z_][A-Za-z0-9_.-]*\\([A-Za-z][A-Za-z0-9-]*)$/u;
const cmdDestructiveVerbs = new Set(["del", "erase", "rmdir", "rd", "format"]);
const privilegedPackageChange =
  /(?:^|[ \t\n\v\f\r;&|])sudo[ \t\n\v\f\r]+(?:apt(?:-get)?|dnf|yum|pacman|brew)[ \t\n\v\f\r]+(?:install|remove|upgrade|update)/u;
const infrastructureCommand =
  /(?:^|[ \t\n\v\f\r;&|])(?:docker[ \t\n\v\f\r]+push|terraform[ \t\n\v\f\r]+destroy|terraform[ \t\n\v\f\r]+apply[^;&|]*-auto-approve|aws[ \t\n\v\f\r]+s3[ \t\n\v\f\r]+rm|aws[ \t\n\v\f\r]+ec2[ \t\n\v\f\r]+terminate)/u;
const leadingInfrastructureCommand =
  /^(?:docker[ \t\n\v\f\r]+push|terraform[ \t\n\v\f\r]+destroy|terraform[ \t\n\v\f\r]+apply[^;&|]*-auto-approve|aws[ \t\n\v\f\r]+s3[ \t\n\v\f\r]+rm|aws[ \t\n\v\f\r]+ec2[ \t\n\v\f\r]+terminate)/u;

type SegmentRule = (context: PolicySegmentContext) => string | null;

/** GNU `parallel` launching `rm`, which appends targets from its input just as `xargs` does. */
const parallelRemoval = /(?:^|[ \t/])parallel(?=[ \t])[^]*[ \t/"']rm[ \t]/u;

/** Recursive cleanup needs a resolved, scoped target before it can run. */
function recursiveRemovalReason(context: PolicySegmentContext): string | null {
  if (!rmHasRecursive(context.normalized)) return null;
  if (context.normalized.includes(".."))
    return "rm -r with path traversal (..). Resolve the full path first.";
  if (!rmIsSafelyScoped(context.normalized, context.temporaryPaths))
    return "rm -r without safe scoping. It can delete a folder and everything in it. Only for already-approved deletion of a tracked project folder, use git rm -r -- <folder>. Confirm 5+ files first. Ask the user to handle other targets. Protected files and human-only operations still require their usual safeguards.";
  return parallelRemoval.test(context.trimmed)
    ? "parallel feeding rm -r hides recursive deletion targets. Review the input list and run manually."
    : null;
}

/** A bare `:` or `true` may append, but may empty only the null device or a temporary file. Every redirection in the command counts. */
function nullCommandRedirectReason(
  context: PolicySegmentContext,
): string | null {
  if (!nullCommandRedirect.test(context.normalized)) return null;
  const remaining = dropFirstPolicyShellWord(context.normalized).replace(
    /[ \t\n\v\f\r]*[0-9]*(>>?)[ \t\n\v\f\r]*([^ \t\n\v\f\r<>|&;()]+)/gu,
    (redirect, operator: string, word: string) => {
      const target = stripPolicyShellQuotesForPathScan(
        resolvePolicyTemporaryPath(word, context.temporaryPaths),
      );
      return operator === ">>" ||
        target === "/dev/null" ||
        isPolicyTemporaryPath(target)
        ? ""
        : redirect;
    },
  );
  return /^[ \t\n\v\f\r]*$/u.test(remaining)
    ? null
    : "Null-command (: / true) followed by redirect truncates the target. Preserve the file; ask the user to truncate or overwrite it manually.";
}

/** Only a write to a real device is refused; `/dev/null`, stdout, stderr and file descriptors stay allowed. */
function deviceWriteReason(context: PolicySegmentContext): string | null {
  if (!ddCommand.test(context.normalized)) return null;
  const target = ddDeviceTarget.exec(context.normalized)?.[1];
  if (target === undefined || /^(?:null|stdout|stderr|fd\/.*)$/su.test(target))
    return null;
  return "dd writing to a device path can overwrite disks. Write to an ordinary file or run manually.";
}

/** An eval stage reinterprets reviewed text; an unresolved stage cannot be checked at all. */
function evalStageReason(context: PolicySegmentContext): string | null {
  const evalStage = pipelineContainsShellEvalStage(
    context.trimmed,
    context.inlineCommandHost,
  );
  if (evalStage === null) return syntaxRefusal;
  return evalStage
    ? "eval hides commands from safety checks. Write the command directly."
    : null;
}

/** Destructive inline SQL needs manual verification; quoted SQL values are removed first so query data cannot match. */
function databaseStatementReason(context: PolicySegmentContext): string | null {
  const scan =
    context.lower.includes('"') && context.lower.includes("'")
      ? stripSqlLiteralsInsideDoubleQuotes(context.lower)
      : context.lower;
  if (
    databaseClient.test(scan) &&
    databaseInlineFlag.test(scan) &&
    databaseDestructiveStatement.test(scan)
  )
    return "Destructive database command (DROP/TRUNCATE/DELETE). Run manually with verification.";
  return databaseFileInput.test(context.lower)
    ? "File-fed database command. Inspect the SQL file and run it manually."
    : null;
}

/** Inline interpreter code can launch commands hidden from the outer shell. */
function interpreterEvalReason(context: PolicySegmentContext): string | null {
  const command = context.trimmed;
  const match =
    interpreterEval.exec(command) ??
    phpEval.exec(command) ??
    denoEval.exec(command);
  if (match === null) return null;
  const program = inlineInterpreterProgram(command, match[0]).replace(
    /\n+$/u,
    "",
  );
  return inlineProgramExecutesCommands(match[2] ?? "", command, program)
    ? "Interpreter -c/-e with shell-execution primitive, or equivalent PHP -r. Run the destructive operation directly so the hook can review it."
    : null;
}

/** Outside an explicit PowerShell host, a PowerShell-only name or a recursive Remove-Item alias still shows PowerShell text. */
function isPowerShellOnlyCommand(verb: string, normalized: string): boolean {
  return (
    powerShellOnlyVerbs.has(verb) ||
    (powerShellRecursiveAliases.has(verb) &&
      powerShellRecurseParameter.test(normalized))
  );
}

/**
 * Name the command PowerShell would run. A POSIX parse drops the backslash in `Module\Cmdlet`, so the raw first word is read too.
 *
 * @param context - segment facts; `verb` is the normalized first word and `trimmed` keeps the raw segment text
 * @returns the lower-case cmdlet name when either word is module-qualified, otherwise the lower-case verb
 */
function powerShellCommandName(context: PolicySegmentContext): string {
  const rawWord = (context.trimmed.split(/[ \t\n\v\f\r]/u, 1)[0] ?? "").replace(
    /^(['"])(.*)\1$/u,
    "$2",
  );
  for (const word of [context.verb, rawWord]) {
    const qualified = powerShellModuleQualifiedName.exec(word);
    if (qualified?.[1]) return asciiLowerCase(qualified[1]);
  }
  return asciiLowerCase(context.verb);
}

/**
 * Inside a PowerShell or cmd body, or as PowerShell-only text anywhere else, refuse the verbs that delete, format or shut down.
 * PowerShell text that sets the execution policy to Unrestricted or Bypass is refused as well.
 */
function windowsHostReason(context: PolicySegmentContext): string | null {
  const verb = asciiLowerCase(context.verb);
  const commandName = powerShellCommandName(context);
  const cmdHost =
    context.inlineCommandHost === "cmd" ||
    context.inlineCommandHost === "cmd.exe";
  if (
    powerShellHosts.has(context.inlineCommandHost) ||
    (!cmdHost && isPowerShellOnlyCommand(commandName, context.normalized))
  ) {
    const unsafe =
      powerShellDestructiveVerbs.has(commandName) ||
      (commandName === "set-executionpolicy" &&
        powerShellUnsafePolicy.test(asciiLowerCase(context.normalized)));
    return unsafe
      ? "PowerShell destructive verb. Run manually with explicit confirmation."
      : null;
  }
  if (!cmdHost) return null;
  const windowsVerb = verb.replace(/\.exe$/u, "").replace(/\.com$/u, "");
  return cmdDestructiveVerbs.has(windowsVerb)
    ? "cmd.exe destructive verb (del/rmdir/rd/format). Run manually with explicit confirmation."
    : null;
}

/** Return `reason` when `matched` holds, keeping each simple pattern rule to one line. */
function ruleReason(matched: boolean, reason: string): string | null {
  return matched ? reason : null;
}

const destructiveRules: readonly SegmentRule[] = [
  (c) =>
    ruleReason(
      chmodCommand.test(c.normalized) && chmodWorldWritable.test(c.normalized),
      "chmod 777 sets world-writable permissions. Use a more restrictive mode.",
    ),
  (c) =>
    ruleReason(
      mkfsCommand.test(c.normalized),
      "mkfs formats filesystems and can destroy data. Run manually with explicit confirmation.",
    ),
  deviceWriteReason,
  (c) =>
    ruleReason(
      lockfileRedirect.test(c.trimmed) || lockfileToolWrite.test(c.trimmed),
      "Direct lockfile modification. Use the package manager (npm install, composer update, etc.).",
    ),
  evalStageReason,
  (c) =>
    ruleReason(
      bareRedirect.test(c.trimmed),
      "Redirect to empty file. This truncates the target. Preserve the file; ask the user to truncate or overwrite it manually.",
    ),
  nullCommandRedirectReason,
  (c) =>
    ruleReason(
      devNullRedirect.test(c.normalized),
      "cat /dev/null redirected to a file truncates the target. Preserve the file; ask the user to truncate or overwrite it manually.",
    ),
  (c) =>
    ruleReason(
      emptyOutputRedirect.test(c.trimmed),
      "Empty-output redirect truncates the target file. Preserve the file; ask the user to truncate or overwrite it manually.",
    ),
  (c) =>
    ruleReason(
      c.unquoted.includes(">|"),
      "Clobber redirect (>|) overrides noclobber and truncates the target. Preserve the file; ask the user to truncate or overwrite it manually.",
    ),
  (c) =>
    ruleReason(
      truncateCommand.test(c.trimmed),
      "truncate can destroy file contents. Preserve the file; ask the user to truncate or overwrite it manually.",
    ),
  databaseStatementReason,
  (c) =>
    ruleReason(
      npmTokenRevocation.test(asciiLowerCase(c.normalized)),
      "npm token delete/revoke is irreversible. Manage tokens manually via the npm website.",
    ),
  interpreterEvalReason,
  (c) =>
    ruleReason(
      shellHereString.test(c.trimmed) || shellHereDocument.test(c.trimmed),
      "Shell stdin (<<< / here-doc) hides commands from inspection. Run the command directly.",
    ),
  windowsHostReason,
  (c) =>
    ruleReason(
      privilegedPackageChange.test(c.lower),
      "Privileged package-manager mutation. Ask the user to run it manually.",
    ),
  (c) =>
    ruleReason(
      infrastructureCommand.test(c.lower) ||
        leadingInfrastructureCommand.test(c.normalized),
      "Cloud or infrastructure destructive command. Ask the user to run it manually.",
    ),
];

/** Return the first rule's reason in reference order. */
function firstSegmentRuleReason(
  rules: readonly SegmentRule[],
  context: PolicySegmentContext,
): string | null {
  for (const rule of rules) {
    const reason = rule(context);
    if (reason !== null) return reason;
  }
  return null;
}

/**
 * Apply the destructive-shell rules to one prepared segment in reference order, e.g. unscoped `rm -rf`, `chmod 777`, `mkfs`,
 * device `dd`, lockfile edits, eval, truncating redirects, destructive SQL, interpreter shell escapes and cloud teardown.
 * Piped consumers are checked first, then a plain unredirected read skips the remaining rules. find's `-exec` payloads are
 * evaluated with the complete policy, and a nested denial keeps its own scope.
 *
 * @param context - the prepared segment
 * @param evaluate - the complete segment policy for find payloads
 * @returns the first denial, scoped `destructive` unless it came from a nested find payload, or null
 */
export async function checkDestructiveSegment(
  context: PolicySegmentContext,
  evaluate: PolicySegmentEvaluator,
): Promise<PolicyDenial | null> {
  /** Present a matched shell rule's reason as a destructive-command denial. A null reason leaves this check clear. */
  const deny = (reason: string | null): PolicyDenial | null =>
    reason === null ? null : { scope: "destructive", reason };
  if (context.hasPipe) {
    const consumer = checkPipelineShellConsumers(
      context.trimmed,
      context.depth,
      context.inlineCommandHost,
    );
    if (consumer !== null) return deny(consumer);
  }
  if (isUnredirectedUnpipedPolicyReadOnly(context.trimmed, context))
    return null;
  const cleanup =
    recursiveRemovalReason(context) ??
    checkPipelineXargsDestructivePayloads(context.unquoted) ??
    checkXargsDestructivePayload(context.trimmed);
  if (cleanup !== null) return deny(cleanup);
  const find = await findHasDestructiveAction(
    context.normalized,
    context.depth,
    evaluate,
  );
  if (find.kind === "denied") return find.denial;
  if (find.kind === "destructive")
    return deny(
      "find deletion action (-delete / -exec rm -r) can remove many files. Review matches and run manually.",
    );
  return deny(firstSegmentRuleReason(destructiveRules, context));
}
