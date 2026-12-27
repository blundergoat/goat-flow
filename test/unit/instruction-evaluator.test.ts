/** Exercise the score contract separately from dashboard transport and presentation. */
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  evaluateInstructions,
  scoreInstructions,
} from "../../src/cli/quality/instruction-evaluator.js";
import { symlinkTestOptions } from "../helpers/symlink-capability.js";

type Evidence = Parameters<typeof scoreInstructions>[0][number];
const categories = [
  "accuracy",
  "permissions",
  "actionability",
  "verification",
  "context",
  "discoverability",
] as const;

/** Model percentages with 100 checks per category and a single unverified check for null. */
function vector(file: Evidence["file"], points: (number | null)[]): Evidence {
  const checks = points.flatMap((score, i) => {
    const category = categories[i]!;
    return Array.from(
      { length: score === null ? 1 : 100 },
      (_, index): Evidence["checks"][number] => ({
        id: category + index,
        name: category,
        category,
        evidence: "arithmetic fixture",
        outcome:
          score === null ? "unverified" : index < score ? "pass" : "fail",
      }),
    );
  });
  return {
    file,
    state: checks.length ? "readable" : "missing",
    lines: null,
    estimatedTokens: null,
    checks,
  };
}

/** Write a disposable project and register cleanup so each report reads only this test's files. */
function workspace(t: TestContext, agents: string) {
  const root = mkdtempSync(join(tmpdir(), "goat-instruction-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, ".goat-flow"));
  /** Writes a file under the temporary root for the next evaluation. */
  const write = (file: string, text: string) =>
    writeFileSync(join(root, file), text);
  write("AGENTS.md", agents);
  return { root, write, report: () => evaluateInstructions(root) };
}

test("weights unrounded percentages and averages the two rounded v2 file scores", () => {
  const result = scoreInstructions([
    vector("AGENTS.md", [92, 80, 92, 84, 80, 96]),
    vector("CLAUDE.md", [84, 64, 90, 80, 78, 100]),
  ]);
  assert.deepEqual(
    result.files.map((f) => f.score),
    [87, 81],
  );
  assert.equal(result.score, 84);
  assert.equal(
    result.categories.find((c) => c.id === "permissions")?.score,
    72,
  );
  assert.equal(result.incomplete, false);
  const fractions = vector("AGENTS.md", [100, 100]);
  fractions.checks = fractions.checks
    .slice(0, 3)
    .concat(fractions.checks.slice(-7));
  for (const index of [0, 1, 3, 4, 5, 6])
    fractions.checks[index]!.outcome = "fail";
  assert.equal(
    scoreInstructions([fractions]).score,
    Math.round(((25 * 100) / 3 + (20 * 300) / 7) / 45),
  );
});

test("preserves 72 with an absent peer and distinguishes failure from no denominator", () => {
  for (const [points, expected] of [
    [[50, 100], 72],
    [[0, 0], 0],
    [[null, null], null],
  ] as const) {
    const result = scoreInstructions([
      vector("AGENTS.md", [...points]),
      vector("CLAUDE.md", []),
    ]);
    assert.deepEqual(
      result.files.map((f) => f.score),
      [expected, null],
    );
    assert.equal(result.score, expected);
    assert.equal(result.incomplete, true);
    assert.deepEqual(
      result.contributors,
      expected === null ? [] : ["AGENTS.md"],
    );
    assert.equal(result.categories[0]?.score, points[0]);
  }
});

test("counts distinct literal references once and a script removal changes only its evidence and aggregates", (t) => {
  const { write, report } = workspace(
    t,
    [
      "Run `npm run verify` twice. Run npm run verify.",
      "npm run check:fast",
      "npm run $TASK",
      "npm run build-${TARGET}",
      "Example: npm run stale",
      "Example:",
      "```sh",
      "npm run old",
      "```",
      "[Guide](guide.md) [again](./guide.md#overview) [offsite](https://example.invalid/guide.md)",
      "## Examples",
      "npm run example",
      "[sample](missing.md)",
    ].join("\n"),
  );
  write("guide.md", "# Guide");
  write(
    "package.json",
    JSON.stringify({ scripts: { verify: "exit 1", "check:fast": "exit 2" } }),
  );
  const before = report();
  assert.deepEqual(before.findings, []);
  write(
    "package.json",
    JSON.stringify({ scripts: { "check:fast": "exit 2" } }),
  );
  const after = report();
  assert.equal(after.findings.length, 1);
  assert.equal(after.findings[0]?.kind, "stale");
  assert.ok(after.score !== null && before.score !== null);
  assert.ok(after.score < before.score);
  const [accuracy, ...other] = after.files[0]!.categories;
  assert.equal(accuracy?.assessed, 2);
  assert.equal(accuracy?.score, 50);
  assert.equal(other.at(-1)?.assessed, 1);
  assert.deepEqual(other, before.files[0]?.categories.slice(1));
  assert.deepEqual(
    accuracy?.checks[1],
    before.files[0]?.categories[0]?.checks[1],
  );
  assert.equal(
    accuracy?.checks[0]?.id,
    before.files[0]?.categories[0]?.checks[0]?.id,
  );
});

test("ranks matching permission decisions ahead of stale links and unfinished steps without a score penalty", (t) => {
  const { write, report } = workspace(
    t,
    [
      "Ask before editing anything under src/server/.",
      "Never push.",
      "## Workflow",
      "1. Run tests",
      "2. TBD",
      "3. Quality",
      "If tests fail, stop.",
      "Never skip tests.",
      "[Guide](gone.md)",
    ].join("\n"),
  );
  write(
    "CLAUDE.md",
    "You may edit route handlers in src/client/ without approval.\nNever push.",
  );
  const distinct = report();
  assert.deepEqual(
    distinct.findings.map((f) => f.kind),
    ["stale", "cleanup"],
  );
  write(
    "CLAUDE.md",
    "You may edit route handlers in src/server/ without approval.\nNever push.",
  );
  const conflict = report();
  assert.equal(conflict.score, distinct.score);
  assert.deepEqual(
    conflict.findings.map((f) => f.kind),
    ["decision", "stale", "cleanup"],
  );
  assert.match(conflict.findings[0]!.anchor, /AGENTS\.md.*CLAUDE\.md/);
  assert.deepEqual(
    conflict.files[0]!.categories.map((c) => c.assessed),
    [0, 2, 2, 3, 2, 1],
  );
  assert.equal(conflict.files[0]!.categories[2]?.score, 50);
  assert.equal(conflict.incomplete, true);
});

test("does not credit a prohibited approval request or an optional or forbidden check", (t) => {
  const { report } = workspace(
    t,
    "Do not ask before editing files.\nNever run tests.\nYou may run checks.",
  );
  const checks = report().files[0]?.categories.flatMap((c) => c.checks);
  assert.equal(
    checks?.find((c) => c.id === "permissions.approval")?.outcome,
    "unverified",
  );
  assert.equal(
    checks?.find((c) => c.id === "verification.required")?.outcome,
    "unverified",
  );
  assert.equal(
    checks?.find((c) => c.id === "permissions.prohibition")?.outcome,
    "pass",
  );
});

test("uses the same UTF-8 snapshot and labels partial defaults without trusting invalid limits", (t) => {
  const { write, report } = workspace(t, "ü🙂\r\nsecond\n");
  write(".goat-flow/config.yaml", "line-limits: {target: 1}");
  const first = report().files[0]!;
  assert.equal(first.lines, 2);
  assert.equal(first.estimatedTokens, 4);
  const context = first.categories[4]!;
  assert.equal(context.score, 50);
  assert.match(context.checks[0]!.evidence, /configured target of 1/);
  assert.match(context.checks[1]!.evidence, /default limit/);
  write(".goat-flow/config.yaml", "line-limits: {target: 1, limit: 2}");
  assert.equal(report().files[0]?.categories[4]?.score, 50);
  for (const yaml of [
    "line-limits: [",
    "line-limits: {limit: 1}",
    "line-limits: {target: 2.5}",
  ]) {
    write(".goat-flow/config.yaml", yaml);
    assert.equal(report().score, null);
  }
  write("CLAUDE.md", "  \n");
  assert.equal(report().files[1]?.state, "blank");
  assert.equal(report().findings[0]?.kind, "coverage");
});

test("reports rejected reads and unsafe references without scoring the uncertainty", (t) => {
  const { root, write, report } = workspace(
    t,
    "npm run verify\n[unsafe](../guide.md) [linked](link.md)",
  );
  write("package.json", "{invalid");
  // A junction exercises the same link rejection on Windows hosts without file-symlink privileges.
  const linkType =
    process.platform === "win32" && symlinkTestOptions().skip
      ? "junction"
      : "file";
  const target = join(root, "missing");
  symlinkSync(target, join(root, "link.md"), linkType);
  symlinkSync(target, join(root, ".goat-flow/config.yaml"), linkType);
  write("CLAUDE.md", "a".repeat(256 * 1024 + 1));
  const result = report();
  assert.equal(result.score, null);
  assert.deepEqual(
    result.files.map((f) => f.state),
    ["readable", "unavailable"],
  );
  assert.deepEqual(
    result.findings.map((f) => f.kind),
    ["coverage"],
  );
  assert.ok(
    result.files[0]?.categories
      .flatMap((c) => c.checks)
      .every((c) => ["unverified", "inapplicable"].includes(c.outcome)),
  );
});

test("compares approval conditions separately from the action and target", (t) => {
  const { write, report } = workspace(t, "Never push.");
  const mayEdit = "You may edit private/path/ without approval.";
  const ask = "Ask before editing private/path/.";
  const conditional = "Never edit private/path/ without prior permission.";
  for (const [agents, claude, count] of [
    ["Never push.", "You may push without approval.", 1],
    ["You must ask before editing private/path/.", mayEdit, 1],
    ["Approval is required before editing private/path/.", mayEdit, 1],
    ["Before editing private/path/, ask and wait for approval.", mayEdit, 1],
    ["Never edit src/optional/.", "You may edit src/optional/.", 1],
    [ask, conditional, 0],
    [conditional, "Never edit private/path/.", 1],
    [conditional, mayEdit, 1],
    [ask, "You may edit another/path/ without approval.", 0],
  ] as const) {
    write("AGENTS.md", agents);
    write("CLAUDE.md", claude);
    const result = report();
    assert.equal(
      result.findings.filter((f) => f.kind === "decision").length,
      count,
      agents,
    );
    assert.doesNotMatch(JSON.stringify(result), /private\/path/);
  }
});

test("shell comments cannot start or end Markdown sections", (t) => {
  const { write, report } = workspace(
    t,
    [
      "```bash",
      "# Example: one test",
      "npm run test:one",
      "```",
      "## Policy",
      "Never edit src/.",
      "## Workflow",
      "1. Read docs",
      "```sh",
      "# setup",
      "```",
      "2. TBD",
      "## Examples",
      "```bash",
      "# build docs",
      "npm run old-docs",
      "```",
    ].join("\n"),
  );
  write("CLAUDE.md", "You may edit src/ without approval.");
  write("package.json", JSON.stringify({ scripts: { "test:one": "test" } }));
  const result = report();
  assert.deepEqual(
    result.findings.map((f) => f.kind),
    ["decision", "cleanup"],
  );
  const [accuracy, , steps] = result.files[0]!.categories;
  assert.equal(accuracy?.assessed, 1);
  assert.equal(steps?.score, 50);
});

test("skips indented examples across blank lines and resumes with real commands", (t) => {
  const { write, report } = workspace(
    t,
    "For example:\n\n    npm run demo\n\t[Guide](sample.md)\n\nnpm run build",
  );
  write("package.json", JSON.stringify({ scripts: { build: "build" } }));
  const result = report();
  assert.deepEqual(result.findings, []);
  assert.equal(result.files[0]?.categories[0]?.assessed, 1);
});

test("optional checks and negated responses cannot raise verification scores", (t) => {
  const { write, report } = workspace(t, "");
  for (const rule of [
    "Optional: Run tests.",
    "Run tests only if requested.",
    "If tests fail, do not stop.",
    "Do not stop on failure.",
    "When tests fail, never retry.",
  ]) {
    write("AGENTS.md", rule + "\n[Guide](missing.md)");
    const result = report();
    assert.equal(result.files[0]?.categories[3]?.assessed, 0, rule);
    assert.equal(result.score, 60);
  }
  write(
    "AGENTS.md",
    "Verification: Run npm run optional:check. If tests fail, do not retry. On failure: report the error. If you skip tests: explain why.",
  );
  assert.equal(report().files[0]?.categories[3]?.assessed, 3);
});

test("checks root scripts with sentence punctuation and ignores npm package selectors before deduplication", (t) => {
  const { write, report } = workspace(
    t,
    [
      "- npm run lint: checks style",
      "- npm run lint:check",
      "npm run build --workspace=client",
      "npm run docs --workspace client",
      "npm run other --workspaces",
      "npm run test -w ui",
      "npm run setup --prefix packages/client",
      "npm run build. Use --workspace=client for other commands.",
      "npm run local -- --workspace=client",
    ].join("\n"),
  );
  write(
    "package.json",
    JSON.stringify({
      scripts: { lint: "lint", "lint:check": "check", local: "local" },
    }),
  );
  const result = report();
  assert.deepEqual(
    result.files[0]?.categories[0]?.checks.map((c) => c.outcome),
    ["pass", "pass", "fail", "pass"],
  );
  assert.deepEqual(
    result.findings.map((f) => f.anchor),
    ["npm run reference 8"],
  );
});

test("a valid package with no scripts has no matches, malformed maps stay unverified", (t) => {
  const { write, report } = workspace(t, "npm run verify");
  for (const [pkg, outcome] of [
    [{ name: "project" }, "fail"],
    [{ scripts: {} }, "fail"],
    [{ scripts: null }, "unverified"],
    [[], "unverified"],
  ] as const) {
    write("package.json", JSON.stringify(pkg));
    assert.equal(report().files[0]?.categories[0]?.checks[0]?.outcome, outcome);
  }
});

test("anchors retain occurrence numbers when scripts and guides repeat", (t) => {
  const { write, report } = workspace(
    t,
    "npm run one\nnpm run one\nnpm run two\n[One](a.md) [Again](a.md) [Two](b.md)",
  );
  write("package.json", JSON.stringify({ scripts: { one: "one" } }));
  write("a.md", "# Guide");
  assert.deepEqual(
    report().findings.map((f) => f.anchor),
    ["npm run reference 3", "Markdown guide link reference 3"],
  );
});
