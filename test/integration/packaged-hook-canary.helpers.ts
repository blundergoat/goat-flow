/**
 * Test helpers that check the feedback deadline of the hook launcher shipped in the npm package.
 *
 * Use them from the packed-install tests after the package archive has been extracted:
 * - `installPackedCanaryBytes` copies the packed launcher and its Gruff dependencies into a disposable consumer project.
 * - `runPackedDeadlineCanary` runs a deliberately stalled analyzer and captures the timeout message a Codex user would see.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";

/** Deadline the packed Codex Gruff launcher enforces; tests check it stays below Codex's own timeout so the user still sees feedback. */
export const CODEX_GRUFF_LAUNCHER_DEADLINE_MS = 75_000;

/** Launch contract a Codex PostToolUse Gruff hook passes to the launcher, ending in the deadline above. */
const CODEX_GRUFF_LAUNCH_CONTRACT = `codex:gruff:goat-flow.hook-result.v1:post-tool:1:${CODEX_GRUFF_LAUNCHER_DEADLINE_MS}`;

/**
 * Writes the packaged hook and a deliberately slow analyzer into a temporary project to test the deadline users get after installation.
 *
 * @param packedPackageRoot - Directory containing the extracted npm package. An empty path would use the current directory.
 * @param disposableConsumerPath - Temporary project that receives the hook. An empty path would write under the current directory.
 * @returns Path to the copied launcher in the temporary project.
 */
export function installPackedCanaryBytes(
  packedPackageRoot: string,
  disposableConsumerPath: string,
): string {
  const installedHookDirectoryPath = join(
    disposableConsumerPath,
    ".goat-flow",
    "hooks",
  );
  mkdirSync(installedHookDirectoryPath, { recursive: true });
  // Take the file list from the hook registry, so the canary copies packed files instead of borrowing source-checkout modules.
  const gruffHookSpec = getHookSpec("gruff-code-quality");
  // A missing registry row means the Gruff hook was renamed or removed, so the canary fails here instead of installing nothing.
  assert.ok(gruffHookSpec);
  // Copy each file a real installation of this hook receives, keeping its subfolder.
  for (const file of gruffHookSpec.scriptFiles) {
    const destination = join(installedHookDirectoryPath, file);
    mkdirSync(dirname(destination), { recursive: true });
    cpSync(join(packedPackageRoot, "workflow", "hooks", file), destination);
  }
  writeFileSync(
    join(installedHookDirectoryPath, "canary-stall.mjs"),
    [
      "// Native analyzer fixture",
      "// Simulates packaged analyzer work that exceeds the user's feedback deadline.",
      "// Keeps the child alive so archived launcher bytes must stop it and explain why.",
      "// Use only inside this disposable package installation canary.",
      "await new Promise((resolve) => setTimeout(resolve, 5000));",
      "",
    ].join("\n"),
  );
  return join(installedHookDirectoryPath, "run-hook.mjs");
}

/**
 * Spawns the installed launcher with a short deadline to capture the timeout message a Codex user sees.
 *
 * @param disposableConsumerPath - Temporary project containing the installed hooks. Pass the same directory used for installation.
 * @param packedLauncherPath - Path returned by installation. A missing launcher makes Node exit with a module-not-found error, so no deadline runs.
 * @returns Process status and captured output. Empty stdout means the host received no feedback on that channel.
 */
export function runPackedDeadlineCanary(
  disposableConsumerPath: string,
  packedLauncherPath: string,
) {
  return spawnSync(
    process.execPath,
    [
      packedLauncherPath,
      ".goat-flow/hooks/canary-stall.mjs",
      CODEX_GRUFF_LAUNCH_CONTRACT,
    ],
    {
      cwd: disposableConsumerPath,
      encoding: "utf8",
      // A 25 ms launch deadline makes the 5-second stall time out at once; the 2-second spawn timeout ends a launcher that never stops it.
      env: {
        ...process.env,
        GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "25",
      },
      timeout: 2_000,
    },
  );
}
