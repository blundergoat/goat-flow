/**
 * Shared fixture helpers for exercising the installer exactly as users run it.
 * Use these helpers when a test needs disposable projects, CLI processes, or
 * deterministic Git history without touching the developer's real workspace.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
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
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import {
  applyInstaller,
  type InstallerApplyOptions,
} from "../../src/cli/installer/apply.js";
import type { AgentId } from "../../src/cli/types.js";
import type { UpgradePreview } from "../../src/cli/upgrade-preview.js";
import type { TestContext } from "node:test";
import { symlinkSync } from "node:fs";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import {
  createManagedInstallStateRow,
  managedInstallStateV2Path,
  writeManagedInstallStateV2,
  type ManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";

export const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
export const disposables: string[] = [];
const postTurnSafetyHookSpec = getHookSpec("post-turn-safety");
assert.ok(
  postTurnSafetyHookSpec?.timeoutSec,
  "post-turn-safety must define the runner timeout used by installer tests",
);
/** Registry-owned Stop timeout the standalone installer must give users. */
export const POST_TURN_SAFETY_TIMEOUT_SECONDS =
  postTurnSafetyHookSpec.timeoutSec;

after(() => {
  for (const dir of disposables) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/**
 * Create an isolated temp target project for installer side-effect assertions and register it
 * for teardown, so each test installs into a clean directory removed in the `after` hook.
 *
 * @returns the absolute path of the new temp project directory
 */
export function makeTempProject(): string {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-setup-install-"));
  disposables.push(root);
  return root;
}

/**
 * Run the Node writer against a disposable target and capture its result.
 * Use it for ordinary install fixtures; use runCliInstaller when a test needs the public CLI's preview, consent flags or receipt.
 *
 * @param root - target project directory passed as the installer's first argument
 * @param extraArgs - additional installer flags appended after the target (e.g. --dry-run); empty runs a plain install
 * @returns captured status and output from the Node writer
 */
export function runInstaller(root: string, ...extraArgs: string[]) {
  return runInstallerWithEnvironment(root, {}, ...extraArgs);
}

/**
 * Returns the Stop safety timeout a Claude user receives; undefined means no registration exists.
 * @param targetProjectPath - Non-empty installed project root; empty has no settings file to inspect.
 * @returns Configured seconds, or undefined when the user has no managed Stop command.
 */
export function readClaudePostTurnSafetyTimeout(
  targetProjectPath: string,
): number | undefined {
  const claudeSettings = JSON.parse(
    readFileSync(join(targetProjectPath, ".claude", "settings.json"), "utf-8"),
  ) as {
    hooks?: {
      Stop?: Array<{
        hooks?: Array<{ command?: string; args?: string[]; timeout?: number }>;
      }>;
    };
  };
  const stopEventGroups = claudeSettings.hooks?.Stop ?? [];

  // Each group may contain a user hook or the managed Stop safety command.
  for (const stopEventGroup of stopEventGroups) {
    const commandEntries = stopEventGroup.hooks ?? [];
    // A matching command is the registration Claude will run after the user's turn.
    for (const commandEntry of commandEntries) {
      // Structured exec-form rows name the script as an argv operand, not command text.
      const runnableText = [
        commandEntry.command ?? "",
        ...(commandEntry.args ?? []).filter(
          (argumentValue): argumentValue is string =>
            typeof argumentValue === "string",
        ),
      ].join("\n");
      // Missing runnable text means this entry cannot be the managed safety hook.
      if (/post-turn-safety\.(?:mjs|sh)/u.test(runnableText)) {
        return commandEntry.timeout;
      }
    }
  }
  return undefined;
}

/**
 * Run the Node writer with controlled environment overrides for failure-path fixtures.
 * Use when a user-visible installer outcome depends on a command or signal boundary.
 *
 * @param root - target project directory; an empty path is rejected by the installer
 * @param environmentOverrides - child-only values; an empty object preserves the caller environment
 * @param extraArgs - installer flags; an empty list runs the installer's normal validation path
 * @returns process evidence; null status means the operating system terminated the installer
 */
export function runInstallerWithEnvironment(
  root: string,
  environmentOverrides: NodeJS.ProcessEnv,
  ...extraArgs: string[]
) {
  return runNodeInstaller(root, environmentOverrides, ...extraArgs);
}

/**
 * Call the Node writer in this process, or spawn it in a child process when a fixture supplies environment overrides.
 *
 * @param root - target project directory the writer installs into
 * @param environment - child-only environment values; an empty object runs the writer in this process
 * @param args - installer fixture flags such as `--agent codex`; `--force` is accepted and ignored
 * @returns captured status, output and signal; status 1 means the writer reported an error
 * @throws {Error} when a fixture flag is unknown; installer errors come back as a failed result instead
 */
export function runNodeInstaller(
  root: string,
  environment: NodeJS.ProcessEnv = {},
  ...args: string[]
) {
  const options: InstallerApplyOptions = {
    projectPath: root,
    agent: "" as AgentId,
    preservePaths: [],
    replaceUserPaths: [],
  };
  for (let index = 0; index < args.length; index += 1) {
    const flag = args[index];
    if (flag === "--agent") options.agent = args[++index] as AgentId;
    else if (flag === "--preserve-path")
      options.preservePaths = [
        ...(options.preservePaths ?? []),
        args[++index] ?? "",
      ];
    else if (flag === "--replace-user-path")
      options.replaceUserPaths = [
        ...(options.replaceUserPaths ?? []),
        args[++index] ?? "",
      ];
    else if (flag === "--update-config-version")
      options.updateConfigVersion = true;
    else if (flag === "--clean-deprecated") options.cleanDeprecated = true;
    else if (flag !== "--force")
      throw new Error(`Unknown installer fixture flag: ${flag}`);
  }
  if (Object.keys(environment).length > 0) {
    const entry = pathToFileURL(
      join(PROJECT_ROOT, "src/cli/installer/apply.ts"),
    ).href;
    return spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        "--input-type=module",
        "--eval",
        `import { applyInstaller } from ${JSON.stringify(entry)}; try { applyInstaller(JSON.parse(process.argv[1])); } catch(error) { console.error(error.message); process.exitCode = 1; }`,
        JSON.stringify(options),
      ],
      {
        cwd: PROJECT_ROOT,
        env: { ...process.env, ...environment },
        encoding: "utf8",
        timeout: 30000,
      },
    );
  }
  const stdout: string[] = [];
  const stderr: string[] = [];
  try {
    applyInstaller({
      ...options,
      output: (line) => stdout.push(line),
      diagnostic: (line) => stderr.push(line),
    });
    return {
      status: 0,
      stdout: stdout.join("\n") + "\n",
      stderr: stderr.join("\n"),
      signal: null,
    };
  } catch (error) {
    return {
      status: 1,
      stdout: stdout.join("\n"),
      stderr: [
        ...stderr,
        error instanceof Error ? error.message : String(error),
      ].join("\n"),
      signal: null,
    };
  }
}

