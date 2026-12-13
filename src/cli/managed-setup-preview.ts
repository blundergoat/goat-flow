/**
 * Compare installed files with the previous install records and the bundled templates.
 * The preview shows which files an install or upgrade can create, replace or leave alone.
 * After writing, installation and hook Sync use the same checks to record only verified files.
 */
import { createHash } from "node:crypto";
import {
  closeSync,
  fsyncSync,
  mkdirSync,
  openSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, posix } from "node:path";
import { installStateRelativeDirectory } from "./local-state-migration.js";
import { readDecisionsReadmeTransfer } from "./decisions-readme-transfer.js";

import { getPackageVersion, getTemplatePath } from "./paths.js";
import {
  applyRetirementPreview,
  forgetAbsentRetiredRows,
} from "./installer/retired-runtime.js";
import { readProjectTextFile } from "./project-file.js";
import { getSkillFiles, loadManifest } from "./manifest/manifest.js";
import {
  canonicalManagedInstallStateBytes,
  createManagedInstallStateRow,
  managedInstallStatePath,
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
  type ManagedInstallStateFacade,
  type ManagedInstallStateV2,
} from "./managed-setup-state.js";
import {
  collectProjectWriteDefinitions,
  hashFile,
  type ManagedTargetEvidence,
  type ManagedTargetStatus,
  type ProjectWriteDefinition,
  readManagedTargetEvidence,
} from "./managed-setup-write-set.js";
import {
  NO_MANAGED_SETUP_AUTHORITY,
  isGrantedAuthority,
  loadedBaselineProtectsExistingDifferentTarget,
  resolveAuthorityDecision,
  type ManagedSetupAuthority,
  type ManagedSetupAuthorityDecision,
} from "./managed-setup-authority.js";
import { KNOWN_AGENT_IDS, type AgentId } from "./types.js";
import {
  emptyManagedSetupPreviewSummary,
  labelPeerManagedRow,
  peerSkillOwners,
  settleManagedSetupPreview,
  type ManagedSetupPreviewSummary,
} from "./managed-setup-preview-summary.js";

export {
  managedInstallStatePath,
  writeManagedInstallState,
} from "./managed-setup-state.js";

const MANAGED_SETUP_PREVIEW_SCHEMA =
  "goat-flow.managed-setup-preview.v2" as const;
const MANAGED_INSTALL_STATE_V1_CUTOVER_SCHEMA =
  "goat-flow.install-state.v1-cutover" as const;
const BLOCKING_STATES = new Set<ManagedSetupFileState>([
  "both-changed",
  "missing",
  "unmanaged",
]);

// Caveats every install preview prints, so the user knows which cleanup the listed rows leave out.
const PREVIEW_LIMITS = [
  "Old goat-flow files - the retired Bash hook files and the renamed writing playbooks - are listed above as remove, preserve or none rows. Not listed: deprecated skill folders that --clean-deprecated removes, and pre-1.9 path migrations.",
] as const;

/**
 * User-visible outcome for one destination.
 *
 * `user-seeded`, `user-preserved`, `user-migrated` and `regenerated` describe destinations with no exact-copy template, where install seeds,
 * preserves, migrates or regenerates rather than matching bytes. The other values come from comparing template hashes.
 *
 * `unmanaged` also marks any destination whose path cannot be verified safely.
 * `local-preserved` keeps divergent local bytes under a template this package did not change, rather than blocking the install on them.
 */
export type ManagedSetupFileState =
  | "unchanged"
  | "template-changed"
  | "both-changed"
  | "added"
  | "adopted"
  | "removed"
  | "peer-managed"
  | "missing"
  | "unmanaged"
  | "local-preserved"
  | "user-seeded"
  | "user-preserved"
  | "user-migrated"
  | "regenerated";

/** Repair-facing direction derived from the three-way managed-file state. */
export type ManagedSetupChangeDirection =
  "current" | "behind" | "diverged" | "unclassified";

/** Action shown beside one path so users know what an approved install would do. */
export type ManagedSetupAction =
  | "none"
  | "create"
  | "replace"
  | "preserve"
  | "protect"
  | "regenerate"
  | "migrate"
  | "remove";

/** Overall preview outcome used by the CLI before it starts the installer. */
type ManagedSetupVerdict = "pass" | "ready" | "warning" | "blocked";

/** Whether a usable previous-install baseline was available for comparison. */
export type ManagedSetupBaselineStatus =
  | "loaded"
  | "missing"
  | "invalid"
  | "malformed-blocking"
  | "conflicting"
  | "cutover-incompatible";

/**
 * Hashless compatibility marker replacing one agent-specific v1 hash store.
 * Invariant: it names only its path-derived known agent and managed.json; it never retains hashes or target bytes.
 */
interface ManagedInstallCutoverMarker {
  schemaVersion: typeof MANAGED_INSTALL_STATE_V1_CUTOVER_SCHEMA;
  agent: AgentId;
  managedState: "managed.json";
  legacyEvidence: "migrated" | "absent";
}

/**
 * Complete marker inspection for one persisted v2 authority.
 * Invariant: every known agent appears exactly once in either migrated, absent, or incompatible evidence.
 */
interface ManagedInstallCutoverEvidence {
  migratedAgents: AgentId[];
  absentAgents: AgentId[];
  incompatibleAgents: AgentId[];
}

/**
 * Build the only accepted bytes for one known-agent cutover marker.
 * Invariant: field order, two-space indentation, and one trailing newline are deterministic for old-reader refusal.
 */
function managedInstallCutoverMarkerBytes(
  agent: AgentId,
  legacyEvidence: ManagedInstallCutoverMarker["legacyEvidence"],
): string {
  const marker: ManagedInstallCutoverMarker = {
    schemaVersion: MANAGED_INSTALL_STATE_V1_CUTOVER_SCHEMA,
    agent,
    managedState: "managed.json",
    legacyEvidence,
  };
  return `${JSON.stringify(marker, null, 2)}\n`;
}

/**
 * Inspect all known marker paths without treating their former v1 hashes as authority.
 * Error behavior: reports marker read failures as repairable incompatible evidence instead of trusting partial bytes.
 */
