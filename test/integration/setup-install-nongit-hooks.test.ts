/**
 * Proves install names an enabled post-turn safety hook it cannot register instead of dropping it silently.
 * A non-Git workspace cannot satisfy the post-turn scan-root contract, and an interrupted Git check cannot verify a configured child root.
 * Install still succeeds and its stderr names the unregistered hook and the fix; the interrupted case also checks hook status.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { constants, copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUDIT_VERSION } from "../../src/cli/constants.js";

import { readAllHookStates } from "../../src/cli/server/hook-registrar.js";
import { setEnv } from "../helpers/global-fixtures.js";
import {
  makeTempProject,
  readClaudePostTurnSafetyTimeout,
  runInstaller,
} from "./setup-install.helpers.js";

describe("non-Git install hook reporting", () => {
  it("names the blocked post-turn registration and its fix", () => {
    const projectRoot = makeTempProject();
    mkdirSync(join(projectRoot, ".goat-flow"), { recursive: true });
    writeFileSync(
      join(projectRoot, ".goat-flow", "config.yaml"),
      `version: "${AUDIT_VERSION}"\nhooks:\n  post-turn-safety: true\n`,
    );

    const installed = runInstaller(projectRoot, "--agent", "claude");

    // The installer still succeeds; the user simply learns which hook it could not register.
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    assert.match(
      installed.stderr,
      /post-turn-safety not registered: A non-Git workspace requires explicit post-turn scan roots\./u,
    );
    assert.match(
      installed.stderr,
      /fix: Configure valid scan roots or disable this hook before registering it\./u,
    );
  });

  // Creates a child repository, writes its scan-root config, and runs install with an interrupted Git probe to check the warning.
  it("reports an interrupted Git check for a configured child in status and install", (t) => {
    const root = makeTempProject();
    const child = join(root, "child");
    mkdirSync(child);
    execFileSync("git", ["-C", child, "init", "-q"]);
    mkdirSync(join(root, ".goat-flow"));
    writeFileSync(
      join(root, ".goat-flow", "config.yaml"),
      `version: "${AUDIT_VERSION}"\nhooks:\n  post-turn-safety:\n    enabled: true\n    scan-roots: [child]\n`,
    );
    const bin = join(root, "bin");
    mkdirSync(bin);
    // A copy of Node stands in for Git so the child check can end by signal.
    // Node reads Git's "-C <directory>" as its own -C (conditions) flag, so the probed directory is the last execArgv entry.
    const driver = join(bin, "git-probe.cjs");
    writeFileSync(
      driver,
      [
        "if (require('node:path').basename(process.execArgv.at(-1)) !== 'child') process.exit(128);",
        // Windows cannot deliver SIGTERM to itself with POSIX signal metadata. Let the registrar's real timeout terminate it there.
        "if (process.platform === 'win32') Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);",
        "process.kill(process.pid, 'SIGTERM');",
      ].join("\n"),
    );
    copyFileSync(
      process.execPath,
      join(bin, process.platform === "win32" ? "git.exe" : "git"),
      constants.COPYFILE_FICLONE,
    );
    t.after(
      setEnv({
        PATH: bin,
        NODE_OPTIONS:
          `${process.env.NODE_OPTIONS ?? ""} --require=${JSON.stringify(driver)}`.trim(),
      }),
    );

    const hook = readAllHookStates(root).find(
      (state) => state.id === "post-turn-safety",
    );
    const reason = "Git could not run or check the configured scan root: child";
    const fix =
      "Run `git rev-parse --show-toplevel` in that scan root, fix the Git error it prints, then check hook status again.";
    assert.equal(hook?.scanRoots?.issue, reason);
    assert.deepEqual(hook.scanRoots.roots, ["child"]);
    assert.equal(hook.agents.claude.repairSummary, fix);
    const installed = runInstaller(root, "--agent", "claude");
    assert.equal(installed.status, 0, installed.stderr || installed.stdout);
    assert.ok(
      installed.stderr.includes(`post-turn-safety not registered: ${reason}`),
      installed.stderr,
    );
    assert.ok(installed.stderr.includes(`fix: ${fix}`), installed.stderr);
    assert.equal(readClaudePostTurnSafetyTimeout(root), undefined);
  });
});
