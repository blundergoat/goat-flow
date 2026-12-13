/**
 * Exercise the same project upgrade through the CLI and the dashboard route.
 * Recreate the 1.16.0 case where Codex still ran a Bash guard saved as Off and Claude retained retired deny rules.
 * Compare project snapshots to check that previews and refusals leave files alone and an approved upgrade changes only reviewed paths.
 */
import { describe, it } from "node:test";
import { createShellRouteHandlers } from "../../src/cli/server/dashboard-shell-routes.js";
import {
  acquirePathWriteClaims,
  releasePathWriteClaims,
  readPathWriteTargetIdentity,
} from "../../src/cli/path-write-claim.js";
import { syncHookStates } from "../../src/cli/server/hook-registrar.js";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { PassThrough } from "node:stream";
import { confirmInTerminal } from "../../src/cli/upgrade-command.js";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import {
  requireCurrentReview,
  reviewUpgrade,
  underUpgradeClaims,
} from "../../src/cli/upgrade-review.js";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { hashFile } from "../../src/cli/managed-setup-write-set.js";
import {
  git,
  makeTempProject,
  PROJECT_ROOT,
  runCliInstaller,
  runUpgrade,
  upgradeJson,
} from "./setup-install.helpers.js";

const RETIRED_GUARD = ".goat-flow/hooks/deny-dangerous.sh";
const PLANS_README = ".goat-flow/plans/README.md";
const STATE_DIRECTORY = ".goat-flow/state/install";
const LEGACY_STATE_DIRECTORY = ".goat-flow/install-state";
// Ownership files 1.16.0 did not ship; their absence is what puts the incident's policy choices up for review.
const POLICY_OWNERSHIP_FILES = [
  ".goat-flow/hooks/policy-evaluation.mjs",
  ".goat-flow/hooks/deny-dangerous/github-command.mjs",
];

/**
 * Read tagged bytes so the fixture's older records vouch for real release content.
 * Side effects: spawns `git show` in the repository.
 *
 * @param path - path relative to the tagged `workflow/` directory
 * @param tag - use the later release to exercise the split Bash guard
 * @returns the tagged bytes
 */
function releasedFile(path: string, tag = "v1.16.0"): Buffer {
  const result = spawnSync("git", ["show", `${tag}:workflow/${path}`], {
    cwd: PROJECT_ROOT,
  });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

/**
 * Write bytes to a project-relative path.
 * Side effects: writes the file, creating its parent folders first.
 *
 * @param project - disposable project root
 * @param path - project-relative destination
 * @param bytes - content to write
 */
function write(project: string, path: string, bytes: string | Buffer): void {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), bytes);
}

/**
 * Edit a project file's text in place.
 * Side effects: reads the file, then writes the edited text back.
 *
 * @param project - disposable project root
 * @param path - project-relative file
 * @param edit - returns the new text from the old
 */
function editText(
  project: string,
  path: string,
  edit: (text: string) => string,
): void {
  const absolute = join(project, path);
  writeFileSync(absolute, edit(readFileSync(absolute, "utf8")));
}

/** Shift the whole hooks block together so the fixture changes indentation without changing any saved choice. */
function indentHookSettings(text: string): string {
  return text.replace(
    /^hooks:\r?\n((?: {2}.*\r?\n|\r?\n)+)/mu,
    (_block, body: string) => `hooks:\n${body.replace(/^(?= )/gmu, "  ")}`,
  );
}

/**
 * Record every file and folder under a project with each file's hash, so a preview that writes, deletes or renames anything fails.
 *
 * @param project - disposable project root
 * @returns relative path mapped to a sha256 for files or `dir` for folders
 */
function snapshot(project: string): Map<string, string> {
  const entries = new Map<string, string>();
  // Include empty directories so a preview that creates only a state folder still changes the snapshot.
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const absolute = join(directory, entry.name);
      const path = relative(project, absolute).replaceAll("\\", "/");
      if (entry.isDirectory()) {
        entries.set(path, "dir");
        walk(absolute);
      } else {
        entries.set(
          path,
          createHash("sha256").update(readFileSync(absolute)).digest("hex"),
        );
      }
    }
  };
  walk(project);
  return entries;
}

let claudeSeedPath: string | undefined;
let twoAgentSeedPath: string | undefined;

/**
 * Copy a seed project into a new disposable target.
 *
 * @param seed - installed seed project
 * @returns the copy's path
 */
function copyOf(seed: string): string {
  const project = makeTempProject();
  cpSync(seed, project, { recursive: true });
  return project;
}

/** Run the CLI for each agent in the same disposable project before a test copies or edits it. */
function installedProject(...agents: string[]): string {
  const project = makeTempProject();
  for (const agent of agents) {
    const install = runCliInstaller(project, "--agent", agent);
    assert.equal(install.status, 0, install.stderr || install.stdout);
  }
  return project;
}

/**
 * Build one current Claude install once and give each case its own copy.
 *
 * @returns a project installed by this release for Claude only
 */
function currentClaudeProject(): string {
  claudeSeedPath ??= installedProject("claude");
  return copyOf(claudeSeedPath);
}

/**
 * The first call installs Claude and Codex in a shared seed. Each case writes the older settings and registrations to its own copy.
 * Invariant: both agent records keep the 1.16.0 hashes of the guard and plans guide so the preview can detect the local edits.
 *
 * @returns the incident project
 */
