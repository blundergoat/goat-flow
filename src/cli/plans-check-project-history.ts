/**
 * Find past milestones that can inform the rates shown by `plans check`.
 *
 * Completed work can live in an active plan or its archive.
 * The checker reconciles each measured Actual with its receipt before using it for advice.
 */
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

/**
 * Read one candidate for project rate advice. An unreadable milestone or a non-measured Actual contributes no sample.
 *
 * @param root - selected project root; reads stay inside it
 * @param plans - the project's `.goat-flow/plans` folder, used to label the milestone with a plan-relative path
 * @param path - milestone file found by the plan walk
 * @returns the parsed milestone when its Actual is measured; null when it is unreadable, malformed or not measured
 * @throws propagates unexpected parser errors so a broken reader cannot silently reduce the project's history
 */
function readMeasuredCandidate(
  root: string,
  plans: string,
  path: string,
): PlanExportRecord | null {
  let content: string;
  try {
    content = readProjectTextFile(root, path);
  } catch {
    // For example, a milestone that is a symlink, changes while being read, or lacks read permission supplies no trustworthy receipt.
    return null;
  }
  // A milestone with no measured claim cannot supply an observed rate.
  if (!/\bmeasured\b/iu.test(content)) return null;
  try {
    const record = parseMilestoneMarkdown(
      content,
      relative(plans, path).split(sep).join("/"),
    );
    // "measured" can also appear in prose, so only a parsed measured Actual counts.
    return record.effort?.actual?.state === "measured" ? record : null;
  } catch (error) {
    // For example, an old milestone with no top-level title is skipped; an unexpected parser crash still reaches the caller.
    if (!isPlansExportInputError(error)) throw error;
    return null;
  }
}

/**
 * Collect measured milestones from every plan in the project, so `plans check` can advise a forecast from past work.
 *
 * The caller still reconciles each receipt and work unit before using a sample.
 * An unreadable sibling plan is skipped, so it cannot change the selected plan's validation result.
 *
 * @param projectRoot - resolved owner of the selected plan
 * @returns measured candidates labelled with paths relative to the project plans directory; empty when no plan has a measured Actual
 * @throws an unexpected parser error
 */
export function readProjectRateHistory(
  projectRoot: string,
): PlanExportRecord[] {
  const plans = join(projectRoot, ".goat-flow", "plans");
  const directories = [plans];
  const records: PlanExportRecord[] = [];
  // Include archived and sibling plans so a newly created plan can draw on earlier work.
  for (const directory of directories) {
    let entries;
    try {
      // Directory aliases can duplicate another plan or point outside the owner.
      if (realpathSync(directory) !== directory) continue;
      entries = readdirSync(directory, { withFileTypes: true });
    } catch {
      // For example, an archive removed during the walk contributes no samples.
      continue;
    }
    // Descend into plan directories and collect only files named as milestones.
    for (const entry of entries) {
      const path = join(directory, entry.name);
      // Reference copies and trial fixtures would count work twice or make synthetic work look measured.
      if (entry.isDirectory() && !SUPPORTING_DIRECTORIES.has(entry.name)) {
        directories.push(path);
        continue;
      }
      // ISSUE files, links and progress notes cannot contribute a milestone receipt.
      if (!entry.isFile() || !/^M\d.*\.md$/iu.test(entry.name)) continue;
      const candidate = readMeasuredCandidate(projectRoot, plans, path);
      // Only measured claims proceed to the checker's receipt validation.
      if (candidate) records.push(candidate);
    }
  }
  return records;
}
