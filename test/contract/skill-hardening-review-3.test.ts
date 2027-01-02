/**
 * Check how the review workflow establishes scope, handles consent, gathers evidence, and reports a verdict.
 *
 * These contracts inspect canonical and installed guidance so every supported agent follows the same review rules.
 * Use them when changing review instructions, evidence requirements, or output contracts.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFindingPrefixTags } from "../../src/cli/review-validate-common.js";
import { validateRefutationLedgerText } from "../../src/cli/review-validate-ledger.js";
import {
  assertForEachTarget,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

describe("skill hardening contracts: goat-review (3/3)", () => {
  it("keeps milestone repairs separate from standalone review authority", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const guidance = readProjectFile(skillPath);
      assert.match(guidance, /Standalone review remains report-only/u);
      assert.match(guidance, /resume already-authorized implementation/u);
      assert.match(
        guidance,
        /Findings grant no new write or boundary authority/u,
      );
      assert.match(guidance, /milestone owns authorized repairs/u);
      assert.match(
        readMarkdownSection(skillPath, "Boundary Commands"),
        /NEVER.*Auto-edit/u,
      );
    });
  });

  it("wires optional review validation into the goat-review proof gate", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const skill = readProjectFile(skillPath);
      const output = readMarkdownSection(skillPath, "Output Format");
      assert.match(
        skill,
        /version-matched CLI[^\n]+goat-flow review validate/iu,
        skillPath,
      );
      assert.match(
        skill,
        /Review validator:[^\n]+validated[^\n]+validator-unavailable/iu,
        skillPath,
      );
      assert.match(
        skill,
        /validator-unavailable[^\n]+does not block/iu,
        skillPath,
      );
      assert.match(
        skill,
        /Unconfirmed:[^\n]+Missing proof:[^\n]+Next check:/u,
        skillPath,
      );
      assert.match(
        skill,
        /confirmed=0, refuted=0, unresolved=0, leads-verified=0, model=n\/a/u,
        skillPath,
      );
      assert.match(
        output,
        /Machine-valid anchors use repo-relative paths such as `<repo-relative-path>` \(search: `literal`\)[^\n]+Findings[^\n]+Systemic Patterns[^\n]+Top 5 Risks/u,
        skillPath,
      );
    });
  });

  it("tiers goat-review consumer searches and discloses text-only coverage", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const diffReview = readMarkdownSection(
        skillPath,
        "Diff Review - Quick and Full",
      );
      const integrity = readMarkdownSection(
        skillPath,
        "Review Integrity (confidence signal)",
      );

      assert.match(
        diffReview,
        /symbol-aware \(LSP\/MCP\) → AST \(`ast-grep`\) → text \(`rg`\/`grep`\)/u,
        skillPath,
      );
      assert.match(
        diffReview,
        /dynamic dispatch[^\n]+external consumers/u,
        skillPath,
      );
      assert.match(integrity, /callsite-completeness-grep-only/u, skillPath);
      assert.match(
        diffReview,
        /text-only adds `callsite-completeness-grep-only`/u,
        skillPath,
      );
    });
  });

  it("requires evidence before goat-review refutations affect Ship Verdict", () => {
    const referencePaths = canonicalSkillReferencePaths(
      "goat-review",
      "references/refuter-spec.md",
    );

    assertForEachTarget(referencePaths, (referencePath) => {
      const reference = readProjectFile(referencePath);
      assert.match(reference, /"finding_id": "R-001"/u, referencePath);
      assert.match(reference, /required for REFUTER-REFUTED/u, referencePath);
      assert.match(
        reference,
        /Before any refuter result changes/u,
        referencePath,
      );
      assert.match(reference, /refuter-citation-unverified/u, referencePath);
      assert.match(
        reference,
        /external library\/framework behaviour/u,
        referencePath,
      );
      assert.match(reference, /Refuter outcomes/u, referencePath);
      assert.match(
        reference,
        /active findings[^\n]+refuted history/u,
        referencePath,
      );
    });

    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const passThree = readMarkdownSection(
        skillPath,
        "Pass 3 - Cross-Model Refuter (explicit approval only)",
      );
      const constraints = readMarkdownSection(skillPath, "Constraints");
      assert.match(passThree, /Refuter output is advisory/u, skillPath);
      assert.match(passThree, /host-reproduced evidence/u, skillPath);
      const findingAuthority = readMarkdownSection(
        skillPath,
        "Diff Review - Quick and Full",
      );
      assert.match(
        findingAuthority,
        /Only host-reproduced evidence controls[\s\S]*Ship Verdict/u,
        skillPath,
      );
      assert.match(constraints, /Ship Verdict/u, skillPath);
    });
  });

  it("keeps final finding authority with the host reviewer", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const diffReview = readMarkdownSection(
        skillPath,
        "Diff Review - Quick and Full",
      );
      assert.match(diffReview, /\*\*Finding authority:\*\*/u, skillPath);
      assert.match(
        diffReview,
        /bot\/subagent\/refuter output is advisory/u,
        skillPath,
      );
      assert.match(
        diffReview,
        /add\/remove\/demote findings[^\n]+severity\/action\/disposition\/Ship Verdict/u,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-review",
        "references/automated-review.md",
      ),
      (referencePath) => {
        const reference = readProjectFile(referencePath);
        assert.match(
          reference,
          /Bot output cannot directly add, remove, demote, or retag/u,
          referencePath,
        );
        assert.match(
          reference,
          /severity, action, disposition, or Ship Verdict/u,
          referencePath,
        );
        assert.match(
          reference,
          /bot-reported command failure[^\n]+host reruns/iu,
          referencePath,
        );
      },
    );

    assertForEachTarget(
      canonicalSkillReferencePaths("goat-review", "references/refuter-spec.md"),
      (referencePath) => {
        const reference = readProjectFile(referencePath);
        assert.match(
          reference,
          /Empty, broad, uncited, or unresolvable[^\n]+has no effect/u,
          referencePath,
        );
        assert.doesNotMatch(
          reference,
          /may demote severity one rung/u,
          referencePath,
        );
        assert.match(
          reference,
          /host re-derives the evidence from the declared authority/u,
          referencePath,
        );
        assert.match(
          reference,
          /REVIEW AUTHORITY \(metadata only\)/u,
          referencePath,
        );
        assert.match(
          reference,
          /never substitute the current checkout/u,
          referencePath,
        );
      },
    );
  });

  it("separates goat-review reporting-only DoD from implementation DoD", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Review DoD gate/, skillPath);
      assert.match(skillGuidance, /reporting-only review/, skillPath);
      assert.doesNotMatch(
        skillGuidance,
        /\*\*DoD gate:\*\* \(1\) tests\/lint pass/,
        skillPath,
      );
    });
  });

  it("keeps an unselected optional Spec Drift pass out of review degradation", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const reviewIntegrity = readMarkdownSection(
        skillPath,
        "Review Integrity (confidence signal)",
      );
      const constraints = readMarkdownSection(skillPath, "Constraints");
      const outputFormat = readMarkdownSection(skillPath, "Output Format");

      assert.match(
        reviewIntegrity,
        /\*\*Spec drift:\*\* `checked M\[NN\]` \| `skipped` \| `unavailable`\. Optional skip is not degradation/u,
        skillPath,
      );
      assert.doesNotMatch(
        reviewIntegrity,
        /\*\*Degradation flags:\*\*[^\n]*spec-drift-skipped/u,
        `${skillPath}: an optional local pass must not degrade a complete review`,
      );
      assert.match(
        constraints,
        /If skipped, record `Spec drift: skipped` without a degradation flag/u,
        skillPath,
      );
      assert.doesNotMatch(constraints, /log `spec-drift-skipped`/u, skillPath);
      assert.match(
        outputFormat,
        /- Spec drift: <checked M\[NN\] \| skipped/u,
        skillPath,
      );
    });
  });

  it("requires informed approval before goat-review external refutation", () => {
    // Example: a MUST finding offers Pass 3 after local review, but egress is not yet approved.
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /A trigger is not approval/, skillPath);
      assert.match(skillGuidance, /runtime and model/, skillPath);
      assert.match(skillGuidance, /authentication state/, skillPath);
      assert.match(skillGuidance, /findings-only payload/, skillPath);
      assert.match(skillGuidance, /one refuter CLI invocation/, skillPath);
      assert.match(skillGuidance, /cost or rate-limit impact/, skillPath);
      assert.match(skillGuidance, /local-only fallback/, skillPath);
      assert.match(
        skillGuidance,
        /explicit current-session approval/,
        skillPath,
      );
      assert.match(skillGuidance, /declined or unanswered/, skillPath);
      assert.match(skillGuidance, /complete the local review/, skillPath);
      assert.match(
        skillGuidance,
        /do not add `coverage-degraded` or `cross-model-refuter-failed` solely because the user declined/,
        skillPath,
      );
    });

    // Reference examples teach output shape without claiming framework-only incidents as evidence.
    const reviewExamplePaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-review/references/examples.md`,
    );
    assertForEachTarget(reviewExamplePaths, (examplePath) => {
      const reviewExamples = readProjectFile(examplePath);
      assert.doesNotMatch(reviewExamples, /Pass 3 auto-triggered/, examplePath);
      assert.doesNotMatch(reviewExamples, /PR #412|a1b2c3d/, examplePath);
      assert.match(
        reviewExamples,
        /Illustrative scenario - input\/output shape only; never evidence/,
        examplePath,
      );
      assert.doesNotMatch(
        reviewExamples,
        /PR #56|checkSharedFileSets|src\/cli\/audit\/check-artifact-integrity\.ts/,
        examplePath,
      );
    });
  });

  it("defines one goat-review verdict degradation ladder", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const constraints = readMarkdownSection(skillPath, "Constraints");
      assert.match(
        constraints,
        /YES -> YES WITH CONDITIONS -> PARTIAL -> NO/u,
        skillPath,
      );
      assert.match(
        constraints,
        /PENDING REFUTER\/HUMAN is a pending state, not a ladder rung/u,
        skillPath,
      );
    });
  });

  it("keeps delegated-work review independent and bounded", () => {
    const delegatedReviewPattern = readProjectFile(
      ".goat-flow/learning-loop/patterns/multi-agent.md",
    );
    assert.match(delegatedReviewPattern, /Delegated-work review/);
    assert.match(delegatedReviewPattern, /re-run every done criterion/);
    assert.match(delegatedReviewPattern, /git diff --stat/);
    assert.match(
      delegatedReviewPattern,
      /read the full diff against stated intent/,
    );
    assert.match(delegatedReviewPattern, /meaningful assertions/);
    assert.match(delegatedReviewPattern, /documented deviations on merit/);
    assert.match(
      delegatedReviewPattern,
      /undocumented deviations as review failures/,
    );
    assert.match(delegatedReviewPattern, /two failed revision loops/);
  });

  // A user asking for a review must not find files changed unless they separately asked for a change.

  it("keeps goat-review mutation opt-in aligned with the shared report-only contract", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      assert.match(
        readProjectFile(skillPath),
        /MUST NOT edit files unless user separately says to apply, edit, update, fix, or implement/u,
        skillPath,
      );
    });
  });

  it("ingests path-bearing automated findings from inline PR comments", () => {
    const reviewSkillTargets = [...canonicalSkillPaths("goat-review")];
    assertForEachTarget(reviewSkillTargets, (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /gh api --paginate[^\n]+pulls\/<number>\/comments/,
        skillPath,
      );
    });

    const overlapReferenceTargets = canonicalSkillReferencePaths(
      "goat-review",
      "references/automated-review.md",
    );
    assertForEachTarget(overlapReferenceTargets, (referencePath) => {
      const overlapGuidance = readProjectFile(referencePath);
      assert.match(
        overlapGuidance,
        /pulls\/<number>\/comments[^\n]+path-bearing source for bot claims[^\n]+not final finding authority/,
        referencePath,
      );
      assert.match(
        overlapGuidance,
        /`Copilot`[^\n]+`copilot-pull-request-reviewer`/,
        referencePath,
      );
      // One strip rule covers every bot suffix, so no per-alias row repeats it.
      assert.match(
        overlapGuidance,
        /[Ss]trip one trailing `\[bot\]` suffix first, then map the[\s\S]+alias/,
        referencePath,
      );
    });
  });

  it("reconciles summary-only reviews without counting repeated or resolved claims", () => {
    const path = `${CANONICAL_SKILL_ROOT}/goat-review/references/automated-review.md`;
    const ingestion = readMarkdownSection(path, "Post-Pass-2 Ingestion");
    const flags = readMarkdownSection(path, "Degradation Flag");

    // A summary can identify a missing deliverable without supplying a path.
    assert.match(
      ingestion,
      /gh api --paginate [^\n]+pulls\/<number>\/reviews/u,
    );
    assert.match(ingestion, /even without a filename/u);
    assert.match(ingestion, /never manufacture file positions/u);
    assert.match(ingestion, /pull_request_review_id.*commit_id/u);
    assert.match(ingestion, /reviewed commit[\s\S]*selected head/u);
    assert.match(ingestion, /count each root cause once/iu);
    assert.match(ingestion, /preferences without demonstrated harm/iu);
    assert.match(ingestion, /still present[\s\S]*resolved[\s\S]*unverified/iu);
    assert.match(ingestion, /resolved and unverified .*out of active totals/iu);
    assert.match(flags, /zero inline comments[\s\S]*numeric counts/iu);
    assert.match(
      flags,
      /incomplete pagination[\s\S]*automated-review-uningested/u,
    );
    // A partial fetch can still yield real findings. The validator rejects bot tags with n/a.
    assert.match(
      flags,
      /Automated-review provenance: n\/a[\s\S]*omit provenance tags/iu,
    );
    assert.match(flags, /keep verified findings/iu);
    assert.doesNotMatch(ingestion, /no usable inline entries are returned/u);
  });

  it("shows provenance tags the review validator can read before a title", () => {
    const tagging = readMarkdownSection(
      `${CANONICAL_SKILL_ROOT}/goat-review/references/automated-review.md`,
      "Post-Pass-2 Overlap Tagging",
    );
    const tags = [...tagging.matchAll(/^- `([^`]+)` /gmu)];
    assert.equal(tags.length, 4);
    for (const [, tag] of tags) {
      const finding = `- R-001 [SHOULD:patch] ${tag} **Example**`;
      assert.equal(readFindingPrefixTags(finding).length, 1, finding);
    }
  });

  it("offers a second model only code it can read, and lets proven findings stand", () => {
    const path = `${CANONICAL_SKILL_ROOT}/goat-review/references/refuter-spec.md`;
    const preflight = readMarkdownSection(path, "Pre-flight Check");
    assert.match(preflight, /cited files on disk match the review authority/u);
    assert.match(
      preflight,
      /every cited path is readable.*bytes match the cited side/u,
    );
    assert.match(
      preflight,
      /do not offer it[^\n]+without `cross-model-refuter-failed`/u,
    );
    assert.match(
      readMarkdownSection(path, "Synthesis Rules"),
      /REFUTER-UNRESOLVED \| Change nothing/u,
    );
  });

  it("shows a refutation ledger example that the validator accepts", () => {
    const example = readMarkdownSection(
      `${CANONICAL_SKILL_ROOT}/goat-review/references/examples.md`,
      "Worked Example - Refuted Template Suspicion",
    ).match(/```text\n([\s\S]*?)\n```/u)?.[1];
    assert.equal(validateRefutationLedgerText(example ?? "").status, "pass");
  });

  it("compares a pull request with its own base before any configured default", () => {
    assert.match(
      readMarkdownSection(
        `${CANONICAL_SKILL_ROOT}/goat-review/SKILL.md`,
        "Step 0 - Scope, Size, Spec",
      ),
      /resolve explicit → PR `baseRefName` → configured/u,
    );
  });

  it("qualifies refuter recipes with an enforced boundary and a closed fallback", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-review", "references/refuter-spec.md"),
      (referencePath) => {
        const reference = readMarkdownSection(
          referencePath,
          "Supported Invocation Recipes",
        );

        // Each documented recipe names the runtime and the flags that actually restrict it.
        assert.match(reference, /claude -p --restricted/u, referencePath);
        assert.match(reference, /is the enforced boundary/u, referencePath);

        // A recipe whose reply cannot be captured in memory is withheld, never kept with a file-writing flag.
        assert.match(
          reference,
          /\*\*Codex as refuter: no supported recipe\.\*\*/u,
          referencePath,
        );
        assert.doesNotMatch(
          reference,
          /codex exec --sandbox read-only/u,
          referencePath,
        );
        assert.doesNotMatch(
          reference,
          /\s--output-last-message\s+</u,
          referencePath,
        );
        // Claude's schema flag takes the schema text, so a file path there is the wrong argument.
        assert.match(
          reference,
          /--json-schema '<schema as a JSON string>'/u,
          referencePath,
        );
        assert.match(
          reference,
          /takes the schema itself as a JSON string, not a file path/u,
          referencePath,
        );

        // Configuration isolation is never presented as runtime containment.
        assert.match(
          reference,
          /never its runtime containment/u,
          referencePath,
        );

        // Bypass flags stay forbidden in every documented recipe.
        assert.match(
          reference,
          /\*\*Forbidden in any recipe:\*\*/u,
          referencePath,
        );
        for (const forbiddenFlag of [
          "--dangerously-bypass-approvals-and-sandbox",
          "--dangerously-bypass-hook-trust",
          "--dangerously-skip-permissions",
          "--allow-dangerously-skip-permissions",
        ]) {
          assert.match(
            reference,
            new RegExp(forbiddenFlag, "u"),
            `${referencePath}: missing forbidden flag ${forbiddenFlag}`,
          );
        }

        // An unsupported configuration falls back locally instead of improvising a weaker call.
        assert.match(reference, /[Ff]ail closed/u, referencePath);
        assert.match(reference, /cross-model-refuter-failed/u, referencePath);
        assert.match(
          reference,
          /[Ww]ithholding a recipe never blocks local delivery/u,
          referencePath,
        );
      },
    );
  });

  it("normalizes every observed bot login shape once", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-review",
        "references/automated-review.md",
      ),
      (referencePath) => {
        const reference = readMarkdownSection(
          referencePath,
          "Post-Pass-2 Ingestion",
        );

        // One strip rule covers every suffixed spelling the endpoints actually return.
        assert.match(
          reference,
          /[Ss]trip one trailing `\[bot\]` suffix first/u,
          referencePath,
        );
        for (const observedLogin of [
          "copilot-pull-request-reviewer",
          "chatgpt-codex-connector",
          "coderabbitai",
          "github-advanced-security",
        ]) {
          assert.match(
            reference,
            new RegExp(observedLogin, "u"),
            `${referencePath}: missing observed login ${observedLogin}`,
          );
        }

        // An unmapped author stays unknown rather than being guessed into a vendor.
        assert.match(
          reference,
          /author matching no row stays unknown/u,
          referencePath,
        );
        assert.match(
          reference,
          /[Nn]ever infer a vendor from a partial name/u,
          referencePath,
        );
      },
    );
  });

  it("states the setup trigger requirement as the signal the scorer accepts", () => {
    const setup = readProjectFile("workflow/setup/03-install-skills.md");

    // The trigger requirement accepts the statement form the scorer scores and two shipped skills use.
    assert.match(
      setup,
      /A trigger signal: either a `## When to Use` section or a `Use when \.\.\.` statement/u,
    );
    assert.doesNotMatch(setup, /Sections: When to Use,/u);

    // Both affected skills carry the statement form rather than a redundant heading.
    for (const skillName of ["goat-review", "goat-clarity"]) {
      assertForEachTarget(canonicalSkillPaths(skillName), (skillPath) => {
        const skill = readProjectFile(skillPath);
        assert.match(skill, /Use when /iu, `${skillName}: ${skillPath}`);
      });
    }
  });

  it("keeps automated-review conclusions hidden until both local passes finish", () => {
    const reviewSkillTargets = canonicalSkillPaths("goat-review");
    assertForEachTarget(reviewSkillTargets, (skillPath) => {
      const stepZero = readMarkdownSection(
        skillPath,
        "Step 0 - Scope, Size, Spec",
      );
      const diffReview = readMarkdownSection(
        skillPath,
        "Diff Review - Quick and Full",
      );
      const passOneIndex = diffReview.indexOf("### Pass 1 - Blind Suspicion");
      const passTwoIndex = diffReview.indexOf(
        "### Pass 2 - Grounded Verification",
      );
      const overlapIndex = diffReview.indexOf(
        "### Automated-Review Overlap (PR mode, after local findings)",
      );

      assert.ok(passOneIndex >= 0, `${skillPath}: missing local Pass 1`);
      assert.ok(
        passTwoIndex > passOneIndex,
        `${skillPath}: Pass 2 must follow Pass 1`,
      );
      assert.ok(
        overlapIndex > passTwoIndex,
        `${skillPath}: automated-review ingestion must follow both local passes`,
      );
      assert.match(
        stepZero,
        /Automated-review conclusions stay unread until both local passes finish/u,
        skillPath,
      );
      assert.doesNotMatch(
        stepZero,
        /--json\s+[^`\s]*(?:reviews|comments)/u,
        skillPath,
      );
      assert.doesNotMatch(stepZero, /gh api --paginate/u, skillPath);
    });

    const canonicalSkill = readProjectFile(
      "workflow/skills/goat-review/SKILL.md",
    );
    const canonicalOverlap = readProjectFile(
      "workflow/skills/goat-review/references/automated-review.md",
    );
    const overlapReferenceTargets = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-review/references/automated-review.md`,
    );

    assertForEachTarget(overlapReferenceTargets, (referencePath) => {
      const overlapGuidance = readProjectFile(referencePath);
      const localFindingsIndex = overlapGuidance.indexOf(
        "Record the complete local findings list before fetching automated-review conclusions.",
      );
      const inlineFetchIndex = overlapGuidance.indexOf("gh api --paginate");
      const briefIndex = overlapGuidance.indexOf("first 80 chars");
      const overlapTaggingIndex = overlapGuidance.indexOf(
        "## Post-Pass-2 Overlap Tagging",
      );

      assert.ok(
        localFindingsIndex >= 0,
        `${referencePath}: missing local-findings checkpoint`,
      );
      assert.ok(
        inlineFetchIndex > localFindingsIndex,
        `${referencePath}: bot comment bodies must follow the local findings checkpoint`,
      );
      assert.ok(
        briefIndex > inlineFetchIndex,
        `${referencePath}: bot comment briefs must be built only after ingestion`,
      );
      assert.ok(
        overlapTaggingIndex > briefIndex,
        `${referencePath}: overlap classification must follow conclusion ingestion`,
      );
      assert.doesNotMatch(overlapGuidance, /before Pass 1/u, referencePath);
    });

    // Every installed review copy must preserve the canonical order: finish local investigation before reading automated conclusions.
    for (const installedRoot of [
      ".claude/skills",
      ".agents/skills",
      ".github/skills",
    ]) {
      assert.equal(
        readProjectFile(`${installedRoot}/goat-review/SKILL.md`),
        canonicalSkill,
        `${installedRoot}/goat-review/SKILL.md`,
      );
      assert.equal(
        readProjectFile(
          `${installedRoot}/goat-review/references/automated-review.md`,
        ),
        canonicalOverlap,
        `${installedRoot}/goat-review/references/automated-review.md`,
      );
    }
  });

  it("requires execution for Spec Drift checked status and numeric pass=<N> in compact review examples", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const specDrift = readMarkdownSection(skillPath, "Spec Drift (opt-in)");
      assert.match(specDrift, /Run only when selected/u, skillPath);
      assert.match(
        specDrift,
        /Emit `Spec drift: checked M\[NN\]` only after running against a live milestone; `skipped` when unselected, `unavailable` without prerequisites/u,
        skillPath,
      );
      assert.doesNotMatch(
        specDrift,
        /For live milestones emit `Spec drift: checked M\[NN\]`, otherwise `unavailable`/u,
        skillPath,
      );
    });

    const canonicalExamples = readProjectFile(
      "workflow/skills/goat-review/references/examples.md",
    );
    const exampleTargets = [
      "workflow/skills/goat-review/references/examples.md",
      ".agents/skills/goat-review/references/examples.md",
      ".claude/skills/goat-review/references/examples.md",
      ".github/skills/goat-review/references/examples.md",
    ];
    assertForEachTarget(exampleTargets, (examplePath) => {
      const content = readProjectFile(examplePath);
      assert.equal(content, canonicalExamples, examplePath);
      assert.match(
        content,
        /Gate evidence: pass=<N>, changed-code=0, pre-existing=0, infrastructure=0, unresolved=0/u,
        examplePath,
      );
      assert.match(
        content,
        /distinct credited commands \(`pass=<N>`\)/u,
        examplePath,
      );
      assert.doesNotMatch(content, /pass=<commands>/u, examplePath);
    });
  });
});
