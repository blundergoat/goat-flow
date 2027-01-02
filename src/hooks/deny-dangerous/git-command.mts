/**
 * Inspects proposed Git commands and saved aliases for the project's command policy.
 *
 * Use when an agent asks to run Git from the terminal.
 * Policy decisions can explain what the command would do without running the proposed command or alias.
 */
import { spawn } from "node:child_process";
import { homedir } from "node:os";
import { isAbsolute } from "node:path";
import { captureHookProcessUntilDeadline } from "../hook-supervisor.mjs";
import {
  gitConfigCommandPayload,
  gitConfigKeyMayHostCommand,
} from "../policy-git.mjs";
import type { PolicyDenial } from "../policy-input.mjs";
import { detachHookHelper } from "../process-tree.mjs";
import {
  policyUnresolvedSplitRefusal,
  splitPolicyTopLevelPipelineStages,
  trackPolicyGitShellDirectory,
} from "../policy-segments.mjs";
import {
  normalizePolicyCommandCandidate,
  isUnredirectedUnpipedPolicyReadOnly,
  type PolicyReadOnlyContext,
} from "../policy-syntax.mjs";
import {
  dropFirstPolicyShellWord,
  isPolicyAnsiQuoteStart,
  hasPolicyShellWordExpansion,
  joinPolicyShellWords,
  normalizeLeadingPolicyWord,
  normalizePolicyGitExecutableWord,
  splitPolicyCommandWords,
  splitPolicyShellWords,
  splitPolicyShellWordsAfter,
  stripPolicyXargsPayload,
} from "../policy-words.mjs";
import {
  GitAliasState,
  type GitPathspecContext,
  isGitBuiltinWord,
  isGitCommitTarget,
  isGitDestructiveTarget,
  isGitLfsWriteTarget,
  isGitPublicationTarget,
  normalizeGitAliasExpansion,
  recordGitAliasConfig,
  recordGitAliasExpansion,
} from "./patterns-writes.mjs";

/**
 * Keep the shared normalizer's refusal explicit for the eventual policy response owner.
 *
 * @param command - shell segment whose Git invocation is being classified
 * @returns the normalized command or null when the caller must retain the refusal
 */
export function normalizeGitPushCandidate(command: string): string | null {
  return normalizePolicyCommandCandidate(command);
}

/**
 * Expose xargs' child and report env directory operands; unknown option arity remains a refusal.
 *
 * @param command - raw shell stage before peeling wrappers
 * @param visitDirectory - optional callback that records each wrapped change of directory
 * @returns the normalized child command or null when wrapper parsing is unresolved
 */
export function normalizeGitPolicyCandidate(
  command: string,
  visitDirectory?: (directory: string) => void,
): string | null {
  const normalized = normalizePolicyCommandCandidate(
    command,
    false,
    visitDirectory,
  );
  if (normalized === null) return null;
  const candidate = normalized.replace(/\n+$/u, "");
  const payload = stripPolicyXargsPayload(candidate);
  if (payload.kind === "unresolved") return null;
  if (
    payload.kind === "command" &&
    gitSubcommandMayComeFromStdin(payload.command)
  )
    return null;
  return (payload.kind === "command" ? payload.command : candidate).replace(
    /\n+$/u,
    "",
  );
}

/** xargs may append a Git verb after global options; only a literal verb or a terminating query is inspectable. */
function gitSubcommandMayComeFromStdin(command: string): boolean {
  const words = splitPolicyCommandWords(command);
  const executable = normalizePolicyGitExecutableWord(words[0] ?? "");
  if (executable.slice(executable.lastIndexOf("/") + 1) !== "git") return false;
  const context = createGitCommandContext({ directory: "", deadlineAt: 0 });
  consumeGlobalOptions(words, context, command);
  return (
    context.commandWords.length === 0 &&
    !context.globalWords.some((word) =>
      ["--help", "--version", "-h", "-v"].includes(word),
    )
  );
}

/**
 * Recover the invoked alias's command and argv after appending the visible arguments.
 *
 * @param rest - normalized subcommand text after Git global options
 * @param commandWords - decoded direct invocation words retaining argument boundaries
 * @param aliases - alias state recovered from inline or persistent configuration
 * @returns the matching expansion with visible arguments appended, or null for no resolved alias
 */
export function resolveGitInvokedAliasCommand(
  rest: string,
  commandWords: readonly string[],
  aliases: GitAliasState,
): { command: string; words: string[] } | null {
  const split = rest.search(/[ \t\r\n\v\f]/u);
  const invoked = split < 0 ? rest : rest.slice(0, split);
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(invoked)) return null;
  const name = invoked.toLowerCase();
  const expansion = aliases.expansions.get(name);
  if (!expansion) return null;
  const words = [
    ...splitPolicyShellWords(aliases.rawExpansions.get(name) ?? ""),
    ...commandWords.slice(1),
  ];
  return {
    command: expansion + (split < 0 ? "" : " " + rest.slice(split + 1)),
    words,
  };
}

/** The caller supplies its existing deadline; alias inspection never receives a fresh budget. */
export interface GitCommandOptions {
  directory: string;
  deadlineAt: number;
  directoryUnknown?: boolean;
  hostedDirectoryUnknown?: boolean;
  homeDirectory?: string;
  environment?: NodeJS.ProcessEnv;
}

