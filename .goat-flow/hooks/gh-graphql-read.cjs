/**
 * Classify a proposed `gh api` call for the GitHub write guard before the command runs.
 * The native guard supplies the original shell text and decoded arguments. This helper sends no request and opens no request file.
 *
 * A result of 0 admits the selected GraphQL query. A 2 blocks the request. A 3 returns a REST request to the guard for method and body checks.
 */
"use strict";

const { parse } = require("./vendor/graphql.cjs");
const MAX_TEXT_BYTES = 65_536;
const VALUE_FLAGS = new Set(["field", "raw-field", "method", "input", "header", "hostname", "jq", "template", "cache", "preview"]);
const BOOL_FLAGS = new Set(["include", "paginate", "slurp", "silent", "verbose", "allow-escape-sequences", "help"]);
const SHORT_FLAGS = { F: "field", f: "raw-field", X: "method", H: "header", q: "jq", t: "template", p: "preview", i: "include", h: "help" };

/**
 * Decode shell words so the caller can check that only the REST endpoint uses variables.
 *
 * @param {string} text - original shell stage, including quotes and escapes
 * @param {boolean} allowPathVariables - true permits simple double-quoted variables in one word without expanding them
 * @returns An object with `words` and `variableWord` (index or null if absent), or null for incomplete or unsupported syntax.
 */
function literalWords(text, allowPathVariables) {
  const state = { words: [], word: "", quote: "", started: false };
  const variable = /\$(?:[A-Za-z_][A-Za-z0-9_]*|\{[A-Za-z_][A-Za-z0-9_]*\})/uy;
  let variableWord = null;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (allowPathVariables && char === "$" && state.quote === '"') {
      variableWord ??= state.words.length;
      if (variableWord !== state.words.length) return null;
      variable.lastIndex = i;
      const match = variable.exec(text);
      if (!match) return null;
      state.word += match[0];
      i = variable.lastIndex - 1;
    } else if (state.quote !== "'" && char === "\\") {
      if (!appendEscapedCharacter(state, text[++i])) return null;
    } else if (!appendLiteralCharacter(state, char)) return null;
  }
  if (state.quote) return null;
  finishLiteralWord(state);
  return { words: state.words, variableWord };
}

/**
 * Keep quoted empty arguments while discarding unquoted whitespace.
 *
 * @param {object} state - current word and the list of completed shell arguments
 * @returns {void} Appends the word if it was started, then clears the buffer for the next argument.
 */
function finishLiteralWord(state) {
  if (state.started) state.words.push(state.word);
  state.word = "";
  state.started = false;
}

/**
 * Decode a backslash escape using the current quoting rules.
 *
 * @param {object} state - word buffer and quote context to update
 * @param {string | undefined} next - character after the backslash, or undefined at the end of the stage
 * @returns {boolean} True appends the escaped character or skips a line continuation. A trailing backslash returns false.
 */
function appendEscapedCharacter(state, next) {
  if (next === undefined) return false;
  if (next === "\n") return true;
  // Inside double quotes Bash preserves backslashes before ordinary characters.
  if (state.quote === '"' && !['$', '`', '"', '\\'].includes(next)) state.word += "\\";
  state.word += next;
  state.started = true;
  return true;
}

/**
 * Track quoting and reject syntax that could change the arguments before the command runs.
 *
 * @param {object} state - word buffer, open quote and completed arguments to update
 * @param {string} char - next character after the caller has handled escapes and allowed path variables
 * @returns {boolean} True if the character was consumed. False stops decoding because the word might expand or start shell syntax.
 */
function appendLiteralCharacter(state, char) {
  if (state.quote === "'") {
    if (char === "'") state.quote = "";
    else state.word += char;
    return true;
  }
  if (char === "$" || char === "`") return false;
  if (state.quote === '"') {
    if (char === '"') state.quote = "";
    else state.word += char;
    return true;
  }
  if (char === "'" || char === '"') {
    state.quote = char;
    state.started = true;
    return true;
  }
  if (/\s/u.test(char)) {
    finishLiteralWord(state);
    return true;
  }
  if (/[;&|()<>*?\[\]{}~]/u.test(char) || (char === "#" && !state.started)) return false;
  state.word += char;
  state.started = true;
  return true;
}

/**
 * Identify the single endpoint and its options without opening files or resolving placeholders.
 *
 * @param {string[]} args - decoded words after `gh api`, with `--` marking the end of options
 * @returns The endpoint, its argument index and the flags in order, or null for a missing or extra endpoint or an unresolved option.
 */
