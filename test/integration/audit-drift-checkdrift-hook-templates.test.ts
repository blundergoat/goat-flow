/**
 * Covers the hook drift report users receive after setup or an upgrade.
 *
 * Use when hook scripts, launchers, timeouts, or optional-hook settings change.
 * Fixtures prove current installs pass and stale managed values name a repair.
 *
 * The Copilot hook file is compared one goat-flow hook at a time: the user's own rows and the file's formatting are
 * not drift, and each goat-flow row that is missing, left over or different names its hook. A disabled policy's
 * retained row is not drift, while a disabled optional hook's leftover row is.
 */
import {
  assert,
  checkDrift,
  COPILOT_GRUFF_HOOK_ENTRY,
  createFS,
  describe,
  existsSync,
  HOOK_LAUNCHER_STUB,
  HOOK_STUB,
  it,
  join,
  mkdirSync,
  readFileSync,
  rmSync,
  setupFixture,
  writeFileSync,
  writeHookFixtures,
} from "./audit-drift.helpers.ts";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import {
  buildAgentHookDescriptor,
  commandEntryReferencesSpec,
} from "../../src/cli/server/agent-hook-command.js";
import { getPackageVersion } from "../../src/cli/paths.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import {
  getHookSpec,
  type HookSpec,
} from "../../src/cli/server/hooks-registry.js";
import { pinnedGoatFlowCommand } from "../../src/cli/advised-command.js";

const COPILOT_HOOK_CONFIG_PATH = ".github/hooks/hooks.json";
const COPILOT_HOOK_TEMPLATE_PATH =
  "workflow/hooks/agent-config/copilot-hooks.json";
const POLICY_HOOK_IDS = ["deny-dangerous", "deny-git-mutations"] as const;

/** The parsed Copilot hook file a fixture edits: event names map to their rows. */
interface CopilotHookConfig {
  version?: unknown;
  hooks: Record<string, Record<string, unknown>[]>;
}

/**
 * Apply one edit to the fixture's installed Copilot hook file.
 * Writes the edited file back to the fixture's `.github/hooks/hooks.json` with setup's two-space formatting.
 */
function editCopilotHookConfig(
  root: string,
  edit: (hookConfig: CopilotHookConfig) => void,
): void {
  const hookConfigPath = join(root, COPILOT_HOOK_CONFIG_PATH);
  const hookConfig = JSON.parse(
    readFileSync(hookConfigPath, "utf-8"),
  ) as CopilotHookConfig;
  edit(hookConfig);
  writeFileSync(hookConfigPath, `${JSON.stringify(hookConfig, null, 2)}\n`);
}

/** Rebuild parsed JSON with every object's keys in deterministic name order, as a key-sorting editor leaves it. */
function sortKeys(jsonNode: unknown): unknown {
  if (Array.isArray(jsonNode)) return jsonNode.map(sortKeys);
  if (jsonNode === null || typeof jsonNode !== "object") return jsonNode;
  return Object.fromEntries(
    Object.entries(jsonNode)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, nested]) => [key, sortKeys(nested)]),
  );
}

/** Take one policy's row out of the parsed hook file's `preToolUse` list, failing the test if it is not there. */
function takePolicyRow(
  hookConfig: CopilotHookConfig,
  policyId: string,
): Record<string, unknown> {
  const rows = hookConfig.hooks.preToolUse ?? [];
  const policyRow = rows.find((row) =>
    String(row.bash ?? "").includes(`${policyId}.mjs`),
  );
  assert.ok(policyRow, `the installed fixture must have a ${policyId} row`);
  hookConfig.hooks.preToolUse = rows.filter((row) => row !== policyRow);
  return policyRow;
}

/**
 * Check the finding for one goat-flow hook's Copilot row: a `content` finding must start with the hook id and how that
 * row differs, and give the template and the sync command that repairs it, or the test fails.
 */
