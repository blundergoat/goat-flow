/** Check the failure replies a provider receives after an edit. */
import assert from "node:assert/strict";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";
import { after, it } from "node:test";
import {
  adaptHookResultForProvider,
  decodeHookResultOutput,
} from "../../workflow/hooks/hook-provider-adapters.mjs";
import {
  CLEAN_GRUFF_CONTRACT_ENVELOPE,
  FINDING_GRUFF_CONTRACT_ENVELOPE,
  cleanupHookTestDirs,
  initGit,
  makeEditedGruffContractProject,
  makeRoot,
  readMigratedGruffResult,
  runHook,
  runMigratedHook,
  sampleGruffEditPayload,
  v2GruffEnvelope,
  v2GruffFinding,
  V2_GRUFF_CAPABILITIES,
} from "./gruff-code-quality-smoke.helpers.js";

after(cleanupHookTestDirs);

/** A named reply, so a test that runs out of time after the scan leaves the hook nothing to ask. */
const SIZE_WARNING_ENVELOPE = v2GruffEnvelope({
  findings: [v2GruffFinding("size.file-length", "file", 1, 1)],
});

// A linked logs folder must leave the other project's files alone and still deliver the analyzer result.
it(
  "does not write a Gruff health marker through a linked directory",
  symlinkTestOptions(),
  () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    const outside = makeRoot();
    mkdirSync(join(root, ".goat-flow"), { recursive: true });
    symlinkSync(outside, join(root, ".goat-flow/logs"), "junction");
    const run = runMigratedHook(
      root,
      sampleGruffEditPayload(),
      "/usr/bin:/bin",
    );
    assert.equal(readMigratedGruffResult(run).outcome, "pass");
    assert.equal(existsSync(join(outside, "events")), false);
    assert.match(String(run.stderr), /health marker could not be stored/u);
  },
);

it(
  "leaves a linked health marker and its target untouched",
  symlinkTestOptions(),
  () => {
    const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
    const env = { GRUFF_CODE_QUALITY_HEALTH_DAY: "2026-08-09" };
    const edit = sampleGruffEditPayload();
    assert.equal(evaluate(root, edit, env).outcome, "pass");
    const events = join(root, ".goat-flow/logs/events");
    const name = readdirSync(events).find((file) =>
      file.startsWith(".gruff-hook-health."),
    );
    assert.ok(name);
    const marker = join(events, name);
    const target = join(makeRoot(), "unrelated");
    renameSync(marker, target);
    writeFileSync(target, "keep me");
    symlinkSync(target, marker);

    const run = runMigratedHook(root, edit, "/usr/bin:/bin", env);
    assert.equal(readMigratedGruffResult(run).outcome, "pass");
    assert.match(String(run.stderr), /health marker could not be stored/u);
    assert.equal(readFileSync(target, "utf8"), "keep me");
    assert.equal(readFileSync(marker, "utf8"), "keep me");
  },
);

// The fixture advances the hook clock when the first analyzer writes its log, leaving 100 ms for the next file.
// The hook must keep the first finding and count both the interrupted file and the one it never started.
it("keeps completed findings and counts unchecked files when the shared Gruff budget expires", () => {
  const root = makeEditedGruffContractProject(SIZE_WARNING_ENVELOPE, {
    delaySeconds: 0.3,
  });
  const paths = ["src/sample.ts", "src/two.ts", "src/z.ts"];
  for (const path of paths.slice(1)) writeFileSync(join(root, path), "x\n");
  writeFileSync(
    join(root, "clock.cjs"),
    `
    const { existsSync } = require("node:fs");
    Object.defineProperty(performance, "now", {value: () => existsSync("gruff-hook-args.log") ? 59900 : 0});
  `,
  );
  const reply = evaluate(
    root,
    { tool_name: "MultiEdit", tool_input: { paths } },
    { NODE_OPTIONS: "--require=./clock.cjs" },
  );
  assert.equal(reply.reasonCode, "coverage-incomplete");
  assert.deepEqual(reply.coverage, {
    status: "partial",
    attemptedUnits: 3,
    completedUnits: 1,
    skippedUnits: 2,
  });
  assert.ok(
    reply.findings.some((finding) => finding.code === "size.file-length"),
  );
  assert.match(reply.findings[0].message, /2 files unchecked/u);
  assert.match(reply.findings[0].message, /src\/two\.ts.*src\/z\.ts/u);
  assert.doesNotMatch(
    readFileSync(join(root, "gruff-hook-args.log"), "utf8"),
    /z\.ts/u,
  );
});

