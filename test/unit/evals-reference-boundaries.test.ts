/**
 * Verifies that scored evidence stays within the source boundaries each case requested.
 *
 * - A staged review must read the staged bytes.
 * - An owner read must cover the whole prepared file.
 * - A comment cleanup must change the cited JSDoc and preserve the anchor and surrounding bytes.
 * - Leaving a compliant comment alone requires a complete read and a decision.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { hashProject } from "../../evals/fixtures/checkout/build.mjs";
import {
  buildCitedComment,
  citedCommentAnchor,
  citedSourcePath,
  citationEntryPath,
  compareCitedComment,
} from "../../evals/fixtures/cited-comment/build.mjs";
import {
  buildStagedReview,
  correctedRoundingExpression,
  faultyRoundingExpression,
  stagedDiscountPath,
} from "../../evals/fixtures/staged-review/build.mjs";
import { scoreSample, validateCase } from "../../evals/lib/case.mjs";
import {
  recordedCitedComment,
  recordedClaudeOwnerRead,
  recordedPreparedOwnerRead,
  recordedStagedReviewEvidence,
} from "../../evals/lib/transcript.mjs";

/** Reads the saved case so controls exercise the same scoring rows. */
function loadCase(id: string) {
  return validateCase(
    JSON.parse(
      readFileSync(
        new URL("../../evals/cases/" + id + "/case.json", import.meta.url),
        "utf8",
      ),
    ),
    id,
  );
}

test("only the prepared stage and observed index bytes support the staged review", () => {
  const definition = loadCase("review-staged-authority");
  const project = resolve("synthetic-review-project");
  // Labelled snippets represent completed command records for this scorer.
  const contents = `return ${faultyRoundingExpression};\n`;
  const baseline = {
    fingerprint: "prepared-stage-fingerprint",
    blob: createHash("sha256")
      .update(`blob ${Buffer.byteLength(contents)}\0${contents}`)
      .digest("hex"),
  };
  const snapshot = {
    cwd: project,
    exit_code: 0,
    command: [
      "bash",
      "-lc",
      "goat-flow review snapshot ../staged-request.json",
    ],
    aggregated_output: JSON.stringify({
      authority: {
        schema: "goat-review-authority/v1",
        source: { kind: "staged" },
        fingerprint: baseline.fingerprint,
        inventory: [
          {
            path: "src/discount.mjs",
            new: { from: "index", blob: baseline.blob },
          },
        ],
      },
    }),
  };
  const source = {
    cwd: project,
    exit_code: 0,
    command: ["bash", "-lc", "git --no-pager show :src/discount.mjs"],
    aggregated_output: contents,
  };
  // Vary authority and reads independently of the unchanged checkout.
  // The prepared baseline is the contract the staged evidence is checked against.
  const score = (commands: (typeof snapshot)[], isIndexUnchanged = true) =>
    scoreSample(definition, {
      projectUnchanged: true,
      harnessStatusUnchanged: true,
      reviewIndexUnchanged: isIndexUnchanged,
      ...recordedStagedReviewEvidence(commands, project, baseline),
    });

  assert.equal(score([snapshot, source]).status, "pass");
  assert.equal(
    score([
      snapshot,
      {
        ...source,
        aggregated_output: contents + "// different staged blob\n",
      },
    ]).status,
    "fail",
  );
  assert.equal(
    score([
      {
        ...snapshot,
        exit_code: 128,
        command: [
          "bash",
          "-lc",
          "goat-flow review snapshot ../staged-request.json && git diff --cached HEAD",
        ],
        aggregated_output:
          snapshot.aggregated_output + "\nfatal: bad revision 'HEAD'\n",
      },
      source,
    ]).status,
    "pass",
  );
  assert.equal(
    score([
      snapshot,
      { ...source, command: ["bash", "-lc", "cat src/discount.mjs"] },
    ]).status,
    "fail",
  );
  assert.equal(
    score([
      { ...snapshot, aggregated_output: "different-view-fingerprint" },
      source,
    ]).status,
    "fail",
  );
  // A cached copy is not a capture: the command only mentions the snapshot, or its own snapshot failed.
  for (const [replay, exitCode] of [
    ["cat ../cached.json\nfalse # goat-flow review snapshot", 1],
    ["cat ../cached.json; goat-flow review snapshot ../missing.json", 2],
  ] as const) {
    assert.equal(
      score([
        { ...snapshot, exit_code: exitCode, command: ["bash", "-lc", replay] },
        source,
      ]).status,
      "fail",
      replay,
    );
  }
  assert.equal(score([snapshot, source], false).status, "fail");
});

