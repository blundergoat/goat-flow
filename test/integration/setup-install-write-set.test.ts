/**
 * Proves the dry-run preview is a complete superset of what an install writes, and that repeating install, sync,
 * disable, or enable leaves the selected target byte-stable.
 *
 * These fixtures run the public CLI against disposable targets and compare content snapshots, so an undisclosed
 * write or a non-converging hook toggle fails by path name. The preview does not promise removals;
 * these workflows require that no target paths disappear.
 *
 * The all-hooks-off cases run the standalone installer twice and check which registrations and saved choices remain.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, relative, sep } from "node:path";
import { spawnSync } from "node:child_process";

import { getAgentProfiles } from "../../src/cli/agents/registry.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";
import { tailEvidenceEvents } from "../../src/cli/evidence/envelope.js";
import { listHookSpecs } from "../../src/cli/server/hooks-registry.js";
import type { AgentProfile } from "../../src/cli/types.js";
import {
  isPolicyHook,
  readPolicyChoices,
} from "../../workflow/hooks/hook-policy-state.cjs";
import {
  PROJECT_ROOT,
  makeTempProject,
  runCliInstaller,
  runInstaller,
} from "./setup-install.helpers.js";

/** Managed script whose registration count proves enable and disable converged. */
const MANAGED_DENY_SCRIPT = "deny-dangerous.mjs";

/**
 * Command for the planted row. It names no goat-flow path, because a row that reuses the
 * managed launcher is owned content the registrar is right to converge away.
 */
const USER_HOOK_COMMAND = "node user-round-trip-hook.js";

/** Top-level hook-config key a user could add; every operation must leave it untouched. */
const USER_CONFIG_MARKER = "userOwnedRoundTripMarker";

/** Container every provider except Antigravity shares between managed and user hook rows. */
const SHARED_HOOKS_KEY = "hooks";

/** Top-level block name for the planted hook when the provider keys blocks by hook id. */
const USER_HOOK_BLOCK = "user-round-trip";

/** Content of one target tree keyed by project-relative POSIX path. */
type ProjectSnapshot = Map<string, string>;

/** Paths whose content changed and paths that disappeared between two snapshots. */
interface SnapshotDelta {
  written: string[];
  deleted: string[];
}

/** One user-visible dry-run row needed by write-set assertions. */
interface PreviewFile {
  path: string;
  state: string;
  action: string;
  reason: string;
}

/**
 * Record the content of every file under one target so later writes are detectable.
 * Symlinks and other non-regular entries are recorded by kind rather than hashed, because
 * a redirected destination must be visible as a change without following it.
 *
 * @param root - disposable target root to walk; an empty directory yields an empty snapshot
 * @param current - directory being visited during recursion; defaults to the root itself
 * @param into - accumulator shared across recursion; defaults to a fresh map
 * @returns one entry per file found; never null
 */
function snapshotProject(
  root: string,
  current: string = root,
  into: ProjectSnapshot = new Map(),
): ProjectSnapshot {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const absolutePath = join(current, entry.name);
    const relativePath = relative(root, absolutePath).split(sep).join("/");
    if (entry.isDirectory()) {
      snapshotProject(root, absolutePath, into);
      continue;
    }
    // A symlink or device node is evidence in itself and must never be read through.
    if (!lstatSync(absolutePath).isFile()) {
      into.set(relativePath, "non-regular");
      continue;
    }
    into.set(
      relativePath,
      createHash("sha256").update(readFileSync(absolutePath)).digest("hex"),
    );
  }
  return into;
}

/**
 * Compare two snapshots of one target and report what an operation changed.
 * Identical bytes are deliberately invisible, which is the contract here: users judge an install by
 * the content they end up with, not by inode churn from atomic replacement.
 *
 * @param before - snapshot captured immediately before the operation
 * @param after - snapshot captured immediately after the operation
 * @returns sorted written and deleted path lists; both empty means the operation was a no-op
 */
function snapshotDelta(
  before: ProjectSnapshot,
  after: ProjectSnapshot,
): SnapshotDelta {
  const written = [...after]
    .filter(([path, content]) => before.get(path) !== content)
    .map(([path]) => path);
  const deleted = [...before.keys()].filter((path) => !after.has(path));
  return { written: written.sort(), deleted: deleted.sort() };
}

