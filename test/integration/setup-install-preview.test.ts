/**
 * Compare the public CLI's dry run with the install it describes.
 * Disposable projects cover fresh installs, local edits and replacement flags.
 * A dry run must show which conflicts block installation without changing the project.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";
import { handleInstallCommand } from "../../src/cli/install-command.js";

import type { ManagedSetupPreview } from "../../src/cli/managed-setup-preview.js";
import { renderManagedSetupPreviewText } from "../../src/cli/managed-setup-preview-summary.js";
import {
  canonicalManagedInstallStateBytes,
  createManagedInstallStateRow,
  type ManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { getTemplatePath } from "../../src/cli/paths.js";
import {
  git,
  makeTempProject,
  runCliInstaller,
  symlinkDirectoryOrSkip,
  symlinkFileOrSkip,
} from "./setup-install.helpers.js";
import {
  assertPreviewLists,
  isFreshTemplateCreate,
  isProjectWriteRow,
  isSafeFreshTargetRow,
  type PreviewRow,
} from "./setup-install-preview.helpers.js";

const CODEX_GOAT_CLARITY_PATH = ".agents/skills/goat-clarity/SKILL.md";
const MANAGED_INSTALL_STATE_PATH =
  ".goat-flow/state/install/managed.json" as const;
const HOOK_REMOVAL_EDIT = /remove inactive managed hook registrations/u;

let codexFixturePath: string | undefined;
let claudeGitFixturePath: string | undefined;

/** Build one real Codex installation and give each mutation case an independent copy. */
function installedCodexProject(): string {
  if (codexFixturePath === undefined) {
    const fixturePath = makeTempProject();
    const install = runCliInstaller(fixturePath, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    codexFixturePath = fixturePath;
  }
  return copyInstalledProject(codexFixturePath);
}

/**
 * Build one Claude installation inside a Git repository, where post-turn safety registers, and give each case its own copy.
 * Side effects: creates disposable targets and runs `git init` and the public installer in the first one.
 */
function installedClaudeGitProject(): string {
  if (claudeGitFixturePath === undefined) {
    const fixturePath = makeTempProject();
    git(fixturePath, ["init", "--initial-branch", "fixture"]);
    const install = runCliInstaller(fixturePath, "--agent", "claude");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    claudeGitFixturePath = fixturePath;
  }
  return copyInstalledProject(claudeGitFixturePath);
}

/**
 * Writes one hook's on or off choice into a disposable target's `.goat-flow/config.yaml`.
 * Fails the test when setup saved no choice for that hook, so a renamed key cannot pass silently.
 */
function saveHookChoice(
  projectPath: string,
  hookId: string,
  isEnabled: boolean,
): void {
  const configPath = join(projectPath, ".goat-flow", "config.yaml");
  const config = readFileSync(configPath, "utf-8");
  const savedChoice = new RegExp(
    `(^\\s*${hookId}:\\r?\\n\\s*enabled: )(?:true|false)`,
    "mu",
  );
  assert.match(config, savedChoice, `setup must save a ${hookId} choice`);
  writeFileSync(configPath, config.replace(savedChoice, `$1${isEnabled}`));
}

/** Copy an installed seed project into a new disposable target whose directories keep the seed's permission bits. */
function copyInstalledProject(seedPath: string): string {
  const projectPath = makeTempProject();
  const directories: Array<{ path: string; mode: number }> = [];
  cpSync(seedPath, projectPath, {
    recursive: true,
    errorOnExist: true,
    force: false,
    /** Record each copied directory's permission bits so they can be restored after the copy; every entry is still copied. */
    filter(source, destination) {
      const stats = lstatSync(source);
      if (stats.isDirectory()) {
        directories.push({ path: destination, mode: stats.mode & 0o777 });
      }
      return true;
    },
  });
  // Recursive copying recreates directories with default modes; retain the seed's private permissions.
  for (const { path, mode } of directories) chmodSync(path, mode);
  return projectPath;
}

/**
 * Read, mutate, and canonically replace the disposable project's v2 state fixture.
 * Filesystem side effects: rewrites only managed.json inside the supplied temporary target.
 * Error behavior: schema-invalid fixture mutations throw during canonical serialization.
 */
function mutateManagedInstallState(
  projectPath: string,
  mutation: (state: ManagedInstallStateV2) => void,
): void {
  const statePath = join(projectPath, MANAGED_INSTALL_STATE_PATH);
  const state = JSON.parse(
    readFileSync(statePath, "utf-8"),
  ) as ManagedInstallStateV2;
  mutation(state);
  writeFileSync(statePath, canonicalManagedInstallStateBytes(state));
}

/**
 * Remove goat-clarity's canonical row while retaining its stale receipt reference.
 * Filesystem side effects: rewrites only the disposable project's managed.json fixture.
 * Invariant: the next preview sees a loaded baseline that never owned the existing clarity path.
 */
function downgradeManagedStateToSevenCodexSkills(projectPath: string): void {
  mutateManagedInstallState(projectPath, (state) => {
    const originalFileCount = state.files.length;
    state.files = state.files.filter(
      (file) => file.path !== CODEX_GOAT_CLARITY_PATH,
    );
    assert.equal(
      state.files.length,
      originalFileCount - 1,
      "the installed baseline must contain goat-clarity before the fixture removes it",
    );
  });
}

/**
 * Replace selected canonical row hashes while retaining prior receipt generations.
 * Filesystem side effects: rewrites only the disposable project's managed.json fixture.
 * Invariant: each named path becomes a valid changed-package row and its prior receipt becomes stale.
 */
function recordStaleManagedStateHashes(
  projectPath: string,
  managedPaths: readonly string[],
): void {
  mutateManagedInstallState(projectPath, (state) => {
    for (const managedPath of managedPaths) {
      const rowIndex = state.files.findIndex(
        (file) => file.path === managedPath,
      );
      assert.notEqual(
        rowIndex,
        -1,
        `${managedPath} must appear in managed state`,
      );
      const row = state.files[rowIndex];
      assert.ok(row);
      state.files[rowIndex] = createManagedInstallStateRow({
        path: row.path,
        expectedSha256: "0".repeat(64),
        provenance: row.provenance,
      });
    }
  });
}

describe("managed setup preview", () => {
  it("reports a fresh target without writing any project files", () => {
    const projectPath = makeTempProject();
    const result = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );

    assert.equal(result.status, 0, result.stderr || result.stdout);
    const report = JSON.parse(result.stdout) as {
      schemaVersion: string;
      coverage: string;
      verdict: string;
      files: PreviewRow[];
      limits: string[];
    };
    assert.equal(report.schemaVersion, "goat-flow.managed-setup-preview.v2");
    assert.equal(report.coverage, "install-write-set");
    assert.equal(report.verdict, "ready");
    assert.equal(
      report.files.some((file) => file.state === "added"),
      true,
    );
    assert.equal(report.files.every(isSafeFreshTargetRow), true);
    // Every exact-copy template on a fresh target is a create backed by a package hash.
    assert.equal(
      report.files
        .filter((file) => file.ownership === "system-owned")
        .every(isFreshTemplateCreate),
      true,
    );
    // User-owned and generated destinations complete the write set and carry no template hash.
    assert.equal(
      report.files
        .filter((file) => file.ownership !== "system-owned")
        .every(isProjectWriteRow),
      true,
    );
    assertPreviewLists(report.files, {
      path: ".goat-flow/config.yaml",
      ownership: "user-owned",
      state: "user-seeded",
    });
    assertPreviewLists(report.files, {
      path: ".codex/hooks.json",
      ownership: "user-owned",
      action: "create",
    });
    assertPreviewLists(report.files, {
      path: ".goat-flow/hooks/deny-dangerous.mjs",
    });
    assertPreviewLists(report.files, { path: ".agents/skills/goat/SKILL.md" });
    const repeatedResult = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(repeatedResult.status, 0, repeatedResult.stderr);
    assert.equal(repeatedResult.stdout, result.stdout);
    assert.deepEqual(readdirSync(projectPath), []);
  });

  it("renders stable text actions and reasons without writing target files", () => {
    const projectPath = makeTempProject();
    const result = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "text",
    );

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /Verdict: ready/u);
    assert.match(result.stdout, /Coverage: install-write-set/u);
    assert.match(
      result.stdout,
      /create\s+system-owned\s+\.goat-flow\/hooks\/deny-dangerous\.mjs \[added\] - The current goat-flow package adds this managed file\./u,
    );
    assert.match(
      result.stdout,
      /create\s+user-owned\s+\.goat-flow\/config\.yaml \[user-seeded\] - Install scaffolds this config once/u,
    );
    assert.deepEqual(readdirSync(projectPath), []);
  });

  it("records hash-only state after a successful CLI install", () => {
    const projectPath = makeTempProject();
    const result = runCliInstaller(projectPath, "--agent", "codex");

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stdout, /Install verified for codex/u);
    const statePath = join(projectPath, MANAGED_INSTALL_STATE_PATH);
    assert.equal(existsSync(statePath), true);
    const state = readFileSync(statePath, "utf-8");
    assert.match(state, /goat-flow\.install-state\.v2/u);
    assert.match(state, /"agent": "codex"/u);
    const serializedProjectPath = JSON.stringify(projectPath).slice(1, -1);
    assert.equal(state.includes(serializedProjectPath), false);
    assert.match(
      readFileSync(
        join(projectPath, ".goat-flow", "state", "install", "codex.json"),
        "utf-8",
      ),
      /goat-flow\.install-state\.v1-cutover/u,
    );
  });

  /**
   * Fixture reproduces a target installed before install-state existed: a
   * differing system-owned file with no baseline. The upgrade must adopt and
   * refresh it without --force, then writes a baseline for the next run.
   */
  it("adopts pre-baseline managed files instead of blocking the upgrade", () => {
    const projectPath = makeTempProject();
    const managedReadmePath = join(
      projectPath,
      ".goat-flow",
      "logs",
      "quality",
      "README.md",
    );
    const legacyBody = "older-package readme body\n";
    mkdirSync(join(projectPath, ".goat-flow", "logs", "quality"), {
      recursive: true,
    });
    writeFileSync(managedReadmePath, legacyBody);

    const dryRun = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
    const report = JSON.parse(dryRun.stdout) as {
      verdict: string;
      files: PreviewRow[];
    };
    assert.equal(report.verdict, "warning");
    const adoptedFile = report.files.find(
      (file) => file.path === ".goat-flow/logs/quality/README.md",
    );
    assert.equal(adoptedFile?.state, "adopted");
    assert.equal(adoptedFile?.action, "replace");

    const upgrade = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(upgrade.status, 0, upgrade.stderr || upgrade.stdout);
    assert.notEqual(
      readFileSync(managedReadmePath, "utf-8"),
      legacyBody,
      "the adopted file must be refreshed to the current package bytes",
    );
    assert.equal(
      existsSync(join(projectPath, MANAGED_INSTALL_STATE_PATH)),
      true,
      "the first managed upgrade must record a baseline",
    );
  });

  it("upgrades a seven-skill baseline and repeats without drift", () => {
    const projectPath = installedCodexProject();
    downgradeManagedStateToSevenCodexSkills(projectPath);
    const installedClarityPath = join(projectPath, CODEX_GOAT_CLARITY_PATH);
    rmSync(installedClarityPath);

    const upgrade = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(upgrade.status, 0, upgrade.stderr || upgrade.stdout);
    assert.equal(
      readFileSync(installedClarityPath, "utf-8"),
      readFileSync(
        getTemplatePath("workflow/skills/goat-clarity/SKILL.md"),
        "utf-8",
      ),
    );

    const repeatInstall = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(
      repeatInstall.status,
      0,
      repeatInstall.stderr || repeatInstall.stdout,
    );
    const repeatPreview = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(repeatPreview.status, 0, repeatPreview.stderr);
    const report = JSON.parse(repeatPreview.stdout) as {
      verdict: string;
      files: PreviewRow[];
    };
    const clarityFile = report.files.find(
      (file) => file.path === CODEX_GOAT_CLARITY_PATH,
    );
    // The repeated install left nothing to write, so the preview reports the install as finished.
    assert.equal(report.verdict, "pass");
    assert.equal(clarityFile?.state, "unchanged");
    assert.equal(clarityFile?.action, "none");
  });

  // It rolls the baseline back to seven Codex skills and writes a developer-owned goat-clarity file at the path, which install must leave alone.
  it("protects an existing goat-clarity path a loaded baseline never owned", () => {
    const projectPath = installedCodexProject();
    downgradeManagedStateToSevenCodexSkills(projectPath);
    const installedClarityPath = join(projectPath, CODEX_GOAT_CLARITY_PATH);
    const developerOwnedBytes =
      "# Local goat-clarity\n\nKeep this developer-owned skill.\n";
    writeFileSync(installedClarityPath, developerOwnedBytes);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.notEqual(preview.status, 0);
    const report = JSON.parse(preview.stdout) as {
      verdict: string;
      files: PreviewRow[];
    };
    const clarityFile = report.files.find(
      (file) => file.path === CODEX_GOAT_CLARITY_PATH,
    );
    assert.equal(report.verdict, "blocked");
    assert.equal(clarityFile?.state, "unmanaged");
    assert.equal(clarityFile?.action, "protect");
    assert.match(clarityFile?.reason ?? "", /loaded install baseline/u);

    const blockedInstall = runCliInstaller(projectPath, "--agent", "codex");
    assert.notEqual(blockedInstall.status, 0);
    assert.match(blockedInstall.stderr, /goat-clarity/u);
    assert.equal(
      readFileSync(installedClarityPath, "utf-8"),
      developerOwnedBytes,
    );
  });

  // The fixture writes a local README edit and a stale install hash so both copies differ from the recorded version.
  // The dry run must warn about an authorized overwrite and block the same change without approval.
  it("blocks a changed template over a local edit until the user supplies force", () => {
    const projectPath = installedCodexProject();
    const conflictPath = ".goat-flow/logs/quality/README.md";
    const managedReadmePath = join(projectPath, conflictPath);
    const localEdit = "keep this local managed edit\n";
    writeFileSync(managedReadmePath, localEdit);
    recordStaleManagedStateHashes(projectPath, [conflictPath]);
    const dryRunArgs = ["--agent", "codex", "--dry-run", "--format", "json"];
    // Compare the command's exit status with the verdict and the decision for this specific file.
    const dryRun = (...authority: string[]) => {
      const result = runCliInstaller(projectPath, ...dryRunArgs, ...authority);
      const report = JSON.parse(result.stdout) as {
        verdict: string;
        files: Array<{ path: string; authority: string }>;
      };
      const row = report.files.find((file) => file.path === conflictPath);
      return [result.status, report.verdict, row?.authority];
    };
    assert.deepEqual(dryRun(), [1, "blocked", "withheld"]);
    assert.deepEqual(dryRun("--force"), [0, "warning", "granted-managed"]);

    const blockedInstall = runCliInstaller(projectPath, "--agent", "codex");
    assert.notEqual(blockedInstall.status, 0);
    assert.match(blockedInstall.stderr, /both-changed/u);
    assert.equal(readFileSync(managedReadmePath, "utf-8"), localEdit);

    const forcedInstall = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--force",
    );
    assert.equal(
      forcedInstall.status,
      0,
      forcedInstall.stderr || forcedInstall.stdout,
    );
    assert.notEqual(readFileSync(managedReadmePath, "utf-8"), localEdit);
  });

  /** Fixture purpose: force refreshes one edited managed file while preserving user choices and separate cleanup authority.
   * Filesystem side effects: creates and rewrites a disposable project, then spawns the installer subprocess. */
  it("limits force to managed conflicts and preserves user-owned content and inherited guides", () => {
    const projectPath = installedCodexProject();

    const managedReadmePath = join(
      projectPath,
      ".goat-flow",
      "logs",
      "quality",
      "README.md",
    );
    const locallyEditedManagedContent = "force may replace this managed edit\n";
    writeFileSync(managedReadmePath, locallyEditedManagedContent);
    // Only a package template change makes this row a conflict force is allowed to resolve.
    recordStaleManagedStateHashes(projectPath, [
      ".goat-flow/logs/quality/README.md",
    ]);

    const securityPolicyPath = join(
      projectPath,
      ".goat-flow",
      "security-policy.md",
    );
    const userSecurityPolicy =
      "# Team security policy\n\nKeep this project-specific rule.\n";
    writeFileSync(securityPolicyPath, userSecurityPolicy);

    const decisionGuidePath = join(
      projectPath,
      ".goat-flow",
      "learning-loop",
      "decisions",
      "README.md",
    );
    const userDecisionGuide =
      "# Team decisions\n\nKeep this local decision format.\n";
    writeFileSync(decisionGuidePath, userDecisionGuide);
    // Prior releases seeded this guide without a baseline; broad force must not adopt it.
    mutateManagedInstallState(projectPath, (state) => {
      state.files = state.files.filter(
        (file) => file.path !== ".goat-flow/learning-loop/decisions/README.md",
      );
    });

    const configPath = join(projectPath, ".goat-flow", "config.yaml");
    const userConfig = [
      "# User-selected setup remains authoritative during a managed refresh.",
      `version: "${AUDIT_VERSION}"`,
      'project_name: "operator-console"',
      "skills:",
      "  install: all",
      "hooks:",
      "  deny-dangerous:",
      "    enabled: false",
      "  post-turn-safety:",
      "    enabled: true",
      "  gruff-code-quality:",
      "    enabled: false",
      "ui:",
      "  density: compact",
      "",
    ].join("\n");
    writeFileSync(configPath, userConfig);

    const activePlanPath = join(projectPath, ".goat-flow", "plans", ".active");
    mkdirSync(join(projectPath, ".goat-flow", "plans", "9.9.9"), {
      recursive: true,
    });
    const userActivePlan = "manual-plan-selection\n";
    writeFileSync(activePlanPath, userActivePlan);

    const codexSettingsPath = join(projectPath, ".codex", "config.toml");
    const installedCodexSettings = readFileSync(codexSettingsPath, "utf-8");
    const userCodexSettings = [
      installedCodexSettings.trimEnd(),
      "",
      "# Keep this UI preference and its explanation.",
      "[ui]",
      'theme = "high-contrast"',
      "",
    ].join("\n");
    writeFileSync(codexSettingsPath, userCodexSettings);

    const codexHooksPath = join(projectPath, ".codex", "hooks.json");
    const userHookConfig = JSON.parse(
      readFileSync(codexHooksPath, "utf-8"),
    ) as {
      hooks?: Record<string, Array<Record<string, unknown>>>;
      userInterface?: { statusMessage: string };
    };
    userHookConfig.userInterface = { statusMessage: "keep my status" };
    userHookConfig.hooks ??= {};
    userHookConfig.hooks.PreToolUse ??= [];
    userHookConfig.hooks.PreToolUse.push({
      matcher: "UserTool",
      hooks: [{ type: "command", command: "node user-hook.js" }],
    });
    writeFileSync(
      codexHooksPath,
      `${JSON.stringify(userHookConfig, null, 2)}\n`,
    );

    const deprecatedSkillNotePath = join(
      projectPath,
      ".agents",
      "skills",
      "goat-audit",
      "user-notes.md",
    );
    mkdirSync(join(projectPath, ".agents", "skills", "goat-audit"), {
      recursive: true,
    });
    writeFileSync(deprecatedSkillNotePath, "keep until explicit cleanup\n");

    const forcedInstall = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--force",
    );
    assert.equal(
      forcedInstall.status,
      0,
      forcedInstall.stderr || forcedInstall.stdout,
    );
    assert.notEqual(
      readFileSync(managedReadmePath, "utf-8"),
      locallyEditedManagedContent,
    );
    assert.equal(readFileSync(securityPolicyPath, "utf-8"), userSecurityPolicy);
    assert.equal(readFileSync(decisionGuidePath, "utf-8"), userDecisionGuide);
    assert.equal(
      readFileSync(configPath, "utf-8"),
      userConfig.replace(
        "ui:\n",
        "  deny-git-mutations:\n    enabled: false\nui:\n",
      ),
    );
    assert.equal(readFileSync(activePlanPath, "utf-8"), userActivePlan);
    assert.equal(readFileSync(codexSettingsPath, "utf-8"), userCodexSettings);
    assert.equal(existsSync(deprecatedSkillNotePath), true);

    const installedHookConfig = readFileSync(codexHooksPath, "utf-8");
    assert.match(installedHookConfig, /node user-hook\.js/u);
    assert.match(installedHookConfig, /keep my status/u);
    // The disabled policy keeps its registration; the saved off choice asserted above keeps it neutral.
    assert.match(installedHookConfig, /deny-dangerous\.mjs/u);
    assert.doesNotMatch(installedHookConfig, /post-turn-safety\.mjs/u);
  });

  // It writes a local edit to a managed README, and an install that only previews must not change the saved install state.
  it("keeps dry-run state unchanged after a local managed edit", () => {
    const projectPath = installedCodexProject();
    const managedReadmePath = join(
      projectPath,
      ".goat-flow",
      "logs",
      "quality",
      "README.md",
    );
    const statePath = join(projectPath, MANAGED_INSTALL_STATE_PATH);
    writeFileSync(managedReadmePath, "preview-only local edit\n");
    const stateBefore = readFileSync(statePath, "utf-8");

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );

    assert.equal(preview.status, 0, preview.stderr);
    const report = JSON.parse(preview.stdout) as {
      verdict: string;
      files: PreviewRow[];
    };
    // Preserved local content is not a conflict, so the preview reads ready and still writes nothing.
    assert.equal(report.verdict, "ready");
    assert.equal(
      report.files.some(
        (file) =>
          file.path === ".goat-flow/logs/quality/README.md" &&
          file.state === "local-preserved",
      ),
      true,
    );
    assert.equal(
      readFileSync(managedReadmePath, "utf-8"),
      "preview-only local edit\n",
    );
    assert.equal(readFileSync(statePath, "utf-8"), stateBefore);
  });

  // The fixture writes team files and a recorded leftover from an older release. Only the listed Markdown references should disappear.
  it("lists every unlisted skill reference that install deletes, and no other file", () => {
    const projectPath = installedClaudeGitProject();
    const review = ".claude/skills/goat-review";
    const leftover = ".claude/skills/goat-security/references/auth-authz.md";
    const deleted = [
      `${review}/references/our-rules.md`,
      `${review}/references/team/naming.md`,
      leftover,
    ];
    const planted = [
      ...deleted,
      `${review}/our-rules.md`,
      `${review}/references/our-rules.txt`,
    ];
    const content = "# Team rules\n";
    for (const path of planted) {
      mkdirSync(dirname(join(projectPath, path)), { recursive: true });
      writeFileSync(join(projectPath, path), content);
    }
    mutateManagedInstallState(projectPath, (state) => {
      state.files.push(
        createManagedInstallStateRow({
          path: leftover,
          expectedSha256: createHash("sha256").update(content).digest("hex"),
          provenance: { kind: "verified-install", goatFlowVersion: "1.16.0" },
        }),
      );
    });
    /** List the planted files that are gone from disk. */
    const missing = () =>
      planted.filter((path) => !existsSync(join(projectPath, path)));

    const dryRun = runCliInstaller(
      projectPath,
      "--agent",
      "claude",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
    const report = JSON.parse(dryRun.stdout) as ManagedSetupPreview;
    const removals = report.files.filter((file) => file.action === "remove");
    assert.deepEqual(
      removals.map((file) => file.path),
      deleted,
    );
    // Each row must say how to save the file, because the next install deletes it.
    for (const file of removals)
      assert.match(file.reason, /docs\/coding-standards\//u, file.path);
    assert.equal(report.verdict, "warning");
    // The rows are easy to miss in a long report, so the summary and the text header name the same files.
    assert.deepEqual(report.summary.skillReferenceRemovals, deleted);
    const header = renderManagedSetupPreviewText(report).split("\n\n")[0] ?? "";
    for (const path of deleted) assert.ok(header.includes(path), path);
    assert.deepEqual(missing(), []);

    const install = runCliInstaller(projectPath, "--agent", "claude");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.deepEqual(missing(), deleted);
    assert.match(install.stdout, /, 3 removed;/u);
  });

  // The fixture writes an unchanged file alongside the edits to prove that preserving concurrent edits does not disable cleanup.
  it("keeps references created or edited after install revalidates its preview", async (context) => {
    const project = installedClaudeGitProject();
    const folder = join(project, ".claude/skills/goat-review/references");
    const edited = join(folder, "edited.md");
    const added = join(folder, "added.md");
    const unchanged = join(folder, "unchanged.md");
    writeFileSync(edited, "# Before\n");
    writeFileSync(unchanged, "# Stale\n");

    // The installer announces itself after admission, before copying skills. Simulate another editor at that point without a timer.
    context.mock.method(console, "log", (message: string) => {
      if (!message.startsWith("goat-flow install:")) return;
      writeFileSync(edited, "# Updated\n");
      writeFileSync(added, "# New\n");
    });
    await handleInstallCommand(
      parseCLIArgs(["install", project, "--agent", "claude"]),
    );

    assert.equal(readFileSync(edited, "utf8"), "# Updated\n");
    assert.equal(readFileSync(added, "utf8"), "# New\n");
    assert.equal(existsSync(unchanged), false);
  });

  /** Run the preview and the installer against the same disposable project. Force must leave the unsafe path protected in both. */
  function assertBlockedReference(project: string, path: string): void {
    const args = ["--agent", "claude", "--force-managed"];
    const dryRun = runCliInstaller(
      project,
      ...args,
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(dryRun.status, 1, dryRun.stderr || path);
    const report = JSON.parse(dryRun.stdout) as ManagedSetupPreview;
    assert.equal(report.verdict, "blocked");
    assert.equal(
      report.files.find((row) => row.path === path)?.action,
      "protect",
    );
    assert.deepEqual(report.summary.skillReferenceRemovals, []);
    const install = runCliInstaller(project, ...args);
    assert.equal(install.status, 1, install.stdout);
    assert.match(install.stderr, /blocked before changes/u);
    assert.ok(install.stderr.includes(path), install.stderr);
  }

  // The fixture writes a team file and links it into the skill. Neither name may disappear during cleanup.
  it("protects a hard-linked skill reference even with --force-managed", () => {
    const project = installedClaudeGitProject();
    const file = ".claude/skills/goat-review/references/linked.md";
    const original = join(project, "team.md");
    writeFileSync(original, "# Team rules\n");
    linkSync(original, join(project, file));

    assertBlockedReference(project, file);
    assert.equal(lstatSync(original).nlink, 2);
  });

  // This fixture writes a team file whose name install refuses. The preview must block instead of promising to delete it.
  it("blocks a skill reference whose name contains a backslash", (context) => {
    if (process.platform === "win32")
      return context.skip("Windows file names cannot contain a backslash");
    const project = installedClaudeGitProject();
    const file = ".claude/skills/goat-review/references/team\\notes.md";
    writeFileSync(join(project, file), "# Team rules\n");

    const args = ["--agent", "claude"];
    const dryRun = runCliInstaller(
      project,
      ...args,
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(dryRun.status, 1, dryRun.stderr || dryRun.stdout);
    const report = JSON.parse(dryRun.stdout) as ManagedSetupPreview;
    const row = report.files.find((entry) => entry.path === file);
    assert.equal(row?.action, "protect");
    assert.match(row.reason, /backslash\. Rename it/u);
    assert.equal(runCliInstaller(project, ...args).status, 1);
    assert.ok(existsSync(join(project, file)));
  });

  // The goat skill ships no references, so no template path beneath this folder would expose the obstruction.
  for (const kind of ["file", "symlink"]) {
    it(`blocks a ${kind} at the goat references root before any writes`, (context) => {
      const project = makeTempProject();
      const folder = ".claude/skills/goat/references";
      const target = join(project, folder);
      mkdirSync(dirname(target), { recursive: true });
      if (kind === "file") writeFileSync(target, "# Keep\n");
      else if (!symlinkDirectoryOrSkip(context, makeTempProject(), target))
        return;

      assertBlockedReference(project, folder);
      assert.equal(existsSync(join(project, ".goat-flow")), false);
      assert.equal(
        existsSync(join(project, ".claude/skills/goat/SKILL.md")),
        false,
      );
    });
  }

  // This fixture writes a reference and locks its folder. The dry run must still report why install cannot proceed.
  it("reports a skill folder it cannot open as blocked", (context) => {
    if (process.platform === "win32" || process.getuid?.() === 0)
      return context.skip("this account can open a locked folder");
    for (const folder of [
      ".claude/skills/goat-review",
      ".claude/skills/goat-review/references/team",
    ]) {
      const projectPath = installedClaudeGitProject();
      const locked = join(projectPath, folder);
      mkdirSync(locked, { recursive: true });
      writeFileSync(join(locked, "naming.md"), "# Team rules\n");
      chmodSync(locked, 0o000);
      try {
        const dryRun = runCliInstaller(
          projectPath,
          "--agent",
          "claude",
          "--dry-run",
          "--format",
          "json",
        );
        assert.equal(dryRun.status, 1, dryRun.stderr || dryRun.stdout);
        const report = JSON.parse(dryRun.stdout) as ManagedSetupPreview;
        assert.equal(report.verdict, "blocked");
        assert.equal(report.summary.actions.remove, 0);

        const install = runCliInstaller(projectPath, "--agent", "claude");
        assert.equal(install.status, 1, install.stdout);
        assert.match(install.stderr, /blocked before changes/u);
        assert.ok(install.stderr.includes(folder), install.stderr);
      } finally {
        chmodSync(locked, 0o755);
      }
      assert.ok(existsSync(join(locked, "naming.md")), folder);
    }
  });

  /**
   * Fixture purpose: supplies two existing user files whose narrow install migrations are pending.
   * Filesystem side effects: previews without writes, then applies both edits in a disposable target.
   */
  it("previews settings and gitignore migrations that apply performs", () => {
    const projectPath = makeTempProject();
    const codexSettingsPath = join(projectPath, ".codex", "config.toml");
    const gitignorePath = join(projectPath, ".gitignore");
    mkdirSync(join(projectPath, ".codex"), { recursive: true });
    const settingsBefore = [
      'model = "gpt-5"',
      "",
      "[features]",
      "codex_hooks = true",
      "",
    ].join("\n");
    const gitignoreBefore = "dist/\n";
    writeFileSync(codexSettingsPath, settingsBefore);
    writeFileSync(gitignorePath, gitignoreBefore);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    assertPreviewLists(report.files, {
      path: ".codex/config.toml",
      state: "user-migrated",
      action: "migrate",
    });
    assert.match(
      report.files.find((file) => file.path === ".codex/config.toml")?.reason ??
        "",
      /deprecated codex_hooks/u,
    );
    assertPreviewLists(report.files, {
      path: ".gitignore",
      state: "user-migrated",
      action: "migrate",
    });
    assert.match(
      report.files.find((file) => file.path === ".gitignore")?.reason ?? "",
      /appends the node_modules\//u,
    );
    assert.equal(readFileSync(codexSettingsPath, "utf-8"), settingsBefore);
    assert.equal(readFileSync(gitignorePath, "utf-8"), gitignoreBefore);

    const apply = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    const settingsAfter = readFileSync(codexSettingsPath, "utf-8");
    assert.match(settingsAfter, /^hooks = true$/mu);
    assert.doesNotMatch(settingsAfter, /codex_hooks/u);
    assert.equal(
      readFileSync(gitignorePath, "utf-8"),
      "dist/\nnode_modules/\n",
    );
  });

  /**
   * Fixture purpose: removes one managed Codex registration while retaining a user-owned field.
   * Filesystem side effects: rewrites a disposable hook config, previews it, then applies reconciliation.
   */
  it("previews the hook-config reconciliation that apply performs", () => {
    const projectPath = installedCodexProject();
    const hooksPath = join(projectPath, ".codex", "hooks.json");
    const hooksConfig = JSON.parse(readFileSync(hooksPath, "utf-8")) as {
      hooks?: Record<string, unknown[]>;
      userInterface?: { statusMessage: string };
    };
    hooksConfig.hooks ??= {};
    delete hooksConfig.hooks.PreToolUse;
    hooksConfig.userInterface = { statusMessage: "keep this user field" };
    writeFileSync(hooksPath, `${JSON.stringify(hooksConfig, null, 2)}\n`);
    const beforePreview = readFileSync(hooksPath, "utf-8");

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    assert.equal(readFileSync(hooksPath, "utf-8"), beforePreview);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    const hooksRow = report.files.find(
      (file) => file.path === ".codex/hooks.json",
    );

    const apply = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    const reconciledHooks = readFileSync(hooksPath, "utf-8");
    assert.match(reconciledHooks, /deny-dangerous\.mjs/u);
    assert.match(reconciledHooks, /keep this user field/u);
    assert.equal(hooksRow?.state, "user-migrated");
    assert.equal(hooksRow?.action, "migrate");
    assert.match(hooksRow?.reason ?? "", /restore.*deny-dangerous/u);
  });

  /**
   * The Git policy is switched off in a Claude install, then Copilot is installed.
   * Install keeps the enrolled Claude config's policy row, so the preview must not announce its removal.
   */
  it("previews no removal of an enrolled provider's disabled Git policy row", () => {
    const projectPath = installedClaudeGitProject();
    saveHookChoice(projectPath, "deny-git-mutations", false);
    const settingsPath = join(projectPath, ".claude", "settings.json");
    const settingsBefore = readFileSync(settingsPath, "utf-8");
    assert.match(settingsBefore, /deny-git-mutations\.mjs/u);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "copilot",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    const settingsRow = report.files.find(
      (file) => file.path === ".claude/settings.json",
    );
    assert.doesNotMatch(settingsRow?.reason ?? "", HOOK_REMOVAL_EDIT);

    const apply = runCliInstaller(projectPath, "--agent", "copilot");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    assert.equal(readFileSync(settingsPath, "utf-8"), settingsBefore);
  });

  /** A repeat Copilot install keeps its own hook file's disabled Git policy row, so the preview must not announce removing it. */
  it("previews no removal of the selected provider's disabled Git policy row", () => {
    const projectPath = installedClaudeGitProject();
    saveHookChoice(projectPath, "deny-git-mutations", false);
    const firstInstall = runCliInstaller(projectPath, "--agent", "copilot");
    assert.equal(
      firstInstall.status,
      0,
      firstInstall.stderr || firstInstall.stdout,
    );
    const hooksPath = join(projectPath, ".github", "hooks", "hooks.json");
    const hooksBefore = readFileSync(hooksPath, "utf-8");
    assert.match(hooksBefore, /deny-git-mutations\.mjs/u);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "copilot",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    const hooksRow = report.files.find(
      (file) => file.path === ".github/hooks/hooks.json",
    );
    assert.doesNotMatch(hooksRow?.reason ?? "", HOOK_REMOVAL_EDIT);

    const apply = runCliInstaller(projectPath, "--agent", "copilot");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    assert.equal(readFileSync(hooksPath, "utf-8"), hooksBefore);
  });

  /**
   * A disabled Git policy keeps its row, so once that row is deleted by hand the preview must announce the restore that install makes.
   * Filesystem side effects: rewrites a disposable target's Copilot hook file, then previews and runs install on it.
   */
  it("previews and applies the restore of a deleted disabled Git policy row", () => {
    const projectPath = installedClaudeGitProject();
    saveHookChoice(projectPath, "deny-git-mutations", false);
    const firstInstall = runCliInstaller(projectPath, "--agent", "copilot");
    assert.equal(
      firstInstall.status,
      0,
      firstInstall.stderr || firstInstall.stdout,
    );
    const hooksPath = join(projectPath, ".github", "hooks", "hooks.json");
    const hooksConfig = JSON.parse(readFileSync(hooksPath, "utf-8")) as {
      hooks: Record<string, unknown[]>;
    };
    for (const [eventName, rows] of Object.entries(hooksConfig.hooks)) {
      hooksConfig.hooks[eventName] = rows.filter(
        (row) => !JSON.stringify(row).includes("deny-git-mutations.mjs"),
      );
    }
    writeFileSync(hooksPath, `${JSON.stringify(hooksConfig, null, 2)}\n`);
    const hooksWithoutRow = readFileSync(hooksPath, "utf-8");
    assert.doesNotMatch(hooksWithoutRow, /deny-git-mutations\.mjs/u);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "copilot",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    assert.equal(readFileSync(hooksPath, "utf-8"), hooksWithoutRow);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    const hooksRow = report.files.find(
      (file) => file.path === ".github/hooks/hooks.json",
    );
    assert.equal(hooksRow?.action, "migrate");
    assert.match(
      hooksRow?.reason ?? "",
      /restore managed hook registrations: deny-git-mutations/u,
    );

    const apply = runCliInstaller(projectPath, "--agent", "copilot");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    assert.match(readFileSync(hooksPath, "utf-8"), /deny-git-mutations\.mjs/u);
  });

  /** Control: a disabled hook that is not a policy loses its row, so the preview still announces that removal and install makes it. */
  it("previews and applies the removal of a disabled post-turn row", () => {
    const projectPath = installedClaudeGitProject();
    const settingsPath = join(projectPath, ".claude", "settings.json");
    assert.match(readFileSync(settingsPath, "utf-8"), /post-turn-safety\.mjs/u);
    saveHookChoice(projectPath, "post-turn-safety", false);

    const preview = runCliInstaller(
      projectPath,
      "--agent",
      "claude",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    const report = JSON.parse(preview.stdout) as { files: PreviewRow[] };
    assertPreviewLists(report.files, {
      path: ".claude/settings.json",
      action: "migrate",
    });
    assert.match(
      report.files.find((file) => file.path === ".claude/settings.json")
        ?.reason ?? "",
      /remove inactive managed hook registrations: post-turn-safety/u,
    );

    const apply = runCliInstaller(projectPath, "--agent", "claude");
    assert.equal(apply.status, 0, apply.stderr || apply.stdout);
    assert.doesNotMatch(
      readFileSync(settingsPath, "utf-8"),
      /post-turn-safety\.mjs/u,
    );
  });

  /**
   * This fixture writes and removes disposable target directories around a managed symlink.
   * It reproduces redirected install risk and proves admission preserves outside-project bytes.
   */
  it("blocks symlinked managed parents even when force is supplied", (testContext) => {
    const projectPath = makeTempProject();
    const redirectedDirectory = makeTempProject();
    const redirectedReadmePath = join(redirectedDirectory, "README.md");
    const managedQualityParent = join(
      projectPath,
      ".goat-flow",
      "logs",
      "quality",
    );
    try {
      mkdirSync(join(projectPath, ".goat-flow", "logs"), { recursive: true });
      writeFileSync(
        redirectedReadmePath,
        readFileSync(
          getTemplatePath("workflow/setup/reference/quality-readme.md"),
        ),
      );
      if (
        !symlinkDirectoryOrSkip(
          testContext,
          redirectedDirectory,
          managedQualityParent,
        )
      ) {
        return;
      }
      const redirectedBytesBefore = readFileSync(redirectedReadmePath);

      const preview = runCliInstaller(
        projectPath,
        "--agent",
        "codex",
        "--dry-run",
        "--format",
        "json",
      );
      assert.notEqual(preview.status, 0);
      const report = JSON.parse(preview.stdout) as {
        verdict: string;
        files: PreviewRow[];
      };
      const redirectedManagedFile = report.files.find(
        (file) => file.path === ".goat-flow/logs/quality/README.md",
      );
      assert.equal(report.verdict, "blocked");
      assert.equal(redirectedManagedFile?.state, "unmanaged");
      assert.equal(redirectedManagedFile?.currentStatus, "non-regular");
      assert.match(
        redirectedManagedFile?.reason ?? "",
        /symlink or non-regular/u,
      );

      const forcedInstall = runCliInstaller(
        projectPath,
        "--agent",
        "codex",
        "--force",
      );
      assert.notEqual(forcedInstall.status, 0);
      assert.match(forcedInstall.stderr, /no authority bypasses path safety/u);

      const namedInstall = runCliInstaller(
        projectPath,
        "--agent",
        "codex",
        "--force-path",
        ".goat-flow/logs/quality/README.md",
      );
      assert.notEqual(namedInstall.status, 0);
      assert.match(namedInstall.stderr, /path safety/u);
      assert.doesNotMatch(namedInstall.stderr, /needs no authority/u);
      assert.deepEqual(
        readFileSync(redirectedReadmePath),
        redirectedBytesBefore,
      );
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
      rmSync(redirectedDirectory, { recursive: true, force: true });
    }
  });

  // Fixture purpose: writes and hard-links disposable files, then runs install to prove admission protects the outside inode.
  it("blocks a multiply linked generated target before any install write", () => {
    const projectPath = makeTempProject();
    const outsideDirectory = makeTempProject();
    const outsideIndexPath = join(outsideDirectory, "outside-index.md");
    const managedIndexPath = join(
      projectPath,
      ".goat-flow",
      "learning-loop",
      "lessons",
      "INDEX.md",
    );
    mkdirSync(join(projectPath, ".goat-flow", "learning-loop", "lessons"), {
      recursive: true,
    });
    writeFileSync(outsideIndexPath, "outside bytes must survive\n");
    linkSync(outsideIndexPath, managedIndexPath);

    const install = runCliInstaller(projectPath, "--agent", "codex");

    assert.notEqual(install.status, 0);
    assert.match(install.stderr, /no authority bypasses path safety/u);
    assert.equal(
      readFileSync(outsideIndexPath, "utf-8"),
      "outside bytes must survive\n",
    );
    assert.equal(
      existsSync(join(projectPath, ".agents", "skills", "goat", "SKILL.md")),
      false,
      "admission must stop before the installer creates an unrelated file",
    );
  });

  // Fixture purpose: redirects a user-owned file to prove admission blocks before unrelated writes.
  it("blocks an unsafe user-owned target before any install write", (testContext) => {
    const projectPath = makeTempProject();
    const outsideDirectory = makeTempProject();
    const outsideGitignorePath = join(outsideDirectory, "outside.gitignore");
    writeFileSync(outsideGitignorePath, "outside ignore bytes\n");
    if (
      !symlinkFileOrSkip(
        testContext,
        outsideGitignorePath,
        join(projectPath, ".gitignore"),
      )
    ) {
      return;
    }

    const install = runCliInstaller(projectPath, "--agent", "codex");

    assert.notEqual(install.status, 0);
    assert.equal(
      readFileSync(outsideGitignorePath, "utf-8"),
      "outside ignore bytes\n",
    );
    assert.equal(
      existsSync(join(projectPath, ".agents", "skills", "goat", "SKILL.md")),
      false,
      "one unsafe project-write row must block every later installer write",
    );
    assert.match(install.stderr, /no authority bypasses path safety/u);
  });

  // The fixture writes the install record outside the project and links to it.
  // The same path safety contract applies to both preview and install, even with force.
  it("blocks an invalid symlinked install-state baseline under force before writes", (testContext) => {
    const projectPath = makeTempProject();
    const redirectedStatePath = makeTempProject();
    try {
      mkdirSync(join(projectPath, ".goat-flow/state"), { recursive: true });
      writeFileSync(
        join(redirectedStatePath, "codex.json"),
        `${JSON.stringify({
          schemaVersion: "goat-flow.install-state.v1",
          agent: "codex",
          goatFlowVersion: "1.13.1",
          files: [],
        })}\n`,
        "utf-8",
      );
      if (
        !symlinkDirectoryOrSkip(
          testContext,
          redirectedStatePath,
          join(projectPath, ".goat-flow", "state", "install"),
        )
      ) {
        return;
      }

      const forcedDryRun = ["--agent", "codex", "--force", "--dry-run"];
      const forcedPreview = runCliInstaller(projectPath, ...forcedDryRun);
      assert.equal(forcedPreview.status, 1, forcedPreview.stderr);
      assert.match(forcedPreview.stdout, /"verdict": "blocked"/u);
      const forcedInstall = runCliInstaller(
        projectPath,
        "--agent",
        "codex",
        "--force",
      );

      assert.notEqual(forcedInstall.status, 0);
      assert.match(forcedInstall.stderr, /no authority bypasses path safety/u);
      assert.equal(
        existsSync(join(projectPath, ".agents", "skills", "goat", "SKILL.md")),
        false,
        "invalid baseline state must block before any managed destination changes",
      );
    } finally {
      rmSync(projectPath, { recursive: true, force: true });
      rmSync(redirectedStatePath, { recursive: true, force: true });
    }
  });
});