/** A Git stage's arguments, aliases and directory evidence shared by its policy checks. */
export interface GitCommandContext {
  rest: string;
  commandWords: string[];
  globalWords: string[];
  inlineCommands: string[];
  unknownGlobalOption: string;
  unresolvedConfigEnvKey: string;
  aliases: GitAliasState;
  paths: GitPathspecContext;
}

/** Classifies a stage as non-Git, unresolved, or Git with the facts needed for policy decisions. */
export type GitCommandInspection =
  | { kind: "other" }
  | { kind: "unresolved"; reason: string }
  | { kind: "git"; context: GitCommandContext };

const globalValueOptions = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--namespace",
  "--exec-path",
  "--config-env",
  "--attr-source",
  "--shallow-file",
  "--super-prefix",
]);
const aliasLookupOptions = new Set([
  "-c",
  "-C",
  "--git-dir",
  "--work-tree",
  "--config-env",
]);
const globalFlags = new Set([
  "-p",
  "-P",
  "-h",
  "-v",
  "--no-pager",
  "--paginate",
  "--literal-pathspecs",
  "--glob-pathspecs",
  "--noglob-pathspecs",
  "--icase-pathspecs",
  "--help",
  "--version",
  "--html-path",
  "--man-path",
  "--info-path",
  "--no-replace-objects",
  "--no-lazy-fetch",
  "--no-optional-locks",
  "--no-advice",
]);

/** Split only recognized attached forms; Git still validates their values during alias lookup. */
function attachedGlobalOption(
  word: string,
): { option: string; value: string } | null {
  if (/^-[cC].+/su.test(word))
    return { option: word.slice(0, 2), value: word.slice(2) };
  const equals = word.indexOf("=");
  const option = word.slice(0, equals);
  return equals >= 0 &&
    (globalValueOptions.has(option) || option === "--list-cmds")
    ? { option, value: word.slice(equals + 1) }
    : null;
}