function readManagedInstallCutoverEvidence(
  projectPath: string,
): ManagedInstallCutoverEvidence {
  const migratedAgents: AgentId[] = [];
  const absentAgents: AgentId[] = [];
  const incompatibleAgents: AgentId[] = [];
  // Every provider marker must agree before the selected project can use the shared install history.
  for (const agent of KNOWN_AGENT_IDS) {
    const relativePath = `${installStateRelativeDirectory(projectPath)}/${agent}.json`;
    const target = readManagedTargetEvidence(projectPath, relativePath);
    // A missing or unsafe marker means migration is incomplete; keep it visible as a repair requirement.
    if (target.status !== "regular") {
      incompatibleAgents.push(agent);
      continue;
    }
    let markerBytes: string;
    try {
      // Bounded, no-follow read: `status` reaches this for every marker, so an oversized target file must not exhaust memory.
      markerBytes = readProjectTextFile(
        projectPath,
        managedInstallStatePath(projectPath, agent),
      );
    } catch {
      // An editor or permission change can make a marker unreadable between checks; report incompatible history.
      incompatibleAgents.push(agent);
      continue;
    }
    // An exact migrated marker records that this provider had earlier installation evidence.
    if (markerBytes === managedInstallCutoverMarkerBytes(agent, "migrated")) {
      migratedAgents.push(agent);
    }
    // An exact absent marker records a completed cutover for a provider with no earlier evidence.
    else if (
      markerBytes === managedInstallCutoverMarkerBytes(agent, "absent")
    ) {
      absentAgents.push(agent);
    } else {
      incompatibleAgents.push(agent);
    }
  }
  return { migratedAgents, absentAgents, incompatibleAgents };
}

/** Return every agent named by retained legacy provenance in canonical v2 rows. */
function legacyProvenanceAgents(state: ManagedInstallStateV2): AgentId[] {
  const agents = new Set<AgentId>();
  // Collect provider history from each shared file before publishing migration markers.
  for (const row of state.files) {
    // Rows verified by a later install do not identify which providers supplied legacy history.
    if (row.provenance.kind !== "legacy-v1-bootstrap") continue;
    // Shared files may preserve observations from several previously installed providers.
    for (const observation of row.provenance.observations) {
      agents.add(observation.agent);
    }
  }
  return [...agents];
}

/**
 * Write one provider's migration marker atomically so older installers stop using its retired hash store.
 *
 * Writes and flushes a private temporary file, then renames it; an unsafe path or failed publication throws without replacing the prior marker.
 *
 * @throws {Error} when the marker path holds something other than a safe regular file; a failed write is rethrown
 */
function writeManagedInstallCutoverMarker(
  projectPath: string,
  agent: AgentId,
  legacyEvidence: ManagedInstallCutoverMarker["legacyEvidence"],
): void {
  const relativePath = `.goat-flow/state/install/${agent}.json`;
  const markerPath = managedInstallStatePath(projectPath, agent);
  const markerBytes = managedInstallCutoverMarkerBytes(agent, legacyEvidence);
  const currentTarget = readManagedTargetEvidence(projectPath, relativePath);
  // Compare the streamed hash of a safe existing marker, so a repeated install skips completed evidence without loading an oversized file.
  if (currentTarget.status === "regular") {
    const expectedSha256 = createHash("sha256")
      .update(markerBytes)
      .digest("hex");
    // An already matching marker needs no write during the user's retry.
    if (currentTarget.sha256 === expectedSha256) return;
  }
  // A directory or unsafe link at the marker path requires repair before installation can proceed.
  else if (currentTarget.status !== "missing") {
    throw new Error(`${relativePath} must be a safe regular file.`);
  }

  const temporaryPath = `${markerPath}.tmp-${process.pid}`;
  mkdirSync(dirname(markerPath), { recursive: true });
  let temporaryDescriptor: number | null = null;
  try {
    rmSync(temporaryPath, { force: true });
    temporaryDescriptor = openSync(temporaryPath, "wx", 0o600);
    writeFileSync(temporaryDescriptor, markerBytes, "utf-8");
    fsyncSync(temporaryDescriptor);
    closeSync(temporaryDescriptor);
    temporaryDescriptor = null;
    renameSync(temporaryPath, markerPath);
  } catch (error) {
    // For example, write access may be revoked during migration; close and clean the temporary marker before reporting failure.
    // A failed open has no descriptor to close; a later write failure still owns one.
    if (temporaryDescriptor !== null) closeSync(temporaryDescriptor);
    try {
      rmSync(temporaryPath, { force: true });
    } catch (cleanupError) {
      // Revoked folder permissions can also prevent temp-file cleanup; retain that cause while reporting the original publication failure.
      if (error instanceof Error && error.cause === undefined) {
        error.cause = cleanupError;
      }
    }
    throw error;
  }
}

/**
 * Recover the set of agents whose predecessor evidence must be labelled migrated.
 * Invariant: persisted v2 rows and exact existing markers outrank former v1 bytes; receipt-free partial bootstrap may use only regular-file presence.
 *
 * @param projectPath - selected project root
 * @param facade - shared history or the original per-agent inventory
 * @returns agents to include in upgrade review and marker publication, without implying verified installation
 */
export function managedInstallMigratedAgents(
  projectPath: string,
  facade: ManagedInstallStateFacade,
): Set<AgentId> {
  const { state } = facade;
  // Until the shared record exists the per-agent inventory already names every earlier install.
  if (facade.source !== "v2" || !state) return new Set(facade.legacyAgents);

  const migratedAgents = new Set(legacyProvenanceAgents(state));
  const existingEvidence = readManagedInstallCutoverEvidence(projectPath);
  // A retry preserves each provider already recorded as migrated in an exact marker.
  for (const agent of existingEvidence.migratedAgents) {
    migratedAgents.add(agent);
  }
  // A completed install receipt rules out inferring history from leftover legacy files.
  if (state.receipts.length > 0) return migratedAgents;

  // A newer shared file can displace every observation for an agent. Until the first receipt, its old record
  // still identifies that agent without supplying any hashes for the upgrade.
  for (const agent of existingEvidence.incompatibleAgents) {
    const target = readManagedTargetEvidence(
      projectPath,
      `${installStateRelativeDirectory(projectPath)}/${agent}.json`,
    );
    // A remaining safe legacy file identifies a provider interrupted during receipt-free migration.
    if (target.status === "regular") migratedAgents.add(agent);
  }
  return migratedAgents;
}

