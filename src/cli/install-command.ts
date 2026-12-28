/**
 * Runs installation or explicit state-only recovery for the selected project.
 *
 * Normal installation previews changes, checks authority, runs the bundled installer and verifies its result.
 * State-only recovery relocates legacy bookkeeping while preserving installed files and policy choices.
 */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspectPolicyUpgrade } from "../../workflow/hooks/hook-policy-state.cjs";
import {
  backUpInstallState,
  migrateLegacyLocalState,
  stageLegacyInstallBackup,
} from "./local-state-migration.js";
import { readManagedInstallStateFacade } from "./managed-setup-state.js";

import { getAgentProfile, getAgentProfiles } from "./agents/registry.js";
import { classifyProjectState } from "./classify-state.js";
import { CLIError } from "./cli-error.js";
import { pathWriteClaimInspectCommand } from "./claims-command.js";
import type { ParsedCLI } from "./cli-types.js";
import { pinnedGoatFlowCommand } from "./advised-command.js";
import { HookRegistrationTracker } from "./evidence/hook-registration.js";
import { createFS } from "./facts/fs.js";
import {
  migrateClaudePermissions,
  retiresLegacyClaudeRules,
} from "./installer/claude-permissions.js";
import { applyInstaller, installerVersionBlocker } from "./installer/apply.js";
import {
  HARD_LINK_UNSUPPORTED_ADVICE,
  lacksHardLinkSupport,
} from "./installer/atomic-files.js";
import {
  missingHookToggles,
  removeRetiredReminder,
} from "./installer/config.js";
import {
  claudePermissionsNeedMigration,
  codexPermissionProfileNeedsMigration,
  hasDeprecatedCodexHooksFlag,
  permissionChangeLines,
  withRuleNames,
} from "./install-settings-preview.js";
import {
  emitInstallSummary,
  hookRegistrationEdit,
  observeInstallFileModes,
  observeInstallHookRegistrations,
  renderInstallSummary,
} from "./install-summary.js";
import {
  blocksManagedSetup,
  buildManagedSetupPreview,
  ManagedInstallStateRecordError,
  prepareManagedInstallStateForApply,
  recordManagedInstallAfterVerification,
  type ManagedSetupPreview,
} from "./managed-setup-preview.js";
import {
  settleManagedSetupPreview,
  type ManagedSetupAgentPath,
} from "./managed-setup-preview-summary.js";
import {
  isPreservedRetiredPath,
  managedSetupAdmissionFailure,
  managedSetupAuthorityWarnings,
} from "./managed-setup-admission.js";
import { quoteManagedInstallProjectArgument } from "./managed-install-evidence.js";
import type { ManagedSetupAuthority } from "./managed-setup-authority.js";
import { readManagedTargetEvidence } from "./managed-setup-write-set.js";
import {
  emitManagedSetupDryRun,
  validateManagedSetupRequest,
} from "./managed-setup-command.js";
import { getTemplatePath } from "./paths.js";
import {
  acquirePathWriteClaims,
  PathWriteClaimError,
  readPathWriteTargetIdentity,
  releasePathWriteClaims,
  type PathWriteClaimBatch,
  type PathWriteClaimReleaseResult,
} from "./path-write-claim.js";
import { emitIndexGenerationInstallResult } from "./learning-loop-index/command.js";
import {
  emitCommitGuidanceInstallResult,
  pendingCommitGuidanceMigrationInstructionPath,
} from "./prompt/commit-guidance.js";
import {
  deriveManagedHookDesiredState,
  readAgentHookState,
  retiredHookRegistrations,
} from "./server/agent-hook-writer.js";
import { readAllHookStates, type HookState } from "./server/hook-registrar.js";
import { listHookSpecs, type HookSpec } from "./server/hooks-registry.js";
import type { AgentId, AgentProfile } from "./types.js";

/**
 * Derive installer flags from the project's adoption state.
 * Swallows unreadable probes into no inferred flags; admission separately decides whether installation may proceed.
 */
function deriveInstallFlags(
  projectPath: string,
  agentId: string,
  options: ParsedCLI,
): string[] {
  try {
    const projectFS = createFS(projectPath);
    const state = classifyProjectState(projectFS, agentId);
    const flags: string[] = [];
    // Refreshing an older installation also records the current config version unless the user already requested that flag.
    if (!options.updateConfigVersion && state.state === "outdated") {
      flags.push("--update-config-version");
    }
    return flags;
  } catch {
    // An unreadable adoption marker supplies no inferred upgrade flags; the user's explicit options still reach setup.
    return [];
  }
}

/**
 * Check whether the saved version can be upgraded directly, needs an intermediate release or requires a newer CLI.
 *
 * @param projectPath - selected project root
 * @param agent - agent whose adoption state is classified
 * @returns refusal text, or null when this release may install over the saved version
 */
export function versionAdmissionBlocker(
  projectPath: string,
  agent: AgentId,
): string | null {
  const state = classifyProjectState(createFS(projectPath), agent);
  if (state.state === "v0.9")
    return "Installation refused: pre-1.0 skill layout needs an intermediate upgrade. Install goat-flow 1.18.0 first, then retry this version.";
  return state.action === "none"
    ? `Installation refused: ${state.details}`
    : installerVersionBlocker(projectPath);
}

/** Read version and policy blockers before migrations, claims or receipts can be written. */
function installAdmissionBlocker(
  projectPath: string,
  agent: AgentId,
): string | null {
  return (
    versionAdmissionBlocker(projectPath, agent) ??
    policyUpgradeBlocker(projectPath)
  );
}

/**
 * Read every authority the user supplied for this run.
 * Bare `--force` is kept as the alias for `--force-managed` so existing scripts keep working.
 *
 * @param options - parsed user choices; absent authority flags produce an authority that admits nothing
 * @returns the authority both the preview rows and the admission gate resolve against
 */
function readManagedSetupAuthority(options: ParsedCLI): ManagedSetupAuthority {
  return {
    shouldReplaceAllManagedConflicts:
      options.shouldForce || options.shouldForceManaged,
    namedPaths: options.forcePaths,
    shouldReplaceNamedUserOwned: options.shouldForceUserOwned,
  };
}