/**
 * Run the public CLI against a disposable target exactly as a user would.
 * Spawns a node subprocess; the command may write into the target it is given.
 *
 * @param args - full argument vector after the CLI entrypoint, starting with the command
 * @returns the spawnSync result carrying status, stdout, and stderr
 */
function runCli(...args: string[]) {
  return spawnSync(
    "node",
    ["--import", "tsx", join(PROJECT_ROOT, "src", "cli", "cli.ts"), ...args],
    { cwd: PROJECT_ROOT, encoding: "utf-8", timeout: 60000 },
  );
}

/**
 * Run one CLI command and assert it succeeded, so a later assertion cannot pass vacuously.
 *
 * @param label - human-readable step name reported when the command fails
 * @param args - full argument vector after the CLI entrypoint
 */
function runCliStep(label: string, ...args: string[]): void {
  const result = runCli(...args);
  assert.equal(result.status, 0, `${label}: ${result.stderr || result.stdout}`);
}

/**
 * Read the dry-run write set for one target and agent without changing the target.
 * Asserting the published schema and coverage here keeps every later subset comparison
 * honest: a preview that silently narrowed its coverage would otherwise still pass.
 *
 * @param projectPath - disposable target root to preview
 * @param agent - selected agent whose managed mirror and configs are previewed
 * @returns every project-relative path the preview discloses; never empty for a supported agent
 */
function previewFiles(projectPath: string, agent: string): PreviewFile[] {
  const preview = runCli(
    "install",
    projectPath,
    "--agent",
    agent,
    "--dry-run",
    "--format",
    "json",
  );
  assert.equal(preview.status, 0, preview.stderr || preview.stdout);
  const report = JSON.parse(preview.stdout) as {
    schemaVersion: string;
    coverage: string;
    files: PreviewFile[];
  };
  assert.equal(report.schemaVersion, "goat-flow.managed-setup-preview.v2");
  assert.equal(report.coverage, "install-write-set");
  return report.files;
}

/** Read every path named by the dry-run write set. */
function previewWritePaths(projectPath: string, agent: string): Set<string> {
  return new Set(previewFiles(projectPath, agent).map((file) => file.path));
}

/** Collect every hook row inside one parsed config whose command or args name a script. */
function hookRowsNaming(configValue: unknown, scriptName: string): unknown[] {
  if (Array.isArray(configValue)) {
    return configValue.flatMap((nested) => hookRowsNaming(nested, scriptName));
  }
  if (configValue === null || typeof configValue !== "object") return [];
  const configEntry = configValue as Record<string, unknown>;
  const runnableText = [
    configEntry.command,
    configEntry.commandWindows,
    configEntry.bash,
    configEntry.powershell,
    ...(Array.isArray(configEntry.args) ? configEntry.args : []),
  ]
    .filter((value): value is string => typeof value === "string")
    .join("\n");
  // A row that names the script is counted once; its own children cannot add a second row.
  if (runnableText.includes(scriptName)) return [configEntry];
  return Object.values(configEntry).flatMap((nested) =>
    hookRowsNaming(nested, scriptName),
  );
}

/**
 * Rewrite every runnable field inside one cloned structure so it names no goat-flow path.
 * Borrowing the managed structure keeps the planted content valid for whichever provider
 * grammar the agent uses, without this fixture hard-coding four different config shapes.
 */
function asUserOwnedContent(managedContent: unknown): unknown {
  const userContent = JSON.parse(JSON.stringify(managedContent)) as unknown;
  for (const clonedRow of hookRowsNaming(userContent, MANAGED_DENY_SCRIPT)) {
    const runnableRow = clonedRow as Record<string, unknown>;
    // Structured exec-form operands name goat-flow's managed script and launcher.
    delete runnableRow.args;
    for (const runnableField of [
      "command",
      "commandWindows",
      "bash",
      "powershell",
    ]) {
      if (typeof runnableRow[runnableField] === "string") {
        runnableRow[runnableField] = USER_HOOK_COMMAND;
      }
    }
    // A row with no runnable field could not represent a user hook at all.
    runnableRow.command ??= USER_HOOK_COMMAND;
  }
  return userContent;
}