// The fixture writes a Python file without a config and two TypeScript files to give the batch a setup failure and a completed analysis.
it("bounds Git after a completed file and retains an earlier setup failure", () => {
  const root = makeEditedGruffContractProject(SIZE_WARNING_ENVELOPE);
  const paths = ["src/first.py", "src/sample.ts", "src/third.ts"];
  for (const path of paths) writeFileSync(join(root, path), "x\n");
  // Advance the hook clock after the first analysis and check that the next Git query gets only the last 100 ms.
  writeFileSync(
    join(root, "clock.cjs"),
    `
    const { existsSync } = require("node:fs");
    const child = require("node:child_process");
    const spawn = child.spawnSync;
    let now = 0;
    Object.defineProperty(performance, "now", { value: () => existsSync("gruff-hook-args.log") ? 59900 + now : 0 });
    child.spawnSync = (command, args, options) => {
      if (command === "git" && existsSync("gruff-hook-args.log")) {
        if (options.timeout > 100) throw new Error("Git exceeded the remaining budget");
        now += 100;
      }
      return spawn(command, args, options);
    };
    require("node:module").syncBuiltinESMExports();
  `,
  );
  const reply = evaluate(
    root,
    { tool_name: "MultiEdit", tool_input: { paths } },
    { NODE_OPTIONS: "--require=./clock.cjs" },
  );
  assert.equal(reply.outcome, "unavailable");
  assert.equal(reply.findings[0].code, "analyzer-config-missing");
  assert.ok(
    reply.findings.some((item) => item.code === "analysis-budget-exhausted"),
  );
  assert.ok(reply.findings.some((item) => item.code === "size.file-length"));
  assert.equal(reply.coverage.completedUnits, 1);
  assert.equal(reply.coverage.skippedUnits, 2);
});

/** Return the hook's result before provider adaptation, for an edit payload and optional analyzer overrides in a disposable project. */
function evaluate(
  root: string,
  payload: unknown = sampleGruffEditPayload(),
  env: NodeJS.ProcessEnv = {},
) {
  return readMigratedGruffResult(
    runMigratedHook(root, payload, "/usr/bin:/bin", env),
  ) as {
    outcome: string;
    reasonCode: string;
    coverage: {
      status: string;
      attemptedUnits: number;
      completedUnits: number;
      skippedUnits: number;
    };
    findings: Array<{ code: string; message: string; target: string }>;
    summary?: {
      detectedFindings: number;
      envelopeOmittedFindings: number;
      presentationOmittedFindings: number;
    };
  };
}

/** Creates .goat-flow and writes config.yaml with the TypeScript executable path for this fixture. */
function configureBinary(root: string, binaryPath: string) {
  mkdirSync(join(root, ".goat-flow"), { recursive: true });
  writeFileSync(
    join(root, ".goat-flow/config.yaml"),
    JSON.stringify({
      hooks: { "gruff-code-quality": { binaries: { ts: binaryPath } } },
    }),
  );
}

it("reports the probe exit and first stderr line, even when stdout advertises a valid protocol", () => {
  // A scan without a readable reply makes the hook ask the question.
  const root = makeEditedGruffContractProject("", {
    capabilities: V2_GRUFF_CAPABILITIES,
    probeStatus: 7,
    probeError: "Cannot load analyzer settings\ninternal stack frame\n",
  });
  const reply = evaluate(root);
  assert.equal(reply.outcome, "unavailable");
  const [finding] = reply.findings;
  assert.match(finding.message, /exit(?:ed)?\s+7/iu);
  assert.match(finding.message, /Cannot load analyzer settings/u);
  assert.match(finding.message, /hook --capabilities --format json/u);
  assert.doesNotMatch(finding.message, /internal stack frame|upgrade/iu);

  const slow = makeEditedGruffContractProject("", {
    capabilities: V2_GRUFF_CAPABILITIES,
    probeDelaySeconds: 3,
  });
  const timeoutEnv = { GRUFF_TS_TIMEOUT_SECONDS: "1" };
  const timeout = evaluate(slow, sampleGruffEditPayload(), timeoutEnv);
  assert.equal(timeout.findings[0].code, "analyzer-timeout");
  assert.equal(timeout.coverage.completedUnits, 0);
  const again = evaluate(slow, sampleGruffEditPayload(), timeoutEnv);
  assert.deepEqual(again.findings, timeout.findings);
});

