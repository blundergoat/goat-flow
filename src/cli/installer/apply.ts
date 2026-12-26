/**
 * Install one agent's templates, settings and hook registrations, then clean up eligible retired files.
 * The install or upgrade command holds the write claims and verifies the resulting files.
 * During a project upgrade, template copies must also match the destinations in the confirmed review.
 */
import {
  lstatSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
} from "node:fs";
import { basename, extname, join, posix } from "node:path";
import { load } from "js-yaml";
import { inspectPolicyUpgrade } from "../../../workflow/hooks/hook-policy-state.cjs";
import { isDeepStrictEqual } from "node:util";
import type { UpgradeReview } from "../upgrade-review.js";
import { quoteManagedInstallProjectArgument } from "../managed-install-evidence.js";
import { pinnedGoatFlowCommand } from "../advised-command.js";
import { getAgentProfile, getAgentProfiles } from "../agents/registry.js";
import { loadConfig } from "../config/reader.js";
import { loadManifest, getSkillFiles } from "../manifest/manifest.js";
import {
  PLAN_MARKER_PATH,
  readManagedTargetEvidence,
  versionPlanDirectories,
} from "../managed-setup-write-set.js";
import { readManagedInstallStateFacade } from "../managed-setup-state.js";
import { getPackageVersion, getTemplatePath } from "../paths.js";
import { prepareAgentHookState } from "../server/agent-hook-writer.js";
import { entryReferencesSpec } from "../server/agent-hook-command.js";
import { readAllHookStates, type HookState } from "../server/hook-registrar.js";
import {
  listHookSpecs,
  INSTALL_RETIRED_HOOKS,
  type HookSpec,
} from "../server/hooks-registry.js";
import type { AgentId, AgentProfile } from "../types.js";
import {
  compareVersions,
  INTERMEDIATE_UPGRADE_VERSION,
  isReleaseVersion,
  MIN_DIRECT_UPGRADE_VERSION,
  needsIntermediateUpgrade,
} from "../version-compare.js";
import {
  copyInstallerFile,
  installerDestination,
  installerDirectory,
  transformInstallerFile,
  writeInstallerFile,
} from "./atomic-files.js";
import {
  migrateClaudePermissions,
  retiresLegacyClaudeRules,
} from "./claude-permissions.js";
import { migrateCodexFeatures } from "./codex-features.js";
import {
  migrateCodexPermissions,
  validateCodexPermissions,
} from "./codex-permissions.js";
import {
  ensureConfigHooks,
  reviewedHookConfig,
  ensureIgnoreEntry,
  updateConfigVersion,
} from "./config.js";
import { migrateInstallerDirectories } from "./migrations.js";
import {
  clearRetiredTimingSelections,
  inspectRuntimeRetirement,
  removeRetiredRuntimeFile,
  retiredRuntimeReferences,
  validateRetiredTimingSelections,
  type RuntimeRetirementFile,
} from "./retired-runtime.js";
import {
  findRetiredPathReferences,
  isUserOwnedPlaybook,
  keptRetiredFileAdvice,
  RENAMED_PLAYBOOKS,
  retiredPathCallerFiles,
} from "../retired-paths.js";
import {
  agentForHookConfigPath,
  type HookRegistrationTracker,
} from "../evidence/hook-registration.js";
import { createFS } from "../facts/fs.js";
import { hashFile } from "../managed-setup-write-set.js";

/** Per-path decisions come from the public preview and are never widened here. */
export interface InstallerApplyOptions {
  projectPath: string;
  agent: AgentId;
  preservePaths?: readonly string[];
  replaceUserPaths?: readonly string[];
  updateConfigVersion?: boolean;
  cleanDeprecated?: boolean;
  /** The public caller sets this only after it owns and revalidates the complete claim batch. */
  hasManagedAdmission?: boolean;
  /** Present only for an exact project review rebuilt under every destination claim. */
  upgrade?: UpgradeReview;
  retirementPaths?: readonly string[];
  /** Edited retired files `--force-path` named, each with the bytes the preview showed; a later change keeps the file. */
  forcedRetirements?: readonly { path: string; sha256: string }[];
  reviewedRuntimePaths?: readonly string[];
  /** Shared outer tracker collecting observed hook registration writes without emitting nested events. */
  registrationTracker?: HookRegistrationTracker;
  output?: (message: string) => void;
  diagnostic?: (message: string) => void;
}

/**
 * A version refusal happens before directories, migrations or payloads can change.
 *
 * @param project - Project root whose saved config version is compared with this CLI.
 * @returns null when install may proceed, otherwise the message that explains why the saved version blocks it
 */
