/**
 * Checks when the Gruff hook stays quiet and when the agent needs feedback.
 *
 * Use when edit selection, analyzer results, or Claude's registered handler changes.
 * The tests cover findings, failures, and source files the selected install cannot check.
 */
import { copyHookTree } from "../helpers/hook-entrypoint.js";
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { writeAgentHookState } from "../../src/cli/server/agent-hook-writer.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import { buildAgentHookDescriptor } from "../../src/cli/server/agent-hook-command.js";
import {
  analyzerCommand,
  invokeAnalyzer,
} from "../../workflow/hooks/gruff/analyzer.mjs";
import {
  CLEAN_GRUFF_CONTRACT_ENVELOPE,
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  cleanupHookTestDirs,
  initGit,
  makeEditedGruffContractProject,
  makeRoot,
  readMigratedGruffResult,
  runMigratedHook,
  sampleGruffEditPayload,
  writeContractGruffBinary,
} from "./gruff-code-quality-smoke.helpers.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";

const PROJECT_ROOT = join(import.meta.dirname, "..", "..");

after(cleanupHookTestDirs);

describe("native Gruff analyzer launch", () => {
  it("captures analyzer JSON above the provider envelope limit and bounds runaway output", async () => {
    // Output past the provider envelope limit but under the capture limit must still parse in full.
    const large = await invokePaddedAnalyzer(200_000);
    assert.equal(large.status, 0, large.stderr);
    assert.equal(large.invalid, false);
    assert.equal(JSON.parse(large.stdout).padding.length, 200_000);
    // Output past the capture limit must be cut off and reported, never parsed.
    const runaway = await invokePaddedAnalyzer(16_777_217);
    assert.equal(runaway.invalid, true);
    assert.match(runaway.stderr, /Analyzer output exceeded its capture limit/u);
    assert.ok(Buffer.byteLength(runaway.stdout) <= 16_777_216);
  });

  // Keep the private CLI and a resolvable loader in both layouts so a fallback cannot pass by accident.
  for (const declared of ["bin/gruff-ts.mjs", "bin/gruff-ts"]) {
    it(`uses the package declaration ${declared} for direct and npm launches`, () => {
      const root = join(makeRoot(), "project #1");
      const modules = join(root, "node_modules");
      const pkg = join(modules, "@blundergoat", "gruff-ts");
      const bin = join(pkg, "bin");
      const shim = join(modules, ".bin", "gruff-ts.cmd");
      const cli = join(pkg, "src", "cli.ts");
      mkdirSync(bin, { recursive: true });
      mkdirSync(join(pkg, "src"));
      mkdirSync(join(modules, "tsx"));
      mkdirSync(join(modules, ".bin"));
      writeFileSync(
        join(modules, "tsx", "package.json"),
        '{"main":"index.mjs"}',
      );
      writeFileSync(
        join(modules, "tsx", "index.mjs"),
        `import ${JSON.stringify(import.meta.resolve("tsx"))};`,
      );
      writeFileSync(
        join(pkg, "package.json"),
        JSON.stringify({
          name: "@blundergoat/gruff-ts",
          bin: { "gruff-ts": declared },
        }),
      );
      writeFileSync(
        cli,
        'console.log(JSON.stringify(["private", ...process.argv.slice(2)]))',
      );
      writeFileSync(
        join(bin, "gruff-ts.mjs"),
        'console.log(JSON.stringify(["public", ...process.argv.slice(2)]))',
      );
      writeFileSync(join(bin, "gruff-ts"), "#!/bin/sh\nexit 2\n");
      writeFileSync(
        shim,
        `@SET _prog=node.exe\r\n"%_prog%" "%dp0%\\..\\@blundergoat\\gruff-ts\\${declared}" %*\r\n`,
      );
      const entry = realpathSync(join(pkg, declared));
      const legacy = declared === "bin/gruff-ts";
      const expected = legacy
        ? [
            "--import",
            pathToFileURL(realpathSync(join(modules, "tsx", "index.mjs"))).href,
            realpathSync(cli),
          ]
        : [entry];
      const operand = "src/literal # & (value).ts";
      for (const path of [entry, realpathSync(shim)]) {
        const command = analyzerCommand(path, "win32");
        assert.ok(command, path);
        assert.equal(command.executable, process.execPath, path);
        assert.deepEqual(command.args, expected, path);
        const reply = spawnSync(
          command.executable,
          [...command.args, operand],
          {
            cwd: PROJECT_ROOT,
            encoding: "utf8",
          },
        );
        assert.equal(reply.status, 0, path + reply.stderr);
        assert.deepEqual(
          JSON.parse(reply.stdout),
          [legacy ? "private" : "public", operand],
          path,
        );
      }
    });
  }

  it("launches the installed Gruff npm package through Node without its shell wrapper", () => {
    const shim = join(
      PROJECT_ROOT,
      "node_modules",
      ".bin",
      process.platform === "win32" ? "gruff-ts.cmd" : "gruff-ts",
    );
    const command = analyzerCommand(shim);
    assert.ok(command);
    assert.equal(command.executable, process.execPath);
    const pkg = join(PROJECT_ROOT, "node_modules", "@blundergoat", "gruff-ts");
    const declared = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"))
      .bin["gruff-ts"];
    if (declared === "bin/gruff-ts") assert.equal(command.args[0], "--import");
    else assert.deepEqual(command.args, [realpathSync(join(pkg, declared))]);
    const reply = spawnSync(
      command.executable,
      [...command.args, "--version"],
      { encoding: "utf8", timeout: 10000 },
    );
    assert.equal(reply.status, 0, reply.stderr);
    assert.match(reply.stdout, /gruff-ts/u);
  });

  // Both npm install layouts must preserve literal file arguments when their shim is replaced by Node argv.
  // It writes both shim layouts into a temporary folder.
  it("resolves local and global Windows npm shims to Node with literal arguments", () => {
    const root = makeRoot();
    const bin = join(root, "node_modules", ".bin");
    const entry = join(root, "node_modules", "fixture", "cli.mjs");
    mkdirSync(bin, { recursive: true });
    mkdirSync(join(root, "node_modules", "fixture"));
    writeFileSync(
      entry,
      "console.log(JSON.stringify(process.argv.slice(2)));\n",
    );
    const shim = join(bin, "gruff-ts.cmd");
    writeFileSync(
      shim,
      '@ECHO off\r\nSET dp0=%~dp0\r\nSET _prog=node.exe\r\n"%_prog%" "%dp0%\\..\\fixture\\cli.mjs" %*\r\n',
    );
    if (process.platform === "win32") {
      writeFileSync(join(bin, "gruff-ts"), "#!/bin/sh\n");
      // A GRUFF_TS_BIN override skips the search, so discover in a child whose environment omits it.
      const environment = { ...process.env };
      delete environment.GRUFF_TS_BIN;
      const analyzerModule = pathToFileURL(
        join(PROJECT_ROOT, "workflow", "hooks", "gruff", "analyzer.mjs"),
      ).href;
      const discovery = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `import { discoverAnalyzer } from ${JSON.stringify(analyzerModule)};\n` +
            "const root = process.argv[1];\n" +
            'process.stdout.write(discoverAnalyzer(root, root, root, "gruff-ts").command?.path ?? "");\n',
          root,
        ],
        { encoding: "utf8", env: environment },
      );
      assert.equal(discovery.status, 0, discovery.stderr);
      assert.equal(discovery.stdout, shim);
    }
    const command = analyzerCommand(shim, "win32");
    assert.ok(command);
    assert.equal(command.executable, process.execPath);
    const argumentsWithMetacharacters = [
      "file with spaces & (brackets).ts",
      "--format",
      "json",
    ];
    const reply = spawnSync(
      command.executable,
      [...command.args, ...argumentsWithMetacharacters],
      { encoding: "utf8" },
    );
    assert.equal(reply.status, 0, reply.stderr);
    assert.deepEqual(JSON.parse(reply.stdout), argumentsWithMetacharacters);
    const globalShim = join(root, "gruff-ts.cmd");
    writeFileSync(
      globalShim,
      '@ECHO off\r\nSET dp0=%~dp0\r\nSET _prog=node.exe\r\n"%_prog%" "%dp0%\\node_modules\\fixture\\cli.mjs" %*\r\n',
    );
    assert.deepEqual(analyzerCommand(globalShim, "win32")?.args, command.args);
  });

  it("launches a directly named Node analyzer without interpreting its path", () => {
    const root = makeRoot();
    const entry = join(root, "analyzer & name.mjs");
    writeFileSync(entry, "console.log('direct analyzer');\n");
    const command = analyzerCommand(entry, "win32");
    assert.ok(command);
    const reply = spawnSync(command.executable, command.args, {
      encoding: "utf8",
    });
    assert.equal(reply.status, 0, reply.stderr);
    assert.equal(reply.stdout, "direct analyzer\n");
  });

  it("rejects a custom Windows batch wrapper without running it", () => {
    const root = makeRoot();
    const wrapper = join(root, "custom.cmd");
    writeFileSync(wrapper, "@echo custom wrapper\r\n");
    assert.equal(analyzerCommand(wrapper, "win32"), null);
  });
});

