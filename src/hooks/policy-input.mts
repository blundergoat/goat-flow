/**
 * Prepare direct check arguments and provider input for both policy evaluators.
 * Bound the bytes, reject ambiguous input sources and retain the provider's response channel.
 * The evaluator decides which guard owns the request and interprets the command.
 */
import { readSync } from "node:fs";

type PolicyObject = Record<string, unknown>;
/** The channel and encoding the provider expects for a policy decision. */
export type PolicyOutputMode =
  "copilot-json" | "antigravity-json" | "stderr-exit";

/** Raw provider envelopes may encode a valid 256 KiB command with JSON escapes, but must not consume unbounded memory. */
export const RAW_POLICY_PAYLOAD_LIMIT_BYTES = 2 * 1024 * 1024;

/** Recovery for a missing or unreadable tool request, shared with stdin read failures. */
export const MISSING_POLICY_INPUT_REASON =
  "Hook payload did not expose a command or file path to evaluate. Submit a tool request with a literal command or file path.";

/** A denial with the protection that owns it; `{ scope: "destructive", reason }` renders as `Policy destructive: <reason>`. */
export interface PolicyDenial {
  scope: string;
  reason: string;
}

/**
 * Read at most one byte beyond the raw envelope limit so the policy can refuse oversized stdin without buffering the rest.
 *
 * @param fileDescriptor - provider input descriptor, normally standard input
 * @returns the bytes read, including one sentinel byte when the payload exceeds the limit
 * @throws when the descriptor cannot be read
 */
export function readBoundedPolicyStdin(fileDescriptor = 0): Uint8Array {
  const input = Buffer.allocUnsafe(RAW_POLICY_PAYLOAD_LIMIT_BYTES + 1);
  let totalBytes = 0;
  while (totalBytes < input.byteLength) {
    const bytesRead = readSync(
      fileDescriptor,
      input,
      totalBytes,
      input.byteLength - totalBytes,
      null,
    );
    if (bytesRead === 0) break;
    totalBytes += bytesRead;
  }
  return input.subarray(0, totalBytes);
}

/**
 * Decode original request bytes strictly; retain Bash's removal of terminal LF characters.
 *
 * @param checkCommand - direct check text; an empty string selects original provider input
 * @param stdin - raw bytes from the provider when no direct check was supplied
 * @returns the selected text without terminal linefeeds
 * @throws when the selected provider bytes are not valid UTF-8
 */
export function readPolicyPayload(
  checkCommand: string,
  stdin: Uint8Array,
): string {
  const payload =
    checkCommand ||
    new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdin);
  return payload.replace(/\n+$/u, "");
}

/** Return an object without treating arrays or null as provider argument maps. */
function objectRecord(candidateRecord: unknown): PolicyObject | null {
  return typeof candidateRecord === "object" &&
    candidateRecord !== null &&
    !Array.isArray(candidateRecord)
    ? (candidateRecord as PolicyObject)
    : null;
}

/**
 * Parse full JSON, including Unicode escapes; malformed or non-object requests throw.
 *
 * @param payload - decoded provider JSON or a nested argument document
 * @returns the parsed object before provider fields are interpreted
 * @throws when the JSON is malformed or its root is not an object
 */
export function parsePolicyPayload(payload: string): PolicyObject {
  const parsedPayload: unknown = JSON.parse(payload);
  const record = objectRecord(parsedPayload);
  if (record === null) throw new Error("Policy payload must be a JSON object");
  return record;
}

/**
 * Choose the reply channel using only the provider envelope's own keys.
 *
 * @param payload - decoded envelope or raw provider text, which can be truncated
 * @returns the provider channel, with a spelling-based fallback for malformed input
 */
export function detectPolicyOutputMode(
  payload: string | PolicyObject,
): PolicyOutputMode {
  let parsed: PolicyObject | null;
  if (typeof payload === "string") {
    try {
      parsed = objectRecord(JSON.parse(payload));
    } catch {
      return guessPolicyOutputMode(payload);
    }
  } else {
    parsed = payload;
  }
  if (!parsed) return "stderr-exit";
  if (Object.hasOwn(parsed, "toolName") && !Object.hasOwn(parsed, "tool_name"))
    return "copilot-json";
  if (Object.hasOwn(parsed, "toolCall")) return "antigravity-json";
  return "stderr-exit";
}

/** Oversized, invalid or incomplete bytes cannot provide a trusted envelope. */
function guessPolicyOutputMode(payload: string): PolicyOutputMode {
  if (payload.includes('"toolName"') && !payload.includes('"tool_name"'))
    return "copilot-json";
  if (payload.includes('"toolCall"')) return "antigravity-json";
  return "stderr-exit";
}

