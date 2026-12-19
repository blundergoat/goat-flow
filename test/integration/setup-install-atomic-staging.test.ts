/**
 * Exercises install's atomic staging against real Node filesystem failures and races, without shell-command substitutes.
 *
 * Whatever fails mid-install, the user's previous file stays in place and no staging leftovers remain.
 * Run it after changing how install stages, renames or checks a destination file.
 */
import { afterEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { basename, join } from "node:path";
import {
  copyInstallerFile,
  lacksHardLinkSupport,
  writeInstallerFile,
  transformInstallerFile,
} from "../../src/cli/installer/atomic-files.js";
import { moveInstallerFile } from "../../src/cli/installer/migrations.js";
import { makeTempProject, PROJECT_ROOT } from "./setup-install.helpers.js";

const ORIGINAL = Buffer.from("previous managed bytes\n");

/** Restore the real filesystem before another case owns the fixture. */
afterEach(() => {
  mock.restoreAll();
  syncBuiltinESMExports();
});

/** Existing bytes and an empty staging set are the recovery contract. */
function preserved(project: string): void {
  assert.deepEqual(fs.readFileSync(join(project, "target")), ORIGINAL);
  assert.deepEqual(
    fs
      .readdirSync(project)
      .filter((name) => name.startsWith(".goat-flow-stage.")),
    [],
  );
}

/** Writes the original target file into a new temporary project for the staging tests to replace. */
function target(): string {
  const project = makeTempProject();
  fs.writeFileSync(join(project, "target"), ORIGINAL);
  return project;
}

/**
 * Inject the failure in the operation the Node writer actually calls.
 *
 * @throws never; the replacement it installs on `fs` throws an Error carrying the injected code
 */
function fail(
  operation: "copyFileSync" | "linkSync" | "mkdtempSync" | "renameSync",
  code: string,
): void {
  mock.method(fs, operation, () => {
    throw Object.assign(new Error(`injected ${code}`), { code });
  });
  syncBuiltinESMExports();
}

describe("installer atomic staging", () => {
  it("atomically replaces an existing supported system file without leaving staging artifacts", () => {
    const project = target();
    writeInstallerFile(project, "target", "complete replacement");
    assert.equal(
      fs.readFileSync(join(project, "target"), "utf8"),
      "complete replacement",
    );
    assert.deepEqual(fs.readdirSync(project), ["target"]);
    assert.throws(
      () =>
        writeInstallerFile(project, "target", "racing seed", {
          createOnly: true,
        }),
      /atomic create failed/u,
    );
    assert.equal(
      fs.readFileSync(join(project, "target"), "utf8"),
      "complete replacement",
    );
  });

  it("preserves the previous destination and cleans staging when payload copy fails", () => {
    const project = target();
    fail("copyFileSync", "EIO");
    assert.throws(
      () => copyInstallerFile(project, "target", join(project, "target")),
      /staging copy failed/u,
    );
    preserved(project);
  });

  it("refuses a raced payload symlink without overwriting its target", () => {
    const project = target();
    const outside = target();
    const originalCopy = fs.copyFileSync;
    mock.method(
      fs,
      "copyFileSync",
      (source: fs.PathLike, payload: fs.PathLike, mode?: number) => {
        fs.symlinkSync(join(outside, "target"), payload);
        originalCopy(source, payload, mode);
      },
    );
    syncBuiltinESMExports();
    assert.throws(
      () => copyInstallerFile(project, "target", join(project, "target")),
      /staging copy failed/u,
    );
    preserved(project);
    preserved(outside);
  });

  it("preserves the previous destination when staging directory creation fails", () => {
    const project = target();
    fail("mkdtempSync", "EACCES");
    assert.throws(
      () => writeInstallerFile(project, "target", "new"),
      /could not create adjacent staging directory/u,
    );
    preserved(project);
  });

  it("preserves the previous destination and cleans partial staging after interruption", () => {
    const project = target();
    mock.method(fs, "copyFileSync", (_source: string, payload: string) => {
      fs.writeFileSync(payload, "partial payload");
      throw Object.assign(new Error("interrupted copy"), { code: "EINTR" });
    });
    syncBuiltinESMExports();
    assert.throws(
      () => copyInstallerFile(project, "target", join(project, "target")),
      /staging copy failed/u,
    );
    preserved(project);
  });

  it("stops without a non-atomic fallback when adjacent rename fails", () => {
    const project = target();
    fail("renameSync", "EXDEV");
    assert.throws(
      () => writeInstallerFile(project, "target", "new"),
      /no non-atomic fallback/u,
    );
    preserved(project);
  });

  it("blocks symlinked destination parents even when force is supplied", () => {
    const project = target();
    const outside = target();
    fs.symlinkSync(outside, join(project, "redirect"), "junction");
    assert.throws(
      () => writeInstallerFile(project, "redirect/target", "new"),
      /symlink/u,
    );
    preserved(outside);
  });

  it("blocks a symlinked goat-flow root before creating outside directories", () => {
    const project = makeTempProject();
    const outside = target();
    fs.symlinkSync(outside, join(project, ".goat-flow"), "junction");
    assert.throws(
      () => writeInstallerFile(project, ".goat-flow/child/target", "new"),
      /symlink/u,
    );
    preserved(outside);
    assert.equal(fs.existsSync(join(outside, "child")), false);
  });

  it("keeps config bytes intact when an atomic transform rename fails", () => {
    const project = target();
    fail("renameSync", "EXDEV");
    assert.throws(
      () => transformInstallerFile(project, "target", () => "changed"),
      /atomic replacement failed/u,
    );
    preserved(project);
  });

  // Windows Node reaching a WSL checkout through \\wsl.localhost measured ENOTSUP for a hard link, so every create-only seed fails there.
  it("names missing hard-link support when a create-only seed cannot link", () => {
    const project = target();
    fail("linkSync", "ENOTSUP");
    assert.throws(
      () =>
        writeInstallerFile(project, "seed", "new seed", { createOnly: true }),
      (error: Error) =>
        /no non-atomic fallback/u.test(error.message) &&
        /cannot create hard links/u.test(error.message) &&
        /run goat-flow inside WSL/u.test(error.message),
    );
    assert.equal(fs.existsSync(join(project, "seed")), false);
    preserved(project);
  });

  it("reports only ENOTSUP as missing hard-link support and leaves no probe behind", () => {
    const project = target();
    assert.equal(lacksHardLinkSupport(project), false);
    fail("linkSync", "ENOTSUP");
    assert.equal(lacksHardLinkSupport(project), true);
    mock.restoreAll();
    // Any other link failure is left for the real write to report with its own error.
    fail("linkSync", "EXDEV");
    assert.equal(lacksHardLinkSupport(project), false);
    assert.deepEqual(fs.readdirSync(project), ["target"]);
  });

  /**
   * Fixture purpose: a fresh install always seeds user-owned files, so without hard links it must stop before writing the shared docs.
   *
   * - The CLI runs in its own process, so a preload refuses links only inside this project.
   * - Filesystem/process side effects: creates two temp directories and spawns the source CLI once.
   */
  it("stops a fresh CLI install before any write when the project cannot hard-link", () => {
    const project = makeTempProject();
    const tools = makeTempProject();
    const preload = join(tools, "refuse-project-links.cjs");
    fs.writeFileSync(
      preload,
      `const fs = require("node:fs");
const link = fs.linkSync;
fs.linkSync = (existing, created) => {
  if (String(created).includes(${JSON.stringify(basename(project))})) throw Object.assign(new Error("injected link refusal"), { code: "ENOTSUP" });
  return link(existing, created);
};
require("node:module").syncBuiltinESMExports();
`,
    );
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(PROJECT_ROOT, "src", "cli", "cli.ts"),
        "install",
        project,
        "--agent",
        "codex",
      ],
      {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        timeout: process.platform === "win32" ? 120_000 : 30_000,
        env: {
          ...process.env,
          NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(preload)}`,
        },
      },
    );
    assert.equal(result.status, 1, result.stdout + result.stderr);
    assert.match(result.stderr, /Install stopped before changing any files/u);
    assert.match(result.stderr, /cannot create hard links/u);
    assert.deepEqual(fs.readdirSync(project), []);
  });

  it("keeps a legacy source intact when atomic migration rename is unavailable", () => {
    const project = target();
    mock.method(fs, "linkSync", () => {
      throw Object.assign(new Error("cross-device link"), { code: "EXDEV" });
    });
    syncBuiltinESMExports();
    assert.throws(
      () => moveInstallerFile(project, "target", "new/target", () => {}),
      /atomic migration rename failed/u,
    );
    preserved(project);
    assert.equal(fs.existsSync(join(project, "new/target")), false);
  });
});