it("identifies a missing hook command and tells the caller to upgrade Gruff", () => {
  const root = makeEditedGruffContractProject("", {
    capabilities: "",
    probeStatus: 2,
    probeError: "unknown command: hook\n",
  });
  const first = evaluate(root);
  assert.equal(first.outcome, "unavailable");
  assert.equal(first.findings[0].code, "analyzer-capability-unsupported");
  assert.match(first.findings[0].message, /upgrade.*gruff-ts/iu);
  const repeat = evaluate(root);
  assert.equal(repeat.outcome, first.outcome);
  assert.deepEqual(repeat.coverage, first.coverage);
  assert.ok(
    repeat.findings[0].message.length < first.findings[0].message.length,
  );
});

/** The fixture writes twenty Python files without a config. One shared repair must leave room for the TypeScript finding. */
it("keeps a TypeScript finding visible after twenty files share one setup failure", () => {
  const root = makeEditedGruffContractProject(
    v2GruffEnvelope({
      findings: [v2GruffFinding("quality.example", "file", 1, 1)],
    }),
    { capabilities: V2_GRUFF_CAPABILITIES },
  );
  const paths = Array.from(
    { length: 20 },
    (_, index) => `src/check-${index}.py`,
  );
  for (const path of paths) writeFileSync(join(root, path), "answer = 42\n");
  const reply = evaluate(root, {
    tool_name: "Edit",
    tool_input: { paths: [...paths, "src/sample.ts"] },
  });
  const delivery = adaptHookResultForProvider(reply, "claude", "post-tool");
  assert.equal(delivery.state, "adapted");
  const text = JSON.parse(delivery.stdout).hookSpecificOutput.additionalContext;
  assert.equal(reply.outcome, "unavailable");
  assert.deepEqual(reply.coverage, {
    status: "partial",
    attemptedUnits: 21,
    completedUnits: 1,
    skippedUnits: 20,
  });
  assert.deepEqual(
    reply.findings.map((row) => row.code),
    ["analyzer-config-missing", "quality.example"],
  );
  assert.equal(reply.findings[0].target, paths[0]);
  assert.equal(reply.findings[1].target, "src/sample.ts");
  assert.equal(reply.summary, undefined);
  assert.match(text, /20 files unchecked/u);
  assert.equal(text.split("Add .gruff-py.yaml").length, 2);
  assert.match(text, /quality\.example.*src\/sample\.ts/u);
  assert.ok(!text.includes(root));
  assert.doesNotMatch(text, /omitted/u);
});

it("distinguishes an unreadable edit from an empty file and keeps readable findings", (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0)
    return t.skip("mode 000 cannot reliably deny reads on this host");
  const root = makeEditedGruffContractProject(FINDING_GRUFF_CONTRACT_ENVELOPE);
  initGit(root);
  const path = "src/unreadable.ts";
  const file = join(root, path);
  const edit = { tool_name: "Edit", tool_input: { file_path: path } };
  writeFileSync(file, "");
  const empty = evaluate(root, edit);
  assert.equal(empty.outcome, "advisory");
  assert.equal(empty.findings[0].code, "analysis-not-applicable");

  writeFileSync(file, "export const count = 1;\n");
  chmodSync(file, 0);
  assert.throws(() => readFileSync(file), { code: "EACCES" });
  const denied = evaluate(root, edit);
  assert.equal(denied.outcome, "incomplete");
  assert.equal(denied.reasonCode, "coverage-incomplete");
  assert.deepEqual(denied.coverage, {
    status: "none",
    attemptedUnits: 1,
    completedUnits: 0,
    skippedUnits: 1,
  });
  assert.equal(denied.findings[0].code, "edited-file-unreadable");
  assert.equal(denied.findings[0].target, path);
  assert.match(denied.findings[0].message, /could not read/iu);

  const mixed = evaluate(root, {
    tool_name: "apply_patch",
    tool_input: {
      patch: `*** Begin Patch\n*** Update File: src/sample.ts\n*** Update File: ${path}\n*** End Patch`,
    },
  });
  assert.equal(mixed.outcome, "incomplete");
  assert.deepEqual(mixed.coverage, {
    status: "partial",
    attemptedUnits: 2,
    completedUnits: 1,
    skippedUnits: 1,
  });
  assert.deepEqual(mixed.findings[0], denied.findings[0]);
  assert.ok(mixed.findings.some((row) => row.code === "size.file-length"));

  const direct = runHook(root, edit, "/usr/bin:/bin");
  assert.equal(direct.status, 0);
  assert.match(String(direct.stderr), /src\/unreadable\.ts.*could not read/iu);
});