function incidentProject(): string {
  twoAgentSeedPath ??= installedProject("claude", "codex");
  const project = copyOf(twoAgentSeedPath);
  const state = readManagedInstallStateFacade(project).state;
  assert.ok(state);
  // The retired guard and the plans guide arrive as 1.16.0 wrote them; the records keep those hashes.
  write(project, RETIRED_GUARD, releasedFile("hooks/deny-dangerous.sh"));
  write(project, PLANS_README, releasedFile("setup/reference/plans-readme.md"));
  const files = [
    ...state.files
      .filter(
        ({ path }) =>
          path !== PLANS_README && !POLICY_OWNERSHIP_FILES.includes(path),
      )
      .map(({ path, expectedSha256 }) => ({ path, expectedSha256 })),
    ...[RETIRED_GUARD, PLANS_README].map((path) => ({
      path,
      expectedSha256: hashFile(join(project, path)),
    })),
  ];
  for (const path of POLICY_OWNERSHIP_FILES) rmSync(join(project, path));
  editText(project, RETIRED_GUARD, (text) => `${text}# local guard edit\n`);
  editText(project, PLANS_README, (text) => `${text}\n## Team notes\n`);
  // Codex still runs the retired Bash guard, which never read the saved choice.
  editText(project, ".codex/hooks.json", (text) => {
    const config = JSON.parse(text) as {
      hooks: Record<string, unknown[]>;
    };
    config.hooks.PreToolUse.push({
      matcher: "Bash",
      hooks: [{ type: "command", command: `bash ${RETIRED_GUARD}` }],
    });
    return `${JSON.stringify(config, null, 2)}\n`;
  });
  // 1.16.0 shipped the broad credential rule and no exact credentials.json pair.
  editText(project, ".claude/settings.json", (text) => {
    const settings = JSON.parse(text) as { permissions: { deny: string[] } };
    settings.permissions.deny = [
      ...settings.permissions.deny.filter(
        (rule) => !rule.endsWith("(**/credentials.json)"),
      ),
      "Bash(*sudo *)",
      "Read(**/credentials*)",
    ];
    return `${JSON.stringify(settings, null, 2)}\n`;
  });
  // 1.16.0 saved deny-dangerous Off and had no deny-git-mutations toggle.
  editText(project, ".goat-flow/config.yaml", (text) =>
    text
      .replace(/^version: .*$/mu, 'version: "1.16.0"')
      .replace(/^ {2}deny-git-mutations:\r?\n {4}enabled: \w+\r?\n/mu, "")
      .replace(/(^ {2}deny-dangerous:\r?\n {4}enabled: )\w+/mu, "$1false"),
  );
  // Older releases kept per-agent records in the old state folder.
  rmSync(join(project, STATE_DIRECTORY), { recursive: true });
  for (const agent of ["claude", "codex"])
    write(
      project,
      `${LEGACY_STATE_DIRECTORY}/${agent}.json`,
      `${JSON.stringify({ schemaVersion: "goat-flow.install-state.v1", agent, goatFlowVersion: "1.16.0", files }, null, 2)}\n`,
    );
  return project;
}

/** Add tagged runtime dependencies and edit two after recording their hashes to exercise both removal and preservation. */
function completeIncident() {
  const project = incidentProject();
  const edited = [
    "deny-dangerous/patterns-shell.sh",
    "deny-dangerous/deny-dangerous-self-test.sh",
  ];
  const pristine = [
    "post-turn-safety.sh",
    "gruff-code-quality.sh",
    "deny-dangerous/patterns-paths.sh",
    "deny-dangerous/patterns-writes.sh",
    "run-with-bash.mjs",
  ];
  for (const name of [...edited, ...pristine]) {
    const path = ".goat-flow/hooks/" + name;
    write(project, path, releasedFile("hooks/" + name));
    const expectedSha256 = hashFile(join(project, path));
    for (const agent of ["claude", "codex"])
      editText(
        project,
        LEGACY_STATE_DIRECTORY + "/" + agent + ".json",
        (text) => {
          const state = JSON.parse(text);
          state.files.push({ path, expectedSha256 });
          return JSON.stringify(state, null, 2) + "\n";
        },
      );
    if (edited.includes(name))
      editText(project, path, (text) => text + "# project edit\n");
  }
  write(project, ".claude/skills/goat/references/team-notes.md", "local notes");
  return project;
}

/**
 * Rebuild a record-only upgrade where Codex installed a newer copy of Antigravity's shared skill.
 * Invariant: the newer hash wins, so only the per-agent record identifies Antigravity until its marker is written.
 */
function recordOnlyIncident(): string {
  const project = makeTempProject();
  write(project, ".goat-flow/config.yaml", 'version: "1.16.0"\n');
  const skill = "skills/goat/SKILL.md";
  const bytes = releasedFile(skill);
  const shared = `.agents/${skill}`;
  write(project, `.claude/${skill}`, bytes);
  write(project, shared, bytes);
  const current = createHash("sha256").update(bytes).digest("hex");
  // SHA-256 of v1.15.1:workflow/skills/goat/SKILL.md. The shallow CI checkout only fetches selected release tags.
  const previous =
    "b8131a13bfa5eda06fc7ea51cfa1f0db217ea1acbf5cdc3884c8ade457bfa304";
  for (const [agent, goatFlowVersion, path, expectedSha256] of [
    ["claude", "1.16.0", `.claude/${skill}`, current],
    ["codex", "1.16.0", shared, current],
    ["antigravity", "1.15.1", shared, previous],
  ]) {
    const files = [{ path, expectedSha256 }];
    write(
      project,
      `${LEGACY_STATE_DIRECTORY}/${agent}.json`,
      `${JSON.stringify({ schemaVersion: "goat-flow.install-state.v1", agent, goatFlowVersion, files }, null, 2)}\n`,
    );
  }
  return project;
}

