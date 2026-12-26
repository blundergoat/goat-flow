/**
 * Build one read-only upgrade preview for all enrolled agents.
 * Show the current hook registrations alongside the protection choices the upgrade would keep.
 * Merge shared destinations so the owner reviews each file once before any records move or files change.
 */
import { DECISIONS_README_PATH } from "./decisions-readme-transfer.js";
import { loadConfig } from "./config/reader.js";
import { formatIndex } from "./learning-loop-index/format-index.js";
import {
  INDEX_BUCKETS,
  parseBucket,
  resolveIndexBucketPaths,
} from "./learning-loop-index/parse-bucket.js";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { inspectPolicyUpgrade } from "../../workflow/hooks/hook-policy-state.cjs";
import { pinnedGoatFlowCommand } from "./advised-command.js";
import { getAgentProfile, getAgentProfiles } from "./agents/registry.js";
import { classifyProjectState } from "./classify-state.js";
import type { ParsedCLI } from "./cli-types.js";
import { readConfiguredHookChoices } from "./config/writer.js";
import { reviewedHookConfig } from "./installer/config.js";
import { permissionChangeLines } from "./install-settings-preview.js";
import { createFS } from "./facts/fs.js";
import {
  buildInstallPreview,
  hasManagedProviderRegistration,
  versionAdmissionBlocker,
} from "./install-command.js";
import {
  retiredClaudeDenyRules,
  retiresLegacyClaudeRules,
  type RetiredDenyReplacement,
} from "./installer/claude-permissions.js";
import {
  hasLegacyLocalState,
  installStateRelativeDirectory,
} from "./local-state-migration.js";
import { quoteManagedInstallProjectArgument } from "./managed-install-evidence.js";
import type { ManagedSetupAuthority } from "./managed-setup-authority.js";
import {
  blocksManagedSetup,
  isBlockingManagedFile,
  managedInstallMigratedAgents,
  plannedManagedInstallCutoverMarkers,
  selectedManagedReceiptProblems,
  type ManagedSetupAction,
  type ManagedSetupPreview,
  type ManagedSetupPreviewFile,
} from "./managed-setup-preview.js";
import {
  readManagedInstallStateFacade,
  type ManagedInstallStateFacade,
} from "./managed-setup-state.js";
import { readManagedTargetEvidence } from "./managed-setup-write-set.js";
import { getPackageVersion, getTemplatePath } from "./paths.js";
import {
  RETIRED_RUNTIME_PATHS,
  RETIRED_TIMING_PATHS,
} from "./retired-paths.js";
import {
  entryReferencesScript,
  isAgentHookJsonObject,
} from "./server/agent-hook-command.js";
import {
  deriveManagedHookDesiredState,
  readAgentHookState,
} from "./server/agent-hook-writer.js";
import { readAllHookStates, type HookState } from "./server/hook-registrar.js";
import { listHookSpecs } from "./server/hooks-registry.js";
import type { AgentId } from "./types.js";
import { compareVersions, isReleaseVersion } from "./version-compare.js";

const UPGRADE_PREVIEW_SCHEMA = "goat-flow.upgrade-preview.v1" as const;

/** `current` needs nothing, `approval-needed` lists changes waiting for the owner, `blocked` must be repaired before any upgrade. */
type UpgradeVerdict = "current" | "approval-needed" | "blocked";

/** Reasons to call out a repair, protection change or local edit before listing individual files. */
type UpgradeAttentionKind =
  | "blocker"
  | "guard-loss"
  | "deny-rule"
  | "policy-review"
  | "unverified-replacement"
  | "edited-official-file"
  | "missing-official-file"
  | "edited-retired-hook";

/** One item the owner reads before the change list; `agents` is empty for a project-wide item. */
interface UpgradeAttention {
  kind: UpgradeAttentionKind;
  agents: AgentId[];
  path: string | null;
  message: string;
}

/** One hook's saved choice and current registration for one enrolled agent. */
interface UpgradeAgentHook {
  hook: string;
  saved: "on" | "off" | "not saved";
  status: string;
  runsRetiredHook: boolean;
}

/** One enrolled agent, the evidence that enrolled it, and how many listed changes its install makes. */
interface UpgradeAgent {
  agent: AgentId;
  enrolledBy: string[];
  changes: number;
  hooks: UpgradeAgentHook[];
}

/** One durable destination, merged across the agents whose install touches it. */
interface UpgradeChange {
  path: string;
  ownership: ManagedSetupPreviewFile["ownership"];
  action: ManagedSetupAction;
  state: ManagedSetupPreviewFile["state"];
  agents: AgentId[];
  reason: string;
}

/** A merged change plus the install row it came from, kept internal so output carries only public fields. */
type MergedRow = UpgradeChange & { file: ManagedSetupPreviewFile };

/**
 * The CLI and dashboard share this preview schema.
 * Only a pending review can supply a confirmation question and review ID. Both fields stay null for blocked or current projects.
 */
export interface UpgradePreview {
  schemaVersion: typeof UPGRADE_PREVIEW_SCHEMA;
  reviewId: string | null;
  confirmationQuestion: string | null;
  projectPath: string;
  savedVersion: string | null;
  targetVersion: string;
  verdict: UpgradeVerdict;
  attention: UpgradeAttention[];
  agents: UpgradeAgent[];
  changes: UpgradeChange[];
  kept: UpgradeChange[];
  localState: string[];
  nextSteps: string[];
  limits: string[];
}

/** Project facts read once, before any agent's install preview. */
interface ProjectReadings {
  blockers: UpgradeAttention[];
  combinedGuard: boolean;
  enrolled: Map<AgentId, string[]>;
  policyReview: ReturnType<typeof inspectPolicyUpgrade>;
  hasLegacyState: boolean;
  hookStates: HookState[];
  /** Hooks with a choice saved in the config, read with the config parser so every valid YAML layout counts. */
  savedHookIds: ReadonlySet<string>;
}

