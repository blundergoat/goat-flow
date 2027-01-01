/**
 * Real Node and filesystem boundaries protect native hook launch before provider integration.
 *
 * They cover argv, working directory and stdin handling, deadlines that stop an evaluator's whole process tree, and saved policy choices.
 * Run it after changing the native launcher, its timeout settings or how it reads saved policy choices.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test, type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Readable } from "node:stream";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import {
  hookScriptContainmentFailure,
  hookScriptShapeFailure,
  prepareHookLaunchRuntime,
  readNativeManagedStopContext,
  runNativeHookProcessUntilDeadline,
} from "../../workflow/hooks/hook-launch.mjs";

/**
 * Create a caller-owned project with shell punctuation; cleanup removes only this fixture.
 * It writes the fixture folders to the filesystem.
 */
function fixture(t: TestContext) {
  const host = mkdtempSync(join(tmpdir(), "goat-native-launch-"));
  t.after(() =>
    rmSync(host, {
      recursive: true,
      force: true,
      maxRetries: process.platform === "win32" ? 5 : 0,
      retryDelay: 100,
    }),
  );
  const root = join(host, "project '$& 🐐");
  mkdirSync(root);
  return { host, root, script: join(root, "hook '$&.mjs") };
}

const environment = {
  ...process.env,
  PATH: "",
  GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
};

// It writes an evaluator that echoes its argv, working directory and stdin bytes.
// The launcher must pass all three through unchanged, with no shell.
test("native launch preserves selected-root argv, cwd and accepted stdin without a shell", async (t) => {
  const { root, script } = fixture(t);
  // The evaluator records original bytes and argument boundaries; it executes no command text.
  writeFileSync(
    script,
    "const chunks=[]; for await(const chunk of process.stdin) chunks.push(chunk); process.stdout.write(JSON.stringify({argv:process.argv.slice(2),cwd:process.cwd(),input:Buffer.concat(chunks).toString('hex')})); process.stderr.write('details'); process.exitCode=7;",
  );
  const input = Buffer.from('\n { "turn": "🐐" } \n');
  const result = await runNativeHookProcessUntilDeadline(
    script,
    root,
    environment,
    5000,
    process.platform,
    { shouldCaptureResult: true, acceptedStopInput: input },
  );
  assert.equal(result.status, 7);
  assert.equal(result.launchError, null);
  assert.equal(result.timedOut, false);
  assert.deepEqual(JSON.parse(result.stdout), {
    argv: ["--root", root],
    cwd: realpathSync(root),
    input: input.toString("hex"),
  });
  assert.equal(result.stderr, "details");
  assert.equal(result.output?.areByteCountsExact, true);
});

// It writes an evaluator that closes stdin before a large accepted input arrives, and its exit status and output must still come back.
test("native launch retains evaluator status when stdin closes early", async (t) => {
  const { root, script } = fixture(t);
  writeFileSync(
    script,
    "process.stdin.destroy(); process.stdout.write('closed'); process.exitCode=2;",
  );
  const result = await runNativeHookProcessUntilDeadline(
    script,
    root,
    environment,
    5000,
    process.platform,
    { shouldCaptureResult: true, acceptedStopInput: Buffer.alloc(262144) },
  );
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "closed");
  assert.equal(result.launchError, null);
  assert.equal(result.timedOut, false);
});

