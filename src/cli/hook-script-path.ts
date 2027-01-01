/**
 * Match managed hook operands consistently in setup, registration facts and runtime audit.
 * Keep this independent of the server registry to avoid a cycle through the manifest.
 */

/**
 * Collapse harmless separator differences without resolving parent directories in shell text.
 *
 * @param text - a script path or runnable command fields, possibly using Windows separators
 * @returns comparable text with slash separators and redundant dot segments removed
 */
export function normalizeHookSeparators(text: string): string {
  return text.replaceAll("\\", "/").replace(/\/(?:\.?\/)+/gu, "/");
}

/**
 * Identify a script in the shared hook directory or a legacy provider directory.
 *
 * Use before setup adds, replaces, or removes a registration.
 * A script with the same filename under `scripts/` belongs to the user.
 *
 * @param commands - runnable fields joined by newlines; empty means this entry runs nothing and cannot be managed
 * @param script - managed script filename to look for, such as `post-turn-safety.sh`
 * @returns true for a managed script launch; false preserves the entry as the user's own hook
 */
export function commandsReferenceScriptToken(
  commands: string,
  script: string,
): boolean {
  const escapedScript = script.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Older installs used provider directories. The managed launcher can name its script directly.
  const managedPath = String.raw`\.(?:goat-flow|claude|codex|agents|github)/hooks/(?:run-hook\.mjs[ \t]+)?`;
  const scriptTokenPattern = new RegExp(
    `(?:^|[\\s"'\`=/])${managedPath}${escapedScript}(?=$|[\\s"'\`;|&),])`,
    "mu",
  );
  return scriptTokenPattern.test(normalizeHookSeparators(commands));
}
