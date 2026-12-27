/**
 * Real filesystem fixtures protect hook runtime generation, mirror drift checks and their fail-closed refusals.
 *
 * They cover what a maintainer sees from `node scripts/generate-hook-runtime.mjs --write` or `--check` after editing a hook source.
 * Generation must never write partial output when a source, mirror or compiler version is wrong.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { generateHookRuntime } from "../../scripts/generate-hook-runtime.mjs";

/** Create a temporary project with only the package metadata generation reads, removed when the test ends. */
function fixture(t: TestContext): string {
  const root = mkdtempSync(join(tmpdir(), "goat-hook-generation-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // Synthetic package metadata isolates generation from the developer's checkout.
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "1.19.0" }),
  );
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/typescript": { version: ts.version } },
    }),
  );
  return root;
}

/** Writes one hook source that imports a nested module, plus one hand-maintained workflow hook, into the temporary project. */
function addSources(root: string): void {
  mkdirSync(join(root, "src/hooks/nested"), { recursive: true });
  writeFileSync(
    join(root, "src/hooks/main.mts"),
    '#!/usr/bin/env node\nimport { value } from "./nested/value.mjs";\n/** Retain this source-owned license/comment contract. */\nexport const answer: number = value;\n',
  );
  writeFileSync(
    join(root, "src/hooks/nested/value.mts"),
    "export const value: number = 42;\n",
  );
  mkdirSync(join(root, "workflow/hooks"), { recursive: true });
  writeFileSync(
    join(root, "workflow/hooks/shared.mjs"),
    "export const shared = true;\n",
  );
}

// The fixture writes regex literals and constructors into hook source to check that generation stops before writing an invalid hook.
test("generation rejects shorthand pattern classes but preserves explicit ASCII and literal backslashes", (t) => {
  // Exercise each shorthand spelling the generator must refuse before it writes either runtime tree.
  for (const pattern of [
    String.raw`/\s+/u`,
    String.raw`/\S/u`,
    String.raw`/\w/u`,
    String.raw`/\d/u`,
    String.raw`/\p{Letter}/u`,
    String.raw`new RegExp("\\s")`,
    String.raw`RegExp("\\w")`,
  ]) {
    const root = fixture(t);
    addSources(root);
    writeFileSync(
      join(root, "src/hooks/main.mts"),
      `export const pattern = ${pattern};\n`,
    );
    assert.throws(
      () => generateHookRuntime(root, "--write"),
      /explicit ASCII classes/u,
    );
    assert.equal(existsSync(join(root, "workflow/hooks/main.mjs")), false);
    assert.equal(existsSync(join(root, ".goat-flow/hooks/main.mjs")), false);
  }
  // A hook author gets the same refusal for a disallowed regex in any `src/hooks` .ts helper as in the .mts entry point.
  const bundled = fixture(t);
  addSources(bundled);
  writeFileSync(
    join(bundled, "src/hooks/helper.ts"),
    String.raw`export const pattern = /\s+/u;`,
  );
  assert.throws(
    () => generateHookRuntime(bundled, "--write"),
    /explicit ASCII classes/u,
  );
  assert.equal(existsSync(join(bundled, "workflow/hooks/main.mjs")), false);

  const computed = fixture(t);
  addSources(computed);
  writeFileSync(
    join(computed, "src/hooks/main.mts"),
    'const pattern = "x"; export const value = RegExp(pattern);\n',
  );
  assert.throws(
    () => generateHookRuntime(computed, "--write"),
    /literal pattern/u,
  );
  assert.equal(existsSync(join(computed, "workflow/hooks/main.mjs")), false);
  const root = fixture(t);
  addSources(root);
  writeFileSync(
    join(root, "src/hooks/main.mts"),
    String.raw`// Documentation may name \s without becoming a pattern.
export const ascii = /[ \t\n\v\f\r]+/u;
export const literal = /\\s/u;
export const text = "\\s";
`,
  );
  generateHookRuntime(root, "--write");
  generateHookRuntime(root, "--check");
});

test("generation preserves runnable nested modules, source comments, stamps and canonical mirrors", async (t) => {
  const root = fixture(t);
  addSources(root);
  generateHookRuntime(root, "--write");
  generateHookRuntime(root, "--check");
  // Each installed module must match the bytes used to package that hook.
  for (const name of ["main.mjs", "nested/value.mjs", "shared.mjs"]) {
    const canonical = readFileSync(join(root, "workflow/hooks", name));
    assert.deepEqual(
      readFileSync(join(root, ".goat-flow/hooks", name)),
      canonical,
    );
  }
  const main = join(root, "workflow/hooks/main.mjs");
  const source = readFileSync(main, "utf8");
  assert(source.startsWith("#!/usr/bin/env node\n"));
  assert(source.includes("goat-flow-hook-version: 1.19.0"));
  assert(
    source.includes(
      "/** Retain this source-owned license/comment contract. */",
    ),
  );
  assert.equal((await import(pathToFileURL(main).href)).answer, 42);
  assert.equal(existsSync(join(root, "dist/hooks")), false);
});

test("write mode preserves timestamps for runtime files whose bytes are already current", (t) => {
  const root = fixture(t);
  addSources(root);
  generateHookRuntime(root, "--write");
  const outputs = [
    join(root, "workflow/hooks/main.mjs"),
    join(root, ".goat-flow/hooks/main.mjs"),
  ];
  const oldTime = new Date("2000-01-01T00:00:00.000Z");
  for (const output of outputs) utimesSync(output, oldTime, oldTime);
  const before = outputs.map((output) => statSync(output).mtimeMs);

  generateHookRuntime(root, "--write");

  assert.deepEqual(
    outputs.map((output) => statSync(output).mtimeMs),
    before,
  );
});