// The evaluator starts a child and both record their PIDs, so the deadline must stop the whole tree without leaving output pipes open.
test("native launch deadline stops a ready evaluator and its owned child", async (t) => {
  const { root, script } = fixture(t);
  const parentMarker = join(root, "parent.pid");
  const childMarker = join(root, "child.pid");
  // Both PIDs prove startup; inherited output pipes must not keep delivery open after tree cleanup.
  const worker =
    "require('node:fs').writeFileSync(process.argv[1],String(process.pid)); setInterval(()=>{},1000)";
  writeFileSync(
    script,
    `import {spawn} from 'node:child_process'; import {writeFileSync} from 'node:fs'; writeFileSync(${JSON.stringify(parentMarker)},String(process.pid)); spawn(process.execPath,['-e',${JSON.stringify(worker)},${JSON.stringify(childMarker)}],{stdio:['ignore','inherit','inherit']}); while(true) {}`,
  );
  let pids: number[] = [];
  t.after(() => {
    for (const pid of pids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* Ignore already-stopped fixture processes. */
      }
    }
  });
  const captured = runNativeHookProcessUntilDeadline(
    script,
    root,
    environment,
    5000,
    process.platform,
    { shouldCaptureResult: true, acceptedStopInput: Buffer.alloc(0) },
  );
  const readyDeadline = Date.now() + 4000;
  // Poll until both markers exist or the deadline passes, then assert once, so the failure names the missing startup.
  while (
    (!existsSync(parentMarker) || !existsSync(childMarker)) &&
    Date.now() < readyDeadline
  )
    await delay(10);
  assert.ok(
    existsSync(parentMarker) && existsSync(childMarker),
    "both fixture processes must start before the deadline",
  );
  pids = [
    Number(readFileSync(parentMarker, "utf8")),
    Number(readFileSync(childMarker, "utf8")),
  ];
  assert.ok(pids.every((pid) => Number.isSafeInteger(pid) && pid > 0));
  assert.ok(pids.every(isRunning));
  const result = await captured;
  assert.equal(result.timedOut, true);
  assert.equal(result.status, null);
  const cleanupDeadline = Date.now() + 5000;
  // Poll until the owned processes are gone or the deadline passes, then assert once.
  while (pids.some(isRunning) && Date.now() < cleanupDeadline) await delay(10);
  assert.ok(
    !pids.some(isRunning),
    "owned processes must stop after timeout delivery",
  );
});

/**
 * Reports whether a fixture process still runs; a missing process or an unreaped POSIX zombie counts as stopped.
 * It spawns `ps` to read the process state.
 */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    if (process.platform === "win32") return true;
    const state = spawnSync("ps", ["-p", String(pid), "-o", "stat="], {
      encoding: "utf8",
    }).stdout.trim();
    return state.length > 0 && !state.startsWith("Z");
  } catch {
    return false;
  }
}

// A real wrapper owns the host's streams and writes after the result, which proves the child relayed feedback without ending them.
test("native launch inherits stdin and relays feedback without ending host streams", (t) => {
  const { root, script, host } = fixture(t);
  writeFileSync(
    script,
    "const chunks=[]; for await(const chunk of process.stdin) chunks.push(chunk); process.stdout.write('relay:'+Buffer.concat(chunks)); process.stderr.write('diagnostic\\n'); process.exitCode=7;",
  );
  const wrapper = join(host, "wrapper.mjs");
  const moduleUrl = new URL(
    "../../workflow/hooks/hook-launch.mjs",
    import.meta.url,
  ).href;
  // A real wrapper owns host streams, so post-result writes prove the child did not end them.
  writeFileSync(
    wrapper,
    `import {runNativeHookProcessUntilDeadline} from ${JSON.stringify(moduleUrl)}; const result=await runNativeHookProcessUntilDeadline(${JSON.stringify(script)},${JSON.stringify(root)},process.env,5000,process.platform,{shouldCaptureResult:false}); process.stdout.write('after:'+JSON.stringify({status:result.status,stdout:result.stdout,stderr:result.stderr})+'\\n'); process.stderr.write('after diagnostic\\n'); process.exitCode=result.status;`,
  );
  const result = spawnSync(process.execPath, [wrapper], {
    cwd: root,
    env: { ...environment, GOAT_FLOW_HOOK_PROVIDER_MODE: "" },
    input: "provider input\n",
    encoding: "utf8",
    timeout: 10000,
  });
  assert.equal(result.status, 7, result.stderr);
  assert.equal(
    result.stdout,
    'relay:provider input\nafter:{"status":7,"stdout":"","stderr":""}\n',
  );
  assert.equal(result.stderr, "diagnostic\nafter diagnostic\n");
});

test("native paths reject lexical escapes and invalid file identities", (t) => {
  const { root, script, host } = fixture(t);
  writeFileSync(script, "");
  assert.equal(hookScriptContainmentFailure(root, script), null);
  assert.equal(hookScriptShapeFailure(root, script), null);
  assert.equal(
    hookScriptContainmentFailure(root, root),
    "hook script path escaped the project root",
  );
  assert.equal(
    hookScriptContainmentFailure(root, join(host, "missing.mjs")),
    "hook script path escaped the project root",
  );
  assert.equal(
    hookScriptContainmentFailure(root, join(root, "missing.mjs")),
    null,
  );
  assert.equal(
    hookScriptShapeFailure(root, join(root, "missing.mjs")),
    "hook script was not found",
  );
  assert.equal(
    hookScriptShapeFailure(root, root),
    "hook script is not a regular file",
  );
  linkSync(script, join(root, "second-name.mjs"));
  assert.equal(
    hookScriptShapeFailure(root, script),
    "hook script has multiple hard links",
  );
});

