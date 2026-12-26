/**
 * Generates the portable managed-hook contract consumed by the standalone installer.
 *
 * Use `--write` after registry changes and `--check` in verification or release builds.
 * Every provider fragment comes from the TypeScript writer, so users receive the same registrations through Bash, the CLI, and the dashboard.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { getAgentProfiles } from "../src/cli/agents/registry.ts";
import {
  antigravityHookBootstrapSource,
  LEGACY_DENY_DANGEROUS_HOOK_IDS,
  LEGACY_DENY_DANGEROUS_SCRIPT_NAMES,
} from "../src/cli/server/agent-hook-command.ts";
import {
  deriveManagedHookDesiredState,
  writeAgentHookState,
} from "../src/cli/server/agent-hook-writer.ts";
import {
  listHookSpecs,
  REMOVED_HOOK_TOMBSTONES,
} from "../src/cli/server/hooks-registry.ts";

const PROJECT_ROOT = resolve(import.meta.dirname, "..");
const OUTPUT_PATH = join(
  PROJECT_ROOT,
  "workflow",
  "hooks",
  "agent-config",
  "managed-hook-desired-state.json",
);
const CONTRACT_SCHEMA = "goat-flow.managed-hook-desired-state.v1";

/**
 * Explain why setup cannot register an enabled hook, using the same wording the registrar shows users.
 *
 * The installer owns eligibility and borrows this text when an upgrade drops a registration.
 * test/unit/managed-hook-contract.test.ts compares each string with the registrar's output to catch wording drift.
 */
const HOOK_REGISTRATION_PREREQUISITES = {
  "post-turn-safety": {
    reason: "A non-Git workspace requires explicit post-turn scan roots.",
    remediation:
      "Configure valid scan roots or disable this hook before registering it.",
  },
};
const RETIRED_HOOK_IDS = [
  ...REMOVED_HOOK_TOMBSTONES.map((spec) => spec.id),
  ...LEGACY_DENY_DANGEROUS_HOOK_IDS,
];
const RETIRED_HOOK_SCRIPT_NAMES = [
  ...REMOVED_HOOK_TOMBSTONES.flatMap((spec) => spec.scriptFiles),
  ...LEGACY_DENY_DANGEROUS_SCRIPT_NAMES,
];

/**
 * Build the exact provider config one enabled hook contributes for a user.
 *
 * Use only under the disposable root so generated installer data comes from the public writer.
 * Side effects: creates directories and writes one JSON fixture below that disposable root.
 */
function buildEnabledHookConfig(temporaryProjectRoot, agentProfile, hookSpec) {
  const hookFixtureRoot = join(
    temporaryProjectRoot,
    `${agentProfile.id}-${hookSpec.id}`,
  );
  mkdirSync(hookFixtureRoot, { recursive: true });
  writeAgentHookState(hookFixtureRoot, agentProfile, hookSpec, true);
  const hookConfigPath = join(hookFixtureRoot, agentProfile.hookConfigFile);
  return JSON.parse(readFileSync(hookConfigPath, "utf-8"));
}

/** Return every provider id and exact script name setup owns for one hook. */
function hookCleanupContract(hookSpec) {
  return {
    hookIds: [
      hookSpec.id,
      ...(hookSpec.id === "deny-dangerous"
        ? LEGACY_DENY_DANGEROUS_HOOK_IDS
        : []),
    ],
    commandScriptNames: [
      hookSpec.primaryScript,
      ...(hookSpec.primaryScript.endsWith(".mjs")
        ? [hookSpec.primaryScript.replace(/\.mjs$/u, ".sh")]
        : []),
      ...(hookSpec.id === "deny-dangerous"
        ? LEGACY_DENY_DANGEROUS_SCRIPT_NAMES
        : []),
    ],
  };
}

/**
 * Derive a deterministic installer contract from the public writer used by the user's toggles and Sync.
 *
 * Exclude unsupported registrations and isolate each hook's fragment so one enabled choice cannot leak another hook's rows.
 * Invariant: writer JSON owns installer commands; this helper writes one temporary tree and removes it in finally.
 */
