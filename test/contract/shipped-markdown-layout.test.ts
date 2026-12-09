/** Keep prose headings and paragraphs readable in Markdown shipped from workflow/. */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { it } from "node:test";
import {
  advanceMarkdownFenceState,
  type MarkdownFence,
} from "../../src/cli/facts/shared/search-anchors.js";

/** Report physical line numbers so a failing repository check points straight to the edit. */
function layoutIssues(text: string): string[] {
  // A final newline terminates the last line. Only additional newlines count as blank lines.
  const lines = text.replace(/\r?\n$/u, "").split(/\r?\n/u);
  const bodyStart = lines[0] === "---" ? lines.indexOf("---", 1) + 1 : 0;
  const issues: string[] = [];
  let fence: MarkdownFence | null = null;
  for (const [index, line] of lines.entries()) {
    if (index < bodyStart) continue;
    const next = advanceMarkdownFenceState(line, fence);
    fence = next.activeFence;
    // Fenced lines are examples, not prose, and the first body line may be a heading because nothing in the body precedes it.
    if (fence || next.isFenceLine || index === bodyStart) continue;

    const previousIsBlank = lines[index - 1]?.trim() === "";
    if (previousIsBlank && line.trim() === "") {
      issues.push(`${index + 1}: consecutive blank lines`);
    } else if (!previousIsBlank && /^#{1,6}(?:[ \t]|$)/u.test(line)) {
      issues.push(`${index + 1}: missing blank line above heading`);
    }
  }
  return issues;
}

it("keeps shipped workflow Markdown free of doubled blank lines and crowded headings", () => {
  const root = resolve(import.meta.dirname, "../..");
  const pages = readdirSync(join(root, "workflow"), {
    recursive: true,
    withFileTypes: true,
  })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();

  assert.ok(pages.length > 0, "expected Markdown under workflow/");
  const issues = pages.flatMap((path) =>
    layoutIssues(readFileSync(path, "utf8")).map(
      (issue) => `${relative(root, path)}:${issue}`,
    ),
  );
  assert.deepEqual(issues, []);
});

it("reports the second blank line and the heading that touches preceding text", () => {
  // The fixture holds both defects: a doubled blank line above Toolchain probe and prose touching Verification Gate.
  const lines = [
    "- `.goat-flow/logs/sessions/` - for session logs (if not already created by step 01)",
    "",
    " ",
    "## Toolchain probe",
    "",
    "The revision assigns actions to the component and replaces unsupported importance and reassurance with observable behaviour.",
    "## Verification Gate",
  ];
  assert.deepEqual(layoutIssues(lines.join("\r\n")), [
    "3: consecutive blank lines",
    "7: missing blank line above heading",
  ]);
});

it("allows a heading at the start of a file or immediately after frontmatter", () => {
  assert.deepEqual(layoutIssues("# Step 04 - Architecture + Code Map\n\n"), []);
  assert.deepEqual(
    layoutIssues(
      '---\ngoat-flow-reference-version: "1.19.0"\n\n\n# comment\n---\n# goat-qa Execution\n',
    ),
    [],
  );
});

it("skips fenced examples and indented subheadings, then checks the next prose heading", () => {
  const lines = [
    "# Execution loop",
    "   ### READ",
    "````markdown",
    "text",
    "## Verification Gate",
    "```",
    "",
    "",
    "````",
    "## Toolchain probe",
  ];
  assert.deepEqual(layoutIssues(lines.join("\n")), [
    "10: missing blank line above heading",
  ]);
});
