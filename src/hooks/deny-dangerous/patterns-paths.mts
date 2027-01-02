/** Recognize protected credential operands without reading files or executing commands. */
import { posix } from "node:path";
import {
  asciiLowerCase,
  policyFileFilterMaySelect,
  type PolicyDenial,
  type PolicyFileOperands,
} from "../policy-input.mjs";
import {
  splitPolicyTopLevelPipelineStages,
  type PolicySegmentContext,
} from "../policy-segments.mjs";
import {
  normalizePolicyCommandCandidate,
  stripPolicyShellRedirections,
  syntaxRefusal,
} from "../policy-syntax.mjs";
import {
  inspectGitCommand,
  normalizeGitPolicyCandidate,
  type GitCommandContext,
  type GitCommandOptions,
} from "./git-command.mjs";
import { ghSkipOptionsIndex } from "./github-command.mjs";
import {
  joinPolicyShellWords,
  splitPolicyShellWords,
  stripPolicyShellQuotesForPathScan,
} from "../policy-words.mjs";

/** Quote and escape state used to recover one Windows file operand without changing unrelated shell text. */
interface WindowsPathWord {
  text: string;
  singleQuoted: boolean;
  doubleQuoted: boolean;
  escaped: boolean;
}

/**
 * Track quotes before deciding where a Windows operand ends.
 *
 * @param state - quote state for the word in progress
 * @param character - character in the candidate operand
 * @returns true when the character updates the shell quoting state
 */
function consumesWindowsQuote(
  state: WindowsPathWord,
  character: string,
): boolean {
  if (!state.doubleQuoted && character === "'") {
    state.singleQuoted = !state.singleQuoted;
    return true;
  }
  if (!state.singleQuoted && character === '"') {
    state.doubleQuoted = !state.doubleQuoted;
    return true;
  }
  return false;
}

/**
 * Keep escaped whitespace and quoted separators in the current Windows path.
 *
 * @param state - word text and quote state accumulated so far
 * @param character - next character from the shell segment
 * @returns true when this character belongs to the current word
 */
function consumesWindowsWordCharacter(
  state: WindowsPathWord,
  character: string,
): boolean {
  if (state.escaped) {
    state.text += character;
    state.escaped = false;
    return true;
  }
  if (!state.singleQuoted && character === "\\") {
    state.text += character;
    state.escaped = !state.doubleQuoted;
    return true;
  }
  if (consumesWindowsQuote(state, character)) return true;
  if (
    !state.singleQuoted &&
    !state.doubleQuoted &&
    /[ \t\r\n\v\f]/u.test(character)
  )
    return false;
  state.text += character;
  return true;
}

/**
 * Add a slash-normalized view only for drive-rooted or UNC Windows operands.
 *
 * @param input - shell text that may name a Windows path
 * @returns a supplementary scan view with recognized Windows separators normalized
 */
export function windowsPathScanView(input: string): string {
  const words: string[] = [];
  const state: WindowsPathWord = {
    text: "",
    singleQuoted: false,
    doubleQuoted: false,
    escaped: false,
  };
  for (const character of input) {
    if (consumesWindowsWordCharacter(state, character)) continue;
    if (state.text) words.push(state.text);
    state.text = "";
  }
  if (state.text) words.push(state.text);
  return words
    .filter((value) => {
      const candidate = value
        .slice(value.lastIndexOf("=") + 1)
        .replace(/^@/u, "")
        .replace(/^</u, "");
      return /^[A-Za-z]:\\/u.test(candidate) || candidate.startsWith("\\\\");
    })
    .map((value) => value.replace(/\\/gu, "/"))
    .join(" ");
}

const jqDataOptions = new Map([
  ["--arg", { offsets: [1, 2], width: 3 }],
  ["--argjson", { offsets: [1, 2], width: 3 }],
  ["--slurpfile", { offsets: [1], width: 3 }],
  ["--rawfile", { offsets: [1], width: 3 }],
  ["--argsfile", { offsets: [1], width: 3 }],
  ["--indent", { offsets: [1], width: 2 }],
]);

/**
 * Count an option bundle before treating a following word as query text.
 *
 * @param word - short option bundle before the first query argument
 * @returns the number of words consumed, or null when the option names a filter file
 */
function jqShortOptionWidth(word: string): number | null {
  const bundle = word.slice(1);
  const optionIndex = bundle.search(/[fL]/u);
  const option = bundle[optionIndex];
  if (option === "f") return null;
  return option === "L" && optionIndex === bundle.length - 1 ? 2 : 1;
}

/**
 * Keep a filter read from disk under path inspection instead of treating it as query text.
 *
 * @param word - jq option at the current argument offset
 * @returns true when the option obtains the filter from a file
 */
function isJqFilterFileOption(word: string): boolean {
  return (
    word === "-f" || word === "--from-file" || word.startsWith("--from-file=")
  );
}

/**
 * Exclude only query text and option arguments whose interpretation is known.
 *
 * @param words - decoded jq arguments including the executable
 * @param start - index of the first jq argument
 * @returns word indices proven to be query data rather than paths
 */
function jqQueryData(words: readonly string[], start: number): Set<number> {
  const queryIndices = new Set<number>();
  for (let index = start; index < words.length;) {
    const word = words[index] ?? "";
    if (word === "--") {
      queryIndices.add(index + 1);
      break;
    }
    if (isJqFilterFileOption(word)) break;
    const dataOption = jqDataOptions.get(word);
    if (dataOption) {
      // File-valued options exempt their variable name, but keep their file protected.
      dataOption.offsets.forEach((offset) => queryIndices.add(index + offset));
      index += dataOption.width;
      continue;
    }
    if (word === "-L") {
      index += 2;
      continue;
    }
    if (/^-[^-]/u.test(word)) {
      const width = jqShortOptionWidth(word);
      if (width === null) break;
      index += width;
      continue;
    }
    if (!word.startsWith("-")) {
      queryIndices.add(index);
      break;
    }
    index++;
  }
  return queryIndices;
}

/**
 * ZIP exclusion lists end at the next option or a standalone @. `--exclude=x` takes only its own value, so in `--exclude=x dist .env`
 * the later words are files that ZIP reads. Leave unknown option operands under inspection.
 */
