/**
 * Present hook checks, list, Sync, toggle and verification results to terminal users.
 *
 * The shared registrar owns project changes; this adapter chooses text or JSON and prints actionable failures.
 * Unknown hooks produce usage exit 2; other registrar failures produce exit 1.
 */

import { warnIfAntigravityCannotStartNode } from "./antigravity-node-runtime.js";
import { hookCoverageRowDisplay } from "./audit/render.js";
import { CLIError } from "./cli-error.js";
import { writeOutput } from "./cli-output.js";
import { BATCH_HOOK_SCENARIOS } from "./cli-types.js";
import type { HookScenario, ParsedCLI } from "./cli-types.js";
import type {
  HookAgentState,
  HookState,
  HookRegistrarError,
} from "./server/hook-registrar.js";

/** The compact status and any advice to show above the table for this agent. */
interface AgentStatusText {
  label: string;
  warning?: string;
  scanWarning?: string;
  command?: string | null;
  earlierBuild?: boolean;
}

/** A shared Sync can remove a customized registration even when this hook is off. */
function disabledStatus(state: HookAgentState): AgentStatusText {
  if (state.registrationIssue === "command-or-response-mismatch")
    return commandMismatch(state, "disabled registration differs");
  if (state.drift === "desired-off-actual-on") {
    return {
      label: "still registered",
      warning:
        "Disabled but still registered. Review the agent's hook configuration.",
    };
  }
  return { label: "disabled" };
}

/** Choose the label and any repair guidance for one project agent. */
function agentStatusText(
  state: HookAgentState | undefined,
  scanIssue: string | null,
): AgentStatusText {
  if (!state) {
    return {
      label: "unknown",
      warning: "Missing diagnostics. Refresh hook status.",
    };
  }
  const { status, severity } = state.effectiveState;
  if (!state.supported) {
    return severity === "danger"
      ? {
          label: `unsupported (${state.effectiveStateLabel})`,
          warning: state.repairSummary,
        }
      : { label: "unsupported" };
  }
  if (status === "disabled") return disabledStatus(state);
  if (status === "effective") return { label: status };
  if (scanIssue) {
    const scanWarning = `${scanIssue} ${state.repairSummary}`;
    // Sync for another hook can remove a customized Stop row while roots are invalid.
    if (state.registrationIssue === "command-or-response-mismatch")
      return {
        ...commandMismatch(state, hookCoverageRowDisplay(state).label),
        scanWarning,
      };
    return { label: "check scan roots", scanWarning };
  }
  if (status === "provider-capture-earlier-build") {
    return { label: "registered*", earlierBuild: true };
  }
  return repairText(state);
}

/** A project-wide Sync may replace this command even when the row has no repair command of its own. */
function commandMismatch(
  state: HookAgentState,
  label: string,
): AgentStatusText {
  return {
    label: "command differs",
    warning: `${label} [${state.effectiveState.severity}] - review local edits before Sync`,
    command: state.repairCommand,
  };
}

/** Keep a changed launcher distinct from a missing registration, even when both need Sync. */
function repairText(state: HookAgentState): AgentStatusText {
  const display = hookCoverageRowDisplay(state);
  const { severity } = state.effectiveState;
  if (display.reviewBeforeSync) return commandMismatch(state, display.label);
  const label = `${display.label} [${severity}]`;
  return state.repairCommand
    ? { label, command: state.repairCommand }
    : { label, warning: display.summary };
}

/** Keep every affected hook and agent beside the shared repair, in project order. */
function addAction(
  actions: Map<string, string[]>,
  message: string | null | undefined,
  target: string,
): void {
  if (!message) return;
  const targets = actions.get(message) ?? [];
  targets.push(target);
  actions.set(message, targets);
}

/** Put local review warnings before any command that could replace a managed registration. */
function renderActions(
  warnings: Map<string, string[]>,
  commands: Map<string, string[]>,
): string[] {
  if (!warnings.size && !commands.size) return [];
  const lines = ["Needs attention"];
  for (const [message, targets] of warnings)
    lines.push(`${targets.join(", ")}: ${message}`);
  for (const [command, targets] of commands)
    lines.push(`${targets.join(", ")}\n  ${command}`);
  return [...lines, ""];
}

/** Group adjacent matches so scanning a row follows the project's agent order. */
function compactAgentLabels(
  entries: { agent: string; label: string }[],
): string {
  const groups: { agents: string[]; label: string }[] = [];
  for (const { agent, label } of entries) {
    const previous = groups.at(-1);
    if (previous?.label === label) previous.agents.push(agent);
    else groups.push({ agents: [agent], label });
  }
  return groups
    .map(({ agents, label }) => `${agents.join(", ")}: ${label}`)
    .join(" | ");
}