/** Preserve Bash's literal directory accumulation and inspect command-bearing config in option order. */
function selectGitDirectory(
  paths: GitPathspecContext,
  directoryOperand: string,
): void {
  const dynamic = /[$`]/u.test(directoryOperand);
  if (isAbsolute(directoryOperand) && !dynamic) {
    paths.selectedDirectory = directoryOperand;
    paths.selectedDirectoryUnknown = false;
  } else {
    paths.selectedDirectory += "/" + directoryOperand;
    if (dynamic) paths.selectedDirectoryUnknown = true;
  }
}

/**
 * Record directory, configuration and hosted-command facts while parsing Git global options.
 *
 * @param context - Git inspection state mutated by the option
 * @param option - recognized global option spelling
 * @param optionOperand - decoded value consumed for this option
 * @returns nothing after retaining the option's relevant context
 */
function recordGlobalValue(
  context: GitCommandContext,
  option: string,
  optionOperand: string,
): void {
  if (option === "-C") selectGitDirectory(context.paths, optionOperand);
  if (option === "-c") {
    recordGitAliasConfig(optionOperand, context.aliases, context.paths);
    const equals = optionOperand.indexOf("=");
    if (equals < 0) return;
    const payload = gitConfigCommandPayload(
      optionOperand.slice(0, equals),
      optionOperand.slice(equals + 1),
    );
    if (payload !== null) context.inlineCommands.push(payload);
  } else if (option === "--config-env") {
    const key = optionOperand.split("=", 1)[0] ?? "";
    if (gitConfigKeyMayHostCommand(key)) context.unresolvedConfigEnvKey = key;
  }
}

/** Keep only repository and configuration options that influence the saved-alias query. */
function retainAliasLookupOption(
  lookupOptions: string[],
  option: string,
  rawWords: string[],
): void {
  if (aliasLookupOptions.has(option)) lookupOptions.push(...rawWords);
}

/** Consume one option; null marks the start of the proposed Git command. */
function consumeGlobalOption(
  words: string[],
  index: number,
  context: GitCommandContext,
  lookupOptions: string[],
): number | null {
  const option = words[index] ?? "";
  if (globalValueOptions.has(option)) {
    const optionOperand = words[index + 1] ?? "";
    retainAliasLookupOption(lookupOptions, option, [option, optionOperand]);
    recordGlobalValue(context, option, optionOperand);
    return index + 2;
  }
  const attached = attachedGlobalOption(option);
  if (attached) {
    retainAliasLookupOption(lookupOptions, attached.option, [option]);
    recordGlobalValue(context, attached.option, attached.value);
  } else if (option === "--bare") lookupOptions.push(option);
  else if (!globalFlags.has(option)) {
    if (!option.startsWith("-")) return null;
    if (!context.unknownGlobalOption) context.unknownGlobalOption = option;
  }
  return index + 1;
}

/** Consume global options once while retaining the argv used by the read-only config query; `command` is the raw text of `words`. */
function consumeGlobalOptions(
  words: string[],
  context: GitCommandContext,
  command: string,
): string[] {
  const lookupOptions: string[] = [];
  let index = 1;
  while (index < words.length) {
    if (words[index] === "--") {
      index++;
      break;
    }
    const next = consumeGlobalOption(words, index, context, lookupOptions);
    if (next === null) break;
    index = next;
  }
  context.globalWords = words.slice(0, index);
  context.commandWords = splitPolicyShellWordsAfter(command, index);
  context.rest = context.commandWords.join(" ");
  return lookupOptions;
}

/**
 * Limit alias lookups to literal Git subcommands outside the built-in list.
 *
 * @param rest - normalized Git text after removing global options
 * @returns the literal possible alias name, or null when it must not be looked up
 */
function invokedAliasName(rest: string): string | null {
  const name = rest.split(/[ \t\r\n\v\f]/u, 1)[0] ?? "";
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(name) && !isGitBuiltinWord(name)
    ? name
    : null;
}

/** Quoted and escaped word state used to recognize a dynamically selected Git executable. */
interface GitExpansionQuote {
  quote: string;
  ansiQuote: boolean;
  escaped: boolean;
}

/** Consume shell quoting before deciding whether a dollar sign expands. */
function consumeGitExpansionQuote(
  state: GitExpansionQuote,
  segment: string,
  index: number,
): boolean {
  const char = segment.charAt(index);
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (char === "\\" && (state.quote !== "'" || state.ansiQuote)) {
    state.escaped = true;
    return true;
  }
  if (char === state.quote) {
    state.quote = "";
    return true;
  }
  if (state.quote === "" && ["'", '"'].includes(char)) {
    state.quote = char;
    state.ansiQuote = isPolicyAnsiQuoteStart(segment, index);
    return true;
  }
  return state.quote === "'";
}

/** Project known variable expansions before wrappers rebuild argv, while quoted and escaped dollars remain literal. */
function projectAssignedGitExpansions(
  segment: string,
  assigned: ReadonlySet<string>,
  marker: string,
): string {
  const quote: GitExpansionQuote = {
    quote: "",
    ansiQuote: false,
    escaped: false,
  };
  let projected = "";
  for (let index = 0; index < segment.length; index++) {
    const char = segment.charAt(index);
    if (!consumeGitExpansionQuote(quote, segment, index) && char === "$") {
      const variable =
        /^\$(?:([A-Za-z_][A-Za-z0-9_]*)|\{([A-Za-z_][A-Za-z0-9_]*)\})/u.exec(
          segment.slice(index),
        );
      if (variable && assigned.has(variable[1] ?? variable[2] ?? "")) {
        projected += marker;
        index += variable[0].length - 1;
        continue;
      }
    }
    projected += char;
  }
  return projected;
}

/**
 * Track literal assignment/declaration segments after wrappers; refuse an expanded executable known to name Git.
 *
 * @param segment - current shell segment whose command may expand a variable
 * @param assigned - names previously bound to literal Git executable spellings
 * @returns true when the command position depends on tracked Git executable expansion
 */
export function usesAssignedGitExecutable(
  segment: string,
  assigned: Set<string>,
): boolean {
  // An input-free marker prevents a literal executable name from being mistaken for an expansion.
  let marker = "__goat_assigned_git_executable__";
  while (segment.includes(marker)) marker += "_";
  const normalized = normalizePolicyCommandCandidate(
    projectAssignedGitExpansions(segment, assigned, marker),
    true,
  );
  if (normalized === null) return false;
  const words = splitPolicyShellWords(normalized);
  if (words[0] === marker) return true;
  if (
    ["export", "declare", "typeset", "local", "readonly"].includes(
      words[0] ?? "",
    )
  ) {
    words.shift();
    while (/^[-+]/u.test(words[0] ?? "")) words.shift();
  }
  recordAssignedGitExecutables(words, assigned);
  return false;
}

/**
 * Update known executable bindings only for a standalone assignment or declaration.
 *
 * @param words - decoded assignment words after their wrapper or declaration
 * @param assigned - known Git executable bindings to update
 * @returns nothing; reassigning a tracked name drops its previous binding
 */
function recordAssignedGitExecutables(
  words: readonly string[],
  assigned: Set<string>,
): void {
  if (!words.every((word) => /^[A-Za-z_][A-Za-z0-9_]*=/u.test(word))) return;
  for (const word of words) {
    const equals = word.indexOf("=");
    const name = word.slice(0, equals);
    const executableBinding = normalizePolicyGitExecutableWord(
      word.slice(equals + 1),
    );
    assigned.delete(name);
    if (/^(?:[^$`]*\/)?git(?:-[A-Za-z0-9_-]+)?$/u.test(executableBinding))
      assigned.add(name);
  }
}

/**
 * Read the named Git alias so the policy can check its expansion before the agent runs it.
 *
 * Spawns a bounded Git config lookup with prompts disabled.
 *
 * @param lookupOptions - Git options that affect which configuration is read. An empty list uses the selected directory's configuration.
 * @returns The alias expansion, or null if missing or unreadable. A non-null reason explains a lookup failure to the agent.
 * @param name - non-builtin Git subcommand selected for alias lookup
 * @param options - directory, environment and remaining policy deadline
 * @throws when Git cannot start, so the evaluator can distinguish a launch fault from a policy refusal
 */