/** A retired Bash hook still enforces this guard even though the proposed settings would turn it off. */
interface GuardToPreserve {
  attention: UpgradeAttention;
  hookId: string;
}

/** The policy choice at this stage of the review. Legacy registrations can still require a guard to stay on. */
interface HookChoiceForReview {
  isOn: boolean | null;
  isProposed: boolean;
}

// The reviewed upgrade replaces listed official files under one approval, so conflicts preview as granted; path safety stays refused.
const REVIEWED_UPGRADE_AUTHORITY: ManagedSetupAuthority = {
  shouldReplaceAllManagedConflicts: true,
  namedPaths: [],
  shouldReplaceNamedUserOwned: false,
};

// Actions that change bytes on disk, plus protect, which waits on the owner; the rest leave files as they are.
const CHANGE_ACTIONS = new Set<ManagedSetupAction>([
  "create",
  "replace",
  "regenerate",
  "migrate",
  "remove",
  "protect",
]);

// Old state folders install relocates on its first apply, with where each one goes.
const LEGACY_STATE_MOVES: readonly (readonly [string, string])[] = [
  [".goat-flow/install-state", ".goat-flow/state/install"],
  [".goat-flow/write-claims", ".goat-flow/state/locks"],
];

const LIMITS = [
  "Read-only: this preview migrated no state, took no write claims, wrote no receipts and ran no project hook code.",
  "Dashboard Sync alone refreshes hooks; it does not update the project version or the other files listed here.",
  "The npm package is chosen and installed separately; this preview compares the project with the running goat-flow release.",
] as const;

/**
 * Read one regular project file as text without following links.
 *
 * @param projectPath - selected project root
 * @param relativePath - project-relative file
 * @returns the text, or null when the file is absent, linked, non-regular or unreadable
 */
function readRegularText(
  projectPath: string,
  relativePath: string,
): string | null {
  // A missing or redirected file has no text the upgrade could act on.
  if (readManagedTargetEvidence(projectPath, relativePath).status !== "regular")
    return null;
  try {
    return readFileSync(join(projectPath, relativePath), "utf8");
  } catch {
    // A file that vanished or became unreadable since the check is treated as absent.
    return null;
  }
}

/**
 * Describe a thrown reader error in one short line for a blocker message.
 *
 * @param error - value a reader threw
 * @returns its first line, at most 200 characters
 */
function firstLine(error: unknown): string {
  return (
    (error instanceof Error ? error.message : String(error))
      .split("\n")[0]
      ?.slice(0, 200) ?? ""
  );
}

/**
 * Build a project-wide blocker item.
 *
 * @param message - repair the owner must make before upgrading
 * @param path - file or folder to repair; null when no single path applies
 * @returns the attention item
 */
function blocker(message: string, path: string | null): UpgradeAttention {
  return { kind: "blocker", agents: [], path, message };
}

/**
 * Name every enrolled agent with the evidence that enrolled it: install receipts, older install records or goat-flow registrations.
 *
 * @param projectPath - selected project root
 * @param facade - install records read before the review
 * @returns enrolment reasons keyed by agent, in registry order
 */
function enrolledAgents(
  projectPath: string,
  facade: ManagedInstallStateFacade,
): Map<AgentId, string[]> {
  const receipts = facade.state?.receipts ?? [];
  // A retry can find migrated records even before the installer verifies each agent and writes its receipt.
  const legacyAgents = managedInstallMigratedAgents(projectPath, facade);
  const enrolled = new Map<AgentId, string[]>();
  // Registry order keeps text and JSON output stable whichever evidence was found first.
  for (const profile of getAgentProfiles()) {
    const reasons: string[] = [];
    const receipt = receipts.find((entry) => entry.agent === profile.id);
    if (receipt)
      reasons.push(`install receipt from ${receipt.goatFlowVersion}`);
    else if (legacyAgents.has(profile.id))
      reasons.push("install record from an earlier release");
    // A provider config holding goat-flow hooks shows the developer enrolled it, even without an install record.
    if (hasManagedProviderRegistration(projectPath, profile.id))
      reasons.push("goat-flow hook registrations");
    if (reasons.length > 0) enrolled.set(profile.id, reasons);
  }
  return enrolled;
}

/**
 * Run a reader and turn a thrown error into a blocker, so one unreadable file does not hide the rest of the preview.
 *
 * @param blockers - list that receives the blocker
 * @param read - reader to run
 * @param fallback - value used when the reader throws
 * @param explain - turns the error's first line into the owner's repair message and path
 * @returns the reader's value, or the fallback after recording a blocker
 */
function readOrBlock<T>(
  blockers: UpgradeAttention[],
  read: () => T,
  fallback: T,
  explain: (reason: string) => UpgradeAttention,
): T {
  try {
    return read();
  } catch (error) {
    // Install refuses the same unreadable input, so the preview reports the repair instead of failing.
    blockers.push(explain(firstLine(error)));
    return fallback;
  }
}

/**
 * Name the hooks with a choice saved in the project config, parsed as YAML so every valid layout counts.
 *
 * @param projectPath - selected project root
 * @returns saved hook IDs; empty when the config is absent, linked or not valid YAML
 */
function readSavedHookIds(projectPath: string): ReadonlySet<string> {
  const text = readRegularText(projectPath, ".goat-flow/config.yaml") ?? "";
  return new Set(Object.keys(readConfiguredHookChoices(text)));
}

/**
 * Read the project facts every agent's preview depends on, recording each unreadable one as a blocker.
 *
 * @param projectPath - selected project root
 * @param savedVersion - project release used when the retired guard lacks a stamp
 * @returns readings plus project-wide blockers
 */
