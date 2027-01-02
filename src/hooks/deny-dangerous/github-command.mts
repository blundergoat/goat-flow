/** Classify GitHub CLI and Codex connector requests without executing them. */
import { createRequire } from "node:module";
import { asciiLowerCase } from "../policy-input.mjs";
import {
  policyUnresolvedSplitRefusal,
  splitPolicyTopLevelPipelineStages,
} from "../policy-segments.mjs";
import {
  isUnredirectedUnpipedPolicyReadOnly,
  stripPolicyShellRedirections,
  type PolicyReadOnlyContext,
} from "../policy-syntax.mjs";
import { splitPolicyShellWords } from "../policy-words.mjs";
import { normalizeGitPolicyCandidate } from "./git-command.mjs";
import { cobraBooleanFlagEnabled } from "./patterns-writes.mjs";

const graphql = createRequire(import.meta.url)("../gh-graphql-read.cjs") as {
  /**
   * Check whether the shell text supports treating this GitHub API call as a read.
   *
   * @param rawStage - original pipeline stage, including shell quoting
   * @param args - decoded arguments after `gh api`
   * @returns 0 for a proven query, 2 to deny, or 3 to defer to REST policy
   */
  classify(rawStage: string, args: readonly string[]): number;
  /** Read the endpoint for refusal advice. An ambiguous argument list has no single endpoint. */
  apiRequest(args: readonly string[]): { endpoint: string } | null;
}; // -- The existing CommonJS classifier exports this synchronous contract.

const codexGitHubPrefix = "mcp__codex_apps__github_";

// Only reviewed operations are reads. ADR-028's comment exception applies to the two named CLI commands.
const codexGitHubReads = new Set([
  "compare_commits",
  "download_user_content",
  "download_workflow_artifact",
  "fetch",
  "fetch_blob",
  "fetch_commit",
  "fetch_commit_workflow_runs",
  "fetch_file",
  "fetch_issue",
  "fetch_issue_comments",
  "fetch_pr",
  "fetch_pr_comments",
  "fetch_pr_file_patch",
  "fetch_pr_patch",
  "fetch_workflow_job_logs",
  "fetch_workflow_job_steps",
  "fetch_workflow_run_artifacts",
  "fetch_workflow_run_jobs",
  "get_commit_combined_status",
  "get_issue_comment_reactions",
  "get_pr_diff",
  "get_pr_info",
  "get_pr_reactions",
  "get_pr_review_comment_reactions",
  "get_profile",
  "get_repo",
  "get_repo_collaborator_permission",
  "get_user_login",
  "get_users_recent_prs_in_repo",
  "list_installations",
  "list_installed_accounts",
  "list_pr_changed_filenames",
  "list_pull_request_review_threads",
  "list_pull_request_reviews",
  "list_recent_issues",
  "list_repositories",
  "list_repositories_by_affiliation",
  "list_repositories_by_installation",
  "list_user_org_memberships",
  "list_user_orgs",
  "search",
  "search_branches",
  "search_commits",
  "search_installed_repositories_streaming",
  "search_installed_repositories_v2",
  "search_issues",
  "search_prs",
  "search_repositories",
]);

/**
 * Block GitHub connector writes and unfamiliar operations before shell parsing.
 *
 * @param tool - canonical MCP tool name from the provider envelope
 * @returns false for other tools and known GitHub reads
 */
export function isBlockedGitHubConnectorTool(tool: string): boolean {
  if (!tool.startsWith(codexGitHubPrefix)) return false;
  // Codex uses both github_operation and github__operation. Accept exactly those separators for reviewed reads.
  const operation = tool.slice(codexGitHubPrefix.length).replace(/^_/u, "");
  return !codexGitHubReads.has(operation);
}

const valueOptions = new Set(
  "--repo --hostname --cwd --config-dir --jq --template --cache --codespace --branch -R -H -q -c -b".split(
    " ",
  ),
);

