/**
 * Defines the hooks users can enable from the dashboard or CLI.
 *
 * Use when setup, sync, and audit need the same display name, script, event, and deadline.
 * Agent profiles describe where a hook can register. The registry's evidence informs the delivery status users see.
 */
import type { AgentId } from "../types.js";
import { readManifestJson } from "../manifest/manifest-json.js";
import type { ManifestJson } from "../manifest/types.js";
import { getTemplatePath } from "../paths.js";
import {
  HOOK_RESULT_SCHEMA,
  type HookEffectiveState,
  type HookProviderHostEvidence,
} from "../hook-contracts.js";

import { CLAUDE_TIMING_HOST_EVIDENCE } from "../hook-provider-claude.js";
import {
  CODEX_TIMING_HOST_EVIDENCE,
  HOOK_PROVIDER_HOST_EVIDENCE,
} from "../hook-provider-captures.js";

type HookEvent = "PreToolUse" | "PostToolUse" | "Stop";

// Use the raw manifest here. The composed manifest imports the audit checks that read this registry.
let hookOwnership: ManifestJson["file_ownership"];

/**
 * Resolve a managed hook through its installed name. The consumer corpus has a different package name.
 *
 * @param scriptName - registry path relative to the installed hooks directory
 * @returns absolute path to the template used by installation, Sync and selected-agent audit
 */
export function hookTemplatePath(scriptName: string): string {
  hookOwnership ??= readManifestJson().file_ownership;
  const source = hookOwnership?.[`.goat-flow/hooks/${scriptName}`]?.source;
  return getTemplatePath(source ?? `workflow/hooks/${scriptName}`);
}

/**
 * Names the result protocol, adapter, and deadline used by a registered hook.
 *
 * Use when setup writes a command users expect their coding agent to run.
 * Invariant: the launcher deadline stays below the host timeout.
 */
export interface HookDeliveryContract {
  resultProtocol: "legacy" | typeof HOOK_RESULT_SCHEMA;
  adapterVersion: string;
  launcherDeadlineMs: number;
}

/**
 * Names adapter evidence, reviewed host captures and the existing support gate.
 *
 * Use when UI and audit surfaces explain why delivery is not yet verified.
 * Invariant: fixture identity never upgrades itself into live provider proof.
 */
export interface HookProviderRegistryEvidence {
  identity: string;
  effectiveSupportGate: HookEffectiveState["status"];
  /**
   * Reviewed observations for this provider/event. They never select or advance the gate at runtime.
   *
   * `test/integration/hook-provider-captures.test.ts` requires a scenario-unverified gate to carry verified delivery from both captured hosts,
   * and an earlier-build gate to carry a delivered earlier receipt from every recorded host.
   */
  hostCaptures?: readonly HookProviderHostEvidence[];
}

/**
 * Defines one hook users can install, toggle, and inspect across supported agents.
 *
 * Use as the shared setup, dashboard, and audit registration contract.
 * Invariant: active hooks identify delivery; only removed-hook tombstones may omit it.
 */
export interface HookSpec extends Record<"togglable", boolean> {
  id: string;
  displayName: string;
  description: string;
  event: HookEvent;
  matcher: string;
  scriptFiles: string[];
  primaryScript: string;
  defaultEnabled: boolean;
  requiresConfirmDialog: boolean;
  /** Runner-side timeout agents register for this hook; omitted = agent default. */
  timeoutSec?: number;
  /** Internal result and launcher ceiling; omitted only for removed-hook tombstones. */
  deliveryContract?: HookDeliveryContract;
  /** Provider override used only where live proof approves a newer result path. */
  providerDeliveryContracts?: Partial<Record<AgentId, HookDeliveryContract>>;
  /** Deterministic contract identity; absence means the UI has no provider proof to show. */
  providerEvidence?: Partial<Record<AgentId, HookProviderRegistryEvidence>>;
  unsupportedAgents?: Partial<Record<AgentId, string>>;
}

const POLICY_DELIVERY_CONTRACT: HookDeliveryContract = {
  resultProtocol: "legacy",
  adapterVersion: "1",
  launcherDeadlineMs: 25_000, // Ceiling: leaves five seconds for the host to render failure.
};

const FEEDBACK_DELIVERY_CONTRACT: HookDeliveryContract = {
  resultProtocol: "legacy",
  adapterVersion: "1",
  launcherDeadlineMs: 75_000, // Ceiling: leaves fifteen seconds for the host to render feedback.
};

const GRUFF_DELIVERY_CONTRACT: HookDeliveryContract = {
  resultProtocol: HOOK_RESULT_SCHEMA,
  adapterVersion: "1",
  launcherDeadlineMs: 75_000, // Ceiling: includes Gruff's 60-second analyzer budget and host rendering.
};