/**
 * Read one safe regular target file without following an already-observed unsafe destination.
 * Side effects: none; read and metadata errors are converted to a null result.
 *
 * @param projectPath - selected target root containing the relative path
 * @param relativePath - repository-relative file to inspect and read
 *
 * @returns file text, or null for absence, redirection, hard links, or read errors
 * @throws Never; filesystem failures are represented by null
 */
function readExistingTargetText(
  projectPath: string,
  relativePath: string,
): string | null {
  // An absent or unsafe target supplies no readable text for a proposed migration.
  if (readManagedTargetEvidence(projectPath, relativePath).status !== "regular")
    return null;
  try {
    return readFileSync(join(projectPath, relativePath), "utf-8");
  } catch {
    // A disappearing or newly unreadable target is classified again by admission before any write.
    return null;
  }
}

/** Read one target's config text; a first install has no migration source. */
function readTargetConfigText(projectPath: string): string | null {
  return readExistingTargetText(projectPath, ".goat-flow/config.yaml");
}

type HookRegistrationEdit = "restore" | "repair" | "remove";

/**
 * Return whether install keeps this provider registration, restoring or repairing it as needed, so the preview names only removals install makes.
 * The saved choice goes through the hook writer's rule, and a hook that scans folders also needs implicit or configured scan roots.
 */
function hookRegistrationIsAllowed(
  profile: AgentProfile,
  spec: HookSpec,
  hookState: HookState,
): boolean {
  // A disabled policy keeps its row so its launcher can read the off choice; other disabled hooks lose theirs.
  const isRegistered =
    deriveManagedHookDesiredState(profile, spec, hookState.enabled)
      .registrationTargets.length > 0;
  return (
    isRegistered &&
    (hookState.scanRoots === null ||
      hookState.scanRoots.status === "implicit" ||
      hookState.scanRoots.status === "configured")
  );
}

/** User-facing verbs for the three registration changes install can perform. */
const HOOK_REGISTRATION_EDIT_PREFIX: Record<HookRegistrationEdit, string> = {
  restore: "restore managed hook registrations",
  repair: "repair managed hook registrations",
  remove: "remove inactive managed hook registrations",
};

/**
 * Recognize an enrolled provider from its hook registrations even when its install receipt is missing.
 *
 * @param projectPath - selected project whose provider hook config is read
 * @param agent - provider to check; one without a hook config file is never enrolled this way
 * @returns true when any supported managed hook is registered for the provider, including a stale registration install would repair
 */
export function hasManagedProviderRegistration(
  projectPath: string,
  agent: AgentId,
): boolean {
  const profile = getAgentProfile(agent);
  if (retiredHookRegistrations(projectPath, profile).length > 0) return true;
  // Any supported managed hook establishes enrollment, including a stale registration that setup will repair.
  return listHookSpecs().some((spec) => {
    // Unsupported hooks have no expected entries and cannot prove that this provider was installed.
    if (spec.unsupportedAgents?.[agent] !== undefined) return false;
    const current = readAgentHookState(projectPath, profile, spec);
    return (
      current.installed ||
      (current.registrationIssue !== undefined &&
        current.registrationIssue !== "registration-missing")
    );
  });
}

/** Classify one hook's pending registration edit for the selected provider. */
function pendingHookRegistrationEdit(
  projectPath: string,
  agent: AgentId,
  profile: AgentProfile,
  hookStates: ReadonlyMap<string, HookState>,
  spec: HookSpec,
): HookRegistrationEdit | null {
  // An unsupported provider cannot receive this hook's registration.
  if (spec.unsupportedAgents?.[agent] !== undefined) return null;
  const hookState = hookStates.get(spec.id);
  const agentState = hookState?.agents[agent];
  // An unreported or unsupported hook has no provider registration to include in the user's preview.
  if (!hookState || !agentState?.supported) return null;
  const current = readAgentHookState(projectPath, profile, spec);
  // Root eligibility matters because standalone apply removes an ineligible Stop row instead of restoring it.
  return hookRegistrationEdit(
    current,
    hookRegistrationIsAllowed(profile, spec, hookState),
  );
}

/**
 * List the registration changes for an existing provider config using the choices that will apply at install time.
 * Missing configs are covered by the preview's create action, while invalid JSON stays preserved.
 *
 * @param projectPath - selected target whose current config and root contract are inspected
 * @param agent - selected provider whose one hook-config row receives the summary
 * @param selectedHookId - one hook to preview, only for a provider already enrolled; omitted previews every registry hook
 * @param reviewedHooks - final choices for a project upgrade, otherwise use the saved project settings
 * @returns concise edit phrases; empty means hook reconciliation leaves the config unchanged
 */
function pendingHookConfigEdits(
  projectPath: string,
  agent: AgentId,
  selectedHookId?: string,
  reviewedHooks?: readonly HookState[],
): string[] {
  const profile = getAgentProfile(agent);
  // Without an existing hook-config file, the preview's create action covers setup instead of a migration edit.
  if (
    profile.hookConfigFile === null ||
    readExistingTargetText(projectPath, profile.hookConfigFile) === null
  ) {
    return [];
  }

  const hookStates = new Map(
    (reviewedHooks ?? readAllHookStates(projectPath)).map((hookState) => [
      hookState.id,
      hookState,
    ]),
  );
  const edits: Record<HookRegistrationEdit, string[]> = {
    restore: [],
    repair: [],
    remove: retiredHookRegistrations(projectPath, profile),
  };

  const removalReasons: string[] = [];

  for (const spec of listHookSpecs()) {
    // A targeted repair previews only the requested hook's registration changes.
    if (selectedHookId !== undefined && spec.id !== selectedHookId) continue;
    const edit = pendingHookRegistrationEdit(
      projectPath,
      agent,
      profile,
      hookStates,
      spec,
    );
    if (edit === null) continue;
    edits[edit].push(spec.id);

    // An enabled hook can still lose its registration when the project lacks a scan root. Show the registrar's repair advice.
    if (edit === "remove") {
      removalReasons.push(
        ...hookRemovalExplanation(hookStates.get(spec.id), agent, spec.id),
      );
    }
  }

  return [
    ...(Object.keys(edits) as HookRegistrationEdit[]).flatMap((edit) =>
      edits[edit].length > 0
        ? [`${HOOK_REGISTRATION_EDIT_PREFIX[edit]}: ${edits[edit].join(", ")}`]
        : [],
    ),
    ...removalReasons,
  ];
}