/**
 * Find a command level without mistaking a preceding option's value for its name.
 *
 * @param words - decoded GitHub CLI arguments at the current command level
 * @param start - first argument that could precede the next subcommand
 * @returns the first command word after its preceding options
 */
export function ghSkipOptionsIndex(
  words: readonly string[],
  start: number,
): number {
  let index = start;
  while (index < words.length) {
    const word = words[index] ?? "";
    if (word === "--") return index + 1;
    if (valueOptions.has(word)) index += 2;
    else if (word.startsWith("-")) index++;
    else break;
  }
  return index;
}

/** Decode one REST option while keeping its value out of the remaining flag scan. */
function restOption(
  word: string,
  next: string,
): { method?: string; body: boolean; consumed: number } {
  if (word === "-x" || word === "--method")
    return { method: asciiLowerCase(next), body: false, consumed: 1 };
  if (word.startsWith("-x"))
    return { method: word.slice(2), body: false, consumed: 0 };
  if (word.startsWith("--method="))
    return { method: word.slice(9), body: false, consumed: 0 };
  if (/^(?:-f|--field|--raw-field|--input)$/u.test(word))
    return { body: true, consumed: 1 };
  return {
    body: /^(?:-f.+|--(?:field|raw-field|input)=)/u.test(word),
    consumed: 0,
  };
}

/**
 * Classify GraphQL before REST methods, because GET and body fields cannot prove a query safe.
 *
 * @param words - decoded API invocation arguments
 * @param start - first argument after the api subcommand
 * @param rawStage - original stage used by the GraphQL classifier
 * @returns true when the request changes remote state or cannot be classified as read-only
 */
export function isGhApiWrite(
  words: readonly string[],
  start: number,
  rawStage: string,
): boolean {
  const classification = graphql.classify(rawStage, words.slice(start));
  if (classification !== 3) return classification !== 0;
  return restRequestWrites(words, start);
}

/** Tell whether the REST method or a request body makes this call a write. */
function restRequestWrites(words: readonly string[], start: number): boolean {
  let method = "";
  let hasBody = false;
  for (let index = start; index < words.length; index++) {
    const option = restOption(
      asciiLowerCase(words[index] ?? ""),
      words[index + 1] ?? "",
    );
    if (option.method !== undefined) method = option.method;
    hasBody ||= option.body;
    index += option.consumed;
  }
  return method === "" ? hasBody : !["get", "head"].includes(method);
}

const booleanValues = new Map([
  ["", true],
  ["1", true],
  ["t", true],
  ["T", true],
  ["true", true],
  ["TRUE", true],
  ["True", true],
  ["0", false],
  ["f", false],
  ["F", false],
  ["false", false],
  ["FALSE", false],
  ["False", false],
]);
const publishValues = new Set(
  "--tag --repo --hostname --cwd --config-dir -R -H".split(" "),
);
const publishAttached =
  /^(?:--(?:tag|repo|hostname|cwd|config-dir)=|-[RH].+|--no-pager$)/su;

/**
 * Decode only the Boolean options that determine whether a skill publish can change state.
 *
 * @param word - decoded argument at any GitHub CLI command level
 * @returns the recognized flag and effective Boolean, or null for another argument
 */
function publishBoolean(word: string): { name: string; value: boolean } | null {
  const match = /^(--dry-run|--fix)(?:=(.*))?$/su.exec(word);
  if (!match) return null;
  const booleanSetting = booleanValues.get(match[2] ?? "");
  return booleanSetting === undefined
    ? null
    : { name: match[1] ?? "", value: booleanSetting };
}

/**
 * Require the last dry-run value and no enabled fix flag across all command levels.
 *
 * @param words - decoded invocation words
 * @param topicIndex - index of the skill topic
 * @param commandIndex - index of the publish subcommand
 * @returns true when the final flags establish a read-only dry run
 */
