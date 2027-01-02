/**
 * Exercises corpus integrity through the public Node self-test entrypoints of both policy hooks.
 *
 * A corrupted, filtered or miscounted corpus must make `--self-test` refuse, so a self-test never passes with rows missing.
 * Run it after changing a policy corpus or the self-test row counts.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";

const sourceHooks = resolve(import.meta.dirname, "../../workflow/hooks");

/** Build a corpus row that the named policy must allow, in the given self-test tiers. */
function allowRow(policy: string, membership = ["smoke", "full"]) {
  return {
    id: "fixture-" + policy,
    policy,
    membership,
    input: { kind: "check", command: "echo safe" },
    setup: { cwd: "$REFERENCE", files: [], environment: {} },
    availabilityCase: false,
    expected: { status: 0, stdoutBase64: "", stderrBase64: "" },
    predicates: { requiresAvailable: true },
  };
}

/**
 * Run one policy's self-test against a copy of the shipped hooks with a replacement corpus.
 * It writes the copy into a temporary folder that is always removed.
 */
function selfTest(
  policy: string,
  corpus: unknown,
  option = "--self-test=full",
) {
  const root = mkdtempSync(join(tmpdir(), "goat-corpus-integrity-"));
  const hooks = join(root, "hooks");
  try {
    cpSync(sourceHooks, hooks, { recursive: true });
    writeFileSync(
      join(hooks, "deny-dangerous/corpus.json"),
      JSON.stringify(corpus),
    );
    return spawnSync(process.execPath, [join(hooks, policy + ".mjs"), option], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 10000,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

const full = JSON.parse(
  readFileSync(join(sourceHooks, "deny-dangerous/corpus.json"), "utf8"),
);
const rows = full.rows
  .filter((row: { membership: string[] }) => row.membership.includes("smoke"))
  .map((row: object) => ({ ...row, membership: ["smoke"] }));
const smoke = { ...full, rows, caseCount: rows.length, subset: "smoke" };

for (const policy of ["deny-dangerous", "deny-git-mutations"]) {
  test(`${policy} runs its smoke cases on the consumer projection`, () => {
    assert.equal(smoke.caseCount, 170);
    const result = selfTest(policy, smoke, "--self-test=smoke");
    assert.equal(result.status, 0, result.stderr);
    assert.match(
      result.stdout,
      policy === "deny-dangerous"
        ? /PASS:.*executed=41, skipped=129/u
        : /PASS:.*executed=113, skipped=57/u,
    );
  });
  for (const option of ["--self-test", "--self-test=full"]) {
    test(`${policy} explains why ${option} cannot run on the consumer projection`, () => {
      const result = selfTest(policy, smoke, option);
      assert.equal(result.status, 1, result.stderr);
      assert.doesNotMatch(result.stdout + result.stderr, /PASS:/u);
      assert.match(
        result.stderr,
        /smoke-only.*--self-test=smoke.*framework checkout/iu,
      );
    });
  }
  const other =
    policy === "deny-dangerous" ? "deny-git-mutations" : "deny-dangerous";
  for (const fixture of [
    { name: "empty corpus", corpus: { caseCount: 0, rows: [] } },
    {
      name: "wrong complete count",
      corpus: { caseCount: 2, rows: [allowRow(policy)] },
    },
    {
      name: "empty mode selection",
      corpus: { caseCount: 1, rows: [allowRow(policy, ["smoke"])] },
    },
    {
      name: "empty policy selection",
      corpus: { caseCount: 1, rows: [allowRow(other)] },
    },
  ]) {
    test(`${policy} self-test refuses ${fixture.name}`, () => {
      const result = selfTest(policy, fixture.corpus);
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /FAIL:/u);
      assert.doesNotMatch(result.stdout, /PASS:/u);
    });
  }
  test(`${policy} validates the complete count before filtering a nonempty selection`, () => {
    const result = selfTest(policy, {
      caseCount: 2,
      rows: [allowRow(policy), allowRow(other)],
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /PASS:.*executed=1, skipped=1/u);
  });
}
