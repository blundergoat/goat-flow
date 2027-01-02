/**
 * One single-line character policy for paths and fields that goat-flow prints or stores as one terminal line.
 * Keep every such validator on this constant: a separate copy that drifted let claim paths accept bidirectional controls.
 */

/**
 * C0, DEL, C1, the Arabic letter mark, LRM and RLM, line and paragraph separators, bidirectional embeddings and
 * overrides, and isolates. Each can split a displayed line or visually reorder it without changing the bytes.
 */
export const UNSAFE_SINGLE_LINE_CHARACTER =
  /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/u;

const UNSAFE_CHARACTERS = new RegExp(UNSAFE_SINGLE_LINE_CHARACTER.source, "gu");

/**
 * Replace each unsafe character with a space, for report lines and for lines the reader copies back into a file, where a spelled-out code would be
 * noise.
 *
 * @param text - author text to print on one line; text without unsafe characters is returned unchanged
 * @returns the text at its original length, with a space where each unsafe character was
 */
export function blankUnsafeCharacters(text: string): string {
  return text.replace(UNSAFE_CHARACTERS, " ");
}

/**
 * Spell out each unsafe character so an error can quote what the author typed without running it in their terminal.
 * Example: a Status ending in an invisible left-to-right mark prints as `complete\u200e`, which shows the author what to delete.
 *
 * @param text - author text to quote on one line; text without unsafe characters is returned unchanged
 * @returns the text with each unsafe character as its `\uXXXX` code
 */
export function escapeUnsafeCharacters(text: string): string {
  return text.replace(
    UNSAFE_CHARACTERS,
    (character) =>
      `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}