export function ghSkillPublishIsDryRun(
  words: readonly string[],
  topicIndex: number,
  commandIndex: number,
): boolean {
  const flags = new Map([
    ["--dry-run", false],
    ["--fix", false],
  ]);
  for (let index = 1; index < words.length; index++) {
    if ([topicIndex, commandIndex].includes(index)) continue;
    const word = words[index] ?? "";
    if (word === "--") break;
    const flag = publishBoolean(word);
    if (flag) flags.set(flag.name, flag.value);
    else if (publishValues.has(word)) index++;
    else if (!publishAttached.test(word) && word.startsWith("-")) return false;
  }
  return flags.get("--dry-run") === true && flags.get("--fix") === false;
}

const sshValues = new Set(
  "-c --codespace -R --repo --repo-owner -p --profile --server-port".split(" "),
);
const sshAttached =
  /^(?:-[cRp].+|--(?:codespace|repo|repo-owner|profile|server-port)=)/su;

/**
 * Only configuration output is a read; an interactive or command-bearing SSH session may write.
 *
 * @param words - decoded Codespaces SSH arguments
 * @param start - first SSH argument after the subcommand
 * @returns true when the operation only prints configuration
 */
export function ghCodespaceSshIsConfigOnly(
  words: readonly string[],
  start: number,
): boolean {
  let seenConfig = false;
  for (let index = start; index < words.length; index++) {
    const word = words[index] ?? "";
    if (word === "--config") seenConfig = true;
    else if (sshValues.has(word)) {
      if (++index >= words.length) return false;
    } else if (!sshAttached.test(word)) return false;
  }
  return seenConfig;
}

const builtinTopics = new Set(
  "agent-task alias api attestation auth browse cache codespace completion config copilot discussion extension gist gpg-key help issue label licenses org pr preview project release repo ruleset run search secret skill ssh-key status variable version workflow actions environment exit-codes formatting mintty reference".split(
    " ",
  ),
);
const topicAliases = new Map([
  ["cs", "codespace"],
  ["ext", "extension"],
  ["extensions", "extension"],
  ["agent", "agent-task"],
  ["agents", "agent-task"],
  ["agent-tasks", "agent-task"],
  ["skills", "skill"],
  ["at", "attestation"],
  ["rs", "ruleset"],
]);

/**
 * Identify topics handled by the GitHub CLI itself during command classification.
 *
 * @param topic - normalized topic token from the command
 * @returns true for a known built-in topic
 */
export function isGhBuiltinTopic(topic: string): boolean {
  return builtinTopics.has(topic);
}

const writes = new Map(
  Object.entries({
    issue:
      "create new close reopen edit delete lock unlock pin unpin transfer develop",
    pr: "create new review merge close reopen edit ready update-branch lock unlock revert",
    release: "create new upload delete edit delete-asset",
    discussion: "create edit comment",
    "agent-task": "create",
    repo: "create new delete edit fork rename archive unarchive sync set-default",
    label: "create delete edit clone",
    workflow: "run disable enable",
    run: "rerun cancel delete",
    gist: "create new edit delete rename",
    secret: "set remove delete",
    variable: "set delete remove",
    "ssh-key": "add delete",
    "gpg-key": "add delete",
    auth: "login logout refresh setup-git switch",
    alias: "set import delete",
    config: "set",
    codespace: "create delete edit stop rebuild",
    extension: "install remove upgrade",
    project:
      "create delete edit close copy link unlink mark-template field-create field-delete field-update item-add item-archive item-create item-delete item-edit",
    cache: "delete",
  }).map(([topic, commands]) => [topic, new Set(commands.split(" "))]),
);
const nestedWrites = new Set([
  "repo:deploy-key:add",
  "repo:deploy-key:delete",
  "repo:autolink:create",
  "repo:autolink:delete",
  "codespace:ports:visibility",
]);

/** The GitHub write classification and whether it came from an uninspectable operation. */
interface GhOperation {
  write: boolean;
  uninspectable: boolean;
  /** An API call that shows no sign of a write, but could not be read as a safe query. Only the message uses it. */
  unclearRead?: boolean;
}

