/**
 * Codex agent-settings audit: parsing current vs deprecated feature flags and nested permission tables from
 * TOML, deciding when a permission profile counts as secret-file coverage
 * (broad env/credentials denies, exact/subtree denies, active vs inactive
 * profiles), and failing agent-settings on codex_hooks or hooks-not-enabled.
 *
 * Also covers the plaintext credential-store denies that the Claude and Codex settings audits both require.
 */
import {
  BUILD_CHECKS,
  CODEX_WORKSPACE_ROOT_ENTRIES,
  PROFILES,
  PROJECT_ROOT,
  assert,
  assertExists,
  codexWorkspaceRootsTable,
  describe,
  extractSettingsFacts,
  it,
  makeCtx,
  readFileSync,
  stubAgentFacts,
  stubFS,
} from "./helpers.js";
import { pinnedGoatFlowCommand } from "../../src.js";

describe("plaintext credential-store coverage", () => {
  it("does not count Git credentials as Claude private-key coverage", () => {
    const template = JSON.parse(
      readFileSync(
        `${PROJECT_ROOT}/workflow/hooks/agent-config/claude.json`,
        "utf8",
      ),
    ) as { permissions: { deny: string[] } };
    // Exclude the audit's other key/credential alternatives to isolate Git credentials.
    template.permissions.deny = template.permissions.deny.filter(
      (rule) =>
        !/\*\.(pem|key|pfx)/u.test(rule) &&
        !rule.endsWith("(**/credentials.json)"),
    );
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".claude/settings.json",
        readJson: (path) =>
          path === ".claude/settings.json" ? template : null,
      }),
      PROFILES.claude,
    );
    assert.equal(facts.readDenyCoversSecrets, false);
  });

  for (const agent of ["claude", "codex"] as const) {
    for (const store of [
      ".netrc",
      ".git-credentials",
      ".config/gh/hosts.yml",
      ".pgpass",
    ]) {
      it(`requires ${store} protection in the ${agent} settings audit`, () => {
        const configPath =
          agent === "claude" ? ".claude/settings.json" : ".codex/config.toml";
        const templatePath = `workflow/hooks/agent-config/${agent === "claude" ? "claude.json" : "codex.toml"}`;
        const template = readFileSync(
          `${PROJECT_ROOT}/${templatePath}`,
          "utf8",
        );
        for (const missing of [false, true]) {
          const text = missing
            ? template
                .split("\n")
                .filter((line) => !line.includes(store))
                .join("\n")
            : template;
          const facts = extractSettingsFacts(
            stubFS({
              exists: (path) => path === configPath,
              readFile: (path) => (path === configPath ? text : null),
              readJson: (path) =>
                path === configPath && agent === "claude"
                  ? JSON.parse(text)
                  : null,
            }),
            PROFILES[agent],
          );
          assert.equal(facts.readDenyCoversSecrets, !missing);
        }
      });
    }
  }
});

describe("codex settings feature flags", () => {
  it("continues parsing nested Codex workspace-root permission tables", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                '[permissions.goat-flow.filesystem.":workspace_roots"]',
                ...CODEX_WORKSPACE_ROOT_ENTRIES,
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });

  it("counts a recursive **/credentials* deny as covering credentials variants", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) =>
          path === ".codex/config.toml" || path === "credentials.json",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                '[permissions.goat-flow.filesystem.":workspace_roots"]',
                ...CODEX_WORKSPACE_ROOT_ENTRIES,
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });
});

describe("codex settings feature flags", () => {
  it("detects Codex TOML permission profiles that deny secret file families", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                "glob_scan_max_depth = 3",
                codexWorkspaceRootsTable(),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });
});

describe("codex settings feature flags", () => {
  it("does not count an inactive Codex permission profile as secret coverage", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "default"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable(CODEX_WORKSPACE_ROOT_ENTRIES.slice(2)),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, false);
  });
});

describe("codex settings feature flags", () => {
  it("counts broad Codex env coverage when backup variants exist", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) =>
          path === ".codex/config.toml" || path === ".env.local.bak",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable(CODEX_WORKSPACE_ROOT_ENTRIES),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });
});

