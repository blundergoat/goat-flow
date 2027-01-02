/**
 * Check which detected agent surfaces can receive hook registration and show usable protection to the user.
 *
 * Uninstalled surfaces remain absent, retired hooks stay removed and Sync repairs existing configuration.
 * Every case builds a real project and reads back what the registrar actually wrote.
 */
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { describe, it } from "node:test";
import { load } from "js-yaml";
import {
  applyHookState,
  filesystemPathsAreEquivalent,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";
import {
  readAgentHookState,
  retiredHookRegistrations,
  writeAgentHookState,
} from "../../src/cli/server/agent-hook-writer.js";
import {
  getHookSpec,
  INSTALL_RETIRED_HOOKS,
} from "../../src/cli/server/hooks-registry.js";
import { REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS } from "../../src/cli/audit/check-goat-flow.js";
import { setEnv } from "../helpers/global-fixtures.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import {
  HOOK_IDENTIFIER,
  GENERATED_AGENT_SURFACES,
  withTempProject,
  seedRetiredReminder,
  assertMissing,
  assertPresent,
  assertCodexPreToolUseOnly,
  readStopHookCommands,
  readAntigravitySafetyCommand,
  writePostTurnCapableSurfaces,
  verifyAgentHookRegistrationMatrix,
  runGit,
  installCodexDenyHook,
  MANAGED_SHAPE_MUTATIONS,
  mutateOrSkip,
  runCodexLauncher,
  symlinkOrSkip,
} from "./hook-registrar.helpers.js";