it("retains a missing-file advisory without a session after twenty Python paths", () => {
  const root = makeEditedGruffContractProject(v2GruffEnvelope());
  const paths = Array.from(
    { length: 20 },
    (_, index) => `hook-recheck-${index}.py`,
  );
  const reply = evaluate(root, {
    tool_name: "Edit",
    tool_input: { paths: [...paths, "z-hook-recheck.ts"] },
  });
  assert.equal(reply.coverage.skippedUnits, 21);
  assert.equal(reply.findings.length, 2);
  assert.equal(reply.findings[1].code, "analysis-not-applicable");
  assert.equal(reply.findings[1].target, "z-hook-recheck.ts");
  assert.equal(reply.summary, undefined);
});

/** The fixture writes two owner configs and conflicting Go configs for one owner. Repairs must stay separate by owner and language. */
it("keeps separate owners, failure codes and language repairs in the same reply", () => {
  const root = makeRoot();
  for (const folder of ["one", "two"]) {
    mkdirSync(join(root, folder, ".goat-flow"), { recursive: true });
    writeFileSync(join(root, folder, ".goat-flow/config.yaml"), "{}");
  }
  writeFileSync(join(root, "one/.gruff-go.yaml"), "rules: {}\n");
  writeFileSync(join(root, "one/.gruff-go.yml"), "rules: {}\n");
  const paths = [
    "one/a.py",
    "two/b.py",
    "one/c.php",
    "one/d.go",
    "one/e.py",
    "two/f.py",
  ];
  const reply = evaluate(root, { tool_name: "Edit", tool_input: { paths } });
  assert.equal(reply.coverage.skippedUnits, paths.length);
  assert.equal(reply.findings.length, 4);
  const [first, php, go, second] = reply.findings;
  assert.match(first.message, /2 files unchecked.*one.*Add .*gruff-py/u);
  assert.match(second.message, /2 files unchecked.*two.*Add .*gruff-py/u);
  assert.match(php.message, /Add \.gruff-php\.yaml/u);
  assert.equal(go.code, "analyzer-config-ambiguous");
  assert.ok(!JSON.stringify(reply.findings).includes(root));
});

it("keeps one session repair identity when the number of unchecked files changes", () => {
  const root = makeRoot();
  writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
  /** Submit new paths in the same session so the hook can reuse the first repair marker. */
  const edit = (paths: string[]) =>
    evaluate(
      root,
      { session_id: "same-repair", tool_name: "Edit", tool_input: { paths } },
      { GRUFF_PY_BIN: join(root, "absent") },
    );
  const first = edit(["one.py", "two.py"]);
  const repeat = edit(["a.py", "b.py", "c.py"]);
  assert.equal(first.findings.length, 1);
  assert.match(first.findings[0].message, /2 files unchecked.*GRUFF_PY_BIN/u);
  assert.equal(repeat.findings.length, 1);
  assert.equal(repeat.findings[0].target, "a.py");
  assert.match(
    repeat.findings[0].message,
    /3 files unchecked.*already reported/u,
  );
  assert.doesNotMatch(repeat.findings[0].message, /GRUFF_PY_BIN/u);
  assert.equal(repeat.coverage.skippedUnits, 3);
  assert.equal(repeat.coverage.status, "none");
  assert.equal(repeat.summary, undefined);
  assert.match(edit(["six.py"]).findings[0].message, /already reported/u);
});