function zipExclusionData(
  words: readonly string[],
  start: number,
): Set<number> {
  const patternIndices = new Set<number>();
  let excluding = false;
  for (let index = start; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word.startsWith("-")) {
      excluding = /^(?:-x|--exclude)$/u.test(word);
      if (word.startsWith("--exclude=")) patternIndices.add(index);
      // Recurse, quiet, junk paths and compression levels take no following option value.
      else if (!excluding && !/^-[rqj0-9]+$/u.test(word)) break;
    } else if (word === "@") {
      excluding = false;
    }
    if (excluding && !word.startsWith("@")) patternIndices.add(index);
  }
  return patternIndices;
}

/**
 * Options that take no value, so an `--exclude` after one is a real option. Any option missing here counts as taking a value.
 * tar's `-s` and `-W` are missing on purpose, because macOS tar gives them a value.
 */
const tarFlags =
  /^-(?:[ABGJMOPRSUZacdhijklmnoprtuvwxz]+|-(?:bzip2|create|dereference|exclude-(?:backups|caches|vcs|vcs-ignores)|gzip|no-recursion|numeric-owner|one-file-system|sparse|totals|verbose|wildcards|xattrs|xz|zstd))$/u;
const rsyncFlags =
  /^-(?:[ACDEFHIJKLOPRSUVWX0468abcdghiklmnopqrstuvxyz]+|-(?:archive|checksum|compress|delete|delete-(?:after|before|delay|during|excluded)|dry-run|human-readable|ignore-existing|inplace|itemize-changes|no-[A-Za-z-]+|numeric-ids|partial|progress|prune-empty-dirs|quiet|recursive|relative|stats|update|verbose))$/u;

/**
 * tar's first option needs no dash, and its letters take the words that follow: in `tar cbf 20 --exclude .env`, `f` takes "--exclude".
 *
 * @returns index of the last word those letters take, or -1 when the first word has a dash
 */
function lastTarBundleValue(words: readonly string[], start: number): number {
  const bundle = words[start] ?? "";
  if (bundle.startsWith("-")) return -1;
  return (
    start +
    Array.from(bundle).filter((letter) => !tarFlags.test(`-${letter}`)).length
  );
}

/**
 * Whether an `--exclude` after this word is a real option, and not a value that the word takes.
 * A word that starts with `$`, a backtick or `{` can turn into an option. `-` alone is standard output, and `--file=x` has its value.
 */
