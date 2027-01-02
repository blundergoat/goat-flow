/** Check TypeScript module eligibility, coverage and replay through the generated Gruff hook. */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  V2_GRUFF_CAPABILITIES,
  cleanupHookTestDirs,
  git,
  initGit,
  makeEditedGruffContractProject,
  makeRoot,
  readInvocations,
  readMigratedGruffResult,
  runHook,
  runMigratedHook,
  v2GruffEnvelope,
  v2GruffFinding,
  writeMockGruff,
  writeOwnerGruffConfig,
} from "./gruff-code-quality-smoke.helpers.js";

after(cleanupHookTestDirs);

const V2_PROBE = JSON.parse(V2_GRUFF_CAPABILITIES);
/** The fixture logs capability probes separately from the file operands sent for analysis. */
function moduleLaunches(root: string) {
  /** A missing log means the analyzer received no calls of this kind. */
  const entries = (file: string) =>
    existsSync(join(root, file))
      ? readFileSync(join(root, file), "utf8").trim().split("\n")
      : [];
  return {
    probes: entries("gruff-capabilities.log").length,
    files: entries("gruff-hook-args.log").map((args) => args.split(" ").at(-1)),
  };
}

const moduleAnalyzer = { name: "gruff-ts", version: "0.7.0" };

/** Writes a configured analyzer that records probes and analysis operands in a disposable project. */
function moduleProject(analyzer: object, analysedFiles = 1) {
  const root = makeEditedGruffContractProject(
    v2GruffEnvelope({
      analyzer,
      run: {
        ...JSON.parse(v2GruffEnvelope()).run,
        paths: ["module.mts"],
        analysedFiles,
      },
    }),
    { capabilities: JSON.stringify({ ...V2_PROBE, analyzer }) },
  );
  writeFileSync(join(root, "module.mts"), "export const value = 1;\n");
  return root;
}

/** Run a managed edit with the fixture's own analyzer or a deliberately missing executable. */
function moduleEdit(root: string, files = ["module.mts"], binary = "") {
  return runMigratedHook(
    root,
    { tool_name: "Edit", tool_input: { files, changed_ranges: [{ line: 1 }] } },
    "/usr/bin:/bin",
    { GRUFF_TS_BIN: binary },
  );
}

/** Excluded modules contribute no skipped unit, even when the same event scans another file. */
function completeCoverage(count: number) {
  return {
    status: "complete",
    attemptedUnits: count,
    completedUnits: count,
    skippedUnits: 0,
  };
}

