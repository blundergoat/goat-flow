/**
 * Re-records install hashes after a repository copies the current templates into its own installed mirrors.
 *
 * The goat-flow checkout refreshes `.claude/skills/`, `.goat-flow/hooks/` and other mirrors with plain copies during a release bump.
 * Those copies never update `.goat-flow/state/install/managed.json`, so a later install treats them as user edits and keeps retired copies.
 *
 * Only an existing row for an unedited copy of the current template is refreshed.
 * Edited files, unrecorded files and receipts keep their history, so a real install still decides what the user changed.
 */
import { KNOWN_AGENT_IDS } from "./types.js";
import {
  buildManagedSetupPreview,
  type ManagedSetupPreviewFile,
} from "./managed-setup-preview.js";
import {
  createManagedInstallStateRow,
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
  type ManagedInstallStateRow,
  type ManagedInstallStateV2,
} from "./managed-setup-state.js";

/**
 * Report whether a recorded row describes older bytes of a file that is now an exact copy of its current template.
 *
 * @param file - preview row for one managed path, carrying the current and template hashes
 * @param row - recorded install row for the same path; undefined when install never recorded it
 * @returns true only for a regular system-owned file whose bytes equal the template while its recorded hash differs
 */
function isStaleTemplateCopy(
  file: ManagedSetupPreviewFile,
  row: ManagedInstallStateRow | undefined,
): row is ManagedInstallStateRow {
  return (
    row !== undefined &&
    file.ownership === "system-owned" &&
    file.currentStatus === "regular" &&
    file.newExpectedSha256 !== null &&
    file.currentSha256 === file.newExpectedSha256 &&
    row.expectedSha256 !== file.currentSha256
  );
}

/**
 * Read the project-wide install state that the refresh is allowed to rewrite.
 *
 * @param projectPath - project root whose `.goat-flow/state/install/managed.json` is read
 * @returns the recorded v2 state; null when the project was never installed
 * @throws {Error} when the install state is legacy, malformed or conflicting, because only a real install can repair it
 */
function readRefreshableState(
  projectPath: string,
): ManagedInstallStateV2 | null {
  const facade = readManagedInstallStateFacade(projectPath);
  // A checkout that was never installed has no recorded hashes to go stale.
  if (facade.status === "missing") return null;
  // Legacy, malformed or conflicting history needs a real install to repair it, so the refresh refuses rather than guessing.
  if (
    facade.status !== "loaded" ||
    facade.source !== "v2" ||
    facade.state === null
  ) {
    throw new Error(
      facade.error ??
        "Install state is not project-wide v2 state; run a goat-flow install before refreshing it.",
    );
  }
  return facade.state;
}

/**
 * Refresh the recorded hash of every managed file that a repository sync left as an exact copy of its current template.
 * For example, after `scripts/bump-version.sh` copies `workflow/skills/goat-review/SKILL.md` into `.claude/skills/`, that row records the new bytes.
 *
 * @param projectPath - project root whose `.goat-flow/state/install/managed.json` is refreshed
 * @returns refreshed paths in stable sorted order; empty when no install state exists or every recorded hash is already current
 * @throws {Error} when the install state is legacy, malformed or conflicting, or the refreshed state fails validation when written
 */
export function refreshSyncedManagedInstallRows(projectPath: string): string[] {
  const state = readRefreshableState(projectPath);
  // With no install state there is nothing to refresh, and the refresh must not create one.
  if (state === null) return [];
  const rows = new Map(state.files.map((row) => [row.path, row]));
  const refreshed = new Set<string>();
  // Each agent previews its own mirror; shared paths such as `.goat-flow/hooks/` are refreshed by the first agent that lists them.
  for (const agent of KNOWN_AGENT_IDS) {
    const preview = buildManagedSetupPreview(projectPath, agent);
    // Only exact template copies with an older recorded hash change; every other row keeps its history for the installer.
    for (const file of preview.files) {
      const row = rows.get(file.path);
      if (!isStaleTemplateCopy(file, row)) continue;
      rows.set(
        file.path,
        createManagedInstallStateRow({
          path: file.path,
          expectedSha256: file.currentSha256 ?? row.expectedSha256,
          provenance: {
            kind: "verified-install",
            goatFlowVersion: preview.goatFlowVersion,
          },
        }),
      );
      refreshed.add(file.path);
    }
  }
  // Nothing stale means the state file is left byte for byte as it was.
  if (refreshed.size === 0) return [];
  writeManagedInstallStateV2(projectPath, {
    ...state,
    files: [...rows.values()],
  });
  return [...refreshed].sort();
}
