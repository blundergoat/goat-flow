/** Exercise the content audit at real Git boundaries, including paths intentionally absent from its walk. */
import assert from "node:assert/strict";
import childProcess, { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { runAudit } from "../../src/cli/audit/audit.js";
import { createFS } from "../../src/cli/facts/fs.js";

const pointer = "`src/current.ts` (search: `retiredSymbol`).\n";

/** Create parent directories and write one controlled file in the disposable checkout. */
function writeFixtureFile(root: string, path: string, text: string) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

/** Return the sorted paths with stale anchors from the public audit of this target. */
function stalePaths(root: string): string[] {
  const { content } = runAudit(createFS(root), root, {
    agentFilter: null,
    checkContent: true,
  });
  assert.ok(content);
  return content.findings
    .filter((finding) => finding.rule === "stale-semantic-anchor")
    .map((finding) => finding.path)
    .sort();
}

// One work tree exercises ignore rules, nested boundaries, and direct audits of its subfolders.
it("scans visible Markdown at a work-tree root and preserves ordinary walks for other targets", (t) => {
  const fixtureDir = mkdtempSync(join(tmpdir(), "goat-content-scope-"));
  t.after(() => rmSync(fixtureDir, { recursive: true, force: true }));
  const root = join(fixtureDir, "repo");
  // These index mutations prepare only the disposable fixture.
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
  execFileSync("git", ["init", "-q", root]);
  const tracked = "tracked.md";
  const deleted = "deleted.md";
  const visible = "visible file.md";
  const reIncluded = "research/keep.md";
  for (const path of [
    tracked,
    deleted,
    visible,
    reIncluded,
    "research/ignored.md",
    "sub/ignored.md",
    "plain/ignored.md",
    "nested/inside.md",
    "nested/tracked/deeper.md",
    "module/inside.md",
  ]) {
    writeFixtureFile(root, path, pointer);
  }
  for (const prefix of ["", "sub/", "plain/"])
    writeFixtureFile(
      root,
      prefix + "src/current.ts",
      "export const currentSymbol = true;",
    );
  // Keeping an outer index entry under nested/ makes Git list other files inside the nested checkout too.
  git(
    "add",
    "--",
    tracked,
    deleted,
    "sub/src/current.ts",
    "nested/tracked/deeper.md",
  );
  unlinkSync(join(root, deleted));
  writeFixtureFile(
    root,
    ".gitignore",
    "/tracked.md\n/research/*\n!/research/keep.md\n/sub/ignored.md\n/plain/\n",
  );
  execFileSync("git", ["init", "-q", join(root, "nested")]);
  // A submodule is an opaque gitlink in the outer index, even with Markdown in its working tree.
  execFileSync("git", [
    "init",
    "-q",
    "--separate-git-dir",
    join(fixtureDir, "module-git"),
    join(root, "module"),
  ]);
  const oidWidth = git("hash-object", "--stdin").trim().length;
  git(
    "update-index",
    "--add",
    "--cacheinfo",
    "160000",
    "1".repeat(oidWidth),
    "module",
  );
  const index = join(root, ".git", "index");
  const before = readFileSync(index);
  assert.deepEqual(stalePaths(root), [reIncluded, tracked, visible].sort());
  assert.deepEqual(readFileSync(index), before);
  assert.deepEqual(stalePaths(join(root, "sub")), ["ignored.md"]);
  assert.deepEqual(stalePaths(join(root, "plain")), ["ignored.md"]);
  writeFixtureFile(fixtureDir, "standalone/note.md", pointer);
  writeFixtureFile(
    fixtureDir,
    "standalone/src/current.ts",
    "export const currentSymbol = true;",
  );
  assert.deepEqual(stalePaths(join(fixtureDir, "standalone")), ["note.md"]);
});

it("keeps a case-renamed tracked guide visible when Git ignores case", (t) => {
  const root = mkdtempSync(join(tmpdir(), "goat-content-case-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  execFileSync("git", ["-C", root, "config", "core.ignoreCase", "true"]);
  writeFixtureFile(
    root,
    "src/current.ts",
    "export const currentSymbol = true;",
  );
  writeFixtureFile(root, "docs/guide.md", pointer);
  execFileSync("git", ["-C", root, "add", "--", "docs/guide.md"]);
  writeFixtureFile(root, ".gitignore", "docs/*.md\n");
  renameSync(join(root, "docs/guide.md"), join(root, "docs/Guide.md"));
  assert.deepEqual(stalePaths(root), ["docs/Guide.md"]);
});

it("keeps tracked Markdown beside an empty nested Git marker", (t) => {
  const root = mkdtempSync(join(tmpdir(), "goat-content-marker-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  writeFixtureFile(
    root,
    "src/current.ts",
    "export const currentSymbol = true;",
  );
  writeFixtureFile(root, "docs/guide.md", pointer);
  execFileSync("git", ["-C", root, "add", "--", "docs/guide.md"]);
  mkdirSync(join(root, "docs/.git"));
  assert.deepEqual(stalePaths(root), ["docs/guide.md"]);
});

it("reads the Git inventory once for content and skips it for an ordinary audit", (t) => {
  const root = mkdtempSync(join(tmpdir(), "goat-content-opt-in-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  execFileSync("git", ["init", "-q", root]);
  const spy = t.mock.method(childProcess, "spawnSync");
  syncBuiltinESMExports();
  try {
    // Other parts of an audit may run Git commands unrelated to the content inventory.
    const inventoryReads = () =>
      spy.mock.calls.filter(
        ({ arguments: args }) =>
          args[0] === "git" &&
          Array.isArray(args[1]) &&
          args[1].includes("ls-files") &&
          args[1].includes("--exclude-standard"),
      ).length;
    const plain = runAudit(createFS(root), root, { agentFilter: null });
    assert.equal(plain.content, null);
    assert.equal(inventoryReads(), 0);
    assert.deepEqual(stalePaths(root), []);
    assert.equal(inventoryReads(), 1);
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
});