/** A disposable workspace: one Git project with a Gruff analyzer, and a plain sibling directory beside it. */
interface GruffWorkspace {
  workspaceRoot: string;
  projectRoot: string;
  siblingSourcePath: string;
}

/**
 * Run the native analyzer launch on a Node child that prints a findings envelope padded to the given size.
 * It spawns Node in the current directory.
 *
 * @param bytes - length of the padding string the child prints inside its JSON
 * @returns the captured analyzer reply, including whether its output was rejected as invalid
 */
function invokePaddedAnalyzer(
  bytes: number,
): ReturnType<typeof invokeAnalyzer> {
  return invokeAnalyzer(
    {
      executable: process.execPath,
      args: [
        "-e",
        `process.stdout.write(JSON.stringify({findings: [], padding: "x".repeat(${bytes})}))`,
      ],
      path: process.execPath,
    },
    [],
    process.cwd(),
    "gruff-ts",
  );
}

/**
 * Writes the workspace a developer has when Claude opens a folder that holds several projects.
 * It creates a Git project whose own source file is dirty, an opted-out nested install inside it, and a sibling source file.
 *
 * @param analyzerEnvelope - text the project's mock analyzer prints for any analysed file
 * @returns the workspace paths; the sibling file is supported source outside the project
 */
function makeGruffWorkspace(analyzerEnvelope: string): GruffWorkspace {
  const workspaceRoot = makeRoot();
  const projectRoot = join(workspaceRoot, "project");
  writeContractGruffBinary(projectRoot, analyzerEnvelope);
  writeFileSync(join(projectRoot, ".gruff-ts.yaml"), "rules: {}\n");
  mkdirSync(join(projectRoot, "src"), { recursive: true });
  writeFileSync(join(projectRoot, "src", "sample.ts"), "a\nb\nc\n");
  initGit(projectRoot);
  const optedOutRoot = join(projectRoot, "opted-out");
  mkdirSync(join(optedOutRoot, ".goat-flow"), { recursive: true });
  writeFileSync(
    join(optedOutRoot, ".goat-flow", "config.yaml"),
    "hooks:\n  gruff-code-quality:\n    enabled: false\n",
  );
  mkdirSync(join(optedOutRoot, "src"), { recursive: true });
  writeFileSync(join(optedOutRoot, "src", "kept.ts"), "a\n");
  const siblingSourcePath = join(workspaceRoot, "sibling", "src", "other.ts");
  mkdirSync(join(workspaceRoot, "sibling", "src"), { recursive: true });
  writeFileSync(siblingSourcePath, "a\n");
  return { workspaceRoot, projectRoot, siblingSourcePath };
}