function readProject(
  projectPath: string,
  savedVersion: string | null,
): ProjectReadings {
  const blockers: UpgradeAttention[] = [];
  const facade = readManagedInstallStateFacade(projectPath);
  // Unreadable or disagreeing install records cannot tell which files goat-flow installed.
  if (facade.status === "malformed-blocking" || facade.status === "conflicting")
    blockers.push(
      blocker(
        `Install records are ${facade.status === "conflicting" ? "conflicting" : "malformed"}: ${facade.error ?? "inspect them with goat-flow status"}. Repair them before upgrading.`,
        ".goat-flow/state/install",
      ),
    );
  const enrolled = enrolledAgents(projectPath, facade);
  const [firstAgent] = enrolled.keys();
  // Without an enrolled agent there is nothing to upgrade; a first install is a different command.
  if (firstAgent === undefined)
    blockers.push(
      blocker(
        `No enrolled agent found: no install record or goat-flow hook registration names one. For a first install run ${pinnedGoatFlowCommand(`install ${quoteManagedInstallProjectArgument(projectPath)} --agent <id>`)}.`,
        null,
      ),
    );
  const versionBlocker =
    firstAgent === undefined
      ? null
      : versionAdmissionBlocker(projectPath, firstAgent);
  if (versionBlocker)
    blockers.push(blocker(versionBlocker, ".goat-flow/config.yaml"));
  return {
    blockers,
    combinedGuard: guardPredatesGitSplit(projectPath, savedVersion),
    enrolled,
    policyReview: readOrBlock(
      blockers,
      () =>
        inspectPolicyUpgrade(projectPath, getTemplatePath("workflow/hooks")),
      null,
      (reason) =>
        blocker(
          `Policy choices or ownership files could not be read safely (${reason}). Repair the hook configuration before upgrading.`,
          ".goat-flow/config.yaml",
        ),
    ),
    hasLegacyState: readOrBlock(
      blockers,
      () => hasLegacyLocalState(projectPath),
      false,
      (reason) =>
        blocker(
          `Local state folders cannot be inspected safely (${reason}). Repair them before upgrading.`,
          ".goat-flow",
        ),
    ),
    hookStates: readOrBlock(
      blockers,
      () => readAllHookStates(projectPath),
      [],
      (reason) =>
        blocker(
          `Hook choices could not be read (${reason}). Repair .goat-flow/config.yaml before upgrading.`,
          ".goat-flow/config.yaml",
        ),
    ),
    savedHookIds: readSavedHookIds(projectPath),
  };
}

/** ADR-060 reserves an unknown inherited decisions guide for explicit adoption by path. */
function needsNamedAdoption(row: MergedRow): boolean {
  return (
    row.path === DECISIONS_README_PATH &&
    row.state === "local-preserved" &&
    row.file.oldExpectedSha256 === null
  );
}

/**
 * Explain which local edits the upgrade replaces and which retired hooks it keeps on disk.
 *
 * @param row - merged row
 * @returns the row as the reviewed upgrade will act on it
 */
function asReviewedUpgrade(row: MergedRow): MergedRow {
  if (needsNamedAdoption(row)) return row;
  if (
    row.file.authority !== "granted-managed" &&
    row.state !== "local-preserved"
  )
    return row;
  if (RETIRED_RUNTIME_PATHS.includes(row.path))
    return {
      ...row,
      action: "preserve",
      reason: RETIRED_TIMING_PATHS.includes(row.path)
        ? "Kept your edits. Install removes the reminder registrations."
        : "Kept: it differs from goat-flow's copy. Its registrations move to the Node hooks, so it stops running.",
    };
  if (row.state === "missing")
    return {
      ...row,
      action: "create",
      reason: "Restores the missing file from the release copy on approval.",
    };
  return {
    ...row,
    action: "replace",
    reason:
      "Replaced on approval: it differs from goat-flow's copy, and the upgrade installs the release copy over the local edits.",
  };
}

/**
 * Merge per-agent install rows into one list, keeping the row that acts and naming every agent whose install touches the path.
 * Invariant: each path appears once, and a writing action always outranks a no-op row for the same path.
 *
 * @param previews - one install preview per enrolled agent
 * @returns merged rows sorted by path
 */
function mergeRows(previews: readonly ManagedSetupPreview[]): MergedRow[] {
  const merged = new Map<string, MergedRow>();
  for (const preview of previews) {
    for (const file of preview.files) {
      // Another agent's install owns a peer-managed row and lists it there.
      if (file.state === "peer-managed") continue;
      const existing = merged.get(file.path);
      const row: MergedRow = {
        path: file.path,
        ownership: file.ownership,
        action: file.action,
        state: file.state,
        agents: [...(existing?.agents ?? []), preview.agent],
        reason: file.reason,
        file,
      };
      // The first agent to list a path supplies its row until an agent that changes it appears.
      if (
        !existing ||
        (!CHANGE_ACTIONS.has(existing.action) &&
          CHANGE_ACTIONS.has(file.action))
      )
        merged.set(file.path, row);
      else existing.agents.push(preview.agent);
    }
  }
  return [...merged.values()]
    .map(asReviewedUpgrade)
    .sort((left, right) => left.path.localeCompare(right.path));
}

/**
 * Report a hook's saved choice, because a hook with no saved choice is decided by install's default or the policy review.
 *
 * @param savedHookIds - hooks with a saved choice in the project config
 * @param hookState - registrar state carrying the effective choice
 * @returns on, off, or not saved when the config holds no choice for the hook
 */
function savedChoice(
  savedHookIds: ReadonlySet<string>,
  hookState: HookState,
): UpgradeAgentHook["saved"] {
  // A missing choice is decided by install's carry-forward or the policy review, not by the owner yet.
  if (!savedHookIds.has(hookState.id)) return "not saved";
  return hookState.enabled ? "on" : "off";
}

/** Read registrations for the guard comparison. Missing settings contribute no commands. */
function readHookConfig(
  projectPath: string,
  path: string | null,
): Record<string, unknown> {
  const text = path && readRegularText(projectPath, path);
  if (!text) return {};
  try {
    const config: unknown = JSON.parse(text);
    return isAgentHookJsonObject(config) ? config : {};
  } catch {
    // A hand-edited file may contain invalid JSON. The separate config check blocks approval and names the file.
    return {};
  }
}