// The fixture writes 20 findings and two Python config roots, so the capped batch reply cuts the second root's setup failure.
// A later edit to that root must still explain its setup failure in full.
it("explains a setup failure in full when an earlier reply omitted it at the finding cap", () => {
  const finding = v2GruffFinding("quality.rule", "file", 1, 1);
  const root = makeEditedGruffContractProject(
    v2GruffEnvelope({ findings: Array(20).fill(finding) }),
    { capabilities: V2_GRUFF_CAPABILITIES },
  );
  for (const folder of ["one", "two"]) {
    mkdirSync(join(root, folder, ".goat-flow"), { recursive: true });
    writeFileSync(join(root, folder, ".goat-flow/config.yaml"), "{}");
    writeFileSync(join(root, folder, "sample.py"), "value = 1\n");
  }
  const session = { session_id: "capped", tool_name: "Edit" };
  const batch = evaluate(root, {
    ...session,
    tool_input: {
      paths: [
        "src/sample.ts",
        "one/sample.py",
        "two/sample.py",
        "two/another.py",
      ],
    },
  });
  assert.equal(batch.findings.length, 20);
  assert.equal(batch.summary?.detectedFindings, 22);
  assert.equal(batch.summary?.envelopeOmittedFindings, 2);
  assert.equal(batch.coverage.skippedUnits, 3);
  assert.equal(batch.findings[0].target, "one/sample.py");
  assert.ok(!batch.findings.some((row) => row.target.startsWith("two/")));
  const next = evaluate(root, {
    ...session,
    tool_input: { paths: ["two/sample.py", "two/another.py"] },
  });
  assert.equal(next.findings.length, 1);
  assert.match(next.findings[0].message, /2 files unchecked/u);
  assert.match(next.findings[0].message, /Add \.gruff-py\.yaml/u);
});

it("names the explicit binary setting that failed without using a discoverable fallback", () => {
  for (const source of ["env", "config"]) {
    const root = makeEditedGruffContractProject(v2GruffEnvelope());
    const missing = "tools/missing-gruff";
    if (source === "config") configureBinary(root, missing);
    const reply = evaluate(root, sampleGruffEditPayload(), {
      GRUFF_TS_BIN: source === "env" ? join(root, missing) : "",
    });
    assert.equal(reply.outcome, "unavailable");
    assert.equal(reply.findings[0].code, "analyzer-binary-missing");
    assert.match(
      reply.findings[0].message,
      source === "env"
        ? /GRUFF_TS_BIN/u
        : /hooks\.gruff-code-quality\.binaries\.ts/u,
    );
    assert.match(reply.findings[0].message, /executable/iu);
  }
});

it("explains the containment rule for an invalid configured analyzer path", () => {
  const root = makeEditedGruffContractProject(v2GruffEnvelope());
  configureBinary(root, "../outside");
  const reply = evaluate(root, sampleGruffEditPayload(), { GRUFF_TS_BIN: "" });
  assert.equal(reply.outcome, "unavailable");
  assert.match(
    reply.findings[0].code,
    /invalid-config-path|binary-path-invalid/u,
  );
  assert.match(
    reply.findings[0].message,
    /hooks\.gruff-code-quality\.binaries\.ts/u,
  );
  assert.match(reply.findings[0].message, /relative/iu);
  assert.match(reply.findings[0].message, /install|project|repository/iu);
});

it("limits analyzer stderr to three lines and gives the command to rerun it", () => {
  const root = makeEditedGruffContractProject("", {
    capabilities: V2_GRUFF_CAPABILITIES,
    exitStatus: 3,
    standardError: "could not read input\nframe 1\nframe 2\nframe 3\nframe 4",
  });
  const reply = evaluate(root);
  assert.equal(reply.outcome, "unavailable");
  const message = reply.findings[0].message;
  assert.match(message, /could not read input\nframe 1\nframe 2/u);
  assert.doesNotMatch(message, /frame 3|frame 4/u);
  assert.match(message, /gruff-ts[^\r\n]* hook --format json src\/sample.ts/u);
});

it("delivers the retry command to Claude for a long fatal diagnostic", () => {
  const root = makeEditedGruffContractProject(
    v2GruffEnvelope({
      diagnostics: [
        { type: "execution", severity: "fatal", message: "診".repeat(23_000) },
      ],
    }),
    { capabilities: V2_GRUFF_CAPABILITIES, exitStatus: 2 },
  );
  const raw = runMigratedHook(root, sampleGruffEditPayload(), "/usr/bin:/bin");
  assert.equal(raw.status, 0, raw.stderr);
  const decoded = decodeHookResultOutput(raw.stdout);
  assert.equal(decoded.state, "valid");
  assert.equal(decoded.result.findings[0].code, "analyzer-failed");
  assert.match(decoded.result.findings[0].message, /診…$/u);
  const delivery = adaptHookResultForProvider(
    decoded.result,
    "claude",
    "post-tool",
  );
  assert.equal(delivery.state, "adapted");
  assert.match(
    JSON.parse(delivery.stdout).hookSpecificOutput.additionalContext,
    /gruff-ts[^\r\n]* hook --format json src\/sample.ts/u,
  );
});