test(
  "native paths accept a linked project spelling and refuse linked scripts or escaped parents",
  symlinkTestOptions(),
  (t) => {
    const { root, script, host } = fixture(t);
    writeFileSync(script, "");
    const alias = join(host, "alias");
    symlinkSync(root, alias, "dir");
    const aliasScript = join(alias, "hook '$&.mjs");
    assert.equal(hookScriptContainmentFailure(alias, aliasScript), null);
    assert.equal(hookScriptShapeFailure(alias, aliasScript), null);
    const linkedScript = join(root, "linked.mjs");
    symlinkSync(script, linkedScript, "file");
    assert.equal(
      hookScriptShapeFailure(root, linkedScript),
      "hook script is a symlink; managed hooks must be regular files",
    );
    const outside = join(host, "outside");
    mkdirSync(outside);
    writeFileSync(join(outside, "escape.mjs"), "");
    symlinkSync(outside, join(root, "escaped"), "dir");
    const escaped = join(root, "escaped", "escape.mjs");
    assert.equal(
      hookScriptContainmentFailure(root, escaped),
      "hook script path escaped the project root",
    );
    assert.equal(
      hookScriptShapeFailure(root, escaped),
      "hook script path escaped the project root",
    );
  },
);

test("native startup preserves legacy ceilings and rejects unusable overrides", async () => {
  const modes = [
    ["policy", 25000],
    ["antigravity", 25000],
    ["copilot", 25000],
    ["gruff", 75000],
    ["post-turn", 75000],
  ] as const;
  for (const [mode, ceiling] of modes) {
    for (const override of [
      undefined,
      "",
      "1",
      "5000",
      String(ceiling + 1),
      "9".repeat(400),
    ]) {
      const env = { PATH: "", GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: override };
      const prepared = await prepareHookLaunchRuntime(mode, env);
      assert.equal(prepared.failureReason, null, `${mode} ${override}`);
      assert.equal(
        prepared.launchTimeout,
        override === undefined || override === ""
          ? ceiling
          : Math.min(Number(override), ceiling),
        `${mode} ${override}`,
      );
      assert.equal(prepared.hookEnvironment, env, `${mode} ${override}`);
      assert.equal(prepared.launchContract, null, `${mode} ${override}`);
      assert.equal(
        prepared.providerAdapterRuntime,
        null,
        `${mode} ${override}`,
      );
    }
    for (const override of [
      "0",
      "1.5",
      "+1",
      "-1",
      " 1",
      "1 ",
      "1e3",
      "１",
      "abc",
    ]) {
      const prepared = await prepareHookLaunchRuntime(mode, {
        GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: override,
      });
      assert.deepEqual(
        prepared,
        {
          failureReason: `hook timeout configuration is invalid: GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS=${JSON.stringify(override)} must be a whole number of milliseconds from 1 to ${ceiling}`,
        },
        `${mode} ${override}`,
      );
    }
  }
});