/**
 * Identify managed Bash registrations in the provider's actual event rows.
 * A permission or comment mentioning the same filename does not run the guard.
 *
 * @param projectPath - selected project root
 * @param agent - enrolled agent
 * @returns registered script names, empty for missing or invalid settings
 */
function registeredBashScripts(
  projectPath: string,
  agent: AgentId,
): Set<string> {
  const profile = getAgentProfile(agent);
  const scripts = new Set<string>();
  const config = readHookConfig(projectPath, profile.hookConfigFile);
  for (const spec of listHookSpecs()) {
    if (spec.unsupportedAgents?.[agent]) continue;
    // Antigravity gives each named hook its own event map and enabled switch.
    const events = agent === "antigravity" ? config[spec.id] : config.hooks;
    if (!isAgentHookJsonObject(events) || events.enabled === false) continue;
    const [target] = deriveManagedHookDesiredState(
      profile,
      spec,
      true,
    ).registrationTargets;
    const entries = target && events[target.event];
    const script = `${spec.id}.sh`;
    if (
      Array.isArray(entries) &&
      entries.some((entry) => entryReferencesScript(entry, script))
    )
      scripts.add(script);
  }
  return scripts;
}

// The 1.16.0 guard enforced both policies; 1.17.0 split Git writes into their own hook and saved a choice for it.
const COMBINED_GUARD = "deny-dangerous.sh";
const GIT_WRITE_HOOK = "deny-git-mutations";

/** Hooks can be synced independently. Prefer the shared script's release stamp over the project version. */
function guardPredatesGitSplit(
  projectPath: string,
  savedVersion: string | null,
): boolean {
  const script = readRegularText(
    projectPath,
    `.goat-flow/hooks/${COMBINED_GUARD}`,
  );
  const stamp = script?.match(
    /^# goat-flow-hook-version: (\d+\.\d+\.\d+)\s*$/mu,
  );
  const version = stamp?.[1] ?? savedVersion;
  return (
    version !== null &&
    isReleaseVersion(version) &&
    compareVersions(version, "1.17.0") < 0
  );
}

/**
 * Identify which retired Bash script covered this hook, including the combined guard in 1.16.0.
 *
 * @param scripts - Bash scripts in the agent's registered commands
 * @param hookId - current hook to check
 * @param combinedGuard - whether the installed deny-dangerous script predates the Git policy split
 * @returns the retired script name, or null when no retired entrypoint enforced the hook
 */
function retiredEntrypoint(
  scripts: ReadonlySet<string>,
  hookId: string,
  combinedGuard: boolean,
): string | null {
  if (scripts.has(`${hookId}.sh`)) return `${hookId}.sh`;
  // Before the split, the combined guard also blocked Git writes such as push, commit and hard reset.
  return hookId === GIT_WRITE_HOOK &&
    combinedGuard &&
    scripts.has(COMBINED_GUARD)
    ? COMBINED_GUARD
    : null;
}

/**
 * Find the guards the upgrade must keep enabled when replacing a Bash hook that ignored its saved choice.
 *
 * @param projectPath - selected project root
 * @param readings - saved choices and policy proposal. Receives a blocker if a registered guard lacks usable scan roots.
 * @returns the hook ID and explanation for each affected agent and guard
 */
function guardsToKeepEnabled(
  projectPath: string,
  readings: ProjectReadings,
): GuardToPreserve[] {
  const guardsToPreserve: GuardToPreserve[] = [];
  for (const agent of readings.enrolled.keys()) {
    const scripts = registeredBashScripts(projectPath, agent);
    for (const hookState of readings.hookStates) {
      const script = retiredEntrypoint(
        scripts,
        hookState.id,
        readings.combinedGuard,
      );
      if (script && hookState.scanRoots?.issue) {
        readings.blockers.push(
          blocker(
            `Cannot keep ${hookState.id} running. ${hookState.scanRoots.issue}`,
            ".goat-flow/config.yaml",
          ),
        );
        continue;
      }
      const choice = policyHookChoice(readings, hookState.id);
      // The new launcher honors Off. Carry protection forward only when a registered script currently ignores that choice.
      if (script === null || choice.isOn !== false) continue;
      const coverage =
        script === COMBINED_GUARD && hookState.id === GIT_WRITE_HOOK
          ? `, which ignores the saved choice and also blocks Git writes such as push, commit and hard reset; ${GIT_WRITE_HOOK} owns those now`
          : ", which ignores the saved choice";
      guardsToPreserve.push({
        hookId: hookState.id,
        attention: {
          kind: "guard-loss",
          agents: [agent],
          path: getAgentProfile(agent).hookConfigFile,
          message: `${agent} runs the retired Bash hook ${script}${coverage}. The upgrade keeps ${hookState.id} on and registers it for all enrolled agents (${[...readings.enrolled.keys()].join(", ")}).`,
        },
      });
    }
  }
  return guardsToPreserve;
}

/**
 * Use the pending policy proposal when it covers this hook. Otherwise use the effective choice supplied by the caller.
 *
 * @param readings - project readings
 * @param hookId - policy hook named by a retired rule's replacement
 * @returns the choice and its source. A null choice means neither the policy proposal nor the hook state supplied a value.
 */
function policyHookChoice(
  readings: ProjectReadings,
  hookId: string,
): HookChoiceForReview {
  const review = readings.policyReview;
  if (review && hookId in review.requested)
    return {
      isOn: review.requested[hookId as keyof typeof review.requested],
      isProposed: true,
    };
  const hookState = readings.hookStates.find((state) => state.id === hookId);
  return { isOn: hookState?.enabled ?? null, isProposed: false };
}

/**
 * Explain what will cover a retired Claude deny rule and whether the replacement will be active.
 *
 * @param replacement - the replacement ADR-065 recorded for the rule
 * @param missingRules - exact rules still needed to complete the pair
 * @param readings - project readings for the replacement hook's choice
 * @returns one sentence the owner can act on
 */