/**
 * Start a project with no install history from an empty shared state.
 * Invariant: apply and the upgrade preview derive marker choices from this same state, so they cannot disagree on a first install.
 *
 * @param facade - install history read before apply publishes anything
 * @returns the recorded shared state, or a fresh empty one
 */
function managedInstallStateToPublish(
  facade: ManagedInstallStateFacade,
): ManagedInstallStateV2 {
  return (
    facade.state ?? {
      schemaVersion: "goat-flow.install-state.v2",
      files: [],
      receipts: [],
    }
  );
}

/**
 * Choose each known provider's marker the way apply writes it, so the upgrade preview and apply agree.
 *
 * @param projectPath - selected target root
 * @param facade - install history read before apply publishes anything
 * @returns one marker choice per known agent, in known-agent order
 */
function plannedCutoverEvidence(
  projectPath: string,
  facade: ManagedInstallStateFacade,
): Map<AgentId, ManagedInstallCutoverMarker["legacyEvidence"]> {
  const migratedAgents = managedInstallMigratedAgents(projectPath, facade);
  return new Map(
    KNOWN_AGENT_IDS.map((agent) => [
      agent,
      migratedAgents.has(agent) ? "migrated" : "absent",
    ]),
  );
}

/**
 * Predict the exact marker bytes the next apply writes, so a preview can leave an already matching marker out of its changes.
 *
 * @param projectPath - selected target root
 * @returns marker bytes per known agent, or null when malformed or conflicting history makes apply refuse before writing markers
 */
export function plannedManagedInstallCutoverMarkers(
  projectPath: string,
): ReadonlyMap<AgentId, string> | null {
  const facade = readManagedInstallStateFacade(projectPath);
  if (facade.status === "malformed-blocking" || facade.status === "conflicting")
    return null;
  const evidence = plannedCutoverEvidence(projectPath, facade);
  return new Map(
    [...evidence].map(([agent, legacyEvidence]) => [
      agent,
      managedInstallCutoverMarkerBytes(agent, legacyEvidence),
    ]),
  );
}

/**
 * Publish shared install history under the caller's complete state claims, then replace provider markers.
 *
 * The shared baseline must be durable before markers change; this receipt-free order lets install recover after a later write fails.
 *
 * @param projectPath - selected target root whose complete state paths are already held by the caller's write claims
 * @returns nothing; the shared install state is published once this returns
 * @throws {Error} when the install state is malformed or conflicting, fails its schema or path checks when written, or a provider marker path is not
 *   a safe regular file
 */
export function prepareManagedInstallStateForApply(projectPath: string): void {
  const facade = readManagedInstallStateFacade(projectPath);
  // Conflicting or malformed history must be repaired before an install or hook operation can publish new state.
  if (
    facade.status === "malformed-blocking" ||
    facade.status === "conflicting"
  ) {
    throw new Error(facade.error ?? "Managed install state blocks cutover.");
  }
  const state = managedInstallStateToPublish(facade);
  // Publish shared history before disabling old readers so an interrupted first cutover retains one baseline.
  if (facade.source !== "v2") {
    writeManagedInstallStateV2(projectPath, state);
  }

  // Mark every known provider after shared history is durable, including providers the user has not installed.
  for (const [agent, legacyEvidence] of plannedCutoverEvidence(
    projectPath,
    facade,
  )) {
    writeManagedInstallCutoverMarker(projectPath, agent, legacyEvidence);
  }
}

/**
 * Report that installed files were verified but their shared history could not be saved.
 *
 * The CLI uses this failure to explain recovery without claiming a completed installation.
 * Retain the original write error for diagnostics while keeping the public message stable.
 */
export class ManagedInstallStateRecordError extends Error {
  readonly writeError: unknown;

  /** Preserve the typed failure boundary without exposing filesystem details to CLI users. */
  constructor(writeError: unknown) {
    super("Verified managed files could not be recorded in install state.");
    this.name = "ManagedInstallStateRecordError";
    this.writeError = writeError;
  }
}

/** Update policy for one destination; only system-owned rows carry an exact-copy template. */
type ManagedSetupOwnership = "system-owned" | "user-owned" | "generated";

/** Hash inputs for classifying one path without reading user content. */
export interface ManagedSetupClassificationInput {
  oldExpectedSha256: string | null;
  currentSha256: string | null;
  newExpectedSha256: string | null;
}

/** One path row shown in JSON or plain-English preview output. */
export interface ManagedSetupPreviewFile {
  path: string;
  ownership: ManagedSetupOwnership;
  state: ManagedSetupFileState;
  action: ManagedSetupAction;
  reason: string;
  oldExpectedSha256: string | null;
  currentStatus: ManagedTargetStatus;
  currentSha256: string | null;
  newExpectedSha256: string | null;
  authority: ManagedSetupAuthorityDecision;
}

/**
 * Stable, hash-only preview contract used by terminal output and install admission.
 * Files are sorted by relative path so repeated reads stay deterministic for users and scripts.
 */
export interface ManagedSetupPreview {
  schemaVersion: typeof MANAGED_SETUP_PREVIEW_SCHEMA;
  coverage: "install-write-set";
  agent: AgentId;
  goatFlowVersion: string;
  baselineStatus: ManagedSetupBaselineStatus;
  verdict: ManagedSetupVerdict;
  summary: ManagedSetupPreviewSummary;
  limits: string[];
  files: ManagedSetupPreviewFile[];
}

/** One exact-copy destination and its manifest-controlled package source. */
interface ManagedTemplateDefinition {
  path: string;
  sourcePath: string;
}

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
 * Classify one path from old, current, and new hashes.
 * Use this when the UI must explain whether an install is safe or needs user intent.
 *
 * @param input - three-way hashes; null old/current/new means no trusted baseline, target file, or template
 * @returns the state shown for this path; never null because every evidence combination has a safe outcome
 */
