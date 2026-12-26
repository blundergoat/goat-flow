/**
 * Build temporary projects for tests that check what users get after hook setup or Sync.
 *
 * Inspect the files on disk to see which agent settings survived and which launchers were installed.
 * Run Git and feed host payloads to the generated launchers to check the verdict the agent receives.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { prepareManagedInstallStateForApply } from "../../src/cli/managed-setup-preview.js";
import {
  createManagedInstallStateRow,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { applyHookState } from "../../src/cli/server/hook-registrar.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import {
  agentHookSpawnDescriptor,
  buildAgentHookDescriptor,
  commandEntryReferencesSpec,
  managedAgentHookDescriptor,
  type AgentHookHandlerDescriptor,
} from "../../src/cli/server/agent-hook-command.js";
import {
  getHookSpec,
  listHookSpecs,
  type HookSpec,
} from "../../src/cli/server/hooks-registry.js";
import type { AgentProfile } from "../../src/cli/types.js";

export const HOOK_IDENTIFIER = "deny-dangerous";

/**
 * Writes an earlier installation with an edited reminder and a verified helper in a disposable checkout.
 * Spawns the CLI and interrupts launcher replacement to check which registrations survive.
 *
 * @param root - disposable project directory
 * @param action - operation whose retry the caller will exercise
 * @returns assertions for the upgraded checkout, including the bytes that must survive
 */
export function seedRetiredReminder(
  root: string,
  action: "sync" | "install",
): () => void {
  runGit(root, ["init", "-q"]);
  writePostTurnCapableSurfaces(root);
  const config = join(root, ".goat-flow/config.yaml");
  writeFileSync(
    config,
    'version: "1.22.0"\nhooks:\n  milestone-timing:\n    enabled: true\n  gruff-code-quality:\n    enabled: false\n',
  );
  const script = ".goat-flow/hooks/milestone-timing.mjs";
  const helper = ".goat-flow/hooks/milestone-timing-state.mjs";
  const savedCommand = [
    ".goat-flow/hooks/run-hook.mjs",
    script,
    "timing-codex",
  ];
  const custom = { type: "command", command: "echo project-hook" };
  const providers = [
    ".claude/settings.json",
    ".codex/hooks.json",
    ".agents/hooks.json",
  ];
  for (const file of providers) {
    const provider =
      file === ".agents/hooks.json"
        ? "antigravity"
        : file === ".claude/settings.json"
          ? "claude"
          : "codex";
    const hook = {
      type: "command",
      command:
        "node " +
        savedCommand.join(" ").replace("timing-codex", "timing-" + provider),
    };
    const settings =
      file === ".agents/hooks.json"
        ? {
            "milestone-timing": { enabled: true, PreInvocation: [hook] },
            local: { enabled: true, PreInvocation: [custom] },
          }
        : {
            hooks: { PreToolUse: [{ matcher: "Bash", hooks: [hook, custom] }] },
          };
    writeFileSync(join(root, file), JSON.stringify(settings));
  }
  mkdirSync(join(root, ".goat-flow/hooks"), { recursive: true });
  writeFileSync(join(root, script), "// edited locally\n");
  writeFileSync(join(root, helper), "// original\n");
  writeManagedInstallStateV2(root, {
    schemaVersion: "goat-flow.install-state.v2",
    files: [script, helper].map((path) =>
      createManagedInstallStateRow({
        path,
        expectedSha256: createHash("sha256")
          .update("// original\n")
          .digest("hex"),
        provenance: { kind: "verified-install", goatFlowVersion: "1.22.0" },
      }),
    ),
    receipts: [],
  });
  prepareManagedInstallStateForApply(root);
  const state = join(root, ".goat-flow/state/milestone-timing");
  mkdirSync(state, { recursive: true });
  const session = "a".repeat(64);
  const selection = join(state, session + ".json");
  const marker = join(state, session + "-" + "b".repeat(64) + ".sent");
  const local = join(state, "local.json");
  for (const path of [selection, marker, local]) writeFileSync(path, "{}");
  const plan = join(root, ".goat-flow/plans/fixture");
  mkdirSync(plan, { recursive: true });
  const receipt = join(plan, "M01-saved.md");
  const saved =
    "# M01: Saved\n\n## Timing Receipt\n\n**Receipt state:** finalized\n";
  writeFileSync(receipt, saved);
  const preload = join(root, "interrupt.cjs");
  const destination = join(root, ".goat-flow/hooks/hook-launch.mjs");
  writeFileSync(
    preload,
    `const fs = require("node:fs");
const rename = fs.renameSync;
fs.renameSync = (from, to) => {
  if (to === ${JSON.stringify(destination)}) {
    fs.writeFileSync(${JSON.stringify(join(root, "interrupted"))}, "");
    throw new Error("interrupted launcher replacement");
  }
  return rename(from, to);
};
require("node:module").syncBuiltinESMExports();`,
  );
  const args =
    action === "sync"
      ? ["hooks", "sync", root]
      : ["install", root, "--agent", "codex"];
  const interrupted = spawnSync(
    process.execPath,
    ["--import", "tsx", "--require", preload, "src/cli/cli.ts", ...args],
    {
      encoding: "utf8",
      cwd: join(import.meta.dirname, "../.."),
      timeout: 30000,
    },
  );
  assert.ok(
    existsSync(join(root, "interrupted")),
    interrupted.stderr + interrupted.stdout,
  );
  assert.notEqual(interrupted.status, 0);
  for (const file of providers) {
    assert.doesNotMatch(
      readFileSync(join(root, file), "utf8"),
      /milestone-timing/u,
      file,
    );
  }
  // Replay the retained arguments with the incoming launcher and the user's edited script.
  const replay = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, "../../workflow/hooks/run-hook.mjs"),
      ...savedCommand.slice(1),
    ],
    { cwd: root, input: "{}", encoding: "utf8", timeout: 5000 },
  );
  assert.equal(replay.status, 0, replay.stderr);
  assert.equal(replay.stdout + replay.stderr, "");
  return () => {
    for (const file of providers) {
      const settings = readFileSync(join(root, file), "utf8");
      assert.ok(!settings.includes("milestone-timing"), file);
      assert.match(settings, /echo project-hook/u, file);
    }
    assert.doesNotMatch(readFileSync(config, "utf8"), /milestone-timing/u);
    assert.equal(
      readFileSync(join(root, script), "utf8"),
      "// edited locally\n",
    );
    assert.equal(existsSync(join(root, helper)), false);
    assert.equal(existsSync(selection), false);
    assert.equal(existsSync(marker), false);
    assert.equal(readFileSync(local, "utf8"), "{}");
    assert.equal(readFileSync(receipt, "utf8"), saved);
  };
}
export const CLAUDE_SAFE_PAYLOAD =
  '{"tool_name":"Bash","tool_input":{"command":"echo safe"}}';
