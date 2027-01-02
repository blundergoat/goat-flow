/**
 * Exercises setup migrations that remove retired managed state while preserving user-owned files and settings.
 *
 * Use when installer cleanup or hook convergence changes what returning users receive during an upgrade.
 * Fixtures cover historical layouts, provider registrations, config aliases, and repeated installation.
 */
import { before, describe, it } from "node:test";
import { load } from "js-yaml";
import { copyHookTree } from "../helpers/hook-entrypoint.js";
import { seedRetiredReminder } from "../unit/hook-registrar.helpers.js";
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { getAgentProfiles } from "../../src/cli/agents/registry.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";
import { managedInstallStatePath } from "../../src/cli/managed-setup-state.js";
import {
  ensureConfigHooks,
  missingHookToggles,
} from "../../src/cli/installer/config.js";
import { getHookSpec } from "../../src/cli/server/hooks-registry.js";
import {
  readAgentHookState,
  writeAgentHookState,
} from "../../src/cli/server/agent-hook-writer.js";
import {
  agentHookSpawnDescriptor,
  buildAgentHookDescriptor,
} from "../../src/cli/server/agent-hook-command.js";
import {
  makeTempProject,
  PROJECT_ROOT,
  readClaudePostTurnSafetyTimeout,
  runCliInstaller,
  runInstaller,
  runInstallerWithEnvironment,
} from "./setup-install.helpers.js";

/** Tell whether a guard refused the command. Codex exits 2. Claude exits 0 with the refusal in its JSON reply. */
function guardRefused(result: SpawnSyncReturns<string>): boolean {
  if (result.status === 2)
    return /BLOCKED: Policy|Policy hook unavailable:/u.test(result.stderr);
  assert.equal(result.status, 0, result.stderr);
  if (result.stdout === "") return false;
  const reply = JSON.parse(result.stdout).hookSpecificOutput;
  return reply?.permissionDecision === "deny";
}

