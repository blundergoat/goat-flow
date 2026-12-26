/** Classify Git configuration command payloads without evaluating or launching their contents. */
import { asciiLowerCase, type PolicyDenial } from "./policy-input.mjs";
import type { PolicySegmentEvaluator } from "./policy-substitutions.mjs";
import {
  normalizePolicyGitExecutableWord,
  splitPolicyShellWords,
} from "./policy-words.mjs";

const literalCommandKeys = new Set([
  "core.pager",
  "core.fsmonitor",
  "core.editor",
  "core.sshcommand",
  "core.askpass",
  "core.gitproxy",
  "core.alternaterefscommand",
  "diff.external",
  "interactive.difffilter",
  "sequence.editor",
  "gpg.program",
  "gpg.ssh.defaultkeycommand",
  "imap.tunnel",
  "instaweb.httpd",
  "gc.recentobjectshook",
  "uploadpack.packobjectshook",
]);
const scopedCommandKey =
  /^(?:diff\..*\.(?:command|textconv)|difftool\..*\.cmd|filter\..*\.(?:clean|smudge|process)|merge\..*\.driver|mergetool\..*\.cmd|pager\..*|gpg\..*\.program|sendemail(?:\..*)?\.(?:sendmailcmd|tocmd|cccmd|headercmd)|(?:browser|guitool|man)\..*\.cmd|remote\..*\.(?:uploadpack|receivepack))$/su;
const credentialHelperKey = /^credential(?:\..*)?\.helper$/su;
const externalTransportKey =
  /^(?:remote\..*\.(?:url|pushurl)|submodule\..*\.url)$/su;
const submoduleUpdateKey = /^submodule\..*\.update$/su;

/**
 * Identify configuration values Git executes as command text using the reference's ASCII key folding.
 *
 * @param key - Git key as supplied on the command line
 * @returns true when the key's setting is inherently executable
 */
export function gitConfigKeyRunsCommand(key: string): boolean {
  const normalized = asciiLowerCase(key);
  return (
    literalCommandKeys.has(normalized) || scopedCommandKey.test(normalized)
  );
}

/**
 * Identify environment-backed Git keys whose command payload cannot be proved from the command alone.
 *
 * @param key - Git key whose setting comes from the environment
 * @returns true for a directly executable setting or one whose content could select a command
 */
export function gitConfigKeyMayHostCommand(key: string): boolean {
  const normalized = asciiLowerCase(key);
  return (
    gitConfigKeyRunsCommand(normalized) ||
    credentialHelperKey.test(normalized) ||
    externalTransportKey.test(normalized) ||
    submoduleUpdateKey.test(normalized)
  );
}

/**
 * Apply Git's credential/submodule transformations; null means the value contains no command payload.
 *
 * @param key - Git configuration key identifying the setting's syntax
 * @param configOperand - the existing setting text before Git's command-specific conversion
 * @returns the command text for inspection, or null when the setting contributes none
 */
export function gitConfigCommandPayload(
  key: string,
  configOperand: string,
): string | null {
  const normalized = asciiLowerCase(key);
  if (externalTransportKey.test(normalized))
    return configOperand.startsWith("ext::") ? configOperand : null;
  if (submoduleUpdateKey.test(normalized))
    return configOperand.startsWith("!") ? configOperand.slice(1) : null;
  if (credentialHelperKey.test(normalized)) {
    if (configOperand === "") return null;
    if (configOperand.startsWith("!")) return configOperand.slice(1);
    return configOperand.startsWith("/")
      ? configOperand
      : "git credential-" + configOperand;
  }
  return gitConfigKeyRunsCommand(normalized) ? configOperand : null;
}

const gitConfigSourceVariables = new Set([
  "HOME",
  "XDG_CONFIG_HOME",
  "GIT_DIR",
  "GIT_COMMON_DIR",
  "GIT_CONFIG",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
  "GIT_CONFIG_COUNT",
  "GIT_CONFIG_PARAMETERS",
]);
const gitCommandEnvironmentVariables = new Set([
  "GIT_EXTERNAL_DIFF",
  "GIT_SSH",
  "GIT_SSH_COMMAND",
  "GIT_PAGER",
  "PAGER",
  "GIT_EDITOR",
  "GIT_SEQUENCE_EDITOR",
  "EDITOR",
  "VISUAL",
  "GIT_PROXY_COMMAND",
  "GIT_ASKPASS",
  "SSH_ASKPASS",
]);

/**
 * Identify case-sensitive variable names that can select a different Git configuration source.
 *
 * @param name - case-sensitive shell variable before assignment parsing
 * @returns true when changing the name can select different Git configuration
 */
export function isGitConfigSourceVariable(name: string): boolean {
  return (
    gitConfigSourceVariables.has(name) ||
    name.startsWith("GIT_CONFIG_KEY_") ||
    name.startsWith("GIT_CONFIG_VALUE_")
  );
}