/**
 * Show only project agents in terminal output. JSON retains every provider diagnostic.
 * @param hooks - all rows for list and Sync, or the changed row for a toggle
 * @param projectPath - selected directory to check if no project agents were detected
 * @returns local warnings and repairs followed by the requested hook rows
 */
export function renderHooksText(
  hooks: HookState[],
  projectPath: string,
): string {
  if (!hooks.some((hook) => hook.projectAgentIds.length > 0)) {
    return `No project agents detected in ${projectPath}.\nCheck the project path. To choose an agent, run goat-flow install --help.`;
  }
  const warnings = new Map<string, string[]>();
  const commands = new Map<string, string[]>();
  const width = Math.max(...hooks.map((hook) => hook.id.length));
  const rows: string[] = [];
  let hasEarlierBuild = false;
  for (const hook of hooks) {
    const entries = [];
    const scanIssue = hook.scanRoots?.issue ?? null;
    for (const agent of hook.projectAgentIds) {
      const target = `${hook.id}/${agent}`;
      const { label, warning, scanWarning, command, earlierBuild } =
        agentStatusText(hook.agents[agent], scanIssue);
      if (earlierBuild) hasEarlierBuild = true;
      addAction(warnings, warning, target);
      addAction(warnings, scanWarning, target);
      addAction(commands, command, target);
      entries.push({ agent, label });
    }
    rows.push(
      `${hook.id.padEnd(width)}  ${hook.enabled ? "enabled " : "disabled"}  ${compactAgentLabels(entries)}`,
    );
  }
  if (hasEarlierBuild) {
    rows.push(
      "",
      "* Live delivery was verified on an earlier build only. See --json for capture details.",
    );
  }
  return [...renderActions(warnings, commands), "Hook state", ...rows].join(
    "\n",
  );
}

/**
 * Require the hook ID chosen by an enable or disable command.
 * Throws a usage error with exit 2 when the ID is missing, including for callers that bypass argument parsing.
 *
 * @throws {CLIError} when the hook id is missing
 */
function requireHookId(options: ParsedCLI): string {
  // An explicit hook ID identifies the row the user wants to enable or disable.
  if (options.hookId) return options.hookId;
  throw new CLIError(`hooks ${options.hookSubcommand} requires <hook-id>.`, 2);
}

/** Render all hook rows in the user's selected text or JSON format. */
function renderHooksResult(
  options: ParsedCLI,
  result: { hooks: HookState[] },
): void {
  writeOutput(
    options,
    options.format === "json"
      ? JSON.stringify(result, null, 2)
      : renderHooksText(result.hooks, options.projectPath),
  );
}

/**
 * Render the changed hook as one terminal row or a JSON object containing `hook`.
 * This preserves the existing toggle output contract for scripts.
 */
function renderHookToggleResult(options: ParsedCLI, hook: HookState): void {
  writeOutput(
    options,
    options.format === "json"
      ? JSON.stringify({ hook }, null, 2)
      : renderHooksText([hook], options.projectPath),
  );
}

/**
 * Run and render the explicit managed-hook proof selected by a terminal or CI user.
 * A failed or unavailable proof keeps its structured report on stdout and sets exit 1.
 *
 * @param options - Parsed hook request; agent and scenario must be non-null and supported.
 *
 * @returns Nothing; the user receives the report through stdout and the process exit code.
 * @throws CLIError When the agent or fixed scenario choice is missing or invalid.
 */