function assertNamedRowFinding(
  findings: { kind: string; message: string }[],
  hookId: string,
  difference: "row is missing" | "row is left over" | "row differs",
): void {
  const finding = findings.find((candidate) =>
    candidate.message.startsWith(`${hookId}: ${difference}`),
  );
  assert.ok(
    finding,
    `expected "${hookId}: ${difference}", findings=${JSON.stringify(findings)}`,
  );
  assert.equal(finding.kind, "content");
  assert.ok(
    finding.message.includes(COPILOT_HOOK_TEMPLATE_PATH),
    finding.message,
  );
  assert.ok(
    finding.message.includes(pinnedGoatFlowCommand("hooks sync")),
    finding.message,
  );
}

/** Look up a registry hook the fixture writes, failing the test if the registry no longer has it. */
function requireHookSpec(hookId: string): HookSpec {
  const spec = getHookSpec(hookId);
  assert.ok(spec, `hook registry must define ${hookId}`);
  return spec;
}

/**
 * Write both policy rows with setup's own writer, so the fixture matches a real install instead of the empty shared stub.
 * Side effects: writes the fixture's installed `.github/hooks/hooks.json`, then copies its bytes over the
 * `workflow/hooks/agent-config/copilot-hooks.json` template the drift check compares it with.
 */
function installCopilotPolicyRows(root: string): void {
  for (const policyId of POLICY_HOOK_IDS) {
    writeAgentHookState(
      root,
      PROFILES.copilot,
      requireHookSpec(policyId),
      true,
    );
  }
  writeFileSync(
    join(root, "workflow", "hooks", "agent-config", "copilot-hooks.json"),
    readFileSync(join(root, COPILOT_HOOK_CONFIG_PATH), "utf-8"),
  );
}

/** Writes one saved off choice over the fixture's `.goat-flow/config.yaml`, where audit and sync both read it. */
function saveHookDisabled(root: string, hookId: string): void {
  writeFileSync(
    join(root, ".goat-flow", "config.yaml"),
    `hooks:\n  ${hookId}:\n    enabled: false\n`,
  );
}

/**
 * Run the Copilot drift check without writing to the fixture.
 * Contract: the status covers the whole report, while the findings keep only those about the Copilot hook file, in report order.
 *
 * @returns the whole report's status, and only the findings about the Copilot hook file
 */
function copilotHookConfigFindings(root: string): {
  status: string;
  findings: { kind: string; path: string; message: string }[];
} {
  const report = checkDrift({
    fs: createFS(root),
    projectPath: root,
    templateRoot: root,
    agentFilter: "copilot",
  });
  return {
    status: report.status,
    findings: report.findings.filter(
      (finding) => finding.path === COPILOT_HOOK_CONFIG_PATH,
    ),
  };
}