async function readGitAlias(
  name: string,
  lookupOptions: readonly string[],
  options: GitCommandOptions,
): Promise<{ expansion: string | null; reason: string | null }> {
  const remaining = options.deadlineAt - Date.now();
  // A spent or invalid time budget leaves no time to verify what the alias would do.
  if (!Number.isFinite(remaining) || remaining <= 0)
    return {
      expansion: null,
      reason: "Git alias inspection exceeded the hook deadline.",
    };
  // Use the supplied command environment when available and keep the lookup from prompting the user.
  const environment = {
    ...(options.environment ?? process.env),
    GIT_TERMINAL_PROMPT: "0",
  };
  const detached = detachHookHelper(environment);
  const child = spawn(
    "git",
    [
      "-C",
      options.directory,
      ...lookupOptions,
      "config",
      "--get",
      "alias." + name,
    ],
    {
      env: environment,
      detached,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const aliasLookup = await captureHookProcessUntilDeadline(
    child,
    environment,
    remaining,
    process.platform,
    true,
    { ownsProcessGroup: detached },
  );
  // Node reports a missing executable asynchronously. Treat it like a synchronous spawn failure.
  if (aliasLookup.launchError) throw aliasLookup.launchError;
  // Partial or unreadable configuration output cannot establish what the agent's alias would run.
  if (
    aliasLookup.timedOut ||
    aliasLookup.hasExceededOutputLimit ||
    aliasLookup.hasInvalidUtf8Output
  )
    return {
      expansion: null,
      reason:
        "Cannot inspect a saved Git alias within the hook's execution and output limits.",
    };
  // Git uses exit code 1 for a missing alias. Other failures need a config repair or a manual run.
  if (aliasLookup.status === 1) return { expansion: null, reason: null };
  if (aliasLookup.status !== 0)
    return {
      expansion: null,
      reason:
        "Cannot read Git aliases. Fix the Git configuration or ask the user to run the command manually.",
    };
  return { expansion: aliasLookup.stdout.replace(/\n+$/u, ""), reason: null };
}

/**
 * Missing aliases remain unclassified; uncertain config-env lookups retain the history-write guard.
 *
 * @param context - prepared Git invocation and alias state to update
 * @param lookupOptions - global options that select Git's configuration source
 * @param options - directory, environment, and shared deadline for lookup
 * @returns the reason alias inspection could not finish, or null when no refusal reason is needed
 */
export async function recordGitPersistentAlias(
  context: GitCommandContext,
  lookupOptions: readonly string[],
  options: GitCommandOptions,
): Promise<string | null> {
  const name = invokedAliasName(context.rest);
  if (name === null) return null;
  const { expansion, reason } = await readGitAlias(
    name,
    lookupOptions,
    options,
  );
  if (reason !== null) return reason;
  if (expansion === null) {
    if (
      lookupOptions.some(
        (word) => word === "--config-env" || word.startsWith("--config-env="),
      )
    )
      context.aliases.commit = true;
    return null;
  }
  if (!expansion) return null;
  recordGitAliasExpansion(expansion, context.aliases, context.paths);
  context.aliases.expansions.set(
    name.toLowerCase(),
    normalizeGitAliasExpansion(expansion).replace(/\n+$/u, ""),
  );
  context.aliases.rawExpansions.set(name.toLowerCase(), expansion);
  return null;
}

/**
 * Start one Git stage with independent alias state and the caller's directory evidence.
 *
 * @param options - caller context retained before any Git globals are parsed
 * @returns inspection state ready to receive command words and resolved options
 */
function createGitCommandContext(
  options: GitCommandOptions,
): GitCommandContext {
  return {
    rest: "",
    commandWords: [],
    globalWords: [],
    inlineCommands: [],
    unknownGlobalOption: "",
    unresolvedConfigEnvKey: "",
    aliases: new GitAliasState(),
    paths: {
      homeDirectory: options.homeDirectory ?? homedir(),
      commandDirectory: options.directory,
      selectedDirectory: options.directory,
      commandDirectoryUnknown: options.directoryUnknown ?? false,
      selectedDirectoryUnknown: options.directoryUnknown ?? false,
    },
  };
}

/**
 * Check the unexpanded subcommand after skipping the global options already classified.
 *
 * @param normalized - command text that still preserves shell expansions
 * @param context - parsed Git globals used to find the subcommand
 * @param base - normalized executable basename
 * @returns true when a Git subcommand still depends on shell expansion
 */
function hasDynamicGitSubcommand(
  normalized: string,
  context: GitCommandContext,
  base: string,
): boolean {
  if (base !== "git") return false;
  let rawSubcommand = normalized;
  // With no subcommand left, the last value may supply it: `git -C $(echo . push)` runs a push.
  const skipped = context.commandWords.length
    ? context.globalWords
    : context.globalWords.slice(0, -1);
  for (const _word of skipped)
    rawSubcommand = dropFirstPolicyShellWord(rawSubcommand);
  const alias = context.aliases.rawExpansions.get(
    (context.commandWords[0] ?? "").toLowerCase(),
  );
  // An inline alias that starts with a built value, e.g. `-c alias.x=$(cat name) x`, hides the subcommand too.
  return (
    hasPolicyShellWordExpansion(rawSubcommand) ||
    /^!?[$<>\x60]/u.test(alias ?? "")
  );
}

/**
 * Recover repository selection and alias state for all Git rules from one normalized stage.
 *
 * @param command - one raw shell stage to normalize and inspect
 * @param options - directory evidence and existing deadline supplied by the evaluator
 * @returns the Git context or a result identifying an unrelated or unresolved command
 */
export async function inspectGitCommand(
  command: string,
  options: GitCommandOptions,
): Promise<GitCommandInspection> {
  const normalized = normalizeLeadingPolicyWord(command);
  if (normalized === null)
    return {
      kind: "unresolved",
      reason: "Cannot resolve the Git executable word.",
    };
  let words = splitPolicyCommandWords(normalized);
  const executable = normalizePolicyGitExecutableWord(words[0] ?? "");
  words[0] = executable;
  const base = executable.slice(executable.lastIndexOf("/") + 1);
  let invocation = normalized;
  if (base.startsWith("git-")) {
    words = ["git", base.slice(4), ...words.slice(1)];
    invocation = `git ${base.slice(4)} ${dropFirstPolicyShellWord(normalized)}`;
  } else if (base !== "git") return { kind: "other" };
  const context = createGitCommandContext(options);
  const lookupOptions = consumeGlobalOptions(words, context, invocation);
  if (hasDynamicGitSubcommand(normalized, context, base))
    return {
      kind: "unresolved",
      reason:
        "Cannot inspect a dynamic Git subcommand. Use a literal Git subcommand.",
    };
  if (
    context.paths.selectedDirectoryUnknown &&
    !options.hostedDirectoryUnknown &&
    invokedAliasName(context.rest)
  )
    return {
      kind: "unresolved",
      reason:
        "Cannot inspect a saved Git alias after a dynamic directory change. Use a literal directory or ask the user to run the command manually.",
    };
  const reason = await recordGitPersistentAlias(
    context,
    lookupOptions,
    options,
  );
  return reason === null
    ? { kind: "git", context }
    : { kind: "unresolved", reason };
}

/**
 * Detect publication from direct argv, the invoked alias, or a guarded inline alias definition.
 *
 * @param context - prepared Git stage with direct arguments and alias state
 * @returns true when some inspected command or alias can publish
 */
export function isGitPush(context: GitCommandContext): boolean {
  if (
    isGitPublicationTarget(context.rest, {
      mode: "direct",
      commandWords: context.commandWords,
    })
  ) {
    return true;
  }
  const alias = resolveGitInvokedAliasCommand(
    context.rest,
    context.commandWords,
    context.aliases,
  );
  return (
    (alias !== null &&
      isGitPublicationTarget(alias.command, {
        mode: "alias",
        invokedAliasWords: alias.words,
      })) ||
    context.aliases.push
  );
}

/**
 * LFS locks mutate shared server state; unrelated inline aliases do not trigger this rule.
 *
 * @param context - prepared Git stage with original and alias arguments
 * @returns true when an invoked Git LFS operation changes shared lock state
 */
export function isGitLfsLockMutation(context: GitCommandContext): boolean {
  if (
    isGitLfsWriteTarget(context.rest, "locks", {
      mode: "direct",
      commandWords: context.commandWords,
    })
  ) {
    return true;
  }
  const alias = resolveGitInvokedAliasCommand(
    context.rest,
    context.commandWords,
    context.aliases,
  );
  return (
    alias !== null &&
    isGitLfsWriteTarget(alias.command, "locks", {
      mode: "alias",
      invokedAliasWords: alias.words,
    })
  );
}

/**
 * Reset the path uncertainty marker for this decision, retaining original direct and alias argv.
 *
 * @param context - prepared Git stage whose directory uncertainty may be updated
 * @returns true when the direct command or an alias performs a destructive operation
 */
export function isGitDestructive(context: GitCommandContext): boolean {
  context.paths.unknownDirectory = false;
  if (isGitDestructiveTarget(context.rest, context.commandWords, context.paths))
    return true;
  const alias = resolveGitInvokedAliasCommand(
    context.rest,
    context.commandWords,
    context.aliases,
  );
  return (
    (alias !== null &&
      isGitDestructiveTarget(alias.command, alias.words, context.paths)) ||
    context.aliases.destructive
  );
}

/**
 * Detect history writes after appending visible arguments to the invoked alias.
 *
 * @param context - prepared Git stage with direct and resolved alias arguments
 * @returns true when the invocation creates or modifies repository history
 */
export function isGitCommit(context: GitCommandContext): boolean {
  if (
    isGitCommitTarget(context.rest, {
      mode: "direct",
      commandWords: context.commandWords,
    })
  ) {
    return true;
  }
  const alias = resolveGitInvokedAliasCommand(
    context.rest,
    context.commandWords,
    context.aliases,
  );
  return (
    (alias !== null &&
      isGitCommitTarget(alias.command, {
        mode: "alias",
        invokedAliasWords: alias.words,
      })) ||
    context.aliases.commit
  );
}

/**
 * Name the actual history operation when direct argv or a resolved alias proves it.
 *
 * @param context - prepared Git command with direct arguments and alias expansion
 * @returns the refusal naming the operation those facts establish
 */
export function gitHistoryBlockReason(context: GitCommandContext): string {
  let verb = context.commandWords[0] ?? "";
  if (
    !isGitCommitTarget(context.rest, {
      mode: "direct",
      commandWords: context.commandWords,
    })
  ) {
    verb = "";
    const alias = resolveGitInvokedAliasCommand(
      context.rest,
      context.commandWords,
      context.aliases,
    );
    if (alias && isGitCommitTarget(alias.command, { mode: "strict" }))
      verb = alias.words[0] ?? "";
  }
  if (verb === "commit")
    return "git commit is not allowed. Ask the user to commit manually.";
  if (verb === "stash")
    return "git stash can hide other sessions' changes in a shared checkout. Ask the user to run it manually.";
  if (!verb)
    return "A Git alias in this command can write Git history, so it is not allowed. Ask the user to run it manually.";
  return `git ${verb} is not allowed: it writes Git history. Ask the user to run it manually.`;
}

/**
 * Explain whether publication was found directly or through an alias.
 *
 * @param context - prepared Git stage already classified for publication
 * @returns reader-facing refusal for the actual publication route
 */
function gitPublicationBlockReason(context: GitCommandContext): string {
  if (
    !isGitPublicationTarget(context.rest, {
      mode: "direct",
      commandWords: context.commandWords,
    })
  ) {
    return "This Git alias can publish or run shell commands, so it is not allowed. Ask the user to run it manually.";
  }
  if (/^(?:svn dcommit|p4 submit)(?: |$)/u.test(context.rest))
    return "Git bridge publication is not allowed. Ask the user to publish manually.";
  return "Git publication is not allowed. Ask the user to push manually.";
}

/**
 * Distinguish unverified worktree scope from a known destructive operation.
 *
 * @param context - prepared Git stage already classified as destructive
 * @returns reader-facing refusal naming the uncertainty or destructive action
 */
function gitDestructiveBlockReason(context: GitCommandContext): string {
  if (context.paths.unknownDirectory)
    return "Cannot inspect Git pathspec after a dynamic directory change. Use a literal directory or ask the user to run this command manually.";
  const alias = resolveGitInvokedAliasCommand(
    context.rest,
    context.commandWords,
    context.aliases,
  );
  if (
    /^worktree remove(?: |$)/u.test(context.rest) ||
    (alias !== null && /^worktree remove(?: |$)/u.test(alias.command))
  )
    return "Git worktree removal is not allowed. Leave the worktree and its contents intact; ask the user to review and remove it manually.";
  return "Destructive git operation (--no-verify, reset --hard, clean -f, forced rm or checkout-index, read-tree reset, worktree remove, bulk restore or checkout, forced checkout or switch, stash drop or clear, reflog expire or delete, prune or gc) can skip checks or discard work. Drop --no-verify if it is not needed; otherwise ask the user to run it manually.";
}

/** Keep reference precedence: publication, unknown globals, LFS locks, history, destructive writes. */
function gitWriteBlockReason(context: GitCommandContext): string | null {
  if (isGitPush(context)) return gitPublicationBlockReason(context);
  if (context.unknownGlobalOption)
    return "Unrecognised Git global option: the hook cannot tell which Git command runs. Drop the option or ask the user to run the command manually.";
  if (isGitLfsLockMutation(context))
    return "Git LFS remote lock changes are not allowed. Ask the user to manage LFS locks manually.";
  if (isGitCommit(context)) return gitHistoryBlockReason(context);
  return isGitDestructive(context) ? gitDestructiveBlockReason(context) : null;
}

/**
 * Inspect every executable pipeline stage, splitting with the inline shell host's grammar; the evaluator renders the denial.
 *
 * @param command - original command whose executable pipeline stages are checked
 * @param options - directory and deadline shared across Git lookups
 * @param readOnlyContext - prepared shell facts for the read-only fast path
 * @param host - shell whose pipeline boundaries apply
 * @returns the first Git refusal, or null when the policy admits the stages
 */
export async function checkGitSegment(
  command: string,
  options: GitCommandOptions,
  readOnlyContext: PolicyReadOnlyContext,
  host = "",
): Promise<string | null> {
  if (isUnredirectedUnpipedPolicyReadOnly(command, readOnlyContext))
    return null;
  const stages = splitPolicyTopLevelPipelineStages(command, host);
  if (stages.kind === "unresolved")
    return policyUnresolvedSplitRefusal(stages.reason);
  for (const stage of stages.segments) {
    let stageOptions = { ...options };
    const candidate = normalizeGitPolicyCandidate(stage, (target) => {
      const directory = trackPolicyGitShellDirectory(
        "cd " + joinPolicyShellWords([target], 0, "argv"),
        {
          directory: stageOptions.directory,
          unknown: stageOptions.directoryUnknown ?? false,
          background: false,
          cdPath: "",
        },
      );
      stageOptions = {
        ...stageOptions,
        directory: directory.directory,
        directoryUnknown: directory.unknown,
      };
    });
    if (candidate === null)
      return "Cannot resolve the repository command. Ask the user to run it manually.";
    const inspection = await inspectGitCommand(candidate, stageOptions);
    if (inspection.kind === "unresolved") return inspection.reason;
    if (inspection.kind !== "git") continue;
    const reason = gitWriteBlockReason(inspection.context);
    if (reason !== null) return reason;
  }
  return null;
}

/** Directory facts for one Git-hosted payload: Git's selected repository, and whether the payload may run elsewhere. */
export interface GitHostedDirectory {
  directory: string;
  directoryUnknown: boolean;
  hostedDirectoryUnknown: boolean;
}

/**
 * Evaluate one command Git will run, e.g. the `rm -rf x` in `git -c core.pager='rm -rf x' log`, with the complete segment policy.
 *
 * @param command - the hosted command text, after any `ext::` prefix is removed
 * @param depth - the nesting depth of the hosted command
 * @param directory - where Git runs it and whether that place is known
 * @returns the nested denial with its own scope, or null when the hosted command is allowed
 */
export type GitHostedEvaluator = (
  command: string,
  depth: number,
  directory: GitHostedDirectory,
) => Promise<PolicyDenial | null>;

/** The argument boundary and transport mode used to find commands Git can launch. */
interface HostedVerbScan {
  start: number;
  scanExternal: boolean;
}

const noHostedVerbScan: HostedVerbScan = { start: 0, scanExternal: false };
const grepMatchOperand = " ./__goat_git_grep_match__";
const configStopWords =
  /^(?:--get.*|--list|-l|--unset.*|--remove-section|--rename-section|--edit|-e|get|list|unset|remove-section|rename-section|edit)$/su;
const configValueOptions = new Set(["-f", "--file", "--blob", "--type"]);
const externalValueOptions = new Set([
  "--branch",
  "-b",
  "--depth",
  "--sort",
  "-t",
  "--track",
  "--origin",
  "-o",
]);
const externalAttachedValue =
  /^(?:--(?:branch|depth|sort|track|origin)=.*|-[bto].+)$/su;
const externalCommandOptions = new Set(["-u", "--upload-pack", "--exec"]);

/** Quote argv as Bash `printf '%q '` does, trailing space included. */
function quoteHostedArgv(words: readonly string[]): string {
  return joinPolicyShellWords(words, 0, "argv") + " ";
}

/** Expand the invoked alias as Git runs it: a shell alias gets the quoted remaining argv, a Git alias keeps the global options first. */
function expandHostedAlias(context: GitCommandContext): string | null {
  const name = context.commandWords[0] ?? "";
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/u.test(name) || isGitBuiltinWord(name))
    return null;
  const raw = context.aliases.rawExpansions.get(name.toLowerCase()) ?? "";
  if (raw === "") return null;
  const visible = context.commandWords.slice(1);
  if (raw.startsWith("!"))
    return `${raw.slice(1)} ${visible.length > 0 ? quoteHostedArgv(visible) : ""}`;
  return quoteHostedArgv([
    ...context.globalWords,
    ...splitPolicyShellWords(raw),
    ...visible,
  ]);
}

/** Skip submodule quiet flags; `add`/`set-url` take transport URLs and `foreach` runs the rest as a command. */
function scanSubmoduleWords(words: readonly string[]): HostedVerbScan {
  let index = 1;
  while (words[index] === "--quiet" || words[index] === "-q") index++;
  const action = words[index] ?? "";
  const scanExternal = action === "add" || action === "set-url";
  if (action !== "foreach") return { start: 0, scanExternal };
  index++;
  while (["--recursive", "--quiet", "--"].includes(words[index] ?? "")) index++;
  return { start: index, scanExternal };
}

/** Collect `difftool -x`/`--extcmd` commands, which Git runs for every changed file. */
function collectDifftoolCommands(
  words: readonly string[],
  hosted: string[],
): HostedVerbScan {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--") break;
    if (word === "-x" || word === "--extcmd") hosted.push(words[++index] ?? "");
    else if (word.startsWith("--extcmd="))
      hosted.push(word.slice(word.indexOf("=") + 1));
    else if (/^-x./su.test(word)) hosted.push(word.slice(2));
  }
  return noHostedVerbScan;
}

