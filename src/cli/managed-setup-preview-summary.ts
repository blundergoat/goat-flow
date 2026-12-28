/**
 * Build the install preview summary and render it above the file list so users can assess proposed writes before reviewing individual paths.
 * The summary names user-owned files, other agents' files, skill references install deletes and provider configs that still need retired hooks.
 * Use the summary and the per-file decisions together when deciding whether to proceed.
 */
import { posix } from "node:path";
import { getAgentProfile, getAgentProfiles } from "./agents/registry.js";
import { retiredRuntimeReferences } from "./installer/retired-runtime.js";
import { getSkillFiles, loadManifest } from "./manifest/manifest.js";
import type {
  ManagedSetupAction,
  ManagedSetupFileState,
  ManagedSetupPreview,
  ManagedSetupPreviewFile,
} from "./managed-setup-preview.js";
import type { ManagedInstallStateFacade } from "./managed-setup-state.js";
import type { AgentId } from "./types.js";

/** One file named beside the agent whose install owns it. */
export interface ManagedSetupAgentPath {
  agent: AgentId;
  path: string;
}

/** Counts and notices an operator reads before approving the install. */
export interface ManagedSetupPreviewSummary {
  actions: Record<ManagedSetupAction, number>;
  skillReferenceRemovals: string[];
  userOwnedWrites: string[];
  peerAgentWrites: ManagedSetupAgentPath[];
  pendingRuntimeCleanup: ManagedSetupAgentPath[];
}

// Actions that change a file on disk; `none`, `preserve` and `protect` leave the bytes as they are.
const WRITING_ACTIONS = new Set<ManagedSetupAction>([
  "create",
  "replace",
  "regenerate",
  "migrate",
  "remove",
]);

/** User-facing action and explanation paired with one deterministic drift state. */
interface ManagedSetupStatePresentation {
  action: ManagedSetupAction;
  reason: string;
}

const STATE_PRESENTATION: Record<
  ManagedSetupFileState,
  ManagedSetupStatePresentation
> = {
  unchanged: {
    action: "none",
    reason: "The installed file already matches this goat-flow package.",
  },
  "local-preserved": {
    action: "none",
    reason:
      "The target changed after the last install, but this goat-flow package did not change the file. Install keeps your local content; an explicit full-file replacement would discard it.",
  },
  "template-changed": {
    action: "replace",
    reason:
      "Only the goat-flow template changed, so the managed refresh is safe.",
  },
  "both-changed": {
    action: "protect",
    reason:
      "The target and goat-flow template both changed since the last install. Automatic replacement is blocked because it would discard current target content.",
  },
  added: {
    action: "create",
    reason: "The current goat-flow package adds this managed file.",
  },
  adopted: {
    action: "replace",
    reason:
      "No previous install baseline exists, so goat-flow refreshes this system-owned file and records a baseline for future drift protection.",
  },
  removed: {
    action: "preserve",
    reason:
      "The previous install managed this path, but the current package no longer does.",
  },
  "peer-managed": {
    action: "none",
    reason:
      "Another agent's install manages this path; this install leaves it unchanged.",
  },
  missing: {
    action: "protect",
    reason:
      "The managed file was removed from the target after the last install.",
  },
  unmanaged: {
    action: "protect",
    reason:
      "The target path cannot be verified safely, so goat-flow will not write it.",
  },
  "user-seeded": {
    action: "create",
    reason: "This user-owned file is absent, so install may seed it once.",
  },
  "user-preserved": {
    action: "preserve",
    reason:
      "This user-owned file already exists, so install keeps your content.",
  },
  "user-migrated": {
    action: "migrate",
    reason:
      "Install edits declared parts of this user-owned file in place and leaves the rest byte-stable.",
  },
  regenerated: {
    action: "regenerate",
    reason: "Install rewrites this generated file from current project state.",
  },
};

/**
 * Read the action and reader-facing explanation associated with a classified path.
 *
 * @param state - destination state from the install preview
 * @returns the default action and explanation before path-specific evidence is added
 */
export function managedSetupStatePresentation(
  state: ManagedSetupFileState,
): Readonly<ManagedSetupStatePresentation> {
  return STATE_PRESENTATION[state];
}

/**
 * Start a summary with every action at zero and nothing listed; `settleManagedSetupPreview` fills it from the rows.
 *
 * @returns a fresh summary object the caller may change
 */
export function emptyManagedSetupPreviewSummary(): ManagedSetupPreviewSummary {
  return {
    actions: {
      none: 0,
      create: 0,
      replace: 0,
      preserve: 0,
      protect: 0,
      regenerate: 0,
      migrate: 0,
      remove: 0,
    },
    skillReferenceRemovals: [],
    userOwnedWrites: [],
    peerAgentWrites: [],
    pendingRuntimeCleanup: [],
  };
}

