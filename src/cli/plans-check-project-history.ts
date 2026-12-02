/** Read measured history from the selected project's plans tree, including archived plans. */
import { readdirSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { readProjectTextFile } from "./project-file.js";
import {
  isPlansExportInputError,
  parseMilestoneMarkdown,
  type PlanExportRecord,
} from "./plans-export.js";

// These directories hold copies, fixtures or reports that can have milestone-shaped filenames.
const SUPPORTING_DIRECTORIES = new Set([
  ".git",
  "_reference",
  "evidence",
  "evaluation",
  "investigation-notes",
  "logs",
  "QA-corpus",
  "reference",
  "scratchpad",
  "scripts",
  "trials",
]);

/** Read one safely opened milestone and retain it only when its Actual claims measurement. */
function readMeasuredCandidate(
  root: string,
  plans: string,
  path: string,
): PlanExportRecord | null {
  let content: string;
  try {
    content = readProjectTextFile(root, path);
  } catch {
    // Linked, changing or unreadable files cannot supply a trustworthy receipt.
    return null;
  }
  if (!/\bmeasured\b/iu.test(content)) return null;
  try {
    const record = parseMilestoneMarkdown(
      content,
      relative(plans, path).split(sep).join("/"),
    );
    return record.effort?.actual?.state === "measured" ? record : null;
  } catch (error) {
    if (!isPlansExportInputError(error)) throw error;
    return null;
  }
}

/**
 * Return parsed measured candidates. The caller reconciles their receipts and work units.
 * An unreadable sibling cannot change the selected plan's validation result.
 * @param projectRoot - resolved owner of the selected plan
 * @returns measured candidates labelled with paths relative to the project plans directory
 * @throws an unexpected parser error
 */
export function readProjectRateHistory(
  projectRoot: string,
): PlanExportRecord[] {
  const plans = join(projectRoot, ".goat-flow", "plans");
  const directories = [plans];
  const records: PlanExportRecord[] = [];
  for (const directory of directories) {
    let entries;
    try {
      // Directory aliases can duplicate another plan or point outside the owner.
      if (realpathSync(directory) !== directory) continue;
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory() && !SUPPORTING_DIRECTORIES.has(entry.name)) {
        directories.push(path);
        continue;
      }
      if (!entry.isFile() || !/^M\d.*\.md$/iu.test(entry.name)) continue;
      const candidate = readMeasuredCandidate(projectRoot, plans, path);
      if (candidate) records.push(candidate);
    }
  }
  return records;
}
