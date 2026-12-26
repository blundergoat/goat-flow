/**
 * Checks what a user sees for a hook whose delivery was proven by live capture before goat-flow's hook files last changed.
 *
 * Use when the earlier-build state, its advice text, or its audit counts change.
 * Each test writes a disposable Codex project under the system temp folder and removes it afterwards.
 * Codex is the fixture because its hooks still rest on captures made before the hook files last changed.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { runAudit } from "../../src/cli/audit/audit.js";
import {
  renderAuditMarkdown,
  renderAuditText,
} from "../../src/cli/audit/render.js";
import { createFS } from "../../src/cli/facts/fs.js";
import {
  readAllHookStates,
  syncHookStates,
  type HookAgentState,
} from "../../src/cli/server/hook-registrar.js";

const disposableProjects: string[] = [];

after(() => {
  // Each project is removed even when an assertion failed, so a failed run leaves nothing behind in the temp folder.
  for (const disposableProjectPath of disposableProjects) {
    rmSync(disposableProjectPath, { recursive: true, force: true });
  }
});

/**
 * Create the smallest Codex project that the registrar may safely reconcile.
 * Side effects: creates and writes one disposable project removed by suite cleanup.
 */
function createCodexProject(): string {
  const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-earlier-build-"));
  disposableProjects.push(projectPath);
  mkdirSync(join(projectPath, ".goat-flow"), { recursive: true });
  mkdirSync(join(projectPath, ".codex"), { recursive: true });
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    'version: "1.15.0"\n',
  );
  writeFileSync(join(projectPath, ".codex", "config.toml"), "\n");
  return projectPath;
}

/** Return Codex's state for one hook; a missing registry hook is an immediate fixture failure. */
function codexHookState(projectPath: string, hookId: string): HookAgentState {
  const hook = readAllHookStates(projectPath).find(
    (hookState) => hookState.id === hookId,
  );
  // A missing row means the user-facing registry no longer contains the fixture's hook.
  assert.ok(hook, `missing hook state: ${hookId}`);
  return hook.agents.codex;
}

/**
 * Initialize an empty Git worktree so the Stop hook has a real change boundary and can register.
 * Side effects: spawns `git init`, which writes metadata inside the disposable project.
 */
function initializeDisposableGitProject(projectPath: string): void {
  const gitInitialization = spawnSync("git", ["init", "--quiet"], {
    cwd: projectPath,
    encoding: "utf-8",
  });
  assert.equal(gitInitialization.status, 0, gitInitialization.stderr);
}

describe("hook verified on an earlier build", () => {
  it("says where and when a Codex hook was verified on an earlier build", () => {
    const projectPath = createCodexProject();
    syncHookStates(projectPath);
    const denyHookState = codexHookState(projectPath, "deny-dangerous");

    assert.deepEqual(denyHookState.effectiveState, {
      status: "provider-capture-earlier-build",
      severity: "neutral",
    });
    assert.equal(
      denyHookState.effectiveStateLabel,
      "verified on an earlier build",
    );
    assert.equal(denyHookState.repairCommand, null);
    // The summary names each host, agent version and date, so a reader can judge how old the proof is.
    assert.match(
      denyHookState.repairSummary,
      /Windows \(0\.177\.1, 2026-12-12\)/u,
    );
    assert.match(denyHookState.repairSummary, /WSL \(0\.177\.1, 2026-12-12\)/u);
    assert.match(denyHookState.repairSummary, /No action is needed/u);
  });

  // A local gap is fixable here, so it is shown before the earlier-build state.
  it("shows a missing registration before the earlier-build state", () => {
    const projectPath = createCodexProject();

    assert.equal(
      codexHookState(projectPath, "deny-dangerous").effectiveState.status,
      "not-registered",
    );
  });

  // Hooks proven on an earlier build are not broken, so a Codex project with nothing else wrong passes and says how many rest on that proof.
  it("passes Codex coverage that rests on earlier-build proof and counts it apart from disabled hooks", () => {
    const projectPath = createCodexProject();
    // The Stop hook registers only in a Git project, where it has a change boundary to scan.
    initializeDisposableGitProject(projectPath);
    syncHookStates(projectPath);

    const auditReport = runAudit(createFS(projectPath), projectPath, {
      agentFilter: "codex",
      harness: false,
      denyMechanismEvidenceLevel: "present-only",
    });
    const terminalReport = renderAuditText(auditReport);
    const terminalCoverageLine = terminalReport
      .split("\n")
      .find((line) => line.includes("Effective Hook Coverage:"));

    assert.equal(auditReport.hookCoverage.status, "pass");
    assert.deepEqual(auditReport.hookCoverage.summary, {
      selectedSurfaces: 4,
      requiredSurfaces: 3,
      requiredIneffective: 0,
      effective: 0,
      verifiedEarlier: 3,
      warning: 0,
      danger: 0,
      disabled: 1,
    });
    assert.match(terminalCoverageLine ?? "", /PASS/u);
    assert.match(
      terminalCoverageLine ?? "",
      /0 required surface\(s\) ineffective; 3 verified on an earlier build/u,
    );
    assert.match(
      terminalReport,
      /deny-dangerous\/codex: .*EARLIER BUILD.* verified on an earlier build/u,
    );
    assert.match(
      renderAuditMarkdown(auditReport),
      /## Effective Hook Coverage: PASS \(0 required surface\(s\) ineffective; 3 verified on an earlier build; offline status only\)/u,
    );
  });
});