/**
 * HOME and XDG_CONFIG_HOME remain visible to Git after an otherwise unexported shell declaration.
 *
 * @param name - variable changed by a shell declaration
 * @returns true for the Git config directory variables that remain visible without a new export
 */
export function isGitConfigSourceAmbientlyExported(name: string): boolean {
  return name === "HOME" || name === "XDG_CONFIG_HOME";
}

/**
 * Identify environment values Git executes, keeping ordinary variables and key casing unchanged.
 *
 * @param name - case-sensitive variable name from the command environment
 * @returns true when Git may execute its setting as a command
 */
export function isGitCommandEnvironmentVariable(name: string): boolean {
  return gitCommandEnvironmentVariables.has(name);
}

const gitHostingVerbs = new Set([
  "git",
  "bash",
  "sh",
  "zsh",
  "dash",
  "find",
  "xargs",
  "parallel",
]);
const exportingDeclarations = new Set(["declare", "typeset", "local"]);
const emptySafeConfigSources = new Set([
  "GIT_CONFIG_PARAMETERS",
  "GIT_CONFIG_GLOBAL",
  "GIT_CONFIG_SYSTEM",
]);

/** Include wrappers that can launch Git when an earlier segment changed its configuration source. */
function canHostGitCommand(verb: string): boolean {
  return gitHostingVerbs.has(verb) || verb.startsWith("git-");
}

/** Detect an exporting declaration without treating its later operand values as option flags. */
function doesDeclarationExport(
  words: readonly string[],
  verb: string,
): boolean {
  if (!exportingDeclarations.has(verb)) return false;
  let sawDeclaration = false;
  let isExported = false;
  for (const word of words) {
    if (!sawDeclaration) {
      sawDeclaration = word.slice(word.lastIndexOf("/") + 1) === verb;
      continue;
    }
    if (word === "--") continue;
    if (word.startsWith("-")) isExported = isExported || word.includes("x");
    else if (!word.startsWith("+")) break;
  }
  return isExported;
}

/**
 * `/dev/null` gives Git an empty config file, which cannot add an alias or a command.
 * That holds only while nothing else in the request can repoint the variable, e.g. a later `for` or `declare` after an export.
 *
 * @param request - complete command text, before heredoc text is hidden
 * @returns true when every mention of the two config-file variables assigns `/dev/null`
 */
export function usesOnlyNullGitConfigFiles(request: string): boolean {
  if (request.includes("$'")) return false;
  const unquoted = request.replaceAll("\\\n", "").replace(/["'\\]/gu, "");
  return !/GIT_CONFIG_(?:GLOBAL|SYSTEM)(?!=\/dev\/null(?:[ \t\r\n\v\f;&|)}\x60]|$))/u.test(
    unquoted,
  );
}

/**
 * Decode a segment for the config-source checks, leaving out `/dev/null` config files that nothing in the request can repoint.
 *
 * @param segment - raw shell segment, including its assignments
 * @param nullConfigIsFinal - result of `usesOnlyNullGitConfigFiles`; when absent or false, every word is kept
 * @returns decoded words in their original order
 */
export function gitConfigSourceWords(
  segment: string,
  nullConfigIsFinal?: boolean,
): string[] {
  const words = splitPolicyShellWords(segment);
  if (!nullConfigIsFinal) return words;
  return words.filter(
    (word) => !/^GIT_CONFIG_(?:GLOBAL|SYSTEM)=\/dev\/null$/u.test(word),
  );
}

/** Empty config overrides retain their existing safe meaning; nonliteral sources remain unproved. */
function isVisibleGitSourceAssignmentUnresolved(
  word: string,
  scanAfterVerb: boolean,
  verb: string,
): boolean {
  const config =
    /^(GIT_CONFIG_(COUNT|PARAMETERS|KEY_[0-9]+|VALUE_[0-9]+|GLOBAL|SYSTEM))=(.*)$/su.exec(
      word,
    );
  if (config !== null) {
    const name = config[1] ?? "";
    const injectedSetting = config[3] ?? "";
    if (name === "GIT_CONFIG_COUNT") return injectedSetting !== "0";
    return !emptySafeConfigSources.has(name) || injectedSetting !== "";
  }
  return (
    /^(HOME|XDG_CONFIG_HOME|GIT_DIR|GIT_COMMON_DIR)\+?=/u.test(word) &&
    (scanAfterVerb || canHostGitCommand(verb))
  );
}

/**
 * Refuse visible config-source changes before prefix normalization can hide them from alias inspection.
 *
 * @param raw - original segment including assignments that wrapper normalization can hide
 * @param verb - normalized command name used to determine whether Git may run
 * @param priorSourceChange - whether an earlier segment selected an unverified config source
 * @param nullConfigIsFinal - whether the request never gives the config-file variables a value other than `/dev/null`
 * @returns true when alias inspection cannot rely on the effective Git config
 */
