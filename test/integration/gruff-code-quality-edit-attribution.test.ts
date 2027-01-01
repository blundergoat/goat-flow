/** Exercise patch and Claude edit attribution with the packaged analyzer and Git fallback. */
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import { changedRanges } from "../../workflow/hooks/gruff/ranges.mjs";
import { isEdit, parseEditRequest } from "../../workflow/hooks/gruff/scope.mjs";
import {
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  V2_GRUFF_CAPABILITIES,
  cleanupHookTestDirs,
  git,
  initGit,
  makeEditedGruffContractProject,
  readMigratedGruffResult,
  runMigratedHook,
  sampleGruffEditPayload,
  v2GruffEnvelope,
  v2GruffFinding,
  writeNodeAnalyzer,
} from "./gruff-code-quality-smoke.helpers.js";

const path = "src/sample.ts";
const project = resolve(import.meta.dirname, "../..");
const original =
  'export function firstLabel() {\n  return "one";\n}\n\nexport function secondLabel() {\n  return "two";\n}\n';
after(cleanupHookTestDirs);

/** Model one observed Claude hunk with a one-line replacement at the given line. */
function edit(line: number, oldText: string, newText: string) {
  return {
    hook_event_name: "PostToolUse",
    tool_name: "Edit",
    tool_input: { file_path: path, old_string: oldText, new_string: newText },
    tool_response: {
      structuredPatch: [
        {
          oldStart: line,
          oldLines: 1,
          newStart: line,
          newLines: 1,
          lines: ["-" + oldText, "+" + newText],
        },
      ],
    },
  };
}

/** Stage the starting source so later writes appear as unstaged Git changes. */
function tracked(root: string, source: string) {
  initGit(root);
  writeFileSync(join(root, path), source);
  git(root, ["add", "--", path]);
}

/** Run the installed hook and read the neutral envelope before provider presentation. */
function evaluate(root: string, payload: unknown, env: NodeJS.ProcessEnv = {}) {
  return readMigratedGruffResult(
    runMigratedHook(root, payload, "/usr/bin:/bin", env),
  ) as {
    findings: { code: string; target: string; message: string }[];
    summary?: Record<string, number>;
  };
}

