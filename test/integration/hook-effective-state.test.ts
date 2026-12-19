/**
 * Checks the hook status users see after setup or changes to installed files.
 *
 * Use when registration, trust, or repair affects CLI or dashboard output.
 * Disposable projects let the tests inspect status and replay hooks without launching an agent.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

import { runAudit } from "../../src/cli/audit/audit.js";
import {
  renderAuditJson,
  renderAuditMarkdown,
  renderAuditText,
} from "../../src/cli/audit/render.js";
import { createFS } from "../../src/cli/facts/fs.js";
import { renderHooksText } from "../../src/cli/hooks-command.js";
import {
  createManagedInstallStateRow,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { hashFile } from "../../src/cli/managed-setup-write-set.js";
import { HOOK_VERIFICATION_CONTRACTS } from "../../src/cli/hook-verification-contracts.js";
import {
  applyHookState,
  HookRegistrarError,
  readAllHookStates,
  syncHookStates,
  type HookAgentState,
  type HookState,
} from "../../src/cli/server/hook-registrar.js";
import { hookSupportGateAfterLocalProof } from "../../src/cli/server/hook-runtime-proof.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import {
  currentHookProviderSupportGate,
  getHookSpec,
  type HookDeliveryContract,
  type HookProviderRegistryEvidence,
} from "../../src/cli/server/hooks-registry.js";
import { verifyManagedDenyHook } from "../../src/cli/hooks-runtime-evidence.js";
import { verifyManagedConfiguredHook } from "../../src/cli/hooks-configured-runtime-evidence.js";
import { countOwnedCommandRows } from "../unit/hook-registrar.helpers.js";
import {
  assumeReviewedClaudeHooks,
  verifyAbsentVsModifiedCodexRows,
  verifyCodexMismatchAcrossRenderers,
  type ClaudeHookSettingsFixture,
} from "./hook-effective-state.helpers.js";

const disposableProjects: string[] = [];

/**
 * Find the managed deny-dangerous row; the Git policy shares its Bash matcher, so position cannot identify it.
 *
 * @param settings - parsed Claude fixture settings after Sync
 * @returns the PreToolUse row whose handler runs deny-dangerous.mjs, or undefined when none is registered
 */
function denyDangerousEntry(settings: ClaudeHookSettingsFixture) {
  return settings.hooks.PreToolUse?.find((eventEntry) =>
    eventEntry.hooks?.some((hook) =>
      hook.args?.some((argumentValue) =>
        argumentValue.endsWith("deny-dangerous.mjs"),
      ),
    ),
  );
}

/** Remove every project created by this suite after its user-state assertions finish. */
after(() => {
  // Each recorded path is a suite-owned temporary directory, never a user workspace.
  for (const disposableProjectPath of disposableProjects) {
    rmSync(disposableProjectPath, { recursive: true, force: true });
  }
});

/**
 * Create the smallest Claude project that the registrar may safely reconcile.
 * Side effects: creates and writes one disposable project removed by suite cleanup.
 */
function createClaudeProject(): string {
  const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-hook-state-"));
  disposableProjects.push(projectPath);
  mkdirSync(join(projectPath, ".goat-flow"), { recursive: true });
  mkdirSync(join(projectPath, ".claude"), { recursive: true });
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    'version: "1.15.0"\n',
  );
  writeFileSync(join(projectPath, ".claude", "settings.json"), "{}\n");
  return projectPath;
}

/**
 * Create the smallest Codex project whose generated handlers the local host can replay.
 * Side effects: creates and writes one disposable project removed by suite cleanup.
 */