async function handleHookVerification(options: ParsedCLI): Promise<void> {
  // Runtime evidence must name one agent so support and registration state stay unambiguous.
  if (options.agent === null) {
    throw new CLIError("hooks verify requires --agent <id>.", 2);
  }
  // Direct callers must select one bounded offline scenario group before target hook code runs.
  if (options.hookScenario === null) {
    throw new CLIError(
      'hooks verify requires --scenario "deny-hook", "git-mutations-hook", "post-turn-hook", "gruff-hook", "timing-hook", or "all".',
      2,
    );
  }
  const {
    renderHookRuntimeBatchReportJson,
    renderHookRuntimeBatchReportText,
    renderHookRuntimeReportJson,
    renderHookRuntimeReportText,
    summarizeHookRuntimeBatch,
    verifyManagedDenyHook,
  } = await import("./hooks-runtime-evidence.js");
  const { verifyManagedConfiguredHook } =
    await import("./hooks-configured-runtime-evidence.js");
  const agent = options.agent;

  /** Run one group through the entrypoint that owns it, keeping the single trust decision. */
  const verifyScenarioGroup = (scenarioGroup: HookScenario) =>
    scenarioGroup === "deny-hook" || scenarioGroup === "git-mutations-hook"
      ? verifyManagedDenyHook({
          projectPath: options.projectPath,
          agent,
          scenarioGroup,
          // The runtime-evidence layer uses this field as its no-execution gate.
          // Omitting the flag stays static; only explicit trusted-target selection releases the gate.
          isTargetUntrusted: !options.isTargetTrusted,
        })
      : verifyManagedConfiguredHook({
          projectPath: options.projectPath,
          agent,
          scenarioGroup,
          isTargetUntrusted: !options.isTargetTrusted,
        });

  // Each verifier determines whether its hook can run. The batch retains that evidence and names optional omissions.
  if (options.hookScenario === "all") {
    const batch = summarizeHookRuntimeBatch(
      options.projectPath,
      agent,
      BATCH_HOOK_SCENARIOS.map(verifyScenarioGroup),
    );
    writeOutput(
      options,
      options.format === "json"
        ? renderHookRuntimeBatchReportJson(batch)
        : renderHookRuntimeBatchReportText(batch),
    );
    // CI requires both policy proofs and every optional group that was due to run.
    if (batch.status === "fail") process.exitCode = 1;
    return;
  }

  const report = verifyScenarioGroup(options.hookScenario);
  writeOutput(
    options,
    options.format === "json"
      ? renderHookRuntimeReportJson(report)
      : renderHookRuntimeReportText(report),
  );
  // CI must receive failure when any requested scenario lacks matching recorded proof.
  if (report.status === "fail") process.exitCode = 1;
}

/** Keep file-level refusal and recovery details visible to CLI users without exposing the reviewed contents. */
function renderHookFailure(error: HookRegistrarError): string {
  const details = error.details;
  const paths = [
    ...new Set([...(details?.paths ?? []), ...(details?.changedPaths ?? [])]),
  ];
  return [
    error.message,
    ...paths.map((path) => `  - ${path}`),
    ...(details?.recovery ? [details.recovery] : []),
  ].join("\n");
}

/**
 * Route packaged checks separately from the shared registrar and configured-hook verification.
 *
 * Unknown hooks or subcommands produce usage exit 2; other registrar failures produce exit 1, and unrelated errors propagate.
 *
 * @param options - parsed CLI options; reads `hookSubcommand`, `hookId`, `projectPath`, and `format`
 * @returns a promise that resolves once output is written; rejects (throws) on the error paths above
 * @throws {CLIError} when the registrar reports a hook failure or the subcommand is unknown; any other error is rethrown unchanged
 */
export async function handleHooksCommand(options: ParsedCLI): Promise<void> {
  if (options.hookSubcommand === "check") {
    const { handleHooksCheck } = await import("./hooks-check.js");
    return handleHooksCheck(options);
  }
  const {
    applyHookState,
    HookRegistrarError,
    readAllHookStates,
    syncHookStates,
  } = await import("./server/hook-registrar.js");

  try {
    switch (options.hookSubcommand) {
      case "list":
        renderHooksResult(options, {
          hooks: readAllHookStates(options.projectPath),
        });
        return;
      case "sync":
        renderHooksResult(options, {
          hooks: syncHookStates(options.projectPath, undefined, {
            actor: "cli",
            entryPoint: "hooks-cli",
            onWarning: (message) => {
              console.error(message);
            },
          }),
        });
        return;
      case "enable":
      case "disable":
        renderHookToggleResult(
          options,
          applyHookState(
            requireHookId(options),
            options.hookSubcommand === "enable",
            options.projectPath,
            undefined,
            {
              actor: "cli",
              entryPoint: "hooks-cli",
              onWarning: (message) => {
                console.error(message);
              },
            },
          ),
        );
        return;
      case "verify":
        await handleHookVerification(options);
        // Local replay uses this terminal's PATH, so it can pass while Antigravity on WSL cannot start Node at all.
        warnIfAntigravityCannotStartNode(options.projectPath, options.agent);
        return;
    }
  } catch (err) {
    // For example, Sync may find a locally edited hook; print its refusal and recovery steps with a failure exit.
    // Known hook failures carry actionable file details; unknown hook IDs are command usage errors.
    if (err instanceof HookRegistrarError) {
      throw new CLIError(
        renderHookFailure(err),
        err.statusCode === 404 ? 2 : 1,
      );
    }
    throw err;
  }

  throw new CLIError(
    "Usage: goat-flow hooks <list|check <command>|sync|enable <hook-id>|disable <hook-id>|verify> [path] [flags]",
    2,
  );
}
