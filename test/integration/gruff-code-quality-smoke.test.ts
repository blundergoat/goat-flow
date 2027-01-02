/**
 * Integration smoke tests for the gruff-code-quality hook's changed-line filtering behavior through the hook protocol.
 * They cover payload and Git range resolution, extension routing, binary discovery limits, fail-soft skips, config diagnostics,
 * and the outcome class of each measured gruff.hook.v2 exchange.
 *
 * gruff.hook.v1 contract rendering lives in gruff-code-quality-contract.test.ts; shared fixtures live in gruff-code-quality-smoke.helpers.ts.
 */
import { hookTreeRoot, spawnSelectedHook } from "../helpers/hook-entrypoint.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import {
  assertExtensionRoutesToExpectedGruff,
  assertFailSoftSkipPayloadsSilent,
  cleanupHookTestDirs,
  git,
  initGit,
  makeEditedGruffContractProject,
  makeRoot,
  readInvocations,
  readMigratedGruffResult,
  resolveTool,
  runHook,
  runMigratedHook,
  sampleGruffEditPayload,
  V2_GRUFF_CAPABILITIES,
  V2_OUTCOME_CASES,
  v2GruffEnvelope,
  writeMockGruff,
  writeContractGruffBinary,
  writeMockGruffBinary,
} from "./gruff-code-quality-smoke.helpers.js";

const PROJECT_ROOT = resolve(import.meta.dirname, "..", "..");

// The shared v2 fixtures describe TypeScript. Keep the Python probe and scan tied to the same analyzer and edited file.
const V2_PROBE = JSON.parse(V2_GRUFF_CAPABILITIES);
const PYTHON_ANALYZER = { ...V2_PROBE.analyzer, name: "gruff-py" };
const PYTHON_CAPABILITIES = JSON.stringify({
  ...V2_PROBE,
  analyzer: PYTHON_ANALYZER,
});
const PYTHON_RUN = {
  ...JSON.parse(v2GruffEnvelope()).run,
  paths: ["src/sample.py"],
};

const GRUFF_HOOK_COPY_ENTRIES = [
  {
    label: "workflow",
    path: join(hookTreeRoot("workflow"), "gruff-code-quality.sh"),
  },
  {
    label: "installed",
    path: join(hookTreeRoot("installed"), "gruff-code-quality.sh"),
  },
] as const;

after(cleanupHookTestDirs);

/** Run one hook copy's smoke self-test under a controlled PATH. */
function runHookSelfTest(
  hookPath: string,
  pathPrefix: string,
): ReturnType<typeof spawnSync> {
  return runHookArguments(hookPath, ["--self-test"], pathPrefix);
}

/** Run one explicit Gruff hook argument vector without supplying an edit payload.
 * Side effects: starts the selected hook copy inside a disposable project fixture.
 *
 * @param hookPath - exact workflow or installed hook copy under test
 * @param args - user-selected arguments; empty exercises normal stdin dispatch
 * @param pathPrefix - controlled executable search path used by self-test fixtures
 * @returns the completed hook process; a null status means Bash did not start
 */
function runHookArguments(
  hookPath: string,
  args: string[],
  pathPrefix: string,
): ReturnType<typeof spawnSync> {
  return spawnSelectedHook(hookPath, args, {
    cwd: makeRoot(),
    encoding: "utf-8",
    env: { ...process.env, PATH: pathPrefix },
    stdio: ["ignore", "pipe", "pipe"],
  });
}

/** Assert one gruff hook self-test succeeds and prints the expected marker. */
function assertSelfTestOk(
  label: string,
  result: ReturnType<typeof spawnSync>,
): void {
  assert.equal(
    result.status,
    0,
    `${label} self-test failed\nstdout:\n${result.stdout}\nstderr:\n${result.stderr}`,
  );
  assert.match(result.stdout, /gruff-code-quality self-test: ok/u);
}