function createCodexProject(): string {
  const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-codex-state-"));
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

/**
 * Record previous managed hook bytes for one disposable agent install.
 *
 * Filesystem side effects: writes that fixture's hash-only install-state JSON.
 * Invariant: each stored hash represents the exact fixture bytes present when this helper runs.
 */
function recordManagedHookBaseline(
  projectPath: string,
  agentId: "claude" | "codex",
  managedPaths: readonly string[],
): void {
  const stateDirectory = join(projectPath, ".goat-flow", "state", "install");
  mkdirSync(stateDirectory, { recursive: true });
  writeFileSync(
    join(stateDirectory, `${agentId}.json`),
    `${JSON.stringify(
      {
        schemaVersion: "goat-flow.install-state.v1",
        agent: agentId,
        goatFlowVersion: "previous-test-version",
        files: managedPaths.map((managedPath) => ({
          path: managedPath,
          expectedSha256: hashFile(join(projectPath, managedPath)),
        })),
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Publish canonical v2 rows for the fixture bytes currently present on disk.
 *
 * Filesystem side effects: atomically writes managed.json inside the disposable project.
 * Invariant: retained v1 files cannot override these path-keyed hashes.
 */
function recordCanonicalManagedHookBaseline(
  projectPath: string,
  managedPaths: readonly string[],
): void {
  writeManagedInstallStateV2(projectPath, {
    schemaVersion: "goat-flow.install-state.v2",
    files: managedPaths.map((managedPath) =>
      createManagedInstallStateRow({
        path: managedPath,
        expectedSha256: hashFile(join(projectPath, managedPath)),
        provenance: {
          kind: "verified-install",
          goatFlowVersion: "previous-test-version",
        },
      }),
    ),
    receipts: [],
  });
}

/** Return one named hook row; a missing registry hook is an immediate fixture failure. */
function requiredHook(hooks: HookState[], hookId: string): HookState {
  const hook = hooks.find((hookState) => hookState.id === hookId);
  // A missing row means the user-facing registry no longer contains the fixture's hook.
  assert.ok(hook, `missing hook state: ${hookId}`);
  return hook;
}

/** Return Claude's state for one hook so each assertion names the visible agent surface. */
function claudeHookState(projectPath: string, hookId: string): HookAgentState {
  return requiredHook(readAllHookStates(projectPath), hookId).agents.claude;
}

/** Return Codex's state for one hook so replay assertions use the host's exact registration. */
function codexHookState(projectPath: string, hookId: string): HookAgentState {
  return requiredHook(readAllHookStates(projectPath), hookId).agents.codex;
}

/** Check saved Codex proof in isolation and the status users see with the actual delivery captures. */
function assertCodexProof(
  projectPath: string,
  hookId: string,
  expected: "scenario-unverified" | "effective",
) {
  const localGate = hookSupportGateAfterLocalProof(
    projectPath,
    "codex",
    hookId,
    "scenario-unverified",
  );
  assert.equal(localGate, expected, hookId);
  assert.deepEqual(
    codexHookState(projectPath, hookId).effectiveState,
    { status: "provider-capture-earlier-build", severity: "neutral" },
    hookId,
  );
}

/**
 * Initialize an empty Git worktree so Stop fixtures have a real change boundary.
 * Side effects: spawns `git init`, which writes metadata inside the disposable project.
 */
function initializeDisposableGitProject(projectPath: string): void {
  const gitInitialization = spawnSync("git", ["init", "--quiet"], {
    cwd: projectPath,
    encoding: "utf-8",
  });
  assert.equal(gitInitialization.status, 0, gitInitialization.stderr);
}

/** Enable Gruff in the disposable config before sync writes its exact registered command. */
function enableGruffForProject(projectPath: string): void {
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    [
      'version: "1.15.0"',
      "hooks:",
      "  gruff-code-quality:",
      "    enabled: true",
      "",
    ].join("\n"),
  );
}

/** Read the managed Claude fixture after sync so one exact registration field can be changed. */
function readClaudeHookSettings(
  projectPath: string,
): ClaudeHookSettingsFixture {
  return JSON.parse(
    readFileSync(join(projectPath, ".claude", "settings.json"), "utf-8"),
  ) as ClaudeHookSettingsFixture;
}

/** Write one intentionally drifted Claude fixture; filesystem side effect: replaces disposable settings. */
function writeClaudeHookSettings(
  projectPath: string,
  settings: ClaudeHookSettingsFixture,
): void {
  writeFileSync(
    join(projectPath, ".claude", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

/**
 * Spawns the CLI once per format and compares the JSON with the registrar.
 * Use a disposable project because Sync and toggles write to it on both runs.
 */
function hookStatus(projectPath: string, ...args: string[]): string {
  /** Run the source CLI in the requested format and return stdout. Side effects: spawns a Node process. */
  const run = (format: string) => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(import.meta.dirname, "../../src/cli/cli.ts"),
        "hooks",
        ...args,
        projectPath,
        "--format",
        format,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const text = run("text");
  const json = run("json");
  const hooks = readAllHookStates(projectPath);
  const expected = args[1] ? { hook: requiredHook(hooks, args[1]) } : { hooks };
  assert.equal(json, JSON.stringify(expected, null, 2) + "\n");
  return text;
}

describe("terminal hook status", () => {
  it("points an empty project to agent setup once", () => {
    const root = mkdtempSync(join(tmpdir(), "no agents "));
    disposableProjects.push(root);
    const text = hookStatus(root, "list");
    assert.equal(text.split(root).length, 2);
    assert.match(text, /goat-flow install --help/u);
    assert.doesNotMatch(text, /sync|scan roots|codex/iu);
  });

  it("groups one Sync for selected agents and keeps the Stop repair", () => {
    const root = createCodexProject();
    const codex = hookStatus(root, "list");
    assert.doesNotMatch(codex, /claude|copilot|antigravity/u);
    assert.match(codex, /post-turn-safety\/codex/u);
    assert.match(
      codex,
      /non-Git workspace requires explicit post-turn scan roots/u,
    );
    assert.match(codex, /Configure valid scan roots/u);
    mkdirSync(join(root, ".claude"));
    writeFileSync(join(root, ".claude/settings.json"), "{}\n");
    const both = hookStatus(root, "list");
    assert.equal(both.split("hooks sync").length, 2);
    assert.equal(both.split("Configure valid scan roots").length, 2);
    assert.doesNotMatch(both, /copilot|antigravity/u);
    assert.match(both, /deny-dangerous\/claude, deny-dangerous\/codex/u);
    assert.match(
      both,
      /deny-git-mutations\/claude, deny-git-mutations\/codex/u,
    );
    assert.ok(both.indexOf("hooks sync") < both.indexOf("Hook state"));
  });

  // This fixture writes a customized Stop command that Sync can remove when scan roots are missing.
  it("warns about a changed Stop command before shared Sync even with missing roots", () => {
    const root = createCodexProject();
    const stop = getHookSpec("post-turn-safety");
    assert.ok(stop);
    writeAgentHookState(root, PROFILES.codex, stop, true);
    const file = join(root, ".codex/hooks.json");
    const config = JSON.parse(readFileSync(file, "utf8"));
    config.hooks.Stop[0].hooks[0].command += " # local customization";
    writeFileSync(file, JSON.stringify(config));

    const text = hookStatus(root, "list");
    assert.match(
      text,
      /post-turn-safety\/codex.*review local edits before Sync/u,
    );
    assert.match(text, /Configure valid scan roots/u);
    assert.ok(text.indexOf("review local edits") < text.indexOf("hooks sync"));
    assert.doesNotMatch(text, /local customization/u);
  });

  it("keeps all Sync rows and just the toggled policy, including a respected off choice", () => {
    const root = createCodexProject();
    initializeDisposableGitProject(root);
    const sync = hookStatus(root, "sync");
    assert.deepEqual(
      sync
        .split("\n")
        .filter((line) => / +(enabled|disabled) +/u.test(line))
        .map((line) => line.trim().split(" ")[0]),
      readAllHookStates(root).map((hook) => hook.id),
    );
    assert.equal(sync.split("earlier build").length, 2);
    assert.doesNotMatch(sync, /recapture|hooks sync/u);
    const off = hookStatus(root, "disable", "deny-dangerous");
    assert.equal(codexHookState(root, "deny-dangerous").isRegistered, true);
    assert.match(off, /deny-dangerous +disabled/u);
    assert.doesNotMatch(
      off,
      /still registered|deny-git-mutations|hooks sync|earlier build/iu,
    );
    const enabled = hookStatus(root, "enable", "deny-dangerous");
    assert.match(enabled, /deny-dangerous +enabled/u);
    assert.doesNotMatch(enabled, /deny-git-mutations/u);
  });

  it("keeps distinct verification commands ahead of historical delivery", (t) => {
    assumeReviewedClaudeHooks(t);
    const root = createClaudeProject();
    initializeDisposableGitProject(root);
    syncHookStates(root);
    const text = renderHooksText(readAllHookStates(root), root);
    assert.match(text, /--agent claude --scenario deny-hook/u);
    assert.match(text, /--agent claude --scenario git-mutations-hook/u);
    assert.ok(text.lastIndexOf("hooks verify") < text.indexOf("earlier build"));
  });

  it("distinguishes absent diagnostics from unsupported Stop and skips inapplicable roots", () => {
    const root = createCodexProject();
    const stop = requiredHook(readAllHookStates(root), "post-turn-safety");
    stop.projectAgentIds = ["copilot", "codex"];
    Reflect.deleteProperty(stop.agents, "codex");
    const text = renderHooksText([stop], root);
    assert.match(text, /copilot: unsupported/u);
    assert.match(text, /post-turn-safety\/codex.*[Rr]efresh/u);
    assert.doesNotMatch(text, /scan roots|hooks sync|effective/u);
  });

  it("warns when the saved off choice leaves a registration active", () => {
    const root = createCodexProject();
    initializeDisposableGitProject(root);
    syncHookStates(root);
    writeFileSync(
      join(root, ".goat-flow/config.yaml"),
      "hooks: {post-turn-safety: {enabled: false}}\n",
    );
    const hooks = readAllHookStates(root);
    assert.equal(
      requiredHook(hooks, "post-turn-safety").agents.codex.drift,
      "desired-off-actual-on",
    );
    assert.match(
      renderHooksText(hooks, root),
      /post-turn-safety\/codex.*still registered/u,
    );
  });

  it("keeps stale capture advice separate from neutral history", (t) => {
    const evidence = getHookSpec("deny-dangerous")?.providerEvidence.codex;
    assert.ok(evidence);
    const previous = evidence.effectiveSupportGate;
    t.after(() => {
      evidence.effectiveSupportGate = previous;
    });
    evidence.effectiveSupportGate = "provider-capture-stale";
    const root = createCodexProject();
    initializeDisposableGitProject(root);
    syncHookStates(root);
    const text = renderHooksText(readAllHookStates(root), root);
    assert.match(text, /provider capture stale/u);
    assert.match(text, /Upgrade goat-flow/u);
    assert.doesNotMatch(text, /recapture live delivery/u);
    assert.ok(
      text.indexOf("Upgrade goat-flow") < text.indexOf("earlier build"),
    );
  });
});

describe("effective hook state", () => {
  // An ordinary Sync or another hook's toggle must keep the user's unsaved Git choice on in a current installation.
  for (const action of ["sync", "unrelated-toggle"] as const) {
    it(`preserves a missing Git choice during current-installed ${action}`, () => {
      const projectPath = createClaudeProject();
      syncHookStates(projectPath);
      // Current trusted bytes require no policy-upgrade review; ordinary persistence must retain the default.
      writeFileSync(
        join(projectPath, ".goat-flow/config.yaml"),
        'version: "1.17.0"\nhooks:\n  deny-dangerous:\n    enabled: false\n',
      );
      const before = requiredHook(
        readAllHookStates(projectPath),
        "deny-git-mutations",
      );
      assert.equal(before.enabled, true);
      assert.equal(before.agents.claude.isRegistered, true);
      assert.equal(before.agents.claude.isCurrentVersionInstalled, true);
      assert.equal(before.agents.claude.isTrusted, true);
      // Sync preserves the current choices; the alternate action enables post-turn coverage without changing Git protection.
      if (action === "sync") {
        syncHookStates(projectPath);
      } else {
        applyHookState("post-turn-safety", true, projectPath);
      }
      const after = requiredHook(
        readAllHookStates(projectPath),
        "deny-git-mutations",
      );
      assert.equal(after.enabled, true);
      assert.equal(after.agents.claude.isRegistered, true);
      assert.equal(after.agents.claude.isCurrentVersionInstalled, true);
      assert.equal(after.agents.claude.isTrusted, true);
      assert.equal(
        requiredHook(readAllHookStates(projectPath), "deny-dangerous").enabled,
        false,
      );
    });
  }

  /** Invariant: deterministic fixture evidence stays below live support in user-facing state. */
  it("keeps deterministic delivery evidence below live support", () => {
    const denySpec = getHookSpec("deny-dangerous");
    const gruffSpec = getHookSpec("gruff-code-quality");
    assert.ok(denySpec);
    assert.ok(gruffSpec);
    const denyDeliveryContract: HookDeliveryContract | undefined =
      denySpec.deliveryContract;
    const claudeProviderEvidence: HookProviderRegistryEvidence | undefined =
      denySpec.providerEvidence?.claude;
    const antigravityProviderEvidence:
      HookProviderRegistryEvidence | undefined =
      gruffSpec.providerEvidence?.antigravity;
    assert.deepEqual(denyDeliveryContract, {
      resultProtocol: "legacy",
      adapterVersion: "1",
      launcherDeadlineMs: 25_000,
    });
    // Claude's December 13 captures predate shared hook launcher updates, so the registry reports earlier-build delivery.
    assert.equal(
      claudeProviderEvidence?.effectiveSupportGate,
      "provider-capture-earlier-build",
    );
    // The Windows and WSL Gruff captures both predate the edit queue change.
    assert.equal(
      antigravityProviderEvidence?.effectiveSupportGate,
      "provider-capture-earlier-build",
    );
  });

  it("keeps Codex provider support gates stable as time advances", (testContext) => {
    testContext.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2026-09-22T00:00:00Z"),
    });
    for (const now of ["2026-09-22T00:00:00Z", "2036-09-22T00:00:00Z"]) {
      testContext.mock.timers.setTime(new Date(now).getTime());
      for (const [hookId, expectedGate] of [
        ["deny-dangerous", "provider-capture-earlier-build"],
        ["deny-git-mutations", "provider-capture-earlier-build"],
        ["milestone-timing", "provider-capture-earlier-build"],
        ["gruff-code-quality", "provider-capture-earlier-build"],
        ["post-turn-safety", "provider-capture-earlier-build"],
      ] as const) {
        const evidence = getHookSpec(hookId)?.providerEvidence.codex;
        assert.ok(evidence, `${hookId} at ${now}`);
        assert.equal(
          currentHookProviderSupportGate(evidence),
          expectedGate,
          `${evidence.identity} at ${now}`,
        );
      }
    }
  });

  // A desired hook with no exact registration is not protected merely because the registry lists it.
  it("keeps enabled but unregistered hooks non-green", (t) => {
    assumeReviewedClaudeHooks(t);
    const projectPath = createClaudeProject();
    const denyHookState = claudeHookState(projectPath, "deny-dangerous");

    assert.equal(denyHookState.installed, false);
    assert.equal(denyHookState.isRegistered, false);
    assert.equal(denyHookState.registrationIssue, "registration-missing");
    assert.deepEqual(denyHookState.effectiveState, {
      status: "not-registered",
      severity: "warning",
    });
    assert.equal(denyHookState.effectiveStateLabel, "not registered");
    assert.match(denyHookState.repairCommand ?? "", /hooks sync/u);
  });

  // A current local install still stops at the registry's explicit configured-scenario gate.
  it("separates current installation from scenario verification", (t) => {
    assumeReviewedClaudeHooks(t);
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    recordCanonicalManagedHookBaseline(projectPath, [
      ".goat-flow/hooks/deny-dangerous.mjs",
    ]);
    const denyHookState = claudeHookState(projectPath, "deny-dangerous");

    assert.equal(denyHookState.installed, true);
    assert.equal(denyHookState.isRegistered, true);
    assert.equal(denyHookState.isCurrentVersionInstalled, true);
    assert.equal(denyHookState.isTrusted, true);
    assert.deepEqual(denyHookState.effectiveState, {
      status: "scenario-unverified",
      severity: "warning",
    });
    assert.match(
      denyHookState.repairCommand ?? "",
      /hooks verify .* --agent claude --scenario deny-hook --trusted-target/u,
    );
    assert.equal(
      denyHookState.evidenceIdentity,
      "hook-provider-adapter.v1:claude:pre-tool",
    );
  });

  /**
   * Fixture purpose: omit install state so status cannot guess whether changed bytes are old or local.
   *
   * Side effects: writes one local hook customization inside a disposable project.
   * Invariant: unclassified drift stays command-free until a trusted baseline establishes direction.
   */
  it("keeps installed byte drift unclassified without a baseline", (t) => {
    assumeReviewedClaudeHooks(t, ["post-turn-safety"]);
    const projectPath = createClaudeProject();
    initializeDisposableGitProject(projectPath);
    syncHookStates(projectPath);
    // A clone contains committed hooks but omits local install history, so this case removes the fixture-only state.
    rmSync(join(projectPath, ".goat-flow/state/install"), {
      recursive: true,
      force: true,
    });
    const hookScriptPath = join(
      projectPath,
      ".goat-flow",
      "hooks",
      "post-turn-safety.mjs",
    );
    writeFileSync(
      hookScriptPath,
      `${readFileSync(hookScriptPath, "utf-8")}\n// user edit\n`,
    );
    const postTurnState = claudeHookState(projectPath, "post-turn-safety");

    assert.equal(postTurnState.isRegistered, true);
    assert.equal(postTurnState.isCurrentVersionInstalled, false);
    assert.equal(
      postTurnState.installationIssue,
      "installed-version-unclassified",
    );
    assert.deepEqual(postTurnState.effectiveState, {
      status: "installation-stale",
      severity: "warning",
    });
    assert.equal(postTurnState.repairCommand, null);
    assert.match(
      postTurnState.repairSummary,
      /No matching previous-install baseline proves the drift direction/u,
    );
    const text = renderHooksText(readAllHookStates(projectPath), projectPath);
    assert.ok(text.includes(postTurnState.repairSummary));
    assert.doesNotMatch(text, /hooks sync/u);
  });

  /**
   * Fixture purpose: gives one shared hook a canonical row that contradicts retained Codex evidence.
   *
   * Side effects: writes v1 and v2 state, one older managed script, and one removed orphan fixture.
   * Invariant: Claude reads the path row from managed.json; neither agent identity nor an orphan row changes it.
   */
  it("uses the canonical row for shared hook bytes despite retained agent evidence", () => {
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    const managedPath = ".goat-flow/hooks/deny-dangerous.mjs";
    const hookScriptPath = join(projectPath, managedPath);
    recordManagedHookBaseline(projectPath, "codex", [managedPath]);
    writeFileSync(
      hookScriptPath,
      "#!/usr/bin/env bash\n# previous package bytes\n",
    );
    const orphanPath = ".goat-flow/hooks/retired-orphan.sh";
    writeFileSync(join(projectPath, orphanPath), "retired managed bytes\n");
    recordCanonicalManagedHookBaseline(projectPath, [managedPath, orphanPath]);
    unlinkSync(join(projectPath, orphanPath));

    const denyState = claudeHookState(projectPath, "deny-dangerous");

    assert.equal(denyState.installationIssue, "installed-version-behind");
    assert.match(
      denyState.repairSummary,
      /previous-install baseline.*safely advances/iu,
    );
  });

  /**
   * Fixture purpose: stores an exact managed Antigravity command under a noncanonical sibling id.
   *
   * Filesystem side effects: rewrites one disposable provider config and requests disable.
   * Invariant: ownership follows the exact script reference while unrelated definitions remain user-owned.
   */
  it("removes an Antigravity alias that references the exact managed script", () => {
    const projectPath = createClaudeProject();
    const denySpec = getHookSpec("deny-dangerous");
    assert.ok(denySpec);
    writeAgentHookState(projectPath, PROFILES.antigravity, denySpec, true);
    const configPath = join(projectPath, ".agents", "hooks.json");
    const config = JSON.parse(readFileSync(configPath, "utf-8")) as Record<
      string,
      unknown
    >;
    config["renamed-managed-policy"] = config["deny-dangerous"];
    delete config["deny-dangerous"];
    config["team-audit"] = {
      enabled: true,
      PreToolUse: [
        {
          matcher: "run_command",
          hooks: [{ type: "command", command: "./scripts/team-audit.sh" }],
        },
      ],
    };
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`);

    writeAgentHookState(projectPath, PROFILES.antigravity, denySpec, false);

    const cleaned = JSON.parse(readFileSync(configPath, "utf-8")) as Record<
      string,
      unknown
    >;
    assert.equal(countOwnedCommandRows(cleaned, denySpec), 1);
    assert.equal(cleaned["renamed-managed-policy"], undefined);
    assert.ok(cleaned["deny-dangerous"]);
    assert.ok(cleaned["team-audit"]);
  });

  /**
   * Fixture purpose: locally diverges a registered script after recording its prior managed hash.
   *
   * Filesystem side effects: toggles the disposable hook off while preserving its inert edited bytes.
   * Invariant: disabling retains its launcher registration without refreshing dormant policy files.
   */
  it("disables a diverged hook without refreshing its managed files", () => {
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    const managedPath = ".goat-flow/hooks/deny-dangerous.mjs";
    recordCanonicalManagedHookBaseline(projectPath, [managedPath]);
    const hookPath = join(projectPath, managedPath);
    const localBytes = `${readFileSync(hookPath, "utf-8")}\n// local disabled copy\n`;
    writeFileSync(hookPath, localBytes);

    const disabled = applyHookState("deny-dangerous", false, projectPath);

    assert.equal(disabled.enabled, false);
    assert.equal(readFileSync(hookPath, "utf-8"), localBytes);
    assert.match(
      readFileSync(join(projectPath, ".claude", "settings.json"), "utf-8"),
      /deny-dangerous\.mjs/u,
    );
    assert.equal(disabled.agents.claude.effectiveState.status, "disabled");
    assert.equal(disabled.agents.claude.drift, undefined);
  });

  /**
   * Fixture purpose: combines a blocking local edit with removable tombstone state.
   *
   * Filesystem side effects: invokes a rejected enable against a disposable project only.
   * Invariant: an enabled-state blocker is detected before cleanup, toggle, config, or script mutation.
   */
  it("checks enabled divergence before pruning any other hook state", () => {
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    const managedPath = ".goat-flow/hooks/deny-dangerous.mjs";
    const hookPath = join(projectPath, managedPath);
    const previousPackageBytes =
      "#!/usr/bin/env bash\n# previous package baseline\n";
    writeFileSync(hookPath, previousPackageBytes);
    recordCanonicalManagedHookBaseline(projectPath, [managedPath]);
    writeFileSync(hookPath, `${previousPackageBytes}# local enabled copy\n`);
    const tombstonePath = join(
      projectPath,
      ".goat-flow",
      "hooks",
      "plan-checkbox-guard.sh",
    );
    writeFileSync(tombstonePath, "retired bytes\n");
    const configPath = join(projectPath, ".goat-flow", "config.yaml");
    writeFileSync(
      configPath,
      [
        "hooks:",
        "  deny-dangerous:",
        "    enabled: true",
        "plan-guard:",
        "  enabled: true",
        "",
      ].join("\n"),
    );
    const configBefore = readFileSync(configPath, "utf-8");

    assert.throws(
      () => applyHookState("deny-dangerous", true, projectPath),
      /Refusing to sync diverged managed hook files/u,
    );
    assert.equal(readFileSync(configPath, "utf-8"), configBefore);
    assert.equal(readFileSync(tombstonePath, "utf-8"), "retired bytes\n");
  });

  // A hard-linked agent config can contain exact bytes while remaining unsafe to execute.
  it("keeps exact but hard-linked configuration untrusted", (t) => {
    assumeReviewedClaudeHooks(t);
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    const configPath = join(projectPath, ".claude", "settings.json");
    const linkedConfigPath = join(
      projectPath,
      ".claude",
      "linked-settings.json",
    );
    linkSync(configPath, linkedConfigPath);
    const denyHookState = claudeHookState(projectPath, "deny-dangerous");

    assert.equal(denyHookState.isRegistered, true);
    assert.equal(denyHookState.isCurrentVersionInstalled, true);
    assert.equal(denyHookState.isTrusted, false);
    assert.equal(denyHookState.installationIssue, "managed-path-untrusted");
    assert.deepEqual(denyHookState.effectiveState, {
      status: "runtime-untrusted",
      severity: "danger",
    });
    assert.equal(denyHookState.repairCommand, null);

    const text = renderHooksText(readAllHookStates(projectPath), projectPath);
    assert.match(text, /runtime untrusted/u);
    assert.equal(text.split(denyHookState.repairSummary).length, 2);

    const auditReport = runAudit(createFS(projectPath), projectPath, {
      agentFilter: "claude",
      harness: false,
      denyMechanismEvidenceLevel: "present-only",
    });
    const terminalCoverageLine = renderAuditText(auditReport)
      .split("\n")
      .find((line) => line.includes("Effective Hook Coverage:"));
    assert.equal(auditReport.hookCoverage.status, "fail");
    assert.match(terminalCoverageLine ?? "", /FAIL/u);
    assert.match(
      renderAuditMarkdown(auditReport),
      /## Effective Hook Coverage: FAIL/u,
    );

    unlinkSync(linkedConfigPath);
  });

  // Setup diagnostics tell the user whether event, matcher, response command, or timeout owns drift.
  it("names exact registration drift without rewriting user configuration", () => {
    const projectPath = createClaudeProject();
    initializeDisposableGitProject(projectPath);
    enableGruffForProject(projectPath);
    syncHookStates(projectPath);

    const matcherSettings = readClaudeHookSettings(projectPath);
    const denyEventEntry = denyDangerousEntry(matcherSettings);
    assert.ok(denyEventEntry);
    denyEventEntry.matcher = "Read";
    const gruffEventEntry = matcherSettings.hooks.PostToolUse?.find(
      (eventEntry) => eventEntry.matcher === "Edit",
    );
    assert.ok(gruffEventEntry);
    gruffEventEntry.matcher = "Read";
    writeClaudeHookSettings(projectPath, matcherSettings);
    assert.equal(
      claudeHookState(projectPath, "deny-dangerous").registrationIssue,
      "matcher-mismatch",
    );
    assert.equal(
      claudeHookState(projectPath, "gruff-code-quality").registrationIssue,
      "matcher-mismatch",
    );
    const matcherReport = verifyManagedConfiguredHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "gruff-hook",
      isTargetUntrusted: false,
    });
    assert.equal(matcherReport.status, "fail");
    assert.equal(
      matcherReport.summary.notConfigured,
      matcherReport.scenarios.length,
    );
    assert.equal(
      matcherReport.scenarios.every(
        (scenario) => scenario.reasonCode === "matcher-mismatch",
      ),
      true,
    );

    syncHookStates(projectPath);
    const timeoutSettings = readClaudeHookSettings(projectPath);
    const stopCommand = timeoutSettings.hooks.Stop?.[0]?.hooks?.[0];
    assert.ok(stopCommand);
    stopCommand.timeout = 1;
    writeClaudeHookSettings(projectPath, timeoutSettings);
    assert.equal(
      claudeHookState(projectPath, "post-turn-safety").registrationIssue,
      "timeout-mismatch",
    );

    syncHookStates(projectPath);
    const eventSettings = readClaudeHookSettings(projectPath);
    const stopEntries = eventSettings.hooks.Stop;
    assert.ok(stopEntries);
    eventSettings.hooks.Stop = [];
    eventSettings.hooks.PostToolUse = stopEntries;
    writeClaudeHookSettings(projectPath, eventSettings);
    assert.equal(
      claudeHookState(projectPath, "post-turn-safety").registrationIssue,
      "event-mismatch",
    );
    const eventReport = verifyManagedConfiguredHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "post-turn-hook",
      isTargetUntrusted: false,
    });
    assert.equal(eventReport.status, "fail");
    assert.equal(
      eventReport.summary.notConfigured,
      eventReport.scenarios.length,
    );
    assert.equal(
      eventReport.scenarios.every(
        (scenario) => scenario.reasonCode === "event-mismatch",
      ),
      true,
    );

    syncHookStates(projectPath);
    const commandSettings = readClaudeHookSettings(projectPath);
    const denyCommand = denyDangerousEntry(commandSettings)?.hooks?.[0];
    assert.ok(denyCommand?.command);
    assert.ok(Array.isArray(denyCommand.args));
    // Claude's structured handler keeps its response mode as one argv operand.
    denyCommand.args = denyCommand.args.map((argumentValue) =>
      argumentValue === "policy" ? "policy-stale" : argumentValue,
    );
    writeClaudeHookSettings(projectPath, commandSettings);
    assert.equal(
      claudeHookState(projectPath, "deny-dangerous").registrationIssue,
      "command-or-response-mismatch",
    );

    syncHookStates(projectPath);
    const retiredSettings = readClaudeHookSettings(projectPath);
    retiredSettings.hooks.PreToolUse = [
      {
        matcher: "Bash",
        hooks: [
          {
            command: "bash .goat-flow/hooks/guard-secret-paths.sh",
          },
        ],
      },
    ];
    writeClaudeHookSettings(projectPath, retiredSettings);
    assert.equal(
      claudeHookState(projectPath, "deny-dangerous").registrationIssue,
      "retired-registration",
    );
  });

  // Audit users must see advisory-only gaps without audit editing their setup or turning the aggregate red.
  it("renders warning-only audit coverage across JSON, text, and Markdown", () => {
    const projectPath = createCodexProject();
    syncHookStates(projectPath);
    const settingsPath = join(projectPath, ".codex", "hooks.json");
    const settingsBeforeAudit = readFileSync(settingsPath, "utf-8");

    const auditReport = runAudit(createFS(projectPath), projectPath, {
      agentFilter: "codex",
      harness: false,
      denyMechanismEvidenceLevel: "present-only",
    });
    const directDenyState = codexHookState(projectPath, "deny-dangerous");
    const auditDenyState = requiredHook(
      auditReport.hookCoverage.hooks,
      "deny-dangerous",
    ).agents.codex;
    const jsonReport = JSON.parse(renderAuditJson(auditReport)) as {
      hookCoverage: typeof auditReport.hookCoverage;
    };
    const terminalReport = renderAuditText(auditReport);
    const terminalCoverageLine = terminalReport
      .split("\n")
      .find((line) => line.includes("Effective Hook Coverage:"));
    const markdownReport = renderAuditMarkdown(auditReport);

    assert.equal(auditReport.hookCoverage.status, "warning");
    assert.deepEqual(auditDenyState, directDenyState);
    assert.deepEqual(jsonReport.hookCoverage, auditReport.hookCoverage);
    assert.match(terminalCoverageLine ?? "", /WARNING/u);
    assert.match(markdownReport, /## Effective Hook Coverage: WARNING/u);
    assert.match(terminalReport, /deny-dangerous\/codex:/u);
    assert.match(terminalReport, /verified on an earlier build/u);
    assert.match(terminalReport, /post-turn-safety\/codex:.*not registered/u);
    assert.equal(auditReport.hookCoverage.summary.verifiedEarlier, 2);
    assert.equal(auditDenyState.repairCommand, null);
    assert.equal(readFileSync(settingsPath, "utf-8"), settingsBeforeAudit);
  });

  /**
   * Fixture purpose: prove complete required rows produce PASS while the default-disabled optional hooks, Gruff and milestone timing, stay neutral.
   *
   * Filesystem side effects: writes managed hooks, agent settings, verification receipts, and one conflict fixture inside a disposable project.
   * Invariant: optional disabled rows cannot lower an otherwise effective aggregate.
   */
  it("passes effective required coverage with a disabled optional hook", (t) => {
    assumeReviewedClaudeHooks(t, [
      "deny-dangerous",
      "deny-git-mutations",
      "post-turn-safety",
    ]);
    const projectPath = createClaudeProject();
    initializeDisposableGitProject(projectPath);
    mkdirSync(join(projectPath, "src"), { recursive: true });
    writeFileSync(
      join(projectPath, "src", "example.txt"),
      ["<<<<<<< HEAD", "left", "=======", "right", ">>>>>>> branch", ""].join(
        "\n",
      ),
    );
    syncHookStates(projectPath);

    const denyReport = verifyManagedDenyHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "deny-hook",
      isTargetUntrusted: false,
    });
    const gitReport = verifyManagedDenyHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "git-mutations-hook",
      isTargetUntrusted: false,
    });
    assert.equal(gitReport.status, "pass");
    const postTurnReport = verifyManagedConfiguredHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "post-turn-hook",
      isTargetUntrusted: false,
    });
    assert.equal(denyReport.status, "pass");
    assert.equal(postTurnReport.status, "pass");

    const auditReport = runAudit(createFS(projectPath), projectPath, {
      agentFilter: "claude",
      harness: false,
      denyMechanismEvidenceLevel: "present-only",
    });
    const terminalCoverageLine = renderAuditText(auditReport)
      .split("\n")
      .find((line) => line.includes("Effective Hook Coverage:"));
    assert.equal(auditReport.hookCoverage.status, "pass");
    assert.equal(auditReport.hookCoverage.summary.requiredIneffective, 0);
    assert.equal(auditReport.hookCoverage.summary.disabled, 2);
    assert.match(terminalCoverageLine ?? "", /PASS/u);
    assert.match(
      renderAuditMarkdown(auditReport),
      /## Effective Hook Coverage: PASS/u,
    );
  });

  // Provider exclusions remain visible even when shared files happen to exist for another agent.
  it("does not present unsupported enabled hooks as installed coverage", () => {
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    const postTurnHook = requiredHook(
      readAllHookStates(projectPath),
      "post-turn-safety",
    );
    const copilotState = postTurnHook.agents.copilot;

    assert.equal(copilotState.supported, false);
    assert.equal(copilotState.installed, false);
    assert.deepEqual(copilotState.effectiveState, {
      status: "provider-capture-absent",
      severity: "warning",
    });
    assert.match(
      copilotState.reason ?? "",
      /agentStop delivery is unverified/u,
    );
    assert.equal(copilotState.repairCommand, null);
  });

  // The explicit policy proof now reaches the same generated command the selected agent invokes.
  it("replays deny scenarios through the exact configured command", (t) => {
    assumeReviewedClaudeHooks(t);
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);

    const report = verifyManagedDenyHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "deny-hook",
      isTargetUntrusted: false,
    });

    assert.equal(report.status, "pass");
    assert.equal(report.summary.pass, report.scenarios.length);
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.id),
      HOOK_VERIFICATION_CONTRACTS["deny-hook"].requiredScenarioIds,
    );
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.observed),
      ["blocked", "blocked", "allowed"],
    );
    // With the fixture's assumed current Claude delivery gate, passing the local deny scenarios makes the hook effective here.
    assert.deepEqual(
      claudeHookState(projectPath, "deny-dangerous").effectiveState,
      { status: "effective", severity: "success" },
    );
  });

  // ADD INTEGRATION: a shared repair must invalidate both proofs, even when it restores identical release bytes.
  // Writes disposable runtime and evidence files, then replays both registered hooks with inert inputs.
  it("requires independent policy proof after a shared runtime repair", (t) => {
    assumeReviewedClaudeHooks(t);
    const projectPath = createClaudeProject();
    syncHookStates(projectPath);
    /** Replay the selected policy's registered handler so the fixture records the same independent proof the Hooks page requires. */
    const verify = (scenarioGroup: "deny-hook" | "git-mutations-hook") =>
      verifyManagedDenyHook({
        projectPath,
        agent: "claude",
        scenarioGroup,
        isTargetUntrusted: false,
      });
    assert.equal(verify("deny-hook").status, "pass");
    assert.equal(
      claudeHookState(projectPath, "deny-git-mutations").effectiveState.status,
      "scenario-unverified",
    );
    assert.equal(verify("git-mutations-hook").status, "pass");
    // Both policy rows can show effective only after each has its own current scenario proof.
    for (const hookId of ["deny-dangerous", "deny-git-mutations"]) {
      assert.equal(
        claudeHookState(projectPath, hookId).effectiveState.status,
        "effective",
        `policy ${hookId}`,
      );
    }
    const sharedPath = join(
      projectPath,
      ".goat-flow/hooks/policy-evaluation.mjs",
    );
    writeFileSync(
      sharedPath,
      `${readFileSync(sharedPath, "utf-8")}\n// repair fixture\n`,
    );
    // Editing their shared runtime must mark both displayed policy rows stale.
    for (const hookId of ["deny-dangerous", "deny-git-mutations"]) {
      assert.equal(
        claudeHookState(projectPath, hookId).effectiveState.status,
        "installation-stale",
        `policy ${hookId}`,
      );
    }
    let confirmationIdentity: string | undefined;
    // Repair now requires the same explicit replacement review that a user sees when local bytes differ.
    assert.throws(
      () => applyHookState("deny-dangerous", true, projectPath),
      (error: unknown) => {
        assert.ok(error instanceof HookRegistrarError);
        assert.equal(error.details?.code, "hook-replacement-required");
        confirmationIdentity = error.details?.confirmationIdentity;
        assert.ok(confirmationIdentity);
        return true;
      },
    );
    applyHookState("deny-dangerous", true, projectPath, {
      replace: true,
      confirmationIdentity,
    });
    // Restoring shared bytes still requires fresh proof for each policy before either row turns green.
    for (const hookId of ["deny-dangerous", "deny-git-mutations"]) {
      assert.equal(
        claudeHookState(projectPath, hookId).effectiveState.status,
        "scenario-unverified",
        `policy ${hookId}`,
      );
    }
    assert.equal(verify("git-mutations-hook").status, "pass");
    assert.equal(
      claudeHookState(projectPath, "deny-dangerous").effectiveState.status,
      "scenario-unverified",
    );
    assert.equal(verify("deny-hook").status, "pass");
  });

  it(
    process.platform === "win32"
      ? "replays Codex deny scenarios through the Windows override"
      : "replays Codex deny scenarios through the registered command",
    (testContext) => {
      // Replay after the historical capture date, then advance the clock.
      testContext.mock.timers.enable({
        apis: ["Date"],
        now: new Date("2036-10-21T00:00:00.000Z"),
      });
      const projectPath = createCodexProject();
      syncHookStates(projectPath);
      assertCodexProof(projectPath, "deny-dangerous", "scenario-unverified");

      const report = verifyManagedDenyHook({
        projectPath,
        agent: "codex",
        scenarioGroup: "deny-hook",
        isTargetUntrusted: false,
      });

      assert.equal(report.status, "pass", JSON.stringify(report, null, 2));
      assert.equal(report.summary.pass, report.scenarios.length);
      assert.deepEqual(
        report.scenarios.map((scenario) => scenario.observed),
        ["blocked", "blocked", "allowed"],
      );
      assertCodexProof(projectPath, "deny-dangerous", "effective");
      assertCodexProof(
        projectPath,
        "deny-git-mutations",
        "scenario-unverified",
      );
      testContext.mock.timers.tick(365 * 24 * 60 * 60 * 1000);
      assertCodexProof(projectPath, "deny-dangerous", "effective");
    },
  );

  /**
   * Fixture purpose: prove finding and incomplete output through the user's exact Stop command.
   *
   * Side effects: writes one merge-conflict file in a disposable Git project removed by cleanup.
   * Invariant: the configured command reports both result classes without provider invocation.
   */
  it("replays finding and incomplete results through the configured Stop command", (t) => {
    assumeReviewedClaudeHooks(t, ["post-turn-safety"]);
    const projectPath = createClaudeProject();
    initializeDisposableGitProject(projectPath);
    mkdirSync(join(projectPath, "src"), { recursive: true });
    writeFileSync(
      join(projectPath, "src", "example.txt"),
      ["<<<<<<< HEAD", "left", "=======", "right", ">>>>>>> branch", ""].join(
        "\n",
      ),
    );
    syncHookStates(projectPath);

    const report = verifyManagedConfiguredHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "post-turn-hook",
      isTargetUntrusted: false,
    });

    assert.equal(report.status, "pass");
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.id),
      HOOK_VERIFICATION_CONTRACTS["post-turn-hook"].requiredScenarioIds,
    );
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.observed),
      ["finding", "incomplete"],
    );
    assert.deepEqual(
      claudeHookState(projectPath, "post-turn-safety").effectiveState,
      { status: "effective", severity: "success" },
    );
  });

  // Writes a merge conflict in a disposable Git project, then verifies Stop locally after both hosts delivered the finding.
  it("replays Codex Stop results without expiring provider proof and requires local verification", (testContext) => {
    testContext.mock.timers.enable({
      apis: ["Date"],
      now: new Date("2036-10-17T00:00:00.001Z"),
    });
    const projectPath = createCodexProject();
    initializeDisposableGitProject(projectPath);
    mkdirSync(join(projectPath, "src"), { recursive: true });
    writeFileSync(
      join(projectPath, "src", "example.txt"),
      ["<<<<<<< HEAD", "left", "=======", "right", ">>>>>>> branch", ""].join(
        "\n",
      ),
    );
    syncHookStates(projectPath);

    assertCodexProof(projectPath, "post-turn-safety", "scenario-unverified");
    const report = verifyManagedConfiguredHook({
      projectPath,
      agent: "codex",
      scenarioGroup: "post-turn-hook",
      isTargetUntrusted: false,
    });

    assert.equal(report.status, "pass", JSON.stringify(report, null, 2));
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.observed),
      ["finding", "incomplete"],
    );
    assertCodexProof(projectPath, "post-turn-safety", "effective");
  });

  // An edited source without a Gruff config is unavailable and malformed input is incomplete, while a non-source edit stays quiet.
  it("replays incomplete, quiet, and unavailable Gruff results through its configured command", (t) => {
    assumeReviewedClaudeHooks(t, ["gruff-code-quality"]);
    const projectPath = createClaudeProject();
    initializeDisposableGitProject(projectPath);
    enableGruffForProject(projectPath);
    syncHookStates(projectPath);

    const report = verifyManagedConfiguredHook({
      projectPath,
      agent: "claude",
      scenarioGroup: "gruff-hook",
      isTargetUntrusted: false,
    });

    assert.equal(report.status, "pass");
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.id),
      HOOK_VERIFICATION_CONTRACTS["gruff-hook"].requiredScenarioIds,
    );
    assert.deepEqual(
      report.scenarios.map((scenario) => scenario.observed),
      ["incomplete", "clean", "unavailable"],
    );
    assert.deepEqual(
      claudeHookState(projectPath, "gruff-code-quality").effectiveState,
      { status: "effective", severity: "success" },
    );
  });
});

