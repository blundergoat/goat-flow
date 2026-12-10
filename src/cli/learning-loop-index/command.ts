/**
 * Backs `goat-flow index`, the command that regenerates the learning loop's generated bucket indexes.
 *
 * A user runs this after changing a learning-loop entry, because `stats --check` fails while an index is stale.
 *
 * Indexes are always regenerated from the bucket files rather than edited by hand, so retrieval reflects what is actually stored.
 */
import { pinnedGoatFlowCommand } from "../advised-command.js";
import type { ParsedCLI } from "../cli-types.js";
import { writeOutput } from "../cli-output.js";
import { loadConfig } from "../config/reader.js";
import { createFS } from "../facts/fs.js";
import { generateIndexes, generateIndexesWithClaims } from "./generate.js";
import { resolveIndexBucketPaths } from "./parse-bucket.js";

/**
 * Regenerate learning-loop INDEX.md files after a successful install so new projects start with fresh indexes (and `stats --check` index freshness)
 * without a separate manual `goat-flow index` run.
 * The installer has just created the bucket directories, so this never creates them itself.
 *
 * @param projectPath - target project root whose existing bucket indexes should be regenerated
 * @returns nothing; the indexes are regenerated, and a summary prints only when at least one index was written
 */
export function emitIndexGenerationInstallResult(projectPath: string): void {
  const fs = createFS(projectPath);
  const configState = loadConfig(projectPath, fs);
  const results = generateIndexes(
    projectPath,
    fs,
    resolveIndexBucketPaths(configState.config),
  );
  const written = results.filter((result) => result.entryCount !== null);
  if (written.length === 0) return;
  console.log("");
  console.log("Learning-loop indexes:");
  console.log(
    `  ✓ ${written.length} INDEX.md file(s) regenerated (re-run \`${pinnedGoatFlowCommand("index")}\` after editing entries)`,
  );
  for (const diagnostic of results.flatMap((result) => result.diagnostics)) {
    console.warn(`  ! ${diagnostic}`);
  }
}

/**
 * Regenerate the four learning-loop INDEX.md files from bucket content.
 * Missing bucket directories are skipped rather than created, and user-visible paths stay POSIX-shaped.
 *
 * @param options - parsed CLI options carrying the target project and output mode
 * @returns nothing; the INDEX.md file of each present bucket is rewritten and the result is printed
 */
export function handleIndexCommand(options: ParsedCLI): void {
  const fs = createFS(options.projectPath);
  const configState = loadConfig(options.projectPath, fs);
  const results = generateIndexesWithClaims(
    options.projectPath,
    fs,
    resolveIndexBucketPaths(configState.config),
  );
  const lines = [
    ...results.map((result) =>
      result.entryCount === null
        ? `- ${result.bucket}: skipped (${result.indexRelPath} directory missing)`
        : `✓ ${result.indexRelPath} (${result.entryCount} entries)`,
    ),
    ...results.flatMap((result) =>
      result.diagnostics.map((diagnostic) => `! ${diagnostic}`),
    ),
  ];
  writeOutput(options, lines.join("\n"));
}