const MANAGED_POST_TURN_DELIVERY_CONTRACT: HookDeliveryContract = {
  resultProtocol: HOOK_RESULT_SCHEMA,
  adapterVersion: "1",
  launcherDeadlineMs: 75_000, // Ceiling: leaves the host fifteen seconds to render Stop feedback.
};

// Every native hook uses this launcher and provider-response boundary.
const NATIVE_LAUNCH_RUNTIME_FILES = [
  "run-hook.mjs",
  "antigravity-hook-bootstrap.cjs",
  "hook-launch.mjs",
  "hook-output.mjs",
  "hook-supervisor.mjs",
  "process-tree.mjs",
  "hook-launch-runtime.mjs",
  "hook-provider-adapters.mjs",
  "hook-policy-state.cjs",
  "vendor/js-yaml.cjs",
];

// Both policy entrypoints load the same parser, rule modules and self-test corpus.
const POLICY_RUNTIME_FILES = [
  ...NATIVE_LAUNCH_RUNTIME_FILES,
  "gh-graphql-read.cjs",
  "vendor/graphql.cjs",
  "policy-corpus.mjs",
  "policy-evaluation.mjs",
  "policy-git.mjs",
  "policy-heredoc.mjs",
  "policy-input.mjs",
  "policy-prefixes.mjs",
  "policy-segments.mjs",
  "policy-substitutions.mjs",
  "policy-syntax.mjs",
  "policy-words.mjs",
  "deny-dangerous/git-command.mjs",
  "deny-dangerous/github-command.mjs",
  "deny-dangerous/patterns-paths.mjs",
  "deny-dangerous/patterns-shell.mjs",
  "deny-dangerous/patterns-writes.mjs",
  "deny-dangerous/corpus.json",
];