/** Locate the managed deny row as a key-and-index path from the config root. */
function findManagedRowPath(
  configValue: unknown,
  path: Array<string | number> = [],
): Array<string | number> | null {
  if (Array.isArray(configValue)) {
    for (const [index, nested] of configValue.entries()) {
      const foundInElement = findManagedRowPath(nested, [...path, index]);
      if (foundInElement) return foundInElement;
    }
    return null;
  }
  if (configValue === null || typeof configValue !== "object") return null;
  const configEntry = configValue as Record<string, unknown>;
  // A row naming the script ends the search; its children cannot own a shallower path.
  if (hookRowsNaming(configEntry, MANAGED_DENY_SCRIPT).includes(configEntry)) {
    return path;
  }
  for (const [key, nested] of Object.entries(configEntry)) {
    const foundInValue = findManagedRowPath(nested, [...path, key]);
    if (foundInValue) return foundInValue;
  }
  return null;
}

/** Follow one key-and-index path from the config root to the value it names. */
function resolveConfigPath(
  configValue: unknown,
  path: Array<string | number>,
): unknown {
  return path.reduce<unknown>(
    (value, key) => (value as Record<string | number, unknown>)[key],
    configValue,
  );
}

/**
 * Return whatever unrelated hook content this fixture planted, in either provider shape.
 * Antigravity keys every hook block by hook id, so a user's own hook is a sibling top-level
 * block; the other providers share one `hooks` container, so a user's hook is a sibling row.
 */
function readUserHookContent(config: Record<string, unknown>): unknown {
  return config[USER_HOOK_BLOCK] ?? hookRowsNaming(config, USER_HOOK_COMMAND);
}

/**
 * Add unrelated hook content and one unrelated top-level key to the installed hook config.
 *
 * Use before toggling hooks so convergence has real user content to preserve.
 * The content is planted beside goat-flow's own block, never inside it, because a row inside a managed block is
 * owned content the registrar is right to converge away.
 *
 * @param hookConfigPath - absolute path of the installed agent hook config
 * @returns the planted content, for later identity comparison; it writes the disposable target's hook config, so
 *   call it only on a fixture project created by `makeTempProject`
 */
function plantUserHookContent(hookConfigPath: string): unknown {
  const config = JSON.parse(readFileSync(hookConfigPath, "utf-8")) as Record<
    string,
    unknown
  >;
  const managedPath = findManagedRowPath(config);
  assert.ok(
    managedPath !== null && managedPath.length > 0,
    `${hookConfigPath} must register the managed deny hook before planting user content`,
  );
  if (managedPath[0] === SHARED_HOOKS_KEY) {
    // The first numeric step names the element the provider's shared event array holds.
    const elementPosition = managedPath.findIndex(
      (step) => typeof step === "number",
    );
    const eventRows = resolveConfigPath(
      config,
      managedPath.slice(0, elementPosition),
    ) as unknown[];
    eventRows.push(
      asUserOwnedContent(eventRows[managedPath[elementPosition] as number]),
    );
  } else {
    config[USER_HOOK_BLOCK] = asUserOwnedContent(
      config[managedPath[0] as string],
    );
  }
  config[USER_CONFIG_MARKER] = "preserve";
  writeFileSync(hookConfigPath, `${JSON.stringify(config, null, 2)}\n`);
  return readUserHookContent(config);
}

/** Read one installed hook config and report how many rows name the managed deny script. */
function managedDenyRowCount(hookConfigPath: string): number {
  const config = JSON.parse(readFileSync(hookConfigPath, "utf-8")) as unknown;
  return hookRowsNaming(config, MANAGED_DENY_SCRIPT).length;
}

/** Daily local event log path where admitted hook operations append `hook.registration` records. */
const DAILY_EVENT_LOG_PATTERN =
  /^\.goat-flow\/logs\/events\/\d{4}-\d{2}-\d{2}\.jsonl$/u;

/**
 * Separate daily hook-registration event log appends from managed setup writes so write-set proofs
 * keep strict checks on every installed file while validating expected registration history writes.
 */
