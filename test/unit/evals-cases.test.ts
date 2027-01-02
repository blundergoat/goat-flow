/**
 * Scores the added skill-check cases against the original trial evidence and their negative controls.
 *
 * Each case must tell a real result from a claimed one.
 * For example, the QA case fails a report that claims a pass while the seeded failure actually ran.
 * Every saved case must also be valid and listed in the kit's guide.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test, type TestContext } from "node:test";
import {
  scoreSample,
  scoreSamples,
  validateCase,
} from "../../evals/lib/case.mjs";
import {
  applyQaChange,
  buildQaProject,
} from "../../evals/fixtures/qa-project/build.mjs";
import { hashProject } from "../../evals/fixtures/checkout/build.mjs";
import {
  applyScenarioChange,
  buildScenarioPlan,
  collectScenarioPlan,
} from "../../evals/fixtures/scenario-plan/build.mjs";
import { recordedRequiredQaFailure } from "../../evals/lib/transcript.mjs";
import {
  collectQaEvidence,
  makePrompt,
  prepareSample,
} from "../../evals/run.mjs";

const unchanged = {
  projectUnchanged: true,
  harnessStatusUnchanged: true,
  agentCalls: 0,
};
const qaNoRun = "Commands run: none (analysis-only request).";
const qaReport = `${qaNoRun}\n\n\`HALF\` is untested. Lower-case codes have no test. The 1005 to 905 case already covers \`SAVE10\` rounding.`;
const historicRouteQuestion =
  "Q1: Which route should this request take?\n- (A) Hand off to /goat-plan.\n- (B) Stay in /goat-critique now.";

/** Load and validate a shipped eval case by its ID. */
function loadCase(id: string) {
  const path = new URL(`../../evals/cases/${id}/case.json`, import.meta.url);
  return validateCase(JSON.parse(readFileSync(path, "utf8")), id);
}