function takesNoValue(flags: RegExp, previous = ""): boolean {
  return /^(?:[^-$`{]|-$|--[^=]+=)/u.test(previous) || flags.test(previous);
}

/**
 * `tar` and `rsync` leave out the files that `--exclude` names, so its value is never read. Files after `--`, and the list that
 * `--exclude-from` opens, stay under inspection.
 *
 * In `tar -cf --exclude .env`, `-f` takes "--exclude" as the archive name, so tar reads `.env`. The two-word form is therefore
 * trusted only after a plain word or an option that takes no value. `--exclude=.env` is always safe.
 */
function archiveExclusionData(
  words: readonly string[],
  start: number,
  commandVerb: string,
): Set<number> {
  const patternIndices = new Set<number>();
  const isTar = commandVerb === "tar";
  const flags = isTar ? tarFlags : rsyncFlags;
  const lastBundleValue = isTar ? lastTarBundleValue(words, start) : -1;
  for (let index = start; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--") break;
    if (word.startsWith("--exclude=")) patternIndices.add(index);
    if (word !== "--exclude" || index <= lastBundleValue) continue;
    if (takesNoValue(flags, words[index - 1])) patternIndices.add(++index);
  }
  return patternIndices;
}

/** yq may interpret a positional expression as a filename; only explicit expressions are data. */
function yqQueryData(words: readonly string[], start: number): Set<number> {
  for (let index = start; index < words.length; index++) {
    if (words[index] === "--expression") {
      return new Set(index + 1 < words.length ? [index + 1] : []);
    }
    if (words[index]?.startsWith("--expression=")) return new Set([index]);
  }
  return new Set();
}

/** Commands with arguments that can look like protected files without being read. */
const nonFileArguments = new Map([
  ["jq", jqQueryData],
  ["yq", yqQueryData],
  ["zip", zipExclusionData],
  ["tar", archiveExclusionData],
  ["rsync", archiveExclusionData],
]);

/**
 * Scope query and archive data exemptions to the command that owns the arguments.
 *
 * @param words - decoded shell words that may include wrappers
 * @param commandVerb - normalized command name used to find the command's own arguments
 * @returns indices proven to be data, or an empty set when the command cannot be attributed
 */
function nonFileArgumentIndices(
  words: readonly string[],
  commandVerb: string,
): Set<number> {
  const findData = nonFileArguments.get(commandVerb);
  const commandIndex = words.findIndex(
    (word) =>
      asciiLowerCase(word.slice(word.lastIndexOf("/") + 1)) === commandVerb,
  );
  return findData && commandIndex >= 0
    ? findData(words, commandIndex + 1, commandVerb)
    : new Set();
}

/** Check the final filename, including any spaces in a native file-tool path. */
function keyMaterialFileName(path: string): boolean {
  const base = asciiLowerCase(path.slice(path.lastIndexOf("/") + 1));
  // Bash ERE dot spans quoted newlines, which remain part of a single filename.
  return base.endsWith(".p12") || /^[^.].*\.(pem|key|pfx)$/su.test(base);
}

/**
 * Recognize key-file extensions while excluding only proven jq/yq query data and archive exclusion patterns.
 *
 * @param input - candidate path and command text
 * @param commandVerb - normalized query-tool name when one was established
 * @returns true when an unexempted operand names a private key file
 */
export function keyMaterialPathTouch(input: string, commandVerb = ""): boolean {
  const words = splitPolicyShellWords(input);
  const nonFileIndices = nonFileArgumentIndices(words, commandVerb);
  return words.some((word, index) => {
    if (nonFileIndices.has(index)) return false;
    let candidate = word.slice(word.indexOf("=") + 1);
    candidate = candidate.slice(candidate.indexOf(":") + 1);
    return keyMaterialFileName(candidate);
  });
}

/**
 * Allow the example environment file to be read while retaining redirections that may write it.
 *
 * @param input - shell text before checking credential-file names
 * @returns the scan view with recognized read-only example paths masked
 */
function maskEnvExamples(input: string): string {
  return input
    .replace(
      /(^|[ \t\r\n\v\f=:/"'])\.env\.example([ \t\r\n\v\f]|$|["'])/gmu,
      "$1__goat_env_example__$2",
    )
    .replace(
      /(>>|>\||>)[ \t\r\n\v\f]*(["']?)\.env\.example([ \t\r\n\v\f]|$|["'])/gmu,
      "$1$2__goat_env_example__$3",
    );
}

/** Directory-qualified filenames are also the targets used to check scoped search filters. */
const scopedCredentialFiles = [
  ".claude/.credentials.json",
  ".codex/auth.json",
  ".gemini/oauth_creds.json",
  ".config/github-copilot/apps.json",
  ".config/github-copilot/hosts.json",
  ".azure/msal_token_cache.json",
  ".terraform.d/credentials.tfrc.json",
  ".docker/config.json",
  ".kube/config",
  ".config/gh/hosts.yml",
];
// Installed audit clients recognize these plaintext-store rules in the shipped evaluator.
const plaintextCredentialFile =
  /(?:^|\/)(?:\.netrc|\.git-credentials|\.config\/gh\/hosts\.yml|\.pgpass)$/u;
const secretStorePatterns = [
  /(^|[ \t\r\n\v\f=:/"'])(\.ssh|\.aws|\.config\/gcloud|\.gnupg)(\/|[ \t\r\n\v\f]|$|["'])/u,
  /application_default_credentials\.json/u,
  /(^|[ \t\r\n\v\f=:/"'])(credentials\.json|\.npmrc|\.pypirc)([ \t\r\n\v\f]|$|\.|["'])/u,
];

/** Require the complete store name at a path boundary. */
function isKnownCredentialFile(path: string): boolean {
  if (plaintextCredentialFile.test(path)) return true;
  const qualified = "/" + path;
  return scopedCredentialFiles.some((file) => qualified.endsWith("/" + file));
}

/** Shell operands can follow an assignment or a drive prefix. A literal provider filename has neither boundary. */
function shellNamesCredentialFile(candidate: string): boolean {
  return candidate
    .split(/[ \t\r\n\v\f"']+/u)
    .some((word) =>
      isKnownCredentialFile(
        word.slice(Math.max(word.lastIndexOf("="), word.lastIndexOf(":")) + 1),
      ),
    );
}

/** A native tool already supplied one filename. Shell quotes and whitespace are ordinary characters here. */
function isProtectedFilePath(path: string): boolean {
  const base = posix.basename(path);
  return (
    (base !== ".env.example" &&
      /^\.[Ee][Nn][Vv][A-Za-z0-9_.-]*(?:$|[*?[])/u.test(base)) ||
    isKnownCredentialFile(path) ||
    /(?:^|\/)(?:\.ssh|\.aws|\.config\/gcloud|\.gnupg)(?:\/|$)/u.test(path) ||
    base === "application_default_credentials.json" ||
    /^(?:credentials\.json|\.npmrc|\.pypirc)(?:$|\.)/u.test(base) ||
    keyMaterialFileName(base)
  );
}

/** Collect only credential names under an explicitly named store. Ordinary project searches stay usable. */
function credentialNamesBelow(root: string, names: Set<string>): void {
  const qualified = "/" + root;
  for (const file of scopedCredentialFiles) {
    for (
      let slash = file.indexOf("/");
      slash >= 0;
      slash = file.indexOf("/", slash + 1)
    ) {
      if (qualified.endsWith("/" + file.slice(0, slash)))
        names.add(file.slice(slash + 1));
    }
  }
}

/** Match directory filters against known stores while leaving broad recursive filename searches usable. */
function filterNamesCredentialStore(filter: string): boolean {
  const segments = filter.split("/").slice(-3);
  return segments.slice(0, -1).some((segment, index) => {
    if (segment === "" || segment === "**") return false;
    const suffix = segments.slice(index).join("/");
    return scopedCredentialFiles.some((file) =>
      policyFileFilterMaySelect(suffix, file),
    );
  });
}

/** Normalize separators and letter case before comparing a path or search root. macOS and Windows ignore case in filenames. */
function normalizeProviderPath(path: string): string {
  return posix
    .normalize(
      asciiLowerCase(path)
        .replaceAll("\\", "/")
        .replace(/^[a-z]:/u, ""),
    )
    .replace(/\/$/u, "");
}

/**
 * Inspect literal paths and search filters without expanding a glob or reading the filesystem. A filter that starts with `!` only
 * leaves files out, so a search with no other filter still covers everything under its folders.
 * @returns the first protected operand or undefined when the file request may continue
 */
export function protectedProviderFile({
  paths,
  globs,
}: PolicyFileOperands): string | undefined {
  const roots = paths.map(normalizeProviderPath);
  const direct = roots.find(isProtectedFilePath);
  if (direct !== undefined || globs === undefined) return direct;
  const scoped = new Set<string>();
  for (const root of roots) credentialNamesBelow(root, scoped);
  const selecting = globs.filter((glob) => !glob.startsWith("!"));
  if (!selecting.length) return scoped.values().next().value;
  for (const raw of selecting) {
    const filter = normalizeProviderPath(raw);
    if (isProtectedFilePath(filter) || filterNamesCredentialStore(filter))
      return filter;
    if (
      !posix.isAbsolute(filter) &&
      [...scoped].some((name) =>
        policyFileFilterMaySelect(
          filter,
          filter.includes("/") ? name : posix.basename(name),
        ),
      )
    )
      return filter;
  }
  return undefined;
}

/** Remove query text and archive exclusion patterns. File-valued options remain inspectable. */
function pathInputWithoutData(input: string, commandVerb: string): string {
  const words = splitPolicyShellWords(input);
  const nonFileIndices = nonFileArgumentIndices(words, commandVerb);
  return nonFileIndices.size === 0
    ? input
    : joinPolicyShellWords(
        words.filter((_, index) => !nonFileIndices.has(index)),
        0,
        "argv",
      );
}

/** Prepare shell quoting and Windows operands only for command text. */
function shellPathCandidate(input: string, commandVerb: string): string {
  const paths = pathInputWithoutData(input, commandVerb);
  let candidate = /['"\\<]/u.test(paths)
    ? stripPolicyShellQuotesForPathScan(paths).replace(/\n+$/u, "")
    : paths;
  const windows = paths.includes("\\") ? windowsPathScanView(paths) : "";
  if (windows) candidate += " " + windows;
  return candidate;
}

// Search and upload helpers pass individual file operands without a command verb.
const envFileReaders = new Set(
  "cat tac head tail less more bat nl sed awk grep egrep rg cp mv scp rsync tar zip base64 xxd od strings source . get-content".split(
    " ",
  ),
);
const envWildcard = /(^|[ \t\r\n\v\f=:/"'])\.[Ee][Nn][Vv][A-Za-z0-9_.-]*[*?[]/u;

/** A wildcard can select credentials when the command consumes file contents. */
function readsEnvWildcard(candidate: string, commandVerb: string): boolean {
  if (!envWildcard.test(candidate)) return false;
  return !commandVerb || envFileReaders.has(commandVerb);
}

/**
 * Recognize credential stores and filenames outside proven query data; ordinary secrets routes and providers remain readable.
 *
 * @param input - candidate command or path for credential-store inspection
 * @param commandVerb - normalized command name used to interpret query arguments
 * @returns true when a protected file operand remains after the known data exclusions
 */
export function isSecretPathTouch(
  input: string | { path: string },
  commandVerb = "",
): boolean {
  if (typeof input !== "string")
    return isProtectedFilePath(normalizeProviderPath(input.path));
  const candidate = shellPathCandidate(input, commandVerb);
  const envScan = candidate.includes(".env.example")
    ? maskEnvExamples(candidate)
    : candidate;
  // `.codex//auth.json` and `.codex/./auth.json` open the same file as `.codex/auth.json`.
  const storeScan = asciiLowerCase(candidate).replace(/\/(?:\.?\/)+/gu, "/");
  return (
    /(^|[ \t\r\n\v\f=:/"'])\.[Ee][Nn][Vv][A-Za-z0-9_.-]*([ \t\r\n\v\f]|$|["'])/u.test(
      envScan,
    ) ||
    /(>>|>\||>)[ \t\r\n\v\f]*["']?\.[Ee][Nn][Vv][A-Za-z0-9_.-]*([ \t\r\n\v\f]|$|["'])/u.test(
      envScan,
    ) ||
    readsEnvWildcard(envScan, commandVerb) ||
    secretStorePatterns.some((pattern) => pattern.test(storeScan)) ||
    shellNamesCredentialFile(storeScan) ||
    keyMaterialPathTouch(input, commandVerb)
  );
}

/**
 * Split curl form attributes or file lists, preserving delimiters inside double quotes.
 *
 * @param formText - curl form operand before attributes or files are separated
 * @param delimiter - single separator used by the current form grammar
 * @returns ordered parts with delimiters inside quotes retained
 */
export function splitCurlFormParts(
  formText: string,
  delimiter: string,
): string[] {
  const parts: string[] = [];
  let part = "";
  let quoted = false;
  let escaped = false;
  for (const character of formText) {
    if (escaped) {
      part += character;
      escaped = false;
    } else if (quoted && character === "\\") {
      part += character;
      escaped = true;
    } else {
      if (character === '"') quoted = !quoted;
      if (!quoted && character === delimiter) {
        parts.push(part);
        part = "";
      } else part += character;
    }
  }
  parts.push(part);
  return parts;
}

/**
 * Check upload files and headers=@file attributes, including headers on literal form fields.
 *
 * @param formArgument - form option operand containing field data and optional upload attributes
 * @returns true when curl would use a protected file as form input
 */
export function curlFormFilesTouchSecret(formArgument: string): boolean {
  const parts = splitCurlFormParts(
    formArgument.slice(formArgument.indexOf("=") + 1),
    ";",
  );
  const files = parts[0] ?? "";
  if (
    (files.startsWith("@") || files.startsWith("<")) &&
    splitCurlFormParts(files.slice(1), ",").some((file) =>
      isSecretPathTouch(file),
    )
  )
    return true;
  return parts.slice(1).some((part) => {
    const attribute = part.replace(/^[ \t\r\n\v\f]*/u, "");
    return (
      attribute.startsWith("headers=@") &&
      isSecretPathTouch(attribute.slice("headers=@".length))
    );
  });
}

/**
 * Interpret one curl option value using that option's file-reference grammar.
 *
 * @param kind - file option's grammar category
 * @param optionOperand - literal operand parsed from the curl argument list
 * @returns true when the option opens a protected file
 */
export function curlFileReferenceTouchesSecret(
  kind: string,
  optionOperand: string,
): boolean {
  let file: string;
  switch (kind) {
    case "data":
      if (!optionOperand.startsWith("@")) return false;
      file = optionOperand.slice(1);
      break;
    case "data-urlencode":
      if (!optionOperand.includes("@")) return false;
      file = optionOperand.slice(optionOperand.indexOf("@") + 1);
      break;
    case "form":
      return curlFormFilesTouchSecret(optionOperand);
    case "direct":
      file = optionOperand;
      break;
    default:
      return false;
  }
  return file !== "" && isSecretPathTouch(file);
}

const curlFileOptions = new Map([
  ["-d", "data"],
  ["--data", "data"],
  ["--data-ascii", "data"],
  ["--data-binary", "data"],
  ["--json", "data"],
  ["-H", "data"],
  ["--header", "data"],
  ["--proxy-header", "data"],
  ["--data-urlencode", "data-urlencode"],
  ["-F", "form"],
  ["--form", "form"],
  ["-T", "direct"],
  ["--upload-file", "direct"],
  ["-K", "direct"],
  ["--config", "direct"],
]);
const curlShortFileOptions = new Set(["-d", "-H", "-F", "-T", "-K"]);

/** A curl argument that can reference a file, with its grammar and operand width. */
interface CurlFileOption {
  kind: string;
  value: string;
  consumesNext: boolean;
}

/**
 * Keep attached and separate curl option operands under the same file grammar.
 *
 * @param word - current option token
 * @param next - following token when the option takes a separate operand
 * @returns the recognized file option, or null when another rule owns the word
 */
function readCurlFileOption(word: string, next: string): CurlFileOption | null {
  const separateKind = curlFileOptions.get(word);
  if (separateKind)
    return { kind: separateKind, value: next, consumesNext: true };
  if (word.startsWith("--") && word.includes("=")) {
    const separator = word.indexOf("=");
    const kind = curlFileOptions.get(word.slice(0, separator));
    return kind
      ? { kind, value: word.slice(separator + 1), consumesNext: false }
      : null;
  }
  const prefix = word.slice(0, 2);
  const kind = curlFileOptions.get(prefix);
  if (word.length > 2 && curlShortFileOptions.has(prefix) && kind) {
    return { kind, value: word.slice(2), consumesNext: false };
  }
  return null;
}

/**
 * Check curl's file-reading options; null requires caller refusal because normalization is unresolved.
 *
 * @param command - shell segment to normalize to curl and its arguments
 * @returns true for a protected file, false for no protected file, or null when normalization cannot resolve the command
 */
export function curlFileOperandsTouchSecret(command: string): boolean | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const words = splitPolicyShellWords(normalized);
  const first = words[0] ?? "";
  if (first.slice(first.lastIndexOf("/") + 1) !== "curl") return false;
  return curlWordsTouchSecret(words);
}

/**
 * Inspect only curl words whose options admit file operands.
 *
 * @param words - normalized curl command followed by decoded arguments
 * @returns true when any recognized option opens a protected path
 */
function curlWordsTouchSecret(words: readonly string[]): boolean {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    const option = readCurlFileOption(word, words[index + 1] ?? "");
    if (option) {
      if (curlFileReferenceTouchesSecret(option.kind, option.value))
        return true;
      if (option.consumesNext) index++;
    } else if (word === "--data-raw" || word === "--form-string") {
      index++;
    }
  }
  return false;
}

const searchCommands = new Set(["grep", "egrep", "fgrep", "rg", "ag", "ack"]);

/**
 * Recognize the search commands whose pattern arguments are data rather than file operands.
 *
 * @param verb - normalized basename of the inspected search command
 * @returns true for a search grammar that distinguishes patterns from file operands
 */
export function isSearchCommandVerb(verb: string): boolean {
  return searchCommands.has(verb.slice(verb.lastIndexOf("/") + 1));
}

/**
 * Reuse the matching prepared Git context; null leaves the command under generic path scanning.
 *
 * @param command - normalized candidate that may contain a search tool or Git log
 * @param git - prepared Git context when the enclosing stage has one
 * @returns recognized search command text, or null to retain generic path inspection
 */
export function secretSearchCommandCandidate(
  command: string,
  git: GitCommandContext | null,
): string | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const first = normalized.split(/[ \t\r\n\v\f]/u, 1)[0] ?? "";
  if (isSearchCommandVerb(first)) return normalized.replace(/\n+$/u, "");
  const base = first.slice(first.lastIndexOf("/") + 1);
  return base === "git" &&
    git !== null &&
    /^grep([ \t\r\n\v\f]|$)/u.test(git.rest)
    ? git.rest
    : null;
}