/**
 * Explain one removal using the registrar's own wording instead of re-deciding why it applies.
 * Use for a `remove` edit; other edits are self-explanatory from their verb and hook id.
 *
 * @param hookState - registrar state for the hook; undefined means the registry never reported it
 * @param agent - provider whose per-agent reason and repair summary apply
 *
 * @param hookId - hook the removal names, echoed so grouped output stays attributable
 * @returns reason and fix lines, or an empty array when the registrar published no reason
 */
function hookRemovalExplanation(
  hookState: HookState | undefined,
  agent: AgentId,
  hookId: string,
): string[] {
  const agentState = hookState?.agents[agent];
  // Without a published reason there is nothing truthful to add beyond the verb line already shown.
  if (!agentState?.reason) return [];
  return [
    `  ${hookId}: ${agentState.reason}`,
    `  fix: ${agentState.repairSummary}`,
  ];
}

/** Add one path-specific edit sentence without discarding an earlier migration summary. */
function addPendingMigration(
  migrations: Map<string, string>,
  path: string,
  summary: string,
): void {
  const existing = migrations.get(path);
  migrations.set(path, existing ? `${existing} ${summary}` : summary);
}

/** Name the selected provider's existing settings files that install may migrate. */
function agentSettingsPaths(settingsFile: string, agent: AgentId): string[] {
  return agent === "claude"
    ? [settingsFile, ".claude/settings.local.json"]
    : [settingsFile];
}

/** Describe every recognized in-place migration for one existing settings file. */
function pendingAgentSettingsEdits(
  options: ParsedCLI,
  settingsText: string,
  agent: AgentId,
): string[] {
  const edits: string[] = [];
  // Codex settings receive the feature-flag and permission-profile migrations owned by this installer.
  if (agent === "codex") {
    // A saved retired feature flag adds a specific migration notice to the user's preview.
    if (hasDeprecatedCodexHooksFlag(settingsText)) {
      edits.push("migrate the deprecated codex_hooks feature flag");
    }
    // An outdated permission profile adds its refresh notice, naming each rule the refresh changes.
    if (codexPermissionProfileNeedsMigration(settingsText)) {
      edits.push(
        withRuleNames(
          "refresh the Codex permission profile",
          permissionChangeLines(settingsText, agent),
        ),
      );
    }
  }
  // Claude's stale permission rules add their repair notice, naming each rule the repair changes.
  if (agent === "claude" && claudePermissionsNeedMigration(settingsText)) {
    const changes: string[] = [];
    const repaired = migrateClaudePermissions(
      settingsText,
      (message) => changes.push(message.trim()),
      {
        retireLegacy: retiresLegacyClaudeRules(options.projectPath),
        reviewedUpgrade: options.command === "upgrade",
      },
    );
    if (repaired !== settingsText)
      edits.push(
        withRuleNames(
          "repair stale, unmatched, or retired Claude permission rules",
          changes,
        ),
      );
  }
  return edits;
}

/**
 * List every permission-rule change install will make to the selected provider's existing settings files, before it runs.
 *
 * @param projectPath - admitted project, read before any settings file changes
 * @param agent - selected provider
 * @returns lines of the form `<settings path>: <change>`; empty when no settings file changes a rule
 */
function pendingPermissionChanges(
  projectPath: string,
  agent: AgentId,
): string[] {
  const settingsFile = getAgentProfile(agent).settingsFile;
  // A provider without settings has no permission rules to change.
  if (settingsFile === null) return [];
  return agentSettingsPaths(settingsFile, agent).flatMap((settingsPath) => {
    const settingsText = readExistingTargetText(projectPath, settingsPath);
    // A missing or unsafe settings file is left alone, so it has no changes to report.
    if (settingsText === null) return [];
    const changes: string[] = [];
    if (agent === "claude")
      migrateClaudePermissions(
        settingsText,
        (line) => changes.push(line.trim()),
        { retireLegacy: retiresLegacyClaudeRules(projectPath) },
      );
    else changes.push(...permissionChangeLines(settingsText, agent));
    return changes.map((change) => `${settingsPath}: ${change}`);
  });
}

/** Name in-place settings migrations for the selected provider and optional local override. */
function pendingAgentSettingsMigrations(
  options: ParsedCLI,
  agent: AgentId,
): Map<string, string[]> {
  const profile = getAgentProfile(agent);
  const settingsMigrations = new Map<string, string[]>();
  // A provider without settings has no settings file to include in the migration preview.
  if (profile.settingsFile === null) return settingsMigrations;

  // Inspect the provider's shared and applicable local settings before listing migration edits.
  for (const settingsPath of agentSettingsPaths(profile.settingsFile, agent)) {
    const settingsText = readExistingTargetText(
      options.projectPath,
      settingsPath,
    );
    // Missing or unsafe settings cannot supply an existing migration target.
    if (settingsText === null) continue;
    const edits = pendingAgentSettingsEdits(options, settingsText, agent);
    // Only files needing edits appear in the user's settings migration summary.
    if (edits.length > 0) settingsMigrations.set(settingsPath, edits);
  }
  return settingsMigrations;
}

/** Return whether install will append its dependency ignore to an existing root policy. */
function rootGitignoreNeedsMigration(projectPath: string): boolean {
  const gitignoreText = readExistingTargetText(projectPath, ".gitignore");
  // An absent or unsafe root ignore file has no existing content to migrate.
  if (gitignoreText === null) return false;
  const equivalentEntries = new Set([
    "node_modules/",
    "node_modules",
    "/node_modules/",
    "/node_modules",
    "**/node_modules/",
    "**/node_modules",
  ]);
  return !gitignoreText
    .split(/\r?\n/u)
    .some((line) => equivalentEntries.has(line.trim()));
}

