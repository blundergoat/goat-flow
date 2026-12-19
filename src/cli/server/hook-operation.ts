/**
 * Protects files when a user selects Sync or changes a hook on the Hooks page or CLI.
 *
 * Preparation captures the complete change before asking about replacement or acquiring shared write claims.
 * Apply holds the claims through verification and records which paths changed if the operation fails.
 */
import { createHash } from "node:crypto";
import { chmodSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import {
  policyOwnershipFiles,
  parsePolicyChoices,
  policyUpgradeReview,
  type PolicyUpgradeReview,
} from "../../../workflow/hooks/hook-policy-state.cjs";
import { getTemplatePath } from "../paths.js";
import { loadManifest } from "../manifest/manifest.js";
import {
  inspectRuntimeRetirement,
  removeRetiredRuntimeFile,
} from "../installer/retired-runtime.js";
import { pinnedGoatFlowCommand } from "../advised-command.js";
import { pathWriteClaimInspectCommand } from "../claims-command.js";
import { AUDIT_VERSION } from "../constants.js";
import {
  prepareManagedInstallStateForApply,
  readManagedSetupV2Baseline,
  recordManagedHookAfterVerification,
} from "../managed-setup-preview.js";
import {
  acquirePathWriteClaims,
  PathWriteClaimError,
  readPathWriteTargetIdentity,
  releasePathWriteClaims,
  type PathWriteClaimReleaseResult,
  type PathWriteTargetIdentity,
} from "../path-write-claim.js";
import { KNOWN_AGENT_IDS } from "../types.js";
import { projectIsAheadOfCli } from "../version-compare.js";
import {
  HookRegistrationTracker,
  type HookRegistrationContext,
} from "../evidence/hook-registration.js";
import type { HookRegistrationAction } from "../evidence/hook-registration-schema.js";
import {
  HookManagedInstallationError,
  type HookChangeFailure,
  type HookReplacementConflict,
} from "./hook-managed-installation.js";
import { writeFileAtomic } from "./safe-exec.js";

/** The user's action; a toggle binds its selected hook and desired choice to the review. */
export type HookChangeIntent =
  { kind: "sync" } | { kind: "toggle"; hookId: string; enabled: boolean };

/** Separate consent for the exact policy and replacement review; absent fields grant neither approval. */
export interface HookReplacementConfirmation {
  replace?: boolean;
  acceptPolicyChange?: boolean;
  confirmationIdentity?: string;
}

/** One captured destination; an absent replacement means inspect and claim without changing it. */
interface HookDestination {
  path: string;
  originalIdentity: PathWriteTargetIdentity;
  originalText: string | null;
  originalMode: number;
  replacement?: string | null;
  replacementMode?: number;
  officialHash?: string;
  hookIds: Set<string>;
  priority: number;
}

const STATE_DIRECTORY = ".goat-flow/state/install/";
const STATE_PATHS = [
  `${STATE_DIRECTORY}managed.json`,
  ...KNOWN_AGENT_IDS.map((agent) => `${STATE_DIRECTORY}${agent}.json`),
];

/**
 * Hash exact captured or incoming bytes so a later request cannot silently change the user's reviewed replacement.
 */
function contentHash(content: string | Uint8Array): string {
  return createHash("sha256").update(content).digest("hex");
}

/** Compare captured existence and bytes; an absent file cannot match a file created since review. */
function sameIdentity(
  left: PathWriteTargetIdentity,
  right: PathWriteTargetIdentity,
): boolean {
  // A user may create or delete a hook after opening confirmation, which requires a fresh review.
  if (left.state === "missing" || right.state === "missing")
    return left.state === right.state;
  return left.sha256 === right.sha256;
}

/** Compare the permissions the operating system supports; Windows chmod controls writability, while POSIX also controls execution. */
function samePermissions(actualMode: number, expectedMode: number): boolean {
  const permissionMask = process.platform === "win32" ? 0o200 : 0o777;
  return (actualMode & permissionMask) === (expectedMode & permissionMask);
}

/**
 * Explain failed claim cleanup with read-only inspection commands for the selected project.
 * Use when Sync leaves claims behind; inspection never treats a claim as abandoned or removes it.
 *
 * @param projectPath - physical project root captured before claim acquisition
 * @param message - original refusal or completed-write message retained beside recovery guidance
 *
 * @param unreleased - nonempty cleanup failures whose targets need inspection
 * @param changedPaths - files already changed; empty means no hook destination changed
 *
 * @returns a failed operation with one quoted inspection command per affected target
 */
function hookClaimReleaseFailure(
  projectPath: string,
  message: string,
  unreleased: PathWriteClaimReleaseResult[],
  changedPaths: string[],
): HookManagedInstallationError {
  const paths = unreleased.map((result) => result.targetPath);
  return new HookManagedInstallationError(
    `${message} Some write claims could not be released; inspect them before retrying.`,
    500,
    {
      code: "hook-claim-release-failed",
      paths,
      hookIds: [],
      replacementAvailable: false,
      changedPaths,
      recovery: [
        "Inspect these write claims before retrying:",
        ...paths.map((path) => pathWriteClaimInspectCommand(projectPath, path)),
      ].join("\n"),
    },
  );
}

/** Translate unsafe paths and competing writes into a repairable refusal without exposing file contents. */
function refusedHookChange(error: unknown): HookManagedInstallationError {
  // A structured hook conflict already explains the decision the user can make.
  if (error instanceof HookManagedInstallationError) {
    return error.details
      ? error
      : new HookManagedInstallationError(error.message, error.statusCode, {
          code: "hook-change-refused",
          paths: [],
          hookIds: [],
          replacementAvailable: false,
        });
  }
  // Another installer or a linked destination must stop Sync before it changes a project file.
  if (error instanceof PathWriteClaimError) {
    return new HookManagedInstallationError(error.message, 409, {
      code: "hook-change-refused",
      paths: [error.targetPath],
      hookIds: [],
      replacementAvailable: false,
    });
  }
  return new HookManagedInstallationError(
    "Hook changes could not be prepared. Repair the project hook configuration and install-state evidence, then retry.",
    409,
    {
      code: "hook-change-refused",
      paths: [],
      hookIds: [],
      replacementAvailable: false,
    },
  );
}

/**
 * Holds the exact files and choices behind one Sync or Enable/Disable request.
 *
 * The registrar prepares this plan entirely in memory so a late invalid file cannot follow an earlier write.
 * Missing history permits identical or missing official files; differing files require a matching replacement review.
 */
export class PreparedHookChange {
  readonly projectPath: string;
  readonly destinations = new Map<string, HookDestination>();
  readonly baseline: ReturnType<typeof readManagedSetupV2Baseline>;
  private policyReview: PolicyUpgradeReview | null = null;
  private retainedRuntimePaths: string[] = [];
  private ownershipEvidence: {
    path: string;
    originalIdentity: string | null;
    incomingIdentity: string;
  }[] = [];

  /**
   * Capture the selected project's complete shared history before preparing any writes.
   * Every provider marker must participate in review identity; invalid history throws and requires install recovery.
   *
   * @param projectPath - selected project; missing or inaccessible roots refuse the action
   * @param intent - requested sync or explicit toggle, included in replacement confirmation
   * @throws {HookManagedInstallationError} when the shared install history is neither missing nor loaded
   */
  constructor(
    projectPath: string,
    readonly intent: HookChangeIntent,
  ) {
    this.projectPath = realpathSync(projectPath);
    // Every agent's marker matters even when the user is syncing a different provider.
    for (const path of STATE_PATHS) this.capture(path);
    this.baseline = readManagedSetupV2Baseline(this.projectPath);
    // A broken or interrupted history needs public-install recovery, never a replacement override.
    if (
      this.baseline.status !== "missing" &&
      this.baseline.status !== "loaded"
    ) {
      throw new HookManagedInstallationError(
        `${this.baseline.error ?? "Managed install history is unavailable."} Repair install-state evidence with ${pinnedGoatFlowCommand("install <project-path> --agent <id>")} before syncing hooks.`,
        409,
        {
          code: "hook-change-refused",
          paths: STATE_PATHS,
          hookIds: [],
          replacementAvailable: false,
        },
      );
    }
  }

  /**
   * Capture a safe file's bytes and permissions for the user's pending hook action.
   * Missing files remain create-only targets; an unsafe path, unreadable bytes or an intervening edit throws before apply.
   *
   * @param path - registry-derived project-relative destination; empty or escaping paths are rejected
   * @returns captured bytes and permissions; null text means no file currently exists
   * @throws {HookManagedInstallationError} when the file changed while sync was being prepared; unsafe or unreadable paths also throw
   */
  private capture(path: string): HookDestination {
    const captured = this.destinations.get(path);
    // Several hooks share a runtime file, so they must share one original snapshot too.
    if (captured) return captured;
    const originalIdentity = readPathWriteTargetIdentity(
      this.projectPath,
      path,
    );
    const originalBytes =
      originalIdentity.state === "present"
        ? readFileSync(join(this.projectPath, path))
        : null;
    const originalText = originalBytes?.toString("utf-8") ?? null;
    // An editor save during preparation invalidates this snapshot before it can become replacement authority.
    if (
      originalBytes !== null &&
      (originalIdentity.state !== "present" ||
        contentHash(originalBytes) !== originalIdentity.sha256)
    ) {
      throw new HookManagedInstallationError(
        `Hook file changed while preparing sync: ${path}. Retry to review its current bytes.`,
        409,
      );
    }
    const destination: HookDestination = {
      path,
      originalIdentity,
      originalText,
      originalMode:
        originalText === null
          ? 0o600
          : lstatSync(join(this.projectPath, path)).mode & 0o777,
      hookIds: new Set(),
      priority: 1,
    };
    this.destinations.set(path, destination);
    return destination;
  }

  /**
   * Read the prepared text so successive provider changes compose without rereading the project.
   * The first read of a path also captures it, so it is claimed and bound into the review identity even when nothing replaces it.
   *
   * @param path - admitted project-relative config or hook path
   * @returns latest prepared text; null means missing or scheduled for removal
   * @throws {HookManagedInstallationError} when the file changes during its first capture; unsafe or unreadable paths also throw
   */
  readText(path: string): string | null {
    const destination = this.capture(path);
    return destination.replacement === undefined
      ? destination.originalText
      : destination.replacement;
  }

  /**
   * Queue a complete config or ignore file; no disk change occurs during preparation.
   *
   * @param path - registry-derived destination
   *
   * @param text - complete replacement; an empty string intentionally keeps an empty file
   * @param priority - lower values publish first; provider registrations precede runnable files
   */
  replaceText(path: string, text: string, priority = 1): void {
    const destination = this.capture(path);
    destination.replacement = text;
    destination.priority = priority;
  }

  /**
   * Queue bundled bytes for an enabled hook, or fill missing dependencies for a disabled hook.
   * Existing disabled-only files stay untouched; a newer installed version throws even when replacement was approved.
   *
   * @param path - managed hook destination
   * @param text - exact bundled script bytes decoded as UTF-8
   *
   * @param hookIds - every hook sharing the file, in any order; the user's replacement list shows them in a stable sorted order
   * @param isEnabled - an enabled owner requires current bytes; false only fills a missing file
   * @throws {HookManagedInstallationError} when the installed hook is newer than this CLI
   */
  copyOfficial(
    path: string,
    text: string,
    hookIds: readonly string[],
    isEnabled: boolean,
  ): void {
    const destination = this.capture(path);
    // Shared repair affects every owning row, including a sibling the user did not toggle.
    for (const hookId of hookIds) destination.hookIds.add(hookId);
    // Disabling removes execution authority while preserving the user's existing inert edits.
    if (!isEnabled && destination.originalText !== null) return;
    const installedVersion = destination.originalText?.match(
      /goat-flow-hook-version:\s*([0-9]+\.[0-9]+\.[0-9]+)/u,
    )?.[1];
    // An older CLI must never downgrade a newer guard, even after the user confirms replacement.
    if (
      installedVersion &&
      projectIsAheadOfCli(installedVersion, AUDIT_VERSION)
    ) {
      throw new HookManagedInstallationError(
        `Refusing to overwrite ${path}: the installed hook is newer than this CLI (${AUDIT_VERSION}). Re-run with a matching goat-flow release.`,
        409,
        {
          code: "hook-change-refused",
          paths: [path],
          hookIds: [...destination.hookIds].sort(),
          replacementAvailable: false,
        },
      );
    }
    destination.replacement = text;
    destination.officialHash = contentHash(text);
    destination.replacementMode = 0o755;
    destination.priority = 2;
  }

  /**
   * Queue a retired file for removal after the new hooks are in place.
   * Invariant: the file must still match a recorded hash, which can come from a compatible older agent record.
   *
   * @param path - one registry-owned retired file; missing files remain successful no-ops
   */
  removeOwned(path: string): void {
    const expected = this.baseline.facade.expectedHashes.get(path);
    if (!expected) return;
    const destination = this.capture(path);
    if (
      destination.originalIdentity.state !== "present" ||
      destination.originalIdentity.sha256 !== expected
    )
      return;
    destination.replacement = null;
    destination.priority = 3;
  }

  /** Return stable ordering so equivalent Sync reviews produce the same confirmation identity. */
  sortedDestinations(): HookDestination[] {
    return [...this.destinations.values()].sort((left, right) =>
      Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
    );
  }

  /**
   * Collect the policy choices, file hashes and retired dependencies that the user will review.
   * Invariant: disabled policy hooks still contribute their files to the review ID because Sync keeps those files installed.
   */
  preparePolicyReview(): void {
    if (this.intent.kind === "sync") {
      const retirement = inspectRuntimeRetirement(
        this.projectPath,
        this.baseline.facade.expectedHashes,
        new Set(Object.keys(loadManifest().file_ownership)),
      );
      // Sync replaces the registrations, but leaves edited or unrecorded runtime files on disk.
      this.retainedRuntimePaths = retirement
        .filter((file) => file.needsMigrationReview)
        .map((file) => file.path);
      for (const file of retirement) {
        this.capture(file.path);
        if (file.canRemove) this.removeOwned(file.path);
      }
    }
    const policyDestinations = this.sortedDestinations().filter(
      (file) =>
        file.hookIds.has("deny-dangerous") ||
        file.hookIds.has("deny-git-mutations"),
    );
    // An action affecting no policy hook cannot migrate GitHub protection in the selected project.
    if (policyDestinations.length === 0) return;
    const config = this.capture(".goat-flow/config.yaml");
    // A missing config uses enabled defaults; a prepared config records the choices the user is about to apply.
    const original = parsePolicyChoices(config.originalText ?? "");
    const requested = parsePolicyChoices(
      config.replacement ?? config.originalText ?? "",
    );
    // Disabled hooks retain their files, so capture their ownership too; null identity means a missing file cannot prove prior consent.
    this.ownershipEvidence = policyOwnershipFiles(
      getTemplatePath("workflow/hooks"),
      join(this.projectPath, ".goat-flow/hooks"),
    ).map((name) => {
      const file = this.capture(`.goat-flow/hooks/${name}`);
      return {
        path: file.path,
        originalIdentity:
          file.originalIdentity.state === "present"
            ? file.originalIdentity.sha256
            : null,
        incomingIdentity: contentHash(
          readFileSync(getTemplatePath(`workflow/hooks/${name}`)),
        ),
      };
    });
    const hasPolicyInstallation = this.sortedDestinations().some(
      (file) =>
        file.originalText !== null &&
        /\/(?:deny-dangerous|deny-git-mutations|guard-repository-writes)\.(?:sh|mjs)$/u.test(
          file.path,
        ),
    );
    this.policyReview = policyUpgradeReview(
      original,
      requested,
      hasPolicyInstallation,
      this.ownershipEvidence,
    );
  }

  /**
   * Bind the user's review to the project, action, complete destination set, permissions and incoming bundle.
   * Equivalent sorted evidence must yield the same identity; any relevant change requires a fresh review.
   */
  confirmationIdentity(): string {
    return contentHash(
      JSON.stringify({
        project: this.projectPath,
        version: AUDIT_VERSION,
        intent: this.intent,
        policyReview: this.policyReview,
        retainedRuntimePaths: this.retainedRuntimePaths,
        ownershipEvidence: this.ownershipEvidence,
        destinations: this.sortedDestinations().map((destination) => ({
          path: destination.path,
          original: destination.originalIdentity,
          mode: destination.originalMode,
          replacement:
            destination.replacement === undefined
              ? "preserve"
              : destination.replacement === null
                ? "remove"
                : contentHash(destination.replacement),
          officialHash: destination.officialHash,
          replacementMode: destination.replacementMode,
          hookIds: [...destination.hookIds].sort(),
          priority: destination.priority,
        })),
      }),
    );
  }

  /**
   * List bundled replacements that would discard differing local bytes without matching pristine history.
   * Missing or identical files need no review; absent baseline rows keep differing bytes unclassified, and hook IDs keep a stable order.
   */
  replacementConflicts(): HookReplacementConflict[] {
    return [
      ...this.sortedDestinations().flatMap((destination) => {
        // Missing and byte-identical files can be safely installed or adopted without a replacement prompt.
        if (
          !destination.officialHash ||
          destination.originalIdentity.state === "missing" ||
          destination.originalIdentity.sha256 === destination.officialHash
        )
          return [];
        const expectedHash = this.baseline.facade.expectedHashes.get(
          destination.path,
        );
        // A pristine prior package file can advance to this bundle without erasing a local edit.
        if (expectedHash === destination.originalIdentity.sha256) return [];
        return [
          {
            path: destination.path,
            hookIds: [...destination.hookIds].sort(),
            reason:
              expectedHash === undefined
                ? ("unclassified" as const)
                : ("diverged" as const),
          },
        ];
      }),
    ];
  }

  /**
   * Review registration switches and file replacements together. A policy change needs its own consent.
   * A supplied stale identity must also refuse when the current conflict list is empty, so old approval cannot authorize a new action.
   *
   * @param confirmation - reviewed identity and separate consent choices; empty means an ordinary safe request
   * @throws a structured conflict before any destination changes
   */
  assertReplacementApproved(confirmation: HookReplacementConfirmation): void {
    const identity = this.confirmationIdentity();
    const conflicts = this.replacementConflicts();
    // The CLI lists both kinds of changes. The dashboard uses conflicts alone to label files whose contents will be lost.
    const paths = [
      ...this.retainedRuntimePaths,
      ...conflicts.map((conflict) => conflict.path),
    ];
    const hasConfirmation =
      confirmation.replace !== undefined ||
      confirmation.acceptPolicyChange !== undefined ||
      confirmation.confirmationIdentity !== undefined;
    const doesReviewMatch = confirmation.confirmationIdentity === identity;
    // Reject a stale ID even if a local edit has since been reverted and there is nothing left to replace.
    if (
      (hasConfirmation && !doesReviewMatch) ||
      !this.hasRequiredConsent(confirmation, paths.length > 0, doesReviewMatch)
    ) {
      const isStale = hasConfirmation && !doesReviewMatch;
      throw new HookManagedInstallationError(
        isStale
          ? "Hook files or choices changed since review. Review the current files before trying again."
          : this.reviewMessage(conflicts),
        409,
        {
          code: this.reviewFailureCode(isStale),
          paths,
          hookIds: [
            ...new Set(conflicts.flatMap((conflict) => conflict.hookIds)),
          ].sort(),
          replacementAvailable: paths.length > 0,
          confirmationIdentity: identity,
          conflicts,
          ...(this.retainedRuntimePaths.length
            ? { retainedRuntimePaths: this.retainedRuntimePaths }
            : {}),
          ...(this.policyReview ? { policyReview: this.policyReview } : {}),
        },
      );
    }
  }

  /** Tell the Hooks page whether to discard stale approval or request the missing policy or replacement decision. */
  private reviewFailureCode(isStale: boolean): HookChangeFailure["code"] {
    // A file or choice changed since review, so neither prior checkbox authorizes the new operation.
    if (isStale) return "hook-review-stale";
    return this.policyReview
      ? "hook-policy-review-required"
      : "hook-replacement-required";
  }

  /** Matching identity and independent consent are required for each kind of review. */
  private hasRequiredConsent(
    confirmation: HookReplacementConfirmation,
    needsReplacementReview: boolean,
    doesReviewMatch: boolean,
  ): boolean {
    // A policy decision alone cannot replace a registration that still uses a local runtime.
    if (
      needsReplacementReview &&
      (!doesReviewMatch || confirmation.replace !== true)
    )
      return false;
    // Accepting file replacement alone cannot approve a change in which switch controls GitHub writes.
    if (
      this.policyReview &&
      (!doesReviewMatch || confirmation.acceptPolicyChange !== true)
    )
      return false;
    return true;
  }

  /** Tell the user which files stay on disk and which changes require separate approval on the Hooks page. */
  private reviewMessage(conflicts: HookReplacementConflict[]): string {
    if (this.retainedRuntimePaths.length)
      return `Sync keeps these files but stops running the retired hooks: ${this.retainedRuntimePaths.join(", ")}. Use the dashboard Hooks page to review and explicitly replace the old registrations${conflicts.length ? " and the listed conflicting files" : ""}.${this.policyReview ? " Review the GitHub policy change separately." : ""}`;
    // A policy change needs the dashboard comparison even when every installed file is pristine.
    if (this.policyReview)
      return "Review the GitHub policy change and any file replacements separately on the newer dashboard Hooks page before retrying. CLI and installer force options cannot approve this review.";
    return `Refusing to sync ${conflicts.every((conflict) => conflict.reason === "diverged") ? "diverged" : "unclassified or diverged"} managed hook files. Use the dashboard Hooks page to review and explicitly replace them with official files.`;
  }

  /**
   * List changed destinations after a failed hook action, including partial history bootstrap.
   * Unreadable targets are included for inspection; the catch swallows filesystem errors so recovery can still identify their paths.
   */
  changedPaths(): string[] {
    return this.sortedDestinations()
      .filter((destination) => {
        try {
          const current = readPathWriteTargetIdentity(
            this.projectPath,
            destination.path,
          );
          return (
            !sameIdentity(current, destination.originalIdentity) ||
            (current.state === "present" &&
              (lstatSync(join(this.projectPath, destination.path)).mode &
                0o777) !==
                destination.originalMode)
          );
        } catch {
          // A removed parent or unreadable file after Sync began needs inspection, so include its path in recovery.
          return true;
        }
      })
      .map((destination) => destination.path);
  }

  /**
   * Apply the reviewed files under claims in a stable destination order, then publish only verified hook dependencies.
   * An I/O or publication failure throws a structured error with the changed paths and repair steps.
   *
   * @throws {HookManagedInstallationError} when a write or publication fails; it lists the changed paths and repair steps
   */
  apply(tracker?: HookRegistrationTracker): void {
    const officialFiles = this.sortedDestinations().flatMap((destination) =>
      destination.officialHash
        ? [{ path: destination.path, expectedSha256: destination.officialHash }]
        : [],
    );
    let phase = "preparing install-state";
    try {
      // First sync may need legacy cutover; already-valid v2 markers are not rewritten.
      if (officialFiles.length > 0 && this.baseline.facade.source !== "v2")
        prepareManagedInstallStateForApply(this.projectPath);
      const stateIdentities = STATE_PATHS.map((path) => ({
        path,
        identity: readPathWriteTargetIdentity(this.projectPath, path),
      }));
      phase = "applying hook files";
      const ordered = this.sortedDestinations().sort(
        (left, right) => left.priority - right.priority,
      );
      // Provider registrations become safe before narrower runtime policies can replace older scripts.
      for (const destination of ordered)
        this.applyDestination(destination, tracker);
      phase = "verifying hook files";
      // Every queued file must match its prepared result before any successful history is published.
      for (const destination of ordered) this.verifyDestination(destination);
      phase = "recording verified hook history";
      // A changed marker or baseline must be repaired before Sync can publish history over it.
      for (const state of stateIdentities) {
        // An external edit to install history during apply must block publication of a new verified baseline.
        if (
          !sameIdentity(
            state.identity,
            readPathWriteTargetIdentity(this.projectPath, state.path),
          )
        ) {
          throw new Error("Install-state changed during hook apply.");
        }
      }
      // A disable that preserves all existing files has no new official bytes to record.
      if (officialFiles.length > 0)
        recordManagedHookAfterVerification(this.projectPath, officialFiles);
    } catch {
      // A read-only directory or failed atomic rename can leave earlier files applied; retain that evidence for retry.
      const changedPaths = this.changedPaths();
      throw new HookManagedInstallationError(
        `Hook changes failed while ${phase}. ${changedPaths.length > 0 ? "Some files changed; inspect the listed paths." : "No admitted destination changes were detected."} Repair the filesystem or install-state problem, then retry Sync.`,
        500,
        {
          code: "hook-apply-failed",
          paths: changedPaths,
          hookIds: [],
          replacementAvailable: false,
          changedPaths,
          recovery: `Inspect changed paths. Repair filesystem access; use ${pinnedGoatFlowCommand("install <project-path> --agent <id>")} for incomplete cutover, then retry hook sync.`,
        },
      );
    }
  }

  /**
   * Publish one queued file while its original identity still matches the selected project.
   * An intervening edit or filesystem failure throws so the caller reports a partial operation instead of success.
   * A retired file is removed only through the hash the resolved baseline records for it, the same removal contract the review checked.
   *
   * @throws {Error} when the destination changed since it was captured, or a retired runtime file is still referenced or cannot be kept
   * @throws {SafeFileWriteRejection} when the write path is outside the project; write errors are rethrown
   */
  private applyDestination(
    destination: HookDestination,
    tracker?: HookRegistrationTracker,
  ): void {
    // Read-only evidence and state checkpoints have no ordinary file replacement.
    if (destination.replacement === undefined) return;
    const current = readPathWriteTargetIdentity(
      this.projectPath,
      destination.path,
    );
    // An external save after admission must not be silently replaced by the queued bytes.
    if (!sameIdentity(current, destination.originalIdentity))
      throw new Error("Hook destination changed during apply.");
    const absolutePath = join(this.projectPath, destination.path);
    // Retired files are removed by exact name; other errors remain visible as partial apply.
    if (destination.replacement === null) {
      // An already absent retired file needs no deletion during the user's retry.
      if (current.state === "present")
        removeRetiredRuntimeFile(this.projectPath, {
          path: destination.path,
          expectedSha256:
            this.baseline.facade.expectedHashes.get(destination.path) ?? null,
          canRemove: true,
          needsMigrationReview: false,
        });
      return;
    }
    const mode = destination.replacementMode ?? destination.originalMode;
    // A healthy Sync keeps identical bytes and permissions in place.
    if (this.destinationAlreadyCurrent(current, destination, mode)) return;
    this.writeTrackedDestination(absolutePath, destination, mode, tracker);
    // A restrictive user umask must not leave the newly synced launcher without its required executable permissions.
    chmodSync(absolutePath, mode);
  }

  /** Return whether an existing destination already holds identical bytes and permissions. */
  private destinationAlreadyCurrent(
    current: PathWriteTargetIdentity,
    destination: HookDestination,
    mode: number,
  ): boolean {
    return (
      typeof destination.replacement === "string" &&
      current.state === "present" &&
      current.sha256 === contentHash(destination.replacement) &&
      samePermissions(mode, destination.originalMode)
    );
  }

  /**
   * Publish one replacement file atomically and immediately mark the registration write before later steps can fail.
   *
   * @throws {Error} when atomic file replacement fails; marks the tracked write uncertain before rethrowing
   */
  private writeTrackedDestination(
    absolutePath: string,
    destination: HookDestination,
    mode: number,
    tracker?: HookRegistrationTracker,
  ): void {
    if (typeof destination.replacement !== "string") return;
    try {
      writeFileAtomic(
        absolutePath,
        destination.replacement,
        this.projectPath,
        mode,
      );
    } catch (error) {
      tracker?.markWriteUncertain(destination.path);
      throw error;
    }
    // Mark the write immediately after atomic publish, before permissions or verification can throw, without ever aborting the write.
    tracker?.recordCompletedWrite(
      this.projectPath,
      destination.path,
      destination.replacement,
    );
  }

  /**
   * Check that the selected project's file now has the prepared bytes and permissions, or is absent after removal.
   * A mismatch throws before hook-history publication can claim the change succeeded.
   *
   * @throws {Error} when the file's bytes or permissions do not match the prepared result
   */
  private verifyDestination(destination: HookDestination): void {
    // Captured choices and canonical-state snapshots are checked separately from copied files.
    if (destination.replacement === undefined) return;
    const expected: PathWriteTargetIdentity =
      destination.replacement === null
        ? { state: "missing" }
        : { state: "present", sha256: contentHash(destination.replacement) };
    // A failed copy or newly changed file cannot count as a verified hook installation.
    const current = readPathWriteTargetIdentity(
      this.projectPath,
      destination.path,
    );
    const expectedMode =
      destination.replacementMode ?? destination.originalMode;
    // Correct bytes without executable permissions still leave the user's hook unable to run.
    const permissionsMatch =
      current.state === "missing" ||
      samePermissions(
        lstatSync(join(this.projectPath, destination.path)).mode,
        expectedMode,
      );
    // A changed byte or permission result means Sync cannot report this file as successfully repaired.
    if (!sameIdentity(expected, current) || !permissionsMatch) {
      throw new Error("Prepared hook result could not be verified.");
    }
  }
}

/**
 * Claim every reviewed destination before Sync writes, retaining the selected root for recovery if partial acquisition cannot unwind.
 * Throws the original admission failure unless cleanup itself needs the user's inspection.
 *
 * @param change - complete reviewed destination inventory for one selected project
 * @returns held claims to release after verification; acquisition failure never returns a partial batch
 * @throws the original claim admission error, or a release-failure error naming the claims that could not be released
 */
function acquireHookChangeClaims(change: PreparedHookChange) {
  try {
    return acquirePathWriteClaims(
      change.projectPath,
      change.sortedDestinations().map((destination) => ({
        targetPath: destination.path,
        expectedIdentity: destination.originalIdentity,
      })),
    );
  } catch (error) {
    // A competing installer can refuse admission after earlier claims were created; denied deletion then leaves those claims to inspect.
    if (error instanceof PathWriteClaimError) {
      const unreleased = error.cleanupResults.filter(
        (result) => result.status !== "released",
      );
      // No hook files changed during admission, but failed cleanup still blocks the user's next attempt.
      if (unreleased.length > 0)
        throw hookClaimReleaseFailure(
          change.projectPath,
          error.message,
          unreleased,
          [],
        );
    }
    throw error;
  }
}

/** Map a hook change intent to the bounded registration action name. */
function registrationActionForIntent(
  intent: PreparedHookChange["intent"],
): HookRegistrationAction {
  if (intent.kind === "sync") return "sync";
  return intent.enabled ? "enable" : "disable";
}

/** Capture only existing or queued provider hook configs after claim-held revalidation succeeds. */
function captureAdmittedRegistrationFiles(
  admitted: PreparedHookChange,
  tracker: HookRegistrationTracker,
): void {
  // Skip uninstalled providers that are neither present on disk nor queued for write/removal.
  for (const destination of admitted.sortedDestinations()) {
    if (
      destination.originalIdentity.state !== "missing" ||
      destination.replacement !== undefined
    ) {
      tracker.captureBefore(admitted.projectPath, destination.path);
    }
  }
}

/** Finalize one hook-operation tracker with caller-derived attribution after verification and claim release settle. */
function finalizeHookChangeRegistration(
  tracker: HookRegistrationTracker,
  reviewed: PreparedHookChange,
  confirmation: HookReplacementConfirmation,
  failed: boolean,
  registrationContext?: HookRegistrationContext,
): void {
  const options: Parameters<HookRegistrationTracker["finalizeAndRecord"]>[1] = {
    actor: registrationContext?.actor ?? "cli",
    entryPoint: registrationContext?.entryPoint ?? "registrar",
    action: registrationActionForIntent(reviewed.intent),
    failed,
  };
  if (reviewed.intent.kind === "toggle")
    options.hookId = reviewed.intent.hookId;
  if (confirmation.confirmationIdentity) {
    options.reviewIdentity = confirmation.confirmationIdentity;
  }
  if (registrationContext?.onWarning) {
    options.onWarning = registrationContext.onWarning;
  }
  tracker.finalizeAndRecord(reviewed.projectPath, options);
}

/**
 * Rebuild and revalidate the reviewed change under held claims before any destination mutates.
 *
 * @throws {HookManagedInstallationError} when files or choices changed during admission or consent is missing
 */
function revalidateAdmittedHookChange(
  prepare: () => PreparedHookChange,
  reviewed: PreparedHookChange,
  confirmation: HookReplacementConfirmation,
): PreparedHookChange {
  const admitted = prepare();
  admitted.preparePolicyReview();
  // Rebuilding under claims catches changed choices, provider selection, or package bytes before apply.
  if (admitted.confirmationIdentity() !== reviewed.confirmationIdentity()) {
    throw new HookManagedInstallationError(
      "Hook files or choices changed during admission. Retry to review current files.",
      409,
      {
        code: "hook-review-stale",
        paths: [],
        hookIds: [],
        replacementAvailable: false,
      },
    );
  }
  admitted.assertReplacementApproved(confirmation);
  return admitted;
}

/**
 * Run Sync or a toggle under the same cooperative write claims as public install.
 * Rebuild under claims before writing; a failure throws with its repair details, including any claims that could not be released.
 *
 * @param prepare - server-owned inventory builder, rerun under claims before any destination write
 * @param confirmation - exact replacement approval; omitted for safe CLI or initial dashboard requests
 * @param registrationContext - caller-derived actor, entry point, and warning sink for local event history
 * @returns nothing; the change has been applied and its claims released once this returns
 * @throws {HookManagedInstallationError} when the change is refused, the reviewed files or choices changed during admission, or applying fails
 * @throws {Error} when a claim release names a batch this process did not acquire
 */
export function executeHookChange(
  prepare: () => PreparedHookChange,
  confirmation: HookReplacementConfirmation = {},
  registrationContext?: HookRegistrationContext,
): void {
  let reviewed: PreparedHookChange;
  let claims: ReturnType<typeof acquirePathWriteClaims>;
  try {
    reviewed = prepare();
    reviewed.preparePolicyReview();
    reviewed.assertReplacementApproved(confirmation);
    claims = acquireHookChangeClaims(reviewed);
  } catch (error) {
    // An invalid provider file or another active installer refuses before Sync reaches its first write.
    throw refusedHookChange(error);
  }
  const tracker = new HookRegistrationTracker();
  let failure: HookManagedInstallationError | undefined;
  try {
    const admitted = revalidateAdmittedHookChange(
      prepare,
      reviewed,
      confirmation,
    );
    captureAdmittedRegistrationFiles(admitted, tracker);
    admitted.apply(tracker);
  } catch (error) {
    // A late edit or I/O failure keeps its specific refusal or partial-change result for the user.
    failure = refusedHookChange(error);
  } finally {
    // Freeze post-operation observations before releasing write claims so concurrent edits afterward are excluded.
    if (tracker.hasTrackedFiles()) tracker.freezeAfter(reviewed.projectPath);
    const unreleased = releasePathWriteClaims(claims).filter(
      (result) => result.status !== "released",
    );
    // Changed ownership must be reported; clearing another writer's marker would weaken the protection.
    if (unreleased.length > 0) {
      failure = hookClaimReleaseFailure(
        reviewed.projectPath,
        failure?.message ?? "Hook files were applied.",
        unreleased,
        reviewed.changedPaths(),
      );
    }
  }
  // Emit one non-fatal history record after verification and claim release settle.
  if (tracker.hasTrackedFiles()) {
    finalizeHookChangeRegistration(
      tracker,
      reviewed,
      confirmation,
      failure !== undefined,
      registrationContext,
    );
  }
  // Any failed admission, apply, or release keeps the dashboard from displaying a success toast.
  if (failure) throw failure;
}
