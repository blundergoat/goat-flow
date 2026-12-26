/**
 * Check how Gruff selects, reuses and announces analyzers across projects and languages.
 * Disposable projects isolate session markers, nested configuration and executable lookup.
 */
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import {
  CLEAN_GRUFF_CONTRACT_ENVELOPE,
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  cleanupHookTestDirs,
  initGit,
  makeNestedAnalyzerRun,
  makeRoot,
  readMigratedGruffResult,
  runMigratedHook,
  sampleGruffEditPayload,
  writeAnalysablePackage,
  writeContractGruffBinary,
  writeOwnerGruffConfig,
} from "./gruff-code-quality-smoke.helpers.js";

after(cleanupHookTestDirs);

describe("gruff-code-quality hook analyzer selection and reuse", () => {
  // Both packages contain the same file. Only the package named by the edit may receive an analyzer call.
  it("checks a relative edit in the request folder without rebasing absolute paths", () => {
    const root = makeRoot();
    const cwd = join(root, "packages", "a");
    writeAnalysablePackage(root);
    writeAnalysablePackage(cwd);
    for (const path of ["src/sample.ts", join(cwd, "src/sample.ts")]) {
      const edit = {
        ...sampleGruffEditPayload(),
        cwd,
        tool_input: { file_path: path },
      };
      const result = readMigratedGruffResult(
        runMigratedHook(root, edit, "/usr/bin:/bin"),
      );
      assert.equal(result.outcome, "pass");
    }
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
    assert.equal(
      readFileSync(join(cwd, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n".repeat(2),
    );
  });

  it("counts a relative edit from outside the project without checking the root namesake", () => {
    const root = makeRoot();
    const cwd = makeRoot();
    writeAnalysablePackage(root);
    writeAnalysablePackage(cwd);
    const reply = readMigratedGruffResult(
      runMigratedHook(
        root,
        { ...sampleGruffEditPayload(), cwd },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(reply.reasonCode, "coverage-incomplete");
    assert.deepEqual(reply.coverage, {
      status: "none",
      attemptedUnits: 1,
      completedUnits: 0,
      skippedUnits: 1,
    });
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
    assert.equal(existsSync(join(cwd, "gruff-hook-args.log")), false);
  });

  it("keeps absolute edits and Git inventory when the edit folder has disappeared", () => {
    const root = makeRoot();
    initGit(root);
    writeAnalysablePackage(root);
    const cwd = join(root, "removed");
    const path = join(root, "src/sample.ts");
    for (const tool_input of [{ file_path: path }, {}]) {
      const reply = readMigratedGruffResult(
        runMigratedHook(
          root,
          { tool_name: "Edit", cwd, tool_input },
          "/usr/bin:/bin",
        ),
      );
      assert.equal(reply.outcome, "pass");
    }
    assert.equal(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n".repeat(2),
    );
  });

  it("resolves sibling edits within Claude's project and excludes other packages in the checkout", () => {
    const root = makeRoot();
    initGit(root);
    const project = join(root, "project");
    const sibling = join(root, "other");
    writeAnalysablePackage(project);
    writeAnalysablePackage(sibling);
    const cwd = join(project, "tests");
    mkdirSync(cwd);
    for (const [folder, paths] of [
      [cwd, ["../src/sample.ts", join(sibling, "src/sample.ts")]],
      [sibling, ["src/sample.ts"]],
    ] as const) {
      const reply = readMigratedGruffResult(
        runMigratedHook(
          root,
          { tool_name: "Edit", cwd: folder, tool_input: { paths } },
          "/usr/bin:/bin",
          { CLAUDE_PROJECT_DIR: project },
        ),
      );
      assert.equal(
        reply.reasonCode,
        folder === cwd ? "completed-clean" : "coverage-incomplete",
      );
    }
    assert.equal(existsSync(join(sibling, "gruff-hook-args.log")), false);
    assert.equal(
      readFileSync(join(project, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
  });

  it(
    "keeps the supplied patch range through a link to the project root",
    symlinkTestOptions(),
    () => {
      const root = makeRoot();
      const cwd = join(makeRoot(), "link");
      writeAnalysablePackage(root);
      writeContractGruffBinary(root, FINDING_GRUFF_CONTRACT_ENVELOPE);
      symlinkSync(root, cwd, "junction");
      const patch =
        "*** Begin Patch\n*** Update File: src/sample.ts\n@@ -2,1 +2,1 @@\n-x\n+b\n*** End Patch";
      const run = runMigratedHook(
        root,
        { tool_name: "apply_patch", cwd, tool_input: { patch } },
        "/usr/bin:/bin",
        {},
        "codex",
      );
      assert.match(String(run.stderr), /edit-ranges=2-2\b/u);
    },
  );

  // The fixture writes a nested file. Its numbered hunk must survive translation to a project-relative path.
  it("attributes a Codex patch to the edit folder with an inherited Claude boundary", () => {
    const root = makeRoot();
    const cwd = join(root, "packages", "a");
    writeAnalysablePackage(cwd);
    writeContractGruffBinary(cwd, FINDING_GRUFF_CONTRACT_ENVELOPE);
    const patch =
      "*** Begin Patch\n*** Update File: src/sample.ts\n@@ -2,1 +2,1 @@\n-x\n+b\n*** End Patch";
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", cwd, tool_input: { patch } },
      "/usr/bin:/bin",
      { CLAUDE_PROJECT_DIR: makeRoot() },
      "codex",
    );
    assert.equal(readMigratedGruffResult(run).outcome, "advisory");
    assert.equal(
      readFileSync(join(cwd, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
    assert.match(String(run.stderr), /edit-ranges=2-2\b/u);
  });

  for (const [toolName, command] of [
    ["create", ""],
    ["str_replace_editor", "create"],
    ["str_replace_editor", "str_replace"],
    ["str_replace_editor", "insert"],
    ["str_replace_editor", "undo_edit"],
    ["str_replace_editor", "view"],
  ]) {
    it(`checks Copilot ${toolName} ${command || "file"} only for writes`, () => {
      const root = makeRoot();
      const cwd = join(root, "packages", "a");
      writeAnalysablePackage(cwd);
      const args = { path: "src/sample.ts", command };
      const payload =
        command === "str_replace"
          ? { cwd, toolCall: { name: toolName, args } }
          : {
              cwd,
              toolName,
              toolArgs: command === "insert" ? args : JSON.stringify(args),
            };
      const reply = readMigratedGruffResult(
        runMigratedHook(root, payload, "/usr/bin:/bin", {}, "copilot"),
      );
      assert.equal(reply.outcome, "pass");
      assert.equal(
        existsSync(join(cwd, "gruff-hook-args.log")),
        command !== "view",
      );
    });
  }

  // Fixture covers monorepo routing; writes package files and runs the analyzer process.
  it("runs a package-local analyzer from its nearest monorepo config root", () => {
    const projectRoot = makeRoot();
    const packageRoot = join(projectRoot, "app");
    writeContractGruffBinary(packageRoot, CLEAN_GRUFF_CONTRACT_ENVELOPE);
    writeFileSync(join(packageRoot, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(packageRoot, "src"), { recursive: true });
    writeFileSync(join(packageRoot, "src", "sample.ts"), "a\nb\nc\n");

    const result = readMigratedGruffResult(
      runMigratedHook(
        projectRoot,
        {
          tool_name: "Edit",
          tool_input: {
            file_path: "app/src/sample.ts",
            changed_ranges: [{ startLine: 3, endLine: 3 }],
          },
        },
        "/usr/bin:/bin",
      ),
    );

    assert.equal(result.outcome, "pass");
    assert.equal(
      readFileSync(join(packageRoot, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
  });

  // Fixture purpose: writes two untracked files and runs one analyzer process so the capability
  // handshake count distinguishes a caller-shell cache from a command-substitution subshell.
  it("probes one analyzer once while analysing every file in a multi-file payload", () => {
    const projectRoot = makeRoot();
    initGit(projectRoot);
    writeContractGruffBinary(projectRoot, CLEAN_GRUFF_CONTRACT_ENVELOPE);
    writeFileSync(join(projectRoot, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(projectRoot, "src"), { recursive: true });
    writeFileSync(join(projectRoot, "src", "one.ts"), "one\n");
    writeFileSync(join(projectRoot, "src", "two.ts"), "two\n");

    const result = readMigratedGruffResult(
      runMigratedHook(
        projectRoot,
        {
          tool_name: "multi_replace_file_content",
          tool_input: {
            edits: [{ file_path: "src/one.ts" }, { file_path: "src/two.ts" }],
          },
        },
        "/usr/bin:/bin",
      ),
    );

    assert.equal(
      (result.coverage as Record<string, unknown>).status,
      "complete",
    );
    assert.equal(
      readFileSync(join(projectRoot, "gruff-capabilities.log"), "utf8"),
      "capabilities\n",
    );
    assert.equal(
      readFileSync(join(projectRoot, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/one.ts\nhook --format json src/two.ts\n",
    );
  });

  // Fixture purpose: writes two analyzer fixtures and runs TypeScript, Python, then TypeScript
  // again so health markers retain one stable record per analyzer instead of overwriting one.
  it("announces health once per analyzer across an A to B to A sequence", () => {
    const projectRoot = makeRoot();
    writeAnalysablePackage(projectRoot);
    writeContractGruffBinary(projectRoot, CLEAN_GRUFF_CONTRACT_ENVELOPE, {
      binaryName: "gruff-py",
    });
    writeFileSync(join(projectRoot, ".gruff-py.yaml"), "rules: {}\n");
    writeFileSync(join(projectRoot, "src", "sample.py"), "a\nb\nc\n");
    const healthEnvironment = {
      GRUFF_CODE_QUALITY_HEALTH_DAY: "2026-08-11",
    };
    /** Run an edit at path in the same session and return the health notice written to stderr. */
    const healthNotice = (path: string) => {
      const edit = sampleGruffEditPayload("alternating-analyzers");
      edit.tool_input.file_path = path;
      const run = runMigratedHook(
        projectRoot,
        edit,
        "/usr/bin:/bin",
        healthEnvironment,
      );
      readMigratedGruffResult(run);
      return run.stderr;
    };

    assert.match(
      healthNotice("src/sample.ts"),
      /verified analyzer exchange \(gruff-ts\)/u,
    );
    assert.match(
      healthNotice("src/sample.py"),
      /verified analyzer exchange \(gruff-py\)/u,
    );
    assert.doesNotMatch(
      healthNotice("src/sample.ts"),
      /verified analyzer exchange/u,
    );
    assert.equal(
      readdirSync(join(projectRoot, ".goat-flow", "logs", "events")).filter(
        (entryName) => entryName.startsWith(".gruff-hook-health."),
      ).length,
      2,
    );
  });
});

describe("gruff-code-quality hook resolves ownership from the edited file", () => {
  // Writes a nested install that enables Gruff without an analyzer config; it must report the config missing, not borrow the parent's.
  it("does not borrow a parent analyzer config across a nested installation boundary", () => {
    const root = makeRoot();
    writeAnalysablePackage(root);
    const nested = join(root, "nested");
    writeOwnerGruffConfig(nested, ["    enabled: true"]);
    mkdirSync(join(nested, "src"));
    writeFileSync(join(nested, "src/sample.ts"), "export const value = 1;\n");
    const result = readMigratedGruffResult(
      runMigratedHook(
        root,
        {
          tool_name: "Edit",
          tool_input: { file_path: "nested/src/sample.ts" },
        },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(result.outcome, "unavailable");
    assert.match(JSON.stringify(result.findings), /analyzer-config-missing/u);
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
  });
  it("derives scope from each sibling repository under a parent that is not a repository", () => {
    const workspaceRoot = makeRoot();
    // Two child repositories under a non-git parent reproduce the measured consumer workspace.
    for (const port of ["port-a", "port-b"]) {
      writeAnalysablePackage(join(workspaceRoot, port));
      initGit(join(workspaceRoot, port));
    }
    const hookRun = runMigratedHook(
      workspaceRoot,
      {
        tool_name: "multi_replace_file_content",
        tool_input: {
          edits: [
            { file_path: "port-a/src/sample.ts" },
            { file_path: "port-b/src/sample.ts" },
          ],
        },
      },
      "/usr/bin:/bin",
    );
    const result = readMigratedGruffResult(hookRun);
    assert.equal(result.outcome, "pass", String(hookRun.stderr));
    assert.deepEqual(result.coverage, {
      status: "complete",
      attemptedUnits: 2,
      completedUnits: 2,
      skippedUnits: 0,
    });
    assert.doesNotMatch(String(hookRun.stderr), /no Git repository/u);
  });

  it("analyses the whole file and says so when no Git repository contains it", () => {
    const workspaceRoot = makeRoot();
    writeAnalysablePackage(join(workspaceRoot, "spec"));
    // An empty stray .git directory is not a repository to Git, so it must not block the whole-file scope.
    mkdirSync(join(workspaceRoot, ".git"));
    const hookRun = runMigratedHook(
      workspaceRoot,
      { tool_name: "Edit", tool_input: { file_path: "spec/src/sample.ts" } },
      "/usr/bin:/bin",
    );
    assert.equal(readMigratedGruffResult(hookRun).outcome, "pass");
    assert.match(
      String(hookRun.stderr),
      /spec\/src\/sample\.ts.*no Git repository/u,
    );
    assert.equal(
      readFileSync(join(workspaceRoot, "spec", "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
  });

  for (const changed_ranges of [undefined, [{ line: 3 }]]) {
    const ranges = changed_ranges ? "with" : "without";
    // A broken gitfile must prevent analysis even when the editor supplies a range.
    it(`keeps a failed Git lookup incomplete ${ranges} supplied ranges`, () => {
      const workspaceRoot = makeRoot();
      writeAnalysablePackage(join(workspaceRoot, "broken"));
      writeFileSync(
        join(workspaceRoot, "broken", ".git"),
        "gitdir: /nonexistent/goat-flow-fixture\n",
      );
      const file_path = "broken/src/sample.ts";
      const edit = {
        tool_name: "Edit",
        tool_input: { file_path, changed_ranges },
      };
      const result = readMigratedGruffResult(
        runMigratedHook(workspaceRoot, edit, "/usr/bin:/bin"),
      );
      assert.equal(result.outcome, "incomplete");
      assert.equal(
        (result.findings as Array<{ code: string }>)[0]?.code,
        "git-scope-failed",
      );
      assert.equal(
        existsSync(join(workspaceRoot, "broken", "gruff-hook-args.log")),
        false,
      );
    });
  }

  it("skips files under a nested install that disables Gruff and still analyses the rest", () => {
    const workspaceRoot = makeRoot();
    writeAnalysablePackage(join(workspaceRoot, "enabled"));
    writeAnalysablePackage(join(workspaceRoot, "opted-out"));
    writeOwnerGruffConfig(join(workspaceRoot, "opted-out"), [
      "    enabled: false",
    ]);
    const result = readMigratedGruffResult(
      runMigratedHook(
        workspaceRoot,
        {
          tool_name: "multi_replace_file_content",
          tool_input: {
            edits: [
              { file_path: "enabled/src/sample.ts" },
              { file_path: "opted-out/src/sample.ts" },
            ],
          },
        },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(
      (result.coverage as Record<string, unknown>).attemptedUnits,
      1,
    );
    assert.equal(
      existsSync(join(workspaceRoot, "enabled", "gruff-hook-args.log")),
      true,
    );
    assert.equal(
      existsSync(join(workspaceRoot, "opted-out", "gruff-hook-args.log")),
      false,
    );
  });

  it("reports an owner config with an unusable Gruff choice as unavailable, not as an opt-out", () => {
    const workspaceRoot = makeRoot();
    writeAnalysablePackage(join(workspaceRoot, "port"));
    writeOwnerGruffConfig(join(workspaceRoot, "port"), ["    enabled: maybe"]);
    const result = readMigratedGruffResult(
      runMigratedHook(
        workspaceRoot,
        {
          tool_name: "Edit",
          tool_input: {
            file_path: "port/src/sample.ts",
            changed_ranges: [{ startLine: 3, endLine: 3 }],
          },
        },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(result.outcome, "unavailable");
    assert.equal(
      (result.findings as Array<{ code: string }>)[0]?.code,
      "owner-config-invalid",
    );
    assert.equal(
      existsSync(join(workspaceRoot, "port", "gruff-hook-args.log")),
      false,
    );
  });

  it("prefers each nested owner's configured or local analyzer over PATH", () => {
    const run = makeNestedAnalyzerRun();
    assert.deepEqual(run(true), {
      outcome: "advisory",
      codes: ["first.configured", "second.configured"],
      probes: [1, 1],
    });
    assert.deepEqual(run(false), {
      outcome: "advisory",
      codes: ["first.configured", "second.local"],
      probes: [2, 2],
    });
  });

  it("reads the analyzer override from the nested install that owns the edited file", () => {
    const workspaceRoot = makeRoot();
    const portRoot = join(workspaceRoot, "port");
    // Only this nested owner's override can find the analyzer outside the standard directories.
    writeAnalysablePackage(portRoot, "tools");
    writeOwnerGruffConfig(portRoot, [
      "    binaries:",
      "      ts: tools/gruff-ts",
    ]);
    const edit = sampleGruffEditPayload();
    edit.tool_input.file_path = "port/src/sample.ts";
    const hookRun = runMigratedHook(workspaceRoot, edit, "/usr/bin:/bin", {
      GRUFF_TS_BIN: "",
    });
    assert.equal(
      readMigratedGruffResult(hookRun).outcome,
      "pass",
      String(hookRun.stdout),
    );
  });
});