/** Use the actual dashboard route and substitute only the transport and selected test directory. */
async function dashboardUpgrade(project: string, reviewId?: string) {
  let response: { status: number; body: Record<string, unknown> } | undefined;
  const route = createShellRouteHandlers({
    validatedPath: () => project,
    readBody: async () => JSON.stringify({ reviewId }),
    jsonResponse: (_res: unknown, status: number, body: unknown) => {
      response = { status, body: body as Record<string, unknown> };
    },
    responseStatusForError: (_error: unknown, status: number) => status,
  } as never);
  await route.handleHooksRequest(
    { method: reviewId === undefined ? "GET" : "POST" } as never,
    new URL("http://localhost/api/upgrade"),
    {} as never,
  );
  assert.ok(response);
  return response;
}

describe("reviewed project upgrade", () => {
  it("keeps optional commit guidance outside upgrades and repairs a missing provider marker", async () => {
    const project = currentClaudeProject();
    mkdirSync(join(project, ".git"), { recursive: true });
    const guide = "docs/coding-standards/git-commit-message.md";
    assert.equal(fs.existsSync(join(project, guide)), false);
    const options = parseCLIArgs(["upgrade", project]);
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
    const marker = join(project, STATE_DIRECTORY, "claude.json");
    rmSync(marker);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    assert.ok(!preview.changes.some((file) => file.path === guide));
    const result = await dashboardUpgrade(project, preview.reviewId);
    assert.equal(result.status, 200, result.body.error);
    assert.ok(fs.existsSync(marker));
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
    assert.equal(fs.existsSync(join(project, guide)), false);
  });

  it("accepts four-space YAML and ignores a retired script named only in a permission", () => {
    const project = currentClaudeProject();
    write(project, RETIRED_GUARD, releasedFile("hooks/deny-dangerous.sh"));
    const options = parseCLIArgs(["upgrade", project]);
    editText(project, ".goat-flow/config.yaml", indentHookSettings);
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
    editText(project, ".claude/settings.json", (text) => {
      const settings = JSON.parse(text);
      settings.permissions.deny.push("Read(**/gruff-code-quality.sh)");
      return JSON.stringify(settings);
    });
    const review = reviewUpgrade(options);
    assert.deepEqual(review.enable, []);
    assert.equal(review.preview.verdict, "current");
  });

  it("reviews peer registrations and preserves unrelated YAML when keeping a Stop guard", async () => {
    const project = currentClaudeProject();
    const install = runCliInstaller(project, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr);
    const old = JSON.parse(
      releasedFile("hooks/agent-config/claude.json").toString(),
    );
    editText(project, ".claude/settings.json", (text) => {
      const config = JSON.parse(text);
      config.hooks.Stop = old.hooks.Stop;
      return JSON.stringify(config);
    });
    editText(project, ".codex/hooks.json", (text) => {
      const config = JSON.parse(text);
      delete config.hooks.Stop;
      return JSON.stringify(config);
    });
    const configPath = ".goat-flow/config.yaml";
    editText(
      project,
      configPath,
      (text) =>
        text
          .replace(/(post-turn-safety:\s+enabled: )true/u, "$1false")
          .replace(
            "gruff-code-quality:",
            "gruff-code-quality: &saved-gruff # preserve this choice",
          ) + "\nlearning-loop:\n  auto-capture: *saved-gruff\n",
    );
    const before = readFileSync(join(project, configPath), "utf8");
    const options = parseCLIArgs(["upgrade", project]);
    // This workspace has no explicit scan roots. Initializing Git below makes the project itself the implicit root for the Stop guard.
    const blocked = reviewUpgrade(options).preview;
    assert.equal(blocked.verdict, "blocked");
    assert.match(
      blocked.attention.find((item) => item.kind === "blocker")?.message ?? "",
      /scan roots/u,
    );
    git(project, ["init", "--quiet"]);
    // An alias pointing at the switch being changed would also change the unrelated auto-capture setting.
    const shared = before
      .replace("post-turn-safety:", "post-turn-safety: &shared-stop")
      .replace("*saved-gruff", "*shared-stop");
    write(project, configPath, shared);
    const linked = reviewUpgrade(options).preview;
    assert.equal(linked.verdict, "blocked");
    assert.match(
      linked.attention.find((item) => item.kind === "blocker")?.message ?? "",
      /shared YAML/u,
    );
    assert.equal(readFileSync(join(project, configPath), "utf8"), shared);
    write(project, configPath, before);
    const { preview } = reviewUpgrade(options);
    assert.ok(preview.reviewId);
    assert.ok(
      preview.changes.some(
        (row) =>
          row.path === ".codex/hooks.json" &&
          row.reason.includes("post-turn-safety"),
      ),
    );
    assert.doesNotMatch(
      preview.changes.find((row) => row.path === ".claude/settings.json")
        ?.reason ?? "",
      /remove inactive/u,
    );
    const result = await dashboardUpgrade(project, preview.reviewId);
    assert.equal(result.status, 200, result.body.error);
    assert.equal(
      readFileSync(join(project, configPath), "utf8"),
      before.replace(/(post-turn-safety:\s+enabled: )false/u, "$1true"),
    );
    assert.equal(reviewUpgrade(options).preview.verdict, "current");
  });

  it("blocks recovery without a saved version before any provider receives new files", () => {
    const project = incidentProject();
    rmSync(join(project, ".goat-flow/config.yaml"));
    const before = snapshot(project);
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    assert.equal(preview.verdict, "blocked");
    assert.equal(preview.reviewId, null);
    assert.deepEqual(snapshot(project), before);
  });

  for (const route of ["cli", "dashboard"])
    it(
      "applies exactly the reviewed destinations through " +
        route +
        " and a retry is read-only",
      async () => {
        const project = completeIncident();
        const before = snapshot(project);
        const preview = upgradeJson(project).preview;
        assert.ok(
          preview.reviewId,
          JSON.stringify(
            preview.attention.filter((item) => item.kind === "blocker"),
          ),
        );
        assert.deepEqual(snapshot(project), before);
        if (route === "cli") {
          const result = runUpgrade(
            project,
            "json",
            "--confirm-upgrade",
            preview.reviewId,
          );
          assert.equal(result.status, 0, result.stderr);
          assert.deepEqual(JSON.parse(result.stdout).completed, [
            "claude",
            "codex",
          ]);
        } else {
          assert.deepEqual((await dashboardUpgrade(project)).body, preview);
          const failed = await dashboardUpgrade(project, "0".repeat(64));
          assert.equal(failed.status, 409);
          assert.deepEqual(snapshot(project), before);
          const result = await dashboardUpgrade(project, preview.reviewId);
          assert.equal(result.status, 200, result.body.error);
          assert.deepEqual(result.body.completed, ["claude", "codex"]);
        }
        const after = snapshot(project);
        const changed = [
          ...new Set([...before.keys(), ...after.keys()]),
        ].filter(
          (path) =>
            before.get(path) !== after.get(path) &&
            before.get(path) !== "dir" &&
            after.get(path) !== "dir",
        );
        // The preview lists record moves and backups under local state, separately from installed files. Count both ends of each move.
        const expected = preview.changes.map((file) => file.path);
        assert.ok(
          preview.localState.some((item) =>
            item.includes("install-before-upgrade"),
          ),
        );
        expected.push(".goat-flow/state/install-before-upgrade.json");
        for (const agent of ["claude", "codex"]) {
          const old = LEGACY_STATE_DIRECTORY + "/" + agent + ".json";
          const backup =
            ".goat-flow/state/install-before-upgrade/" + agent + ".json";
          expected.push(old, backup);
          assert.equal(after.get(backup), before.get(old));
        }
        assert.deepEqual(changed.sort(), expected.sort());
        assert.equal(
          preview.changes.filter(
            (file) => file.action === "remove" && file.path.endsWith(".sh"),
          ).length,
          4,
        );
        assert.equal(
          preview.kept.filter((file) => file.path.endsWith(".sh")).length,
          3,
        );
        assert.equal(after.has(".goat-flow/hooks/run-with-bash.mjs"), false);
        assert.equal(after.get(RETIRED_GUARD), before.get(RETIRED_GUARD));
        const settings = JSON.parse(
          readFileSync(join(project, ".claude/settings.json"), "utf8"),
        );
        for (const tool of ["Read", "Edit"])
          assert.ok(
            settings.permissions.deny.includes(tool + "(**/credentials.json)"),
          );
        const next = upgradeJson(project).preview;
        assert.equal(next.verdict, "current");
        for (const agent of next.agents)
          for (const id of ["deny-dangerous", "deny-git-mutations"]) {
            const hook = agent.hooks.find((h) => h.hook === id);
            assert.equal(hook?.saved, "on");
            assert.equal(hook.runsRetiredHook, false);
          }
        assert.equal(
          runUpgrade(project, "text", "--confirm-upgrade", preview.reviewId)
            .status,
          1,
        );
        assert.deepEqual(snapshot(project), after);
      },
    );

  it("keeps both protections from the combined guard when the policy files already match", async () => {
    const project = incidentProject();
    for (const path of POLICY_OWNERSHIP_FILES)
      write(project, path, readFileSync(join(PROJECT_ROOT, path)));
    const options = parseCLIArgs(["upgrade", project]);
    const { preview, policy } = reviewUpgrade(options);
    assert.equal(policy, null);
    assert.ok(preview.reviewId);
    const applied = await dashboardUpgrade(project, preview.reviewId);
    assert.equal(applied.status, 200, applied.body.error);
    for (const agent of reviewUpgrade(options).preview.agents)
      for (const id of ["deny-dangerous", "deny-git-mutations"])
        assert.equal(
          agent.hooks.find((hook) => hook.hook === id)?.saved,
          "on",
          agent.agent,
        );
  });

  it("keeps a restored Claude rule in ordinary installs and subsequent upgrades", () => {
    const project = currentClaudeProject();
    editText(project, ".claude/settings.json", (text) => {
      const settings = JSON.parse(text);
      settings.permissions.deny.push("Bash(*sudo *)");
      return JSON.stringify(settings);
    });
    assert.equal(upgradeJson(project).preview.verdict, "current");
    assert.equal(runCliInstaller(project, "--agent", "claude").status, 0);
    assert.ok(
      JSON.parse(
        readFileSync(join(project, ".claude/settings.json"), "utf8"),
      ).permissions.deny.includes("Bash(*sudo *)"),
    );
  });

  it("refuses a live claim and uses a fresh review after interrupted state migration", async () => {
    const project = incidentProject();
    const old = upgradeJson(project).preview;
    assert.equal(
      runCliInstaller(project, "--agent", "claude", "--migrate-state-only")
        .status,
      0,
    );
    const review = upgradeJson(project).preview;
    assert.ok(review.reviewId && review.reviewId !== old.reviewId);
    const claims = acquirePathWriteClaims(project, [
      {
        targetPath: PLANS_README,
        expectedIdentity: readPathWriteTargetIdentity(project, PLANS_README),
      },
    ]);
    try {
      const before = snapshot(project);
      const failure = await dashboardUpgrade(project, review.reviewId);
      assert.equal(failure.status, 409);
      assert.match(failure.body.error, /Review and retry/u);
      assert.deepEqual(snapshot(project), before);
    } finally {
      releasePathWriteClaims(claims);
    }
    assert.equal(
      (await dashboardUpgrade(project, review.reviewId)).status,
      200,
    );
  });

  for (const interruption of ["registered", "marker", "skill"]) {
    const registered = interruption === "registered";
    const title = registered
      ? "preserves the original backup and last verified receipt when the second agent stops"
      : `keeps record-only agents on retry after an interrupted Codex ${interruption} write`;
    it(title, async (t) => {
      const project = registered ? completeIncident() : recordOnlyIncident();
      const skill = "skills/goat/SKILL.md";
      const codexSkill = join(project, ".agents", skill);
      const preview = upgradeJson(project).preview;
      const agents = registered
        ? ["claude", "codex"]
        : ["claude", "codex", "antigravity"];
      assert.deepEqual(
        preview.agents.map((row) => row.agent),
        agents,
      );
      assert.ok(preview.reviewId);
      const backup = ".goat-flow/state/install-before-upgrade/claude.json";
      const before = snapshot(project).get(
        LEGACY_STATE_DIRECTORY + "/claude.json",
      );
      const marker = interruption === "marker";
      const target = marker
        ? join(project, STATE_DIRECTORY, "codex.json")
        : codexSkill;
      const rename = fs.renameSync;
      const failure = t.mock.method(
        fs,
        "renameSync",
        (source: fs.PathLike, destination: fs.PathLike) => {
          if (destination === target)
            throw new Error("Interrupted Codex write");
          rename(source, destination);
        },
      );
      syncBuiltinESMExports();
      try {
        const response = await dashboardUpgrade(project, preview.reviewId);
        assert.equal(response.status, 409, String(response.body.error));
        const error = String(response.body.error);
        assert.match(
          error,
          marker
            ? /Interrupted Codex write\n/u
            : /^Review and retry.*\natomic replacement failed.*\.agents\/skills\/.*\n/u,
        );
        const incomplete = marker ? agents : agents.slice(1);
        assert.ok(
          error.includes(
            `Verified files: ${marker ? "none" : "claude"}. Incomplete: ${incomplete.join(", ")}.`,
          ),
          error,
        );
      } finally {
        failure.mock.restore();
        syncBuiltinESMExports();
      }
      /** Read the agents verified so far, including receipts written by the retry. */
      const receipts = () =>
        readManagedInstallStateFacade(project).state?.receipts.map(
          (row) => row.agent,
        );
      assert.equal(snapshot(project).get(backup), before);
      assert.deepEqual(receipts(), marker ? [] : ["claude"]);
      const fresh = upgradeJson(project).preview;
      assert.equal(fresh.savedVersion, "1.16.0");
      assert.deepEqual(
        fresh.agents.map((row) => row.agent),
        agents,
      );
      assert.ok(fresh.reviewId && fresh.reviewId !== preview.reviewId);
      const retried = await dashboardUpgrade(project, fresh.reviewId);
      assert.equal(retried.status, 200, String(retried.body.error));
      assert.equal(snapshot(project).get(backup), before);
      assert.deepEqual(receipts(), [...agents].sort());
      assert.deepEqual(
        readFileSync(codexSkill),
        readFileSync(join(PROJECT_ROOT, "workflow", skill)),
      );
      assert.equal(upgradeJson(project).preview.verdict, "current");
    });
  }

  it("Sync uses resolved older hashes and never lists a retained file as a replacement", () => {
    const project = completeIncident();
    assert.equal(
      runCliInstaller(project, "--agent", "claude", "--migrate-state-only")
        .status,
      0,
    );
    let id: string | undefined;
    try {
      syncHookStates(project);
    } catch (error) {
      const { details } = error as {
        details: {
          confirmationIdentity: string;
          paths: string[];
          retainedRuntimePaths: string[];
          conflicts: { path: string }[];
        };
      };
      assert.ok(!details.conflicts.some((row) => row.path.endsWith(".sh")));
      assert.ok(details.paths.includes(RETIRED_GUARD));
      assert.ok(details.retainedRuntimePaths.includes(RETIRED_GUARD));
      assert.match(String(error), /keeps these files but stops running/u);
      id = details.confirmationIdentity;
    }
    assert.ok(id);
    syncHookStates(project, {
      confirmationIdentity: id,
      replace: true,
      acceptPolicyChange: true,
    });
    const after = snapshot(project);
    assert.equal(after.has(RETIRED_GUARD), true);
    assert.equal(after.has(".goat-flow/hooks/gruff-code-quality.sh"), false);
    assert.deepEqual(
      readManagedInstallStateFacade(project).state?.receipts,
      [],
    );
  });
});