/**
 * Keep help and detached checkout distinct from a forced update.
 *
 * @param words - decoded GitHub CLI checkout arguments
 * @returns true when the accepted flags select a forced checkout that can overwrite worktree changes
 */
function ghCheckoutWrites(words: readonly string[]): boolean {
  /**
   * Resolve Boolean flags without treating a checked-out branch or repository operand as an option.
   *
   * @param long - long flag name being tested
   * @param short - short flag spelling, or empty when it has none
   * @returns the flag's effective setting after checkout option parsing
   */
  const enabled = (long: string, short: string) =>
    cobraBooleanFlagEnabled(
      words,
      long,
      short,
      "--branch --repo --hostname --cwd --config-dir",
      "bRH",
    );
  return (
    !enabled("help", "h") && !enabled("detach", "") && enabled("force", "f")
  );
}

/**
 * Distinguish help and noninteractive configuration output from other Codespace actions.
 *
 * @param key - topic and subcommand already identified by the classifier
 * @param words - decoded invocation words
 * @param commandIndex - offset of the selected subcommand
 * @returns true when the operation can make changes
 */
function ghCodespaceWrites(
  key: string,
  words: readonly string[],
  commandIndex: number,
): boolean {
  if (words.length === commandIndex + 2 && words[commandIndex + 1] === "--help")
    return false;
  return (
    key === "codespace:cp" ||
    !ghCodespaceSshIsConfigOnly(words, commandIndex + 1)
  );
}

/** Preserve read exceptions for help, detached checkout and config-only SSH. */
function ghSpecialWrite(
  topic: string,
  subcommand: string,
  words: readonly string[],
  topicIndex: number,
  commandIndex: number,
): boolean | null {
  const key = topic + ":" + subcommand;
  switch (key) {
    case "pr:checkout":
    case "pr:co":
      return ghCheckoutWrites(words);
    case "codespace:cp":
    case "codespace:ssh":
      return ghCodespaceWrites(key, words, commandIndex);
    case "skill:publish":
      return !ghSkillPublishIsDryRun(words, topicIndex, commandIndex);
    case "extension:browse":
      return !cobraBooleanFlagEnabled(
        words,
        "help",
        "h",
        "--repo --hostname --cwd --config-dir",
        "RH",
      );
    case "extension:exec":
      return true;
    default:
      return null;
  }
}

/**
 * Classify recognized operations after argument parsing establishes their command levels.
 *
 * @param topic - normalized top-level GitHub topic
 * @param subcommand - normalized action at the next level
 * @param nested - normalized nested operation if supplied
 * @returns true for an entry in the reviewed write lists
 */
function ghNamedWrite(
  topic: string,
  subcommand: string,
  nested: string,
): boolean {
  return (
    writes.get(topic)?.has(subcommand) === true ||
    nestedWrites.has(`${topic}:${subcommand}:${nested}`)
  );
}

/** Only standalone API help can skip the endpoint check. */
function classifyGhApi(
  words: readonly string[],
  topicIndex: number,
  rawStage: string,
): GhOperation {
  const standaloneHelp =
    topicIndex === 1 &&
    words.length === 3 &&
    (words[2] === "--help" || words[2] === "-h");
  const write =
    !standaloneHelp && isGhApiWrite(words, topicIndex + 1, rawStage);
  if (!write) return { write, uninspectable: false };
  // An option such as --input graphql names a file. Only the endpoint selects GraphQL advice.
  const request = graphql.apiRequest(words.slice(topicIndex + 1));
  const showsWrite =
    request?.endpoint === "graphql"
      ? /\bmutation\b/iu.test(rawStage)
      : restRequestWrites(words, topicIndex + 1);
  return { write, uninspectable: false, unclearRead: !showsWrite };
}