describe("attributing patch edits to their final files", () => {
  it("keeps a single provider range for two names of the same file", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    symlinkSync(join(root, "src"), join(root, "alias"), "junction");
    const event = {
      tool_name: "Edit",
      tool_input: {
        file_path: path,
        path: "alias/sample.ts",
        changed_ranges: [{ line: 3 }],
      },
    };
    const run = runMigratedHook(root, event, "/usr/bin:/bin");
    assert.equal(readMigratedGruffResult(run).coverage.completedUnits, 1);
    assert.match(String(run.stderr), /src\/sample\.ts edit-ranges=3-3\b/u);
  });

  // The fixture writes the final file. Both paths must contribute to the ranges after the insertion.
  it("keeps the shifted finding when mixed patches use different names for one file", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    tracked(root, "a\nb\nc\nd\n");
    symlinkSync(join(root, "src"), join(root, "alias"), "junction");
    writeFileSync(join(root, path), "x\na\ny\nc\nd\n");
    const command = [
      "apply_patch <<'PATCH'",
      "*** Begin Patch",
      "*** Update File: alias/sample.ts",
      "@@\n-b\n+y",
      "*** End Patch",
      "PATCH",
      "git apply <<'DIFF'",
      "--- a/src/sample.ts\n+++ b/src/sample.ts\n@@ -1,2 +1,3 @@\n+x\n a\n y",
      "DIFF",
    ].join("\n");
    const reply = evaluate(root, {
      tool_name: "Bash",
      tool_input: { command, changed_ranges: [{ line: 2 }] },
    });
    assert.deepEqual(
      reply.findings.map((finding) => finding.target),
      [path, path + ":3"],
    );
  });

  it("keeps unified diff targets when an added string contains a patch marker", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const patch = [
      "--- a/README.md",
      "+++ b/README.md",
      "@@ -1 +1 @@",
      "-old",
      "+new",
      "--- a/src/sample.ts",
      "+++ b/src/sample.ts",
      "@@ -3 +3 @@",
      "-old",
      '+const marker = "*** Begin Patch";',
    ].join("\n");
    const reply = evaluate(root, {
      tool_name: "apply_patch",
      tool_input: { file_path: "README.md", patch },
    });
    assert.ok(reply.findings.some((row) => row.target === path));
  });

  it("ignores added ++ source inside a patch while keeping adjacent unified targets", () => {
    const request = parseEditRequest(
      Buffer.from(
        JSON.stringify({
          tool_name: "apply_patch",
          tool_input: {
            patch: [
              "*** Begin Patch",
              "*** Update File: one.ts",
              "@@",
              "+++ counter.ts",
              "*** End Patch",
              "--- a/two.ts",
              "+++ b/two.ts",
            ].join("\r\n"),
          },
        }),
      ),
    );
    assert.deepEqual(request.paths, ["one.ts", "two.ts"]);
  });

  it("recognizes a quoted shell patch and keeps ++ source out of its targets", () => {
    const command = [
      "apply_patch '*** Begin Patch",
      "*** Update File: src/sample.ts",
      "@@",
      "+++ counter.ts",
      "*** End Patch'",
    ].join("\n");
    const event = { tool_name: "Bash", tool_input: { command } };
    const request = parseEditRequest(Buffer.from(JSON.stringify(event)));
    assert.equal(isEdit(request), true);
    assert.deepEqual(request.paths, [path]);
  });

  // Shell syntax after the closing quote must still end the patch, or files in a later patch go unchecked.
  it("finds files patched after a quoted patch that ends mid-command", () => {
    for (const ending of [
      "'; git apply <<'EOF'",
      "' && git apply <<'EOF'",
      "\" && git apply <<'EOF'",
      "' \ngit apply <<'EOF'",
    ]) {
      const command = [
        `apply_patch ${ending[0]}*** Begin Patch`,
        "*** Update File: one.ts",
        "@@",
        "+++ counter.ts",
        `*** End Patch${ending}`,
        "--- a/two.ts",
        "+++ b/two.ts",
        "@@ -1 +1 @@",
        "-old",
        "+new",
        "EOF",
      ].join("\n");
      const event = { tool_name: "Bash", tool_input: { command } };
      const request = parseEditRequest(Buffer.from(JSON.stringify(event)));
      assert.deepEqual(request.paths, ["one.ts", "two.ts"], ending);
    }
  });

  // The hook runs after both moves. Only sample.ts exists, and the first edit carries the warning.
  it("keeps the first warning through two moves and checks only surviving files", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    const command = [
      "apply_patch <<'PATCH'",
      "*** Begin Patch",
      "*** Update File: old.txt",
      "*** Move to: middle.ts",
      "@@ -3 +3 @@",
      "-before",
      "+c",
      "*** End Patch",
      "PATCH",
      "apply_patch <<'PATCH'",
      "*** Begin Patch",
      "*** Update File: ./middle.ts",
      "*** Move to: src/sample.ts",
      "@@ -4 +4 @@",
      "-after",
      "+d",
      "*** End Patch",
      "PATCH",
    ].join("\n");
    const event = { tool_name: "Bash", tool_input: { command } };
    const request = parseEditRequest(Buffer.from(JSON.stringify(event)));
    assert.deepEqual(request.paths, [path]);
    const run = runMigratedHook(root, event, "/usr/bin:/bin");
    const reply = readMigratedGruffResult(run);
    assert.match(JSON.stringify(reply.findings), /src\/sample\.ts:3/u);
    assert.deepEqual(reply.coverage, {
      status: "complete",
      attemptedUnits: 1,
      completedUnits: 1,
      skippedUnits: 0,
    });
    assert.match(String(run.stderr), /src\/sample\.ts edit-ranges=3-3,4-4\b/u);
  });
});

