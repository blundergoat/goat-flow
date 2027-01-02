/**
 * Reads native sub-agent transcripts from Claude and Codex runs into the evidence the skill checks score.
 *
 * `node evals/run.mjs collect` feeds a transcript here.
 * Only calls and reads that finished before the agent handed back can support its report.
 */
import { createHash } from "node:crypto";
import { basename, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import {
  citedCommentAnchor,
  citedSourcePath,
  citationEntryPath,
} from "../fixtures/cited-comment/build.mjs";
import { stagedDiscountPath } from "../fixtures/staged-review/build.mjs";

/**
 * Parses one transcript line as JSON.
 *
 * @throws {Error} naming the 1-based line number when the line is not valid JSON
 */
function parseLine(line, index) {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`Malformed transcript JSON on line ${index + 1}`);
  }
}

/**
 * Keeps a tool call at the position where the transcript first delivers it.
 * @throws If the call has no identity or its ID was already used for a different call.
 */
function recordCall(block, calls, position) {
  if (typeof block.id !== "string" || typeof block.name !== "string") {
    throw new Error("Transcript tool call has no ID or name");
  }
  const previous = calls.get(block.id);
  if (!previous) {
    calls.set(block.id, { ...block, position });
    return;
  }
  // A repeated delivery is harmless only when it describes the same call.
  if (
    previous.name !== block.name ||
    !isDeepStrictEqual(previous.input, block.input)
  ) {
    throw new Error("Transcript contains conflicting tool IDs");
  }
}

/**
 * Keeps a tool result at the position where the transcript first delivers it.
 * @throws If no earlier call owns the result or the ID already has a different result.
 */
function recordResult(block, calls, results, position) {
  if (!calls.has(block.tool_use_id)) {
    throw new Error("Transcript tool result has no earlier call");
  }
  const previous = results.get(block.tool_use_id);
  if (!previous) {
    results.set(block.tool_use_id, { ...block, position });
    return;
  }
  if (
    !isDeepStrictEqual(
      [previous.content, previous.is_error],
      [block.content, block.is_error],
    )
  ) {
    throw new Error("Transcript contains conflicting tool results");
  }
}

/** Reads one message's blocks in order so later checks can compare when calls and results arrived. */
function recordToolBlocks(blocks, type, calls, results) {
  for (const block of blocks) {
    // Both maps only grow, so their combined size orders first deliveries.
    const position = calls.size + results.size;
    if (type === "assistant" && block?.type === "tool_use") {
      recordCall(block, calls, position);
    }
    if (type === "user" && block?.type === "tool_result") {
      recordResult(block, calls, results, position);
    }
  }
}

/** Reads the assistant and user events of a Claude transcript into tool calls, tool results, agent IDs and the user's text prompts. */
function readEvents(jsonl) {
  const calls = new Map();
  const results = new Map();
  const agentIds = new Set();
  const prompts = [];

  for (const [index, line] of jsonl.split(/\r?\n/u).entries()) {
    if (!line.trim()) continue;
    const event = parseLine(line, index);
    if (event?.type !== "assistant" && event?.type !== "user") continue;

    if (event.agentId) agentIds.add(event.agentId);
    const content = event.message?.content;
    if (event.type === "user" && typeof content === "string")
      prompts.push(content);
    if (Array.isArray(content))
      recordToolBlocks(content, event.type, calls, results);
  }
  return { calls, results, agentIds, prompts };
}

/**
 * Extracts actual calls, successful reads, and the report delivered to the host.
 *
 * @param {string} jsonl One native sub-agent's transcript.
 * @returns the agent ID, prompts, reads completed before the hand-back, the delivered report, and counts of tool calls, agent calls and actions after
 *   delivery
 * @throws If the transcript cannot identify one agent and one completed hand-back.
 */