/** Collect `grep -O` pagers; Git passes each matching path to them. */
function collectGrepPagers(
  words: readonly string[],
  hosted: string[],
): HostedVerbScan {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--") break;
    if (/^-O./su.test(word)) hosted.push(word.slice(2) + grepMatchOperand);
    else if (/^--open-files-in-pager=./su.test(word))
      hosted.push(word.slice(word.indexOf("=") + 1) + grepMatchOperand);
  }
  return noHostedVerbScan;
}

/** Collect a command installed by `git config <key> <value>`; queries and removals install nothing. */
function collectConfigCommand(
  words: readonly string[],
  hosted: string[],
): HostedVerbScan {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (configStopWords.test(word)) break;
    if (configValueOptions.has(word)) index++;
    else if (word !== "set" && !word.startsWith("-")) {
      const payload = gitConfigCommandPayload(word, words[index + 1] ?? "");
      if (payload !== null) hosted.push(payload);
      break;
    }
  }
  return noHostedVerbScan;
}

/**
 * Start operand scanning at the first argument for verbs that may use an external transport.
 *
 * @returns the starting index and external-transport scan setting
 */
const transportVerbScan = (): HostedVerbScan => ({
  start: 0,
  scanExternal: true,
});

// A Map keeps verbs such as `__proto__` from reaching object prototype members.
const hostedVerbScanners = new Map<
  string,
  (words: readonly string[], hosted: string[]) => HostedVerbScan