/**
 * List every skill file the package ships into one agent's skills folder.
 *
 * @param skillsDir - the agent's skills folder from the registry
 * @returns repository-relative paths, one per canonical skill file
 */
function shippedSkillPaths(skillsDir: string): string[] {
  return loadManifest().skills.canonical.flatMap((skillName) =>
    getSkillFiles(skillName).map((relativeSkillPath) =>
      posix.join(skillsDir, skillName, relativeSkillPath),
    ),
  );
}

/**
 * Name the agents the shared install record knows: receipt holders and agents with an older per-agent record.
 *
 * @param installRecord - shared install record
 * @returns recorded agents; empty when the project has no install record
 */
function recordedAgents(
  installRecord: ManagedInstallStateFacade,
): Set<AgentId> {
  return new Set<AgentId>([
    ...(installRecord.state?.receipts.map((receipt) => receipt.agent) ?? []),
    ...installRecord.legacyAgents,
  ]);
}

/**
 * Map each skill file another agent's install ships to the agents that ship it, so the selected agent's preview can label those
 * recorded paths as that install's files rather than as retired ones.
 *
 * @param agent - selected agent; it and any agent sharing its skills folder are left out, because its own rows already cover them
 * @param installRecord - shared install record; where a shared folder has several shipping agents, only agents it records are named
 * @returns path to shipping agents in registry order; a path absent from the map is not shipped by any peer
 */
export function peerSkillOwners(
  agent: AgentId,
  installRecord: ManagedInstallStateFacade,
): Map<string, AgentId[]> {
  const installedAgents = recordedAgents(installRecord);
  const ownSkillsDir = getAgentProfile(agent).skillsDir;
  const owners = new Map<string, AgentId[]>();
  // The selected agent, and an agent sharing its skills folder, ship nothing this install does not already list.
  for (const profile of getAgentProfiles().filter(
    (peer) => peer.skillsDir !== ownSkillsDir,
  ))
    for (const path of shippedSkillPaths(profile.skillsDir))
      owners.set(path, [...(owners.get(path) ?? []), profile.id]);
  // Codex and Antigravity share one folder, so prefer the installs that actually recorded it.
  for (const [path, shippingAgents] of owners) {
    const installed = shippingAgents.filter((owner) =>
      installedAgents.has(owner),
    );
    if (installed.length > 0) owners.set(path, installed);
  }
  return owners;
}

/**
 * Relabel a recorded path the selected package no longer ships as another agent's file, which this install leaves alone.
 *
 * @param row - preview row first classified as removed; changed in place
 * @param owners - peer agents whose install ships the path; never empty
 * @returns nothing; the row is relabelled in place
 */
export function labelPeerManagedRow(
  row: ManagedSetupPreviewFile,
  owners: readonly AgentId[],
): void {
  row.state = "peer-managed";
  row.action = "none";
  // Codex and Antigravity share a skills folder, so one path can name two installs.
  const ownershipPhrase =
    owners.length > 1 ? "installs manage" : "install manages";
  row.reason = `The ${owners.join(" and ")} ${ownershipPhrase} this path; this install leaves it unchanged.`;
}

/**
 * Report whether one row is finished: install writes nothing there except a rebuilt generated record, and no local edit waits to be reconciled.
 *
 * @param file - one preview row
 * @returns true when the row needs nothing from this install or the user
 */
function isSettledRow(file: ManagedSetupPreviewFile): boolean {
  // A kept local edit still needs the user to reconcile it, so the install never reads as finished.
  if (file.state === "local-preserved") return false;
  // Generated indexes and install records are rebuilt from current state on every run, so rebuilding them is not pending work.
  if (file.ownership === "generated") return true;
  return !WRITING_ACTIONS.has(file.action) && file.action !== "protect";
}

/**
 * Fill the preview summary and move a clean verdict between `ready` (writes are waiting) and `pass` (nothing is left to do).
 * Call it again after adding rows, so the summary and verdict always describe every row; `warning` and `blocked` never change here.
 *
 * @param projectPath - previewed project; its provider configs are read to predict pending runtime cleanup
 * @param preview - preview whose summary and verdict are replaced in place
 * @param mayPass - false when the caller already knows this install is unfinished, such as a stale receipt for the selected agent or a
 *   preview that was not `pass` before more rows were added
 * @param peerAgentWrites - other agents' configs this install edits; empty when it edits none
 * @returns nothing; the preview's summary and verdict are set in place
 */