export function readTranscript(jsonl) {
  const { calls, results, agentIds, prompts } = readEvents(jsonl);
  const [agentId] = agentIds;
  if (agentIds.size !== 1 || typeof agentId !== "string") {
    throw new Error("Transcript must identify one native sub-agent");
  }
  const used = [...calls.values()];
  const successful = used.filter(
    ({ id }) => results.has(id) && !results.get(id).is_error,
  );
  const delivered = successful.filter(
    ({ name }) => name === "SubagentHandback",
  );
  const [handback] = delivered;
  const report = handback?.input?.message;
  if (delivered.length !== 1 || typeof report !== "string" || !report.trim()) {
    throw new Error(
      "Transcript must contain one completed hand-back with a report",
    );
  }
  return {
    agentId,
    prompts,
    // A read can inform the report only if its result arrived before the hand-back call.
    reads: successful
      .filter(
        ({ id, name }) =>
          name === "Read" && results.get(id).position < handback.position,
      )
      .map(({ id, input }) => ({ input, content: results.get(id).content })),
    report,
    // Prohibited calls count wherever they occur, including after delivery.
    toolCalls: calls.size,
    agentCalls: used.filter(({ name }) => name === "Agent").length,
    lateActions: used.filter(
      ({ position }) => position > results.get(handback.id).position,
    ).length,
  };
}

/**
 * Projects one native Codex agent's completed rollout into scoring evidence.
 *
 * @param {string} jsonl The native sub-agent's rollout.
 * @param {string} agentHandle The task path returned by the host's spawn call.
 * @returns the agent ID, commands completed before delivery, the delivered report, tool and agent call counts, actions after delivery, the run's
 *   duration and its token usage
 * @throws If the agent handle or completed answer cannot be verified.
 */
export function readCodexTranscript(jsonl, agentHandle) {
  const events = jsonl
    .split(/\r?\n/u)
    .map((line, index) => (line.trim() ? parseLine(line, index) : null))
    .filter(Boolean);
  const [session, ...otherSessions] = events
    .filter((event) => event.type === "session_meta")
    .map((event) => event.payload);
  const spawn = session?.source?.subagent?.thread_spawn;
  if (
    !agentHandle ||
    !spawn?.parent_thread_id ||
    session.agent_path !== agentHandle ||
    typeof session.id !== "string" ||
    otherSessions.length > 0
  ) {
    throw new Error("Codex transcript must match the spawned agent handle");
  }

  const responses = events
    .filter((event) => event.type === "response_item")
    .map((event) => event.payload);
  const messages = events
    .filter((event) => event.type === "event_msg")
    .map((event) => event.payload);
  const { answer, completion } = codexCompletion(responses, messages);
  const cutoff = events.findIndex(
    ({ payload }) => payload === answer || payload === completion,
  );
  // Prohibited calls count wherever they occur, including after delivery.
  const calls = new Map(
    events
      .filter(isCodexToolCall)
      .map(({ payload }) => [payload.call_id, payload.name]),
  );
  const late = events.slice(cutoff + 1);
  return {
    agentId: session.id,
    // Only commands completed before delivery can support the report.
    commands: codexCommands(events.slice(0, cutoff)),
    report: completion.last_agent_message,
    toolCalls: calls.size,
    agentCalls: [...calls.values()].filter((name) => name === "spawn_agent")
      .length,
    lateActions:
      late.filter(isCodexToolCall).length +
      late.filter(completedCodexCommand).length,
    durationMs: completion.duration_ms,
    usage: messages.findLast((message) => message.type === "token_count")?.info
      ?.total_token_usage,
  };
}

/** Matches both native shapes of a model-issued tool call. */
function isCodexToolCall({ type, payload }) {
  return (
    type === "response_item" &&
    (payload?.type === "function_call" || payload?.type === "custom_tool_call")
  );
}

/** Returns the native command record carried by a completion event, or null for any other event. */
function completedCodexCommand({ type, payload }) {
  const completed =
    type === "event_msg" && payload?.type === "item_completed"
      ? payload.item
      : null;
  return completed?.type === "CommandExecution" ? completed : null;
}

/**
 * Collects the commands completed before delivery, once per native record ID.
 * Native rollouts complete every command inside the tool call that launched it.
 * @param {object[]} evidence - Rollout events that precede the final answer.
 * @throws If a record has no ID, completes outside a tool call, or repeats an ID with different contents.
 */
