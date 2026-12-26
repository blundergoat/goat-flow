/**
 * Apply one project upgrade from the CLI or the dashboard.
 * Recheck the approved changes before moving install records and again while holding the project's write claims.
 * If an agent fails, the retry message identifies which agents already have verified receipts.
 */
import { pinnedGoatFlowCommand } from "./advised-command.js";
import { getAgentProfile } from "./agents/registry.js";
import { CLIError } from "./cli-error.js";
import type { ParsedCLI } from "./cli-types.js";
import { loadConfig } from "./config/reader.js";
import {
  HookRegistrationTracker,
  type HookRegistrationContext,
} from "./evidence/hook-registration.js";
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
 * Record and confirm one upgraded agent's verified receipt before moving to the next agent.
 *
 * @throws {Error} when installed files differ from expected templates or no fresh receipt was saved
 */
function verifyUpgradedAgentReceipt(
  projectPath: string,
  agent: UpgradeReview["installs"][number]["agent"],
  targetVersion: string,
): void {
  const mismatch = recordManagedInstallAfterVerification(projectPath, agent);
  if (mismatch.length) {
    throw new Error(
      `Managed files differ for ${agent}: ${mismatch.join(", ")}`,
    );
  }
  const history = readManagedInstallStateFacade(projectPath);
  const hasReceipt = Boolean(
    history.state?.receipts.some(
      (row) => row.agent === agent && row.goatFlowVersion === targetVersion,
    ),
  );
  if (!hasReceipt || history.staleReceiptAgents.includes(agent)) {
    throw new Error(`No verified ${targetVersion} receipt for ${agent}.`);
  }
}

/** Installer lines the user needs to see: files it kept, and project lines that still call a removed path. */
const FOLLOW_UP_LINE =
  /\(kept[: ]|^Project files that still call |^ {2}.+:\d+: .+ → /u;

/**
 * Install the reviewed agents, or rebuild only their receipts when the installed files already match.
 * The saved project version must stay at its previous value until all receipts are verified and the indexes are rebuilt.
 *
 * @param review - the upgrade rechecked while holding the destination claims
 * @param completed - collects verified agents so a later failure can report partial progress
 * @param retained - collects unique notices about kept local files and project lines that call a removed path
 * @param registrationTracker - captures registration changes during a full install for the upgrade's verification record
 * @throws Error if installation, receipt verification, index generation or the final version write fails
 */
function installReviewedAgents(
  review: UpgradeReview,
  completed: string[],
  retained: string[],
  registrationTracker?: HookRegistrationTracker,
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
        ...(registrationTracker ? { registrationTracker } : {}),
        retirementPaths: files
          .filter((file) => file.action === "remove")
          .map((file) => file.path),
        reviewedRuntimePaths: review.preview.attention
          .filter((item) => item.kind === "edited-retired-hook")
          .flatMap((item) => (item.path ? [item.path] : [])),
        output: (line) => {
          if (FOLLOW_UP_LINE.test(line) && !retained.includes(line.trim()))
            retained.push(line.trim());
        },
        diagnostic: () => {},
      });
    verifyUpgradedAgentReceipt(projectPath, agent, targetVersion);
    completed.push(agent);
  }
  // Old hooks shared by two agents are kept or removed during the last install. Move that line above the first agent's list of project lines.
  retained.sort(
    (a, b) => Number(b.includes("(kept")) - Number(a.includes("(kept")),
  );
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
 * Install the reviewed agents, unless moving legacy state folders was the whole upgrade.
 * A project that reads as current after the move has nothing left to install, and its review no longer has content to recheck.
 *
 * @param options - project selection
 * @param review - confirmed review taken before the legacy state folders moved
 * @param moved - whether this run moved a legacy state folder
 * @param completed - receives each agent whose files were verified
 * @param retained - receives notes about kept local files and project lines that call a removed path
 * @throws PathWriteClaimError if a destination cannot be claimed
 * @throws CLIError if the review changed, an installation is incomplete or cleanup failed
 */
function installUnlessMoveFinished(
  options: ParsedCLI,
  review: UpgradeReview,
  moved: boolean,
  completed: string[],
  retained: string[],
  registrationTracker: HookRegistrationTracker,
): void {
  if (moved && reviewUpgrade(options).preview.verdict === "current") return;
  underUpgradeClaims(options, review, (current) => {
    const receiptsOnly = onlyRepairsInstallReceipts(current.preview);
    if (!receiptsOnly) {
      // Deduplicate shared provider hook configs across enrolled agents before any nested install writes.
      for (const install of current.installs) {
        const hookConfig = getAgentProfile(install.agent).hookConfigFile;
        if (hookConfig) {
          registrationTracker.captureBefore(
            current.preview.projectPath,
            hookConfig,
          );
        }
        for (const file of install.files) {
          registrationTracker.captureBefore(
            current.preview.projectPath,
            file.path,
          );
        }
      }
    }
    try {
      installReviewedAgents(
        current,
        completed,
        retained,
        receiptsOnly ? undefined : registrationTracker,
      );
    } finally {
      // Freeze post-upgrade observations while write claims are still held.
      if (!receiptsOnly) {
        registrationTracker.freezeAfter(current.preview.projectPath);
      }
    }
  });
}