/** Describe the planned config edits and which parts of the file will keep their original bytes. */
function pendingConfigMigration(
  options: ParsedCLI,
  agent: AgentId,
): string | null {
  const configText = readTargetConfigText(options.projectPath);
  // An absent or unsafe config supplies no existing top-level settings to migrate.
  if (configText === null) return null;

  const edits: string[] = [];
  const migratesConfigVersion =
    options.updateConfigVersion ||
    deriveInstallFlags(options.projectPath, agent, options).includes(
      "--update-config-version",
    );
  // A requested version change appears as a config edit in the install preview.
  if (migratesConfigVersion) edits.push("update the version field");
  if (removeRetiredReminder(configText) !== configText)
    edits.push("remove the retired reminder switch");
  const absentToggles = missingHookToggles(configText);
  // Missing hook choices are listed so the user can see which defaults setup will add.
  if (absentToggles.length > 0) {
    edits.push(`add hook toggles: ${absentToggles.join(", ")}`);
  }
  if (edits.length === 0) return null;
  const preservationClaim =
    migratesConfigVersion && edits.length === 1
      ? "All other lines stay byte-stable."
      : "Other settings and saved choices keep their values. An inherited hooks mapping may be written out in place.";
  return `Install edits this user-owned file in place to ${edits.join(", ")}. ${preservationClaim}`;
}

/**
 * Group in-place edits by destination so a shared settings file shows both hook registration and permission changes.
 *
 * @param options - parsed user choices carrying the target and any explicit migration flag
 *
 * @param agent - selected agent whose adoption state can derive a version migration
 * @param reviewedHooks - effective hook choices when reviewing all enrolled agents together
 * @returns path-to-summary entries; empty when this run edits no user-owned file in place
 */
function pendingMigrations(
  options: ParsedCLI,
  agent: AgentId,
  reviewedHooks?: readonly HookState[],
): ReadonlyMap<string, string> {
  const migrations = new Map<string, string>();
  const configMigration = pendingConfigMigration(options, agent);
  if (configMigration)
    addPendingMigration(migrations, ".goat-flow/config.yaml", configMigration);

  const profile = getAgentProfile(agent);
  const hookConfigEdits = pendingHookConfigEdits(
    options.projectPath,
    agent,
    undefined,
    reviewedHooks,
  );
  // An existing provider hook file receives a migration row when its registrations need reconciliation.
  if (profile.hookConfigFile !== null && hookConfigEdits.length > 0) {
    addPendingMigration(
      migrations,
      profile.hookConfigFile,
      `Install edits this user-owned hook config in place to ${hookConfigEdits.join("; ")}. Unrelated hook rows and top-level fields retain their semantic values, but JSON formatting may be normalized.`,
    );
  }
  // Add each existing settings file with its own concrete migration summary.
  for (const [settingsPath, edits] of pendingAgentSettingsMigrations(
    options,
    agent,
  )) {
    const preservationClaim = settingsPath.endsWith(".json")
      ? "Unrelated settings retain their semantic values, but JSON formatting may be normalized."
      : "Every other line and unrelated setting stays byte-stable.";
    addPendingMigration(
      migrations,
      settingsPath,
      `Install edits this user-owned settings file in place to ${edits.join("; ")}. ${preservationClaim}`,
    );
  }
  // An outdated root ignore entry adds its own migration notice to the user's preview.
  if (rootGitignoreNeedsMigration(options.projectPath)) {
    addPendingMigration(
      migrations,
      ".gitignore",
      "Install appends the node_modules/ dependency ignore and preserves every existing line.",
    );
  }
  // Only ordinary install runs the optional commit guide step after installation.
  if (options.command === "upgrade") return migrations;
  const commitGuidanceBridgePath =
    pendingCommitGuidanceMigrationInstructionPath(options.projectPath, agent);
  // An existing commit-guidance bridge receives a notice when its installed guidance needs refresh.
  if (commitGuidanceBridgePath !== null) {
    addPendingMigration(
      migrations,
      commitGuidanceBridgePath,
      "Install edits only the selected Commit Messages section to reference docs/coding-standards/git-commit-message.md before renaming the former guide; every other instruction byte and its file mode stay unchanged.",
    );
  }
  return migrations;
}

/** Return only owner releases that need operator-visible recovery. */
function failedClaimReleases(
  results: readonly PathWriteClaimReleaseResult[],
): PathWriteClaimReleaseResult[] {
  return results.filter((result) => result.status !== "released");
}

/** Render bounded release evidence without guessing that an abandoned owner is dead. */
function claimReleaseDiagnostic(
  results: readonly PathWriteClaimReleaseResult[],
): string | null {
  const failures = failedClaimReleases(results);
  // Successful claim cleanup needs no recovery diagnostic for the user.
  if (failures.length === 0) return null;
  const details = failures
    .map((failure) => `${failure.targetPath} (${failure.status})`)
    .join(", ");
  return `Managed install could not confirm owner-safe claim release for ${details}. Inspect the listed write claim before retrying; do not remove it while a writer may be active.`;
}

/** Translate reusable claim admission into the install command's no-mutation contract. */
function managedInstallClaimError(
  error: PathWriteClaimError,
  projectPath: string,
): CLIError {
  const baseMessage =
    error.reason === "busy"
      ? `Managed install is busy: another process owns ${error.targetPath}. No target files were changed. Inspect the claim before retrying: ${pathWriteClaimInspectCommand(projectPath, error.targetPath)}.`
      : `Managed install could not claim ${error.targetPath}: ${error.message} No target files were changed.`;
  const cleanupDiagnostic = claimReleaseDiagnostic(error.cleanupResults);
  return new CLIError(
    cleanupDiagnostic === null
      ? baseMessage
      : `${baseMessage} ${cleanupDiagnostic}`,
    1,
  );
}

/**
 * Capture and acquire the previewed target-and-state write set, excluding retired paths that will be preserved.
 * Error behavior: throws an install-specific CLI error for reusable claim refusals; unexpected failures propagate.
 *
 * @throws {CLIError} when a path-write claim is refused; any other error is rethrown unchanged
 */