describe("codex settings feature flags", () => {
  // A profile from before the registry-auth denies existed, in a project that has a real .npmrc: every other family
  // is present, so only the missing .npmrc and .pypirc entries can explain the negative result.
  it("does not count a profile missing the registry auth file denies as full coverage", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) =>
          path === ".codex/config.toml" ||
          path === ".env.local.bak" ||
          path === ".npmrc",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable([
                  '"**/.env" = "deny"',
                  '"**/.env.local" = "deny"',
                  '"**/.env.development" = "deny"',
                  '"**/.env.production" = "deny"',
                  '"**/.env.staging" = "deny"',
                  '"**/.env.test" = "deny"',
                  '"**/.envrc" = "deny"',
                  '"**/.ssh/**" = "deny"',
                  '"**/.aws/**" = "deny"',
                  '"**/.docker/**" = "deny"',
                  '"**/.gnupg/**" = "deny"',
                  '"**/.kube/**" = "deny"',
                  '"**/*.pem" = "deny"',
                  '"**/*.key" = "deny"',
                  '"**/*.pfx" = "deny"',
                ]),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, false);
  });

  // The retired folder and file-name patterns must not be required any more: a project with a secrets route
  // passes the audit on content-shape and credential-store denies alone.
  it("counts coverage without the retired secrets folder and credentials name patterns", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable([
                  '"**/.env*" = "deny"',
                  '"**/.ssh/**" = "deny"',
                  '"**/.aws/**" = "deny"',
                  '"**/.gnupg/**" = "deny"',
                  '"**/.config/gcloud/**" = "deny"',
                  '"**/.docker/**" = "deny"',
                  '"**/.kube/**" = "deny"',
                  '"**/.npmrc" = "deny"',
                  '"**/.pypirc" = "deny"',
                  '"**/.netrc" = "deny"',
                  '"**/.git-credentials" = "deny"',
                  '"**/.config/gh/hosts.yml" = "deny"',
                  '"**/.pgpass" = "deny"',
                  '"**/*.pem" = "deny"',
                  '"**/*.key" = "deny"',
                  '"**/*.pfx" = "deny"',
                ]),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });

  it("does not count incomplete Codex exact/subtree denies as secret coverage", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable([
                  '".env" = "none"',
                  '".env.local" = "none"',
                  '".env.development" = "none"',
                  '".env.production" = "none"',
                  '".env.test" = "none"',
                  '".envrc" = "none"',
                  '"secrets/**" = "none"',
                  '".ssh/**" = "none"',
                ]),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, false);
  });
});

describe("codex settings feature flags", () => {
  it("does not count legacy Codex project-root permission tables as current secret coverage", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                '[permissions.goat-flow.filesystem.":project_roots"]',
                ...CODEX_WORKSPACE_ROOT_ENTRIES,
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, false);
  });
});

describe("codex settings feature flags", () => {
  it("does not require absent Codex exact-file denies for secret coverage", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable(CODEX_WORKSPACE_ROOT_ENTRIES),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });
});

describe("codex settings feature flags", () => {
  // Build the Codex agent facts this scenario audits, with the parsed settings under test and stub hooks.
  function codexAgentFacts(
    parsed: Record<string, unknown>,
    hooks = stubAgentFacts().hooks,
  ): AgentFacts {
    return stubAgentFacts({
      agent: PROFILES.codex,
      settings: {
        exists: true,
        valid: true,
        parsed,
        hasDenyPatterns: false,
      },
      hooks: {
        ...hooks,
        denyExists: true,
        denyIsRegistered: true,
        denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
      },
    });
  }

  it("fails agent-settings when Codex config still uses codex_hooks", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-settings")!;
    const result = check.run(
      makeCtx({
        agentFilter: "codex",
        agents: [
          codexAgentFacts({
            "features.hooks": true,
            "features.codex_hooks": true,
          }),
        ],
      }),
    );

    assertExists(result);
    assert.match(result.message, /Deprecated Codex feature flag/);
    assert.ok(
      (result.howToFix ?? "").includes(
        pinnedGoatFlowCommand("install . --agent codex"),
      ),
      result.howToFix,
    );
  });
});

