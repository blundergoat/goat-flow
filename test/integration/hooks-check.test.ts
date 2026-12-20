/**
 * Exercise the public dry run as a process. A policy block is a successful check,
 * while invalid usage and an unavailable evaluator have distinct failure statuses.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const root = resolve(import.meta.dirname, "../..");

/**
 * Run a hooks command as a script would, keeping diagnostics separate from JSON.
 * Side effect: starts a child process with the fixture's environment overrides.
 */
function runHooks(args: string[], env: NodeJS.ProcessEnv = {}) {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli/cli.ts", "hooks", ...args],
    {
      cwd: root,
      env: { ...process.env, ...env },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  assert.ifError(result.error);
  return result;
}

/** Run the packaged-rules preview in a child process with optional environment overrides. */
function check(args: string[], env: NodeJS.ProcessEnv = {}) {
  return runHooks(["check", ...args], env);
}

test("an option before check still routes a later unknown flag to a usage error", () => {
  const result = runHooks([
    "--format",
    "text",
    "check",
    "git status",
    "--unknown",
  ]);
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /Unknown option/u);
  assert.equal(result.stdout, "");
});

test("both packaged guards report explicit decisions and a block still exits zero", () => {
  for (const [command, dangerous, git] of [
    ["git status", "ALLOW", "ALLOW"],
    ["git commit", "ALLOW", "BLOCK"],
    [
      'git --config-env="pager.Policy hook unavailable:"=X status',
      "BLOCK",
      "BLOCK",
    ],
    ["gh pr merge 1", "ALLOW", "BLOCK"],
    ["sudo apt install example", "BLOCK", "ALLOW"],
  ] as const) {
    const result = check([command, "--format", "json"]);
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.match(report.scope, /packaged.*config\.yaml.*bounded.*Git config/iu);
    assert.equal(report.guards.length, 2);
    for (const [row, guard, verdict] of [
      [report.guards[0], "deny-dangerous", dangerous],
      [report.guards[1], "deny-git-mutations", git],
    ]) {
      assert.equal(row.guard, guard);
      assert.equal(row.verdict, verdict, command);
      if (verdict === "BLOCK") assert.match(row.reason, /Policy .+: .+/u);
      else assert.equal(row.reason, null);
    }
  }
});

for (const args of [
  ["git", "commit"],
  ["git status", "package.json"],
]) {
  test(`invalid preview directory ${args[1]} prompts quoting the whole command`, () => {
    const result = check([...args, "--format", "json"]);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /directory.*quote.*"git status"/iu);
  });
}

for (const args of [
  [],
  ["  "],
  ["git status", " "],
  ["git status", ".", "extra"],
  ["git status", "--unknown"],
  ["git status", "--format"],
  ["git status", "--format", "markdown"],
  ["git status", "--format="],
  ["git status", "--agent", "codex"],
  ["git status", "--scenario", "all"],
  ["git status", "--trusted-target"],
]) {
  test(`usage error exits 2 for hooks check ${JSON.stringify(args)}`, () => {
    const result = check(args);
    assert.equal(result.status, 2, result.stderr);
    assert.equal(result.stdout, "");
    assert.ok(result.stderr.trim());
    assert.doesNotMatch(result.stderr, /Fatal error/u);
  });
}

test("the option terminator keeps flag-like command text out of the hook's argument parser", () => {
  const result = check(["--format", "text", "--", "--self-test"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /deny-dangerous: ALLOW/u);
  assert.match(result.stdout, /deny-git-mutations: ALLOW/u);
  assert.doesNotMatch(result.stdout, /PASS:|Usage:/u);
});

test("a synchronous Git launch fault produces no preview verdict", () => {
  // Only this child simulates a Git launch fault. The real evaluator converts it to a policy-unavailable response.
  const preload = `
    import child from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const spawn = child.spawn;
    child.spawn = (file, args, options) => {
      if (file === "git" && args.includes("alias.previewfixture")) throw new Error("fixture Git failure");
      return spawn(file, args, options);
    };
    syncBuiltinESMExports();
  `;
  const result = check(["git previewfixture", "--format", "json"], {
    NODE_OPTIONS:
      "--import=data:text/javascript," + encodeURIComponent(preload),
  });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /policy.*unavailable/iu);
  assert.doesNotMatch(result.stderr, /ALLOW|BLOCK/u);
});

