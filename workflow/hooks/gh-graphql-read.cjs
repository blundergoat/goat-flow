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
 * Recover quoting from the original shell text because the decoded arguments no longer show which characters were quoted.
 * For a REST path, record the word containing simple double-quoted variables so the caller can verify it is the endpoint.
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

/** Keep quoted empty arguments while discarding unquoted whitespace. */
function finishLiteralWord(state) {
  if (state.started) state.words.push(state.word);
  state.word = "";
  state.started = false;
}

/** Decode Bash escapes without interpreting their contents; a trailing escape is unresolved. */
function appendEscapedCharacter(state, next) {
  if (next === undefined) return false;
  if (next === "\n") return true;
  // Inside double quotes Bash preserves backslashes before ordinary characters.
  if (state.quote === '"' && !['$', '`', '"', '\\'].includes(next)) state.word += "\\";
  state.word += next;
  state.started = true;
  return true;
}

/** Track quoting and reject executable or expanding syntax outside literal single quotes. */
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
 * Parse known gh API flags without opening field files or resolving placeholders.
 * Unknown selection semantics return null because they cannot prove which request gh would execute.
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

/** Return the last consumed argv index, or null when the long option cannot be resolved. */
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

/** Decode pflag boolean bundles followed by one attached or separated value; null rejects an unknown option. */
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

/** Match GraphQL URLs or URL-decoding errors so neither reaches REST's GET/HEAD exception. */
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
 * Require one query with resolved fragments and variables because valid syntax alone also admits mixed operations.
 * The server still owns schema validation; these local checks prove only the operation's read classification.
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

/** Index unique fragment definitions within the bound; reject other document definition kinds. */
function documentFragments(document) {
  const fragments = new Map();
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition") continue;
    if (definition.kind !== "FragmentDefinition" || fragments.has(definition.name.value)) return null;
    fragments.set(definition.name.value, definition);
  }
  return fragments.size > 64 ? null : fragments;
}

/** Collect declared variable names, returning null for an ambiguous duplicate declaration. */
function operationVariables(operation) {
  const variables = new Set();
  for (const definition of operation.variableDefinitions) {
    const name = definition.variable.name.value;
    if (variables.has(name)) return null;
    variables.add(name);
  }
  return variables;
}

/** Resolve fragment and variable references without exceeding the per-definition AST bound. */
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

/** Reject recursive fragment dependencies, including fragments unused by the query. */
function isAcyclicFragmentGraph(edges) {
  const visiting = new Set(), visited = new Set();
  // A second visit on the active path is a cycle; a completed path can be reused.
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
 * Return 0 for a proven query, 3 for REST delegation, or 2 on unsafe input, parser errors or unresolved selection.
 * Match raw shell provenance before admitting GraphQL because decoded arguments alone cannot prove literal input.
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

/** Limit the complete parser input before decoding shell words or constructing an AST. */
function isBoundedInput(rawStage, args) {
  if (typeof rawStage !== "string" || !Array.isArray(args)) return false;
  if (args.some((word) => typeof word !== "string")) return false;
  return Buffer.byteLength(rawStage) + args.reduce((sum, word) => sum + Buffer.byteLength(word), 0) <= MAX_TEXT_BYTES;
}

/** Require raw shell provenance to reproduce the decoded API arguments byte for byte. */
function matchesApiArguments(rawStage, args, pathIndex) {
  const parsed = literalWords(rawStage, pathIndex !== null);
  if (!parsed) return false;
  const { words, variableWord } = parsed;
  const apiIndex = words.length - args.length - 1;
  if (variableWord !== null && variableWord !== apiIndex + 1 + pathIndex) return false;
  return apiIndex >= 1 && words[apiIndex] === "api" && args.every((word, i) => words[apiIndex + i + 1] === word);
}

/** Resolve exactly one query and optional selector; request-body files and conflicting methods remain denied. */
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

/** Accept literal fields without reading files; selectors must remain unique, scalar and unexpanded. */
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

module.exports = { classify };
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