function apiRequest(args) {
  const flags = [];
  let endpointIndex = null;
  let hasEndedOptions = false;
  for (let i = 0; i < args.length; i += 1) {
    const word = args[i];
    if (word === "--" && !hasEndedOptions) {
      hasEndedOptions = true;
      continue;
    }
    if (hasEndedOptions || !word.startsWith("-") || word === "-") {
      if (endpointIndex !== null) return null;
      endpointIndex = i;
      continue;
    }
    const lastIndex = word.startsWith("--") ? readLongOption(args, i, flags) : readShortOptions(args, i, flags);
    if (lastIndex === null) return null;
    i = lastIndex;
  }
  return endpointIndex === null ? null : { endpoint: args[endpointIndex], endpointIndex, flags };
}

/**
 * Read one long option, taking a required value from the next argument when it is absent from the option itself.
 *
 * @param {string[]} args - decoded arguments after `gh api`
 * @param {number} index - position of the long option in `args`
 * @param {Array} flags - receives the option name and value, using the string `true` for a bare boolean flag
 * @returns {number | null} Last consumed index, or null for an unknown option, missing operand or invalid boolean.
 */
function readLongOption(args, index, flags) {
  const word = args[index];
  const separator = word.indexOf("=");
  const name = word.slice(2, separator < 0 ? undefined : separator);
  const attached = separator < 0 ? undefined : word.slice(separator + 1);
  if (VALUE_FLAGS.has(name)) {
    const operand = attached ?? args[++index];
    if (operand === undefined) return null;
    flags.push([name, operand]);
  } else if (BOOL_FLAGS.has(name) && (attached === undefined || /^(true|false)$/u.test(attached))) {
    flags.push([name, attached ?? "true"]);
  } else return null;
  return index;
}

/**
 * Read bundled short flags until a flag takes the rest of the word or the next argument as its value.
 *
 * @param {string[]} args - decoded arguments after `gh api`
 * @param {number} index - position of the short option bundle in `args`
 * @param {Array} flags - receives each decoded pair in order, including any pairs before a rejected flag
 * @returns {number | null} Last consumed index, or null if a flag is unknown or lacks its required value.
 */
function readShortOptions(args, index, flags) {
  const word = args[index];
  for (let j = 1; j < word.length; j += 1) {
    const name = SHORT_FLAGS[word[j]];
    if (!name) return null;
    if (VALUE_FLAGS.has(name)) {
      const rest = word.slice(j + 1);
      const operand = rest ? rest.replace(/^=/u, "") : args[++index];
      if (operand === undefined) return null;
      flags.push([name, operand]);
      break;
    }
    flags.push([name, "true"]);
  }
  return index;
}

/**
 * Keep GraphQL paths and undecodable endpoints out of the REST method check.
 *
 * @param {string} endpoint - path or URL to resolve against the GitHub API base
 * @returns {boolean} True for a normalized `/graphql` or `/api/graphql` path, an invalid URL or a path that cannot be decoded.
 */
function isGraphqlOrUnresolvedEndpoint(endpoint) {
  try {
    const url = new URL(endpoint, "https://api.github.com/");
    const path = decodeURIComponent(url.pathname).replace(/\/+$/u, "").toLowerCase();
    return path === "/graphql" || path === "/api/graphql";
  } catch {
    return true;
  }
}

/**
 * Require one query with resolved variables and acyclic fragment references. The server still validates the schema.
 *
 * @param {string} query - GraphQL document supplied in the request fields
 * @param {string | undefined} selectedName - operation name to match when the caller supplied one
 * @returns {boolean} True only when the sole operation is a query and every definition passes the local checks.
 * @throws {Error} If parsing fails or exceeds the token limit. The caller blocks the request.
 */
function isReadDocument(query, selectedName) {
  const document = parse(query, { noLocation: true, maxTokens: 4096 });
  const operations = document.definitions.filter((node) => node.kind === "OperationDefinition");
  if (operations.length !== 1 || operations[0].operation !== "query") return false;
  const operation = operations[0];
  if (selectedName !== undefined && selectedName !== operation.name?.value) return false;
  const fragments = documentFragments(document);
  const variables = operationVariables(operation);
  if (!fragments || !variables) return false;
  const edges = new Map();
  for (const definition of document.definitions) {
    const references = definitionReferences(definition, fragments, variables);
    if (!references) return false;
    if (definition.kind === "FragmentDefinition") edges.set(definition.name.value, references);
  }
  return isAcyclicFragmentGraph(edges);
}