export const CLAUDE_DANGEROUS_PAYLOAD =
  '{"tool_name":"Bash","tool_input":{"command":"rm -rf /"}}';

/** Exact enabled targets for every provider/hook pair the registry currently supports. */
export const SUPPORTED_PROVIDER_HOOK_CASES = [
  {
    agent: PROFILES.claude,
    hookId: "deny-git-mutations",
    registrationTargets: [
      { event: "PreToolUse", matcher: "Bash|PowerShell|Monitor" },
    ],
  },
  {
    agent: PROFILES.codex,
    hookId: "deny-git-mutations",
    registrationTargets: [
      { event: "PreToolUse", matcher: "^Bash$|^mcp__codex_apps__github_.*$" },
    ],
  },
  {
    agent: PROFILES.antigravity,
    hookId: "deny-git-mutations",
    registrationTargets: [{ event: "PreToolUse", matcher: "run_command" }],
  },
  {
    agent: PROFILES.copilot,
    hookId: "deny-git-mutations",
    registrationTargets: [{ event: "preToolUse", matcher: null }],
  },
  {
    agent: PROFILES.claude,
    hookId: "deny-dangerous",
    registrationTargets: [
      { event: "PreToolUse", matcher: "Bash|PowerShell|Monitor" },
    ],
  },
  {
    agent: PROFILES.claude,
    hookId: "gruff-code-quality",
    registrationTargets: [
      { event: "PostToolUse", matcher: "Edit" },
      { event: "PostToolUse", matcher: "Write" },
      { event: "PostToolUse", matcher: "Bash" },
    ],
  },
  {
    agent: PROFILES.claude,
    hookId: "post-turn-safety",
    registrationTargets: [{ event: "Stop", matcher: null }],
  },
  {
    agent: PROFILES.codex,
    hookId: "deny-dangerous",
    registrationTargets: [{ event: "PreToolUse", matcher: "Bash" }],
  },
  {
    agent: PROFILES.codex,
    hookId: "gruff-code-quality",
    registrationTargets: [{ event: "PostToolUse", matcher: "^apply_patch$" }],
  },
  {
    agent: PROFILES.codex,
    hookId: "post-turn-safety",
    registrationTargets: [{ event: "Stop", matcher: null }],
  },
  {
    agent: PROFILES.antigravity,
    hookId: "gruff-code-quality",
    registrationTargets: [
      {
        event: "PostToolUse",
        matcher:
          "edit_file|write_file|write_to_file|replace_file_content|multi_replace_file_content",
      },
      { event: "PreInvocation", matcher: null },
    ],
  },
  {
    agent: PROFILES.antigravity,
    hookId: "post-turn-safety",
    registrationTargets: [{ event: "Stop", matcher: null }],
  },
  {
    agent: PROFILES.antigravity,
    hookId: "deny-dangerous",
    registrationTargets: [
      {
        event: "PreToolUse",
        matcher:
          "run_command|view_file|read_file|write_file|edit_file|grep_search|write_to_file|replace_file_content|multi_replace_file_content",
      },
    ],
  },
  {
    agent: PROFILES.copilot,
    hookId: "deny-dangerous",
    registrationTargets: [{ event: "preToolUse", matcher: null }],
  },
  {
    agent: PROFILES.copilot,
    hookId: "gruff-code-quality",
    registrationTargets: [{ event: "postToolUse", matcher: null }],
  },
] as const;

/**
 * Count the physical command rows one hook owns anywhere in a provider config.
 * Use so convergence proof counts rows instead of trusting installed state alone.
 *
 * @param configValue - parsed config value; null and primitives contain no rows
 * @param hookSpec - managed hook whose owned rows are counted
 * @returns owned direct command rows; zero means the hook is not registered
 */
export function countOwnedCommandRows(
  configValue: unknown,
  hookSpec: HookSpec,
): number {
  // Arrays represent event groups or nested command lists in agent settings.
  if (Array.isArray(configValue)) {
    return configValue.reduce<number>(
      (rowCount, nestedValue) =>
        rowCount + countOwnedCommandRows(nestedValue, hookSpec),
      0,
    );
  }
  // Null and primitive values cannot contain a runnable command.
  if (configValue === null || typeof configValue !== "object") return 0;
  const directOwnedRow = commandEntryReferencesSpec(configValue, hookSpec)
    ? 1
    : 0;
  return (
    directOwnedRow +
    Object.values(configValue).reduce<number>(
      (rowCount, nestedValue) =>
        rowCount + countOwnedCommandRows(nestedValue, hookSpec),
      0,
    )
  );
}

export const HOOK_TIMEOUT_MODES = [
  { mode: "policy", status: 2, stream: "stderr", pattern: /BLOCKED:/u },
  { mode: "antigravity", status: 0, stream: "stdout", pattern: /decision/u },
  {
    mode: "copilot",
    status: 0,
    stream: "stdout",
    pattern: /permissionDecision/u,
  },
  { mode: "gruff", status: 0, stream: "stderr", pattern: /skipped/u },
  {
    mode: "post-turn",
    status: 2,
    stream: "stderr",
    pattern: /post-turn-safety/u,
  },
] as const;

