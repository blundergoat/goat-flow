/**
 * Re-records this checkout's install hashes after its mirrors are synced from `workflow/`.
 *
 * `scripts/bump-version.sh` runs it after copying skills, hooks and shared docs into the installed mirrors.
 * Run `npm run refresh:install-records` after any manual mirror copy, so a later install does not treat the synced files as edits.
 *
 * It rewrites only `.goat-flow/state/install/managed.json`, and only rows for files that are exact copies of their current template.
 */
import { resolve } from "node:path";

import { refreshSyncedManagedInstallRows } from "../src/cli/managed-setup-refresh.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");

try {
  const refreshed = refreshSyncedManagedInstallRows(PROJECT_ROOT);
  console.log(
    refreshed.length === 0
      ? "  ✓ install records already match the synced mirrors"
      : `  ✓ install records refreshed for ${refreshed.length} synced file(s)`,
  );
} catch (error) {
  // For example, a malformed or conflicting managed.json needs a real install to repair it; the mirrors themselves are already synced.
  console.error(
    `  ✗ install records not refreshed: ${error instanceof Error ? error.message : String(error)}`,
  );
  process.exitCode = 1;
}