export function installerVersionBlocker(project: string): string | null {
  const config = installerDestination(project, ".goat-flow/config.yaml");
  if (!lstatSync(config, { throwIfNoEntry: false })) return null;
  const content = readFileSync(config, "utf8");
  const version = (load(content) as { version?: unknown } | null)?.version;
  if (
    typeof version !== "string" ||
    !isReleaseVersion(version) ||
    !version.split(".").every((part) => Number.isSafeInteger(Number(part)))
  ) {
    return "Config version cannot be safely compared. Review the saved version in .goat-flow/config.yaml; use a numeric X.Y.Z release before installing.";
  }
  if (compareVersions(version, getPackageVersion()) > 0) {
    return `Project version ${version} is newer than this CLI ${getPackageVersion()}. Upgrade the CLI before installing; the project's files must remain unchanged.`;
  }
  if (
    !/^(?:version|"version"|'version')[ \t]*:[ \t]*(?:&[^\s#]+[ \t]+)?(["']?)\d+\.\d+\.\d+\1[ \t]*(?:#[^\r\n]*)?\r?$/mu.test(
      content,
    )
  ) {
    return `Config version ${version} cannot be safely refreshed. Review the saved version in .goat-flow/config.yaml and put it on a single top-level line before installing.`;
  }
  if (needsIntermediateUpgrade(version)) {
    return `Project version ${version} needs an intermediate upgrade. Install goat-flow ${INTERMEDIATE_UPGRADE_VERSION} first, then retry this release; one-step upgrades start at ${MIN_DIRECT_UPGRADE_VERSION}.`;
  }
  return null;
}

/** Sibling settings enroll only through an actual managed command, including grouped rows. */
function containsManagedRegistration(settingsNode: unknown): boolean {
  // A string, number or empty value in the user's settings cannot hold a hook command.
  if (!settingsNode || typeof settingsNode !== "object") return false;
  // A goat-flow managed command anywhere in this part of the settings means the file is enrolled.
  const managed = [...listHookSpecs(), ...INSTALL_RETIRED_HOOKS];
  if (managed.some((spec) => entryReferencesSpec(settingsNode, spec)))
    return true;
  return Object.values(settingsNode).some(containsManagedRegistration);
}

/**
 * Atomically write one migrated hook config and record the write outside the mutation error path.
 * @throws {Error} rethrows write errors after marking the destination uncertain
 */
function writeTrackedRegistrationFile(
  project: string,
  path: string,
  next: string,
  tracker?: HookRegistrationTracker,
): void {
  try {
    writeInstallerFile(project, path, next);
  } catch (error) {
    tracker?.markWriteUncertain(path);
    throw error;
  }
  tracker?.recordCompletedWrite(project, path, next);
}

/** Read an existing provider hook config if it is eligible for in-place registration migration. */
function readMigratableRegistration(
  project: string,
  path: string,
  selectedHook: string | null,
): { content: string; parsed: object } | null {
  const destination = installerDestination(project, path);
  if (!lstatSync(destination, { throwIfNoEntry: false })) return null;
  const content = readFileSync(destination, "utf8");
  const parsed = readRegistrationObject(content, selectedHook, path);
  if (parsed === null || (selectedHook && !containsManagedRegistration(parsed)))
    return null;
  return { content, parsed };
}

/** Preserve unknown or malformed user JSON; public verification reports unusable registrations. */
function migrateRegistration(
  project: string,
  agent: AgentProfile,
  selectedHook: string | null,
  preserved: ReadonlySet<string>,
  diagnostic: (message: string) => void = console.error,
  tracker?: HookRegistrationTracker,
): boolean {
  const path = agent.hookConfigFile;
  if (!path || preserved.has(path)) return false;
  const existing = readMigratableRegistration(project, path, selectedHook);
  if (!existing) return false;
  tracker?.captureBefore(project, path);
  const next = updatedRegistration(
    project,
    agent,
    selectedHook,
    existing.content,
    diagnostic,
  );
  // The registrar reprints the whole file. When no value changed, keep the owner's formatting: the review listed this file as kept.
  if (
    next === existing.content ||
    isDeepStrictEqual(JSON.parse(next), existing.parsed)
  )
    return false;
  writeTrackedRegistrationFile(project, path, next, tracker);
  return true;
}

/** Compute registrations from the registry while the file writer retains path admission. */
function updatedRegistration(
  project: string,
  agent: AgentProfile,
  selectedHook: string | null,
  content: string,
  diagnostic: (message: string) => void,
): string {
  let next = content;
  const config = loadConfig(project).config;
  const postTurn = readAllHookStates(project).find(
    (state) => state.id === "post-turn-safety",
  );
  const scanRoots = postTurn?.scanRoots;
  if (selectedHook === null) reportPostTurnSkip(postTurn, agent, diagnostic);
  // A sibling provider may still run a retired hook even during a targeted policy repair.
  for (const spec of INSTALL_RETIRED_HOOKS)
    next = prepareAgentHookState(next, agent, spec, false);
  for (const spec of listHookSpecs()) {
    if (selectedHook && spec.id !== selectedHook) continue;
    const isEnabled = registrationEnabled(spec, agent, config, scanRoots);
    next = prepareAgentHookState(next, agent, spec, isEnabled);
  }
  return next;
}

/** Report why an enabled, supported Stop hook cannot yet be registered. */
function reportPostTurnSkip(
  postTurn: HookState | undefined,
  agent: AgentProfile,
  diagnostic: (message: string) => void,
): void {
  if (
    !postTurn?.enabled ||
    !postTurn.scanRoots?.issue ||
    isUnsupportedHook(agent, "post-turn-safety")
  )
    return;
  diagnostic(`post-turn-safety not registered: ${postTurn.scanRoots.issue}`);
  diagnostic(`fix: ${postTurn.agents[agent.id].repairSummary}`);
}

/** The registry owns provider support independently of project scan-root configuration. */
function isUnsupportedHook(agent: AgentProfile, hookId: string): boolean {
  return Boolean(
    listHookSpecs().find((spec) => spec.id === hookId)?.unsupportedAgents?.[
      agent.id
    ],
  );
}

/**
 * Copy one validated template while capturing hook config bytes outside the copy error path.
 * @throws {Error} rethrows copy errors after marking any tracked hook config uncertain
 */
function copyTrackedInstallerFile(
  project: string,
  destination: string,
  sourcePath: string,
  options: {
    createOnly: boolean;
    mode: number;
    tracker?: HookRegistrationTracker;
  },
): void {
  const isHookConfig = agentForHookConfigPath(destination) !== null;
  let preReadBytes: Buffer | null = null;
  if (isHookConfig) {
    options.tracker?.captureBefore(project, destination);
    try {
      preReadBytes = readFileSync(sourcePath);
    } catch {
      preReadBytes = null;
    }
  }
  try {
    copyInstallerFile(project, destination, sourcePath, {
      createOnly: options.createOnly,
      mode: options.mode,
    });
  } catch (error) {
    if (isHookConfig) options.tracker?.markWriteUncertain(destination);
    throw error;
  }
  if (isHookConfig) {
    options.tracker?.recordCompletedWrite(project, destination, preReadBytes);
  }
}

/**
 * Refresh an admitted project with native filesystem operations and narrow settings transforms.
 *
 * @param options - The project, agent, paths to preserve or replace, and whether to refresh the config version, clean deprecated files, or rely on
 *   the caller's claim admission.
 * @returns nothing; the project holds the refreshed files once this returns
 * @throws {Error} when the manifest has no complete profile for the agent, an installer template is missing, the project fails admission, a retired
 *   file has unreviewed edits or is still in use, or the Codex settings keep invalid permission entries
 */
export function applyInstaller(options: InstallerApplyOptions): void {
  const project = options.projectPath;
  const output = options.output ?? console.log;
  const preserved = new Set(options.preservePaths);
  const replaceable = new Set(options.replaceUserPaths);
  const manifest = loadManifest();
  const profile = manifest.agents[options.agent];
  const agent = getAgentProfile(options.agent);
  if (!profile?.skills_dir)
    throw new Error(`manifest profile for '${options.agent}' is incomplete`);
  assertProjectAdmission(options, profile);
  validateRetiredTimingSelections(project);
  // Both Claude settings files need the same decision from before configureProject advances the saved version.
  const retireLegacy =
    options.agent === "claude" && retiresLegacyClaudeRules(project);
  const retirement = prepareRuntimeRetirement(options);

  let copied = 0;
  let skipped = 0;
  let removed = 0;
  // Copy one template, skipping preserved destinations and existing user-owned files; path admission throws on an unsafe destination.
  // @throws {Error} when the template file is missing or path admission rejects the destination
  const copy = (
    source: string,
    destination: string,
    isUserOwned = false,
  ): void => {
    if (preserved.has(destination)) {
      skipped += 1;
      output(
        `  · ${destination} (preserved local content; this package does not change it)`,
      );
      return;
    }
    assertReviewedDestination(options, destination);
    const target = installerDestination(project, destination);
    if (
      isUserOwned &&
      !replaceable.has(destination) &&
      lstatSync(target, { throwIfNoEntry: false })
    ) {
      skipped += 1;
      output(`  · ${destination} (exists, template not copied)`);
      return;
    }
    const sourcePath = getTemplatePath(source);
    if (!lstatSync(sourcePath, { throwIfNoEntry: false })?.isFile())
      throw new Error(
        `missing installer template: ${sourcePath}. Manifest/template drift detected.`,
      );
    copyTrackedInstallerFile(project, destination, sourcePath, {
      createOnly: isUserOwned && !replaceable.has(destination),
      mode: templateMode(source, destination),
      ...(options.registrationTracker
        ? { tracker: options.registrationTracker }
        : {}),
    });
    copied += 1;
    output(`  ✓ ${destination}`);
  };

  output(`goat-flow install: ${basename(project)} (agent: ${options.agent})`);
  // Old workspace trees can contain unlisted project files. A reviewed upgrade owns only named destinations.
  if (!options.upgrade) migrateInstallerDirectories(project, output);
  for (const directory of manifest.required_dirs)
    installerDirectory(project, directory.replace(/\/$/u, ""));

  // Copy shared docs before config and registrations; hook runtime bytes follow the policy split below.
  copyManifestTemplates(manifest, copy, false);
  prepareProjectAnchors(project, preserved);
  removed += installSkillFiles(options, manifest, profile.skills_dir, copy);
  configureProject(options, preserved);

  installHookFiles(options, profile, manifest, copy, preserved);

  installSettings(options, profile.settings, copy, preserved, retireLegacy);

  // An existing hook config keeps its other content but can still have its registrations rewritten; say so after its "exists" line.
  if (
    profile.hooks_dir &&
    migrateRegistration(
      project,
      agent,
      null,
      preserved,
      options.diagnostic,
      options.registrationTracker,
    )
  )
    output(`  ✓ ${agent.hookConfigFile} (hook registrations updated in place)`);
  removed += finishRuntimeRetirement(options, retirement.files, output);
  clearRetiredTimingSelections(project, () => {
    output(
      "Hook files were updated. Could not clear obsolete state in .goat-flow/state/milestone-timing. Check the directory permissions and retry.",
    );
  });
  // Only ordinary installs merge legacy tasks and choose an initial plan.
  if (!options.upgrade) writeInitialPlanMarker(project);
  removed += retireRenamedPlaybooks(options, retirement.expected, output);
  reportRetiredPathReferences(project, output);
  output(
    `HELPER DONE: ${copied} files copied, ${skipped} skipped, ${removed} stale removed`,
  );
}

/**
 * Reject unresolved customization before any runtime or registration can change.
 * Hashes from an older release's per-agent records count once they agree, because install converts them to shared state unchanged.
 *
 * @param options - admitted install options, including the runtime paths the user reviewed
 * @returns the retired runtime files with their status, and the recorded hashes later retirement checks compare against
 * @throws Error when a registered retired file has edited bytes the user has not reviewed, or local install state needs the public CLI
 */
function prepareRuntimeRetirement(options: InstallerApplyOptions): {
  files: ReturnType<typeof inspectRuntimeRetirement>;
  expected: ReadonlyMap<string, string>;
} {
  const project = options.projectPath;
  const manifest = loadManifest();
  const expected = assertManagedAdmission(options).expectedHashes;
  const retirement = inspectRuntimeRetirement(
    project,
    expected,
    new Set(Object.keys(manifest.file_ownership)),
  );
  const reviewed = new Set(options.reviewedRuntimePaths);
  if (
    retirement.some(
      (file) => file.needsMigrationReview && !reviewed.has(file.path),
    )
  ) {
    throw new Error(
      "Runtime migration is incomplete: review registered local runtime changes before switching registrations or retiring dependencies.",
    );
  }

  return { files: retirement, expected };
}

/** Hook entrypoints retain executable mode; ordinary templates remain data files. */
function templateMode(source: string, destination: string): number {
  return destination.startsWith(".goat-flow/hooks/") &&
    [".sh", ".mjs"].includes(extname(source))
    ? 0o755
    : 0o644;
}

/** Install runtime files after protecting existing providers and before registering the selected agent. */
function installHookFiles(
  options: InstallerApplyOptions,
  profile: InstallManifest["agents"][AgentId],
  manifest: InstallManifest,
  copy: CopyTemplate,
  preserved: ReadonlySet<string>,
): void {
  const project = options.projectPath;
  if (profile.hooks_dir) {
    // Protect Git mutations for enrolled providers before replacing shared policy files.
    protectEnrolledPolicies(project, preserved, options.registrationTracker);
    copyManifestTemplates(manifest, copy, true);
    const hookConfig = profile.hook_config_file;
    if (hookConfig && hookConfig !== profile.settings)
      copy(
        `workflow/hooks/agent-config/${options.agent}-hooks.json`,
        hookConfig,
        true,
      );
  }
}

/**
 * Remove only preview-admitted retired files whose bytes still match what the preview proved, and return their actual count.
 * An unedited file matches its install record; an edited file matches the bytes shown when `--force-path` named it. Any other file stays,
 * with one line saying it no longer runs. While another provider still runs the retired runtime, every file stays and the closing summary
 * reports the cleanup as pending.
 *
 * @param options - admitted install options carrying the preview's removal paths and forced deletions
 * @param retirement - retired runtime files inspected before registrations changed
 * @param output - install log writer
 * @returns how many files were deleted
 * @throws Error when a file is due for deletion but the selected provider's own config still runs the retired runtime, because
 *   re-running this install cannot fix that
 */
function finishRuntimeRetirement(
  options: InstallerApplyOptions,
  retirement: ReturnType<typeof inspectRuntimeRetirement>,
  output: (message: string) => void,
): number {
  const project = options.projectPath;
  const forced = new Map(
    (options.forcedRetirements ?? []).map((file) => [file.path, file.sha256]),
  );
  const removable = retirement.flatMap((file) => {
    // Only rows the preview showed as removals are deleted here.
    if (!options.retirementPaths?.includes(file.path)) return [];
    const sha256 = forced.get(file.path);
    // A named removal stays bound to the preview even if the file now matches the install record.
    if (sha256 !== undefined)
      return [{ ...file, expectedSha256: sha256, canRemove: true }];
    return file.canRemove ? [file] : [];
  });
  const kept = retirement.filter(
    (file) =>
      !removable.some((removal) => removal.path === file.path) &&
      readManagedTargetEvidence(project, file.path).status !== "missing",
  );
  // Nothing retired is left on disk, so no provider dependency needs checking.
  if (removable.length === 0 && kept.length === 0) return 0;
  const references = retiredRuntimeReferences(project);
  const ownReference = references.find(
    (reference) => reference.agent === options.agent,
  );
  // A dependency left in the selected provider's own config is one that re-running this install cannot clear, so a planned deletion
  // fails. With nothing due for deletion the files are simply reported as still in use below.
  if (ownReference && removable.length > 0) {
    throw new Error(
      `Runtime migration is incomplete: ${ownReference.path} still references the retired runtime. The install may have updated project files and registrations before this check. Its dependencies were preserved and no new receipt was written. Migrate the remaining registrations in ${ownReference.path} and retry the public install.`,
    );
  }
  // Other providers still run these files; the install of the last of them removes them.
  if (references.length > 0) {
    output(
      `  · ${removable.length + kept.length} retired runtime file(s) kept: still used by ${references.map((reference) => reference.path).join(", ")}`,
    );
    return 0;
  }
  const removed = removeAdmittedRuntimeFiles(
    project,
    removable,
    forced,
    output,
  );
  // Edited or unrecorded files stay; each line says what that means and how to finish.
  for (const file of kept)
    output(
      `  · ${file.path} (kept: edited or unrecorded retired hook file; ${keptRetiredFileAdvice(file.path, readManagedTargetEvidence(project, file.path).status === "regular")})`,
    );
  return removed;
}

/** Recheck admitted runtime files, report their outcomes and count actual removals. */
function removeAdmittedRuntimeFiles(
  project: string,
  files: readonly RuntimeRetirementFile[],
  forced: ReadonlyMap<string, string>,
  output: (message: string) => void,
): number {
  let removed = 0;
  for (const file of files) {
    switch (removeRetiredRuntimeFile(project, file, true)) {
      case "changed":
        output(`  · ${file.path} (kept: changed after the retirement preview)`);
        break;
      case "removed":
        removed++;
        output(
          forced.has(file.path)
            ? `  ✗ ${file.path} (removed: named by --force-path; Git history can restore committed versions)`
            : `  ✗ ${file.path} (removed verified retired runtime)`,
        );
        break;
    }
  }
  return removed;
}

/** Only undeclared Markdown references belong to skill cleanup; preserve other user files. */
function pruneSkillReferences(
  project: string,
  skill: string,
  expected: ReadonlySet<string>,
  output: (message: string) => void,
): number {
  let removed = 0;
  /**
   * Remove every Markdown file under the directory that the skill's manifest no longer lists, descending into subfolders; it writes to the
   * filesystem by unlinking each stale file.
   */
  const walk = (directory: string): void => {
    const absolute = join(project, directory);
    const stat = lstatSync(absolute, { throwIfNoEntry: false });
    if (!stat) return;
    installerDestination(project, `${directory}/.goat-flow-directory-check`);
    for (const entry of readdirSync(absolute, { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (
        entry.isFile() &&
        entry.name.endsWith(".md") &&
        !expected.has(posix.relative(skill, path))
      ) {
        unlinkSync(installerDestination(project, path));
        removed += 1;
        output(`  ✗ ${path} (removed stale reference)`);
      }
    }
  };
  walk(`${skill}/references`);
  return removed;
}

/** An existing marker or ambiguous directory list always preserves the user's choice. */
function writeInitialPlanMarker(project: string): void {
  if (
    lstatSync(installerDestination(project, PLAN_MARKER_PATH), {
      throwIfNoEntry: false,
    })
  )
    return;
  const versions = versionPlanDirectories(project);
  if (versions.length === 1 && versions[0])
    writeInstallerFile(project, PLAN_MARKER_PATH, `${versions[0]}\n`, {
      createOnly: true,
    });
}

/**
 * Delete an old playbook only when the preview admitted it and its bytes still match what the preview proved: the install record
 * for an unedited copy, or the bytes shown when `--force-path` named an edited one. A symlink, a playbook marked user-owned, or any
 * other copy stays, with one line naming its replacement.
 *
 * @param options - admitted install options carrying the preview's removal paths and forced deletions
 * @param expected - recorded hashes from shared or older per-agent install state
 * @param output - install log writer
 * @returns how many old playbooks were deleted
 */
function retireRenamedPlaybooks(
  options: InstallerApplyOptions,
  expected: ReadonlyMap<string, string>,
  output: (message: string) => void,
): number {
  const forced = new Map(
    (options.forcedRetirements ?? []).map((file) => [file.path, file.sha256]),
  );
  let removed = 0;
  for (const [relative, replacement] of RENAMED_PLAYBOOKS)
    removed += retireOldPlaybook(
      options,
      { relative, replacement, isForced: forced.has(relative) },
      forced.get(relative) ?? expected.get(relative),
      output,
    );
  return removed;
}

/**
 * Report whether the preview admitted deleting this retired path and its bytes still match the hash that admission rested on.
 *
 * @param options - admitted install options carrying the preview's removal paths
 * @param relative - project-relative retired path
 * @param proven - the forced preview bytes or the install record hash; undefined proves nothing
 * @returns true only when deletion is admitted and the current file hash equals `proven`
 */
function isProvenRemoval(
  options: InstallerApplyOptions,
  relative: string,
  proven: string | undefined,
): boolean {
  return (
    options.retirementPaths?.includes(relative) === true &&
    proven !== undefined &&
    hashFile(join(options.projectPath, relative)) === proven
  );
}

/**
 * Delete or keep one old playbook and write its outcome line.
 *
 * @param options - admitted install options carrying the preview's removal paths
 * @param playbook - old path, its replacement, and whether `--force-path` named it
 * @param proven - hash the bytes must still match: the forced preview bytes or the install record; undefined proves nothing
 * @param output - install log writer
 * @returns 1 when the file was deleted, otherwise 0
 */
function retireOldPlaybook(
  options: InstallerApplyOptions,
  playbook: { relative: string; replacement: string; isForced: boolean },
  proven: string | undefined,
  output: (message: string) => void,
): number {
  const { relative, replacement } = playbook;
  const path = join(options.projectPath, relative);
  let canRemove: boolean;
  try {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return 0;
    if (stat.isSymbolicLink()) {
      output(`  · ${relative} (kept symlink; use ${replacement})`);
      return 0;
    }
    installerDestination(options.projectPath, relative);
    if (isUserOwnedPlaybook(readFileSync(path, "utf8"))) {
      output(`  · ${relative} (kept user-owned playbook; use ${replacement})`);
      return 0;
    }
    canRemove = isProvenRemoval(options, relative, proven);
  } catch {
    output(
      `  · ${relative} (kept: unsafe or unreadable old playbook; use ${replacement})`,
    );
    return 0;
  }
  if (canRemove) {
    unlinkSync(path);
    output(
      playbook.isForced
        ? `  ✗ ${relative} (removed: named by --force-path; Git history can restore committed versions)`
        : `  ✗ ${relative} (removed old playbook; use ${replacement})`,
    );
    return 1;
  }
  output(
    `  · ${relative} (kept: edited or unrecorded old playbook; ${keptRetiredFileAdvice(relative, true)})`,
  );
  return 0;
}

/**
 * Report each line in the project's instruction files, scripts, CI workflows and `package.json` that calls a retired path, with what
 * to use instead. Those files are only read for this report; install never changes them. A line that names a guide the project
 * marked as its own is left out, because install keeps that guide.
 *
 * @param project - installed project root
 * @param output - install log writer
 */
function reportRetiredPathReferences(
  project: string,
  output: (message: string) => void,
): void {
  const instructions = [
    ...new Set(getAgentProfiles().map((agent) => agent.instructionFile)),
  ];
  const fs = createFS(project, { boundedReads: true });
  const lines: string[] = [];
  for (const path of [...instructions, ...retiredPathCallerFiles(fs)]) {
    const text = fs.readFile(path);
    if (text === null) continue;
    for (const reference of findRetiredPathReferences(
      text,
      instructions.includes(path),
      fs,
    )) {
      lines.push(
        `  ${path}:${reference.line}: ${reference.token} → ${reference.replacement ?? reference.note}`,
      );
    }
  }
  // A project that calls no retired path gets no heading.
  if (lines.length === 0) return;
  output(
    "Project files that still call removed goat-flow paths or unsupported self-tests (reported only; nothing was changed):",
  );
  for (const line of lines) output(line);
}

/**
 * A first install can create the config. An upgrade needs the saved version until every agent has a verified receipt.
 * Apply the reviewed hook choices now so registration uses them before the project version changes.
 *
 * @param options - selected project and any confirmed project upgrade
 * @param preserved - paths a standalone install must leave untouched
 * @throws Error if the upgrade config is missing or the requested changes cannot be written safely
 */
function configureProject(
  options: InstallerApplyOptions,
  preserved: ReadonlySet<string>,
): void {
  const project = options.projectPath;
  const configPath = ".goat-flow/config.yaml";
  const configFile = installerDestination(project, configPath);
  if (!lstatSync(configFile, { throwIfNoEntry: false })) {
    if (options.upgrade)
      throw new Error("Restore .goat-flow/config.yaml before upgrading.");
    writeInstallerFile(
      project,
      configPath,
      `version: "${getPackageVersion()}"\n\nskills:\n  install: all\n${ensureConfigHooks("")}`,
      { createOnly: true },
    );
  } else if (options.upgrade) {
    const { enable } = options.upgrade;
    transformInstallerFile(project, configPath, (content) =>
      reviewedHookConfig(content, enable),
    );
  } else if (!preserved.has(configPath)) {
    transformInstallerFile(project, configPath, (content) =>
      ensureConfigHooks(
        options.updateConfigVersion ||
          (load(content) as { version?: string }).version !==
            getPackageVersion()
          ? updateConfigVersion(content, getPackageVersion())
          : content,
      ),
    );
  }
}

/**
 * Preserve provider settings while applying the installer's narrowly scoped migrations.
 *
 * @throws {Error} when the Codex settings still hold invalid permission entries after migration, or a template is missing or its destination is
 *   unsafe
 */
function installSettings(
  options: InstallerApplyOptions,
  settingsPath: string | undefined,
  copy: (source: string, destination: string, isUserOwned?: boolean) => void,
  preserved: ReadonlySet<string>,
  retireLegacy: boolean,
): void {
  const project = options.projectPath;
  if (settingsPath) {
    const extension = extname(settingsPath);
    copy(
      `workflow/hooks/agent-config/${options.agent}${extension}`,
      settingsPath,
      true,
    );
    if (!preserved.has(settingsPath))
      migrateProviderSettings(options, settingsPath, retireLegacy);
    if (options.agent === "codex") {
      const problem = validateCodexPermissions(
        readFileSync(join(project, settingsPath), "utf8"),
      );
      if (problem)
        throw new Error(
          `${settingsPath} still has invalid Codex permission entries: ${problem}. Repair the active permission profile before retrying.`,
        );
    }
    if (options.agent === "claude")
      repairLocalSettings(options, preserved, retireLegacy);
  }
}

/**
 * Migrate Claude permissions while recording the exact transformed text outside the write error path.
 * @throws {Error} rethrows transform errors after marking the tracked file uncertain
 */
function migrateTrackedClaudeSettings(
  options: InstallerApplyOptions,
  settingsPath: string,
  retireLegacy: boolean,
  diagnostic: (message: string) => void,
  output: (message: string) => void,
): void {
  const project = options.projectPath;
  options.registrationTracker?.captureBefore(project, settingsPath);
  let transformedText: string | null = null;
  let changed = false;
  try {
    changed = transformInstallerFile(project, settingsPath, (content) => {
      const next = migrateClaudePermissions(content, diagnostic, {
        retireLegacy,
        reviewedUpgrade: options.upgrade !== undefined,
      });
      transformedText = next;
      return next;
    });
  } catch (error) {
    options.registrationTracker?.markWriteUncertain(settingsPath);
    throw error;
  }
  if (!changed) return;
  options.registrationTracker?.recordCompletedWrite(
    project,
    settingsPath,
    transformedText,
  );
  output(
    `  ✓ ${settingsPath} (migrated: stale or superseded permission rules)`,
  );
}

/** Repair one provider's saved permissions without changing unrelated settings. */
function migrateProviderSettings(
  options: InstallerApplyOptions,
  settingsPath: string,
  retireLegacy: boolean,
): void {
  const project = options.projectPath;
  const output = options.output ?? console.log;
  const diagnostic = options.diagnostic ?? console.error;
  if (options.agent === "codex") {
    if (transformInstallerFile(project, settingsPath, migrateCodexFeatures))
      output(`  ✓ ${settingsPath} (migrated: deprecated hooks flag)`);
    if (
      transformInstallerFile(project, settingsPath, (content) =>
        migrateCodexPermissions(content, diagnostic),
      )
    )
      output(`  ✓ ${settingsPath} (migrated: Codex permission profile)`);
  }
  if (options.agent === "claude") {
    migrateTrackedClaudeSettings(
      options,
      settingsPath,
      retireLegacy,
      diagnostic,
      output,
    );
  }
}

/** Apply provider support, saved choices and scan-root admission to one registration. */
function registrationEnabled(
  spec: HookSpec,
  agent: AgentProfile,
  config: ReturnType<typeof loadConfig>["config"],
  scanRoots: HookState["scanRoots"] | undefined,
): boolean {
  const configured =
    config.hooks[spec.id] ??
    (spec.id === "gruff-code-quality"
      ? config.hooks["gruff-on-change"]
      : undefined);
  return (
    !isUnsupportedHook(agent, spec.id) &&
    (configured?.enabled ?? spec.defaultEnabled) &&
    (spec.id !== "post-turn-safety" ||
      ["implicit", "configured"].includes(scanRoots?.status ?? ""))
  );
}

type InstallManifest = ReturnType<typeof loadManifest>;
type CopyTemplate = (
  source: string,
  destination: string,
  isUserOwned?: boolean,
) => void;

/**
 * Refuse unsafe projects, incomplete profiles and unresolved version or policy decisions before writes.
 *
 * @throws {Error} for an invalid root or profile, a blocked version, an unapproved policy change or unreadable config or ownership files
 */
function assertProjectAdmission(
  options: InstallerApplyOptions,
  profile: InstallManifest["agents"][AgentId],
): void {
  const project = options.projectPath;
  if (!lstatSync(project, { throwIfNoEntry: false })?.isDirectory())
    throw new Error(`${project} is not a directory`);
  if (
    (profile.hooks_dir || profile.deny_hook || profile.hook_config_file) &&
    (!profile.hooks_dir || !profile.deny_hook)
  ) {
    throw new Error(
      `manifest hook profile for '${options.agent}' is incomplete`,
    );
  }
  const blocker = installerVersionBlocker(project);
  if (blocker) throw new Error(blocker);
  assertReviewedPolicy(options);
}

/**
 * Refuse an unlisted template before copying any bytes to that path.
 *
 * @throws Error if this package destination was absent from the confirmed project review
 */
function assertReviewedDestination(
  options: InstallerApplyOptions,
  path: string,
): void {
  if (options.upgrade && !options.upgrade.paths.includes(path))
    throw new Error(
      `Unreviewed destination ${path}. Review the upgrade again.`,
    );
}

/**
 * A pending policy change must still match the proposal the user reviewed. An ordinary install cannot approve it with a force flag.
 *
 * @throws Error when the policy still requires approval or changed after review
 */
function assertReviewedPolicy(options: InstallerApplyOptions): void {
  const project = options.projectPath;
  const policy = inspectPolicyUpgrade(
    project,
    getTemplatePath("workflow/hooks"),
  );
  if (
    policy &&
    (!options.hasManagedAdmission ||
      !isDeepStrictEqual(policy, options.upgrade?.policy))
  ) {
    throw new Error(
      `GitHub policy review is required before installation. Review the choices and affected files on the newer dashboard Hooks page, then retry. Force cannot approve this change. To review all agents, run ${pinnedGoatFlowCommand(`upgrade ${quoteManagedInstallProjectArgument(project)}`)}.`,
    );
  }
}

/**
 * Keep direct writer calls out of managed or legacy local state; the public caller owns migration and claims.
 *
 * @throws {Error} when a direct call meets legacy or managed local state that the public CLI must migrate, or the state baseline is malformed
 */
function assertManagedAdmission(
  options: InstallerApplyOptions,
): ReturnType<typeof readManagedInstallStateFacade> {
  const project = options.projectPath;
  // Each refusal below names the public install of this release, which takes the claims this direct path lacks.
  const publicInstall = pinnedGoatFlowCommand(
    `install ${JSON.stringify(project)} --agent ${JSON.stringify(options.agent)}`,
  );
  if (
    !options.hasManagedAdmission &&
    [".goat-flow/install-state", ".goat-flow/write-claims"].some((path) =>
      lstatSync(join(project, path), { throwIfNoEntry: false }),
    )
  ) {
    throw new Error(
      `legacy local state requires migration. Run: ${publicInstall}`,
    );
  }
  if (
    !options.hasManagedAdmission &&
    lstatSync(join(project, ".goat-flow/state/install/managed.json"), {
      throwIfNoEntry: false,
    })
  ) {
    throw new Error(
      `managed install state requires the public CLI. Run: ${publicInstall}`,
    );
  }
  if (
    !options.hasManagedAdmission &&
    [
      ".goat-flow/learning-loop/decisions/README.md",
      ".goat-flow/decisions/README.md",
    ].some((path) => lstatSync(join(project, path), { throwIfNoEntry: false }))
  ) {
    throw new Error(
      `decisions guide ownership requires the public CLI. Run: ${publicInstall}`,
    );
  }
  const baseline = readManagedInstallStateFacade(project);
  if (baseline.status === "malformed-blocking")
    throw new Error(
      baseline.error ??
        "Managed install state requires repair through the public CLI.",
    );
  return baseline;
}

/** Copy only the selected manifest group; hooks remain after registration admission. */
function copyManifestTemplates(
  manifest: InstallManifest,
  copy: CopyTemplate,
  isHookGroup: boolean,
): void {
  for (const [destination, ownership] of Object.entries(
    manifest.file_ownership,
  )) {
    if (
      destination.startsWith(".goat-flow/hooks/") !== isHookGroup ||
      !ownership.source
    )
      continue;
    if (
      ownership.ownership === "system-owned" ||
      (!isHookGroup && ownership.ownership === "user-owned")
    )
      copy(ownership.source, destination, ownership.ownership === "user-owned");
  }
}

/**
 * Refresh manifest skills, then honor explicit deprecated-skill cleanup.
 * It writes the skill files, and when cleanup is requested it removes deprecated skill folders from the filesystem.
 */
function installSkillFiles(
  options: InstallerApplyOptions,
  manifest: InstallManifest,
  skillsDirectory: string,
  copy: CopyTemplate,
): number {
  const project = options.projectPath;
  const output = options.output ?? console.log;
  let removed = 0;
  for (const skill of manifest.skills.canonical) {
    const files = getSkillFiles(skill);
    for (const file of files)
      copy(
        `workflow/skills/${skill}/${file}`,
        posix.join(skillsDirectory, skill, file),
      );
    // An unlisted local reference has no approved deletion in a project upgrade.
    if (!options.upgrade)
      removed += pruneSkillReferences(
        project,
        posix.join(skillsDirectory, skill),
        new Set(files),
        output,
      );
  }
  if (options.cleanDeprecated) {
    for (const skill of manifest.skills.stale_names) {
      const path = posix.join(skillsDirectory, skill);
      if (!lstatSync(join(project, path), { throwIfNoEntry: false })) continue;
      installerDestination(project, `${path}/.goat-flow-directory-check`);
      rmSync(join(project, path), { recursive: true });
      removed += 1;
      output(`  ✗ ${path} (removed)`);
    }
  }

  return removed;
}

/** Repair an existing Claude override without creating one or widening its authority. */
function repairLocalSettings(
  options: InstallerApplyOptions,
  preserved: ReadonlySet<string>,
  retireLegacy: boolean,
): void {
  const project = options.projectPath;
  const output = options.output ?? console.log;
  const diagnostic = options.diagnostic ?? console.error;
  const localSettings = ".claude/settings.local.json";
  if (
    !preserved.has(localSettings) &&
    lstatSync(installerDestination(project, localSettings), {
      throwIfNoEntry: false,
    })
  ) {
    if (
      transformInstallerFile(project, localSettings, (content) =>
        migrateClaudePermissions(content, diagnostic, {
          retireLegacy,
          reviewedUpgrade: options.upgrade !== undefined,
        }),
      )
    )
      output(
        `  ✓ ${localSettings} (migrated: stale or superseded permission rules)`,
      );
  }
}

/**
 * Invalid enrolled provider JSON refuses migration; unrelated malformed settings stay untouched.
 * The error names the file, because install checks every agent's config and the broken one may belong to an agent the user did not select.
 *
 * @throws {Error} when an enrolled provider's settings file is invalid JSON, so Git protection cannot be established
 */
function readRegistrationObject(
  content: string,
  selectedHook: string | null,
  path: string,
): object | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    if (
      selectedHook &&
      /(?:deny-dangerous|deny-git-mutations|post-turn-safety|gruff-code-quality)\.(?:sh|mjs)/u.test(
        content,
      )
    ) {
      throw new Error(
        `Cannot establish Git protection: ${path} is not valid JSON; existing runtime preserved`,
      );
    }
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    return null;
  return parsed;
}

/** Seed the folder anchor and append only the missing dependency ignore rule. */
function prepareProjectAnchors(
  project: string,
  preserved: ReadonlySet<string>,
): void {
  const anchor = ".goat-flow/logs/sessions/.gitkeep";
  if (
    !lstatSync(installerDestination(project, anchor), { throwIfNoEntry: false })
  )
    writeInstallerFile(project, anchor, "", { createOnly: true });

  const ignore = ".gitignore";
  if (!preserved.has(ignore)) {
    const path = installerDestination(project, ignore);
    const before = lstatSync(path, { throwIfNoEntry: false })
      ? readFileSync(path, "utf8")
      : "";
    const next = ensureIgnoreEntry(before, "node_modules/");
    if (next !== before) writeInstallerFile(project, ignore, next);
  }
}

/** Existing providers receive Git protection before shared policy bytes change. */
function protectEnrolledPolicies(
  project: string,
  preserved: ReadonlySet<string>,
  tracker?: HookRegistrationTracker,
): void {
  for (const installedAgent of getAgentProfiles()) {
    if (installedAgent.hookConfigFile)
      migrateRegistration(
        project,
        installedAgent,
        "deny-git-mutations",
        preserved,
        console.error,
        tracker,
      );
  }
}