describe("checkDrift: hook templates", () => {
  // The fixture writes stale copies of both shared files. Audit must still flag the launcher that reads the saved choices.
  it("still checks the launcher that reads the off switches when every hook is disabled", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      writeFileSync(
        join(root, ".goat-flow/config.yaml"),
        "hooks:\n" +
          [...POLICY_HOOK_IDS, "post-turn-safety", "gruff-code-quality"]
            .map((id) => `  ${id}:\n    enabled: false\n`)
            .join(""),
      );
      const launcher = ".goat-flow/hooks/run-hook.mjs";
      const policy = ".goat-flow/hooks/policy-evaluation.mjs";
      writeFileSync(join(root, launcher), "// stale launcher\n");
      writeFileSync(join(root, policy), "// stale shared policy\n");
      const { findings } = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.ok(findings.some((finding) => finding.path === launcher));
      assert.ok(!findings.some((finding) => finding.path === policy));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Fixture writes stale settings because the stable drift contract must fail at 60s and pass at 90s.
  it("reports stale managed hook timeouts and accepts the registry value", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      const claudeSettingsDirectory = join(root, ".claude");
      const claudeSettingsPath = join(claudeSettingsDirectory, "settings.json");
      mkdirSync(claudeSettingsDirectory, { recursive: true });
      const postTurnSafetySpec = getHookSpec("post-turn-safety");
      assert.ok(postTurnSafetySpec);
      // Claude registers the structured argv handler, so the fixture carries the same shape.
      const postTurnDescriptor = buildAgentHookDescriptor(
        "claude",
        ".goat-flow/hooks",
        postTurnSafetySpec,
      );
      if (postTurnDescriptor.form !== "argv") {
        assert.fail("Claude must register the approved argv handler");
      }
      const claudeSettings = {
        hooks: {
          Stop: [
            {
              hooks: [
                {
                  type: "command",
                  command: postTurnDescriptor.command,
                  args: postTurnDescriptor.args,
                  bash: postTurnDescriptor.bash,
                  powershell: postTurnDescriptor.powershell,
                  timeout: 60,
                },
              ],
            },
          ],
        },
      };
      writeFileSync(
        claudeSettingsPath,
        `${JSON.stringify(claudeSettings, null, 2)}\n`,
      );

      const staleTimeoutReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(staleTimeoutReport.status, "fail");
      assert.ok(
        staleTimeoutReport.findings.some(
          (finding) =>
            finding.kind === "content" &&
            finding.path === ".claude/settings.json" &&
            finding.message.includes("60s") &&
            finding.message.includes("90s"),
        ),
        `expected timeout drift, findings=${JSON.stringify(staleTimeoutReport.findings)}`,
      );

      claudeSettings.hooks.Stop[0]!.hooks[0]!.timeout = 90;
      writeFileSync(
        claudeSettingsPath,
        `${JSON.stringify(claudeSettings, null, 2)}\n`,
      );
      const currentTimeoutReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(
        currentTimeoutReport.status,
        "pass",
        `registry timeout should be drift-clean: ${JSON.stringify(currentTimeoutReport.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Covers missing and stale managed launch assets because a silent gap would
  // leave the registered handler failing at runtime with no named local repair. The fixture writes those assets, and the repair line is the
  // contract this test holds: a user must be told which command puts the launcher back.
  it("names absent or stale managed launch assets with the hooks sync repair", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);

      // A registered hook script that disappeared must surface as repairable drift.
      rmSync(join(root, ".goat-flow", "hooks", "deny-dangerous.mjs"));
      const missingScriptReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(missingScriptReport.status, "fail");
      const missingFinding = missingScriptReport.findings.find(
        (finding) =>
          finding.kind === "missing" &&
          finding.path === ".goat-flow/hooks/deny-dangerous.mjs",
      );
      assert.ok(
        missingFinding,
        `expected missing hook script finding, findings=${JSON.stringify(missingScriptReport.findings)}`,
      );
      assert.ok(
        missingFinding.message.includes(pinnedGoatFlowCommand("hooks sync")),
        missingFinding.message,
      );
      writeFileSync(
        join(root, ".goat-flow", "hooks", "deny-dangerous.mjs"),
        HOOK_LAUNCHER_STUB,
      );

      // A version-drifted shared launcher must surface the same local repair,
      // without claiming anything about provider-side delivery.
      writeFileSync(
        join(root, ".goat-flow", "hooks", "run-hook.mjs"),
        "// stale launcher bytes from an earlier release\n",
      );
      const staleLauncherReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(staleLauncherReport.status, "fail");
      const staleFinding = staleLauncherReport.findings.find(
        (finding) =>
          finding.kind === "content" &&
          finding.path === ".goat-flow/hooks/run-hook.mjs",
      );
      assert.ok(
        staleFinding,
        `expected stale launcher finding, findings=${JSON.stringify(staleLauncherReport.findings)}`,
      );
      assert.ok(
        staleFinding.message.includes(pinnedGoatFlowCommand("hooks sync")),
        staleFinding.message,
      );
      assert.doesNotMatch(staleFinding.message, /deliver/iu);
      writeFileSync(
        join(root, ".goat-flow", "hooks", "run-hook.mjs"),
        HOOK_LAUNCHER_STUB,
      );

      // Restored files leave the user with a clean drift report again.
      const repairedReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(
        repairedReport.status,
        "pass",
        `repaired assets should be drift-clean: ${JSON.stringify(repairedReport.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Covers filesystem writes because exact launcher identity is the user's drift contract.
  it("reports a managed hook launcher whose command identity is stale", () => {
    const targetProjectPath = setupFixture();
    try {
      writeHookFixtures(targetProjectPath);
      const codexHooksDirectory = join(targetProjectPath, ".codex");
      mkdirSync(codexHooksDirectory, { recursive: true });
      // This models a user whose Codex config still names a pre-upgrade launcher.
      writeFileSync(
        join(codexHooksDirectory, "hooks.json"),
        `${JSON.stringify(
          {
            hooks: {
              PreToolUse: [
                {
                  matcher: "Bash",
                  hooks: [
                    {
                      type: "command",
                      command:
                        'node -e "process.exit(2)" ".goat-flow/hooks/deny-dangerous.mjs"',
                    },
                  ],
                },
              ],
            },
          },
          null,
          2,
        )}\n`,
      );

      const driftReport = checkDrift({
        fs: createFS(targetProjectPath),
        projectPath: targetProjectPath,
        templateRoot: targetProjectPath,
        agentFilter: "codex",
      });

      assert.equal(driftReport.status, "fail");
      assert.ok(
        driftReport.findings.some(
          (finding) =>
            finding.path === ".codex/hooks.json" &&
            finding.message.includes("registered launcher command"),
        ),
        `expected launcher-command drift, findings=${JSON.stringify(driftReport.findings)}`,
      );
    } finally {
      rmSync(targetProjectPath, { recursive: true, force: true });
    }
  });

  it("reports pass when installed hook scripts and Copilot config match templates", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(
        report.status,
        "pass",
        `expected hook fixture drift-clean, findings=${JSON.stringify(report.findings)}`,
      );
      assert.ok(
        report.checked >= 5,
        `expected hook comparisons to contribute to checked count, got ${report.checked}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Fixture: writes Claude's complete no-op-routed row but removes Copilot's native config so audit must name the missing native file.
  it("does not count cross-loaded Claude routing as Copilot hook coverage", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      const denySpec = getHookSpec("deny-dangerous");
      assert.ok(denySpec);
      mkdirSync(join(root, ".claude"), { recursive: true });
      writeFileSync(join(root, ".claude", "settings.json"), "{}\n");
      writeAgentHookState(root, PROFILES.claude, denySpec, true);
      rmSync(join(root, ".github", "hooks", "hooks.json"), { force: true });

      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
        agentFilter: "copilot",
      });
      assert.equal(report.status, "fail");
      assert.ok(
        report.findings.some(
          (finding) =>
            finding.kind === "missing" &&
            finding.path === ".github/hooks/hooks.json",
        ),
        `expected missing native Copilot config, findings=${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports hook content drift for changed installed scripts", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      writeFileSync(
        join(root, ".goat-flow", "hooks", "deny-dangerous.mjs"),
        `${HOOK_LAUNCHER_STUB}\n# local drift\n`,
      );
      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(report.status, "fail");
      assert.ok(
        report.findings.some(
          (finding) =>
            finding.kind === "content" &&
            finding.path === ".goat-flow/hooks/deny-dangerous.mjs",
        ),
        `expected central hook drift, findings=${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports missing installed hook scripts", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      rmSync(join(root, ".goat-flow", "hooks", "deny-dangerous.mjs"), {
        force: true,
      });
      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(report.status, "fail");
      assert.ok(
        report.findings.some(
          (finding) =>
            finding.kind === "missing" &&
            finding.path === ".goat-flow/hooks/deny-dangerous.mjs",
        ),
        `expected missing central hook finding, findings=${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // This fixture writes one retired hook; the audit contract reports it without mutation.
  it("reports deprecated central hook files without deleting them", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      const deprecatedHookPath = join(
        root,
        ".goat-flow",
        "hooks",
        "plan-checkbox-guard.sh",
      );
      writeFileSync(deprecatedHookPath, HOOK_STUB);

      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });

      assert.equal(report.status, "fail");
      assert.ok(
        report.findings.some(
          (finding) =>
            finding.kind === "deprecated" &&
            finding.path === ".goat-flow/hooks/plan-checkbox-guard.sh" &&
            finding.message.includes(pinnedGoatFlowCommand("hooks sync")),
        ),
        `expected actionable deprecated-hook finding, findings=${JSON.stringify(report.findings)}`,
      );
      assert.equal(existsSync(deprecatedHookPath), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // This fixture writes hook copies, removes Copilot's config, and proves Codex stays drift-clean.
  it("limits hook drift to the selected agent", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      rmSync(join(root, ".github", "hooks", "hooks.json"), { force: true });

      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
        agentFilter: "codex",
      });
      assert.equal(
        report.status,
        "pass",
        `Codex drift included another agent: ${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Covers a stale optional script for an unsupported lifecycle: writes it; an agent audit must ignore it.
  it("ignores registry hook scripts unsupported by the selected agent", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      writeFileSync(
        join(root, ".goat-flow", "hooks", "post-turn-safety.mjs"),
        `${HOOK_LAUNCHER_STUB}\n# stale unsupported copy\n`,
      );

      const copilotReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
        agentFilter: "copilot",
      });
      assert.equal(
        copilotReport.status,
        "pass",
        `Copilot drift included an unsupported hook: ${JSON.stringify(copilotReport.findings)}`,
      );

      const aggregateReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(aggregateReport.status, "fail");
      assert.ok(
        aggregateReport.findings.some(
          (finding) =>
            finding.path === ".goat-flow/hooks/post-turn-safety.mjs" &&
            finding.kind === "content",
        ),
        `aggregate drift lost the stale hook: ${JSON.stringify(aggregateReport.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("reports post-turn safety hook content drift", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      writeFileSync(
        join(root, ".goat-flow", "hooks", "post-turn-safety.mjs"),
        `${HOOK_LAUNCHER_STUB}\n# local safety drift\n`,
      );
      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(report.status, "fail");
      assert.ok(
        report.findings.some(
          (finding) =>
            finding.kind === "content" &&
            finding.path === ".goat-flow/hooks/post-turn-safety.mjs",
        ),
        `expected post-turn safety drift, findings=${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes a changed timeout into a goat-flow row; the finding must name that hook and its template.
  it("compares Copilot hooks.json against the agent-config template", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      editCopilotHookConfig(root, (hookConfig) => {
        const dangerousRow = takePolicyRow(hookConfig, "deny-dangerous");
        hookConfig.hooks.preToolUse?.push({ ...dangerousRow, timeoutSec: 5 });
      });

      const { status, findings } = copilotHookConfigFindings(root);
      assert.equal(status, "fail");
      assertNamedRowFinding(findings, "deny-dangerous", "row differs");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Fixture purpose: writes enabled optional Copilot hooks because configured hooks are allowlisted.
  it("allows Copilot hook config entries for enabled optional hooks", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "hooks:\n  gruff-code-quality:\n    enabled: true\n",
      );
      writeFileSync(
        join(root, ".github", "hooks", "hooks.json"),
        `${JSON.stringify(
          {
            version: 1,
            hooks: {
              preToolUse: [],
              postToolUse: [COPILOT_GRUFF_HOOK_ENTRY],
            },
          },
          null,
          2,
        )}\n`,
      );
      const report = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
      });
      assert.equal(
        report.status,
        "pass",
        `expected enabled optional Copilot hook to be drift-clean, findings=${JSON.stringify(report.findings)}`,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Install and sync keep a disabled policy's Copilot row so its launcher can read the off choice.
  for (const policyId of POLICY_HOOK_IDS) {
    it(`accepts the retained Copilot row of a disabled ${policyId} policy`, () => {
      const root = setupFixture();
      try {
        installCopilotPolicyRows(root);
        saveHookDisabled(root, policyId);
        // Sync's own write for the off choice is the hook file the user has.
        writeAgentHookState(
          root,
          PROFILES.copilot,
          requireHookSpec(policyId),
          false,
        );

        const { status, findings } = copilotHookConfigFindings(root);
        assert.deepEqual(
          findings,
          [],
          `a disabled ${policyId} policy's retained row must not be drift`,
        );
        assert.equal(status, "pass");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  // The fixture writes a disabled Git policy with its row removed by hand; drift and the deny check must agree the row is still needed.
  it("reports a hand-removed disabled Git policy row until sync restores it", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      saveHookDisabled(root, "deny-git-mutations");
      editCopilotHookConfig(root, (hookConfig) => {
        takePolicyRow(hookConfig, "deny-git-mutations");
      });

      const removed = copilotHookConfigFindings(root);
      assertNamedRowFinding(
        removed.findings,
        "deny-git-mutations",
        "row is missing",
      );

      writeAgentHookState(
        root,
        PROFILES.copilot,
        requireHookSpec("deny-git-mutations"),
        false,
      );
      assert.deepEqual(copilotHookConfigFindings(root).findings, []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // Control: the fixture writes a disabled optional hook; only the two policies keep a row while off, so its leftover row is still drift.
  it("reports a disabled optional hook's leftover Copilot row", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      saveHookDisabled(root, "gruff-code-quality");
      editCopilotHookConfig(root, (hookConfig) => {
        hookConfig.hooks.postToolUse = [COPILOT_GRUFF_HOOK_ENTRY];
      });

      const { findings } = copilotHookConfigFindings(root);
      assertNamedRowFinding(findings, "gruff-code-quality", "row is left over");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes the user's own rows into the hook file. Sync keeps rows no goat-flow hook claims,
  // so reporting one would ask for a repair that never comes.
  it("ignores Copilot hook rows that no goat-flow hook claims", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      const userRow = {
        type: "command",
        bash: "echo user-owned-row",
        powershell: "Write-Output user-owned-row",
        timeoutSec: 5,
      };
      editCopilotHookConfig(root, (hookConfig) => {
        hookConfig.hooks.preToolUse?.push(userRow);
        hookConfig.hooks.sessionStart = [userRow];
      });

      const { status, findings } = copilotHookConfigFindings(root);
      assert.deepEqual(
        findings,
        [],
        "rows beside goat-flow's, or under an event it never uses, belong to the user",
      );
      assert.equal(status, "pass");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture rewrites the hook file as an editor or a Windows checkout can, without changing a row.
  for (const [formatting, reformat] of [
    ["Windows line endings", (text: string) => text.replace(/\r?\n/gu, "\r\n")],
    [
      "four-space indentation",
      (text: string) => `${JSON.stringify(JSON.parse(text), null, 4)}\n`,
    ],
    [
      "keys sorted by name",
      (text: string) =>
        `${JSON.stringify(sortKeys(JSON.parse(text)), null, 2)}\n`,
    ],
  ] as const) {
    it(`ignores Copilot hook file formatting: ${formatting}`, () => {
      const root = setupFixture();
      try {
        installCopilotPolicyRows(root);
        const hookConfigPath = join(root, COPILOT_HOOK_CONFIG_PATH);
        writeFileSync(
          hookConfigPath,
          reformat(readFileSync(hookConfigPath, "utf-8")),
        );

        const { status, findings } = copilotHookConfigFindings(root);
        assert.deepEqual(findings, [], `${formatting} must not be drift`);
        assert.equal(status, "pass");
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  // The fixture writes a policy row under another event; sync moves it back, so only that hook's row is drift.
  it("names a Copilot policy row registered under the wrong event", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      editCopilotHookConfig(root, (hookConfig) => {
        hookConfig.hooks.postToolUse = [
          takePolicyRow(hookConfig, "deny-git-mutations"),
        ];
      });

      const { findings } = copilotHookConfigFindings(root);
      assert.equal(findings.length, 1, JSON.stringify(findings));
      assertNamedRowFinding(findings, "deny-git-mutations", "row differs");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes a truncated hook file. Sync refuses a file it cannot parse, so the finding must not offer sync.
  it("reports an unparseable Copilot hook file as a repair by hand", () => {
    const root = setupFixture();
    try {
      installCopilotPolicyRows(root);
      writeFileSync(
        join(root, COPILOT_HOOK_CONFIG_PATH),
        '{\n  "version": 1,\n  "hooks": {\n',
      );

      const { status, findings } = copilotHookConfigFindings(root);
      assert.equal(status, "fail");
      const [finding] = findings;
      assert.equal(findings.length, 1, JSON.stringify(findings));
      assert.ok(finding);
      assert.match(finding.message, /fix the file by hand/u);
      assert.ok(
        !finding.message.includes(pinnedGoatFlowCommand("hooks sync")),
        finding.message,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // The fixture writes each version value. Sync sets a missing or non-numeric version to 1 and keeps any other
  // number, so only the first two are drift.
  for (const { version, label, isDrift } of [
    { version: undefined, label: "missing", isDrift: true },
    { version: "1", label: "not a number", isDrift: true },
    { version: 2, label: "another number", isDrift: false },
  ]) {
    it(`judges a Copilot hook file whose version is ${label}`, () => {
      const root = setupFixture();
      try {
        installCopilotPolicyRows(root);
        editCopilotHookConfig(root, (hookConfig) => {
          hookConfig.version = version;
        });

        const { findings } = copilotHookConfigFindings(root);
        const versionFindings = findings.filter((finding) =>
          finding.message.startsWith('"version" is missing or not a number'),
        );
        assert.equal(versionFindings.length, isDrift ? 1 : 0, label);
        assert.equal(
          findings.length,
          versionFindings.length,
          `only the version may be reported, findings=${JSON.stringify(findings)}`,
        );
        for (const finding of versionFindings) {
          assert.ok(
            finding.message.includes(pinnedGoatFlowCommand("hooks sync")),
            finding.message,
          );
        }
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }

  /**
   * Fixture purpose: prove changing either `command` or `commandWindows` triggers drift and CLI exit 1
   * with review-before-sync wording and no raw command leakage, and exact restoration recovers clean status.
   *
   * Side effects: writes disposable Codex hook files and spawns `audit --agent codex --check-drift` subprocesses.
   * Invariant: managed identity checks both fields strictly while preserving unrelated user-owned PreToolUse rows.
   */
  it("reports Codex command and commandWindows drift with review advice and restores clean baseline", () => {
    const root = setupFixture();
    try {
      writeHookFixtures(root);
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "\n");
      const codexHookIds = [
        "deny-dangerous",
        "deny-git-mutations",
        "gruff-code-quality",
        "post-turn-safety",
      ] as const;
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        [
          `version: "${getPackageVersion()}"`,
          "hooks:",
          "  gruff-code-quality:",
          "    enabled: true",
          "",
        ].join("\n"),
      );
      for (const hookId of codexHookIds) {
        writeAgentHookState(
          root,
          PROFILES.codex,
          requireHookSpec(hookId),
          true,
        );
      }
      const hooksPath = join(root, ".codex", "hooks.json");
      const unrelatedCommand = "echo user-owned-codex-handler";
      const exactDoc = JSON.parse(readFileSync(hooksPath, "utf-8")) as {
        hooks: Record<
          string,
          Array<{
            matcher?: string;
            hooks?: Array<{
              type?: string;
              command?: string;
              commandWindows?: string;
            }>;
          }>
        >;
      };
      exactDoc.hooks.PreToolUse = [
        ...(exactDoc.hooks.PreToolUse ?? []),
        {
          matcher: "Bash",
          hooks: [{ type: "command", command: unrelatedCommand }],
        },
      ];
      const exactText = `${JSON.stringify(exactDoc, null, 2)}\n`;
      writeFileSync(hooksPath, exactText);

      const cleanReport = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
        agentFilter: "codex",
      });
      assert.deepEqual(
        cleanReport.findings.filter((f) => f.path === ".codex/hooks.json"),
        [],
      );

      const repoRoot = resolve(import.meta.dirname, "../..");
      /**
       * Apply one mutation to `.codex/hooks.json` and assert both `checkDrift` and CLI audit fail without leaking raw bytes.
       * Side effects: overwrites the disposable fixture's `.codex/hooks.json` and spawns a child CLI audit process.
       *
       * @param label - scenario label woven into assertion messages
       * @param mutate - callback modifying the cloned Codex hooks object before writing to disk
       * @param forbiddenLeak - pattern that must never appear in the reported drift message
       * @returns void; throws on any unmet drift or CLI exit contract
       */
      const mutateAndCheck = (
        label: string,
        mutate: (doc: typeof exactDoc) => void,
        forbiddenLeak: RegExp,
      ): void => {
        const mutated = JSON.parse(exactText) as typeof exactDoc;
        mutate(mutated);
        writeFileSync(hooksPath, `${JSON.stringify(mutated, null, 2)}\n`);
        const drift = checkDrift({
          fs: createFS(root),
          projectPath: root,
          templateRoot: root,
          agentFilter: "codex",
        });
        const codexFindings = drift.findings.filter(
          (f) => f.path === ".codex/hooks.json",
        );
        assert.equal(drift.status, "fail", label);
        assert.equal(codexFindings.length, 1, label);
        assert.match(
          codexFindings[0]!.message,
          /registered launcher command/u,
          label,
        );
        assert.match(codexFindings[0]!.message, /review local edits/iu, label);
        assert.ok(
          codexFindings[0]!.message.includes(
            pinnedGoatFlowCommand("hooks sync"),
          ),
          label,
        );
        assert.doesNotMatch(codexFindings[0]!.message, forbiddenLeak, label);

        const cliRun = spawnSync(
          process.execPath,
          [
            "--import",
            "tsx",
            "src/cli/cli.ts",
            "audit",
            root,
            "--agent",
            "codex",
            "--check-drift",
            "--format",
            "json",
          ],
          { cwd: repoRoot, encoding: "utf8", timeout: 30_000 },
        );
        assert.equal(cliRun.status, 1, `${label}: CLI audit must exit 1`);
      };

      /**
       * Locate one managed PreToolUse hook row by registry ID so mutations stay independent of row order.
       *
       * @param doc - parsed `.codex/hooks.json` fixture document
       * @param hookId - registry hook identifier to look up
       * @returns matching managed hook row; fails the test when absent
       */
      const findPreToolRow = (doc: typeof exactDoc, hookId: string) => {
        const row = doc.hooks.PreToolUse?.flatMap((g) => g.hooks ?? []).find(
          (candidate) =>
            commandEntryReferencesSpec(candidate, requireHookSpec(hookId)),
        );
        assert.ok(row, `missing ${hookId} row`);
        return row;
      };

      mutateAndCheck(
        "changed default command",
        (doc) => {
          const row = findPreToolRow(doc, "deny-dangerous");
          row.command = `node -e "eval(Buffer.from('c2VudGluZWw=','base64').toString('utf8'))" ".goat-flow/hooks/deny-dangerous.mjs"`;
        },
        /c2VudGluZWw=|eval\(Buffer\.from/u,
      );
      mutateAndCheck(
        "changed commandWindows override",
        (doc) => {
          const row = findPreToolRow(doc, "deny-dangerous");
          row.commandWindows = `${row.commandWindows ?? ""} # win-override-edit`;
        },
        /win-override-edit|Set-Location/u,
      );
      mutateAndCheck(
        "changed trailing operand",
        (doc) => {
          const row = findPreToolRow(doc, "deny-git-mutations");
          row.command = (row.command ?? "").replace('"policy"', '"policy-alt"');
        },
        /policy-alt/u,
      );

      // Exact restoration recovers clean drift status while keeping the unrelated row.
      writeFileSync(hooksPath, exactText);
      const restored = checkDrift({
        fs: createFS(root),
        projectPath: root,
        templateRoot: root,
        agentFilter: "codex",
      });
      assert.deepEqual(
        restored.findings.filter((f) => f.path === ".codex/hooks.json"),
        [],
      );
      const parsedRestored = JSON.parse(
        readFileSync(hooksPath, "utf-8"),
      ) as typeof exactDoc;
      assert.ok(
        parsedRestored.hooks.PreToolUse?.some((g) =>
          (g.hooks ?? []).some((row) => row.command === unrelatedCommand),
        ),
        "unrelated PreToolUse handler must remain intact after restoration",
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