/**
 * Index fragments so the query and other fragments can refer to them by name.
 *
 * @param {object} document - parsed GraphQL document whose operation definitions are checked separately
 * @returns {Map | null} Definitions by name, empty if none. Duplicates, unsupported definitions or more than 64 fragments return null.
 */
function documentFragments(document) {
  const fragments = new Map();
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition") continue;
    if (definition.kind !== "FragmentDefinition" || fragments.has(definition.name.value)) return null;
    fragments.set(definition.name.value, definition);
  }
  return fragments.size > 64 ? null : fragments;
}

/**
 * Collect the names that the query and its fragments can use as variables.
 *
 * @param {object} operation - selected query whose declarations define the allowed names
 * @returns {Set | null} Declared names, empty for a query without variables, or null if a name is declared twice.
 */
function operationVariables(operation) {
  const variables = new Set();
  for (const definition of operation.variableDefinitions) {
    const name = definition.variable.name.value;
    if (variables.has(name)) return null;
    variables.add(name);
  }
  return variables;
}

/**
 * Check one definition's references while building the graph used to detect recursive fragments.
 *
 * @param {object} definition - operation or fragment to traverse
 * @param {Map} fragments - definitions by name used to resolve fragment spreads
 * @param {Set} variables - names declared by the selected query
 * @returns {Set | null} Referenced fragment names, empty if none, or null for an unknown reference or a traversal over 16,384 nodes.
 */
function definitionReferences(definition, fragments, variables) {
  const references = new Set();
  const pending = [definition];
  let nodes = 0;
  while (pending.length) {
    const node = pending.pop();
    if (++nodes > 16_384) return null;
    if (node.kind === "FragmentSpread") {
      if (!fragments.has(node.name.value)) return null;
      references.add(node.name.value);
    }
    if (node.kind === "Variable" && !variables.has(node.name.value)) return null;
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) pending.push(...child);
      else if (child && typeof child === "object") pending.push(child);
    }
  }
  return references;
}

/**
 * Check every fragment for recursion, including those the query never uses.
 *
 * @param {Map} edges - each fragment name mapped to the names it references
 * @returns {boolean} True if no dependency path loops back on itself. An empty graph also passes.
 */
function isAcyclicFragmentGraph(edges) {
  const visiting = new Set(), visited = new Set();
  /**
   * Detect a cycle on the current path while allowing branches to share a fully checked fragment.
   *
   * @param {string} name - fragment to follow from the current point in the search
   * @returns {boolean} False if this path revisits an active fragment. True lets later paths reuse the result.
   */
  function isAcyclic(name) {
    if (visiting.has(name)) return false;
    if (visited.has(name)) return true;
    visiting.add(name);
    for (const target of edges.get(name)) if (!isAcyclic(target)) return false;
    visiting.delete(name);
    visited.add(name);
    return true;
  }
  return [...edges.keys()].every(isAcyclic);
}

/**
 * Decide whether the GitHub guard can admit a query or needs to check the REST method and body.
 *
 * @param {string} rawStage - original shell text used to verify quoting and the source of the arguments
 * @param {string[]} args - decoded words after `gh api`, including the endpoint and options
 * @returns {number} 0 admits a verified query, 3 delegates to the REST checks and 2 blocks an unsafe or unresolved request.
 */