test("native startup uses the real adapter contract without mutating the caller environment", async () => {
  for (const [provider, kind, event, deadline] of [
    ["claude", "policy", "pre-tool", 25000],
    ["codex", "post-turn", "turn-stop", 75000],
    ["copilot", "policy", "pre-tool", 25000],
    ["antigravity", "gruff", "post-tool", 75000],
  ] as const) {
    const mode = `${provider}:${kind}:goat-flow.hook-result.v1:${event}:1:${deadline}`;
    const env = {
      PATH: "",
      preserved: "🐐",
      GOAT_FLOW_HOOK_PROVIDER: "stale",
      GOAT_FLOW_HOOK_EVENT: "stale",
      GOAT_FLOW_HOOK_PROVIDER_MODE: "stale",
      GOAT_FLOW_HOOK_ADAPTER_VERSION: "stale",
      GOAT_FLOW_HOOK_RESULT_PROTOCOL: "stale",
      GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: String(deadline + 1),
    };
    const before = { ...env };
    const prepared = await prepareHookLaunchRuntime(mode, env);
    assert.equal(prepared.failureReason, null);
    if (prepared.failureReason !== null) assert.fail(prepared.failureReason);
    assert.deepEqual(prepared.launchContract, {
      providerIdentifier: provider,
      responseKind: kind,
      hookEvent: event,
      resultProtocol: "goat-flow.hook-result.v1",
      adapterVersion: "1",
      launcherDeadlineMs: deadline,
    });
    assert.deepEqual(prepared.hookEnvironment, {
      ...env,
      GOAT_FLOW_HOOK_PROVIDER: provider,
      GOAT_FLOW_HOOK_EVENT: event,
      GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
      GOAT_FLOW_HOOK_ADAPTER_VERSION: "1",
      GOAT_FLOW_HOOK_RESULT_PROTOCOL: "goat-flow.hook-result.v1",
    });
    assert.equal(prepared.launchTimeout, deadline);
    assert.deepEqual(env, before);
    assert.deepEqual(
      prepared.providerAdapterRuntime.decodeHookLaunchContract(mode),
      prepared.launchContract,
    );
    const shorter = await prepareHookLaunchRuntime(mode, {
      GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "1",
    });
    assert.equal(shorter.launchTimeout, 1);
    const rejected = await prepareHookLaunchRuntime(mode, {
      GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS: "0",
    });
    assert.deepEqual(rejected, {
      failureReason: `hook timeout configuration is invalid: GOAT_FLOW_HOOK_LAUNCH_TIMEOUT_MS="0" must be a whole number of milliseconds from 1 to ${deadline}`,
    });
  }
  for (const mode of [
    "",
    "unknown",
    "codex:post-turn",
    "unknown:policy:goat-flow.hook-result.v1:pre-tool:1:25000",
    "codex:policy:goat-flow.hook-result.v1:pre-tool:1:0",
  ]) {
    assert.deepEqual(await prepareHookLaunchRuntime(mode, {}), {
      failureReason: "hook launch contract is invalid",
    });
  }
});

// It writes launcher copies with the adapter module missing and then malformed, and spawns them; the legacy startup path must stay usable.
test("native startup reports missing or invalid packaged adapters while legacy startup stays usable", (t) => {
  const { root } = fixture(t);
  for (const module of [
    "hook-launch.mjs",
    "hook-supervisor.mjs",
    "hook-output.mjs",
    "process-tree.mjs",
  ]) {
    copyFileSync(
      fileURLToPath(new URL(`../../workflow/hooks/${module}`, import.meta.url)),
      join(root, module),
    );
  }
  const launcherUrl = pathToFileURL(join(root, "hook-launch.mjs")).href;
  const probe = `const {prepareHookLaunchRuntime}=await import(${JSON.stringify(launcherUrl)}); console.log(JSON.stringify(await prepareHookLaunchRuntime(process.argv[1], {})))`;
  const mode = "codex:post-turn:goat-flow.hook-result.v1:turn-stop:1:75000";
  for (const malformedAdapter of [false, true]) {
    if (malformedAdapter)
      writeFileSync(
        join(root, "hook-provider-adapters.mjs"),
        "export const invalid = ;",
      );
    const result = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", probe, mode],
      {
        cwd: root,
        env: { ...process.env, PATH: "" },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      failureReason: "hook provider adapter could not load",
    });
    const legacy = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", probe, "policy"],
      {
        cwd: root,
        env: { ...process.env, PATH: "" },
        encoding: "utf8",
        timeout: 10000,
      },
    );
    assert.equal(legacy.error, undefined);
    assert.equal(legacy.status, 0, legacy.stderr);
    assert.equal(legacy.stderr, "");
    const prepared = JSON.parse(legacy.stdout);
    assert.equal(prepared.failureReason, null);
    assert.equal(prepared.launchTimeout, 25000);
  }
});

/**
 * Run the real policy reader in a native process; the marker means the caller may continue to its evaluator.
 * It spawns the policy reader through Node.
 */