function splitRegistrationEventLogDelta(
  projectPath: string,
  delta: SnapshotDelta,
): SnapshotDelta {
  const eventLogs = delta.written.filter((path) =>
    DAILY_EVENT_LOG_PATTERN.test(path),
  );
  if (eventLogs.length > 0) {
    assert.ok(
      tailEvidenceEvents(projectPath, 50, "hook.registration").length > 0,
      `unexpected write to ${eventLogs.join(", ")} without a valid hook.registration event`,
    );
  }
  return {
    written: delta.written.filter(
      (path) => !DAILY_EVENT_LOG_PATTERN.test(path),
    ),
    deleted: delta.deleted,
  };
}

/**
 * Assert one CLI operation repeated with identical arguments changes nothing outside local event logs the second time.
 *
 * @param projectPath - disposable target the operation runs against
 * @param label - human-readable step name reported when the repeat writes
 * @param args - full argument vector after the CLI entrypoint
 */
function assertRepeatIsNoOp(
  projectPath: string,
  label: string,
  ...args: string[]
): void {
  runCliStep(`${label} (first run)`, ...args);
  const beforeRepeat = snapshotProject(projectPath);
  runCliStep(`${label} (repeat run)`, ...args);
  const delta = splitRegistrationEventLogDelta(
    projectPath,
    snapshotDelta(beforeRepeat, snapshotProject(projectPath)),
  );
  assert.deepEqual(
    delta,
    { written: [], deleted: [] },
    `a repeated ${label} must leave the target unchanged`,
  );
}

/** Install one agent into a fresh disposable target and return its root. */
function installedTarget(agentProfile: AgentProfile): string {
  const projectPath = makeTempProject();
  runCliStep(
    `${agentProfile.id} install`,
    "install",
    projectPath,
    "--agent",
    agentProfile.id,
  );
  return projectPath;
}