function acquireManagedInstallClaims(
  projectPath: string,
  preview: ManagedSetupPreview,
): PathWriteClaimBatch {
  try {
    const requests = preview.files
      .filter((file) => !isPreservedRetiredPath(file))
      .map((file) => ({
        targetPath: file.path,
        expectedIdentity: readPathWriteTargetIdentity(projectPath, file.path),
      }));
    return acquirePathWriteClaims(projectPath, requests);
  } catch (error) {
    // A write-claim refusal becomes an install-specific recovery error before the project can be changed.
    if (error instanceof PathWriteClaimError) {
      throw managedInstallClaimError(error, projectPath);
    }
    throw error;
  }
}

/**
 * Release one completed batch without masking a transaction failure already in flight.
 * Error behavior: throws a CLI error for an unconfirmed release unless another error is already propagating, in which case it prints the recovery.
 *
 * @throws {CLIError} when a claim release cannot be confirmed and no other error is already propagating
 */
function releaseManagedInstallClaims(
  claims: PathWriteClaimBatch,
  didTransactionFail: boolean,
): void {
  let diagnostic: string | null;
  try {
    diagnostic = claimReleaseDiagnostic(releasePathWriteClaims(claims));
  } catch {
    // A replaced or unreadable claim marker prevents confirmed cleanup; tell the user to inspect claims before retrying.
    diagnostic =
      "Managed install could not confirm owner-safe claim release. Inspect the write claims before retrying; do not remove them while a writer may be active.";
  }
  // Successful cleanup needs no additional completion message.
  if (diagnostic === null) return;
  // After an earlier install failure, report cleanup trouble without hiding the original failure.
  if (didTransactionFail) {
    console.error(diagnostic);
    return;
  }
  throw new CLIError(diagnostic, 1);
}

/**
 * Preview one agent's installation. A standalone install can also repair other agents' Git hooks because they share policy files.
 * A project upgrade previews every enrolled agent separately and skips optional commit guidance.
 * Keep file order deterministic so identical inputs produce the same review ID.
 *
 * @param options - parsed choices supplying the project path and any explicit config-version request
 * @param agent - agent whose managed files and settings are previewed
 * @param authority - replacement authority each conflicting row is resolved against
 * @param reviewedHooks - final choices for all enrolled agents during a project upgrade
 * @returns the agent's install preview, including sibling repairs for standalone installs
 */
export function buildInstallPreview(
  options: ParsedCLI,
  agent: AgentId,
  authority: ManagedSetupAuthority,
  reviewedHooks?: readonly HookState[],
): ManagedSetupPreview {
  const preview = buildManagedSetupPreview(
    options.projectPath,
    agent,
    authority,
    pendingMigrations(options, agent, reviewedHooks),
    options.command !== "upgrade",
  );
  // Project upgrades already include each enrolled provider's full review. A Git-only sibling row can hide its other edits.
  if (options.command === "upgrade") return preview;
  const siblingWrites: ManagedSetupAgentPath[] = [];
  // Sibling rows can only add work, so the combined preview may pass only when the selected agent's preview already did.
  const mayPass = preview.verdict === "pass";
  // Check installed sibling providers because shared Git protection may require changes beyond the selected agent.
  for (const sibling of getAgentProfiles()) {
    // The selected provider is already covered, and a provider without a hook file has no sibling migration row.
    if (sibling.id === agent || sibling.hookConfigFile === null) continue;
    // Only providers with managed registrations qualify for standalone Git hook repairs.
    if (!hasManagedProviderRegistration(options.projectPath, sibling.id))
      continue;
    const edits = pendingHookConfigEdits(
      options.projectPath,
      sibling.id,
      "deny-git-mutations",
    );
    // A sibling needing no hook edits does not enlarge the user's install preview.
    if (edits.length === 0) continue;
    const migrations = new Map([
      [
        sibling.hookConfigFile,
        `Install edits this existing provider config to ${edits.join("; ")} before replacing shared policy files. Unrelated registrations and settings retain their values.`,
      ],
    ]);
    const siblingPreview = buildManagedSetupPreview(
      options.projectPath,
      sibling.id,
      authority,
      migrations,
    );
    const row = siblingPreview.files.find(
      (file) => file.path === sibling.hookConfigFile,
    );
    if (!row) continue;
    // Add a sibling destination only once so the user sees one row per affected file.
    if (!preview.files.some((file) => file.path === row.path)) {
      preview.files.push(row);
      siblingWrites.push({ agent: sibling.id, path: row.path });
    }
    // One unauthorized sibling edit blocks the entire install because the policy files are shared.
    if (blocksManagedSetup(row)) preview.verdict = "blocked";
  }
  preview.files.sort((left, right) => left.path.localeCompare(right.path));
  // Sibling rows change the counts and can make a finished-looking install still need writes.
  settleManagedSetupPreview(
    options.projectPath,
    preview,
    mayPass,
    siblingWrites,
  );
  return preview;
}

/**
 * Rebuild and repeat admission while every previewed destination is claimed.
 * Error behavior: throws a CLI error when admission or any preview input changed before mutation.
 *
 * @throws {CLIError} when an overwrite is blocked or the preview inputs changed after the claims were taken
 */
function revalidateManagedInstallPreview(
  options: ParsedCLI,
  agent: AgentId,
  authority: ManagedSetupAuthority,
  initialPreview: ManagedSetupPreview,
): ManagedSetupPreview {
  const revalidatedPreview = buildInstallPreview(options, agent, authority);
  const overwriteBlocker = managedSetupAdmissionFailure(
    revalidatedPreview,
    authority,
  );
  // A new overwrite blocker stops installation before the user's files can change.
  if (overwriteBlocker !== null) throw new CLIError(overwriteBlocker, 1);
  // Changed preview inputs invalidate admission so setup cannot replace files the user did not review.
  if (JSON.stringify(revalidatedPreview) !== JSON.stringify(initialPreview)) {
    throw new CLIError(
      "Managed install inputs changed after claim admission. No target files were changed.",
      1,
    );
  }
  return revalidatedPreview;
}