function buildManagedHookContract() {
  const temporaryProjectRoot = mkdtempSync(
    join(tmpdir(), "goat-flow-managed-hook-contract-"),
  );

  try {
    const hookSpecs = listHookSpecs();
    const managedScriptNames = [
      ...new Set(hookSpecs.flatMap((hookSpec) => hookSpec.scriptFiles)),
    ].sort();
    const agentContracts = {};

    // Every hook-capable provider receives its own config path and supported desired states.
    for (const agentProfile of getAgentProfiles()) {
      // A provider without a hook config has no installer registration surface to publish.
      if (!agentProfile.hookConfigFile) continue;
      const hookContracts = {};

      // Each supported hook is generated independently so its fragment cannot contain another hook.
      for (const hookSpec of hookSpecs) {
        const cleanup = hookCleanupContract(hookSpec);
        // Unsupported delivery still publishes cleanup ownership so upgrades remove an obsolete registration.
        if (hookSpec.unsupportedAgents?.[agentProfile.id]) {
          hookContracts[hookSpec.id] = {
            supported: false,
            cleanup,
          };
          continue;
        }
        const desiredState = deriveManagedHookDesiredState(
          agentProfile,
          hookSpec,
          true,
        );
        hookContracts[hookSpec.id] = {
          supported: true,
          cleanup,
          defaultEnabled: hookSpec.defaultEnabled,
          retainRegistrationWhenDisabled:
            deriveManagedHookDesiredState(agentProfile, hookSpec, false)
              .registrationTargets.length > 0,
          commandScriptNames: [
            hookSpec.primaryScript,
            ...(hookSpec.id === "deny-dangerous"
              ? LEGACY_DENY_DANGEROUS_SCRIPT_NAMES
              : []),
          ],
          managedScriptFiles: desiredState.managedScriptFiles,
          registrationTargets: desiredState.registrationTargets,
          config: buildEnabledHookConfig(
            temporaryProjectRoot,
            agentProfile,
            hookSpec,
          ),
          // Only a hook with a registration prerequisite ships the prose explaining a skipped registration.
          ...(HOOK_REGISTRATION_PREREQUISITES[hookSpec.id]
            ? {
                registrationPrerequisite:
                  HOOK_REGISTRATION_PREREQUISITES[hookSpec.id],
              }
            : {}),
        };
      }

      agentContracts[agentProfile.id] = {
        hookConfigFile: agentProfile.hookConfigFile,
        hooks: hookContracts,
      };
    }

    return {
      schema: CONTRACT_SCHEMA,
      managedScriptNames,
      retiredHookIds: RETIRED_HOOK_IDS,
      retiredHookScriptNames: RETIRED_HOOK_SCRIPT_NAMES,
      agents: agentContracts,
    };
  } finally {
    rmSync(temporaryProjectRoot, { recursive: true, force: true });
  }
}

/**
 * Render deterministic JSON for byte-for-byte artifact checks.
 * Use after registry changes so reviewers can see the exact standalone state users will receive.
 */
function renderManagedHookContract() {
  const formatted = JSON.stringify(buildManagedHookContract(), null, 2);
  // Keep short primitive lists together without hiding nested provider configuration.
  const compact = formatted.replace(
    /\[\n(?:[ \t]+(?:"(?:\\.|[^"\\])*"|true|false|null|-?\d+(?:\.\d+)?),?\n)+[ \t]*\]/gu,
    (arrayText) => {
      const inline = JSON.stringify(JSON.parse(arrayText));
      return inline.length <= 200 ? inline : arrayText;
    },
  );
  return `${compact}\n`;
}

/**
 * Run the read-only artifact check by default, or deliberately regenerate it with `--write`.
 *
 * Side effects: write mode replaces the contract and both Antigravity bootstrap copies; check mode writes nothing.
 * Missing, stale, or invalid checks set a failing process status so divergent installers cannot build.
 */
function main() {
  // No argument defaults to the read-only check used by normal verification.
  const requestedMode = process.argv[2] ?? "--check";
  const generatedContract = renderManagedHookContract();
  const bootstrap = antigravityHookBootstrapSource();
  const outputs = new Map([
    [OUTPUT_PATH, generatedContract],
    [
      join(PROJECT_ROOT, "workflow/hooks/antigravity-hook-bootstrap.cjs"),
      bootstrap,
    ],
    [
      join(PROJECT_ROOT, ".goat-flow/hooks/antigravity-hook-bootstrap.cjs"),
      bootstrap,
    ],
  ]);

  // Write mode is the deliberate maintenance action used after registry changes.
  if (requestedMode === "--write") {
    for (const [path, bytes] of outputs) {
      writeFileSync(path, bytes);
      process.stdout.write(`updated ${path}\n`);
    }
    return;
  }

  // Unknown modes are usage mistakes rather than contract drift.
  if (requestedMode !== "--check") {
    process.stderr.write(
      "Usage: generate-managed-hook-desired-state.mjs [--check|--write]\n",
    );
    process.exitCode = 2;
    return;
  }

  // A missing artifact leaves the installer contract or managed launch file unavailable.
  for (const [path, bytes] of outputs) {
    if (!existsSync(path)) {
      process.stderr.write(
        `Missing generated managed-hook artifact: ${path}\nRun this script with --write.\n`,
      );
      process.exitCode = 1;
      return;
    }

    const committedContract = readFileSync(path, "utf-8");
    // Different bytes mean TypeScript and standalone installation would show users different hook state.
    if (committedContract !== bytes) {
      process.stderr.write(
        `Generated managed-hook artifact is stale: ${path}\nRun this script with --write.\n`,
      );
      process.exitCode = 1;
      return;
    }
  }

  process.stdout.write(`managed-hook contract current: ${OUTPUT_PATH}\n`);
}

main();