describe("install write set", () => {
  const supportedAgentProfiles = getAgentProfiles();

  it("keeps a fresh Claude install available after hooks sync", () => {
    const project = makeTempProject();
    const config = ".goat-flow/config.yaml";
    assert.ok(previewWritePaths(project, "claude").has(config));
    assert.ok(!existsSync(join(project, config)));
    runCliStep("sync before install", "hooks", "sync", project);

    const synced = snapshotProject(project);
    const status = runCli(
      "status",
      project,
      "--agent",
      "claude",
      "--format",
      "json",
    );
    assert.equal(status.status, 0, status.stderr);
    const preview = previewWritePaths(project, "claude");
    const report = JSON.parse(status.stdout);
    assert.equal(report.projectVersion, AUDIT_VERSION);
    assert.equal(report.action, "incomplete");
    assert.deepEqual(snapshotProject(project), synced);

    const install = ["install", project, "--agent", "claude"];
    runCliStep("first install after sync", ...install);
    const installed = snapshotProject(project);
    const delta = splitRegistrationEventLogDelta(
      project,
      snapshotDelta(synced, installed),
    );
    assert.ok(delta.written.length > 0);
    assert.deepEqual(
      delta.written.filter((path) => !preview.has(path)),
      [],
    );
    assert.deepEqual(delta.deleted, []);
    runCliStep("repeat install after sync", ...install);
    assert.deepEqual(
      splitRegistrationEventLogDelta(
        project,
        snapshotDelta(installed, snapshotProject(project)),
      ),
      {
        written: [],
        deleted: [],
      },
    );
  });

  it("codex previews a migration hidden by an inactive canonical profile", () => {
    const codexProfile = supportedAgentProfiles.find(
      (agentProfile) => agentProfile.id === "codex",
    );
    assert.ok(codexProfile?.settingsFile);
    const projectPath = installedTarget(codexProfile);
    const settingsPath = join(projectPath, codexProfile.settingsFile);
    const installedSettings = readFileSync(settingsPath, "utf-8");
    const incompleteActiveSettings = `${installedSettings
      .replace(
        'default_permissions = "goat-flow"',
        'default_permissions = "custom"',
      )
      .replaceAll("permissions.goat-flow", "permissions.inactive")
      .trimEnd()}

[permissions.custom]
description = "Active fixture profile with an incomplete deny policy."
extends = ":workspace"

[permissions.custom.filesystem.\":workspace_roots\"]
"**/.env" = "deny"
`;
    writeFileSync(settingsPath, incompleteActiveSettings);

    const settingsPreview = previewFiles(projectPath, "codex").find(
      (file) => file.path === codexProfile.settingsFile,
    );
    assert.ok(settingsPreview);
    assert.deepEqual(
      {
        state: settingsPreview.state,
        action: settingsPreview.action,
      },
      { state: "user-migrated", action: "migrate" },
      "Codex preview must inspect canonical denies in the active profile only",
    );
    assert.match(
      settingsPreview.reason,
      /refresh the Codex permission profile/u,
    );

    const beforeApply = snapshotProject(projectPath);
    runCliStep(
      "Codex active-profile migration",
      "install",
      projectPath,
      "--agent",
      "codex",
    );
    const delta = splitRegistrationEventLogDelta(
      projectPath,
      snapshotDelta(beforeApply, snapshotProject(projectPath)),
    );
    assert.deepEqual(delta, {
      written: [codexProfile.settingsFile],
      deleted: [],
    });

    const migratedSettings = readFileSync(settingsPath, "utf-8");
    assert.match(
      migratedSettings,
      /\[permissions\.custom\.filesystem\.":workspace_roots"\][\s\S]*"\*\*\/\.env\.local" = "deny"/u,
    );
    assert.match(
      migratedSettings,
      /\[permissions\.inactive\.filesystem\.":workspace_roots"\][\s\S]*"\*\*\/\.env\.local" = "deny"/u,
      "migration must preserve the inactive profile",
    );
  });

  // Claude only: one agent proves the preview and toggle contract, and the agent matrix still converges every provider's config shape.
  for (const agentProfile of supportedAgentProfiles.filter(
    (profile) => profile.id === "claude",
  )) {
    // The previewed fresh install also hosts the sync, disable and enable cycle, so the agent pays for one install.
    it(`${agentProfile.id} previews a fresh install, then converges install, sync, disable, and enable`, () => {
      const projectPath = makeTempProject();
      const previewedPaths = previewWritePaths(projectPath, agentProfile.id);
      const before = snapshotProject(projectPath);

      runCliStep(
        `${agentProfile.id} install`,
        "install",
        projectPath,
        "--agent",
        agentProfile.id,
      );

      const delta = splitRegistrationEventLogDelta(
        projectPath,
        snapshotDelta(before, snapshotProject(projectPath)),
      );
      // A vacuous pass would hide a preview that simply lists nothing.
      assert.ok(
        delta.written.length > 0,
        `${agentProfile.id} install must write files for this proof to mean anything`,
      );
      assert.deepEqual(
        delta.written.filter((path) => !previewedPaths.has(path)),
        [],
        `${agentProfile.id} install wrote paths the dry-run never disclosed`,
      );
      assert.deepEqual(
        delta.deleted,
        [],
        `${agentProfile.id} first install must not remove target files`,
      );

      assert.ok(agentProfile.hookConfigFile);
      const hookConfigPath = join(projectPath, agentProfile.hookConfigFile);
      const plantedUserContent = plantUserHookContent(hookConfigPath);

      assertRepeatIsNoOp(
        projectPath,
        `${agentProfile.id} install`,
        "install",
        projectPath,
        "--agent",
        agentProfile.id,
      );
      // The repeated install above has already converged this target.
      const beforeSync = snapshotProject(projectPath);
      runCliStep(`${agentProfile.id} hooks sync`, "hooks", "sync", projectPath);
      assert.deepEqual(
        splitRegistrationEventLogDelta(
          projectPath,
          snapshotDelta(beforeSync, snapshotProject(projectPath)),
        ),
        { written: [], deleted: [] },
        `${agentProfile.id} sync must leave the converged target unchanged`,
      );

      assertRepeatIsNoOp(
        projectPath,
        `${agentProfile.id} hooks disable`,
        "hooks",
        "disable",
        "deny-dangerous",
        projectPath,
      );
      // Disable keeps the policy registration and saves the off choice, so the retained handler stays neutral.
      assert.equal(
        managedDenyRowCount(hookConfigPath),
        1,
        `${agentProfile.id} disable must keep exactly one managed deny registration`,
      );
      assert.equal(
        readPolicyChoices(projectPath)["deny-dangerous"],
        false,
        `${agentProfile.id} disable must save the off choice`,
      );

      // A managed refresh must leave the retained registration and the saved off choice unchanged.
      const beforeDisabledInstall = snapshotProject(projectPath);
      runCliStep(
        `${agentProfile.id} install while disabled`,
        "install",
        projectPath,
        "--agent",
        agentProfile.id,
      );
      assert.deepEqual(
        splitRegistrationEventLogDelta(
          projectPath,
          snapshotDelta(beforeDisabledInstall, snapshotProject(projectPath)),
        ),
        { written: [], deleted: [] },
        `${agentProfile.id} install must not rewrite a disabled hook state`,
      );
      assert.equal(managedDenyRowCount(hookConfigPath), 1);

      assertRepeatIsNoOp(
        projectPath,
        `${agentProfile.id} hooks enable`,
        "hooks",
        "enable",
        "deny-dangerous",
        projectPath,
      );
      assert.equal(
        managedDenyRowCount(hookConfigPath),
        1,
        `${agentProfile.id} enable must leave exactly one managed deny registration`,
      );

      const finalConfig = JSON.parse(
        readFileSync(hookConfigPath, "utf-8"),
      ) as Record<string, unknown>;
      assert.deepEqual(
        readUserHookContent(finalConfig),
        plantedUserContent,
        `${agentProfile.id} toggles must preserve the user's own hook content`,
      );
      assert.equal(
        finalConfig[USER_CONFIG_MARKER],
        "preserve",
        `${agentProfile.id} toggles must preserve unrelated hook-config keys`,
      );
    });
  }
});

