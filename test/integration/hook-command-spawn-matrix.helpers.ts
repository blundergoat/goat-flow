/**
 * Replay saved hook commands for the provider matrix and archived package tests.
 *
 * The Windows cases exercise Antigravity's argument quoting through cmd.exe and Codex's command and input through PowerShell.
 * Diagnostic controls isolate failures in the shell, working directory or Node startup.
 */
import assert from "node:assert/strict";
import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from "node:child_process";
import {
  closeSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { it } from "node:test";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { agentHookSpawnDescriptor } from "../../src/cli/hook-spawn-descriptor.js";
import { entryReferencesScript } from "../../src/cli/server/agent-hook-command.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";

/**
 * Run the handler with file-backed streams so it can read the entire payload and reach the end of input.
 * Return stdout and stderr as UTF-8 text alongside the child's exit status and other process metadata.
 *
 * Side effects: starts a child process and removes its temporary stream files after reading the results.
 */
export function runWithFileStreams(
  command: string,
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
  payload?: string,
) {
  const directory = mkdtempSync(join(tmpdir(), "goat-spawn-matrix-streams-"));
  const stdoutPath = join(directory, "stdout");
  const stderrPath = join(directory, "stderr");
  const descriptors: number[] = [];
  try {
    let stdin: number | "ignore" = "ignore";
    if (payload !== undefined) {
      const inputPath = join(directory, "stdin");
      writeFileSync(inputPath, payload, { flag: "wx", mode: 0o600 });
      stdin = openSync(inputPath, "r");
      descriptors.push(stdin);
    }
    const stdout = openSync(stdoutPath, "wx", 0o600);
    descriptors.push(stdout);
    const stderr = openSync(stderrPath, "wx", 0o600);
    descriptors.push(stderr);
    const result = spawnSync(command, args, {
      ...options,
      stdio: [stdin, stdout, stderr],
    });
    return {
      ...result,
      stdout: readFileSync(stdoutPath, "utf8"),
      stderr: readFileSync(stderrPath, "utf8"),
    };
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Spawn Codex's exact current-platform command field with a provider payload on stdin.
 * By default the helper writes the payload to a temporary file and removes it after the child exits.
 */
export function runRegisteredCodexHandler(
  projectRoot: string,
  handler: { command: string; commandWindows: string },
  payload: string,
  options: {
    environment?: NodeJS.ProcessEnv;
    stdin?: "file" | "pipe";
  } = {},
): ReturnType<typeof spawnSync> {
  const selected = agentHookSpawnDescriptor({ form: "shell", ...handler });
  const spawnOptions = {
    cwd: projectRoot,
    encoding: "utf8" as const,
    env: { ...(options.environment ?? process.env), ...selected.env },
    timeout: 60_000,
  };
  // Explicit pipe variants retain the Windows transport regression; ordinary replays need finite EOF.
  if (options.stdin === "pipe") {
    return spawnSync(selected.command, selected.args, {
      ...spawnOptions,
      input: payload,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  return runWithFileStreams(
    selected.command,
    selected.args,
    spawnOptions,
    payload,
  );
}

/** Match the delivered tool before choosing the managed command. Row order can change during Sync. */
export function readInstalledCodexDenyHandler(
  projectRoot: string,
  toolName = "Bash",
  script = "deny-dangerous.mjs",
): { command: string; commandWindows: string } {
  const config = JSON.parse(
    readFileSync(join(projectRoot, ".codex", "hooks.json"), "utf8"),
  );
  const groups: Array<{
    matcher: string;
    hooks: Array<{ command: string; commandWindows: string }>;
  }> = config.hooks.PreToolUse;
  const matching = groups
    .filter(
      (group) => group.matcher && new RegExp(group.matcher, "u").test(toolName),
    )
    .flatMap((group) => group.hooks)
    .filter((handler) => entryReferencesScript(handler, script));
  assert.equal(
    matching.length,
    1,
    `Expected one ${script} handler for ${toolName}`,
  );
  const { command, commandWindows } = matching[0]!;
  assert.ok(
    command && commandWindows,
    "Both platform commands must be installed",
  );
  return { command, commandWindows };
}

/** Run the installed Bash registrations with inert command text and check which policy blocks it. */
export function assertInstalledCodexShellPolicy(target: string): void {
  for (const [script, command, status] of [
    ["deny-dangerous.mjs", "echo safe", 0],
    ["deny-dangerous.mjs", "rm -rf /", 2],
    ["deny-git-mutations.mjs", "gh pr create --fill", 2],
  ] as const) {
    const handler = readInstalledCodexDenyHandler(target, "Bash", script);
    const result = runRegisteredCodexHandler(
      target,
      handler,
      JSON.stringify({ tool_name: "Bash", tool_input: { command } }),
    );
    assert.equal(result.status, status, String(result.stderr));
    if (status === 2) assert.match(String(result.stderr), /^BLOCKED:/u);
  }
}

/**
 * Spawn the saved Git handler with an inert connector event. No GitHub request is sent.
 * An exit of 2 must identify the connector policy so a launcher failure cannot satisfy the check.
 */
export function assertCodexGitHubDecision(
  projectRoot: string,
  handler: { command: string; commandWindows: string },
  toolName: string,
  expectedStatus: 0 | 2,
): void {
  const payload = JSON.stringify({
    tool_name: toolName,
    tool_input: toolName.endsWith("_update_pull_request")
      ? { state: "closed" }
      : {},
  });
  const result = runRegisteredCodexHandler(projectRoot, handler, payload);
  assert.equal(result.status, expectedStatus, `${toolName}: ${result.stderr}`);
  assert.equal(result.stdout, "");
  if (expectedStatus === 0) assert.equal(result.stderr, "");
  else
    assert.match(
      String(result.stderr),
      /^BLOCKED: Policy repository: GitHub connector/u,
    );
}

/**
 * Replay both policies through the installed commands after installation or Sync.
 * Spawns the saved handlers with inert shell and connector inputs.
 *
 * @param target - disposable project whose saved Codex hooks are exercised
 */
export function assertInstalledCodexPolicy(target: string): void {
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

type ReplayVariant = {
  environment: "full" | "managed";
  values: NodeJS.ProcessEnv;
  stdin: "file" | "pipe";
};

type FileStreamRunner = (
  command: string,
  args: string[],
  options: SpawnSyncOptionsWithStringEncoding,
  payload?: string,
) => ReturnType<typeof spawnSync>;

/** Match Go syscall.appendEscapeArg, used by Antigravity's exec.Command("cmd", "/c", command).
 * Source: https://go.dev/src/syscall/exec_windows.go (appendEscapeArg).
 */
export function goWindowsEscapeArg(argument: string): string {
  // An empty argument still needs a pair of quotes, or Windows drops it from the command line.
  if (argument.length === 0) return '""';
  const hasSpace = /[ \t]/u.test(argument);
  let escaped = hasSpace ? '"' : "";
  let slashes = 0;
  // Escape quotes and the backslashes before them, the way Go's Windows launcher does.
  for (const character of argument) {
    if (character === '"') {
      escaped += "\\".repeat(slashes + 1);
      slashes = 0;
    } else if (character === "\\") {
      slashes++;
    } else {
      slashes = 0;
    }
    escaped += character;
  }
  return hasSpace ? escaped + "\\".repeat(slashes) + '"' : escaped;
}

/**
 * Record the argv Node receives through Go's cmd launch in a caller-owned temporary project, and assert it is the registered hook's argv.
 * It writes the probe files into the project and spawns cmd.exe to run the command.
 *
 * @param root - caller-owned temporary project that receives `.agents`, the hook install and the argv recorder
 * @param hookId - policy hook whose Antigravity registration is launched
 * @param install - caller step that installs the hook files into the project before registration
 * @returns nothing; fails the test when cmd exits non-zero or Node sees other argv or another working directory
 */
export function assertAntigravityWindowsArgv(
  root: string,
  hookId: string,
  install: (root: string) => void,
): void {
  mkdirSync(join(root, ".agents"));
  install(root);
  const spec = getHookSpec(hookId);
  assert.ok(spec);
  writeAgentHookState(root, PROFILES.antigravity, spec, true);
  const config = JSON.parse(
    readFileSync(join(root, ".agents/hooks.json"), "utf8"),
  );
  const command = config[hookId].PreToolUse[0].hooks[0].command as string;
  const recorder = join(root, "record-argv.cjs");
  writeFileSync(
    recorder,
    "console.log(JSON.stringify({args:process.argv.slice(2),cwd:process.cwd()}));process.exit(0);\n",
  );
  const result = spawnSync("cmd.exe", ["/c", goWindowsEscapeArg(command)], {
    cwd: join(root, ".agents"),
    encoding: "utf8",
    windowsVerbatimArguments: true,
    env: {
      ...process.env,
      PATH: `${join(process.execPath, "..")};${process.env.PATH ?? ""}`,
      NODE_OPTIONS: `--require="${recorder.replaceAll("\\", "/")}"`,
    },
    timeout: 10_000,
  });
  assert.equal(
    result.status,
    0,
    `status=${result.status}\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.deepEqual(JSON.parse(result.stdout), {
    args: [
      `.goat-flow/hooks/${hookId}.mjs`,
      "antigravity",
      "CLAUDE_PROJECT_DIR",
      ".agents/hooks.json",
      ".goat-flow/hooks/run-hook.mjs",
    ],
    cwd: join(root, ".agents"),
  });
}

/** Register both policy argv regressions while leaving fixture cleanup with the owning suite. */
export function registerAntigravityWindowsArgvTests(
  disposableParents: string[],
  install: (root: string) => void,
): void {
  for (const hookId of ["deny-dangerous", "deny-git-mutations"]) {
    it(
      `Antigravity cmd launch preserves ${hookId} argv from .agents`,
      { skip: process.platform !== "win32" },
      () => {
        const root = mkdtempSync(join(tmpdir(), "goat-antigravity-cmd-"));
        disposableParents.push(root);
        assertAntigravityWindowsArgv(root, hookId, install);
      },
    );
  }
}

/**
 * Emit metadata immediately so CI process samples can be matched to each replay.
 * @param details - Stage, transport and result metadata; never payloads or environment values.
 */
export function recordWindowsReplayStage(
  details: Record<string, string | number | null>,
): void {
  process.stderr.write(
    `codex-windows-stage ${JSON.stringify({
      time: new Date().toISOString(),
      pid: process.pid,
      ...details,
    })}\n`,
  );
}

/**
 * Compare shell startup and direct Node replay without replacing the registered-command assertions.
 * Each control runs alone because a Windows failure can come from PowerShell startup, the working directory, Node startup or the module path.
 * Managed variants compare the module path present, absent, then restored, to distinguish its effect from probe order.
 *
 * @param projectRoot - fixture project each control runs in
 * @param command - Registered non-Windows command, decoded into native Node argv for the control.
 * @param payload - hook input given only to the native Node control
 * @param variants - replay environments; only file-stdin variants run the controls
 * @param runWithFileStreams - caller's spawner for each control, given the control's payload as stdin when it has one
 * @returns nothing; each control's start, end or skip is written to stderr as a stage record
 */
export function runWindowsDiagnosticControls(
  projectRoot: string,
  command: string,
  payload: string,
  variants: readonly ReplayVariant[],
  runWithFileStreams: FileStreamRunner,
): void {
  const nativeHandler = agentHookSpawnDescriptor({ form: "shell", command });
  const locationArguments = [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "Set-Location -LiteralPath ([Environment]::CurrentDirectory); exit 0",
  ];
  for (const variant of variants.filter((row) => row.stdin === "file")) {
    for (const control of [
      {
        name: "powershell-startup",
        command: "powershell.exe",
        args: ["-NoProfile", "-NonInteractive", "-Command", "exit 0"],
        payload: undefined,
      },
      {
        name: "powershell-location",
        command: "powershell.exe",
        args: locationArguments,
        payload: undefined,
      },
      {
        name: "powershell-node-startup",
        command: "powershell.exe",
        args: [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "$global:LASTEXITCODE = $null; & node.exe -e 'process.exit(0)'; if ($null -eq $LASTEXITCODE) { exit 1 }; exit $LASTEXITCODE",
        ],
        payload: undefined,
      },
      {
        name: "native-node-hook",
        command: nativeHandler.command,
        args: nativeHandler.args,
        payload,
      },
      ...(variant.environment === "managed"
        ? (["present", "absent", "restored"] as const).map(
            (modulePathState) => ({
              name: `powershell-location-PSModulePath-${modulePathState}`,
              command: "powershell.exe",
              args: locationArguments,
              payload: undefined,
              modulePathState,
            }),
          )
        : []),
    ]) {
      let environment = variant.values;
      if ("modulePathState" in control) {
        // An absent managed value cannot establish the present and restored comparison arms.
        if (!variant.values.PSModulePath) {
          recordWindowsReplayStage({
            phase: "skip",
            probe: control.name,
            environment: variant.environment,
            reason: "managed-module-path-unavailable",
          });
          continue;
        }
        // Each arm starts from the same managed environment; removal never changes later replays.
        environment = { ...variant.values };
        if (control.modulePathState === "absent")
          delete environment.PSModulePath;
      }
      const stdin = control.payload === undefined ? "ignore" : "file";
      recordWindowsReplayStage({
        phase: "start",
        probe: control.name,
        environment: variant.environment,
        stdin,
      });
      const startedAt = performance.now();
      const result = runWithFileStreams(
        control.command,
        control.args,
        {
          cwd: projectRoot,
          encoding: "utf8",
          env: environment,
          timeout: 10_000,
        },
        control.payload,
      );
      recordWindowsReplayStage({
        phase: "end",
        probe: control.name,
        environment: variant.environment,
        stdin,
        duration_ms: Math.round(performance.now() - startedAt),
        status: result.status,
        error:
          (result.error as NodeJS.ErrnoException | undefined)?.code ?? "none",
      });
    }
  }
}

/**
 * List the PowerShell hosts on this machine that can parse registered Windows commands.
 * Windows always offers Windows PowerShell; `pwsh` joins wherever it is on PATH, which is the host Copilot uses.
 * It spawns each candidate host once to check that it starts.
 *
 * @returns each candidate that started and exited 0, `pwsh` first; empty when no host can start
 */
export function availablePowerShellHosts(): string[] {
  const windowsRoot = process.env.SystemRoot ?? process.env.WINDIR;
  const candidates = ["pwsh"];
  // Windows PowerShell has a fixed location; other hosts have only the PATH lookup.
  if (process.platform === "win32" && windowsRoot) {
    candidates.push(
      join(
        windowsRoot,
        "System32",
        "WindowsPowerShell",
        "v1.0",
        "powershell.exe",
      ),
    );
  }
  return candidates.filter(
    (candidate) =>
      spawnSync(
        candidate,
        ["-NoProfile", "-NonInteractive", "-Command", "exit 0"],
        {
          timeout: 60_000,
        },
      ).status === 0,
  );
}

/**
 * Read the `powershell` command of every Copilot row the public writer registered in one project.
 * Copilot runs this field on Windows; the fixture registers two policy rows and one Gruff row.
 */
export function registeredCopilotPowerShellCommands(
  projectRoot: string,
): string[] {
  const config = JSON.parse(
    readFileSync(join(projectRoot, ".github", "hooks", "hooks.json"), "utf8"),
  ) as { hooks: Record<string, Array<{ powershell: string }>> };
  const commands = Object.values(config.hooks)
    .flat()
    .map((row) => row.powershell);
  assert.equal(commands.length, 3, "two policy rows and one Gruff row");
  return commands;
}

/**
 * Assert every command parses without errors in each host, without running it.
 * Commands travel in the environment so test-side argument quoting cannot change the parsed text.
 */
export function assertPowerShellParses(
  hosts: string[],
  commands: string[],
): void {
  const parseScript =
    "$parseErrors = $null; $tokens = $null; [void][System.Management.Automation.Language.Parser]::ParseInput($env:GOAT_FLOW_PARSE_TEXT, [ref]$tokens, [ref]$parseErrors); @($parseErrors).Count";
  for (const host of hosts) {
    for (const command of commands) {
      const result = spawnSync(
        host,
        ["-NoProfile", "-NonInteractive", "-Command", parseScript],
        {
          encoding: "utf8",
          env: { ...process.env, GOAT_FLOW_PARSE_TEXT: command },
          timeout: 60_000,
        },
      );
      assert.equal(result.status, 0, result.stderr);
      assert.equal(
        Number(result.stdout.trim()),
        0,
        `${host} must parse this registered command:\n${command}`,
      );
    }
  }
}
