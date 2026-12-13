/**
 * Bind terminal, agent and dashboard confirmations to the project, package and proposed changes.
 * The public review ID includes any planned moves of local records.
 * The writer checks the content ID after those moves, when the paths can differ but the approved bytes must still match.
 */
import { createHash } from "node:crypto";
import { readdirSync, realpathSync, statSync } from "node:fs";
import { basename } from "node:path";
import {
  acquirePathWriteClaims,
  readPathWriteTargetIdentity,
  releasePathWriteClaims,
} from "./path-write-claim.js";
import { CLIError } from "./cli-error.js";
import type { ParsedCLI } from "./cli-types.js";
import { installStateRelativeDirectory } from "./local-state-migration.js";
import { loadManifest } from "./manifest/manifest.js";
import {
  readManagedTargetEvidence,
  hashFile,
} from "./managed-setup-write-set.js";
import { getTemplatePath } from "./paths.js";
import { buildUpgradePreview, type UpgradePreview } from "./upgrade-preview.js";

const INSTALL_STATE_PREFIX = ".goat-flow/state/install/";

/** The public review plus the install rows used to recheck it. */
export type UpgradeReview = ReturnType<typeof reviewUpgrade>;

/** The digest detects changed inputs. It cannot tell who answered the question. */
function digest(inputs: unknown): string {
  return createHash("sha256").update(JSON.stringify(inputs)).digest("hex");
}

/** Format a count for the confirmation question, keeping the type of file next to the count. */
function fileCount(count: number, label = "file"): string {
  return `${count} ${label}${count === 1 ? "" : "s"}`;
}

/**
 * Keep the confirmation and writer aligned on repairs that leave managed files untouched.
 *
 * @param preview - project changes under review
 * @returns true when only the current release's install records need regeneration
 */
export function onlyRepairsInstallReceipts(preview: UpgradePreview): boolean {
  // A state move adds a separate local-state row even if the only generated files are receipts.
  return (
    preview.savedVersion === preview.targetVersion &&
    preview.attention.length === 0 &&
    preview.localState.length === 1 &&
    preview.changes.length > 0 &&
    preview.changes.every(
      (file) =>
        file.action === "regenerate" &&
        file.path.startsWith(INSTALL_STATE_PREFIX),
    )
  );
}

/** Name the upgrades that leave every managed file alone: a receipt repair, a legacy folder move or both. Returns null for one that installs files. */
function recordsOnlyQuestion(
  preview: UpgradePreview,
  agents: string,
  project: string,
): string | null {
  const unchanged = `Version ${preview.targetVersion} and managed files stay unchanged.`;
  // Legacy folders move first, and apply then works from a review without those rows. Judge the repair by the rows that remain.
  const receipts = preview.localState.filter((row) =>
    row.startsWith(INSTALL_STATE_PREFIX),
  );
  if (onlyRepairsInstallReceipts({ ...preview, localState: receipts })) {
    // Any other row at an unchanged version is a legacy folder that moves, so the question names the move as well.
    const work =
      preview.localState.length > receipts.length
        ? "Move the legacy state folders and repair"
        : "Repair";
    return `${work} only the install receipts for ${agents} in ${project}? ${unchanged}`;
  }
  // With nothing to install or warn about, the only work left is moving legacy state folders.
  if (!preview.changes.length && !preview.attention.length)
    return `Move only the legacy state folders in ${project}? ${unchanged}`;
  return null;
}

/** Keep the question short even when hundreds of official files change. */
function buildConfirmationQuestion(preview: UpgradePreview): string {
  const agents = preview.agents.map(({ agent }) => agent).join(", ");
  const project = basename(preview.projectPath);
  const recordsOnly = recordsOnlyQuestion(preview, agents, project);
  if (recordsOnly) return recordsOnly;
  const edits = preview.attention.filter(
    (item) => item.kind === "edited-official-file",
  );
  const unverified = preview.attention.filter(
    (item) => item.kind === "unverified-replacement",
  ).length;
  const missing = preview.attention.filter(
    (item) => item.kind === "missing-official-file",
  ).length;
  const protections = preview.attention.some((item) =>
    ["policy-review", "guard-loss", "deny-rule"].includes(item.kind),
  );
  const warnings = [
    protections ? "updates protections" : "",
    preview.attention.some((item) => item.kind === "edited-retired-hook")
      ? "keeps local copies of retired hooks that will stop running"
      : "",
    edits.length
      ? `replaces ${fileCount(edits.length, "locally edited official file")}`
      : "",
    missing ? `restores ${fileCount(missing, "missing official file")}` : "",
    unverified
      ? `replaces ${fileCount(unverified)} without a verified baseline`
      : "",
  ].filter(Boolean);
  const summary = warnings.length
    ? ` This ${new Intl.ListFormat("en").format(warnings)}.`
    : "";
  const action =
    preview.savedVersion === preview.targetVersion
      ? `Repair ${project} at ${preview.targetVersion}`
      : `Upgrade ${project} from ${preview.savedVersion ?? "an unrecorded version"} to ${preview.targetVersion}`;
  return `${action} for ${agents}?${summary}`;
}

/**
 * Include kept and unchanged inputs so a local edit cannot disappear inside an unchanged action count.
 * Invariant: relocating identical legacy records leaves the content digest unchanged.
 *
 * @param options - selected project and command options
 * @returns the preview and its inputs. A null content ID means there is no upgrade the caller can confirm.
 */