// Writes two source files and runs the packaged CLI because its capability flags omit file extensions.
it("gruff-ts module support covers both TypeScript suffixes with the pinned analyzer", () => {
  const root = makeRoot();
  const pkg = join(PROJECT_ROOT, "node_modules/@blundergoat/gruff-ts");
  const { bin } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
  writeFileSync(
    join(root, ".gruff-ts.yaml"),
    "schemaVersion: gruff-ts.config.v0.1\n",
  );
  for (const file of ["example.mts", "example.cts"]) {
    writeFileSync(join(root, file), "export const value = 1;\n");
    const run = spawnSync(
      process.execPath,
      [join(pkg, bin["gruff-ts"]), "hook", "--format", "json", file],
      { cwd: root, encoding: "utf8" },
    );
    assert.equal(run.status, 0, run.stderr);
    const reply = JSON.parse(run.stdout);
    assert.equal(reply.run.analysedFiles, 1, file);
    assert.deepEqual(reply.run.paths, [file]);
  }
});

describe("gruff-code-quality hook", () => {
  // One named case per hook copy, so a failure names which copy drifted.
  for (const hook of GRUFF_HOOK_COPY_ENTRIES) {
    // Covers the shipped hook a consumer actually runs, using whatever jq is on their PATH.
    it(`passes the smoke self-test with system jq for the ${hook.label} hook copy`, () => {
      assertSelfTestOk(
        hook.label,
        runHookSelfTest(hook.path, process.env.PATH ?? "/usr/bin:/bin"),
      );
    });

    it(`accepts smoke and rejects invalid self-test values for the ${hook.label} hook copy`, () => {
      assertSelfTestOk(
        `${hook.label} smoke`,
        runHookArguments(
          hook.path,
          ["--self-test=smoke"],
          process.env.PATH ?? "/usr/bin:/bin",
        ),
      );
      for (const invalidArguments of [
        ["--self-test=full"],
        ["--self-test=bogus"],
        ["--self-test", "extra"],
        ["--unknown"],
      ]) {
        const result = runHookArguments(
          hook.path,
          invalidArguments,
          process.env.PATH ?? "/usr/bin:/bin",
        );
        assert.equal(result.status, 2, result.stderr);
        assert.match(result.stderr, /Usage:/u);
      }
    });
  }

  // Fixture purpose: writes temp source/git state to cover changed-line filtering and the triage footer.
  it("prints changed-line findings, suppressed count, and footer", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    git(root, ["add", "src/example.ts"]);
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'after';\n",
    );

    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/example\.ts:3 changed\.rule - changed line finding/,
    );
    assert.doesNotMatch(result.stdout, /old\.rule/);
    assert.match(
      result.stdout,
      /gruff-code-quality: suppressed 1 finding\(s\) outside the changed scope/,
    );
    assert.match(
      result.stdout,
      /For triage: consult \.goat-flow\/skill-docs\/playbooks\/gruff-code-quality\.md/,
    );
  });

  // Fixture purpose: writes two dirty files to cover payload path precedence.
  it("runs only the named payload file when another supported file is dirty", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    writeFileSync(
      join(root, "src", "other.ts"),
      "const otherDebt = true;\nconst otherUnchanged = 1;\nconst otherTouched = 'before';\n",
    );
    git(root, ["add", "src/example.ts", "src/other.ts"]);
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'after';\n",
    );
    writeFileSync(
      join(root, "src", "other.ts"),
      "const otherDebt = true;\nconst otherUnchanged = 1;\nconst otherTouched = 'after';\n",
    );

    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/example\.ts:3 changed\.rule - changed line finding/,
    );
    assert.doesNotMatch(result.stdout, /src\/other\.ts/);
    assert.deepEqual(readInvocations(root), ["src/example.ts"]);
  });

  // Fixture purpose: writes/stages dirty files to prove unsupported payload paths skip analysis.
  it("skips analysis when payload paths are unsupported even though supported files are dirty", () => {
    const root = makeRoot();
    initGit(root);
    writeContractGruffBinary(root, v2GruffEnvelope(), {
      capabilities: V2_GRUFF_CAPABILITIES,
    });
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    writeFileSync(join(root, "fallback.ts"), "const value = 1;\n");
    git(root, ["add", "fallback.ts"]);
    writeFileSync(join(root, "fallback.ts"), "const value = 2;\n");
    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "package.json" } },
      "/usr/bin:/bin",
    );
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.equal(existsSync(join(root, "gruff-capabilities.log")), false);
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
  });

  it("treats new Write files as fully changed", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "new-file.ts"), "one\ntwo\n");

    const result = runHook(
      root,
      { tool_name: "Write", tool_input: { file_path: "src/new-file.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/new-file\.ts:2 new\.rule - new file finding/,
    );
    assert.doesNotMatch(result.stdout, /suppressed/);
    assert.match(
      result.stdout,
      /For triage: consult \.goat-flow\/skill-docs\/playbooks\/gruff-code-quality\.md/,
    );
  });

  // Fixture purpose: writes fallback source to cover Antigravity payloads without file paths.
  it("runs for Antigravity file-tool payloads without a file path", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    git(root, ["add", "src/example.ts"]);
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'after';\n",
    );

    const result = runHook(
      root,
      {
        hookEventName: "PostToolUse",
        toolCall: { name: "replace_file_content", args: {} },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/example\.ts:3 changed\.rule - changed line finding/,
    );
    assert.doesNotMatch(result.stdout, /old\.rule/);
  });

  // Fixture purpose: mutates staged git hunks to cover pathless fallback filtering.
  it("uses staged hunks for pathless fallback files", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    git(root, ["add", "src/example.ts"]);
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'after';\n",
    );
    git(root, ["add", "src/example.ts"]);

    const result = runHook(
      root,
      {
        hookEventName: "PostToolUse",
        toolCall: { name: "replace_file_content", args: {} },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/example\.ts:3 changed\.rule - changed line finding/,
    );
    assert.doesNotMatch(result.stdout, /no changed lines detected/);
  });

  // Fixture purpose: writes unchanged git state to cover the no-range fallback branch.
  it("does not print whole-file findings when no changed range is available", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    git(root, ["add", "src/example.ts"]);

    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(
      result.stderr,
      /gruff-code-quality: no changed lines detected for src\/example\.ts; skipping gruff output/,
    );
  });

  // Fixture writes one gruff binary per language because each file's extension must select its own analyzer while the others are available.
  it("selects the gruff binary from the edited file extension", () => {
    const root = makeRoot();
    writeMockGruffBinary(root, "vendor/bin", "gruff-php", "php.rule");
    writeMockGruffBinary(root, "node_modules/.bin", "gruff-ts", "ts.rule");
    writeMockGruffBinary(root, ".venv/bin", "gruff-py", "py.rule");
    writeFileSync(join(root, ".gruff-php.yaml"), "rules: {}\n");
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    mkdirSync(join(root, "assets"), { recursive: true });
    mkdirSync(join(root, "services"), { recursive: true });
    writeFileSync(join(root, "src", "example.php"), "<?php\n");
    writeFileSync(join(root, "assets", "example.ts"), "const value = 1;\n");
    writeFileSync(join(root, "services", "example.py"), "value = 1\n");

    assertExtensionRoutesToExpectedGruff(root, [
      { file: "src/example.php", expectedRule: "php.rule" },
      { file: "assets/example.ts", expectedRule: "ts.rule" },
      { file: "services/example.py", expectedRule: "py.rule" },
    ]);
  });

  // Fixture purpose: writes a Python fixture to cover gruff-py's changed-region contract.
  it("uses gruff-py native changed-region filtering when available", () => {
    const root = makeRoot();
    writeContractGruffBinary(
      root,
      v2GruffEnvelope({
        analyzer: PYTHON_ANALYZER,
        run: PYTHON_RUN,
        findings: [
          {
            ruleId: "security.shell-injection",
            message: "symbol-scoped finding",
            severity: "error",
            scope: "symbol",
            file: "src/sample.py",
            line: 8,
          },
        ],
        suppressed: { count: 2 },
      }),
      {
        capabilities: PYTHON_CAPABILITIES,
        binaryName: "gruff-py",
      },
    );
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "sample.py"),
      '"""Module."""\nimport subprocess\n\n\ndef changed():\n    command = "ls"\n    subprocess.run(command, shell=True)\n    return 1\n    # touched by agent\n',
    );

    const result = runHook(
      root,
      {
        hook_event_name: "PostToolUse",
        tool_name: "Edit",
        tool_response: {
          structuredPatch: [
            {
              oldStart: 9,
              newStart: 9,
              oldLines: 1,
              newLines: 1,
              lines: ["-    # old", "+    # touched by agent"],
            },
          ],
        },
        tool_input: {
          file_path: "src/sample.py",
        },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[error\] src\/sample\.py:8 security\.shell-injection - symbol-scoped finding/,
    );
    assert.match(
      result.stdout,
      /gruff-code-quality: suppressed 2 finding\(s\) outside the changed scope/,
    );
    assert.match(
      result.stdout,
      /For triage: consult \.goat-flow\/skill-docs\/playbooks\/gruff-code-quality\.md/,
    );
    const explicit = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/sample.py",
          changed_ranges: [{ startLine: 9, endLine: 9 }],
        },
      },
      "/usr/bin:/bin",
    );
    assert.equal(explicit.status, 0, explicit.stderr);
    assert.doesNotMatch(explicit.stdout, /security\.shell-injection/u);
    assert.deepEqual(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8")
        .trim()
        .split("\n"),
      [
        "hook --format json --changed-ranges 9-9 src/sample.py",
        "hook --format json src/sample.py",
      ],
    );
  });

  // Fixture purpose: writes two planted binaries because both removed paths must stay unsearched.
  it("does not discover binaries from the removed glob or build-output paths", () => {
    const root = makeRoot();
    // Security (ADR-032): a name-matched binary planted only on a removed path -
    // the `*/.venv/bin` glob or the `target/debug` build-output dir - must not be
    // discovered or executed. This is the inverse of the extension-routing test
    // above: same Edit + changed-range-at-line-3 scenario, but the binary lives
    // only on a removed path, so a surfaced finding (or any invocation) would
    // mean it was wrongly run. Silence + an empty invocation log proves the path
    // is no longer searched.
    writeMockGruffBinary(root, "nested/.venv/bin", "gruff-ts", "glob.rule");
    writeMockGruffBinary(root, "target/debug", "gruff-py", "debug.rule");
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "example.ts"), "a\nb\nc\n");
    writeFileSync(join(root, "src", "example.py"), "a\nb\nc\n");

    const tsResult = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/example.ts",
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
    );
    assert.equal(tsResult.status, 0, tsResult.stderr);
    assert.equal(tsResult.stdout, "", "expected silence for src/example.ts");
    assert.match(
      tsResult.stderr,
      /present but gruff-(ts|py) not found on search paths/,
    );

    const pyResult = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/example.py",
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
    );
    assert.equal(pyResult.status, 0, pyResult.stderr);
    assert.equal(pyResult.stdout, "", "expected silence for src/example.py");
    assert.match(
      pyResult.stderr,
      /present but gruff-(ts|py) not found on search paths/,
    );

    assert.deepEqual(readInvocations(root), []);
  });

  // Fixture purpose: writes an override binary to cover non-standard monorepo analyzer paths.
  it("uses an explicit env override for a non-standard monorepo gruff binary", () => {
    const root = makeRoot();
    const overrideBinDir = writeMockGruffBinary(
      root,
      "tools/.venv/bin",
      "gruff-py",
      "override.rule",
    );
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.py"), "a\nb\nc\n");

    const result = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/sample.py",
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
      { GRUFF_PY_BIN: join(overrideBinDir, "gruff-py") },
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/sample\.py:3 override\.rule - changed line finding/,
    );
    assert.deepEqual(readInvocations(root), ["src/sample.py"]);
  });

  // Fixture purpose: writes a nested-venv analyzer path into .goat-flow/config.yaml to cover repo overrides.
  it("uses a repo-owned config binaries override for a non-standard monorepo gruff binary", () => {
    const root = makeRoot();
    writeMockGruffBinary(root, "tools/.venv/bin", "gruff-py", "config.rule");
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, ".goat-flow"), { recursive: true });
    writeFileSync(
      join(root, ".goat-flow", "config.yaml"),
      [
        "hooks:",
        "  gruff-code-quality:",
        "    enabled: true",
        "    binaries:",
        "      py: tools/.venv/bin/gruff-py",
        "",
      ].join("\n"),
    );
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.py"), "a\nb\nc\n");

    const result = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/sample.py",
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[warning\] src\/sample\.py:3 config\.rule - changed line finding/,
    );
    assert.deepEqual(readInvocations(root), ["src/sample.py"]);
  });

  // Fixture purpose: writes contained and escaping analyzer symlinks so config trust is proved
  // against physical targets; both disposable roots are removed by the shared cleanup hook.
  it(
    "accepts a contained configured analyzer symlink and rejects an escaping one",
    symlinkTestOptions(),
    () => {
      const containedRoot = makeRoot();
      const containedBinDir = writeMockGruffBinary(
        containedRoot,
        "trusted/bin",
        "gruff-py",
        "contained.rule",
      );
      mkdirSync(join(containedRoot, "configured"), { recursive: true });
      symlinkSync(
        join(containedBinDir, "gruff-py"),
        join(containedRoot, "configured", "gruff-py"),
      );
      writeFileSync(join(containedRoot, ".gruff-py.yaml"), "rules: {}\n");
      mkdirSync(join(containedRoot, ".goat-flow"), { recursive: true });
      writeFileSync(
        join(containedRoot, ".goat-flow", "config.yaml"),
        "hooks:\n  gruff-code-quality:\n    binaries:\n      py: configured/gruff-py\n",
      );
      mkdirSync(join(containedRoot, "src"), { recursive: true });
      writeFileSync(join(containedRoot, "src", "sample.py"), "a\nb\nc\n");

      const containedResult = runHook(
        containedRoot,
        {
          tool_name: "Edit",
          tool_input: {
            file_path: "src/sample.py",
            changed_ranges: [{ startLine: 3, endLine: 3 }],
          },
        },
        "/usr/bin:/bin",
      );
      assert.equal(containedResult.status, 0, containedResult.stderr);
      assert.match(containedResult.stdout, /contained\.rule/u);

      const escapingRoot = makeRoot();
      const outsideRoot = makeRoot();
      const outsideBinDir = writeMockGruffBinary(
        outsideRoot,
        "outside/bin",
        "gruff-py",
        "escaped.rule",
      );
      mkdirSync(join(escapingRoot, "configured"), { recursive: true });
      symlinkSync(
        join(outsideBinDir, "gruff-py"),
        join(escapingRoot, "configured", "gruff-py"),
      );
      writeFileSync(join(escapingRoot, ".gruff-py.yaml"), "rules: {}\n");
      mkdirSync(join(escapingRoot, ".goat-flow"), { recursive: true });
      writeFileSync(
        join(escapingRoot, ".goat-flow", "config.yaml"),
        "hooks:\n  gruff-code-quality:\n    binaries:\n      py: configured/gruff-py\n",
      );
      mkdirSync(join(escapingRoot, "src"), { recursive: true });
      writeFileSync(join(escapingRoot, "src", "sample.py"), "a\nb\nc\n");

      const escapingResult = runHook(
        escapingRoot,
        {
          tool_name: "Edit",
          tool_input: {
            file_path: "src/sample.py",
            changed_ranges: [{ startLine: 3, endLine: 3 }],
          },
        },
        "/usr/bin:/bin",
      );
      assert.equal(escapingResult.status, 0, escapingResult.stderr);
      assert.equal(escapingResult.stdout, "");
      assert.match(escapingResult.stderr, /resolves outside the repository/u);
      assert.deepEqual(readInvocations(escapingRoot), []);
    },
  );

  // Covers both override spellings a maintainer writes, because compact and commented forms must both work.
  it("uses compact and commented config binary override forms", () => {
    const fixtures = [
      {
        name: "inline map",
        slug: "inline-map",
        configLines: [
          "hooks:",
          "  gruff-code-quality:",
          "    enabled: true",
          "    binaries: { py: tools/.venv/bin/gruff-py }",
          "",
        ],
      },
      {
        name: "quoted value with comment",
        slug: "quoted-comment",
        configLines: [
          "hooks:",
          "  gruff-code-quality:",
          "    enabled: true",
          "    binaries:",
          '      py: "tools/.venv/bin/gruff-py" # analyzer',
          "",
        ],
      },
    ];

    // Each config shape is what users may paste into the dashboard-managed file.
    for (const fixture of fixtures) {
      const root = makeRoot();
      writeMockGruffBinary(root, "tools/.venv/bin", "gruff-py", "config.rule");
      writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        fixture.configLines.join("\n"),
      );
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", `${fixture.slug}.py`), "a\nb\nc\n");

      const result = runHook(
        root,
        {
          tool_name: "Edit",
          tool_input: {
            file_path: `src/${fixture.slug}.py`,
            changed_ranges: [{ startLine: 3, endLine: 3 }],
          },
        },
        "/usr/bin:/bin",
      );

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /config\.rule - changed line finding/u);
    }
  });

  it("exits silently for fail-soft skip cases", () => {
    const root = makeRoot();
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    assertFailSoftSkipPayloadsSilent(root, [
      { tool_name: "Read", tool_input: { file_path: "src/example.ts" } },
      { tool_name: "Edit", tool_input: { file_path: "README.md" } },
      { tool_name: "Edit", tool_input: { file_path: "node_modules/x.ts" } },
      { tool_name: "Edit", tool_input: { file_path: "../outside.ts" } },
    ]);
  });

  it("exits silently when project config is missing and diagnoses configured languages without a binary", () => {
    const root = makeRoot();
    const noBinary = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );
    assert.equal(noBinary.status, 0, noBinary.stderr);
    assert.equal(noBinary.stdout, "");

    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    const configButNoBinary = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );
    assert.equal(configButNoBinary.status, 0, configButNoBinary.stdout);
    assert.match(
      configButNoBinary.stderr,
      /gruff-code-quality: \.gruff-ts\.yaml present but gruff-ts not found on search paths/,
    );
    assert.match(configButNoBinary.stderr, /GRUFF_TS_BIN/);
    rmSync(join(root, ".gruff-ts.yaml"));

    writeMockGruff(root);
    const noConfig = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );
    assert.equal(noConfig.status, 0, noConfig.stderr);
    assert.equal(noConfig.stdout, "");
  });

  // Fixture purpose: writes a PATH sandbox without jq to prove the Node hook still analyses the edit.
  it(
    "analyses without jq on the native candidate",
    symlinkTestOptions(),
    () => {
      const root = makeRoot();
      const gruffBinDir = writeMockGruff(root);
      const noJqBin = join(root, "no-jq-bin");
      mkdirSync(noJqBin, { recursive: true });
      symlinkSync(resolveTool("bash"), join(noJqBin, "bash"));
      symlinkSync(resolveTool("cat"), join(noJqBin, "cat"));
      symlinkSync(resolveTool("awk"), join(noJqBin, "awk"));
      symlinkSync(resolveTool("git"), join(noJqBin, "git"));
      writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
      mkdirSync(join(root, "src"), { recursive: true });
      writeFileSync(join(root, "src", "example.ts"), "one\ntwo\nthree\n");

      const result = runHook(
        root,
        { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
        `${gruffBinDir}:${noJqBin}`,
      );

      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /changed.rule/u);
      assert.doesNotMatch(result.stderr, /jq unavailable/u);
    },
  );

  it("fails soft when a supported payload path does not exist", () => {
    const root = makeRoot();
    initGit(root);
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");

    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/missing.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, "");
    assert.match(
      result.stderr,
      /gruff-code-quality: no changed lines detected for src\/missing\.ts; skipping gruff output/,
    );
  });

  // Fixture purpose: writes invalid gruff config to cover reported schema rejection output.
  it("relays gruff config-schema rejection with an actionable message", () => {
    const root = makeRoot();
    initGit(root);
    writeContractGruffBinary(
      root,
      v2GruffEnvelope({
        config: {
          schemaOk: false,
          error: "Missing schemaVersion. Run gruff-ts init --force.",
        },
      }),
      { capabilities: V2_GRUFF_CAPABILITIES, exitStatus: 2 },
    );
    // Config without schemaVersion: real gruff rejects it and exits non-zero.
    writeFileSync(
      join(root, ".gruff-ts.yaml"),
      "paths:\n  ignore:\n    - 'dist/**'\n",
    );
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'before';\n",
    );
    git(root, ["add", "src/example.ts"]);
    writeFileSync(
      join(root, "src", "example.ts"),
      "const existingDebt = true;\nconst unchanged = 1;\nconst touched = 'after';\n",
    );

    const result = runHook(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/example.ts" } },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    // The agent sees gruff's real cause and fix on stdout, not the generic note.
    assert.match(result.stdout, /schemaVersion/);
    assert.match(result.stdout, /gruff-ts init --force/);
    assert.match(
      result.stdout,
      /Do not run gruff-ts init --force in this project/u,
    );
    assert.match(result.stdout, /fresh temporary directory/u);
    assert.match(result.stdout, /\.gruff-ts\.yaml/);
    assert.doesNotMatch(result.stdout, /produced non-JSON output/);
  });

  // Fixture purpose: writes hook JSON diagnostics to cover config errors without findings.
  it("surfaces hook JSON config diagnostics with empty findings", () => {
    const root = makeRoot();
    writeContractGruffBinary(
      root,
      v2GruffEnvelope({
        analyzer: PYTHON_ANALYZER,
        run: { ...PYTHON_RUN, analysedFiles: 0 },
        config: {
          schemaOk: false,
          error: "Unknown threshold size.file-length",
        },
      }),
      {
        capabilities: PYTHON_CAPABILITIES,
        exitStatus: 2,
        binaryName: "gruff-py",
      },
    );
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.py"), "a\nb\nc\n");

    const result = runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: {
          file_path: "src/sample.py",
          changed_ranges: [{ startLine: 3, endLine: 3 }],
        },
      },
      "/usr/bin:/bin",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /gruff-code-quality: gruff-py could not analyse src\/sample\.py - Unknown threshold size\.file-length/,
    );
    assert.doesNotMatch(result.stdout, /0 on changed lines/);
  });
});