>([
  ["clone", transportVerbScan],
  ["fetch", transportVerbScan],
  ["pull", transportVerbScan],
  ["push", transportVerbScan],
  ["archive", transportVerbScan],
  [
    "ls-remote",
    (words) => ({
      start: 0,
      scanExternal: !words.slice(1).includes("--get-url"),
    }),
  ],
  [
    "remote",
    (words) => ({
      start: 0,
      scanExternal: words[1] === "add" || words[1] === "set-url",
    }),
  ],
  [
    "bisect",
    (words) => ({ start: words[1] === "run" ? 2 : 0, scanExternal: false }),
  ],
  ["submodule", scanSubmoduleWords],
  ["difftool", collectDifftoolCommands],
  ["grep", collectGrepPagers],
  ["config", collectConfigCommand],
]);

/** Read a command carried inside one transport word, such as `-ucmd`, `--exec=cmd` or an `ext::` URL. */
function attachedTransportCommand(word: string): string | null {
  if (/^-u./su.test(word)) return word.slice(2);
  if (/^--(?:upload-pack|exec)=/u.test(word))
    return word.slice(word.indexOf("=") + 1);
  if (word.startsWith("ext::") || word.startsWith("--remote=ext::"))
    return word.replace(/^--remote=/u, "");
  return null;
}

