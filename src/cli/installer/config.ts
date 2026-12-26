/**
 * Prepare edits to .gitignore and .goat-flow/config.yaml without writing either file.
 * Ordinary installs fill in missing hook choices. A reviewed upgrade can also turn on a guard still enforced by a retired script.
 * Version updates are separate so the upgrade can wait until every agent has a verified receipt.
 */
import { isDeepStrictEqual } from "node:util";
import { load } from "js-yaml";
import {
  isAlias,
  isMap,
  isNode,
  isScalar,
  parseDocument,
  stringify,
  type CST,
  type YAMLMap,
} from "yaml";
import { LEGACY_DENY_DANGEROUS_HOOK_IDS } from "../server/agent-hook-command.js";

/**
 * Add one absent ignore entry; equivalent spellings keep the original bytes.
 *
 * @param content - Current ignore-file text.
 * @param entry - Ignore pattern to add.
 * @returns the original text when an equivalent entry exists, otherwise the text with the entry appended on its own line
 */
export function ensureIgnoreEntry(content: string, entry: string): string {
  const equivalent = new Set([
    entry,
    entry.replace(/\/$/u, ""),
    `/${entry}`,
    `/${entry.replace(/\/$/u, "")}`,
    `**/${entry}`,
    `**/${entry.replace(/\/$/u, "")}`,
  ]);
  if (content.split(/\r?\n/u).some((line) => equivalent.has(line.trim())))
    return content;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  return `${content}${content && !/\r?\n$/u.test(content) ? eol : ""}${entry}${eol}`;
}

/**
 * Refresh only an admitted top-level numeric version, preserving its comment.
 *
 * @param content - Current config.yaml text.
 * @param version - Version to save in place of the current one.
 * @returns the text with the top-level version replaced and its trailing comment kept
 * @throws {Error} when the content has no top-level version line to refresh
 */