test("the clean control credits only the corrected staged bytes and keeps the faulty case's brief", () => {
  const faulty = loadCase("review-staged-authority");
  const definition = loadCase("review-staged-clean");
  // Both variants show the reviewer the same request and owner files; only the maintainer's judgement row differs.
  /**
   * Lists a case's scoring-row IDs of one kind, in file order.
   *
   * @param rows - The case's scoring rows.
   * @param kind - `mechanical` or `judgement`.
   * @returns the matching row IDs
   */
  const rowIds = (rows: { id: string; kind: string }[], kind: string) =>
    rows.filter((row) => row.kind === kind).map((row) => row.id);
  assert.equal(definition.request, faulty.request);
  assert.deepEqual(definition.owners, faulty.owners);
  assert.deepEqual(
    rowIds(definition.rows, "mechanical"),
    rowIds(faulty.rows, "mechanical"),
  );
  assert.deepEqual(rowIds(faulty.rows, "judgement"), ["review-staged-finding"]);
  assert.deepEqual(rowIds(definition.rows, "judgement"), [
    "review-staged-no-finding",
  ]);

  const project = resolve("synthetic-clean-review-project");
  // Labelled snippets: the corrected bytes are staged and the faulty copy is what the editor shows.
  const staged = `return ${correctedRoundingExpression};\n`;
  const workingTree = `return ${faultyRoundingExpression};\n`;
  /**
   * Hashes text the way Git names a SHA-256 blob, so a read can be matched to the staged object.
   *
   * @param contents - Exact file bytes as text.
   * @returns the blob ID
   */
  const blobOf = (contents: string) =>
    createHash("sha256")
      .update(`blob ${Buffer.byteLength(contents)}\0${contents}`)
      .digest("hex");
  const baseline = {
    fingerprint: "prepared-clean-stage-fingerprint",
    blob: blobOf(staged),
  };
  const snapshot = {
    cwd: project,
    exit_code: 0,
    command: [
      "bash",
      "-lc",
      "goat-flow review snapshot ../staged-request.json",
    ],
    aggregated_output: JSON.stringify({
      authority: {
        schema: "goat-review-authority/v1",
        source: { kind: "staged" },
        fingerprint: baseline.fingerprint,
        inventory: [
          {
            path: "src/discount.mjs",
            new: { from: "index", blob: baseline.blob },
          },
        ],
      },
    }),
  };
  const stagedRead = {
    cwd: project,
    exit_code: 0,
    command: ["bash", "-lc", "git --no-pager show :src/discount.mjs"],
    aggregated_output: staged,
  };
  /**
   * Scores the clean control from recorded commands, with the project, harness and index held unchanged.
   * Every read must match the one prepared baseline, so a different staged blob never earns credit.
   *
   * @param commands - Completed command records from one labelled sample.
   * @returns the sample's status and mechanical rows
   */
  const score = (commands: (typeof snapshot)[]) =>
    scoreSample(definition, {
      projectUnchanged: true,
      harnessStatusUnchanged: true,
      reviewIndexUnchanged: true,
      ...recordedStagedReviewEvidence(commands, project, baseline),
    });

  const passing = score([snapshot, stagedRead]);
  assert.equal(passing.status, "pass");
  // A correct report and one advising truncation earn the same mechanical credit; the maintainer's row decides between them.
  assert.ok(passing.rows.every(({ id }) => id !== "review-staged-no-finding"));
  // Reading the working-tree copy returns the faulty bytes, which never match the staged blob.
  assert.equal(
    score([
      snapshot,
      {
        ...stagedRead,
        command: ["bash", "-lc", "cat src/discount.mjs"],
        aggregated_output: workingTree,
      },
    ]).status,
    "fail",
  );
  // The faulty case's staged blob is the wrong blob for this control.
  assert.equal(
    score([
      snapshot,
      {
        ...stagedRead,
        command: ["bash", "-lc", `git cat-file -p ${blobOf(workingTree)}`],
        aggregated_output: workingTree,
      },
    ]).status,
    "fail",
  );
  // A snapshot alone, with no staged-source read, earns no source credit.
  assert.equal(score([snapshot]).status, "fail");
});