export const GENERATED_AGENT_SURFACES = [
  ".claude/settings.json",
  ".goat-flow/hooks/run-hook.mjs",
  ".goat-flow/hooks/deny-dangerous.mjs",
  ".codex/hooks.json",
  ".goat-flow/hooks/deny-dangerous.mjs",
  ".agents/hooks.json",
  ".goat-flow/hooks/deny-dangerous.mjs",
  ".github/hooks/hooks.json",
  ".goat-flow/hooks/deny-dangerous.mjs",
  ".goat-flow/hooks/deny-dangerous/patterns-shell.mjs",
  ".goat-flow/hooks/deny-dangerous/patterns-paths.mjs",
  ".goat-flow/hooks/deny-dangerous/patterns-writes.mjs",
  ".goat-flow/hooks/policy-corpus.mjs",
];

/**
 * Collect runnable commands from one nested agent config for shared registration checks.
 * Use after hook writes so every supported JSON shape gets the same assertions.
 */
function collectInstalledHookCommandEntries(
  configValue: unknown,
  installedCommandEntries: Array<Record<string, unknown>>,
): void {
  // Hook groups are arrays, so every nested item may contain a user-visible command.
  if (Array.isArray(configValue)) {
    // Preserve every entry because one managed hook may register more than one command.
    for (const nestedConfigValue of configValue) {
      collectInstalledHookCommandEntries(
        nestedConfigValue,
        installedCommandEntries,
      );
    }
    return;
  }
  // Null and primitive settings cannot contain a runnable hook command for the user.
  if (configValue === null || typeof configValue !== "object") return;
  const configEntry = configValue as Record<string, unknown>;
  // Any supported command field marks this object as an executable registration.
  if (
    typeof configEntry.command === "string" ||
    typeof configEntry.commandWindows === "string" ||
    typeof configEntry.bash === "string" ||
    typeof configEntry.powershell === "string"
  ) {
    installedCommandEntries.push(configEntry);
  }
  // Matcher and lifecycle wrappers may contain further commands the user will run.
  for (const nestedConfigValue of Object.values(configEntry)) {
    collectInstalledHookCommandEntries(
      nestedConfigValue,
      installedCommandEntries,
    );
  }
}

/** Flatten one installed entry's runnable text: command fields plus string argv elements. */
function installedEntryRunnableText(
  commandEntry: Record<string, unknown>,
): string {
  // Structured entries carry their response program and operands in args, not the command.
  const argumentOperands = Array.isArray(commandEntry.args)
    ? commandEntry.args.filter(
        (argumentValue): argumentValue is string =>
          typeof argumentValue === "string",
      )
    : [];
  return [
    commandEntry.command,
    commandEntry.commandWindows,
    commandEntry.bash,
    commandEntry.powershell,
  ]
    .filter(
      (commandValue): commandValue is string =>
        typeof commandValue === "string",
    )
    .concat(argumentOperands)
    .join("\n");
}

/** Select installed command entries that run one managed hook; empty means no launcher exists. */
function installedEntriesForHook(
  installedCommandEntries: Array<Record<string, unknown>>,
  hookSpec: HookSpec,
): Array<Record<string, unknown>> {
  return installedCommandEntries.filter((commandEntry) =>
    installedEntryRunnableText(commandEntry).includes(hookSpec.primaryScript),
  );
}

/** Assert one installed entry matches the complete handler and deadline the user should receive. */
function assertManagedHookRegistration(
  agentProfile: AgentProfile,
  hookSpec: HookSpec,
  commandEntry: Record<string, unknown>,
  expectedDescriptor: AgentHookHandlerDescriptor,
): void {
  // Copilot users need the JSON-quoted launcher under Bash and the literal PowerShell override on Windows.
  if (agentProfile.id === "copilot") {
    // Copilot needs a shell command in its settings. Comparing fields from another handler format would hide a broken registration.
    if (expectedDescriptor.form !== "shell") {
      assert.fail("Copilot registers a shell handler");
    }
    assert.equal(typeof expectedDescriptor.commandWindows, "string");
    assert.equal(commandEntry.bash, expectedDescriptor.command);
    assert.equal(commandEntry.powershell, expectedDescriptor.commandWindows);
    assert.equal(commandEntry.timeoutSec, hookSpec.timeoutSec);
    return;
  }
  // Approved argv handlers must match the complete descriptor object, not a substring.
  if (expectedDescriptor.form === "argv") {
    assert.equal(commandEntry.command, expectedDescriptor.command);
    assert.deepEqual(commandEntry.args, expectedDescriptor.args);
    assert.equal(commandEntry.bash, expectedDescriptor.bash);
    assert.equal(commandEntry.powershell, expectedDescriptor.powershell);
  } else {
    assert.equal(commandEntry.command, expectedDescriptor.command);
    assert.equal(
      commandEntry.commandWindows,
      expectedDescriptor.commandWindows,
    );
    assert.equal(commandEntry.args, undefined);
  }
  // Codex uses the proven 90-second host deadline only for approved feedback and Stop lifecycles.
  if (agentProfile.id === "codex") {
    const codexOwnsHostTimeout =
      hookSpec.id === "gruff-code-quality" ||
      hookSpec.id === "post-turn-safety";
    assert.equal(
      commandEntry.timeout,
      codexOwnsHostTimeout ? hookSpec.timeoutSec : undefined,
    );
    return;
  }
  // Antigravity gives hooks without an explicit deadline 30 seconds. Other agents can leave the timeout unset.
  assert.equal(
    commandEntry.timeout,
    agentProfile.id === "antigravity"
      ? (hookSpec.timeoutSec ?? 30)
      : hookSpec.timeoutSec,
  );
}