const gitLogSearchOptions = new Set(["-S", "-G", "--grep"]);

/**
 * Exclude Git log search text while tracking next-word operands.
 *
 * @param word - decoded Git log argument before the path delimiter
 * @returns number of words consumed by the search option, or zero for another argument
 */
function gitLogSearchWidth(word: string): number {
  if (gitLogSearchOptions.has(word)) return 2;
  return /^(?:-[SG].+|--grep=.*)$/su.test(word) ? 1 : 0;
}

/**
 * Remove only log-search values; retain global options and every path after --.
 *
 * @param command - normalized Git stage before filtering literal search data
 * @param git - matching prepared Git invocation when available
 * @returns the stage with log search operands removed, or null if context does not establish that interpretation
 */
export function gitLogCandidateWithoutSearchValues(
  command: string,
  git: GitCommandContext,
): string | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const words = splitPolicyShellWords(normalized);
  const subcommand = words.findIndex(
    (word, index) =>
      index >= 1 && word === "log" && words.slice(index).join(" ") === git.rest,
  );
  if (subcommand < 1) return null;
  const kept = words.slice(0, subcommand + 1);
  let searchValueSeen = false;
  for (let index = subcommand + 1; index < words.length;) {
    const word = words[index] ?? "";
    if (word === "--") {
      kept.push(...words.slice(index));
      break;
    }
    const width = gitLogSearchWidth(word);
    if (width > 0) {
      if (index + width > words.length) return null;
      searchValueSeen = true;
      index += width;
    } else {
      kept.push(word);
      index++;
    }
  }
  return searchValueSeen ? kept.join(" ") : null;
}