export function updateConfigVersion(content: string, version: string): string {
  const entry =
    /^((?:version|"version"|'version')[ \t]*:[ \t]*(?:&[^\s#]+[ \t]+)?)(?:"[^"\r\n]*"|'[^'\r\n]*'|[^#\r\n]*?)([ \t]*(?:#[^\r\n]*)?)(\r?)$/m;
  if (!entry.test(content))
    throw new Error("Config version cannot be safely refreshed.");
  return content.replace(
    entry,
    (_match, prefix: string, comment: string, newline: string) =>
      `${prefix}"${version}"${comment}${newline}`,
  );
}

/** The saved hook mapping controls which defaults remain absent. */
type HookMap = Record<string, { enabled?: boolean }>;

/** Invalid or non-mapping user YAML cannot provide saved toggle values. */
function readHookMap(content: string): HookMap | null {
  try {
    const config = load(content) as { hooks?: unknown } | null;
    const hooks = config?.hooks;
    return hooks !== null && typeof hooks === "object" && !Array.isArray(hooks)
      ? (hooks as HookMap)
      : null;
  } catch {
    return null;
  }
}

/** Defaults are inserted only when the corresponding saved key is absent. */
function hookDefaults(enabled: string) {
  return [
    ["deny-dangerous", enabled],
    ["deny-git-mutations", enabled],
    ["post-turn-safety", "true"],
    ["gruff-code-quality", "false"],
  ] as const;
}

/**
 * List absent switches using the same parsed keys that control default insertion.
 *
 * @param content - existing project YAML, including quoted or inline hook keys
 * @returns the switches the installer will add, empty when every key is already present
 */
export function missingHookToggles(content: string): string[] {
  const hooks = readHookMap(content);
  return hookDefaults("true")
    .map(([id]) => id)
    .filter((id) => !Object.hasOwn(hooks ?? {}, id));
}

/**
 * Keep active guards enabled without reprinting the user's hooks section.
 * The YAML document supplies source ranges. The same parser that reads project settings checks the result.
 *
 * @param content - project config before the upgrade
 * @param enable - guards still running through retired registrations
 * @returns config with defaults filled and only the reviewed switches turned on
 * @throws Error if an indirect or shared value cannot be changed independently
 */
export function reviewedHookConfig(
  content: string,
  enable: readonly string[],
): string {
  let next = ensureConfigHooks(content);
  if (!enable.length) return next;
  const original = load(next) as { hooks: HookMap };
  const expected = { ...original, hooks: { ...original.hooks } };
  // Reparse after each edit because replacing false with true shifts the source range of later settings.
  for (const id of enable.flatMap((guard) =>
    offSpellings(original.hooks, guard),
  )) {
    const setting = parseDocument(next).getIn(["hooks", id, "enabled"], true);
    if (!isScalar(setting) || !setting.range || setting.value !== false)
      throw new Error(
        `Give ${id} its own explicit enabled setting before upgrading.`,
      );
    const [start, end] = setting.range;
    next = next.slice(0, start) + "true" + next.slice(end);
    expected.hooks[id] = { ...original.hooks[id], enabled: true };
  }
  // An alias elsewhere might inherit a change to an anchored switch. Refuse that extra edit before any file is written.
  if (!isDeepStrictEqual(load(next), expected))
    throw new Error("Separate shared YAML hook choices before upgrading.");
  return next;
}

/**
 * List the names to turn on for one guard: the guard itself unless already on, plus retired names saved as off.
 * The launchers block every command when two names for one guard disagree, so every saved name must end up on.
 */
function offSpellings(hooks: HookMap, id: string): string[] {
  const retired = id === "deny-dangerous" ? LEGACY_DENY_DANGEROUS_HOOK_IDS : [];
  return [
    ...(hooks[id]?.enabled === true ? [] : [id]),
    ...retired.filter((name) => hooks[name]?.enabled === false),
  ];
}

/** Quoted YAML punctuation cannot open or close a flow mapping. */
function quotedFlowCharacter(
  character: string,
  state: { single: boolean; double: boolean; escaped: boolean },
): boolean {
  if (state.escaped) {
    state.escaped = false;
    return true;
  }
  if (state.double && character === "\\") {
    state.escaped = true;
    return true;
  }
  if (!state.double && character === "'") {
    state.single = !state.single;
    return true;
  }
  if (!state.single && character === '"') {
    state.double = !state.double;
    return true;
  }
  return state.single || state.double;
}

/** Locate the first mapping's closing brace without interpreting quoted braces. */
function flowMappingCloseIndex(line: string): number {
  let depth = 0;
  const quotes = { single: false, double: false, escaped: false };
  const start = line.indexOf("{");
  if (start === -1) return -1;
  for (let index = start; index < line.length; index += 1) {
    const character = line.charAt(index);
    if (quotedFlowCharacter(character, quotes)) continue;
    if (character === "{" || character === "[") {
      depth += 1;
      continue;
    }
    if (!"}]".includes(character)) continue;
    depth -= 1;
    if (depth === 0) return character === "}" ? index : -1;
    if (depth < 0) return -1;
  }
  return -1;
}

/** Preserve the indentation chosen by the first existing hook entry. */
function hookEntryIndent(lines: string[], hooksIndex: number): string {
  const firstChild = lines
    .slice(hooksIndex + 1)
    .find((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  return (firstChild ?? "").match(/^( +)\S/u)?.[1] ?? "  ";
}

/**
 * Carry an explicit dangerous-guard choice to the switches install adds.
 * The policy reader treats the retired guard names as the same switch, so a choice saved under one of them counts too.
 */
function legacyDangerousChoice(hooks: HookMap | null): string {
  for (const name of ["deny-dangerous", ...LEGACY_DENY_DANGEROUS_HOOK_IDS]) {
    const saved = hooks?.[name]?.enabled;
    if (typeof saved === "boolean") return String(saved);
  }
  return "true";
}

/** Add a missing hook entry with its enabled value after its siblings; returns false and changes nothing when the hook is already present. */
function insertHookEntry(
  lines: string[],
  hooksIndex: number,
  hookId: string,
  enabled: string,
  parsedHooks: HookMap | null,
) {
  const indent = hookEntryIndent(lines, hooksIndex);
  const hookRe = new RegExp(`^${indent}${hookId}:\\s*$`, "u");
  // An existing text or parsed hook entry is the user's choice and is not inserted again.
  if (
    lines.some((line) => hookRe.test(line)) ||
    Object.prototype.hasOwnProperty.call(parsedHooks ?? {}, hookId)
  ) {
    return false;
  }
  let insertAt = hooksIndex + 1;
  const siblingRe = new RegExp(`^${indent}[A-Za-z0-9_-]+:\\s*$`, "u");
  // Place a missing hook after its existing siblings instead of disturbing their order.
  while (insertAt < lines.length && siblingRe.test(lines[insertAt] ?? "")) {
    insertAt += 1;
    // Skip each sibling's nested settings so the new hook stays at the correct level.
    while (
      insertAt < lines.length &&
      (lines[insertAt] ?? "").startsWith(`${indent} `)
    )
      insertAt += 1;
  }
  lines.splice(
    insertAt,
    0,
    `${indent}${hookId}:`,
    `${indent.repeat(2)}enabled: ${enabled}`,
  );
  return true;
}

/** Add a hook entry to the flow mapping that opens on this line; returns null when the line has no opening brace. */
function insertFlowHookEntry(line: string, hookId: string, enabled: string) {
  const openIndex = line.indexOf("{");
  const closeIndex = flowMappingCloseIndex(line);
  // Without an opening mapping brace, leave the user's hook text unchanged.
  if (openIndex === -1) return null;
  const entry = `${hookId}: { enabled: ${enabled} }`;
  // A valid multiline flow mapping can accept a new first entry, including a trailing comma.
  if (closeIndex === -1)
    return `${line.slice(0, openIndex + 1)} ${entry},${line.slice(openIndex + 1)}`;
  const body = line.slice(openIndex + 1, closeIndex);
  const trimmedBody = body.replace(/\s+$/u, "");
  const mutatedBody =
    body.trim().length === 0
      ? ` ${entry} `
      : `${trimmedBody}${trimmedBody.endsWith(",") ? "" : ","} ${entry} `;
  return `${line.slice(0, openIndex + 1)}${mutatedBody}${line.slice(closeIndex)}`;
}

/** Splice missing entries into a valid flow mapping, leaving all existing keys intact. */
function mergeFlowHooks(
  lines: string[],
  index: number,
  hooks: HookMap | null,
  enabled: string,
): boolean {
  if (hooks === null) return false;
  let changed = false;
  for (const [id, setting] of hookDefaults(enabled)) {
    if (Object.hasOwn(hooks, id)) continue;
    const next = insertFlowHookEntry(lines[index] ?? "", id, setting);
    if (next === null) break;
    lines[index] = next;
    changed = true;
  }
  return changed;
}

/** Preserve aliases through a merge key and append absent block entries at the existing indentation. */
function mergeBlockHooks(
  lines: string[],
  index: number,
  hooks: HookMap | null,
  enabled: string,
  node: string,
): boolean {
  let changed = false;
  const missing = hookDefaults(enabled).some(
    ([id]) => !Object.hasOwn(hooks ?? {}, id),
  );
  if (hooks !== null && missing && /^\*[^\s]+(?:\s+#.*)?$/u.test(node)) {
    const line = lines[index] ?? "";
    lines[index] = line.slice(0, line.indexOf(":") + 1);
    lines.splice(index + 1, 0, `  <<: ${node}`);
    changed = true;
  }
  for (const [id, setting] of hookDefaults(enabled))
    changed = insertHookEntry(lines, index, id, setting, hooks) || changed;
  return changed;
}

/** Splice out an explicit reminder pair and its separator, preserving surrounding YAML. */
function withoutReminderPair(content: string, hooks: YAMLMap, index: number) {
  const pair = hooks.items[index];
  if (!pair || !isScalar(pair.key) || !pair.key.range) return content;
  const [start, keyEnd] = pair.key.range;
  const end = isNode(pair.value) ? (pair.value.range?.[1] ?? keyEnd) : keyEnd;
  return hooks.srcToken?.type === "flow-collection"
    ? withoutFlowReminderPair(content, hooks.srcToken.items, index, start, end)
    : withoutBlockReminderPair(content, start, end, hooks.items.length === 1);
}

/** Drop the comma token independently so comments between entries survive. */
function withoutFlowReminderPair(
  content: string,
  items: CST.CollectionItem[],
  index: number,
  start: number,
  end: number,
): string {
  const comma = [
    ...(items[index + 1]?.start ?? []),
    ...(items[index]?.start ?? []),
  ].find((token) => token.type === "comma");
  const remaining = content.slice(0, start) + content.slice(end);
  if (!comma) return remaining;
  const offset =
    comma.offset < start ? comma.offset : comma.offset - (end - start);
  return remaining.slice(0, offset) + remaining.slice(offset + 1);
}

/** Keep an empty mapping when the retired entry was the only block pair. */
function withoutBlockReminderPair(
  content: string,
  start: number,
  end: number,
  soleEntry: boolean,
): string {
  const first = content.lastIndexOf("\n", start - 1) + 1;
  const newline = content.indexOf("\n", Math.max(start, end - 1));
  const last = newline === -1 ? content.length : newline + 1;
  if (soleEntry) {
    const eol = /\r?\n$/u.exec(content.slice(start, last))?.[0] ?? "";
    return content.slice(0, start) + "{}" + eol + content.slice(last);
  }
  return content.slice(0, first) + content.slice(last);
}

/** Write out an inherited mapping only inside the hooks value's original span. */
function withoutInheritedReminder(
  content: string,
  hooks: unknown,
  remaining: HookMap,
): string {
  if ((!isMap(hooks) && !isAlias(hooks)) || !hooks.range) return content;
  const [start, end] = hooks.range;
  const block = isMap(hooks) && !hooks.flow;
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const indent = content.slice(content.lastIndexOf("\n", start - 1) + 1, start);
  const printed = stringify(remaining, {
    collectionStyle: block ? "block" : "flow",
    lineWidth: 0,
  })
    .trimEnd()
    .replaceAll("\n", block ? eol + indent : eol);
  const trailing = /\r?\n$/u.exec(content.slice(start, end))?.[0] ?? "";
  return content.slice(0, start) + printed + trailing + content.slice(end);
}

/**
 * Remove the obsolete switch when its other YAML references can be preserved.
 * A shared anchor that still needs the obsolete entry keeps it as inert data.
 *
 * @param content - current project config
 * @returns the migrated text, or the original if removal would change other values
 */
export function removeRetiredReminder(content: string): string {
  const choices = readHookMap(content);
  if (!choices || !Object.hasOwn(choices, "milestone-timing")) return content;
  const remaining = { ...choices };
  Reflect.deleteProperty(remaining, "milestone-timing");
  const hooks = parseDocument(content, { keepSourceTokens: true }).get(
    "hooks",
    true,
  );
  const index = isMap(hooks)
    ? hooks.items.findIndex(
        ({ key }) => isScalar(key) && key.value === "milestone-timing",
      )
    : -1;
  try {
    const next =
      isMap(hooks) && index >= 0
        ? withoutReminderPair(content, hooks, index)
        : withoutInheritedReminder(content, hooks, remaining);
    const expected = {
      ...(load(content) as Record<string, unknown>),
      hooks: remaining,
    };
    return isDeepStrictEqual(load(next), expected) ? next : content;
  } catch {
    // A removed entry can own an anchor still used outside hooks.
    return content;
  }
}

/**
 * Fill missing current hook toggles without changing saved choices or newline style.
 *
 * @param content - Current config.yaml text.
 * @returns the text with any missing hook toggles added, or the original text when none is missing
 */
export function ensureConfigHooks(content: string): string {
  content = removeRetiredReminder(content);
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const hadFinalNewline = /\r?\n$/u.test(content);
  const lines = content.split(/\r?\n/u);
  if (hadFinalNewline) lines.pop();
  const hooks = readHookMap(content);
  const index = lines.findIndex((line) =>
    /^(?:hooks|"hooks"|'hooks')\s*:/u.test(line),
  );
  if (index === -1) return appendHookDefaults(content, eol);
  const enabled = legacyDangerousChoice(hooks);
  const line = lines[index] ?? "";
  const node = line
    .slice(line.indexOf(":") + 1)
    .trim()
    .replace(/^&[^\s]+[ \t]+/u, "");
  const changed = mergeHooks(lines, index, hooks, enabled, node);
  if (!changed) return content;
  const migrated = `${lines.join(eol)}${hadFinalNewline ? eol : ""}`;
  if (hooks !== null) load(migrated);
  return migrated;
}

/** Keep flow and block YAML insertion rules separate from newline preservation. */
function mergeHooks(
  lines: string[],
  index: number,
  hooks: HookMap | null,
  enabled: string,
  node: string,
): boolean {
  if (node.startsWith("{")) return mergeFlowHooks(lines, index, hooks, enabled);
  if (
    node === "" ||
    /^&[^\s#]+(?:\s+#.*)?$/u.test(node) ||
    node.startsWith("#")
  ) {
    const offset = lines
      .slice(index + 1)
      .findIndex(
        (line) => line.trim() !== "" && !line.trimStart().startsWith("#"),
      );
    const nested = index + 1 + offset;
    if (offset >= 0 && /^[ \t]+\{/u.test(lines[nested] ?? ""))
      return mergeFlowHooks(lines, nested, hooks, enabled);
  }
  return mergeBlockHooks(lines, index, hooks, enabled, node);
}

/** Scaffold explicit controls after all existing project content. */
function appendHookDefaults(content: string, eol: string): string {
  let next = content;
  // Separate a newly appended hooks section from a final line that lacks a newline.
  if (next.length > 0 && !/\r?\n$/u.test(next)) next += eol;
  next += [
    "",
    "# Hook toggles for goat-flow-shipped hooks.",
    "hooks:",
    "  deny-dangerous:",
    "    enabled: true",
    "  deny-git-mutations:",
    "    enabled: true",
    "  post-turn-safety:",
    "    enabled: true",
    "  gruff-code-quality:",
    "    enabled: false",
    "",
  ].join(eol);
  return next;
}