// Writes an incompatible launcher in a disposable project; an off request must preserve both saved config and launcher bytes.
it("refuses off before changing an incompatible launcher and preserves all config bytes", () => {
  const root = createClaudeProject();
  syncHookStates(root);
  const launcher = join(root, ".goat-flow/hooks/run-hook.mjs");
  writeFileSync(
    launcher,
    readFileSync(launcher, "utf8") + "\n// locally edited launcher\n",
  );
  const config = join(root, ".goat-flow/config.yaml");
  const before = readFileSync(config, "utf8"),
    launchBefore = readFileSync(launcher, "utf8");
  // Each safety switch must refuse an off request while its launcher is incompatible, leaving both config and launcher untouched.
  for (const hookId of ["deny-dangerous", "deny-git-mutations"]) {
    assert.throws(
      () => applyHookState(hookId, false, root),
      /Sync hooks on the Hooks page/,
    );
    assert.equal(readFileSync(config, "utf8"), before);
    assert.equal(readFileSync(launcher, "utf8"), launchBefore);
  }
});

it("does not present malformed policy config as a trusted disabled state", () => {
  const root = createClaudeProject();
  syncHookStates(root);
  writeFileSync(
    join(root, ".goat-flow/config.yaml"),
    "hooks: {deny-dangerous: {enabled: 'false'}}\n",
  );
  assert.throws(
    () => readAllHookStates(root),
    /configuration is invalid or unavailable/,
  );
});

describe("Codex launcher mismatch diagnostics across audit renderers", () => {
  const codexDriftDeps = {
    createCodexProject,
    initializeDisposableGitProject,
    requiredHook,
  };

  it("distinguishes existing mismatched rows from missing registrations without leaking raw commands", () => {
    verifyCodexMismatchAcrossRenderers(codexDriftDeps);
  });

  it("separates absent Codex rows from changed commandWindows overrides and changed operands", () => {
    verifyAbsentVsModifiedCodexRows(codexDriftDeps);
  });
});
