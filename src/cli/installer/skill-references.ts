/**
 * Inventory one skill for audit and install. Both need to see team files even under directories such as build/ that project scans skip.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { installerDestination } from "./atomic-files.js";

/** A folder that could not be inspected blocks cleanup and must never become a removal candidate. */
interface SkillReference {
  path: string;
  isBlockedFolder: boolean;
}

/**
 * Find unshipped Markdown and paths that prevent a safe inventory. Never follow a linked references folder.
 *
 * @param project - selected project root
 * @param skillRoot - installed skill directory relative to the project
 * @param shipped - manifest paths relative to the skill. A skill with no declared references ships none.
 * @returns project-relative files and blocked folders, or an empty list when the references folder is absent
 */
export function unlistedSkillReferences(
  project: string,
  skillRoot: string,
  shipped: readonly string[] = [],
): SkillReference[] {
  const references = `${skillRoot}/references`;
  try {
    // A skill with no shipped references has no template destination that would expose an unsafe parent.
    installerDestination(project, `${references}/.goat-flow-directory-check`);
  } catch {
    return [{ path: references, isBlockedFolder: true }];
  }

  const unlisted: SkillReference[] = [];
  /** List regular Markdown files below this folder, leaving links and other file types alone. */
  const walk = (directory: string): void => {
    try {
      for (const entry of readdirSync(join(project, directory), {
        withFileTypes: true,
      })) {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory()) walk(path);
        else if (
          entry.isFile() &&
          entry.name.endsWith(".md") &&
          !shipped.includes(path.slice(skillRoot.length + 1))
        )
          unlisted.push({ path, isBlockedFolder: false });
      }
    } catch (error) {
      // A missing folder has no references. Any other read failure leaves the inventory incomplete.
      if ((error as NodeJS.ErrnoException).code !== "ENOENT")
        unlisted.push({ path: directory, isBlockedFolder: true });
    }
  };
  walk(references);
  return unlisted;
}