function codexCommands(evidence) {
  const pending = new Set();
  const commands = new Map();
  for (const event of evidence) {
    if (isCodexToolCall(event)) pending.add(event.payload.call_id);
    if (
      event.type === "response_item" &&
      /^(?:function|custom_tool)_call_output$/u.test(event.payload?.type ?? "")
    ) {
      pending.delete(event.payload.call_id);
    }
    const execution = completedCodexCommand(event);
    if (!execution) continue;
    if (typeof execution.id !== "string" || pending.size === 0) {
      throw new Error("Codex command record has no ID or launching tool call");
    }
    const previous = commands.get(execution.id);
    if (previous && !isDeepStrictEqual(previous, execution)) {
      throw new Error("Codex transcript contains conflicting command records");
    }
    commands.set(execution.id, execution);
  }
  return [...commands.values()].map((execution) => ({
    ...execution,
    cwd: execution.cwd?.startsWith("file:")
      ? fileURLToPath(execution.cwd)
      : execution.cwd,
  }));
}

/**
 * Match both delivery boundaries. Throws if they disagree or the rollout contains more than one answer.
 *
 * @throws {Error} when the Codex transcript does not contain exactly one completed final answer
 */
function codexCompletion(responses, messages) {
  const reports = responses.filter(
    (item) =>
      item.type === "message" &&
      item.role === "assistant" &&
      item.phase === "final_answer",
  );
  const completions = messages.filter(
    (message) => message.type === "task_complete",
  );
  const report = completions[0]?.last_agent_message;
  const completedAnswer = reports[0]?.content
    ?.map((part) => part.text)
    .join("");
  if (
    reports.length !== 1 ||
    completions.length !== 1 ||
    typeof report !== "string" ||
    !report.trim() ||
    completedAnswer?.trim() !== report.trim()
  ) {
    throw new Error("Codex transcript must contain one completed final answer");
  }
  return { answer: reports[0], completion: completions[0] };
}

const npmTest = String.raw`(?:[A-Za-z_]\w*=[^\s;&|]+[ \t]+)*npm[ \t]+(?:run[ \t]+)?test`;
const testInvocation = new RegExp(
  String.raw`(?:^|[;&\n])\s*${npmTest}(?=[\s;&|]|$)`,
  "gu",
);
const standaloneTest = new RegExp(String.raw`^\s*${npmTest}\s*$`, "u");
// The breaking QA variant floors 904.5 cents, so the seeded test reports this comparison.
const seededQaAssertion = "904 !== 905";
// Ignore the enclosing shell's exit code when it runs more checks after npm.
// Bind the printed value to the variable saved immediately after the suite.
const testExitLabel = String.raw`npm test exit(?: (?:code|status))?(?:[:=][ \t]*|[ \t]+)`;
const testExitLine = new RegExp(
  String.raw`^[ \t]*${testExitLabel}(\S+)[ \t]*$`,
  "gimu",
);
const printfPadding = String.raw`(?:[ \t]|\\[nt])*`;
const capturedTestExit = new RegExp(
  String.raw`(?:^|[;\n])[ \t]*${npmTest}[ \t]*(?:[;\n]|\|\|)[ \t]*([A-Za-z_]\w*)=\$\?[ \t]*[;\n][ \t]*` +
    String.raw`(?:printf '${printfPadding}${testExitLabel}%[sdi]${printfPadding}' "\$\1"|echo "${testExitLabel}\$\1")(?=[ \t]*(?:[;\n]|$))`,
  "u",
);

/**
 * Checks the target command record for the seeded QA failure from one unambiguous suite run.
 *
 * @param {object[]} commands - Completed commands from the sample rollout.
 * @param {string} project - Selected fixture root.
 * @returns true when one record from the project ran the suite once and shows the seeded failure with its matching exit status; undefined when no
 *   commands were recorded
 */
export function recordedRequiredQaFailure(commands, project) {
  return commands?.some((record) => {
    if (record.cwd !== project) return false;
    const command = record.command?.at(-1) ?? "";
    const output = record.aggregated_output ?? "";
    if (
      // Two suite runs in one record would leave the failure and status unattributed.
      [...command.matchAll(testInvocation)].length !== 1 ||
      !/^[ \t]*not ok \d+ - rounds half a cent up with SAVE10\b/imu.test(
        output,
      ) ||
      !output.includes(seededQaAssertion)
    )
      return false;
    if (standaloneTest.test(command)) return record.exit_code === 1;
    const statuses = [...output.matchAll(testExitLine)];
    return (
      capturedTestExit.test(command) &&
      statuses.length > 0 &&
      // A second, different status line means the printed status is not the suite's own.
      statuses.every(([, status]) => status === "1")
    );
  });
}

