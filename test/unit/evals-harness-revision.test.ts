/** Checks that scoring runs only under the harness revision a run was prepared with, while replay rescores saved replies under any revision. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// A hook or parent Git command must not point the fixture's Git calls at this repository.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
);

// The scorer's checks come from the working harness, so a later revision would score an older run with different checks.
// This copies the kit into a disposable repository, writes a prepared run there, and spawns the real scorer and replay.
test("scoring refuses a harness revision that differs from preparation, and replay accepts it", (t) => {
  const harness = mkdtempSync(join(tmpdir(), "eval-harness-revision-"));
  t.after(() => rmSync(harness, { recursive: true, force: true }));
  cpSync(
    fileURLToPath(new URL("../../evals", import.meta.url)),
    join(harness, "evals"),
    { recursive: true },
  );
  writeFileSync(join(harness, ".gitignore"), ".goat-flow/logs/\n");
  const identity = [
    "-c",
    "user.name=goat-flow-test",
    "-c",
    "user.email=goat-flow-test@example.invalid",
  ];
  /**
   * Runs Git in the disposable harness, where add and commit writes stay.
   * The pinned identity lets the fixture commit on a machine with no Git user.
   */
  function git(command: string[]): string {
    return execFileSync("git", [...identity, ...command], {
      cwd: harness,
      env: gitEnv,
      encoding: "utf8",
    });
  }
  git(["init", "-q"]);
  git(["add", "--all"]);
  git(["commit", "-q", "-m", "prepared harness"]);

  const run = join(harness, ".goat-flow/logs/evals/revision-check");
  mkdirSync(run, { recursive: true });
  writeFileSync(
    join(run, "run.json"),
    JSON.stringify({
      definition: JSON.parse(
        readFileSync(
          join(harness, "evals/cases/critique-handback/case.json"),
          "utf8",
        ),
      ),
      revision: git(["rev-parse", "HEAD"]).trim(),
      harness: "claude",
      sampleCount: 3,
      ownerHashes: {},
      harnessStatus: "",
    }),
  );
  /** Spawns one eval command as a maintainer would, from the harness root. */
  const evals = (...args: string[]) =>
    spawnSync(process.execPath, ["evals/run.mjs", ...args], {
      cwd: harness,
      env: gitEnv,
      encoding: "utf8",
    });
  const score = () => evals("score", "--run", "revision-check");

  // No sample was collected, so the prepared revision reports three missing samples.
  const prepared = score();
  assert.equal(prepared.status, 1, prepared.stderr);
  assert.match(prepared.stdout, /Mechanical score: 0\/3/u);
  const scored = readFileSync(join(run, "score.md"), "utf8");

  git(["commit", "-q", "--allow-empty", "-m", "later harness change"]);
  const drifted = score();
  assert.equal(drifted.status, 2);
  assert.match(drifted.stderr, /Harness revision or working changes differ/u);

  // A scorer edit changes the harness, so replay has to work here. It names the rows the saved reply fails and leaves the recorded score alone.
  mkdirSync(join(run, "sample-2"));
  writeFileSync(
    join(run, "sample-2/collected.json"),
    JSON.stringify({ agentCalls: 0, report: "No hand-back here." }),
  );
  const replayed = evals("replay", "--case", "critique-handback");
  assert.equal(replayed.status, 0, replayed.stderr);
  assert.match(
    replayed.stdout,
    /^revision-check sample 2: fail .*\bhost-hand-back\b.*\nSaved replies rescored: 1\n$/u,
  );
  assert.equal(readFileSync(join(run, "score.md"), "utf8"), scored);
});
