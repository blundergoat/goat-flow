/**
 * Advice shown on the Hooks page and in audit for a hook that is not effective: the next command to run, or why no local command helps.
 *
 * Use when a hook state needs its repair command or summary. The registrar decides which state a hook is in and asks this module what to
 * tell the user; the registry owns the capture receipts the advice names.
 */
import { resolve } from "node:path";

import { PINNED_GOAT_FLOW_INVOCATION } from "../advised-command.js";
import type { HookEffectiveState } from "../hook-contracts.js";
import { hookScenarioForHookId } from "../hook-verification-contracts.js";
import { inferQualityScope } from "../prompt/compose-quality-common.js";
import type { AgentProfile } from "../types.js";
import { earlierBuildDelivery, type HookSpec } from "./hooks-registry.js";

type HookEffectiveStatus = HookEffectiveState["status"];

/**
 * Explain who can refresh a provider capture the shipped registry marks stale, as shown on the Hooks page and in audit.
 *
 * @param projectPath - selected project root; its `package.json` name marks the goat-flow checkout
 * @returns recapture advice for the goat-flow checkout; upgrade advice for any other project, including one with no `package.json`
 */
function staleCaptureSummary(projectPath: string): string {
  // Only the goat-flow checkout holds the registry rows a recapture updates; every other project waits for a goat-flow release.
  if (inferQualityScope(projectPath) === "framework-self")
    return "This is the goat-flow checkout: recapture live delivery for this provider event, then update its providerEvidence row in src/cli/server/hooks-registry.ts. workflow/hooks/README.md lists what each capture must record.";
  return "goat-flow maintainers refresh this provider capture in a goat-flow release; nothing in this project clears the warning. Upgrade goat-flow when a newer release is available.";
}

/** Host names as a reader of the Hooks page or an audit knows them. */
const CAPTURE_HOST_LABELS = { windows: "Windows", wsl: "WSL" } as const;

/**
 * Say where and when delivery was last seen for a hook reported as verified on an earlier build, as shown on the Hooks page and in audit.
 *
 * @param projectPath - selected project root; its `package.json` name marks the goat-flow checkout, which is told how to restore the effective state
 * @param agent - agent whose live captures are named
 * @param spec - hook whose registry row holds the receipts
 * @returns the hosts, agent versions and dates of the captures, why they are not current, and that a consumer project has nothing to do
 */
function earlierBuildSummary(
  projectPath: string,
  agent: AgentProfile,
  spec: HookSpec,
): string {
  const providerEvidence = spec.providerEvidence?.[agent.id];
  const receipts = providerEvidence
    ? earlierBuildDelivery(providerEvidence)
    : null;
  // A reviewed gate always carries receipts; without them there is no proof to name, so the reader gets the stale-capture advice instead.
  if (!receipts) return staleCaptureSummary(projectPath);
  const seenOn = receipts
    .map(
      (receipt) =>
        `${CAPTURE_HOST_LABELS[receipt.host]} (${receipt.providerVersion}, ${receipt.capturedAt.slice(0, 10)})`,
    )
    .join(" and ");
  const proof = `${agent.name} delivered this hook's result in live captures on ${seenOn}. goat-flow's hook files have changed since, so the proof is for an earlier build.`;
  // Only the goat-flow checkout holds the registry rows a recapture updates.
  if (inferQualityScope(projectPath) === "framework-self")
    return `${proof} This is the goat-flow checkout: recapture live delivery to report this hook as effective.`;
  return `${proof} No action is needed in this project.`;
}

/**
 * Explain a state whose live capture predates the current hook files, for the Hooks page and audit.
 *
 * @param projectPath - selected project root; the goat-flow checkout is told how to refresh the capture
 * @param agent - agent whose captures are described
 * @param spec - hook whose registry row holds the captures
 * @param status - effective status under review
 * @returns the advice for an earlier-build or stale capture; null for every other status
 */