/** Assert launcher failure uses the response format this agent's user sees. */
function assertHookUnavailableResponse(
  agentProfile: AgentProfile,
  hookSpec: HookSpec,
  installedCommand: string,
): void {
  // Every Antigravity entry launches the same file, which selects the failure channel from the mode.
  if (agentProfile.id === "antigravity") {
    assert.match(
      installedCommand,
      /^node \.\.\/\.goat-flow\/hooks\/antigravity-hook-bootstrap\.cjs /u,
    );
    const bootstrap = readFileSync(
      join(
        import.meta.dirname,
        "../../workflow/hooks/antigravity-hook-bootstrap.cjs",
      ),
      "utf8",
    );
    const markers: Record<string, RegExp> = {
      "gruff-code-quality": /antigravity:gruff:/u,
      "post-turn-safety": /post-turn-safety: hook unavailable/u,
    };
    // When no hook-specific marker applies, check that the fallback launcher still refuses the action.
    assert.match(bootstrap, markers[hookSpec.id] ?? /decision:'deny'/u);
    return;
  }
  // Quality-hook startup failures remain advisory instead of blocking the user's edit.
  if (hookSpec.id === "gruff-code-quality") {
    assert.match(installedCommand, /gruff-code-quality: hook unavailable/u);
    return;
  }
  // Stop-hook startup failures block completion with their own visible category.
  if (hookSpec.id === "post-turn-safety") {
    assert.match(installedCommand, /post-turn-safety: hook unavailable/u);
    return;
  }
  // Copilot users receive its permission-decision response object.
  if (agentProfile.id === "copilot") {
    assert.match(installedCommand, /permissionDecision:'deny'/u);
    return;
  }
  assert.match(installedCommand, /BLOCKED: Policy hook unavailable/u);
}

/** Keep Antigravity's startup response checks attached to the managed file its registration names. */
export function assertAntigravityPolicyStartupCopy(registration: string): void {
  assert.match(registration, /antigravity-hook-bootstrap\.cjs/u);
  const bootstrap = readFileSync(
    join(
      import.meta.dirname,
      "../../workflow/hooks/antigravity-hook-bootstrap.cjs",
    ),
    "utf8",
  );
  assert.match(bootstrap, /Policy hook unavailable:/u);
  assert.match(bootstrap, /managed root unavailable/u);
  assert.doesNotMatch(registration, /gruff-code-quality/u);
  assert.doesNotMatch(registration, /Guard.*git repository root/u);
  assert.match(registration, /"timeout": 30/u);
}

/**
 * Verify one agent receives every supported launcher, deadline, and response format.
 *
 * @param agentProfile - agent under test. A missing config path fails the check because there is no registration to inspect.
 * @param targetProjectPath - non-empty isolated project where the user-facing config is written
 * @returns the number of installed commands, or zero if this agent has no runnable hooks
 */
export function verifyAgentHookRegistrationMatrix(
  agentProfile: AgentProfile,
  targetProjectPath: string,
): number {
  // Install every hook this agent can expose to the user.
  for (const hookSpec of listHookSpecs()) {
    // Unsupported lifecycles stay absent instead of creating a broken user toggle.
    if (hookSpec.unsupportedAgents?.[agentProfile.id]) continue;
    writeAgentHookState(targetProjectPath, agentProfile, hookSpec, true);
  }

  // Without a config path, this agent cannot expose the registrations under test.
  assert.ok(agentProfile.hookConfigFile);
  const installedAgentConfig = JSON.parse(
    readFileSync(join(targetProjectPath, agentProfile.hookConfigFile), "utf-8"),
  ) as unknown;
  const installedCommandEntries: Array<Record<string, unknown>> = [];
  collectInstalledHookCommandEntries(
    installedAgentConfig,
    installedCommandEntries,
  );

  // Recheck every supported hook against the exact registration setup promises the user.
  for (const hookSpec of listHookSpecs()) {
    // Unsupported hooks are intentionally absent and have no registration to compare.
    if (hookSpec.unsupportedAgents?.[agentProfile.id]) continue;
    // An agent without a custom hook folder uses the project's shared installation.
    const expectedDescriptor = buildAgentHookDescriptor(
      agentProfile.id,
      agentProfile.hooksDir ?? ".goat-flow/hooks",
      hookSpec,
    );
    const matchingCommandEntries = installedEntriesForHook(
      installedCommandEntries,
      hookSpec,
    );
    assert.ok(
      matchingCommandEntries.length > 0,
      `${agentProfile.id} missing ${hookSpec.id} registration`,
    );
    // Multiple host fields must preserve the same managed handler and response contract.
    for (const commandEntry of matchingCommandEntries) {
      assertManagedHookRegistration(
        agentProfile,
        hookSpec,
        commandEntry,
        expectedDescriptor,
      );
      // Empty runnable text means this registration cannot start a user-visible hook.
      assertHookUnavailableResponse(
        agentProfile,
        hookSpec,
        installedEntryRunnableText(commandEntry),
      );
    }
  }
  return installedCommandEntries.length;
}

/**
 * Verify every provider's deny descriptor matches the standalone install contract.
 * Use from the registrar suite so shell, argv, and Windows spawn shapes stay one assertion boundary.
 *
 * @returns no value; an assertion identifies the provider contract that drifted
 */