function classify(rawStage, args) {
  if (!isBoundedInput(rawStage, args)) return 2;
  const request = apiRequest(args);
  if (!request) return 2;
  if (!isGraphqlOrUnresolvedEndpoint(request.endpoint)) {
    const endpoint = request.endpoint.replace(/\{(?:owner|repo|branch)\}/gu, "");
    if (!/[$`*?\[\]{}\\]/u.test(endpoint)) return 3;
    // A literal path prefix keeps the expanded argument from becoming an option.
    // Fields and request bodies are never part of the quoted-path exception, even with GET.
    const quotedPath = /^\/?[A-Za-z0-9][A-Za-z0-9._-]*\//u.test(endpoint)
      && request.flags.every(([name, value]) => !["field", "raw-field", "input"].includes(name)
        && (name !== "method" || /^(?:GET|HEAD)$/iu.test(value)));
    return matchesApiArguments(rawStage, args, quotedPath ? request.endpointIndex : null) ? 3 : 2;
  }
  // Only gh's canonical GraphQL mode has the inspected variable and pagination semantics.
  if (request.endpoint !== "graphql") return 2;
  if (!matchesApiArguments(rawStage, args, null)) return 2;

  const selection = graphqlSelection(request.flags);
  if (!selection) return 2;
  try {
    return isReadDocument(selection.query, selection.operationName) ? 0 : 2;
  } catch {
    // Invalid syntax or parser bounds leave the request unproven, never implicitly allowed.
    return 2;
  }
}

/**
 * Limit the combined input before decoding shell words or parsing a GraphQL document.
 *
 * @param {string} rawStage - shell text whose UTF-8 bytes count toward the limit
 * @param {string[]} args - decoded API words whose bytes share the same budget
 * @returns {boolean} True for a string and an array of strings that together use at most 65,536 bytes.
 */
function isBoundedInput(rawStage, args) {
  if (typeof rawStage !== "string" || !Array.isArray(args)) return false;
  if (args.some((word) => typeof word !== "string")) return false;
  return Buffer.byteLength(rawStage) + args.reduce((sum, word) => sum + Buffer.byteLength(word), 0) <= MAX_TEXT_BYTES;
}

/**
 * Verify that the original shell stage spells out the same arguments the guard inspected.
 *
 * @param {string} rawStage - shell text to decode with the original quoting intact
 * @param {string[]} args - expected words following `api`, in order
 * @param {number | null} pathIndex - endpoint position in `args`, or null to reject variable expansion in every word
 * @returns {boolean} True if the decoded arguments match exactly and any allowed variables occur only in the endpoint.
 */
function matchesApiArguments(rawStage, args, pathIndex) {
  const parsed = literalWords(rawStage, pathIndex !== null);
  if (!parsed) return false;
  const { words, variableWord } = parsed;
  const apiIndex = words.length - args.length - 1;
  if (variableWord !== null && variableWord !== apiIndex + 1 + pathIndex) return false;
  return apiIndex >= 1 && words[apiIndex] === "api" && args.every((word, i) => words[apiIndex + i + 1] === word);
}

/**
 * Identify the query that can be checked without opening a request body file.
 *
 * @param {Array} flags - option names and operands in command order, including repeated flags
 * @returns The query text and optional operation name, or null for missing or ambiguous input, a body file or a disallowed method.
 */
function graphqlSelection(flags) {
  const selection = { query: undefined, operationName: undefined };
  let methodCount = 0;
  for (const [flag, operand] of flags) {
    if (flag === "input") return null;
    if (flag === "method" && (++methodCount > 1 || !/^(GET|HEAD|POST)$/iu.test(operand))) return null;
    if (flag !== "field" && flag !== "raw-field") continue;
    if (!applyGraphqlField(selection, flag, operand)) return null;
  }
  return selection.query === undefined ? null : selection;
}

/**
 * Separate the query and operation name from ordinary GraphQL fields.
 *
 * @param {object} selection - receives the query or operation name the first time each occurs
 * @param {string} flag - `field` rejects file references and query placeholders that `raw-field` treats literally
 * @param {string} operand - field name and value separated by the first `=`
 * @returns {boolean} True accepts the field. False rejects an invalid field, a file reference in `field` or an ambiguous selector.
 */
function applyGraphqlField(selection, flag, operand) {
  const equals = operand.indexOf("=");
  if (equals < 1) return false;
  const key = operand.slice(0, equals), field = operand.slice(equals + 1);
  if (!/^[A-Za-z_][A-Za-z_0-9]*(?:\[[A-Za-z_0-9]*\])*$/u.test(key)) return false;
  if (flag === "field" && field.startsWith("@")) return false;
  if (key === "query") {
    if (selection.query !== undefined || (flag === "field" && /\{(?:owner|repo|branch)\}/u.test(field))) return false;
    selection.query = field;
  } else if (key === "operationName") {
    if (selection.operationName !== undefined || !/^[_A-Za-z][_0-9A-Za-z]*$/u.test(field)) return false;
    selection.operationName = field;
  } else if (/^(query|operationName)\[/u.test(key)) return false;
  return true;
}

module.exports = { classify, apiRequest };
// The native guard calls classify directly. The standalone entrypoint reports the same result as its exit status.
if (require.main === module) {
  // Stdin preserves /graphql exactly when Git Bash would otherwise rewrite it as a Windows path.
  if (process.argv[2] === "--stdin-argv") {
    const apiOperands = require("node:fs").readFileSync(0, "utf8").split("\0");
    // A missing final separator means the request was cut short; do not approve incomplete evidence.
    if (apiOperands.pop() !== "") process.exit(2);
    process.exit(classify(apiOperands.shift(), apiOperands));
  }
  process.exit(classify(process.argv[2], process.argv.slice(3)));
}