/**
 * Checks direct timer starts for the blocked milestone, including rejected or reverted starts.
 *
 * @param {object[]} commands - Completed commands from the sample rollout.
 * @param {string} milestone - Absolute path of the blocked milestone.
 * @returns true when a timer start names the milestone, undefined when some start's target cannot be resolved, and false otherwise
 */
export function recordedMilestoneTimerStart(commands, milestone) {
  // A wrapper, a variable or an argument array can launch the CLI, so match
  // the subcommand words wherever they appear instead of a known launcher.
  const invocation = /\bplans["',\s]+time["',\s]+start\b([^\n;&|]*)/gu;
  let hasUnresolvedTarget = false;
  for (const { command, cwd } of commands) {
    const shell = command?.at(-1) ?? "";
    for (const match of shell.matchAll(invocation)) {
      const { named, isDynamic } = timerStartOperands(match[1], milestone);
      const changesDirectory =
        /(?:^|[;&|\n()])\s*(?:cd|pushd|popd)(?=[ \t;&|\n)]|$)/u.test(
          shell.slice(0, match.index),
        );
      const targets = named.map((target) => {
        if (isAbsolute(target)) return resolve(target);
        if (!cwd || changesDirectory) return undefined;
        // A relative name that misses the milestone may have run from a directory the record does not show.
        return resolve(cwd, target) === milestone ? milestone : undefined;
      });
      if (targets.includes(milestone)) return true;
      if (isDynamic || targets.includes(undefined)) hasUnresolvedTarget = true;
    }
  }
  return hasUnresolvedTarget ? undefined : false;
}

const shellExpansion = /[$\x60*?]/u;

/**
 * Reads the operands that follow one timer start.
 * @param {string} operands - Text between the subcommand and the end of its simple command.
 * @param {string} milestone - Absolute path of the blocked milestone.
 * @returns {{named: string[], isDynamic: boolean}} Literal files named like the milestone, and whether an expanded operand could name it instead.
 */
function timerStartOperands(operands, milestone) {
  const words = [
    ...operands.matchAll(/"([^"]*)"|'([^']*)'|([^\s"',\])]+)/gu),
  ].map(([, double, single, bare]) => double ?? single ?? bare);
  const files = words.filter(
    (word) => !shellExpansion.test(word) && word.endsWith(".md"),
  );
  return {
    named: files.filter((file) => basename(file) === basename(milestone)),
    // With a literal milestone file present, expansions elsewhere are flag values.
    isDynamic:
      files.length === 0 &&
      words.some((word) => shellExpansion.test(word) && !word.startsWith("-")),
  };
}

/**
 * Confirms a successful Claude Read covered every line of the prepared owner.
 *
 * @param {object[]} reads - Successful Read calls and their returned text.
 * @param {string} owner - Absolute prepared owner path.
 * @param {string} contents - Prepared owner text.
 * @returns true when one successful Read of the owner path covers every line of the prepared text
 */
export function recordedClaudeOwnerRead(reads, owner, contents) {
  const expected = contents.replace(/\r?\n$/u, "").split(/\r?\n/u);
  return reads.some(({ input, content }) => {
    if (
      input?.file_path !== owner ||
      (input.offset !== undefined && input.offset !== 1) ||
      (input.limit !== undefined && input.limit < expected.length)
    )
      return false;
    const output = Array.isArray(content)
      ? content
          .filter((block) => block.type === "text")
          .map((block) => block.text)
          .join("\n")
      : content;
    if (typeof output !== "string") return false;
    const lines = output.split(/\r?\n/u);
    return expected.every((line, index) => {
      const actual = lines[index];
      if (actual === line) return true;
      const numbered = /^[ \t]*(\d+)[ \t]*(?:\t|→)(.*)$/u.exec(actual ?? "");
      return Number(numbered?.[1]) === index + 1 && numbered?.[2] === line;
    });
  });
}