const searchValueOptions = new Set(
  "-A -B -C -D -d -g -M -m -t -T --after-context --before-context --binary-files --color --colour --colors --context --context-separator --directories --devices --encoding --engine --exclude --exclude-dir --exclude-from --glob --group-separator --iglob --ignore-file --include --label --max-columns --max-count --max-depth --path-separator --pre --pre-glob --regexp --replace --sort --sortr --threads --type --type-add --type-clear --type-not".split(
    " ",
  ),
);

/**
 * Identify a separate option value so it cannot be mistaken for a searched filename.
 *
 * @param option - search option before a possible separate operand
 * @returns true when the following token belongs to that option
 */
export function searchOptionConsumesValue(option: string): boolean {
  return searchValueOptions.has(option);
}

/**
 * Protect a search pattern read from a file, including attached option values.
 *
 * @param option - search option whose operand might load a pattern file
 * @param patternSource - pathname supplied as the option's operand
 * @returns true when the option reads its pattern from a protected file
 */
export function searchPatternFileTouchesSecret(
  option: string,
  patternSource: string,
): boolean {
  if (option === "-f" || option === "--file")
    return isSecretPathTouch(patternSource);
  if (option.startsWith("-f") && option.length > 2)
    return isSecretPathTouch(option.slice(2));
  return option.startsWith("--file=") && isSecretPathTouch(option.slice(7));
}

/** A recognized search option's width and effect on pattern or protected-file attribution. */
interface SearchOption {
  width: number;
  patternSeen: boolean;
  touchesSecret: boolean;
}

/**
 * Interpret search patterns, file options and their operand widths before scanning paths.
 *
 * @param word - current search argument
 * @param next - following token for a possible separate operand
 * @param patternSeen - whether the search pattern was already supplied
 * @returns the recognized option and its effect, or null for an ordinary argument
 */
