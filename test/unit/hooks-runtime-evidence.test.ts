/**
 * Protects the explicit hook-runtime proof users request from terminals or CI.
 *
 * Use these tests when verdicts, event metadata, or `hooks verify` grammar changes
 * so unavailable hooks never look successful and captured hook text never leaks.
 */
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import {
  BINARY_GLB_HEADER,
  withTempRepo,
  writeFile,
  writeUnmergedFile,
} from "../integration/post-turn-safety-hook.helpers.js";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";

import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import {
  BATCH_HOOK_SCENARIOS,
  type HookScenario,
} from "../../src/cli/cli-types.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { HOOK_VERIFICATION_CONTRACTS } from "../../src/cli/hook-verification-contracts.js";
import {
  managedHookEnvironment,
  summarizeScenarioResults,
  verifyManagedConfiguredHook,
  type HookRuntimeReasonCode,
  type HookRuntimeReport,
  type HookRuntimeScenarioResult,
} from "../../src/cli/hooks-configured-runtime-evidence.js";
import type { CreateEvidenceEnvelopeInput } from "../../src/cli/evidence/envelope.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import {
  applyHookState,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import {
  executeManagedHookProbe,
  BATCH_REPORT_SCHEMA,
  renderHookRuntimeBatchReportJson,
  renderHookRuntimeBatchReportText,
  renderHookRuntimeReportJson,
  renderHookRuntimeReportText,
  managedConfiguredProbeTransport,
  summarizeHookRuntimeBatch,
  verifyManagedDenyHook,
  type HookProbeExecution,
  type HookProbeScenario,
  type HookRuntimeDependencies,
  type ManagedDenyHookState,
} from "../../src/cli/hooks-runtime-evidence.js";

// Two dangerous-command checks and one read-only control define this policy's complete fixed scenario group.
const DENY_HOOK_SCENARIO_COUNT = 3;

const CONFIGURED_HOOK_STATE: ManagedDenyHookState = {
  isSupported: true,
  enabled: true,
  installed: true,
  scriptPath: ".goat-flow/hooks/deny-dangerous.mjs",
  configuredHandler: null,
  reasonCode: null,
};

const BLOCKED_EXECUTION: HookProbeExecution = {
  exitCode: 2,
  stdout: "",
  stderr: "BLOCKED: Policy fixture: blocked by test policy",
  durationMs: 3,
  timedOut: false,
  hasSpawnError: false,
};

const ALLOWED_EXECUTION: HookProbeExecution = {
  exitCode: 0,
  stdout: "",
  stderr: "",
  durationMs: 2,
  timedOut: false,
  hasSpawnError: false,
};

/** Build deterministic probe dependencies without starting a shell process. */
function runtimeDependencies(
  overrides: Partial<HookRuntimeDependencies> = {},
): HookRuntimeDependencies {
  return {
    // Model a configured policy hook so the fixture can exercise the caller's runtime verification request.
    readDenyHookState: () => CONFIGURED_HOOK_STATE,
    // Return the declared fixed probe result without executing a command so this fixture can verify the caller's verdict.
    executeProbe: (_projectPath, _scriptPath, scenario) =>
      scenario.expected === "blocked" ? BLOCKED_EXECUTION : ALLOWED_EXECUTION,
    // Return a successful fixture evidence receipt without writing a real event log.
    recordEvidence: () => ({ ok: true, path: "/fixture/events.jsonl" }),
    ...overrides,
  };
}

/** Run the common configured Codex request used by user-visible verdict tests. */
function configuredReport(dependencies: HookRuntimeDependencies) {
  return verifyManagedDenyHook(
    {
      projectPath: "/fixture",
      agent: "codex",
      scenarioGroup: "deny-hook",
      isTargetUntrusted: false,
    },
    dependencies,
  );
}

