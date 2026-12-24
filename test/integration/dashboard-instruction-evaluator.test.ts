/** Exercise project selection and privacy through the same dashboard server as the browser. */
import { symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  assert,
  baseUrl,
  DASHBOARD_PROJECT_PATH,
  fetchJson,
  it,
  mkdir,
  readFile,
  readdir,
  writeFile,
} from "./dashboard-server.helpers.js";
import type { evaluateInstructions } from "../../src/cli/quality/instruction-evaluator.js";

const route = "/api/instruction-evaluator";
const sentinel = "private-instruction-sentinel";
/** Encode the selected project as one query parameter even when its path contains spaces. */
const endpoint = (root: string) => route + "?path=" + encodeURIComponent(root);

/** Fetch a fresh report and verify that the response exposes neither local paths nor private text. */
async function report(root: string) {
  const { res, body } = await fetchJson(endpoint(root));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const serialized = JSON.stringify(body);
  assert.equal(serialized.includes(sentinel), false);
  assert.equal(serialized.includes(root), false);
  assert.doesNotMatch(
    serialized,
    /ENOENT|EACCES|Error:|at evaluateInstructions/,
  );
  return body as ReturnType<typeof evaluateInstructions>;
}

it("requires authorization and a real nonblank project before evaluating a GET", async () => {
  const url = endpoint(DASHBOARD_PROJECT_PATH);
  const forbidden = await fetch(baseUrl + url);
  assert.equal(forbidden.status, 403);
  assert.deepEqual(await forbidden.json(), { error: "Forbidden" });
  const unsupported = await fetchJson(url, { method: "POST" });
  assert.equal(unsupported.res.status, 405);
  assert.equal(unsupported.res.headers.get("allow"), "GET");
  for (const path of [
    route,
    endpoint(""),
    endpoint(" \t"),
    endpoint(join(DASHBOARD_PROJECT_PATH, sentinel)),
  ]) {
    const { res, body } = await fetchJson(path);
    assert.equal(res.status, 400);
    assert.equal(JSON.stringify(body).includes(sentinel), false);
    assert.equal(JSON.stringify(body).includes(DASHBOARD_PROJECT_PATH), false);
  }
});

it("isolates roots and refreshes a repeated stale script without modifying either project", async () => {
  const agentsRoot = join(dirname(DASHBOARD_PROJECT_PATH), "first");
  const claudeRoot = join(dirname(DASHBOARD_PROJECT_PATH), "second");
  await mkdir(agentsRoot);
  await mkdir(claudeRoot);
  const neither = await report(claudeRoot);
  assert.equal(neither.score, null);
  assert.deepEqual(
    neither.files.map((f) => f.state),
    ["missing", "missing"],
  );
  const agents = `Run npm run verify.\nRun npm run verify.\n${sentinel}`;
  const claude = `Never push.\n${sentinel}`;
  const pkg = join(agentsRoot, "package.json");
  await writeFile(join(agentsRoot, "AGENTS.md"), agents);
  await writeFile(pkg, '{"scripts":{}}');
  await writeFile(join(claudeRoot, "CLAUDE.md"), claude);
  const first = await report(agentsRoot);
  assert.deepEqual(first.contributors, ["AGENTS.md"]);
  assert.equal(first.findings.length, 1);
  assert.equal(first.findings[0]?.kind, "stale");
  assert.equal(first.categories[0]?.score, 0);
  const second = await report(claudeRoot);
  assert.deepEqual(second.contributors, ["CLAUDE.md"]);
  assert.deepEqual(second.findings, []);
  await writeFile(join(agentsRoot, "CLAUDE.md"), claude);
  const both = await report(agentsRoot);
  assert.deepEqual(both.contributors, ["AGENTS.md", "CLAUDE.md"]);
  assert.deepEqual(both.findings, first.findings);
  assert.equal(await readFile(pkg, "utf8"), '{"scripts":{}}');
  const scripts = JSON.stringify({
    scripts: { verify: `exit 1 # ${sentinel}` },
  });
  await writeFile(pkg, scripts);
  const fixed = await report(agentsRoot);
  assert.deepEqual(fixed.findings, []);
  assert.equal(fixed.categories[0]?.score, 100);
  assert.deepEqual(fixed.categories.slice(1), both.categories.slice(1));
  assert.deepEqual(fixed.files[1], both.files[1]);
  assert.deepEqual(await report(claudeRoot), second);
  assert.deepEqual((await readdir(agentsRoot)).sort(), [
    "AGENTS.md",
    "CLAUDE.md",
    "package.json",
  ]);
  assert.deepEqual(await readdir(claudeRoot), ["CLAUDE.md"]);
  assert.equal(await readFile(pkg, "utf8"), scripts);
  assert.equal(await readFile(join(agentsRoot, "AGENTS.md"), "utf8"), agents);
  for (const root of [agentsRoot, claudeRoot])
    assert.equal(await readFile(join(root, "CLAUDE.md"), "utf8"), claude);
});

it("withholds private instruction content, linked inputs and parsing diagnostics", async () => {
  const root = join(dirname(DASHBOARD_PROJECT_PATH), "limited");
  await mkdir(join(root, ".goat-flow"), { recursive: true });
  await writeFile(
    join(root, "AGENTS.md"),
    `${sentinel}\nRun npm run ${sentinel}\n[guide](${sentinel}.md)`,
  );
  await symlink("AGENTS.md", join(root, "CLAUDE.md"));
  await writeFile(
    join(root, ".goat-flow/config.yaml"),
    `invalid: [${sentinel}`,
  );
  const result = await report(root);
  assert.deepEqual(
    result.files.map((f) => f.state),
    ["readable", "unavailable"],
  );
  assert.equal(result.incomplete, true);
  // The instruction requires verification even though script availability is unknown.
  assert.deepEqual(
    result.categories.map((category) => category.score),
    [null, null, null, 100, null, 0],
  );
  assert.equal(result.score, 60);
  assert.deepEqual(result.contributors, ["AGENTS.md"]);
  assert.deepEqual(
    result.findings.map((f) => f.kind),
    ["stale", "coverage"],
  );
  await writeFile(
    join(root, "AGENTS.md"),
    `npm run ${sentinel}\n[guide](missing.md)`,
  );
  assert.equal((await report(root)).score, 0);
});