export function classifyManagedSetupFile(
  input: ManagedSetupClassificationInput,
): ManagedSetupFileState {
  // An absent current template means goat-flow retired the previously managed path.
  if (input.newExpectedSha256 === null) return "removed";

  // Matching current and new bytes require no write, even when old state is unavailable.
  if (input.currentSha256 === input.newExpectedSha256) return "unchanged";

  // Projects installed before receipts existed may already contain older package files.
  // Classify a differing copy as adopted so the preview warns the user before replacing it.
  if (input.oldExpectedSha256 === null) {
    return input.currentSha256 === null ? "added" : "adopted";
  }

  // A deleted destination may represent deliberate user intent, so setup pauses.
  if (input.currentSha256 === null) return "missing";

  // The package has nothing new to deliver here, so the local bytes are simply kept. Blocking would refuse every unrelated write over a file
  // goat-flow does not need to touch, and replacing would destroy content it never authored.
  if (input.newExpectedSha256 === input.oldExpectedSha256) {
    return "local-preserved";
  }

  // When the target stayed stable, only the package template needs refreshing.
  if (input.currentSha256 === input.oldExpectedSha256) {
    return "template-changed";
  }

  return "both-changed";
}

/**
 * Add one exact-copy template while rejecting conflicting manifest destinations.
 * Use while building the path list users inspect before install; it throws on a collision instead of guessing which template wins.
 *
 * @throws {Error} when one destination maps to two different template sources
 */
function addManagedTemplate(
  definitions: Map<string, ManagedTemplateDefinition>,
  definition: ManagedTemplateDefinition,
): void {
  const existing = definitions.get(definition.path);
  // One destination cannot safely resolve to two different package sources.
  if (
    existing?.sourcePath !== undefined &&
    existing.sourcePath !== definition.sourcePath
  ) {
    throw new Error(
      `Managed setup path ${definition.path} maps to both ${existing.sourcePath} and ${definition.sourcePath}.`,
    );
  }
  definitions.set(definition.path, definition);
}

/**
 * Build a path-sorted exact-copy contract from manifest ownership and the selected skill mirror.
 * Throws when package metadata cannot map one user-visible destination to one canonical source.
 *
 * @throws {Error} when the manifest has no profile for the agent or one destination maps to two template sources
 */
function collectManagedTemplates(agent: AgentId): ManagedTemplateDefinition[] {
  const manifest = loadManifest();
  const agentProfile = manifest.agents[agent];
  // A missing profile would make the preview disagree with installer-supported agents.
  if (!agentProfile) {
    throw new Error(`Manifest has no agent profile for ${agent}.`);
  }

  const definitions = new Map<string, ManagedTemplateDefinition>();
  // Source-backed system files are the shared exact-copy contract.
  for (const [managedPath, ownership] of Object.entries(
    manifest.file_ownership,
  )) {
    // User-owned, generated, deprecated, and external paths are outside exact-copy coverage.
    if (ownership.ownership !== "system-owned" || !ownership.source) continue;
    addManagedTemplate(definitions, {
      path: managedPath,
      sourcePath: ownership.source,
    });
  }

  // Each selected-agent skill file is copied verbatim from its canonical workflow template.
  for (const skillName of manifest.skills.canonical) {
    // Every declared file in this skill appears as its own path and action in the user's preview.
    for (const relativeSkillPath of getSkillFiles(skillName)) {
      addManagedTemplate(definitions, {
        path: posix.join(agentProfile.skills_dir, skillName, relativeSkillPath),
        sourcePath: posix.join(
          "workflow",
          "skills",
          skillName,
          relativeSkillPath,
        ),
      });
    }
  }

  // Stable path order keeps repeated text and JSON previews easy to diff.
  return [...definitions.values()].sort((left, right) =>
    left.path.localeCompare(right.path),
  );
}

/**
 * Turn one hash comparison and baseline status into the concise path row shown to users.
 * Use for every managed destination so text and JSON explain the same action and reason.
 */
function buildPreviewFile(
  managedPath: string,
  projectPath: string,
  oldExpectedSha256: string | null,
  currentTarget: ManagedTargetEvidence,
  newExpectedSha256: string | null,
  baselineStatus: ManagedSetupBaselineStatus,
  authority: ManagedSetupAuthority,
): ManagedSetupPreviewFile {
  const transfer = readDecisionsReadmeTransfer(
    managedPath,
    projectPath,
    oldExpectedSha256,
    currentTarget,
    newExpectedSha256,
    baselineStatus,
    authority.namedPaths,
  );
  const unsafeCurrentTarget =
    newExpectedSha256 !== null &&
    (currentTarget.status === "non-regular" ||
      currentTarget.status === "unreadable");
  const loadedBaselineDoesNotOwnExistingTarget =
    loadedBaselineProtectsExistingDifferentTarget(
      baselineStatus,
      oldExpectedSha256,
      currentTarget,
      newExpectedSha256,
    );
  // Unsafe paths and existing files absent from a loaded baseline stay protected from default writes.
  const state =
    unsafeCurrentTarget || loadedBaselineDoesNotOwnExistingTarget
      ? "unmanaged"
      : classifyManagedSetupFile({
          oldExpectedSha256,
          currentSha256: currentTarget.sha256,
          newExpectedSha256,
        });
  const presentation = STATE_PRESENTATION[state];
  let reason = presentation.reason;
  // Symlinked or non-directory components block with the exact repair clue the user needs.
  if (newExpectedSha256 !== null && currentTarget.status === "non-regular") {
    reason =
      "The target path contains a symlink or non-regular component, so goat-flow will not write through it.";
  }
  // Unreadable target metadata cannot prove overwrite safety, so users must repair access first.
  if (newExpectedSha256 !== null && currentTarget.status === "unreadable") {
    reason =
      "The target path could not be read safely, so goat-flow cannot verify an overwrite.";
  }
  // A loaded baseline proves the prior install never owned this existing destination.
  if (loadedBaselineDoesNotOwnExistingTarget) {
    reason =
      "The loaded install baseline does not own this existing path, so goat-flow will not overwrite it by default.";
  }
  return {
    path: managedPath,
    ownership: "system-owned",
    state,
    action: presentation.action,
    reason,
    oldExpectedSha256,
    currentStatus: currentTarget.status,
    currentSha256: currentTarget.sha256,
    newExpectedSha256,
    authority: resolveAuthorityDecision(
      {
        path: managedPath,
        ownership: "system-owned",
        isConflict: BLOCKING_STATES.has(state),
        isPathUnsafe: unsafeCurrentTarget,
        isReplaceable: true,
      },
      authority,
    ),
    // The narrow transfer rule replaces ordinary classification only after checking path safety and history.
    ...transfer,
  };
}

