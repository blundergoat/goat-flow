/**
 * Integration tests for the complete Gruff feedback path users rely on after edits.
 * Capability-aware analyzers produce explicit outcomes, Git selects attributable scope,
 * package-local configs select monorepo targets, and migrated results stay bounded for
 * provider adaptation. Legacy rendering remains covered while registration is gated by
 * separate live-provider evidence.
 */
import { resolveExecutable } from "../helpers/restricted-consumer-env.js";
import { after, describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { adaptHookResultForProvider } from "../../workflow/hooks/hook-provider-adapters.mjs";
import {
  CLEAN_GRUFF_CONTRACT_ENVELOPE,
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  cleanupHookTestDirs,
  git,
  initGit,
  makeEditedGruffContractProject,
  makeRoot,
  readMigratedGruffResult,
  runHook,
  runMigratedHook,
  runProviderLauncher,
  sampleGruffEditPayload,
  v2GruffEnvelope,
  writeAnalysablePackage,
  writeContractGruffBinary,
  writeOwnerGruffConfig,
} from "./gruff-code-quality-smoke.helpers.js";
import { withCommandShim } from "./post-turn-safety-hook.helpers.js";

const PROJECT_ROOT = join(import.meta.dirname, "..", "..");
after(cleanupHookTestDirs);

for (const contractVersion of ["gruff.hook.v1", "gruff.hook.v2"]) {
  for (const analyzer of [undefined, { name: 27 }]) {
    const identity = analyzer ? "a non-string name" : "no identity";
    it(`still analyses files when ${contractVersion} advertises ${identity}`, () => {
      const envelope =
        contractVersion === "gruff.hook.v1"
          ? CLEAN_GRUFF_CONTRACT_ENVELOPE
          : v2GruffEnvelope();
      const root = makeEditedGruffContractProject(envelope, {
        capabilities: JSON.stringify({ contractVersion, analyzer, flags: {} }),
      });
      const result = readMigratedGruffResult(
        runMigratedHook(root, sampleGruffEditPayload(), "/usr/bin:/bin", {
          GRUFF_TS_BIN: "",
        }),
      );
      assert.equal(result.outcome, "pass", JSON.stringify(result));
      assert.match(
        readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
        /src\/sample\.ts/u,
      );
    });
  }
}

describe("gruff-code-quality hook (gruff.hook.v1 contract)", () => {
  it("routes naming guidance to the naming and placement owner", () => {
    for (const hookPath of [
      join(PROJECT_ROOT, "workflow", "hooks", "gruff", "feedback.mjs"),
      join(PROJECT_ROOT, ".goat-flow", "hooks", "gruff", "feedback.mjs"),
    ]) {
      const hookSource = readFileSync(hookPath, "utf8");
      const namingGuidance = hookSource.match(
        /"gruff-code-quality: naming findings[^"]+"/u,
      );

      assert.ok(
        namingGuidance?.[0],
        `${hookPath}: hook must retain focused naming guidance`,
      );
      assert.match(namingGuidance[0], /naming-and-placement\.md/u, hookPath);
      assert.doesNotMatch(namingGuidance[0], /code-comments\.md/u, hookPath);
    }
  });

  /** Run the line-three edit in the fixture root and return the hook process for direct output assertions. */
  function runSampleEdit(root: string) {
    return runHook(
      root,
      {
        tool_name: "Edit",
        tool_input: sampleGruffEditPayload().tool_input,
      },
      "/usr/bin:/bin",
    );
  }

  // Fixture purpose: writes a hook-envelope mock to cover finding and suppression rendering.
  it("renders gruff.hook.v1 output when the analyzer advertises the contract", () => {
    const root = makeRoot();
    writeContractGruffBinary(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.ts"), "a\nb\nc\nd\n");

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    // file-scope finding renders WITHOUT a :line (location semantics); line-scope keeps its line.
    assert.match(
      result.stdout,
      /\[warning\] src\/sample\.ts size\.file-length - file too long/,
    );
    assert.match(
      result.stdout,
      /\[advisory\] src\/sample\.ts:3 naming\.short - too short/,
    );
    // The analyzer-owned suppression count is surfaced, not re-derived by the hook.
    assert.match(
      result.stdout,
      /suppressed 2 finding\(s\) outside the changed scope/,
    );
    assert.match(
      result.stdout,
      /For triage: consult \.goat-flow\/skill-docs\/playbooks\/gruff-code-quality\.md/,
    );
    // The hook drove the `hook` subcommand, not the legacy `analyse` path. Ranges are not
    // passed: the hook asks for the whole file and selects scopes itself, because
    // --changed-ranges makes the analyzer drop every file-scope finding (size, missing
    // overview, import cycle) and those would then never reach the agent.
    const hookArgs = readFileSync(join(root, "gruff-hook-args.log"), "utf-8");
    assert.match(hookArgs, /hook --format json src\/sample\.ts/);
    assert.doesNotMatch(hookArgs, /--changed-ranges/);
  });

  // Fixture purpose: emits a symbol span whose declaration starts above the edited line so the
  // consumer must test interval overlap instead of only the finding's anchor line.
  it("surfaces a symbol finding when its span overlaps the changed range", () => {
    const root = makeRoot();
    writeContractGruffBinary(
      root,
      '{"contractVersion":"gruff.hook.v1","findings":[{"ruleId":"complexity.cyclomatic","pillar":"complexity","severity":"warning","scope":"symbol","file":"src/sample.ts","line":1,"endLine":5,"symbol":"sample","message":"symbol is complex","remediation":"split it"}],"suppressed":{"count":0},"ignored":{"paths":[]},"config":{"schemaOk":true,"error":null}}',
    );
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.ts"), "a\nb\nc\nd\ne\n");

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /complexity\.cyclomatic - symbol is complex/u);
  });

  // Fixture purpose: mutates a committed file to cover the regression where --diff hid edited lines.
  it("does not append --diff to the contract call (single-pass new-only would hide changed-line findings)", () => {
    const root = makeRoot();
    initGit(root);
    writeContractGruffBinary(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "sample.ts"), "a\nb\nc\nd\n");
    git(root, ["add", "src/sample.ts", ".gruff-ts.yaml"]);
    git(root, [
      "-c",
      "user.email=t@test",
      "-c",
      "user.name=Test",
      "commit",
      "-m",
      "baseline",
      "--quiet",
    ]);
    writeFileSync(join(root, "src", "sample.ts"), "a\nb\nc\nd\ne\n");

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    const hookArgs = readFileSync(join(root, "gruff-hook-args.log"), "utf-8");
    assert.match(hookArgs, /hook --format json src\/sample\.ts/);
    // Single-pass --diff applies new-only to line/symbol too, suppressing
    // pre-existing findings on edited lines. A future combined mode must keep
    // file/project visibility without hiding debt on the lines the user edited.
    assert.doesNotMatch(hookArgs, /--diff/);
  });

  // Fixture purpose: writes a B8 envelope mock to cover schemaOk:false config-error reports.
  it("relays a gruff.hook.v1 config error (B8) instead of swallowing schemaOk:false", () => {
    const root = makeEditedGruffContractProject(
      '{"contractVersion":"gruff.hook.v1","findings":[],"suppressed":{"count":0},"ignored":{"paths":[]},"config":{"schemaOk":false,"error":"missing schemaVersion; run gruff-ts init --force"}}',
    );

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /could not analyse src\/sample\.ts - missing schemaVersion; run gruff-ts init --force/,
    );
  });

  // Fixture purpose: writes a B7 envelope mock to cover ignored-file reports for the edited path.
  it("relays a gruff.hook.v1 ignore verdict (B7) for the edited file", () => {
    const root = makeEditedGruffContractProject(
      '{"contractVersion":"gruff.hook.v1","findings":[],"suppressed":{"count":0},"ignored":{"paths":[{"path":"src/sample.ts","source":"config","pattern":"src/**"}]},"config":{"schemaOk":true,"error":null}}',
    );

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /skipped gruff-ts src\/sample\.ts - ignored by config src\/\*\*; out of scope/,
    );
  });

  // Cross-analyzer hardening: the five gruff ports (Go/Rust/TS/PHP/Py) may emit
  // subtly different gruff.hook.v1 envelopes. The hook's contract reader matches
  // the legacy reader's tolerance so any conforming port renders identically. The fixture writes that mock binary into a temporary project.
  it("renders a gruff.hook.v1 finding that reports its location under `path` instead of `file`", () => {
    const root = makeEditedGruffContractProject(
      '{"contractVersion":"gruff.hook.v1","findings":[{"ruleId":"naming.short","severity":"advisory","scope":"line","path":"src/sample.ts","line":3,"message":"too short"}],"suppressed":{"count":0},"ignored":{"paths":[]},"config":{"schemaOk":true,"error":null}}',
    );

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /\[advisory\] src\/sample\.ts:3 naming\.short - too short/,
    );
  });

  // Fixture purpose: writes a config-error envelope mock to cover omitted optional findings.
  it("relays a gruff.hook.v1 config error even when the envelope omits the findings array", () => {
    const root = makeEditedGruffContractProject(
      '{"contractVersion":"gruff.hook.v1","config":{"schemaOk":false,"error":"missing schemaVersion; run gruff-ts init --force"}}',
    );

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /could not analyse src\/sample\.ts - missing schemaVersion; run gruff-ts init --force/,
    );
  });

  // Fixture purpose: writes an ignored-file envelope to cover analyzer-emitted ./ path prefixes.
  it("relays a gruff.hook.v1 ignore verdict when the analyzer echoes a ./-prefixed path", () => {
    const root = makeEditedGruffContractProject(
      '{"contractVersion":"gruff.hook.v1","findings":[],"suppressed":{"count":0},"ignored":{"paths":[{"path":"./src/sample.ts","source":"config","pattern":"src/**"}]},"config":{"schemaOk":true,"error":null}}',
    );

    const result = runSampleEdit(root);

    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      /skipped gruff-ts src\/sample\.ts - ignored by config src\/\*\*; out of scope/,
    );
  });

  const userPatchText = [
    "*** Begin Patch",
    "*** Update File: src/sample.ts",
    "@@ -2,1 +2,1 @@",
    "-b",
    "+changed",
    "*** End Patch",
  ].join("\n");
  const userPatchPayloadFixtures = [
    {
      displayName: "direct apply_patch payload",
      payload: {
        tool_name: "apply_patch",
        tool_input: { patch: userPatchText },
      },
    },
    {
      displayName: "shell-wrapped apply_patch payload",
      payload: {
        tool_name: "Bash",
        tool_input: {
          command: `apply_patch <<'PATCH'\n${userPatchText}\nPATCH`,
        },
      },
    },
  ];

  const benignPostToolEventFixtures = [
    {
      displayName: "Claude Bash command",
      provider: "claude",
      payload: {
        tool_name: "Bash",
        tool_input: { command: "pwd" },
      },
    },
    {
      displayName: "Copilot view call",
      provider: "copilot",
      payload: {
        toolName: "view",
        toolArgs: '{"path":"README.md"}',
      },
    },
  ] as const;

  for (const benignPostToolEvent of benignPostToolEventFixtures) {
    // Fixture purpose: runs the launcher path that previously sent false incomplete feedback.
    // Side effects: starts Node and Bash child processes without editing project files.
    it(`silently ignores a valid non-edit ${benignPostToolEvent.displayName}`, () => {
      const responseMode = `${benignPostToolEvent.provider}:gruff:goat-flow.hook-result.v1:post-tool:1:75000`;
      const result = runProviderLauncher(
        JSON.stringify(benignPostToolEvent.payload),
        responseMode,
      );

      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, "");
      assert.equal(result.stderr, "");
    });
  }

  // Fixture purpose: keeps missing tool identity visible while valid named non-edits no-op.
  // Side effects: starts Node and Bash child processes without editing project files.
  it("reports a malformed migrated payload as incomplete", () => {
    const result = runProviderLauncher(
      '{"tool_input":{"command":"pwd"}}',
      "claude:gruff:goat-flow.hook-result.v1:post-tool:1:75000",
    );

    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /gruff-code-quality: INCOMPLETE/u);
    assert.match(result.stdout, /unsupported-tool-payload/u);
  });

  // Separate cases show which user tool path failed to select the edited file.
  for (const userPatchFixture of userPatchPayloadFixtures) {
    // Fixture purpose: proves only the patch-named file reaches the user's analyzer.
    // Side effects: creates a project, writes both files, and runs the real hook.
    it(`selects only files named by a ${userPatchFixture.displayName}`, () => {
      const projectRoot = makeEditedGruffContractProject(
        CLEAN_GRUFF_CONTRACT_ENVELOPE,
      );
      mkdirSync(join(projectRoot, "other"), { recursive: true });
      writeFileSync(join(projectRoot, "other", "dirty.ts"), "dirty\n");
      const result = readMigratedGruffResult(
        runMigratedHook(projectRoot, userPatchFixture.payload, "/usr/bin:/bin"),
      );

      assert.equal(result.outcome, "pass");
      assert.equal(
        readFileSync(join(projectRoot, "gruff-hook-args.log"), "utf8"),
        "hook --format json src/sample.ts\n",
      );
    });
  }

  /** Build a patch moving source to destination with the supplied edits in the same section. */
  function movePatch(source: string, destination: string, edits: string) {
    return [
      "*** Begin Patch",
      `*** Update File: ${source}`,
      `*** Move to: ${destination}`,
      edits,
      "*** End Patch",
    ].join("\n");
  }

  // Writes a sibling and an unrelated file, then runs the hook to isolate both destination edits.
  it("checks a text-to-TypeScript move once and combines later edits without borrowing sibling lines", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(root);
    writeFileSync(join(root, "sibling.ts"), "a\nb\nc\nd\n");
    writeFileSync(join(root, "unrelated.ts"), "dirty\n");
    const patch = movePatch(
      "before.txt",
      "./src/sample.ts",
      [
        "@@ -3 +3 @@",
        "-old",
        "+c",
        "*** Update File: src/sample.ts",
        "@@ -4 +4 @@",
        "-previous",
        "+d",
        "*** Update File: sibling.ts",
        "@@ -2 +2 @@",
        "-before",
        "+b",
      ].join("\n"),
    );
    const run = runMigratedHook(
      root,
      {
        tool_name: "apply_patch",
        tool_input: {
          patch,
          file_path: "src/sample.ts",
          changed_ranges: [{ line: 1 }],
        },
      },
      "/usr/bin:/bin",
    );
    const reply = readMigratedGruffResult(run);
    assert.equal(reply.outcome, "advisory");
    assert.match(String(run.stderr), /src\/sample\.ts edit-ranges=3-3,4-4\b/u);
    assert.match(String(run.stderr), /sibling\.ts edit-ranges=2-2\b/u);
    assert.match(JSON.stringify(reply.findings), /src\/sample\.ts:3/u);
    assert.equal(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      "hook --format json sibling.ts\nhook --format json src/sample.ts\n",
    );
  });

  /** This fixture writes a replacement at the source path. The move must leave both files eligible for analysis. */
  it("keeps a separate edit at the old path in order and leaves clean moves quiet", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    initGit(root);
    writeFileSync(join(root, "before.ts"), "replacement\n");
    const patch = movePatch(
      "before.ts",
      "src/sample.ts",
      "@@\n-old\n+c\n*** Add File: before.ts\n+replacement",
    );
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", tool_input: { patch } },
      "/usr/bin:/bin",
    );
    const reply = readMigratedGruffResult(run);
    assert.equal(reply.outcome, "pass");
    assert.deepEqual(reply.findings, []);
    assert.equal(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      "hook --format json before.ts\nhook --format json src/sample.ts\n",
    );
  });

  /** Model a single shell call that moves a file before applying a unified diff. */
  function mixedPatch(patch: string, diff: string) {
    const command = `apply_patch <<'PATCH'\n${patch}\nPATCH\ngit apply <<'DIFF'\n${diff}\nDIFF`;
    return {
      tool_name: "Bash",
      tool_input: { command, changed_ranges: [{ line: 3 }] },
    };
  }

  // Write both final files and run the hook after the second patch recreates the source.
  it("scans a source recreated by a unified diff after a move", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    initGit(root);
    writeFileSync(join(root, "before.ts"), "replacement\n");
    const event = mixedPatch(
      movePatch("before.ts", "src/sample.ts", "@@\n-old\n+c"),
      "--- /dev/null\n+++ b/before.ts\n@@ -0,0 +1 @@\n+replacement",
    );
    const result = readMigratedGruffResult(
      runMigratedHook(root, event, "/usr/bin:/bin"),
    );
    assert.equal(result.coverage.completedUnits, 2);
    assert.equal(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      "hook --format json before.ts\nhook --format json src/sample.ts\n",
    );
  });

  // macOS opens its temporary folder through a link, so a provider can spell the old path either way.
  for (const folder of [".", "alias"])
    it(`uses explicit lines for a shell-wrapped move even when the provider names the old path through ${folder}`, () => {
      const root = makeEditedGruffContractProject(
        FINDING_GRUFF_CONTRACT_ENVELOPE,
      );
      initGit(root);
      symlinkSync(root, join(root, "alias"), "junction");
      const patch = movePatch("old.ts", "src/sample.ts", "@@\n-old\n+c");
      const run = runMigratedHook(
        root,
        {
          tool_name: "Bash",
          tool_input: {
            command: `apply_patch <<'PATCH'\n${patch}\nPATCH`,
            file_path: join(root, folder, "old.ts"),
            changed_ranges: [{ line: 3 }],
          },
        },
        "/usr/bin:/bin",
      );
      const reply = readMigratedGruffResult(run);
      assert.match(String(run.stderr), /src\/sample\.ts edit-ranges=3-3\b/u);
      assert.deepEqual(reply.coverage, {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      assert.match(JSON.stringify(reply.findings), /src\/sample\.ts:3/u);
      assert.doesNotMatch(JSON.stringify(reply.findings), /whole.file/u);
    });

  // Writes a nested install and runs separate analyzers. Only the destination reports the line-three finding.
  it("checks a moved file under its new owner and respects ignored and disabled destinations", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    const app = join(root, "app");
    writeOwnerGruffConfig(app, ["    enabled: true"]);
    writeContractGruffBinary(app, FINDING_GRUFF_CONTRACT_ENVELOPE);
    writeFileSync(join(app, ".gruff-ts.yaml"), "rules: {}\n");
    mkdirSync(join(app, "src"));
    writeFileSync(join(app, "src/sample.ts"), "a\nb\nc\n");
    initGit(root);
    writeFileSync(join(root, ".gitignore"), "ignored.ts\n");
    writeFileSync(join(root, "ignored.ts"), "ignored\n");
    writeOwnerGruffConfig(join(root, "disabled"), ["    enabled: false"]);
    const patch = movePatch(
      "src/sample.ts",
      "app/src/sample.ts",
      [
        "@@ -3 +3 @@",
        "-old",
        "+c",
        "*** Update File: old.ts",
        "*** Move to: ignored.ts",
        "*** Update File: other.ts",
        "*** Move to: disabled/sample.ts",
      ].join("\n"),
    );
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", tool_input: { patch } },
      "/usr/bin:/bin",
    );
    const reply = readMigratedGruffResult(run);
    assert.equal(reply.outcome, "advisory");
    assert.match(JSON.stringify(reply.findings), /app\/src\/sample\.ts:3/u);
    assert.match(String(run.stderr), /app\/src\/sample\.ts edit-ranges=3-3\b/u);
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
    assert.equal(
      readFileSync(join(app, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
  });

  it("labels the whole-file scan of an untracked move in diagnostics and provider feedback", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(root);
    const patch = movePatch("before.txt", "src/sample.ts", "@@\n-old\n+c");
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", tool_input: { patch } },
      "/usr/bin:/bin",
    );
    const reply = readMigratedGruffResult(run);
    assert.equal(reply.outcome, "advisory");
    assert.match(String(run.stderr), /src\/sample\.ts.*whole.file/iu);
    const delivery = adaptHookResultForProvider(reply, "claude", "post-tool");
    assert.equal(delivery.state, "adapted");
    const message = JSON.parse(delivery.stdout).hookSpecificOutput
      .additionalContext;
    assert.match(message, /whole.file/iu);
    assert.match(message, /src\/sample\.ts:3/u);
    assert.doesNotMatch(message, /before\.txt|\*\*\* Move to/u);
  });

  for (const sibling of [false, true]) {
    const expected = sibling ? "partial" : "none";
    // The coverage contract counts each attempted file. The fixture writes a moved file and runs Git with a failing lookup.
    it(`reports ${expected} coverage when a moved file's Git lookup fails`, () => {
      const root = makeEditedGruffContractProject(
        FINDING_GRUFF_CONTRACT_ENVELOPE,
      );
      initGit(root);
      writeFileSync(join(root, "broken.ts"), "changed\n");
      withCommandShim(
        resolveExecutable("git"),
        { when: { includes: ["ls-files", "broken.ts"] }, status: 128 },
        (env) => {
          const edits =
            "@@\n-old\n+changed" +
            (sibling
              ? "\n*** Update File: src/sample.ts\n@@ -3 +3 @@\n-old\n+c"
              : "");
          const patch = movePatch("old.txt", "broken.ts", edits);
          const run = runMigratedHook(
            root,
            {
              tool_name: "apply_patch",
              tool_input: {
                patch,
                changed_ranges: sibling ? [{ line: 1 }] : undefined,
              },
            },
            env.PATH ?? "/usr/bin:/bin",
            env,
          );
          const reply = readMigratedGruffResult(run);
          assert.equal(reply.outcome, "incomplete");
          assert.deepEqual(reply.coverage, {
            status: expected,
            attemptedUnits: sibling ? 2 : 1,
            completedUnits: sibling ? 1 : 0,
            skippedUnits: 1,
          });
          const findings = JSON.stringify(reply.findings);
          assert.match(findings, /git-scope-failed/u);
          if (sibling) assert.match(findings, /src\/sample\.ts:3/u);
        },
      );
    });
  }

  // Fixture purpose: proves helper bypass; Side effects: writes Git history, attributes, helpers, and an edit.
  it("derives Git ranges without invoking external diff or textconv helpers", () => {
    const projectRoot = makeEditedGruffContractProject(
      CLEAN_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(projectRoot);
    const helperMarkerPath = join(projectRoot, "external-helper-ran");
    const helperScriptPath = join(projectRoot, "external-helper.sh");
    writeFileSync(
      helperScriptPath,
      `#!/usr/bin/env bash\nprintf 'ran\\n' > '${helperMarkerPath}'\ncat "$1"\n`,
    );
    chmodSync(helperScriptPath, 0o755);
    writeFileSync(join(projectRoot, ".gitattributes"), "*.ts diff=fixture\n");
    git(projectRoot, ["config", "diff.external", helperScriptPath]);
    git(projectRoot, ["config", "diff.fixture.textconv", helperScriptPath]);
    git(projectRoot, [
      "add",
      ".gitattributes",
      ".gruff-ts.yaml",
      "src/sample.ts",
    ]);
    git(projectRoot, [
      "-c",
      "user.email=t@test",
      "-c",
      "user.name=Test",
      "commit",
      "-m",
      "baseline",
      "--quiet",
    ]);
    writeFileSync(join(projectRoot, "src", "sample.ts"), "a\nb\nchanged\nd\n");

    const result = readMigratedGruffResult(
      runMigratedHook(
        projectRoot,
        {
          tool_name: "Edit",
          tool_input: { file_path: "src/sample.ts" },
        },
        "/usr/bin:/bin",
      ),
    );

    assert.equal(result.outcome, "pass");
    assert.equal(existsSync(helperMarkerPath), false);
  });

  // Fixture covers failed Git scope; writes a shim and edit, then runs both processes.
  it("reports Git diff failure as incomplete", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    initGit(root);
    git(root, ["add", ".gruff-ts.yaml", "src/sample.ts"]);
    writeFileSync(join(root, "src", "sample.ts"), "a\nb\nchanged\nd\n");
    withCommandShim(
      resolveExecutable("git"),
      {
        when: { includes: ["diff"] },
        status: 7,
        stderr: "fixture git diff failed\n",
      },
      (environment) => {
        const failedGitResult = readMigratedGruffResult(
          runMigratedHook(
            root,
            { tool_name: "Edit", tool_input: { file_path: "src/sample.ts" } },
            environment.PATH ?? "/usr/bin:/bin",
            environment,
          ),
        );
        assert.equal(failedGitResult.outcome, "incomplete");
        assert.equal(failedGitResult.reasonCode, "coverage-incomplete");
        assert.equal(
          (failedGitResult.findings as Array<{ code: string }>)[0]?.code,
          "git-scope-failed",
        );
      },
    );
  });

  /** A real HEAD distinguishes a restored file from staged content in a new repository. */
  function committedProject() {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    initGit(root);
    git(root, ["add", ".gruff-ts.yaml", "src/sample.ts"]);
    git(root, [
      "-c",
      "user.email=t@test",
      "-c",
      "user.name=Test",
      "commit",
      "-m",
      "baseline",
      "--quiet",
    ]);
    return root;
  }

  /** Ignored files contribute no units. A proven no-change edit completes one unit without an analyzer exchange. */
  function assertQuietScope(root: string, payload: unknown, units = 1) {
    const reply = readMigratedGruffResult(
      runMigratedHook(root, payload, "/usr/bin:/bin"),
    );
    assert.equal(reply.outcome, "pass");
    assert.equal(reply.reasonCode, "completed-clean");
    assert.deepEqual(reply.findings, []);
    assert.deepEqual(reply.coverage, {
      status: "complete",
      attemptedUnits: units,
      completedUnits: units,
      skippedUnits: 0,
    });
    assert.equal(existsSync(join(root, "gruff-capabilities.log")), false);
    assert.equal(existsSync(join(root, "gruff-hook-args.log")), false);
    assert.equal(existsSync(join(root, ".goat-flow/logs/events")), false);
  }

  it("skips Git-ignored source in discovery and named edits, even with ranges and unrelated changes", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(root);
    writeFileSync(join(root, ".gitignore"), "src/sample.ts\n");
    assertQuietScope(root, { tool_name: "Edit" }, 0);
    assertQuietScope(
      root,
      { tool_name: "Edit", tool_input: { file_path: "src/sample.ts" } },
      0,
    );
    writeFileSync(join(root, "other.ts"), "dirty\n");
    assertQuietScope(root, sampleGruffEditPayload(), 0);
  });

  /**
   * Send a range that excludes the line-three finding. Only a single-file edit may use it.
   * @param root - project containing the analyzer fixture
   * @param paths - named source files in this edit
   * @param env - optional Git fault injection for the hook process
   * @returns the managed hook result
   */
  function editFiles(root: string, paths: string[], env = {}) {
    const tool_input = { paths, changed_ranges: [{ line: 1 }] };
    const edit = { tool_name: "Edit", tool_input };
    return readMigratedGruffResult(
      runMigratedHook(root, edit, "/usr/bin:/bin", env),
    );
  }

  it("uses supplied ranges outside Git to filter only line findings", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const reply = editFiles(root, ["src/sample.ts"]);
    const findings = reply.findings as { code: string }[];
    assert.deepEqual(
      findings.map(({ code }) => code),
      ["size.file-length"],
    );
  });

  for (const kind of ["new", "tracked"]) {
    it(`keeps a ${kind} file's Git range when the nested repository ignores the other edit`, () => {
      const root = makeEditedGruffContractProject(
        FINDING_GRUFF_CONTRACT_ENVELOPE,
      );
      const nested = join(root, "nested");
      initGit(root);
      writeAnalysablePackage(nested);
      initGit(nested);
      writeFileSync(join(nested, ".gitignore"), "*.ts\n");
      if (kind === "tracked") {
        git(root, ["add", "src/sample.ts"]);
        writeFileSync(join(root, "src/sample.ts"), "a\nb\nchanged\nd\n");
        writeFileSync(join(root, ".gitignore"), "/src/*.ts\n");
      } else {
        writeFileSync(join(root, ".gitignore"), "/src/*.ts\n!/src/sample.ts\n");
      }
      const reply = editFiles(root, ["nested/src/sample.ts", "src/sample.ts"]);
      assert.deepEqual(reply.coverage, {
        status: "complete",
        attemptedUnits: 1,
        completedUnits: 1,
        skippedUnits: 0,
      });
      const findings = reply.findings as { code: string; target: string }[];
      assert.equal(
        findings.find(({ code }) => code === "naming.short")?.target,
        "src/sample.ts:3",
      );
      assert.equal(existsSync(join(nested, "gruff-capabilities.log")), false);
    });
  }

  it("reports a check-ignore failure for one edit and keeps the sibling finding", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(root);
    writeFileSync(join(root, "broken.ts"), "broken\n");
    withCommandShim(
      resolveExecutable("git"),
      { when: { includes: ["check-ignore", "./broken.ts"] }, status: 128 },
      (env) => {
        const reply = editFiles(root, ["broken.ts", "src/sample.ts"], env);
        assert.equal(reply.outcome, "incomplete");
        assert.equal(reply.reasonCode, "coverage-incomplete");
        assert.deepEqual(reply.coverage, {
          status: "partial",
          attemptedUnits: 2,
          completedUnits: 1,
          skippedUnits: 1,
        });
        const findings = reply.findings as { code: string; target: string }[];
        assert.deepEqual(
          findings.map(({ code, target }) => [code, target]),
          [
            ["git-scope-failed", "broken.ts"],
            ["size.file-length", "src/sample.ts"],
            ["naming.short", "src/sample.ts:3"],
          ],
        );
      },
    );
  });

  it("completes a Git-only edit that restores the committed bytes", () => {
    const root = committedProject();
    rmSync(join(root, ".gruff-ts.yaml"));
    const file = join(root, "src/sample.ts");
    const original = readFileSync(file);
    writeFileSync(file, "replaced\n");
    writeFileSync(file, original);
    assertQuietScope(root, {
      tool_name: "Edit",
      session_id: "restored",
      tool_input: { file_path: "src/sample.ts" },
    });
  });

  it("keeps an empty named diff incomplete before the first commit", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    initGit(root);
    git(root, ["add", "src/sample.ts"]);
    const reply = readMigratedGruffResult(
      runMigratedHook(
        root,
        { tool_name: "Edit", tool_input: { file_path: "src/sample.ts" } },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(reply.outcome, "incomplete");
    assert.equal(
      (reply.findings as { code: string }[])[0]?.code,
      "git-scope-unavailable",
    );
  });

  it("completes deletion-only scope without running the analyzer", () => {
    const deletionProjectRoot = committedProject();
    rmSync(join(deletionProjectRoot, ".gruff-ts.yaml"));
    rmSync(join(deletionProjectRoot, "src", "sample.ts"));
    assertQuietScope(deletionProjectRoot, {
      tool_name: "apply_patch",
      session_id: "deleted",
      tool_input: {
        patch: "*** Begin Patch\n*** Delete File: src/sample.ts\n*** End Patch",
      },
    });
  });

  it("completes a rename without source changes", () => {
    const root = committedProject();
    // Force Git's quoted display form, even on hosts configured to print Unicode paths directly.
    git(root, ["config", "core.quotePath", "true"]);
    const destination = "src/résumé.ts";
    git(root, ["mv", "src/sample.ts", destination]);
    assertQuietScope(root, {
      tool_name: "Edit",
      session_id: "renamed",
      tool_input: { file_path: destination },
    });
    assertQuietScope(root, {
      tool_name: "apply_patch",
      tool_input: { patch: movePatch("src/sample.ts", destination, "") },
    });
  });

  // Moves a tracked file and writes a later insertion so Git must recover the first edit's final position.
  it("uses Git for a tracked move when later edits shift earlier ranges", () => {
    const root = committedProject();
    git(root, ["mv", "src/sample.ts", "src/moved.ts"]);
    writeFileSync(join(root, "src/moved.ts"), "x\na\nb\ny\nd\n");
    writeContractGruffBinary(root, FINDING_GRUFF_CONTRACT_ENVELOPE);
    const patch = movePatch(
      "src/sample.ts",
      "src/moved.ts",
      [
        "@@ -3 +3 @@",
        "-c",
        "+y",
        "*** Update File: src/moved.ts",
        "@@ -0,0 +1 @@",
        "+x",
      ].join("\n"),
    );
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", tool_input: { patch } },
      "/usr/bin:/bin",
    );
    assert.equal(readMigratedGruffResult(run).outcome, "advisory");
    assert.match(String(run.stderr), /src\/moved\.ts edit-ranges=1-1,4-4\b/u);
  });

  // Move a tracked file and insert a line before running the hook. The edit shifts from line three to four.
  it("uses final Git ranges when a unified diff shifts a moved edit", () => {
    const root = committedProject();
    git(root, ["mv", "src/sample.ts", "src/moved.ts"]);
    writeFileSync(join(root, "src/moved.ts"), "x\na\nb\ny\nd\n");
    writeContractGruffBinary(root, FINDING_GRUFF_CONTRACT_ENVELOPE);
    const event = mixedPatch(
      movePatch("src/sample.ts", "src/moved.ts", "@@ -3 +3 @@\n-c\n+y"),
      "--- a/src/moved.ts\n+++ b/src/moved.ts\n@@ -0,0 +1 @@\n+x",
    );
    const run = runMigratedHook(root, event, "/usr/bin:/bin");
    assert.equal(readMigratedGruffResult(run).outcome, "advisory");
    assert.match(String(run.stderr), /src\/moved\.ts edit-ranges=1-1,4-4\b/u);
  });

  // Fixture covers binary scope; writes binary user content and runs Git and hook processes.
  it("classifies binary Git changes as not applicable", () => {
    const binaryProjectRoot = makeEditedGruffContractProject(
      CLEAN_GRUFF_CONTRACT_ENVELOPE,
    );
    initGit(binaryProjectRoot);
    git(binaryProjectRoot, ["add", ".gruff-ts.yaml", "src/sample.ts"]);
    git(binaryProjectRoot, [
      "-c",
      "user.email=t@test",
      "-c",
      "user.name=Test",
      "commit",
      "-m",
      "baseline",
      "--quiet",
    ]);
    writeFileSync(
      join(binaryProjectRoot, "src", "sample.ts"),
      Buffer.from([0, 1, 2, 3]),
    );
    const binaryResult = readMigratedGruffResult(
      runMigratedHook(
        binaryProjectRoot,
        { tool_name: "Edit", tool_input: { file_path: "src/sample.ts" } },
        "/usr/bin:/bin",
      ),
    );
    assert.equal(binaryResult.outcome, "advisory");
    assert.equal(
      (binaryResult.findings as Array<{ code: string }>)[0]?.code,
      "analysis-not-applicable",
    );
  });

  it("prunes only expired Gruff health markers on a new verified exchange", () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    /**
     * Run the migrated hook for one session's edit with a minimal PATH.
     * @param session - session ID, so each call can leave its own health marker
     * @returns the decoded hook result for that edit
     */
    const verify = (session: string) =>
      readMigratedGruffResult(
        runMigratedHook(root, sampleGruffEditPayload(session), "/usr/bin:/bin"),
      );
    assert.equal(verify("old").outcome, "pass");
    const events = join(root, ".goat-flow/logs/events");
    const oldMarker = readdirSync(events).find((name) =>
      name.startsWith(".gruff-hook-health."),
    );
    assert.ok(oldMarker);
    const stale = new Date(Date.now() - 8 * 86_400_000);
    const unrelated = join(events, "event-history.jsonl");
    writeFileSync(unrelated, "event history");
    utimesSync(unrelated, stale, stale);
    utimesSync(join(events, oldMarker), stale, stale);
    assert.equal(verify("today").outcome, "pass");
    assert.equal(existsSync(join(events, oldMarker)), false);
    assert.equal(readFileSync(unrelated, "utf8"), "event history");
    assert.equal(
      readdirSync(events).filter((name) =>
        name.startsWith(".gruff-hook-health."),
      ).length,
      1,
    );
  });

  // Writes session health markers so repeated user edits receive one useful process notice.
  it("deduplicates verified health while tolerating malformed, unwritable and reused session state", () => {
    const failedProjectRoot = makeEditedGruffContractProject("", {
      exitStatus: 7,
      standardError: "dependency crashed",
    });
    const failedResult = runMigratedHook(
      failedProjectRoot,
      sampleGruffEditPayload("failed-session"),
      "/usr/bin:/bin",
    );
    assert.equal(readMigratedGruffResult(failedResult).outcome, "unavailable");
    assert.doesNotMatch(failedResult.stderr, /verified analyzer exchange/u);
    assert.equal(
      existsSync(join(failedProjectRoot, ".goat-flow", "logs", "events")),
      false,
    );

    const projectRoot = makeEditedGruffContractProject(
      CLEAN_GRUFF_CONTRACT_ENVELOPE,
    );
    // Hold provider identity fixed while varying marker state and day.
    const runHealthCheck = (day = "2026-08-09") =>
      runMigratedHook(
        projectRoot,
        sampleGruffEditPayload("same-session"),
        "/usr/bin:/bin",
        { GRUFF_CODE_QUALITY_HEALTH_DAY: day },
      );
    const firstResult = runHealthCheck();
    readMigratedGruffResult(firstResult);
    assert.match(firstResult.stderr, /verified analyzer exchange/u);
    const markerDirectoryPath = join(
      projectRoot,
      ".goat-flow",
      "logs",
      "events",
    );
    const firstMarkerNames = readdirSync(markerDirectoryPath).filter(
      (entryName) => entryName.startsWith(".gruff-hook-health."),
    );
    assert.equal(firstMarkerNames.length, 1);

    const repeatedResult = runHealthCheck();
    readMigratedGruffResult(repeatedResult);
    assert.doesNotMatch(repeatedResult.stderr, /verified analyzer exchange/u);

    writeFileSync(
      join(markerDirectoryPath, firstMarkerNames[0]),
      "malformed\n",
    );
    const malformedResult = runHealthCheck();
    readMigratedGruffResult(malformedResult);
    assert.match(malformedResult.stderr, /verified analyzer exchange/u);

    const markerPath = join(markerDirectoryPath, firstMarkerNames[0]);
    // Unreadable state cannot discard analysis; privileged hosts may still read it.
    chmodSync(markerPath, 0o200);
    assert.equal(readMigratedGruffResult(runHealthCheck()).outcome, "pass");
    chmodSync(markerPath, 0o600);

    // An obstructed marker cannot discard the completed analyzer result.
    rmSync(markerPath);
    mkdirSync(markerPath);
    const unwritableResult = runHealthCheck();
    assert.equal(readMigratedGruffResult(unwritableResult).outcome, "pass");
    assert.match(unwritableResult.stderr, /health marker could not be stored/u);
    assert.doesNotMatch(
      unwritableResult.stderr,
      /health is current for this session/u,
    );

    const reusedSessionResult = runHealthCheck("2026-08-10");
    readMigratedGruffResult(reusedSessionResult);
    assert.match(reusedSessionResult.stderr, /verified analyzer exchange/u);
  });

  // Reproduce Git Bash's rejection of absolute mkdir paths while relative creation works.
  it("deduplicates verified health when mkdir refuses absolute paths", () => {
    const projectRoot = makeEditedGruffContractProject(
      CLEAN_GRUFF_CONTRACT_ENVELOPE,
    );
    withCommandShim(
      resolveExecutable("mkdir"),
      { when: { absoluteOperand: true }, status: 1 },
      (environment) => {
        // Repeat the same provider session to exercise marker persistence and reuse.
        const runHealthCheck = () =>
          runMigratedHook(
            projectRoot,
            sampleGruffEditPayload("relative-health-session"),
            environment.PATH ?? "/usr/bin:/bin",
            { ...environment, GRUFF_CODE_QUALITY_HEALTH_DAY: "2026-10-01" },
          );
        const first = runHealthCheck();
        assert.equal(readMigratedGruffResult(first).outcome, "pass");
        assert.match(first.stderr, /health is current for this session/u);
        assert.doesNotMatch(first.stderr, /health marker could not be stored/u);
        const repeated = runHealthCheck();
        assert.equal(readMigratedGruffResult(repeated).outcome, "pass");
        assert.doesNotMatch(repeated.stderr, /verified analyzer exchange/u);
        assert.equal(
          readdirSync(join(projectRoot, ".goat-flow", "logs", "events")).filter(
            (name) => name.startsWith(".gruff-hook-health."),
          ).length,
          1,
        );
      },
    );
  });
});