function replacementSentence(
  replacement: RetiredDenyReplacement,
  missingRules: string[],
  readings: ProjectReadings,
): string {
  if (replacement.kind === "none")
    return "Nothing replaces it: it also blocked application code such as a secrets page. Install keeps your other deny rules, such as those for .env and key files.";
  if (replacement.kind === "reviewed-rule")
    return missingRules.length === 0
      ? "Both exact rules for credentials.json are already saved."
      : `The upgrade adds the missing exact ${missingRules.length === 1 ? "deny" : "denies"} for ${missingRules.join(" and ")}.`;
  const { isOn, isProposed } = policyHookChoice(readings, replacement.hookId);
  // A pending policy review decides the hook, so name install's proposal rather than a settled outcome.
  if (isProposed)
    return `The ${replacement.hookId} hook covers it instead; install proposes it ${isOn ? "on" : "off"} in the policy review below${isOn ? "." : ", so nothing blocks it unless you choose on there."}`;
  if (isOn === null) return `The ${replacement.hookId} hook covers it instead.`;
  return isOn
    ? `The ${replacement.hookId} hook covers it instead and is on.`
    : `The ${replacement.hookId} hook covers it instead, but that hook is saved Off, so nothing blocks it after the upgrade.`;
}

/**
 * Explain the effect of each retired Claude deny rule removed from shared or local settings.
 *
 * @param projectPath - selected project root
 * @param readings - project readings for replacement hook choices
 * @returns one attention item per saved retired rule
 */
function retiredDenyRules(
  projectPath: string,
  readings: ProjectReadings,
): UpgradeAttention[] {
  // Only Claude's settings carry these rule spellings.
  if (
    !readings.enrolled.has("claude") ||
    !retiresLegacyClaudeRules(projectPath)
  )
    return [];
  return [".claude/settings.json", ".claude/settings.local.json"].flatMap(
    (settingsPath) =>
      retiredClaudeDenyRules(
        readRegularText(projectPath, settingsPath) ?? "",
      ).map((entry): UpgradeAttention => ({
        kind: "deny-rule",
        agents: ["claude"],
        path: settingsPath,
        message: `Install removes the retired deny rule ${entry.rule}. ${replacementSentence(entry.replacement, entry.missingRules, readings)}`,
      })),
  );
}

/** Show changes to the active Codex permission profile before the user answers the confirmation question. */
function codexPermissionChanges(
  projectPath: string,
  readings: ProjectReadings,
): UpgradeAttention[] {
  const path = getAgentProfile("codex").settingsFile;
  if (!path || !readings.enrolled.has("codex")) return [];
  const text = readRegularText(projectPath, path);
  if (text === null) return [];
  const changes = permissionChangeLines(text, "codex");
  return changes.length
    ? [
        {
          kind: "deny-rule",
          agents: ["codex"],
          path,
          message: `Codex permission changes in ${path}: ${changes.join("; ")}`,
        },
      ]
    : [];
}

/**
 * Name enrolled agents whose hook config is not valid JSON: install leaves it untouched, so they get no goat-flow hooks.
 *
 * @param projectPath - selected project root
 * @param agents - enrolled agents
 * @returns one attention item per unreadable config
 */
function unreadableHookConfigs(
  projectPath: string,
  agents: readonly AgentId[],
): UpgradeAttention[] {
  const [anySpec] = listHookSpecs();
  // The registry always ships hooks; without one there is no registration to read.
  if (anySpec === undefined) return [];
  return agents.flatMap((agent): UpgradeAttention[] => {
    const profile = getAgentProfile(agent);
    // Invalid JSON is the case the reader reports; a missing config is created by install.
    if (
      profile.hookConfigFile === null ||
      !readAgentHookState(projectPath, profile, anySpec).configInvalid
    )
      return [];
    return [
      {
        kind: "blocker",
        agents: [agent],
        path: profile.hookConfigFile,
        message: `${profile.hookConfigFile} is not valid JSON. Install leaves it unchanged, so ${agent} gets no goat-flow hooks until it is repaired.`,
      },
    ];
  });
}

/**
 * Flag unsafe destinations and local edits. Routine file refreshes stay in the change list.
 *
 * @param row - merged row across enrolled agents
 * @returns zero or one attention item
 */
function rowAttention(row: MergedRow): UpgradeAttention[] {
  // The project upgrade claims even preserved paths before writing. A retired hook can be safe to leave alone but impossible to claim.
  if (
    row.file.currentStatus === "non-regular" ||
    row.file.currentStatus === "unreadable"
  )
    return [
      blocker(
        `${row.path} is ${row.file.currentStatus}. The upgrade cannot verify this path. Repair it before upgrading.`,
        row.path,
      ),
    ];
  // A destination no authority can admit, such as a link or unreadable path, must be repaired first.
  if (blocksManagedSetup(row.file))
    return [
      {
        kind: "blocker",
        agents: row.agents,
        path: row.path,
        message: `${row.path} cannot be written safely (${row.state}): ${row.reason} Repair it before upgrading.`,
      },
    ];
  // A full upgrade needs a verified receipt. Ordinary install can keep this guide without one.
  if (needsNamedAdoption(row))
    return [
      blocker(
        `${row.path} is an inherited guide. Use install to keep it. To adopt the package copy, save your edits first, then run install with --force-path ${row.path} and review the upgrade again.`,
        row.path,
      ),
    ];
  return localFileAttention(row);
}