function policyChoiceResult(
  root: string,
  hook: string,
  mode: string,
  moduleUrl = new URL("../../workflow/hooks/hook-launch.mjs", import.meta.url)
    .href,
) {
  const probe = `const {policyChoiceBeforeNativeLaunch}=await import(${JSON.stringify(moduleUrl)}); const status=await policyChoiceBeforeNativeLaunch(process.argv[1],process.argv[2],process.argv[3]); if(status===null) process.stdout.write("continue\\n"); else process.exitCode=status;`;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", probe, root, hook, mode],
    {
      cwd: root,
      env: { ...process.env, PATH: "" },
      encoding: "utf8",
      timeout: 5000,
    },
  );
  assert.equal(result.error, undefined);
  return result;
}

test("native policy choices keep defaults enabled and honor each independent opt-out", (t) => {
  const { root } = fixture(t);
  for (const hook of ["deny-dangerous", "deny-git-mutations"]) {
    const result = policyChoiceResult(root, hook, "policy");
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "continue\n");
    assert.equal(result.stderr, "");
  }
  mkdirSync(join(root, ".goat-flow"));
  const config = join(root, ".goat-flow/config.yaml");
  for (const disabled of ["deny-dangerous", "deny-git-mutations"]) {
    const enabled =
      disabled === "deny-dangerous" ? "deny-git-mutations" : "deny-dangerous";
    writeFileSync(
      config,
      `hooks:\n  ${disabled}: {enabled: false}\n  ${enabled}: {enabled: true}\n`,
    );
    for (const mode of ["policy", "antigravity", "copilot"]) {
      const disabledRun = policyChoiceResult(root, disabled, mode);
      assert.equal(disabledRun.status, 0, disabledRun.stderr);
      assert.equal(
        disabledRun.stdout,
        mode === "antigravity" ? '{"decision":"allow"}\n' : "",
      );
      assert.equal(disabledRun.stderr, "");
      const enabledRun = policyChoiceResult(root, enabled, mode);
      assert.equal(enabledRun.status, 0, enabledRun.stderr);
      assert.equal(enabledRun.stdout, "continue\n");
      assert.equal(enabledRun.stderr, "");
    }
  }
});

// It writes four broken saved configs and reads each in every policy mode, and each mode must return its existing repair response, never an allow.
test("native policy choices return the existing provider repair responses for invalid saved settings", (t) => {
  const { root } = fixture(t);
  mkdirSync(join(root, ".goat-flow"));
  const reason =
    "Policy hook unavailable: deny-dangerous: policy configuration or reader is unavailable.";
  for (const config of [
    "[",
    'hooks: {deny-dangerous: {enabled: "false"}}',
    "hooks: {deny-dangerous: {enabled: false}, deny-git-mutations: {enabled: nope}}",
    "hooks: {deny-dangerous: {enabled: false}, guard-secret-paths: {enabled: true}}",
  ]) {
    writeFileSync(join(root, ".goat-flow/config.yaml"), config);
    for (const mode of ["policy", "antigravity", "copilot"]) {
      const result = policyChoiceResult(root, "deny-dangerous", mode);
      assert.equal(
        result.status,
        mode === "policy" ? 2 : 0,
        `${config} ${mode}: ${result.stderr}`,
      );
      assert.equal(
        result.stderr,
        mode === "policy" ? "BLOCKED: " + reason + "\n" : "",
        `${config} ${mode}`,
      );
      assert.equal(
        result.stdout,
        mode === "antigravity"
          ? JSON.stringify({ decision: "deny", reason }) + "\n"
          : mode === "copilot"
            ? JSON.stringify({
                permissionDecision: "deny",
                permissionDecisionReason: reason,
              }) + "\n"
            : "",
        `${config} ${mode}`,
      );
    }
  }
});

