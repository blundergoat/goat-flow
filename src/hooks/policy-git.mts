/** Classify Git configuration command payloads without evaluating or launching their contents. */
import { asciiLowerCase, type PolicyDenial } from "./policy-input.mjs";
import type { PolicySegmentEvaluator } from "./policy-substitutions.mjs";
import {
  environmentNameExpansion,
  normalizePolicyGitExecutableWord,
  splitPolicyEnvironmentWords,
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
    /^GIT_CONFIG_(?:KEY|VALUE)_[0-9]+$/u.test(name)
  );
}

/**
 * Whether a name mixes expansions with literal text.
 * Scripts load ordinary settings with `export "$k=$v"`, so a name that is only expansions says nothing about Git.
 */
function isPartlyComputed(parts: readonly string[]): boolean {
  return parts.length > 1 && parts.some((part) => part !== "");
}

/**
 * Split a computed variable name into the literal text around its expansions, e.g. `${n}GLOBAL=/tmp/x` gives `["", "GLOBAL"]`.
 *
 * @param word - decoded shell word that may start with a computed name
 * @returns the literal parts in order, or null when the name is literal, has no literal text at all or cannot name a variable
 */
function computedNameParts(word: string): string[] | null {
  if (!word.includes(environmentNameExpansion)) return null;
  const name = word.split("=", 1)[0]?.replace(/\+$/u, "") ?? "";
  const parts = name.split(environmentNameExpansion);
  return isPartlyComputed(parts) &&
    parts.every((part) => /^[A-Za-z0-9_]*$/u.test(part))
    ? parts
    : null;
}

/** Whether some expansion values turn the literal parts into this exact name. */
function canSpellName(parts: readonly string[], name: string): boolean {
  const first = parts[0] ?? "";
  const last = parts.at(-1) ?? "";
  const end = name.length - last.length;
  if (!name.startsWith(first) || !name.endsWith(last)) return false;
  let position = first.length;
  for (const part of parts.slice(1, -1)) {
    const found = name.indexOf(part, position);
    if (found < 0) return false;
    position = found + part.length;
  }
  return position <= end;
}

/**
 * List the Git configuration variables a computed name could select, e.g. `GIT_CONFIG_$n` but not `APP_$n`.
 *
 * @param word - decoded shell word after a declaration verb or before a hosted command
 * @returns possible variable names; empty for a literal name or one that cannot spell a Git configuration source
 */
export function computedGitConfigSources(word: string): string[] {
  const parts = computedNameParts(word);
  if (parts === null) return [];
  // All literal digits must land in the index. A zero covers the case where the expansion supplies every digit.
  const index = parts.join("").replace(/[^0-9]+/gu, "") || "0";
  return [
    ...[...gitConfigSourceVariables].filter((name) =>
      canSpellName(parts, name),
    ),
    ...["GIT_CONFIG_KEY_", "GIT_CONFIG_VALUE_"].filter((name) =>
      canSpellName(parts, name + index),
    ),
  ];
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

/** Whether a setting's computed name could select a Git configuration source; a bare expansion shows no setting to judge. */
function setsComputedGitSource(word: string): boolean {
  return word.includes("=") && computedGitConfigSources(word).length > 0;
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
  // `env "GIT_CONFIG_$n=file" git st` selects a config source without spelling its name.
  const hostsGit = canHostGitCommand(verb);
  if (hostsGit && setsComputedGitSource(word)) return true;
  return (
    /^(HOME|XDG_CONFIG_HOME|GIT_DIR|GIT_COMMON_DIR)\+?=/u.test(word) &&
    (scanAfterVerb || hostsGit)
  );
}

/**
 * Refuse visible config-source changes before prefix normalization can hide them from alias inspection.
 *
 * @param raw - original segment including assignments that wrapper normalization can hide
 * @param verb - normalized command name used to determine whether Git may run
 * @param priorSourceChange - whether an earlier segment selected an unverified config source
 * @returns true when alias inspection cannot rely on the effective Git config
 */
export function isGitConfigEnvironmentUnresolved(
  raw: string,
  verb: string,
  priorSourceChange = false,
): boolean {
  if (priorSourceChange && canHostGitCommand(verb)) return true;
  const words = splitPolicyEnvironmentWords(raw);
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

/** Read the command a setting such as `GIT_PAGER=less` gives Git, including a computed name that can spell one of those variables. */
function gitCommandSetting(word: string): string | null {
  const assignment = environmentAssignment.exec(word);
  if (assignment !== null)
    return isGitCommandEnvironmentVariable(assignment[1] ?? "")
      ? (assignment[2] ?? "")
      : null;
  const parts = word.includes("=") ? computedNameParts(word) : null;
  return parts !== null &&
    [...gitCommandEnvironmentVariables].some((name) =>
      canSpellName(parts, name),
    )
    ? word.slice(word.indexOf("=") + 1)
    : null;
}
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
      words.splice(
        index,
        2,
        ...splitPolicyEnvironmentWords(words[index + 1] ?? ""),
      );
      continue;
    }
    if (word.startsWith("--split-string=")) {
      words.splice(
        index,
        1,
        ...splitPolicyEnvironmentWords(word.slice("--split-string=".length)),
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
  const words = splitPolicyEnvironmentWords(raw);
  const first = words[0] ?? "";
  const hosted: string[] = [];
  const isEnv = first.slice(first.lastIndexOf("/") + 1) === "env";
  for (const word of words.slice(isEnv ? skipEnvOptions(words) : 0)) {
    // env accepts any word with `=` as a setting; a shell accepts only plain names.
    if (!(isEnv ? word.includes("=") : environmentAssignment.test(word))) break;
    const hostedCommand = gitCommandSetting(word);
    if (hostedCommand !== null) hosted.push(hostedCommand);
  }
  return hosted;
}

/** Read one declaration operand's command-hosting value; options and the declaration word itself carry none. */
function exportedAssignmentCommand(word: string, verb: string): string | null {
  if (word.startsWith("-") || word.startsWith("+")) return null;
  if (word.slice(word.lastIndexOf("/") + 1) === verb) return null;
  return gitCommandSetting(word);
}

/** Read command-hosting values that `export` or any `-x` declaration hands to a later Git command; a plain declaration stays shell-local. */
function exportedEnvironmentCommands(raw: string, verb: string): string[] {
  const words = splitPolicyEnvironmentWords(raw);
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