test("check refuses byte drift, missing mirrors, version drift and orphan modules without writing", (t) => {
  const root = fixture(t);
  addSources(root);
  generateHookRuntime(root, "--write");
  const canonical = join(root, "workflow/hooks/nested/value.mjs");
  const mirror = join(root, ".goat-flow/hooks/nested/value.mjs");
  // Drift in either the distribution or the installed copy must be reported without silently repairing it.
  for (const path of [canonical, mirror]) {
    writeFileSync(path, "stale output\n");
    assert.throws(
      () => generateHookRuntime(root, "--check"),
      /Hook runtime is stale/u,
      `${path}`,
    );
    assert.equal(readFileSync(path, "utf8"), "stale output\n", `${path}`);
    generateHookRuntime(root, "--write");
  }
  unlinkSync(mirror);
  assert.throws(
    () => generateHookRuntime(root, "--check"),
    /Hook runtime is stale/u,
  );
  assert.equal(existsSync(mirror), false);
  generateHookRuntime(root, "--write");
  const previous = readFileSync(canonical);
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ version: "1.19.1" }),
  );
  assert.throws(
    () => generateHookRuntime(root, "--check"),
    /Hook runtime is stale/u,
  );
  assert.deepEqual(readFileSync(canonical), previous);
  generateHookRuntime(root, "--write");
  const orphan = join(root, ".goat-flow/hooks/orphan.mjs");
  writeFileSync(orphan, "orphan runtime\n");
  // Both inspection and generation must leave an unrecognized installed module available for review.
  for (const mode of ["--check", "--write"] as const) {
    assert.throws(
      () => generateHookRuntime(root, mode),
      /Orphan installed hook/u,
      `${mode}`,
    );
    assert.equal(readFileSync(orphan, "utf8"), "orphan runtime\n", `${mode}`);
  }
});

test("missing sources, compiler mismatch and malformed input refuse generation before output writes", (t) => {
  const root = fixture(t);
  assert.throws(
    () => generateHookRuntime(root, "--check"),
    /No hook runtime sources/u,
  );
  addSources(root);
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/typescript": { version: "0.0.0" } },
    }),
  );
  assert.throws(
    () => generateHookRuntime(root, "--write"),
    /Resolved typescript differs/u,
  );
  assert.equal(existsSync(join(root, ".goat-flow/hooks")), false);
  writeFileSync(
    join(root, "package-lock.json"),
    JSON.stringify({
      packages: { "node_modules/typescript": { version: ts.version } },
    }),
  );
  writeFileSync(join(root, "src/hooks/main.mts"), "export const value: = ;\n");
  assert.throws(() => generateHookRuntime(root, "--write"));
  assert.equal(existsSync(join(root, ".goat-flow/hooks")), false);
});

// A branch switch can leave TypeScript out of sync with the lockfile.
// The fixture writes a mismatched compiler into a temporary checkout to verify the bump leaves both version files intact.
test("version bump leaves package metadata intact when the hook compiler differs from the lockfile", (t) => {
  const root = fixture(t);
  mkdirSync(join(root, "scripts"));
  copyFileSync(
    new URL("../../scripts/bump-version.sh", import.meta.url),
    join(root, "scripts/bump-version.sh"),
  );
  const compilerDirectory = join(root, "node_modules/typescript");
  mkdirSync(compilerDirectory, { recursive: true });
  writeFileSync(
    join(compilerDirectory, "package.json"),
    JSON.stringify({ type: "module", exports: "./index.js" }),
  );
  writeFileSync(
    join(compilerDirectory, "index.js"),
    'export default { version: "0.0.0" };\n',
  );
  const versionFiles = ["package.json", "package-lock.json"];
  const before = versionFiles.map((file) => readFileSync(join(root, file)));

  const result = spawnSync("bash", ["scripts/bump-version.sh", "patch"], {
    cwd: root,
    encoding: "utf8",
    timeout: 10_000,
  });

  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Run npm ci before bumping the version/u);
  assert.deepEqual(
    versionFiles.map((file) => readFileSync(join(root, file))),
    before,
  );
});

// Writes both generated launchers and spawns the old command with a script that fails if executed.
test("regeneration leaves a saved clock reminder command inert", (t) => {
  const root = fixture(t);
  const sources = join(root, "src/hooks");
  mkdirSync(sources, { recursive: true });
  for (const name of [
    "run-hook",
    "hook-launch",
    "hook-output",
    "hook-supervisor",
    "process-tree",
  ]) {
    copyFileSync(
      join(import.meta.dirname, "../../src/hooks", name + ".mts"),
      join(sources, name + ".mts"),
    );
  }
  const hooks = join(root, ".goat-flow/hooks");
  const shared = "workflow/hooks/hook-launch-runtime.mjs";
  mkdirSync(join(root, "workflow/hooks"), { recursive: true });
  copyFileSync(join(import.meta.dirname, "../..", shared), join(root, shared));
  const script = ".goat-flow/hooks/milestone-timing.mjs";
  writeFileSync(
    join(sources, "milestone-timing.mts"),
    'throw new Error("retired script ran");',
  );
  const saved = [join(hooks, "run-hook.mjs"), script, "timing-codex"];
  generateHookRuntime(root, "--write");
  const result = spawnSync(process.execPath, saved, {
    cwd: root,
    input: "{}",
    encoding: "utf8",
    timeout: 5000,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout + result.stderr, "");
});