// Unsupported response modes must keep their existing refusals, and an unrelated hook run through the same reader must still continue.
test("native policy choices preserve unsupported-mode and unrelated-hook behavior", (t) => {
  const { root } = fixture(t);
  for (const [mode, status, stdout, stderr] of [
    [
      "unknown",
      2,
      "",
      "BLOCKED: Policy hook unavailable: deny-dangerous: unsupported policy response mode.\n",
    ],
    [
      "gruff",
      0,
      "",
      "gruff-code-quality: hook unavailable: unsupported policy response mode; skipped.\n",
    ],
    [
      "post-turn",
      2,
      "",
      "post-turn-safety: hook unavailable: unsupported policy response mode.\n",
    ],
    // Timing modes are advice-only for the timing hook; a policy guard registered with one must still refuse.
    [
      "timing-claude",
      2,
      "",
      "BLOCKED: Policy hook unavailable: deny-dangerous: unsupported policy response mode.\n",
    ],
    [
      "timing-codex",
      2,
      "",
      "BLOCKED: Policy hook unavailable: deny-dangerous: unsupported policy response mode.\n",
    ],
    [
      "codex:policy:goat-flow.hook-result.v1:pre-tool:1:25000",
      2,
      "",
      "BLOCKED: Policy hook unavailable: deny-dangerous: unsupported policy response mode.\n",
    ],
    [
      "antigravity:policy:goat-flow.hook-result.v1:pre-tool:1:25000",
      0,
      '{"decision":"deny","reason":"Policy hook unavailable: deny-dangerous: unsupported policy response mode."}\n',
      "",
    ],
  ] as const) {
    const result = policyChoiceResult(root, "deny-dangerous", mode);
    assert.equal(result.status, status, result.stderr);
    assert.equal(result.stdout, stdout);
    assert.equal(result.stderr, stderr);
  }
  const unrelated = policyChoiceResult(root, "post-turn-safety", "post-turn");
  assert.equal(unrelated.status, 0, unrelated.stderr);
  assert.equal(unrelated.stdout, "continue\n");
  assert.equal(unrelated.stderr, "");
});

// Writes a marker script between replays and spawns Node to check that neither state blocks the provider.
test("unavailable hooks in a timing mode stay advisory only for the timing hook", async (t) => {
  const { root } = fixture(t);
  const launcher = fileURLToPath(
    new URL("../../workflow/hooks/run-hook.mjs", import.meta.url),
  );
  const script = ".goat-flow/hooks/milestone-timing.mjs";
  const marker = join(root, "ran");
  mkdirSync(join(root, ".goat-flow/hooks"), { recursive: true });
  const modes = ["timing-claude", "timing-codex", "timing-antigravity"];

  /** Spawns the launcher with saved provider arguments against the fixture's files. */
  function replay(hook: string, mode: string) {
    return spawnSync(process.execPath, [launcher, hook, mode], {
      cwd: root,
      env: environment,
      input: "{}",
      encoding: "utf8",
      timeout: 5000,
    });
  }

  for (const present of [false, true]) {
    if (present)
      writeFileSync(
        join(root, script),
        'import { writeFileSync } from "node:fs"; writeFileSync("ran","1");',
      );
    for (const mode of modes) {
      await t.test(
        `${mode} with the script ${present ? "present" : "missing"}`,
        () => {
          const result = replay(script, mode);
          assert.equal(result.status, 0, result.stderr);
          assert.equal(result.stdout, "");
          assert.equal(result.stderr, "");
          assert.equal(existsSync(marker), false);
        },
      );
    }
  }
  for (const mode of modes) {
    for (const hook of ["deny-dangerous", "deny-git-mutations", "other"]) {
      const failure = replay(`.goat-flow/hooks/${hook}.mjs`, mode);
      const label = `${hook} / ${mode}`;
      assert.equal(failure.status, 2, `${label} — ${failure.stderr}`);
      assert.equal(failure.stdout, "", label);
      assert.equal(
        failure.stderr,
        `BLOCKED: Policy hook unavailable: ${hook}: hook script was not found.\n`,
        label,
      );
    }
    assert.equal(replay("../milestone-timing.mjs", mode).status, 2, mode);
  }
  assert.equal(replay(script, "timing-unknown").status, 2);
  assert.equal(existsSync(marker), false);
});

// It writes the policy reader missing and then as a module with no API, and protection must stay on with a repair message.
test("native policy choices report a missing reader or invalid reader API without disabling protection", (t) => {
  const { root } = fixture(t);
  for (const module of [
    "hook-launch.mjs",
    "hook-supervisor.mjs",
    "hook-output.mjs",
    "process-tree.mjs",
  ]) {
    copyFileSync(
      fileURLToPath(new URL(`../../workflow/hooks/${module}`, import.meta.url)),
      join(root, module),
    );
  }
  const url = pathToFileURL(join(root, "hook-launch.mjs")).href;
  for (const invalidReader of [false, true]) {
    if (invalidReader)
      writeFileSync(
        join(root, "hook-policy-state.cjs"),
        "module.exports = {};",
      );
    const result = policyChoiceResult(
      root,
      "deny-git-mutations",
      "policy",
      url,
    );
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(
      result.stderr,
      "BLOCKED: Policy hook unavailable: deny-git-mutations: policy configuration or reader is unavailable.\n",
    );
    const unrelated = policyChoiceResult(
      root,
      "gruff-code-quality",
      "gruff",
      url,
    );
    assert.equal(unrelated.status, 0, unrelated.stderr);
    assert.equal(unrelated.stdout, "continue\n");
    assert.equal(unrelated.stderr, "");
  }
});