/** Build the accepted installed-bytes-unrecorded recovery command. */
function managedInstallStateRecovery(
  projectPath: string,
  agent: AgentId,
): CLIError {
  return new CLIError(
    `Managed files were verified, but install state was not recorded. The previous managed baseline is intact and no confirmed receipt was written. Repair write access to .goat-flow/state/install/, then rerun: ${pinnedGoatFlowCommand(`install ${quoteManagedInstallProjectArgument(projectPath)} --agent ${agent}`)}`,
    1,
  );
}

/**
 * Explain pending GitHub ownership review before installation can change the selected project.
 *
 * @returns guidance for the newer dashboard Hooks page, or null when existing policy choices need no review
 * @throws CLIError when config or ownership files cannot be inspected safely; installation stops before writes
 */
function policyUpgradeBlocker(projectPath: string): string | null {
  try {
    const review = inspectPolicyUpgrade(
      projectPath,
      getTemplatePath("workflow/hooks"),
    );
    // Fresh installs, identical ownership files and matching switch choices need no migration consent.
    if (!review) return null;
    return `GitHub policy review is required before installation. Use the newer dashboard Hooks page to review the original and requested choices and affected files, then retry. If legacy local state blocks review, stop and upgrade all writers, then run install with --agent <id> --migrate-state-only first. Force options cannot approve this policy change. To review all agents, run ${pinnedGoatFlowCommand(`upgrade ${quoteManagedInstallProjectArgument(projectPath)}`)}. Files: ${review.paths.join(", ")}`;
  } catch (error) {
    // A malformed config or linked ownership file prevents the installer from identifying the protection the user would change.
    // The reader's first line names the key or path to repair, such as conflicting choices for one policy.
    const reason = (error instanceof Error ? error.message : String(error))
      .split("\n")[0]
      ?.slice(0, 200);
    throw new CLIError(
      `Policy choices or ownership files could not be read safely (${reason}). Repair the selected project's hook configuration before installation.`,
      1,
    );
  }
}

/**
 * Give a dry run the verdict apply reaches for the same authority, so `blocked` appears exactly when install's admission checks would refuse.
 *
 * @param preview - install preview already resolved against the user's authority
 * @param admissionBlocker - version or policy refusal; null when neither applies
 * @param authority - every authority the user supplied; a named path that matches nothing refuses apply
 * @returns the preview unchanged, or blocked with the refusal added to its limits
 */
function dryRunInstallPreview(
  preview: ManagedSetupPreview,
  admissionBlocker: string | null,
  authority: ManagedSetupAuthority,
): ManagedSetupPreview {
  // A row-level block already lists its conflicts; otherwise only a version, policy or unmatched-authority refusal blocks.
  const refusal =
    admissionBlocker ??
    (preview.verdict === "blocked"
      ? null
      : managedSetupAdmissionFailure(preview, authority));
  // Nothing refuses this install, so the user sees the managed-file verdict.
  if (!refusal) return preview;
  return {
    ...preview,
    verdict: "blocked",
    limits: [...preview.limits, refusal],
  };
}

/**
 * Apply, verify, and record one install while its caller retains every write claim.
 *
 * Error behavior: translates verified-but-unrecorded state into the accepted recovery error; other failures propagate as thrown errors.
 *
 * @returns verified closing text after post-install writes
 * @throws {CLIError} when admission or an overwrite is blocked, the preview inputs changed, install state cannot be recorded, or installed files
 *   differ from their templates
 * @throws {Error} when the install state is malformed or conflicting or the installer refuses the project; other errors are rethrown
 */
function runClaimedManagedInstall(
  options: ParsedCLI,
  agent: AgentId,
  authority: ManagedSetupAuthority,
  initialPreview: ManagedSetupPreview,
  registrationTracker: HookRegistrationTracker,
): Promise<string | null> {
  const installPreview = revalidateManagedInstallPreview(
    options,
    agent,
    authority,
    initialPreview,
  );
  const admissionBlocker = installAdmissionBlocker(options.projectPath, agent);
  // Another writer may have changed the saved version or policy choices after preview; stop before publishing install-state markers.
  if (admissionBlocker) throw new CLIError(admissionBlocker, 1);
  saveInstallStateBeforeUpgrade(options.projectPath, agent, "claimed");
  const hookObservations = observeInstallHookRegistrations(
    options.projectPath,
    installPreview,
  );
  // Capture admitted registration configs under claims before applyInstaller mutates any provider file.
  for (const file of installPreview.files) {
    registrationTracker.captureBefore(options.projectPath, file.path);
  }
  const selectedHookConfig = getAgentProfile(agent).hookConfigFile;
  if (selectedHookConfig) {
    registrationTracker.captureBefore(options.projectPath, selectedHookConfig);
  }
  // Modes are read before apply, which rewrites unchanged files with its own modes.
  const modesBefore = observeInstallFileModes(
    options.projectPath,
    installPreview,
  );
  // Permission changes are read from the settings as they are now, because apply rewrites them.
  const permissionChanges = pendingPermissionChanges(
    options.projectPath,
    agent,
  );
  // V2 state and every old-reader marker become visible while the complete claim batch is held, before the Node writer mutates targets.
  prepareManagedInstallStateForApply(options.projectPath);
  const referencePaths = new Set(installPreview.summary.skillReferenceRemovals);
  applyInstaller({
    projectPath: options.projectPath,
    agent,
    registrationTracker,
    preservePaths: installPreview.files
      .filter((file) => file.state === "local-preserved")
      .map((file) => file.path),
    replaceUserPaths: installPreview.files
      .filter((file) => file.authority === "granted-user-owned")
      .map((file) => file.path),
    updateConfigVersion: options.updateConfigVersion,
    cleanDeprecated: options.cleanDeprecated,
    hasManagedAdmission: true,
    retirementPaths: installPreview.files
      .filter((file) => file.action === "remove")
      .map((file) => file.path),
    skillReferenceRemovals: installPreview.files.flatMap((file) =>
      referencePaths.has(file.path) && file.currentSha256 !== null
        ? [{ path: file.path, sha256: file.currentSha256 }]
        : [],
    ),
    // An edited retired file named by --force-path is deleted only at the bytes this preview showed.
    forcedRetirements: installPreview.files.flatMap((file) =>
      file.action === "remove" &&
      file.authority === "granted-path" &&
      file.currentSha256 !== null
        ? [{ path: file.path, sha256: file.currentSha256 }]
        : [],
    ),
    // A reviewed registered runtime either keeps its file (migrate) or, when its exact path was named, deletes it (remove).
    reviewedRuntimePaths: installPreview.files
      .filter(
        (file) =>
          ["migrate", "remove"].includes(file.action) &&
          ["granted-path", "granted-managed"].includes(file.authority),
      )
      .map((file) => file.path),
  });

  let installationMismatches: string[];
  try {
    installationMismatches = recordManagedInstallAfterVerification(
      options.projectPath,
      agent,
    );
  } catch (error) {
    // Unrecordable managed state gives the user explicit recovery guidance instead of claiming verified completion.
    if (error instanceof ManagedInstallStateRecordError) {
      throw managedInstallStateRecovery(options.projectPath, agent);
    }
    throw error;
  }
  // Template mismatches prevent a success receipt even when the installer process exited successfully.
  if (installationMismatches.length > 0) {
    throw new CLIError(
      `Installer exited successfully, but ${installationMismatches.length} managed file(s) do not match their templates. Install state was not recorded.`,
      1,
    );
  }
  emitCommitGuidanceInstallResult(options.projectPath, agent);
  emitIndexGenerationInstallResult(options.projectPath);
  return Promise.resolve(
    renderInstallSummary(
      options.projectPath,
      installPreview,
      hookObservations,
      permissionChanges,
      modesBefore,
    ),
  );
}

