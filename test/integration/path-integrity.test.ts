/**
 * Runs scripts/check-path-integrity.sh against small throwaway projects and checks what it reports.
 *
 * A maintainer meets this script in preflight when a doc, skill or router table names a file that is not there.
 * These cases pin both sides: a dead path fails with a message that names it, and a file that is absent by design passes.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { AUDIT_VERSION } from "../../src/cli/constants.js";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");
const SCRIPT = join(REPOSITORY_ROOT, "scripts", "check-path-integrity.sh");

/**
 * Spawns the path check on one throwaway project, the way preflight runs it on the real repository.
 *
 * @param projectRoot - folder the script treats as the project; every path it checks is resolved inside it
 * @returns the completed check's verdict and combined output
 * @throws when Bash cannot start, times out or exits on a signal
 */
function runScript(projectRoot: string): { passed: boolean; output: string } {
  const result = spawnSync("bash", [SCRIPT, projectRoot], {
    encoding: "utf-8",
    // Git Bash starts several utilities even in the small fixture, which can exceed ten seconds under aggregate load.
    timeout: process.platform === "win32" ? 30_000 : 10_000,
  });
  assert.ifError(result.error);
  assert.notEqual(
    result.status,
    null,
    `path-integrity check ended on ${result.signal}`,
  );
  const output = (result.stderr ?? "") + (result.stdout ?? "");
  return { passed: result.status === 0, output };
}

/**
 * Writes a minimal project the path check passes on: `.goat-flow/config.yaml` and the learning-loop, plans and logs folders it names.
 * Each case then adds only the files it is about, so a failure points at that case's reference.
 *
 * @returns path of the new temp folder; the calling case removes it when it ends
 */
function makeTempProject(): string {
  const dir = mkdtempSync(join(tmpdir(), "gf-path-test-"));
  // Minimal .goat-flow with config
  mkdirSync(join(dir, ".goat-flow"), { recursive: true });
  writeFileSync(
    join(dir, ".goat-flow", "config.yaml"),
    `version: ${AUDIT_VERSION}\nfootguns:\n  path: .goat-flow/learning-loop/footguns/\nlessons:\n  path: .goat-flow/learning-loop/lessons/\ndecisions:\n  path: .goat-flow/learning-loop/decisions/\nplans:\n  path: .goat-flow/plans/\nlogs:\n  path: .goat-flow/logs/\n`,
  );
  mkdirSync(join(dir, ".goat-flow", "learning-loop", "footguns"), {
    recursive: true,
  });
  mkdirSync(join(dir, ".goat-flow", "learning-loop", "lessons"), {
    recursive: true,
  });
  mkdirSync(join(dir, ".goat-flow", "learning-loop", "decisions"), {
    recursive: true,
  });
  mkdirSync(join(dir, ".goat-flow", "plans"), { recursive: true });
  mkdirSync(join(dir, ".goat-flow", "logs"), { recursive: true });
  return dir;
}