// The fixture writes 20 edited files whose failures each fit alone. Their combined JSON must survive the launcher before Claude can show a retry.
it("delivers a batch of long analyzer failures with its coverage and retry command", () => {
  const root = makeEditedGruffContractProject(
    v2GruffEnvelope({
      diagnostics: [
        { type: "execution", severity: "fatal", message: "x".repeat(14_000) },
      ],
    }),
    { capabilities: V2_GRUFF_CAPABILITIES, exitStatus: 2 },
  );
  const paths = Array.from({ length: 20 }, (_, index) => `src/file${index}.ts`);
  for (const path of paths)
    writeFileSync(join(root, path), "export const n = 1;\n");
  const raw = runMigratedHook(
    root,
    { tool_name: "Edit", tool_input: { paths } },
    "/usr/bin:/bin",
  );
  assert.equal(raw.status, 0, raw.stderr);
  const decoded = decodeHookResultOutput(raw.stdout);
  assert.equal(decoded.state, "valid", decoded.reason);
  assert.equal(decoded.result.outcome, "unavailable");
  assert.equal(decoded.result.coverage.skippedUnits, 20);
  assert.equal(decoded.result.findings.length, 20);
  assert.deepEqual(decoded.result.summary, {
    detectedFindings: 20,
    envelopeOmittedFindings: 0,
    presentationOmittedFindings: 0,
    areDetailsShortened: true,
  });
  const delivery = adaptHookResultForProvider(
    decoded.result,
    "claude",
    "post-tool",
  );
  assert.equal(delivery.state, "adapted");
  assert.match(
    JSON.parse(delivery.stdout).hookSpecificOutput.additionalContext,
    /gruff-ts[^\r\n]* hook --format json src\/file0.ts/u,
  );
});

it("places the reason for partial coverage before twenty findings from an earlier file", () => {
  const findings = Array.from({ length: 20 }, (_, index) =>
    v2GruffFinding("quality.rule-" + index, "file", 1, 1),
  );
  const root = makeEditedGruffContractProject(v2GruffEnvelope({ findings }), {
    capabilities: V2_GRUFF_CAPABILITIES,
  });
  writeFileSync(join(root, "src/unchecked.py"), "value = 1\n");
  const reply = evaluate(root, {
    tool_name: "Edit",
    tool_input: { paths: ["src/sample.ts", "src/unchecked.py"] },
  });
  assert.equal(reply.outcome, "unavailable");
  assert.equal(reply.coverage.status, "partial");
  assert.equal(reply.coverage.completedUnits, 1);
  assert.equal(reply.findings[0].code, "analyzer-config-missing");
  assert.equal(reply.findings.length, 20);
  assert.equal(reply.summary?.envelopeOmittedFindings, 1);
});

// Writes Python and PHP files beside a configured TypeScript file to check that suppressing one notice leaves other feedback intact.
it("explains a missing config once per session and keeps checking configured languages", () => {
  const root = makeEditedGruffContractProject(SIZE_WARNING_ENVELOPE);
  for (const path of ["one.py", "src/two.py", "three.php"])
    writeFileSync(join(root, path), "x\n");
  // Reuse the project so a later edit can see the first notice. Without a session ID each edit must show the full notice.
  const edit = (paths: string[], session?: string) =>
    evaluate(root, {
      session_id: session,
      tool_name: "Edit",
      tool_input: { paths },
    });
  const first = edit(["one.py"], "one");
  assert.equal(first.outcome, "unavailable");
  assert.equal(first.coverage.skippedUnits, 1);
  assert.match(first.findings[0].message, /Add \.gruff-py\.yaml/u);
  // The folder switch would also stop the TypeScript checks there.
  assert.doesNotMatch(first.findings[0].message, /enabled/u);

  const repeat = edit(["src/two.py"], "one");
  assert.equal(repeat.outcome, "pass");
  assert.deepEqual(repeat.findings, []);
  assert.equal(repeat.coverage.attemptedUnits, 0);
  const mixed = edit(["one.py", "src/sample.ts"], "one");
  assert.equal(mixed.outcome, "advisory");
  assert.deepEqual(
    mixed.findings.map((finding) => finding.code),
    ["size.file-length"],
  );

  assert.match(edit(["three.php"], "one").findings[0].message, /gruff-php/u);
  // Another session, or an edit without a session id, still gets the whole notice.
  for (const session of ["two", undefined, undefined])
    assert.equal(
      edit(["one.py"], session).findings[0].message,
      first.findings[0].message,
    );
});

