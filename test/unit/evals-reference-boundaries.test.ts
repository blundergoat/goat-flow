/**
 * Verifies that scored evidence stays within the source boundaries each case requested.
 *
 * - A staged review must read the staged bytes.
 * - An owner read must cover the whole prepared file.
 * - A comment cleanup must keep its cited anchor and every other fixture byte.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { test } from "node:test";
import { hashProject } from "../../evals/fixtures/checkout/build.mjs";
import {
  buildCitedComment,
  citedCommentAnchor,
  citedSourcePath,
  citationEntryPath,
  compareCitedComment,
} from "../../evals/fixtures/cited-comment/build.mjs";
import { stagedRoundingExpression } from "../../evals/fixtures/staged-review/build.mjs";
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
  const contents = `return ${stagedRoundingExpression};\n`;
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
