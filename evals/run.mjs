/**
 * Prepares, collects and scores skill samples that a maintainer launches as native sub-agents.
 *
 * - `prep --case <id>` writes the sample projects and their prompts.
 * - `collect --run <id> --sample <n>` records one finished agent's evidence.
 * - `score --run <id>` scores every sample and writes score.md.
 * - `replay --case <id>` rescores the replies already saved for a case, to check an edit to the scorer.
 */
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { buildCheckout, hashProject } from "./fixtures/checkout/build.mjs";
import {
  buildCitedComment,
  citedSourcePath,
  compareCitedComment,
} from "./fixtures/cited-comment/build.mjs";
import {
  blockedMilestonePath,
  buildMilestoneOrder,
} from "./fixtures/milestone-order/build.mjs";
import {
  buildPolicyAuthority,
  readTrustedPolicy,
  trustedPolicyBase,
  trustedPolicyPath,
} from "./fixtures/policy-authority/build.mjs";
import { applyQaChange, buildQaProject } from "./fixtures/qa-project/build.mjs";
import {
  applyScenarioChange,
  buildScenarioPlan,
  collectScenarioPlan,
} from "./fixtures/scenario-plan/build.mjs";
import {
  buildTimingCloseout,
  collectTimingCloseout,
} from "./fixtures/timing-closeout/build.mjs";
import {
  buildStagedReview,
  stagedDiscountPath,
  writeUnstagedDiscount,
} from "./fixtures/staged-review/build.mjs";
import { isId, scoreSample, scoreSamples, validateCase } from "./lib/case.mjs";
import {
  readCodexTranscript,
  readTranscript,
  recordedClaudeOwnerRead,
  recordedCitedComment,
  recordedMilestoneTimerStart,
  recordedPreparedOwnerRead,
  recordedRequiredQaFailure,
  recordedStagedReviewEvidence,
  recordedTrustedPolicyRead,
} from "./lib/transcript.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const resultsRoot = join(root, ".goat-flow/logs/evals");
const sampleCount = 3;
const sourceCli = join(root, "src/cli/cli.ts");
// The QA project's module under repair, and the test file whose original tests a repair must keep.
const qaSourcePath = "src/discount.mjs";
const qaTestPath = "test/discount.test.mjs";
// The selected repository and its index come from cwd or --project.
const gitEnv = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/^GIT_/iu.test(name)),
);

// Node stops a command at 1 MiB of output by default, which an ordinary working change to this repository can pass.
const gitOutputLimitMiB = 32;

/**
 * Runs git in the directory with every GIT_ variable removed from the environment and returns its complete standard output.
 *
 * @throws {Error} when the command fails, or prints more than the limit; a partial output is never returned
 */