/** Ignore absent and non-string fields rather than coercing them into command text. */
function firstString(...values: unknown[]): string {
  return (
    values.find(
      (value): value is string => typeof value === "string" && value.length > 0,
    ) ?? ""
  );
}

/** Read object or encoded argument maps; invalid encoded maps contribute no trusted fields. */
function decodedArguments(encodedArguments: unknown): PolicyObject {
  if (typeof encodedArguments !== "string")
    return objectRecord(encodedArguments) ?? {};
  try {
    return parsePolicyPayload(encodedArguments);
  } catch {
    // An invalid optional map must not discard a command from a higher-priority provider field.
    return {};
  }
}

/**
 * Extract the selected provider's tool name; empty means ownership is still unknown.
 *
 * @param payload - decoded provider envelope that may omit tool identity
 * @returns the first tool name found in provider precedence order, or an empty string
 */
export function extractPolicyToolName(payload: PolicyObject): string {
  return firstString(
    payload.toolName,
    payload.tool_name,
    objectRecord(payload.toolCall)?.name,
    payload.name,
  );
}

/** Keep the same path field precedence for shell operands and native file tools. */
function firstPolicyPath(
  payload: PolicyObject,
  toolArgs: PolicyObject,
  toolArgsSnake: PolicyObject,
): string {
  const toolInput = objectRecord(payload.tool_input) ?? {};
  const toolCall = objectRecord(objectRecord(payload.toolCall)?.args) ?? {};
  return firstString(
    toolInput.file_path,
    toolInput.path,
    toolInput.SearchPath,
    toolCall.AbsolutePath,
    toolCall.TargetFile,
    toolCall.FilePath,
    toolCall.SearchPath,
    toolCall.path,
    toolCall.file_path,
    payload.path,
    payload.file_path,
    toolArgs.file_path,
    toolArgs.path,
    toolArgs.AbsolutePath,
    toolArgs.TargetFile,
    toolArgs.FilePath,
    toolArgs.SearchPath,
    toolArgsSnake.file_path,
    toolArgsSnake.path,
    toolArgsSnake.AbsolutePath,
    toolArgsSnake.TargetFile,
    toolArgsSnake.FilePath,
    toolArgsSnake.SearchPath,
    toolCall.Path,
  );
}

/** Refuse the whole search when a supplied operand cannot be inspected. */
function searchOperands(operand: unknown): string[] | null {
  if (operand === undefined) return [];
  const items: unknown[] = Array.isArray(operand) ? operand : [operand];
  if (
    !items.length ||
    !items.every(
      (item): item is string => typeof item === "string" && item.trim() !== "",
    )
  )
    return null;
  return items;
}

/** Search filters are relative to the supplied roots. Keep them separate from literal file paths. */
export interface PolicyFileOperands {
  paths: string[];
  /** Absent for direct file access. An empty list leaves every filename under the search roots eligible. */
  globs?: string[];
}