describe("attributing each Claude edit to the symbol Gruff selected", () => {
  let first: ReturnType<typeof evaluate>;
  let second: ReturnType<typeof evaluate>;
  before(() => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    copyFileSync(join(project, ".gruff-ts.yaml"), join(root, ".gruff-ts.yaml"));
    const pkg = join(project, "node_modules/@blundergoat/gruff-ts");
    const { bin } = JSON.parse(readFileSync(join(pkg, "package.json"), "utf8"));
    const env = { GRUFF_TS_BIN: join(pkg, bin["gruff-ts"]) };
    tracked(root, original);
    const edited = original.replace('"one"', '"first"');
    writeFileSync(join(root, path), edited);
    first = evaluate(
      root,
      edit(2, '  return "one";', '  return "first";'),
      env,
    );
    writeFileSync(join(root, path), edited.replace('"two"', '"second"'));
    second = evaluate(
      root,
      edit(6, '  return "two";', '  return "second";'),
      env,
    );
  });

  it("keeps a declaration-line finding that the analyzer attributes to a body edit", () => {
    const root = makeEditedGruffContractProject(
      v2GruffEnvelope({
        findings: [v2GruffFinding("complexity.cyclomatic", "symbol", 1, 1)],
      }),
      { capabilities: V2_GRUFF_CAPABILITIES },
    );
    tracked(root, original);
    writeFileSync(join(root, path), original.replace('"one"', '"first"'));
    const reply = evaluate(
      root,
      edit(2, '  return "one";', '  return "first";'),
    );
    assert.deepEqual(
      reply.findings.map((f) => f.code),
      ["complexity.cyclomatic"],
    );
    assert.match(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      /^hook --format json --changed-ranges 2-2 src\/sample\.ts\n$/u,
    );
    // The scan reply names the analyzer and confirms the lines, so the hook has nothing left to ask.
    assert.equal(existsSync(join(root, "gruff-capabilities.log")), false);
  });

  // Each analyzer logs its starts and also reports a finding outside the edited line.
  for (const [habit, onLines, codes, starts] of [
    [
      "rejects the line option",
      "process.exit(2);",
      ["naming.edited"],
      "lines question file",
    ],
    ["ignores the line option", "", ["naming.edited"], "lines question file"],
    [
      "hangs",
      "await new Promise((finish) => setTimeout(finish, 20_000));",
      ["analyzer-timeout"],
      "lines",
    ],
  ] as const)
    it(`trusts only confirmed lines when an analyzer ${habit}`, () => {
      const root = makeEditedGruffContractProject("");
      const probe = { ...JSON.parse(V2_GRUFF_CAPABILITIES), flags: {} };
      const scan = v2GruffEnvelope({
        findings: [
          v2GruffFinding("naming.edited", "symbol", 2, 2),
          v2GruffFinding("naming.elsewhere", "symbol", 6, 6),
        ],
      });
      writeNodeAnalyzer(
        join(root, "node_modules/.bin/gruff-ts"),
        `
const asked = args.includes("--capabilities");
const ranged = args.includes("--changed-ranges");
log("starts.log", asked ? "question" : ranged ? "lines" : "file");
if (ranged) { ${onLines} }
print(asked ? ${JSON.stringify(JSON.stringify(probe))} : ${JSON.stringify(scan)});
`,
      );
      tracked(root, original);
      writeFileSync(join(root, path), original.replace('"one"', '"first"'));
      const reply = evaluate(
        root,
        edit(2, '  return "one";', '  return "first";'),
        { GRUFF_TS_TIMEOUT_SECONDS: "2" },
      );
      assert.deepEqual(
        reply.findings.map((finding) => finding.code),
        codes,
      );
      assert.deepEqual(
        readFileSync(join(root, "starts.log"), "utf8").trim().split("\n"),
        starts.split(" "),
      );
    });

  it("leaves file-wide findings out of a ranged edit", () => {
    assert.ok(first.findings.some((f) => f.message.includes("firstLabel")));
    assert.ok(
      !first.findings.some((f) => f.code === "docs.missing-file-overview"),
    );
  });

  it("gives the line for a located finding and the plain path for a file finding", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    assert.deepEqual(
      evaluate(root, sampleGruffEditPayload()).findings.map((f) => f.target),
      [path, path + ":3"],
    );
  });

  // The fixture writes two edited files that both exceed their own cap before warnings and retained findings compete for envelope space.
  // The summary must count every omission, including warnings cut after the per-file cap.
  it("counts cap omissions across files, including warnings cut after the per-file cap", () => {
    const finding = v2GruffFinding("size.file-length", "file", 1, 1);
    const root = makeEditedGruffContractProject(
      v2GruffEnvelope({
        findings: [
          ...Array(22).fill(finding),
          { ...finding, severity: "advisory" },
        ],
        diagnostics: [
          { type: "config", severity: "warning", message: "rule deprecated" },
        ],
        suppressed: { count: 8 },
      }),
      { capabilities: V2_GRUFF_CAPABILITIES },
    );
    writeFileSync(join(root, "src/other.ts"), "const other = 1;\n");
    const reply = evaluate(
      root,
      { tool_name: "Edit", tool_input: { paths: [path, "src/other.ts"] } },
      { GRUFF_CODE_QUALITY_MIN_SEVERITY: "warning" },
    );
    assert.equal(reply.findings.length, 20);
    assert.deepEqual(reply.summary, {
      detectedFindings: 46,
      envelopeOmittedFindings: 26,
      presentationOmittedFindings: 0,
    });
  });

  it("returns only the second edited function on a second edit to the same tracked file", () => {
    assert.ok(second.findings.some((f) => f.message.includes("secondLabel")));
    assert.ok(!second.findings.some((f) => f.message.includes("firstLabel")));
  });

  it("keeps the range-less analyzer call and findings when only Git identifies the changed lines", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    tracked(root, "a\nb\nc\nd\n");
    writeFileSync(join(root, path), "a\nb\nchanged\nd\n");
    const reply = evaluate(root, {
      tool_name: "Edit",
      tool_input: { file_path: path },
    });
    assert.equal(
      readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
      "hook --format json src/sample.ts\n",
    );
    assert.deepEqual(
      reply.findings.map((f) => f.code),
      ["size.file-length", "naming.short"],
    );
    assert.equal(reply.summary, undefined);
  });
});

