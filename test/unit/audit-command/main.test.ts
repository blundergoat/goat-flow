/**
 * End-to-end audit entrypoint and helper-contract tests for a configured project.
 * Use these checks when users need reliable repo, external-project, and content-drift results.
 * Disposable prose fixtures keep manifest-backed skill guidance testable without editing live docs.
 */
import {
  assert,
  createFS,
  describe,
  getRepoAudit,
  it,
  makeCtx,
  makeTempProject,
  mkdir,
  join,
  writeFile,
  PROJECT_ROOT,
  runAudit,
  stubFS,
} from "./helpers.js";
import {
  agentDenyMechanism,
  agentSummary,
  buildProjectStructure,
  checkSelectedInstructionAvailable,
  CONSTRAINTS_CHECKS,
  FEEDBACK_LOOP_CHECKS,
  findSkillInventoryDrift,
  incidentProvenance,
  labelEvidencePathBases,
  RECOVERY_CHECKS,
  scanSemanticDrift,
  SETUP_CHECKS,
  setupSummary,
  shouldAutoRunDrift,
  specProvenance,
  uniquePaths,
  validateRegisteredCheckProvenance,
  VERIFICATION_CHECKS,
} from "../../src.js";
import type { AuditContext } from "../../src.js";
import { symlink } from "node:fs/promises";

const SECURITY_POLICY_PATH = ".goat-flow/security-policy.md";

/** Target state varied by the optional security-policy discovery fixtures. */
interface SecurityPolicyDiscoveryFixture {
  hasPolicy: boolean;
  codeMapContent: string;
  instructionContent: string;
}

/**
 * Render the explicit skill subtree a user sees in the code map.
 * Extra rows can model folders such as editor notes that are not invokable skills.
 *
 * @param skillNames - invokable names shown as SKILL.md rows; empty input models an explicit but empty inventory
 * @param extraRows - non-skill rows shown beside the inventory; empty input adds no unrelated directories
 * @returns complete tree-shaped fixture text; never empty because the skills and hooks markers remain
 */
function codeMapSkillInventory(
  skillNames: ReadonlyArray<string>,
  extraRows: ReadonlyArray<string> = [],
): string {
  return [
    "├── skills/ = goat-* skill templates and shared skill docs",
    ...skillNames.map(
      (skillName) => `│   ├── ${skillName}/SKILL.md = fixture skill`,
    ),
    ...extraRows,
    "├── hooks/ = fixture hooks",
  ].join("\n");
}

/**
 * Render the glossary's explicit user-invokable skill row for one disposable content fixture.
 * Use when a named prose inventory must be compared with manifest-backed choices.
 *
 * @param skillNames - invokable names shown to the user; empty input advertises zero total
 * @returns one complete Markdown table row; never empty
 */
function glossarySkillInventory(
  skillNames: ReadonlyArray<string>,
  advertisedTotal = skillNames.length,
): string {
  return (
    `| Skill | User-invokable capabilities (${skillNames.join(", ")} = ${advertisedTotal} total) ` +
    "loaded on demand. | `docs/skills.md` | goat-* skills |"
  );
}

/**
 * Render the architecture's count-only skill-template claim, which cannot name one omitted skill.
 * Use when users are promised a total without a per-skill list.
 *
 * @param skillCount - advertised template total; zero explicitly tells users no skills exist
 * @returns one complete Markdown table row; never empty
 */
function architectureSkillInventory(skillCount: number): string {
  return `| Skill templates | \`workflow/skills/\` | Reference prompts for the ${skillCount} goat-flow skill templates |`;
}

/**
 * Build a narrow audit context for pure helper contracts.
 * Use when a unit test needs agent instruction visibility without a full project fixture.
 *
 * @param instructionFiles - manifest instruction files that should appear present; empty input models no installed instructions
 * @returns audit context with just the fields helper contracts read; its agents list is intentionally empty
 */
function helperContractContext(
  instructionFiles: ReadonlyArray<string>,
): AuditContext {
  return makeCtx({
    fs: stubFS({ exists: (path: string) => instructionFiles.includes(path) }),
    structure: {
      required_files: [],
      required_dirs: [],
      skills: { canonical: ["goat"], stale_names: [], references: {} },
      agents: {},
    },
    agents: [],
    agentFilter: "codex",
  });
}