/**
 * Registers Gruff for Claude the way setup does and returns the saved handler arguments.
 * It copies the shipped hook files into the project and writes `.claude/settings.json`.
 *
 * @param projectRoot - existing project that receives the install
 * @returns the registered `node` arguments, unchanged
 */
function registerClaudeGruffHandler(projectRoot: string): string[] {
  copyHookTree(join(projectRoot, ".goat-flow", "hooks"));
  mkdirSync(join(projectRoot, ".claude"));
  const settingsPath = join(projectRoot, ".claude", "settings.json");
  writeFileSync(settingsPath, "{}\n");
  const gruffSpec = getHookSpec("gruff-code-quality");
  assert.ok(gruffSpec);
  writeAgentHookState(projectRoot, PROFILES.claude, gruffSpec, true);
  const settings = JSON.parse(readFileSync(settingsPath, "utf8")) as {
    hooks: {
      PostToolUse: Array<{ hooks: Array<{ command: string; args: string[] }> }>;
    };
  };
  const handler = settings.hooks.PostToolUse[0]!.hooks[0]!;
  const descriptor = buildAgentHookDescriptor(
    "claude",
    ".goat-flow/hooks",
    gruffSpec,
  );
  assert.equal(descriptor.form, "argv");
  Object.assign(handler, descriptor);
  writeFileSync(settingsPath, JSON.stringify(settings));
  // The registration names `node`; the replay uses this process's own Node with the registered arguments.
  assert.equal(handler.command, "node");
  return handler.args;
}