/**
 * Move legacy bookkeeping when install and dashboard review are waiting on each other.
 * Preserves record bytes, hooks and policy choices; a repeated request reports that no migration is needed.
 *
 * @param projectPath - existing selected project; a missing, linked or non-directory root is refused before migration
 * @throws CLIError when the project or saved evidence is unsafe, claims remain, or relocation fails
 */
function migrateInstallStateOnly(projectPath: string): void {
  try {
    const projectDirectory = lstatSync(projectPath);
    // A recovery action must stay inside the real project the operator selected.
    if (!projectDirectory.isDirectory() || projectDirectory.isSymbolicLink()) {
      throw new CLIError(
        "State migration requires a real project directory.",
        1,
      );
    }
    const installEvidence = readManagedInstallStateFacade(projectPath);
    // Invalid or competing receipts require repair; moving their directory must not appear to validate them.
    if (
      installEvidence.status === "malformed-blocking" ||
      installEvidence.status === "conflicting"
    ) {
      // Missing diagnostic text still gives the operator a repair step instead of treating invalid evidence as safe.
      throw new CLIError(
        installEvidence.error ??
          "Repair the project's install evidence before migrating local state.",
        1,
      );
    }
    const stateWasMigrated = migrateLegacyLocalState(projectPath);
    console.log(
      stateWasMigrated
        ? "Local state migrated. Hooks and policy choices are unchanged; complete dashboard review, then retry install."
        : "No legacy local state requires migration. Hooks and policy choices are unchanged.",
    );
  } catch (error) {
    // A linked state folder, an outstanding Sync claim, or lost rename permission can stop the user's recovery request.
    throw new CLIError(
      error instanceof Error ? error.message : "Local-state migration failed.",
      1,
    );
  }
}

/**
 * Run preview, installation or explicit state-only recovery after the user chooses an agent.
 * Use for install or setup dry-run/apply; failures are thrown, mostly as CLI errors.
 *
 * @param options - parsed user choices; a missing agent is rejected before preview or installation
 * @returns completion after preview, migration or install; no value means output and exit state already describe the result
 * @throws {CLIError} when the request, admission, claims or installed result is refused; unexpected errors propagate unchanged
 */
export async function handleInstallCommand(options: ParsedCLI): Promise<void> {
  const selectedAgent = validateManagedSetupRequest(options);
  // The user explicitly chose bookkeeping recovery before returning to dashboard consent and ordinary installation.
  if (options.shouldMigrateStateOnly) {
    migrateInstallStateOnly(options.projectPath);
    return;
  }
  await installManagedFiles(options, selectedAgent);
}

/**
 * Save install state before the first state write of an install that changes the project's release, and print how to restore it.
 * Only the first agent of an upgrade changes the release, so later agents keep that copy; so does a retry after a failed first attempt.
 *
 * @param projectPath - admitted project whose pre-upgrade record bytes are still intact
 * @param agent - selected agent whose classification reads the project's saved release
 * @param phase - stage a legacy copy before its directory moves, or publish the rollback point under install claims
 * @throws CLIError when the copy cannot be taken or published
 */
function saveInstallStateBeforeUpgrade(
  projectPath: string,
  agent: AgentId,
  phase: "before-migration" | "claimed",
): void {
  const projectState = classifyProjectState(createFS(projectPath), agent);
  // Only a release change needs a rollback point; a same-release install keeps the earlier copy.
  if (projectState.state !== "outdated") return;
  let saved: ReturnType<typeof backUpInstallState>;
  try {
    if (phase === "before-migration") {
      stageLegacyInstallBackup(projectPath, projectState.version ?? null);
      return;
    }
    saved = backUpInstallState(projectPath, projectState.version ?? null);
  } catch (error) {
    // Backup failure stops the install before any record bytes are rewritten.
    throw new CLIError(
      `Install state could not be saved before the upgrade (${error instanceof Error ? error.message : String(error)}). Retry the upgrade before restoring from the backup.`,
      1,
    );
  }
  // A project without install state has nothing to restore.
  if (saved === null) return;
  const from = projectState.version ?? "the earlier release";
  const location = saved.isFromEarlierAttempt
    ? `Install state from ${from} is preserved in ${saved.backup}/ for this upgrade.`
    : `Install state from ${from} saved to ${saved.backup}/.`;
  console.log(
    `${location} To restore tracked files and install records, restore the tracked files from Git, remove the current .goat-flow/state/install/ directory, and restore the saved folder to ${saved.source}/. The backup contains install records only. Save local edits separately before authorizing retired-file deletion.`,
  );
}