/**
 * Run the TypeScript CLI installer path (`cli.ts install`) synchronously via tsx against a temp
 * project, so tests cover admission, claims and verification around the writer. Spawns a Node
 * subprocess; the install command writes scaffolding into root.
 *
 * @param root - target project directory passed as the install command's argument
 * @param extraArgs - additional install flags appended after the target (e.g. --agent codex)
 * @returns the spawnSync result (status, stdout, stderr) for the CLI process
 */
export function runCliInstaller(root: string, ...extraArgs: string[]) {
  return runSetupCommand("install", root, ...extraArgs);
}

/** Run the source CLI with piped input. Only a confirmed review can change the disposable project. */
export function runUpgrade(
  project: string,
  format: "text" | "json",
  ...args: string[]
) {
  return runSetupCommand("upgrade", project, "--format", format, ...args);
}

/** Parse the CLI's JSON preview and retain its status and raw output for read-only and repeatability checks. */
export function upgradeJson(project: string) {
  const result = runUpgrade(project, "json");
  return {
    status: result.status,
    stdout: result.stdout,
    preview: JSON.parse(result.stdout) as UpgradePreview,
  };
}

/**
 * Run the source CLI with piped input for both setup commands.
 * Side effects: spawns a Node subprocess. Install and confirmed upgrade write to the disposable project.
 */
function runSetupCommand(
  command: "install" | "upgrade",
  root: string,
  ...extraArgs: string[]
) {
  return spawnSync(
    "node",
    [
      "--import",
      "tsx",
      join(PROJECT_ROOT, "src", "cli", "cli.ts"),
      command,
      root,
      ...extraArgs,
    ],
    {
      cwd: PROJECT_ROOT,
      encoding: "utf-8",
      timeout: process.platform === "win32" ? 120_000 : 30_000,
    },
  );
}

/**
 * Run git synchronously in a fixture repo with deterministic author/committer metadata, so
 * commit-dependent tests are reproducible. Spawns a git subprocess and asserts a zero exit,
 * reporting git's stderr on failure.
 *
 * @param root - working directory of the fixture repo the git command runs in
 * @param args - git argument vector (e.g. ["add", "history.txt"]) passed verbatim
 */