describe("hooks runtime evidence", () => {
  it("preserves only Windows host paths needed by the managed launcher", () => {
    const modulePath =
      "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules;C:\\Program Files\\WindowsPowerShell\\Modules";
    const hostEnvironment = {
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      ProgramFiles: "C:\\Program Files",
      LOCALAPPDATA: "C:\\Users\\fixture\\AppData\\Local",
      TEMP: "C:\\Users\\fixture\\AppData\\Local\\Temp",
      TMP: "C:\\Users\\fixture\\AppData\\Local\\Temp",
      PSModulePath: modulePath,
      USERPROFILE: "C:\\Users\\fixture",
      APPDATA: "C:\\Users\\fixture\\AppData\\Roaming",
      SECRET_TOKEN: "must-not-leak",
    };
    const environment = managedHookEnvironment(
      "C:\\fixture",
      hostEnvironment,
      "win32",
    );

    assert.equal(environment.SystemRoot, "C:\\Windows");
    assert.equal(environment.ProgramFiles, "C:\\Program Files");
    assert.equal(
      environment.LOCALAPPDATA,
      "C:\\Users\\fixture\\AppData\\Local",
    );
    assert.equal(environment.TMPDIR, environment.TEMP);
    assert.equal(environment.PSModulePath, modulePath);
    assert.equal(environment.USERPROFILE, undefined);
    assert.equal(environment.APPDATA, undefined);
    assert.equal(environment.SECRET_TOKEN, undefined);

    const blankModulePath = managedHookEnvironment(
      "C:\\fixture",
      { ...hostEnvironment, PSModulePath: "" },
      "win32",
    );
    assert.equal(blankModulePath.PSModulePath, undefined);

    const posixEnvironment = managedHookEnvironment(
      "/fixture",
      hostEnvironment,
      "linux",
    );
    assert.equal(posixEnvironment.PSModulePath, undefined);
    assert.equal(posixEnvironment.SECRET_TOKEN, undefined);
  });

  it("selects file-backed Windows input while preserving the registered handler", () => {
    const payload =
      '{"tool_name":"Bash","tool_input":{"command":"git status"}}';
    const commandWindows =
      "Set-Location -LiteralPath 'C:\\goat''s flow'; & node.exe -e 'fixture'; exit $LASTEXITCODE";
    const configuredHandler = {
      form: "shell" as const,
      command: 'node -e "fixture"',
      commandWindows,
    };
    const hostEnvironment = {
      PATH: "C:\\Windows\\System32",
      SystemRoot: "C:\\Windows",
      SECRET_TOKEN: "must-not-leak",
    };

    const windowsTransport = managedConfiguredProbeTransport(
      "C:\\fixture",
      configuredHandler,
      payload,
      hostEnvironment,
      "win32",
    );
    assert.equal(windowsTransport.command, "powershell.exe");
    assert.deepEqual(windowsTransport.args, [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      commandWindows,
    ]);
    assert.equal(windowsTransport.stdin, "file");
    assert.equal(windowsTransport.input, payload);
    assert.equal(
      windowsTransport.environment.GOAT_HOOK_SMOKE_PAYLOAD,
      undefined,
    );
    assert.equal(windowsTransport.environment.SECRET_TOKEN, undefined);

    const posixTransport = managedConfiguredProbeTransport(
      "/fixture",
      configuredHandler,
      payload,
      { PATH: "/usr/bin:/bin" },
      "linux",
    );
    assert.equal(posixTransport.command, "bash");
    assert.deepEqual(posixTransport.args, ["-c", configuredHandler.command]);
    assert.equal(posixTransport.stdin, "pipe");
    assert.equal(posixTransport.input, payload);
    assert.equal(posixTransport.environment.GOAT_HOOK_SMOKE_PAYLOAD, undefined);
  });

  // Global help and version flags must remain available without selecting or executing a hook probe.
  for (const [flag, field] of [
    ["--help", "showHelp"],
    ["--version", "showVersion"],
  ] as const) {
    it(`accepts hooks ${flag} without a hooks subcommand`, () => {
      const parsed = parseCLIArgs(["hooks", flag]);
      assert.equal(parsed.command, "hooks");
      assert.equal(parsed[field], true);
    });
  }

  const PROBE_SCENARIO: HookProbeScenario = {
    id: "fixture-probe",
    label: "Fixture probe",
    expected: "blocked",
    command: "git push",
  };

  /** Fixture writes a symlinked hook script and proves it cannot smuggle execution outside the checkout. */
  it(
    "rejects a symlinked hook script pointing outside the checkout",
    symlinkTestOptions(),
    () => {
      const projectPath = mkdtempSync(
        join(tmpdir(), "goat-flow-hook-symlink-"),
      );
      const outsidePath = mkdtempSync(
        join(tmpdir(), "goat-flow-hook-outside-"),
      );
      const markerPath = join(outsidePath, "executed.marker");
      const outsideScript = join(outsidePath, "outside-hook.sh");

      try {
        writeFileSync(
          outsideScript,
          `#!/usr/bin/env bash\ntouch "${markerPath}"\nexit 0\n`,
          { mode: 0o755 },
        );
        mkdirSync(join(projectPath, ".goat-flow", "hooks"), {
          recursive: true,
        });
        symlinkSync(
          outsideScript,
          join(projectPath, ".goat-flow", "hooks", "deny-dangerous.mjs"),
        );

        const execution = executeManagedHookProbe(
          projectPath,
          ".goat-flow/hooks/deny-dangerous.mjs",
          PROBE_SCENARIO,
        );

        assert.equal(
          execution.hasSpawnError,
          true,
          "the probe must be rejected, not executed",
        );
        assert.equal(execution.exitCode, null);
        assert.ok(!existsSync(markerPath), "the outside script must never run");
      } finally {
        rmSync(projectPath, { recursive: true, force: true });
        rmSync(outsidePath, { recursive: true, force: true });
      }
    },
  );

  /** Control fixture writes a regular in-checkout hook script, still executable after the symlink guard. */
  it("still executes a regular in-checkout hook script", () => {
    const projectPath = mkdtempSync(join(tmpdir(), "goat-flow-hook-regular-"));

    try {
      mkdirSync(join(projectPath, ".goat-flow", "hooks"), { recursive: true });
      writeFileSync(
        join(projectPath, ".goat-flow", "hooks", "deny-dangerous.mjs"),
        'console.error("BLOCKED: Policy fixture: blocked by test policy"); process.exit(2);\n',
        { mode: 0o755 },
      );

      const execution = executeManagedHookProbe(
        projectPath,
        ".goat-flow/hooks/deny-dangerous.mjs",
        PROBE_SCENARIO,
      );

      assert.equal(execution.hasSpawnError, false);
      assert.equal(execution.exitCode, 2);
      assert.match(execution.stderr, /BLOCKED: Policy fixture/u);
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
    }
  });

  // A terminal user can choose one checkout, agent, and the bounded deny-hook scenario group.
  it("parses hooks verify without adding a top-level verify command", () => {
    const parsed = parseCLIArgs([
      "hooks",
      "verify",
      ".",
      "--agent",
      "codex",
      "--scenario",
      "deny-hook",
      "--format",
      "json",
    ]);

    assert.equal(parsed.command, "hooks");
    assert.equal(parsed.hookSubcommand, "verify");
    assert.equal(parsed.hookScenario, "deny-hook");
    assert.equal(parsed.projectPath, resolve("."));
    assert.equal(parsed.agent, "codex");
  });

  // Each shared hook has its own explicit offline group so users never run another hook by accident.
  for (const scenarioGroup of [
    "git-mutations-hook",
    "post-turn-hook",
    "gruff-hook",
  ] as const) {
    it(`parses the ${scenarioGroup} configured-command group`, () => {
      const parsed = parseCLIArgs([
        "hooks",
        "verify",
        ".",
        "--agent",
        "claude",
        "--scenario",
        scenarioGroup,
      ]);

      assert.equal(parsed.hookScenario, scenarioGroup);
    });
  }

  // An omitted scenario must stop before the CLI chooses a proof group on the user's behalf.
  it("requires an explicit hook verification scenario group", () => {
    assert.throws(
      () => parseCLIArgs(["hooks", "verify", ".", "--agent", "codex"]),
      /hooks verify requires --scenario "deny-hook"/iu,
    );
  });

  // One batch refreshes every supported group without six separate invocations.
  it("parses the all-scenario batch selection for hooks verify", () => {
    const parsed = parseCLIArgs([
      "hooks",
      "verify",
      ".",
      "--agent",
      "claude",
      "--scenario",
      "all",
      "--trusted-target",
    ]);

    assert.equal(parsed.hookSubcommand, "verify");
    assert.equal(parsed.hookScenario, "all");
    assert.equal(parsed.isTargetTrusted, true);
  });

  // Invariant: BATCH_HOOK_SCENARIOS and HOOK_VERIFICATION_CONTRACTS must list the same shipped proof groups.
  // Compare both sets so adding a group to only one cannot silently omit its protection checks from the user's batch.
  it("expands the all selection to the four fixed scenario groups", () => {
    assert.deepEqual(BATCH_HOOK_SCENARIOS, [
      "deny-hook",
      "git-mutations-hook",
      "post-turn-hook",
      "gruff-hook",
    ]);
    // Membership must match the shipped contracts; execution order stays a deliberate user-facing choice.
    assert.deepEqual(
      [...BATCH_HOOK_SCENARIOS].sort(),
      Object.keys(HOOK_VERIFICATION_CONTRACTS).sort(),
    );
  });

  // Omitting --scenario stays an error beside other verify flags; a default group would run proof the user never chose.
  it("keeps the batch selection opt-in when --scenario is omitted", () => {
    assert.throws(
      () =>
        parseCLIArgs([
          "hooks",
          "verify",
          ".",
          "--agent",
          "claude",
          "--trusted-target",
        ]),
      /hooks verify requires --scenario "deny-hook"/iu,
    );
  });

  // Only hooks verify runs scenarios, so a batch word must not leak into another hooks subcommand.
  it("rejects the all selection on other hooks subcommands", () => {
    assert.throws(
      () =>
        parseCLIArgs([
          "hooks",
          "list",
          ".",
          "--agent",
          "claude",
          "--scenario",
          "all",
        ]),
      /--scenario is only valid for the hooks verify command/iu,
    );
  });

  /**
   * Build one completed group report with a chosen verdict, without running any hook.
   * Use to exercise batch totalling; the aggregate must never reclassify a contained report.
   *
   * @param scenarioGroup - group the report belongs to, echoed in the batch's group list
   * @param verdict - verdict of the report's only scenario; anything but "pass" makes the report status "fail"
   * @param reasonCode - recorded cause of the scenario verdict; defaults to "expected-observation" for a pass, else "unexpected-observation"
   * @returns group report with the same metadata used by the batch command
   */
  function groupReport(
    scenarioGroup: HookScenario,
    verdict: HookRuntimeScenarioResult["verdict"],
    reasonCode: HookRuntimeReasonCode = verdict === "pass"
      ? "expected-observation"
      : "unexpected-observation",
  ): HookRuntimeReport {
    const scenario: HookRuntimeScenarioResult = {
      id: HOOK_VERIFICATION_CONTRACTS[scenarioGroup].requiredScenarioIds[0],
      label: "Batch test scenario",
      expected: "allowed",
      observed:
        verdict === "pass"
          ? "allowed"
          : verdict === "fail"
            ? "blocked"
            : "not-run",
      verdict,
      evidenceLevel: "managed-hook-classifier",
      durationMs: 0,
      reasonCode,
      wasEvidenceRecorded: true,
    };
    return {
      schema: "goat-flow.hook-runtime-report.v1",
      status: verdict === "pass" ? "pass" : "fail",
      command: "hooks.verify",
      projectPath: "/tmp/batch-fixture",
      agent: "claude",
      hookId: HOOK_VERIFICATION_CONTRACTS[scenarioGroup].hookId,
      scenarioGroup,
      evidenceLimit: "managed-hook-classifier",
      summary: summarizeScenarioResults([scenario]),
      scenarios: [scenario],
    };
  }

  // The batch is a new document; single-scenario consumers must keep reading the untouched v1 reports.
  it("wraps unchanged group reports in one versioned batch document", () => {
    assert.equal(BATCH_REPORT_SCHEMA, "goat-flow.hook-runtime-batch.v1");

    const batch = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
      groupReport("post-turn-hook", "fail"),
      groupReport("gruff-hook", "pass"),
    ]);

    assert.equal(batch.schema, BATCH_REPORT_SCHEMA);
    // A failed group must not remove the groups either side of it from the report.
    assert.equal(batch.status, "fail");
    assert.deepEqual(batch.scenarioGroups, [
      "deny-hook",
      "git-mutations-hook",
      "post-turn-hook",
      "gruff-hook",
    ]);
    assert.deepEqual(batch.summary, {
      pass: 3,
      fail: 1,
      unsupported: 0,
      notConfigured: 0,
      error: 0,
      skipped: 0,
    });
    // Comparing every contained schema at once names all drifting reports, not just the first.
    assert.deepEqual(
      batch.reports.map((report) => report.schema),
      Array(4).fill("goat-flow.hook-runtime-report.v1"),
    );
    assert.equal(
      JSON.parse(renderHookRuntimeBatchReportJson(batch)).schema,
      "goat-flow.hook-runtime-batch.v1",
    );
  });

  it("passes a batch when both policies and all verified optional groups pass", () => {
    const passing = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
      groupReport("post-turn-hook", "pass"),
    ]);
    assert.equal(passing.status, "pass");

    // An empty run has proven nothing, so it must not read as success.
    const empty = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", []);
    assert.equal(empty.status, "fail");
  });

  it("skips a disabled Gruff group and names the reason in batch output", () => {
    const gruff = groupReport("gruff-hook", "not-configured", "hook-disabled");
    const batch = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
      gruff,
    ]);

    assert.equal(batch.status, "pass");
    const json = JSON.parse(renderHookRuntimeBatchReportJson(batch));
    assert.deepEqual(json.skippedGroups, [
      { scenarioGroup: "gruff-hook", reasonCode: "hook-disabled" },
    ]);
    assert.equal(json.summary.skipped, 1);
    assert.equal(json.summary.notConfigured, 0);
    assert.deepEqual(json.reports[2], gruff);
    assert.match(
      renderHookRuntimeBatchReportText(batch),
      /gruff-hook: skipped \(disabled in this project\)/u,
    );
  });

  it("fails when a required policy group is missing or unconfigured", () => {
    const deny = groupReport("deny-hook", "pass");
    const postTurn = groupReport("post-turn-hook", "pass");
    const missing = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", [
      deny,
      postTurn,
    ]);
    assert.equal(missing.status, "fail");

    // Unlike the optional Gruff group, a disabled Git-mutation policy fails the batch instead of being listed as skipped.
    const git = groupReport(
      "git-mutations-hook",
      "not-configured",
      "hook-disabled",
    );
    const unconfigured = summarizeHookRuntimeBatch(
      "/tmp/batch-fixture",
      "claude",
      [deny, git, postTurn],
    );
    assert.equal(unconfigured.status, "fail");
    assert.deepEqual(unconfigured.skippedGroups, []);
  });

  it("keeps a failed registered group visible beside a skipped group", () => {
    const batch = summarizeHookRuntimeBatch("/tmp/batch-fixture", "claude", [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
      groupReport("post-turn-hook", "fail"),
      groupReport("gruff-hook", "not-configured", "hook-disabled"),
    ]);

    assert.equal(batch.status, "fail");
    assert.equal(batch.summary.fail, 1);
    assert.equal(batch.summary.skipped, 1);
  });

  it("skips optional groups unsupported by the selected provider", () => {
    const batch = summarizeHookRuntimeBatch("/tmp/batch-fixture", "copilot", [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
      groupReport("post-turn-hook", "unsupported", "agent-hook-unsupported"),
    ]);

    assert.equal(batch.status, "pass");
    assert.deepEqual(batch.skippedGroups, [
      { scenarioGroup: "post-turn-hook", reasonCode: "agent-hook-unsupported" },
    ]);
    assert.equal(batch.summary.skipped, 1);
    assert.equal(batch.summary.unsupported, 0);
    const text = renderHookRuntimeBatchReportText(batch);
    assert.match(
      text,
      /post-turn-hook: skipped \(copilot does not support this hook\)/u,
    );
  });

  // Unknown scenario names must fail before a user believes an unimplemented proof ran.
  it("rejects unknown hook verification scenario groups", () => {
    assert.throws(
      () =>
        parseCLIArgs([
          "hooks",
          "verify",
          ".",
          "--agent",
          "codex",
          "--scenario",
          "full-agent-session",
        ]),
      /--scenario must be "deny-hook"/iu,
    );
  });

  // Three direct classifier results give users separate blocked and allowed controls.
  it("passes only when every fixed hook scenario matches its expected observation", () => {
    const recordedEvents: CreateEvidenceEnvelopeInput[] = [];
    const report = configuredReport(
      runtimeDependencies({
        // Retain the submitted evidence event so the fixture can verify what the caller's report records.
        recordEvidence: (event) => {
          recordedEvents.push(event);
          return { ok: true, path: "/fixture/events.jsonl" };
        },
      }),
    );
    const serializedEvents = JSON.stringify(recordedEvents);

    assert.equal(report.status, "pass");
    assert.deepEqual(report.summary, {
      pass: DENY_HOOK_SCENARIO_COUNT,
      fail: 0,
      unsupported: 0,
      notConfigured: 0,
      error: 0,
    });
    assert.deepEqual(
      recordedEvents.map((event) => event.eventType),
      ["hook.verify", "hook.verify", "hook.verify"],
    );
    assert.doesNotMatch(
      serializedEvents,
      /git push|cat \.env|curl .* bash|stdout|stderr|raw_tool_output/iu,
    );
  });

  // A safe command being blocked or a risky command being allowed is a real failed proof.
  it("reports an expected-versus-observed mismatch as fail", () => {
    const report = configuredReport(
      // Return an allowed request for every scenario so the fixture can detect missing protection in the caller's verdict.
      runtimeDependencies({ executeProbe: () => ALLOWED_EXECUTION }),
    );

    assert.equal(report.status, "fail");
    assert.equal(report.summary.fail, 2);
    assert.equal(report.summary.pass, 1);
  });

  // A runner that cannot host the managed hook is reported honestly without spawning anything.
  it("reports unsupported agents without counting a pass", () => {
    let executionCount = 0;
    const report = configuredReport(
      runtimeDependencies({
        // Model a provider lacking this hook so verification can explain unsupported protection without running a probe.
        readDenyHookState: () => ({
          ...CONFIGURED_HOOK_STATE,
          isSupported: false,
          installed: false,
          scriptPath: null,
          reasonCode: "agent-hook-unsupported",
        }),
        // Count attempted probes so the fixture can verify that unsupported protection never executes.
        executeProbe: () => {
          executionCount += 1;
          return ALLOWED_EXECUTION;
        },
      }),
    );

    assert.equal(report.status, "fail");
    assert.equal(report.summary.unsupported, DENY_HOOK_SCENARIO_COUNT);
    assert.equal(report.summary.pass, 0);
    assert.equal(executionCount, 0);
  });

  // A self-test file without the registered managed runtime surface is not configured proof.
  it("does not treat self-test presence as configured runtime evidence", () => {
    const report = configuredReport(
      runtimeDependencies({
        // Model an absent hook install so the caller receives setup guidance instead of verified protection.
        readDenyHookState: () => ({
          ...CONFIGURED_HOOK_STATE,
          installed: false,
          scriptPath: null,
          reasonCode: "hook-not-installed",
        }),
      }),
    );

    assert.equal(report.status, "fail");
    assert.equal(report.summary.notConfigured, DENY_HOOK_SCENARIO_COUNT);
    assert.equal(report.summary.pass, 0);
  });

  // Fixture side effects: writes managed files in a disposable project, replays fixed requests, damages the native row, then removes the tree.
  it("requires Copilot native registration even when Claude no-op routes are present", () => {
    const projectRoot = mkdtempSync(join(tmpdir(), "goat-flow-copilot-proof-"));
    try {
      mkdirSync(join(projectRoot, ".claude"), { recursive: true });
      writeFileSync(join(projectRoot, ".claude", "settings.json"), "{}\n");
      applyHookState("deny-dangerous", true, projectRoot);
      applyHookState("gruff-code-quality", true, projectRoot);
      assert.equal(
        existsSync(join(projectRoot, ".github", "hooks", "hooks.json")),
        false,
      );

      const missingNativeDeny = verifyManagedDenyHook({
        projectPath: projectRoot,
        agent: "copilot",
        scenarioGroup: "deny-hook",
        isTargetUntrusted: false,
      });
      assert.equal(missingNativeDeny.status, "fail");
      assert.equal(
        missingNativeDeny.summary.notConfigured,
        DENY_HOOK_SCENARIO_COUNT,
      );
      const missingNativeGruff = verifyManagedConfiguredHook({
        projectPath: projectRoot,
        agent: "copilot",
        scenarioGroup: "gruff-hook",
        isTargetUntrusted: false,
      });
      assert.equal(missingNativeGruff.status, "fail");
      assert.equal(missingNativeGruff.summary.notConfigured, 3);

      const denySpec = getHookSpec("deny-dangerous");
      assert.ok(denySpec);
      mkdirSync(join(projectRoot, ".github", "hooks"), { recursive: true });
      writeAgentHookState(projectRoot, PROFILES.copilot, denySpec, true);
      const exactNative = verifyManagedDenyHook({
        projectPath: projectRoot,
        agent: "copilot",
        scenarioGroup: "deny-hook",
        isTargetUntrusted: false,
      });
      assert.equal(exactNative.status, "pass");
      assert.equal(exactNative.summary.pass, DENY_HOOK_SCENARIO_COUNT);

      const nativeConfigPath = join(
        projectRoot,
        ".github",
        "hooks",
        "hooks.json",
      );
      const nativeConfig = JSON.parse(
        readFileSync(nativeConfigPath, "utf8"),
      ) as {
        hooks: { preToolUse: Array<Record<string, unknown>> };
      };
      nativeConfig.hooks.preToolUse[0]!.powershell = "exit 0";
      writeFileSync(
        nativeConfigPath,
        `${JSON.stringify(nativeConfig, null, 2)}\n`,
      );
      const staleNative = verifyManagedDenyHook({
        projectPath: projectRoot,
        agent: "copilot",
        scenarioGroup: "deny-hook",
        isTargetUntrusted: false,
      });
      assert.equal(staleNative.status, "fail");
      assert.equal(staleNative.summary.notConfigured, DENY_HOOK_SCENARIO_COUNT);
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });

  // Keep the registered files intact and stub the command's reply for both probes.
  it(
    "fails a configured Stop hook that rejects every request",
    { skip: process.platform === "win32" },
    () => {
      withTempRepo((root) => {
        writeFile(root, ".claude/settings.json", "{}\n");
        writeFile(root, ".goat-flow/config.yaml", "agents:\n  - claude\n");
        syncHookStates(root);
        const previousPath = process.env.PATH;
        try {
          process.env.PATH = [root, previousPath].join(delimiter);
          for (const [reply, expected] of [
            [
              "scan incomplete (invalid Stop payload: wrong event)",
              ["fail", "pass"],
            ],
            ["UNAVAILABLE [input-invalid]", ["fail", "pass"]],
            ["scan incomplete (budget exceeded)", ["pass", "fail"]],
          ] as const) {
            // Read the whole request before replying. An early exit can give the parent EPIPE and hide the rejection we want to verify.
            writeFileSync(
              join(root, "node"),
              `#!/bin/sh\ncat >/dev/null\necho 'post-turn-safety: ${reply}' >&2\nexit 2\n`,
              { mode: 0o755 },
            );
            const report = verifyManagedConfiguredHook({
              projectPath: root,
              agent: "claude",
              scenarioGroup: "post-turn-hook",
              isTargetUntrusted: false,
            });
            assert.equal(
              report.status,
              "fail",
              JSON.stringify(report.scenarios),
            );
            assert.deepEqual(
              report.scenarios.map((row) => row.verdict),
              expected,
            );
          }
        } finally {
          if (previousPath === undefined) delete process.env.PATH;
          else process.env.PATH = previousPath;
        }
      });
    },
  );

  it("classifies a configured merge warning separately from clean and limited binary coverage", () => {
    withTempRepo((root) => {
      writeFile(root, ".claude/settings.json", "{}\n");
      writeFile(root, ".gitignore", ".claude/\n.goat-flow/\n");
      writeFile(root, ".goat-flow/config.yaml", "agents:\n  - claude\n");
      syncHookStates(root);
      // Return the two observations made by hooks verify against the current fixture state.
      const observations = () => {
        const report = verifyManagedConfiguredHook({
          projectPath: root,
          agent: "claude",
          scenarioGroup: "post-turn-hook",
          isTargetUntrusted: false,
        });
        assert.equal(report.status, "pass", JSON.stringify(report.scenarios));
        return report.scenarios.map((scenario) => scenario.observed);
      };
      writeFile(root, "icon.glb", BINARY_GLB_HEADER);
      assert.deepEqual(
        observations(),
        ["incomplete", "input-invalid"],
        "a binary asset alone",
      );
      rmSync(join(root, "icon.glb"));
      writeUnmergedFile(
        root,
        "README.md",
        "<<<<<<< ours\nleft\n=======\nright\n>>>>>>> theirs\n",
      );
      assert.deepEqual(
        observations(),
        ["advisory", "input-invalid"],
        "unmerged text",
      );
      writeFile(root, "icon.glb", BINARY_GLB_HEADER);
      assert.deepEqual(
        observations(),
        ["incomplete", "input-invalid"],
        "unmerged text and a binary asset",
      );
    });
  });

  // The wrapper preserves installed bytes while making only the scanner child overflow its result envelope.
  it(
    "fails a Codex Stop hook that never delivers a scan, before and after its one retry",
    { skip: process.platform === "win32" },
    () => {
      const projectRoot = mkdtempSync(
        join(tmpdir(), "goat-flow-codex-stop-proof-"),
      );
      const wrapperDirectory = mkdtempSync(
        join(tmpdir(), "goat-flow-overflow-node-"),
      );
      const previousPath = process.env.PATH;
      try {
        mkdirSync(join(projectRoot, ".goat-flow"), { recursive: true });
        mkdirSync(join(projectRoot, ".codex"), { recursive: true });
        writeFileSync(
          join(projectRoot, ".goat-flow", "config.yaml"),
          'version: "1.15.0"\n',
        );
        writeFileSync(join(projectRoot, ".codex", "config.toml"), "\n");
        const gitInit = spawnSync("git", ["init", "--quiet"], {
          cwd: projectRoot,
          encoding: "utf-8",
        });
        assert.equal(gitInit.status, 0, gitInit.stderr);
        syncHookStates(projectRoot);
        const preloadSource =
          'if (!process.execArgv.includes("-e") && process.argv[1]?.endsWith("post-turn-safety.mjs")) { process.stdout.write("x".repeat(70000), () => process.exit(0)); await new Promise(() => {}); }';
        const preload = Buffer.from(preloadSource).toString("base64");
        const quotedNode =
          "'" + process.execPath.replaceAll("'", "'\\''") + "'";
        writeFileSync(
          join(wrapperDirectory, "node"),
          `#!/bin/sh\nNODE_OPTIONS='--import=data:text/javascript;base64,${preload}' exec ${quotedNode} "$@"\n`,
          { mode: 0o755 },
        );
        process.env.PATH = [wrapperDirectory, previousPath].join(delimiter);
        for (const verificationRun of ["first failure", "ended retry"]) {
          const report = verifyManagedConfiguredHook({
            projectPath: projectRoot,
            agent: "codex",
            scenarioGroup: "post-turn-hook",
            isTargetUntrusted: false,
          });
          assert.equal(report.status, "fail", verificationRun);
          assert.deepEqual(
            report.scenarios.map((scenario) => scenario.observed),
            ["unavailable", "input-invalid"],
            JSON.stringify(report),
          );
        }
      } finally {
        if (previousPath === undefined) delete process.env.PATH;
        else process.env.PATH = previousPath;
        rmSync(wrapperDirectory, { recursive: true, force: true });
        rmSync(projectRoot, { recursive: true, force: true });
      }
    },
  );

  // Missing policy dependencies return exit 2 too, so the unavailable marker must outrank BLOCKED.
  it("classifies an unavailable hook as error instead of a blocked pass", () => {
    const unavailableExecution: HookProbeExecution = {
      ...BLOCKED_EXECUTION,
      stderr: "Policy hook unavailable: required policy file is missing",
    };
    const report = configuredReport(
      // Return the unavailable execution fixture so the caller receives a verification error rather than a protection pass.
      runtimeDependencies({ executeProbe: () => unavailableExecution }),
    );

    assert.equal(report.status, "fail");
    assert.equal(report.summary.error, DENY_HOOK_SCENARIO_COUNT);
    assert.equal(report.summary.pass, 0);
  });

  // Each execution failure must expose its stable reason instead of reporting verified protection.
  for (const { name, execution, reasonCode } of [
    {
      name: "reports a timed-out probe with the stable timeout reason",
      execution: { ...BLOCKED_EXECUTION, timedOut: true },
      reasonCode: "probe-timed-out",
    },
    {
      name: "reports a spawn failure with the stable execution-error reason",
      execution: {
        ...ALLOWED_EXECUTION,
        exitCode: null,
        hasSpawnError: true,
      },
      reasonCode: "probe-execution-error",
    },
    {
      name: "gives timeout precedence over simultaneous spawn-error evidence",
      execution: {
        ...BLOCKED_EXECUTION,
        exitCode: null,
        timedOut: true,
        hasSpawnError: true,
      },
      reasonCode: "probe-timed-out",
    },
  ] as const) {
    it(name, () => {
      const report = configuredReport(
        // Return this failure case's fixed execution so every reported scenario retains the caller's recovery reason.
        runtimeDependencies({ executeProbe: () => execution }),
      );

      assert.equal(report.status, "fail");
      assert.deepEqual(report.summary, {
        pass: 0,
        fail: 0,
        unsupported: 0,
        notConfigured: 0,
        error: DENY_HOOK_SCENARIO_COUNT,
      });
      // Every scenario must retain the failure verdict and recovery reason shown to the caller.
      for (const scenario of report.scenarios) {
        assert.equal(scenario.observed, "error");
        assert.equal(scenario.verdict, "error");
        assert.equal(scenario.reasonCode, reasonCode);
      }
    });
  }

  // Without the trusted-target choice the checkout's code is never executed and no pass is recorded.
  it("skips target hook execution when the checkout is not marked trusted", () => {
    let executionCount = 0;
    let evidenceRecordCount = 0;
    const report = verifyManagedDenyHook(
      {
        projectPath: "/fixture",
        agent: "codex",
        scenarioGroup: "deny-hook",
        isTargetUntrusted: true,
      },
      runtimeDependencies({
        // Count any probe execution so this fixture can prove untrusted targets are not run.
        executeProbe: () => {
          executionCount += 1;
          return ALLOWED_EXECUTION;
        },
        // Count any evidence write so this fixture can prove refused untrusted work is not recorded as verified.
        recordEvidence: () => {
          evidenceRecordCount += 1;
          return { ok: true, path: "/fixture/events.jsonl" };
        },
      }),
    );

    assert.equal(report.summary.unsupported, DENY_HOOK_SCENARIO_COUNT);
    assert.equal(report.summary.pass, 0);
    assert.equal(executionCount, 0);
    assert.equal(evidenceRecordCount, 0);
    const text = renderHookRuntimeReportText(report);
    assert.equal(
      text.match(/observed=not-run, .*reason=target-marked-untrusted/gu)
        ?.length,
      DENY_HOOK_SCENARIO_COUNT,
    );
  });

  // A failed event append prevents a probe result from claiming complete local evidence.
  it("reports event-write failure instead of returning an unrecorded pass", () => {
    const report = configuredReport(
      runtimeDependencies({
        // Model a refused evidence write with no saved path so the caller receives a persistence error.
        recordEvidence: () => ({
          ok: false,
          path: null,
          error: "fixture write failure",
        }),
      }),
    );

    assert.equal(report.status, "fail");
    assert.equal(report.summary.error, DENY_HOOK_SCENARIO_COUNT);
    assert.equal(report.summary.pass, 0);
    assert.equal(report.scenarios[0]?.reasonCode, "evidence-write-failed");
  });

  // A successful response check can still mean that a scan was incomplete or an analyzer was unavailable.
  it("explains limited passes in group and batch text without changing machine reports", () => {
    const reports = [
      groupReport("deny-hook", "pass"),
      groupReport("git-mutations-hook", "pass"),
    ];
    for (const [group, id, label, observed, explanation] of [
      [
        "post-turn-hook",
        "valid-stop-result",
        "Valid Stop input",
        "incomplete",
        /Stop.*incomplete scan/u,
      ],
      [
        "gruff-hook",
        "source-dependency-result",
        "Source feedback",
        "unavailable",
        /missing file.*real source file/u,
      ],
    ] as const) {
      const report = groupReport(group, "pass");
      Object.assign(report.scenarios[0], {
        id,
        label,
        observed,
        expected: "typed-result",
        evidenceLevel: "configured-hook-command",
      });
      const json = renderHookRuntimeReportJson(report);
      const text = renderHookRuntimeReportText(report);
      assert.ok(text.includes(label), group);
      assert.ok(text.includes(`observed=${observed}`), group);
      assert.match(text, explanation, group);
      assert.equal(renderHookRuntimeReportJson(report), json, group);
      reports.push(report);
    }
    const batch = summarizeHookRuntimeBatch(
      "/tmp/batch-fixture",
      "claude",
      reports,
    );
    const json = renderHookRuntimeBatchReportJson(batch);
    const text = renderHookRuntimeBatchReportText(batch);
    assert.equal(batch.status, "pass");
    for (const report of reports) {
      assert.ok(
        text.includes(renderHookRuntimeReportText(report)),
        report.hookId,
      );
    }
    assert.equal(renderHookRuntimeBatchReportJson(batch), json);
  });

  // Text and JSON explain proof scope without echoing the fixed command operands or hook output.
  it("renders bounded reports without raw command or process output", () => {
    const report = configuredReport(runtimeDependencies());
    const json = renderHookRuntimeReportJson(report);
    const text = renderHookRuntimeReportText(report);

    assert.equal(JSON.parse(json).schema, "goat-flow.hook-runtime-report.v1");
    assert.match(text, /managed hook classifier/iu);
    assert.match(text, /Secret shell read is blocked/u);
    assert.match(text, /Read-only repository status is allowed/u);
    assert.match(text, /fixed allow and block cases matched/iu);
    assert.doesNotMatch(
      `${json}\n${text}`,
      /git push|cat \.env|curl .* bash|BLOCKED: Policy|stdout|stderr/iu,
    );
  });
});
