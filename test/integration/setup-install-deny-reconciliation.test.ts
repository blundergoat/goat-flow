/**
 * Exercises reviewed permission repair through the real install, audit and setup paths.
 *
 * Installer migrations leave absent settings stores and saved user choices alone.
 * Setup names each blocker with its next action instead of recommending another install.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { runAudit } from "../../src/cli/audit/audit.js";
import { classifyProjectState } from "../../src/cli/classify-state.js";
import { loadConfig } from "../../src/cli/config/reader.js";
import { AUDIT_VERSION, getStaleSkillNames } from "../../src/cli/constants.js";
import { PROFILES } from "../../src/cli/detect/agents.js";
import { createFS } from "../../src/cli/facts/fs.js";
import { extractProjectFacts } from "../../src/cli/facts/orchestrator.js";
import { composeSetup } from "../../src/cli/prompt/compose-setup.js";
import {
  makeTempProject,
  PROJECT_ROOT,
  runCliInstaller,
  runInstaller,
} from "./setup-install.helpers.js";

const stores = [
  ".netrc",
  ".git-credentials",
  ".config/gh/hosts.yml",
  ".pgpass",
];
const requiredReads = stores.map((store) => `Read(~/${store})`);
const exactPair = ["Read(**/credentials.json)", "Edit(**/credentials.json)"];

/** Writes a disposable project's instruction file and spawns its installer; shared teardown removes the project. */
function installedClaude(): string {
  const root = makeTempProject();
  writeFileSync(
    join(root, "CLAUDE.md"),
    readFileSync(join(PROJECT_ROOT, "CLAUDE.md")),
  );
  const result = runInstaller(root, "--agent", "claude");
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return root;
}

/**
 * Spawns the CLI setup prompt for a disposable target without applying changes.
 *
 * @param root - disposable installed project
 * @param agent - Claude by default; null requests prompts for all agents
 * @returns the CLI's setup prompt output
 */