/** Explain whether approval restores a missing file, replaces local edits or leaves a retired hook on disk. */
function localFileAttention(row: MergedRow): UpgradeAttention[] {
  if (row.state === "missing")
    return [
      {
        kind: "missing-official-file",
        agents: row.agents,
        path: row.path,
        message: `${row.path} is missing. The upgrade restores the release copy even if you deleted it deliberately.`,
      },
    ];
  // The decisions guide transfer recognises exact released templates before marking them adopted.
  if (
    row.state === "adopted" &&
    row.action === "replace" &&
    row.path !== DECISIONS_README_PATH
  )
    return [
      {
        kind: "unverified-replacement",
        agents: row.agents,
        path: row.path,
        message: `${row.path} differs from the release copy. No verified baseline exists to identify local edits. Save any changes you need before replacing it.`,
      },
    ];
  if (
    !isBlockingManagedFile(row.file) &&
    !["unmanaged", "local-preserved"].includes(row.state)
  )
    return [];
  const isRetiredHook = RETIRED_RUNTIME_PATHS.includes(row.path);
  return [
    {
      kind: isRetiredHook ? "edited-retired-hook" : "edited-official-file",
      agents: row.agents,
      path: row.path,
      message: RETIRED_TIMING_PATHS.includes(row.path)
        ? `${row.path} keeps your edits. Install removes the reminder registrations.`
        : isRetiredHook
          ? `${row.path} is kept because it differs from goat-flow's copy. It stops running once each agent moves to the Node hooks.`
          : `${row.path} differs from goat-flow's copy. The upgrade replaces it with the release copy; save your edits elsewhere first if you need them.`,
    },
  ];
}

/**
 * Render one set of policy choices as plain words.
 *
 * @param choices - effective choices for the two policy hooks
 * @returns text such as `deny-dangerous off, deny-git-mutations on`
 */
function policyChoiceText(choices: Record<string, boolean>): string {
  return Object.entries(choices)
    .map(([hookId, isOn]) => `${hookId} ${isOn ? "on" : "off"}`)
    .join(", ");
}

/**
 * Show blocking paths and protection decisions before the list of local edits.
 *
 * @param projectPath - selected project root
 * @param readings - project readings
 * @param rows - merged rows
 * @param guardsToPreserve - active guards the upgrade will keep enabled
 * @param inheritedOff - notice for a guard that is on now and will be saved off
 * @returns ordered attention items
 */
function collectAttention(
  projectPath: string,
  readings: ProjectReadings,
  rows: readonly MergedRow[],
  guardsToPreserve: readonly GuardToPreserve[],
  inheritedOff: readonly UpgradeAttention[],
): UpgradeAttention[] {
  const fromRows = rows.flatMap(rowAttention);
  const agents = [...readings.enrolled.keys()];
  const review = readings.policyReview;
  return [
    ...readings.blockers,
    ...fromRows.filter((entry) => entry.kind === "blocker"),
    ...guardsToPreserve.map((guard) => guard.attention),
    ...inheritedOff,
    ...retiredDenyRules(projectPath, readings),
    ...codexPermissionChanges(projectPath, readings),
    ...unreadableHookConfigs(projectPath, agents),
    ...(review
      ? [
          {
            kind: "policy-review" as const,
            agents,
            path: ".goat-flow/config.yaml",
            message: `The two policy hooks are set differently and their policy files change, so approval covers both. Currently ${policyChoiceText(review.original)}; upgrade sets ${policyChoiceText(review.requested)}. Files: ${review.paths.join(", ")}.`,
          },
        ]
      : []),
    ...fromRows.filter((entry) => entry.kind !== "blocker"),
  ];
}

/**
 * List the legacy state folders install would relocate.
 *
 * @param projectPath - selected project root
 * @returns one sentence per folder that exists
 */
function legacyStateMoves(projectPath: string): string[] {
  return LEGACY_STATE_MOVES.flatMap(([from, to]) =>
    lstatSync(join(projectPath, from), { throwIfNoEntry: false })
      ? [`${from}/ moves to ${to}/`]
      : [],
  );
}

/**
 * A blocked preview needs a repair and a fresh review. A current project needs no action.
 *
 * @param projectPath - selected project root
 * @param verdict - `blocked` or `current`
 * @returns a single step
 */
function closingStep(
  projectPath: string,
  verdict: Exclude<UpgradeVerdict, "approval-needed">,
): string[] {
  return verdict === "blocked"
    ? [
        `Repair each BLOCKED item above, then preview again: ${pinnedGoatFlowCommand(`upgrade ${quoteManagedInstallProjectArgument(projectPath)}`)}`,
      ]
    : [
        `Nothing to do: the project already matches goat-flow ${getPackageVersion()}.`,
      ];
}

/**
 * Summarize each enrolled agent: what enrolled it, how many listed changes its install makes, and each hook's choice and registration.
 *
 * @param projectPath - selected project root
 * @param readings - project readings
 * @param changes - merged changes
 * @returns one entry per enrolled agent in registry order
 */
function agentReports(
  projectPath: string,
  readings: ProjectReadings,
  changes: readonly MergedRow[],
): UpgradeAgent[] {
  return [...readings.enrolled].map(([agent, enrolledBy]) => {
    const scripts = registeredBashScripts(projectPath, agent);
    return {
      agent,
      enrolledBy,
      changes: changes.filter((row) => row.agents.includes(agent)).length,
      hooks: readings.hookStates
        .filter((hookState) => hookState.agents[agent].supported)
        .map((hookState) => ({
          hook: hookState.id,
          saved: savedChoice(readings.savedHookIds, hookState),
          status: hookState.agents[agent].effectiveStateLabel,
          runsRetiredHook:
            retiredEntrypoint(scripts, hookState.id, readings.combinedGuard) !==
            null,
        })),
    };
  });
}

/**
 * Drop the internal source row before output, so text and JSON carry the same fields.
 *
 * @param row - merged row with its source preview row
 * @returns the public change row
 */
function publicChange(row: MergedRow): UpgradeChange {
  const { file: _file, ...change } = row;
  return change;
}

/**
 * Ignore routine index regeneration when deciding whether an upgrade is needed.
 * Even with identical files, a missing agent marker or stale receipt still requires a repair.
 *
 * @param attention - collected attention items
 * @param stateMoves - legacy state folders install would move
 * @param previews - one install preview per enrolled agent
 * @param needsReceipt - whether installation records still need repair
 * @returns the upgrade verdict
 */
