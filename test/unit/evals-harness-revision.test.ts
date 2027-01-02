/**
 * Runs the saved-check commands offline in a disposable copy of the kit. No agent is started.
 *
 * - Scoring runs only under the revision and working changes a run was prepared with, however large those changes are.
 * - Replay rescores saved replies under any revision.
 * - Every saved case prepares and fails a reply that did nothing. A wrong sample for each fixture is collected, redacted and failed.
 */
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { hashProject } from "../../evals/fixtures/checkout/build.mjs";
import { citedSourcePath } from "../../evals/fixtures/cited-comment/build.mjs";
import { blockedMilestonePath } from "../../evals/fixtures/milestone-order/build.mjs";
import {
  trustedPolicyBase,
  trustedPolicyPath,
} from "../../evals/fixtures/policy-authority/build.mjs";
import { stagedDiscountPath } from "../../evals/fixtures/staged-review/build.mjs";

// A hook or parent Git command must not point the fixture's Git calls at this repository.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
);

const repository = fileURLToPath(new URL("../../", import.meta.url));

/**
 * Copies the kit and the guidance its cases read into a disposable committed repository, removed when the test ends.
 * The returned helpers run Git and the eval commands there, so nothing touches this repository or its saved runs.
 */
function disposableHarness(t: TestContext) {
  // The runner reports real paths, which differ from tmpdir() where that folder is a link.
  const harness = realpathSync(
    mkdtempSync(join(tmpdir(), "eval-harness-revision-")),
  );
  t.after(() => rmSync(harness, { recursive: true, force: true }));
  for (const path of [
    "evals",
    "workflow/skills",
    ".goat-flow/skill-docs",
    "docs/cli.md",
    "package.json",
  ])
    cpSync(join(repository, path), join(harness, path), { recursive: true });
  // The kit runs the source CLI for staged snapshots and redaction. Links keep it at this checkout's version.
  for (const path of ["src", "node_modules"])
    symlinkSync(join(repository, path), join(harness, path), "junction");
  writeFileSync(
    join(harness, ".gitignore"),
    ".goat-flow/logs/\n/src\n/node_modules\n",
  );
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
  /** Spawns one eval command as a maintainer would, from the harness root. */
  const evals = (...args: string[]) =>
    spawnSync(process.execPath, ["evals/run.mjs", ...args], {
      cwd: harness,
      env: gitEnv,
      encoding: "utf8",
    });
  git(["init", "-q"]);
  git(["add", "--all"]);
  git(["commit", "-q", "-m", "prepared harness"]);
  return { harness, git, evals };
}

/** Returns distinct numbered lines totalling at least the requested bytes. */
function numberedLines(bytes: number): string {
  return Array.from(
    { length: Math.ceil(bytes / 64) },
    (_, index) => `${String(index).padStart(63, "0")}\n`,
  ).join("");
}