function cliSetup(root: string, agent: "claude" | null = "claude"): string {
  const result = spawnSync(
    "node",
    [
      "--import",
      "tsx",
      join(PROJECT_ROOT, "src/cli/cli.ts"),
      "setup",
      root,
      ...(agent === null ? [] : ["--agent", agent]),
    ],
    {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

describe("reviewed deny reconciliation", () => {
  // It writes three saved versions: one newer than the CLI, one unrankable, and one folded across lines as a YAML block.
  // Each needs its own repair line instead of an install step.
  it("shows version blockers and their next action without recommending installation", () => {
    const root = installedClaude();
    const configPath = join(root, ".goat-flow/config.yaml");
    for (const [config, guidance] of [
      ['version: "999.0.0"\n', /Upgrade the CLI before installing/u],
      ['version: "unrankable"\n', /use a numeric X.Y.Z release/u],
      [
        "version: >-\n  1.17.0\n",
        /put the version on a single top-level line/u,
      ],
    ] as const) {
      writeFileSync(configPath, config);
      const fs = createFS(root);
      const report = runAudit(fs, root, {
        agentFilter: "claude",
        harness: true,
      });
      const facts = extractProjectFacts(fs, {
        agentFilter: "claude",
        projectPath: root,
        configState: loadConfig(root, fs),
      });
      const output = composeSetup(report, facts, "claude")!;
      assert.match(output, guidance);
      assert.doesNotMatch(output, /Step 1 - Install files|setup install/u);
    }
  });
  // Install deletes these files, and releases up to 1.22.0 do not name them in their own preview. The prompt must do it first.
  it("names team files that install deletes before showing any install command", () => {
    const root = installedClaude();
    const references = join(root, ".claude/skills/goat-review/references");
    writeFileSync(join(references, "team.md"), "Our review rules\n");
    const configPath = join(root, ".goat-flow/config.yaml");
    const currentConfig = readFileSync(configPath, "utf8");
    const conventions = join(
      root,
      ".goat-flow/skill-docs/skill-conventions.md",
    );
    for (const [route, prepare, heading] of [
      ["full setup", () => rmSync(conventions), /^# GOAT Flow Setup/u],
      ["upgrade", () => saveVersion("1.18.0"), /^# GOAT Flow Upgrade/u],
      ["two-step upgrade", () => saveVersion("1.10.0"), /Before Step 1, run/u],
    ] as const) {
      prepare();
      const output = cliSetup(root);
      assert.match(output, heading, route);
      const named = output.indexOf("goat-review/references/team.md");
      const firstInstall = output.search(/goat-flow@\S+ install /u);
      assert.ok(named >= 0 && named < firstInstall, route);
      const preview = output.search(/install \S+ --agent claude --dry-run/u);
      const install = output.lastIndexOf(
        "install " + root + " --agent claude`",
      );
      assert.ok(preview >= 0 && preview < install, route);
      assert.doesNotMatch(output, /references\/examples\.md/u, route);
    }
    /** Saves an older release in the project's config, so setup treats it as an upgrade. */
    function saveVersion(version: string): void {
      writeFileSync(
        configPath,
        currentConfig.replace(/^version:.*$/mu, `version: "${version}"`),
      );
    }
  });
  // Writes missing-store settings and spawns install/setup to verify reviewed repair remains reachable.
  it("names missing required stores after install and reaches current-project reconciliation", () => {
    const root = installedClaude();
    const path = join(root, ".claude/settings.json");
    const settings = JSON.parse(readFileSync(path, "utf8"));
    const absentRules = new Set(
      stores.flatMap((store) =>
        ["Read", "Edit"].flatMap((tool) => [
          `${tool}(~/${store})`,
          `${tool}(**/${store})`,
        ]),
      ),
    );
    settings.permissions.deny = settings.permissions.deny.filter(
      (rule: string) => !absentRules.has(rule),
    );
    // Synthetic user choices are preservation controls, not historical settings.
    settings.permissions.allow = ["Write(notes/**)", "Read(.env.example)"];
    settings.permissions.ask = ["Glob(assets/**)"];
    settings.userMarker = "retain this value";
    writeFileSync(path, JSON.stringify(settings, null, 2) + "\n");
    const install = runCliInstaller(root, "--agent", "claude");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), settings);

    const fs = createFS(root);
    assert.equal(classifyProjectState(fs, "claude").state, "current");
    const report = runAudit(fs, root, { agentFilter: "claude", harness: true });
    const secret = report.scopes.harness?.checks.find(
      (check) => check.id === "deny-covers-secrets",
    );
    assert.ok(secret);
    const output = cliSetup(root);
    console.info(
      JSON.stringify({
        state: classifyProjectState(fs, "claude").state,
        secretStatus: secret.status,
        missingPatterns: secret.details?.denyMatrix?.[0]?.missingPatterns,
        reconciliation: output.includes("Reconcile agent settings"),
      }),
    );
    assert.equal(secret.status, "fail");
    assert.equal(secret.type, "integrity");
    assert.match(output, /## Step 1 - Reconcile agent settings/u);
    assert.deepEqual(
      secret.details?.denyMatrix?.[0]?.missingPatterns,
      requiredReads,
    );
    for (const rule of requiredReads) {
      assert.ok(secret.failure?.howToFix?.includes(rule), rule);
      assert.ok(output.includes(rule), rule);
    }
    assert.match(output, /show the diff and obtain approval before adding/iu);
    assert.match(output, /Preserve allow and ask arrays verbatim/u);
    const facts = extractProjectFacts(fs, {
      agentFilter: "claude",
      projectPath: root,
      configState: loadConfig(root, fs),
    });
    const baseReport = runAudit(fs, root, {
      agentFilter: "claude",
      harness: false,
    });
    const beforeCompose = structuredClone(baseReport);
    assert.match(
      composeSetup(baseReport, facts, "claude")!,
      /## Step 1 - Reconcile agent settings/u,
    );
    assert.deepEqual(baseReport, beforeCompose);
    for (const promptScope of ["full", "harness-card"] as const) {
      assert.match(
        composeSetup(report, facts, "claude", { promptScope })!,
        /## Step 1 - Reconcile agent settings/u,
        promptScope,
      );
    }
    assert.doesNotMatch(
      output,
      /Instruction file line count|Feedback loop active/u,
    );
    assert.doesNotMatch(output, /add each template deny or allow rule/iu);
    assert.equal(
      readFileSync(path, "utf8"),
      JSON.stringify(settings, null, 2) + "\n",
    );

    // Simulate the explicitly reviewed fixture repair; the installer did not add these rules.
    settings.permissions.deny.push(...requiredReads);
    writeFileSync(path, JSON.stringify(settings, null, 2) + "\n");
    // Each audit needs a fresh adapter after a write; adapters cache their file snapshot.
    const repaired = runAudit(createFS(root), root, {
      agentFilter: "claude",
      harness: true,
    });
    assert.equal(
      repaired.scopes.harness?.checks.find(
        (check) => check.id === "deny-covers-secrets",
      )?.status,
      "pass",
    );
    assert.deepEqual(
      JSON.parse(readFileSync(path, "utf8")).permissions.allow,
      settings.permissions.allow,
    );
    assert.deepEqual(
      JSON.parse(readFileSync(path, "utf8")).permissions.ask,
      settings.permissions.ask,
    );
  });

  it("keeps multi-agent deny failures in the matching agent prompt", () => {
    const root = installedClaude();
    writeFileSync(
      join(root, "AGENTS.md"),
      readFileSync(join(PROJECT_ROOT, "AGENTS.md")),
    );
    const install = runCliInstaller(root, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const path = join(root, ".claude/settings.json");
    const settings = JSON.parse(readFileSync(path, "utf8"));
    settings.permissions.deny = settings.permissions.deny.filter(
      (rule: string) => !requiredReads.includes(rule),
    );
    writeFileSync(path, JSON.stringify(settings));
    const fs = createFS(root);
    assert.equal(classifyProjectState(fs, "claude").state, "current");
    assert.equal(classifyProjectState(fs, "codex").state, "current");
    const facts = extractProjectFacts(fs, {
      agentFilter: null,
      projectPath: root,
      configState: loadConfig(root, fs),
    });
    const codex = facts.agents.find((fact) => fact.agent.id === "codex")!;
    assert.equal(codex.hooks.readDenyCoversSecrets, true);
    assert.equal(codex.hooks.bashDenyCoversSecrets, true);
    const report = runAudit(fs, root, { agentFilter: null, harness: false });
    const beforeCompose = structuredClone(report);
    assert.match(
      composeSetup(report, facts, "claude")!,
      /claude: Read\(~\/\.netrc\)/u,
    );
    const codexPrompt = composeSetup(report, facts, "codex")!;
    assert.doesNotMatch(codexPrompt, /claude: Read\(~\/\.netrc\)/u);
    assert.doesNotMatch(codexPrompt, /Reconcile agent settings/u);
    assert.deepEqual(report, beforeCompose);
    const sections = cliSetup(root, null).split(/^# GOAT Flow Setup - /gmu);
    const codexSection = sections.find((section) =>
      section.startsWith(PROFILES.codex.name + "\n"),
    );
    assert.ok(codexSection);
    assert.doesNotMatch(codexSection, /claude: Read\(~\/\.netrc\)/u);
    assert.doesNotMatch(codexSection, /Reconcile agent settings/u);
  });

  for (const agent of ["claude", "codex", "copilot"] as const) {
    for (const version of ["1.16.0", "1.15.1", "v0.9"] as const) {
      const state = version === "v0.9" ? "v0.9" : "outdated";
      it(`orders ${version} ${agent} installs and setup steps`, () => {
        const root = makeTempProject();
        const profile = PROFILES[agent];
        mkdirSync(join(root, profile.instructionFile, ".."), {
          recursive: true,
        });
        writeFileSync(
          join(root, profile.instructionFile),
          "# Synthetic upgrade fixture\n",
        );
        if (state === "outdated") {
          mkdirSync(join(root, ".goat-flow"), { recursive: true });
          writeFileSync(
            join(root, ".goat-flow/config.yaml"),
            `version: "${version}"\n`,
          );
        } else {
          const legacySkill = getStaleSkillNames()[0];
          assert.ok(legacySkill);
          const skillDirectory = join(root, profile.skillsDir, legacySkill);
          mkdirSync(skillDirectory, { recursive: true });
          writeFileSync(
            join(skillDirectory, "SKILL.md"),
            "# Synthetic legacy skill\n",
          );
        }
        const fs = createFS(root);
        assert.equal(classifyProjectState(fs, agent).state, state);
        const facts = extractProjectFacts(fs, {
          agentFilter: agent,
          projectPath: root,
          configState: loadConfig(root, fs),
        });
        const report = runAudit(fs, root, {
          agentFilter: agent,
          harness: false,
        });
        const output = composeSetup(report, facts, agent)!;
        const firstInstall = output.match(
          /npx @blundergoat\/goat-flow@([\d.]+) install /u,
        );
        assert.equal(
          firstInstall?.[1],
          version === "1.16.0" ? AUDIT_VERSION : "1.18.0",
        );
        assert.ok(output.includes(`goat-flow@${AUDIT_VERSION} install`));
        const intermediate = `goat-flow@1.18.0 install . --agent ${agent}`;
        assert.equal(output.includes(intermediate), version !== "1.16.0");
        const steps = [...output.matchAll(/^## Step (\d+) - /gmu)].map(
          (match) => Number(match[1]),
        );
        const count =
          (state === "outdated" ? 3 : 4) +
          (profile.settingsFile === null ? 0 : 1);
        assert.deepEqual(
          steps,
          Array.from({ length: count }, (_, index) => index + 1),
        );
        assert.equal(
          output.includes("Reconcile agent settings"),
          profile.settingsFile !== null,
        );
      });
    }
  }

  // This test writes pre-retirement settings without a receipt so the installer can name the missing exact pair when it removes broad rules.
  it("prints reviewed exact replacements for retired broad credentials without adding them", () => {
    const root = installedClaude();
    const config = join(root, ".goat-flow/config.yaml");
    writeFileSync(
      config,
      readFileSync(config, "utf8").replace(
        /^version: .*$/mu,
        'version: "1.16.0"',
      ),
    );
    const path = join(root, ".claude/settings.json");
    const settings = JSON.parse(readFileSync(path, "utf8"));
    settings.permissions.deny = settings.permissions.deny.filter(
      (rule: string) => !exactPair.includes(rule),
    );
    settings.permissions.deny.push(
      "Read(**/credentials*)",
      "Write(**/credentials*)",
    );
    writeFileSync(path, JSON.stringify(settings));
    const result = runCliInstaller(root, "--agent", "claude");
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.match(result.stderr, /Review replacement denies/u);
    for (const rule of exactPair) {
      assert.ok(result.stderr.includes(rule), rule);
      assert.ok(
        !JSON.parse(readFileSync(path, "utf8")).permissions.deny.includes(rule),
        `${rule}`,
      );
    }
    const saved = JSON.parse(readFileSync(path, "utf8"));
    saved.permissions.deny.push(...exactPair, "Read(**/credentials*)");
    writeFileSync(path, JSON.stringify(saved));
    const covered = runCliInstaller(root, "--agent", "claude");
    assert.equal(covered.status, 0, covered.stderr || covered.stdout);
    assert.doesNotMatch(covered.stderr, /Review replacement denies/u);
  });
});