/**
 * Build one target-project context for the optional security-policy discovery contract.
 * The manifest still owns whether the path is optional; this fixture varies only whether the target installed it and where users can discover it.
 */
function securityPolicyDiscoveryContext(
  fixture: SecurityPolicyDiscoveryFixture,
): AuditContext {
  return makeCtx({
    fs: stubFS({
      exists: (path) =>
        path === SECURITY_POLICY_PATH ? fixture.hasPolicy : true,
      readFile: (path) => {
        if (path === ".goat-flow/code-map.md") {
          return fixture.codeMapContent;
        }
        if (path === "AGENTS.md") {
          return fixture.instructionContent;
        }
        return null;
      },
    }),
    structure: {
      ...makeCtx().structure,
      agents: {
        codex: {
          instruction_file: "AGENTS.md",
          skills_dir: ".agents/skills",
        },
      },
    },
  });
}

const otherFilesCheck = SETUP_CHECKS.find(
  (check) => check.id === "other-files",
);
assert.ok(otherFilesCheck, "other-files setup check must stay registered");

describe("transient write-claim setup state", () => {
  const claimDirectory = ".goat-flow/state/locks/";
  const durableFile = ".goat-flow/.gitignore";

  for (const scenario of [
    { state: "absent", missing: null },
    { state: "parent directory only", missing: null },
    { state: "parent file", missing: claimDirectory },
    { state: "directory", missing: null },
    { state: "file", missing: claimDirectory },
    { state: "broken link", missing: claimDirectory },
    { state: "missing durable file", missing: durableFile },
    {
      state: "missing other local directory",
      missing: ".goat-flow/logs/quality/",
    },
    {
      state: "missing claim child",
      missing: `${claimDirectory}required.claim`,
    },
  ]) {
    it(`checks ${scenario.state} without creating claim state`, async (t) => {
      let isSymlinkBlocked = false;
      const fixture = await makeTempProject(async (root) => {
        await mkdir(join(root, ".goat-flow"));
        if (scenario.state !== "missing durable file") {
          await writeFile(join(root, durableFile), "**/state/\n");
        }
        const claimPath = join(root, claimDirectory.slice(0, -1));
        if (
          [
            "directory",
            "file",
            "broken link",
            "parent directory only",
          ].includes(scenario.state)
        ) {
          await mkdir(join(root, ".goat-flow/state"));
        }
        if (scenario.state === "parent file")
          await writeFile(join(root, ".goat-flow/state"), "occupied");
        if (scenario.state === "directory") await mkdir(claimPath);
        if (scenario.state === "file") await writeFile(claimPath, "occupied");
        if (scenario.state === "broken link") {
          try {
            await symlink(join(root, "absent-target"), claimPath, "dir");
          } catch (error) {
            if (
              error instanceof Error &&
              "code" in error &&
              error.code === "EPERM"
            ) {
              isSymlinkBlocked = true;
              t.skip("Host blocks unprivileged symlinks");
              return;
            }
            throw error;
          }
        }
      });
      try {
        if (isSymlinkBlocked) return;
        const structure = buildProjectStructure();
        assert.ok(structure.required_dirs.includes(claimDirectory));
        assert.ok(structure.required_files.includes(durableFile));
        const extraRequired =
          scenario.missing &&
          scenario.missing !== durableFile &&
          scenario.missing !== claimDirectory
            ? [scenario.missing]
            : [];
        const context = makeCtx({
          projectPath: fixture.root,
          fs: createFS(fixture.root),
          structure: {
            ...structure,
            required_files: [durableFile],
            required_dirs: [claimDirectory, ...extraRequired],
          },
        });
        const before = context.fs.listDir(".goat-flow");
        const failure = otherFilesCheck.run(context);
        if (scenario.missing) {
          assert.ok(failure);
          assert.equal(failure.evidence, scenario.missing);
          assert.equal(failure.message, `Missing: ${scenario.missing}`);
        } else {
          assert.equal(failure, null);
        }
        assert.deepEqual(createFS(fixture.root).listDir(".goat-flow"), before);
      } finally {
        await fixture.cleanup();
      }
    });
  }
});

