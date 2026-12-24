/**
 * Proves an unpublished npm tarball contains a working Codex feedback launcher.
 *
 * The fixture runs real package bytes in disposable consumer projects so source-only success cannot hide a broken release.
 * The same packed CLI also covers fresh install, upgrades from pinned earlier releases, timing opt-out and interrupted-install recovery.
 * Use before release; a separate live Codex canary owns provider delivery evidence.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { release, tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { restrictedConsumerEnvironment } from "../helpers/restricted-consumer-env.js";
import {
  inspectPathWriteClaim,
  removeConfirmedAbandonedPathWriteClaim,
} from "../../src/cli/path-write-claim.js";
import { pathToFileURL } from "node:url";
import { readPolicyChoices } from "../../workflow/hooks/hook-policy-state.cjs";
import { loadConfig } from "../../src/cli/config/index.js";
import { canonicalManagedInstallStateBytes } from "../../src/cli/managed-setup-state.js";
import {
  agentHookSpawnDescriptor,
  entryReferencesScript,
} from "../../src/cli/server/agent-hook-command.js";
import {
  assertCodexGitHubDecision,
  readInstalledCodexDenyHandler,
  assertInstalledCodexShellPolicy,
} from "./hook-command-spawn-matrix.helpers.js";
import {
  assertInstalledSecurityGuidance,
  CODEX_GRUFF_LAUNCHER_DEADLINE_MS,
  installPackedCanaryBytes,
  runPackageNpm,
  installPackedCandidate,
  verifyInstalledLibrary,
  runPackedDeadlineCanary,
} from "./packaged-hook-canary.helpers.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");
const PACKAGE_VERSION = (
  JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as {
    version: string;
  }
).version;
const CODEX_GRUFF_HOST_TIMEOUT_SECONDS = 90;
const disposablePackagePaths: string[] = [];

/** Paths a release test uses to launch archived code without falling back to the source checkout. */
interface PackedCliLaunch {
  packedPackageRoot: string;
  packedCliLaunchPath: string;
}

/** Minimal installed Codex shape needed to replay the exact user-facing deny command. */
interface CodexHookConfiguration {
  hooks?: {
    [eventName: string]: unknown;
    PreToolUse?: Array<{
      hooks?: Array<{ command?: string; commandWindows?: string }>;
    }>;
  };
}

after(() => {
  // Each tarball and extracted consumer is local proof state removed after its checks finish.
  for (const disposablePackagePath of disposablePackagePaths) {
    rmSync(disposablePackagePath, { recursive: true, force: true });
  }
});

/**
 * Create one isolated package workspace and register it for test cleanup.
 * Use when npm pack or extraction must not leave release artifacts in the repository.
 *
 * @param workspaceName - non-empty case label in the temp folder prefix; an empty label hides which test created a leftover folder
 * @returns Absolute disposable path; never empty after the operating system creates it.
 */
function makeDisposablePackageWorkspace(workspaceName: string): string {
  const disposablePackagePath = mkdtempSync(
    join(tmpdir(), `goat-flow-${workspaceName}-`),
  );
  disposablePackagePaths.push(disposablePackagePath);
  return disposablePackagePath;
}

/** Produce a real archive even when prepublishOnly inherited npm_config_dry_run. */
function packCandidate() {
  const directory = makeDisposablePackageWorkspace("packed-hook-canary");
  const output = runPackageNpm(PROJECT_ROOT, [
    "pack",
    "--json",
    "--ignore-scripts",
    "--dry-run=false",
    "--pack-destination",
    directory,
  ]);
  const [record] = JSON.parse(output) as Array<{
    filename: string;
    files: { path: string }[];
  }>;
  assert.ok(record?.filename && record.files.length);
  return {
    archive: join(directory, basename(record.filename)),
    files: record.files.map((file) => file.path),
  };
}

