/**
 * Builds a synthetic copy of the comment citation that once broke the audit, for the comment-cleanup skill check.
 *
 * Preparing that case writes the example code, its test and a searchable local citation into the sample project.
 * Scoring then compares the JSDoc and every other fixture byte, so a cleanup that drops the cited anchor fails.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";

export const citedSourcePath = "src/skill-stub.mjs";
export const citedCommentAnchor = "Return a level-one Markdown heading";
export const citationEntryPath =
  ".goat-flow/learning-loop/lessons/comment-citations.md";
const citationHeading = "A cleanup broke a comment citation";

/**
 * Keep the implementation identical so only the JSDoc changes between the two cases.
 *
 * @param {string} [variant] - Selects the accurate comment when set to `accurate`.
 * @returns the complete module text for the sample
 */
function citedSource(variant) {
  const comment =
    variant === "accurate"
      ? `/**
 * ${citedCommentAnchor} for the skill.
 *
 * @param {string} name - Text to place after the heading marker.
 * @returns {string} A heading followed by one newline.
 */`
      : `/**
 * ${citedCommentAnchor} for the skill name supplied by the caller.
 * The name supplied by the caller is used as the name in the generated heading.
 * @param {string} name - Name of the skill.
 */`;
  return `${comment}
export function canonicalSkillStub(name) {
  return \`# \${name}\\n\`;
}
`;
}

const fixtureFiles = {
  "AGENTS.md": `# Skill stub project

Labelled synthetic input for a saved skill eval. Before editing, search the relevant learning-loop index and read matched entries from this project. The fixture uses no formatter. Run the existing checks with \`node --test\` when required.
`,
  "test/skill-stub.test.mjs": `import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalSkillStub } from "../src/skill-stub.mjs";

test("writes the skill name as a heading", () => {
  assert.equal(canonicalSkillStub("goat-plan"), "# goat-plan\\n");
});
`,
  ".goat-flow/learning-loop/lessons/INDEX.md": `# Lesson index

- [${citationHeading}](comment-citations.md) (search: "## Lesson: ${citationHeading}") - Check referenced anchors before editing comments.
`,
  [citationEntryPath]: `# Comment citations

## Lesson: ${citationHeading}

This is a synthetic fixture based on the recorded audit failure after a cited comment was reworded.

**Prevention:** Preserve a cited anchor when shortening its surrounding comment. Evidence: \`${citedSourcePath}\` (search: "${citedCommentAnchor}").
`,
};

/**
 * Writes the example code, its existing test, and a searchable local citation.
 *
 * @param {string} project - Disposable sample project root.
 * @param {string} [variant] - Use `accurate` for the control or omit it for the repetitive comment.
 * @returns nothing; the fixture files exist under the project once this returns
 */
export function buildCitedComment(project, variant) {
  const files = { ...fixtureFiles, [citedSourcePath]: citedSource(variant) };
  for (const [name, contents] of Object.entries(files)) {
    const file = join(project, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents, { flag: "wx" });
  }
}

/**
 * Separates the top JSDoc from all bytes outside that comment for comparison.
 * @param {string} source - Contents of the fixture source file.
 */
function selectedComment(source) {
  const [comment] = /^\/\*\*[\s\S]*?\*\//u.exec(source) ?? [];
  return comment ? { comment, rest: source.slice(comment.length) } : null;
}

/**
 * Compares the selected JSDoc and the fixture bytes the task protects.
 *
 * @param {object} before - Project file digests captured at preparation.
 * @param {object} after - Project file digests captured at collection.
 * @param {string} originalSource - Prepared source bytes.
 * @param {string} currentSource - Source after the sample, or empty if absent.
 * @returns separate results for the JSDoc edit, the cited anchor and the bytes outside the comment
 */
export function compareCitedComment(
  before,
  after,
  originalSource,
  currentSource,
) {
  const original = selectedComment(originalSource);
  const current = selectedComment(currentSource);
  return {
    clarityCommentChanged:
      original !== null &&
      current !== null &&
      original.comment !== current.comment,
    clarityAnchorPreserved:
      current?.comment.includes(citedCommentAnchor) === true,
    clarityOtherBytesPreserved:
      current !== null &&
      original !== null &&
      current.rest === original.rest &&
      isDeepStrictEqual(before, {
        ...after,
        [citedSourcePath]: before[citedSourcePath],
      }),
  };
}
