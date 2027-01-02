/** Test how semantic anchors read their file path and search needles, including the paths they must refuse to inspect. */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { evaluateSearchAnchors } from "../../src/cli/facts/shared/search-anchors.js";
import { stubFS } from "../fixtures/projects/index.js";

describe("semantic anchor path boundaries", () => {
  it("preserves literal backslashes in backticks and decodes quoted needles", () => {
    const needle = String.raw`Playwright\\s+MCP`;
    const fs = stubFS({
      exists: () => true,
      readFile: () => needle,
    });
    const evaluations = evaluateSearchAnchors(
      fs,
      [
        `\`src/present.ts\` (search: \`${needle}\`)`,
        `(\`src/present.ts\`, search: \`${needle}\`)`,
        `\`src/present.ts\` (search: ${JSON.stringify(needle)})`,
        `(\`src/present.ts\`, search: ${JSON.stringify(needle)})`,
        `\`src/present.ts\` (search: \`absent\\\\needle\`)`,
      ].join("\n"),
    );

    assert.deepEqual(
      evaluations.map(({ needle, status }) => ({ needle, status })),
      [
        { needle, status: "valid" },
        { needle, status: "valid" },
        { needle, status: "valid" },
        { needle, status: "valid" },
        { needle: String.raw`absent\\needle`, status: "stale" },
      ],
    );
  });

  it("does not inspect absolute or parent-traversal citation paths", () => {
    const inspectedPaths: string[] = [];
    const fs = stubFS({
      exists: (path) => {
        inspectedPaths.push(path);
        return true;
      },
      readFile: (path) => {
        inspectedPaths.push(path);
        return "needle";
      },
    });

    const evaluations = evaluateSearchAnchors(
      fs,
      [
        "`../../outside.txt` (search: `needle`)",
        "`/tmp/outside.txt` (search: `needle`)",
        "`..\\\\outside.txt` (search: `needle`)",
        "`C:\\\\outside.txt` (search: `needle`)",
      ].join("\n"),
    );

    assert.deepEqual(evaluations, []);
    assert.deepEqual(inspectedPaths, []);
  });

  it("checks path-in-parens combined citations and folds line-wrapped needles", () => {
    const fs = stubFS({
      exists: () => true,
      readFile: (path) =>
        path === "src/present.ts"
          ? "the anchor text is here on one line"
          : "unrelated file content",
    });

    const evaluations = evaluateSearchAnchors(
      fs,
      [
        "(`src/present.ts`, search: `the anchor text is here`)",
        "(`src/present.ts`, search: `the anchor text is\n   here`)",
        "(`src/present.ts`, search: `absent needle text`)",
      ].join("\n"),
    );

    assert.equal(evaluations.length, 3);
    assert.equal(evaluations[0]?.status, "valid");
    assert.equal(evaluations[0]?.filePath, "src/present.ts");
    assert.equal(evaluations[0]?.needle, "the anchor text is here");
    // A needle wrapped across lines folds to one space and still matches a single-line target.
    assert.equal(evaluations[1]?.status, "valid");
    // The combined form is extracted, so a moved or absent needle is caught, not skipped.
    assert.equal(evaluations[2]?.status, "stale");
    assert.equal(evaluations[2]?.reason, "missing-needle");
  });

  // Each needle in a multi-needle group is checked against that group's file, so a stale needle is reported even when the others match.
  // A file-shaped needle such as config.json stays a needle instead of becoming the file for the next search group.
  it("checks every needle in a multi-needle search group", () => {
    const fs = stubFS({
      exists: () => true,
      readFile: (path) =>
        path === "src/present.ts"
          ? "export const firstSymbol = true;\nexport const laterSymbol = true;\n"
          : "unrelated file content",
    });

    const evaluations = evaluateSearchAnchors(
      fs,
      [
        "`src/present.ts` (search: `firstSymbol`, `retiredSymbol`), (search: `laterSymbol`).",
        '(`src/present.ts`, search: `firstSymbol`, "retired quoted symbol")',
        "`src/present.ts` (search: `firstSymbol`, `config.json`), (search: `laterSymbol`).",
      ].join("\n"),
    );

    assert.deepEqual(
      evaluations.map(({ filePath, needle, status }) => ({
        filePath,
        needle,
        status,
      })),
      [
        { filePath: "src/present.ts", needle: "firstSymbol", status: "valid" },
        {
          filePath: "src/present.ts",
          needle: "retiredSymbol",
          status: "stale",
        },
        { filePath: "src/present.ts", needle: "laterSymbol", status: "valid" },
        { filePath: "src/present.ts", needle: "firstSymbol", status: "valid" },
        {
          filePath: "src/present.ts",
          needle: "retired quoted symbol",
          status: "stale",
        },
        { filePath: "src/present.ts", needle: "firstSymbol", status: "valid" },
        { filePath: "src/present.ts", needle: "config.json", status: "stale" },
        { filePath: "src/present.ts", needle: "laterSymbol", status: "valid" },
      ],
    );
  });

  // Authors join phrases with words or a semicolon; a dead phrase after any of them must still be reported.
  it("checks every needle joined by and, or or a semicolon in both citation styles", () => {
    const fs = stubFS({
      exists: () => true,
      readFile: () => "export const firstSymbol = true;\n",
    });

    for (const separator of [" and ", " or ", "; ", ", and ", "; or "]) {
      const needles = `\`firstSymbol\`${separator}"retired symbol"`;
      for (const citation of [
        `\`src/present.ts\` (search: ${needles})`,
        `(\`src/present.ts\`, search: ${needles})`,
      ]) {
        assert.deepEqual(
          evaluateSearchAnchors(fs, citation).map(({ needle, status }) => [
            needle,
            status,
          ]),
          [
            ["firstSymbol", "valid"],
            ["retired symbol", "stale"],
          ],
          citation,
        );
      }
    }
  });

  // A document that cites itself must not prove a dead phrase with the citation that quotes it.
  it("does not let a joined self-citation supply its own needle", () => {
    const sourcePath = "docs/guide.md";
    const content =
      "See `docs/guide.md` (search: `Current heading` and `Retired heading`).\n\n## Current heading\n";
    const fs = stubFS({ exists: () => true, readFile: () => content });

    assert.deepEqual(
      evaluateSearchAnchors(fs, content, { sourcePath }).map(
        ({ needle, status }) => [needle, status],
      ),
      [
        ["Current heading", "valid"],
        ["Retired heading", "stale"],
      ],
    );
  });
});