describe("optional security policy discovery", () => {
  it("fails when an installed policy is absent from the code map and Router Table", () => {
    const context = securityPolicyDiscoveryContext({
      hasPolicy: true,
      codeMapContent: `# Code Map\n\n${SECURITY_POLICY_PATH}.backup\n`,
      instructionContent: [
        "# AGENTS.md",
        "",
        "## Key Resources",
        `Security policy: ${SECURITY_POLICY_PATH}`,
        "",
        "## Router Table",
        "| Resource | Path |",
        "|----------|------|",
        "| Config | `.goat-flow/config.yaml` |",
        `| Retired policy copy | \`${SECURITY_POLICY_PATH}.backup\` |`,
      ].join("\n"),
    });

    const failure = otherFilesCheck.run(context);

    assert.ok(failure);
    assert.equal(failure.check, "Security policy discovery");
    assert.match(failure.message, /\.goat-flow\/code-map\.md/u);
    assert.match(failure.message, /AGENTS\.md/u);
  });

  it("keeps a project without the optional policy valid", () => {
    const context = securityPolicyDiscoveryContext({
      hasPolicy: false,
      codeMapContent: "# Code Map\n",
      instructionContent: "# AGENTS.md\n",
    });

    assert.equal(otherFilesCheck.run(context), null);
  });

  it("passes when an installed policy is mapped and routed", () => {
    const context = securityPolicyDiscoveryContext({
      hasPolicy: true,
      codeMapContent: `# Code Map\n\n${SECURITY_POLICY_PATH}\n`,
      instructionContent: [
        "# AGENTS.md",
        "",
        "## Router Table",
        "| Resource | Path |",
        "|----------|------|",
        `| Security policy | \`${SECURITY_POLICY_PATH}\` |`,
      ].join("\n"),
    });

    assert.equal(otherFilesCheck.run(context), null);
  });
});

/**
 * Assert every user-facing harness concern still has at least one registered check.
 * Use in the helper-contract smoke test to prevent an empty concern from appearing healthy.
 *
 * @returns nothing; assertion failure identifies a concern with no checks
 */
function assertHarnessCheckArraysPopulated(): void {
  assert.ok(CONSTRAINTS_CHECKS.length > 0);
  assert.ok(FEEDBACK_LOOP_CHECKS.length > 0);
  assert.ok(RECOVERY_CHECKS.length > 0);
  assert.ok(VERIFICATION_CHECKS.length > 0);
}