// Side effects: creates and removes an empty PATH directory and launches the CLI and native guards.
test("missing Git fails an alias preview but native enforcement still denies", (t) => {
  const empty = mkdtempSync(join(tmpdir(), "goat-no-git-"));
  t.after(() => rmSync(empty, { recursive: true, force: true }));
  const env = { PATH: empty };
  const result = check(["git previewfixture", "--format", "json"], env);
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /policy.*unavailable/iu);
  for (const guard of ["deny-dangerous", "deny-git-mutations"]) {
    const native = spawnSync(
      process.execPath,
      [
        join(root, "workflow/hooks", guard + ".mjs"),
        "--check=git previewfixture",
      ],
      { env: { ...process.env, ...env }, encoding: "utf8", timeout: 20000 },
    );
    assert.ifError(native.error);
    assert.equal(native.status, 2, guard + " " + native.stderr);
    assert.match(native.stderr, /^BLOCKED: Policy /u);
  }
});

// Side effects: writes a disposable command and project hooks that leave markers if run, then removes the fixture.
test("preview reads project settings without executing the command or loading project hooks", (t) => {
  const project = mkdtempSync(join(tmpdir(), "goat-check-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const hooks = join(project, ".goat-flow", "hooks");
  const config = join(project, ".goat-flow", "config.yaml");
  mkdirSync(hooks, { recursive: true });
  const marker = join(project, "hook-ran");
  const commandMarker = join(project, "command-ran");
  const commandFile = join(project, "probe.mjs");
  writeFileSync(
    commandFile,
    `import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(commandMarker)}, "ran");`,
  );
  for (const file of [
    "deny-dangerous.mjs",
    "deny-git-mutations.mjs",
    "policy-evaluation.mjs",
  ]) {
    writeFileSync(
      join(hooks, file),
      `import {writeFileSync} from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran");`,
    );
  }
  const initial = check(
    [`node "${commandFile}"`, project, "--format", "json"],
    {
      GOAT_FLOW_ROOT: project,
      GOAT_HOOK_LIB_DIR: hooks,
    },
  );
  assert.equal(initial.status, 0, initial.stderr);
  assert.equal(existsSync(commandMarker), false);
  assert.equal(existsSync(marker), false);
  assert.equal(existsSync(config), false);
  for (const guard of JSON.parse(initial.stdout).guards) {
    assert.equal(guard.setting, "enabled");
    assert.equal(guard.verdict, "ALLOW");
  }
  writeFileSync(config, "hooks: {deny-git-mutations: {enabled: false}}\n");
  const disabled = check(["gh pr merge 1", project, "--format", "text"]);
  assert.equal(disabled.status, 0, disabled.stderr);
  assert.match(
    disabled.stdout,
    /deny-git-mutations: BLOCK.*disabled.*GitHub write/u,
  );
  writeFileSync(config, "hooks: {deny-git-mutations: {enabled: invalid}}\n");
  const malformed = check(["gh pr merge 1", project, "--format", "json"]);
  assert.equal(malformed.status, 0, malformed.stderr);
  const git = JSON.parse(malformed.stdout).guards[1];
  assert.equal(git.setting, "unreadable");
  assert.equal(git.verdict, "BLOCK");
  assert.equal(existsSync(marker), false);
});

// Side effects: creates and removes two Git repositories with different aliases to expose an inherited directory redirect.
test("Git alias inspection starts in the selected project despite inherited overrides", (t) => {
  const parent = mkdtempSync(join(tmpdir(), "goat-check-alias-"));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const selected = join(parent, "selected");
  const other = join(parent, "other");
  for (const directory of [selected, other]) {
    execFileSync("git", ["init", "--quiet", directory], {
      env: { ...process.env, GIT_DIR: undefined, GIT_WORK_TREE: undefined },
    });
    execFileSync("git", [
      "config",
      "--file",
      join(directory, ".git", "config"),
      "alias.previewfixture",
      directory === selected ? "push" : "status",
    ]);
  }
  const result = check(["git previewfixture", selected, "--format", "json"], {
    GIT_DIR: join(other, ".git"),
    GIT_WORK_TREE: other,
    GOAT_FLOW_ROOT: other,
    GOAT_HOOK_LIB_DIR: other,
  });
  assert.equal(result.status, 0, result.stderr);
  const git = JSON.parse(result.stdout).guards[1];
  assert.equal(git.verdict, "BLOCK");
  assert.match(git.reason, /Git alias can publish/u);
});
