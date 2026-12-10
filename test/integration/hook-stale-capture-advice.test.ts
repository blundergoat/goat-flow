/**
 * Checks the advice the Hooks page and audit show when the shipped registry marks a provider capture stale.
 *
 * A consumer project cannot refresh a capture, so it is told to upgrade goat-flow.
 * The goat-flow checkout itself is where maintainers recapture, so it is told to recapture instead.
 *
 * Each test writes a disposable Codex project under the system temp folder and removes it afterwards.
 * Codex is used because it was never captured on Windows, so its hooks keep the stale state.
 */
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  readAllHookStates,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";

/**
 * Create the smallest synced Codex project whose policy hook carries the shipped stale-capture state.
 * It writes a temp folder with goat-flow config and Codex settings, then sync writes the managed hooks into it.
 *
 * @returns absolute path of the disposable project; the caller removes it
 */
function createSyncedCodexProject(): string {
  const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-stale-advice-"));
  mkdirSync(join(projectPath, ".goat-flow"), { recursive: true });
  mkdirSync(join(projectPath, ".codex"), { recursive: true });
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    'version: "1.15.0"\n',
  );
  writeFileSync(join(projectPath, ".codex", "config.toml"), "\n");
  syncHookStates(projectPath);
  return projectPath;
}

describe("stale provider capture advice", () => {
  // The same synced project reads hook state twice: once as a consumer, then after the test writes a package.json naming goat-flow.
  it("tells a consumer to upgrade and the goat-flow checkout to recapture", () => {
    const projectPath = createSyncedCodexProject();
    try {
      const consumerState = readAllHookStates(projectPath).find(
        (hook) => hook.id === "deny-dangerous",
      )?.agents.codex;
      assert.equal(
        consumerState?.effectiveState.status,
        "provider-capture-stale",
      );
      assert.equal(consumerState?.repairCommand, null);
      assert.match(consumerState?.repairSummary ?? "", /Upgrade goat-flow/u);

      // The package name is what marks the framework checkout, so naming the fixture's package switches the advice.
      writeFileSync(
        join(projectPath, "package.json"),
        JSON.stringify({ name: "@blundergoat/goat-flow" }),
      );
      const checkoutState = readAllHookStates(projectPath).find(
        (hook) => hook.id === "deny-dangerous",
      )?.agents.codex;
      assert.equal(checkoutState?.repairCommand, null);
      assert.match(
        checkoutState?.repairSummary ?? "",
        /recapture live delivery/u,
      );
      assert.doesNotMatch(
        checkoutState?.repairSummary ?? "",
        /Upgrade goat-flow/u,
      );
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
    }
  });
});