describe("upgrade approval", () => {
  it("reports the failed operation even when a write claim also fails to release", (t) => {
    const project = currentClaudeProject();
    rmSync(join(project, ".goat-flow/security-policy.md"));
    const options = parseCLIArgs(["upgrade", project]);
    const review = reviewUpgrade(options);
    assert.ok(review.preview.reviewId);
    const unlink = fs.unlinkSync;
    let failNextUnlink = false;
    const failure = t.mock.method(fs, "unlinkSync", (path: fs.PathLike) => {
      if (failNextUnlink) {
        failNextUnlink = false;
        throw new Error("Marker in use");
      }
      unlink(path);
    });
    try {
      assert.throws(
        () =>
          underUpgradeClaims(options, review, () => {
            failNextUnlink = true;
            throw new Error("Interrupted copy");
          }),
        /Interrupted copy\nInspect unreleased upgrade claims/u,
      );
    } finally {
      failure.mock.restore();
    }
  });

  it("requires Y and cancels on empty input, EOF or any other answer", async () => {
    for (const answer of ["Y\n", "y\n", "N\n", "\n", "", "yes\n", "N\nY\n"]) {
      const input = new PassThrough();
      const output = new PassThrough();
      const result = confirmInTerminal(input, output);
      input.end(answer);
      assert.equal(
        await result,
        ["Y\n", "y\n"].includes(answer),
        JSON.stringify(answer),
      );
      assert.equal(output.read().toString(), "Apply this upgrade? [y/N] ");
    }
  });
  for (const source of [
    "workflow/hooks/agent-config/claude.json",
    "workflow/setup/reference/security-policy.md",
  ])
    it(`rejects changed package bytes for ${source} even when the target has not changed`, async (t) => {
      const project = incidentProject();
      if (source.endsWith("security-policy.md"))
        rmSync(join(project, ".goat-flow/security-policy.md"));
      const before = snapshot(project);
      const { reviewId } = upgradeJson(project).preview;
      assert.ok(reviewId);
      const open = fs.openSync;
      const template = join(PROJECT_ROOT, source);
      // Substitute different package bytes without touching the checkout or the project.
      const changed = t.mock.method(
        fs,
        "openSync",
        (path: fs.PathLike, flags: string | number, mode?: fs.Mode) =>
          open(
            path === template ? join(PROJECT_ROOT, "package.json") : path,
            flags,
            mode,
          ),
      );
      syncBuiltinESMExports();
      try {
        const response = await dashboardUpgrade(project, reviewId);
        assert.equal(response.status, 409);
        assert.match(String(response.body.error), /Review the upgrade again/u);
      } finally {
        changed.mock.restore();
        syncBuiltinESMExports();
      }
      assert.deepEqual(snapshot(project), before);
    });
  it("leaves a piped preview read-only and refuses blanket, stale and misdirected approval", () => {
    const project = incidentProject();
    const before = snapshot(project);
    const { preview } = upgradeJson(project);
    const id = preview.reviewId;
    assert.ok(id);
    assert.equal(runUpgrade(project, "text").status, 1);
    assert.equal(runUpgrade(project, "text", "--yes").status, 2);
    assert.equal(
      runUpgrade(project, "text", "--confirm-upgrade", "yes").status,
      2,
    );
    assert.deepEqual(snapshot(project), before);
    /** Read an independent review from the supplied physical fixture. */
    const read = (path: string) =>
      reviewUpgrade(parseCLIArgs(["upgrade", path]));
    assert.doesNotThrow(() => requireCurrentReview(read(project), id));
    assert.throws(
      () => requireCurrentReview(read(copyOf(project)), id),
      /Review the upgrade again/u,
    );
    for (const path of [
      PLANS_README,
      ".claude/settings.json",
      ".goat-flow/config.yaml",
      LEGACY_STATE_DIRECTORY + "/codex.json",
    ]) {
      const bytes = readFileSync(join(project, path));
      editText(project, path, (text) => text + "\n");
      const changed = snapshot(project);
      const result = runUpgrade(project, "text", "--confirm-upgrade", id);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /Review the upgrade again/u);
      assert.deepEqual(snapshot(project), changed, path);
      write(project, path, bytes);
    }
    const history = readManagedInstallStateFacade(project);
    assert.equal(history.source, "legacy-bootstrap");
    assert.deepEqual(snapshot(project), before);
  });
});