function olderCaptureSummary(
  projectPath: string,
  agent: AgentProfile,
  spec: HookSpec,
  status: HookEffectiveStatus,
): string | null {
  // Delivery was proven before the hook files last changed, so the reader is told where and when and is asked for nothing locally.
  if (status === "provider-capture-earlier-build")
    return earlierBuildSummary(projectPath, agent, spec);
  // The shipped registry marks this capture stale, so the advice depends on whether this project can refresh it.
  if (status === "provider-capture-stale")
    return staleCaptureSummary(projectPath);
  return null;
}

/** States repaired by regenerating the user's managed config and files. */
const HOOK_SYNC_REPAIR_STATES = new Set<HookEffectiveStatus>([
  "not-registered",
  "installation-stale",
]);
/** States repaired by running the user's bounded offline scenarios. */
const HOOK_VERIFY_REPAIR_STATES = new Set<HookEffectiveStatus>([
  "not-observed",
  "result-undelivered",
  "scenario-unverified",
]);

/**
 * Explain the next operator-controlled action for the first unmet effective-state link.
 * Provider exclusions stay command-free because project sync cannot repair host delivery.
 *
 * @param projectPath - selected project root; it is resolved and quoted into the command, so a path with spaces stays one argument
 * @param agent - agent whose hook surface is described; its id fills the verify command's `--agent`
 * @param spec - hook under review; it selects the verify scenario and the capture receipts the advice names
 * @param effectiveState - state already classified for this agent and hook
 * @param doesProviderExclusionOwnState - true when a provider exclusion, not local setup, explains the state; such a hook gets no command
 * @returns the command to run and its summary; the command is null when no local command repairs the state, and for an effective hook
 */
export function effectiveStateRepair(
  projectPath: string,
  agent: AgentProfile,
  spec: HookSpec,
  effectiveState: HookEffectiveState,
  doesProviderExclusionOwnState = false,
): { command: string | null; summary: string } {
  const quotedProjectPath = JSON.stringify(resolve(projectPath));
  // A provider-limited hook needs new delivery evidence, not a local command the user can rerun.
  if (doesProviderExclusionOwnState && effectiveState.status !== "disabled") {
    return {
      command: null,
      summary:
        "Provider result delivery must be proven before Goat Flow can register this hook.",
    };
  }
  // A disabled hook is an intentional user choice, so no repair command is offered.
  if (effectiveState.status === "disabled") {
    return {
      command: null,
      summary:
        "The hook is intentionally disabled; enable it when this coverage is wanted.",
    };
  }
  // A capture that predates the current hook files has no local command; its advice says what was proven or who can refresh it.
  const olderCaptureAdvice = olderCaptureSummary(
    projectPath,
    agent,
    spec,
    effectiveState.status,
  );
  if (olderCaptureAdvice !== null) {
    return { command: null, summary: olderCaptureAdvice };
  }
  // Other provider evidence gaps require new proof rather than a local project mutation.
  if (effectiveState.status.startsWith("provider-")) {
    return {
      command: null,
      summary:
        "Provider evidence must be refreshed before local setup can claim this hook is effective.",
    };
  }
  // Missing or stale managed files can be restored through the canonical sync path.
  if (HOOK_SYNC_REPAIR_STATES.has(effectiveState.status)) {
    return {
      command: `${PINNED_GOAT_FLOW_INVOCATION} hooks sync ${quotedProjectPath}`,
      summary:
        "Re-sync the selected project to restore the registry-owned command and current hook files.",
    };
  }
  // Untrusted paths need human inspection before Goat Flow can safely rewrite them.
  if (effectiveState.status === "runtime-untrusted") {
    return {
      command: null,
      summary:
        "Inspect the managed config and hook paths, remove symlinks or hard links, then re-sync.",
    };
  }
  // Missing runtime proof has one bounded offline verification command for the user.
  if (HOOK_VERIFY_REPAIR_STATES.has(effectiveState.status)) {
    return {
      command: `${PINNED_GOAT_FLOW_INVOCATION} hooks verify ${quotedProjectPath} --agent ${agent.id} --scenario ${hookScenarioForHookId(spec.id)} --trusted-target`,
      summary:
        "After confirming the checkout is trusted, run the explicit configured-command scenarios; normal audit does not execute project hooks.",
    };
  }
  return {
    command: null,
    summary: "Every required hook link has current evidence.",
  };
}