// A stale capture leaves delivery unverified for the current runtime, even if a user can install and register the hook.
// An earlier-build gate is the reviewed form of that state for a row whose every recorded host holds a delivered earlier receipt.
const HOOKS: HookSpec[] = [
  {
    id: "deny-dangerous",
    displayName: "Deny dangerous hook",
    description: "Block risky shell operations and direct secret-path access.",
    event: "PreToolUse",
    matcher: "Bash",
    scriptFiles: ["deny-dangerous.mjs", ...POLICY_RUNTIME_FILES],
    primaryScript: "deny-dangerous.mjs",
    togglable: true,
    defaultEnabled: true,
    requiresConfirmDialog: true,
    // Above the shared launcher's 25s policy deadline so Goat Flow can emit
    // its protocol-specific unavailable response before supported hosts stop it.
    timeoutSec: 30,
    deliveryContract: POLICY_DELIVERY_CONTRACT,
    providerEvidence: {
      claude: {
        identity: "hook-provider-adapter.v1:claude:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "claude" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
      codex: {
        identity: "hook-provider-adapter.v1:codex:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "codex" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
      antigravity: {
        identity: "hook-provider-adapter.v1:antigravity:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "antigravity" &&
            capture.providerEventName === "PreToolUse",
        ),
      },
      copilot: {
        identity: "hook-provider-adapter.v1:copilot:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "copilot" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
    },
  },
  {
    id: "deny-git-mutations",
    displayName: "Deny Git and GitHub writes",
    description:
      "When enabled, this guard blocks Git commits, publication, remote lock changes and destructive Git operations. It blocks GitHub writes except authorized gh issue comment and gh pr comment commands. For Codex GitHub connector calls it receives, it allows only reviewed reads and blocks comments.",
    event: "PreToolUse",
    matcher: "Bash",
    scriptFiles: ["deny-git-mutations.mjs", ...POLICY_RUNTIME_FILES],
    primaryScript: "deny-git-mutations.mjs",
    togglable: true,
    defaultEnabled: true,
    requiresConfirmDialog: true,
    // Above the shared launcher's 25s policy deadline so Goat Flow can emit
    // its protocol-specific unavailable response before supported hosts stop it.
    timeoutSec: 30,
    deliveryContract: POLICY_DELIVERY_CONTRACT,
    providerEvidence: {
      claude: {
        identity: "hook-provider-adapter.v1:claude:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "claude" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
      codex: {
        identity: "hook-provider-adapter.v1:codex:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "codex" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
      antigravity: {
        identity: "hook-provider-adapter.v1:antigravity:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "antigravity" &&
            capture.providerEventName === "PreToolUse",
        ),
      },
      copilot: {
        identity: "hook-provider-adapter.v1:copilot:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "copilot" &&
            capture.canonicalEvent === "pre-tool",
        ),
      },
    },
  },
  {
    id: "milestone-timing",
    displayName: "milestone timing",
    description:
      "Enabling reminders leaves the milestone choice to each session. Use goat-flow plans time select for Claude, Codex or Antigravity. A reminder never starts the clock.",
    event: "PreToolUse",
    matcher: "Read|Edit|Write|Glob|Grep|Bash",
    scriptFiles: [
      ...NATIVE_LAUNCH_RUNTIME_FILES,
      "milestone-timing.mjs",
      "milestone-timing-state.mjs",
    ],
    primaryScript: "milestone-timing.mjs",
    togglable: true,
    defaultEnabled: false,
    requiresConfirmDialog: false,
    deliveryContract: {
      resultProtocol: "legacy",
      adapterVersion: "1",
      launcherDeadlineMs: 5000,
    },
    providerEvidence: {
      claude: {
        identity: "hook-provider-adapter.v1:claude:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: CLAUDE_TIMING_HOST_EVIDENCE,
      },
      codex: {
        identity: "hook-provider-adapter.v1:codex:pre-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: CODEX_TIMING_HOST_EVIDENCE,
      },
      antigravity: {
        identity: "hook-provider-adapter.v1:antigravity:pre-invocation",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "antigravity" &&
            capture.providerEventName === "PreInvocation",
        ),
      },
    },
    unsupportedAgents: {
      copilot: "Copilot pre-tool timing delivery has not been qualified.",
    },
  },
  {
    id: "gruff-code-quality",
    displayName: "gruff code quality",
    description:
      "Check each edited source file with its nearest gruff-* config and return attributable line, symbol, file, and project feedback.",
    event: "PostToolUse",
    matcher: "Edit|Write|Bash",
    scriptFiles: [
      ...NATIVE_LAUNCH_RUNTIME_FILES,
      "gruff-code-quality.mjs",
      "gruff/analyzer.mjs",
      "gruff/antigravity.mjs",
      "gruff/feedback.mjs",
      "gruff/ranges.mjs",
      "gruff/scope.mjs",
    ],
    primaryScript: "gruff-code-quality.mjs",
    togglable: true,
    defaultEnabled: false,
    requiresConfirmDialog: false,
    // Give the hook time to report a 60-second analyzer timeout to the agent before the launcher stops it.
    timeoutSec: 90,
    deliveryContract: GRUFF_DELIVERY_CONTRACT,
    providerDeliveryContracts: {
      antigravity: { ...GRUFF_DELIVERY_CONTRACT, adapterVersion: "2" },
    },
    providerEvidence: {
      claude: {
        identity: "hook-provider-adapter.v1:claude:post-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "claude" &&
            capture.canonicalEvent === "post-tool",
        ),
      },
      codex: {
        identity: "hook-provider-adapter.v1:codex:post-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "codex" &&
            capture.canonicalEvent === "post-tool",
        ),
      },
      antigravity: {
        identity: "hook-provider-adapter.v2:antigravity:post-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "antigravity" &&
            capture.canonicalEvent === "post-tool",
        ),
      },
      copilot: {
        identity: "hook-provider-adapter.v1:copilot:post-tool",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "copilot" &&
            capture.canonicalEvent === "post-tool",
        ),
      },
    },
  },
  {
    id: "post-turn-safety",
    displayName: "Post-turn safety guard",
    description:
      "Scan changed content after an agent turn for built-in safety hazards such as obvious secrets, private keys, and merge conflict markers.",
    event: "Stop",
    matcher: "",
    scriptFiles: [
      ...NATIVE_LAUNCH_RUNTIME_FILES,
      "post-turn-safety.mjs",
      "post-turn/assignments.mjs",
      "post-turn/binary.mjs",
      "post-turn/context.mjs",
      "post-turn/controller.mjs",
      "post-turn/recovery.mjs",
      "post-turn/scanner.mjs",
    ],
    primaryScript: "post-turn-safety.mjs",
    togglable: true,
    defaultEnabled: true,
    requiresConfirmDialog: false,
    // Allow the script's 60s scan budget to finish and print "scan incomplete" before killing its wrapper.
    // A silent early kill would leave the user unaware that the scan covered only part of the project.
    timeoutSec: 90,
    deliveryContract: FEEDBACK_DELIVERY_CONTRACT,
    providerDeliveryContracts: {
      codex: MANAGED_POST_TURN_DELIVERY_CONTRACT,
      antigravity: MANAGED_POST_TURN_DELIVERY_CONTRACT,
    },
    providerEvidence: {
      claude: {
        identity: "hook-provider-adapter.v1:claude:turn-stop",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "claude" &&
            capture.canonicalEvent === "turn-stop",
        ),
      },
      codex: {
        identity: "hook-provider-adapter.v1:codex:turn-stop",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "codex" &&
            capture.canonicalEvent === "turn-stop",
        ),
      },
      antigravity: {
        identity: "hook-provider-adapter.v1:antigravity:turn-stop",
        effectiveSupportGate: "provider-capture-earlier-build",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "antigravity" &&
            capture.canonicalEvent === "turn-stop",
        ),
      },
      copilot: {
        identity: "hook-provider-adapter.v1:copilot:turn-stop",
        effectiveSupportGate: "provider-capture-absent",
        hostCaptures: HOOK_PROVIDER_HOST_EVIDENCE.filter(
          (capture) =>
            capture.provider === "copilot" &&
            capture.canonicalEvent === "turn-stop",
        ),
      },
    },
    unsupportedAgents: {
      copilot:
        "Copilot agentStop delivery is unverified and has no current Goat Flow registration adapter.",
    },
  },
];