describe("goat-flow upgrade preview", () => {
  it("calls out replacements without a baseline on a registration-only project", () => {
    const project = makeTempProject();
    const guide = ".goat-flow/learning-loop/lessons/README.md";
    write(project, ".goat-flow/config.yaml", 'version: "1.17.0"\n');
    write(
      project,
      ".codex/hooks.json",
      readFileSync(join(incidentProject(), ".codex/hooks.json")),
    );
    write(project, guide, releasedFile("setup/reference/lessons-readme.md"));
    const before = snapshot(project);
    const { preview } = upgradeJson(project);
    assert.equal(preview.verdict, "approval-needed");
    assert.deepEqual(
      preview.agents.map((entry) => entry.agent),
      ["codex"],
    );
    assert.equal(
      preview.changes.find((file) => file.path === guide)?.action,
      "replace",
    );
    const warning = preview.attention.find((item) => item.path === guide);
    assert.equal(warning?.kind, "unverified-replacement");
    assert.ok(warning.message.includes(guide));
    assert.match(
      preview.confirmationQuestion ?? "",
      /replaces 1 file without a verified baseline/u,
    );
    assert.ok(
      preview.nextSteps.some((step) =>
        step.includes("name the affected paths"),
      ),
    );
    assert.deepEqual(snapshot(project), before);
  });

  it("reads Antigravity's top-level hook definitions and skips disabled commands", () => {
    const project = installedProject("antigravity");
    const path = ".agents/hooks.json";
    const config = JSON.parse(
      releasedFile("hooks/agent-config/antigravity-hooks.json").toString(),
    );
    const options = parseCLIArgs(["upgrade", project]);
    for (const enabled of [true, false]) {
      config["deny-dangerous"].enabled = enabled;
      write(project, path, JSON.stringify(config));
      const { preview } = reviewUpgrade(options);
      const guard = preview.agents
        .find((agent) => agent.agent === "antigravity")
        ?.hooks.find((hook) => hook.hook === "deny-dangerous");
      assert.equal(guard?.runsRetiredHook, enabled);
    }
  });

  it("explains the final guard choice and lists only the missing Claude rule without a pending policy review", () => {
    const project = incidentProject();
    editText(project, ".goat-flow/config.yaml", (text) =>
      text.replace(
        "hooks:\n",
        "hooks:\n  deny-git-mutations:\n    enabled: false\n",
      ),
    );
    editText(project, ".claude/settings.json", (text) => {
      const settings = JSON.parse(text);
      settings.permissions.deny.push("Read(**/credentials.json)");
      delete settings.hooks.PreToolUse;
      return JSON.stringify(settings);
    });
    const { preview, policy } = reviewUpgrade(
      parseCLIArgs(["upgrade", project]),
    );
    assert.equal(policy, null);
    const rules = preview.attention.filter(
      (entry) => entry.kind === "deny-rule",
    );
    assert.match(rules[0]?.message ?? "", /sudo.*deny-dangerous.*is on/u);
    const reason =
      preview.changes.find((file) => file.path === ".claude/settings.json")
        ?.reason ?? "";
    assert.match(reason, /deny-dangerous/u);
    assert.match(reason, /deny rule added.*Edit\(\*\*\/credentials\.json\)/u);
    assert.doesNotMatch(reason, /install did not add/u);
    assert.match(
      rules[1]?.message ?? "",
      /adds the missing exact deny for Edit\(\*\*\/credentials\.json\)/u,
    );
    assert.ok(preview.reviewId);
    const losses = preview.attention.filter(
      (item) => item.kind === "guard-loss",
    );
    assert.match(losses[1]?.message ?? "", /keeps deny-git-mutations on/u);
    const applied = runUpgrade(
      project,
      "json",
      "--confirm-upgrade",
      preview.reviewId,
    );
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    const after = upgradeJson(project).preview;
    assert.equal(after.verdict, "current");
    for (const agent of after.agents) {
      const git = agent.hooks.find(
        (hook) => hook.hook === "deny-git-mutations",
      );
      assert.equal(git?.saved, "on", agent.agent);
    }
  });

  it("recognizes a split Bash guard even when the project still has pre-split settings", () => {
    const project = incidentProject();
    write(
      project,
      RETIRED_GUARD,
      releasedFile("hooks/deny-dangerous.sh", "v1.18.0"),
    );
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    const codex = preview.agents.find((agent) => agent.agent === "codex");
    const retired = codex?.hooks.filter((hook) => hook.runsRetiredHook);
    assert.deepEqual(
      retired?.map((hook) => hook.hook),
      ["deny-dangerous"],
    );
  });

  it("warns about Codex permission changes in an otherwise current project", () => {
    const project = installedProject("codex");
    const path = ".codex/config.toml";
    write(project, path, releasedFile("hooks/agent-config/codex.toml"));
    const { preview } = reviewUpgrade(parseCLIArgs(["upgrade", project]));
    assert.match(preview.confirmationQuestion ?? "", /updates protections/u);
    const change = preview.attention.find((item) => item.path === path);
    assert.ok(change?.message.includes("**/secrets/**"));
    assert.ok(change.message.includes("**/credentials*"));
  });

  it("leads with what the owner loses or decides, for both agents, without changing project bytes", () => {
    const project = incidentProject();
    const before = snapshot(project);
    const first = upgradeJson(project);
    const text = runUpgrade(project, "text");
    const second = upgradeJson(project);

    assert.equal(first.status, 1, first.stdout);
    assert.equal(text.status, 1, text.stderr);
    assert.deepEqual(
      snapshot(project),
      before,
      "the preview must not change the project",
    );
    assert.equal(
      second.stdout,
      first.stdout,
      "repeat previews must be byte-identical",
    );

    const { preview } = first;
    assert.equal(preview.verdict, "approval-needed");
    assert.equal(preview.savedVersion, "1.16.0");
    assert.deepEqual(
      preview.attention.map((entry) => entry.kind),
      [
        "guard-loss",
        "guard-loss",
        "deny-rule",
        "deny-rule",
        "policy-review",
        "edited-retired-hook",
        "edited-official-file",
      ],
    );
    const [loss, gitLoss, sudoRule, credentialsRule] = preview.attention;
    assert.deepEqual(loss?.agents, ["codex"]);
    assert.match(loss?.message ?? "", /keeps deny-dangerous on/u);
    // The 1.16.0 guard also blocked Git writes, which the separate Git-write hook owns after the upgrade.
    assert.deepEqual(gitLoss?.agents, ["codex"]);
    assert.equal(
      preview.agents
        .find((agent) => agent.agent === "codex")
        ?.hooks.find((hook) => hook.hook === "deny-git-mutations")
        ?.runsRetiredHook,
      true,
    );
    assert.match(preview.confirmationQuestion ?? "", /stop running/u);
    assert.match(
      gitLoss?.message ?? "",
      /also blocks Git writes.*keeps deny-git-mutations on/u,
    );
    assert.match(sudoRule?.message ?? "", /Bash\(\*sudo \*\).*proposes it on/u);
    assert.match(
      credentialsRule?.message ?? "",
      /adds the missing exact denies.*credentials\.json/u,
    );
    assert.equal(preview.attention[5]?.path, RETIRED_GUARD);
    assert.equal(preview.attention[6]?.path, PLANS_README);

    assert.deepEqual(
      preview.agents.map((agent) => [agent.agent, agent.enrolledBy[0]]),
      [
        ["claude", "install record from an earlier release"],
        ["codex", "install record from an earlier release"],
      ],
    );
    const codexGuard = preview.agents[1]?.hooks.find(
      (hook) => hook.hook === "deny-dangerous",
    );
    assert.deepEqual(
      [codexGuard?.saved, codexGuard?.runsRetiredHook],
      ["off", true],
    );

    const paths = preview.changes.map((change) => change.path);
    assert.equal(new Set(paths).size, paths.length, "each path appears once");
    // A shared file has one change row even when two agents use it. Check the action and agent list on that merged row.
    const change = (path: string) =>
      preview.changes.find((entry) => entry.path === path);
    assert.match(
      preview.kept.find((file) => file.path === RETIRED_GUARD)?.reason ?? "",
      /^Kept:/u,
    );
    assert.equal(change(PLANS_README)?.action, "replace");
    assert.deepEqual(change(".goat-flow/config.yaml")?.agents, [
      "claude",
      "codex",
    ]);
    assert.deepEqual(preview.localState.slice(0, 2), [
      `${LEGACY_STATE_DIRECTORY}/ moves to ${STATE_DIRECTORY}/`,
      `${STATE_DIRECTORY}/managed.json records a ${preview.targetVersion} receipt for claude, codex`,
    ]);

    assert.match(preview.reviewId ?? "", /^[a-f0-9]{64}$/u);
    assert.match(
      preview.confirmationQuestion ?? "",
      /1\.16\.0.*claude, codex.*protections.*locally edited/u,
    );
    assert.ok(
      preview.nextSteps.some((step) =>
        step.includes("--confirm-upgrade " + preview.reviewId),
      ),
    );
    // Text carries the same verdict, attention and steps as JSON.
    assert.match(text.stdout, /^Verdict: approval-needed$/mu);
    for (const entry of [
      ...preview.attention.map((item) => item.message),
      ...preview.nextSteps,
    ])
      assert.ok(
        text.stdout.includes(entry),
        `text output is missing: ${entry}`,
      );
  });

  it("reads a saved Off choice from a hooks block indented four spaces", () => {
    const project = incidentProject();
    // Valid YAML with deeper indentation saves the same choices, so the preview must still see the Off guard.
    editText(project, ".goat-flow/config.yaml", indentHookSettings);
    assert.match(
      readFileSync(join(project, ".goat-flow/config.yaml"), "utf8"),
      /^ {4}deny-dangerous:$/mu,
    );
    const { preview } = upgradeJson(project);
    const codexGuard = preview.agents[1]?.hooks.find(
      (hook) => hook.hook === "deny-dangerous",
    );
    assert.equal(codexGuard?.saved, "off");
    assert.deepEqual(
      preview.attention
        .filter((entry) => entry.kind === "guard-loss")
        .map((entry) => entry.agents),
      [["codex"], ["codex"]],
    );
  });

  it("reports a project this release installed as current and exits zero", () => {
    const project = currentClaudeProject();
    const before = snapshot(project);
    const json = upgradeJson(project);
    const text = runUpgrade(project, "text");

    assert.equal(json.status, 0, json.stdout);
    assert.equal(text.status, 0, text.stdout);
    assert.deepEqual(snapshot(project), before);
    assert.equal(json.preview.verdict, "current");
    assert.deepEqual(
      [json.preview.attention, json.preview.changes, json.preview.localState],
      [[], [], []],
    );
    assert.match(json.preview.nextSteps[0] ?? "", /^Nothing to do/u);
    assert.match(text.stdout, /^Verdict: current$/mu);
  });

  it("names registrations as the only enrolment evidence and blocks a project with none", () => {
    const registered = currentClaudeProject();
    const state = readManagedInstallStateFacade(registered).state;
    assert.ok(state);
    writeManagedInstallStateV2(registered, { ...state, receipts: [] });
    const unrecorded = upgradeJson(registered);
    assert.deepEqual(
      unrecorded.preview.agents.map((agent) => [agent.agent, agent.enrolledBy]),
      [["claude", ["goat-flow hook registrations"]]],
    );

    const bare = makeTempProject();
    const before = snapshot(bare);
    const blocked = upgradeJson(bare);
    assert.equal(blocked.status, 1);
    assert.deepEqual(snapshot(bare), before);
    assert.equal(blocked.preview.verdict, "blocked");
    assert.equal(blocked.preview.attention[0]?.kind, "blocker");
    assert.match(
      blocked.preview.attention[0]?.message ?? "",
      /No enrolled agent found/u,
    );
    assert.match(
      blocked.preview.nextSteps[0] ?? "",
      /^Repair each BLOCKED item/u,
    );
  });
});