function decideVerdict(
  attention: readonly UpgradeAttention[],
  stateMoves: readonly string[],
  previews: readonly ManagedSetupPreview[],
  needsReceipt: boolean,
): UpgradeVerdict {
  if (attention.some((entry) => entry.kind === "blocker")) return "blocked";
  return attention.length === 0 &&
    stateMoves.length === 0 &&
    !needsReceipt &&
    previews.every(
      (preview) =>
        preview.baselineStatus !== "cutover-incompatible" &&
        preview.files.every(
          (file) =>
            !CHANGE_ACTIONS.has(file.action) || file.action === "regenerate",
        ),
    )
    ? "current"
    : "approval-needed";
}

/**
 * Name the local state install changes: legacy folders that move and the one project-wide record it rewrites.
 *
 * @param verdict - verdict once the legacy folders have moved; a current project runs no install
 * @param stateMoves - legacy state folders the upgrade would move
 * @param agents - enrolled agents that receive a receipt
 * @param savedVersion - release on disk before upgrading
 * @param hasHistory - whether there are install records to back up
 * @returns one line per state change: only the moves when no install runs
 */
function localStateChanges(
  verdict: UpgradeVerdict,
  stateMoves: readonly string[],
  agents: readonly AgentId[],
  savedVersion: string | null,
  hasHistory: boolean,
): string[] {
  if (agents.length === 0) return [];
  if (verdict === "current") return [...stateMoves];
  const changes = [
    ...stateMoves,
    `.goat-flow/state/install/managed.json records a ${getPackageVersion()} receipt for ${agents.join(", ")}`,
  ];
  if (
    verdict === "approval-needed" &&
    hasHistory &&
    savedVersion !== getPackageVersion()
  )
    changes.push(
      "Save the install records under .goat-flow/state/install-before-upgrade/ and record the backup in .goat-flow/state/install-before-upgrade.json.",
    );
  return changes;
}

/**
 * Choose where to read a generated file's current bytes, or null when it has none to compare.
 * Apply moves legacy records before it rechecks the review, so a marker is read where it is now and both reviews list the same changes.
 */
function generatedSource(
  row: MergedRow,
  isMarker: boolean,
  records: string,
): string | null {
  if (isMarker)
    return `${records}/${row.path.slice(".goat-flow/state/install/".length)}`;
  return row.file.currentStatus === "regular" ? row.path : null;
}

/** Keep already-present anchors, byte-identical generated indexes and matching cutover markers out of the change count. */
function classifyGeneratedFiles(project: string, rows: MergedRow[]): void {
  const fs = createFS(project);
  const buckets = resolveIndexBucketPaths(loadConfig(project, fs).config);
  // Apply skips a marker whose bytes already match, so listing it would overstate the changes.
  const markers = new Map(
    [...(plannedManagedInstallCutoverMarkers(project) ?? [])].map(
      ([agent, bytes]) => [`.goat-flow/state/install/${agent}.json`, bytes],
    ),
  );
  const records = installStateRelativeDirectory(project);
  for (const row of rows) {
    if (row.action !== "regenerate") continue;
    const marker = markers.get(row.path);
    const source = generatedSource(row, marker !== undefined, records);
    if (source === null) continue;
    const bucket = INDEX_BUCKETS.find(
      (key) => row.path === buckets[key].replace(/\/$/u, "") + "/INDEX.md",
    );
    const expected = bucket
      ? formatIndex(bucket, parseBucket(fs, buckets[bucket], bucket))
      : marker;
    if (
      row.path.endsWith("/.gitkeep") ||
      (expected !== undefined && readRegularText(project, source) === expected)
    ) {
      row.action = "preserve";
      row.reason = "Current generated file.";
    }
  }
}

/** Keeping an active guard can require a config edit even when a standalone install would leave all switches alone. */
function describeReviewedGuards(rows: MergedRow[], enable: string[]): void {
  if (!enable.length) return;
  const config = rows.find((row) => row.path === ".goat-flow/config.yaml");
  if (!config) return;
  const otherEdits = config.action === "migrate" ? ` ${config.reason}` : "";
  config.action = "migrate";
  config.reason = `Keep active protection on for all enrolled agents: ${enable.join(", ")}.${otherEdits}`;
}

/** A retry still needs to publish any missing or outdated agent receipt. */
function needsInstallReceipt(
  history: ReturnType<typeof readManagedInstallStateFacade>,
  previews: readonly ManagedSetupPreview[],
): boolean {
  const { state } = history;
  if (!state) return previews.length > 0;
  return previews.some(({ agent, files }) => {
    const receipt = state.receipts.find((entry) => entry.agent === agent);
    return (
      receipt?.goatFlowVersion !== getPackageVersion() ||
      history.staleReceiptAgents.includes(agent) ||
      selectedManagedReceiptProblems(state, files, agent).length > 0
    );
  });
}

/**
 * Say when the upgrade will save the Git guard off although it is on now.
 * A Git choice that was never saved is on by default and inherits Off from the dangerous guard.
 * A policy review states that change when the policy files differ. This covers the upgrade where they already match.
 *
 * @param projectPath - selected project root, named in the command that keeps the guard on
 * @param readings - choices before the upgrade and any pending policy review
 * @param choices - choices install will save
 * @param enable - guards the upgrade keeps on
 * @returns one item for the owner, or none when the guard stays as it is or the policy review already states the change
 */
function gitGuardSavedOff(
  projectPath: string,
  readings: ProjectReadings,
  choices: ReturnType<typeof readConfiguredHookChoices>,
  enable: readonly string[],
): UpgradeAttention[] {
  const guard = readings.hookStates.find((hook) => hook.id === GIT_WRITE_HOOK);
  // A guard counts as on only for an agent that has it registered; an unregistered guard protects nothing to lose.
  const agents = [...readings.enrolled.keys()].filter(
    (agent) => guard?.enabled && guard.agents[agent].isRegistered,
  );
  const isSavedOff =
    choices[GIT_WRITE_HOOK]?.enabled === false &&
    !enable.includes(GIT_WRITE_HOOK);
  // A policy review already lists both choices before and after, so a second item would repeat it.
  if (readings.policyReview || !agents.length || !isSavedOff) return [];
  const keepOn = pinnedGoatFlowCommand(
    `hooks enable ${GIT_WRITE_HOOK} ${quoteManagedInstallProjectArgument(projectPath)}`,
  );
  return [
    {
      kind: "guard-loss",
      agents,
      path: ".goat-flow/config.yaml",
      message: `${GIT_WRITE_HOOK} has no saved choice, so it is on now. The upgrade saves it off, because a missing choice inherits deny-dangerous, which is saved off. To keep it on, save the choice first: ${keepOn}`,
    },
  ];
}