/** Keep topic matching case-sensitive while subcommands retain the reference's ASCII folding. */
function classifyGhWords(
  words: readonly string[],
  rawStage: string,
): GhOperation {
  const topicIndex = ghSkipOptionsIndex(words, 1);
  const rawTopic = words[topicIndex] ?? "";
  if (/^(?:$|-)/u.test(rawTopic)) return { write: false, uninspectable: false };
  const topic = topicAliases.get(rawTopic) ?? rawTopic;
  if (!isGhBuiltinTopic(topic)) return { write: true, uninspectable: true };
  if (topic === "api") return classifyGhApi(words, topicIndex, rawStage);
  const commandIndex = ghSkipOptionsIndex(words, topicIndex + 1);
  const subcommand = asciiLowerCase(words[commandIndex] ?? "");
  const nestedIndex = ghSkipOptionsIndex(words, commandIndex + 1);
  const nested = asciiLowerCase(words[nestedIndex] ?? "");
  const special = ghSpecialWrite(
    topic,
    subcommand,
    words,
    topicIndex,
    commandIndex,
  );
  return {
    write: special ?? ghNamedWrite(topic, subcommand, nested),
    uninspectable: topic === "extension" && subcommand === "exec",
  };
}

/**
 * Retain the refusal reason separately from the Boolean write decision.
 *
 * @param command - one raw shell stage before GitHub executable normalization
 * @returns the write classification and whether the underlying operation could be inspected
 */
export function inspectGhWriteOperation(command: string): GhOperation {
  const normalized = normalizeGitPolicyCandidate(command);
  if (normalized === null) return { write: true, uninspectable: false };
  const initialWords = splitPolicyShellWords(normalized);
  const executable = initialWords[0] ?? "";
  if (executable.slice(executable.lastIndexOf("/") + 1) !== "gh")
    return { write: false, uninspectable: false };
  const stripped = stripPolicyShellRedirections(normalized);
  if (stripped === null) return { write: true, uninspectable: false };
  return classifyGhWords(splitPolicyShellWords(stripped), stripped);
}

/**
 * Expose the GitHub write decision to callers that do not display refusal details.
 *
 * @param command - shell stage submitted to the GitHub command classifier
 * @returns true when the classifier treats the stage as a write or cannot safely inspect it
 */
export function isGhWriteOperation(command: string): boolean {
  return inspectGhWriteOperation(command).write;
}

/** Shown for an API call that looks like a read; both recommended forms are allowed. */
const unclearGhReadRefusal =
  'Cannot confirm that this gh api call only reads. Put the path in double quotes, start it with literal text and use named variables (not $1), e.g. gh api "repos/o/r/issues/$n". ' +
  "For GraphQL, write the query in single quotes with literal values. If the call changes GitHub, draft it for the user.";

/**
 * Inspect every GitHub pipeline stage under the repository-write switch, splitting with the inline shell host's grammar.
 *
 * @param command - original shell command including its pipeline stages
 * @param context - prepared shell context for the read-only fast path
 * @param host - native shell whose pipeline boundaries govern splitting
 * @returns the first GitHub write refusal, or null if the stages are allowed
 */
export function checkRepositorySegment(
  command: string,
  context: PolicyReadOnlyContext,
  host = "",
): string | null {
  if (isUnredirectedUnpipedPolicyReadOnly(command, context)) return null;
  const stages = splitPolicyTopLevelPipelineStages(command, host);
  if (stages.kind === "unresolved")
    return policyUnresolvedSplitRefusal(stages.reason);
  for (const stage of stages.segments) {
    const operation = inspectGhWriteOperation(stage);
    if (!operation.write) continue;
    if (operation.unclearRead) return unclearGhReadRefusal;
    return operation.uninspectable
      ? "Cannot inspect a gh alias or extension. Run the built-in gh command instead, or ask the user to run it manually."
      : "GitHub write via gh is blocked by Deny Git and GitHub writes. Draft the change for the user to perform; conversational approval does not bypass this hook.";
  }
  return null;
}
