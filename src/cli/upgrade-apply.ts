/**
 * Apply one project upgrade from the CLI or the dashboard.
 * Recheck the approved changes before moving install records and again while holding the project's write claims.
 * If an agent fails, the retry message identifies which agents already have verified receipts.
 */
import { pinnedGoatFlowCommand } from "./advised-command.js";
import { CLIError } from "./cli-error.js";
import type { ParsedCLI } from "./cli-types.js";
import { loadConfig } from "./config/reader.js";
import { createFS } from "./facts/fs.js";
import { applyInstaller } from "./installer/apply.js";
import { transformInstallerFile } from "./installer/atomic-files.js";
import { updateConfigVersion } from "./installer/config.js";
import { generateIndexes } from "./learning-loop-index/generate.js";
import { resolveIndexBucketPaths } from "./learning-loop-index/parse-bucket.js";
import {
  backUpInstallState,
  migrateLegacyLocalState,
  stageLegacyInstallBackup,
} from "./local-state-migration.js";
import {
  prepareManagedInstallStateForApply,
  recordManagedInstallAfterVerification,
} from "./managed-setup-preview.js";
import { readManagedInstallStateFacade } from "./managed-setup-state.js";
import { quoteManagedInstallProjectArgument } from "./managed-install-evidence.js";
import type { UpgradePreview } from "./upgrade-preview.js";
import {
  onlyRepairsInstallReceipts,
  requireCurrentReview,
  reviewUpgrade,
  underUpgradeClaims,
  type UpgradeReview,
} from "./upgrade-review.js";

/**
 * Install each enrolled agent and publish the project version only after all receipts and indexes are written.
 *
 * @param review - the upgrade rechecked while holding the destination claims
 * @param completed - collects verified agents so a later failure can report partial progress
 * @param retained - collects unique notices about local files the installer kept
 * @throws Error if installation, receipt verification, index generation or the final version write fails
 */
function installReviewedAgents(
  review: UpgradeReview,
  completed: string[],
  retained: string[],
): void {
  const { projectPath, savedVersion, targetVersion } = review.preview;
  const receiptsOnly = onlyRepairsInstallReceipts(review.preview);
  if (savedVersion !== targetVersion)
    backUpInstallState(projectPath, savedVersion);
  prepareManagedInstallStateForApply(projectPath);
  for (const install of review.installs) {
    const { agent, files } = install;
    // Even a byte-identical reinstall replaces hook files and invalidates their local verification.
    if (!receiptsOnly)
      applyInstaller({
        projectPath,
        agent,
        upgrade: review,
        hasManagedAdmission: true,
        retirementPaths: files
          .filter((file) => file.action === "remove")
          .map((file) => file.path),
        reviewedRuntimePaths: review.preview.attention
          .filter((item) => item.kind === "edited-retired-hook")
          .flatMap((item) => (item.path ? [item.path] : [])),
        output: (line) => {
          if (line.includes("(kept:") && !retained.includes(line.trim()))
            retained.push(line.trim());
        },
        diagnostic: () => {},
      });
    const mismatch = recordManagedInstallAfterVerification(projectPath, agent);
    if (mismatch.length)
      throw new Error(
        `Managed files differ for ${agent}: ${mismatch.join(", ")}`,
      );
    const history = readManagedInstallStateFacade(projectPath);
    if (
      !history.state?.receipts.some(
        (row) => row.agent === agent && row.goatFlowVersion === targetVersion,
      ) ||
      history.staleReceiptAgents.includes(agent)
    )
      throw new Error(`No verified ${targetVersion} receipt for ${agent}.`);
    completed.push(agent);
  }
  if (receiptsOnly) return;
  const fs = createFS(projectPath);
  generateIndexes(
    projectPath,
    fs,
    resolveIndexBucketPaths(loadConfig(projectPath, fs).config),
  );
  if (savedVersion !== targetVersion)
    transformInstallerFile(projectPath, ".goat-flow/config.yaml", (content) =>
      updateConfigVersion(content, targetVersion),
    );
}

/**
 * Apply the confirmed review and check that a second preview has no outstanding work.
 *
 * @param options - project selection
 * @param confirmed - review ID explicitly confirmed for this invocation
 * @returns release, verified installations and any retained local files
 * @throws CLIError on a stale confirmation, active claim or incomplete installation
 */
export function applyUpgrade(
  options: ParsedCLI,
  confirmed: string,
): {
  version: string;
  completed: string[];
  retained: string[];
  agents: UpgradePreview["agents"];
  message: string;
} {
  const review = reviewUpgrade(options);
  requireCurrentReview(review, confirmed);
  const { projectPath, savedVersion, targetVersion, agents } = review.preview;
  const completed: string[] = [];
  const retained: string[] = [];
  try {
    // The old claim namespace must be empty and moved before the current writer can claim paths.
    migrateLegacyLocalState(projectPath, () => {
      if (savedVersion !== targetVersion)
        stageLegacyInstallBackup(projectPath, savedVersion);
    });
    underUpgradeClaims(options, review, (current) => {
      installReviewedAgents(current, completed, retained);
    });
    // A receipt verifies one agent's files. Only a fresh project preview also checks shared settings and pending migrations.
    const after = reviewUpgrade(options).preview;
    if (after.verdict !== "current")
      throw new Error(
        `Remaining changes: ${after.attention[0]?.message ?? after.changes.find((file) => file.action !== "regenerate")?.path ?? "check install records"}`,
      );
    return {
      version: targetVersion,
      completed,
      retained,
      agents: after.agents,
      message: `Installed goat-flow ${targetVersion}. Verified files for ${completed.join(", ")}. Provider verification is separate.`,
    };
  } catch (error) {
    // Earlier agents may already have written files. Keep their verified receipts and request a new review of the remaining work.
    const incomplete = agents
      .filter((item) => !completed.includes(item.agent))
      .map((item) => item.agent);
    throw new CLIError(
      [
        `Review and retry with ${pinnedGoatFlowCommand(`upgrade ${quoteManagedInstallProjectArgument(projectPath)}`)}.`,
        error instanceof Error ? error.message : String(error),
        `Verified files: ${completed.join(", ") || "none"}. Incomplete: ${incomplete.join(", ") || "check project version"}.`,
        ...retained,
      ].join("\n"),
      1,
    );
  }
}