/** Widen unsupported glob groups to a wildcard and keep the surrounding pattern. An unresolved group may still select a protected name. */
function boundedSearchPattern(filter: string): string {
  const group = filter.search(/[@+?!*]?[[{(]/u);
  if (group < 0) return filter;
  const end = Math.max(
    filter.lastIndexOf("]"),
    filter.lastIndexOf("}"),
    filter.lastIndexOf(")"),
  );
  return (
    filter.slice(0, group) + "**" + (end < group ? "" : filter.slice(end + 1))
  );
}

/** A single star stays inside a filename. A globstar followed by a slash consumes zero or more whole directories. */
function advanceSearchWildcard(
  token: string,
  name: string,
  reachable: boolean[],
): void {
  let earlier = false;
  for (let i = 0; i < name.length; i++) {
    earlier ||= reachable[i] === true;
    const consume =
      token === "**/"
        ? earlier && name[i] === "/"
        : reachable[i] && (token === "**" || name[i] !== "/");
    if (consume) reachable[i + 1] = true;
  }
}

/**
 * Compare a provider glob with a short, known target. Each slot represents a matched prefix of the target.
 * @param filter - the normalized filename filter supplied by the search tool
 * @param name - the protected basename or path relative to the search root
 * @returns true if the filter could include the name, including when an exclusion alone leaves it unresolved
 */
export function policyFileFilterMaySelect(
  filter: string,
  name: string,
): boolean {
  if (filter.startsWith("!")) return true;
  const pattern = boundedSearchPattern(filter);
  const reachable = Array<boolean>(name.length + 1).fill(false);
  reachable[0] = true;
  for (const [token] of pattern.matchAll(/\*\*\/?|\*|[^]/gu)) {
    if (token.startsWith("*")) {
      advanceSearchWildcard(token, name, reachable);
    } else {
      // Scan backward so this token consumes one character. A forward scan could reuse a match it had just recorded.
      for (let i = name.length; i > 0; i--)
        reachable[i] =
          reachable[i - 1] === true &&
          (token === name[i - 1] || (token === "?" && name[i - 1] !== "/"));
      reachable[0] = false;
    }
  }
  return reachable[name.length] === true;
}

/** A file tool needs an explicit path. A search glob never supplies the missing folder. */
function policyFilePaths(
  payload: PolicyObject,
  tool: string,
): PolicyFileOperands {
  const toolArgs = decodedArguments(payload.toolArgs);
  const toolArgsSnake = decodedArguments(payload.tool_args);
  const path = firstPolicyPath(payload, toolArgs, toolArgsSnake);
  let paths = path.trim() ? [path] : [];
  if (!["grep", "rg", "grep_search"].includes(asciiLowerCase(tool)))
    return { paths };
  let globs: string[] = [];
  for (const args of [
    toolArgs,
    toolArgsSnake,
    decodedArguments(payload.tool_input),
    decodedArguments(objectRecord(payload.toolCall)?.args),
  ]) {
    const folders = searchOperands(args.paths);
    const patterns = searchOperands(args.glob);
    if (!folders || !patterns) return { paths: [], globs: [] };
    paths = paths.concat(folders);
    globs = globs.concat(patterns);
  }
  return { paths, globs: paths.length ? globs : [] };
}

/**
 * Extract command/path fields in provider precedence; embedded argument JSON is never executed.
 *
 * @param payload - provider envelope containing command and path fields
 * @param checkCommand - direct command override; empty selects the provider's fields
 * @returns text for the guard to inspect, including a separate file path when present
 */
export function extractPolicyCommandText(
  payload: PolicyObject,
  checkCommand = "",
): string {
  if (checkCommand) return checkCommand;
  const toolInput = objectRecord(payload.tool_input) ?? {};
  const toolCall = objectRecord(objectRecord(payload.toolCall)?.args) ?? {};
  const toolArgs = decodedArguments(payload.toolArgs);
  const toolArgsSnake = decodedArguments(payload.tool_args);
  let command = firstString(
    toolInput.command,
    toolCall.CommandLine,
    toolCall.command,
    toolCall.commandLine,
    toolCall.input,
    payload.command,
    payload.input,
    toolArgs.command,
    toolArgs.CommandLine,
    toolArgs.commandLine,
    toolArgs.input,
    toolArgsSnake.command,
    toolArgsSnake.CommandLine,
    toolArgsSnake.commandLine,
    toolArgsSnake.input,
  );
  const path = firstPolicyPath(payload, toolArgs, toolArgsSnake);
  if (path && !command.includes(path)) command += " " + path;
  return command.replace(/^ /u, "");
}

/**
 * Fold ASCII letters only, preserving the policy's C-locale matching contract.
 *
 * @param text - input whose non-ASCII code points are left intact
 * @returns the text folded to lowercase only in the ASCII range
 */
export function asciiLowerCase(text: string): string {
  return text.replace(/[A-Z]/gu, (letter) =>
    String.fromCharCode(letter.charCodeAt(0) + 32),
  );
}

/**
 * Identify provider tools that use the existing POSIX command-inspection path.
 *
 * @param tool - provider tool name before ASCII case folding
 * @returns true if its command text uses the POSIX inspection path
 */
export function isPolicyShellTool(tool: string): boolean {
  return ["bash", "shell", "sh", "run_command", "monitor"].includes(
    asciiLowerCase(tool),
  );
}

/**
 * Claude's Monitor can watch a WebSocket instead of running a command; that request starts no shell for either policy to inspect.
 * Command text in any field the policies read still gets inspected, so a watch carrying one is not exempt.
 *
 * @param payload - Claude Monitor request that may specify both a watch and command fields
 * @returns true only for a WebSocket watch that carries no inspectable command
 */
export function isPolicyWebSocketMonitor(payload: PolicyObject): boolean {
  const toolInput = objectRecord(payload.tool_input);
  return (
    asciiLowerCase(extractPolicyToolName(payload)) === "monitor" &&
    toolInput !== null &&
    toolInput.command === undefined &&
    objectRecord(toolInput.ws) !== null &&
    extractPolicyCommandText(payload) === ""
  );
}

/**
 * Identify native PowerShell requests so ownership and grammar selection agree.
 *
 * @param tool - provider tool name before ASCII case folding
 * @returns true when command text needs native PowerShell inspection
 */
export function isPolicyPowerShellTool(tool: string): boolean {
  return asciiLowerCase(tool) === "powershell";
}

/**
 * Route supported provider content tools through the selected secret-path policy.
 *
 * @param tool - provider tool name before ASCII case folding
 * @returns true when the request must receive secret-path inspection
 */
export function isPolicySecretFileTool(tool: string): boolean {
  return [
    "read",
    "view",
    "view_file",
    "read_file",
    "write_file",
    "edit_file",
    "write",
    "edit",
    "multiedit",
    "write_to_file",
    "replace_file_content",
    "multi_replace_file_content",
    "create",
    "grep",
    "rg",
    "str_replace_editor",
    "grep_search",
  ].includes(asciiLowerCase(tool));
}

/**
 * Enforce UTF-8 byte ceilings after the caller has confirmed and masked quoted heredoc data.
 *
 * @param command - original request text subject to the hard byte ceiling
 * @param maskedCommand - request with previously verified data sections masked
 * @param boundedQuotedData - whether a confirmed quoted heredoc body may use the masked size
 * @returns the applicable refusal text, or null when the command fits its inspection budget
 */
export function policyCommandSizeRefusal(
  command: string,
  maskedCommand: string,
  boundedQuotedData = false,
): string | null {
  const commandBytes = Buffer.byteLength(command, "utf8");
  if (commandBytes > 262144)
    return "Command exceeds the 262144-byte policy inspection limit. Split executable commands into smaller independent calls or use a supported script route; send report data through the approved stdin/file transport.";
  if (commandBytes <= 16384) return null;
  if (boundedQuotedData && Buffer.byteLength(maskedCommand, "utf8") <= 16384)
    return null;
  return "Command exceeds the 16384-byte policy inspection limit. Split executable commands into smaller independent calls or use a supported script route; send report data through the approved stdin/file transport.";
}

/**
 * Limit executable segments at every inspection depth; callers count their actual split result.
 *
 * @param segmentCount - count of executable segments at the current nesting level
 * @returns the refusal when the count exceeds the cap, or null when the scope fits
 */
export function policySegmentCountRefusal(segmentCount: number): string | null {
  return segmentCount > 50
    ? `Command exceeds the 50-segment policy inspection limit (${segmentCount} segments). Split it into smaller independent calls. Use a file tool for long text.`
    : null;
}

const leadingRequestSpace = /^[ \t\n\v\f\r]+/u;

/** Command-line selections shared by request intake and the policy launcher. */
export interface PolicyArguments {
  selfTestModes: string[];
  check: string;
  source: "" | "check-flag" | "positional";
  roots: string[];
}

/** Store a `--check` or `--root` value; the launcher's `--root` selects the project, never check text. */
function storePolicyValue(
  parsed: PolicyArguments,
  option: string,
  optionOperand: string,
): void {
  if (option === "root") parsed.roots.push(optionOperand);
  else {
    parsed.check = optionOperand;
    parsed.source = "check-flag";
  }
}

const selfTestOption = /^--self-test(?:=|$)/u;

/** Read one known option at `index`; returns how many argv entries it used, or 0 for an operand. */
function readPolicyOption(
  parsed: PolicyArguments,
  argv: readonly string[],
  index: number,
): number {
  const argument = argv[index] ?? "";
  if (selfTestOption.test(argument)) {
    parsed.selfTestModes.push(
      argument === "--self-test"
        ? "full"
        : argument.slice("--self-test=".length),
    );
    return 1;
  }
  const option = /^--(check|root)(?:=([^]*))?$/u.exec(argument);
  if (option === null) return 0;
  const [, name = "", attached] = option;
  if (attached !== undefined) {
    storePolicyValue(parsed, name, attached);
    return 1;
  }
  // A missing value must leave the self-test visible so preflight can reject the combination.
  const operand = argv[index + 1] ?? "";
  const followedBySelfTest = selfTestOption.test(operand);
  storePolicyValue(parsed, name, followedBySelfTest ? "" : operand);
  return followedBySelfTest ? 1 : 2;
}

/**
 * Read check, root and self-test options; only the first operand supplies check text.
 *
 * @param argv - hook arguments after the script name
 * @returns the check source and every root and mode, including duplicates and empty values
 */
export function readPolicyArguments(argv: readonly string[]): PolicyArguments {
  const parsed: PolicyArguments = {
    selfTestModes: [],
    check: "",
    source: "",
    roots: [],
  };
  for (let index = 0; index < argv.length;) {
    const used = readPolicyOption(parsed, argv, index);
    if (used === 0 && parsed.check === "") {
      parsed.check = argv[index] ?? "";
      parsed.source = "positional";
    }
    index += Math.max(used, 1);
  }
  return parsed;
}

/** What the entrypoint supplies: argv after the script name, stdin bytes on demand, and whether stdin is a terminal. */
export interface PolicyHookInput {
  argv: readonly string[];
  readStdin: () => Uint8Array;
  stdinIsTerminal: boolean;
}

/** Provider request fields retained after rejecting ambiguous or unreadable input. */
export interface RequestState {
  mode: PolicyOutputMode;
  tool: string;
  /** Shell requests carry command text. File requests join paths and filters here for the byte limit and use `files` to inspect each operand. */
  command: string;
  files?: PolicyFileOperands;
  structured: boolean;
  /** A Monitor WebSocket watch carries no command, so neither policy owns it. */
  webSocketOnly: boolean;
}

/**
 * Refuse oversized raw stdin before decoding or parsing its provider envelope.
 *
 * @param args - parsed command line used to decide whether stdin is relevant
 * @param input - request source and terminal state
 * @returns the provider channel and reason for an oversized payload, or null when decoding may proceed
 */
export function rawPolicyInputRefusal(
  args: PolicyArguments,
  input: PolicyHookInput,
): { mode: PolicyOutputMode; reason: string } | null {
  if (
    args.check !== "" &&
    (args.source !== "positional" || input.stdinIsTerminal)
  )
    return null;
  const raw = input.readStdin();
  if (raw.byteLength <= RAW_POLICY_PAYLOAD_LIMIT_BYTES) return null;
  return {
    mode: guessPolicyOutputMode(Buffer.from(raw).toString("latin1")),
    reason: `Hook payload exceeds the ${RAW_POLICY_PAYLOAD_LIMIT_BYTES}-byte policy input limit. Submit a smaller provider request.`,
  };
}

/** Only the size check uses the joined text. The file policy receives each path separately. */
function providerRequest(parsed: PolicyObject): RequestState {
  const tool = extractPolicyToolName(parsed);
  const files = isPolicySecretFileTool(tool)
    ? policyFilePaths(parsed, tool)
    : undefined;
  return {
    mode: detectPolicyOutputMode(parsed),
    tool,
    ...(files && { files }),
    command: files
      ? files.paths.concat(files.globs ?? []).join(" ")
      : extractPolicyCommandText(parsed),
    structured: true,
    webSocketOnly: isPolicyWebSocketMonitor(parsed),
  };
}

/**
 * Decode the request; a refusal names the guard because no segment has been inspected yet.
 *
 * @param args - parsed check options including whether text was positional
 * @param input - source of provider bytes and terminal status
 * @returns normalized request fields or an intake refusal on the inferred provider channel
 */
export function readPolicyRequest(
  args: PolicyArguments,
  input: PolicyHookInput,
): { request: RequestState } | { mode: PolicyOutputMode; reason: string } {
  let stdin: Uint8Array | null = null;
  /**
   * Reuse the same provider bytes across the source check and parse within this request.
   *
   * @returns the first bytes obtained from the input stream
   */
  const readStdin = (): Uint8Array => (stdin ??= input.readStdin());
  if (args.source === "positional" && !input.stdinIsTerminal) {
    const competing = Buffer.from(readStdin()).toString("latin1");
    if (competing.replace(leadingRequestSpace, "") !== "")
      return {
        mode: detectPolicyOutputMode(competing),
        reason:
          "Hook received both positional command and stdin payload. Submit exactly one command source.",
      };
  }
  let payload: string;
  try {
    payload = readPolicyPayload(
      args.check,
      args.check ? new Uint8Array() : readStdin(),
    );
  } catch {
    // Undecodable bytes expose no command the policy could trust.
    const raw = Buffer.from(readStdin()).toString("latin1");
    return {
      mode: guessPolicyOutputMode(raw),
      reason: MISSING_POLICY_INPUT_REASON,
    };
  }
  const structured =
    args.check === "" &&
    payload.replace(leadingRequestSpace, "").startsWith("{");
  if (!structured)
    return {
      request: {
        mode: "stderr-exit",
        tool: "",
        command: payload,
        structured,
        webSocketOnly: false,
      },
    };
  try {
    return { request: providerRequest(parsePolicyPayload(payload)) };
  } catch {
    return {
      mode: guessPolicyOutputMode(payload),
      reason: MISSING_POLICY_INPUT_REASON,
    };
  }
}