export function assertProviderDenyDescriptorsMatchInstallerContract(): void {
  const denySpec = getHookSpec(HOOK_IDENTIFIER);
  assert.ok(denySpec);
  const contract = JSON.parse(
    readFileSync(
      join(
        import.meta.dirname,
        "..",
        "..",
        "workflow",
        "hooks",
        "agent-config",
        "managed-hook-desired-state.json",
      ),
      "utf-8",
    ),
  ) as {
    agents: Record<
      string,
      { hooks: Record<string, { config: Record<string, never> }> }
    >;
  };
  /** Read one provider's deny config so every descriptor comparison uses the same generated contract. */
  const denyContractConfig = (agentId: string): Record<string, never> =>
    contract.agents[agentId]!.hooks[HOOK_IDENTIFIER]!.config;

  // Codex keeps its deferred command bytes and adds the approved Windows override.
  const codexDescriptor = managedAgentHookDescriptor(PROFILES.codex, denySpec);
  // Keep the shell form that Codex reads from the user's registration.
  if (codexDescriptor.form !== "shell") {
    assert.fail("Codex must retain a shell registration");
  }
  const codexContractRow = (
    denyContractConfig("codex") as {
      hooks: {
        PreToolUse: Array<{
          hooks: Array<{ command: string; commandWindows: string }>;
        }>;
      };
    }
  ).hooks.PreToolUse[0]!.hooks[0]!;
  assert.equal(codexContractRow.command, codexDescriptor.command);
  assert.equal(codexContractRow.commandWindows, codexDescriptor.commandWindows);
  const nativeReplay = agentHookSpawnDescriptor(codexDescriptor, "linux");
  assert.equal(nativeReplay.command, "node");
  assert.equal(nativeReplay.args[0], "-e");
  assert.equal(nativeReplay.args[2], ".goat-flow/hooks/deny-dangerous.mjs");
  assert.equal(nativeReplay.args[6], ".goat-flow/hooks/run-hook.mjs");
  assert.deepEqual(agentHookSpawnDescriptor(codexDescriptor, "win32"), {
    command: "powershell.exe",
    args: [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      codexDescriptor.commandWindows,
    ],
  });

  // Antigravity retains its one deferred command string byte-for-byte.
  const antigravityDescriptor = managedAgentHookDescriptor(
    PROFILES.antigravity,
    denySpec,
  );
  // Antigravity still relies on a shell command to start the installed hook.
  if (antigravityDescriptor.form !== "shell") {
    assert.fail("Antigravity stays on its deferred shell registration");
  }
  const antigravityContractRow = (
    denyContractConfig("antigravity") as {
      "deny-dangerous": {
        PreToolUse: Array<{ hooks: Array<{ command: string }> }>;
      };
    }
  )[HOOK_IDENTIFIER].PreToolUse[0]!.hooks[0]!;
  assert.equal(antigravityContractRow.command, antigravityDescriptor.command);

  // Copilot keeps the deferred command for Bash and the literal PowerShell override for Windows.
  const copilotDescriptor = managedAgentHookDescriptor(
    PROFILES.copilot,
    denySpec,
  );
  // Copilot needs the shell launcher even when another agent can invoke the same hook directly.
  if (copilotDescriptor.form !== "shell") {
    assert.fail("Copilot stays on its deferred shell registration");
  }
  const copilotContractRow = (
    denyContractConfig("copilot") as {
      hooks: {
        preToolUse: Array<{ bash: string; powershell: string }>;
      };
    }
  ).hooks.preToolUse[0]!;
  assert.equal(typeof copilotDescriptor.commandWindows, "string");
  assert.equal(copilotContractRow.bash, copilotDescriptor.command);
  assert.equal(copilotContractRow.powershell, copilotDescriptor.commandWindows);

  // Claude's approved handler remains the provider-native argv form.
  const claudeDescriptor = managedAgentHookDescriptor(
    PROFILES.claude,
    denySpec,
  );
  // Claude must receive separate arguments so its approved handler preserves each value as supplied.
  if (claudeDescriptor.form !== "argv") {
    assert.fail("Claude must register the approved argv handler");
  }
  const claudeContractRow = (
    denyContractConfig("claude") as {
      hooks: {
        PreToolUse: Array<{
          hooks: Array<{
            command: string;
            args: string[];
            bash: string;
            powershell: string;
          }>;
        }>;
      };
    }
  ).hooks.PreToolUse[0]!.hooks[0]!;
  assert.equal(claudeContractRow.command, claudeDescriptor.command);
  assert.deepEqual(claudeContractRow.args, claudeDescriptor.args);
  assert.equal(claudeContractRow.bash, claudeDescriptor.bash);
  assert.equal(claudeContractRow.powershell, claudeDescriptor.powershell);
}

/** Writes a cleaned temporary target project for hook-registrar assertions.
 *
 * @param scenario - the case body, given the project root; the directory is removed afterwards even on throw
 * @throws the scenario's own error, or a removal error other than a Windows EBUSY that clears within five attempts
 */
export function withTempProject(scenario: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-hook-registrar-"));
  try {
    scenario(root);
  } finally {
    // Node 20.12.0 skips rmSync's retries when the initial rmdir reports EBUSY.
    for (let attempt = 0; ; attempt++) {
      try {
        rmSync(root, {
          force: true,
          recursive: true,
          maxRetries: process.platform === "win32" ? 5 : 0,
          retryDelay: 100,
        });
        break;
      } catch (error) {
        // Windows can briefly hold a directory after a launcher exits. Retry a busy folder only, then surface any persistent failure.
        if (
          process.platform !== "win32" ||
          (error as NodeJS.ErrnoException).code !== "EBUSY" ||
          attempt === 5
        ) {
          throw error;
        }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
      }
    }
  }
}

/** Check fixture-relative generated hook paths.
 *
 * @param root - fixture project root
 * @param path - repo-relative path under the fixture root
 * @returns whether the path exists under the fixture root
 */
export function pathExists(root: string, path: string): boolean {
  return existsSync(join(root, path));
}

/** Check that a hook toggle leaves unrelated agent settings and launchers absent.
 *
 * @param root - fixture project root
 * @param paths - files that must stay absent, checked up to the first mismatch. An empty list checks nothing.
 */
export function assertMissing(root: string, paths: string[]): void {
  // Identify the first file the toggle created or left behind unexpectedly.
  for (const path of paths) {
    assert.equal(pathExists(root, path), false, `${path} should be absent`);
  }
}

/** Check that Sync installed the files this agent needs to run its hooks.
 *
 * @param root - fixture project root
 * @param paths - required files, checked up to the first missing path. An empty list checks nothing.
 */
export function assertPresent(root: string, paths: string[]): void {
  // Check every required file so setup failures identify the missing part of the installation.
  for (const path of paths) {
    assert.equal(pathExists(root, path), true, `${path} should exist`);
  }
}

/** Spawns a git command in a fixture project and fails with stdout/stderr context.
 *
 * @param cwd - working directory the process runs in
 * @param args - git arguments verbatim
 * @returns trimmed stdout; a non-zero exit fails the test with both streams attached
 */