function searchOption(
  word: string,
  next: string,
  patternSeen: boolean,
): SearchOption | null {
  if (word === "-e" || word === "--regexp")
    return { width: 2, patternSeen: true, touchesSecret: false };
  if (/^(?:-e.+|--regexp=.*)$/su.test(word))
    return { width: 1, patternSeen: true, touchesSecret: false };
  if (word === "-f" || word === "--file")
    return {
      width: 2,
      patternSeen: true,
      touchesSecret: searchPatternFileTouchesSecret(word, next),
    };
  if (/^(?:-f.+|--file=.*)$/su.test(word))
    return {
      width: 1,
      patternSeen: true,
      touchesSecret: searchPatternFileTouchesSecret(word, ""),
    };
  if (/^--[^]*=/u.test(word))
    return { width: 1, patternSeen, touchesSecret: false };
  if (searchOptionConsumesValue(word))
    return { width: 2, patternSeen, touchesSecret: false };
  return word.startsWith("-")
    ? { width: 1, patternSeen, touchesSecret: false }
    : null;
}

/** Read an option and its possible value together so the protected-path check knows which arguments are filenames. */
function searchOptionAt(
  words: readonly string[],
  index: number,
  patternSeen: boolean,
): SearchOption | null {
  return searchOption(words[index] ?? "", words[index + 1] ?? "", patternSeen);
}

/**
 * Apply the search tool's operand ordering before checking each filename.
 *
 * @param words - normalized search command followed by decoded arguments
 * @returns true when a file operand or pattern-file option reaches a protected path
 */
function searchWordsTouchSecret(words: readonly string[]): boolean {
  let patternSeen = false;
  let afterOptions = false;
  for (let index = 1; index < words.length;) {
    const word = words[index] ?? "";
    if (!afterOptions && word === "--") {
      afterOptions = true;
      index++;
      continue;
    }
    const option: SearchOption | null = afterOptions
      ? null
      : searchOptionAt(words, index, patternSeen);
    if (option) {
      if (option.touchesSecret) return true;
      patternSeen = option.patternSeen;
      index += option.width;
      continue;
    }
    if (patternSeen && isSecretPathTouch(word)) return true;
    patternSeen = true;
    index++;
  }
  return false;
}

/**
 * Exclude actual search patterns and option data; null requires refusal for unresolved normalization.
 *
 * @param command - original search stage before executable normalization
 * @returns whether a protected file is read, or null if normalization cannot establish the command
 */
export function searchFileOperandsTouchSecret(command: string): boolean | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const words = splitPolicyShellWords(normalized);
  return isSearchCommandVerb(words[0] ?? "") && searchWordsTouchSecret(words);
}

/**
 * Check whether a status request explicitly asks to display a stored credential.
 *
 * @param words - decoded GitHub CLI arguments
 * @param topic - index of the auth topic
 * @param subcommand - index of the status subcommand
 * @returns true when the status arguments request token output
 */
function ghStatusShowsToken(
  words: readonly string[],
  topic: number,
  subcommand: number,
): boolean {
  for (let index = topic + 1; index < words.length; index++) {
    if (index === subcommand) continue;
    const word = words[index] ?? "";
    if (["-h", "--hostname", "-u", "--user"].includes(word)) index++;
    else if (/^(?:-t|--show-token)(?:=.*)?$/su.test(word)) return true;
  }
  return false;
}

/**
 * Detect explicit stored-token output; preserve ordinary status/help and unresolved normalization.
 *
 * @param command - shell segment that may request stored GitHub authentication material
 * @returns whether it explicitly discloses a token, or null when normalization was unresolved
 */
export function isGhTokenDisclosure(command: string): boolean | null {
  const normalized = normalizeGitPolicyCandidate(command);
  if (normalized === null) return null;
  const words = splitPolicyShellWords(normalized);
  const first = words[0] ?? "";
  if (first.slice(first.lastIndexOf("/") + 1) !== "gh") return false;
  const stripped = stripPolicyShellRedirections(normalized);
  if (stripped === null) return true;
  return ghAuthShowsToken(splitPolicyShellWords(stripped));
}

/**
 * Distinguish GitHub authentication output from ordinary status and help.
 *
 * @param words - normalized GitHub CLI invocation and decoded arguments
 * @returns true for an auth operation that reveals a stored token
 */
function ghAuthShowsToken(words: readonly string[]): boolean {
  const topic = ghSkipOptionsIndex(words, 1);
  if (asciiLowerCase(words[topic] ?? "") !== "auth") return false;
  const subcommand = ghSkipOptionsIndex(words, topic + 1);
  switch (asciiLowerCase(words[subcommand] ?? "")) {
    case "token":
      return !(
        words.length === subcommand + 2 && words[subcommand + 1] === "--help"
      );
    case "status":
      return ghStatusShowsToken(words, topic, subcommand);
    case "git-credential":
      return words[subcommand + 1] === "get";
    default:
      return false;
  }
}

/**
 * Check the prepared Git invocation for credential output without reading the credential store.
 *
 * @param git - prepared Git stage from the enclosing policy evaluator
 * @returns true for a Git invocation that writes credential material to its output
 */
export function isGitCredentialDisclosure(git: GitCommandContext): boolean {
  const [command, action] = git.commandWords;
  if (command === "credential") return action === "fill";
  return (
    (command ?? "").startsWith("credential-") &&
    git.commandWords.slice(1).includes("get")
  );
}

/** Accumulates ordinary arguments and file-opening redirect targets while preserving shell quoting. */
interface SecretRedirectionState {
  words: string[];
  redirects: string[];
  word: string;
  quote: string;
  escaped: boolean;
  redirect: 0 | 1 | 2;
}

/**
 * Consume quoted path text before operators can change redirect attribution.
 *
 * @param state - current word, escape, and quote state
 * @param character - current shell character; empty marks the end
 * @returns true for consumed text, false for unquoted grammar, or null when no complete word remains
 */
function consumeSecretQuote(
  state: SecretRedirectionState,
  character: string,
): boolean | null {
  if (state.escaped) {
    if (!character) return null;
    state.word += character;
    state.escaped = false;
    return true;
  }
  if (state.quote !== "'" && character === "\\") {
    state.word += character;
    state.escaped = true;
    return true;
  }
  if (state.quote) {
    state.word += character;
    if (character === state.quote) state.quote = "";
    return true;
  }
  if (character === "'" || character === '"') {
    state.word += character;
    state.quote = character;
    return true;
  }
  return false;
}