export function settleManagedSetupPreview(
  projectPath: string,
  preview: ManagedSetupPreview,
  mayPass: boolean,
  peerAgentWrites: readonly ManagedSetupAgentPath[] = [],
): void {
  const peerPaths = new Set(peerAgentWrites.map((write) => write.path));
  const { actions } = emptyManagedSetupPreviewSummary();
  for (const file of preview.files) actions[file.action] += 1;
  preview.summary = {
    actions,
    // A team may have written one of these. Files removed from anywhere else are goat-flow's own retired copies.
    skillReferenceRemovals: preview.files
      .filter(
        (file) =>
          file.action === "remove" &&
          file.path.startsWith(`${getAgentProfile(preview.agent).skillsDir}/`),
      )
      .map((file) => file.path),
    userOwnedWrites: preview.files
      .filter(
        (file) =>
          file.ownership === "user-owned" &&
          WRITING_ACTIONS.has(file.action) &&
          !peerPaths.has(file.path),
      )
      .map((file) => file.path),
    peerAgentWrites: [...peerAgentWrites],
    // This install moves its own config off the retired hooks; every other config still on them keeps the old files in place.
    pendingRuntimeCleanup: retiredRuntimeReferences(projectPath).filter(
      (reference) => reference.agent !== preview.agent,
    ),
  };
  // Warning and blocked verdicts already name what needs a decision, so only the two clean verdicts move.
  if (preview.verdict !== "ready" && preview.verdict !== "pass") return;
  const isFinished =
    mayPass &&
    preview.baselineStatus === "loaded" &&
    preview.summary.pendingRuntimeCleanup.length === 0 &&
    preview.files.every(isSettledRow);
  preview.verdict = isFinished ? "pass" : "ready";
}

/**
 * Join agent-owned paths as `path (agent)` for one header line.
 *
 * @param entries - files to list
 * @returns the joined list, or `none` when empty
 */
function agentPathList(entries: readonly ManagedSetupAgentPath[]): string {
  return entries.length === 0
    ? "none"
    : entries.map((entry) => `${entry.path} (${entry.agent})`).join(", ");
}

/**
 * Render the summary as the header lines that follow the verdict in the text preview.
 *
 * @param summary - settled preview summary
 * @returns three lines, plus one naming skill references install deletes and one naming pending runtime cleanup when either applies
 */
function summaryLines(summary: ManagedSetupPreviewSummary): string[] {
  const counts = Object.entries(summary.actions)
    .filter(([, count]) => count > 0)
    .map(([action, count]) => `${count} ${action}`);
  const lines = [
    `Actions: ${counts.length > 0 ? counts.join(", ") : "no rows"}`,
    `User-owned files this install writes: ${summary.userOwnedWrites.length > 0 ? summary.userOwnedWrites.join(", ") : "none"}`,
    `Peer-agent files this install writes: ${agentPathList(summary.peerAgentWrites)}`,
  ];
  // The rows for these files sit among more than a hundred others, so the header says which go and how to keep one.
  if (summary.skillReferenceRemovals.length > 0)
    lines.push(
      `Skill references this install deletes: ${summary.skillReferenceRemovals.join(", ")}. Move any you want to keep to docs/coding-standards/ first.`,
    );
  // Retired hook files stay on disk while any provider still runs them, so name each config whose install finishes the cleanup.
  if (summary.pendingRuntimeCleanup.length > 0)
    lines.push(
      `Runtime cleanup pending after this install: ${agentPathList(summary.pendingRuntimeCleanup)}. The retired hook files stay until each of these agents is installed with this release.`,
    );
  return lines;
}

/**
 * Render the preview in plain English for terminal users deciding whether to proceed.
 *
 * @param preview - complete managed report. An empty files list still shows the summary, coverage, baseline status and limits.
 * @returns terminal text with the verdict and one detail row per file
 */
export function renderManagedSetupPreviewText(
  preview: ManagedSetupPreview,
): string {
  const lines = [
    `Managed setup preview (${preview.agent})`,
    `Verdict: ${preview.verdict}`,
    ...summaryLines(preview.summary),
    `Coverage: ${preview.coverage}`,
    `Baseline: ${preview.baselineStatus}`,
    "",
    "Files install may write:",
  ];
  // Every row stays grep-friendly while explaining the action in user language.
  for (const file of preview.files) {
    lines.push(
      `  ${file.action.padEnd(10)} ${file.ownership.padEnd(12)} ${file.path} [${file.state}] - ${file.reason}`,
    );
  }
  lines.push("", "Limits:");
  // Limits prevent users from mistaking this focused preview for a full migration simulation.
  for (const limit of preview.limits) lines.push(`  - ${limit}`);
  return lines.join("\n");
}
