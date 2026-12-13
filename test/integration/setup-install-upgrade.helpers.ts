/**
 * Recreate released installer layouts and local edits in disposable upgrade targets.
 * Tagged package bytes keep the recorded ownership hashes tied to the release under test.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { readManagedInstallStateFacade } from "../../src/cli/managed-setup-state.js";
import { hashFile } from "../../src/cli/managed-setup-write-set.js";
import {
  makeTempProject,
  PROJECT_ROOT,
  runCliInstaller,
} from "./setup-install.helpers.js";

export const RETIRED_GUARD = ".goat-flow/hooks/deny-dangerous.sh";
export const PLANS_README = ".goat-flow/plans/README.md";
export const STATE_DIRECTORY = ".goat-flow/state/install";
export const LEGACY_STATE_DIRECTORY = ".goat-flow/install-state";
// Ownership files 1.16.0 did not ship; their absence is what puts the incident's policy choices up for review.
export const POLICY_OWNERSHIP_FILES = [
  ".goat-flow/hooks/policy-evaluation.mjs",
  ".goat-flow/hooks/deny-dangerous/github-command.mjs",
];

/**
 * Read tagged bytes so the fixture's older records vouch for real release content.
 * Side effects: spawns `git show` in the repository.
 *
 * @param path - path relative to the tagged `workflow/` directory
 * @param tag - release whose tracked files the fixture reproduces. Defaults to v1.16.0.
 * @returns the tagged bytes
 */
export function releasedFile(path: string, tag = "v1.16.0"): Buffer {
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
export function write(
  project: string,
  path: string,
  bytes: string | Buffer,
): void {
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
export function editText(
  project: string,
  path: string,
  edit: (text: string) => string,
): void {
  const absolute = join(project, path);
  writeFileSync(absolute, edit(readFileSync(absolute, "utf8")));
}

let claudeSeedPath: string | undefined;
let twoAgentSeedPath: string | undefined;

/**
 * Copy a seed project into a new disposable target.
 *
 * @param seed - installed seed project
 * @returns the copy's path
 */
export function copyOf(seed: string): string {
  const project = makeTempProject();
  cpSync(seed, project, { recursive: true });
  return project;
}

/** Run the CLI for each agent in the same disposable project before a test copies or edits it. */
export function installedProject(...agents: string[]): string {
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
export function currentClaudeProject(): string {
  claudeSeedPath ??= installedProject("claude");
  return copyOf(claudeSeedPath);
}

/**
 * The first call installs Claude and Codex in a shared seed. Each case writes the older settings and registrations to its own copy.
 * Invariant: both agent records keep the 1.16.0 hashes of the guard and plans guide so the preview can detect the local edits.
 *
 * @returns a separate project copy carrying the local edits, legacy registration and original install hashes
 */
export function incidentProject(): string {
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
export function completeIncident() {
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
export function recordOnlyIncident(): string {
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