/**
 * Retain the completed word under its current argument or redirect role.
 *
 * @param state - scanner holding the buffered word and pending redirect
 * @param character - boundary token used to recognize a descriptor
 * @returns nothing after updating the arguments or redirect list
 */
function flushSecretWord(
  state: SecretRedirectionState,
  character: string,
): void {
  if (!state.word) return;
  if (state.redirect === 1) state.redirects.push(state.word);
  else if (state.redirect === 0) {
    const descriptor = /^([0-9]+|\{[A-Za-z_][A-Za-z0-9_]*\})$/u.test(
      state.word,
    );
    if (!/[<>]/u.test(character) || !descriptor) state.words.push(state.word);
  }
  state.word = "";
  state.redirect = 0;
}

/**
 * Recognize file redirects separately from redirections whose input remains shell data.
 *
 * @param rest - unconsumed shell text starting at the proposed redirect
 * @returns operator width and kind, or null for a construct requiring full evaluation
 */
function secretRedirectWidth(
  rest: string,
): { width: number; kind: 1 | 2 } | null {
  if (rest.startsWith("<<<")) return { width: 3, kind: 2 };
  if (/^(<<|<\(|>\()/u.test(rest)) return null;
  if (rest.startsWith("&>>")) return { width: 3, kind: 1 };
  if (/^(>>|>&|<&|<>|>\||&>)/u.test(rest)) return { width: 2, kind: 1 };
  return { width: 1, kind: 1 };
}

/**
 * Flush the preceding word and account for redirects at this delimiter.
 *
 * @param state - scanner whose pending redirect and operands are updated
 * @param input - complete shell text for operator lookahead
 * @param index - current unquoted delimiter offset
 * @returns the number of characters consumed, or null when the boundary needs full policy evaluation
 */
function consumeSecretBoundary(
  state: SecretRedirectionState,
  input: string,
  index: number,
): number | null {
  const character = input[index] ?? "";
  flushSecretWord(state, character);
  if (/[<>]/u.test(character) || input.slice(index, index + 2) === "&>") {
    if (state.redirect !== 0) return null;
    const operator = secretRedirectWidth(input.slice(index));
    if (operator === null) return null;
    state.redirect = operator.kind;
    return operator.width;
  }
  return /[|&;]/u.test(character) ? null : 1;
}

/**
 * Split file-opening redirects from arguments; null keeps compound or malformed syntax under full policy evaluation.
 *
 * @param input - shell text before path policy attributes file operands
 * @returns argument words and file redirects, or null when attribution would be unsafe
 */
export function splitSecretRedirections(
  input: string,
): { words: string[]; redirects: string[] } | null {
  const state: SecretRedirectionState = {
    words: [],
    redirects: [],
    word: "",
    quote: "",
    escaped: false,
    redirect: 0,
  };
  for (let index = 0; index <= input.length; index++) {
    const character = input[index] ?? "";
    const quoted = consumeSecretQuote(state, character);
    if (quoted === null) return null;
    if (quoted) continue;
    if (character !== "" && !/[ \t\r\n\v\f<>|&;]/u.test(character)) {
      state.word += character;
      continue;
    }
    const width = consumeSecretBoundary(state, input, index);
    if (width === null) return null;
    index += width - 1;
  }
  return state.quote || state.redirect !== 0
    ? null
    : { words: state.words, redirects: state.redirects };
}

/**
 * Recover wrapper operand boundaries even when normalized shell text was joined.
 *
 * @param original - source words that still include the wrapper
 * @param output - decoded words of its normalized command
 * @param normalized - normalized executable text used for fallback matching
 * @returns length of the wrapper prefix before the literal output command
 */
function literalPrefixLength(
  original: readonly string[],
  output: readonly string[],
  normalized: string,
): number {
  const prefix = original.length - output.length;
  if (
    prefix >= 0 &&
    output.every((word, index) => word === original[prefix + index])
  )
    return prefix;
  // Shell-text wrappers join argv; recover the exact suffix instead of treating wrapper files as output data.
  return original.findIndex(
    (_, index) => joinPolicyShellWords(original, index) === normalized,
  );
}

/**
 * Exempt proven echo/printf data while retaining wrapper file operands and normalized redirects.
 *
 * @param command - shell segment that may only display literal text
 * @returns retained wrapper operands and redirects, or null when the literal output case cannot be proven
 */
export function literalOutputPrefixCandidate(command: string): string | null {
  const normalized = normalizePolicyCommandCandidate(command);
  if (normalized === null) return null;
  const output = splitPolicyShellWords(normalized);
  const first = output[0] ?? "";
  if (!["echo", "printf"].includes(first.slice(first.lastIndexOf("/") + 1)))
    return null;
  const split = splitSecretRedirections(normalized);
  if (split === null) return null;
  const original = splitPolicyShellWords(command);
  const prefix = literalPrefixLength(original, output, normalized);
  if (prefix < 0) return null;
  const retained = original
    .slice(0, prefix)
    .filter((word) => !/^[A-Za-z_][A-Za-z0-9_]*=/u.test(word));
  const prefixText = retained
    .map((word) => joinPolicyShellWords([word], 0, "argv") + " ")
    .join("");
  return prefixText + split.redirects.join(" ") + " ";
}

/** Join words as Bash `printf '%s '` does: each word gets a trailing space, and no words still print one space. */
function spaceTerminatedWords(words: readonly string[]): string {
  return words.length === 0 ? " " : words.map((word) => `${word} `).join("");
}

/** Original and normalized scan views with the command-specific facts needed for secret-path attribution. */
interface SecretTextScan {
  text: string;
  touches: boolean;
  allowed: boolean;
}

/** Separate redirect targets from command words; a proven literal output prefix that names no secret allows the segment. */
function scanSecretRedirections(context: PolicySegmentContext): SecretTextScan {
  const command = context.trimmed;
  const scan = { text: command, touches: false, allowed: false };
  const eligible =
    context.verb === "echo" ||
    context.verb === "printf" ||
    command.includes("<") ||
    command.includes(">");
  const split = eligible ? splitSecretRedirections(command) : null;
  if (split === null) return scan;
  scan.text = spaceTerminatedWords(split.words);
  if (isSecretPathTouch(spaceTerminatedWords(split.redirects), context.verb)) {
    scan.touches = true;
    return scan;
  }
  const prefix = literalOutputPrefixCandidate(scan.text)?.replace(/\n+$/u, "");
  if (prefix === undefined) return scan;
  if (isSecretPathTouch(prefix, context.verb)) scan.touches = true;
  else scan.allowed = true;
  return scan;
}

/** Refuse token and credential output; a Git command Git itself cannot resolve keeps the destructive scope it has in the reference. */
async function credentialDisclosureDenial(
  command: string,
  options: GitCommandOptions,
): Promise<{ denial: PolicyDenial | null; git: GitCommandContext | null }> {
  /** Carry the credential warning to the provider and end Git inspection for this request. */
  const secret = (reason: string) => ({
    denial: { scope: "secret", reason },
    git: null,
  });
  const token = isGhTokenDisclosure(command);
  if (token === null) return secret(syntaxRefusal);
  if (token)
    return secret(
      "GitHub authentication token output exposes a stored credential to the agent. Use gh auth status without token display.",
    );
  const candidate = normalizeGitPolicyCandidate(command);
  if (candidate === null) return secret(syntaxRefusal);
  const inspection = await inspectGitCommand(candidate, options);
  if (inspection.kind === "unresolved")
    return {
      denial: { scope: "destructive", reason: inspection.reason },
      git: null,
    };
  if (inspection.kind === "other") return { denial: null, git: null };
  return isGitCredentialDisclosure(inspection.context)
    ? secret(
        "Git credential output exposes stored passwords or tokens to the agent. Use git config --get credential.helper or request sanitized status.",
      )
    : { denial: null, git: inspection.context };
}

/** Scan search operands when this is a search or `git grep` command; undefined means the search rule does not apply. */
function searchCommandTouchesSecret(
  context: PolicySegmentContext,
  git: GitCommandContext | null,
): boolean | null | undefined {
  const { trimmed, verb, normalized } = context;
  // Ordered-letter checks are deliberate supersets: quotes or escapes can split the visible grep/log spelling.
  if (
    !isSearchCommandVerb(verb) &&
    !(verb === "git" && /g.*r.*e.*p/su.test(normalized))
  )
    return undefined;
  const candidate = secretSearchCommandCandidate(trimmed, git);
  return candidate === null
    ? undefined
    : searchFileOperandsTouchSecret(candidate);
}

/**
 * Only a complete metadata check may name .env. Pipeline stages and substitutions
 * run at greater depth, where a reader could consume the listed file name.
 */
function isEnvMetadataCheck(context: PolicySegmentContext): boolean {
  if (context.depth !== 0 || !context.standalone) return false;
  const command = context.trimmed.trimEnd().replaceAll(/[ \t]+/gu, " ");
  return (
    /^\[ -f \.[Ee][Nn][Vv] \]$/u.test(command) ||
    /^(?:test -f|ls(?: -[al]+)?|git (?:ls-files|check-ignore)(?: --)?) \.[Ee][Nn][Vv]$/u.test(
      command,
    )
  );
}

/** Pick the operand scan for this verb: curl options, search operands, git log paths, or the generic path scan; null cannot be inspected. */
function commandTouchesSecret(
  context: PolicySegmentContext,
  text: string,
  git: GitCommandContext | null,
): boolean | null {
  const { trimmed, verb, normalized } = context;
  if (verb === "curl") {
    const curl = curlFileOperandsTouchSecret(trimmed);
    if (curl !== false) return curl;
  }
  const search = searchCommandTouchesSecret(context, git);
  if (search !== undefined) return search;
  if (verb === "git" && git !== null && /l.*o.*g/su.test(normalized)) {
    const candidate = gitLogCandidateWithoutSearchValues(trimmed, git);
    if (candidate !== null) return isSecretPathTouch(candidate, verb);
  }
  if (isSecretPathTouch(text, verb)) return true;
  // A value in front can hold a quote that hides the file name, so the command is also judged without it: `x="$(...)" cat 'server.key'`.
  const command = normalizePolicyCommandCandidate(text);
  return command !== null && isSecretPathTouch(command, verb);
}

/**
 * Apply the secret-file rules to one prepared segment: token and credential output, curl uploads, search and git log
 * operands, redirect targets and literal output, then the generic credential-path scan, e.g. `cat .env` or `grep x ~/.ssh/id_rsa`.
 * A segment with several real pipeline stages is skipped because preparation already checked each stage on its own.
 *
 * @param context - the prepared segment
 * @param options - Git's directory, deadline and environment for the one Git inspection the credential and search rules share
 * @returns the first denial, scoped `secret`, or `destructive` when Git's own command cannot be resolved; null when allowed
 */
export async function checkSecretSegment(
  context: PolicySegmentContext,
  options: GitCommandOptions,
): Promise<PolicyDenial | null> {
  if (context.hasPipe) {
    const stages = splitPolicyTopLevelPipelineStages(
      context.trimmed,
      context.inlineCommandHost,
    );
    if (stages.kind === "segments" && stages.segments.length > 1) return null;
  }
  const scan = scanSecretRedirections(context);
  if (scan.allowed) return null;
  const disclosure = await credentialDisclosureDenial(context.trimmed, options);
  if (disclosure.denial !== null) return disclosure.denial;
  const touches =
    scan.touches ||
    (!isEnvMetadataCheck(context) &&
      commandTouchesSecret(context, scan.text, disclosure.git));
  if (touches === null) return { scope: "secret", reason: syntaxRefusal };
  return touches ? secretFileDenial() : null;
}

/**
 * Use the same refusal for shell commands and native file tools.
 *
 * @param fileName - final filename from a file tool; left out for shell commands, whose words can hold anything
 * @returns the secret policy's denial for the provider
 */
export function secretFileDenial(fileName = ""): PolicyDenial {
  return {
    scope: "secret",
    reason:
      `Secret-file access${fileName && ` (${fileName})`}. ` +
      "Reading or editing .env / SSH/AWS/GCP keys / credentials through the agent is an exfil risk. Use a checked-in example or ask the user for sanitized fields. To see whether a project file exists, list its folder, e.g. ls -la config.",
  };
}