/**
 * Replays one edit through Claude's registered Gruff handler, launcher and adapter included.
 * It starts the handler and removes its private input/output captures after replay.
 *
 * @param projectRoot - project holding the registered install; also the working directory
 * @param providerDirectory - directory Claude exports as CLAUDE_PROJECT_DIR
 * @param editPayload - the completed tool call Claude sends on stdin
 * @returns the context Claude would show the model; a quiet handler fails here because silence proves no analysis
 */
function deliveredContext(
  projectRoot: string,
  providerDirectory: string,
  editPayload: unknown,
): string {
  const captureDirectory = mkdtempSync(join(tmpdir(), "goat-gruff-feedback-"));
  const payloadPath = join(captureDirectory, "stdin");
  const stdoutPath = join(captureDirectory, "stdout");
  const stderrPath = join(captureDirectory, "stderr");
  const descriptors: number[] = [];
  try {
    writeFileSync(payloadPath, JSON.stringify(editPayload), {
      flag: "wx",
      mode: 0o600,
    });
    descriptors.push(openSync(payloadPath, "r"));
    for (const path of [stdoutPath, stderrPath]) {
      descriptors.push(openSync(path, "wx", 0o600));
    }
    const replay = spawnSync(
      process.execPath,
      registerClaudeGruffHandler(projectRoot),
      {
        cwd: projectRoot,
        encoding: "utf8",
        env: { ...process.env, CLAUDE_PROJECT_DIR: providerDirectory },
        stdio: descriptors,
        timeout: 60_000,
      },
    );
    const stdout = readFileSync(stdoutPath, "utf8");
    const stderr = readFileSync(stderrPath, "utf8");
    assert.equal(replay.status, 0, stderr);
    assert.notEqual(stdout, "", "a quiet handler proves no analysis");
    const response = JSON.parse(stdout) as {
      hookSpecificOutput: { additionalContext: string };
    };
    return response.hookSpecificOutput.additionalContext;
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(captureDirectory, { recursive: true, force: true });
  }
}