describe("setup --apply installer upgrade migrations", () => {
  it("retires a switch without breaking shared YAML or changing unrelated bytes", () => {
    const settings = "skills: {install: all}";
    const defaults =
      "defaults: &saved {milestone-timing: true, gruff-code-quality: {enabled: true}}";
    for (const [source, inherited] of [
      ["hooks:\r\n  milestone-timing: true", false],
      [
        "hooks: {milestone-timing: true, gruff-code-quality: {enabled: true}}",
        false,
      ],
      [defaults + "\nhooks: *saved", true],
      [defaults + "\nhooks:\n  <<: *saved", true],
      [
        defaults +
          "\nhooks:\n  <<: *saved\n  milestone-timing: {enabled: false}",
        true,
      ],
    ] as const) {
      const eol = source.includes("\r\n") ? "\r\n" : "\n";
      const migrated = ensureConfigHooks(settings + eol + source + eol);
      assert.ok(migrated.startsWith(settings + eol));
      const parsed = load(migrated) as { hooks: Record<string, unknown> };
      // An inherited switch stays: removing it would copy the shared settings, and later edits to them would be ignored.
      assert.equal(Object.hasOwn(parsed.hooks, "milestone-timing"), inherited);
      assert.equal(ensureConfigHooks(migrated), migrated);
      if (inherited) {
        const edited = migrated.replace("enabled: true", "enabled: false");
        const reread = load(edited) as { hooks: Record<string, unknown> };
        assert.ok(migrated.includes(defaults + eol));
        assert.deepEqual(parsed.hooks["gruff-code-quality"], { enabled: true });
        assert.deepEqual(reread.hooks["gruff-code-quality"], {
          enabled: false,
        });
      }
    }
    const shared =
      settings + "\nhooks: {milestone-timing: &entry true}\ncopy: *entry\n";
    const migrated = load(ensureConfigHooks(shared)) as { copy: boolean };
    assert.equal(migrated.copy, true);
  });

  it("adds the missing hook even when an unrelated section uses the same key", () => {
    const defaults = "defaults:\n  deny-git-mutations:\n    enabled: false\n";
    const source =
      defaults +
      "hooks:\n  milestone-timing: {enabled: true}\n  post-turn-safety: {enabled: false}\n";
    assert.ok(missingHookToggles(source).includes("deny-git-mutations"));
    const migrated = ensureConfigHooks(source);
    assert.ok(migrated.startsWith(defaults));
    assert.deepEqual(missingHookToggles(migrated), []);
    const parsed = load(migrated) as { hooks: Record<string, unknown> };
    assert.deepEqual(parsed.hooks["deny-git-mutations"], { enabled: true });
    assert.deepEqual(parsed.hooks["post-turn-safety"], { enabled: false });
    assert.equal(ensureConfigHooks(migrated), migrated);
  });

  it("keeps a comment and its saved choice together when adding hook defaults", () => {
    const choice =
      "  gruff-code-quality:\r\n  # Use the project analyzer\r\n\r\n    enabled: true\r\n";
    const nextSection = "skills: {install: all}\r\n";
    const source =
      "hooks:\r\n  milestone-timing: {enabled: true}\r\n" +
      choice +
      nextSection;
    const migrated = ensureConfigHooks(source);
    assert.ok(migrated.includes(choice));
    assert.ok(migrated.endsWith(nextSection));
    const parsed = load(migrated) as { hooks: Record<string, unknown> };
    assert.deepEqual(parsed.hooks["gruff-code-quality"], { enabled: true });
    assert.deepEqual(missingHookToggles(migrated), []);
    assert.equal(ensureConfigHooks(migrated), migrated);
  });

  it("adds missing hooks when the saved mapping alias is on its own line", () => {
    const defaults = "defaults: &saved {deny-dangerous: {enabled: false}}\n";
    const source =
      defaults + "hooks: # project choices\n    *saved # inherited\n";
    const migrated = ensureConfigHooks(source);
    const parsed = load(migrated) as { hooks: Record<string, unknown> };
    assert.ok(migrated.startsWith(defaults));
    assert.ok(
      migrated.includes(
        "hooks: # project choices\n    <<: *saved # inherited\n",
      ),
    );
    assert.deepEqual(parsed.hooks["deny-dangerous"], { enabled: false });
    assert.deepEqual(parsed.hooks["deny-git-mutations"], { enabled: false });
    assert.deepEqual(missingHookToggles(migrated), []);
    assert.equal(ensureConfigHooks(migrated), migrated);
  });

  it("preserves a hash-prefixed analyzer path in a YAML block scalar", () => {
    const source = [
      "hooks:",
      "  gruff-code-quality:",
      "    enabled: true",
      "    binaries:",
      "      typescript: |-",
      "        #my-analyzer",
      "skills: {install: all}",
    ].join("\n");
    const migrated = ensureConfigHooks(source);
    const parsed = load(migrated) as { hooks: Record<string, unknown> };
    assert.deepEqual(parsed.hooks["gruff-code-quality"], {
      enabled: true,
      binaries: { typescript: "#my-analyzer" },
    });
    assert.deepEqual(missingHookToggles(migrated), []);
    assert.equal(ensureConfigHooks(migrated), migrated);
  });

  it("install retires the clock reminder for all enrolled providers without manual cleanup", () => {
    const root = makeTempProject();
    const checkRetirement = seedRetiredReminder(root, "install");
    const result = runCliInstaller(root, "--agent", "codex");
    assert.equal(result.status, 0, result.stderr || result.stdout);
    checkRetirement();
    const repeat = runCliInstaller(root, "--agent", "codex");
    assert.equal(repeat.status, 0, repeat.stderr || repeat.stdout);
    checkRetirement();
  });

  // ADD INTEGRATION: final-state tests cannot prove Git protection survives an interrupted split.
  //
  // Each fixture writes legacy Git coverage, interrupts a real atomic installer write, then retries.
  for (const interruptedPath of [
    ".claude/settings.json",
    ".codex/hooks.json",
    ".goat-flow/hooks/deny-git-mutations.mjs",
    ".goat-flow/hooks/policy-evaluation.mjs",
    ".goat-flow/hooks/deny-dangerous/patterns-writes.mjs",
  ]) {
    it(`retains Git protection when the split stops at ${interruptedPath}`, () => {
      const root = makeTempProject();
      const hookDirectory = join(root, ".goat-flow/hooks");
      mkdirSync(hookDirectory, { recursive: true });
      assert.equal(spawnSync("git", ["init", "--quiet", root]).status, 0);
      // Include hook-policy-state.cjs and its bundled parser before replaying saved policy choices.
      copyHookTree(hookDirectory);
      // The fixture's unsplit policy owns Git protection until the installer publishes both native registrations.
      // Submitted commands remain classifier data and are never executed.
      writeFileSync(
        join(hookDirectory, "deny-dangerous.mjs"),
        [
          'import { readFileSync } from "node:fs";',
          'const payload = JSON.parse(readFileSync(0, "utf8"));',
          'const blocked = payload.tool_input.command === "git push origin main";',
          'if (blocked) process.stderr.write("BLOCKED: Policy fixture: prior Git protection\\n");',
          // The launcher refuses a guard without this line, because an emptied or cut-off file would allow every command.
          "process.exitCode = await Promise.resolve(blocked ? 2 : 0);",
          "",
        ].join("\n"),
      );
      writeFileSync(
        join(root, ".goat-flow/config.yaml"),
        `version: "${AUDIT_VERSION}"\nhooks:\n  deny-dangerous:\n    enabled: true\n  post-turn-safety:\n    enabled: false\n`,
      );
      const profiles = getAgentProfiles().filter(
        (agent) => agent.id === "claude" || agent.id === "codex",
      );
      const dangerous = getHookSpec("deny-dangerous");
      const git = getHookSpec("deny-git-mutations");
      assert.ok(dangerous && git);
      for (const agent of profiles) {
        assert.ok(agent.hookConfigFile && agent.hooksDir);
        mkdirSync(join(root, agent.hookConfigFile, ".."), { recursive: true });
        writeFileSync(
          join(root, agent.hookConfigFile),
          JSON.stringify({
            userMarker: "preserve",
            hooks: {
              PreToolUse: [
                {
                  matcher: "Bash",
                  hooks: [{ type: "command", command: "node user-hook.js" }],
                },
              ],
            },
          }),
        );
        writeAgentHookState(root, agent, dangerous, true);
      }
      // Spawns only fixture-owned registered policy handlers; operands remain inert provider payloads.
      const decisions = (command: string) =>
        profiles.map((agent) => {
          assert.ok(agent.hooksDir);
          return [dangerous, git]
            .filter((spec) => readAgentHookState(root, agent, spec).installed)
            .map((spec) => {
              assert.ok(agent.hooksDir);
              const descriptor = agentHookSpawnDescriptor(
                buildAgentHookDescriptor(agent.id, agent.hooksDir, spec),
              );
              return spawnSync(descriptor.command, descriptor.args, {
                cwd: root,
                env: { ...process.env, ...descriptor.env },
                input: JSON.stringify({
                  tool_name: "Bash",
                  tool_input: { command },
                }),
                encoding: "utf-8",
                timeout: 30000,
              });
            });
        });
      assert.ok(
        decisions("git status").every(
          (results) => results.length === 1 && !results.some(guardRefused),
        ),
      );
      assert.ok(
        decisions("git push origin main").every((results) =>
          results.some(guardRefused),
        ),
      );
      const shimDirectory = join(root, "interruption-tools");
      mkdirSync(shimDirectory);
      const preload = join(shimDirectory, "interrupt.cjs");
      writeFileSync(
        preload,
        `const fs = require("node:fs");
const rename = fs.renameSync;
fs.renameSync = (source, destination) => {
  if (destination === ${JSON.stringify(join(root, interruptedPath))}) throw new Error("injected interrupted replacement");
  return rename(source, destination);
};
require("node:module").syncBuiltinESMExports();
`,
      );
      const interruptionEnvironment: NodeJS.ProcessEnv = {
        NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(preload)}`,
      };
      const interrupted = runInstallerWithEnvironment(
        root,
        interruptionEnvironment,
        "--agent",
        "codex",
      );
      assert.notEqual(interrupted.status, 0);
      assert.match(
        interrupted.stderr,
        /M20 interrupted replacement|atomic replacement failed/u,
      );
      for (const results of decisions("git push origin main")) {
        assert.ok(results.some(guardRefused), JSON.stringify(results));
      }
      const retried = runCliInstaller(root, "--agent", "codex");
      assert.equal(retried.status, 0, retried.stderr || retried.stdout);
      for (const agent of profiles) {
        assert.ok(readAgentHookState(root, agent, dangerous).installed);
        assert.ok(readAgentHookState(root, agent, git).installed);
        assert.ok(agent.hookConfigFile);
        const config = readFileSync(join(root, agent.hookConfigFile), "utf-8");
        assert.match(config, /userMarker/u);
        assert.match(config, /node user-hook\.js/u);
      }
      for (const results of decisions("git push origin main")) {
        // Only the Git guard owns the push once the split has finished.
        assert.deepEqual(results.map(guardRefused), [false, true]);
      }
      assert.ok(
        decisions("git status").every((results) => !results.some(guardRefused)),
      );
    });
  }

  // Historical incident anchor: "preserves retired writing playbooks when installing replacements".
  // Writes edited old copies and legacy state, then runs preview and the public install in a disposable project.
  // The invariant is that edited old copies stay while replacements install; setup-install-renamed-playbooks.test.ts owns baseline-row retention.
  it("keeps locally edited renamed writing playbooks after installing replacements", () => {
    const root = makeTempProject();
    const playbookDirectory = join(root, ".goat-flow/skill-docs/playbooks");
    mkdirSync(playbookDirectory, { recursive: true });
    const retiredAgentPath = join(playbookDirectory, "writing-for-agents.md");
    const retiredHumanProse = join(playbookDirectory, "writing-style.md");
    const agentContent =
      "# Local agent guidance\n\nKeep our project-specific review checklist.\n";
    const humanContent =
      "# Local prose guidance\n\nKeep our project-specific terminology.\n";
    writeFileSync(retiredAgentPath, agentContent);
    writeFileSync(retiredHumanProse, humanContent);
    const retiredPlaybookPaths = [
      ".goat-flow/skill-docs/playbooks/writing-for-agents.md",
      ".goat-flow/skill-docs/playbooks/writing-style.md",
    ];
    const statePath = managedInstallStatePath(root, "codex");
    mkdirSync(dirname(statePath), { recursive: true });
    // The old package baseline deliberately differs from both locally edited files.
    const legacyBaseline = {
      schemaVersion: "goat-flow.install-state.v1",
      agent: "codex",
      goatFlowVersion: "1.16.0",
      files: retiredPlaybookPaths.map((path) => ({
        path,
        expectedSha256: createHash("sha256")
          .update("retired package template\n")
          .digest("hex"),
      })),
    };
    writeFileSync(statePath, `${JSON.stringify(legacyBaseline, null, 2)}\n`);
    const preview = runCliInstaller(
      root,
      "--agent",
      "codex",
      "--dry-run",
      "--format",
      "json",
    );
    assert.equal(preview.status, 0, preview.stderr || preview.stdout);
    const report = JSON.parse(preview.stdout) as {
      files: { path: string; state: string; action: string }[];
    };
    // Both copies differ from their install record, so the preview keeps them.
    for (const retiredPath of retiredPlaybookPaths) {
      const previewRow = report.files.find((file) => file.path === retiredPath);
      assert.ok(previewRow, `Preview must list ${retiredPath}`);
      assert.equal(previewRow.state, "removed", `Retired: ${retiredPath}`);
      assert.equal(previewRow.action, "preserve", `Preserve: ${retiredPath}`);
    }

    const install = runCliInstaller(root, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    // Every replacement must contain the shipped guidance even though its edited old copy stays.
    for (const replacementPlaybook of [
      "writing-agent-facing-instructions.md",
      "writing-human-facing-prose.md",
    ]) {
      const templatePath = join(
        PROJECT_ROOT,
        "workflow/skills/playbooks",
        replacementPlaybook,
      );
      assert.equal(
        readFileSync(join(playbookDirectory, replacementPlaybook), "utf-8"),
        readFileSync(templatePath, "utf-8"),
        `Installed content: ${replacementPlaybook}`,
      );
    }
    assert.equal(readFileSync(retiredAgentPath, "utf-8"), agentContent);
    assert.equal(readFileSync(retiredHumanProse, "utf-8"), humanContent);
    // The install log names each kept copy and how to finish removing it.
    for (const retiredPath of retiredPlaybookPaths) {
      assert.ok(
        install.stdout.includes(
          `${retiredPath} (kept: edited or unrecorded old playbook; `,
        ),
        `Missing kept notice for ${retiredPath}: ${install.stdout}`,
      );
    }
  });

  it("keeps derived config migration flags under the force alias", () => {
    const root = makeTempProject();
    const firstInstall = runCliInstaller(root, "--agent", "codex");
    assert.equal(
      firstInstall.status,
      0,
      firstInstall.stderr || firstInstall.stdout,
    );
    const configPath = join(root, ".goat-flow", "config.yaml");
    writeFileSync(
      configPath,
      readFileSync(configPath, "utf-8").replace(
        /^version: .*$/mu,
        'version: "1.16.0"',
      ),
    );
    const packageVersion = (
      JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf-8")) as {
        version: string;
      }
    ).version;

    const forcedUpgrade = runCliInstaller(root, "--agent", "codex", "--force");

    assert.equal(
      forcedUpgrade.status,
      0,
      forcedUpgrade.stderr || forcedUpgrade.stdout,
    );
    assert.match(
      readFileSync(configPath, "utf-8"),
      new RegExp(`^version: ["']${packageVersion}["']$`, "mu"),
    );
  });

  // Fixture purpose: writes one legacy Claude project with the retired plan guard and stale permission rules and spawns its upgrade, then
  // plants a stale per-skill reference for a second install to remove.
  it("upgrades a legacy Claude project, then a second install removes a stale reference and leaves repaired permissions alone", () => {
    const root = makeTempProject();
    // Retired plan checkbox guard: its script, gitignore entry, config blocks and Stop registration.
    mkdirSync(join(root, ".goat-flow", "hooks"), { recursive: true });
    mkdirSync(join(root, ".claude"), { recursive: true });
    writeFileSync(
      join(root, ".goat-flow", "hooks", "plan-checkbox-guard.sh"),
      "#!/usr/bin/env bash\nexit 0\n",
    );
    writeFileSync(
      join(root, ".goat-flow", ".gitignore"),
      "*\n!.gitignore\nlogs/plan-guard-state.json\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "config.yaml"),
      [
        'version: "1.16.0"',
        "",
        "skills:",
        "  install: all",
        "",
        "hooks:",
        "  plan-checkbox-guard:",
        "    enabled: true",
        "  post-turn-safety:",
        "    enabled: true",
        "",
        "plan-guard:",
        "  enabled: true",
        "  search-paths:",
        "    - .goat-flow/plans",
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(root, ".claude", "settings.json"),
      `${JSON.stringify(
        {
          hooks: {
            Stop: [
              {
                hooks: [
                  {
                    type: "command",
                    command: "bash .goat-flow/hooks/post-turn-safety.sh",
                    timeout: 60,
                  },
                  { type: "command", command: "node user-stop-hook.js" },
                ],
              },
              {
                hooks: [
                  {
                    type: "command",
                    command: "bash .goat-flow/hooks/plan-checkbox-guard.sh",
                  },
                ],
              },
            ],
          },
        },
        null,
        2,
      )}\n`,
    );
    // Stale permission rules in the user's personal settings override.
    writeFileSync(
      join(root, ".claude", "settings.local.json"),
      JSON.stringify(
        {
          permissions: {
            deny: ["Write(**/scratch/**)", "MultiEdit(**/*.pem)"],
          },
        },
        null,
        2,
      ) + "\n",
    );

    const firstInstall = runInstaller(root, "--agent", "claude");
    assert.equal(
      firstInstall.status,
      0,
      firstInstall.stderr || firstInstall.stdout,
    );

    // Preserve unclassified plan-guard bytes and the user's Stop hook; remove only the obsolete runtime-state ignore entry.
    const config = readFileSync(
      join(root, ".goat-flow", "config.yaml"),
      "utf-8",
    );
    const gitignore = readFileSync(
      join(root, ".goat-flow", ".gitignore"),
      "utf-8",
    );
    const settings = readFileSync(
      join(root, ".claude", "settings.json"),
      "utf-8",
    );
    assert.equal(
      existsSync(join(root, ".goat-flow", "hooks", "plan-checkbox-guard.sh")),
      true,
    );
    assert.match(config, /plan-checkbox-guard|plan-guard/u);
    assert.doesNotMatch(gitignore, /plan-guard-state/u);
    assert.match(settings, /plan-checkbox-guard\.sh/u);
    assert.doesNotMatch(settings, /post-turn-safety\.mjs/u);
    assert.match(settings, /user-stop-hook\.js/u);
    assert.equal(readClaudePostTurnSafetyTimeout(root), undefined);

    // The stale permission rule is rewritten to its current form and the superseded one is dropped.
    assert.match(
      firstInstall.stdout,
      /settings\.local\.json \(migrated: stale or superseded permission rules\)/,
    );
    const local = JSON.parse(
      readFileSync(join(root, ".claude", "settings.local.json"), "utf-8"),
    ) as { permissions?: { deny?: string[] } };
    assert.deepEqual(local.permissions?.deny ?? [], ["Edit(**/scratch/**)"]);

    const staleReference = join(
      root,
      ".claude",
      "skills",
      "goat-security",
      "references",
      "auth-authz.md",
    );
    writeFileSync(
      staleReference,
      '---\ngoat-flow-reference-version: "1.6.0"\n---\n# Old auth reference\n',
    );

    const secondInstall = runCliInstaller(root, "--agent", "claude");
    assert.equal(
      secondInstall.status,
      0,
      secondInstall.stderr || secondInstall.stdout,
    );

    // Idempotent: a second upgrade leaves the repaired local file alone.
    assert.doesNotMatch(
      secondInstall.stdout,
      /settings\.local\.json \(migrated/,
    );

    // The stale per-skill reference is the only file the second install removes.
    assert.equal(existsSync(staleReference), false);
    assert.equal(
      existsSync(
        join(
          root,
          ".claude",
          "skills",
          "goat-security",
          "references",
          "identity-and-data.md",
        ),
      ),
      true,
    );
    assert.match(secondInstall.stdout, /removed stale reference/);
    assert.match(secondInstall.stdout, /1 stale removed/);
  });

  /**
   * Write one legacy Codex project that needs five migrations: a retired self-test launcher, old hook-lib content with fat
   * per-agent hook copies, a tasks workspace and config key, old learning-loop folders and old skill-doc folders.
   *
   * The tasks, learning-loop and skill-doc folders each include one entry whose new location already exists, so every move
   * must leave that entry in place. It writes only inside a fresh temporary project.
   *
   * @returns project root containing only the legacy files; nothing is installed yet
   */
  function writeLegacyCodexProject(): string {
    const root = makeTempProject();
    // Retired self-test launcher, old hook-lib content and fat per-agent hook copies.
    mkdirSync(join(root, ".goat-flow", "hook-lib"), { recursive: true });
    mkdirSync(join(root, ".claude", "hooks"), { recursive: true });
    mkdirSync(join(root, ".codex", "hooks"), { recursive: true });
    mkdirSync(join(root, ".agents", "hooks"), { recursive: true });
    mkdirSync(join(root, ".github", "hooks"), { recursive: true });
    writeFileSync(
      join(root, ".codex", "hooks", "deny-dangerous.self-test.sh"),
      "#!/usr/bin/env bash\nexit 0\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "hook-lib", "local-policy-note.txt"),
      "preserve me\n",
    );
    for (const legacyHook of [
      join(root, ".claude", "hooks", "deny-dangerous.sh"),
      join(root, ".codex", "hooks", "deny-dangerous.sh"),
      join(root, ".agents", "hooks", "gruff-code-quality.sh"),
      join(root, ".github", "hooks", "gruff-code-quality.sh"),
    ]) {
      writeFileSync(legacyHook, "#!/usr/bin/env bash\nexit 0\n");
    }

    // Legacy tasks workspace and config, with a plan folder that already exists under plans.
    mkdirSync(join(root, ".goat-flow", "tasks", "legacy"), {
      recursive: true,
    });
    mkdirSync(join(root, ".goat-flow", "tasks", "current"), {
      recursive: true,
    });
    mkdirSync(join(root, ".goat-flow", "plans", "current"), {
      recursive: true,
    });
    writeFileSync(join(root, ".goat-flow", "tasks", ".active"), "legacy\n");
    writeFileSync(
      join(root, ".goat-flow", "tasks", "legacy", "M01-old.md"),
      "# Old plan\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "tasks", "current", "M01-old.md"),
      "# Colliding old plan\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "plans", "current", "M01-current.md"),
      "# Current plan\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "config.yaml"),
      [
        'version: "1.16.0"',
        "",
        "tasks:",
        '  path: ".goat-flow/tasks/"',
        "",
        "skills:",
        "  install: all",
        "",
      ].join("\n"),
    );

    // Legacy learning-loop folders, with a footgun that already exists in the new location.
    mkdirSync(join(root, ".goat-flow", "footguns"), { recursive: true });
    mkdirSync(join(root, ".goat-flow", "lessons"), { recursive: true });
    mkdirSync(join(root, ".goat-flow", "patterns"), { recursive: true });
    mkdirSync(join(root, ".goat-flow", "decisions"), { recursive: true });
    mkdirSync(join(root, ".goat-flow", "learning-loop", "footguns"), {
      recursive: true,
    });
    writeFileSync(
      join(root, ".goat-flow", "footguns", "legacy-only.md"),
      "# Legacy footgun\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "footguns", "collision.md"),
      "# Old collision\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "learning-loop", "footguns", "collision.md"),
      "# Existing collision\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "lessons", "legacy-lesson.md"),
      "# Legacy lesson\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "patterns", "legacy-pattern.md"),
      "# Legacy pattern\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "decisions", "ADR-999-legacy.md"),
      "# Legacy decision\n",
    );

    // Legacy skill docs, with a playbook that already exists in the new location.
    mkdirSync(join(root, ".goat-flow", "skill-reference"), {
      recursive: true,
    });
    mkdirSync(join(root, ".goat-flow", "skill-playbooks"), {
      recursive: true,
    });
    mkdirSync(join(root, ".goat-flow", "skill-docs", "playbooks"), {
      recursive: true,
    });
    writeFileSync(
      join(root, ".goat-flow", "skill-reference", "local-doctrine.md"),
      "# Local doctrine\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "skill-playbooks", "local-playbook.md"),
      "# Local playbook\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "skill-playbooks", "collision.md"),
      "# Old playbook collision\n",
    );
    writeFileSync(
      join(root, ".goat-flow", "skill-docs", "playbooks", "collision.md"),
      "# Existing playbook collision\n",
    );
    return root;
  }

  // One install upgrades the whole legacy project, so the five migrations share one install while each keeps its own named check.
  describe("one upgrade of a legacy Codex project", () => {
    const upgrade = { root: "", stdout: "" };
    before(() => {
      upgrade.root = writeLegacyCodexProject();
      const result = runInstaller(upgrade.root, "--agent", "codex");
      assert.equal(result.status, 0, result.stderr || result.stdout);
      upgrade.stdout = result.stdout;
    });

    it("preserves unclassified legacy self-test files during upgrades", () => {
      const { root, stdout } = upgrade;
      assert.equal(
        existsSync(
          join(root, ".codex", "hooks", "deny-dangerous.self-test.sh"),
        ),
        true,
      );
      // The upgrade installs the Node policy runtime; the retired Bash runtime is no longer part of the package.
      assert.equal(
        existsSync(join(root, ".goat-flow", "hooks", "deny-dangerous.mjs")),
        true,
      );
      assert.equal(
        existsSync(join(root, ".goat-flow", "hooks", "deny-dangerous.sh")),
        false,
      );
      assert.doesNotMatch(stdout, /removed stale hook/);
    });

    it("moves residual tasks without overwriting collisions or rewriting saved config", () => {
      const { root, stdout } = upgrade;
      assert.equal(
        existsSync(join(root, ".goat-flow", "plans", "legacy", "M01-old.md")),
        true,
      );
      assert.equal(
        existsSync(
          join(root, ".goat-flow", "plans", "current", "M01-current.md"),
        ),
        true,
      );
      assert.equal(
        existsSync(join(root, ".goat-flow", "tasks", "current", "M01-old.md")),
        true,
      );
      const config = readFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "utf-8",
      );
      assert.match(config, /^tasks:\n  path: "\.goat-flow\/tasks\/"/m);
      assert.doesNotMatch(config, /^plans:/m);
      assert.match(
        stdout,
        /\.goat-flow\/tasks\/current → \.goat-flow\/plans\/current \(target exists, left old entry in place\)/,
      );
    });

    it("migrates legacy learning-loop dirs without overwriting target collisions", () => {
      const { root, stdout } = upgrade;
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "learning-loop",
            "footguns",
            "legacy-only.md",
          ),
        ),
        true,
      );
      assert.equal(
        readFileSync(
          join(root, ".goat-flow", "learning-loop", "footguns", "collision.md"),
          "utf-8",
        ),
        "# Existing collision\n",
      );
      assert.equal(
        existsSync(join(root, ".goat-flow", "footguns", "collision.md")),
        true,
      );
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "learning-loop",
            "lessons",
            "legacy-lesson.md",
          ),
        ),
        true,
      );
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "learning-loop",
            "patterns",
            "legacy-pattern.md",
          ),
        ),
        true,
      );
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "learning-loop",
            "decisions",
            "ADR-999-legacy.md",
          ),
        ),
        true,
      );
      assert.match(stdout, /\.goat-flow\/footguns\/legacy-only\.md/);
      assert.match(
        stdout,
        /\.goat-flow\/footguns\/collision\.md → \.goat-flow\/learning-loop\/footguns\/collision\.md \(target exists, left old entry in place\)/,
      );
    });

    it("moves old hook-lib content and preserves unclassified per-agent copies", () => {
      const { root, stdout } = upgrade;
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "hooks",
            "deny-dangerous",
            "local-policy-note.txt",
          ),
        ),
        true,
      );
      assert.equal(
        existsSync(
          join(root, ".goat-flow", "hook-lib", "local-policy-note.txt"),
        ),
        false,
      );
      assert.equal(
        existsSync(join(root, ".claude", "hooks", "deny-dangerous.sh")),
        true,
      );
      assert.equal(
        existsSync(join(root, ".codex", "hooks", "deny-dangerous.sh")),
        true,
      );
      assert.equal(
        existsSync(join(root, ".agents", "hooks", "gruff-code-quality.sh")),
        true,
      );
      assert.equal(
        existsSync(join(root, ".github", "hooks", "gruff-code-quality.sh")),
        true,
      );
      assert.match(
        stdout,
        /\.goat-flow\/hook-lib\/ → \.goat-flow\/hooks\/deny-dangerous\//,
      );
      assert.doesNotMatch(stdout, /removed stale per-agent copy/);
    });

    it("migrates legacy skill docs without overwriting target collisions", () => {
      const { root, stdout } = upgrade;
      assert.equal(
        existsSync(join(root, ".goat-flow", "skill-docs", "local-doctrine.md")),
        true,
      );
      assert.equal(
        existsSync(
          join(
            root,
            ".goat-flow",
            "skill-docs",
            "playbooks",
            "local-playbook.md",
          ),
        ),
        true,
      );
      assert.equal(
        readFileSync(
          join(root, ".goat-flow", "skill-docs", "playbooks", "collision.md"),
          "utf-8",
        ),
        "# Existing playbook collision\n",
      );
      assert.equal(
        existsSync(join(root, ".goat-flow", "skill-playbooks", "collision.md")),
        true,
      );
      assert.match(
        stdout,
        /\.goat-flow\/skill-reference\/local-doctrine\.md → \.goat-flow\/skill-docs\/local-doctrine\.md/,
      );
      assert.match(
        stdout,
        /\.goat-flow\/skill-playbooks\/collision\.md → \.goat-flow\/skill-docs\/playbooks\/collision\.md \(target exists, left old entry in place\)/,
      );
    });
  });

  /**
   * Writes a 1.8.0 split-guardrail install whose three retired guard choices all map to deny-dangerous.
   *
   * @param isSecretPathsEnabled - saved secret-paths choice; true conflicts with the other two disabled guards
   * @returns project root containing the legacy Codex guard scripts and config
   */
  function writeSplitGuardrailProject(isSecretPathsEnabled: boolean): string {
    const root = makeTempProject();
    mkdirSync(join(root, ".codex", "hooks"), { recursive: true });
    mkdirSync(join(root, ".goat-flow"), { recursive: true });
    for (const file of [
      "guard-common.sh",
      "guard-destructive-shell.sh",
      "guard-secret-paths.sh",
      "guard-repository-writes.sh",
      "guardrails-self-test.sh",
    ]) {
      writeFileSync(
        join(root, ".codex", "hooks", file),
        "#!/usr/bin/env bash\n",
      );
    }
    writeFileSync(
      join(root, ".goat-flow", "config.yaml"),
      [
        'version: "1.16.0"',
        "hooks:",
        "  guard-destructive-shell:",
        "    enabled: false",
        "  guard-secret-paths:",
        `    enabled: ${isSecretPathsEnabled}`,
        "  guard-repository-writes:",
        "    enabled: false",
        "",
      ].join("\n"),
    );
    return root;
  }

  // Conflicting retired choices leave protection unknown, so install stops before migrating or writing anything.
  it("refuses conflicting split guardrail choices without changing config", () => {
    const root = writeSplitGuardrailProject(true);
    const configPath = join(root, ".goat-flow", "config.yaml");
    const configBefore = readFileSync(configPath, "utf-8");

    const result = runInstaller(root, "--agent", "codex");
    assert.notEqual(result.status, 0);
    assert.match(
      result.stderr,
      /Hook config has conflicting choices for deny-dangerous/u,
    );
    assert.equal(readFileSync(configPath, "utf-8"), configBefore);
    assert.equal(
      existsSync(join(root, ".codex", "hooks", "guard-common.sh")),
      true,
    );
  });

  // Disabled retired guards with no saved Git choice would add GitHub blocking, so install defers to the dashboard review.
  it("requires policy review before migrating disabled split guardrail config", () => {
    const root = writeSplitGuardrailProject(false);
    const configPath = join(root, ".goat-flow", "config.yaml");
    const configBefore = readFileSync(configPath, "utf-8");

    const result = runInstaller(root, "--agent", "codex");
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /GitHub policy review is required/u);
    assert.equal(readFileSync(configPath, "utf-8"), configBefore);
  });
});