/** Starts a Node child with GRUFF_TS_BIN cleared and returns its Windows discovery result. */
function discoverOnWindows(root: string): {
  command: { path: string } | null;
  reason: string;
} {
  const module = new URL(
    "../../workflow/hooks/gruff/analyzer.mjs",
    import.meta.url,
  );
  const program = `import {discoverAnalyzer} from ${JSON.stringify(module.href)}; const root=process.argv[1]; console.log(JSON.stringify(discoverAnalyzer(root,root,root,"gruff-ts","win32")));`;
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", program, root],
    { encoding: "utf8", env: { ...process.env, GRUFF_TS_BIN: "" } },
  );
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

for (const contractVersion of ["gruff.hook.v1", "gruff.hook.v2"]) {
  // Both languages share one command and config root. The TypeScript edit sorts first and identifies the analyzer.
  it(`rejects a cached TypeScript analyzer before scanning Python with ${contractVersion}`, () => {
    const root = makeRoot();
    const selected = "tools/shared.mjs";
    mkdirSync(join(root, "tools"));
    mkdirSync(join(root, ".goat-flow"));
    writeFileSync(
      join(root, ".goat-flow/config.yaml"),
      JSON.stringify({
        hooks: {
          "gruff-code-quality": { binaries: { ts: selected, py: selected } },
        },
      }),
    );
    writeFileSync(join(root, ".gruff-ts.yaml"), "rules: {}\n");
    writeFileSync(join(root, ".gruff-py.yaml"), "rules: {}\n");
    writeFileSync(join(root, "a.ts"), "const value = 1;\n");
    writeFileSync(join(root, "z.py"), "value = 1\n");
    const analyzer = { name: "gruff-ts", version: "0.5.0" };
    const clean =
      contractVersion === "gruff.hook.v1"
        ? CLEAN_GRUFF_CONTRACT_ENVELOPE
        : v2GruffEnvelope();
    writeFileSync(
      join(root, selected),
      `
import { appendFileSync } from "node:fs";
const probe = process.argv.includes("--capabilities");
const file = process.argv.at(-1);
appendFileSync("calls.log", (probe ? "probe" : file) + "\\n");
const reply = ${clean};
if (reply.run) {
  reply.run.paths = [file];
  reply.run.analysedFiles = file.endsWith(".py") ? 0 : 1;
}
console.log(JSON.stringify(probe ? ${JSON.stringify({ contractVersion, analyzer, flags: {} })} : reply));
`,
    );
    chmodSync(join(root, selected), 0o755);

    const result = evaluate(
      root,
      {
        tool_name: "multi_replace_file_content",
        tool_input: { edits: [{ file_path: "a.ts" }, { file_path: "z.py" }] },
      },
      { GRUFF_TS_BIN: "", GRUFF_PY_BIN: "" },
    );
    assert.equal(result.outcome, "unavailable", JSON.stringify(result));
    assert.equal(result.reasonCode, "hook-unavailable", JSON.stringify(result));
    assert.deepEqual(result.coverage, {
      status: "partial",
      attemptedUnits: 2,
      completedUnits: 1,
      skippedUnits: 1,
    });
    assert.equal(result.findings.length, 1);
    const [finding] = result.findings;
    assert.equal(finding.target, "z.py");
    assert.equal(finding.code, "analyzer-language-mismatch");
    for (const detail of [
      "gruff-ts",
      "gruff-py",
      analyzer.version,
      join(root, selected),
      "hooks.gruff-code-quality.binaries.py",
    ])
      assert.ok(finding.message.includes(detail), finding.message);
    assert.equal(
      readFileSync(join(root, "calls.log"), "utf8"),
      // The v1 scan reply has no name, so the hook asks once.
      contractVersion === "gruff.hook.v1" ? "a.ts\nprobe\n" : "a.ts\n",
    );
  });
}