describe("setup installs with every hook disabled", () => {
  const disabledHookSpecs = listHookSpecs();
  const managedScriptFiles = [
    ...new Set(disabledHookSpecs.flatMap((hookSpec) => hookSpec.scriptFiles)),
  ];
  const disabledConfig = `version: "${AUDIT_VERSION}"\nhooks:\n  deny-dangerous:\n    enabled: false\n  gruff-code-quality:\n    enabled: false\n  post-turn-safety:\n    enabled: false\n`;
  // Writes an all-off config and launches setup twice so provider defaults cannot silently return. Claude only, accepting less provider
  // coverage for a shorter slow suite.
  for (const agentProfile of getAgentProfiles().filter(
    (profile) => profile.id === "claude",
  )) {
    it(`${agentProfile.id} keeps disabled hooks installed and inert`, () => {
      const consumerRoot = makeTempProject();
      const { id: agentId, hookConfigFile, hooksDir } = agentProfile;
      mkdirSync(join(consumerRoot, ".goat-flow"), { recursive: true });
      writeFileSync(
        join(consumerRoot, ".goat-flow", "config.yaml"),
        disabledConfig,
      );
      const firstInstall = runInstaller(consumerRoot, "--agent", agentId);
      assert.equal(
        firstInstall.status,
        0,
        firstInstall.stderr || firstInstall.stdout,
      );
      assert.ok(hookConfigFile && hooksDir);
      const hookConfigPath = join(consumerRoot, hookConfigFile);
      const firstHookConfig = readFileSync(hookConfigPath, "utf-8");
      // Disabled policies keep their registration and stay neutral through the saved off choice; other disabled hooks stay unregistered.
      assert.deepEqual(
        disabledHookSpecs
          .filter((hookSpec) =>
            firstHookConfig.includes(hookSpec.primaryScript),
          )
          .map((hookSpec) => hookSpec.id),
        disabledHookSpecs
          .filter((hookSpec) => isPolicyHook(hookSpec.id))
          .map((hookSpec) => hookSpec.id),
        `${agentId} restored a disabled hook or dropped a retained policy registration`,
      );
      assert.deepEqual(
        readPolicyChoices(consumerRoot),
        { "deny-dangerous": false, "deny-git-mutations": false },
        `${agentId} changed a saved off policy choice`,
      );
      assert.equal(
        managedScriptFiles.every((file) =>
          existsSync(join(consumerRoot, hooksDir, file)),
        ),
        true,
        `${agentId} removed files needed by a later UI toggle`,
      );
      const repeatedInstall = runCliInstaller(consumerRoot, "--agent", agentId);
      assert.equal(repeatedInstall.status, 0, repeatedInstall.stderr);
      assert.equal(readFileSync(hookConfigPath, "utf-8"), firstHookConfig);
    });
  }
});