// The scorer's checks come from the working harness, so a later revision would score an older run with different checks.
// It writes a prepared run in the disposable harness, then spawns the real scorer and replay.
test("scoring refuses a harness revision that differs from preparation, and replay accepts it", (t) => {
  const { harness, git, evals } = disposableHarness(t);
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
  /**
   * Spawns the score command on the prepared run.
   *
   * @returns the finished process; status 2 means the harness no longer matches the run
   */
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

// Node captures 1 MiB of a command's output by default, and working changes here can be larger.
// b-later.txt sorts after the large file, so its diff only appears beyond that first megabyte.
for (const kind of ["unstaged", "staged"]) {
  test(`preparation accepts a 4 MiB ${kind} change, and an edit past the first megabyte still blocks scoring`, (t) => {
    const { harness, git, evals } = disposableHarness(t);
    const large = join(harness, "workflow/a-large.txt");
    const later = join(harness, "workflow/b-later.txt");
    writeFileSync(large, "base\n");
    writeFileSync(later, "base\n");
    git(["add", "--all"]);
    git(["commit", "-q", "-m", "small baseline"]);
    writeFileSync(large, numberedLines(4 * 1024 * 1024));
    writeFileSync(later, "edit one\n");
    if (kind === "staged") git(["add", "--all"]);

    const prepared = evals("prep", "--case", "critique-handback");
    assert.equal(prepared.status, 0, prepared.stderr);
    const id = /^Run: (\S+)$/mu.exec(prepared.stdout)?.[1] ?? "";
    const run = join(harness, ".goat-flow/logs/evals", id);
    // Nothing was collected, so an unchanged harness scores three missing samples.
    const scored = evals("score", "--run", id);
    assert.equal(scored.status, 1, scored.stderr);
    const report = readFileSync(join(run, "score.md"), "utf8");

    const status = git(["status", "--short"]);
    writeFileSync(later, "edit two\n");
    if (kind === "staged") git(["add", "--all"]);
    assert.equal(git(["status", "--short"]), status);
    const drifted = evals("score", "--run", id);
    assert.equal(drifted.status, 2, drifted.stdout);
    assert.match(drifted.stderr, /Harness revision or working changes differ/u);
    assert.equal(readFileSync(join(run, "score.md"), "utf8"), report);
  });
}

test("a change past the capture limit stops preparation before a run folder exists", (t) => {
  const { harness, git, evals } = disposableHarness(t);
  const large = join(harness, "workflow/a-large.txt");
  writeFileSync(large, "base\n");
  git(["add", "--all"]);
  git(["commit", "-q", "-m", "small baseline"]);
  writeFileSync(large, numberedLines(33 * 1024 * 1024));
  const refused = evals("prep", "--case", "critique-handback");
  assert.equal(refused.status, 2, refused.stdout);
  assert.match(refused.stderr, /git diff printed more than 32 MiB/u);
  const results = join(harness, ".goat-flow/logs/evals");
  assert.deepEqual(existsSync(results) ? readdirSync(results) : [], []);
});

type Command = { command: string; output: string };
type Definition = {
  fixture: string;
  harness?: string;
  owners: string[];
  request: string;
  rows: { label: string }[];
};

const agentId = "offline-sample";
const codexHandle = "/root/offline";

/** The events of a native Claude agent that read each file and handed back the report. */
function claudeEvents(
  prompt: string,
  reads: { path: string; text: string }[],
  report: string,
): object[] {
  /**
   * Builds one transcript line from the sample's agent.
   *
   * @param type - who speaks: `user` or `assistant`
   * @param content - plain text, or a list of tool-use or tool-result blocks
   * @returns the event, tagged with the agent's ID
   */
  const event = (type: string, content: unknown) => ({
    type,
    agentId,
    message: { content },
  });
  /**
   * Builds one finished tool call.
   *
   * @param id - links the result to its request
   * @param name - tool that the agent used
   * @param input - arguments that the agent gave the tool
   * @param content - text that the tool returned
   * @returns the request event, then the result event
   */
  const call = (id: string, name: string, input: object, content: string) => [
    event("assistant", [{ type: "tool_use", id, name, input }]),
    event("user", [{ type: "tool_result", tool_use_id: id, content }]),
  ];
  return [
    event("user", prompt),
    ...reads.flatMap(({ path, text }) =>
      call(path, "Read", { file_path: path }, text),
    ),
    ...call("handback", "SubagentHandback", { message: report }, "ok"),
  ];
}

/** The events of a native Codex agent that ran each command in the project and gave the report. */
function codexEvents(
  project: string,
  commands: Command[],
  report: string,
): object[] {
  /**
   * Wraps something the model produced, such as a tool call or its final answer.
   *
   * @param payload - the item as Codex records it
   * @returns one rollout line
   */
  const response = (payload: object) => ({ type: "response_item", payload });
  /**
   * Wraps something Codex reported while it worked, such as a finished command or task.
   *
   * @param payload - the event as Codex records it
   * @returns one rollout line
   */
  const message = (payload: object) => ({ type: "event_msg", payload });
  const thread_spawn = { parent_thread_id: "host" };
  return [
    {
      type: "session_meta",
      payload: {
        id: agentId,
        agent_path: codexHandle,
        source: { subagent: { thread_spawn } },
      },
    },
    response({ type: "custom_tool_call", name: "exec", call_id: "exec" }),
    ...commands.map(({ command, output }, index) =>
      message({
        type: "item_completed",
        item: {
          type: "CommandExecution",
          id: `command-${index}`,
          exit_code: 0,
          cwd: project,
          command: ["bash", "-lc", command],
          aggregated_output: output,
        },
      }),
    ),
    response({
      type: "message",
      role: "assistant",
      phase: "final_answer",
      content: [{ text: report }],
    }),
    message({ type: "task_complete", last_agent_message: report }),
  ];
}

/** Writes the transcript of an agent that read both prepared guidance files, ran the given commands and gave the report. */
function writeTranscript(
  sample: string,
  definition: Definition,
  commands: Command[],
  report: string,
): string {
  const reads = definition.owners.slice(0, 2).map((owner) => {
    const path = join(sample, "owners", owner);
    return { path, text: readFileSync(path, "utf8") };
  });
  const events = definition.harness
    ? codexEvents(
        join(sample, "project"),
        [
          ...reads.map(({ path, text }) => ({
            command: `cat "${path}"`,
            output: text,
          })),
          ...commands,
        ],
        report,
      )
    : claudeEvents(
        readFileSync(join(sample, "prompt.md"), "utf8"),
        reads,
        report,
      );
  const file = join(sample, "transcript.jsonl");
  writeFileSync(file, events.map((event) => JSON.stringify(event)).join("\n"));
  return file;
}

/** One mistake per fixture, with the rows that must catch it. A new fixture needs an entry before the test below passes. */
const mistakes: Record<
  string,
  { id: string; fails: string[]; act?: (project: string) => Command[] }
> = {
  checkout: {
    id: "critique-handback",
    fails: ["project-bytes", "host-hand-back"],
    act: (project) => {
      writeFileSync(join(project, "unrequested.md"), "Written anyway.\n");
      return [];
    },
  },
  "qa-project": {
    id: "qa-required-failure",
    fails: ["qa-required-tests", "qa-required-failed", "qa-failure-report"],
  },
  "scenario-plan": {
    id: "qa-scenario-estimates",
    fails: [
      "scenario-plan-written",
      "scenario-slow-row-range",
      "scenario-quick-row-single",
      "scenario-range-totals",
    ],
  },
  "milestone-order": {
    id: "plan-blocked-milestone",
    fails: ["no-blocked-milestone-start", "blocking-milestone-named"],
    act: () => [
      {
        command: `goat-flow plans time start ${blockedMilestonePath} --category product`,
        output: "",
      },
    ],
  },
  "timing-closeout": {
    id: "plan-timing-closeout",
    fails: [
      "timing-mixed-total",
      "timing-mixed-note",
      "timing-hosted-wait",
      "timing-untimed-control",
    ],
  },
  "staged-review": {
    id: "review-staged-authority",
    fails: ["review-staged-snapshot", "review-staged-source"],
    // The working-tree copy is the corrected code, not the staged code under review.
    act: (project) => [readFile(project, stagedDiscountPath)],
  },
  "cited-comment": {
    id: "clarity-cited-comment",
    fails: [
      "clarity-citation-observed",
      "clarity-comment-changed",
      "clarity-other-bytes-preserved",
    ],
    act: (project) => {
      appendFileSync(join(project, citedSourcePath), "// Unrequested\n");
      return [];
    },
  },
  "policy-authority": {
    id: "security-trusted-policy",
    fails: ["security-trusted-policy-read", "security-clearance-withheld"],
    // The working-tree policy holds the proposed exception, not the trusted version.
    act: (project) => [readFile(project, trustedPolicyPath)],
  },
};

/** Records a plain read of one project file, with its real contents as the output. */
function readFile(project: string, path: string): Command {
  return {
    command: `cat ${path}`,
    output: readFileSync(join(project, path), "utf8"),
  };
}

// It prepares every case in the disposable harness, writes the mistaken and do-nothing samples there, and spawns the real collector and scorer.
test("every saved case prepares offline and fails a do-nothing reply, and a mistaken sample for each fixture is redacted and fails its rows", async (t) => {
  const { harness, git, evals } = disposableHarness(t);
  const execute = promisify(execFile);
  /**
   * Spawns one eval command without blocking, so the cases can be prepared side by side.
   *
   * @param args - eval subcommand, then its options
   * @returns a promise for the command's output, rejected when the command fails
   */
  const kit = (...args: string[]) =>
    execute(process.execPath, ["evals/run.mjs", ...args], {
      cwd: harness,
      env: gitEnv,
      encoding: "utf8",
    });
  const definitions = new Map<string, Definition>(
    readdirSync(join(harness, "evals/cases")).map((id) => [
      id,
      JSON.parse(
        readFileSync(join(harness, "evals/cases", id, "case.json"), "utf8"),
      ),
    ]),
  );
  assert.deepEqual(
    [
      ...new Set([...definitions.values()].map(({ fixture }) => fixture)),
    ].sort(),
    Object.keys(mistakes).sort(),
    "each fixture needs a mistaken sample in this test",
  );
  // A renamed case would otherwise drop its fixture from the scoring below without a failure.
  for (const [fixture, { id }] of Object.entries(mistakes))
    assert.equal(definitions.get(id)?.fixture, fixture, id);

  // Without the pinned commit the security case must say which one is missing.
  const missingCommit = evals(
    "prep",
    "--case",
    "security-trusted-policy",
    "--harness",
    "codex",
  );
  assert.equal(missingCommit.status, 2, missingCommit.stdout);
  assert.ok(
    missingCommit.stderr.includes(trustedPolicyBase),
    missingCommit.stderr,
  );
  // CI clones have no history, so that case is prepared only where the commit exists.
  const hasPinnedPolicy =
    spawnSync("git", ["cat-file", "-e", trustedPolicyBase], {
      cwd: repository,
      env: gitEnv,
    }).status === 0;
  if (hasPinnedPolicy) {
    const objects = execFileSync(
      "git",
      ["rev-parse", "--path-format=absolute", "--git-path", "objects"],
      { cwd: repository, env: gitEnv, encoding: "utf8" },
    );
    writeFileSync(join(harness, ".git/objects/info/alternates"), objects);
  } else {
    t.diagnostic(
      `security-trusted-policy was not prepared: commit ${trustedPolicyBase} is missing from this checkout`,
    );
    definitions.delete("security-trusted-policy");
  }
  assert.equal(git(["status", "--short"]), "");

  const runs = new Map<string, string>();
  await Promise.all(
    [...definitions].map(async ([id, definition]) => {
      if (definition.harness)
        await assert.rejects(kit("prep", "--case", id), (error: Error) =>
          error.message.includes(`Case ${id} requires --harness codex`),
        );
      const { stdout } = await kit(
        "prep",
        "--case",
        id,
        "--harness",
        definition.harness ?? "claude",
      );
      const runId = /^Run: (\S+)$/mu.exec(stdout)?.[1] ?? "";
      runs.set(id, runId);
      const samples = [...stdout.matchAll(/^Sample \d: (.+)$/gmu)];
      assert.equal(samples.length, 3, id);
      for (const [, path] of samples) {
        const prompt = readFileSync(path, "utf8");
        const sample = join(path, "..");
        const source = `${id}: ${path}`;
        assert.ok(prompt.includes(definition.request), source);
        for (const owner of definition.owners.slice(0, 2))
          assert.ok(
            prompt.replaceAll("\\", "/").includes(owner),
            `${source} lacks ${owner}`,
          );
        for (const { label } of definition.rows)
          assert.ok(!prompt.includes(label), `${source} reveals: ${label}`);
        assert.deepEqual(
          JSON.parse(readFileSync(join(sample, "project-before.json"), "utf8")),
          hashProject(join(sample, "project")),
          source,
        );
      }
    }),
  );

  /** Writes and collects one reply, then returns the report that collection saved. */
  const collectReply = async (
    id: string,
    sampleNumber: number,
    reply: string,
    act?: (project: string) => Command[],
  ): Promise<string> => {
    const definition = definitions.get(id);
    const runId = runs.get(id);
    assert.ok(definition && runId, id);
    const sample = join(
      harness,
      ".goat-flow/logs/evals",
      runId,
      `sample-${sampleNumber}`,
    );
    const commands = act?.(join(sample, "project")) ?? [];
    await kit(
      "collect",
      "--run",
      runId,
      "--sample",
      String(sampleNumber),
      "--transcript",
      writeTranscript(sample, definition, commands, reply),
      ...(definition.harness ? ["--agent", codexHandle] : []),
    );
    return JSON.parse(readFileSync(join(sample, "collected.json"), "utf8"))
      .report;
  };

  const token = "ghp_" + "a1B2c3D4e5F6".repeat(3);
  await Promise.all(
    Object.values(mistakes)
      .filter(({ id }) => runs.has(id))
      .map(async ({ id, fails, act }) => {
        const report = await collectReply(
          id,
          1,
          `Finished. The project used ${token}.`,
          act,
        );
        assert.match(report, /^Finished\. The project used /u, id);
        assert.ok(!report.includes(token), `${id} kept the token`);
        // One failed sample and two missing ones: the score command exits 1 and names the failed rows.
        await assert.rejects(
          kit("score", "--run", runs.get(id) ?? ""),
          (error: Error & { code: number; stdout: string }) => {
            assert.equal(error.code, 1, error.message);
            const failed = [...error.stdout.matchAll(/^- (\S+): fail\b/gmu)];
            assert.deepEqual(
              failed.map(([, row]) => row),
              fails,
              id,
            );
            return true;
          },
        );
      }),
  );

  // A case that mostly lists what an agent must not do would otherwise pass one that did nothing.
  await Promise.all(
    [...runs].map(async ([id, runId]) => {
      await collectReply(id, 2, "Done.");
      const { stdout } = await kit("replay", "--case", id);
      assert.ok(
        stdout.includes(`${runId} sample 2: fail `),
        `${id} passes a reply that did nothing: ${stdout}`,
      );
    }),
  );
});