/** Collect upload-pack, exec and `ext::` transport commands; values of data options are skipped even when they look like URLs. */
function collectExternalTransportCommands(
  words: readonly string[],
  hosted: string[],
): void {
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (externalValueOptions.has(word)) index++;
    else if (externalCommandOptions.has(word))
      hosted.push(words[++index] ?? "");
    else if (!externalAttachedValue.test(word)) {
      const command = attachedTransportCommand(word);
      if (command !== null) hosted.push(command);
    }
  }
}

/** Gather every command this Git invocation hosts, in the reference order; returns the alias payload's index, or -1. */
function collectHostedCommands(
  context: GitCommandContext,
  hosted: string[],
): number {
  let words = context.commandWords;
  let aliasIndex = -1;
  const alias = expandHostedAlias(context);
  if (alias !== null) {
    aliasIndex = hosted.length;
    hosted.push(alias);
    words = [];
  }
  const scan =
    hostedVerbScanners.get(words[0] ?? "")?.(words, hosted) ?? noHostedVerbScan;
  if (scan.scanExternal) collectExternalTransportCommands(words, hosted);
  if (scan.start > 0 && scan.start < words.length)
    hosted.push(
      words.length - scan.start === 1
        ? (words[scan.start] ?? "")
        : quoteHostedArgv(words.slice(scan.start)),
    );
  return aliasIndex;
}

