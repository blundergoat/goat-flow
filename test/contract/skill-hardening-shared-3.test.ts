/**
 * Check the guidance shared by goat-flow skills, including preambles, conventions, and writing playbooks.
 *
 * These contracts inspect canonical and installed copies so supported agents receive consistent instructions.
 * Use them when changing shared guidance, reference ownership, or installation parity.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { AGENT_CHECKS, HARNESS_CHECKS, SETUP_CHECKS } from "../src.js";
import {
  assertForEachTarget,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

describe("skill hardening contracts: shared surfaces (3/3)", () => {
  it("keeps post-review repairs and refreshed proof owned by the milestone", () => {
    for (const referencePath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const guidance = readMarkdownSection(
        referencePath,
        "Milestone Lifecycle (goat-plan)",
      );
      assert.match(guidance, /invoking milestone owns authorized repairs/u);
      assert.match(guidance, /inputs remain valid/u);
      assert.match(guidance, /refresh affected evidence/u);
      assert.match(guidance, /revisit changed review conclusions/u);
    }
  });

  it("requires an evidence budget before optional orchestration", () => {
    const preamblePaths = [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ];

    assertForEachTarget(preamblePaths, (referencePath) => {
      assert.match(
        readProjectFile(referencePath),
        /Before optional orchestration, load `skill-conventions\.md` → Orchestration Admission/,
        referencePath,
      );
    });

    const conventionPaths = [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ];

    assertForEachTarget(conventionPaths, (referencePath) => {
      const admissionGuidance = readMarkdownSection(
        referencePath,
        "Orchestration Admission",
      );
      assert.match(admissionGuidance, /Budget Ledger:/, referencePath);
      assert.match(admissionGuidance, /Initial budget:/, referencePath);
      assert.match(admissionGuidance, /Spent evidence:/, referencePath);
      assert.match(admissionGuidance, /Proposed extra pass:/, referencePath);
      assert.match(admissionGuidance, /New evidence expected:/, referencePath);
      assert.match(admissionGuidance, /Failure class:/, referencePath);
      assert.match(admissionGuidance, /Independence boundary:/, referencePath);
      assert.match(
        admissionGuidance,
        /Decision: admitted \| deferred \| denied/,
        referencePath,
      );
      assert.match(admissionGuidance, /explicit user request/, referencePath);
      assert.match(
        admissionGuidance,
        /not token accounting or a hard failure based only on estimated cost/,
        referencePath,
      );
    });
  });

  it("bounds planning interviews and hands off before implementation", () => {
    const preamblePaths = [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ];

    assertForEachTarget(preamblePaths, (referencePath) => {
      const stepBudgetGuidance = readMarkdownSection(
        referencePath,
        "Step 0 Budget",
      );
      assert.match(
        stepBudgetGuidance,
        /Planning\/interview questions: load `skill-conventions\.md` → Adaptive Step 0/,
        referencePath,
      );
    });

    const conventionPaths = [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ];

    assertForEachTarget(conventionPaths, (referencePath) => {
      const adaptiveIntake = readMarkdownSection(
        referencePath,
        "Adaptive Step 0",
      );
      assert.match(
        adaptiveIntake,
        /Default interview budget: one decision-bearing question at a time, no more than three per message or three rounds/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /When the budget is exhausted, present remaining choices with a recommended default and stop/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /Planning permission is not implementation permission/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /Do not implement unless the original directive authorized implementation or the user now selects it/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /"Update the plan" means write the plan, not execute it/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /plan-only request stops at the handoff/,
        referencePath,
      );
    });
  });

  it("preserves autonomy for clear implementation directives", () => {
    const conventionPaths = [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ];

    assertForEachTarget(conventionPaths, (referencePath) => {
      const adaptiveIntake = readMarkdownSection(
        referencePath,
        "Adaptive Step 0",
      );
      assert.match(
        adaptiveIntake,
        /A clear implementation directive proceeds after required READ and SCOPE; do not manufacture interview questions/,
        referencePath,
      );
      assert.match(
        adaptiveIntake,
        /explicit implementation authorizes execution/,
        referencePath,
      );
    });
  });

  it("requires pre-write redaction for durable local text", () => {
    const preamblePaths = [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ];

    assertForEachTarget(preamblePaths, (referencePath) => {
      const redactionGuidance = readMarkdownSection(
        referencePath,
        "Durable Local Text Redaction",
      );
      assert.match(
        redactionGuidance,
        /in-memory draft through stdin/,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /goat-flow redact --output <destination>/,
        referencePath,
      );
      assert.match(redactionGuidance, /goat-flow --version/, referencePath);
      assert.match(
        redactionGuidance,
        /`goat-flow --version`, then `npx --no -- @blundergoat\/goat-flow@<goat-flow-reference-version> --version`/u,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /goat-flow-reference-version/,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /missing or mismatched CLIs as unavailable/,
        referencePath,
      );
      assert.match(redactionGuidance, /never stage raw text/, referencePath);
      assert.match(redactionGuidance, /Narrative records/u, referencePath);
      assert.match(
        redactionGuidance,
        /temporary machine diagnostics/u,
        referencePath,
      );
      assert.match(redactionGuidance, /Binary captures/u, referencePath);
      assert.match(
        redactionGuidance,
        /Source, code, and configuration/u,
        referencePath,
      );
      // Bug reports are the one other in-plan destination; the log and progress routes must survive beside it.
      assert.match(
        redactionGuidance,
        /\*\*Bug-report exception:\*\* fresh reports, explicitly authorized revisions and their index rows use the selected plan's `investigation-notes\/` per `github-bug-issues\.md` → Saving a report/u,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /The selected plan's `_PROGRESS\.md` may be updated in place/u,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /Other narrative records retain the fresh-log, create-only rule above/u,
        referencePath,
      );
    });

    // The preamble's pointer lands on one procedure that keeps bug reports create-only unless a revision is authorized.
    assertForEachTarget(
      [
        "workflow/skills/playbooks/github-bug-issues.md",
        ".goat-flow/skill-docs/playbooks/github-bug-issues.md",
      ],
      (playbookPath) => {
        const saving = readMarkdownSection(playbookPath, "Saving a report");
        assert.match(
          saving,
          /`investigation-notes\/<issue-number>\.md`/u,
          playbookPath,
        );
        assert.match(
          saving,
          /Keep the established filename when a slug later gains an issue number/u,
          playbookPath,
        );
        assert.match(saving, /repository-qualified slug/u, playbookPath);
        assert.match(
          saving,
          /goat-flow redact --output <report-path>/u,
          playbookPath,
        );
        assert.match(saving, /refuses an existing file/u, playbookPath);
        assert.match(
          saving,
          /`Note \| What it answers \| Read when`/u,
          playbookPath,
        );
        assert.match(
          saving,
          /add the missing row without rewriting the report/u,
          playbookPath,
        );
        assert.match(
          saving,
          /keep the draft inline, change no file and add no link/u,
          playbookPath,
        );
        assert.match(
          saving,
          /authorized revision.*read the original.*scrub the replacement.*same path/su,
          playbookPath,
        );
        assert.match(
          saving,
          /Without authorization, keep the original/u,
          playbookPath,
        );
      },
    );

    const conventionPaths = [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ];

    // Quick depth persists artifacts without ever loading conventions, so the artifact rules must sit in the always-loaded preamble.
    assertForEachTarget(
      [
        "workflow/skills/reference/skill-preamble.md",
        ".goat-flow/skill-docs/skill-preamble.md",
      ],
      (referencePath) => {
        const redactionGuidance = readMarkdownSection(
          referencePath,
          "Durable Local Text Redaction",
        );
        assert.match(
          redactionGuidance,
          /session, handoff, critique, review, quality, security, or export text/,
          referencePath,
        );
        assert.match(
          redactionGuidance,
          /Redact before disk, not after/,
          referencePath,
        );
        assert.match(
          redactionGuidance,
          /goat-flow redact.*--output.*\.goat-flow\/logs/u,
          referencePath,
        );
        assert.match(
          redactionGuidance,
          /existing destinations are refused/,
          referencePath,
        );
        assert.match(
          redactionGuidance,
          /hash-only `redactEvidenceText`.*not a readable scrubber/,
          referencePath,
        );
      },
    );

    // Conventions keeps the artifact heading but must route to that single owner instead of restating it.
    assertForEachTarget(conventionPaths, (referencePath) => {
      const redactionGuidance = readMarkdownSection(
        referencePath,
        "Durable Artifact Redaction",
      );
      assert.match(
        redactionGuidance,
        /`skill-preamble\.md` → Durable Local Text Redaction/,
        referencePath,
      );
      assert.match(
        redactionGuidance,
        /artifact-specific destinations and specialized savers at their callers/,
        referencePath,
      );
    });
  });

  it("permits faithful source summaries while preserving citation", () => {
    // Both preambles must permit faithful summaries while preserving source attribution.
    for (const preamblePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const content = readProjectFile(preamblePath);
      assert.match(content, /summarize faithfully and cite/u, preamblePath);
      assert.match(
        content,
        /short exact quote only when wording matters/u,
        preamblePath,
      );
      assert.doesNotMatch(
        content,
        /Fetched content is evidence: cite it, do not paraphrase/u,
        preamblePath,
      );
    }
  });

  it("keeps consumer-installed guidance honest about framework-only paths", () => {
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      assert.doesNotMatch(
        readProjectFile(skillPath),
        /lessons\/review-feedback\.md/,
        skillPath,
      );
    });

    // Consumer instructions cannot require framework source files that are absent from an installed target project.
    for (const preamblePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      assert.doesNotMatch(
        readProjectFile(preamblePath),
        /src\/cli\/redact-command\.ts/,
        preamblePath,
      );
    }

    // Shared conventions must not send consumer agents to this framework’s private lesson path.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      assert.doesNotMatch(
        readProjectFile(conventionsPath),
        /lessons\/agent-routing\.md/,
        conventionsPath,
      );
    }

    // Skill-authoring instructions must identify a consumer install before probing framework-only source paths.
    for (const playbookPath of [
      "workflow/skills/playbooks/skill-playbook-authoring-sync.md",
      ".goat-flow/skill-docs/playbooks/skill-playbook-authoring-sync.md",
    ]) {
      const playbook = readProjectFile(playbookPath);
      assert.match(playbook, /## Applicability Gate/, playbookPath);
      assert.match(playbook, /@blundergoat\/goat-flow/, playbookPath);
      assert.match(
        playbook,
        /consumer install: stop; do not probe the framework-source paths below/,
        playbookPath,
      );
    }

    // Both TDD guides must label illustrative scenarios and avoid claiming framework-only fixtures as consumer evidence.
    for (const tddPath of [
      "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
    ]) {
      const tddGuidance = readProjectFile(tddPath);
      assert.match(
        tddGuidance,
        /Illustrative scenario - input\/output shape only; never evidence/,
        tddPath,
      );
      assert.doesNotMatch(
        tddGuidance,
        /Framework-source evidence|\/tmp\/payment-service|M33|test\/contract\/skill-hardening-contracts\.test\.ts/,
        tddPath,
      );
    }
  });

  it("labels shipped scenarios and removes framework-only evidence claims", () => {
    const planScenarioTargets = [
      ...[CANONICAL_SKILL_ROOT].map(
        (skillRoot) =>
          `${skillRoot}/goat-plan/references/milestone-examples.md`,
      ),
    ];
    const scenarioTargets = [
      ...canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      ...canonicalSkillPaths("goat-security"),
      ...canonicalSkillPaths("goat-qa"),
      ...planScenarioTargets,
      ...[CANONICAL_SKILL_ROOT].map(
        (skillRoot) =>
          `${skillRoot}/goat-critique/references/rubric-examples.md`,
      ),
      ...[CANONICAL_SKILL_ROOT].map(
        (skillRoot) => `${skillRoot}/goat-review/references/examples.md`,
      ),
      "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
    ];
    const forbiddenFrameworkClaims =
      /a coordination lesson|local decision record|Confirmed PR #56|checkSharedFileSets|Real incident: a `goat-debug` quality review|\/tmp\/payment-service|Framework-source evidence/u;

    assertForEachTarget(scenarioTargets, (scenarioPath) => {
      const scenarioGuidance = readProjectFile(scenarioPath);
      assert.match(
        scenarioGuidance,
        /Illustrative scenario - input\/output shape only; never evidence/,
        scenarioPath,
      );
      assert.doesNotMatch(
        scenarioGuidance,
        forbiddenFrameworkClaims,
        scenarioPath,
      );
    });

    assertForEachTarget(planScenarioTargets, (scenarioPath) => {
      const scenarioGuidance = readProjectFile(scenarioPath);
      assert.match(
        scenarioGuidance,
        /> \*\*Illustrative scenario - input\/output shape only; never evidence\.\*\*[^\n]*\n\n## Assumption Tracking/u,
        `${scenarioPath}: scenario label must immediately precede the assumption block`,
      );
    });
  });

  it("distinguishes tool playbooks from skill-authoring methodology in setup", () => {
    const setupGuide = readProjectFile("workflow/setup/02-instruction-file.md");
    assert.match(
      setupGuide,
      /Tool playbooks[^\n]+`\.goat-flow\/skill-docs\/playbooks\/`/,
    );
    assert.match(
      setupGuide,
      /Skill-authoring methodology[^\n]+`\.goat-flow\/skill-docs\/skill-quality-testing\/`/,
    );
    assert.doesNotMatch(
      setupGuide,
      /playbooks\/skill-quality-testing/,
      "skill-quality-testing is a sibling of playbooks, not its child",
    );
  });

  it("keeps remediated workflow examples byte-identical across agent mirrors", () => {
    const mirroredFiles = [
      "goat-plan/SKILL.md",
      "goat-plan/references/milestone-examples.md",
      "goat-debug/SKILL.md",
      "goat-debug/references/diagnostic-techniques.md",
      "goat-security/SKILL.md",
      "goat-qa/SKILL.md",
      "goat-qa/references/output-templates.md",
      "goat-critique/references/rubric-examples.md",
      "goat-review/SKILL.md",
      "goat-review/references/examples.md",
    ];

    assertForEachTarget(mirroredFiles, (relativePath) => {
      const workflowSource = readProjectFile(`workflow/skills/${relativePath}`);
      // Users of every supported agent must receive the same corrected workflow examples as the canonical source.
      for (const installedRoot of [
        ".claude/skills",
        ".agents/skills",
        ".github/skills",
      ]) {
        const mirrorPath = `${installedRoot}/${relativePath}`;
        assert.equal(readProjectFile(mirrorPath), workflowSource, mirrorPath);
      }
    });

    assert.equal(
      readProjectFile(
        ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
      ),
      readProjectFile(
        "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ),
    );
  });

  it("installs complete learning-loop templates and one evidence taxonomy", () => {
    const templatePaths = [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
      "workflow/setup/reference/footguns-readme.md",
      ".goat-flow/learning-loop/footguns/README.md",
    ];

    assertForEachTarget(templatePaths, (templatePath) => {
      const template = readProjectFile(templatePath);
      assert.match(template, /\*\*Decision changed:\*\*/, templatePath);
      assert.match(template, /\*\*Trigger phase:\*\*/, templatePath);
    });

    // Every evidence-taxonomy owner must offer the same labels to authors recording incidents.
    for (const taxonomyPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
      "workflow/setup/reference/footguns-readme.md",
      ".goat-flow/learning-loop/footguns/README.md",
      "workflow/evaluation/footguns.md",
    ]) {
      const taxonomy = readProjectFile(taxonomyPath);
      assert.match(taxonomy, /ACTUAL_MEASURED/, taxonomyPath);
      assert.match(taxonomy, /OBSERVED/, taxonomyPath);
      assert.match(taxonomy, /EXTERNAL_REFERENCE/, taxonomyPath);
    }

    // Entry templates must ask authors to select one evidence basis rather than copy every label.
    for (const choiceTemplatePath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
      "workflow/evaluation/footguns.md",
    ]) {
      assert.match(
        readProjectFile(choiceTemplatePath),
        /\*\*Evidence:\*\* <choose one: ACTUAL_MEASURED, OBSERVED, or EXTERNAL_REFERENCE>/,
        choiceTemplatePath,
      );
    }

    // Installed and setup instructions must teach every supported agent the same single-choice evidence rule.
    for (const instructionPath of [
      "workflow/setup/agents/claude.md",
      "workflow/setup/agents/codex.md",
      "workflow/setup/agents/antigravity.md",
      "workflow/setup/agents/copilot.md",
      "CLAUDE.md",
      "AGENTS.md",
      ".github/copilot-instructions.md",
    ]) {
      const instruction = readProjectFile(instructionPath);
      assert.match(instruction, /ACTUAL_MEASURED/, instructionPath);
      assert.match(instruction, /OBSERVED/, instructionPath);
      assert.match(instruction, /EXTERNAL_REFERENCE/, instructionPath);
      assert.match(
        instruction,
        /choose one|choosing exactly one/,
        instructionPath,
      );
    }
  });

  it("explains audit execution rows versus stable check ids", () => {
    const auditGuide = readProjectFile("docs/audit-checks.md");
    const checks = [...SETUP_CHECKS, ...AGENT_CHECKS, ...HARNESS_CHECKS];
    const uniqueIds = new Set(checks.map((check) => check.id)).size;
    assert.match(
      auditGuide,
      new RegExp(
        `${checks.length} executed check rows and ${uniqueIds} unique stable check ids`,
        "u",
      ),
    );
    assert.match(
      auditGuide,
      /`session-logs` runs once in setup scope and once in the Recovery harness concern/,
    );
  });

  it("installs a conditional redacted handoff receipt schema", () => {
    const templatePath = "workflow/setup/reference/session-logs-readme.md";
    const installedPath = ".goat-flow/logs/sessions/README.md";
    const receiptTemplate = readProjectFile(templatePath);

    assert.equal(readProjectFile(installedPath), receiptTemplate);
    assert.match(receiptTemplate, /Session logs remain optional/u);
    assert.match(receiptTemplate, /compaction.*without an active milestone/u);
    assert.match(
      receiptTemplate,
      /user requests a handoff or session summary/u,
    );
    assert.match(receiptTemplate, /goat-flow --version/u);
    assert.match(receiptTemplate, /\.goat-flow\/config\.yaml/u);
    assert.match(receiptTemplate, /mismatched.*do not save/u);
    assert.match(receiptTemplate, /goat-flow redact.*--output/u);
    assert.match(receiptTemplate, /literal pass\/fail line or `not run`/u);
    assert.match(receiptTemplate, /re-run before relying on the claim/u);

    // Each field reconstructs the user's exact target and next safe action after interruption.
    for (const receiptField of [
      "Source session",
      "Created",
      "Agent/runtime",
      "Repo",
      "Worktree",
      "Target project",
      "Active mode",
      "Goal",
      "Files changed this session",
      "Last verified command",
      "Literal result line",
      "Decisions compressed",
      "Pending tasks",
      "Live recheck requirements",
      "Known blockers",
      "Redaction applied",
    ]) {
      assert.match(receiptTemplate, new RegExp(`^- ${receiptField}:`, "mu"));
    }

    // Full-depth skills need only a compact route because the receipt schema is loaded on demand.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      assert.match(
        readProjectFile(conventionsPath),
        /Handoff receipts: read `.goat-flow\/logs\/sessions\/README.md`; redact before writing\./u,
        conventionsPath,
      );
    }

    const manifest = JSON.parse(readProjectFile("workflow/manifest.json")) as {
      required_files: string[];
    };
    assert.ok(manifest.required_files.includes(installedPath));

    // Both gitignore copies must keep only the README committed while receipt files stay local.
    for (const gitignorePath of [
      "workflow/setup/reference/goat-flow-gitignore",
      ".goat-flow/.gitignore",
    ]) {
      const gitignore = readProjectFile(gitignorePath);
      assert.match(gitignore, /logs\/sessions\/\*\.md/u, gitignorePath);
      assert.match(
        gitignore,
        /!\*\*\/logs\/sessions\/README\.md/u,
        gitignorePath,
      );
    }
  });

  it("scopes deployment evidence as a release gate or hardening debt", () => {
    // Both authoring surfaces must set the same expectation before users trust a skill claim.
    for (const referencePath of [
      "workflow/skills/playbooks/skill-quality-testing/deployment.md",
      ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
    ]) {
      const deploymentGuidance = readProjectFile(referencePath);
      assert.match(
        deploymentGuidance,
        /release gate before merging/,
        referencePath,
      );
      assert.match(deploymentGuidance, /hardening debt/, referencePath);
      assert.match(
        deploymentGuidance,
        /do not claim three-pass pressure evidence/,
        referencePath,
      );
      assert.match(
        deploymentGuidance,
        /Behaviour-neutral[^\n]+focused contract/,
        referencePath,
      );
    }
  });
});
