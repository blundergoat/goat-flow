/**
 * Real processes prove each import form records denied launches and carries the preload into stripped child environments.
 *
 * - A clean consumer that runs only Node, Git and the analyzer must finish with zero denials in its journal.
 * - Git run with a cleared environment (`env -i` plus three fixed Git variables) reads only a linked worktree's common and per-worktree config.
 * - Run it after changing the restricted test environment, its preload, or that cleared Git environment.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize } from "node:path";
import { test } from "node:test";
import { discoverWindowsBashCandidates } from "../../src/cli/install-invocation.js";
import {
  cleanupHookTestDirs,
  fixtureAnalyzerInvocation,
  writeMockGruff,
} from "./gruff-code-quality-smoke.helpers.js";
import { restrictedConsumerEnvironment } from "../helpers/restricted-consumer-env.js";

// Keep generated consumer source separate from the parent fixture's filesystem writes.
function negativeControlScript(imports: string, absoluteBash: string): string {
  return (
    imports +
    `
        import assert from "node:assert/strict";
        const denied = (launch) => assert.throws(launch, { code: "GOAT_TEST_SPAWN_DENIED" });
        denied(() => cp.spawnSync("bash", ["-c", "exit 0"]));
        denied(() => cp.spawnSync(${JSON.stringify(absoluteBash)}, ["-c", "exit 0"]));
        denied(() => cp.spawnSync("jq", ["--version"]));
        denied(() => cp.execSync("echo harmless"));
        denied(() => cp.exec("echo harmless"));
        denied(() => cp.spawnSync(process.execPath, ["--version"], { shell: true }));
        denied(() => cp.spawn("bash", []));
        denied(() => cp.execFileSync("bash", []));
        denied(() => cp.execFile("bash", []));
        const child = cp.spawnSync(process.execPath, ["-e", 'try { require("node:child_process").spawnSync("bash", []); process.exit(99); } catch (error) { if (error.code !== "GOAT_TEST_SPAWN_DENIED") throw error; }'], { env: { PATH: process.env.PATH }, encoding: "utf8" });
        assert.equal(child.status, 0, child.stderr);
      `
  );
}

for (const form of ["named", "namespace", "require"]) {
  test(`restricted ${form} imports deny forbidden launches and retain stripped-child instrumentation`, () => {
    const directory = mkdtempSync(join(tmpdir(), "goat-spawn-controls-"));
    try {
      const environment = restrictedConsumerEnvironment(directory);
      const imports =
        form === "named"
          ? 'import { spawn, spawnSync, execSync, exec, execFile, execFileSync } from "node:child_process"; const cp = { spawn, spawnSync, execSync, exec, execFile, execFileSync };'
          : form === "namespace"
            ? 'import * as cp from "node:child_process";'
            : 'import { createRequire } from "node:module"; const cp = createRequire(import.meta.url)("node:child_process");';
      const absoluteBash =
        process.platform === "win32"
          ? "C:\\Program Files\\Git\\bin\\bash.exe"
          : "/bin/bash";
      const script = join(directory, "controls.mjs");
      writeFileSync(script, negativeControlScript(imports, absoluteBash));
      const result = spawnSync(process.execPath, [script], {
        env: environment,
        encoding: "utf8",
      });
      assert.equal(result.status, 0, result.stderr);
      const events = readFileSync(
        join(directory, "spawn-journal.jsonl"),
        "utf8",
      )
        .trim()
        .split("\n")
        .map((row) => JSON.parse(row));
      assert.equal(
        events.filter((event) => event.event === "loaded").length,
        2,
      );
      assert.equal(
        events.filter((event) => event.event === "denied").length,
        10,
      );
      assert(
        events.some(
          (event) => event.event === "allowed" && event.api === "spawnSync",
        ),
      );
      process.stderr.write(
        `restricted-negative ${JSON.stringify({ form, node: process.version, platform: process.platform, events })}\n`,
      );
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

// A consumer script that runs only Node, Git and the mock analyzer under the restricted environment must journal no denied spawn.
test("clean restricted consumer journals allowed Node and Git with zero denials", () => {
  const directory = mkdtempSync(join(tmpdir(), "goat-spawn-clean-"));
  try {
    const binDirectory = writeMockGruff(directory);
    const analyzer = fixtureAnalyzerInvocation(join(binDirectory, "gruff-ts"));
    const environment = restrictedConsumerEnvironment(directory);
    const script = join(directory, "clean.mjs");
    writeFileSync(
      script,
      `import assert from "node:assert/strict";
      import { spawnSync } from "node:child_process";
      for (const [file, args] of [[process.execPath, ["--version"]], ["git", ["--version"]]]) {
        const result = spawnSync(file, args, { encoding: "utf8" });
        assert.equal(result.status, 0, result.stderr);
      }
      const missing = spawnSync("git", ["--version"], { env: { PATH: "" }, cwd: ${JSON.stringify(directory)}, encoding: "utf8" });
      assert.equal(missing.status, null);
      assert.equal(missing.error?.code, "ENOENT");
      const analyzer = ${JSON.stringify(analyzer)};
      const result = spawnSync(analyzer.executable, [...analyzer.args, "hook", "--format", "json", "src/new-file.ts"], { encoding: "utf8", cwd: ${JSON.stringify(directory)} });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(JSON.parse(result.stdout).findings[0].ruleId, "new.rule");
    `,
    );
    const result = spawnSync(process.execPath, [script], {
      env: environment,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const events = readFileSync(join(directory, "spawn-journal.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((row) => JSON.parse(row));
    assert(events.some((event) => event.event === "loaded"));
    assert.equal(events.filter((event) => event.event === "allowed").length, 3);
    assert.equal(events.filter((event) => event.event === "denied").length, 0);
    assert.equal(
      events.filter((event) => event.event === "unavailable").length,
      1,
    );
    process.stderr.write(
      `restricted-proof ${JSON.stringify({ node: process.version, platform: process.platform, allowed: 3, denied: 0, events })}\n`,
    );
  } finally {
    cleanupHookTestDirs();
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the cleared Git profile reads only validated linked-worktree settings", () => {
  // Git reports config origins by long name. The native form expands a Windows short temp name such as RUNNER~1, so both sides compare alike.
  const fixture = realpathSync.native(
    mkdtempSync(join(tmpdir(), "goat-git-read-profile-")),
  );
  try {
    const windows = process.platform === "win32";
    // On Windows, `/usr/bin/env` and `/cmd/git.exe` resolve only inside Git for Windows Bash, so every Git call below runs through that Bash.
    const bash = windows
      ? discoverWindowsBashCandidates().find((candidate) =>
          existsSync(join(dirname(candidate), "..", "cmd", "git.exe")),
        )
      : undefined;
    if (windows) assert.ok(bash, "Git for Windows Bash must be installed");
    const git = windows ? "/cmd/git.exe" : "/usr/bin/git";
    const home = join(fixture, "home");
    const repository = join(fixture, "common");
    const linked = join(fixture, "linked");
    mkdirSync(home);
    mkdirSync(repository);
    mkdirSync(linked);
    writeFileSync(join(home, ".gitconfig"), "[review]\n\tmarker = home\n");
    // Drop inherited Git variables and point HOME at the fixture, so the only global config the control run can read is the home marker.
    const fixtureEnvironment = {
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !/^(?:GIT_.*|HOME|XDG_CONFIG_HOME)$/iu.test(name),
        ),
      ),
      HOME: home,
      XDG_CONFIG_HOME: join(home, ".config"),
    };

    /**
     * Keep the control and the cleared run on the same executable and fixture home.
     *
     * @param cwd - fixture working directory for Git
     * @param args - fixed Git arguments for setup or inspection
     * @param cleared - whether to launch through the documented empty environment
     * @returns Git stdout for config record assertions
     */
    function runGit(cwd: string, args: string[], cleared: boolean): string {
      const command = cleared ? "/usr/bin/env" : git;
      const operands = cleared
        ? [
            "-i",
            "GIT_CONFIG_NOSYSTEM=1",
            "GIT_NO_LAZY_FETCH=1",
            "GIT_OPTIONAL_LOCKS=0",
            git,
            ...args,
          ]
        : args;
      const result = spawnSync(
        bash ?? command,
        bash
          ? [
              "--noprofile",
              "--norc",
              "-c",
              'exec "$@"',
              "m42",
              command,
              ...operands,
            ]
          : operands,
        {
          cwd,
          env: fixtureEnvironment,
          encoding: "utf8",
          timeout: 10_000,
        },
      );
      assert.ifError(result.error);
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    }

    // Control run: uncleared Git reads the home marker, so its absence from the cleared run below comes from the cleared environment.
    const global = runGit(
      repository,
      ["config", "--global", "--null", "--list"],
      false,
    );
    assert.ok(global.split("\0").includes("review.marker\nhome"));
    runGit(repository, ["init", "--quiet", "--template="], true);
    // Hand-build a linked worktree: `linked/.git` points at an administrative folder holding its HEAD, `commondir` and `config.worktree`.
    const common = join(repository, ".git");
    const administrative = join(common, "worktrees", "review");
    mkdirSync(administrative, { recursive: true });
    writeFileSync(
      join(linked, ".git"),
      "gitdir: ../common/.git/worktrees/review\n",
    );
    writeFileSync(join(administrative, "commondir"), "../..\n");
    writeFileSync(
      join(administrative, "HEAD"),
      "ref: refs/heads/m42-fixture\n",
    );
    // `extensions.worktreeConfig` makes Git read `config.worktree`, so the common config and the worktree file each contribute their own marker.
    appendFileSync(
      join(common, "config"),
      "\n[extensions]\n\tworktreeConfig = true\n[review]\n\tmarker = common\n",
    );
    writeFileSync(
      join(administrative, "config.worktree"),
      "[review]\n\tmarker = worktree\n",
    );

    const records = runGit(
      linked,
      [
        "--no-optional-locks",
        "--no-replace-objects",
        "--no-pager",
        `--git-dir=${administrative}`,
        `--work-tree=${linked}`,
        "config",
        "--show-origin",
        "--null",
        "--list",
      ],
      true,
    ).split("\0");
    // With --show-origin --null, each entry is an origin then a key-newline-value record, each NUL-terminated, so the split ends in one empty item.
    assert.equal(records.pop(), "");
    assert.equal(records.length % 2, 0);
    /**
     * Compare Git's config origins with native fixture paths.
     *
     * @param path - config file path from Git or the fixture
     * @returns path with native separators and Windows case normalization
     */
    function normalPath(path: string): string {
      const normalized = normalize(path);
      return windows ? normalized.toLowerCase() : normalized;
    }
    const originRecords = records.filter((_, index) => index % 2 === 0);
    assert.ok(originRecords.every((origin) => origin.startsWith("file:")));
    const origins = new Set(
      originRecords.map((origin) => normalPath(origin.slice("file:".length))),
    );
    const markers = records.filter(
      (record, index) =>
        index % 2 === 1 && record.startsWith("review.marker\n"),
    );
    assert.deepEqual(
      origins,
      new Set([
        normalPath(join(common, "config")),
        normalPath(join(administrative, "config.worktree")),
      ]),
    );
    assert.deepEqual(markers.sort(), [
      "review.marker\ncommon",
      "review.marker\nworktree",
    ]);
  } finally {
    rmSync(fixture, { recursive: true, force: true });
  }
});