export function reviewUpgrade(options: ParsedCLI) {
  const plan = buildUpgradePreview(options);
  const { preview, installs } = plan;
  const paths = [
    ...new Set(
      installs.flatMap((install) => install.files.map((file) => file.path)),
    ),
  ].sort();
  if (preview.verdict !== "approval-needed")
    return { ...plan, paths, contentId: null };
  const root = realpathSync(preview.projectPath);
  // Adjacent file IDs can round to the same JavaScript number. Keep every bit when identifying the selected directory.
  const { dev, ino } = statSync(root, { bigint: true });
  const records = installStateRelativeDirectory(root);
  const destinationInputs = paths.map((path) => {
    const source = path.startsWith(INSTALL_STATE_PREFIX)
      ? records + "/" + path.slice(INSTALL_STATE_PREFIX.length)
      : path;
    return [path, readManagedTargetEvidence(root, source)];
  });
  // Shared settings are merged, so their destination hashes alone cannot identify the source templates.
  const config = "workflow/hooks/agent-config";
  const templates = readdirSync(getTemplatePath(config))
    .filter((name) => /\.(?:json|toml)$/u.test(name))
    .sort()
    .map((name) => `${config}/${name}`);
  // A missing project-owned file has no installed hash. Bind the copy the user is about to receive.
  const ownership = loadManifest().file_ownership;
  const seeds = preview.changes.flatMap((file) => {
    const source = ownership[file.path]?.source;
    return file.action === "create" && file.ownership === "user-owned" && source
      ? [source]
      : [];
  });
  const packageInputs = [
    "package.json",
    "workflow/manifest.json",
    ...templates,
    ...seeds,
  ].map((path) => [path, hashFile(getTemplatePath(path))]);
  const contentId = digest({
    root,
    dev: dev.toString(),
    ino: ino.toString(),
    packageInputs,
    destinationInputs,
    project: preview.projectPath,
    from: preview.savedVersion,
    to: preview.targetVersion,
    agents: preview.agents,
    attention: preview.attention,
    policy: plan.policy,
    changes: preview.changes,
    kept: preview.kept,
    enable: plan.enable,
    // Relocation changes the physical state rows. The normalized inputs above cover their actual bytes.
    files: installs.map((install) =>
      install.files.filter(
        (file) => !file.path.startsWith(INSTALL_STATE_PREFIX),
      ),
    ),
  });
  preview.reviewId = digest([contentId, preview.localState]);
  preview.confirmationQuestion = buildConfirmationQuestion(preview);
  preview.nextSteps = [
    "In a terminal, review the changes and type Y to apply. Any other answer cancels.",
    `Coding agent: summarize the changes, explain protection changes and name the affected paths for local edits and replacements without a verified baseline. Ask the user once: ${preview.confirmationQuestion} Wait for an explicit yes, then rerun upgrade for this project with --confirm-upgrade ${preview.reviewId}. If the review changes, ask again.`,
    "You can also review and apply the project upgrade on the dashboard Hooks page.",
  ];
  return { ...plan, paths, contentId };
}

/**
 * Reject a stale or missing review ID before moving any records. The writer checks the content again under claims.
 *
 * @param review - the current project preview
 * @param confirmed - the ID returned by the caller
 * @returns normally only for the pending review
 * @throws CLIError if the review is missing, stale or no longer actionable
 */
export function requireCurrentReview(
  review: UpgradeReview,
  confirmed: string | null,
): void {
  if (
    !confirmed ||
    review.preview.verdict !== "approval-needed" ||
    review.preview.reviewId !== confirmed
  )
    throw new CLIError(
      "Review the upgrade again. The project, package or proposed changes differ from the confirmed review.",
      1,
    );
}

/**
 * Hold all destination claims until the synchronous writer finishes, including when the writer throws.
 *
 * @param options - project selection and current CLI options
 * @param review - freshly confirmed inputs before any authorized state relocation
 * @param apply - writer that must finish before releasing claims
 * @returns the writer's verified result
 * @throws PathWriteClaimError if a destination cannot be claimed
 * @throws CLIError if the review changed or cleanup failed. A cleanup failure includes the original error message.
 */
export function underUpgradeClaims<T>(
  options: ParsedCLI,
  review: UpgradeReview,
  apply: (current: UpgradeReview) => T,
): T {
  const project = options.projectPath;
  const claims = acquirePathWriteClaims(
    project,
    review.paths.map((targetPath) => ({
      targetPath,
      expectedIdentity: readPathWriteTargetIdentity(project, targetPath),
    })),
  );
  let originalErrorMessage = "";
  try {
    const current = reviewUpgrade(options);
    if (!review.contentId || current.contentId !== review.contentId)
      throw new CLIError(
        "Review the upgrade again. Files changed during admission.",
        1,
      );
    return apply(current);
  } catch (error) {
    // Keep the original diagnosis if releasing the claims also fails.
    originalErrorMessage =
      (error instanceof Error ? error.message : String(error)) + "\n";
    throw error;
  } finally {
    const unreleasedClaims = releasePathWriteClaims(claims).filter(
      (item) => item.status !== "released",
    );
    if (unreleasedClaims.length)
      throw new CLIError(
        originalErrorMessage +
          "Inspect unreleased upgrade claims before retrying: " +
          unreleasedClaims.map((item) => item.targetPath).join(", "),
        1,
      );
  }
}