/**
 * Describe a generated or user-owned destination beside the managed files in the install preview.
 * These paths are seeded, preserved or rewritten from project settings; there is no exact-copy package hash to compare.
 */
function buildProjectWriteFile(
  definition: ProjectWriteDefinition,
  currentTarget: ManagedTargetEvidence,
  authority: ManagedSetupAuthority,
  pendingMigrations: ReadonlyMap<string, string>,
): ManagedSetupPreviewFile {
  const unsafeCurrentTarget =
    currentTarget.status === "non-regular" ||
    currentTarget.status === "unreadable";
  // A redirected or unreadable destination is reported and skipped rather than seeded blindly.
  const state: ManagedSetupFileState = unsafeCurrentTarget
    ? "unmanaged"
    : projectWriteState(definition, currentTarget, pendingMigrations);
  const presentation = STATE_PRESENTATION[state];
  return {
    path: definition.path,
    ownership: definition.ownership,
    state,
    action: presentation.action,
    // A migration row names the exact edits; otherwise the definition's reason names the condition.
    reason: migrationRowReason(
      definition,
      state,
      unsafeCurrentTarget,
      presentation.reason,
      pendingMigrations,
    ),
    oldExpectedSha256: null,
    currentStatus: currentTarget.status,
    currentSha256: currentTarget.sha256,
    newExpectedSha256: null,
    authority: resolveAuthorityDecision(
      {
        path: definition.path,
        ownership: definition.ownership,
        // A user-owned row is never a blocking conflict; replacing it is an explicit request.
        isConflict: false,
        isPathUnsafe: unsafeCurrentTarget,
        isReplaceable: definition.replaceable,
      },
      authority,
    ),
  };
}

/**
 * Describe the exact planned edits beside a migration row so users can verify what installation changed.
 */
function migrationRowReason(
  definition: ProjectWriteDefinition,
  state: ManagedSetupFileState,
  isCurrentTargetUnsafe: boolean,
  presentationReason: string,
  pendingMigrations: ReadonlyMap<string, string>,
): string {
  // Show the unsafe-path problem before describing migrations the installer cannot safely perform.
  if (isCurrentTargetUnsafe) return presentationReason;
  const migrationSummary = pendingMigrations.get(definition.path);
  // A pending migration always carries its own summary; the fallback keeps the row honest if not.
  if (state === "user-migrated") {
    return migrationSummary ?? presentationReason;
  }
  return definition.reason;
}

/**
 * Select the state for one safe non-template destination from ownership and current evidence.
 * A non-seedable user file stays `user-preserved` while absent, because install never creates it.
 */
function projectWriteState(
  definition: ProjectWriteDefinition,
  currentTarget: ManagedTargetEvidence,
  pendingMigrations: ReadonlyMap<string, string>,
): ManagedSetupFileState {
  // Generated files are rewritten from project state, so presence changes nothing users must decide.
  if (definition.ownership === "generated") return "regenerated";
  // A missing user file is created only when this destination explicitly allows initial seeding.
  if (currentTarget.status === "missing") {
    return definition.seedable ? "user-seeded" : "user-preserved";
  }
  // A declared migration is a real write, so it must not read as an untouched file.
  return pendingMigrations.has(definition.path)
    ? "user-migrated"
    : "user-preserved";
}

/**
 * Report whether one row must stop the installer before any mutation.
 * Only exact-copy templates qualify, so a user-owned or generated path never withholds an unrelated managed refresh.
 *
 * @param file - one previewed destination with its ownership and classified state
 * @returns true when this row needs explicit authority before any install may run
 */
export function isBlockingManagedFile(file: ManagedSetupPreviewFile): boolean {
  return file.ownership === "system-owned" && BLOCKING_STATES.has(file.state);
}

/**
 * Use the same replacement decision for the dry run and the actual install.
 *
 * @param file - one previewed destination with its classified state and resolved authority
 * @returns true for a conflict or unverified destination no supplied authority admits; a granted replacement returns false
 */
export function blocksManagedSetup(file: ManagedSetupPreviewFile): boolean {
  return (
    (isBlockingManagedFile(file) || file.state === "unmanaged") &&
    !isGrantedAuthority(file.authority)
  );
}

/**
 * Derive the overall verdict from every managed path and baseline health.
 * Use after classification so users receive one ready, warning, or blocked decision.
 */
function previewVerdict(
  files: readonly ManagedSetupPreviewFile[],
  baselineStatus: ManagedSetupBaselineStatus,
): ManagedSetupVerdict {
  // Malformed or contradictory global history cannot authorize an overwrite even when current bytes happen to look safe.
  if (
    baselineStatus === "invalid" ||
    baselineStatus === "malformed-blocking" ||
    baselineStatus === "conflicting"
  ) {
    return "blocked";
  }
  // Every destination belongs to the install write set, so an unsafe path or a conflict nobody authorized blocks before install writes anything.
  if (files.some(blocksManagedSetup)) return "blocked";
  // Retired files on disk, adoptions and authorized replacements deserve attention; a retired file already gone (action none) only drops its record.
  if (
    files.some(
      (file) =>
        (file.state === "removed" && file.action !== "none") ||
        file.state === "adopted" ||
        isBlockingManagedFile(file) ||
        file.state === "unmanaged",
    )
  ) {
    return "warning";
  }
  return "ready";
}

/**
 * Read shared installation history for status and preview, then check that all provider markers agree.
 *
 * Provider selection never changes the shared hashes; unreadable or malformed evidence returns a blocking status.
 *
 * @param projectPath - selected project root whose complete install-state directory supplies evidence
 * @returns canonical facade plus marker compatibility; malformed input remains a blocking result
 */