/** Evaluate hosted commands in order; only Git's own alias expansion keeps the selected repository's known directory. */
async function evaluateHostedCommands(
  hosted: readonly string[],
  aliasIndex: number,
  context: GitCommandContext,
  check: { depth: number; scope: string; evaluate: GitHostedEvaluator },
): Promise<PolicyDenial | null> {
  for (const [index, raw] of hosted.entries()) {
    if (raw === "") continue;
    const directory: GitHostedDirectory = {
      directory: context.paths.selectedDirectory,
      directoryUnknown:
        index === aliasIndex
          ? (context.paths.selectedDirectoryUnknown ?? false)
          : true,
      hostedDirectoryUnknown: index !== aliasIndex,
    };
    let payload = raw;
    // git-remote-ext decodes "% " inside an argument; that boundary is not shell syntax.
    if (payload.startsWith("ext::")) {
      if (payload.includes("% "))
        return {
          scope: check.scope,
          reason:
            "Git ext transport with escaped spaces cannot be inspected; invoke the command directly.",
        };
      payload = payload.slice(5);
    }
    if (check.depth >= 8)
      return {
        scope: check.scope,
        reason:
          "Git-hosted command nesting exceeds inspection depth; invoke the command directly.",
      };
    const denial = await check.evaluate(payload, check.depth + 1, directory);
    if (denial !== null) return denial;
  }
  return null;
}

/**
 * Give every command Git would run for this invocation its own verdict: inline `-c` command config, a saved or inline alias,
 * `bisect run` and `submodule foreach` commands, difftool and grep pagers, config writes and transport helpers.
 * Unknown config-env command sources, escaped-space ext transports and excessive nesting are refused instead of guessed.
 *
 * @param command - the normalized segment; non-Git commands return null
 * @param depth - the nesting depth of `command`
 * @param scope - the protection named by this check's own refusals; nested denials keep their own scope
 * @param options - Git's starting directory, deadline and environment for saved-alias lookup
 * @param evaluate - the complete segment policy for each hosted command
 * @returns the first denial, or null when every hosted command is allowed
 */
export async function checkGitHostedCommands(
  command: string,
  depth: number,
  scope: string,
  options: GitCommandOptions,
  evaluate: GitHostedEvaluator,
): Promise<PolicyDenial | null> {
  const inspection = await inspectGitCommand(command, options);
  if (inspection.kind === "other") return null;
  if (inspection.kind === "unresolved")
    return { scope, reason: inspection.reason };
  const { context } = inspection;
  if (context.unresolvedConfigEnvKey)
    return {
      scope,
      reason: `Git --config-env may supply a command through ${context.unresolvedConfigEnvKey}; use a literal inspected value or ask the user to run it manually.`,
    };
  const hosted = [...context.inlineCommands];
  const aliasIndex = collectHostedCommands(context, hosted);
  return evaluateHostedCommands(hosted, aliasIndex, context, {
    depth,
    scope,
    evaluate,
  });
}