describe("audit on well-configured project", () => {
  it("warns only for stale explicit skill inventories", () => {
    const canonicalSkillNames = [...buildProjectStructure().skills.canonical];
    const inventoryWithoutClarity = canonicalSkillNames.filter(
      (skillName) => skillName !== "goat-clarity",
    );
    const futureCanonicalSkillNames = [...canonicalSkillNames, "goat-future"];

    const findings = [
      ...findSkillInventoryDrift(
        ".goat-flow/code-map.md",
        codeMapSkillInventory(inventoryWithoutClarity),
        canonicalSkillNames,
      ),
      ...findSkillInventoryDrift(
        ".goat-flow/glossary.md",
        glossarySkillInventory(canonicalSkillNames),
        futureCanonicalSkillNames,
      ),
      ...findSkillInventoryDrift(
        ".goat-flow/architecture.md",
        architectureSkillInventory(canonicalSkillNames.length),
        canonicalSkillNames,
      ),
      ...findSkillInventoryDrift(
        ".goat-flow/code-map.md",
        codeMapSkillInventory(canonicalSkillNames, [
          "│   ├── agent-notes/ = ordinary directory, not a skill",
        ]),
        canonicalSkillNames,
      ),
    ];

    assert.deepEqual(findings, [
      {
        severity: "warning",
        rule: "skill-inventory-drift",
        path: ".goat-flow/code-map.md",
        message:
          ".goat-flow/code-map.md omits manifest-canonical skill(s): goat-clarity.",
        suggestion:
          "Update the document's explicit skill inventory to match workflow/manifest.json skills.canonical.",
      },
      {
        severity: "warning",
        rule: "skill-inventory-drift",
        path: ".goat-flow/glossary.md",
        message:
          ".goat-flow/glossary.md advertises 8 skill(s), but the manifest declares 9. omits manifest-canonical skill(s): goat-future.",
        suggestion:
          "Update the document's explicit skill inventory to match workflow/manifest.json skills.canonical.",
      },
    ]);
  });

  it("ignores SKILL.md rows outside the declared code-map skill subtree", () => {
    const codeMap = [
      codeMapSkillInventory(["goat"]),
      "├── plugins/ = unrelated plugin fixtures",
      "│   ├── plugin-helper/SKILL.md = not a workflow skill template",
    ].join("\n");

    assert.deepEqual(
      findSkillInventoryDrift(".goat-flow/code-map.md", codeMap, ["goat"]),
      [],
    );
  });

  it("routes explicit skill inventories through the semantic audit", () => {
    const canonicalSkillNames = [...buildProjectStructure().skills.canonical];
    const inventoryWithoutClarity = canonicalSkillNames.filter(
      (skillName) => skillName !== "goat-clarity",
    );
    const codeMap = codeMapSkillInventory(inventoryWithoutClarity);
    const context = makeCtx({
      fs: stubFS({
        // Only the code map exists in this disposable project, so other optional semantic documents are skipped.
        readFile: (path) =>
          path === ".goat-flow/code-map.md" ? codeMap : null,
      }),
    });

    const report = scanSemanticDrift(context);
    assert.deepEqual(
      report.findings.filter(
        (finding) => finding.rule === "skill-inventory-drift",
      ),
      [
        {
          severity: "warning",
          rule: "skill-inventory-drift",
          path: ".goat-flow/code-map.md",
          message:
            ".goat-flow/code-map.md omits manifest-canonical skill(s): goat-clarity.",
          suggestion:
            "Update the document's explicit skill inventory to match workflow/manifest.json skills.canonical.",
        },
      ],
    );
    assert.equal(report.filesScanned, 1);
  });

  it("checks playbooks only when orientation prose claims a complete inventory", () => {
    const installedPlaybooks = ["browser-use.md", "test-selection.md"];
    const ordinaryContext = makeCtx({
      fs: stubFS({
        readFile: (path) => {
          if (path === ".goat-flow/code-map.md") {
            return "Open browser-use.md when browser evidence is required.";
          }
          if (path === ".goat-flow/architecture.md") {
            return "Playbooks are indexed by .goat-flow/skill-docs/playbooks/README.md.";
          }
          return null;
        },
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks" ? installedPlaybooks : [],
      }),
    });
    assert.deepEqual(
      scanSemanticDrift(ordinaryContext).findings.filter(
        (finding) => finding.rule === "skill-playbook-inventory-drift",
      ),
      [],
    );

    const explicitContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/code-map.md"
            ? "└── playbooks/ = browser-use"
            : null,
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks" ? installedPlaybooks : [],
      }),
    });
    assert.deepEqual(
      scanSemanticDrift(explicitContext).findings.filter(
        (finding) => finding.rule === "skill-playbook-inventory-drift",
      ),
      [
        {
          severity: "warning",
          rule: "skill-playbook-inventory-drift",
          path: ".goat-flow/code-map.md",
          message:
            ".goat-flow/code-map.md omits top-level skill playbook(s): test-selection.md. Live playbooks are browser-use.md, test-selection.md.",
          suggestion:
            "Update the committed skill-docs playbook inventory to include every top-level .goat-flow/skill-docs/playbooks/*.md playbook except README.md.",
        },
      ],
    );

    const architectureContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/architecture.md"
            ? "The standalone playbooks indexed by `.goat-flow/skill-docs/playbooks/README.md`: `browser-use.md`."
            : null,
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks" ? installedPlaybooks : [],
      }),
    });
    const [architectureFinding] = scanSemanticDrift(
      architectureContext,
    ).findings.filter(
      (finding) => finding.rule === "skill-playbook-inventory-drift",
    );
    assert.equal(architectureFinding?.path, ".goat-flow/architecture.md");
    assert.match(architectureFinding?.message ?? "", /test-selection\.md/u);
  });

  it("reports documented playbooks that are absent from the installed inventory", () => {
    const auditContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/code-map.md"
            ? "└── playbooks/ = browser-use, test-selection, writing-style"
            : null,
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks"
            ? ["browser-use.md", "test-selection.md"]
            : [],
      }),
    });

    const findings = scanSemanticDrift(auditContext).findings.filter(
      (finding) => finding.rule === "skill-playbook-inventory-drift",
    );
    assert.equal(findings.length, 1);
    assert.equal(findings[0]?.path, ".goat-flow/code-map.md");
    assert.match(findings[0]?.message ?? "", /writing-style\.md/u);
  });

  it("reports every documented playbook when the installed inventory is empty", () => {
    const auditContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/code-map.md"
            ? "└── playbooks/ = browser-use"
            : null,
        listDir: () => [],
      }),
    });

    const findings = scanSemanticDrift(auditContext).findings.filter(
      (finding) => finding.rule === "skill-playbook-inventory-drift",
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0]?.message ?? "", /browser-use\.md/u);
    assert.match(findings[0]?.message ?? "", /Live playbooks are none/u);
  });

  it("reports malformed items in an explicit code-map playbook inventory", () => {
    const auditContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/code-map.md"
            ? "└── playbooks/ = browser-use, test-selection, malformed playbook!"
            : null,
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks"
            ? ["browser-use.md", "test-selection.md"]
            : [],
      }),
    });

    const findings = scanSemanticDrift(auditContext).findings.filter(
      (finding) => finding.rule === "skill-playbook-inventory-drift",
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0]?.message ?? "", /malformed playbook!/u);
  });

  it("reports malformed items in an explicit architecture playbook inventory", () => {
    const auditContext = makeCtx({
      fs: stubFS({
        readFile: (path) =>
          path === ".goat-flow/architecture.md"
            ? "The standalone playbooks indexed by `.goat-flow/skill-docs/playbooks/README.md`: `browser-use.md`, malformed playbook!, and `test-selection.md`."
            : null,
        listDir: (path) =>
          path === ".goat-flow/skill-docs/playbooks"
            ? ["browser-use.md", "test-selection.md"]
            : [],
      }),
    });

    const findings = scanSemanticDrift(auditContext).findings.filter(
      (finding) => finding.rule === "skill-playbook-inventory-drift",
    );
    assert.equal(findings.length, 1);
    assert.match(findings[0]?.message ?? "", /malformed playbook!/u);
  });

  it("checks glossary totals and accepts non-goat canonical skill rows", () => {
    assert.deepEqual(
      findSkillInventoryDrift(
        ".goat-flow/code-map.md",
        codeMapSkillInventory(["goat", "skill-with-references"]),
        ["goat", "skill-with-references"],
      ),
      [],
    );
    assert.deepEqual(
      findSkillInventoryDrift(
        ".goat-flow/glossary.md",
        glossarySkillInventory(["goat"], 2),
        ["goat"],
      ),
      [
        {
          severity: "warning",
          rule: "skill-inventory-drift",
          path: ".goat-flow/glossary.md",
          message:
            ".goat-flow/glossary.md advertises 2 skill(s), but the manifest declares 1.",
          suggestion:
            "Update the document's explicit skill inventory to match workflow/manifest.json skills.canonical.",
        },
      ],
    );
  });

  it("checks functional and specialized glossary counts without total wording", () => {
    const functionalOnly =
      "| Skill | 1 functional: goat-debug + 1 dispatcher: goat. | docs | goat-* skills |";
    const specializedOnly =
      "| Skill | 1 specialized: goat-debug + 1 dispatcher: goat. | docs | goat-* skills |";

    assert.deepEqual(
      findSkillInventoryDrift(".goat-flow/glossary.md", functionalOnly, [
        "goat",
        "goat-debug",
      ]),
      [],
    );
    assert.match(
      findSkillInventoryDrift(
        ".goat-flow/glossary.md",
        functionalOnly.replace("1 functional", "2 functional"),
        ["goat", "goat-debug"],
      )[0]?.message ?? "",
      /advertises 2 specialized skill\(s\).+declares 1 non-dispatcher/u,
    );
    assert.deepEqual(
      findSkillInventoryDrift(".goat-flow/glossary.md", specializedOnly, [
        "goat",
        "goat-debug",
      ]),
      [],
    );
    assert.match(
      findSkillInventoryDrift(
        ".goat-flow/glossary.md",
        specializedOnly.replace("1 specialized", "2 specialized"),
        ["goat", "goat-debug"],
      )[0]?.message ?? "",
      /advertises 2 specialized skill\(s\).+declares 1 non-dispatcher/u,
    );
  });

  it("treats dashboard view drift as a target-only four-state comparison", () => {
    const cases = [
      {
        name: "no source and no claim",
        codeMap: "# Code Map",
        views: [],
        warns: false,
      },
      {
        name: "claim without source",
        codeMap: "└── views/ = HTML view templates (home)",
        views: [],
        warns: true,
      },
      {
        name: "source without claim",
        codeMap: "# Code Map",
        views: ["src/dashboard/views/home.html"],
        warns: true,
      },
      {
        name: "matching source and claim",
        codeMap: "└── views/ = HTML view templates (home)",
        views: ["src/dashboard/views/home.html"],
        warns: false,
      },
    ];

    for (const scenario of cases) {
      const context = makeCtx({
        fs: stubFS({
          readFile: (path) =>
            path === ".goat-flow/code-map.md" ? scenario.codeMap : null,
          glob: (pattern) =>
            pattern === "src/dashboard/views/*.html" ? scenario.views : [],
        }),
      });
      const findings = scanSemanticDrift(context).findings.filter(
        (finding) => finding.rule === "code-map-dashboard-view-drift",
      );
      assert.equal(findings.length === 1, scenario.warns, scenario.name);
    }
  });

  it("passes on this repo", () => {
    const report = getRepoAudit({ agentFilter: "claude", harness: false });
    assert.equal(report.command, "audit");
    assert.equal(
      report.status,
      "pass",
      `Expected pass but got failures: ${JSON.stringify(report.scopes)}`,
    );
    assert.equal(
      report.scopes.setup.status,
      "pass",
      `Setup failures: ${JSON.stringify(report.scopes.setup.failures)}`,
    );
  });

  it("audits an external project root without throwing on package-root provenance paths", async () => {
    const externalProject = await makeTempProject(async () => {});
    try {
      const projectFilesystem = createFS(externalProject.root);
      const report = runAudit(projectFilesystem, externalProject.root, {
        agentFilter: null,
        harness: false,
      });
      assert.equal(report.command, "audit");
      assert.equal(report.target, externalProject.root);
      assert.ok(["pass", "fail"].includes(report.status));
    } finally {
      await externalProject.cleanup();
    }
  });

  it("keeps audit helper module contracts observable through focused assertions", () => {
    const auditContext = helperContractContext(["CLAUDE.md", "AGENTS.md"]);
    const provenance = labelEvidencePathBases(
      specProvenance(["workflow/manifest.json", "project/local.md"]),
    );

    assert.equal(shouldAutoRunDrift(auditContext), true);
    // Codex and Antigravity share AGENTS.md, so that file alone is one instruction file and keeps drift opt-in.
    assert.equal(
      shouldAutoRunDrift(helperContractContext(["AGENTS.md"])),
      false,
    );
    assert.equal(
      shouldAutoRunDrift(helperContractContext(["CLAUDE.md"])),
      false,
    );
    assert.deepEqual(provenance.framework_evidence_paths, [
      "workflow/manifest.json",
    ]);
    assert.deepEqual(provenance.target_evidence_paths, ["project/local.md"]);
    assert.equal(
      incidentProvenance([".goat-flow/learning-loop/footguns/hooks.md"])
        .source_type,
      "incident",
    );
    assert.deepEqual(uniquePaths(["a.md", "a.md", "b.md"]), ["a.md", "b.md"]);
    assert.equal(
      buildProjectStructure().skills.canonical.includes("goat"),
      true,
    );
    assert.equal(
      setupSummary(auditContext).skills,
      "0/1 installed (no supported agents)",
    );
    assert.equal(
      agentSummary(auditContext).hooks,
      "not applicable (no supported agents)",
    );
    assert.match(
      checkSelectedInstructionAvailable(auditContext, "Agent setup")?.message ??
        "",
      /Missing instruction file for codex/,
    );
    assert.equal(agentDenyMechanism.id, "agent-guardrails");
    assert.deepEqual(scanSemanticDrift(auditContext), {
      findings: [],
      filesScanned: 0,
    });
    assertHarnessCheckArraysPopulated();
    assert.equal(
      validateRegisteredCheckProvenance(createFS(PROJECT_ROOT)),
      undefined,
    );
  });
});