export function readManagedSetupV2Baseline(projectPath: string): {
  facade: ManagedInstallStateFacade;
  status: ManagedInstallStateFacade["status"] | "cutover-incompatible";
  cutoverEvidence: ManagedInstallCutoverEvidence | null;
  error: string | null;
} {
  const facade = readManagedInstallStateFacade(projectPath);
  // Missing or legacy history has no canonical marker set to validate yet.
  if (facade.source !== "v2" || facade.state === null) {
    return {
      facade,
      status: facade.status,
      cutoverEvidence: null,
      error: facade.error,
    };
  }
  const cutoverEvidence = readManagedInstallCutoverEvidence(projectPath);
  // With every marker compatible, the shared baseline can supply normal install and hook status.
  if (cutoverEvidence.incompatibleAgents.length === 0) {
    return { facade, status: facade.status, cutoverEvidence, error: null };
  }
  return {
    facade,
    status: "cutover-incompatible",
    cutoverEvidence,
    error: `Managed install cutover markers are incomplete or incompatible for ${cutoverEvidence.incompatibleAgents.join(", ")}.`,
  };
}

/** One receipt mismatch and the path it affects, when the mismatch is path-specific. */
interface ManagedReceiptProblem {
  path: string | null;
  reason: string;
}

/** Only system-owned paths with a current package hash belong in an install receipt. */
function isCurrentManagedTemplate(
  file: ManagedSetupPreviewFile,
): file is ManagedSetupPreviewFile & { newExpectedSha256: string } {
  return file.ownership === "system-owned" && file.newExpectedSha256 !== null;
}

/**
 * Check the selected receipt against its exact current path, row, generation, and target-byte set.
 * Invariant: an absent receipt has no problems, while every mismatch in a present receipt stays available for user-facing status evidence.
 *
 * @param state - canonical v2 state containing the receipt and referenced row generations
 * @param files - current selected-agent preview rows used for exact path and target-byte checks
 *
 * @param selectedAgent - agent whose stored receipt is evaluated; absence produces no problems
 * @returns every authority-removing mismatch, including its path when the reason is path-specific
 */
export function selectedManagedReceiptProblems(
  state: ManagedInstallStateV2,
  files: readonly ManagedSetupPreviewFile[],
  selectedAgent: AgentId,
): ManagedReceiptProblem[] {
  const selectedReceipt = state.receipts.find(
    (receipt) => receipt.agent === selectedAgent,
  );
  // No receipt means no completed install is claimed, so there is no receipt to mark stale.
  if (selectedReceipt === undefined) return [];

  const selectedFiles = files.filter(isCurrentManagedTemplate);
  const rows = new Map(state.files.map((row) => [row.path, row]));
  const references = new Map(
    selectedReceipt.files.map((reference) => [reference.path, reference]),
  );
  const selectedPaths = new Set(selectedFiles.map((file) => file.path));
  const problems: ManagedReceiptProblem[] = [];
  // Check every receipt reference against the provider's current install footprint.
  for (const reference of selectedReceipt.files) {
    // A file removed from the current package makes this older receipt incomplete evidence of today's installation.
    if (!selectedPaths.has(reference.path)) {
      problems.push({
        path: reference.path,
        reason: `Receipt references path ${reference.path}, which is not in the current managed path set for ${selectedAgent}.`,
      });
    }
  }
  // Each current managed file must still agree with the receipt and the shared baseline.
  for (const file of selectedFiles) {
    const row = rows.get(file.path);
    const reference = references.get(file.path);
    // A newly required file is not covered by an older receipt until a full install verifies it.
    if (reference === undefined) {
      problems.push({
        path: file.path,
        reason: `Receipt does not reference current managed path ${file.path}.`,
      });
      continue;
    }
    // A receipt without its referenced baseline row cannot prove the current installation.
    if (row === undefined) {
      problems.push({
        path: file.path,
        reason: `Receipt references missing managed-state row ${file.path}.`,
      });
      continue;
    }
    // A hook-only refresh can advance a shared file while leaving this full-install receipt stale.
    if (reference.generation !== row.generation) {
      problems.push({
        path: file.path,
        reason: `Receipt generation no longer matches managed-state row ${file.path}.`,
      });
    }
    // A missing or unsafe target no longer supports the receipt's completed-install claim.
    if (file.currentStatus !== "regular") {
      problems.push({
        path: file.path,
        reason: `Managed target ${file.path} is ${file.currentStatus}, not a safe regular file.`,
      });
    }
    // Local edits after install invalidate the receipt for this file without erasing its previous history.
    else if (file.currentSha256 !== row.expectedSha256) {
      problems.push({
        path: file.path,
        reason: `Current target bytes no longer match managed-state row ${file.path}.`,
      });
    }
  }
  return problems;
}

/**
 * List providers whose receipts no longer prove their current installation.
 * Receipts must still match file generations, package version, migration markers and the selected provider's current files.
 */
function managedInstallStaleReceiptAgents(
  baseline: ReturnType<typeof readManagedSetupV2Baseline>,
  files: readonly ManagedSetupPreviewFile[],
  selectedAgent: AgentId,
  goatFlowVersion: string,
): AgentId[] {
  const state = baseline.facade.state;
  // No canonical state means there are no stored receipts to classify.
  if (state === null) return [];
  const staleAgents = new Set<AgentId>(baseline.facade.staleReceiptAgents);
  // Compare each stored install against the version the user is running now.
  for (const receipt of state.receipts) {
    // A receipt from another package version does not prove this version's full installation.
    if (receipt.goatFlowVersion !== goatFlowVersion) {
      staleAgents.add(receipt.agent);
    }
  }
  // Incomplete provider markers can also invalidate receipts even when shared file hashes still match.
  for (const agent of baseline.cutoverEvidence?.incompatibleAgents ?? []) {
    // Only providers with a stored receipt can have that receipt marked stale.
    if (state.receipts.some((receipt) => receipt.agent === agent)) {
      staleAgents.add(agent);
    }
  }

  // Missing, changed or unverified selected files prevent the current provider's receipt from remaining current.
  if (selectedManagedReceiptProblems(state, files, selectedAgent).length > 0) {
    staleAgents.add(selectedAgent);
  }
  return KNOWN_AGENT_IDS.filter((agent) => staleAgents.has(agent));
}