describe("codex settings feature flags", () => {
  // Build the Codex agent facts this scenario audits, with the parsed settings under test and stub hooks.
  function codexAgentFacts(
    parsed: Record<string, unknown>,
    hooks = stubAgentFacts().hooks,
  ): AgentFacts {
    return stubAgentFacts({
      agent: PROFILES.codex,
      settings: {
        exists: true,
        valid: true,
        parsed,
        hasDenyPatterns: false,
      },
      hooks: {
        ...hooks,
        denyExists: true,
        denyIsRegistered: true,
        denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
      },
    });
  }

  it("fails agent-settings when Codex hooks are installed but hooks are not enabled", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-settings")!;
    const result = check.run(
      makeCtx({
        agentFilter: "codex",
        agents: [codexAgentFacts({ model: "gpt-5" })],
      }),
    );

    assertExists(result);
    assert.match(result.message, /\[features\]\.hooks = true/);
    assert.match(result.howToFix ?? "", /hooks = true/);
  });
});

describe("codex settings feature flags", () => {
  // Build the Codex agent facts this scenario audits, with the parsed settings under test and stub hooks.
  function codexAgentFacts(
    parsed: Record<string, unknown>,
    hooks = stubAgentFacts().hooks,
  ): AgentFacts {
    return stubAgentFacts({
      agent: PROFILES.codex,
      settings: {
        exists: true,
        valid: true,
        parsed,
        hasDenyPatterns: false,
      },
      hooks: {
        ...hooks,
        denyExists: true,
        denyIsRegistered: true,
        denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
      },
    });
  }

  it("fails agent-settings when Codex permission profile names absent exact paths", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-settings")!;
    const inspectedPaths: string[] = [];
    const ctx = makeCtx({
      agentFilter: "codex",
      agents: [
        codexAgentFacts({
          default_permissions: "goat-flow",
          "features.hooks": true,
          "permissions.goat-flow.filesystem.:workspace_roots":
            codexWorkspaceRootsTable([
              ...CODEX_WORKSPACE_ROOT_ENTRIES,
              '".env.example" = "read"',
              '"../../outside.txt" = "read"',
              '"/tmp/outside.txt" = "read"',
            ]).replace(/^":workspace_roots" = /u, ""),
        }),
      ],
      fs: stubFS({
        exists: (path) => {
          inspectedPaths.push(path);
          return path === ".codex/config.toml";
        },
      }),
    });
    const result = check.run(ctx);

    assertExists(result);
    assert.match(result.message, /exact workspace-root paths/);
    assert.match(result.message, /\.env\.example/);
    assert.deepEqual(
      inspectedPaths.filter((path) => path.includes("outside.txt")),
      [],
    );
  });
});

describe("codex settings feature flags", () => {
  it("parses Codex current and deprecated feature flags from TOML", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? 'model = "gpt-5"\nfeatures.codex_hooks = true\n[features]\nhooks = true\n'
            : null,
      }),
      PROFILES.codex,
    );

    assert.deepEqual(facts.parsed, {
      model: "gpt-5",
      "features.hooks": true,
      "features.codex_hooks": true,
    });
  });
});

describe("codex settings feature flags", () => {
  // Build the Codex agent facts this scenario audits, with the parsed settings under test and stub hooks.
  function codexAgentFacts(
    parsed: Record<string, unknown>,
    hooks = stubAgentFacts().hooks,
  ): AgentFacts {
    return stubAgentFacts({
      agent: PROFILES.codex,
      settings: {
        exists: true,
        valid: true,
        parsed,
        hasDenyPatterns: false,
      },
      hooks: {
        ...hooks,
        denyExists: true,
        denyIsRegistered: true,
        denyRegisteredPath: ".goat-flow/hooks/deny-dangerous.sh",
      },
    });
  }

  it("passes agent-settings when Codex hooks are installed and features.hooks is true", () => {
    const check = BUILD_CHECKS.find((c) => c.id === "agent-settings")!;
    const result = check.run(
      makeCtx({
        agentFilter: "codex",
        agents: [codexAgentFacts({ "features.hooks": true })],
      }),
    );

    assert.equal(result, null);
  });
});

describe("codex settings feature flags", () => {
  it("accepts recursive Codex env denies for existing root secret files", () => {
    const facts = extractSettingsFacts(
      stubFS({
        exists: (path) => path === ".codex/config.toml" || path === ".env",
        readFile: (path) =>
          path === ".codex/config.toml"
            ? [
                'default_permissions = "goat-flow"',
                "[permissions.goat-flow.filesystem]",
                codexWorkspaceRootsTable(CODEX_WORKSPACE_ROOT_ENTRIES),
              ].join("\n")
            : null,
      }),
      PROFILES.codex,
    );

    assert.equal(facts.readDenyCoversSecrets, true);
  });
});