export function git(root: string, args: string[]): void {
  const result = spawnSync("git", args, {
    cwd: root,
    encoding: "utf-8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "GOAT Test",
      GIT_AUTHOR_EMAIL: "goat@example.test",
      GIT_COMMITTER_NAME: "GOAT Test",
      GIT_COMMITTER_EMAIL: "goat@example.test",
    },
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

/**
 * Rewrite recorded baseline hashes so the named paths read as changed package templates.
 *
 * A fixture that needs a blocking managed conflict must also move the baseline, because divergent bytes alone are preserved.
 * This writes either the selected legacy state or the canonical project-wide state, matching the installed format.
 *
 * @param projectPath - disposable target whose recorded baseline is rewritten
 * @param agent - agent whose legacy state or cutover marker selects the installed format
 * @param managedPaths - project-relative managed paths whose expected hash becomes stale
 */
export function recordStaleBaselineHashes(
  projectPath: string,
  agent: string,
  managedPaths: readonly string[],
): void {
  const statePath = join(
    projectPath,
    ".goat-flow",
    "state",
    "install",
    `${agent}.json`,
  );
  const selectedState = JSON.parse(readFileSync(statePath, "utf-8")) as {
    schemaVersion?: string;
    files?: Array<{ path: string; expectedSha256: string }>;
  };
  if (selectedState.schemaVersion === "goat-flow.install-state.v1-cutover") {
    const managedStatePath = managedInstallStateV2Path(projectPath);
    const managedState = JSON.parse(
      readFileSync(managedStatePath, "utf-8"),
    ) as ManagedInstallStateV2;
    const replacementGenerationsByPath = new Map<string, string>();
    for (const managedPath of managedPaths) {
      const baselineIndex = managedState.files.findIndex(
        (file) => file.path === managedPath,
      );
      assert.notEqual(
        baselineIndex,
        -1,
        `${managedPath} must appear in the baseline`,
      );
      const baselineRow = managedState.files[baselineIndex];
      assert.ok(baselineRow);
      const staleRow = createManagedInstallStateRow({
        path: baselineRow.path,
        expectedSha256: "0".repeat(64),
        provenance: baselineRow.provenance,
      });
      managedState.files[baselineIndex] = staleRow;
      replacementGenerationsByPath.set(staleRow.path, staleRow.generation);
    }
    // Keep receipts aligned with rewritten rows so the fixture isolates baseline drift instead of also creating stale receipts.
    for (const receipt of managedState.receipts) {
      for (const reference of receipt.files) {
        const replacementGeneration = replacementGenerationsByPath.get(
          reference.path,
        );
        if (replacementGeneration !== undefined) {
          reference.generation = replacementGeneration;
        }
      }
    }
    writeManagedInstallStateV2(projectPath, managedState);
    return;
  }
  const state = selectedState as {
    files: Array<{ path: string; expectedSha256: string }>;
  };
  assert.ok(Array.isArray(state.files), `${statePath} must contain a baseline`);
  for (const managedPath of managedPaths) {
    const baselineRow = state.files.find((file) => file.path === managedPath);
    assert.ok(baselineRow, `${managedPath} must appear in the baseline`);
    baselineRow.expectedSha256 = "0".repeat(64);
  }
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
}

/**
 * Create a directory symlink, or skip when the host forbids the fixture.
 * It swallows that platform failure into a skip rather than a red test, because a host without link support cannot express the case at all.
 *
 * @param testContext - the running test, so an unsupporting host skips instead of failing
 * @param target - existing directory the link should point at
 * @param link - link path the install check will then try to write through
 * @returns true when the link exists and the check can run; false means the test has already been skipped
 * @throws the symlink error for anything but EPERM, which skips the test
 */
export function symlinkDirectoryOrSkip(
  testContext: TestContext,
  target: string,
  link: string,
): boolean {
  try {
    symlinkSync(target, link, "dir");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      testContext.skip(
        "Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)",
      );
      return false;
    }
    throw error;
  }
}

/**
 * Create a file symlink, or mark the test skipped when the host forbids the fixture.
 * Unexpected filesystem errors propagate so a broken fixture cannot read as a passing test.
 *
 * @param testContext - active test whose result records an unsupported host
 * @param target - existing file the disposable link points to
 * @param link - new symlink path created by this helper
 * @returns true when the symlink exists; false when the test was skipped
 * @throws when symlink creation fails for any reason other than an unsupported host
 */
export function symlinkFileOrSkip(
  testContext: TestContext,
  target: string,
  link: string,
): boolean {
  try {
    symlinkSync(target, link, "file");
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EPERM") {
      testContext.skip(
        "Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)",
      );
      return false;
    }
    throw error;
  }
}

export {
  after,
  describe,
  it,
  assert,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  tmpdir,
  join,
  resolve,
  spawnSync,
};