/** Add global-state and stale-receipt diagnostics; invariant: limits expose no raw target bytes. */
function appendManagedInstallPreviewLimits(
  limits: string[],
  baseline: ReturnType<typeof readManagedSetupV2Baseline>,
  staleReceiptAgents: readonly AgentId[],
): void {
  // Expose unreadable or incompatible history as a preview limitation the user can repair.
  if (baseline.error !== null) {
    limits.push(`Install state is ${baseline.status}: ${baseline.error}`);
  }
  // List providers whose old receipts no longer prove their current installation.
  if (staleReceiptAgents.length > 0) {
    limits.push(
      `Install receipt evidence is stale for: ${staleReceiptAgents.join(", ")}.`,
    );
  }
}

/**
 * Build a hash-only managed setup preview for one selected project and agent.
 * Use before rendering dry-run output or admitting the existing installer.
 *
 * @param projectPath - selected project whose managed files are previewed before installation
 * @param agent - selected agent whose canonical skill mirror is included; never null after CLI validation
 *
 * @param authority - overwrite permissions the user granted by flag; the default grants none, so conflicts stay blocked
 * @param pendingMigrations - path-to-summary rows naming in-place edits install will make; empty means none
 * @param standaloneInstall - only ordinary installs seed commit guidance and select an initial plan
 *
 * @returns deterministic path-sorted preview; files is empty only when no managed templates exist
 */
export function buildManagedSetupPreview(
  projectPath: string,
  agent: AgentId,
  authority: ManagedSetupAuthority = NO_MANAGED_SETUP_AUTHORITY,
  pendingMigrations: ReadonlyMap<string, string> = new Map(),
  standaloneInstall?: boolean,
): ManagedSetupPreview {
  const baseline = readManagedSetupV2Baseline(projectPath);
  const goatFlowVersion = getPackageVersion();
  const currentTemplates = collectManagedTemplates(agent);
  const files: ManagedSetupPreviewFile[] = [];
  const currentTemplatePaths = new Set<string>();

  // Current definitions compare the package template with both target and previous expected bytes.
  for (const template of currentTemplates) {
    currentTemplatePaths.add(template.path);
    // No prior hash means the user sees first-install or unmanaged behavior, never an invented baseline.
    const oldExpectedSha256 =
      baseline.facade.expectedHashes.get(template.path) ?? null;
    files.push(
      buildPreviewFile(
        template.path,
        projectPath,
        oldExpectedSha256,
        readManagedTargetEvidence(projectPath, template.path),
        hashFile(getTemplatePath(template.sourcePath)),
        baseline.status,
        authority,
      ),
    );
  }

  const peerOwners = peerSkillOwners(agent, baseline.facade);
  // Baseline-only paths default to preserved; the retirement pass below decides which retired files apply deletes, keeps or forgets.
  for (const [managedPath, expectedSha256] of baseline.facade.expectedHashes) {
    // Current templates were already classified, so only retired baseline paths remain here.
    if (currentTemplatePaths.has(managedPath)) continue;
    const row = buildPreviewFile(
      managedPath,
      projectPath,
      expectedSha256,
      readManagedTargetEvidence(projectPath, managedPath),
      null,
      baseline.status,
      authority,
    );
    const owners = peerOwners.get(managedPath);
    // Another agent's install still ships this path, so it is that install's file, not a retired one.
    if (owners) labelPeerManagedRow(row, owners);
    files.push(row);
  }

  // Agreed hashes from an older release's per-agent records count too: the applying install converts them to shared state unchanged.
  applyRetirementPreview(
    projectPath,
    files,
    baseline.facade.expectedHashes,
    new Set(Object.keys(loadManifest().file_ownership)),
    authority,
  );

  // User-owned and generated destinations complete the write set an approved install may touch.
  for (const definition of collectProjectWriteDefinitions(
    projectPath,
    agent,
    standaloneInstall,
  )) {
    // An exact-copy template already classified this path, so the seed rule must not restate it.
    if (currentTemplatePaths.has(definition.path)) continue;
    files.push(
      buildProjectWriteFile(
        definition,
        readManagedTargetEvidence(projectPath, definition.path),
        authority,
        pendingMigrations,
      ),
    );
  }
  // Path sorting makes preview output deterministic after current and retired rows are combined.
  files.sort((left, right) => left.path.localeCompare(right.path));

  const limits: string[] = [...PREVIEW_LIMITS];
  const staleReceiptAgents = managedInstallStaleReceiptAgents(
    baseline,
    files,
    agent,
    goatFlowVersion,
  );
  appendManagedInstallPreviewLimits(limits, baseline, staleReceiptAgents);
  const preview: ManagedSetupPreview = {
    schemaVersion: MANAGED_SETUP_PREVIEW_SCHEMA,
    coverage: "install-write-set",
    agent,
    goatFlowVersion,
    baselineStatus: baseline.status,
    verdict: previewVerdict(files, baseline.status),
    summary: emptyManagedSetupPreviewSummary(),
    limits,
    files,
  };
  // A stale receipt for this agent is rewritten by install, so this install is not finished yet.
  settleManagedSetupPreview(
    projectPath,
    preview,
    !staleReceiptAgents.includes(agent),
  );
  return preview;
}

/**
 * Build verified baseline rows and a full-install receipt after checking the user's installed files.
 *
 * Every selected template must match a regular file on disk before the install can replace the agent's receipt.
 * Unrelated history is kept, except rows and receipt references for retired files already gone from disk.
 *
 * @throws {Error} when a verified row cannot be built from its fields
 */