describe("gruff-code-quality hook (gruff.hook.v2 contract)", () => {
  it("rejects incomplete successful envelopes instead of counting clean coverage", () => {
    for (const envelope of [
      JSON.stringify({
        contractVersion: "gruff.hook.v2",
        config: { schemaOk: true },
      }),
      v2GruffEnvelope({ findings: null }),
      v2GruffEnvelope({ run: {} }),
      v2GruffEnvelope({ diagnostics: null }),
    ]) {
      const root = makeEditedGruffContractProject(envelope, {
        capabilities: V2_GRUFF_CAPABILITIES,
      });
      const result = readMigratedGruffResult(
        runMigratedHook(root, sampleGruffEditPayload(), "/usr/bin:/bin"),
      );
      assert.equal(result.outcome, "incomplete");
      assert.equal(result.reasonCode, "output-invalid");
      assert.equal(
        (result.coverage as { completedUnits: number }).completedUnits,
        0,
      );
    }
  });
  for (const v2Case of V2_OUTCOME_CASES) {
    it(`${v2Case.name}, and requests the whole file without failure gates`, () => {
      const projectRoot = makeEditedGruffContractProject(v2Case.envelope, {
        ...v2Case.behavior,
        capabilities: V2_GRUFF_CAPABILITIES,
      });
      const result = readMigratedGruffResult(
        runMigratedHook(
          projectRoot,
          sampleGruffEditPayload(),
          "/usr/bin:/bin",
          v2Case.environment,
        ),
      );
      const findings = result.findings as Array<{
        code: string;
        message: string;
      }>;
      assert.equal(result.outcome, v2Case.outcome);
      assert.equal(result.reasonCode, v2Case.reasonCode);
      assert.deepEqual(
        findings.map((finding) => finding.code),
        v2Case.codes,
      );
      // An expected message pins the diagnostic text the user must see, not a generic parser error.
      if (v2Case.message)
        assert.match(findings[0]?.message ?? "", v2Case.message);
      assert.equal(
        readFileSync(join(projectRoot, "gruff-hook-args.log"), "utf8"),
        "hook --format json src/sample.ts\n",
      );
    });
  }

  it("reports an advertised protocol it cannot read instead of falling back to analyse", () => {
    const contractVersion = "gruff.hook.v3";
    const projectRoot = makeEditedGruffContractProject(
      v2GruffEnvelope({ contractVersion }),
      {
        capabilities: V2_GRUFF_CAPABILITIES.replace(
          "gruff.hook.v2",
          contractVersion,
        ),
      },
    );
    const result = readMigratedGruffResult(
      runMigratedHook(projectRoot, sampleGruffEditPayload(), "/usr/bin:/bin"),
    );
    const findings = result.findings as Array<{
      code: string;
      message: string;
    }>;
    assert.equal(result.outcome, "unavailable");
    assert.equal(findings[0]?.code, "analyzer-capability-unsupported");
    assert.match(findings[0]?.message ?? "", /gruff\.hook\.v3/u);
  });
});

it("keeps clean hook coverage when the analyzer writes a note to stderr", () => {
  const root = makeEditedGruffContractProject(v2GruffEnvelope(), {
    capabilities: V2_GRUFF_CAPABILITIES,
    standardError: "using default rules",
  });
  const reply = readMigratedGruffResult(
    runMigratedHook(root, sampleGruffEditPayload(), "/usr/bin:/bin"),
  );
  assert.equal(reply.outcome, "pass");
});