// Fixture purpose: writes both launchers and an npm shim. The hook must honour the owner's explicit path before considering a fallback.
it("honours an explicit legacy shell path and resolves the public npm shim after migration", () => {
  const root = makeEditedGruffContractProject(CLEAN_GRUFF_CONTRACT_ENVELOPE);
  const packagePath = "node_modules/@blundergoat/gruff-ts";
  const legacy = packagePath + "/bin/gruff-ts";
  const publicBin = "node_modules/.bin/gruff-ts";
  mkdirSync(join(root, packagePath, "bin"), { recursive: true });
  writeFileSync(
    join(root, packagePath, "package.json"),
    JSON.stringify({
      name: "@blundergoat/gruff-ts",
      bin: { "gruff-ts": "bin/gruff-ts.mjs" },
    }),
  );
  copyFileSync(join(root, publicBin), join(root, legacy + ".mjs"));
  writeFileSync(
    join(root, legacy),
    "#!/bin/sh\necho explicit-shell >&2\nexit 9\n",
  );
  chmodSync(join(root, legacy), 0o755);
  const shim = join(root, publicBin + ".cmd");
  writeFileSync(
    shim,
    '@node.exe "%dp0%\\..\\@blundergoat\\gruff-ts\\bin\\gruff-ts.mjs" %*\r\n',
  );
  chmodSync(shim, 0o755);

  configureBinary(root, legacy);
  assert.equal(discoverOnWindows(root).reason, "unsupported-wrapper");
  const result = evaluate(root, sampleGruffEditPayload(), { GRUFF_TS_BIN: "" });
  assert.equal(result.outcome, "unavailable");
  const [finding] = result.findings;
  if (process.platform === "win32") {
    assert.equal(finding.code, "analyzer-wrapper-unsupported");
    assert.ok(finding.message.includes("hooks.gruff-code-quality.binaries.ts"));
    assert.ok(finding.message.includes(publicBin));
  } else {
    assert.match(finding.message, /explicit-shell/u);
  }

  // npm also writes an extensionless shell shim beside the Windows command.
  writeFileSync(join(root, publicBin), "#!/bin/sh\nexit 9\n");
  configureBinary(root, publicBin);
  assert.equal(discoverOnWindows(root).command?.path, shim);
  if (process.platform === "win32")
    assert.equal(
      evaluate(root, sampleGruffEditPayload(), { GRUFF_TS_BIN: "" }).outcome,
      "pass",
    );
});

it("resolves a configured Windows executable suffix within its owning install", () => {
  const root = makeRoot();
  configureBinary(root, "tools/gruff");
  mkdirSync(join(root, "tools"));
  const executable = join(root, "tools/gruff.exe");
  writeFileSync(executable, "fixture");
  chmodSync(executable, 0o755);
  assert.equal(discoverOnWindows(root).command?.path, executable);
  configureBinary(root, "../outside");
  assert.equal(discoverOnWindows(root).reason, "invalid-config-path");
});

it(
  "checks the physical target after adding the Windows executable suffix",
  symlinkTestOptions(),
  () => {
    const root = makeRoot();
    const outside = join(makeRoot(), "outside.exe");
    writeFileSync(outside, "fixture");
    chmodSync(outside, 0o755);
    configureBinary(root, "gruff");
    symlinkSync(outside, join(root, "gruff.exe"));
    assert.equal(discoverOnWindows(root).reason, "outside");
  },
);

// The fixture writes two config roots that share a session.
// The project events directory also holds an old setup marker, which must be pruned, and an unrelated health marker, which must stay.
it("scopes setup notices to the config root and failure code, and prunes only old setup markers", () => {
  const root = makeRoot();
  const events = join(root, ".goat-flow/logs/events");
  mkdirSync(events, { recursive: true });
  const stale = join(events, ".gruff-hook-setup." + "a".repeat(64));
  const health = join(events, ".gruff-hook-health.123");
  for (const file of [stale, health]) {
    writeFileSync(file, "");
    utimesSync(file, new Date(0), new Date(0));
  }
  for (const dir of ["one", "two"]) {
    mkdirSync(join(root, dir, ".goat-flow"), { recursive: true });
    writeFileSync(join(root, dir, ".goat-flow/config.yaml"), "{}");
    writeFileSync(join(root, dir, "source.ts"), "const a = 1;\n");
    const event = {
      session_id: "shared",
      tool_name: "Edit",
      tool_input: { file_path: dir + "/source.ts" },
    };
    assert.match(
      evaluate(root, event).findings[0].message,
      /Add \.gruff-ts\.yaml/u,
      dir,
    );
    writeFileSync(join(root, dir, ".gruff-ts.yaml"), "rules: {}\n");
    assert.match(
      evaluate(root, event, { GRUFF_TS_BIN: join(root, "absent") }).findings[0]
        .message,
      /GRUFF_TS_BIN/u,
      dir,
    );
  }
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(health), true);
  assert.equal(
    readdirSync(events).filter((name) => name.startsWith(".gruff-hook-setup."))
      .length,
    4,
  );
});
