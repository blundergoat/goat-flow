/**
 * Replays disposable native hook registrations with literal input and restricted child processes.
 *
 * These transport fixtures prove the saved descriptor and each provider's reply shape, not policy parsing or live delivery.
 * Run it after changing how a hook command is registered or replayed for any provider.
 */
import assert from "node:assert/strict";
import {
  spawnSync,
  type SpawnSyncOptionsWithStringEncoding,
} from "node:child_process";
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, describe, it } from "node:test";
import { PROFILES } from "../../src/cli/detect/agents.js";
import {
  agentHookSpawnDescriptor,
  buildAgentHookDescriptor,
  entryCarriesHandlerDescriptor,
  isAgentHookJsonObject,
  type AgentHookHandlerDescriptor,
  type AgentHookJsonObject,
} from "../../src/cli/server/agent-hook-command.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import {
  restrictedConsumerEnvironment,
  resolveExecutable,
} from "../helpers/restricted-consumer-env.js";

const WORKFLOW_HOOKS = resolve(import.meta.dirname, "../../workflow/hooks");
const disposableParents: string[] = [];

/** Spawns the handler and captures its exact bytes through private files, retaining the child's process metadata. */
function runWithFileStreams(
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

/** Require successful Git setup even when completed children carry sandbox EPERM metadata. */
function initializeGit(projectRoot: string): void {
  const result = runWithFileStreams("git", ["init", "-q", projectRoot], {
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.error?.message);
  assert.equal(result.signal, null);
  assert.ok(
    !result.error || ("code" in result.error && result.error.code === "EPERM"),
    result.error?.message,
  );
}

/** Remove every fixture tree after the suite so hostile-named roots never linger. */
after(() => {
  // Each recorded parent is a suite-owned temporary directory, never a user workspace.
  for (const disposableParent of disposableParents) {
    rmSync(disposableParent, { recursive: true, force: true });
  }
});

/** Keep the proposed shell text inert inside one provider event. */
function denyPayload(shellCommand: string): string {
  return JSON.stringify({
    tool_name: "Bash",
    tool_input: { command: shellCommand },
  });
}

const NATIVE_FIXTURE_AGENTS = [
  "claude",
  "codex",
  "copilot",
  "antigravity",
] as const;
type NativeFixtureAgent = (typeof NATIVE_FIXTURE_AGENTS)[number];

/** Find the exact canonical row inside a fixture's real provider configuration. */
function nativeFixtureEntry(
  fixtureNode: unknown,
  agent: NativeFixtureAgent,
  descriptor: AgentHookHandlerDescriptor,
): AgentHookJsonObject | undefined {
  if (
    isAgentHookJsonObject(fixtureNode) &&
    entryCarriesHandlerDescriptor(fixtureNode, agent, descriptor)
  )
    return fixtureNode;
  // Plain values in the saved settings cannot hold a hook registration.
  if (fixtureNode === null || typeof fixtureNode !== "object") return undefined;
  // Search nested groups, because providers keep hook rows inside event and matcher lists.
  for (const child of Object.values(fixtureNode)) {
    const found = nativeFixtureEntry(child, agent, descriptor);
    if (found) return found;
  }
  return undefined;
}

/** Writes a disposable provider registration and transport-only Node policy fixture; no policy corpus is credited. */
function createNativePolicyFixture(agent: NativeFixtureAgent) {
  const parent = realpathSync.native(
    mkdtempSync(join(tmpdir(), "goat-native-replay-")),
  );
  disposableParents.push(parent);
  const projectRoot = join(parent, "native's flow & (quoted) [fixture] 🐐");
  const hooks = join(projectRoot, ".goat-flow/hooks");
  mkdirSync(hooks, { recursive: true });
  const spec = getHookSpec("deny-dangerous");
  assert.ok(spec);
  // Recursive directory copying can silently omit files under this Unicode Windows path.
  for (const file of spec.scriptFiles) {
    const destination = join(hooks, file);
    mkdirSync(join(destination, ".."), { recursive: true });
    cpSync(join(WORKFLOW_HOOKS, file), destination);
    assert.ok(statSync(destination).isFile(), `fixture copies ${file}`);
  }
  initializeGit(projectRoot);
  writeAgentHookState(projectRoot, PROFILES[agent], spec, true);
  const installed = buildAgentHookDescriptor(agent, ".goat-flow/hooks", spec);
  const candidate = installed;
  const configRelativePath = PROFILES[agent].hookConfigFile;
  assert.ok(configRelativePath);
  const configPath = join(projectRoot, configRelativePath);
  const config: unknown = JSON.parse(readFileSync(configPath, "utf8"));
  const row = nativeFixtureEntry(config, agent, installed);
  assert.ok(
    row,
    "public writer must create the canonical row before fixture conversion",
  );
  const saved = nativeFixtureEntry(
    JSON.parse(readFileSync(configPath, "utf8")),
    agent,
    candidate,
  );
  assert.ok(saved);
  assert.equal(entryCarriesHandlerDescriptor(saved, agent, installed), true);
  const descriptor = { ...candidate };
  descriptor.command = (
    agent === "copilot" ? saved.bash : saved.command
  ) as string;
  if (descriptor.form === "argv") descriptor.args = saved.args as string[];
  else {
    const windowsCommand =
      agent === "copilot" ? saved.powershell : saved.commandWindows;
    if (typeof windowsCommand === "string")
      descriptor.commandWindows = windowsCommand;
  }
  const observedPath = join(projectRoot, "native-observed.jsonl");
  writeFileSync(
    join(hooks, "deny-dangerous.mjs"),
    `
    import { readFileSync, appendFileSync } from "node:fs";
    import { argv, cwd } from "node:process";
    process.exitCode = await 0;
    const input=readFileSync(0,"utf8");
    appendFileSync(${JSON.stringify(observedPath)},JSON.stringify({input,args:argv.slice(2),cwd:cwd()})+"\\n");
    const blocked=JSON.parse(input).tool_input.command==="native fixture deny";
    const agent=${JSON.stringify(agent)};
    if(agent==="copilot")process.stdout.write(JSON.stringify({permissionDecision:blocked?"deny":"allow"})+"\\n");
    else if(agent==="antigravity")process.stdout.write(JSON.stringify({decision:blocked?"deny":"allow"})+"\\n");
    else if(blocked){process.stderr.write("BLOCKED: Policy destructive: Native fixture refusal.\\n");process.exitCode=2;}
  `,
  );
  const environment = restrictedConsumerEnvironment(parent);
  delete environment.CLAUDE_PROJECT_DIR;
  return { parent, projectRoot, hooks, descriptor, observedPath, environment };
}

/** Spawns the saved native fixture and reads its restricted journal without invoking a provider CLI. */
function runNativePolicyFixture(
  fixture: ReturnType<typeof createNativePolicyFixture>,
  input: string,
  cwd = fixture.projectRoot,
) {
  const journal = join(fixture.parent, "spawn-journal.jsonl");
  writeFileSync(journal, "");
  const selected = agentHookSpawnDescriptor(
    fixture.descriptor,
    process.platform,
  );
  const result = runWithFileStreams(
    selected.command === "sh" ? resolveExecutable("sh") : selected.command,
    selected.args,
    {
      cwd: selected.cwd ? join(fixture.projectRoot, selected.cwd) : cwd,
      windowsVerbatimArguments: selected.windowsVerbatimArguments,
      encoding: "utf8",
      env: { ...fixture.environment, ...selected.env },
      timeout: 15000,
    },
    input,
  );
  const events = readFileSync(journal, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  assert.equal(events.filter((event) => event.event === "denied").length, 0);
  return { ...result, events };
}

describe("native Windows Stop scan budget", () => {
  for (const [label, inherited, expected] of [
    ["unset", undefined, "4194304"],
    ["larger", "8388608", "8388608"],
    ["smaller", "524288", "524288"],
  ] as const) {
    it(
      `delivers the ${label} limit through the complete registered PowerShell command`,
      {
        skip: process.platform !== "win32",
      },
      () => {
        const root = mkdtempSync(join(tmpdir(), "goat-native-stop-budget-"));
        disposableParents.push(root);
        const spec = getHookSpec("post-turn-safety");
        assert.ok(spec);
        const hooks = join(root, ".goat-flow/hooks");
        mkdirSync(hooks, { recursive: true });
        writeFileSync(join(hooks, spec.primaryScript), "");
        writeFileSync(
          join(hooks, "run-hook.mjs"),
          "process.stdout.write(process.env.GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES ?? 'missing');export function runHookNative(){return 0;}\n",
        );
        writeAgentHookState(root, PROFILES.codex, spec, true);
        const descriptor = buildAgentHookDescriptor(
          "codex",
          ".goat-flow/hooks",
          spec,
        );
        assert.equal(descriptor.form, "shell");
        assert.ok(descriptor.commandWindows);
        const selected = agentHookSpawnDescriptor(descriptor, "win32");
        assert.equal(selected.command, "powershell.exe");
        assert.deepEqual(selected.args, [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          descriptor.commandWindows,
        ]);
        const environment = { ...process.env };
        // An absent Windows setting must remove every spelling of its case-insensitive key.
        for (const key of Object.keys(environment)) {
          if (
            [
              "GIT_DIR",
              "GIT_WORK_TREE",
              "GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES",
            ].includes(key.toUpperCase())
          )
            delete environment[key];
        }
        if (inherited !== undefined)
          environment.GOAT_FLOW_POST_TURN_SAFETY_MAX_BYTES = inherited;
        const result = spawnSync(selected.command, selected.args, {
          cwd: root,
          env: environment,
          input: "",
          encoding: "utf8",
          timeout: 15_000,
          maxBuffer: 64 * 1024,
        });
        assert.equal(result.status, 0, result.stderr);
        assert.equal(result.stdout, expected);
        assert.equal(result.stderr, "");
      },
    );
  }
});

describe("managed Node registered policy replay", () => {
  // Writes real registrations and evaluator fixtures; literal stdin and Node journals expose quoting, root or extra-process regressions.
  it("preserves hostile roots, literal input and the two/three-process descriptor families without Bash", () => {
    for (const agent of NATIVE_FIXTURE_AGENTS) {
      const fixture = createNativePolicyFixture(agent);
      const child = join(fixture.projectRoot, "child's cwd & (literal)");
      mkdirSync(child);
      const input = denyPayload("native fixture allow '$&| (literal) 🐐");
      const result = runNativePolicyFixture(fixture, input, child);
      assert.equal(result.status, 0, `${agent}: ${result.stderr}`);
      assert.equal(result.stderr, "", `${agent}`);
      const observed = JSON.parse(readFileSync(fixture.observedPath, "utf8"));
      assert.equal(observed.input, input, `${agent}`);
      assert.deepEqual(
        observed.args,
        ["--root", fixture.projectRoot],
        `${agent}`,
      );
      assert.equal(observed.cwd, fixture.projectRoot, `${agent}`);
      assert.equal(
        result.events.filter((event) => event.event === "loaded").length,
        agent === "codex" ? 3 : 2,
        `${agent}`,
      );
      if (agent === "antigravity")
        assert.equal(JSON.parse(result.stdout).decision, "allow", `${agent}`);
      else if (agent === "copilot")
        assert.equal(
          JSON.parse(result.stdout).permissionDecision,
          "allow",
          `${agent}`,
        );
      else assert.equal(result.stdout, "", `${agent}`);
    }
  });

  for (const agent of NATIVE_FIXTURE_AGENTS) {
    // An inert evaluator returns the same refusal through each host's saved descriptor.
    it(`preserves the ${agent} denial reply through its saved native descriptor`, () => {
      const fixture = createNativePolicyFixture(agent);
      const result = runNativePolicyFixture(
        fixture,
        denyPayload("native fixture deny"),
      );
      assert.equal(
        result.status,
        agent === "codex" ? 2 : 0,
        `${agent}: ${result.stderr}`,
      );
      assert.equal(
        result.events.filter((event) => event.event === "loaded").length,
        agent === "codex" ? 3 : 2,
        `${agent}`,
      );
      if (agent === "claude") {
        assert.deepEqual(JSON.parse(result.stdout), {
          hookSpecificOutput: {
            hookEventName: "PreToolUse",
            permissionDecision: "deny",
            permissionDecisionReason:
              "Policy destructive: Native fixture refusal.",
          },
        });
        assert.equal(result.stderr, "");
      } else if (agent === "antigravity")
        assert.equal(JSON.parse(result.stdout).decision, "deny", `${agent}`);
      else if (agent === "copilot")
        assert.equal(
          JSON.parse(result.stdout).permissionDecision,
          "deny",
          `${agent}`,
        );
      else
        assert.match(
          result.stderr,
          /BLOCKED: Policy destructive: Native fixture refusal/u,
          `${agent}`,
        );
    });
  }

  // The fixture spawns Claude's saved handler with unwritable stdout or a failing evaluator. Empty stdout at exit 0 would allow the tool.
  it("keeps Claude blocked when a refusal cannot be delivered or the guard fails", () => {
    const fixture = createNativePolicyFixture("claude");
    const input = denyPayload("native fixture deny");
    const selected = agentHookSpawnDescriptor(
      fixture.descriptor,
      process.platform,
    );
    const readOnlyOutput = openSync(
      join(fixture.hooks, "deny-dangerous.mjs"),
      "r",
    );
    try {
      const result = spawnSync(selected.command, selected.args, {
        cwd: fixture.projectRoot,
        env: fixture.environment,
        input,
        encoding: "utf8",
        stdio: ["pipe", readOnlyOutput, "pipe"],
        timeout: 15000,
      });
      assert.equal(result.error, undefined);
      assert.equal(result.status, 2, result.stderr);
    } finally {
      closeSync(readOnlyOutput);
    }
    for (const [label, source] of [
      ["crash", "process.exitCode=1"],
      ["timeout", "setInterval(()=>{},10000)"],
      [
        "unexpected success output",
        'process.stdout.write("incomplete fixture reply")',
      ],
      ["missing reason", "process.exitCode=2"],
      [
        "unavailable",
        'process.stderr.write("BLOCKED: Policy deny-dangerous: Policy hook unavailable: fixture.\\n");process.exitCode=2',
      ],
      [
        "malformed",
        'process.stderr.write("BLOCKED: Policy secret: fixture\\nextra line\\n");process.exitCode=2',
      ],
    ]) {
      // The launcher refuses a guard without this statement before it starts.
      writeFileSync(
        join(fixture.hooks, "deny-dangerous.mjs"),
        "process.exitCode = await 0;" + source,
      );
      fixture.environment.GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS =
        label === "timeout" ? "250" : "5000";
      const result = runNativePolicyFixture(fixture, input);
      assert.equal(result.status, 2, label);
      assert.equal(result.stdout, "", label);
      if (label === "timeout")
        assert.match(
          result.stderr,
          /policy check timed out before it finished\. The proposed command did not run\. Retry the same command/u,
        );
    }
  });

  // The replacement guard allows the call but also writes a notice, as Node does when NODE_OPTIONS holds --inspect.
  it("lets Claude run an allowed command when Node writes a notice to stderr", () => {
    const fixture = createNativePolicyFixture("claude");
    writeFileSync(
      join(fixture.hooks, "deny-dangerous.mjs"),
      'process.exitCode = await 0;process.stderr.write("Debugger listening on a port\\n")',
    );
    const result = runNativePolicyFixture(
      fixture,
      denyPayload("native fixture allow"),
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /Debugger listening on a port/u);
  });

  // Writes then removes one fixture entry; the bootstrap must refuse before any evaluator can record a scan.
  it("reports missing native launchers and evaluators without recording a scan", () => {
    for (const agent of NATIVE_FIXTURE_AGENTS) {
      for (const missing of ["run-hook.mjs", "deny-dangerous.mjs"]) {
        const fixture = createNativePolicyFixture(agent);
        const missingPath = join(fixture.hooks, missing);
        unlinkSync(missingPath);
        assert.throws(
          () => statSync(missingPath),
          { code: "ENOENT" },
          `${agent} ${missing}`,
        );
        const result = runNativePolicyFixture(
          fixture,
          denyPayload("native fixture allow"),
        );
        assert.equal(
          result.status,
          agent === "claude" || agent === "codex" ? 2 : 0,
          `${agent} ${missing}: ${result.stderr}`,
        );
        if (agent === "antigravity")
          assert.equal(
            JSON.parse(result.stdout).decision,
            "deny",
            `${agent} ${missing}`,
          );
        else if (agent === "copilot")
          assert.equal(
            JSON.parse(result.stdout).permissionDecision,
            "deny",
            `${agent} ${missing}`,
          );
        else
          assert.match(
            result.stderr,
            /managed root incomplete/u,
            `${agent} ${missing}`,
          );
        assert.equal(
          result.events.filter((event) => event.event === "loaded").length,
          1,
          `${agent} ${missing}`,
        );
        assert.throws(
          () => readFileSync(fixture.observedPath),
          {
            code: "ENOENT",
          },
          `${agent} ${missing}`,
        );
      }
    }
  });
});
