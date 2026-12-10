/**
 * Moves leftover files from older goat-flow layouts into their current places during install.
 *
 * A destination another writer already created is never replaced; the old copy is left in place and reported instead.
 * A user sees each skipped move as a "target exists, left old file in place" line in the install output.
 */
import {
  linkSync,
  lstatSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { installerDestination, installerDirectory } from "./atomic-files.js";

/** Old home of the plans workspace; install merges it into `.goat-flow/plans`, so the install preview counts its version folders too. */
export const LEGACY_PLANS_DIRECTORY = ".goat-flow/tasks";

const DIRECTORY_MIGRATIONS = [
  [".goat-flow/footguns", ".goat-flow/learning-loop/footguns"],
  [".goat-flow/lessons", ".goat-flow/learning-loop/lessons"],
  [".goat-flow/patterns", ".goat-flow/learning-loop/patterns"],
  [".goat-flow/decisions", ".goat-flow/learning-loop/decisions"],
  [LEGACY_PLANS_DIRECTORY, ".goat-flow/plans"],
  [".goat-flow/hook-lib", ".goat-flow/hooks/deny-dangerous"],
  [".goat-flow/skill-reference", ".goat-flow/skill-docs"],
  [
    ".goat-flow/skill-playbooks/skill-quality-testing",
    ".goat-flow/skill-docs/skill-quality-testing",
  ],
  [".goat-flow/skill-playbooks", ".goat-flow/skill-docs/playbooks"],
] as const;

/**
 * Link then unlink one regular file: collisions and unsupported filesystems preserve its source.
 *
 * @param project - Project root both paths must stay inside.
 * @param source - Project-relative path of the file to move.
 * @param destination - Project-relative path it moves to.
 * @param report - Receives the messages describing what happened to the file.
 * @returns nothing; the file is at its destination once this returns, unless the source was absent or the destination was taken, which leaves it in
 *   place
 * @throws {Error} when the destination is unsafe or the link-then-unlink move fails; the source is preserved
 */
export function moveInstallerFile(
  project: string,
  source: string,
  destination: string,
  report: (message: string) => void,
): void {
  const sourcePath = installerDestination(project, source);
  if (!lstatSync(sourcePath, { throwIfNoEntry: false })) return;
  const destinationPath = installerDestination(project, destination);
  if (lstatSync(destinationPath, { throwIfNoEntry: false })) {
    report(
      `  · ${source} → ${destination} (target exists, left old file in place)`,
    );
    return;
  }
  installerDirectory(project, dirname(destination));
  installerDestination(project, source);
  installerDestination(project, destination);
  try {
    linkSync(sourcePath, destinationPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      report(
        `  · ${source} → ${destination} (target appeared, left old file in place)`,
      );
      return;
    }
    throw new Error(
      `atomic migration rename failed for '${source}' → '${destination}'; source was preserved and no copy fallback was attempted`,
      { cause: error },
    );
  }
  unlinkSync(sourcePath);
  report(`  ✓ ${source} → ${destination}`);
}

/** Merge directories leaf by leaf; each collision keeps the original user file in place. */
function migrateDirectory(
  project: string,
  source: string,
  destination: string,
  report: (message: string) => void,
): void {
  const sourcePath = join(project, source);
  const stats = lstatSync(sourcePath, { throwIfNoEntry: false });
  if (!stats) return;
  installerDestination(project, `${source}/.goat-flow-directory-check`);
  installerDirectory(project, destination);
  for (const entry of readdirSync(sourcePath, { withFileTypes: true })) {
    const from = `${source}/${entry.name}`;
    const targetPath = `${destination}/${entry.name}`;
    // The new location already has this entry, for example from an interrupted upgrade, so the old copy stays for review.
    if (lstatSync(join(project, targetPath), { throwIfNoEntry: false })) {
      report(
        `  · ${from} → ${targetPath} (target exists, left old entry in place)`,
      );
      continue;
    }
    // Folders are walked entry by entry; a single file moves by link then unlink, so a failure keeps the original.
    if (entry.isDirectory())
      migrateDirectory(project, from, targetPath, report);
    else moveInstallerFile(project, from, targetPath, report);
  }
  if (readdirSync(sourcePath).length === 0) {
    rmdirSync(sourcePath);
    report(`  ✓ ${source}/ → ${destination}/`);
  }
}

/**
 * Move files from older directory layouts into their current places; old layouts can survive supported upgrades, so every install runs this.
 * A source directory is removed only once it is empty, and no config is rewritten here.
 *
 * @param project - Project root whose old directory layout is migrated.
 * @param report - Receives the migration messages.
 * @returns nothing; files from the old layout are in their current places once this returns, except those whose new place was taken
 * @throws {Error} when a source or destination path is unsafe, or a link-then-unlink move fails; the source is preserved
 */
export function migrateInstallerDirectories(
  project: string,
  report: (message: string) => void,
): void {
  for (const [source, destination] of DIRECTORY_MIGRATIONS) {
    if (source === ".goat-flow/skill-playbooks") {
      moveInstallerFile(
        project,
        `${source}/skill-quality-testing.md`,
        ".goat-flow/skill-docs/skill-quality-testing/README.md",
        report,
      );
    }
    migrateDirectory(project, source, destination, report);
  }
}