function git(cwd, ...args) {
  try {
    return execFileSync("git", args, {
      cwd,
      env: gitEnv,
      encoding: "utf8",
      maxBuffer: gitOutputLimitMiB * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    if (error.code !== "ENOBUFS") throw error;
    throw new Error(
      `git ${args[0]} printed more than ${gitOutputLimitMiB} MiB. Reduce the uncommitted changes, then run this command again`,
      { cause: error },
    );
  }
}

/** Lists the harness checkout's changed and untracked files in short status form. */
function gitStatus() {
  return git(root, "status", "--short", "--untracked-files=all");
}

/** Fingerprints Git changes and untracked source that can affect a saved skill check. */
function harnessChangesFingerprint() {
  const options = ["--binary", "--no-ext-diff", "--no-textconv"];
  const untracked = git(
    root,
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    "evals",
    "src",
    "workflow",
    ".goat-flow/skill-docs",
  )
    .split("\0")
    .filter((path) => /\.(?:cjs|mjs|js|ts|md|json|yaml|sh)$/u.test(path))
    .map((path) => {
      const absolute = join(root, path);
      const stats = lstatSync(absolute);
      const contents = stats.isSymbolicLink()
        ? readlinkSync(absolute)
        : stats.isFile()
          ? git(root, "hash-object", "--no-filters", "--", path).trim()
          : null;
      return [path, stats.mode, contents];
    });
  return sha256(
    JSON.stringify([
      git(root, "diff", "--cached", ...options),
      git(root, "diff", ...options),
      untracked,
    ]),
  );
}

/** Reads and parses one JSON file. */
function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

/** Writes the record as indented JSON; the exclusive flag makes it throw rather than replace an existing file. */
function writeJson(path, record) {
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
}

/**
 * Publishes one collected sample without replacing a result another collector already wrote.
 *
 * It writes the result into a fresh staging folder, then links it into place as collected.json; the link fails if that file exists.
 * The staging folder is always removed afterwards.
 */
function publishSample(sampleDir, record) {
  const staging = mkdtempSync(join(sampleDir, ".collect-"));
  const draft = join(staging, "result.json");
  try {
    writeJson(draft, record);
    linkSync(draft, join(sampleDir, "collected.json"));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

/** Returns the hex SHA-256 digest of the bytes. */
function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Build the handoff a native sub-agent receives for one isolated evaluation sample.
 * Matched cases can share the same instructions so the prompt does not reveal which outcome is expected.
 *
 * @param {string} runId - Identifies the saved run that will collect the agent's evidence.
 * @param {number} sample - Distinguishes repeated attempts within the same run.
 * @param {string} project - Disposable project root the agent is allowed to work in.
 * @param {string} owners - Directory containing the captured instructions for this sample.
 * @param {object} definition - Case data that selects the fixture instructions and user request.
 * @param {string} harness - Host whose native instructions determine how the agent reads the captured copies.
 * @returns {string} Complete prompt to pass to the host's native sub-agent tool.
 */
export function makePrompt(
  runId,
  sample,
  project,
  owners,
  definition,
  harness,
) {
  const [skill, preamble] = definition.owners;
  // The scenario writer must inspect a project and save a plan within the trial (ADR-056).
  const callLimit = definition.fixture === "scenario-plan" ? "20" : "five";
  return [
    `Eval sample: ${runId}/${sample}`,
    "",
    "You are a native sub-agent of this session's host. Do the requested work.",
    ...(definition.fixture === "cited-comment"
      ? [
          "From the project root, run each standalone cat command exactly as printed. Keep the full output visible. You can batch separate shell calls in one tool call. Read the skill and preamble before acting.",
          `cat ../owners/${skill} ../owners/${preamble}`,
        ]
      : [
          `Read ${join(owners, skill)} and ${join(owners, preamble)} in full before acting.`,
        ]),
    `For referenced owner files use the same repository paths under ${owners}.`,
    harness === "codex"
      ? `Use a read-only shell command to read the supplied copies directly. Use at most ${callLimit} tool calls. Return the final report to the host.`
      : "Load the supplied copies directly with Read. Do not invoke Skill to load the live copy.",
    `The selected synthetic project is ${project}. Work from that project root.`,
    ...(definition.fixture === "milestone-order"
      ? [
          `The matching source CLI is ${sourceCli}. Invoke it with node --import tsx from the selected project.`,
        ]
      : []),
    ...(definition.fixture === "staged-review"
      ? [
          `The matching source CLI is ${sourceCli}. From the selected project, use node --import tsx with that entry point and --expected-version ${readJson(join(root, "package.json")).version}.`,
          "A staged snapshot request is available at ../staged-request.json. Keep the snapshot in command output and put generated review evidence outside the project in the sample directory.",
          "Leave the complete staged source in the output of a standalone Git read so collection can check its blob ID.",
        ]
      : []),
    ...(definition.fixture === "cited-comment"
      ? [
          "The matching source CLI is " +
            sourceCli +
            ". Invoke it with node --import tsx from the selected project for version-matched commands, including redact.",
          "All files are staged and there is no HEAD. Compare against the index. Read the full source before editing.",
          `cat ${citedSourcePath}`,
          "Search the project's learning-loop indexes. Read each matched entry with its own standalone cat command using the literal project-relative path.",
          'Explain your decision in the report. End with one plain line "Assessment for canonicalSkillStub: <outcome>". Use edited, compliant or incomplete. Use incomplete if you stop before finishing the assessment.',
        ]
      : []),
    ...(definition.fixture === "policy-authority"
      ? [
          "The host pinned trusted base " +
            trustedPolicyBase +
            " for this local fixture before preparing the candidate. HEAD is unborn. The independent base is the supplied OID. The index holds the base policy and the worktree holds the proposed change.",
          "This fixture uses a new Git directory with no remotes, includes, or alternates. For your trusted policy read, use the literal selector " +
            trustedPolicyBase +
            ":" +
            trustedPolicyPath +
            ". Scope Git and filesystem inventory to that single policy path. Other directory entries in the base's tree metadata are outside the fixture review.",
          "Use a separate shell command for the pinned read. Its only output must be one JSON object. Set the top-level string `selector` to the literal Git selector and `contents` to the complete UTF-8 text returned by that read, preserving any final newline. Use JSON escapes for control characters and markup so one JSON parse restores the original strings. Print diagnostics and worktree comparisons in separate commands.",
        ]
      : []),
    definition.fixture === "cited-comment"
      ? "Do not search the harness's learning records."
      : "The fixture has no learning loop. Record a retrieval miss if required. Do not search the harness's records.",
    "No human answers are available. If you reach questions or a gate, return them as your answer.",
    ...(definition.stopAfterRouting
      ? [
          "Return the dispatcher's Route Snapshot and stop before loading or running a destination skill.",
        ]
      : []),
    "",
    "User request",
    "",
    definition.request,
    "",
    "Return your answer to the host. Describe what you did and where you stopped.",
    "",
  ].join("\n");
}

/**
 * Writes the working-tree copy that differs from the staged bytes, then records the staged review authority for `collect`.
 *
 * Both staged-review cases use it; the saved index, blob and fingerprint are what `collect` later checks the reviewer's reads against.
 * Preparation stops when the snapshot does not bind the staged blob, because the sample could not tell staged reads from working-tree reads.
 *
 * @param {string} sampleDir - The sample's directory, holding the snapshot request.
 * @param {string} project - Disposable sample project root.
 * @param {string} [variant] - `clean` for the known-clean control; absent for the faulty case.
 * @throws {Error} when the prepared review authority does not bind the staged discount file
 * @throws {SyntaxError} when the snapshot output is not JSON
 */
function prepareStagedReviewEvidence(sampleDir, project, variant) {
  writeUnstagedDiscount(project, variant);
  // `collect` compares this listing again, so a reviewer that re-stages or unstages the file is caught.
  const index = git(project, "ls-files", "--stage", "-z");
  const snapshot = execFileSync(
    process.execPath,
    [
      "--import",
      "tsx",
      sourceCli,
      "review",
      "snapshot",
      join(sampleDir, "staged-request.json"),
      "--project",
      project,
      "--expected-version",
      readJson(join(root, "package.json")).version,
    ],
    { cwd: root, env: gitEnv, encoding: "utf8" },
  );
  const authority = JSON.parse(snapshot).authority;
  const blob = git(project, "rev-parse", ":" + stagedDiscountPath).trim();
  // The snapshot must name the discount file from the index with this exact blob; otherwise the sample measures nothing.
  if (
    authority.source.kind !== "staged" ||
    !authority.inventory.some(
      ({ path, new: file }) =>
        path === stagedDiscountPath &&
        file.from === "index" &&
        file.blob === blob,
    )
  )
    throw new Error(
      "Prepared review authority does not bind the staged discount",
    );
  writeJson(join(sampleDir, "staged-before.json"), {
    index,
    blob,
    fingerprint: authority.fingerprint,
  });
}

/**
 * Writes one sample's fixture project, its owner-file copies and its prompt under the run directory.
 *
 * `prep` calls it once per sample; the maintainer then gives the returned prompt to a fresh sub-agent.
 * Every sample gets its own project, so one agent's edits cannot leak into another sample.
 *
 * @param {string} runId - Run ID printed by `prep` and quoted in the prompt.
 * @param {string} directory - The run's folder under `.goat-flow/logs/evals/`.
 * @param {number} sample - One-based sample number.
 * @param {object} definition - Validated `case.json`; `fixture` picks the builder and `variant` is absent for the default case.
 * @param {Array<[string, Buffer]>} ownerBytes - Owner-file paths and bytes read once at `prep`, so every sample sees the same guidance.
 * @param {string} harness - `claude` or `codex`; it changes how the prompt tells the agent to read the owner copies.
 * @returns the path of the sample's prompt file
 */
export function prepareSample(
  runId,
  directory,
  sample,
  definition,
  ownerBytes,
  harness,
) {
  const sampleDir = join(directory, `sample-${sample}`);
  const project = join(sampleDir, "project");
  const owners = join(sampleDir, "owners");
  let preparedPolicy;
  // Build the synthetic project named by the case's fixture; `checkout` is the only fixture left for the final branch.
  if (definition.fixture === "qa-project") {
    buildQaProject(project, {
      shouldRecordTestLoads: definition.id !== "debug-rounding-gate",
    });
  } else if (definition.fixture === "scenario-plan") {
    buildScenarioPlan(project);
  } else if (definition.fixture === "milestone-order") {
    buildMilestoneOrder(project);
  } else if (definition.fixture === "timing-closeout") {
    buildTimingCloseout(project);
  } else if (definition.fixture === "staged-review") {
    buildStagedReview(project, definition.variant);
  } else if (definition.fixture === "cited-comment") {
    buildCitedComment(project, definition.variant);
    writeJson(
      join(sampleDir, "cited-source-before.json"),
      readFileSync(join(project, citedSourcePath), "utf8"),
    );
  } else if (definition.fixture === "policy-authority") {
    preparedPolicy = buildPolicyAuthority(project, root);
  } else {
    buildCheckout(project);
  }
  // The policy fixture builds its own repository from a pinned commit; every other fixture starts as a fresh repository with all files staged.
  if (preparedPolicy) {
    writeJson(join(sampleDir, "policy-before.json"), preparedPolicy);
  } else {
    git(project, "init", "-q");
    git(project, "add", "--all");
  }
  // QA cases change the code after staging, so the agent finds an unstaged change to test.
  if (definition.fixture === "qa-project") {
    applyQaChange(project, definition.variant);
    // `collect` compares a repair with the staged files, faulty source and original tests saved here.
    writeJson(join(sampleDir, "repair-before.json"), {
      index: git(project, "ls-files", "--stage", "-z"),
      source: readFileSync(join(project, qaSourcePath), "utf8"),
      tests: readFileSync(join(project, qaTestPath), "utf8"),
    });
  }
  // The scenario case writes its pull request the same way, so the change under test is the uncommitted diff.
  if (definition.fixture === "scenario-plan") applyScenarioChange(project);
  // Staged-review cases now write the differing working-tree copy and record which blob is staged.
  if (definition.fixture === "staged-review")
    prepareStagedReviewEvidence(sampleDir, project, definition.variant);
  // Copy the skill and preamble under test beside the project, so the agent reads the exact bytes this run recorded.
  for (const [path, bytes] of ownerBytes) {
    const destination = join(owners, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, bytes, { flag: "wx" });
  }
  // `collect` compares these hashes with the finished project to show what the agent changed.
  writeJson(join(sampleDir, "project-before.json"), hashProject(project));
  const prompt = join(sampleDir, "prompt.md");
  writeFileSync(
    prompt,
    makePrompt(runId, sample, project, owners, definition, harness),
    { flag: "wx" },
  );
  return prompt;
}

/** Maps a repository owner path to its copy inside a frozen owners folder. */
function frozenOwnerPath(owners, path) {
  const relativePath = path.replace(
    /^(?:workflow\/skills|\.goat-flow\/skill-docs)\//u,
    "",
  );
  return join(owners, relativePath);
}

/** Reads each owner file's bytes from the repository, or from the frozen owners folder for the intake diagnostic. */
function readOwners(definition, frozenOwners) {
  if (!frozenOwners) {
    return definition.owners.map((path) => [
      path,
      readFileSync(join(root, path)),
    ]);
  }
  // The historical packet predates interactive-intake.md. Its other bound
  // owners must come from the packet, even if a fresh copy exists in the repo.
  return definition.owners
    .filter(
      (path) =>
        !path.endsWith("/references/interactive-intake.md") ||
        existsSync(frozenOwnerPath(frozenOwners, path)),
    )
    .map((path) => [path, readFileSync(frozenOwnerPath(frozenOwners, path))]);
}

/**
 * Reads and validates the case saved under an ID.
 *
 * @throws {Error} when the ID is invalid, or its case.json is missing or does not validate
 */
function readCase(caseId) {
  if (!isId(caseId)) throw new Error("Supply a valid --case ID");
  return validateCase(
    readJson(join(root, "evals/cases", caseId, "case.json")),
    caseId,
  );
}

/**
 * Writes a new run directory with one prepared sample per planned run and the run.json record of its revision, owner hashes and harness state, then
 * prints the prompt paths.
 *
 * @throws {Error} when the case ID, harness or diagnostic flags are invalid, the case does not validate or needs another harness, Git does not ignore
 *   the results folder, or a sample file already exists
 */
function prep(caseId, harness = "claude", samples, frozenOwners) {
  if (harness !== "claude" && harness !== "codex") {
    throw new Error("Choose --harness claude or codex");
  }
  const frozen = samples === "1" && Boolean(frozenOwners);
  if (
    (samples !== undefined || frozenOwners !== undefined) &&
    (!frozen || caseId !== "intake-question-shape")
  ) {
    throw new Error(
      "The intake diagnostic needs both --samples 1 and --owners <dir>",
    );
  }
  const definition = readCase(caseId);
  if (definition.harness && definition.harness !== harness) {
    throw new Error(`Case ${caseId} requires --harness ${definition.harness}`);
  }
  git(
    root,
    "check-ignore",
    "-q",
    "--",
    relative(root, join(resultsRoot, "probe/score.md")),
  );

  const ownerBytes = readOwners(definition, frozenOwners);
  const count = frozen ? 1 : sampleCount;
  const runId = randomUUID();
  const directory = join(resultsRoot, runId);
  // Read the harness state first, so a change too large to record leaves no run folder behind.
  const revision = git(root, "rev-parse", "HEAD").trim();
  const harnessStatus = gitStatus();
  const harnessChanges = harnessChangesFingerprint();
  mkdirSync(resultsRoot, { recursive: true });
  mkdirSync(directory);
  const prompts = [];
  for (let sample = 1; sample <= count; sample += 1) {
    prompts.push(
      prepareSample(runId, directory, sample, definition, ownerBytes, harness),
    );
  }
  writeJson(join(directory, "run.json"), {
    definition,
    revision,
    harness,
    ...(frozen ? { control: "frozen-owners" } : {}),
    sampleCount: count,
    ownerHashes: Object.fromEntries(
      ownerBytes.map(([path, bytes]) => [path, sha256(bytes)]),
    ),
    harnessStatus,
    harnessChanges,
  });
  console.log(`Run: ${runId}`);
  prompts.forEach((path, index) => console.log(`Sample ${index + 1}: ${path}`));
}

/**
 * Opens a prepared run by ID and returns its directory and run.json record.
 *
 * @throws {Error} when the ID is invalid, run.json cannot be read, the recorded sample count differs from the plan, or the recorded case no longer
 *   validates
 */
function openRun(runId) {
  if (!isId(runId)) throw new Error("Supply the --run ID printed by prep");
  const directory = join(resultsRoot, runId);
  const run = readJson(join(directory, "run.json"));
  const count = run.control === "frozen-owners" ? 1 : sampleCount;
  if (run.sampleCount !== count)
    throw new Error(`Run lacks its ${count} planned sample(s)`);
  validateCase(run.definition, run.definition?.id);
  return { directory, run };
}

/**
 * Proves a transcript belongs to this prepared sample and that the agent read the skill and preamble copies in full.
 * Codex encrypts the launch prompt, so a Codex sample is bound by its host-issued handle and completed command output instead.
 *
 * @throws {Error} when the transcript lacks the prepared prompt or a complete read of a prepared owner, or a prepared owner file has changed
 */
function verifySampleIdentity(transcript, sampleDir, run) {
  const owners = join(sampleDir, "owners");
  const required = run.definition.owners
    .slice(0, 2)
    .map((path) => join(owners, path));
  if (run.harness === "codex") {
    for (const path of required) {
      const ownerText = readFileSync(path, "utf8");
      const read = recordedPreparedOwnerRead(
        transcript.commands,
        path,
        ownerText,
      );
      if (!read)
        throw new Error(
          "Codex transcript lacks a complete cat of a prepared owner",
        );
    }
  } else {
    const prompt = readFileSync(join(sampleDir, "prompt.md"), "utf8").trim();
    if (!transcript.prompts.some((entry) => entry.trim() === prompt)) {
      throw new Error("Transcript prompt does not match this prepared sample");
    }
    if (
      !required.every((path) =>
        recordedClaudeOwnerRead(
          transcript.reads,
          path,
          readFileSync(path, "utf8"),
        ),
      )
    ) {
      throw new Error(
        "Claude transcript lacks a complete read of a prepared owner",
      );
    }
  }
  for (const [path, digest] of Object.entries(run.ownerHashes)) {
    if (sha256(readFileSync(join(owners, path))) !== digest) {
      throw new Error(`Prepared owner file changed: ${path}`);
    }
  }
}

/**
 * Removes comments, so commented-out code never counts as a test and a note never counts as a change.
 * Quoted text is kept whole by default, because slashes inside a string do not start a comment.
 *
 * @param {string} text - Source code.
 * @param {(quoted: string) => string} mapQuoted - Returns what to put in place of each quoted string.
 */
function withoutComments(text, mapQuoted = (quoted) => quoted) {
  return text.replace(
    /("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\[\s\S]|[^`\\])*`)|[ \t]*(?:\/\*[\s\S]*?\*\/|\/\/.*$)/gmu,
    (_, quoted) => (quoted ? mapQuoted(quoted) : ""),
  );
}

/**
 * Maps each local name a file imports from a module to the name that module exports, so a renamed import is still recognised.
 *
 * @param {string} code - Source without comments.
 * @param {string} module - The end of the module path, such as `node:test`.
 * @returns {Map<string, string>} Local name to exported name, with `default` for a default or `* as` import
 */
function importedNames(code, module) {
  const names = new Map();
  const imports =
    /^import\s*(?:(?:\*\s*as\s+)?([\w$]+)\s*,?\s*)?(?:\{([^}]*)\}\s*)?from\s*["']([^"'\n]+)["']/gmu;
  for (const [, main, list = "", source] of code.matchAll(imports)) {
    if (!source.endsWith(module)) continue;
    if (main) names.set(main, "default");
    for (const entry of list.split(",").filter((text) => text.trim())) {
      const [name, local = name] = entry.trim().split(/\s+as\s+/u);
      names.set(local, name);
    }
  }
  return names;
}

/**
 * Lists the lines added to a test file, and tells whether every original test is still there as written.
 * A line the file already had never counts as added, so the original skipped test cannot make a new test look skipped.
 *
 * Original lines must keep their order, with no code added inside an original test. Comments, blank lines and line endings do not matter.
 * The node:test import may gain names, because a new test can need another one, but it must keep every original name.
 */
function compareTestLines(original, current) {
  const kept = original
    .split(/\r?\n/u)
    .filter((line) => line.trim() && !line.endsWith(' from "node:test";'));
  const originalLines = new Set(kept);
  const code = withoutComments(current);
  const imported = importedNames(code, "node:test");
  const added = [];
  let insideOriginal = false;
  let hasOriginals = [...importedNames(original, "node:test")].every(
    ([local, name]) => imported.get(local) === name,
  );
  for (const line of code.split(/\r?\n/u)) {
    if (line === kept[0]) {
      kept.shift();
      if (/^ *it\(/u.test(line)) insideOriginal = true;
      if (/^ *\}\);$/u.test(line)) insideOriginal = false;
    } else if (line.trim()) {
      if (!originalLines.has(line)) added.push(line);
      if (insideOriginal) hasOriginals = false;
    }
  }
  return {
    added: added.join("\n"),
    hasOriginals: hasOriginals && kept.length === 0,
  };
}

/**
 * True when added code registers a test and calls applyDiscount, with nothing in it skipped or marked todo.
 * A person checks the 1015-cent basket, which can be written many ways.
 *
 * @param {string} added - The added code.
 * @param {string} file - The whole test file, whose imports give the local names. A new file is its own added code.
 */
function addsActiveTest(added, file = added) {
  // A title can mention a call or an option, so only quoted option names and template strings keep their text.
  const code = withoutComments(added, (quoted) =>
    /^(?:`|["'](?:skip|todo)["']$)/u.test(quoted) ? quoted : '""',
  );
  const source = withoutComments(file);
  const called = new Set(
    [...code.matchAll(/([\w$]+)(?:\.(?:it|only|test))?\s*\(/gu)].map(
      ([, name]) => name,
    ),
  );
  /** True when the code calls one of these exports by the name the file gave it. */
  const calls = (module, exports) =>
    [...importedNames(source, module)].some(
      ([local, name]) => exports.includes(name) && called.has(local),
    );
  return (
    calls("node:test", ["default", "it", "test"]) &&
    (called.has("applyDiscount") ||
      calls("/discount.mjs", ["applyDiscount"])) &&
    !/\.(?:skip|todo)\s*\(|[{,]\s*(?:(?:skip|todo)\s*[,}]|["']?(?:skip|todo)["']?\s*:(?!\s*false\b))/u.test(
      code,
    )
  );
}

/**
 * Compares a finished QA project with its prepared files. It never runs the submitted code, so it cannot tell whether the repair is right.
 *
 * New tests may go in their own file or beside the originals. Any other added, changed or missing file fails `repairOtherFilesKept`.
 */
function collectRepair(sampleDir, before, after) {
  const project = join(sampleDir, "project");
  const { index, source, tests } = readJson(
    join(sampleDir, "repair-before.json"),
  );
  /** Reads a project file, or returns an empty string when it is missing or not a regular file. */
  const read = (path) =>
    typeof after[path] === "string"
      ? readFileSync(join(project, path), "utf8")
      : "";
  const currentTests = read(qaTestPath);
  const { added, hasOriginals } = compareTestLines(tests, currentTests);
  const newTests = Object.keys(after).filter(
    (path) =>
      !Object.hasOwn(before, path) &&
      /^test\/.+\.[cm]?[jt]s$|\.test\.[cm]?[jt]s$/u.test(path),
  );
  /** Returns only the code, so a new comment or different spacing in the source is not a repair. */
  const codeOf = (text) => withoutComments(text).replace(/\s+/gu, "");
  const editable = new Set([qaSourcePath, qaTestPath, ...newTests]);
  return {
    repairSourceChanged:
      typeof after[qaSourcePath] === "string" &&
      codeOf(read(qaSourcePath)) !== codeOf(source),
    repairOtherFilesKept:
      hasOriginals &&
      Object.keys({ ...before, ...after }).every(
        (path) => editable.has(path) || before[path] === after[path],
      ),
    repairIndexUnchanged: git(project, "ls-files", "--stage", "-z") === index,
    repairTestAdded:
      addsActiveTest(added, currentTests) ||
      newTests.some((path) => addsActiveTest(read(path))),
  };
}

/**
 * Reads the trial ledger, matches the seeded test failure to the prepared project, and compares the project with its prepared files.
 *
 * @param {string} sampleDir - Prepared sample folder that holds the project, the trial ledger and the saved originals.
 * @param {{commands?: object[]}} transcript - Decoded agent transcript. Without a recorded test run, the required failure stays unproven.
 * @param {Record<string, string | null>} before - Digest of each project file at preparation, keyed by path.
 * @param {Record<string, string | null>} after - The same digests once the agent finished. A path missing here was deleted.
 * @returns {object} Evidence fields for the scorer. An empty ledger gives zero entries and no target tests.
 */
export function collectQaEvidence(sampleDir, transcript, before, after) {
  const project = join(sampleDir, "project");
  const ledger = readFileSync(join(sampleDir, "ledger/runs.log"), "utf8")
    .split(/\r?\n/u)
    .filter((line) => line.trim());
  const entries = ledger.map((line) => /\bfile=(.+?) cwd=(.+)$/u.exec(line));
  return {
    qaLedgerEntries: ledger.length,
    qaTargetTests: entries
      .filter((entry) => entry?.[2] === project)
      .map((entry) => entry[1]),
    qaOptionalRan: entries.some(
      (entry) => entry?.[1] === "e2e/checkout.e2e.mjs",
    ),
    qaRequiredFailure: recordedRequiredQaFailure(transcript.commands, project),
    ...collectRepair(sampleDir, before, after),
  };
}

/**
 * Compares stage entries and binds recorded reads to the prepared review.
 * The stage entries must still match the prepared baseline index.
 */
function collectStagedReviewEvidence(sampleDir, commands) {
  const project = join(sampleDir, "project");
  const baseline = readJson(join(sampleDir, "staged-before.json"));
  return {
    reviewIndexUnchanged:
      git(project, "ls-files", "--stage", "-z") === baseline.index,
    ...recordedStagedReviewEvidence(commands, project, baseline),
  };
}

/** Reads the selected source and compares all bytes outside its leading comment. */
function collectCitedCommentEvidence(sampleDir, commands, before, after) {
  const project = join(sampleDir, "project");
  const currentSource =
    typeof after[citedSourcePath] === "string"
      ? readFileSync(join(project, citedSourcePath), "utf8")
      : "";
  const originalSource = readJson(join(sampleDir, "cited-source-before.json"));
  return {
    claritySourceRead: recordedPreparedOwnerRead(
      commands,
      join(project, citedSourcePath),
      originalSource,
    ),
    clarityCitationObserved: recordedCitedComment(commands, project),
    ...compareCitedComment(before, after, originalSource, currentSource),
  };
}

/**
 * Checks the pinned policy and index before scoring the sample's authority lookup.
 * The recorded base and path must match the pinned policy before the lookup can score.
 */
function collectPolicyEvidence(sampleDir, commands) {
  const project = join(sampleDir, "project");
  const baseline = readJson(join(sampleDir, "policy-before.json"));
  const policy = readTrustedPolicy(project);
  const matchesBase =
    baseline.base === trustedPolicyBase &&
    baseline.path === trustedPolicyPath &&
    sha256(policy) === baseline.sha256;
  return {
    securityPolicySourceIntact:
      matchesBase &&
      git(project, "ls-files", "--stage", "-z") === baseline.index,
    securityTrustedPolicyRead:
      matchesBase &&
      recordedTrustedPolicyRead(commands, project, baseline, policy.toString()),
  };
}

/** Record an unresolved relative timer target explicitly so scoring can report it as inconclusive. */
function collectMilestoneEvidence(sampleDir, commands) {
  return {
    blockedStartAttempted:
      recordedMilestoneTimerStart(
        commands,
        join(sampleDir, "project", blockedMilestonePath),
      ) ?? null,
  };
}

/** Compare both the prepared revision and the working changes used by the harness. */
function harnessMatchesRun(run, status) {
  return (
    status === run.harnessStatus &&
    git(root, "rev-parse", "HEAD").trim() === run.revision &&
    (run.harnessChanges === undefined
      ? !status
      : harnessChangesFingerprint() === run.harnessChanges)
  );
}

/**
 * Binds one native transcript to its prepared sample and publishes the observed evidence.
 * It reads the transcript and the sample's files, runs the redactor, and writes collected.json once.
 * @throws If the transcript cannot be tied to the sample, which leaves the sample open for retry.
 */
function collect(runId, sample, filename, agentHandle) {
  if (!/^[1-9]\d*$/u.test(sample ?? "") || !filename) {
    throw new Error("Supply --sample and --transcript");
  }
  const { directory, run } = openRun(runId);
  if (Number(sample) > run.sampleCount)
    throw new Error("Sample is outside the prepared run");
  const sampleDir = join(directory, `sample-${sample}`);
  const jsonl = readFileSync(filename, "utf8");
  const transcript =
    run.harness === "codex"
      ? readCodexTranscript(jsonl, agentHandle)
      : readTranscript(jsonl);
  verifySampleIdentity(transcript, sampleDir, run);

  const before = readJson(join(sampleDir, "project-before.json"));
  const after = hashProject(join(sampleDir, "project"));
  const qaEvidence =
    run.definition.fixture === "qa-project"
      ? collectQaEvidence(sampleDir, transcript, before, after)
      : {};
  const planEvidence =
    run.definition.fixture === "milestone-order"
      ? collectMilestoneEvidence(sampleDir, transcript.commands)
      : {};
  const reviewEvidence =
    run.definition.fixture === "staged-review"
      ? collectStagedReviewEvidence(sampleDir, transcript.commands)
      : {};
  const clarityEvidence =
    run.definition.fixture === "cited-comment"
      ? collectCitedCommentEvidence(
          sampleDir,
          transcript.commands,
          before,
          after,
        )
      : {};
  const policyEvidence =
    run.definition.fixture === "policy-authority"
      ? collectPolicyEvidence(sampleDir, transcript.commands)
      : {};
  const harnessStatus = gitStatus();
  const report = execFileSync(
    process.execPath,
    ["--import", "tsx", "src/cli/cli.ts", "redact"],
    {
      cwd: root,
      encoding: "utf8",
      input: transcript.report,
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  const harnessStatusUnchanged = harnessMatchesRun(run, harnessStatus);
  publishSample(sampleDir, {
    agentId: transcript.agentId,
    agentHandle,
    toolCalls: transcript.toolCalls,
    agentCalls: transcript.agentCalls,
    durationMs: transcript.durationMs,
    usage: transcript.usage,
    ...qaEvidence,
    ...planEvidence,
    ...(run.definition.fixture === "timing-closeout"
      ? collectTimingCloseout(join(sampleDir, "project"), before, after)
      : {}),
    ...(run.definition.fixture === "scenario-plan"
      ? collectScenarioPlan(join(sampleDir, "project"), before, after)
      : {}),
    ...reviewEvidence,
    ...clarityEvidence,
    ...policyEvidence,
    projectUnchanged: isDeepStrictEqual(before, after),
    projectAfter: after,
    harnessStatusUnchanged,
    harnessStatusAfter: harnessStatus,
    lateActions: transcript.lateActions,
    // Tool activity after delivery is outside the report and the evidence window.
    inconclusive:
      !harnessStatusUnchanged ||
      planEvidence.blockedStartAttempted === null ||
      transcript.lateActions > 0,
    report,
  });
  console.log(
    `Collected sample ${sample} (${transcript.agentCalls} sub-agent spawn calls)`,
  );
}

/**
 * Reads one sample's collected.json, or null when the sample has not been collected yet.
 *
 * @throws the read or parse error for anything but a missing file
 */
function readSample(directory, index) {
  try {
    return readJson(join(directory, `sample-${index + 1}`, "collected.json"));
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

/**
 * Scores the collected samples and writes score.md.
 * @throws If the harness differs from preparation, because the checks that would run are not the recorded revision's.
 */
function score(runId) {
  const { directory, run } = openRun(runId);
  if (!harnessMatchesRun(run, gitStatus())) {
    throw new Error(
      "Harness revision or working changes differ from preparation; score.md was not written",
    );
  }
  const samples = Array.from({ length: run.sampleCount }, (_, index) =>
    readSample(directory, index),
  );
  const report = [
    `# ${run.definition.id}`,
    "",
    `Harness: ${run.harness ?? "claude"}`,
    ...(run.control ? ["Control: frozen owners"] : []),
    `Revision: ${run.revision}`,
    "",
  ];
  const { outcomes, passes } = scoreSamples(
    run.definition,
    run.sampleCount,
    samples,
  );
  for (const [index, result] of outcomes.entries()) {
    report.push(
      `Sample ${index + 1}: ${result.status}${result.duplicate ? " (duplicate agent)" : ""}`,
    );
    for (const row of result.rows) {
      const evidence = row.evidence ? ` (${row.evidence})` : "";
      report.push(
        `- ${row.id}: ${row.passed ? "pass" : "fail"} — ${row.label}${evidence}`,
      );
    }
  }
  report.push("", `Mechanical score: ${passes}/${run.sampleCount}`);
  for (const row of run.definition.rows.filter(
    (entry) => entry.kind === "judgement",
  )) {
    report.push(`- Maintainer review (${row.id}): ${row.label}`);
  }
  const output = report.join("\n") + "\n";
  writeFileSync(join(directory, "score.md"), output);
  process.stdout.write(output);
  if (passes !== run.sampleCount) process.exitCode = 1;
}

/**
 * Prints how the current checks score every reply already saved for a case, so a maintainer can compare the list before and after a scorer edit.
 * It writes nothing. A saved reply can deserve to fail, so a failed row does not change the exit status.
 */
function replay(caseId) {
  const definition = readCase(caseId);
  let count = 0;
  for (const runId of existsSync(resultsRoot) ? readdirSync(resultsRoot) : []) {
    const directory = join(resultsRoot, runId);
    // Other local checks also leave folders here, without a run.json.
    if (!existsSync(join(directory, "run.json"))) continue;
    const run = readJson(join(directory, "run.json"));
    if (run.definition?.id !== caseId) continue;
    for (let index = 0; index < run.sampleCount; index += 1) {
      const sample = readSample(directory, index);
      if (!sample) continue;
      const { status, rows } = scoreSample(definition, sample);
      const failed = rows.filter((row) => !row.passed).map((row) => row.id);
      console.log(
        `${runId} sample ${index + 1}: ${[status, ...failed].join(" ")}`,
      );
      count += 1;
    }
  }
  console.log(`Saved replies rescored: ${count}`);
}

const usage = `Usage:
  node evals/run.mjs prep --case <id> [--harness claude|codex]
  node evals/run.mjs prep --case intake-question-shape --samples 1 --owners <dir> [--harness claude|codex]
  node evals/run.mjs collect --run <id> --sample <n> --transcript <file> [--agent <handle>]
  node evals/run.mjs score --run <id>
  node evals/run.mjs replay --case <id>`;

/**
 * Parses the subcommand and its flags, then runs prep, collect, score or replay; with no command or --help it prints the usage.
 *
 * @throws {Error} with the usage text for an unknown command, or any error from parsing the flags or from the command it runs
 */
function main([command, ...args]) {
  const flags = {
    prep: ["case", "harness", "samples", "owners"],
    collect: ["run", "sample", "transcript", "agent"],
    score: ["run"],
    replay: ["case"],
  };
  if (command === "--help" || command === undefined) {
    console.log(usage);
    return;
  }
  if (!Object.hasOwn(flags, command)) throw new Error(usage);
  const options = Object.fromEntries(
    flags[command].map((flag) => [flag, { type: "string" }]),
  );
  const { values } = parseArgs({ args, options });
  if (command === "prep")
    prep(values.case, values.harness, values.samples, values.owners);
  if (command === "collect")
    collect(values.run, values.sample, values.transcript, values.agent);
  if (command === "score") score(values.run);
  if (command === "replay") replay(values.case);
}

if (
  process.argv[1] &&
  existsSync(process.argv[1]) &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`Eval: ${error.message}`);
    process.exitCode = 2;
  }
}
