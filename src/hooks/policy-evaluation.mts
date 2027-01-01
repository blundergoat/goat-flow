/**
 * Route each tool request through the selected command guard and format its decision for the agent.
 * Both guards share shell parsing and inspection limits. Each applies its own rules to the resulting commands.
 */
import { isatty } from "node:tty";
import { homedir } from "node:os";
import {
  checkGitHostedCommands,
  checkGitSegment,
  usesAssignedGitExecutable,
  type GitCommandOptions,
} from "./deny-dangerous/git-command.mjs";
import {
  checkRepositorySegment,
  isBlockedGitHubConnectorTool,
} from "./deny-dangerous/github-command.mjs";
import {
  checkSecretSegment,
  protectedProviderFile,
  secretFileDenial,
} from "./deny-dangerous/patterns-paths.mjs";
import {
  checkCommandChainPolicy,
  checkDestructiveSegment,
  findHasDestructiveAction,
  isDownloaderPipeSource,
  isShellCommand,
  checkPipelineShellConsumers,
} from "./deny-dangerous/patterns-shell.mjs";
import {
  checkGitCommandEnvironment,
  isGitConfigEnvironmentUnresolved,
} from "./policy-git.mjs";
import {
  maskSafeQuotedHeredocBodies,
  joinPolicyContinuedLines,
  joinPolicyPipelineLines,
} from "./policy-heredoc.mjs";
import {
  asciiLowerCase,
  isPolicySecretFileTool,
  isPolicyShellTool,
  isPolicyPowerShellTool,
  MISSING_POLICY_INPUT_REASON,
  policyCommandSizeRefusal,
  policySegmentCountRefusal,
  rawPolicyInputRefusal,
  readBoundedPolicyStdin,
  readPolicyArguments,
  readPolicyRequest,
  type PolicyArguments,
  type PolicyFileOperands,
  type PolicyHookInput,
  type PolicyOutputMode,
  type RequestState,
  type PolicyDenial,
} from "./policy-input.mjs";
import {
  findPolicyNativeLaunchedCommands,
  findPolicyNativeScriptBlockCommands,
  inspectPolicyPowerShellSyntax,
  policyPowerShellPipelineSource,
  policyUnresolvedSplitRefusal,
  splitPolicyCommandSegments,
  splitPolicyTopLevelPipelineStages,
  trackPolicyGitConfigEnvironment,
  trackPolicyGitShellDirectory,
  type PolicySegmentContext,
  type PolicySegmentSplit,
  policyTextOutsideQuotes,
} from "./policy-segments.mjs";
import {
  checkPolicyCommandSubstitutions,
  checkPolicyHeredocSubstitutions,
  type PolicySegmentEvaluator,
  type PolicySubstitutionOutput,
} from "./policy-substitutions.mjs";
import {
  countPolicySubstitutionOpeners,
  findPolicyNativeConditionalCommands,
  findPolicyNativeShellCommand,
  policyCasePatternSegments,
  policySubshellCommand,
  stripPolicyCasePrefix,
  findUnmatchedPolicyClosingParen,
  normalizePolicyCommandCandidate,
  stripPolicySubshellParentheses,
  stripUnquotedPolicyShellComments,
  syntaxRefusal,
} from "./policy-syntax.mjs";
import {
  dropFirstPolicyShellWord,
  joinPolicyShellWords,
  splitPolicyShellWords,
  stripPolicyXargsPayload,
} from "./policy-words.mjs";

export type { PolicyHookInput } from "./policy-input.mjs";

/** Determines which policy owns a request and which refusal it can emit. */
export type PolicyGuard = "deny-dangerous" | "deny-git-mutations";

/** Fixed facts for one hook run: the deciding guard, Git's starting directory, the shared deadline and the environment. */
export interface PolicyRun {
  guard: PolicyGuard;
  directory: string;
  deadlineAt: number;
  homeDirectory?: string;
  environment?: NodeJS.ProcessEnv;
}

/** Shell facts are copied into nested checks; shared deferred refusals wait until all existing rules allow the request. */
interface EvaluationState {
  directory: string;
  directoryUnknown: boolean;
  hostedDirectoryUnknown: boolean;
  configEnvUnresolved: boolean;
  assignedGitExecutables: Set<string>;
  standalone: boolean;
  inlineCommandHost: string;
  activeScope: string;
  processSubstitution: { denial: PolicyDenial | null };
  continuedPipeline: { denial: PolicyDenial | null };
}

const leadingSpace = /^[ \t\n\v\f\r]+/u;
const trailingSpace = /[ \t\n\v\f\r]+$/u;
const posixShells = new Set(["sh", "bash", "dash", "ash", "ksh", "zsh"]);
const nativeShells = new Set([
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
  "wsl",
  "wsl.exe",
]);
const slashPathHosts = new Set([
  "cmd",
  "cmd.exe",
  "powershell",
  "powershell.exe",
  "pwsh",
  "pwsh.exe",
]);
const redirection = /(?:^|[^=])[0-9]*>(?:>|\||[ \t\n\v\f\r]|[^ \t\n\v\f\r|=])/u;

/** Build the options every Git rule shares from the current shell facts. */
function gitOptions(run: PolicyRun, state: EvaluationState): GitCommandOptions {
  return {
    directory: state.directory,
    deadlineAt: run.deadlineAt,
    directoryUnknown: state.directoryUnknown,
    hostedDirectoryUnknown: state.hostedDirectoryUnknown,
    ...(run.homeDirectory === undefined
      ? {}
      : { homeDirectory: run.homeDirectory }),
    ...(run.environment === undefined ? {} : { environment: run.environment }),
  };
}

/** Evaluate nested commands with the complete policy, labelling refusals raised before their own segments with `activeScope`. */
function nestedEvaluator(
  run: PolicyRun,
  state: EvaluationState,
  activeScope: string,
): PolicySegmentEvaluator {
  return (command, depth) =>
    checkPolicyCommandSegments(command, depth, run, { ...state, activeScope });
}