/** Extract the bare archive into a disposable directory for migration fixtures. Spawns tar before dependency installation. */
function extractPackedCandidate(): string {
  const { archive: packedArchivePath } = packCandidate();
  const extracted = join(dirname(packedArchivePath), "extracted");
  mkdirSync(extracted);
  const result = spawnSync(
    "tar",
    ["-xzf", basename(packedArchivePath), "-C", "extracted"],
    {
      cwd: dirname(packedArchivePath),
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return join(extracted, "package");
}

/**
 * Prepare the archived package's declared CLI for direct Node execution.
 *
 * POSIX gets an npm-style bin link; Windows uses the declared JavaScript target that Node can launch without a command shim.
 * Use before release; writes disposable package paths and spawns npm and tar before cleanup.
 *
 * @returns Packed package root and launch path; neither is empty after archive validation.
 */
function preparePackedCliLaunch(): PackedCliLaunch {
  const packedPackageRoot = extractPackedCandidate();
  const packedPackageManifest = JSON.parse(
    readFileSync(join(packedPackageRoot, "package.json"), "utf8"),
  ) as { bin?: Record<string, string> };
  // Missing bin metadata means npm users have no goat-flow command to run.
  const packedCliRelativePath = packedPackageManifest.bin?.["goat-flow"] ?? "";
  assert.notEqual(packedCliRelativePath, "");
  const declaredCliEntryPath = join(packedPackageRoot, packedCliRelativePath);
  assert.equal(existsSync(declaredCliEntryPath), true);

  const packedCliWorkspacePath = makeDisposablePackageWorkspace("packed-cli");
  const packedCliBinDirectoryPath = join(
    packedCliWorkspacePath,
    "node_modules",
    ".bin",
  );
  mkdirSync(packedCliBinDirectoryPath, { recursive: true });
  // Windows launches the declared JavaScript target; POSIX models the npm-style bin link a shell user receives.
  const packedCliLaunchPath =
    process.platform === "win32"
      ? declaredCliEntryPath
      : join(packedCliBinDirectoryPath, "goat-flow");
  // POSIX package users receive the bin symlink this fixture replays through Node.
  if (process.platform !== "win32") {
    symlinkSync(declaredCliEntryPath, packedCliLaunchPath, "file");
  }
  symlinkSync(
    join(PROJECT_ROOT, "node_modules"),
    join(packedPackageRoot, "node_modules"),
    "junction",
  );
  return { packedPackageRoot, packedCliLaunchPath };
}

/**
 * Spawns the disposable npm-style command exactly where a package user would run it.
 * Use for version, fresh-install, and hook-sync checks against archived CLI bytes.
 *
 * @param packedCliLaunchPath - non-empty bin link or declared JavaScript entry; empty cannot start the package
 * @param cliArguments - user-entered CLI arguments; empty means the package should show its default flow
 *
 * @param workingDirectoryPath - existing user cwd; empty would make root resolution meaningless
 * @returns Captured process result; empty output is valid only when the selected command is silent.
 */
function runPackedCli(
  packedCliLaunchPath: string,
  cliArguments: string[],
  workingDirectoryPath: string,
  environment: NodeJS.ProcessEnv = process.env,
) {
  return spawnSync(process.execPath, [packedCliLaunchPath, ...cliArguments], {
    cwd: workingDirectoryPath,
    encoding: "utf8",
    env: environment,
    timeout: 120_000,
  });
}

/**
 * Walk an old install through Sync's review as a user would: `hooks sync` refuses, the Hooks page approves, and a second sync converges.
 *
 * For example, a user upgrading a 1.16.0 Codex project has no saved install hashes, so its registered launcher needs that review first.
 * Starts child processes that replace reviewed files in the disposable project.
 *
 * @param packedPackageRoot - extracted package whose handler performs the review; empty cannot locate that handler
 * @param packedCliLaunchPath - archived CLI entry; empty cannot start the user's Sync command
 *
 * @param projectPath - existing disposable install; empty would lose the selected-project boundary
 * @param reviewPaths - files the review must list, in Sync's order; the retired launcher comes first while a registration names it
 * @returns final CLI result; empty output is valid when Sync finishes silently
 */
function reviewAndSyncPackedHooks(
  packedPackageRoot: string,
  packedCliLaunchPath: string,
  projectPath: string,
  reviewPaths: readonly string[],
) {
  const priorFiles = [".codex/hooks.json", ...reviewPaths];
  const priorBytes = priorFiles.map((file) =>
    readFileSync(join(projectPath, file)),
  );
  const refused = runPackedCli(
    packedCliLaunchPath,
    ["hooks", "sync", projectPath],
    projectPath,
  );
  assert.equal(refused.status, 1, refused.stderr || refused.stdout);
  assert.match(refused.stderr, /review and explicitly replace/u);
  // Asking for review must preserve the user's launcher and provider configuration.
  for (const [index, file] of priorFiles.entries()) {
    assert.deepEqual(readFileSync(join(projectPath, file)), priorBytes[index]);
  }
  const registrarUrl = pathToFileURL(
    join(packedPackageRoot, "dist/cli/server/hook-registrar.js"),
  ).href;
  const reviewed = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    const { syncHookStates } = await import(${JSON.stringify(registrarUrl)});
    const projectPath = ${JSON.stringify(projectPath)};
    let review;
    // An old launcher without recorded install history requires the user's replacement review.
    try { syncHookStates(projectPath); } catch (error) { review = error.details; }
    assert.equal(review?.code, "hook-replacement-required");
    assert.deepEqual(review.paths, ${JSON.stringify(reviewPaths)});
    assert.equal(review.replacementAvailable, true);
    syncHookStates(projectPath, { replace: true, confirmationIdentity: review.confirmationIdentity });
  `,
    ],
    { cwd: projectPath, encoding: "utf8", timeout: 120_000 },
  );
  assert.equal(reviewed.status, 0, reviewed.stderr || reviewed.stdout);
  return runPackedCli(
    packedCliLaunchPath,
    ["hooks", "sync", projectPath],
    projectPath,
  );
}

/**
 * Read an exact prior-release file for a real upgrade fixture.
 *
 * Use when migration behavior must not be approximated from current source.
 * Side effects: starts a read-only Git process without changing the checkout.
 *
 * @param releaseVersion - release version used to select the exact `v`-prefixed tag
 *
 * @param relativePath - non-empty tagged file path; empty cannot identify prior release bytes
 * @returns Tagged bytes, or `null` when a shallow checkout cannot provide the release fixture.
 */
function readTaggedReleaseFile(
  releaseVersion: string,
  relativePath: string,
): string | null {
  const taggedFileResult = spawnSync(
    "git",
    ["show", `v${releaseVersion}:${relativePath}`],
    {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
    },
  );
  // A shallow checkout cannot claim that an exact tagged migration scenario ran.
  return taggedFileResult.status === 0 ? taggedFileResult.stdout : null;
}

const V1_15_0_CODEX_HOOKS = readTaggedReleaseFile(
  "1.15.0",
  "workflow/hooks/agent-config/codex-hooks.json",
);
const V1_15_0_BASH_RUNNER = readTaggedReleaseFile(
  "1.15.0",
  "workflow/hooks/run-with-bash.mjs",
);
// Missing tagged bytes skips only the unavailable release fixture, never a synthetic substitute.
const V1_15_0_PACKAGE_MIGRATION_UNAVAILABLE =
  V1_15_0_CODEX_HOOKS === null || V1_15_0_BASH_RUNNER === null;
const V1_16_0_CODEX_HOOKS = readTaggedReleaseFile(
  "1.16.0",
  "workflow/hooks/agent-config/codex-hooks.json",
);
const V1_16_0_BASH_RUNNER = readTaggedReleaseFile(
  "1.16.0",
  "workflow/hooks/run-with-bash.mjs",
);
const V1_16_0_LAUNCH_RUNTIME = readTaggedReleaseFile(
  "1.16.0",
  "workflow/hooks/hook-launch-runtime.mjs",
);
const V1_16_0_PACKAGE_MIGRATION_UNAVAILABLE =
  V1_16_0_CODEX_HOOKS === null ||
  V1_16_0_BASH_RUNNER === null ||
  V1_16_0_LAUNCH_RUNTIME === null;

/** Replay both policies through their registered commands after installation or Sync. */
function assertInstalledCodexPolicy(target: string): void {
  assertInstalledCodexShellPolicy(target);

  for (const [operation, status] of [
    ["get_pr_info", 0],
    ["fetch_pr", 0],
    ["update_pull_request", 2],
    ["merge_pull_request", 2],
    ["add_issue_labels", 2],
    ["add_comment_to_issue", 2],
    ["get_pr_info_extra", 2],
  ] as const) {
    const name = "mcp__codex_apps__github_" + operation;
    const git = readInstalledCodexDenyHandler(
      target,
      name,
      "deny-git-mutations.mjs",
    );
    assertCodexGitHubDecision(target, git, name, status);
  }
}

describe("packaged hook installation canary", () => {
  // Side effects: extracts a disposable archive and removes its evaluator to detect fallback to the checkout.
  it("checks both guards from the archived CLI and fails when its evaluator is missing", () => {
    const { packedPackageRoot, packedCliLaunchPath } = preparePackedCliLaunch();
    const target = makeDisposablePackageWorkspace("check-consumer");
    for (const [command, verdict] of [
      ["git status", "ALLOW"],
      ["gh pr merge 1", "BLOCK"],
    ] as const) {
      const args = ["hooks", "check", command, "--format"];
      const text = runPackedCli(packedCliLaunchPath, [...args, "text"], target);
      const json = runPackedCli(packedCliLaunchPath, [...args, "json"], target);
      assert.equal(text.status, 0, text.stderr);
      assert.equal(json.status, 0, json.stderr);
      const report = JSON.parse(json.stdout);
      assert.equal(report.guards[0].verdict, "ALLOW");
      assert.equal(report.guards[1].verdict, verdict);
      assert.ok(text.stdout.includes(report.scope));
      for (const row of report.guards) {
        assert.ok(text.stdout.includes(`${row.guard}: ${row.verdict}`));
        if (row.reason) assert.ok(text.stdout.includes(row.reason));
      }
    }
    rmSync(join(packedPackageRoot, "workflow/hooks/policy-evaluation.mjs"));
    const missing = runPackedCli(
      packedCliLaunchPath,
      ["hooks", "check", "git status", "--format", "json"],
      target,
    );
    assert.equal(missing.status, 1, missing.stderr);
    assert.equal(missing.stdout, "");
    assert.match(missing.stderr, /packaged policy evaluator.*unavailable/iu);
  });

  // An npm consumer must receive the same explicit deadline context as the source candidate.
  it("delivers Codex deadline feedback from archived launcher bytes", () => {
    const packedPackageRoot = extractPackedCandidate();
    const disposableConsumerPath =
      makeDisposablePackageWorkspace("packed-consumer");
    const packedLauncherPath = installPackedCanaryBytes(
      packedPackageRoot,
      disposableConsumerPath,
    );

    assert.equal(
      readFileSync(packedLauncherPath, "utf8"),
      readFileSync(
        join(PROJECT_ROOT, "workflow", "hooks", "run-hook.mjs"),
        "utf8",
      ),
      "npm archive must contain the candidate launcher bytes",
    );
    assert.equal(
      readFileSync(
        join(
          disposableConsumerPath,
          ".goat-flow",
          "hooks",
          "hook-provider-adapters.mjs",
        ),
        "utf8",
      ),
      readFileSync(
        join(PROJECT_ROOT, "workflow", "hooks", "hook-provider-adapters.mjs"),
        "utf8",
      ),
      "npm archive must contain the candidate provider adapter bytes",
    );
    assert.equal(
      readFileSync(
        join(
          disposableConsumerPath,
          ".goat-flow",
          "hooks",
          "hook-launch-runtime.mjs",
        ),
        "utf8",
      ),
      readFileSync(
        join(PROJECT_ROOT, "workflow", "hooks", "hook-launch-runtime.mjs"),
        "utf8",
      ),
      "npm archive must contain the candidate launch runtime bytes",
    );

    const canaryResult = runPackedDeadlineCanary(
      disposableConsumerPath,
      packedLauncherPath,
    );
    assert.equal(canaryResult.status, 0, canaryResult.stderr);
    assert.equal(canaryResult.signal, null);
    // Empty packed stdout would mean source proof hid a release artifact failure.
    assert.notEqual(canaryResult.stdout.trim(), "");
    const providerResponse = JSON.parse(canaryResult.stdout) as {
      hookSpecificOutput?: {
        hookEventName?: string;
        additionalContext?: string;
      };
    };
    const modelVisibleContext =
      providerResponse.hookSpecificOutput?.additionalContext ?? "";
    // Empty context means a package user cannot see why analyzer feedback was skipped.
    assert.notEqual(modelVisibleContext, "");
    assert.equal(
      providerResponse.hookSpecificOutput?.hookEventName,
      "PostToolUse",
    );
    assert.match(modelVisibleContext, /gruff-code-quality: UNAVAILABLE/u);
    assert.match(modelVisibleContext, /execution-timeout/u);
    assert.match(
      modelVisibleContext,
      /hook exceeded its deadline; process-tree termination was requested/u,
    );
    assert.equal(canaryResult.stderr, "");
    assert.ok(
      CODEX_GRUFF_LAUNCHER_DEADLINE_MS <
        CODEX_GRUFF_HOST_TIMEOUT_SECONDS * 1_000,
      "packed registration must leave Codex time to render feedback",
    );
  });

  // Writes an installed Codex project and its upgrades. The registered handler must preserve the clock and permission decisions.
  it("preserves custom hooks and releases session selections when packaged timing advice is disabled", () => {
    const { packedCliLaunchPath } = preparePackedCliLaunch();
    const project = makeDisposablePackageWorkspace("timing-opt-out");
    /**
     * Runs an install, hook toggle or timing selection through the packaged CLI and fails the test if the consumer would see an error.
     *
     * @param args - command and flags as entered in the disposable consumer project
     * @returns nothing after a successful command
     */
    function runConsumerCommand(...args: string[]) {
      const result = runPackedCli(packedCliLaunchPath, args, project);
      assert.equal(result.status, 0, result.stderr || result.stdout);
    }
    runConsumerCommand("install", project, "--agent", "codex");
    const configPath = join(project, ".codex", "hooks.json");
    const settings = JSON.parse(readFileSync(configPath, "utf8"));
    const original = settings.hooks.PreToolUse;
    assert.ok(!JSON.stringify(original).includes("milestone-timing.mjs"));
    original.push({
      matcher: "Bash",
      hooks: [{ type: "command", command: "echo custom-hook" }],
    });
    writeFileSync(configPath, JSON.stringify(settings));
    runConsumerCommand("hooks", "enable", "milestone-timing", project);
    runConsumerCommand("install", project, "--agent", "codex");
    const enabled = JSON.parse(readFileSync(configPath, "utf8")).hooks
      .PreToolUse;
    const timing = enabled.filter((group: unknown) =>
      entryReferencesScript(group, "milestone-timing.mjs"),
    );
    assert.equal(timing.length, 1);
    assert.match("Bash", new RegExp(timing[0].matcher));
    const launch = agentHookSpawnDescriptor({
      form: "shell",
      ...timing[0].hooks[0],
    });
    const session = "packaged-check";
    const explicit = ["--agent", "codex", "--session-id", session];
    const path = join(project, ".goat-flow", "plans", "trial", "M01-clock.md");
    mkdirSync(dirname(path), { recursive: true });
    const source =
      "# M01: Clock\n\n**Status:** in-progress\n**Effort estimate:** ~1 min agent-time (1 product / 0 proof / 0 other)\n**Actual:** _\n\n## Objective\n\nRead a file.\n";
    writeFileSync(path, source);
    writeFileSync(join(project, "colour.txt"), "indigo");

    /** Spawn the installed handler, which may write one sent marker. Return its context or null for silence. */
    function reminder(overrides: Record<string, string> = {}) {
      const before = readFileSync(path);
      const result = spawnSync(launch.command, launch.args, {
        cwd: project,
        encoding: "utf8",
        timeout: 30_000,
        input: JSON.stringify({
          cwd: project,
          session_id: session,
          hook_event_name: "PreToolUse",
          tool_name: "Bash",
          tool_input: { command: "cat colour.txt" },
          ...overrides,
        }),
      });
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readFileSync(path), before);
      if (!result.stdout) return null;
      const output = JSON.parse(result.stdout);
      const advice = output.hookSpecificOutput.additionalContext;
      assert.deepEqual(output, {
        hookSpecificOutput: {
          hookEventName: "PreToolUse",
          additionalContext: advice,
        },
      });
      return advice;
    }

    assert.equal(reminder(), null);
    const automatic = runPackedCli(
      packedCliLaunchPath,
      ["plans", "time", "select", path, "--current-session"],
      project,
      {
        PATH: process.env.PATH,
        SystemRoot: process.env.SystemRoot,
        GOAT_FLOW_CODEX_MODE: "interactive",
        CODEX_VERSION: "0.179.0",
        CODEX_SESSION_ID: session,
        CODEX_THREAD_ID: session,
      },
    );
    assert.equal(automatic.status, 0, automatic.stderr);
    assert.ok(!automatic.stdout.includes(session));
    if (
      process.platform === "linux" &&
      process.arch === "x64" &&
      release().includes("microsoft-standard-WSL2")
    ) {
      assert.equal(JSON.parse(automatic.stdout).outcome, "selected");
    } else {
      assert.equal(JSON.parse(automatic.stdout).outcome, "manual-fallback");
      assert.equal(reminder(), null);
      runConsumerCommand("plans", "time", "select", path, ...explicit);
    }
    assert.equal(reminder({ session_id: "other" }), null);
    assert.equal(reminder({ agent_id: "child", agent_type: "explorer" }), null);
    assert.ok(reminder()?.includes(path));
    assert.equal(reminder(), null);
    runConsumerCommand("plans", "time", "start", path, "--category", "product");
    assert.equal(reminder(), null);
    runConsumerCommand("plans", "time", "stop", path);
    const paused = readFileSync(path, "utf8");
    assert.ok(reminder()?.includes(path));
    assert.equal(reminder(), null);
    const other = join(dirname(path), "M02-clock.md");
    writeFileSync(other, source.replace("M01", "M02"));
    runConsumerCommand("plans", "time", "select", other, ...explicit);
    assert.ok(reminder()?.includes(other));
    runConsumerCommand("plans", "time", "release", project, ...explicit);
    assert.equal(reminder(), null);
    runConsumerCommand("plans", "time", "select", path, ...explicit);
    assert.ok(reminder()?.includes(path));
    runConsumerCommand("hooks", "disable", "milestone-timing", project);
    runConsumerCommand("install", project, "--agent", "codex");
    assert.deepEqual(
      JSON.parse(readFileSync(configPath, "utf8")).hooks.PreToolUse,
      original,
    );
    assert.equal(readFileSync(path, "utf8"), paused);
    const bindings = join(project, ".goat-flow", "state", "milestone-timing");
    assert.deepEqual(existsSync(bindings) ? fs.readdirSync(bindings) : [], []);
  });

  // Run the archived CLI in one disposable project. Replace its corpus to exercise review, repeat Sync and audit on the same files.
  it("runs fresh install through the archived CLI bin", () => {
    const consumer = makeDisposablePackageWorkspace("isolated-consumer");
    const { packedPackageRoot, packedCliLaunchPath } = installPackedCandidate(
      consumer,
      packCandidate(),
    );
    const restricted = restrictedConsumerEnvironment(
      makeDisposablePackageWorkspace("install-process-proof"),
    );
    for (const key of Object.keys(restricted)) {
      if (key.toUpperCase() === "NODE_PATH") delete restricted[key];
    }
    verifyInstalledLibrary(consumer, packedPackageRoot, restricted);
    const packedVersionResult = runPackedCli(
      packedCliLaunchPath,
      ["--version"],
      consumer,
      restricted,
    );
    assert.equal(
      packedVersionResult.status,
      0,
      packedVersionResult.stderr || packedVersionResult.stdout,
    );
    assert.equal(
      packedVersionResult.stdout.trim(),
      `goat-flow v${PACKAGE_VERSION}`,
    );

    const freshProjectPath = makeDisposablePackageWorkspace("fresh-non-git");
    const freshInstallResult = runPackedCli(
      packedCliLaunchPath,
      ["install", freshProjectPath, "--agent", "codex"],
      freshProjectPath,
      restricted,
    );
    assert.equal(
      freshInstallResult.status,
      0,
      freshInstallResult.stderr || freshInstallResult.stdout,
    );
    assert.equal(existsSync(join(freshProjectPath, ".git")), false);
    assert.equal(
      readFileSync(
        join(freshProjectPath, ".goat-flow", "hooks", "run-hook.mjs"),
        "utf8",
      ),
      readFileSync(
        join(packedPackageRoot, "workflow", "hooks", "run-hook.mjs"),
        "utf8",
      ),
    );
    const template = join(packedPackageRoot, "workflow/hooks/deny-dangerous");
    assert.equal(existsSync(join(template, "corpus.json")), false);
    const smoke = readFileSync(join(template, "corpus.smoke.json"));
    assert.equal(JSON.parse(smoke.toString()).rows.length, 170);
    const corpusPath = ".goat-flow/hooks/deny-dangerous/corpus.json";
    const installed = join(freshProjectPath, corpusPath);
    assert.deepEqual(readFileSync(installed), smoke);
    for (const policy of ["deny-dangerous", "deny-git-mutations"]) {
      const script = join(
        freshProjectPath,
        ".goat-flow/hooks",
        policy + ".mjs",
      );
      const probe = runPackedCli(
        script,
        ["--self-test=smoke"],
        freshProjectPath,
        restricted,
      );
      assert.equal(probe.status, 0, probe.stderr);
      assert.match(probe.stdout, /PASS:.*mode=smoke/u);
      for (const mode of ["--self-test", "--self-test=full"]) {
        const full = runPackedCli(script, [mode], freshProjectPath, restricted);
        assert.equal(full.status, 1, full.stderr);
        assert.match(full.stderr, /smoke-only/u);
        assert.doesNotMatch(full.stdout + full.stderr, /PASS:/u);
      }
    }
    assert.equal(
      existsSync(join(packedPackageRoot, "test/fixtures/hooks-bash")),
      false,
    );
    assertInstalledCodexPolicy(freshProjectPath);
    // Run the installed policy script directly under the restricted environment, so the spawn journal below also covers policy runs.
    for (const [command, status] of [
      ["echo safe", 0],
      ["rm -rf /", 2],
    ] as const) {
      const candidate = spawnSync(
        process.execPath,
        [
          join(freshProjectPath, ".goat-flow/hooks/deny-dangerous.mjs"),
          "--root",
          freshProjectPath,
        ],
        {
          cwd: freshProjectPath,
          env: restricted,
          encoding: "utf8",
          input: JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
        },
      );
      assert.equal(
        candidate.status,
        status,
        candidate.stderr || candidate.stdout,
      );
    }
    const journal = readFileSync(restricted.GOAT_TEST_SPAWN_LOG ?? "", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { event: string });
    assert.ok(journal.some((entry) => entry.event === "loaded"));
    assert.equal(
      journal.filter((entry) => entry.event === "denied").length,
      0,
      "archived installer and candidate policy must launch no shell tools",
    );

    // A mixed-version upgrade starts with a full corpus and no trusted record for that path.
    const statePath = join(
      freshProjectPath,
      ".goat-flow/state/install/managed.json",
    );
    const state = JSON.parse(readFileSync(statePath, "utf8"));
    state.files = state.files.filter(
      (row: { path: string }) => row.path !== corpusPath,
    );
    writeFileSync(statePath, canonicalManagedInstallStateBytes(state));
    writeFileSync(
      installed,
      readFileSync(
        join(PROJECT_ROOT, "workflow/hooks/deny-dangerous/corpus.json"),
      ),
    );
    const synced = reviewAndSyncPackedHooks(
      packedPackageRoot,
      packedCliLaunchPath,
      freshProjectPath,
      [corpusPath],
    );
    assert.equal(synced.status, 0, synced.stderr || synced.stdout);
    assert.deepEqual(readFileSync(installed), smoke);

    // Install leaves project guidance to setup. Supply the selected instruction and check the guardrail result independently.
    writeFileSync(join(freshProjectPath, "AGENTS.md"), "# Consumer project\n");
    const auditGuard = () => {
      const audit = runPackedCli(
        packedCliLaunchPath,
        ["audit", ".", "--agent", "codex", "--format", "json"],
        freshProjectPath,
      );
      assert.ifError(audit.error);
      return JSON.parse(audit.stdout).scopes.agent.checks.find(
        (check: { id: string }) => check.id === "agent-guardrails",
      );
    };
    assert.equal(auditGuard().status, "pass");
    // A later local edit must remain visible to audit and require its own review.
    const local = smoke
      .toString()
      .replace('"caseCount": 170', '"caseCount": 169');
    writeFileSync(installed, local);
    const changed = auditGuard();
    assert.equal(changed.status, "fail");
    assert.match(changed.failure.message, /corpus\.json for codex differs/u);
    const refused = runPackedCli(
      packedCliLaunchPath,
      ["hooks", "sync", freshProjectPath],
      freshProjectPath,
    );
    assert.equal(refused.status, 1, refused.stderr || refused.stdout);
    assert.match(refused.stderr, /review and explicitly replace/u);
    assert.equal(readFileSync(installed, "utf8"), local);
  });

  it("restores connector coverage on sync from the Bash-only Codex Git matcher", () => {
    const { packedCliLaunchPath } = installPackedCandidate(
      makeDisposablePackageWorkspace("sync-consumer"),
      packCandidate(),
    );
    const target = makeDisposablePackageWorkspace("sync-github");
    const install = runPackedCli(
      packedCliLaunchPath,
      ["install", target, "--agent", "codex"],
      target,
    );
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const path = join(target, ".codex", "hooks.json");
    const settings = JSON.parse(readFileSync(path, "utf8"));
    const groups = settings.hooks.PreToolUse;
    const owned = groups.filter((group: unknown) =>
      entryReferencesScript(group, "deny-git-mutations.mjs"),
    );
    assert.equal(owned.length, 1);
    // v1.19.0 shipped the same launcher with only the Bash matcher.
    owned[0].matcher = "Bash";
    const custom = {
      matcher: "Bash",
      hooks: [{ type: "command", command: "node custom-hook.mjs" }],
    };
    groups.push(custom);
    writeFileSync(path, JSON.stringify(settings));
    assert.throws(
      () =>
        readInstalledCodexDenyHandler(
          target,
          "mcp__codex_apps__github_update_pull_request",
          "deny-git-mutations.mjs",
        ),
      /Expected one deny-git-mutations\.mjs handler/u,
    );

    const sync = runPackedCli(
      packedCliLaunchPath,
      ["hooks", "sync", target],
      target,
    );
    assert.equal(sync.status, 0, sync.stderr || sync.stdout);
    const updated = JSON.parse(readFileSync(path, "utf8")).hooks.PreToolUse;
    assert.deepEqual(
      updated.filter((group: unknown) =>
        entryReferencesScript(group, "custom-hook.mjs"),
      ),
      [custom],
    );
    assertInstalledCodexPolicy(target);
  });

  // Retain exact 1.16.0 launcher migration and user-owned rows alongside a fresh archived install.
  it(
    "runs fresh install and 1.16.0 sync through the archived CLI bin",
    { skip: V1_16_0_PACKAGE_MIGRATION_UNAVAILABLE },
    () => {
      // The skip above handles shallow clones; release proof preflights both tagged objects before selecting this case.
      assert.ok(V1_16_0_CODEX_HOOKS);
      assert.ok(V1_16_0_BASH_RUNNER);
      assert.ok(V1_16_0_LAUNCH_RUNTIME);
      const { packedPackageRoot, packedCliLaunchPath } =
        preparePackedCliLaunch();
      const packedVersionResult = runPackedCli(
        packedCliLaunchPath,
        ["--version"],
        packedPackageRoot,
      );
      assert.equal(
        packedVersionResult.status,
        0,
        packedVersionResult.stderr || packedVersionResult.stdout,
      );
      assert.equal(
        packedVersionResult.stdout.trim(),
        `goat-flow v${PACKAGE_VERSION}`,
      );

      const freshProjectPath = makeDisposablePackageWorkspace(
        "fresh-direct-predecessor",
      );
      const freshInstallResult = runPackedCli(
        packedCliLaunchPath,
        ["install", freshProjectPath, "--agent", "codex"],
        freshProjectPath,
      );
      assert.equal(
        freshInstallResult.status,
        0,
        freshInstallResult.stderr || freshInstallResult.stdout,
      );
      assertInstalledCodexPolicy(freshProjectPath);

      const upgradedProjectPath =
        makeDisposablePackageWorkspace("upgrade-1-16-0");
      mkdirSync(join(upgradedProjectPath, ".codex"), { recursive: true });
      mkdirSync(join(upgradedProjectPath, ".goat-flow", "hooks"), {
        recursive: true,
      });
      const taggedHookConfiguration = JSON.parse(
        V1_16_0_CODEX_HOOKS,
      ) as CodexHookConfiguration;
      assert.ok(taggedHookConfiguration.hooks);
      const userOwnedSibling = [{ command: "node custom-user-hook.mjs" }];
      taggedHookConfiguration.hooks.CustomEvent = userOwnedSibling;
      const predecessorHookBytes = `${JSON.stringify(taggedHookConfiguration, null, 2)}\n`;
      writeFileSync(
        join(upgradedProjectPath, ".codex", "hooks.json"),
        predecessorHookBytes,
      );
      writeFileSync(
        join(upgradedProjectPath, ".goat-flow", "hooks", "run-with-bash.mjs"),
        V1_16_0_BASH_RUNNER,
      );
      writeFileSync(
        join(upgradedProjectPath, ".goat-flow/hooks/hook-launch-runtime.mjs"),
        V1_16_0_LAUNCH_RUNTIME,
      );

      const migrationResult = reviewAndSyncPackedHooks(
        packedPackageRoot,
        packedCliLaunchPath,
        upgradedProjectPath,
        [
          ".goat-flow/hooks/run-with-bash.mjs",
          ".goat-flow/hooks/hook-launch-runtime.mjs",
        ],
      );
      assert.equal(
        migrationResult.status,
        0,
        migrationResult.stderr || migrationResult.stdout,
      );
      const installedHookBytes = readFileSync(
        join(upgradedProjectPath, ".codex", "hooks.json"),
        "utf8",
      );
      assert.notEqual(installedHookBytes, predecessorHookBytes);
      const installedHookConfiguration = JSON.parse(
        installedHookBytes,
      ) as CodexHookConfiguration;
      assert.deepEqual(
        installedHookConfiguration.hooks?.CustomEvent,
        userOwnedSibling,
      );
      assert.equal(
        readFileSync(
          join(upgradedProjectPath, ".goat-flow/hooks/run-with-bash.mjs"),
          "utf8",
        ),
        V1_16_0_BASH_RUNNER,
        "Sync preserves unclassified legacy bytes",
      );
      assert.equal(
        readFileSync(
          join(upgradedProjectPath, ".goat-flow/hooks/hook-launch-runtime.mjs"),
          "utf8",
        ),
        readFileSync(
          join(packedPackageRoot, "workflow/hooks/hook-launch-runtime.mjs"),
          "utf8",
        ),
      );
      assert.equal(
        typeof readInstalledCodexDenyHandler(upgradedProjectPath)
          .commandWindows,
        "string",
      );
      assertInstalledCodexPolicy(upgradedProjectPath);
    },
  );

  // Existing 1.15.0 users get migration proof only when the exact released fixture is available.
  it(
    "syncs a 1.15.0 install through the archived CLI bin",
    { skip: V1_15_0_PACKAGE_MIGRATION_UNAVAILABLE },
    () => {
      // The skip above handles shallow clones; these assertions narrow the exact tagged bytes.
      assert.ok(V1_15_0_CODEX_HOOKS);
      assert.ok(V1_15_0_BASH_RUNNER);
      const { packedPackageRoot, packedCliLaunchPath } =
        preparePackedCliLaunch();
      const upgradedProjectPath =
        makeDisposablePackageWorkspace("upgrade-1-15-0");
      mkdirSync(join(upgradedProjectPath, ".codex"), { recursive: true });
      mkdirSync(join(upgradedProjectPath, ".goat-flow", "hooks"), {
        recursive: true,
      });
      writeFileSync(
        join(upgradedProjectPath, ".codex", "hooks.json"),
        V1_15_0_CODEX_HOOKS,
      );
      writeFileSync(
        join(upgradedProjectPath, ".goat-flow", "hooks", "run-with-bash.mjs"),
        V1_15_0_BASH_RUNNER,
      );
      // The registered retired launcher has no saved install hash, so Sync asks for review before migrating it.
      const migrationResult = reviewAndSyncPackedHooks(
        packedPackageRoot,
        packedCliLaunchPath,
        upgradedProjectPath,
        [".goat-flow/hooks/run-with-bash.mjs"],
      );
      assert.equal(
        migrationResult.status,
        0,
        migrationResult.stderr || migrationResult.stdout,
      );
      assert.equal(existsSync(join(upgradedProjectPath, ".git")), false);
      assert.notEqual(
        readFileSync(join(upgradedProjectPath, ".codex", "hooks.json"), "utf8"),
        V1_15_0_CODEX_HOOKS,
      );
      assert.equal(
        readFileSync(
          join(upgradedProjectPath, ".goat-flow/hooks/run-with-bash.mjs"),
          "utf8",
        ),
        V1_15_0_BASH_RUNNER,
      );
      assert.equal(
        readFileSync(
          join(upgradedProjectPath, ".goat-flow/hooks/hook-launch-runtime.mjs"),
          "utf8",
        ),
        readFileSync(
          join(packedPackageRoot, "workflow/hooks/hook-launch-runtime.mjs"),
          "utf8",
        ),
      );
      assertInstalledCodexPolicy(upgradedProjectPath);
    },
  );
  // It spawns the archived installer with a preload that pauses at its second staging folder, so a real claim is left behind for recovery to confirm.
  it("recovers an interrupted archived installer only after confirmed claim recovery", async () => {
    const { packedCliLaunchPath } = preparePackedCliLaunch();
    const project = makeDisposablePackageWorkspace("interrupted-install");
    const output = makeDisposablePackageWorkspace("installer-owner");
    const preload = join(output, "pause.cjs");
    writeFileSync(
      preload,
      `const fs = require("node:fs");
const allocate = fs.mkdtempSync; let stages = 0;
fs.mkdtempSync = (prefix, ...args) => {
  if (String(prefix).includes(".goat-flow-stage.") && ++stages === 2) {
    process.stdout.write("READY\\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  return allocate(prefix, ...args);
};
require("node:module").syncBuiltinESMExports();
`,
    );
    /** Start the packaged install with the claim-holding preload, writing its standard output and error to fresh files the test reads later. */
    const spawnClaimOwner = () => {
      const streams = ["stdout", "stderr"].map((name) =>
        fs.openSync(join(output, name), "wx", 0o600),
      );
      try {
        return spawn(
          process.execPath,
          [packedCliLaunchPath, "install", project, "--agent", "codex"],
          {
            cwd: project,
            env: {
              ...process.env,
              NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(preload)}`,
            },
            stdio: ["ignore", ...streams],
          },
        );
      } finally {
        // The spawned installer has its own handles. Release the parent's copies so the fixture can clean up its captures.
        streams.forEach((descriptor) => fs.closeSync(descriptor));
      }
    };
    const owner = spawnClaimOwner();
    try {
      await new Promise<void>((resolveReady, rejectReady) => {
        const deadline = setTimeout(() => {
          clearInterval(poll);
          rejectReady(
            new Error(
              readFileSync(join(output, "stderr"), "utf8") ||
                "installer did not reach its claimed write",
            ),
          );
        }, 15000);
        const poll = setInterval(() => {
          // READY means the installer is paused at its second staging folder, holding its claims with one file already published.
          if (!readFileSync(join(output, "stdout"), "utf8").includes("READY\n"))
            return;
          clearInterval(poll);
          clearTimeout(deadline);
          resolveReady();
        }, 10);
      });
      const exited = once(owner, "exit");
      assert.equal(owner.kill("SIGKILL"), true);
      await exited;
      const state = join(project, ".goat-flow/state/install/managed.json");
      assert.deepEqual(
        (JSON.parse(readFileSync(state, "utf8")) as { receipts: unknown[] })
          .receipts,
        [],
      );
      assert.ok(
        existsSync(join(project, ".goat-flow/.gitignore")),
        "one real file was published before process death",
      );
      const retry = runPackedCli(
        packedCliLaunchPath,
        ["install", project, "--agent", "codex"],
        project,
      );
      assert.equal(retry.status, 1);
      assert.match(retry.stderr, /busy|cooperating writer/u);

      const locks = join(project, ".goat-flow/state/locks");
      const targets = fs
        .readdirSync(locks)
        .filter((name) => name.endsWith(".claim"))
        .map(
          (name) =>
            (
              JSON.parse(readFileSync(join(locks, name), "utf8")) as {
                targetPath: string;
              }
            ).targetPath,
        );
      assert.ok(targets.length > 1);
      const first = targets[0];
      assert.ok(first);
      const inspection = runPackedCli(
        packedCliLaunchPath,
        ["claims", "inspect", project, "--target", first, "--format", "json"],
        project,
      );
      assert.equal(inspection.status, 0, inspection.stderr);
      const evidence = JSON.parse(inspection.stdout) as {
        markerSha256: string;
      };
      const unconfirmed = runPackedCli(
        packedCliLaunchPath,
        [
          "claims",
          "recover",
          project,
          "--target",
          first,
          "--marker-sha256",
          evidence.markerSha256,
        ],
        project,
      );
      assert.equal(unconfirmed.status, 2);
      const confirmed = runPackedCli(
        packedCliLaunchPath,
        [
          "claims",
          "recover",
          project,
          "--target",
          first,
          "--marker-sha256",
          evidence.markerSha256,
          "--confirm-abandoned",
        ],
        project,
      );
      assert.equal(confirmed.status, 0, confirmed.stderr);
      // The terminated owner is now explicitly confirmed absent; use the same recovery primitive for the remaining inspected markers.
      for (const target of targets.slice(1)) {
        const claim = inspectPathWriteClaim(project, target);
        assert.ok(claim, `${target}`);
        assert.equal(
          removeConfirmedAbandonedPathWriteClaim(claim),
          "removed",
          `${target}`,
        );
      }
      const reapplied = runPackedCli(
        packedCliLaunchPath,
        ["install", project, "--agent", "codex"],
        project,
      );
      assert.equal(reapplied.status, 0, reapplied.stderr || reapplied.stdout);
      assert.match(reapplied.stdout, /Install verified for codex/u);
    } finally {
      // Stop a still-running fixture installer before releasing the temporary project.
      if (owner.exitCode === null && owner.signalCode === null) {
        const exited = once(owner, "exit");
        owner.kill("SIGKILL");
        await exited;
      }
    }
  });

  // The CLI from the pinned Git archive writes a complete 1.18.0 install into a disposable Codex project.
  // Run the candidate tarball's installer against that project so it encounters the earlier release's files and receipts.
  // The upgrade must refresh the security guides while preserving the v2 install schema, hook opt-outs and user files.
  it("upgrades a complete pinned 1.18.0 install while preserving disabled choices and user files", (t) => {
    const predecessor = "bd800f792968b0243eecd6983bc6f0ad9f84af3c";
    // A shallow clone may lack the prior release this upgrade builds from; CI then fails until it fetches that commit, and a local run skips.
    if (
      spawnSync("git", ["cat-file", "-e", `${predecessor}^{commit}`], {
        cwd: PROJECT_ROOT,
      }).status !== 0
    ) {
      assert.ok(
        !process.env.CI,
        `CI must fetch pinned v1.18.0 commit ${predecessor} before running upgrade coverage`,
      );
      t.skip("Pinned v1.18.0 commit is absent from local Git history");
      return;
    }
    const priorRoot = makeDisposablePackageWorkspace("release-1-18-0");
    const archive = join(priorRoot, "release.tar");
    // Build the earlier release in a disposable checkout so the upgrade starts from the user's actual installed version.
    for (const [command, args, cwd] of [
      ["git", ["archive", predecessor, "--output", archive], PROJECT_ROOT],
      ["tar", ["-xf", basename(archive)], priorRoot],
    ] as const) {
      const seeded = spawnSync(command, [...args], {
        cwd,
        encoding: "utf8",
      });
      assert.equal(seeded.status, 0, seeded.stderr);
    }
    assert.equal(
      JSON.parse(readFileSync(join(priorRoot, "package.json"), "utf8")).version,
      "1.18.0",
    );
    symlinkSync(
      join(PROJECT_ROOT, "node_modules"),
      join(priorRoot, "node_modules"),
      process.platform === "win32" ? "junction" : "dir",
    );
    const project = makeDisposablePackageWorkspace("upgrade-1-18-0");
    mkdirSync(join(project, ".goat-flow"));
    writeFileSync(
      join(project, ".goat-flow/config.yaml"),
      'version: "1.18.0"\nhooks:\n  deny-dangerous: {enabled: false}\n  deny-git-mutations: {enabled: false}\n  gruff-code-quality: {enabled: false}\n',
    );
    const userPath = join(project, "user-notes.txt");
    writeFileSync(userPath, "User notes survive the supported upgrade.\n");
    const oldInstall = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(priorRoot, "src/cli/cli.ts"),
        "install",
        project,
        "--agent",
        "codex",
      ],
      { cwd: priorRoot, encoding: "utf8", timeout: 120_000 },
    );
    assert.equal(oldInstall.status, 0, oldInstall.stderr || oldInstall.stdout);
    const statePath = join(project, ".goat-flow/state/install/managed.json");
    const priorState = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(priorState.schemaVersion, "goat-flow.install-state.v2");
    const { packedPackageRoot, packedCliLaunchPath } = preparePackedCliLaunch();
    const candidateCliBytes = readFileSync(packedCliLaunchPath);
    const restricted = restrictedConsumerEnvironment(
      makeDisposablePackageWorkspace("upgrade-spawn-proof"),
    );
    const upgraded = runPackedCli(
      packedCliLaunchPath,
      ["install", project, "--agent", "codex"],
      project,
      restricted,
    );
    assert.equal(upgraded.status, 0, upgraded.stderr || upgraded.stdout);
    assert.match(upgraded.stdout, /Install verified for codex/u);
    assertInstalledSecurityGuidance(
      project,
      packedPackageRoot,
      ".agents/skills",
    );
    assert.equal(
      readFileSync(userPath, "utf8"),
      "User notes survive the supported upgrade.\n",
    );
    const choices = readPolicyChoices(project);
    // Both saved opt-outs must survive the upgrade.
    for (const id of ["deny-dangerous", "deny-git-mutations"])
      assert.equal(choices[id], false);
    const config = loadConfig(project);
    assert.equal(config.valid, true);
    assert.equal(config.config.hooks["gruff-code-quality"]?.enabled, false);
    const currentState = JSON.parse(readFileSync(statePath, "utf8"));
    assert.equal(currentState.schemaVersion, priorState.schemaVersion);
    assert.ok(currentState.receipts.length >= priorState.receipts.length);
    assert.ok(
      currentState.files.some(
        (row: { path: string }) =>
          row.path === ".goat-flow/hooks/deny-dangerous.mjs",
      ),
    );
    const handler = readInstalledCodexDenyHandler(project);
    const launch = agentHookSpawnDescriptor({ form: "shell", ...handler });
    const disabled = spawnSync(launch.command, launch.args, {
      cwd: project,
      env: restricted,
      encoding: "utf8",
      input: JSON.stringify({
        tool_name: "Bash",
        tool_input: { command: "rm -rf /" },
      }),
      timeout: 30_000,
    });
    assert.equal(disabled.status, 0, disabled.stderr || disabled.stdout);
    assert.equal(disabled.stdout, "");
    assert.equal(disabled.stderr, "");
    assert.deepEqual(readFileSync(packedCliLaunchPath), candidateCliBytes);
    assert.deepEqual(
      readFileSync(join(project, ".goat-flow/hooks/run-hook.mjs")),
      readFileSync(join(packedPackageRoot, "workflow/hooks/run-hook.mjs")),
    );
    const journal = readFileSync(restricted.GOAT_TEST_SPAWN_LOG ?? "", "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.ok(journal.some((row) => row.event === "loaded"));
    assert.equal(journal.filter((row) => row.event === "denied").length, 0);
  });
});