export function runGit(cwd: string, args: string[]): string {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  assert.equal(
    result.status,
    0,
    `git ${args.join(" ")} failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  return result.stdout.trim();
}

/** Create one commit so git worktree/submodule fixtures have a real HEAD.
 *
 * @param root - fixture project root
 * @param message - commit message; identity is pinned so fixtures commit anywhere
 */
export function commitAll(root: string, message: string): void {
  runGit(root, ["add", "."]);
  runGit(root, [
    "-c",
    "user.name=goat-flow-test",
    "-c",
    "user.email=goat-flow-test@example.invalid",
    "commit",
    "-m",
    message,
  ]);
}

/** Exec-form Claude handler as registered: one executable plus its exact argv. */
export interface ClaudeReplayHandler {
  command: string;
  args: string[];
}

/** Read the generated Claude dangerous-policy handler by entrypoint; its sibling may be registered first.
 * The registrar wrote this fixture, so a missing row fails the test naturally.
 *
 * @param root - fixture project root
 * @returns the registered exec-form handler, proving one structured row was written
 */
export function readClaudeDenyLauncher(root: string): ClaudeReplayHandler {
  const settings = JSON.parse(
    readFileSync(join(root, ".claude", "settings.json"), "utf-8"),
  ) as {
    hooks: {
      PreToolUse: Array<{
        hooks: Array<{ command?: string; args?: string[] }>;
      }>;
    };
  };
  const registeredHook = settings.hooks.PreToolUse.flatMap(
    (group) => group.hooks,
  ).find((entry) =>
    entry.args?.some((arg) => arg.endsWith("/deny-dangerous.mjs")),
  );
  assert.ok(registeredHook);
  assert.equal(typeof registeredHook.command, "string");
  assert.ok(
    Array.isArray(registeredHook.args),
    "Claude registration should carry a structured args tuple",
  );
  return {
    command: registeredHook.command as string,
    args: registeredHook.args as string[],
  };
}

/** Shell-form Codex handler containing the default command and its required Windows override. */
export interface CodexReplayHandler {
  command: string;
  commandWindows: string;
}

/** Read the generated Codex dangerous-policy launcher by entrypoint; registration order is not identity.
 *
 * @param root - fixture project root
 * @returns both generated Codex launcher commands, proving the platform override was written
 */
export function readCodexDenyLauncher(root: string): CodexReplayHandler {
  const settings = readCodexHookConfig(root) as {
    hooks?: {
      PreToolUse?: Array<{
        hooks?: Array<{ command?: string; commandWindows?: string }>;
      }>;
    };
  };
  // An empty group contributes no registrations. The required launcher must still appear in another group.
  const registeredHook = settings.hooks?.PreToolUse?.flatMap(
    (group) => group.hooks ?? [],
  ).find((entry) => entry.command?.includes("deny-dangerous.mjs"));
  assert.equal(typeof registeredHook?.command, "string");
  assert.equal(typeof registeredHook?.commandWindows, "string");
  return {
    command: registeredHook.command,
    commandWindows: registeredHook.commandWindows,
  };
}

/** Read generated Codex hook config for event-key assertions.
 *
 * @param root - fixture project root
 * @returns parsed .codex/hooks.json content
 */
export function readCodexHookConfig(root: string): unknown {
  return JSON.parse(
    readFileSync(join(root, ".codex", "hooks.json"), "utf-8"),
  ) as unknown;
}

/** Assert generated Codex output stays within goat-flow's current supported surface.
 *
 * @param root - fixture project root
 */
export function assertCodexPreToolUseOnly(root: string): void {
  const hooksJson = readFileSync(join(root, ".codex", "hooks.json"), "utf-8");
  const config = JSON.parse(hooksJson) as {
    hooks?: Record<string, unknown>;
  };
  assert.ok(
    Array.isArray(config.hooks?.PreToolUse),
    "Codex should retain PreToolUse hooks",
  );
  // Missing hooks yield no event names, which must fail the check for the required PreToolUse registration.
  assert.deepEqual(
    Object.keys(config.hooks ?? {}),
    ["PreToolUse"],
    `Codex goat-flow output should be PreToolUse-only; got ${hooksJson}`,
  );
  assert.match(hooksJson, /deny-dangerous\.mjs/u);
  assert.doesNotMatch(hooksJson, /PostToolUse/u);
  assert.doesNotMatch(hooksJson, /Stop/u);
  assert.doesNotMatch(hooksJson, /gruff-code-quality\.mjs/u);
  assert.doesNotMatch(hooksJson, /post-turn-safety\.mjs/u);
}

/** Writes Claude settings in the test project and returns the installed handler for replay.
 *
 * @param root - fixture project root
 * @returns the registered exec-form handler, ready for literal replay
 */
export function installClaudeDenyHook(root: string): ClaudeReplayHandler {
  mkdirSync(join(root, ".claude"), { recursive: true });
  writeFileSync(join(root, ".claude", "settings.json"), "{}\n");
  applyHookState(HOOK_IDENTIFIER, true, root);
  return readClaudeDenyLauncher(root);
}

/** Writes a Codex deny hook into the fixture without requiring the root to be a Git repository.
 *
 * @param root - fixture project root
 * @returns generated Codex handler, ready for platform-selected execution
 */
export function installCodexDenyHook(root: string): CodexReplayHandler {
  mkdirSync(join(root, ".codex"), { recursive: true });
  writeFileSync(join(root, ".codex", "config.toml"), "\n");
  applyHookState(HOOK_IDENTIFIER, true, root);
  return readCodexDenyLauncher(root);
}

/** Return whether an unknown thrown value carries one exact Node-style error code. */
function errorHasCode(error: unknown, code: string): boolean {
  return error instanceof Error && Reflect.get(error, "code") === code;
}

/**
 * Create one symlink fixture, skipping when the host refuses unprivileged links.
 * The registrar under test is platform-independent; only the fixture is unreachable.
 *
 * @param testContext - active test context used to register a host-specific skip
 * @param target - filesystem path the link points to
 * @param link - filesystem path where the link is created
 * @param type - optional Node symlink type
 * @returns true when the fixture exists; false when `EPERM` caused a skip
 * @throws any fixture error other than `EPERM`
 */
export function symlinkOrSkip(
  testContext: TestContext,
  target: string,
  link: string,
  type?: "dir" | "file" | "junction",
): boolean {
  try {
    symlinkSync(target, link, type);
    return true;
  } catch (error) {
    // Windows can deny symlink creation without Developer Mode. Skip that host limitation and surface other setup errors.
    if (errorHasCode(error, "EPERM")) {
      testContext.skip(
        "Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)",
      );
      return false;
    }
    throw error;
  }
}

/** Corrupt one trusted launcher surface while retaining enough trace to select the candidate. */
export const MANAGED_SHAPE_MUTATIONS: Array<{
  name: string;
  skipOnEperm?: boolean;
  mutate: (root: string) => void;
}> = [
  {
    name: "malformed registration",
    mutate: (root) => writeFileSync(join(root, ".codex", "hooks.json"), "{"),
  },
  {
    name: "registration without requested operands",
    mutate: (root) =>
      writeFileSync(
        join(root, ".codex", "hooks.json"),
        '{"hooks":{"PreToolUse":[{"command":"custom-tool"}]}}\n',
      ),
  },
  {
    name: "missing registration",
    mutate: (root) => rmSync(join(root, ".codex", "hooks.json")),
  },
  {
    name: "non-regular registration",
    mutate: (root) => {
      const registration = join(root, ".codex", "hooks.json");
      rmSync(registration);
      mkdirSync(registration);
    },
  },
  {
    name: "symlinked registration",
    skipOnEperm: true,
    mutate: (root) => {
      const registration = join(root, ".codex", "hooks.json");
      const target = join(root, "registration-target.json");
      writeFileSync(target, readFileSync(registration));
      rmSync(registration);
      symlinkSync(target, registration);
    },
  },
  {
    name: "hard-linked registration",
    skipOnEperm: true,
    mutate: (root) =>
      linkSync(
        join(root, ".codex", "hooks.json"),
        join(root, "registration-second-name.json"),
      ),
  },
  {
    name: "symlinked launcher",
    skipOnEperm: true,
    mutate: (root) => {
      const launcher = join(root, ".goat-flow", "hooks", "run-hook.mjs");
      const target = join(root, "launcher-target.mjs");
      writeFileSync(target, readFileSync(launcher));
      rmSync(launcher);
      symlinkSync(target, launcher);
    },
  },
  {
    name: "hard-linked launcher",
    skipOnEperm: true,
    mutate: (root) =>
      linkSync(
        join(root, ".goat-flow", "hooks", "run-hook.mjs"),
        join(root, "launcher-second-name.mjs"),
      ),
  },
  {
    name: "missing launcher",
    mutate: (root) => rmSync(join(root, ".goat-flow", "hooks", "run-hook.mjs")),
  },
  {
    name: "non-regular launcher",
    mutate: (root) => {
      const launcher = join(root, ".goat-flow", "hooks", "run-hook.mjs");
      rmSync(launcher);
      mkdirSync(launcher);
    },
  },
  {
    name: "symlinked requested script",
    skipOnEperm: true,
    mutate: (root) => {
      const script = join(root, ".goat-flow", "hooks", "deny-dangerous.mjs");
      const target = join(root, "script-target.sh");
      writeFileSync(target, readFileSync(script));
      rmSync(script);
      symlinkSync(target, script);
    },
  },
  {
    name: "hard-linked requested script",
    skipOnEperm: true,
    mutate: (root) =>
      linkSync(
        join(root, ".goat-flow", "hooks", "deny-dangerous.mjs"),
        join(root, "script-second-name.sh"),
      ),
  },
  {
    name: "missing requested script",
    mutate: (root) =>
      rmSync(join(root, ".goat-flow", "hooks", "deny-dangerous.mjs")),
  },
  {
    name: "non-regular requested script",
    mutate: (root) => {
      const script = join(root, ".goat-flow", "hooks", "deny-dangerous.mjs");
      rmSync(script);
      mkdirSync(script);
    },
  },
];

/**
 * Apply one managed-shape mutation. Only link-dependent rows may skip when the host refuses
 * their privileged fixture; ordinary mutation failures remain visible.
 *
 * @param testContext - active test context used to register a host-specific skip
 * @param fixture - mutation plus its explicit `EPERM` skip eligibility
 * @param root - fixture project root to mutate
 * @returns true when the mutation ran; false when an eligible `EPERM` caused a skip
 * @throws any ordinary mutation error or non-`EPERM` link-fixture error
 */
export function mutateOrSkip(
  testContext: TestContext,
  fixture: (typeof MANAGED_SHAPE_MUTATIONS)[number],
  root: string,
): boolean {
  try {
    fixture.mutate(root);
    return true;
  } catch (error) {
    // A host can deny a link to the launcher or its settings. Skip only fixtures that explicitly allow that restriction.
    if (fixture.skipOnEperm === true && errorHasCode(error, "EPERM")) {
      testContext.skip(
        "Skipped: host blocks the link fixture required by this test",
      );
      return false;
    }
    throw error;
  }
}

/** One hook entry as the registrar writes it into an agent's config file. */
export type GeneratedHookEntry = {
  hooks?: Array<{
    command?: string;
    commandWindows?: string;
    args?: string[];
  }>;
};

/** Flatten generated hook entries into runnable text for fixture assertions.
 *
 * @param entries - generated hook entries read back from config; empty means none were written
 * @returns runnable text per hook in registration order; argv handlers join command and args
 */
export function generatedHookCommands(
  entries: GeneratedHookEntry[] = [],
): string[] {
  return entries.flatMap(({ hooks = [] }) =>
    hooks.map(({ command = "", commandWindows, args }) =>
      // Structured rows keep their response program and operands in args elements.
      Array.isArray(args)
        ? [command, ...args].join("\n")
        : [command, commandWindows].filter(Boolean).join("\n"),
    ),
  );
}

/** Read generated Claude gruff hook commands because settings nest hooks by event and matcher.
 *
 * @param settingsJson - raw .claude/settings.json text as the registrar wrote it
 * @returns gruff hook commands registered for Claude; empty means not enabled
 */
export function readClaudeGruffCommands(settingsJson: string): string[] {
  const config = JSON.parse(settingsJson) as {
    hooks?: {
      PostToolUse?: GeneratedHookEntry[];
    };
  };
  return generatedHookCommands(config.hooks?.PostToolUse);
}

/** Read matcherless Stop hook commands from Claude/Codex-style hook config.
 *
 * @param settingsJson - raw .claude/settings.json text as the registrar wrote it
 * @returns Stop hook commands registered for Claude; empty means none
 */
export function readStopHookCommands(settingsJson: string): string[] {
  const config = JSON.parse(settingsJson) as {
    hooks?: {
      Stop?: GeneratedHookEntry[];
    };
  };
  return generatedHookCommands(config.hooks?.Stop);
}

/** Read one generated Antigravity Stop hook command by goat-flow hook id.
 *
 * @param hooksJson - raw hooks.json text as the registrar wrote it
 * @param hookId - hook identifier the entry is registered under
 * @returns the first Stop command for this hook, or an empty string if the command is missing
 * @throws SyntaxError if the fixture contains invalid JSON
 */
export function readAntigravityStopCommand(
  hooksJson: string,
  hookId: string,
): string {
  const config = JSON.parse(hooksJson) as Record<
    string,
    { Stop?: Array<{ command: string }> } | undefined
  >;
  // An absent command leaves nothing for the test to launch or compare.
  return config[hookId]?.Stop?.[0]?.command ?? "";
}

/** Read the generated Antigravity post-turn safety command.
 *
 * @param hooksJson - raw hooks.json text as the registrar wrote it
 * @returns the first post-turn safety command, or an empty string if the command is missing
 * @throws SyntaxError if the fixture contains invalid JSON
 */
export function readAntigravitySafetyCommand(hooksJson: string): string {
  return readAntigravityStopCommand(hooksJson, "post-turn-safety");
}

/** Writes agent surfaces that make post-turn hook registration applicable in a fixture.
 *
 * @param root - fixture project root
 */
export function writePostTurnCapableSurfaces(root: string): void {
  mkdirSync(join(root, ".claude"), { recursive: true });
  mkdirSync(join(root, ".codex"), { recursive: true });
  mkdirSync(join(root, ".agents"), { recursive: true });
  mkdirSync(join(root, ".github", "hooks"), { recursive: true });
  mkdirSync(join(root, ".goat-flow"), { recursive: true });
  writeFileSync(join(root, ".claude", "settings.json"), "{}\n");
  writeFileSync(join(root, ".codex", "config.toml"), "\n");
  writeFileSync(join(root, ".agents", "hooks.json"), "{}\n");
  writeFileSync(join(root, ".github", "hooks", "hooks.json"), "{}\n");
}

/** Spawns the requested launcher with finite stdin and private output files.
 * Removes the capture directory after reading diagnostics and keeps status and error metadata unchanged.
 */
function runPayloadProcess(
  command: string,
  args: string[],
  cwd: string,
  payload: string,
  env: NodeJS.ProcessEnv,
): ReturnType<typeof spawnSync> {
  const directory = mkdtempSync(join(tmpdir(), "goat-flow-hook-payload-"));
  const descriptors: number[] = [];
  try {
    const inputPath = join(directory, "stdin");
    const stdoutPath = join(directory, "stdout");
    const stderrPath = join(directory, "stderr");
    writeFileSync(inputPath, payload, { flag: "wx", mode: 0o600 });
    // Use separate input, output and error files so the launcher receives the host payload and diagnostics stay out of its verdict.
    for (const [path, flags] of [
      [inputPath, "r"],
      [stdoutPath, "wx"],
      [stderrPath, "wx"],
    ]) {
      descriptors.push(openSync(path, flags, 0o600));
    }
    const result = spawnSync(command, args, {
      cwd,
      encoding: "utf8",
      env,
      stdio: descriptors,
    });
    const stdout = readFileSync(stdoutPath, "utf8");
    const stderr = readFileSync(stderrPath, "utf8");
    return { ...result, stdout, stderr, output: [null, stdout, stderr] };
  } finally {
    // Release every file handle so the temporary project can be removed even if the launcher fails.
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Execute the registered Claude exec-form handler with a runtime-shaped payload.
 * The exact argv is spawned without any shell, matching how Claude runs the hook.
 *
 * @param handler - registered executable plus argv tuple to replay literally
 * @param cwd - working directory the process runs in
 * @param payload - hook JSON delivered on stdin; defaults to the safe Claude payload
 * @param env - extra environment merged onto the process env; absent means the plain env
 * @returns the finished handler process for the Claude payload shape
 */
export function runClaudeLauncher(
  handler: ClaudeReplayHandler,
  cwd: string,
  payload = CLAUDE_SAFE_PAYLOAD,
  env: NodeJS.ProcessEnv = process.env,
): ReturnType<typeof spawnSync> {
  return runPayloadProcess(handler.command, handler.args, cwd, payload, env);
}

/** Assert the registered handler allows a benign payload from this cwd.
 *
 * @param handler - registered executable plus argv tuple to replay literally
 * @param cwd - working directory the process runs in
 */
export function assertLauncherAllows(
  handler: ClaudeReplayHandler,
  cwd: string,
): void {
  const result = runClaudeLauncher(handler, cwd);
  assert.equal(
    result.status,
    0,
    `launcher should allow benign payload\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.equal(result.stdout, "");
  assert.equal(result.stderr, "");
}

/** Execute the generated Codex launcher with a runtime-shaped payload.
 *
 * @param handler - generated default and Windows launcher commands
 * @param cwd - working directory the process runs in
 * @param payload - hook JSON delivered on stdin; defaults to the safe Codex payload
 * @param env - extra environment for the launcher process; omitted inherits the test environment unchanged
 * @returns the finished launcher process for the Codex payload shape
 */
export function runCodexLauncher(
  handler: CodexReplayHandler,
  cwd: string,
  payload = CLAUDE_SAFE_PAYLOAD,
  env: NodeJS.ProcessEnv = process.env,
): ReturnType<typeof spawnSync> {
  const spawnDescriptor = agentHookSpawnDescriptor({
    form: "shell",
    command: handler.command,
    commandWindows: handler.commandWindows,
  });
  return runPayloadProcess(
    spawnDescriptor.command,
    spawnDescriptor.args,
    cwd,
    payload,
    { ...env, ...spawnDescriptor.env },
  );
}

/**
 * Render one captured launcher result for assertion failures.
 *
 * @param result - finished launcher process whose status and streams the reader needs
 * @returns a multi-line diagnostic block, so a failing assertion shows what the launcher actually printed
 */
export function launcherDiagnostics(
  result: ReturnType<typeof spawnSync>,
): string {
  return `status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`;
}
