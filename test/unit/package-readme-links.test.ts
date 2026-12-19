/**
 * Unit tests for local links in the packed README and nested Markdown guides.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import {
  extractPackageLocalReadmeLinks,
  npmLaunch,
  parsePackFileList,
  validatePackageReadmeLinks,
} from "../../scripts/check-package-readme-links.mjs";

describe("package README link validation", () => {
  it("extracts relative Markdown links and ignores external or anchor links", () => {
    assert.deepEqual(
      extractPackageLocalReadmeLinks(
        [
          "[CLI](docs/cli.md)",
          "![Preview](docs/assets/dashboard-preview.png)",
          "[External](https://example.invalid/docs/cli.md)",
          "[Anchor](#usage)",
        ].join("\n"),
      ),
      ["docs/assets/dashboard-preview.png", "docs/cli.md"],
    );
  });

  it("fails links that exist in the repo but are absent from npm pack output", () => {
    const result = validatePackageReadmeLinks(
      "[CLI](docs/cli.md)\n[Dashboard](docs/dashboard.md)\n",
      ["README.md", "docs/cli.md"],
    );

    assert.deepEqual(result.links, ["docs/cli.md", "docs/dashboard.md"]);
    assert.deepEqual(result.missing, ["docs/dashboard.md"]);
  });

  it("resolves sibling and parent links from the nested guide that contains them", () => {
    const source = "docs/coding-standards/conventions.md";
    const markdown = [
      "[Testing](testing.md#checks)",
      "[CLI](../cli.md#install)",
      "[Overview](../../README.md)",
      "[On this page](#testing)",
    ].join("\n");
    const result = validatePackageReadmeLinks(
      markdown,
      [source, "docs/cli.md", "README.md", "testing.md"],
      source,
    );

    assert.deepEqual(result.links, [
      "README.md",
      "docs/cli.md",
      "docs/coding-standards/testing.md",
    ]);
    // A file with the same name at the archive root cannot satisfy a sibling link.
    assert.deepEqual(result.missing, ["docs/coding-standards/testing.md"]);
  });

  it("reports workflow links to omitted source files and paths above the package root", () => {
    const source = "workflow/hooks/README.md";
    const result = validatePackageReadmeLinks(
      "[Captures](../../src/cli/hook-provider-captures.ts)\n[Outside](../../../README.md)",
      [source, "README.md"],
      source,
    );

    assert.deepEqual(result.missing, [
      "../README.md",
      "src/cli/hook-provider-captures.ts",
    ]);
  });

  it("ignores links in fenced examples and resumes checking after the closing fence", () => {
    const result = validatePackageReadmeLinks(
      [
        "```markdown",
        "[Example](unpacked.md)",
        "```",
        "~~~md",
        "![Example](unpacked.png)",
        "~~~",
        "[Dashboard](docs/dashboard.md)",
      ].join("\n"),
      ["README.md"],
    );

    assert.deepEqual(result.missing, ["docs/dashboard.md"]);
  });

  it("parses npm pack dry-run JSON paths", () => {
    assert.deepEqual(
      parsePackFileList(
        JSON.stringify([
          {
            files: [
              { path: "README.md" },
              { path: "docs/cli.md" },
              { path: "docs/assets/dashboard-preview.png" },
            ],
          },
        ]),
      ),
      ["README.md", "docs/assets/dashboard-preview.png", "docs/cli.md"],
    );
  });
});

// Linux CI never starts the Windows branch, so these cases model a Windows npm install on any host.
describe("npm launch for npm pack", () => {
  const node = join("nodejs", "node.exe");
  const besideNode = join("nodejs", "node_modules", "npm", "bin", "npm-cli.js");

  it("starts npm directly outside Windows", () => {
    assert.deepEqual(
      npmLaunch("linux", {}, node, () => false),
      ["npm"],
    );
  });

  it("starts npm's Node entrypoint on Windows, preferring the one npm run names", () => {
    const named = join("npm-run", "npm-cli.js");
    assert.deepEqual(
      npmLaunch("win32", { npm_execpath: named }, node, () => true),
      [node, named],
    );
    assert.deepEqual(
      npmLaunch("win32", {}, node, (path) => path === besideNode),
      [node, besideNode],
    );
  });

  it("refuses to fall back to the npm shim when Windows has no npm-cli.js", () => {
    assert.throws(
      () => npmLaunch("win32", { PATH: "" }, node, () => false),
      /npm-cli\.js not found/u,
    );
  });
});