function buildManagedInstallReceiptCandidate(
  projectPath: string,
  state: ManagedInstallStateV2,
  preview: ManagedSetupPreview,
): ManagedInstallStateV2 {
  const selectedFiles = preview.files.filter(isCurrentManagedTemplate);
  const rows = new Map(state.files.map((row) => [row.path, row]));
  const verifiedFiles = [];
  for (const file of selectedFiles) {
    // Preserved edits or unsafe targets must not be recorded as the official files the user installed.
    if (
      file.currentStatus !== "regular" ||
      file.currentSha256 !== file.newExpectedSha256
    ) {
      continue;
    }
    const row = createManagedInstallStateRow({
      path: file.path,
      expectedSha256: file.newExpectedSha256,
      provenance: {
        kind: "verified-install",
        goatFlowVersion: preview.goatFlowVersion,
      },
    });
    rows.set(file.path, row);
    verifiedFiles.push({ path: row.path, generation: row.generation });
  }

  const receipts = [...state.receipts];
  // Refresh a full-install receipt only after every required selected file is verified.
  if (verifiedFiles.length === selectedFiles.length) {
    const selectedReceipt = {
      agent: preview.agent,
      goatFlowVersion: preview.goatFlowVersion,
      files: verifiedFiles,
    };
    const previousReceiptIndex = receipts.findIndex(
      (receipt) => receipt.agent === preview.agent,
    );
    // A first verified install adds this provider's receipt; a repeat install replaces its previous receipt.
    if (previousReceiptIndex === -1) receipts.push(selectedReceipt);
    else receipts[previousReceiptIndex] = selectedReceipt;
  }
  return forgetAbsentRetiredRows(
    projectPath,
    {
      schemaVersion: state.schemaVersion,
      files: [...rows.values()],
      receipts,
    },
    new Set(Object.keys(loadManifest().file_ownership)),
  );
}

/**
 * Record verified Sync dependencies without claiming that the user completed a full install.
 * Invariant: unrelated rows and existing receipts retain their data, except that rows and stale-receipt references for absent retired files are
 * forgotten; changed generations may stale those receipts.
 *
 * @param projectPath - selected project whose state and file claims are held by the hook operation
 *
 * @param officialFiles - bundled dependency hashes; an empty list has no history to publish
 * @returns nothing; the install state records the verified hook files once this returns
 * @throws when file verification, cutover validation, or atomic publication fails
 */
export function recordManagedHookAfterVerification(
  projectPath: string,
  officialFiles: readonly { path: string; expectedSha256: string }[],
): void {
  // A disable that kept all existing bytes cannot add verified installation history.
  if (officialFiles.length === 0) return;
  const baseline = readManagedSetupV2Baseline(projectPath);
  const state = baseline.facade.state;
  // An interrupted or externally changed cutover must be repaired through public install first.
  if (
    baseline.status !== "loaded" ||
    baseline.facade.source !== "v2" ||
    state === null
  ) {
    throw new Error(
      "Canonical hook history is unavailable after verification.",
    );
  }
  const rows = new Map(state.files.map((row) => [row.path, row]));
  // Every recorded row must describe the exact bundled bytes the user now has on disk.
  for (const file of officialFiles) {
    const target = readManagedTargetEvidence(projectPath, file.path);
    // A changed or unsafe target cannot become verified history after a partial Sync.
    if (target.status !== "regular" || target.sha256 !== file.expectedSha256) {
      throw new Error(`Official hook file could not be verified: ${file.path}`);
    }
    rows.set(
      file.path,
      createManagedInstallStateRow({
        path: file.path,
        expectedSha256: file.expectedSha256,
        provenance: {
          kind: "verified-install",
          goatFlowVersion: getPackageVersion(),
        },
      }),
    );
  }
  const candidate = forgetAbsentRetiredRows(
    projectPath,
    {
      schemaVersion: state.schemaVersion,
      files: [...rows.values()],
      receipts: state.receipts,
    },
    new Set(Object.keys(loadManifest().file_ownership)),
  );
  // Repeating a healthy Sync keeps canonical bytes stable and avoids an unnecessary replacement.
  if (
    canonicalManagedInstallStateBytes(candidate) !==
    baseline.facade.canonicalBytes
  ) {
    writeManagedInstallStateV2(projectPath, candidate);
  }
}

/**
 * Verify the installer wrote every managed template before recording the next baseline.
 *
 * @param projectPath - selected project whose installed files are verified before history is recorded
 * @param agent - installed agent mirror to verify; never null after CLI validation
 *
 * @returns mismatching relative paths; empty means hash-only state was safely recorded
 * @throws `ManagedInstallStateRecordError` when verified bytes cannot be persisted; preview failures propagate unchanged
 */
export function recordManagedInstallAfterVerification(
  projectPath: string,
  agent: AgentId,
): string[] {
  const installedPreview = buildManagedSetupPreview(projectPath, agent);
  // Only current package templates are verified; retired paths have no template to match.
  // User-owned and generated rows legitimately differ from any template.
  //
  // A preserved row is intentionally divergent - the package delivered nothing for it - so demanding a template match there would fail an install
  // that behaved correctly.
  const installationMismatches = installedPreview.files.filter(
    (file) =>
      isCurrentManagedTemplate(file) &&
      file.state !== "local-preserved" &&
      file.currentSha256 !== file.newExpectedSha256,
  );
  // A mismatched byte means users cannot trust a newly recorded baseline yet.
  if (installationMismatches.length > 0) {
    return installationMismatches.map((file) => file.path);
  }
  try {
    const facade = readManagedInstallStateFacade(projectPath);
    // Installation cannot record success without the shared state created during preparation.
    if (facade.source !== "v2" || facade.state === null) {
      throw new Error(
        "Project-wide managed install state is unavailable after verification.",
      );
    }
    const cutoverEvidence = readManagedInstallCutoverEvidence(projectPath);
    // A marker changed during installation; refuse to publish a receipt over incompatible evidence.
    if (cutoverEvidence.incompatibleAgents.length > 0) {
      throw new Error(
        "Managed install cutover markers changed before receipt publication.",
      );
    }
    const candidate = buildManagedInstallReceiptCandidate(
      projectPath,
      facade.state,
      installedPreview,
    );
    // Avoid rewriting history when verification produces exactly the existing canonical state.
    if (
      canonicalManagedInstallStateBytes(candidate) !== facade.canonicalBytes
    ) {
      writeManagedInstallStateV2(projectPath, candidate);
    }
  } catch (error) {
    // For example, the state folder may lose write permission after target files change; report incomplete recording and recovery.
    throw new ManagedInstallStateRecordError(error);
  }
  return [];
}

export { managedSetupChangeDirection } from "./managed-setup-write-set.js";