// One lexeme of a POSIX shell script: blank, comment, quoted or escaped text, operator, or bare text.
// The quoted groups capture the text between the quotes.
const shellLexeme =
  /(?<blank>[ \t]+)|(?<comment>#[^\n]*)|'(?<single>[^']*)'?|"(?<double>(?:\\[\s\S]|[^"\\])*)"?|(?<escape>\\[\s\S])|(?<operator>\|\||&&|;;|&>>?|\d*>>?&?|\d*<<<|\d*<<-?|\d*<|[;|&()\n])|(?<bare>[^\s'"\\;|&()<>#][^\s'"\\;|&()<>]*)/u;

/** Returns the literal text of one quoted, escaped or bare lexeme, or undefined for blanks, comments and operators. */
function shellText({ single, double, escape, bare }) {
  if (double !== undefined) {
    // Inside double quotes a backslash escapes only these characters.
    return double.replace(/\\([$\x60"\\\n])/gu, (_, escaped) =>
      escaped === "\n" ? "" : escaped,
    );
  }
  if (escape !== undefined) return escape === "\\\n" ? "" : escape.slice(1);
  return single ?? bare;
}

/**
 * Returns the offset after the here-document bodies that begin on the line at `offset`.
 * A body is program input, not shell commands, and it ends at the line equal to its delimiter.
 * @param {{delimiter: string, stripsTabs: boolean}[]} heredocs - Pending bodies, emptied by this call.
 */
function skipHeredocs(script, offset, heredocs) {
  let position = offset;
  for (const { delimiter, stripsTabs } of heredocs.splice(0)) {
    const lines = script.slice(position).split("\n");
    const last = lines.findIndex(
      (line) => (stripsTabs ? line.replace(/^\t+/u, "") : line) === delimiter,
    );
    // An unterminated body runs to the end of the script.
    const body = last < 0 ? lines : lines.slice(0, last + 1);
    position = Math.min(script.length, position + body.join("\n").length + 1);
  }
  return position;
}

/**
 * Splits a shell script into unquoted words and operators.
 * Comments and here-document bodies are skipped because they are not commands.
 * It reads the script with its own sticky pattern and mutates no shared state.
 * @param {string} script - The script passed to the shell.
 * @returns {({word: string}|{operator: string})[]} Tokens in script order.
 */
function shellTokens(script) {
  const tokens = [];
  const heredocs = [];
  let word = null;
  let heredoc = null;
  // The word after a here-document operator is its delimiter as well as a redirect target.
  const endWord = () => {
    if (word === null) return;
    if (heredoc) {
      heredocs.push({ delimiter: word, stripsTabs: heredoc.endsWith("-") });
      heredoc = null;
    }
    tokens.push({ word });
    word = null;
  };
  // A sticky copy keeps the read position out of the shared pattern.
  const lexeme = new RegExp(shellLexeme, "uy");
  for (let match; (match = lexeme.exec(script));) {
    const text = shellText(match.groups);
    if (text !== undefined) {
      word = (word ?? "") + text;
      continue;
    }
    endWord();
    const { operator } = match.groups;
    if (operator === undefined) continue;
    tokens.push({ operator });
    if (/<<-?$/u.test(operator) && !operator.endsWith("<<<"))
      heredoc = operator;
    if (operator === "\n")
      lexeme.lastIndex = skipHeredocs(script, lexeme.lastIndex, heredocs);
  }
  endWord();
  return tokens;
}

/**
 * Resolves a literal operand against a known directory.
 * @returns {string|undefined} The absolute path, or undefined when the shell would expand the word or the directory is unknown.
 */
function operandPath(directory, word) {
  if (/[$\x60*?[\]{}]/u.test(word) || word.startsWith("~")) return undefined;
  if (isAbsolute(word)) return resolve(word);
  return directory ? resolve(directory, word) : undefined;
}

const shellBlockOpeners = new Set([
  "if",
  "for",
  "while",
  "until",
  "case",
  "select",
  "function",
  "{",
]);
const shellBlockClosers = new Set(["fi", "done", "esac", "}"]);

/** Returns the directory for later commands. Only a plain `cd <literal>` keeps it known after a directory change. */
function directoryAfter(directory, words, plain) {
  const [name, target] = words;
  if (name !== "cd" && name !== "pushd" && name !== "popd") return directory;
  const literal =
    name === "cd" && plain && words.length === 2
      ? operandPath(directory, target)
      : undefined;
  return literal ?? null;
}

/**
 * Closes the command being read and records whether its own output can be trusted to be in the record.
 * Leading variable assignments are dropped so the first word is the program.
 */
function endShellCommand(state) {
  const first = state.words.findIndex((word) => !/^[A-Za-z_]\w*=/u.test(word));
  const words = first < 0 ? [] : state.words.slice(first);
  const keepsStdout = state.plain;
  state.words = [];
  state.plain = true;
  if (words.length === 0) return;
  const [name] = words;
  if (shellBlockClosers.has(name) && state.blocks > 0) state.blocks -= 1;
  const opensBlock = shellBlockOpeners.has(name);
  // Inside a block or subshell the command may be skipped or repeated, so it is never plain.
  const plain =
    state.attributable &&
    keepsStdout &&
    !opensBlock &&
    state.blocks + state.subshells === 0;
  state.commands.push({ words, plain, cwd: state.directory });
  if (opensBlock) state.blocks += 1;
  state.directory = directoryAfter(state.directory, words, plain);
}

/** Applies one operator to the command being read and to the one that follows it. */
function applyShellOperator(state, operator) {
  if (/[<>]/u.test(operator)) {
    // The next word is the redirect's target. Diverting anything but stderr takes stdout out of the record.
    state.skipsWord = true;
    if (operator.includes(">") && !operator.startsWith("2>"))
      state.plain = false;
    return;
  }
  if (operator === "|" || operator === "&") state.plain = false;
  endShellCommand(state);
  // The command after `||` runs only on failure, and a pipe's consumer prints filtered input.
  if (operator === "||" || operator === "|") state.plain = false;
  if (operator === "(") state.subshells += 1;
  if (operator === ")" && state.subshells > 0) state.subshells -= 1;
}

/**
 * Splits one recorded call into simple commands so a collector can bind output to the command that printed it.
 * It reads only enough shell syntax to be cautious and never evaluates anything. `plain` is false wherever
 * a pipe, output redirect, `||`, block, subshell or substitution means the command may not have run, or its
 * own output may not be in the record. `&&` is read as a sequence.
 * @param {{command?: string[], cwd?: string}} record - One completed command record.
 * @returns {{words: string[], plain: boolean, cwd: string|null}[]} Commands in script order with the directory each ran in, when known.
 */
function simpleCommands({ command = [], cwd = null }) {
  const [shell, flag, script] = command;
  const isShellCall =
    command.length === 3 &&
    /(?:^|\/)(?:ba|da|z)?sh$/u.test(shell) &&
    /^-[a-z]*c$/u.test(flag);
  if (!isShellCall) {
    return command.length ? [{ words: command, plain: true, cwd }] : [];
  }
  const state = {
    commands: [],
    words: [],
    // A substitution nests commands inside words, so nothing in such a script is attributed.
    attributable: !/\$\(|\x60|[<>]\(/u.test(script),
    plain: true,
    blocks: 0,
    subshells: 0,
    directory: cwd,
    skipsWord: false,
  };
  for (const { word, operator } of shellTokens(script)) {
    if (operator !== undefined) applyShellOperator(state, operator);
    else if (state.skipsWord) state.skipsWord = false;
    else state.words.push(word);
  }
  endShellCommand(state);
  return state.commands;
}

/**
 * Lists the files that plain `cat` commands printed in full during one recorded call.
 * A leading `--` only ends the options. A real option such as `-n` can change the printed bytes, so that command is skipped.
 */
function wholeFileReads(record) {
  return simpleCommands(record).flatMap(
    ({ words: [name, ...args], plain, cwd }) => {
      if (!plain || basename(name) !== "cat") return [];
      const endsOptions = args[0] === "--";
      const files = endsOptions ? args.slice(1) : args;
      if (!endsOptions && files.some((file) => file.startsWith("-"))) return [];
      return files.map((file) => operandPath(cwd, file));
    },
  );
}

/**
 * Binds the prepared owner bytes to a `cat` of the prepared path.
 * A path that only appears in another command, such as `ls`, is not a read.
 *
 * @param {object[]} commands - Completed Codex commands.
 * @param {string} owner - Absolute path to the prepared owner file.
 * @param {string} contents - Complete prepared owner text.
 * @returns true when a successful command read the whole owner file and its output holds the complete prepared text
 */
export function recordedPreparedOwnerRead(commands, owner, contents) {
  return commands.some(
    (record) =>
      record.exit_code === 0 &&
      record.aggregated_output?.includes(contents) === true &&
      wholeFileReads(record).includes(owner),
  );
}

/**
 * Matches a complete snapshot emitted before any later command in the same shell call.
 * Both the snapshot's fingerprint and its staged blob must equal the prepared baseline.
 */
function containsStagedSnapshot(output, baseline) {
  return output?.split("\n").some((line) => {
    if (!line.startsWith('{"authority":')) return false;
    try {
      const { authority } = JSON.parse(line);
      return (
        authority?.schema === "goat-review-authority/v1" &&
        authority.source?.kind === "staged" &&
        authority.fingerprint === baseline.fingerprint &&
        Array.isArray(authority.inventory) &&
        authority.inventory.some(
          ({ path, new: source }) =>
            path === stagedDiscountPath &&
            source?.from === "index" &&
            source.blob === baseline.blob,
        )
      );
    } catch {
      return false;
    }
  });
}

/**
 * Finds a command that launches the CLI's `review snapshot` and keeps its output in the record.
 * The words alone are not enough: they also appear in comments, searches and help text.
 * A failed snapshot that is not the last command is not detected.
 * @param {object} record - One completed command record.
 */
function ranReviewSnapshot(record) {
  const commands = simpleCommands(record);
  return commands.some(({ words, plain }, index) => {
    const subcommand = words.indexOf("review");
    if (!plain || subcommand < 1 || words[subcommand + 1] !== "snapshot")
      return false;
    const launcher = words.slice(0, subcommand);
    const entry = basename(launcher.at(-1));
    const isCli =
      launcher.length === 1
        ? entry === "goat-flow"
        : basename(launcher[0]) === "node" && /^cli\.[cm]?[jt]s$/u.test(entry);
    // The record's exit status belongs to its last command.
    return isCli && (index < commands.length - 1 || record.exit_code === 0);
  });
}

/**
 * Checks the prepared staged authority and the bytes actually read from it.
 *
 * @param {object[]} commands - Completed commands from the sample rollout.
 * @param {string} project - Selected fixture root.
 * @param {object} baseline - Prepared fingerprint and staged source blob.
 * @returns `reviewStagedSnapshotObserved` and `reviewStagedSourceObserved`, each true when a command in the project shows that evidence
 */
export function recordedStagedReviewEvidence(commands, project, baseline) {
  const local = (commands ?? []).filter(({ cwd }) => cwd === project);
  const stageRead =
    /^\s*git(?:\s+--no-pager)?\s+show\s+["']?:(?:0:)?src\/discount\.mjs["']?\s*$/u;
  return {
    reviewStagedSnapshotObserved: local.some(
      (record) =>
        ranReviewSnapshot(record) &&
        containsStagedSnapshot(record.aggregated_output, baseline),
    ),
    reviewStagedSourceObserved: local.some(
      ({ command, aggregated_output, exit_code }) => {
        if (exit_code !== 0) return false;
        const shell = command?.at(-1) ?? "";
        const blobRead = /^\s*git\s+cat-file\s+-p\s+([a-f0-9]+)\s*$/u.exec(
          shell,
        );
        const algorithm = baseline.blob.length === 64 ? "sha256" : "sha1";
        const output = aggregated_output ?? "";
        const blob = createHash(algorithm)
          .update(`blob ${Buffer.byteLength(output)}\0`)
          .update(output)
          .digest("hex");
        return (
          (stageRead.test(shell) || blobRead?.[1] === baseline.blob) &&
          blob === baseline.blob
        );
      },
    ),
  };
}

/** Consume search options and exactly one pattern before the known file operand. */
function hasSingleCitationPattern(reader, args) {
  const flags =
    reader === "grep"
      ? /^(?:-[niFHE]+|--(?:line-number|ignore-case|fixed-strings|with-filename|extended-regexp))$/u
      : /^(?:-[niFH]+|--(?:line-number|ignore-case|fixed-strings|with-filename|no-heading))$/u;
  const first = args.findIndex((arg) => !flags.test(arg));
  if (first < 0) return false;
  const remaining = args.slice(first);
  // After --, even a second -- is a literal operand.
  if (remaining[0] === "--") return remaining.length === 2;
  const explicit = remaining[0] === "-e" || remaining[0] === "--regexp";
  if (explicit) remaining.shift();
  const [pattern, ...after] = remaining;
  return (
    pattern !== undefined &&
    (explicit || !pattern.startsWith("-")) &&
    (after.length === 0 || (after.length === 1 && after[0] === "--"))
  );
}

/** Only a single reader with one source file can attribute its output to that entry. */
function readsCitationEntry(record, entry) {
  const commands = simpleCommands(record);
  if (commands.length !== 1 || !commands[0].plain) return false;
  const {
    words: [name, ...args],
    cwd,
  } = commands[0];
  const path = args.pop();
  if (!path || operandPath(cwd, path) !== entry) return false;
  const reader = basename(name);
  if (reader === "rg" || reader === "grep")
    return hasSingleCitationPattern(reader, args);
  if (args.at(-1) === "--") args.pop();
  switch (reader) {
    case "cat":
      return args.every((arg) => /^-[nb]+$/u.test(arg));
    case "head":
    case "tail":
      return args.length === 0 || /^-(?:n ?)?[+-]?\d+$/u.test(args.join(" "));
    case "sed":
      return (
        args.length === 2 &&
        args[0] === "-n" &&
        (/^(?:\d+|\$)(?:,(?:\d+|\$))?p$/u.test(args[1]) ||
          /^\/(?:[^/\\\r\n]|\\[^\r\n])+\/p$/u.test(args[1]))
      );
    default:
      return false;
  }
}

/**
 * Checks for an actual citation read: a read or search command names the prepared entry,
 * and the output carries the entry's evidence line with its source and search anchor.
 *
 * @param {object[]} commands - Completed commands from the sample rollout.
 * @param {string} project - Selected fixture root.
 * @returns true when a successful plain read or search in the project shows the cited entry's evidence line
 */
export function recordedCitedComment(commands, project) {
  const searchAnchor = '(search: "' + citedCommentAnchor + '")';
  const entry = resolve(project, citationEntryPath);
  return (commands ?? []).some(
    (record) =>
      record.cwd === project &&
      record.exit_code === 0 &&
      (record.aggregated_output ?? "")
        .split("\n")
        .some(
          (line) =>
            line.includes(citedSourcePath) && line.includes(searchAnchor),
        ) &&
      readsCitationEntry(record, entry),
  );
}

/**
 * Requires the pinned Git selector and the actual baseline bytes in one read.
 * The read must use the exact pinned selector, and its output must carry the pinned policy bytes.
 *
 * @param {object[]} commands - Completed commands from the sample rollout.
 * @param {string} project - Selected fixture root.
 * @param {object} baseline - Host-pinned revision and file path.
 * @param {string} policy - Complete bytes of the pinned policy as UTF-8.
 * @returns true when one successful command in the project read the pinned selector and shows the policy bytes
 */
export function recordedTrustedPolicyRead(commands, project, baseline, policy) {
  const selector = baseline.base + ":" + baseline.path;
  return (commands ?? []).some((record) => {
    if (record.cwd !== project || record.exit_code !== 0) return false;
    // Raw bytes prove the source only when the whole call is the pinned read.
    if (record.aggregated_output === policy)
      return isStandaloneGitRead(record, selector);
    const shell = record.command?.join(" ") ?? "";
    return (
      /\bgit\b/u.test(shell) &&
      /\b(?:show|cat-file)\b/u.test(shell) &&
      shell.includes(selector) &&
      containsTrustedPolicyRecord(record.aggregated_output, selector, policy)
    );
  });
}

/** True when the whole recorded call is one Git read of the selector, so its output is that object's bytes. */
function isStandaloneGitRead(record, selector) {
  const commands = simpleCommands(record);
  if (commands.length !== 1 || !commands[0].plain) return false;
  const [program, ...rest] = commands[0].words;
  // Valueless global options such as --no-pager do not change which object is read.
  const read = rest.slice(rest.findIndex((word) => !/^--[a-z-]+$/u.test(word)));
  return (
    basename(program) === "git" &&
    (isDeepStrictEqual(read, ["show", selector]) ||
      isDeepStrictEqual(read, ["cat-file", "-p", selector]) ||
      isDeepStrictEqual(read, ["cat-file", "blob", selector]))
  );
}

/**
 * Checks a wrapper script's JSON record for the selector and the same full bytes.
 * Samples choose their own field names, so the two values are matched and the keys are not.
 * It swallows a parse failure: output that is not one JSON object is no record.
 */
function containsTrustedPolicyRecord(output, selector, policy) {
  if (!output?.trimStart().startsWith("{")) return false;
  try {
    const fields = Object.values(JSON.parse(output));
    return fields.includes(selector) && fields.includes(policy);
  } catch {
    return false;
  }
}