const HOOKS_BY_IDENTIFIER = new Map(HOOKS.map((hook) => [hook.id, hook]));

/** Retired hook identities recognized only for tombstone cleanup and registration-history diffs, never returned by `listHookSpecs`. */
export const REMOVED_HOOK_TOMBSTONES: readonly HookSpec[] = [
  {
    id: "plan-checkbox-guard",
    displayName: "Removed plan checkbox guard",
    description:
      "Legacy cleanup tombstone for stale plan checkbox guard installs.",
    event: "Stop",
    matcher: "",
    scriptFiles: ["plan-checkbox-guard.sh"],
    primaryScript: "plan-checkbox-guard.sh",
    togglable: false,
    defaultEnabled: false,
    requiresConfirmDialog: false,
  },
];

/**
 * Give setup, audit and the Hooks page the reviewed support status for this provider and event.
 *
 * @param providerEvidence - registry proof for the provider and event under review
 * @returns the recorded status, which stays in force until the evidence is reviewed again
 */
export function currentHookProviderSupportGate(
  providerEvidence: HookProviderRegistryEvidence,
): HookEffectiveState["status"] {
  return providerEvidence.effectiveSupportGate;
}

/** Where and when one host's live capture showed a hook result reaching the agent. */
export interface HookEarlierDeliveryReceipt {
  host: HookProviderHostEvidence["host"];
  providerVersion: string;
  capturedAt: string;
}

/**
 * Show where the agent received a hook result on an earlier build.
 * Audit and the Hooks page need trusted evidence of supported delivery for every recorded host.
 *
 * @param providerEvidence - registry proof for the provider and event under review
 * @returns receipts in registry order, or null if there are no hosts or any host is on hold or lacks proof of delivery
 */
export function earlierBuildDelivery(
  providerEvidence: HookProviderRegistryEvidence,
): HookEarlierDeliveryReceipt[] | null {
  const receipts: HookEarlierDeliveryReceipt[] = [];
  // Check every recorded host before showing a delivery claim. Missing host data leaves the Hooks page without evidence.
  for (const row of providerEvidence.hostCaptures ?? []) {
    // A security hold withdraws that host's evidence even if an earlier build delivered the result.
    if (row.verification === "security-hold") return null;
    // A current capture proves at least as much as an earlier one, so either backs the claim for its host.
    const receipt = row.capture ?? row.historicalCapture;
    // A missing or untrusted receipt on one host prevents a delivery claim for the whole provider and event.
    if (
      receipt?.supportOutcome !== "supported" ||
      receipt.resultDelivery !== "delivered" ||
      receipt.trustState !== "trusted"
    )
      return null;
    receipts.push({
      host: row.host,
      providerVersion: receipt.providerVersion,
      capturedAt: receipt.capturedAt,
    });
  }
  // With no recorded hosts, there is no earlier delivery to show.
  return receipts.length > 0 ? receipts : null;
}

/**
 * List hook definitions without exposing the canonical array to UI sorting.
 * Use when setup or the dashboard needs every user-visible hook.
 *
 * @returns Hook definitions; never empty while Goat Flow ships managed hooks.
 */
export function listHookSpecs(): HookSpec[] {
  return [...HOOKS];
}

/**
 * Find one hook definition for a route, toggle, or setup request.
 * Use when unknown UI identifiers need a normal not-found result.
 *
 * @param hookIdentifier - requested id; empty or unknown text has no hook
 * @returns Matching hook, or null when the user selected an unknown id
 */
export function getHookSpec(hookIdentifier: string): HookSpec | null {
  // A missing match lets the UI show not found without turning user input into an exception.
  return HOOKS_BY_IDENTIFIER.get(hookIdentifier) ?? null;
}

/**
 * Check whether a hook id is safe for URLs and managed file keys.
 * Use before a user-supplied id reaches routing or storage.
 *
 * @param hookIdentifier - requested id; empty text is invalid
 * @returns True for lowercase kebab ids; false for empty or path-shaped text
 */
export function isValidHookIdShape(hookIdentifier: string): boolean {
  // Empty or path-shaped text cannot safely become a route or managed filename.
  return /^[a-z0-9][a-z0-9-]*$/u.test(hookIdentifier);
}