/** Read the stripped segment's derived facts: normalized verb, unquoted operators, lowercase text, redirects and pipes. */
function segmentFacts(
  policy: string,
  normalized: string,
  depth: number,
  state: EvaluationState,
): PolicySegmentContext {
  const word = normalized.split(/[ \t\n\v\f\r]/u, 1)[0] ?? "";
  const unquoted = /['"]/u.test(policy)
    ? policyTextOutsideQuotes(policy, state.inlineCommandHost).replace(
        /\n+$/u,
        "",
      )
    : policy;
  return {
    trimmed: policy.replace(leadingSpace, ""),
    normalized,
    verb: word.slice(word.lastIndexOf("/") + 1),
    unquoted,
    lower: asciiLowerCase(policy),
    hasRedirect: redirection.test(unquoted),
    hasPipe: unquoted.replaceAll("||", "").includes("|"),
    depth,
    inlineCommandHost: state.inlineCommandHost,
    standalone: state.standalone,
  };
}

/** Each real pipeline stage runs on its own, so each gets the complete policy before the combined segment is judged. */
async function checkPipelineStages(
  policy: string,
  context: PolicySegmentContext,
  evaluate: PolicySegmentEvaluator,
): Promise<PolicyDenial | null> {
  if (!context.hasPipe) return null;
  const split = splitPolicyTopLevelPipelineStages(
    policy,
    context.inlineCommandHost,
  );
  if (split.kind === "unresolved" || split.segments.length < 2) return null;
  // The native-form pass already inspected this literal block's body; its bound consumer adds no new command text.
  const boundSource = policyPowerShellPipelineSource(
    policy,
    context.inlineCommandHost,
  );
  for (const stage of boundSource === null ? split.segments : [boundSource]) {
    const denial = await evaluate(stage, context.depth + 1);
    if (denial !== null) return denial;
  }
  return null;
}

type InlineBody =
  | { kind: "body"; body: string; script?: string }
  | { kind: "refused"; reason: string };

/** Inspect the decoded `-c` body, preserving raw forwarded argv and refusing unsupported executable positional expansion. */
function commandStringBody(
  source: string,
  words: readonly string[],
  index: number,
): InlineBody {
  const body = words[index + 1] ?? "";
  // This forwarding form takes its arguments from the outer invocation.
  if (/^(?:exec[ \t]+)?"\$(?:@|\{@\})"$/u.test(body.trim())) {
    let forwarded = source;
    for (let dropped = 0; dropped < index + 3; dropped++)
      forwarded = dropFirstPolicyShellWord(forwarded);
    return { kind: "body", body: forwarded };
  }
  const candidate = (normalizePolicyCommandCandidate(body) ?? "").replace(
    /\n+$/u,
    "",
  );
  if (
    /\$\{?[@*0-9]/u.test(body) &&
    (!/^(?:echo|printf)[ \t\n\v\f\r]/u.test(candidate) || /[;|&\n]/u.test(body))
  )
    return {
      kind: "refused",
      reason:
        "Cannot inspect executable shell positional expansion; invoke the command directly.",
    };
  return { kind: "body", body };
}

const shellValueOptions = new Set([
  "-o",
  "+o",
  "-O",
  "+O",
  "--rcfile",
  "--init-file",
]);

/** Find a POSIX shell's `-c` body after options and their operands; no command string means no body. */
function posixShellBody(source: string): InlineBody {
  const words = splitPolicyShellWords(source);
  for (let index = 1; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--")
      return { kind: "body", body: "", script: words[index + 1] ?? "" };
    if (shellValueOptions.has(word)) index++;
    else if (word === "-c" || /^-[a-zA-Z].*c/su.test(word))
      return commandStringBody(source, words, index);
    else if (!/^[-+]/u.test(word))
      return { kind: "body", body: "", script: word };
  }
  return { kind: "body", body: "" };
}

/** Read the body an inline shell runs; a Windows host's body must be literal and readable. */
function inlineShellBody(
  verb: string,
  source: string,
  host: string,
): InlineBody {
  if (posixShells.has(verb)) return posixShellBody(source);
  if (!nativeShells.has(asciiLowerCase(verb)))
    return { kind: "body", body: "" };
  // The outer shell runs what follows its own pipe, and each stage has had its own check. In
  // `powershell -Command "Get-Date" | grep '[0-9]'`, the grep pattern is not PowerShell text.
  const stages = splitPolicyTopLevelPipelineStages(source, host);
  const payload = findPolicyNativeShellCommand(
    stages.kind === "segments" ? (stages.segments[0] ?? source) : source,
  );
  if (payload.kind === "unresolved")
    return {
      kind: "refused",
      reason:
        "Cannot inspect this native shell command. Use a literal command with supported host options through Bash.",
    };
  return {
    kind: "body",
    body: payload.kind === "command" ? payload.command : "",
  };
}

/** An inline shell body runs inside the outer action, so it gets the complete policy under that shell's grammar. */
async function checkInlineShellBody(
  context: PolicySegmentContext,
  run: PolicyRun,
  state: EvaluationState,
  scope: string,
): Promise<PolicyDenial | null> {
  let source = context.normalized;
  // xargs keeps its prefix for stdin-target checks, but a shell it launches still runs a body.
  if (context.verb === "xargs") {
    const payload = stripPolicyXargsPayload(context.normalized);
    if (payload.kind === "command")
      source = payload.command.replace(/\n+$/u, "");
  }
  const word = (source.split(/[ \t\n\v\f\r]/u, 1)[0] ?? "").replaceAll(
    "\\",
    "/",
  );
  const verb = word.slice(word.lastIndexOf("/") + 1);
  const inline = inlineShellBody(verb, source, state.inlineCommandHost);
  if (inline.kind === "refused") return { scope, reason: inline.reason };
  if (inline.body === "") return null;
  const host = asciiLowerCase(verb);
  // cmd and PowerShell read a backslash as a path separator, so their body is checked with forward slashes.
  const body = slashPathHosts.has(host)
    ? inline.body.replaceAll("\\", "/")
    : inline.body;
  return checkPolicyCommandSegments(body, context.depth + 1, run, {
    ...state,
    inlineCommandHost: host,
    activeScope: scope,
  });
}

type PreparedSegment =
  | { kind: "context"; context: PolicySegmentContext }
  | { kind: "denied"; denial: PolicyDenial };

/** A download expanded by the outer shell into its child's -c argument becomes executable source. */
function checkDownloadedCommandString(
  projection: string,
  outputs: readonly PolicySubstitutionOutput[],
): PolicyDenial | null {
  const normalized = normalizePolicyCommandCandidate(projection);
  if (normalized === null || !isShellCommand(normalized)) return null;
  const inline = posixShellBody(normalized);
  if (inline.kind === "refused") return null;
  for (const output of outputs) {
    if (output.kind !== "command" || !inline.body.includes(output.marker))
      continue;
    const producers = splitPolicyTopLevelPipelineStages(output.command);
    if (
      producers.kind === "segments" &&
      producers.segments.some(isDownloaderPipeSource)
    )
      return {
        scope: "destructive",
        reason:
          "Downloaded content becomes shell code through command substitution. Save and inspect it before running it.",
      };
  }
  return null;
}

/** A process descriptor supplies a stream only when it is the target of a matching redirection. */
function substitutionIsRedirected(
  words: readonly string[],
  output: PolicySubstitutionOutput,
): boolean {
  const direction = output.kind === "input" ? "<" : ">";
  return words.some((word, index) => {
    const operator =
      word === output.marker
        ? (words[index - 1] ?? "")
        : word.endsWith(output.marker)
          ? word.slice(0, -output.marker.length)
          : "";
    return /^[0-9]*[<>]$/u.test(operator) && operator.endsWith(direction);
  });
}

/** Source operands and shell script operands execute their descriptor; other shell input uses the usual pipeline rules. */
function inputProcessConsumer(
  command: string,
  words: readonly string[],
  output: PolicySubstitutionOutput,
): string | null {
  if ([".", "source"].includes(words[0] ?? "") && words[1] === output.marker)
    return "sh";
  if (!isShellCommand(command)) return null;
  const program = posixShellBody(command);
  if (program.kind === "body" && program.script === output.marker) return "sh";
  return substitutionIsRedirected(words, output) ? command : null;
}

/** Check descriptor streams with pipeline provenance, deferring this new refusal behind existing command diagnostics. */
function checkProcessSubstitutionFlows(
  projection: string,
  outputs: readonly PolicySubstitutionOutput[],
  depth: number,
): PolicyDenial | null {
  const command = normalizePolicyCommandCandidate(projection);
  if (command === null) return null;
  const words = splitPolicyShellWords(command);
  for (const output of outputs.filter((value) => value.kind !== "command")) {
    const consumer =
      output.kind === "input"
        ? inputProcessConsumer(command, words, output)
        : substitutionIsRedirected(words, output)
          ? output.command
          : null;
    if (consumer === null) continue;
    const producer = output.kind === "input" ? output.command : command;
    const reason = checkPipelineShellConsumers(
      `${producer} | ${consumer}`,
      depth,
    );
    if (reason !== null) return { scope: "destructive", reason };
  }
  return null;
}

/** Inspect POSIX continuation pipelines without changing the existing command splitter or its denial order. */
function checkContinuedPipeline(
  command: string,
  guard: PolicyGuard,
  host: string,
  depth: number,
): PolicyDenial | null {
  if (guard !== "deny-dangerous") return null;
  if (host !== "" && !posixShells.has(host)) return null;
  const joined = joinPolicyPipelineLines(command);
  if (joined === command) return null;
  const reason =
    joined === null
      ? syntaxRefusal
      : checkPipelineShellConsumers(joined, depth, host);
  return reason === null ? null : { scope: "destructive", reason };
}

/** Preserve the shipped process-stream refusal before considering the new continuation-pipeline refusal. */
function firstDeferredShellDenial(
  process: PolicyDenial | null,
  continued: PolicyDenial | null,
): PolicyDenial | null {
  return process ?? continued;
}

/**
 * Prepare one segment: strip comments, case arms and subshell parentheses, inspect substitutions, normalize wrappers,
 * derive operator facts, then check every pipeline stage and inline shell body with the complete policy.
 */
async function preparePolicySegment(
  segment: string,
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
  scope: string,
): Promise<PreparedSegment> {
  let policy = segment.includes("#")
    ? stripUnquotedPolicyShellComments(segment)
    : segment.replace(trailingSpace, "");
  const evaluate = nestedEvaluator(run, { ...state }, scope);
  const arm = stripPolicyCasePrefix(policy);
  // Bash also runs commands in the word and patterns of a list, e.g. `case $(git push) in`, so judge them before they are dropped.
  const header = await checkPolicyCommandSubstitutions(
    policy.slice(0, policy.length - arm.length),
    depth,
    scope,
    evaluate,
  );
  if (header !== null) return { kind: "denied", denial: header };
  policy = arm;
  if (/[()]/u.test(policy)) policy = stripPolicySubshellParentheses(policy);
  const substitution = await checkPolicyCommandSubstitutions(
    policy,
    depth,
    scope,
    evaluate,
    run.guard === "deny-dangerous"
      ? (projection, outputs) => {
          state.processSubstitution.denial ??= checkProcessSubstitutionFlows(
            projection,
            outputs,
            depth,
          );
          return checkDownloadedCommandString(projection, outputs);
        }
      : undefined,
  );
  if (substitution !== null) return { kind: "denied", denial: substitution };
  const normalized = normalizePolicyCommandCandidate(
    policy.replace(leadingSpace, ""),
    false,
    (target) => {
      const directory = trackPolicyGitShellDirectory(
        "cd " + joinPolicyShellWords([target], 0, "argv"),
        {
          directory: state.directory,
          unknown: state.directoryUnknown,
          background: false,
          cdPath: "",
        },
      );
      state.directory = directory.directory;
      state.directoryUnknown = directory.unknown;
    },
  )?.replace(/\n+$/u, "");
  if (normalized === undefined)
    return { kind: "denied", denial: { scope, reason: syntaxRefusal } };
  const context = segmentFacts(policy, normalized, depth, state);
  const denial =
    (await checkPipelineStages(policy, context, evaluate)) ??
    (await checkInlineShellBody(context, run, state, scope));
  return denial === null
    ? { kind: "context", context }
    : { kind: "denied", denial };
}

/** deny-dangerous applies the destructive-shell rules, then the secret-file rules. */
async function checkDangerousRules(
  context: PolicySegmentContext,
  run: PolicyRun,
  state: EvaluationState,
): Promise<PolicyDenial | null> {
  return (
    (await checkDestructiveSegment(
      context,
      nestedEvaluator(run, state, "destructive"),
    )) ?? (await checkSecretSegment(context, gitOptions(run, state)))
  );
}

/** deny-git-mutations evaluates find payloads under repository policy, then Git and GitHub writes. */
async function checkRepositoryRules(
  context: PolicySegmentContext,
  run: PolicyRun,
  state: EvaluationState,
  parentState: EvaluationState,
): Promise<PolicyDenial | null> {
  // The find walker checks executable payloads; its deletion verdict belongs to the sibling shell policy.
  const find = await findHasDestructiveAction(
    context.normalized,
    context.depth,
    nestedEvaluator(run, state, "repository"),
  );
  if (find.kind === "denied") return find.denial;
  // Each stage applies its env directory operands from the enclosing shell directory.
  const reason =
    (await checkGitSegment(
      context.trimmed,
      gitOptions(run, parentState),
      context,
      context.inlineCommandHost,
    )) ??
    checkRepositorySegment(context.trimmed, context, context.inlineCommandHost);
  return reason === null ? null : { scope: "repository", reason };
}

/** Commands Git hosts and Git environment values run too, so each gets the complete policy with Git's directory facts. */
async function checkGitHostedRules(
  context: PolicySegmentContext,
  run: PolicyRun,
  state: EvaluationState,
  scope: string,
): Promise<PolicyDenial | null> {
  // Hosted and environment checks run after the secret rules in the reference, so their nested refusals carry that scope.
  const laterScope =
    run.guard === "deny-git-mutations" ? "repository" : "secret";
  if (context.verb === "git" || context.verb.startsWith("git-")) {
    const hosted = await checkGitHostedCommands(
      context.normalized,
      context.depth,
      scope,
      gitOptions(run, state),
      (command, depth, directory) =>
        checkPolicyCommandSegments(command, depth, run, {
          ...state,
          directory: directory.directory,
          directoryUnknown: directory.directoryUnknown,
          hostedDirectoryUnknown: directory.hostedDirectoryUnknown,
          activeScope: laterScope,
        }),
    );
    if (hosted !== null) return hosted;
  }
  return checkGitCommandEnvironment(
    context.trimmed,
    context.verb,
    context.depth,
    nestedEvaluator(run, state, laterScope),
  );
}

/** Judge one segment with the selected guard's rules; the first denial ends inspection. */
async function checkPolicySegment(
  segment: string,
  depth: number,
  run: PolicyRun,
  inherited: EvaluationState,
): Promise<PolicyDenial | null> {
  const state = { ...inherited };
  const scope =
    run.guard === "deny-git-mutations" ? "repository" : "destructive";
  const prepared = await preparePolicySegment(
    segment,
    depth,
    run,
    state,
    scope,
  );
  if (prepared.kind === "denied") return prepared.denial;
  const { context } = prepared;
  if (
    isGitConfigEnvironmentUnresolved(
      context.trimmed,
      context.verb,
      state.configEnvUnresolved,
    )
  )
    return {
      scope,
      reason:
        "Visible Git configuration environment can change aliases or executable commands without hook inspection; use literal git -c values or ask the user to run it manually.",
    };
  const rules =
    run.guard === "deny-git-mutations"
      ? await checkRepositoryRules(context, run, state, inherited)
      : await checkDangerousRules(context, run, state);
  return rules ?? (await checkGitHostedRules(context, run, state, scope));
}

type NativeFormStep =
  | { kind: "denied"; denial: PolicyDenial }
  | { kind: "handled" }
  | { kind: "continue" };

const nativeForms = [
  {
    find: findPolicyNativeLaunchedCommands,
    depthReason:
      "Native command prefixes exceed inspection depth. Use separate literal commands through Bash.",
    unresolvedReason:
      "Cannot inspect this native command form. Use separate literal commands through Bash.",
    replacesSegment: true,
  },
  {
    find: findPolicyNativeConditionalCommands,
    depthReason:
      "Native conditional nesting exceeds inspection depth. Use separate literal commands through Bash.",
    unresolvedReason:
      "Cannot inspect this native conditional. Use separate literal commands through Bash.",
    replacesSegment: true,
  },
  {
    find: findPolicyNativeScriptBlockCommands,
    depthReason:
      "PowerShell script-block nesting exceeds inspection depth. Use separate literal commands through Bash.",
    unresolvedReason:
      "Cannot inspect this PowerShell script block. Use separate literal commands through Bash.",
    replacesSegment: false,
  },
];

/** Windows launch prefixes, conditionals and script blocks run other commands, each of which gets the complete policy. */
async function checkNativeSegmentForms(
  segment: string,
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
): Promise<NativeFormStep> {
  /** Keep the active policy scope on a denial when a nested native command cannot be inspected. */
  const deny = (reason: string): NativeFormStep => ({
    kind: "denied",
    denial: { scope: state.activeScope, reason },
  });
  for (const form of nativeForms) {
    const found = form.find(segment, state.inlineCommandHost);
    if (found.kind === "unresolved") return deny(form.unresolvedReason);
    if (found.kind !== "commands") continue;
    // Bound nested native forms so a long chain such as `call call call ...` cannot stall the agent session.
    if (depth >= 16) return deny(form.depthReason);
    for (const command of found.commands) {
      const denial = await checkPolicyCommandSegments(
        command,
        depth + 1,
        run,
        state,
      );
      if (denial !== null) return { kind: "denied", denial };
    }
    if (form.replacesSegment) return { kind: "handled" };
  }
  return { kind: "continue" };
}

/** Parent shell facts restored when a command exits its subshell. */
interface SubshellSnapshot {
  assignedGitExecutables: Set<string>;
  directory: string;
  directoryUnknown: boolean;
  configEnvUnresolved: boolean;
}

/** Replace the byte at `offset` with a space, matching the reference's C-locale string slicing. */
function blankByte(text: string, offset: number): string {
  const bytes = Buffer.from(text, "utf8");
  return (
    bytes.subarray(0, offset).toString("utf8") +
    " " +
    bytes.subarray(offset + 1).toString("utf8")
  );
}

/** Restore the shell facts each closing parenthesis ends; a subshell cannot persist directory or config-source changes. */
function closeSubshells(
  closing: string,
  stack: SubshellSnapshot[],
  state: EvaluationState,
): void {
  let text = closing;
  for (;;) {
    const offset = findUnmatchedPolicyClosingParen(text);
    if (offset < 0) return;
    const saved = stack.pop();
    if (saved !== undefined) Object.assign(state, saved);
    text = blankByte(text, offset);
  }
}

/** Check one chained segment, then carry its literal cd and config-source changes into the later segments of the same shell. */
async function checkChainedSegment(
  segment: string,
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
  chain: { background: boolean; stack: SubshellSnapshot[] },
  startsPattern: boolean,
): Promise<PolicyDenial | null> {
  if (run.guard === "deny-dangerous") {
    const extra = await checkSubshellCommands(
      segment,
      startsPattern,
      depth,
      run,
      state,
    );
    if (extra !== null) return extra;
  }
  let directorySegment = segment;
  while (directorySegment.startsWith("(")) {
    chain.stack.push({
      assignedGitExecutables: new Set(state.assignedGitExecutables),
      directory: state.directory,
      directoryUnknown: state.directoryUnknown,
      configEnvUnresolved: state.configEnvUnresolved,
    });
    directorySegment = directorySegment.slice(1).replace(leadingSpace, "");
  }
  const closing = directorySegment;
  if (directorySegment.includes(")"))
    directorySegment = stripPolicySubshellParentheses(segment);
  if (usesAssignedGitExecutable(directorySegment, state.assignedGitExecutables))
    return {
      scope: state.activeScope,
      reason:
        "Cannot inspect a Git executable supplied through a shell variable. Use a literal Git executable.",
    };
  const denial = await checkPolicySegment(segment, depth, run, state);
  if (denial !== null) return denial;
  const tracked = trackPolicyGitShellDirectory(directorySegment, {
    directory: state.directory,
    unknown: state.directoryUnknown,
    background: chain.background,
    cdPath: run.environment?.CDPATH ?? "",
  });
  state.directory = tracked.directory;
  state.directoryUnknown = tracked.unknown;
  state.configEnvUnresolved = trackPolicyGitConfigEnvironment(
    directorySegment,
    state.configEnvUnresolved,
  );
  if (closing.includes(")")) closeSubshells(closing, chain.stack, state);
  return null;
}

/** Split a chain into its segments after the chain-level checks: download-then-execute, unreadable native groups and the nested segment cap. */
function splitInspectedChain(
  input: string,
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
): Extract<PolicySegmentSplit, { kind: "segments" }> | PolicyDenial {
  /** Report why the whole command chain was refused before any individual segment could be checked. */
  const deny = (reason: string): PolicyDenial => ({
    scope: state.activeScope,
    reason,
  });
  // Only the destructive-shell policy owns download-then-execute chains.
  const chain =
    run.guard === "deny-dangerous"
      ? checkCommandChainPolicy(input, depth)
      : null;
  if (chain !== null) return deny(chain);
  const split = splitPolicyCommandSegments(input, state.inlineCommandHost);
  if (split.kind === "unresolved")
    return deny(policyUnresolvedSplitRefusal(split.reason));
  // The request-level cap covers depth zero; nested chains get the same bound here.
  const cap =
    depth > 0 ? policySegmentCountRefusal(split.segments.length) : null;
  return cap === null ? split : deny(cap);
}

/**
 * A pipeline can feed a whole list such as `ls | case x in x) (gen | sh)`. Use the splitter to locate each
 * stage, but keep its tail so a pipe inside the group stays with its producer.
 */
function* subshellCandidates(segment: string, host: string): Generator<string> {
  yield segment;
  if (!segment.includes("|")) return;
  const stages = splitPolicyTopLevelPipelineStages(segment, host);
  if (stages.kind !== "segments") return;
  let offset = 0;
  for (const stage of stages.segments) {
    if (
      offset > 0 &&
      /^[ \t]*(?:[({]|(?:case|if|while|until|time|!)[ \t])/u.test(stage)
    )
      yield segment.slice(offset).replace(leadingSpace, "");
    offset += stage.length;
    offset += segment.startsWith("|&", offset) ? 2 : 1;
  }
}

/** Judge the ambiguous command too. The ordinary check inspects substitutions, so avoid recursing on them twice at every level. */
async function checkSubshellCommands(
  segment: string,
  startsPattern: boolean,
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
): Promise<PolicyDenial | null> {
  if (!segment.includes(")")) return null;
  for (const candidate of subshellCandidates(
    segment,
    state.inlineCommandHost,
  )) {
    const command = policySubshellCommand(
      candidate,
      startsPattern && candidate === segment,
    );
    if (command === null) continue;
    const normalized = normalizePolicyCommandCandidate(command);
    if (normalized === null)
      return { scope: "destructive", reason: syntaxRefusal };
    const denial = await checkDangerousRules(
      segmentFacts(command, normalized, depth, state),
      run,
      state,
    );
    if (denial !== null) return denial;
  }
  return null;
}

/** Resolve a directly bound printer in the outer Bash request and join continuations in nested POSIX shells. */
function shellTextAsRead(input: string, depth: number, host: string): string {
  if (depth === 0 && host === "") return resolveInitialEnvPrinter(input);
  return depth > 0 && !slashPathHosts.has(host)
    ? joinPolicyContinuedLines(input)
    : input;
}

/** Recognize an immediately bound echo or printf. Their argv is data, even when it spells a Git command. */
function resolveInitialEnvPrinter(input: string): string {
  return input.replace(
    /^(?<prefix>[ \t]*(?<name>[a-z][a-z0-9_]*)=(?<printer>echo|printf)[ \t]*(?:;|&&)[ \t]*env[ \t]+)"\$(?:\k<name>|\{\k<name>\})"(?=[ \t]|$)/u,
    "$<prefix>$<printer>",
  );
}

/**
 * Judge what Bash runs while it expands heredoc lines. The segment loop reads the same lines as commands, where a quote or `#` can
 * hide a substitution that still runs, as in `Don't $(git push)`.
 */
async function checkExpandedHeredocLines(
  expandedLines: readonly string[],
  depth: number,
  run: PolicyRun,
  state: EvaluationState,
): Promise<PolicyDenial | null> {
  const scope =
    run.guard === "deny-git-mutations" ? "repository" : "destructive";
  // Each level reads its lines twice, so a deep nest would double the work until the hook times out.
  if (expandedLines.length > 0 && depth > 3)
    return {
      scope,
      reason:
        "Cannot inspect commands in heredocs nested this deeply. Run the inner commands directly.",
    };
  const evaluate = nestedEvaluator(run, state, scope);
  for (const lines of expandedLines) {
    const denial = await checkPolicyHeredocSubstitutions(
      lines,
      depth,
      scope,
      evaluate,
    );
    if (denial !== null) return denial;
  }
  return null;
}

/**
 * Give every executable segment of a command its complete verdict, e.g. both sides of `cd docs && git push`, in order and with
 * the shell facts earlier segments leave behind. Nested evaluations receive copies of those facts.
 *
 * @param input - the command text to inspect
 * @param depth - the nesting depth; the provider's own command is depth zero
 * @param run - the guard, starting directory, deadline and environment for this hook run
 * @param inherited - shell facts from the enclosing evaluation
 * @returns the first denial, or null when every segment is allowed
 */
async function checkPolicyCommandSegments(
  input: string,
  depth: number,
  run: PolicyRun,
  inherited: EvaluationState,
): Promise<PolicyDenial | null> {
  if (/^(?:powershell|pwsh)(?:\.exe)?$/u.test(inherited.inlineCommandHost)) {
    const reason = inspectPolicyPowerShellSyntax(input);
    if (reason !== null) return { scope: inherited.activeScope, reason };
  }
  input = shellTextAsRead(input, depth, inherited.inlineCommandHost);
  const state = {
    ...inherited,
    assignedGitExecutables: new Set(inherited.assignedGitExecutables),
  };
  const split = splitInspectedChain(input, depth, run, state);
  if ("reason" in split) return split;
  state.continuedPipeline.denial ??= checkContinuedPipeline(
    input,
    run.guard,
    state.inlineCommandHost,
    depth,
  );
  const chainState: { background: boolean; stack: SubshellSnapshot[] } = {
    background: split.background,
    stack: [],
  };
  const patterns = policyCasePatternSegments(input, split.segments);
  for (const [index, raw] of split.segments.entries()) {
    const segment = raw.replace(leadingSpace, "").replace(trailingSpace, "");
    if (segment === "") continue;
    const native = await checkNativeSegmentForms(segment, depth, run, state);
    if (native.kind === "denied") return native.denial;
    if (native.kind === "handled") continue;
    const denial = await checkChainedSegment(
      segment,
      depth,
      run,
      state,
      chainState,
      patterns.has(index),
    );
    if (denial !== null) return denial;
  }
  return checkExpandedHeredocLines(split.expandedLines, depth, run, state);
}

/** A provider response: stdout and stderr bytes plus the process exit status. */
export interface PolicyResponse {
  stdout: string;
  stderr: string;
  exitCode: number;
}

/** These refusals report incomplete inspection, regardless of which guard encountered them. */
const uncheckedReasonPrefixes: readonly string[] = [
  "Cannot inspect ",
  "Backtick command substitution",
  "Complex command substitution",
  "Unrecognised Git global option",
  "Git ext transport with escaped spaces cannot be inspected",
  "Command exceeds the ",
  "Command has too many command substitutions",
  "Hook payload did not expose",
  "Hook payload exceeds",
  "Hook received both positional",
  "Native command prefixes exceed inspection depth",
  "Native conditional nesting exceeds inspection depth",
  "PowerShell script-block nesting exceeds inspection depth",
];

/** Names the cause and the way out when heredoc text was read as commands. Every form it recommends is accepted by both guards. */
const heredocBesideCommandsRefusal =
  "Cannot inspect this call: its heredoc shares the call with other commands, so the heredoc's text was read as commands. " +
  "Create folders first, then send each heredoc command alone in its own call, or save the text with the file tool. If you need to run a saved script, use a separate call.";

/**
 * Render a verdict through the provider's channel: Copilot and Antigravity read JSON on stdout with exit 0, everyone else reads
 * `BLOCKED: Policy <scope>: <reason>` on stderr with exit 2. An allowed Antigravity request still needs an explicit allow envelope.
 *
 * @param mode - the provider response channel
 * @param denial - the verdict to deliver, or null to allow
 * @returns the bytes and exit status to emit
 */
export function renderPolicyResponse(
  mode: PolicyOutputMode,
  denial: PolicyDenial | null,
): PolicyResponse {
  if (denial === null)
    return {
      stdout: mode === "antigravity-json" ? '{"decision":"allow"}\n' : "",
      stderr: "",
      exitCode: 0,
    };
  const scope = isUncheckedDenial(denial) ? "unchecked" : denial.scope;
  const reason = `Policy ${scope}: ${denial.reason}`;
  if (mode === "copilot-json")
    return {
      stdout: `${JSON.stringify({ permissionDecision: "deny", permissionDecisionReason: reason })}\n`,
      stderr: "",
      exitCode: 0,
    };
  if (mode === "antigravity-json")
    return {
      stdout: `${JSON.stringify({ decision: "deny", reason })}\n`,
      stderr: "",
      exitCode: 0,
    };
  return { stdout: "", stderr: `BLOCKED: ${reason}\n`, exitCode: 2 };
}

/** A self-test request runs the policy corpus instead of inspecting a provider payload. */
export type PolicyHookOutcome =
  { kind: "self-test"; mode: string } | ({ kind: "response" } & PolicyResponse);

/** A usage error must reach the caller without triggering the entrypoint's startup failure handler. */
function selfTestUsageError(reason: string): PolicyHookOutcome {
  return {
    kind: "response",
    stdout: "",
    stderr: `FAIL: ${reason}\n`,
    exitCode: 1,
  };
}

/** Only a single mode and an optional launcher root may reach the corpus runner. */
function policySelfTest(
  args: PolicyArguments,
  mode: string,
): PolicyHookOutcome {
  const [root] = args.roots;
  if (
    args.selfTestModes.length !== 1 ||
    args.source !== "" ||
    args.roots.length > 1 ||
    root === "" ||
    root?.startsWith("--")
  )
    return selfTestUsageError(
      "expected one self-test and at most one --root <directory>",
    );
  if (mode !== "full" && mode !== "smoke")
    return selfTestUsageError(
      `unsupported self-test mode: ${mode || "(empty)"}`,
    );
  return { kind: "self-test", mode };
}

/** Handle requests that finish before provider decoding: self-tests and oversized raw stdin. */
function policyHookPreflight(
  run: PolicyRun,
  args: PolicyArguments,
  input: PolicyHookInput,
): PolicyHookOutcome | null {
  const [mode] = args.selfTestModes;
  if (mode !== undefined) return policySelfTest(args, mode);
  const refusal = rawPolicyInputRefusal(args, input);
  if (refusal === null) return null;
  return {
    kind: "response",
    ...renderPolicyResponse(refusal.mode, {
      scope: run.guard,
      reason: refusal.reason,
    }),
  };
}

/**
 * Decide whether this guard owns the request: unknown and shell tools always, file tools only for deny-dangerous.
 * A Monitor WebSocket watch runs no command, so neither guard owns it.
 */
function ownsPolicyRequest(run: PolicyRun, request: RequestState): boolean {
  if (request.webSocketOnly) return false;
  return (
    request.tool === "" ||
    isPolicyShellTool(request.tool) ||
    isPolicyPowerShellTool(request.tool) ||
    (run.guard === "deny-dangerous" && isPolicySecretFileTool(request.tool))
  );
}

/** Inspect literal paths and their search filters after enforcing the request's byte limit. */
function evaluatePolicyFiles(
  run: PolicyRun,
  files: PolicyFileOperands,
  text: string,
): PolicyDenial | null {
  const size = policyCommandSizeRefusal(text, text);
  if (size !== null) return { scope: run.guard, reason: size };
  const path = protectedProviderFile(files);
  return path === undefined
    ? null
    : secretFileDenial(path.slice(path.lastIndexOf("/") + 1));
}

/** Keep native path separators literal and mask only POSIX heredoc data. */
function policyCommandProjection(command: string, host: string): string {
  if (host !== "") return command.replaceAll("\\", "/");
  return command.includes("<<") || command.includes("\n")
    ? maskSafeQuotedHeredocBodies(command).replace(/\n+$/u, "")
    : command;
}

const qualitySaveArguments = /^quality[ \t\n\v\f\r]+save(?:[ \t\n\v\f\r]|$)/u;
const sourceQualitySaveArguments =
  /^--import(?:=tsx|[ \t\n\v\f\r]+tsx)[ \t\n\v\f\r]+src\/cli\/cli\.ts[ \t\n\v\f\r]+quality[ \t\n\v\f\r]+save(?:[ \t\n\v\f\r]|$)/u;

/** Keep the pre-existing quality-save transport while narrowing the new allowance. */
function priorQualitySaveWithQuotedBody(policy: string): boolean {
  const opener = policy.split("\n", 1)[0] ?? "";
  const normalized = normalizePolicyCommandCandidate(opener) ?? "";
  const word = normalized.split(/[ \t\n\v\f\r]/u, 1)[0] ?? "";
  const base = word.slice(word.lastIndexOf("/") + 1);
  const args = normalized.slice(word.length).replace(leadingSpace, "");
  if (base === "goat-flow") return qualitySaveArguments.test(args);
  return (
    (base === "node" || base === "nodejs") &&
    sourceQualitySaveArguments.test(args)
  );
}

/** Preserve quality-save transport; otherwise only a final quoted POSIX body can omit bytes from the 16 KB count. */
function hasBoundedQuotedData(
  command: string,
  policy: string,
  host: string,
): boolean {
  const marker = "__goat_quoted_heredoc_body__";
  if (host !== "" || command.includes(marker)) return false;
  const start = policy.indexOf(marker);
  if (start < 0) return false;
  if (priorQualitySaveWithQuotedBody(policy)) return true;
  if (policy.indexOf(marker, start + marker.length) >= 0) return false;
  return /^\n[^\n]+[ \t\r\n\v\f]*$/u.test(policy.slice(start + marker.length));
}

/** Say whether the guard could not read the command, rather than finding something it forbids. */
function isUncheckedDenial(denial: PolicyDenial): boolean {
  return uncheckedReasonPrefixes.some((prefix) =>
    denial.reason.startsWith(prefix),
  );
}

/**
 * Retry the inspection with standalone data bodies hidden. Recommend splitting the call only if the remaining commands pass.
 * This second check chooses the explanation. It cannot reverse the original refusal.
 */
async function heredocTextCausedRefusal(
  run: PolicyRun,
  command: string,
  denial: PolicyDenial,
): Promise<boolean> {
  const marker = "__goat_quoted_heredoc_body__";
  // An existing placeholder would make it impossible to tell whether this pass actually hid a body.
  if (!command.includes("<<") || command.includes(marker)) return false;
  if (!isUncheckedDenial(denial) || Buffer.byteLength(command) > 262144)
    return false;
  const separated = maskSafeQuotedHeredocBodies(command, true);
  if (!separated.includes(marker)) return false;
  // A different segment count can still exceed the limit. Blame the body only if the rest passes.
  return (await evaluatePolicyText(run, separated, separated, "")) === null;
}

/** Judge a command, then name heredoc text as the cause when nothing else explains an unreadable command. */
async function evaluatePolicyCommand(
  run: PolicyRun,
  command: string,
  host = "",
): Promise<PolicyDenial | null> {
  const policy = policyCommandProjection(command, host);
  const denial = await evaluatePolicyText(run, command, policy, host);
  if (denial === null || host !== "") return denial;
  return (await heredocTextCausedRefusal(run, command, denial))
    ? { scope: denial.scope, reason: heredocBesideCommandsRefusal }
    : denial;
}

/** Enforce request bounds before inspecting commands under the selected shell grammar. */
async function evaluatePolicyText(
  run: PolicyRun,
  command: string,
  policy: string,
  host: string,
): Promise<PolicyDenial | null> {
  /** Attribute request-level denials, including a failed evaluation, to the hook that received the command. */
  const guardDenial = (reason: string): PolicyDenial => ({
    scope: run.guard,
    reason,
  });
  const size = policyCommandSizeRefusal(
    command,
    policy,
    hasBoundedQuotedData(command, policy, host),
  );
  if (size !== null) return guardDenial(size);
  const split = splitPolicyCommandSegments(policy, host);
  const cap = policySegmentCountRefusal(
    split.kind === "segments" ? split.segments.length : 0,
  );
  if (cap !== null) return guardDenial(cap);
  if (
    /\$\(|<\(|>\(/u.test(policy) &&
    countPolicySubstitutionOpeners(policy) > 32
  )
    return guardDenial(
      "Command has too many command substitutions; review and run manually if intended.",
    );
  const processSubstitution: { denial: PolicyDenial | null } = { denial: null };
  const continuedPipeline: { denial: PolicyDenial | null } = { denial: null };
  try {
    const denial = await checkPolicyCommandSegments(policy, 0, run, {
      directory: run.directory,
      directoryUnknown: false,
      hostedDirectoryUnknown: false,
      configEnvUnresolved: false,
      assignedGitExecutables: new Set(),
      standalone: split.kind === "segments" && split.segments.length === 1,
      inlineCommandHost: host,
      activeScope: run.guard,
      processSubstitution,
      continuedPipeline,
    });
    return (
      denial ??
      firstDeferredShellDenial(
        processSubstitution.denial,
        continuedPipeline.denial,
      )
    );
  } catch {
    // An evaluation fault leaves no trustworthy decision, so the request is refused rather than allowed.
    return guardDenial(
      `Policy hook unavailable: ${run.guard}.mjs could not evaluate the command. Request refused. Do not retry. Ask the user to run \`goat-flow hooks list . --format text\` in their own terminal, from the project root, to see repair options.`,
    );
  }
}

/**
 * Run one policy hook request end to end, e.g. a Claude `Bash` payload or `--check='git push'`, and return the provider response.
 * Non-shell tools this guard does not own are allowed unchanged; empty or undecodable requests from policy-relevant tools are refused.
 *
 * @param run - the guard, starting directory, deadline and environment
 * @param input - argv, stdin bytes on demand and whether stdin is a terminal
 * @returns the response to emit, or a self-test request for the entrypoint to run
 */
export async function runPolicyHook(
  run: PolicyRun,
  input: PolicyHookInput,
): Promise<PolicyHookOutcome> {
  const args = readPolicyArguments(input.argv);
  let stdin: Uint8Array | null = null;
  const memoizedInput: PolicyHookInput = {
    ...input,
    readStdin: () => (stdin ??= input.readStdin()),
  };
  const preflight = policyHookPreflight(run, args, memoizedInput);
  if (preflight !== null) return preflight;
  const read = readPolicyRequest(args, memoizedInput);
  if ("reason" in read)
    return {
      kind: "response",
      ...renderPolicyResponse(read.mode, {
        scope: run.guard,
        reason: read.reason,
      }),
    };
  const { request } = read;
  /** Use the provider's response format so it can display the denial reason or continue when there is none. */
  const respond = (denial: PolicyDenial | null): PolicyHookOutcome => ({
    kind: "response",
    ...renderPolicyResponse(request.mode, denial),
  });
  if (!ownsPolicyRequest(run, request)) {
    // The connector has no shell command. Its arguments cannot select the denial protocol.
    if (
      run.guard === "deny-git-mutations" &&
      isBlockedGitHubConnectorTool(request.tool)
    )
      return {
        kind: "response",
        ...renderPolicyResponse("stderr-exit", {
          scope: "repository",
          reason:
            "GitHub connector operation blocked. Only reviewed reads are allowed. Draft the change for the user to perform.",
        }),
      };
    return respond(null);
  }
  if (request.command === "")
    return respond(
      request.structured
        ? {
            scope: run.guard,
            reason: MISSING_POLICY_INPUT_REASON,
          }
        : null,
    );
  if (request.files)
    return respond(evaluatePolicyFiles(run, request.files, request.command));
  const host = isPolicyPowerShellTool(request.tool) ? "powershell" : "";
  return respond(await evaluatePolicyCommand(run, request.command, host));
}

/** Finish before the launcher's kill deadline: its configured timeout or the 25-second policy ceiling, less two seconds to reply. */
function policyDeadlineAt(environment: NodeJS.ProcessEnv): number {
  const configured = Number(environment.GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS);
  const ceiling =
    Number.isInteger(configured) && configured > 0
      ? Math.min(configured, 25_000)
      : 25_000;
  return Date.now() + Math.max(ceiling - 2_000, 1_000);
}

/**
 * Decide this process's request for one guard: argv after the script, stdin unless it is a terminal, and the launcher's `--root` (else the working directory) as
 * Git's starting point. The launcher has already applied the saved policy choice, so a disabled guard never reaches this code.
 *
 * @param guard - the policy this entrypoint decides
 * @param runSelfTest - runs the policy corpus for `--self-test`; injected so the corpus runner can call back into this module
 * @returns the exit status after the response is written, or the self-test's status
 */
export async function runPolicyEntrypoint(
  guard: PolicyGuard,
  runSelfTest: (guard: PolicyGuard, mode: string) => Promise<number>,
): Promise<number> {
  const argv = process.argv.slice(2);
  const outcome = await runPolicyHook(
    {
      guard,
      directory: readPolicyArguments(argv).roots.at(-1) || process.cwd(),
      deadlineAt: policyDeadlineAt(process.env),
      homeDirectory: homedir(),
      environment: process.env,
    },
    {
      argv,
      readStdin: () => readBoundedPolicyStdin(),
      stdinIsTerminal: isatty(0),
    },
  );
  if (outcome.kind === "self-test") return runSelfTest(guard, outcome.mode);
  process.stdout.write(outcome.stdout);
  process.stderr.write(outcome.stderr);
  return outcome.exitCode;
}