describe("gruff-code-quality hook quiets edits outside the analysed scope", () => {
  it("reports the config path for an invalid root Gruff choice", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    mkdirSync(join(root, ".goat-flow"), { recursive: true });
    writeFileSync(
      join(root, ".goat-flow/config.yaml"),
      "hooks: {gruff-code-quality: {enabled: maybe}}\n",
    );
    const result = readMigratedGruffResult(
      runMigratedHook(root, sampleGruffEditPayload(), "/usr/bin:/bin"),
    );
    assert.equal(result.outcome, "unavailable");
    const finding = (
      result.findings as Array<{ code: string; message: string }>
    )[0];
    assert.equal(finding?.code, "owner-config-invalid");
    assert.ok(
      finding?.message.includes("in .goat-flow/config.yaml "),
      JSON.stringify(finding),
    );
  });

  it("does not count null contract containers as completed analysis", () => {
    const root = makeEditedGruffContractProject(
      JSON.stringify({
        contractVersion: "gruff.hook.v1",
        config: null,
        ignored: null,
      }),
    );
    const reply = runMigratedHook(
      root,
      sampleGruffEditPayload(),
      "/usr/bin:/bin",
    );
    const result = readMigratedGruffResult(reply);
    assert.equal(result.outcome, "incomplete");
    assert.equal(result.reasonCode, "output-invalid");
  });
  /**
   * Runs one named edit from the workspace's project, whose dirty source file would show a fallback to dirty files.
   * It writes a fresh workspace, and a symlink to the sibling directory from outside the workspace.
   *
   * @param namedPath - edited path; `<sibling>`, `<linked>` and `<outside>` expand to absolute paths beside, linked into and outside the workspace
   * @param providerDirectory - which directory Claude exports as CLAUDE_PROJECT_DIR; `none` exports nothing
   * @returns the neutral result and whether the project's analyzer ran
   */
  function runNamedEdit(
    namedPath: string,
    providerDirectory: "project" | "workspace" | "none",
  ): { result: Record<string, unknown>; analyzed: boolean } {
    const { workspaceRoot, projectRoot } = makeGruffWorkspace(
      CLEAN_GRUFF_CONTRACT_ENVELOPE,
    );
    const outsideRoot = makeRoot();
    // A symlink needs extra rights on Windows, and only the `<linked>` case, skipped there, reads it.
    if (process.platform !== "win32") {
      symlinkSync(join(workspaceRoot, "sibling"), join(outsideRoot, "linked"));
    }
    const filePath = namedPath
      .replace("<sibling>", join(workspaceRoot, "sibling"))
      .replace("<linked>", join(outsideRoot, "linked"))
      .replace("<outside>", join(outsideRoot, "scratch"));
    const providerDirectories = {
      project: projectRoot,
      workspace: workspaceRoot,
      none: "",
    };
    const hookRun = runMigratedHook(
      projectRoot,
      { tool_name: "Write", tool_input: { file_path: filePath } },
      "/usr/bin:/bin",
      { CLAUDE_PROJECT_DIR: providerDirectories[providerDirectory] },
    );
    return {
      result: readMigratedGruffResult(hookRun),
      analyzed: existsSync(join(projectRoot, "gruff-hook-args.log")),
    };
  }

  const quietCases = [
    ["a README in the project", "README.md", "project"],
    ["a planning note under .goat-flow", ".goat-flow/plans/note.md", "project"],
    ["skipped-directory source", "node_modules/pkg/index.ts", "project"],
    ["opted-out nested source", "opted-out/src/kept.ts", "project"],
    ["scratch outside the provider project", "<outside>/tool.py", "project"],
    ["outside path, no provider directory", "<sibling>/src/other.ts", "none"],
  ] as const;
  for (const [label, namedPath, providerDirectory] of quietCases) {
    it(`returns a quiet complete result for ${label}`, () => {
      const { result, analyzed } = runNamedEdit(namedPath, providerDirectory);
      assert.equal(result.outcome, "pass");
      assert.equal(result.reasonCode, "completed-clean");
      assert.deepEqual(result.findings, []);
      assert.equal(analyzed, false);
    });
  }

  it(
    "reports an in-project symlink whose physical source target escapes the project",
    symlinkTestOptions(),
    () => {
      const projectRoot = makeEditedGruffContractProject(
        CLEAN_GRUFF_CONTRACT_ENVELOPE,
      );
      const outsideSource = join(makeRoot(), "outside.ts");
      writeFileSync(outsideSource, "export const outside = true;\n");
      symlinkSync(outsideSource, join(projectRoot, "src", "linked.ts"));

      const result = readMigratedGruffResult(
        runMigratedHook(
          projectRoot,
          {
            tool_name: "Write",
            tool_input: { file_path: "src/linked.ts" },
          },
          "/usr/bin:/bin",
        ),
      );
      const findings = result.findings as Array<{ code: string }>;
      assert.equal(result.outcome, "incomplete");
      assert.equal(result.reasonCode, "coverage-incomplete");
      assert.equal(findings[0]?.code, "edited-path-outside-project");
      assert.equal(existsSync(join(projectRoot, "gruff-hook-args.log")), false);
    },
  );

  const unreachableCases = [
    {
      label: "named by its own path",
      namedPath: "<sibling>/src/other.ts",
      needsSymlink: false,
    },
    {
      label: "named through a symlink from outside the provider project",
      namedPath: "<linked>/src/other.ts",
      needsSymlink: true,
    },
  ];
  for (const { label, namedPath, needsSymlink } of unreachableCases) {
    it(
      `reports supported source in the provider project but outside the selected install, ${label}`,
      { skip: needsSymlink && process.platform === "win32" },
      () => {
        const { result, analyzed } = runNamedEdit(namedPath, "workspace");
        const findings = result.findings as Array<{ code: string }>;
        assert.equal(result.outcome, "incomplete");
        assert.equal(result.reasonCode, "coverage-incomplete");
        assert.deepEqual(result.coverage, {
          status: "none",
          attemptedUnits: 1,
          completedUnits: 0,
          skippedUnits: 1,
        });
        assert.equal(findings[0]?.code, "edited-path-outside-project");
        assert.equal(analyzed, false);
      },
    );
  }

  it("still analyses the source file when the same edit also names a README", () => {
    const projectRoot = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const mixedEdit = {
      tool_name: "multi_replace_file_content",
      tool_input: {
        edits: [{ file_path: "README.md" }, { file_path: "src/sample.ts" }],
      },
    };
    const result = readMigratedGruffResult(
      runMigratedHook(projectRoot, mixedEdit, "/usr/bin:/bin"),
    );
    const coverage = result.coverage as { attemptedUnits: number };
    assert.equal(result.outcome, "advisory");
    assert.equal(coverage.attemptedUnits, 1);
    assert.equal(
      readFileSync(join(projectRoot, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
  });

  // It writes twenty sibling-project source files so coverage gaps pass the reply limit, to check the in-project findings still show.
  it("reports partial coverage when an edit also names source in a sibling install", () => {
    const { workspaceRoot, projectRoot, siblingSourcePath } =
      makeGruffWorkspace(FINDING_GRUFF_CONTRACT_ENVELOPE);
    const siblingEdits = [siblingSourcePath];
    for (let index = 0; index < 20; index++) {
      const path = join(workspaceRoot, "sibling", "src", `other-${index}.ts`);
      writeFileSync(path, "export const value = 1;\n");
      siblingEdits.push(path);
    }
    const result = readMigratedGruffResult(
      runMigratedHook(
        projectRoot,
        {
          tool_name: "multi_replace_file_content",
          tool_input: {
            edits: [
              ...siblingEdits.map((file_path) => ({ file_path })),
              { file_path: "src/sample.ts" },
              { file_path: join(projectRoot, "src", "sample.ts") },
            ],
          },
        },
        "/usr/bin:/bin",
        { CLAUDE_PROJECT_DIR: workspaceRoot },
      ),
    );
    assert.equal(result.outcome, "incomplete");
    assert.equal(result.reasonCode, "coverage-incomplete");
    assert.deepEqual(result.coverage, {
      status: "partial",
      attemptedUnits: 22,
      completedUnits: 1,
      skippedUnits: 21,
    });
    const findings = result.findings as Array<{ code: string }>;
    assert.equal(findings.length, 20);
    assert.deepEqual(
      findings.slice(0, 3).map(({ code }) => code),
      ["edited-path-outside-project", "size.file-length", "naming.short"],
    );
  });

  /**
   * Runs one edit against a fresh install that is also reachable through a link from outside it.
   * Git reports the install's real path, while an agent working through the link names files by the linked path.
   *
   * @param pathsFor - the edit's file paths, given the linked spelling of the install's src/sample.ts
   * @returns the neutral result and the analyzer arguments the install recorded, or null when it never ran
   */
  function runLinkedInstallEdit(pathsFor: (linkedSample: string) => string[]) {
    const projectRoot = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const linkedRoot = join(makeRoot(), "linked-install");
    symlinkSync(projectRoot, linkedRoot);
    const edits = pathsFor(join(linkedRoot, "src", "sample.ts")).map(
      (file_path) => ({ file_path }),
    );
    const result = readMigratedGruffResult(
      runMigratedHook(
        projectRoot,
        { tool_name: "multi_replace_file_content", tool_input: { edits } },
        "/usr/bin:/bin",
      ),
    );
    const argsLog = join(projectRoot, "gruff-hook-args.log");
    const { attemptedUnits, completedUnits, skippedUnits } =
      result.coverage as Record<string, number>;
    return {
      result,
      counts: { attemptedUnits, completedUnits, skippedUnits },
      analyzerArgs: existsSync(argsLog) ? readFileSync(argsLog, "utf8") : null,
    };
  }

  it(
    "analyses an install file named only through a linked path",
    symlinkTestOptions(),
    () => {
      const { result, counts, analyzerArgs } = runLinkedInstallEdit(
        (linkedSample) => [linkedSample],
      );
      assert.equal(result.outcome, "advisory");
      assert.deepEqual(counts, {
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      assert.equal(analyzerArgs, "hook --format json src/sample.ts\n");
    },
  );

  it(
    "counts an install file named by its own and its linked path once",
    symlinkTestOptions(),
    () => {
      const { result, counts, analyzerArgs } = runLinkedInstallEdit(
        (linkedSample) => ["src/sample.ts", linkedSample],
      );
      assert.equal(result.outcome, "advisory");
      assert.deepEqual(counts, {
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      assert.equal(analyzerArgs, "hook --format json src/sample.ts\n");
    },
  );
});

describe("gruff-code-quality hook delivers source results through Claude's registered handler", () => {
  it("delivers only the advisory header and findings for a one-file edit", () => {
    const projectRoot = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const context = deliveredContext(
      projectRoot,
      projectRoot,
      sampleGruffEditPayload(),
    );
    const [header, fileFinding, lineFinding, ...extraLines] =
      context.split("\n");
    assert.equal(header, "gruff-code-quality: ADVISORY");
    assert.match(
      fileFinding,
      /^- \[size\.file-length\] src\/sample\.ts .*file too long/u,
    );
    assert.match(
      lineFinding,
      /^- \[naming\.short\] src\/sample\.ts:3 .*too short/u,
    );
    assert.deepEqual(extraLines, []);
  });

  it("delivers the omitted count on a capped advisory", () => {
    const envelope = JSON.parse(FINDING_GRUFF_CONTRACT_ENVELOPE);
    // Twenty-three findings pass the default 20-finding cap, so the delivered summary must report the 3 left out of the envelope.
    envelope.findings = Array(23).fill(envelope.findings[1]);
    const root = makeEditedGruffContractProject(JSON.stringify(envelope));
    const context = deliveredContext(root, root, sampleGruffEditPayload());
    assert.match(
      context,
      /^Summary: 3 finding\(s\) omitted from the envelope;/mu,
    );
  });

  it("shows the model that a broken analyzer left the edit unchecked", () => {
    const projectRoot = makeEditedGruffContractProject("not json");
    const context = deliveredContext(
      projectRoot,
      projectRoot,
      sampleGruffEditPayload(),
    );
    assert.match(context, /gruff-code-quality: INCOMPLETE/u);
    assert.match(context, /analyzer-response-invalid/u);
  });

  it("shows the model that project source outside the selected install was not analysed", () => {
    const { workspaceRoot, projectRoot, siblingSourcePath } =
      makeGruffWorkspace(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    const context = deliveredContext(projectRoot, workspaceRoot, {
      tool_name: "Write",
      tool_input: { file_path: siblingSourcePath },
    });
    assert.match(context, /gruff-code-quality: INCOMPLETE/u);
    assert.match(context, /edited-path-outside-project/u);
    assert.ok(
      context.includes(siblingSourcePath.replaceAll("\\", "/")),
      context,
    );
  });
});