describe("hook registrar: surface detection, toggles, and sync", () => {
  it("treats Windows case and separator variants as the same physical root", () => {
    assert.equal(
      filesystemPathsAreEquivalent(
        "C:\\Work\\Project",
        "c:/work/project",
        win32.relative,
      ),
      true,
    );
  });

  it("uses directory identity when Windows aliases have different spellings", () => {
    const shortPath = "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\project";
    const longPath = "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\project";
    // Both spellings represent one simulated Windows directory object.
    const sharedIdentity = () => ({ device: 7n, inode: 42n });

    assert.notEqual(win32.relative(shortPath, longPath), "");
    assert.equal(
      filesystemPathsAreEquivalent(
        shortPath,
        longPath,
        win32.relative,
        sharedIdentity,
      ),
      true,
    );
    assert.equal(
      filesystemPathsAreEquivalent(
        shortPath,
        longPath,
        win32.relative,
        (directoryPath) => ({
          device: 7n,
          inode: directoryPath === shortPath ? 42n : 43n,
        }),
      ),
      false,
    );
  });

  it("publishes cleanup metadata for hooks unsupported by one provider", () => {
    const contract = JSON.parse(
      readFileSync(
        join(
          import.meta.dirname,
          "../../workflow/hooks/agent-config/managed-hook-desired-state.json",
        ),
        "utf-8",
      ),
    ) as {
      agents: Record<
        string,
        {
          hooks: Record<
            string,
            {
              supported: boolean;
              cleanup: {
                hookIds: string[];
                commandScriptNames: string[];
              };
            }
          >;
        }
      >;
    };
    const antigravityContract = contract.agents.antigravity;
    assert.ok(antigravityContract);
    assert.equal(
      antigravityContract.hooks["gruff-code-quality"]?.supported,
      true,
    );
    assert.deepEqual(contract.agents.copilot?.hooks["post-turn-safety"], {
      supported: false,
      cleanup: {
        hookIds: ["post-turn-safety"],
        commandScriptNames: ["post-turn-safety.mjs", "post-turn-safety.sh"],
      },
    });
  });

  it("uses the selected Git project as the implicit post-turn scan root", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");

      const state = applyHookState("post-turn-safety", true, root);

      assert.deepEqual(state.scanRoots, {
        status: "implicit",
        roots: ["."],
        issue: null,
      });
      assert.equal(state.agents.codex.installed, true);
    });
  });

  it("reports a failed Git check when Git is missing from a project's PATH", (t) => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      mkdirSync(join(root, ".codex"));
      writeFileSync(join(root, ".codex", "config.toml"), "");
      t.after(setEnv({ PATH: root }));

      const state = applyHookState("post-turn-safety", true, root);
      assert.equal(
        state.scanRoots?.issue,
        "Git could not run or check this folder, so the post-turn scan root could not be checked.",
      );
      assert.equal(
        state.agents.codex.repairSummary,
        "Run `git rev-parse --show-toplevel` in this project, fix the Git error it prints, then check hook status again.",
      );
      assert.equal(state.agents.codex.isRegistered, false);
      assert.equal(existsSync(join(root, ".codex", "hooks.json")), false);
    });
  });

  // The fixture writes a malformed Git config so the registrar must report a Git error instead of asking for scan roots.
  it("reports a failed Git check when a Git project's config is unreadable", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      mkdirSync(join(root, ".codex"));
      writeFileSync(join(root, ".codex", "config.toml"), "");
      writeFileSync(join(root, ".git", "config"), "[broken\n");

      const state = applyHookState("post-turn-safety", true, root);
      assert.equal(state.scanRoots?.status, "invalid");
      assert.equal(
        state.scanRoots?.issue,
        "Git could not run or check this folder, so the post-turn scan root could not be checked.",
      );
      assert.equal(
        state.agents.codex.repairSummary,
        "Run `git rev-parse --show-toplevel` in this project, fix the Git error it prints, then check hook status again.",
      );
      assert.equal(state.agents.codex.isRegistered, false);
    });
    // A folder Git reports as outside any repository still gets the scan-roots repair.
    withTempProject((root) => {
      mkdirSync(join(root, ".codex"));
      writeFileSync(join(root, ".codex", "config.toml"), "");
      const state = applyHookState("post-turn-safety", true, root);
      assert.equal(state.scanRoots?.status, "missing");
      assert.equal(
        state.agents.codex.repairSummary,
        "Configure valid scan roots or disable this hook before registering it.",
      );
    });
  });

  // Fixture purpose: creates a child Git repository, corrupts its config and writes scan-roots config; the workspace root is not a Git
  // project, so the repair must point at the scan root Git could not read.
  it("names the configured scan root whose Git check failed", () => {
    withTempProject((root) => {
      const childRoot = join(root, "services", "api");
      mkdirSync(childRoot, { recursive: true });
      runGit(childRoot, ["init", "-q"]);
      writeFileSync(join(childRoot, ".git", "config"), "[broken\n");
      mkdirSync(join(root, ".codex"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        [
          "hooks:",
          "  post-turn-safety:",
          "    enabled: true",
          "    scan-roots:",
          "      - services/api",
          "",
        ].join("\n"),
      );

      const state = applyHookState("post-turn-safety", true, root);

      assert.deepEqual(state.scanRoots, {
        status: "invalid",
        roots: ["services/api"],
        issue:
          "Git could not run or check the configured scan root: services/api",
      });
      assert.equal(
        state.agents.codex.repairSummary,
        "Run `git rev-parse --show-toplevel` in that scan root, fix the Git error it prints, then check hook status again.",
      );
      assert.equal(state.agents.codex.isRegistered, false);
    });
  });

  // Fixture purpose: creates two child Git repositories, writes config, and registers them atomically.
  it("registers every valid explicit child repository as one post-turn contract", () => {
    withTempProject((root) => {
      const configuredRoots = ["services/api", "packages/web"];
      // Create each explicit child repository so post-turn registration can verify the user's chosen scan directories.
      for (const configuredRoot of configuredRoots) {
        const childRoot = join(root, configuredRoot);
        mkdirSync(childRoot, { recursive: true });
        runGit(childRoot, ["init", "-q"]);
      }
      mkdirSync(join(root, ".codex"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        [
          "hooks:",
          "  post-turn-safety:",
          "    enabled: true",
          "    scan-roots:",
          ...configuredRoots.map((scanRoot) => `      - ${scanRoot}`),
          "",
        ].join("\n"),
      );

      const state = applyHookState("post-turn-safety", true, root);

      assert.deepEqual(state.scanRoots, {
        status: "configured",
        roots: configuredRoots,
        issue: null,
      });
      assert.equal(state.agents.codex.installed, true);
    });
  });

  // Missing, escaping and invalid roots must produce the corresponding user-visible registration repair state.
  for (const rootCase of [
    { name: "absent", roots: null, expectedStatus: "missing" },
    { name: "escaping", roots: ["../outside"], expectedStatus: "invalid" },
    { name: "missing", roots: ["missing"], expectedStatus: "invalid" },
    { name: "non-Git", roots: ["not-git"], expectedStatus: "invalid" },
    {
      name: "mixed valid and invalid",
      roots: ["valid-repo", "not-git"],
      expectedStatus: "invalid",
    },
  ] as const) {
    it(`keeps ${rootCase.name} non-Git root state wholly unregistered`, () => {
      withTempProject((root) => {
        mkdirSync(join(root, ".codex"), { recursive: true });
        mkdirSync(join(root, ".goat-flow"), { recursive: true });
        mkdirSync(join(root, "not-git"), { recursive: true });
        mkdirSync(join(root, "valid-repo"), { recursive: true });
        runGit(join(root, "valid-repo"), ["init", "-q"]);
        writeFileSync(join(root, ".codex", "config.toml"), "");
        writeFileSync(
          join(root, ".goat-flow", "config.yaml"),
          [
            "hooks:",
            "  post-turn-safety:",
            "    enabled: true",
            ...(rootCase.roots === null
              ? []
              : [
                  "    scan-roots:",
                  ...rootCase.roots.map((scanRoot) => `      - ${scanRoot}`),
                ]),
            "",
          ].join("\n"),
        );

        const state = applyHookState("post-turn-safety", true, root);
        const { codex } = state.agents;

        assert.equal(state.scanRoots?.status, rootCase.expectedStatus);
        assert.deepEqual(state.scanRoots?.roots, rootCase.roots ?? []);
        assert.equal(codex.installed, false);
        assert.equal(codex.isRegistered, false);
        // The warning label can change with provider evidence while registration stays blocked.
        assert.equal(codex.effectiveState.severity, "warning");
        assert.equal(codex.repairCommand, null);
        assert.match(
          codex.repairSummary,
          /configure valid scan roots or disable this hook/iu,
        );
        assert.equal(existsSync(join(root, ".codex", "hooks.json")), false);
      });
    });
  }

  // js-yaml resolves anchors and aliases, but the hook's own runtime parser cannot, so a registration that accepted one would fail
  // closed at Stop time with a misleading "git repository root unavailable" message. Each shape below names a real child repository.
  const postTurnHookLines = [
    "hooks:",
    "  post-turn-safety:",
    "    enabled: true",
  ];
  // Alias-backed scan roots must not expand the user's scan scope beyond the supported literal runtime contract.
  for (const aliasCase of [
    {
      name: "a scalar alias for the whole list",
      anchorLines: ["controller-roots: &controller_roots", "  - services/api"],
      scanRootLines: ["    scan-roots: *controller_roots"],
    },
    {
      name: "an alias inside a flow list",
      anchorLines: ["api-root: &api_root services/api"],
      scanRootLines: ["    scan-roots: [*api_root]"],
    },
    {
      name: "an alias as a block list item",
      anchorLines: ["api-root: &api_root services/api"],
      scanRootLines: ["    scan-roots:", "      - *api_root"],
    },
    {
      name: "an anchor on the scan-roots value itself",
      anchorLines: [],
      scanRootLines: ["    scan-roots: &roots", "      - services/api"],
    },
  ]) {
    it(`refuses post-turn scan roots written as ${aliasCase.name}`, () => {
      withTempProject((root) => {
        const childRoot = join(root, "services", "api");
        mkdirSync(childRoot, { recursive: true });
        runGit(childRoot, ["init", "-q"]);
        mkdirSync(join(root, ".codex"), { recursive: true });
        mkdirSync(join(root, ".goat-flow"), { recursive: true });
        writeFileSync(join(root, ".codex", "config.toml"), "");
        writeFileSync(
          join(root, ".goat-flow", "config.yaml"),
          [
            ...aliasCase.anchorLines,
            ...postTurnHookLines,
            ...aliasCase.scanRootLines,
            "",
          ].join("\n"),
        );

        // Hand-edited config reaches the registrar through sync; the toggle path rewrites the block first and loses the alias.
        const state = syncHookStates(root).find(
          (hookState) => hookState.id === "post-turn-safety",
        );

        const codex = state?.agents.codex;

        assert.equal(state?.scanRoots?.status, "invalid");
        assert.match(state?.scanRoots?.issue ?? "", /anchor|alias/iu);
        assert.equal(codex?.isRegistered, false);
        assert.equal(codex?.effectiveState.severity, "warning");
      });
    });
  }

  // Fixture purpose: creates and later removes an external Git repo, symlinks it, writes config, and attempts registration.
  it("rejects a scan root that escapes through a symlink", (testContext) => {
    const externalRoot = mkdtempSync(
      join(tmpdir(), "goat-flow-external-scan-root-"),
    );
    try {
      runGit(externalRoot, ["init", "-q"]);
      withTempProject((root) => {
        const linkedRepo = join(root, "linked-repo");
        // A host without symlink support cannot exercise this escaping-root fixture and records a skip.
        if (!symlinkOrSkip(testContext, externalRoot, linkedRepo, "dir")) {
          return;
        }
        mkdirSync(join(root, ".codex"), { recursive: true });
        mkdirSync(join(root, ".goat-flow"), { recursive: true });
        writeFileSync(join(root, ".codex", "config.toml"), "");
        writeFileSync(
          join(root, ".goat-flow", "config.yaml"),
          [
            "hooks:",
            "  post-turn-safety:",
            "    enabled: true",
            "    scan-roots:",
            "      - linked-repo",
            "",
          ].join("\n"),
        );

        const state = applyHookState("post-turn-safety", true, root);

        assert.equal(state.scanRoots?.status, "invalid");
        assert.match(state.scanRoots?.issue ?? "", /escapes/iu);
        assert.equal(state.agents.codex.installed, false);
        assert.equal(existsSync(join(root, ".codex", "hooks.json")), false);
      });
    } finally {
      rmSync(externalRoot, { force: true, recursive: true });
    }
  });

  it("does not scaffold uninstalled agent surfaces on clean target toggles", () => {
    withTempProject((root) => {
      applyHookState(HOOK_IDENTIFIER, false, root);

      assertMissing(root, GENERATED_AGENT_SURFACES);
    });

    withTempProject((root) => {
      applyHookState(HOOK_IDENTIFIER, true, root);

      assertMissing(root, GENERATED_AGENT_SURFACES);
    });
  });

  it("does not scaffold uninstalled agent surfaces during sync", () => {
    withTempProject((root) => {
      const hooks = syncHookStates(root);
      assert.ok(hooks.length > 0);
      assert.ok(hooks.every((hook) => hook.projectAgentIds.length === 0));
      assert.ok(
        hooks.every((hook) => hook.agents.codex),
        "retain the full diagnostic matrix",
      );
      assertMissing(root, GENERATED_AGENT_SURFACES);
    });
  });

  it("enables hooks only for a detected installed Codex surface", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");

      const hook = applyHookState(HOOK_IDENTIFIER, true, root);
      assert.deepEqual(hook.projectAgentIds, ["codex"]);

      assertPresent(root, [
        ".codex/hooks.json",
        ".goat-flow/hooks/deny-dangerous.mjs",
        ".goat-flow/hooks/deny-dangerous/patterns-shell.mjs",
        ".goat-flow/hooks/deny-dangerous/patterns-paths.mjs",
        ".goat-flow/hooks/deny-dangerous/patterns-writes.mjs",
        ".goat-flow/hooks/policy-corpus.mjs",
      ]);
      assertMissing(root, [
        ".claude/settings.json",
        ".agents/hooks.json",
        ".github/hooks/hooks.json",
      ]);
      assert.match(
        readFileSync(join(root, ".codex", "hooks.json"), "utf-8"),
        /deny-dangerous\.mjs/u,
      );
      assertCodexPreToolUseOnly(root);
    });
  });

  it("treats a stale managed launcher command as uninstalled until sync rewrites it", () => {
    withTempProject((root) => {
      const denySpec = getHookSpec(HOOK_IDENTIFIER);
      assert.ok(denySpec);
      writeAgentHookState(root, PROFILES.codex, denySpec, true);

      const hooksPath = join(root, ".codex", "hooks.json");
      const current = readFileSync(hooksPath, "utf-8");
      const stale = current.replace(
        /managed root unavailable/gu,
        "git repository root unavailable",
      );
      assert.notEqual(
        stale,
        current,
        "fixture must alter the launcher contract",
      );
      writeFileSync(hooksPath, stale);

      assert.equal(
        readAgentHookState(root, PROFILES.codex, denySpec).installed,
        false,
      );

      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "hooks:\n  deny-dangerous:\n    enabled: true\n",
      );
      syncHookStates(root);

      assert.equal(existsSync(join(root, ".git")), false);
      assert.equal(
        readAgentHookState(root, PROFILES.codex, denySpec).installed,
        true,
      );
      assert.doesNotMatch(
        readFileSync(hooksPath, "utf-8"),
        /git repository root unavailable/u,
      );
    });
  });

  // One TAP case per agent tells users exactly which registration contract drifted.
  for (const agentProfile of Object.values(PROFILES)) {
    it(`${agentProfile.id} keeps supported hook deadlines and response formats`, () => {
      withTempProject((targetProjectPath) => {
        const installedCommandCount = verifyAgentHookRegistrationMatrix(
          agentProfile,
          targetProjectPath,
        );
        assert.ok(
          installedCommandCount > 0,
          `${agentProfile.id} should expose at least one runnable hook command`,
        );
      });
    });
  }

  it("generates only the approved Codex lifecycle hooks", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      mkdirSync(join(root, ".codex"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");

      const denyState = applyHookState(HOOK_IDENTIFIER, true, root);
      const gruffState = applyHookState("gruff-code-quality", true, root);
      const safetyState = applyHookState("post-turn-safety", true, root);

      assert.equal(denyState.agents.codex.supported, true);
      assert.equal(denyState.agents.codex.installed, true);
      assert.equal(gruffState.agents.codex.supported, true);
      assert.equal(gruffState.agents.codex.installed, true);
      assert.equal(safetyState.agents.codex.supported, true);
      assert.equal(safetyState.agents.codex.installed, true);
      const codexHookConfig = readFileSync(
        join(root, ".codex", "hooks.json"),
        "utf-8",
      );
      assert.match(codexHookConfig, /"PreToolUse"/u);
      assert.match(codexHookConfig, /"PostToolUse"/u);
      assert.match(codexHookConfig, /"Stop"/u);
      assert.match(codexHookConfig, /"matcher": "\^apply_patch\$"/u);
      assert.match(codexHookConfig, /"timeout": 90/u);
      assert.match(
        codexHookConfig,
        /codex:post-turn:goat-flow\.hook-result\.v1:turn-stop:1:75000/u,
      );
    });
  });

  // Covers a project with stale managed Codex entries: writes them because upgrade must replace only Goat Flow-owned fields.
  it("migrates stale managed Codex post-tool and Stop entries", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      mkdirSync(join(root, ".codex"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "hooks:\n  gruff-code-quality:\n    enabled: true\n  post-turn-safety:\n    enabled: true\n",
      );
      writeFileSync(
        join(root, ".codex", "hooks.json"),
        `${JSON.stringify(
          {
            hooks: {
              PreToolUse: [
                {
                  matcher: "Bash",
                  hooks: [
                    {
                      type: "command",
                      command: "bash .goat-flow/hooks/deny-dangerous.sh",
                    },
                  ],
                },
              ],
              PostToolUse: [
                {
                  matcher: "Edit",
                  hooks: [
                    {
                      type: "command",
                      command: "bash .goat-flow/hooks/gruff-code-quality.sh",
                    },
                  ],
                },
                {
                  matcher: "Edit",
                  hooks: [
                    {
                      type: "command",
                      command: "bash ./custom-user-post-tool.sh",
                    },
                  ],
                },
              ],
              Stop: [
                {
                  hooks: [
                    {
                      type: "command",
                      command: "bash .goat-flow/hooks/post-turn-safety.sh",
                    },
                  ],
                },
                {
                  hooks: [
                    {
                      type: "command",
                      command: "bash ./custom-user-stop.sh",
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

      syncHookStates(root);

      const hooksJson = readFileSync(
        join(root, ".codex", "hooks.json"),
        "utf-8",
      );
      assert.match(hooksJson, /gruff-code-quality\.mjs/u);
      assert.match(hooksJson, /post-turn-safety\.mjs/u);
      assert.match(hooksJson, /"matcher": "\^apply_patch\$"/u);
      assert.match(hooksJson, /"timeout": 90/u);
      assert.match(hooksJson, /deny-dangerous\.mjs/u);
      assert.match(hooksJson, /custom-user-post-tool\.sh/u);
      assert.match(hooksJson, /custom-user-stop\.sh/u);
    });
  });

  it("unignores hooks when enabling deny-dangerous on a stale goat-flow gitignore", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".codex"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");
      writeFileSync(join(root, ".goat-flow", ".gitignore"), "*\n!.gitignore\n");

      applyHookState(HOOK_IDENTIFIER, true, root);

      const gitignore = readFileSync(
        join(root, ".goat-flow", ".gitignore"),
        "utf-8",
      );
      // The appended rules must use the shipped template's spelling: an anchored `!hooks/**` would be a 43rd effective line that
      // fails the goat-flow-gitignore audit order check and is invisible to ignore-aware search tools.
      assert.match(gitignore, /^!hooks\/$/m);
      assert.match(gitignore, /^!\*\*\/hooks\/\*\*$/m);
      assert.doesNotMatch(gitignore, /^!hooks\/\*\*$/m);
    });
  });

  // Writes a consumer already on the shipped template; a hook toggle must not add any line, or the audit's order check fails.
  it("leaves a template-spelled goat-flow gitignore byte-identical when enabling deny-dangerous", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".codex"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".codex", "config.toml"), "");
      const shipped = `${REQUIRED_GOAT_FLOW_GITIGNORE_PATTERNS.join("\n")}\n`;
      writeFileSync(join(root, ".goat-flow", ".gitignore"), shipped);

      applyHookState(HOOK_IDENTIFIER, true, root);

      assert.equal(
        readFileSync(join(root, ".goat-flow", ".gitignore"), "utf-8"),
        shipped,
      );
    });
  });

  it("rejects removed plan-checkbox-guard toggles without changing config", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".claude"), { recursive: true });
      mkdirSync(join(root, ".goat-flow"), { recursive: true });
      writeFileSync(join(root, ".claude", "settings.json"), "{}\n");
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "hooks:\n  deny-dangerous:\n    enabled: true\n",
      );
      const before = readFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "utf-8",
      );

      assert.throws(
        () => applyHookState("plan-checkbox-guard", true, root),
        /Unknown hook: plan-checkbox-guard/u,
      );

      assert.equal(
        readFileSync(join(root, ".goat-flow", "config.yaml"), "utf-8"),
        before,
      );
      assertMissing(root, [
        ".goat-flow/hooks/plan-checkbox-guard.sh",
        ".claude/hooks/plan-checkbox-guard.sh",
      ]);
    });
  });

  it("sync installs the remaining post-turn safety hook at an implicit Git root", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      writePostTurnCapableSurfaces(root);

      const states = syncHookStates(root);
      const safetyState = states.find(
        (state) => state.id === "post-turn-safety",
      );

      assert.ok(safetyState);
      assert.equal(
        states.some((state) => state.id === "post-turn-validate"),
        false,
      );
      assert.equal(
        states.some((state) => state.id === "plan-checkbox-guard"),
        false,
      );
      assert.equal(safetyState.enabled, true);
      assert.equal(safetyState.agents.claude.installed, true);
      assert.equal(safetyState.agents.codex.supported, true);
      assert.equal(safetyState.agents.codex.installed, true);
      assert.equal(safetyState.agents.antigravity.supported, true);
      assert.equal(safetyState.agents.antigravity.installed, true);
      assert.equal(safetyState.agents.copilot.supported, false);
      assertPresent(root, [
        ".claude/settings.json",
        ".codex/hooks.json",
        ".agents/hooks.json",
        ".goat-flow/hooks/post-turn-safety.mjs",
      ]);
      assertMissing(root, [
        ".goat-flow/hooks/post-turn-validate.sh",
        ".goat-flow/hooks/plan-checkbox-guard.sh",
      ]);

      const claudeSettings = readFileSync(
        join(root, ".claude", "settings.json"),
        "utf-8",
      );
      const codexHooks = readFileSync(
        join(root, ".codex", "hooks.json"),
        "utf-8",
      );
      const antigravityHooks = readFileSync(
        join(root, ".agents", "hooks.json"),
        "utf-8",
      );
      assert.match(
        readStopHookCommands(claudeSettings).join("\n"),
        /post-turn-safety\.mjs/u,
      );
      assert.match(
        readStopHookCommands(codexHooks).join("\n"),
        /post-turn-safety\.mjs/u,
      );
      assert.match(
        readAntigravitySafetyCommand(antigravityHooks),
        /post-turn-safety\.mjs/u,
      );
      assert.doesNotMatch(claudeSettings, /post-turn-validate\.sh/u);
      assert.doesNotMatch(codexHooks, /post-turn-validate\.sh/u);
      assert.doesNotMatch(antigravityHooks, /post-turn-validate\.sh/u);
    });
  });

  it("sync retires the clock reminder across providers and preserves user edits", () => {
    withTempProject((root) => {
      const checkRetirement = seedRetiredReminder(root, "sync");
      const states = syncHookStates(root);
      assert.ok(!states.some(({ id }) => id === "milestone-timing"));
      checkRetirement();
      syncHookStates(root);
      checkRetirement();
    });
  });

  it("sync keeps valid YAML when the reminder was the only hook choice", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      writePostTurnCapableSurfaces(root);
      const path = join(root, ".goat-flow/config.yaml");
      const header = 'version: "1.22.0"\r\nhooks: # preferences\r\n';
      writeFileSync(
        path,
        header + "  milestone-timing:\r\n    enabled: true\r\n",
      );

      syncHookStates(root);
      const saved = readFileSync(path, "utf8");
      assert.ok(saved.startsWith(header));
      assert.deepEqual(load(saved), {
        version: "1.22.0",
        hooks: { "deny-git-mutations": { enabled: true } },
      });
      syncHookStates(root);
      assert.equal(readFileSync(path, "utf8"), saved);
    });
  });

  const retiredScript = ".goat-flow/hooks/plan-checkbox-guard.sh";
  const retiredCommand = `bash ${retiredScript}`;
  const retiredStop = [
    { hooks: [{ type: "command", command: retiredCommand }] },
  ];
  const retiredSettings =
    JSON.stringify({ hooks: { Stop: retiredStop } }, null, 2) + "\n";

  // Covers sync pruning removed plan-checkbox-guard entries: writes stale config, because sync must clear it.
  it("sync prunes stale removed plan-checkbox-guard entries and config", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      writePostTurnCapableSurfaces(root);
      mkdirSync(join(root, ".goat-flow", "hooks"), { recursive: true });
      writeFileSync(join(root, retiredScript), "");
      writeFileSync(
        join(root, ".goat-flow", ".gitignore"),
        "*\n!.gitignore\nlogs/plan-guard-state.json\n",
      );
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        [
          "hooks:",
          "  plan-checkbox-guard:",
          "    enabled: true",
          "  post-turn-safety:",
          "    enabled: true",
          "plan-guard:",
          "  enabled: true",
          "  search-paths:",
          "    - .goat-flow/plans",
          "",
        ].join("\n"),
      );
      writeFileSync(join(root, ".claude", "settings.json"), retiredSettings);
      writeFileSync(join(root, ".codex", "hooks.json"), retiredSettings);
      writeFileSync(
        join(root, ".agents", "hooks.json"),
        JSON.stringify(
          { "plan-checkbox-guard": { enabled: true, Stop: retiredStop } },
          null,
          2,
        ) + "\n",
      );
      const postToolUse = [
        { type: "command", bash: retiredScript, powershell: retiredCommand },
      ];
      writeFileSync(
        join(root, ".github", "hooks", "hooks.json"),
        JSON.stringify({ version: 1, hooks: { postToolUse } }, null, 2) + "\n",
      );

      const states = syncHookStates(root);

      const claudeSettings = readFileSync(
        join(root, ".claude", "settings.json"),
        "utf-8",
      );
      const codexHooks = readFileSync(
        join(root, ".codex", "hooks.json"),
        "utf-8",
      );
      const antigravityHooks = readFileSync(
        join(root, ".agents", "hooks.json"),
        "utf-8",
      );
      const copilotHooks = readFileSync(
        join(root, ".github", "hooks", "hooks.json"),
        "utf-8",
      );
      const config = readFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "utf-8",
      );
      const gitignore = readFileSync(
        join(root, ".goat-flow", ".gitignore"),
        "utf-8",
      );
      assert.equal(
        states.some((state) => state.id === "plan-checkbox-guard"),
        false,
      );
      assert.doesNotMatch(claudeSettings, /plan-checkbox-guard\.sh/u);
      assert.doesNotMatch(codexHooks, /plan-checkbox-guard\.sh/u);
      assert.doesNotMatch(antigravityHooks, /plan-checkbox-guard\.sh/u);
      assert.doesNotMatch(copilotHooks, /plan-checkbox-guard\.sh/u);
      assert.doesNotMatch(config, /plan-checkbox-guard|plan-guard/u);
      assert.doesNotMatch(gitignore, /plan-guard-state/u);
      assert.equal(
        readFileSync(
          join(root, ".goat-flow/hooks/plan-checkbox-guard.sh"),
          "utf8",
        ),
        "",
      );
      assert.match(codexHooks, /post-turn-safety\.mjs/u);
      assert.match(
        readAntigravitySafetyCommand(antigravityHooks),
        /post-turn-safety\.mjs/u,
      );
    });
  });

  // Covers the same prune driven by a direct toggle: writes stale config, because a toggle must clear it too.
  it("direct hook toggles prune stale removed plan-checkbox-guard entries and config", () => {
    withTempProject((root) => {
      runGit(root, ["init", "-q"]);
      writePostTurnCapableSurfaces(root);
      mkdirSync(join(root, ".goat-flow", "hooks"), { recursive: true });
      writeFileSync(join(root, retiredScript), "");
      writeFileSync(
        join(root, ".goat-flow", "config.yaml"),
        [
          "hooks:",
          "  plan-checkbox-guard:",
          "    enabled: true",
          "plan-guard:",
          "  enabled: true",
          "",
        ].join("\n"),
      );
      writeFileSync(join(root, ".claude", "settings.json"), retiredSettings);

      const safetyState = applyHookState("post-turn-safety", true, root);

      const claudeSettings = readFileSync(
        join(root, ".claude", "settings.json"),
        "utf-8",
      );
      const config = readFileSync(
        join(root, ".goat-flow", "config.yaml"),
        "utf-8",
      );
      assert.equal(safetyState.id, "post-turn-safety");
      assert.match(claudeSettings, /post-turn-safety\.mjs/u);
      assert.doesNotMatch(claudeSettings, /plan-checkbox-guard\.sh/u);
      assert.doesNotMatch(config, /plan-checkbox-guard|plan-guard/u);
      assert.equal(
        readFileSync(
          join(root, ".goat-flow/hooks/plan-checkbox-guard.sh"),
          "utf8",
        ),
        "",
      );
    });
  });

  it("does not treat shared AGENTS.md surfaces as a Codex or Antigravity opt-in", () => {
    withTempProject((root) => {
      writeFileSync(join(root, "AGENTS.md"), "# Local agent instructions\n");
      mkdirSync(join(root, ".agents", "skills"), { recursive: true });

      applyHookState(HOOK_IDENTIFIER, true, root);

      assertMissing(root, [
        ".codex/hooks.json",
        ".goat-flow/hooks/deny-dangerous.mjs",
        ".agents/hooks.json",
        ".goat-flow/hooks/deny-dangerous.mjs",
      ]);
    });
  });

  /**
   * Check the installed status for both Gruff registrations. PostToolUse queues edits and the direct PreInvocation command delivers findings.
   * The fixture writes rejected PreInvocation forms to a disposable config, then verifies that disabling Gruff removes the registration.
   */
  it("requires both AGY Gruff events and rejects a nested lifecycle command", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".agents"), { recursive: true });
      const path = join(root, ".agents", "hooks.json");
      writeFileSync(path, "{}\n");
      const spec = getHookSpec("gruff-code-quality");
      assert.ok(spec);
      const state = applyHookState(spec.id, true, root);
      assert.equal(state.agents.antigravity.installed, true);
      assertPresent(root, [".goat-flow/hooks/gruff/antigravity.mjs"]);
      const config = JSON.parse(readFileSync(path, "utf-8"));
      const definition = config[spec.id];
      const direct = definition.PreInvocation[0];
      assert.match(direct.command, /gruff-code-quality\.mjs/u);
      assert.match(definition.PostToolUse[0].matcher, /edit_file/u);
      assert.equal(definition.PostToolUse[0].hooks[0].command, direct.command);
      for (const invalid of [
        [],
        [{ hooks: [direct] }],
        [{ ...direct, command: direct.command + " extra" }],
      ]) {
        definition.PreInvocation = invalid;
        writeFileSync(path, JSON.stringify(config));
        assert.equal(
          readAgentHookState(root, PROFILES.antigravity, spec).installed,
          false,
        );
      }
      writeAgentHookState(root, PROFILES.antigravity, spec, true);
      assert.equal(
        readAgentHookState(root, PROFILES.antigravity, spec).installed,
        true,
      );
      applyHookState(spec.id, false, root);
      assert.equal(JSON.parse(readFileSync(path, "utf8"))[spec.id], undefined);
    });
  });

  it("preserves unowned script residue without creating missing hook config", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".claude", "hooks"), { recursive: true });
      writeFileSync(join(root, ".claude", "hooks", "guard-common.sh"), "");
      writeFileSync(
        join(root, ".claude", "hooks", "guard-secret-paths.sh"),
        "",
      );

      applyHookState(HOOK_IDENTIFIER, false, root);

      assertMissing(root, [".claude/settings.json"]);
      for (const file of ["guard-common.sh", "guard-secret-paths.sh"]) {
        assert.equal(
          readFileSync(join(root, ".claude/hooks", file), "utf8"),
          "",
          `${file}`,
        );
      }
    });
  });
});