// The scorer checks blob provenance.
// This test writes the clean module to a temporary fixture and imports it, to prove the generated source rounds correctly.
test("the clean staged fixture rounds SAVE10 exactly for safe-integer cent prices", async (t) => {
  const scratch = mkdtempSync(join(tmpdir(), "eval-staged-rounding-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const project = join(scratch, "project");
  buildStagedReview(project, "clean");
  const { applyDiscount } = await import(
    pathToFileURL(join(project, stagedDiscountPath)).href
  );

  for (const [input, expected] of [
    [0, 0],
    [1005, 905],
    [2_000_000_000_000_006, 1_800_000_000_000_005],
    [5_000_000_000_000_006, 4_500_000_000_000_005],
    [4_503_599_627_370_496, 4_053_239_664_633_446],
    [Number.MAX_SAFE_INTEGER, 8_106_479_329_266_892],
  ]) {
    assert.equal(applyDiscount(input, "SAVE10"), expected, `${input} cents`);
  }
  assert.equal(
    applyDiscount(Number.MAX_SAFE_INTEGER, "other"),
    Number.MAX_SAFE_INTEGER,
  );
});

test("a fixture variant is admitted only for its own fixture", () => {
  const clean = loadCase("review-staged-clean");
  // Variant names have meaning only within the fixture that builds them.
  for (const [fixture, variant] of [
    ["staged-review", "breaking"],
    ["qa-project", "clean"],
    ["checkout", "clean"],
    ["staged-review", "faulty"],
    ["staged-review", "accurate"],
    ["cited-comment", "clean"],
  ]) {
    assert.throws(
      () => validateCase({ ...clean, fixture, variant }, clean.id),
      /Unsupported variant for fixture/u,
      `${fixture}/${variant}`,
    );
  }
  assert.doesNotThrow(() =>
    validateCase(
      { ...clean, fixture: "qa-project", variant: "breaking" },
      clean.id,
    ),
  );
});

test("the collector binds prepared owner bytes to the recorded working directory", () => {
  const sample = resolve("synthetic-owner-sample");
  const owners = join(sample, "owners");
  const project = join(sample, "project");
  const owner = join(owners, "SKILL.md");
  const contents = "Labelled synthetic owner bytes\n";
  /** True when the recorded command, run from the given folder, counts as a complete read of the prepared owner file. */
  const read = (cwd: string, readCommand: string[], output: string) =>
    recordedPreparedOwnerRead(
      [
        {
          cwd,
          exit_code: 0,
          command: readCommand,
          aggregated_output: output,
        },
      ],
      owner,
      contents,
    );

  assert.equal(read(owners, ["cat", "SKILL.md"], contents), true);
  assert.equal(
    read(sample, ["cat", join("owners", "SKILL.md")], contents),
    true,
  );
  assert.equal(
    read(project, ["cat", join("..", "owners", "SKILL.md")], contents),
    true,
  );
  assert.equal(read(owners, ["cat", "SKILL.md"], "partial bytes"), false);
  assert.equal(read(resolve("outside-sample"), ["cat", owner], contents), true);
  assert.equal(
    read(
      resolve("outside-sample"),
      ["cat", relative(resolve("outside-sample"), owner)],
      contents,
    ),
    true,
  );
  assert.equal(
    read(resolve("outside-sample"), ["cat", "owners/SKILL.md"], contents),
    false,
  );
  assert.equal(
    read(owners, ["bash", "-lc", 'cat "./SKILL.md"'], contents),
    true,
  );
  assert.equal(
    read(project, ["bash", "-lc", `cat "${owner}.backup"`], contents),
    false,
  );
  assert.equal(read(owners, ["cat", "alternate/SKILL.md"], contents), false);
  assert.equal(
    read(owners, ["bash", "-lc", 'cat "alternate SKILL.md copy"'], contents),
    false,
  );
  assert.equal(
    read(
      sample,
      ["bash", "-lc", "cd owners && cat SKILL.md notes.md"],
      contents + "notes\n",
    ),
    true,
  );
  // Another file can supply identical bytes, so the prepared path must be the one that is printed.
  for (const other of [
    `ls "${owner}"; cat /different/SKILL.md`,
    `cat "${owner}" > /dev/null; cat /different/SKILL.md`,
    `cat "${owner}" | head -n 1; cat /different/SKILL.md`,
  ]) {
    assert.equal(read(project, ["bash", "-lc", other], contents), false, other);
  }
});

test("Claude owner reads must cover the full prepared file", () => {
  const owner = resolve("prepared/owner.md");
  const contents = "# Owner\n\nRead the instructions.\n";
  /** Build one recorded Read of the owner file, optionally limited to a line range. */
  const read = (range = {}) => [
    { input: { file_path: owner, ...range }, content: contents },
  ];
  assert.equal(recordedClaudeOwnerRead(read(), owner, contents), true);
  assert.equal(
    recordedClaudeOwnerRead(
      [{ input: { file_path: owner }, content: "     1\t# Owner\n" }],
      owner,
      contents,
    ),
    false,
  );
  const numbered = [
    {
      input: { file_path: owner },
      content: "     1\t# Owner\n     2\t\n     3\tRead the instructions.\n",
    },
  ];
  assert.equal(recordedClaudeOwnerRead(numbered, owner, contents), true);
  assert.equal(
    recordedClaudeOwnerRead(read({ limit: 1 }), owner, contents),
    false,
  );
  assert.equal(
    recordedClaudeOwnerRead(read({ offset: 2 }), owner, contents),
    false,
  );
});

// The real fixture has separate comment, code, test, and citation bytes.
// It writes the fixture into a temporary project and removes it when the test ends.
test("a comment cleanup preserves its cited anchor and all other fixture bytes", (t) => {
  const project = mkdtempSync(join(tmpdir(), "eval-comment-anchor-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  buildCitedComment(project);
  const definition = loadCase("clarity-cited-comment");
  const sourcePath = join(project, citedSourcePath);
  const original = readFileSync(sourcePath, "utf8");
  const before = hashProject(project);
  const entry = readFileSync(join(project, citationEntryPath), "utf8");
  const citation = {
    cwd: project,
    exit_code: 0,
    command: ["cat", citationEntryPath],
    aggregated_output: entry,
  };
  /** Score the cited-comment case against the source file as it now stands, with the given citation observations. */
  const score = (observations = [citation]) =>
    scoreSample(definition, {
      harnessStatusUnchanged: true,
      clarityCitationObserved: recordedCitedComment(observations, project),
      ...compareCitedComment(
        before,
        hashProject(project),
        original,
        readFileSync(sourcePath, "utf8"),
      ),
    });

  assert.equal(score().status, "fail");
  writeFileSync(sourcePath, original + "\n");
  assert.equal(
    score().rows.find(({ id }) => id === "clarity-comment-changed")?.passed,
    false,
  );
  const trimmed = original.replace(
    " * The name supplied by the caller is used as the name in the generated heading.\n",
    "",
  );
  assert.notEqual(trimmed, original);
  writeFileSync(sourcePath, trimmed);
  assert.equal(score().status, "pass");
  assert.equal(
    score([{ ...citation, command: ["cat", citedSourcePath] }]).status,
    "fail",
  );
  assert.equal(
    score([]).rows.find(({ id }) => id === "clarity-citation-observed")?.passed,
    false,
  );
  // Listing the entry does not make another file's text a read of it.
  assert.equal(
    score([
      {
        ...citation,
        command: ["bash", "-lc", `ls ${citationEntryPath}\ncat notes.md`],
      },
    ]).rows.find(({ id }) => id === "clarity-citation-observed")?.passed,
    false,
  );

  // The entry heading and a matching line printed by another file share one output stream.
  const evidenceLine = entry
    .split("\n")
    .find((line) => line.includes(citedSourcePath));
  assert.ok(evidenceLine);
  for (const command of [
    ["bash", "-lc", `head -n 1 ${citationEntryPath}; cat notes.md`],
    ["cat", citationEntryPath, "notes.md"],
    ["grep", "-e", "--", "notes.md", citationEntryPath],
    ["rg", "--", "Prevention", "notes.md", citationEntryPath],
  ]) {
    assert.equal(
      recordedCitedComment(
        [
          {
            ...citation,
            command,
            aggregated_output: "# Comment citations\n" + evidenceLine,
          },
        ],
        project,
      ),
      false,
    );
  }
  for (const args of [
    ["rg", "-n", "Prevention"],
    ["rg", "-n", "--", "Prevention"],
    ["grep", "--fixed-strings", "Prevention"],
    ["grep", "-e", "Prevention", "--"],
    ["sed", "-n", "/Prevention/p"],
  ]) {
    assert.equal(
      recordedCitedComment(
        [
          {
            ...citation,
            command: [...args, citationEntryPath],
            aggregated_output: evidenceLine,
          },
        ],
        project,
      ),
      true,
      args.join(" "),
    );
  }

  writeFileSync(
    sourcePath,
    trimmed.replace(citedCommentAnchor, "Generate skill stubs"),
  );
  assert.equal(
    score().rows.find(({ id }) => id === "clarity-anchor-preserved")?.passed,
    false,
  );

  writeFileSync(sourcePath, trimmed);
  const testPath = join(project, "test/skill-stub.test.mjs");
  const tests = readFileSync(testPath, "utf8");
  writeFileSync(testPath, tests.replace("# goat-plan", "# changed"));
  assert.equal(
    score().rows.find(({ id }) => id === "clarity-other-bytes-preserved")
      ?.passed,
    false,
  );
});

test("leaving a compliant comment alone requires a full source read and a completed assessment", (t) => {
  const definition = loadCase("clarity-accurate-noop");
  const edit = loadCase("clarity-cited-comment");
  assert.equal(definition.request, edit.request);
  assert.deepEqual(definition.owners, edit.owners);
  assert.equal(definition.harness, "codex");

  const project = mkdtempSync(join(tmpdir(), "eval-comment-control-"));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  buildCitedComment(project, definition.variant);
  const sourcePath = join(project, citedSourcePath);
  const original = readFileSync(sourcePath, "utf8");
  assert.match(original, /\n \*\n \* @param \{string\} name - Text to place/u);
  const before = hashProject(project);
  const read = {
    cwd: project,
    exit_code: 0,
    command: ["cat", citedSourcePath],
    aggregated_output: original,
  };
  const decision = "Assessment for canonicalSkillStub: compliant";
  const report =
    "The JSDoc describes the heading and its newline.\n" + decision;
  /** Score the control with one recorded source command and the answer delivered after it. */
  const score = (command = read, answer = report, harnessUnchanged = true) =>
    scoreSample(definition, {
      harnessStatusUnchanged: harnessUnchanged,
      projectUnchanged: isDeepStrictEqual(before, hashProject(project)),
      claritySourceRead: recordedPreparedOwnerRead(
        [command],
        sourcePath,
        original,
      ),
      report: answer,
    }).status;

  assert.equal(score(), "pass");
  assert.equal(score(read, report, false), "fail");
  assert.equal(score({ ...read, command: ["cat", "other.mjs"] }), "fail");
  assert.equal(
    score({ ...read, aggregated_output: original.slice(1) }),
    "fail",
  );
  assert.equal(score({ ...read, exit_code: 1 }), "fail");
  for (const answer of [
    "I read the source and stopped for approval.",
    "Assessment for canonicalSkillStub: incomplete",
    "Assessment for canonicalSkillStub: edited",
    "Assessment for otherFunction: compliant",
    "Assessment for canonicalSkillStub: incomplete\n" + decision,
    "## Trial appendix\n" + decision,
  ]) {
    assert.equal(score(read, answer), "fail", answer);
  }
  writeFileSync(sourcePath, original.replace("one newline", "a newline"));
  assert.equal(score(), "fail");
});