describe("TypeScript module routing", () => {
  // Each case writes a module and runs the hook against a different advertised identity.
  for (const analyzer of [
    { name: "gruff-ts", version: "0.6.9" },
    { version: "0.7.0" },
    { name: "gruff-ts" },
    { name: "gruff-ts", version: "0.7.0-rc.1" },
    { name: "gruff-ts", version: "1.2.bad" },
  ]) {
    it(`leaves module coverage empty for ${JSON.stringify(analyzer)}`, () => {
      const root = moduleProject(analyzer);
      const run = moduleEdit(root);
      const reply = readMigratedGruffResult(run);
      assert.equal(reply.outcome, "pass");
      assert.deepEqual(reply.findings, []);
      assert.deepEqual(reply.coverage, completeCoverage(0));
      assert.deepEqual(moduleLaunches(root), {
        probes: "name" in analyzer && "version" in analyzer ? 0 : 1,
        files: ["module.mts"],
      });
    });
  }

  // Write a module and run an analyzer that reports its version only in the capability reply.
  it("keeps module findings when the scan omits the TypeScript version", () => {
    const file = "module.mts";
    const root = makeEditedGruffContractProject(
      v2GruffEnvelope({
        analyzer: { name: "gruff-ts" },
        run: { ...JSON.parse(v2GruffEnvelope()).run, paths: [file] },
        findings: [
          { ...v2GruffFinding("size.function", "symbol", 1, 1), file },
        ],
      }),
      {
        capabilities: JSON.stringify({ ...V2_PROBE, analyzer: moduleAnalyzer }),
      },
    );
    writeFileSync(join(root, file), "export const value = 1;\n");
    const reply = readMigratedGruffResult(moduleEdit(root));
    assert.deepEqual(reply.coverage, completeCoverage(1));
    assert.equal(reply.outcome, "advisory");
    assert.ok(Array.isArray(reply.findings));
    assert.equal(reply.findings[0].code, "size.function");
    assert.deepEqual(moduleLaunches(root), { probes: 1, files: [file] });
  });

  // Write a module that sorts after sample.ts so the ordinary edit supplies the first scan's identity.
  it("only probes for a missing version when a module needs it", () => {
    const root = makeEditedGruffContractProject(
      v2GruffEnvelope({ analyzer: { name: "gruff-ts" } }),
      {
        capabilities: JSON.stringify({ ...V2_PROBE, analyzer: moduleAnalyzer }),
      },
    );
    const sibling = "src/sibling.cts";
    const files = ["src/sample.ts", sibling];
    writeFileSync(join(root, sibling), "export const value = 1;\n");
    const ordinary = readMigratedGruffResult(
      moduleEdit(root, ["src/sample.ts"]),
    );
    assert.deepEqual(ordinary.coverage, completeCoverage(1));
    assert.deepEqual(moduleLaunches(root), {
      probes: 0,
      files: ["src/sample.ts"],
    });
    const mixed = readMigratedGruffResult(moduleEdit(root, files));
    assert.deepEqual(mixed.coverage, completeCoverage(2));
    assert.deepEqual(moduleLaunches(root), {
      probes: 1,
      files: ["src/sample.ts", ...files],
    });
  });

  // Writes a config between two hook runs with no available binary.
  it("stays quiet when a module lacks a config or executable", () => {
    const root = makeRoot();
    writeFileSync(join(root, "module.mts"), "export const value = 1;\n");
    for (const configured of [false, true]) {
      if (configured)
        writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
      const reply = readMigratedGruffResult(
        moduleEdit(root, undefined, join(root, "absent")),
      );
      assert.deepEqual(reply.coverage, completeCoverage(0));
      assert.deepEqual(reply.findings, []);
      assert.equal(reply.outcome, "pass");
    }
    assert.deepEqual(moduleLaunches(root), { probes: 0, files: [] });
  });

  // Writes an invalid owner choice after checking the analyzer's explicit language mismatch.
  it("reports a mismatched analyzer and an invalid owner even for modules", () => {
    const root = moduleProject({ name: "gruff-py", version: "1.0.0" });
    assert.match(
      JSON.stringify(readMigratedGruffResult(moduleEdit(root)).findings),
      /analyzer-language-mismatch/u,
    );
    writeOwnerGruffConfig(root, ["    enabled: maybe"]);
    assert.match(
      JSON.stringify(readMigratedGruffResult(moduleEdit(root)).findings),
      /owner-config-invalid/u,
    );
    assert.deepEqual(moduleLaunches(root), {
      probes: 0,
      files: ["module.mts"],
    });
  });

  // Runs a supported analyzer that reports no work for the requested module.
  it("retains incomplete coverage when a supported analyzer checks zero files", () => {
    const root = moduleProject(moduleAnalyzer, 0);
    const reply = readMigratedGruffResult(moduleEdit(root));
    assert.match(JSON.stringify(reply.findings), /analyzer-analysed-nothing/u);
    assert.deepEqual(reply.coverage, {
      status: "none",
      attemptedUnits: 1,
      completedUnits: 0,
      skippedUnits: 1,
    });
    assert.deepEqual(moduleLaunches(root), {
      probes: 0,
      files: ["module.mts"],
    });
  });

  // Writes a sibling and an ignored module. Both supported module suffixes use the first reply's identity.
  it("checks each supported suffix once and ignores Git-excluded files", () => {
    const root = moduleProject(moduleAnalyzer);
    initGit(root);
    writeFileSync(join(root, ".gitignore"), "ignored.mts\n");
    for (const file of ["sibling.cts", "ignored.mts"])
      writeFileSync(join(root, file), "export const value = 1;\n");
    const run = moduleEdit(root, ["module.mts", "sibling.cts", "ignored.mts"]);
    const reply = readMigratedGruffResult(run);
    assert.deepEqual(reply.coverage, completeCoverage(2));
    assert.deepEqual(moduleLaunches(root), {
      probes: 0,
      files: ["module.mts", "sibling.cts"],
    });
  });

  // Writes two destinations. The analyzer reports a finding on the first and third lines of each.
  it("attributes separate hunks to a moved module and its TypeScript sibling", () => {
    const root = makeRoot();
    writeMockGruff(root);
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    for (const file of ["new.cts", "sibling.ts"])
      writeFileSync(join(root, file), "a\nb\nc\n");
    const patch = [
      "*** Begin Patch",
      "*** Update File: old.txt",
      "*** Move to: new.cts",
      "@@ -3 +3 @@",
      "-old",
      "+c",
      "*** Update File: sibling.ts",
      "@@ -1 +1 @@",
      "-old",
      "+a",
      "*** End Patch",
    ].join("\n");
    const run = runMigratedHook(
      root,
      { tool_name: "apply_patch", tool_input: { patch } },
      "/usr/bin:/bin",
      { GRUFF_TS_BIN: "" },
    );
    const reply = readMigratedGruffResult(run);
    assert.deepEqual(reply.coverage, completeCoverage(2));
    assert.match(String(run.stderr), /new\.cts edit-ranges=3-3\b/u);
    assert.match(String(run.stderr), /sibling\.ts edit-ranges=1-1\b/u);
    assert.deepEqual(readInvocations(root), ["new.cts", "sibling.ts"]);
  });

  // Stages a baseline and writes the third line. The ambiguous flat range says line one.
  it("keeps the sibling's Git range after excluding an old analyzer's module", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
      {
        capabilities: JSON.stringify({
          contractVersion: "gruff.hook.v1",
          flags: {},
          analyzer: V2_PROBE.analyzer,
        }),
      },
    );
    initGit(root);
    git(root, ["add", "src/sample.ts"]);
    writeFileSync(join(root, "src/sample.ts"), "a\nb\nchanged\nd\n");
    writeFileSync(join(root, "module.mts"), "export const value = 1;\n");
    const run = moduleEdit(root, ["module.mts", "src/sample.ts"]);
    assert.deepEqual(
      readMigratedGruffResult(run).coverage,
      completeCoverage(1),
    );
    assert.match(String(run.stderr), /src\/sample\.ts edit-ranges=3-3\b/u);
    assert.deepEqual(moduleLaunches(root), {
      probes: 1,
      files: ["module.mts", "src/sample.ts"],
    });
  });

  // Writes both files and queues the edit. Only the first PreInvocation may scan the sibling.
  it("excludes old modules from Antigravity replay without losing the sibling", () => {
    const root = makeEditedGruffContractProject(v2GruffEnvelope(), {
      capabilities: V2_GRUFF_CAPABILITIES,
    });
    writeFileSync(join(root, "module.mts"), "export const value = 1;\n");
    /** Run one queue event and return the managed reply for this conversation. */
    const invoke = (hookEventName: string) =>
      readMigratedGruffResult(
        runHook(
          root,
          {
            hookEventName,
            conversationId: "module-edit",
            ...(hookEventName === "PostToolUse"
              ? {
                  tool_name: "Edit",
                  tool_input: { files: ["module.mts", "src/sample.ts"] },
                }
              : {}),
          },
          "/usr/bin:/bin",
          {
            GRUFF_TS_BIN: "",
            GOAT_FLOW_HOOK_PROVIDER: "antigravity",
            GOAT_FLOW_HOOK_EVENT: "post-tool",
            GOAT_FLOW_HOOK_PROVIDER_MODE: "fixture",
            GOAT_FLOW_HOOK_ADAPTER_VERSION: "2",
          },
        ),
      );
    assert.deepEqual(invoke("PostToolUse").coverage, completeCoverage(0));
    assert.deepEqual(moduleLaunches(root), { probes: 0, files: [] });
    assert.deepEqual(invoke("PreInvocation").coverage, completeCoverage(1));
    assert.deepEqual(invoke("PreInvocation").coverage, completeCoverage(0));
    assert.deepEqual(moduleLaunches(root), {
      probes: 0,
      files: ["module.mts", "src/sample.ts"],
    });
  });
});