describe("the edited lines in a Claude tool response", () => {
  // The fixture writes repeated text on either side of an unchanged line, which distinguishes patch attribution from a text search.
  it("distinguishes replacements, creations, deletion-only edits and ambiguous Git fallbacks", () => {
    const root = makeEditedGruffContractProject(
      FINDING_GRUFF_CONTRACT_ENVELOPE,
    );
    tracked(root, "before\nmiddle\nbefore\n");
    writeFileSync(join(root, path), "after\nmiddle\nafter\n");
    /** Only the provider fields vary. The Git diff always covers both outer lines. */
    const ranges = (tool: string, input: object, response: object) =>
      changedRanges(
        parseEditRequest(
          Buffer.from(
            JSON.stringify({
              hook_event_name: "PostToolUse",
              tool_name: tool,
              tool_input: { file_path: path, ...input },
              tool_response: response,
            }),
          ),
        ),
        root,
        path,
        1,
        false,
      );
    const patch = {
      structuredPatch: [
        {
          oldStart: 1,
          newStart: 1,
          oldLines: 3,
          newLines: 3,
          lines: ["-before", "+after", " middle", "-before", "+after"],
        },
      ],
    };
    const expected = {
      text: "1-1,3-3",
      status: "ready",
      fromClaudeEvent: true,
    };
    assert.deepEqual(ranges("Edit", { replace_all: true }, patch), expected);
    assert.deepEqual(
      ranges("Write", {}, { ...patch, type: "update" }),
      expected,
    );
    assert.deepEqual(ranges("Write", {}, { type: "create" }), {
      ...expected,
      text: "1-3",
    });
    assert.deepEqual(
      ranges(
        "Edit",
        {},
        {
          structuredPatch: [
            { newStart: 0, newLines: 0, oldLines: 1, lines: ["-before"] },
          ],
        },
      ),
      { ...expected, text: "", status: "none", noneReason: "deleted-lines" },
    );
    assert.deepEqual(ranges("Edit", { new_string: "middle\n" }, {}), {
      ...expected,
      text: "2-2",
    });
    for (const [tool, input, response] of [
      ["Edit", { new_string: "after" }, {}],
      ["Edit", { replace_all: true, new_string: "middle" }, {}],
      [
        "Edit",
        { new_string: "missing" },
        {
          structuredPatch: [
            { newStart: 2, newLines: 1, oldLines: 0, lines: [] },
          ],
        },
      ],
      ["Write", {}, { type: "update" }],
    ] as const)
      assert.deepEqual(ranges(tool, input, response), {
        text: "1-1,3-3",
        status: "ready",
      });
    writeFileSync(join(root, path), "const enabled = !flag;\n");
    git(root, ["add", "--", path]);
    writeFileSync(join(root, path), "const enabled = flag;\n");
    assert.deepEqual(ranges("Edit", { old_string: "!", new_string: "" }, {}), {
      text: "1-1",
      status: "ready",
    });
  });
});
