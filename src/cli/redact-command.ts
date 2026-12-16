/**
 * CLI adapter for pre-write durable artifact redaction.
 *
 * Users pipe a draft through `goat-flow redact` before saving session, review, quality, security, or export text.
 * The scrubber runs in memory; file output is project-local, private, and create-only.
 */
import { readFileSync } from "node:fs";
import { CLIError } from "./cli-error.js";
import type { ParsedCLI } from "./cli-types.js";
import { writeOutput } from "./cli-output.js";
import { writeCreateOnlyFile } from "./evidence/create-only-file.js";
import { scrubDurableText } from "./evidence/redaction.js";

/**
 * Normalize one trailing input newline because both output adapters add it back.
 * Empty input becomes one output newline, representing an empty durable note.
 *
 * @param inputText - raw stdin text; empty input means the user supplied no note body
 * @returns scrubbed output without one trailing newline, ready for either output adapter
 */
function renderRedactedDurableText(inputText: string): string {
  return scrubDurableText(inputText).replace(/\r?\n$/u, "");
}

/**
 * Save scrubbed text to a new project file. The confirmation goes to stderr so a pipeline receives no file name on stdout.
 *
 * Side effects: writes parent directories and one private output file to the filesystem.
 * Error behavior: throws CLIError without replacing an existing artifact.
 *
 * @throws {CLIError} when no output path was given, or the shared writer refuses the project, destination or write
 */
function persistRedactedOutput(options: ParsedCLI, rendered: string): void {
  if (!options.output) throw new CLIError("redact: missing output path.", 2);
  writeCreateOnlyFile({
    label: "redact",
    projectPath: options.projectPath,
    outputPath: options.output,
    text: rendered,
  });
  console.error(`Written to ${options.output}`);
}

/**
 * Read a candidate durable artifact from stdin and emit only its scrubbed form.
 * Use `--output` when the CLI should persist the safe result for the user.
 *
 * @param options - parsed CLI options; null output writes the scrubbed text to stdout
 * @returns nothing; stdout uses the shared sink and file output uses the pinned create-only writer
 */
export function handleRedactCommand(options: ParsedCLI): void {
  const inputText = readFileSync(0, "utf-8");
  const rendered = renderRedactedDurableText(inputText);
  if (options.output) {
    persistRedactedOutput(options, rendered);
    return;
  }
  writeOutput(options, rendered);
}