export function isGitConfigEnvironmentUnresolved(
  raw: string,
  verb: string,
  priorSourceChange = false,
  nullConfigIsFinal?: boolean,
): boolean {
  if (priorSourceChange && canHostGitCommand(verb)) return true;
  const words = gitConfigSourceWords(raw, nullConfigIsFinal);
  const scanAfterVerb = verb === "export" || doesDeclarationExport(words, verb);
  for (const word of words) {
    const commandWord = normalizePolicyGitExecutableWord(word);
    if (
      verb !== "" &&
      !scanAfterVerb &&
      commandWord.slice(commandWord.lastIndexOf("/") + 1) === verb
    )
      break;
    if (isVisibleGitSourceAssignmentUnresolved(word, scanAfterVerb, verb))
      return true;
  }
  return false;
}

const environmentAssignment = /^([A-Za-z_][A-Za-z0-9_]*)=([^]*)$/u;
const shellDeclarationVerbs = new Set([
  "export",
  "declare",
  "typeset",
  "local",
  "readonly",
]);

/** Expand env split strings and skip option operands so command-hosting assignments reach inspection. */
function skipEnvOptions(words: string[]): number {
  let index = 1;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--") return index + 1;
    if (["-S", "-s", "--split-string"].includes(word)) {
      words.splice(index, 2, ...splitPolicyShellWords(words[index + 1] ?? ""));
      continue;
    }
    if (word.startsWith("--split-string=")) {
      words.splice(
        index,
        1,
        ...splitPolicyShellWords(word.slice("--split-string=".length)),
      );
      continue;
    }
    if (["-u", "--unset", "-C", "--chdir"].includes(word)) index += 2;
    else if (word.startsWith("-")) index++;
    else break;
  }
  return index;
}

/** Read command-hosting values from the assignments that prefix a Git command; a later argument quoting the same text is data. */
function gitPrefixEnvironmentCommands(raw: string): string[] {
  const words = splitPolicyShellWords(raw);
  const first = words[0] ?? "";
  const hosted: string[] = [];
  let index =
    first.slice(first.lastIndexOf("/") + 1) === "env"
      ? skipEnvOptions(words)
      : 0;
  for (; index < words.length; index++) {
    const assignment = environmentAssignment.exec(words[index] ?? "");
    if (assignment === null) break;
    if (isGitCommandEnvironmentVariable(assignment[1] ?? ""))
      hosted.push(assignment[2] ?? "");
  }
  return hosted;
}

/** Read one declaration operand's command-hosting value; options and the declaration word itself carry none. */
function exportedAssignmentCommand(word: string, verb: string): string | null {
  if (word.startsWith("-") || word.startsWith("+")) return null;
  if (word.slice(word.lastIndexOf("/") + 1) === verb) return null;
  const assignment = environmentAssignment.exec(word);
  return assignment && isGitCommandEnvironmentVariable(assignment[1] ?? "")
    ? (assignment[2] ?? "")
    : null;
}

/** Read command-hosting values that `export` or any `-x` declaration hands to a later Git command; a plain declaration stays shell-local. */
function exportedEnvironmentCommands(raw: string, verb: string): string[] {
  const words = splitPolicyShellWords(raw);
  const exported =
    verb === "export" ||
    words.some((word) => word.startsWith("-") && word.includes("x"));
  if (!exported) return [];
  return words
    .map((word) => exportedAssignmentCommand(word, verb))
    .filter((value): value is string => value !== null);
}

/**
 * Give each command a Git environment variable carries its own verdict, e.g. the `rm -rf x` in `GIT_EDITOR='rm -rf x' git commit`
 * or in `export GIT_SSH_COMMAND='rm -rf x'`; Git runs these values just as it runs a `-c` command setting.
 *
 * @param raw - the trimmed segment text, before prefix assignments are normalized away
 * @param verb - the segment's command word; only Git commands and shell declarations can carry these values
 * @param depth - the nesting depth of the segment; each value is evaluated at depth + 1
 * @param evaluate - the complete segment policy for each nonempty value
 * @returns the first nested denial, or null when every carried command is allowed
 */
export async function checkGitCommandEnvironment(
  raw: string,
  verb: string,
  depth: number,
  evaluate: PolicySegmentEvaluator,
): Promise<PolicyDenial | null> {
  let hosted: string[] = [];
  if (verb === "git" || verb.startsWith("git-"))
    hosted = gitPrefixEnvironmentCommands(raw);
  else if (shellDeclarationVerbs.has(verb))
    hosted = exportedEnvironmentCommands(raw, verb);
  for (const payload of hosted) {
    if (payload === "") continue;
    const denial = await evaluate(payload, depth + 1);
    if (denial !== null) return denial;
  }
  return null;
}
