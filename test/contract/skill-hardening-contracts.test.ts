/**
 * Enforce the agreed word budgets for skills, shared references, and playbooks.
 *
 * Agents load this guidance alongside task evidence, so oversized instructions reduce the context available for the user’s work.
 * These contracts also require quality scores to include the complete configured context.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { findArtifact } from "../../src/cli/quality/skill-quality-content.js";
import { scoreArtifact } from "../../src/cli/quality/skill-quality-score.js";
import { DISPATCHER_SKILL_WORD_LIMIT } from "../../src/cli/constants.js";
import {
  assertForEachTarget,
  countSkillBodyWords,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readProjectFile,
} from "./skill-hardening.helpers.js";

describe("ADR-023 word budget tiers", () => {
  const DISPATCHER_CAP = DISPATCHER_SKILL_WORD_LIMIT;
  const FUNCTIONAL_CAP = 2500;
  const ALWAYS_LOADED_CAP = 1500;
  const AUTHORING_INDEX_CAP = 400;
  const PROGRESSIVE_CAP = 3000;
  const TOP_LEVEL_PLAYBOOKS = [
    "ai-image-creation.md",
    "answering-review-comments.md",
    "browser-use.md",
    "changelog.md",
    "code-comments.md",
    "github-bug-issues.md",
    "gruff-code-quality.md",
    "hook-policy-testing.md",
    "naming-and-placement.md",
    "observability.md",
    "page-capture.md",
    "release-notes.md",
    "skill-playbook-authoring-sync.md",
    "test-selection.md",
    "writing-agent-facing-instructions.md",
    "writing-fidelity-audit.md",
    "writing-sentence-diagnostics.md",
    "writing-structure-diagnostics.md",
    "writing-human-facing-prose.md",
  ] as const;

  const FUNCTIONAL_SKILLS = [
    "goat-debug",
    "goat-plan",
    "goat-qa",
    "goat-review",
    "goat-critique",
    "goat-security",
    "goat-clarity",
  ] as const;

  it("dispatcher /goat stays within the 600-word cap in canonical guidance", () => {
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      const userFacingWordCount = countSkillBodyWords(skillPath);
      assert.ok(
        userFacingWordCount <= DISPATCHER_CAP,
        `${skillPath}: ${userFacingWordCount} words exceeds dispatcher cap ${DISPATCHER_CAP}`,
      );
    });
  });

  it("keeps skill-deployment guidance on the accepted 600-word dispatcher cap", () => {
    assertForEachTarget(
      [
        "workflow/skills/playbooks/skill-quality-testing/deployment.md",
        ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
      ],
      (deploymentPath) => {
        const deployment = readProjectFile(deploymentPath);
        assert.match(deployment, /dispatcher ≤600 words/u, deploymentPath);
        assert.doesNotMatch(
          deployment,
          /dispatcher ≤555 words/u,
          deploymentPath,
        );
      },
    );
  });

  it("functional skills stay within the 2500-word cap in canonical guidance", () => {
    // A user may invoke any functional skill from any supported agent integration.
    const installedFunctionalSkillPaths = FUNCTIONAL_SKILLS.flatMap(
      (skillName) => canonicalSkillPaths(skillName),
    );

    assertForEachTarget(installedFunctionalSkillPaths, (skillPath) => {
      const userFacingWordCount = countSkillBodyWords(skillPath);
      assert.ok(
        userFacingWordCount < FUNCTIONAL_CAP,
        `${skillPath}: ${userFacingWordCount} words meets or exceeds functional cap ${FUNCTIONAL_CAP}`,
      );
    });
  });

  // Each functional skill must be scored with all configured context so users do not receive a result based on truncated evidence.
  for (const skillName of FUNCTIONAL_SKILLS) {
    it(`scores ${skillName} against its complete configured context`, () => {
      const artifact = findArtifact(process.cwd(), `skill:${skillName}`);
      assert.ok(artifact, `missing quality artifact for ${skillName}`);
      const report = scoreArtifact(process.cwd(), artifact);
      assert.doesNotMatch(
        report.fitNotes.join("\n"),
        /composition truncated/iu,
        `${skillName}: quality score must not omit loaded context`,
      );
    });
  }

  it("always-loaded shared references stay within the 1500-word cap", () => {
    // Always-loaded guidance affects every user request, so every copy must stay concise.
    for (const referencePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const userFacingWordCount = countSkillBodyWords(referencePath);
      assert.ok(
        userFacingWordCount < ALWAYS_LOADED_CAP,
        `${referencePath}: ${userFacingWordCount} words meets or exceeds always-loaded cap ${ALWAYS_LOADED_CAP}`,
      );
    }
  });

  it("skill-quality-testing root index stays within the 400-word cap", () => {
    // Authors need a short index that routes them without consuming the full workflow budget.
    for (const referencePath of [
      "workflow/skills/playbooks/skill-quality-testing.md",
      ".goat-flow/skill-docs/skill-quality-testing/README.md",
    ]) {
      const userFacingWordCount = countSkillBodyWords(referencePath);
      assert.ok(
        userFacingWordCount < AUTHORING_INDEX_CAP,
        `${referencePath}: ${userFacingWordCount} words meets or exceeds root index cap ${AUTHORING_INDEX_CAP}`,
      );
    }
  });

  it("progressive reference packs stay within the 3000-word cap per file", () => {
    const skillQualityTestingFiles = [
      "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
      "workflow/skills/playbooks/skill-quality-testing/adversarial-framing.md",
      ".goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md",
      "workflow/skills/playbooks/skill-quality-testing/deployment.md",
      ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
    ];
    // Each playbook name expands to the source and installed paths users can reach.
    const topLevelPlaybookPaths = TOP_LEVEL_PLAYBOOKS.flatMap(
      (playbookName) => [
        `workflow/skills/playbooks/${playbookName}`,
        `.goat-flow/skill-docs/playbooks/${playbookName}`,
      ],
    );

    // Measuring every progressive reference tells authors which user-facing file is too large.
    const measuredReferenceFiles = [
      ...skillQualityTestingFiles,
      ...topLevelPlaybookPaths,
      ...[
        "examples.md",
        "refuter-spec.md",
        "automated-review.md",
        "review-traps.md",
      ].flatMap((name) =>
        canonicalSkillReferencePaths("goat-review", `references/${name}`),
      ),
      ...canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      ...canonicalSkillReferencePaths(
        "goat-clarity",
        "references/target-scope-and-evidence.md",
      ),
      ...canonicalSkillReferencePaths(
        "goat-clarity",
        "references/receipt-evidence.md",
      ),
      ...[
        "references/milestone-examples.md",
        "references/issue-format.md",
        "references/issue-sample.md",
        "references/plan-completion.md",
      ].flatMap((referencePath) =>
        canonicalSkillReferencePaths("goat-plan", referencePath),
      ),
    ].map((referencePath) => ({
      referencePath,
      userFacingWordCount: countSkillBodyWords(referencePath),
    }));

    // Only over-budget files should appear in the UI-facing failure message.
    const overBudgetReferenceFiles = measuredReferenceFiles.filter(
      ({ userFacingWordCount }) => userFacingWordCount >= PROGRESSIVE_CAP,
    );

    // An empty result means every progressive reference remains usable within its budget.
    const overBudgetFailureMessage = overBudgetReferenceFiles
      .map(
        ({ referencePath, userFacingWordCount }) =>
          `${referencePath}: ${userFacingWordCount} words meets or exceeds progressive cap ${PROGRESSIVE_CAP}`,
      )
      .join("\n");

    assert.deepEqual(overBudgetReferenceFiles, [], overBudgetFailureMessage);
  });

  it("M02 playbooks stay within their rollout budgets", () => {
    const rolloutBudgets = [
      { filename: "naming-and-placement.md", cap: 2200 },
      // Keep width resolution and useful parameter/return guidance within the allocated comment-playbook budget.
      { filename: "code-comments.md", cap: 3000 },
      // Agent-writing guidance keeps its tighter budget, including the project-authority rules authors need before editing instructions.
      { filename: "writing-agent-facing-instructions.md", cap: 2900 },
    ] as const;

    // Check each agreed rollout cap so expanded guidance leaves room for the user’s task context.
    for (const { filename, cap } of rolloutBudgets) {
      // Canonical and installed copies share the same cap because agents can load either one.
      for (const playbookRoot of [
        "workflow/skills/playbooks",
        ".goat-flow/skill-docs/playbooks",
      ]) {
        const playbookPath = `${playbookRoot}/${filename}`;
        const userFacingWordCount = countSkillBodyWords(playbookPath);
        assert.ok(
          userFacingWordCount <= cap,
          `${playbookPath}: ${userFacingWordCount} words exceeds M02 cap ${cap}`,
        );
      }
    }
  });

  it("M51 writing playbooks stay within their routed context budgets", () => {
    const routedWritingBudgets = [
      {
        filename: "writing-human-facing-prose.md",
        minimum: 1700,
        maximum: 2000,
      },
      {
        filename: "writing-sentence-diagnostics.md",
        minimum: 900,
        // Raised 1100 -> 1150 on 2026-08-17 for the reader-cost code vocabulary and the cadence threshold: "name the reader cost" had no codes
        // to name it with, and the cadence rule had no count, so nine sibling items opening with the same three words passed it.
        maximum: 1150,
      },
      {
        filename: "writing-structure-diagnostics.md",
        minimum: 650,
        maximum: 900,
      },
    ] as const;

    // Routed writing guides must retain useful instructions while staying within their allocated context range.
    for (const { filename, minimum, maximum } of routedWritingBudgets) {
      // Both copies must stay within the same range so installation does not change the guidance budget.
      for (const playbookRoot of [
        "workflow/skills/playbooks",
        ".goat-flow/skill-docs/playbooks",
      ]) {
        const playbookPath = `${playbookRoot}/${filename}`;
        const userFacingWordCount = countSkillBodyWords(playbookPath);
        assert.ok(
          userFacingWordCount >= minimum && userFacingWordCount <= maximum,
          `${playbookPath}: ${userFacingWordCount} words falls outside M51 range ${minimum}-${maximum}`,
        );
      }
    }
  });
});