describe("hook registrar: managed surface preservation", () => {
  // Each malformed managed root represents a user project the launcher must reject safely.
  for (const fixture of MANAGED_SHAPE_MUTATIONS) {
    it(`rejects a ${fixture.name} without exposing its root`, (testContext) => {
      withTempProject((fixtureProjectPath) => {
        const installedLauncher = installCodexDenyHook(fixtureProjectPath);
        // A host unable to create this unsafe path records a skip instead of claiming the guard rejected that shape.
        if (!mutateOrSkip(testContext, fixture, fixtureProjectPath)) {
          return;
        }
        const launcherResult = runCodexLauncher(
          installedLauncher,
          fixtureProjectPath,
        );

        assert.equal(
          launcherResult.status,
          2,
          `${launcherResult.stdout}\n${launcherResult.stderr}`,
        );
        assert.match(launcherResult.stderr, /managed root incomplete/iu);
        assert.equal(launcherResult.stderr.includes(fixtureProjectPath), false);
      });
    });
  }

  /**
   * A team can add its own command beside goat-flow's in one Antigravity entry. Sync and disable may remove only goat-flow's command.
   * Filesystem side effects: rewrites .agents/hooks.json in a disposable project.
   */
  it("keeps a project command stored inside a goat-flow Antigravity entry", () => {
    withTempProject((root) => {
      mkdirSync(join(root, ".agents"), { recursive: true });
      const path = join(root, ".agents", "hooks.json");
      const agent = PROFILES.antigravity;
      const own = { type: "command", command: "node scripts/team-check.mjs" };
      const ownRow = { matcher: "run_command", hooks: [own] };
      const readEntries = () => JSON.parse(readFileSync(path, "utf-8"));
      const specFor = (id: string) => {
        const spec = [...INSTALL_RETIRED_HOOKS, getHookSpec(id)].find(
          (candidate) => candidate?.id === id,
        );
        assert.ok(spec);
        return spec;
      };
      const [policy, gruff, retired] = [
        "deny-dangerous",
        "gruff-code-quality",
        "milestone-timing",
      ].map(specFor);
      assert.ok(policy && gruff && retired);
      writeFileSync(path, "{}\n");
      writeAgentHookState(root, agent, policy, true);
      writeAgentHookState(root, agent, gruff, true);
      const entries = readEntries();
      const managed = structuredClone(entries["deny-dangerous"].PreToolUse[0]);
      const retiredCommand = (script: string) => ({
        type: "command",
        command: `node .goat-flow/hooks/${script}`,
      });
      entries["deny-dangerous"].PreToolUse[0].hooks.push(own);
      entries["deny-dangerous"].Stop = [own];
      entries["gruff-code-quality"].PreInvocation.push(own);
      entries["team-checks"] = {
        enabled: false,
        PreToolUse: [{ ...managed, hooks: [...managed.hooks, own] }],
      };
      entries["milestone-timing"] = {
        PreInvocation: [retiredCommand("milestone-timing.mjs"), own],
      };
      entries["guard-secret-paths"] = {
        PreToolUse: [
          { ...ownRow, hooks: [retiredCommand("guard-secret-paths.sh"), own] },
        ],
      };
      // An entry with nothing of the project's in it still goes.
      entries["guard-repository-writes"] = {
        Stop: [retiredCommand("guard-repository-writes.sh")],
      };
      writeFileSync(path, JSON.stringify(entries));
      assert.deepEqual(retiredHookRegistrations(root, agent), [retired.id]);

      writeAgentHookState(root, agent, retired, false);
      writeAgentHookState(root, agent, policy, true);
      writeAgentHookState(root, agent, gruff, false);
      const saved = readFileSync(path, "utf-8");
      const kept = readEntries();
      assert.deepEqual(kept["deny-dangerous"], {
        enabled: true,
        PreToolUse: [{ ...managed, hooks: [own] }, managed],
        Stop: [own],
      });
      assert.deepEqual(kept["gruff-code-quality"], {
        enabled: true,
        PreInvocation: [own],
      });
      assert.deepEqual(kept["team-checks"], {
        enabled: false,
        PreToolUse: [{ ...managed, hooks: [own] }],
      });
      assert.deepEqual(kept["milestone-timing"], { PreInvocation: [own] });
      assert.deepEqual(kept["guard-secret-paths"], { PreToolUse: [ownRow] });
      assert.equal(Object.hasOwn(kept, "guard-repository-writes"), false);

      // What stays is the project's, so nothing may keep asking for a repair or rewrite it differently.
      assert.equal(readAgentHookState(root, agent, policy).installed, true);
      assert.deepEqual(retiredHookRegistrations(root, agent), []);
      writeAgentHookState(root, agent, retired, false);
      writeAgentHookState(root, agent, policy, true);
      assert.equal(readFileSync(path, "utf-8"), saved);
    });
  });

  /**
   * Writes and toggles a disposable Stop hook because a similar filename must remain user-owned.
   * Fixture purpose: catches broad matching that would delete a user's existing safety hook.
   */
  it("preserves user hooks whose names merely contain a managed script name", () => {
    withTempProject((fixtureProjectPath) => {
      mkdirSync(join(fixtureProjectPath, ".claude"), { recursive: true });
      writeFileSync(
        join(fixtureProjectPath, ".claude", "settings.json"),
        `${JSON.stringify(
          {
            hooks: {
              Stop: [
                {
                  hooks: [
                    {
                      type: "command",
                      command: "bash .claude/hooks/custom-post-turn-safety.sh",
                      timeout: 30,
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

      applyHookState("post-turn-safety", true, fixtureProjectPath);
      const settingsAfterEnable = readFileSync(
        join(fixtureProjectPath, ".claude", "settings.json"),
        "utf-8",
      );
      assert.match(
        settingsAfterEnable,
        /custom-post-turn-safety\.sh/u,
        "managed registration must not claim the user's similarly named hook",
      );

      applyHookState("post-turn-safety", false, fixtureProjectPath);
      const settingsAfterDisable = readFileSync(
        join(fixtureProjectPath, ".claude", "settings.json"),
        "utf-8",
      );
      assert.match(
        settingsAfterDisable,
        /custom-post-turn-safety\.sh/u,
        "managed removal must not delete the user's similarly named hook",
      );
    });
  });
});