/** Say what the upgrade did: an install names the verified agents, a move-only upgrade says no file was installed. */
function completionMessage(version: string, completed: string[]): string {
  // Either legacy folder can be the one that moved, so the message names the folders the way the review question does.
  return completed.length
    ? `Installed goat-flow ${version}. Verified files for ${completed.join(", ")}. Provider verification is separate.`
    : `Moved the legacy state folders. The goat-flow ${version} files were already current.`;
}

/** Format a partial or failed upgrade error so retry guidance names verified and remaining agents. */
function buildUpgradeFailureError(
  projectPath: string,
  agents: UpgradePreview["agents"],
  completed: readonly string[],
  retained: readonly string[],
  error: unknown,
): CLIError {
  // Earlier agents may already have written files. Keep their verified receipts and request a new review of the remaining work.
  const incomplete = agents
    .filter((item) => !completed.includes(item.agent))
    .map((item) => item.agent);
  return new CLIError(
    [
      `Review and retry with ${pinnedGoatFlowCommand(`upgrade ${quoteManagedInstallProjectArgument(projectPath)}`)}.`,
      error instanceof Error ? error.message : String(error),
      `Verified files: ${completed.join(", ") || "none"}. Incomplete: ${incomplete.join(", ") || "check project version"}.`,
      ...retained,
    ].join("\n"),
    1,
  );
}

/**
 * Verify the post-upgrade preview reads current; throws naming the first remaining change otherwise.
 *
 * @throws {Error} when the post-upgrade preview still reports remaining changes or attention items
 */
function assertPostUpgradeCurrent(after: UpgradePreview): void {
  if (after.verdict === "current") return;
  const remaining =
    after.attention[0]?.message ??
    after.changes.find((file) => file.action !== "regenerate")?.path ??
    "check install records";
  throw new Error(`Remaining changes: ${remaining}`);
}

/** Emit one best-effort upgrade registration record after claims settle when registration work was admitted. */
function finalizeUpgradeRegistration(
  registrationTracker: HookRegistrationTracker,
  projectPath: string,
  confirmed: string,
  failed: boolean,
  registrationContext?: HookRegistrationContext,
): void {
  if (!registrationTracker.hasTrackedFiles()) return;
  const recordOptions: Parameters<
    HookRegistrationTracker["finalizeAndRecord"]
  >[1] = {
    actor: registrationContext?.actor ?? "cli",
    entryPoint: registrationContext?.entryPoint ?? "upgrade-cli",
    action: "upgrade",
    failed,
    reviewIdentity: confirmed,
  };
  if (registrationContext?.onWarning) {
    recordOptions.onWarning = registrationContext.onWarning;
  }
  registrationTracker.finalizeAndRecord(projectPath, recordOptions);
}

/**
 * Apply the confirmed review and check that a second preview has no outstanding work.
 *
 * @param options - project selection
 * @param confirmed - review ID explicitly confirmed for this invocation
 * @param registrationContext - caller-derived actor, entry point, and warning sink for local event history
 * @returns release, verified installations and any notes about kept files or outdated project lines
 * @throws CLIError on a stale confirmation, active claim or incomplete installation
 */
export function applyUpgrade(
  options: ParsedCLI,
  confirmed: string,
  registrationContext?: HookRegistrationContext,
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
  const registrationTracker = new HookRegistrationTracker();
  let thrown: CLIError | null = null;
  let successResult: {
    version: string;
    completed: string[];
    retained: string[];
    agents: UpgradePreview["agents"];
    message: string;
  } | null = null;
  try {
    // The old claim namespace must be empty and moved before the current writer can claim paths.
    const moved = migrateLegacyLocalState(projectPath, () => {
      if (savedVersion !== targetVersion)
        stageLegacyInstallBackup(projectPath, savedVersion);
    });
    installUnlessMoveFinished(
      options,
      review,
      moved,
      completed,
      retained,
      registrationTracker,
    );
    // A receipt verifies one agent's files. Only a fresh project preview also checks shared settings and pending migrations.
    const after = reviewUpgrade(options).preview;
    assertPostUpgradeCurrent(after);
    successResult = {
      version: targetVersion,
      completed,
      retained,
      agents: after.agents,
      message: completionMessage(targetVersion, completed),
    };
  } catch (error) {
    thrown = buildUpgradeFailureError(
      projectPath,
      agents,
      completed,
      retained,
      error,
    );
  }
  // Emit one non-fatal history record after claims settle; move-only and receipts-only upgrades emit zero events.
  finalizeUpgradeRegistration(
    registrationTracker,
    projectPath,
    confirmed,
    thrown !== null,
    registrationContext,
  );
  if (thrown) throw thrown;
  if (!successResult) {
    throw new CLIError("Upgrade did not produce a verified result.", 1);
  }
  return successResult;
}