/**
 * Run a claimed install transaction while recording one best-effort `hook.registration` event after claim release.
 *
 * @throws {Error} rethrows any install, verification, or claim-release error after recording the failed outcome
 */
async function executeClaimedInstallWithHistory(
  options: ParsedCLI,
  selectedAgent: AgentId,
  authority: ManagedSetupAuthority,
  installPreview: ManagedSetupPreview,
): Promise<string | null> {
  const claims = acquireManagedInstallClaims(
    options.projectPath,
    installPreview,
  );
  const registrationTracker = new HookRegistrationTracker();
  let didTransactionFail = false;
  let installSummary: string | null = null;
  let failure: Error | null = null;
  try {
    installSummary = await runClaimedManagedInstall(
      options,
      selectedAgent,
      authority,
      installPreview,
      registrationTracker,
    );
    didTransactionFail = installSummary === null;
  } catch (error) {
    // A failed installer or verification keeps its original error; later claim cleanup must not hide it from the user.
    didTransactionFail = true;
    failure = error instanceof Error ? error : new Error(String(error));
  } finally {
    // Freeze post-install registration observations while claims are still held.
    if (registrationTracker.hasTrackedFiles()) {
      registrationTracker.freezeAfter(options.projectPath);
    }
    try {
      releaseManagedInstallClaims(claims, didTransactionFail);
    } catch (releaseError) {
      didTransactionFail = true;
      failure =
        releaseError instanceof Error
          ? releaseError
          : new Error(String(releaseError));
    }
  }
  // Emit one non-fatal history record after verification and claim cleanup settle.
  if (registrationTracker.hasTrackedFiles()) {
    registrationTracker.finalizeAndRecord(options.projectPath, {
      actor: "cli",
      entryPoint: "install-cli",
      action: "install",
      failed: didTransactionFail,
      onWarning: (message) => {
        console.error(message);
      },
    });
  }
  if (failure !== null) throw failure;
  return installSummary;
}

/**
 * Stop before any write when the preview seeds a user-owned file the project's filesystem cannot hard-link into place.
 * Without this check a fresh install would write the shared docs first and then fail on its first seed.
 *
 * @param installPreview - reviewed rows; only a user-owned create without replacement authority is a create-only write
 * @param projectPath - project root to probe
 * @throws CLIError when a create-only write is planned and the filesystem reports `ENOTSUP` for a hard link
 */
function assertSeedsCanBeCreated(
  installPreview: ManagedSetupPreview,
  projectPath: string,
): void {
  const seedsUserFile = installPreview.files.some(
    (file) =>
      file.action === "create" &&
      file.ownership === "user-owned" &&
      file.authority !== "granted-user-owned",
  );
  if (seedsUserFile && lacksHardLinkSupport(projectPath))
    throw new CLIError(
      `Install stopped before changing any files in ${projectPath}. ${HARD_LINK_UNSUPPORTED_ADVICE}`,
      1,
    );
}

/**
 * Complete ordinary installation after the user selects an agent and any required policy review is resolved.
 * Preview, file authority and write claims still govern every installed file and its verified receipt.
 *
 * @param options - parsed install choices; missing replacement authority preserves conflicting local files
 * @param selectedAgent - validated profile whose managed installation the user requested
 *
 * @returns no value; output and process exit describe completion or a failed installer
 * @throws CLIError when preview, admission, migration or verification cannot safely finish
 */
async function installManagedFiles(
  options: ParsedCLI,
  selectedAgent: AgentId,
): Promise<void> {
  const authority = readManagedSetupAuthority(options);
  const admissionBlocker = installAdmissionBlocker(
    options.projectPath,
    selectedAgent,
  );
  let installPreview = buildInstallPreview(options, selectedAgent, authority);
  // A dry-run reports the exact managed-template result and exits before installer side effects.
  if (options.shouldDryRun) {
    emitManagedSetupDryRun(
      options,
      dryRunInstallPreview(installPreview, admissionBlocker, authority),
    );
    return;
  }
  // Install and force authority cannot override version admission or a pending policy review.
  if (admissionBlocker) throw new CLIError(admissionBlocker, 1);

  const overwriteBlocker = managedSetupAdmissionFailure(
    installPreview,
    authority,
  );
  // A conflict report is returned before the writer starts, so the user's target remains unchanged.
  if (overwriteBlocker !== null) throw new CLIError(overwriteBlocker, 1);
  assertSeedsCanBeCreated(installPreview, options.projectPath);
  // A retried command can name paths a previous run already resolved; each is reported once and the install continues.
  for (const warning of managedSetupAuthorityWarnings(
    installPreview,
    authority,
  ))
    console.error(warning);

  // Relocation is an apply-only upgrade step, after preview and launch admission.
  try {
    // Relocated legacy state requires a new preview before the admitted install can continue.
    const migrated = migrateLegacyLocalState(options.projectPath, () => {
      saveInstallStateBeforeUpgrade(
        options.projectPath,
        selectedAgent,
        "before-migration",
      );
    });
    if (migrated) {
      installPreview = buildInstallPreview(options, selectedAgent, authority);
      const migrationBlocker = managedSetupAdmissionFailure(
        installPreview,
        authority,
      );
      // A blocker discovered after state migration stops the file installation and reports the required recovery.
      if (migrationBlocker !== null) throw new CLIError(migrationBlocker, 1);
    }
  } catch (error) {
    // An unreadable legacy state path or a newly discovered blocker stops file installation and retains its recovery error.
    throw new CLIError(
      error instanceof Error ? error.message : "Local-state migration failed.",
      1,
    );
  }

  const installSummary = await executeClaimedInstallWithHistory(
    options,
    selectedAgent,
    authority,
    installPreview,
  );
  // Failed claim release throws before verified completion can be printed.
  emitInstallSummary(installSummary);
}