// ---------------------------------------------------------------------------
// Router table with dead path is caught
// ---------------------------------------------------------------------------
describe("path-integrity script: router table", () => {
  // Fixture purpose: writes a dead router path to cover missing-path reports.
  it("fails when router table references nonexistent path", () => {
    const dir = makeTempProject();
    try {
      // Create a CLAUDE.md with a router table containing a dead path.
      // Must end with \n so bash's `while read -r line` processes the last row.
      writeFileSync(
        join(dir, "CLAUDE.md"),
        [
          "# CLAUDE.md",
          "## Router Table",
          "| Resource | Path |",
          "|----------|------|",
          "| Architecture | `.goat-flow/architecture.md` |",
          "| Nonexistent | `src/does-not-exist/` |",
          "",
        ].join("\n"),
      );
      // architecture.md exists, src/does-not-exist/ does not
      writeFileSync(join(dir, ".goat-flow", "architecture.md"), "# Arch");

      const result = runScript(dir);
      assert.equal(result.passed, false, "Should fail on dead router path");
      assert.ok(
        result.output.includes("does not exist"),
        `Should mention dead path: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Fixture purpose: writes matching router paths to cover the valid case.
  it("passes when all router table paths exist", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, "src", "cli"), { recursive: true });
      writeFileSync(
        join(dir, "CLAUDE.md"),
        [
          "# CLAUDE.md",
          "## Router Table",
          "| Resource | Path |",
          "|----------|------|",
          "| Architecture | `.goat-flow/architecture.md` |",
          "| CLI | `src/cli/` |",
          "",
        ].join("\n"),
      );
      writeFileSync(join(dir, ".goat-flow", "architecture.md"), "# Arch");

      const result = runScript(dir);
      assert.equal(
        result.passed,
        true,
        `Should pass when all paths exist: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Copilot surfaces and nested skill references are covered
// ---------------------------------------------------------------------------
describe("path-integrity script: copilot surfaces", () => {
  // Fixture purpose: writes a Copilot router table to cover dead path diagnostics.
  it("fails when .github/copilot-instructions.md router paths are dead", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, ".github"), { recursive: true });
      writeFileSync(
        join(dir, ".github", "copilot-instructions.md"),
        [
          "# Copilot CLI - Repo Guidance",
          "## Router Table",
          "| Resource | Path |",
          "|----------|------|",
          "| Missing | `.goat-flow/missing.md` |",
          "",
        ].join("\n"),
      );

      const result = runScript(dir);
      assert.equal(
        result.passed,
        false,
        "Should fail on dead Copilot router path",
      );
      assert.ok(
        result.output.includes(
          ".github/copilot-instructions.md router table: path does not exist: .goat-flow/missing.md",
        ),
        `Should mention dead Copilot router path: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Fixture purpose: writes nested skill references to cover missing .goat-flow paths.
  it("fails when .github skill references point at missing .goat-flow paths", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, ".github", "skills", "goat-security", "references"), {
        recursive: true,
      });
      writeFileSync(
        join(dir, ".github", "skills", "goat-security", "SKILL.md"),
        "# goat-security\n",
      );
      writeFileSync(
        join(
          dir,
          ".github",
          "skills",
          "goat-security",
          "references",
          "project-policy-template.md",
        ),
        "Read `.goat-flow/security-policy.md` before ranking findings.\n",
      );

      const result = runScript(dir);
      assert.equal(
        result.passed,
        false,
        "Should fail on missing nested skill path",
      );
      assert.ok(
        result.output.includes(
          "Installed skill references missing path: .goat-flow/security-policy.md",
        ),
        `Should mention missing nested skill path: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// docs/*.md cross-references resolve the same way on a clean checkout
// ---------------------------------------------------------------------------
describe("path-integrity script: docs cross-references", () => {
  // Covers a ref resolving only via gitignored local state: writes the shape that passed locally and failed CI.
  it("fails when a docs ref resolves only through gitignored local state", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "guide.md"),
        "See `local-only-note.md` for the rollout steps.\n",
      );
      mkdirSync(join(dir, ".goat-flow", "plans", "1.0.0"), { recursive: true });
      writeFileSync(
        join(dir, ".goat-flow", "plans", "1.0.0", "local-only-note.md"),
        "# Local plan note\n",
      );

      const result = runScript(dir);
      assert.equal(
        result.passed,
        false,
        `Local-only plan files must not resolve docs refs: ${result.output}`,
      );
      assert.ok(
        result.output.includes(
          "docs/guide.md: references missing file `local-only-note.md`",
        ),
        `Should report the unresolved docs ref: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("resolves bare names but rejects a wrong directory containing the same basename", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, "docs"));
      mkdirSync(join(dir, "guides"));
      writeFileSync(join(dir, "guides", "guide.md"), "# Guide\n");
      const doc = join(dir, "docs", "index.md");
      writeFileSync(doc, "See `guide.md` and `guides/guide.md`.\n");
      assert.equal(runScript(dir).passed, true);
      writeFileSync(doc, "See `missing/guide.md`.\n");
      const result = runScript(dir);
      assert.equal(result.passed, false);
      assert.match(
        result.output,
        /references missing file `missing\/guide\.md`/u,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("reports misspelled re-test filenames and round one as missing", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "guide.md"),
        "See `SCENARIOS_TESTED_r2typo.md` and `SCENARIOS_TESTED_r1.md`.\n",
      );
      const result = runScript(dir);
      assert.equal(result.passed, false);
      assert.match(result.output, /SCENARIOS_TESTED_r2typo\.md/u);
      assert.match(result.output, /SCENARIOS_TESTED_r1\.md/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // The fixture writes a guide without creating QA results. The r10 reference catches checks limited to single-digit re-tests.
  it("allows docs refs to artifacts that live outside this repo by design", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, "docs"), { recursive: true });
      writeFileSync(
        join(dir, "docs", "guide.md"),
        [
          "Standard File-Write creates a one-screen `ISSUE.md` overview.",
          "QA writes `SCENARIOS_PLAN.md`, then `SCENARIOS_TESTED.md` for the approved rows.",
          "A re-test writes `SCENARIOS_TESTED_r2.md`, then `SCENARIOS_TESTED_r3.md` and eventually `SCENARIOS_TESTED_r10.md`.",
          "Commit guidance may live at `docs/coding-standards/git-commit.md`.",
          "",
        ].join("\n"),
      );

      const result = runScript(dir);
      assert.equal(
        result.passed,
        true,
        `Documented non-repo artifacts must not report as drift: ${result.output}`,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("path-integrity script: registered hook files", () => {
  // The fixture writes the registration and launcher but omits the guard. The diagnostic must identify only the missing file.
  it("fails when a hook config names a missing Node hook file", () => {
    const dir = makeTempProject();
    try {
      mkdirSync(join(dir, ".goat-flow", "hooks"), { recursive: true });
      writeFileSync(join(dir, ".goat-flow", "hooks", "run-hook.mjs"), "");
      mkdirSync(join(dir, ".agents"), { recursive: true });
      writeFileSync(
        join(dir, ".agents", "hooks.json"),
        JSON.stringify({
          command:
            "node .goat-flow/hooks/run-hook.mjs .goat-flow/hooks/deny-dangerous.mjs",
        }),
      );

      const result = runScript(dir);
      assert.equal(result.passed, false, result.output);
      assert.match(
        result.output,
        /\.agents\/hooks\.json: hook file does not exist: \.goat-flow\/hooks\/deny-dangerous\.mjs/u,
      );
      assert.doesNotMatch(result.output, /run-hook\.mjs/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  /**
   * Fixture purpose: Node runs these modules, so present files pass without the execute bit; the args mirror the installed launcher's operands.
   * Filesystem/process side effects: writes one temp project with two hook modules and a settings file, runs the check once, then removes it.
   */
  it("passes when every registered Node hook file exists without the execute bit", () => {
    const dir = makeTempProject();
    try {
      const hooksDirectory = join(dir, ".goat-flow", "hooks");
      mkdirSync(hooksDirectory, { recursive: true });
      for (const moduleName of ["run-hook.mjs", "deny-dangerous.mjs"]) {
        writeFileSync(join(hooksDirectory, moduleName), "", { mode: 0o644 });
      }
      mkdirSync(join(dir, ".claude"), { recursive: true });
      writeFileSync(
        join(dir, ".claude", "settings.json"),
        JSON.stringify({
          hooks: {
            PreToolUse: [
              {
                hooks: [
                  {
                    command: "node",
                    args: [
                      "-e",
                      "launcher",
                      ".goat-flow/hooks/deny-dangerous.mjs",
                      "policy",
                      "CLAUDE_PROJECT_DIR",
                      ".claude/settings.json",
                      ".goat-flow/hooks/run-hook.mjs",
                    ],
                  },
                ],
              },
            ],
          },
        }),
      );

      const result = runScript(dir);
      assert.equal(result.passed, true, result.output);
      assert.doesNotMatch(result.output, /hook file/u);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