/** Compare running guards with the switches install will save, including choices inherited during migration. */
function prepareUpgradeHooks(projectPath: string, readings: ProjectReadings) {
  const configPath = ".goat-flow/config.yaml";
  const config = readRegularText(projectPath, configPath);
  if (config === null && readings.enrolled.size)
    readings.blockers.push(
      blocker(
        "Restore .goat-flow/config.yaml with its saved version before upgrading.",
        configPath,
      ),
    );
  /** Tie each failed switch migration to the file the owner can repair. */
  const explain = (reason: string) =>
    blocker(`Cannot update hook choices safely. ${reason}`, configPath);
  // The Git switch can inherit Off even when the policy files already match and there is no separate policy review.
  const migrated =
    config &&
    readOrBlock(
      readings.blockers,
      () => reviewedHookConfig(config, []),
      null,
      explain,
    );
  const choices = readConfiguredHookChoices(migrated ?? "");
  const hookStates = readings.hookStates.map((hook) => ({
    ...hook,
    enabled: choices[hook.id]?.enabled ?? hook.enabled,
  }));
  const guardsToPreserve = guardsToKeepEnabled(projectPath, {
    ...readings,
    hookStates,
  });
  const enable = [...new Set(guardsToPreserve.map(({ hookId }) => hookId))];
  const inheritedOff = gitGuardSavedOff(projectPath, readings, choices, enable);
  if (config && migrated && enable.length)
    readOrBlock(
      readings.blockers,
      () => reviewedHookConfig(config, enable),
      null,
      explain,
    );
  const reviewedHooks = hookStates.map((hook) =>
    enable.includes(hook.id) ? { ...hook, enabled: true } : hook,
  );
  return { guardsToPreserve, enable, reviewedHooks, inheritedOff };
}

/**
 * Build the complete read-only upgrade preview for the selected project.
 * Invariant: the preview never takes claims or writes to the project.
 *
 * @param options - parsed choices supplying the project path
 * @returns the public preview plus the per-agent plans, guards to enable and original policy comparison needed by the writer
 */
export function buildUpgradePreview(options: ParsedCLI) {
  const projectPath = options.projectPath;
  const savedVersion =
    classifyProjectState(createFS(projectPath)).version ?? null;
  const readings = readProject(projectPath, savedVersion);
  const agents = [...readings.enrolled.keys()];
  // Report saved choices separately from the choices that will determine provider registrations.
  const { guardsToPreserve, enable, reviewedHooks, inheritedOff } =
    prepareUpgradeHooks(projectPath, readings);
  const previews = agents.map((agent) =>
    buildInstallPreview(
      options,
      agent,
      REVIEWED_UPGRADE_AUTHORITY,
      reviewedHooks,
    ),
  );
  // Invalid shared history cannot prove which bytes goat-flow installed for that agent.
  for (const preview of previews.filter(
    (entry) => entry.baselineStatus === "invalid",
  ))
    readings.blockers.push(
      blocker(
        `Install records for ${preview.agent} are invalid; inspect them with goat-flow status before upgrading.`,
        ".goat-flow/state/install",
      ),
    );
  const rows = mergeRows(previews);
  const policy = readings.policyReview;
  // Show the final choices to the user. The installer compares the original policy proposal with a fresh reading before it writes.
  if (policy) {
    readings.policyReview = {
      ...policy,
      requested: {
        ...policy.requested,
        ...Object.fromEntries(
          enable
            .filter((id) => Object.hasOwn(policy.requested, id))
            .map((id) => [id, true]),
        ),
      },
    };
  }
  const attention = collectAttention(
    projectPath,
    { ...readings, hookStates: reviewedHooks },
    rows,
    guardsToPreserve,
    inheritedOff,
  );
  describeReviewedGuards(rows, enable);
  const stateMoves = readings.hasLegacyState
    ? legacyStateMoves(projectPath)
    : [];
  const history = readManagedInstallStateFacade(projectPath);
  const needsReceipt = needsInstallReceipt(history, previews);
  const verdict = decideVerdict(attention, stateMoves, previews, needsReceipt);
  // Moving legacy records can be the whole upgrade. Apply then runs no install, so the review lists the move alone.
  const install = decideVerdict(attention, [], previews, needsReceipt);
  // A current project runs no install, so install's routine index regeneration is not an upgrade change.
  if (install === "approval-needed") classifyGeneratedFiles(projectPath, rows);
  const changes =
    install === "current"
      ? []
      : rows.filter((row) => CHANGE_ACTIONS.has(row.action));
  const localState = localStateChanges(
    install,
    stateMoves,
    agents,
    savedVersion,
    history.state !== null,
  );
  const preview: UpgradePreview = {
    schemaVersion: UPGRADE_PREVIEW_SCHEMA,
    reviewId: null,
    confirmationQuestion: null,
    projectPath,
    savedVersion,
    targetVersion: getPackageVersion(),
    verdict,
    attention,
    agents: agentReports(projectPath, readings, changes),
    changes: changes.map(publicChange),
    kept: rows
      .filter(
        (row) => !CHANGE_ACTIONS.has(row.action) && row.state !== "unchanged",
      )
      .map(publicChange),
    localState,
    nextSteps:
      verdict === "approval-needed" ? [] : closingStep(projectPath, verdict),
    limits: [...LIMITS],
  };
  return { preview, installs: previews, enable, policy };
}