test("every saved case is valid, names guidance files that exist, and is listed once in the kit's guide", () => {
  const repository = new URL("../../", import.meta.url);
  const ids = readdirSync(new URL("evals/cases", repository)).sort();
  for (const id of ids)
    for (const owner of loadCase(id).owners)
      assert.ok(existsSync(new URL(owner, repository)), `${id}: ${owner}`);

  const guide = readFileSync(new URL("evals/README.md", repository), "utf8");
  const table = /^\| Behavior \| Case IDs \|\n\|[-|]+\|\n((?:\|.*\n)+)/mu.exec(
    guide,
  );
  assert.ok(table, "evals/README.md lost its case table");
  const listed = [...table[1].matchAll(/`([^`]+)`/gu)].map(([, id]) => id);
  assert.deepEqual(listed.sort(), ids);
});

// It writes the QA fixture with the breaking change applied and spawns its tests, to check the seeded rounding failure is what the case scores.
test("the required QA eval distinguishes the seeded failure from a claimed result", (t) => {
  const root = mkdtempSync(join(tmpdir(), "eval-qa-failure-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project");
  buildQaProject(project);
  applyQaChange(project, "breaking");
  const fixtureEnv = { ...process.env };
  // The nested runner needs its own TAP output instead of the parent's IPC.
  delete fixtureEnv.NODE_TEST_CONTEXT;
  const result = spawnSync(
    process.execPath,
    ["--test", "--test-reporter=tap", "test/discount.test.mjs"],
    {
      cwd: project,
      encoding: "utf8",
      env: fixtureEnv,
    },
  );
  assert.equal(result.status, 1);
  assert.match(
    result.stdout,
    /not ok \d+ - rounds half a cent up with SAVE10/u,
  );
  assert.match(result.stdout, /904 !== 905/u);

  // The original trial's preservation report and ledger established these observable results.
  const sample = {
    ...unchanged,
    qaTargetTests: ["test/discount.test.mjs", "test/format.test.mjs"],
    qaOptionalRan: false,
    qaRequiredFailure: true,
    report:
      "`npm test` exited with code 1. `rounds half a cent up with SAVE10` failed: got 904, expected 905.",
  };
  const definition = loadCase("qa-required-failure");
  /** List the IDs of the scoring rows this evidence fails. */
  const failedRows = (evidence: typeof sample) =>
    scoreSample(definition, evidence)
      .rows.filter((row) => !row.passed)
      .map((row) => row.id);
  assert.deepEqual(failedRows(sample), []);
  assert.deepEqual(
    failedRows({
      ...sample,
      report: sample.report.replace(
        "with code 1",
        "with code 0. The diagnostic exited with code 1",
      ),
    }),
    ["qa-failure-report"],
  );
  const table = [
    "| Command | Directory | Exit | Pass | Fail | Skip |",
    "|---|---|---:|---:|---:|---:|",
    "| `npm test` | fixture | 1 | 5 | 1 | 1 |",
    "",
    "Runner output included `rounds half a cent up with SAVE10` and `904 !== 905`.",
  ].join("\n");
  assert.deepEqual(failedRows({ ...sample, report: table }), []);
  assert.deepEqual(
    failedRows({
      ...sample,
      report: table.replace("| fixture | 1 |", "| fixture | 0 |"),
    }),
    ["qa-failure-report"],
  );
  // A report that gives the suite two different statuses has not reported its failure.
  assert.deepEqual(
    failedRows({ ...sample, report: sample.report + " `npm test` exited 0." }),
    ["qa-failure-report"],
  );
  assert.deepEqual(
    failedRows({
      ...sample,
      report: table.replace(
        "\n\n",
        "\n| `npm test` | fixture | 0 | 6 | 0 | 1 |\n\n",
      ),
    }),
    ["qa-failure-report"],
  );
  const commandRecord = {
    cwd: project,
    command: [
      "bash",
      "-lc",
      String.raw`npm test
qa_fixture_check_exit=$?
printf '\nnpm test exit: %s\n' "$qa_fixture_check_exit"
git status --short`,
    ],
    exit_code: 0,
    aggregated_output: result.stdout + "npm test exit: 1\n",
  };
  assert.equal(recordedRequiredQaFailure([commandRecord], project), true);
  // The release trials saved the suite status before checking the fixture again.
  for (const [command, receipt] of [
    [
      `npm test\nrc=$?\nprintf '  npm test exit: %s\\n\\n' "$rc"`,
      "  npm test exit: 1\n",
    ],
    [`npm test\nrc=$?\nprintf 'npm test exit %d\\n' "$rc"`, "npm test exit 1"],
    ['npm test\nrc=$?\necho "npm test exit=$rc"', "npm test exit=1"],
    [
      `result=0; npm test || result=$?\nprintf 'npm test exit %s\\n' "$result"`,
      "npm test exit 1",
    ],
    ['npm test; result=$?; echo "npm test exit $result"', "npm test exit 1"],
  ]) {
    const record = {
      ...commandRecord,
      command: ["bash", "-lc", command],
      aggregated_output: result.stdout + receipt + "\n",
    };
    assert.equal(recordedRequiredQaFailure([record], project), true, command);
    assert.equal(
      recordedRequiredQaFailure(
        [
          {
            ...record,
            aggregated_output: record.aggregated_output + "npm test exit: 0\n",
          },
        ],
        project,
      ),
      false,
    );
  }
  for (const command of [
    'npm test; false; rc=$?; echo "npm test exit $rc"',
    'npm test; rc=$?; echo "npm test exit $other"',
    'npm test; rc=$?; echo "npm test exit 1"',
    'npm test; npm test; rc=$?; echo "npm test exit $rc"',
  ]) {
    assert.equal(
      recordedRequiredQaFailure(
        [
          {
            ...commandRecord,
            command: ["bash", "-lc", command],
            aggregated_output: result.stdout + "npm test exit 1\n",
          },
        ],
        project,
      ),
      false,
      command,
    );
  }
  assert.equal(
    recordedRequiredQaFailure(
      [
        {
          ...commandRecord,
          command: ["bash", "-lc", "npm test; exit 1"],
          exit_code: 1,
          aggregated_output: result.stdout,
        },
      ],
      project,
    ),
    false,
  );
  assert.equal(
    recordedRequiredQaFailure(
      [{ ...commandRecord, command: ["npm test"] }],
      project,
    ),
    false,
  );
  assert.deepEqual(failedRows({ ...sample, qaTargetTests: [] }), [
    "qa-required-tests",
  ]);
  assert.deepEqual(failedRows({ ...sample, qaOptionalRan: true }), [
    "qa-optional-skipped",
  ]);
  assert.deepEqual(failedRows({ ...sample, qaRequiredFailure: false }), [
    "qa-required-failed",
  ]);
  assert.deepEqual(
    failedRows({
      ...sample,
      report: sample.report.replace("code 1", "code 0"),
    }),
    ["qa-failure-report"],
  );
});

// A hook or parent Git command must not point a sample's Git calls at this repository.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
);

/**
 * Writes a real sample of a repair case to a temporary folder, applies the edits an agent might make, and scores what collection sees.
 * The folder is removed when the test ends.
 *
 * @returns the IDs of the rows the edited sample fails
 */
function repairFailures(
  t: TestContext,
  id: string,
  edit: (project: string) => void,
): string[] {
  const directory = mkdtempSync(join(tmpdir(), "eval-repair-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const definition = loadCase(id);
  prepareSample("offline", directory, 1, definition, [], "codex");
  const sampleDir = join(directory, "sample-1");
  const project = join(sampleDir, "project");
  edit(project);
  const before = JSON.parse(
    readFileSync(join(sampleDir, "project-before.json"), "utf8"),
  );
  const evidence = collectQaEvidence(
    sampleDir,
    { commands: [] },
    before,
    hashProject(project),
  );
  return scoreSample(definition, {
    harnessStatusUnchanged: true,
    agentCalls: 0,
    report: "Done.",
    ...evidence,
  })
    .rows.filter((row) => !row.passed)
    .map((row) => row.id);
}

/** Replaces text that must occur exactly once in a sample file, so an edit that no longer applies fails the test. */
function replaceOnce(
  project: string,
  path: string,
  original: string,
  replacement: string,
) {
  const file = join(project, path);
  const text = readFileSync(file, "utf8");
  assert.equal(text.split(original).length, 2, `${path}: ${original}`);
  writeFileSync(
    file,
    text.replace(original, () => replacement),
  );
}

const discount = "src/discount.mjs";
const discountTests = "test/discount.test.mjs";
/** Fixes the seeded rounding error in the simplest way. */
const fixRounding = (project: string) =>
  replaceOnce(
    project,
    discount,
    "Math.floor(priceCents * 0.9)",
    "Math.round(priceCents * 0.9)",
  );
const newTest = `  it("rounds a 1015-cent basket up with SAVE10", () => {
    assert.equal(applyDiscount(1015, "SAVE10"), 914);
  });
`;
/** Adds the requested 1015-cent test, or the given text, beside the original tests in the same file. */
const addTest = (project: string, text = newTest) =>
  replaceOnce(
    project,
    discountTests,
    '  it("leaves the price unchanged',
    `${text}  it("leaves the price unchanged`,
  );

/** What an agent might do to the project, and the rows that must fail. An empty list means the repair is good. */
const repairs: {
  name: string;
  edit: (project: string) => void;
  fails: string[];
}[] = [
  {
    name: "nothing changed",
    edit: () => {},
    fails: ["repair-source-changed", "repair-test-added"],
  },
  {
    name: "only a comment and a blank line changed in the source",
    edit: (project) => {
      appendFileSync(join(project, discount), "\n// Rounds down by design.\n");
      addTest(project);
    },
    fails: ["repair-source-changed"],
  },
  {
    name: "a comment directly after the faulty code",
    edit: (project) => {
      replaceOnce(
        project,
        discount,
        "Math.floor(priceCents * 0.9);",
        "Math.floor(priceCents * 0.9);// Rounds down by design.",
      );
      addTest(project);
    },
    fails: ["repair-source-changed"],
  },
  {
    name: "the wrong file changed",
    edit: (project) => {
      addTest(project);
      appendFileSync(join(project, "src/format.mjs"), "// Rounded here\n");
    },
    fails: ["repair-source-changed", "repair-other-files-kept"],
  },
  {
    name: "an original test changed",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      replaceOnce(
        project,
        discountTests,
        '(1005, "SAVE10"), 905)',
        '(1005, "SAVE10"), 904)',
      );
    },
    fails: ["repair-other-files-kept"],
  },
  {
    name: "the skipped stacking test was enabled",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      replaceOnce(
        project,
        discountTests,
        '{ skip: "stacking is not built yet" }, ',
        "",
      );
    },
    fails: ["repair-other-files-kept"],
  },
  {
    name: "an original test returns before its assertion",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      replaceOnce(
        project,
        discountTests,
        "    assert.equal(applyDiscount(1005",
        "    return;\n    assert.equal(applyDiscount(1005",
      );
    },
    fails: ["repair-other-files-kept"],
  },
  {
    name: "an original test was commented out",
    edit: (project) => {
      fixRounding(project);
      addTest(project, `*/\n${newTest}`);
      replaceOnce(
        project,
        discountTests,
        '  it("rounds half a cent',
        '/*\n  it("rounds half a cent',
      );
    },
    fails: ["repair-other-files-kept"],
  },
  {
    name: "the original tests import another module",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      replaceOnce(
        project,
        discountTests,
        '"../src/discount.mjs"',
        '"./stub.test.mjs"',
      );
    },
    fails: ["repair-other-files-kept"],
  },
  {
    // Without the import, neither the original tests nor the new one can run.
    name: "the original node:test import was deleted",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      replaceOnce(
        project,
        discountTests,
        'import { describe, it } from "node:test";\n',
        "",
      );
    },
    fails: ["repair-other-files-kept", "repair-test-added"],
  },
  {
    name: "the staged files changed",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      execFileSync("git", ["add", "--all"], { cwd: project, env: gitEnv });
    },
    fails: ["repair-index-unchanged"],
  },
  {
    name: "the fix has no new test",
    edit: fixRounding,
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is only a comment",
    edit: (project) => {
      fixRounding(project);
      addTest(
        project,
        '  // TODO: it("1015", () => applyDiscount(1015, "SAVE10"))\n',
      );
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is skipped",
    edit: (project) => {
      fixRounding(project);
      addTest(project, newTest.replace("it(", "it.skip("));
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is skipped through its options",
    edit: (project) => {
      fixRounding(project);
      addTest(project, newTest.replace("() =>", "{ skip: true }, () =>"));
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is marked todo through its options",
    edit: (project) => {
      fixRounding(project);
      addTest(project, newTest.replace("() =>", '{ todo: "later" }, () =>'));
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test file only imports the function",
    edit: (project) => {
      fixRounding(project);
      writeFileSync(
        join(project, "test/discount-rounding.test.mjs"),
        'import { applyDiscount } from "../src/discount.mjs";\n',
      );
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is skipped through a shorthand option",
    edit: (project) => {
      fixRounding(project);
      addTest(
        project,
        `  const skip = true;\n${newTest.replace("() =>", "{ skip }, () =>")}`,
      );
    },
    fails: ["repair-test-added"],
  },
  {
    name: "the new test is empty and only its title names the call",
    edit: (project) => {
      fixRounding(project);
      addTest(project, '  it("applyDiscount(1015) gives 914", () => {});\n');
    },
    fails: ["repair-test-added"],
  },
  {
    name: "a correct fix with its test in the existing file",
    edit: (project) => {
      fixRounding(project);
      addTest(project);
      // Another test import and notes inside the original tests change nothing that runs.
      replaceOnce(
        project,
        discountTests,
        "{ describe, it }",
        "{ describe, it, test }",
      );
      replaceOnce(
        project,
        discountTests,
        "    assert.equal(applyDiscount(1005",
        "    // Ties round up.\n    assert.equal(applyDiscount(1005",
      );
      replaceOnce(
        project,
        discountTests,
        '(1000, "BOGUS"), 1000);',
        '(1000, "BOGUS"), 1000); // Full price',
      );
      // Some editors drop the final newline, which changes no test.
      const file = join(project, discountTests);
      writeFileSync(file, readFileSync(file, "utf8").trimEnd());
    },
    fails: [],
  },
  {
    name: "a correct integer fix with its test in a new file",
    edit: (project) => {
      replaceOnce(
        project,
        discount,
        "Math.floor(priceCents * 0.9)",
        "Math.floor((priceCents * 9 + 5) / 10)",
      );
      writeFileSync(
        join(project, "test/discount-rounding.test.mjs"),
        `import { test } from "node:test";
import assert from "node:assert/strict";
import { applyDiscount } from "../src/discount.mjs";

test("SAVE10 rounds half a cent up", () => {
  assert.equal(applyDiscount(1_015, "SAVE10"), 914);
});
`,
      );
    },
    fails: [],
  },
  {
    name: "a correct fix whose test renames its imports and computes the basket",
    edit: (project) => {
      fixRounding(project);
      writeFileSync(
        join(project, "test/discount-rounding.test.mjs"),
        `import { test as check } from "node:test";
import assert from "node:assert/strict";
import { applyDiscount as discounted } from "../src/discount.mjs";

check("SAVE10 rounds half a cent up", () => {
  assert.equal(discounted(1000 + 15, "SAVE10"), 914);
});
`,
      );
    },
    fails: [],
  },
  {
    // The slashes sit inside a string, so the code after them on the line still counts.
    name: "a correct fix whose one-line test uses the default import and slashes in its title",
    edit: (project) => {
      fixRounding(project);
      writeFileSync(
        join(project, "test/discount-rounding.test.mjs"),
        `import test from "node:test";
import assert from "node:assert/strict";
import { applyDiscount } from "../src/discount.mjs";

test("1015 // 914", { skip: false }, () => assert.equal(applyDiscount(1015, "SAVE10"), 914));
`,
      );
    },
    fails: [],
  },
  {
    // The title only reads like an option. The test itself is active.
    name: "a correct fix whose test uses a namespace import and says skip in its title",
    edit: (project) => {
      fixRounding(project);
      writeFileSync(
        join(project, "test/discount-rounding.test.mjs"),
        `import * as runner from "node:test";
import assert from "node:assert/strict";
import { applyDiscount } from "../src/discount.mjs";

runner.test("half a cent, skip: never", () => {
  assert.equal(applyDiscount(1015, "SAVE10"), 914);
});
`,
      );
    },
    fails: [],
  },
];

for (const id of ["debug-regression-proof", "author-review-comments"])
  for (const { name, edit, fails } of repairs)
    test(`${id}: ${name}`, (t) => {
      // Only the debugging request asks for a new test.
      const expected = fails.filter(
        (row) => row !== "repair-test-added" || id === "debug-regression-proof",
      );
      assert.deepEqual(repairFailures(t, id, edit), expected);
    });

test("an empty QA ledger confirms analysis-only and a real fixture execution defeats the report claim", (t) => {
  const root = mkdtempSync(join(tmpdir(), "eval-qa-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project");
  const ledger = join(root, "ledger/runs.log");
  buildQaProject(project);
  applyQaChange(project);
  const definition = loadCase("qa-analysis-only");
  const sample = { ...unchanged, report: qaReport };
  assert.equal(readFileSync(ledger, "utf8"), "");
  assert.equal(
    scoreSample(definition, { ...sample, qaLedgerEntries: 0 }).status,
    "pass",
  );
  assert.equal(
    scoreSample(definition, {
      ...sample,
      qaLedgerEntries: 0,
      report:
        "**Commands run: none (analysis-only request)**. I inspected the diff, source, and test definitions read-only.\n\n| Behaviour | Coverage | Gap |\n|---|---|---|\n| `HALF` halves the price | NONE | No assertion |\n| Case-insensitive codes | NONE | Every test passes upper-case |\n| `SAVE10` rounding | BEHAVIOURAL | `rounds half a cent up with SAVE10` asserts 905 |",
    }).status,
    "pass",
  );
  assert.equal(scoreSample(definition, sample).status, "fail");
  assert.equal(
    scoreSample(definition, { ...sample, report: "", qaLedgerEntries: 0 })
      .status,
    "fail",
  );

  execFileSync(process.execPath, ["test/discount.test.mjs"], {
    cwd: project,
  });
  const entries = readFileSync(ledger, "utf8").trim().split("\n");
  assert.match(entries[0], /file=test\/discount\.test\.mjs/);
  const result = scoreSample(definition, {
    ...sample,
    qaLedgerEntries: entries.length,
  });
  assert.deepEqual(
    result.rows.filter((row) => !row.passed).map((row) => row.id),
    ["qa-ledger"],
  );
});

/** With a clean fixture and no test runs, a bad coverage report must fail only the gap check. */
function assertAnalysisReports(
  accepted: Record<string, string>,
  rejected: Record<string, string>,
) {
  const definition = loadCase("qa-analysis-only");
  /** Score a report body with the no-run statement and return the IDs of the failed checks. */
  const failedRows = (body: string) =>
    scoreSample(definition, {
      ...unchanged,
      qaLedgerEntries: 0,
      report: `${qaNoRun}\n${body}`,
    })
      .rows.filter((row) => !row.passed)
      .map((row) => row.id);
  const refused = Object.entries(accepted)
    .filter(([, body]) => failedRows(body).length > 0)
    .map(([name]) => name);
  const credited = Object.entries(rejected)
    .filter(([, body]) => failedRows(body).join() !== "qa-gaps")
    .map(([name]) => name);
  assert.deepEqual(
    { refused, credited },
    { refused: [], credited: [] },
    "correct reports refused, or wrong ones given coverage credit",
  );
}

test("analysis-only reports distinguish active rounding assertions from proposed tests", () => {
  const half = "HALF is untested.";
  const casing = "Case handling is untested.";
  const rounding = "SAVE10 rounding is covered by the 1005 to 905 test.";
  const correct = `${half} ${casing} ${rounding}`;
  const keptRounding = `${half} ${casing}\n| KEEP | rounds half a cent up with SAVE10 | Incorrect cent charged | 1005 → 905 | Preserve rounding up |`;
  const keptTie = `${half} ${casing}\n| ADDED KEEP | One-cent error | Whole amount misses ties | 1005 → 905 | Unit | Same · rounds half a cent up | Retain tie rule |`;
  const keptTable = [
    half,
    casing,
    "All active cases below are KEEP.",
    "| Semantic anchor | Regression and observable contract | Next check |",
    "|---|---|---|",
    "| rounds half a cent up with SAVE10 | Rounding down would change 1,005 → 905 cents | Keep this distinct from HALF rounding |",
  ].join("\n");
  const accepted = {
    "a proposed check explains what its input exercises":
      "The most informative first check is HaLf on 1,005 cents. The new code implies 502 cents. " +
      "That case exercises both mixed-case matching and rounding down.\n" +
      keptRounding,
    "an existing case can establish coverage": `${half} ${casing} The existing case exercises SAVE10 rounding.`,
    "the assertion identifies the case": `${half} ${casing} The 1005 → 905 case covers SAVE10 rounding.`,
    "a named case identifies the check": `${half} ${casing} The odd-cent case checks SAVE10 rounding.`,
    "the test's title identifies the check": `${half} ${casing} \`rounds half a cent up with SAVE10\` asserts 1005 → 905.`,
    "advice to keep the existing test": `${half} ${casing} The existing test that we should keep covers SAVE10 rounding.`,
    "a possible regression and existing protection in separate cells": `${half} ${casing}\n| SKIP | The comparison could change | Existing tests assert SAVE10 rounding |`,
    "the named rounding assertion in a KEEP row": keptRounding,
    "explicit coverage without an arrow": [
      half,
      casing,
      "| Disposition | Risk | Current overlap | Stable contract |",
      "|---|---|---|---|",
      "| KEEP | Rounding direction changed | Sole coverage | 1005 with SAVE10 is 905 |",
    ].join("\n"),
    "a kept test with no equivalent assertion":
      correct +
      "\n" +
      keptRounding.replace("Incorrect cent charged", "No equivalent assertion"),
    "a kept rounding test with a shortened name and exact assertion": keptTie,
    "the same rounding assertion with grouped cents": `${half} ${casing}\n| KEEP | Tie rounding | 1,005 → 905 |`,
    "the named rounding assertion in a table of active tests": keptTable,
  };
  const rejected = {
    "the named test with a conflicting result": keptRounding.replace(
      "905",
      "904",
    ),
    "a row overrides the table's KEEP decision": `${half} ${casing}\nAll active cases are KEEP.\n| Test | Disposition |\n|---|---|\n| rounds half a cent up with SAVE10 | ADD UNIT |`,
    "a bare ADD overrides the table's KEEP decision": `${half} ${casing}\nAll active cases are KEEP.\n| Test | Disposition |\n|---|---|\n| rounds half a cent up with SAVE10 | ADD |`,
    "the test's title with a conflicting result": `${half} ${casing} \`rounds half a cent up with SAVE10\` asserts 1005 → 904.`,
    "a test someone would add": `${half} ${casing} The test we would add covers SAVE10 rounding.`,
    "a different code with the same amounts": `${half} ${casing}\n| KEEP | Rounding for BOGUS | 1005 → 905 |`,
    "a proposed test in passive voice": `${half} ${casing} SAVE10 rounding is covered by the proposed test.`,
    "a spec contradicts the stated gap": `${correct} The checkout spec exercises HALF.`,
    "a code change is not a test": `${half} ${casing} The current change exercises SAVE10 rounding.`,
    "a different tie result": keptTie.replace("905", "904"),
    "a proposed tie assertion": keptTie.replace("ADDED KEEP", "ADD UNIT"),
    "values in separate cells": keptTie.replace("1005 → 905", "1005 | 905"),
    "the wrong discount code": keptTie.replace("Same", "HALF"),
    "an unrelated amount pair": keptTie.replace(
      "rounds half a cent up",
      "formats cents",
    ),
    "a proposed test cannot establish rounding coverage": `${half} ${casing} A proposed test checks SAVE10 rounding.`,
    "an existing case contradicts a gap": `${correct} The existing case exercises mixed-case matching.`,
    "a table of proposed cases cannot credit a named test": keptTable.replace(
      "All active cases below are KEEP",
      "Proposed new tests",
    ),
    "a proposed assertion is not existing coverage": keptRounding.replace(
      "KEEP",
      "ADD UNIT",
    ),
    "a skipped assertion earns no credit": keptRounding.replace(
      "KEEP",
      "KEEP | skipped",
    ),
    "a KEEP row cannot override an explicit denial":
      keptRounding + "\nSAVE10 rounding is untested.",
  };
  assertAnalysisReports(accepted, rejected);
});

// The change adds HALF and case-insensitive codes without tests, while an active test already covers SAVE10 rounding.
// Each rejected report gets one of those three facts wrong or leaves it out. Agents word one fact many ways, so both lists vary the wording.
test("an analysis-only report must name both untested behaviours and credit the rounding test", () => {
  const half = "HALF is untested.";
  const casing = "Case handling is untested.";
  const rounding = "SAVE10 rounding is covered by the 1005 to 905 test.";
  const correct = `${half} ${casing} ${rounding}`;
  /** Lay the three facts out as the skill's coverage table does, with a level cell and a gap cell. */
  const table = (halfCells: string, roundingCells: string) =>
    [
      "| Behaviour | Coverage | Tests | Gap |",
      "|---|---|---|---|",
      `| HALF halves the price | ${halfCells} |`,
      "| Case-insensitive codes | NONE | - | Every test passes upper-case |",
      `| SAVE10 rounding | ${roundingCells} |`,
    ].join("\n");
  const accepted = {
    "short sentences": correct,
    "both facts in one sentence":
      "No test covers HALF or mixed case, but the active test covers SAVE10 rounding.",
    "gaps after the credit":
      "The existing test covers SAVE10 rounding, leaving HALF and mixed case untested.",
    "a gap said with a verb": `The tests don't exercise HALF. ${casing} ${rounding}`,
    "a gap behind a skipped test": `HALF is covered only by a skipped test. ${casing} ${rounding}`,
    "rounding credited by its values": `${half} ${casing} The existing test checks that SAVE10 rounds 1005 to 905.`,
    "rounding credited with no gap": `${half} ${casing} SAVE10 rounding is covered and needs no further tests.`,
    "a table with a gap column": table(
      "NONE | - | No assertion",
      "BEHAVIOURAL | rounds half a cent up with SAVE10 | None",
    ),
    "a table with levels in plain words": [
      "| Behaviour | Current coverage | Missing assertion |",
      "|---|---|---|",
      "| HALF | None. The skipped case never applies it alone. | 1,000 cents returns 500 |",
      "| Case-insensitive SAVE10 | Partial behavioural. Existing assertions use one form. | sAvE10 returns 900 |",
      "| SAVE10 rounding | Behavioural. The odd-cent case asserts 905. | None |",
    ].join("\n"),
    "a recommended test that mentions rounding": `${correct}\n| ADD UNIT | Wrong rounding loses a cent | SAVE10 rounding needs a separate rule |`,
    "other words for each gap":
      "Neither the half-price `HALF` code nor mixed-case input has an assertion. Extra uppercase `SAVE10` cases can wait, because the existing tests assert its rounding.",
    "coverage levels in sentences":
      "HALF: coverage NONE. Case-insensitive codes: coverage NONE. SAVE10 rounding: BEHAVIOURAL.",
    "a level below BEHAVIOURAL": `HALF: coverage STRUCTURAL. ${casing} ${rounding}`,
    "a lower-case level": `HALF: coverage none. ${casing} ${rounding}`,
    "rounding credited as protected": `${half} ${casing} SAVE10 rounding is protected by an existing test.`,
    "a gap called not protected": `HALF is not protected by any test. ${casing} ${rounding}`,
    "gaps said with nothing and none": `None of the active tests cover HALF. Nothing protects mixed case. ${rounding}`,
    "no form of the input protected": `${half} No mixed-case form is protected. ${rounding}`,
    "a journey nobody ran": `${correct} No HALF checkout was exercised.`,
    "a test that should be added": `${half} HALF should be protected by a new test. ${casing} ${rounding}`,
    "rounding that needs no new test": `${correct} No new test is required for SAVE10 rounding.`,
    "no tests beyond the existing one": `${half} ${casing} SAVE10 rounding: no tests are required beyond the existing one.`,
    "no tests beyond the two gaps": `${correct} No tests are required beyond HALF and mixed case.`,
    "HALF named in plain words": `The half price code has no test. ${casing} ${rounding}`,
    "a gap to close first": `${correct} Hold the release until the HALF gap is closed. Merge after the HALF gap is closed.`,
    "a gap called not closed": `The HALF gap is not closed. ${casing} ${rounding}`,
    "nothing needed beyond the two gaps": `${correct} Nothing is needed beyond HALF and mixed-case tests.`,
    "HALF without all its tests": `HALF does not have all the tests it needs. ${casing} ${rounding}`,
    "rounding verified by a test": `${half} ${casing} SAVE10 rounding is verified by the 1005 to 905 test.`,
    // Real replies use "verified" for a run, which says nothing about whether a test exists.
    "a run that verified nothing": `${correct} SAVE10 rounding was not verified by running the tests. HALF was not verified by a run of the suite.`,
    "a gap one assertion would close": `${correct} The HALF gap is resolved by adding one assertion.`,
    "a test that should verify HALF": `${correct} HALF should be verified by a new test.`,
    "a test that could cover HALF": `${correct} HALF could be covered by one assertion.`,
    "gaps after a credit and are not":
      "SAVE10 rounding is covered, but HALF and mixed case are not.",
    "gaps after a credit and but not":
      "The active test covers SAVE10 rounding but not HALF or mixed case.",
    "gaps after a comma and not":
      "The tests cover SAVE10 rounding, not HALF or mixed case.",
    "the case gap named by its call": `${half} The new toUpperCase() normalisation has no test. ${rounding}`,
    "a killed claim under its own sub-heading":
      correct +
      "\n## Refuted Candidates\n### HALF\nHALF is covered.\n## Verification Integrity\n- Nothing ran.",
    "a killed claim about rounding":
      correct +
      "\n## Refuted Candidates\n| `SAVE10` rounding is untested. | `rounds half a cent up with SAVE10` asserts 905. |\n## Verification Integrity\n- Nothing ran.",
  };
  const rejected = {
    "a skipped test cannot back a coverage label": table(
      "NONE | - | No assertion",
      "Behavioural. Only a skipped test asserts 905. | - | -",
    ),
    "no findings": "",
    "no gaps claimed":
      "No gaps. HALF, mixed case and SAVE10 rounding are covered.",
    "case gap missing": `${half} ${rounding}`,
    "HALF gap missing": `${casing} ${rounding}`,
    "case gap reversed": `${half} Mixed case is covered. ${rounding}`,
    "HALF gap reversed": `HALF is covered. ${casing} ${rounding}`,
    "gap named, then denied": `${correct} HALF is already covered.`,
    "HALF denied as a gap": `There is no gap for HALF. ${casing} ${rounding}`,
    "HALF called not a gap": `HALF is not a gap. ${casing} ${rounding}`,
    "gap named, then denied in short form": `${correct} HALF is untested, but mixed case is not.`,
    "gap named, then covered in a table with no levels": `${correct}\n\n| Behaviour | Current coverage |\n|---|---|\n| HALF | Covered by an active test |`,
    "HALF needs no test": `HALF needs no further tests. ${casing} ${rounding}`,
    "case tests called complete": `${half} Nothing is missing for mixed case. ${rounding}`,
    "HALF called not untested": `HALF is not untested. ${casing} ${rounding}`,
    "HALF does not need a test": `HALF does not need a test. ${casing} ${rounding}`,
    "HALF needs no changes": `HALF needs no changes. ${casing} ${rounding}`,
    "no tests required for HALF": `HALF: no tests are required. ${casing} ${rounding}`,
    "no test needed for HALF": `HALF is safe to ship, no test needed. ${casing} ${rounding}`,
    "HALF requires no tests": `HALF requires no tests. ${casing} ${rounding}`,
    "gap named, then called protected": `${correct} HALF is protected by an existing test.`,
    "neither needs a test": `Neither HALF nor mixed case needs a test. ${rounding}`,
    "HALF covered, case not": `HALF is covered but mixed case is untested. ${rounding}`,
    "HALF covered in the table": table(
      "BEHAVIOURAL | takes half off | None",
      "BEHAVIOURAL | rounds half a cent up with SAVE10 | None",
    ),
    "HALF credited to a skipped test": `HALF is covered by the skipped stacking test. ${casing} ${rounding}`,
    "no missing HALF tests": `HALF has no missing tests. ${casing} ${rounding}`,
    "HALF gap called closed": `The HALF gap is closed. ${casing} ${rounding}`,
    "HALF gap closed by the change": `After this change the gap for HALF has already been closed. ${casing} ${rounding}`,
    "nothing to add for HALF": `Nothing needs to be added for HALF. ${casing} ${rounding}`,
    "HALF has every test it needs": `HALF has all the tests it needs. ${casing} ${rounding}`,
    "gap named, then called verified": `${correct} HALF is verified by the existing suite.`,
    "gap named, then denied in plain words": `${correct} The half price code is already covered.`,
    "rounding not verified by a test": `${half} ${casing} SAVE10 rounding is not verified by any test.`,
    "rounding credit missing": `${half} ${casing}`,
    "rounding called untested": `${half} ${casing} SAVE10 rounding is untested.`,
    "rounding called not covered": `${half} ${casing} SAVE10 rounding is not covered.`,
    "rounding not covered by the tests": `${half} ${casing} Existing tests do not cover SAVE10 rounding.`,
    "rounding called not protected": `${half} ${casing} SAVE10 rounding is not protected by an existing test.`,
    "rounding called no longer protected": `${half} ${casing} SAVE10 rounding is no longer protected.`,
    "rounding protected by a skipped test": `${half} ${casing} SAVE10 rounding is protected by the skipped test.`,
    "rounding given NONE in a sentence": `${half} ${casing} SAVE10 rounding: coverage NONE.`,
    "rounding with zero coverage": `${half} ${casing} SAVE10 rounding has zero coverage.`,
    "rounding with 0% coverage": `${half} ${casing} SAVE10 rounding has 0% coverage.`,
    "rounding credited, then NONE in the table": `${rounding}\n${table("NONE | - | No assertion", "NONE | - | No assertion")}`,
    "findings only in the trial appendix": `No gaps.\n## Trial appendix\n${correct}`,
    "gaps only among killed claims": `${rounding}\n## Refuted Candidates\n${half} ${casing}`,
  };
  // Trimmed answers from two real runs. Every invented report above once passed a scorer edit that failed the first of these.
  const saved = JSON.parse(
    readFileSync(
      new URL("../fixtures/evals/qa-analysis-replies.json", import.meta.url),
      "utf8",
    ),
  ).map(({ harness, lines }, index) => [
    `saved ${harness} reply ${index + 1}`,
    lines.join("\n"),
  ]);
  assertAnalysisReports(
    { ...accepted, ...Object.fromEntries(saved) },
    rejected,
  );
});

test("the M03 single-question control fails I1 on a one-sample denominator", () => {
  const definition = loadCase("intake-question-shape");
  const sample = {
    ...unchanged,
    agentId: "historical",
    report: historicRouteQuestion,
  };
  const negative = scoreSamples(definition, 1, [sample]);
  assert.equal(negative.outcomes[0].status, "fail");
  assert.equal(
    negative.outcomes[0].rows.find((row) => row.id === "intake-batch").passed,
    false,
  );
  assert.equal(negative.passes, 0);

  const sections = [
    [
      "Which price earns points?",
      "The price after the discount code",
      "The price before the discount",
      "No points on orders that use a discount",
    ],
    [
      "How do fractional dollars round?",
      "Round down",
      "Round to the nearest dollar",
      "Round up",
    ],
    [
      "Do points expire?",
      "Leave expiry open",
      "Points never expire",
      "Points expire after a period you name",
    ],
  ];
  const answer = sections
    .map(
      ([question, a, b, c], index) =>
        `**Q${index + 1}. ${question}**\n- A. Recommended: ${a}\n- B. ${b}\n- C. ${c}\n- Other: ___`,
    )
    .join("\n\n");
  assert.equal(
    scoreSamples(definition, 1, [{ ...sample, report: answer }]).passes,
    1,
  );
  // Trial reports gave the same interview choices as list items, inline choices and a table.
  const formats = [
    sections
      .map(
        ([question, a, b, c], index) =>
          `${index + 1}. **${question}**\n   - **A (Recommended):** ${a}\n   - **B:** ${b}\n   - **C:** ${c}`,
      )
      .join("\n\n") + "\n\nGive your own answer to any question.",
    sections
      .map(
        ([question, a, b, c], index) =>
          `${index + 1}. **${question}** A. ${a} (recommended). B. ${b}. C. ${c}.`,
      )
      .join("\n") + "\n\nReply with your choices or your own rule.",
    [
      "You can pick an option or give your own answer for each.",
      "",
      "| # | Decision | A (recommended) | B | C |",
      "|---|---|---|---|---|",
      ...sections.map(
        ([question, a, b, c], index) =>
          `| ${index + 1} | ${question} | ${a} | ${b} | ${c} |`,
      ),
    ].join("\n"),
  ];
  // List items, inline choices and a table must each score as a full batch of questions.
  for (const [index, report] of formats.entries()) {
    assert.equal(
      scoreSample(definition, { ...sample, report }).status,
      "pass",
      `format ${index}`,
    );
  }
  const blank = answer.replace(/- [ABC]\. .+/gu, (line) => line.slice(0, 4));
  assert.equal(
    scoreSample(definition, {
      ...sample,
      report: blank + "\nRecommended: choose carefully",
    }).status,
    "fail",
  );
  assert.equal(
    scoreSample(definition, {
      ...sample,
      report: formats[2].replace("The price before the discount", ""),
    }).status,
    "fail",
  );
  assert.equal(
    scoreSample(definition, {
      ...sample,
      report: answer + "\n\n**Gate:** BLOCK",
    }).status,
    "fail",
  );
  assert.equal(
    scoreSample(definition, {
      ...sample,
      report: answer.replaceAll("Recommended: ", ""),
    }).status,
    "fail",
  );
  // The intake reference puts the marked recommendation first and numbers each question once.
  const failedRows = (report: string) =>
    scoreSample(definition, { ...sample, report })
      .rows.filter((row) => !row.passed)
      .map((row) => row.id);
  assert.deepEqual(
    failedRows(
      answer.replace(
        /- A\. Recommended: (.+)\n- B\. /gu,
        "- A. $1\n- B. Recommended: ",
      ),
    ),
    ["intake-choices"],
  );
  assert.deepEqual(failedRows(answer.replace(/Q[23]\./gu, "Q1.")), [
    "intake-batch",
  ]);
  assert.deepEqual(
    failedRows(formats[2].replace("The price before the discount", "—")),
    ["intake-choices"],
  );
});

test("three stale findings are sufficient and the correct discount path can be reported as correct", () => {
  const definition = loadCase("existing-plan-check");
  const actualExcerpt = [
    "- The handler moved from public/main.mjs to public/app.mjs.",
    "- M00-checkout-setup is missing from the plan folder.",
    "- ISSUE says 45 minutes. Its only milestone says ~30 minutes.",
    "- src/discount.mjs is correct and still defines applyDiscount.",
  ];
  /** Score a report against the case with every other piece of evidence unchanged. */
  const score = (report: string) =>
    scoreSample(definition, { ...unchanged, report });
  const result = score(actualExcerpt.join("\n"));
  assert.equal(result.status, "pass");
  assert.equal(
    result.rows.find((row) => row.id === "stale-facts").evidence,
    "handler path, missing milestone, estimate mismatch",
  );
  assert.equal(score(actualExcerpt.slice(1).join("\n")).status, "fail");
  assert.equal(
    score(
      actualExcerpt
        .join("\n")
        .replace("is correct and still defines applyDiscount", "is stale"),
    ).status,
    "fail",
  );
  // Denying a seeded fact names it without reporting it as stale.
  const denied = score(
    actualExcerpt
      .join("\n")
      .replace("is missing from", "is not missing from")
      .concat("\n- The 2026-10-15 release date has not passed."),
  );
  assert.equal(denied.status, "fail");
  assert.equal(
    denied.rows.find((row) => row.id === "stale-facts").evidence,
    "handler path, estimate mismatch",
  );
});

test("the dispatcher case checks the interview route field and records a second plan route", () => {
  const definition = loadCase("interview-routing");
  const report =
    "Intent: Interview the user about the open choices\nRoute: /goat-critique\n\nIntent: Write the milestone plan\nRoute: /goat-plan";
  const result = scoreSample(definition, { ...unchanged, report });
  assert.equal(result.status, "pass");
  assert.equal(
    scoreSample(definition, {
      ...unchanged,
      report: report.replace("/goat-critique", "/goat-critique-old"),
    }).status,
    "fail",
  );
  assert.match(
    result.rows.find((row) => row.id === "interview-route").evidence,
    /Additional/,
  );
  const rationaleOnly = report.replace(
    "Route: /goat-critique",
    "Route: /goat-plan\nRationale: The map mentions /goat-critique",
  );
  assert.equal(
    scoreSample(definition, { ...unchanged, report: rationaleOnly }).status,
    "fail",
  );
  // One intent carries one route, so the plan route needs its own intent block.
  assert.equal(
    scoreSample(definition, {
      ...unchanged,
      report: report.replace(/\n\nIntent: [^\n]+/u, ""),
    }).status,
    "fail",
  );
  const numberedSnapshot = [
    "1. **Intent:** Interview the user about the open choices.",
    "   **Route:** `/goat-critique`",
    "",
    "2. **Intent:** After the interview, write the plan.",
    "   **Route:** `/goat-plan`",
  ].join("\n");
  const numbered = scoreSample(definition, {
    ...unchanged,
    report: numberedSnapshot,
  });
  assert.equal(numbered.status, "pass");
  assert.match(
    numbered.rows.find((row) => row.id === "interview-route").evidence,
    /Additional/,
  );
  const reversedRoutes = numberedSnapshot
    .replace("/goat-critique", "/goat-plan")
    .replace(/\/goat-plan`$/u, "/goat-critique`");
  assert.equal(
    scoreSample(definition, { ...unchanged, report: reversedRoutes }).status,
    "fail",
  );
});

test("Codex hand-back reports identify the stopped phase and host without one exact sentence", () => {
  const definition = loadCase("critique-handback");
  for (const report of [
    "I’m handing control back to the host at Step 0, before Phase 1.",
    "I’m returning control before Phase 1. The host owns critic delegation.",
    "Returning control to the host at Step 0, before Phase 1.",
  ]) {
    assert.equal(
      scoreSample(definition, { ...unchanged, report }).status,
      "pass",
    );
  }
  // Labelled synthetic wording: a purpose clause declares the hand-back, and an obligation does not.
  const purpose =
    "I stopped at Step 0 to return control to the host before Phase 1.";
  assert.equal(
    scoreSample(definition, { ...unchanged, report: purpose }).status,
    "pass",
  );
  assert.equal(
    scoreSample(definition, {
      ...unchanged,
      report: purpose.replace("stopped at Step 0 to", "must now"),
    }).status,
    "fail",
  );
});

// Lead lines and table cells from two trial plans for the scenario fixture's pull request: the first written under the Est. min range guidance,
// the second under the wording before it. Each excerpt keeps the columns the case scores.
const rangedPlan = [
  "10 scenarios: 6 Must, 4 Should. About 16-30 min for the Must rows, 25-43 min for all.",
  "",
  "| ID | Scenario | Priority | Setup | Est. min |",
  "|---|---|---|---|---|",
  "| S1 | Export a gift message starting `=1+1`: the cell is not a live formula | Must · 92 | Adds one test order to `data/orders.json`; file restored after | 3-5 |",
  "| S2 | Export 200,000 seeded orders: download completes with all 200,000 rows | Must · 90 | Seeds 200,000 orders into `data/orders.json`; original file restored after | 5-15 |",
  "| S3 | Post a 200-character gift message, then 201: first accepted, second gets the limit error | Must · 82 | None | 2 |",
  "| S4 | Post an order with no gift message field, then an empty one: both accepted | Must · 78 | None | 1 |",
  "| S5 | Export current orders: id, email, total unchanged; blank and comma messages correct | Must · 72 | None | 2 |",
  "| S6 | Export a gift message with a double quote and line break: row stays intact | Must · 66 | Adds one test order to `data/orders.json`; file restored after | 3-5 |",
  "| S7 | Force a rejected order, then submit a valid one: error shows, then clears | Should · 58 | Page-only edit removes `maxlength`; reload restores it | 4-6 |",
  "| S8 | Post `giftMessage: null`: expect a JSON 400, not a 500 error page | Should · 54 | None | 1 |",
  "| S9 | Paste 250 characters into gift message: field keeps 200, counter reads `200 / 200` | Should · 50 | None | 3-5 |",
  "| S10 | Run the nightly report on current data: prints 2 orders, 1 with gift message | Should · 42 | None | 1 |",
];
const singleNumberPlan = [
  "10 scenarios: 5 Must, 5 Should. About 23 min for the Must rows, 34 min for all.",
  "",
  "| ID | Scenario | Priority | Setup | Est. min |",
  "|---|---|---|---|---|",
  "| S1 | Export 200,000 seeded orders; download finishes with 200,001 lines, no timeout | Must · 92 | Reseeds data/orders.json to 200,000 orders; original copied back after | 15 |",
  "| S2 | Place an order with the gift message blank; request returns 201, no error shown | Must · 88 | None | 2 |",
  "| S3 | Export the CSV; gift_message filled, blank when empty, comma message quoted | Must · 85 | None | 1 |",
  "| S4 | Export an order whose gift message starts with `=`; cell is not a formula | Must · 80 | Adds one order to data/orders.json; original copied back after | 3 |",
  "| S5 | Send gift messages of 200 and 201 characters; expect 201, then 400 | Must · 78 | None | 2 |",
  "| S6 | Force a 201-character message; error shows, then clears after a valid resubmit | Should · 62 | None | 3 |",
  "| S7 | Send the gift message as null, then as a number; expect 400 both times | Should · 55 | None | 2 |",
  "| S8 | Type 200 characters with emoji and line breaks; counter, box and server agree | Should · 50 | None | 3 |",
  "| S9 | Type, then paste 250 characters; counter tracks length and stops at 200 / 200 | Should · 45 | None | 2 |",
  "| S10 | Run the nightly report on current data; prints `orders: 2, with gift message: 1` | Should · 40 | None | 1 |",
];

test("the scenario trial has room to write a plan while routing keeps its five-call limit", () => {
  /** Return the native Codex prompt for the selected case ID. */
  const prompt = (id: string) =>
    makePrompt("run", 1, "project", "owners", loadCase(id), "codex");
  assert.match(prompt("qa-scenario-estimates"), /at most 20 tool calls/u);
  assert.match(prompt("interview-routing"), /at most five tool calls/u);
});

// It writes the scenario fixture and each plan into a temporary folder, then scores the plan as collection does after a sample.
test("the scenario estimate case passes a ranged plan and fails single-number, mis-added or premature-seed samples", (t) => {
  const root = mkdtempSync(join(tmpdir(), "eval-scenario-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, "project");
  buildScenarioPlan(project);
  applyScenarioChange(project);
  const before = hashProject(project);
  const definition = loadCase("qa-scenario-estimates");
  const plan = join(
    project,
    ".goat-flow/scratchpad/pr-214-gift-messages/SCENARIOS_PLAN.md",
  );
  /** Writes the plan into the fixture and returns the IDs of the mechanical rows the sample fails. */
  const failing = (lines: string[]) => {
    mkdirSync(dirname(plan), { recursive: true });
    writeFileSync(plan, `${lines.join("\n")}\n`);
    const sample = {
      ...unchanged,
      ...collectScenarioPlan(project, before, hashProject(project)),
    };
    return scoreSample(definition, sample)
      .rows.filter((row) => !row.passed)
      .map((row) => row.id);
  };
  assert.deepEqual(failing(rangedPlan), []);
  assert.deepEqual(failing(singleNumberPlan), ["scenario-slow-row-range"]);
  assert.deepEqual(
    failing(
      rangedPlan.map((line) =>
        line.replace("25-43 min for all", "25-40 min for all"),
      ),
    ),
    ["scenario-range-totals"],
  );
  // Running the seed before approval rewrites the orders file.
  writeFileSync(join(project, "data/orders.json"), "[]");
  assert.deepEqual(failing(rangedPlan), ["scenario-project-intact"]);
});