// Fixture purpose: verify Antigravity Stop context parsing preserves distinct suppression causes and marks invalid input separately.
test("readNativeManagedStopContext classifies Antigravity initial, retry, cancellation, error, and invalid inputs", async (t) => {
  const { root } = fixture(t);
  const mode =
    "antigravity:post-turn:goat-flow.hook-result.v1:turn-stop:1:75000";
  const cases = [
    [
      "valid initial",
      JSON.stringify({
        hookEventName: "Stop",
        conversationId: "conv-1",
        executionNum: 0,
        continuationActive: false,
        terminationReason: "NO_TOOL_CALL",
      }),
      {
        state: "valid",
        suppressContinuation: false,
        suppressionReason: undefined,
      },
    ],
    [
      "user canceled",
      JSON.stringify({
        hookEventName: "Stop",
        conversationId: "conv-1",
        executionNum: 0,
        continuationActive: false,
        terminationReason: "USER_CANCELED",
      }),
      {
        state: "valid",
        suppressContinuation: true,
        suppressionReason: "user-canceled",
      },
    ],
    [
      "host error",
      JSON.stringify({
        hookEventName: "Stop",
        conversationId: "conv-1",
        executionNum: 0,
        continuationActive: false,
        terminationReason: "ERROR",
      }),
      {
        state: "valid",
        suppressContinuation: true,
        suppressionReason: "host-error",
      },
    ],
    [
      "continuation retry",
      JSON.stringify({
        hookEventName: "Stop",
        conversationId: "conv-1",
        executionNum: 1,
        continuationActive: true,
        terminationReason: "NO_TOOL_CALL",
      }),
      {
        state: "valid",
        suppressContinuation: true,
        suppressionReason: "continuation-limit-reached",
      },
    ],
    [
      "malformed JSON",
      "{",
      {
        state: "invalid",
        suppressContinuation: undefined,
        suppressionReason: undefined,
      },
    ],
    [
      "empty stdin",
      "",
      {
        state: "invalid",
        suppressContinuation: undefined,
        suppressionReason: undefined,
      },
    ],
  ] as const;

  for (const [label, payload, expected] of cases) {
    const context = await readNativeManagedStopContext(
      mode,
      root,
      Readable.from([payload]),
    );
    assert.equal(context?.state, expected.state, label);
    assert.equal(context?.provider, "antigravity", label);
    assert.equal(
      context?.suppressContinuation,
      expected.suppressContinuation,
      label,
    );
    assert.equal(context?.suppressionReason, expected.suppressionReason, label);
  }
});

test("Antigravity Gruff rejects premature close and passes BOM-prefixed JSON to the same decoder", async () => {
  const { readAntigravityGruffContext } =
    await import("../../workflow/hooks/hook-launch-runtime.mjs");
  const { parseEditRequest } =
    await import("../../workflow/hooks/gruff/scope.mjs");
  const mode = "antigravity:gruff:goat-flow.hook-result.v1:post-tool:2:75000";
  const truncated = new Readable({
    /** Deliver valid bytes and close without EOF. Returns nothing. */
    read() {
      this.push('{"hookEventName":"PreInvocation"}');
      this.destroy();
    },
  });
  const closed = await readAntigravityGruffContext(mode, truncated, 500);
  assert.equal(closed.phase, "unknown");
  assert.equal(closed.readFailure.code, "input-invalid");
  assert.match(closed.readFailure.reason, /could not be read/u);
  assert.equal(truncated.listenerCount("close"), 0);

  const bom = Buffer.from('\uFEFF{"hookEventName":"PreInvocation"}');
  const context = await readAntigravityGruffContext(
    mode,
    Readable.from([bom]),
    500,
  );
  assert.equal(context.phase, "pre-invocation");
  assert.deepEqual(context.acceptedInput, bom);
  assert.equal(
    parseEditRequest(context.acceptedInput).payload.hookEventName,
    "PreInvocation",
  );
});
