/**
 * Check the dispatcher and user-invoked workflows covered by the shared skill contracts.
 *
 * These contracts inspect canonical and installed guidance so supported agents apply the same mode and evidence rules.
 * Use them when changing workflow routing, behavior, or required output.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertForEachTarget,
  assertMatchesAll,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

// Users can finish goat-qa through six output variants, and each one must show what the agent disproved.
const GOAT_QA_FINAL_OUTPUT_VARIANT_COUNT = 6;

describe("skill hardening contracts: debug, qa, critique, security, dispatcher (1/2)", () => {
  it("keeps goat-debug bisect reporting-only until explicit approval", () => {
    // Example: a user asks for a regression diagnosis while unrelated edits remain open.
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /Bisect is never required for a reporting-only diagnosis/,
        skillPath,
      );
      assert.match(skillGuidance, /clean worktree/, skillPath);
      assert.match(skillGuidance, /known-good and known-bad refs/, skillPath);
      assert.match(
        skillGuidance,
        /deterministic, non-destructive predicate/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /explicit current-session approval/,
        skillPath,
      );
      assert.match(skillGuidance, /`git bisect reset`/, skillPath);
      assert.match(
        skillGuidance,
        /success, error, cancellation, or interruption/,
        skillPath,
      );

      // A governing freeze outranks bisect cleanup: resuming must not silently authorise a worktree write.
      assert.match(
        skillGuidance,
        /governing freeze leaves state unchanged/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /resumption alone does not release it/u,
        skillPath,
      );
      assert.doesNotMatch(
        skillGuidance,
        /on resumption, reset before any other repository work/u,
        skillPath,
      );
    });
  });

  it("keeps goat-debug lifecycle gates explicit and conditional", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);

      assert.match(
        skillGuidance,
        /If a Quick diagnosis leads to a fix request, promote to Full at the D2 gate; do not skip either approval\./u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Full diagnosis-only may stop at D2/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Approval to write D3 authorizes planning only, not implementation\./u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Present the fix plan, then pause.*Implement only after explicit approval/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /### D4 - Post-Fix Verification \(approved implementation\)/u,
        skillPath,
      );
      const intake = readMarkdownSection(skillPath, "Step 0 - Choose Depth");
      // goat-qa owns verifying a fix that is already applied, so intake must hand it off instead of opening D4.
      assert.match(
        intake,
        /Already-applied fix:[\s\S]*load `\/goat-qa`[\s\S]*Fix Replay/u,
        skillPath,
      );
      assert.match(intake, /run no D1-D4 here/u, skillPath);
      assert.doesNotMatch(intake, /directly to D4/u, skillPath);
      // A fix this skill planned keeps its D4 cleanup check even when a later session asks for the verification.
      assert.match(
        intake,
        /a fix implemented from this skill's approved D3 plan is verified at D4/u,
        skillPath,
      );
      // A symptom-only report must not stall on answers the project can supply.
      assert.match(
        intake,
        /A symptom is enough to start\.[^\n]*already tried with its outcome\.[^\n]*keep investigating/u,
        skillPath,
      );
      assert.match(
        intake,
        /Valid explicit depth wins within governing policy/u,
        skillPath,
      );
      assert.match(
        intake,
        /Full risk\/scope triggers override Quick defaults/u,
        skillPath,
      );
      assert.match(
        intake,
        /Quick[\s\S]*bounded[\s\S]*Full[\s\S]*component boundaries/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Missing or unsafe original proof: UNVERIFIED; human-owned: HUMAN-PENDING with owner/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Remaining symptom: return to D1; no new patch authority/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Passing verification does not prove root cause/u,
        skillPath,
      );
      assert.doesNotMatch(
        skillGuidance,
        /\*\*Full path:\*\* run D1.D1\.5.D2.D3.D4/u,
        `${skillPath}: Full must be gated rather than a linear phase list`,
      );
    });
  });

  it("requires a hit or miss for every goat-debug footgun retrieval", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const retrievalLines = readProjectFile(skillPath)
        .split(/\r?\n/u)
        .filter((line) => line.includes("Footgun retrieval:"));

      // One definition: a second copy in the output template could drift from it.
      assert.equal(retrievalLines.length, 1, skillPath);
      assert.match(
        retrievalLines[0] ?? "",
        /hit.*miss.*index-stale/u,
        skillPath,
      );
      assert.doesNotMatch(retrievalLines[0] ?? "", /\bskip\b/u, skillPath);
    });
  });

  // The debug closure step must require cleanup and the original reproduction before an agent declares the reported bug fixed.

  it("closes goat-debug only on the original reproduction with diagnostics cleaned", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);

      assert.match(
        skillGuidance,
        /Rerun the \*\*original, unminimized reproduction\*\* from D2/u,
        skillPath,
      );
      assert.match(skillGuidance, /a minimised case proves less/u, skillPath);
      assert.match(
        skillGuidance,
        /Do not close while any approved diagnostic mutation from D1 remains uncleaned/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /user-owned diagnostics are never removed without permission/u,
        skillPath,
      );
      const reduction = skillGuidance.slice(
        skillGuidance.indexOf("### D1.5 - Minimise"),
        skillGuidance.indexOf("### D2 - Diagnosis"),
      );
      assert.match(
        reduction,
        /Before reducing, preserve the original[\s\S]*beside the reduced case/u,
        skillPath,
      );
      const closure = skillGuidance.slice(
        skillGuidance.indexOf("### D4 - Post-Fix Verification"),
      );
      assert.match(
        closure,
        /First complete approved diagnostic cleanup[\s\S]*confirm the intended source\/configuration state[\s\S]*Rerun the \*\*original, unminimized reproduction\*\*/u,
        skillPath,
      );
      assert.match(
        closure,
        /adjacent checks at the changed causal boundary/u,
        skillPath,
      );
      assert.match(
        closure,
        /For a regression test added with the fix,[^\n]*deployment\.md[^\n]*observed failure on pre-fix code and the pass with the fix restored[^\n]*If the failing run is missing, say so/u,
        skillPath,
      );
    });
  });

  it("separates symptom reproduction from goat-debug causal confidence", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);

      assert.match(
        skillGuidance,
        /Symptom reproduction is not root-cause proof\./u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /HIGH requires a traced mechanism plus a distinguishing counterfactual or intervention, or deterministic proof that entails the symptom\./u,
        skillPath,
      );
      assert.match(skillGuidance, /Causation/u, skillPath);
      assert.match(skillGuidance, /Necessity/u, skillPath);
      assert.match(skillGuidance, /Sufficiency/u, skillPath);
      assert.doesNotMatch(skillGuidance, /HIGH = reproduced/u, skillPath);

      // A surviving symptom disproves necessity; calling that insufficiency conflates the two independent properties.
      assert.match(skillGuidance, /not necessary/u, skillPath);
      assert.doesNotMatch(
        skillGuidance,
        /the cause is insufficient or incomplete/u,
        skillPath,
      );

      // ADR-009 keeps 5-Whys in D2; the root states its rule: a named trigger selects the chain, which stops where cited evidence stops.
      assert.match(
        skillGuidance,
        /high-stakes diagnoses \(production availability, persistent-data loss, or a security boundary at risk\)/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /the chain ends where cited evidence ends/u,
        skillPath,
      );
    });
  });

  it("applies repository authority to goat-debug diagnostic mutations", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);

      assert.match(
        skillGuidance,
        /Read-only observation may proceed within repository rules/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /source, configuration, local state, network, production, or sensitive data/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /target, expected signal, affected state, rollback, and a cleanup marker/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /wait for explicit current-session approval/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Incomplete cleanup blocks a fixed claim/u,
        skillPath,
      );
      // Two of three trial agents skipped the supplied `npm test` because it appended to a log, so the permission must be explicit.
      // Naming a command permits one run with its network and keys, never repeated runs or changes to existing data.
      assert.match(
        skillGuidance,
        /Check side effects first\. Run existing tests and supplied reproductions in place only when writes stay within disposable test output\./u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Ask before slow, networked or credentialed runs, except one disclosed run of a command the user named\. Always ask if existing data could change or effects are unclear\./u,
        skillPath,
      );
      // Without this exception, the network entry in the stricter list would contradict the permission above.
      assert.match(
        skillGuidance,
        /Apart from the named command's network\/credential use, experiments affecting source, configuration, local state, network, production, or sensitive data follow the stricter approval boundary/u,
        skillPath,
      );
    });

    // One of those agents searched this table for the approval rule before choosing a disposable copy.
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      (referencePath) => {
        const techniques = readProjectFile(referencePath);
        assert.match(
          techniques,
          /\| Safe local execution \| existing tests and supplied reproductions with only disposable output[^\n]*Ask before slow, networked or credentialed runs, except one disclosed run of a command the user named\. Always ask if existing data could change or effects are unclear\./u,
          referencePath,
        );
        assert.match(
          techniques,
          /may run once with network or credential use if you say so; ask before repeating it\. Production actions and data changes still need approval\./u,
          referencePath,
        );
      },
    );
  });

  it("checks whether a recent change introduced a goat-debug fault", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const diagnoseMode = readMarkdownSection(skillPath, "Diagnose Mode");
      const historyIndex = diagnoseMode.indexOf(
        "Check the affected files for uncommitted changes and recent commits",
      );
      assert.ok(historyIndex !== -1, `${skillPath}: history check missing`);
      assert.ok(
        historyIndex < diagnoseMode.indexOf("Write 2-3 hypotheses"),
        `${skillPath}: history must inform the hypotheses`,
      );
    });
  });

  it("keeps goat-debug evidence states honest without burdening Investigate", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      const investigateMode = readMarkdownSection(
        skillPath,
        "Investigate Mode",
      );

      // Debug guidance must distinguish observed facts, inferences, unverified claims, and evidence awaiting human action.
      for (const evidenceState of [
        "OBSERVED",
        "INFERRED",
        "UNVERIFIED",
        "HUMAN-PENDING",
      ]) {
        assert.match(skillGuidance, new RegExp(evidenceState), skillPath);
      }
      assert.match(
        skillGuidance,
        /Omit D3, D4, and UI sections when they are not applicable\./u,
        skillPath,
      );
      assert.match(
        investigateMode,
        /Investigate mode does not require reproduction, bug hypotheses, minimisation, or causal proof\./u,
        skillPath,
      );
    });
  });

  // A code tour can use Investigate without a bug report; diagnosis-only requirements must stay outside that path.
  it("scopes goat-debug diagnosis requirements away from Investigate mode", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const boundaryCommands = readMarkdownSection(
        skillPath,
        "Boundary Commands",
      );
      const constraints = readMarkdownSection(skillPath, "Constraints");

      assert.match(
        boundaryCommands,
        /\*\*ALWAYS in Diagnose mode:\*\* Trace the live path, test competing hypothesis categories, and state the reproduction and evidence limits\./u,
        skillPath,
      );
      assert.match(
        constraints,
        /In Diagnose mode, write hypotheses after the initial read of the primary file/u,
        skillPath,
      );
      assert.match(
        constraints,
        /In Diagnose mode, include at least 2 hypothesis categories/u,
        skillPath,
      );
      assert.match(
        constraints,
        /In Diagnose mode, run D1\.5 reduction before D2 or evidence a minimal, not-applicable, or unsafe disposition/u,
        skillPath,
      );
      assert.doesNotMatch(
        boundaryCommands,
        /\*\*ALWAYS:\*\* Trace the live path, test competing hypothesis categories/u,
        skillPath,
      );
      assert.doesNotMatch(
        constraints,
        /^- (?:Write hypotheses|Include at least 2 hypothesis categories|Run D1\.5 reduction)/mu,
        skillPath,
      );
    });
  });

  it("keeps goat-debug ADJUSTED disposition countable in its root output", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /mark each: CONFIRMED \/ ADJUSTED \/ ELIMINATED \/ UNRESOLVED/u,
        skillPath,
      );
      // UNRESOLVED includes untested and inconclusive hypotheses, so assessed totals cannot determine executed-check counts.
      assert.match(
        skillGuidance,
        /Hypotheses assessed:\*\* count, split as CONFIRMED \/ ADJUSTED \/ ELIMINATED \/ UNRESOLVED/u,
        skillPath,
      );
      assert.match(skillGuidance, /Checks executed:\*\* count/u, skillPath);
      assert.doesNotMatch(
        skillGuidance,
        /Hypotheses tested:\*\* count/u,
        skillPath,
      );
      // A human-owned check needs its name and owner, not only a count.
      assert.match(
        skillGuidance,
        /HUMAN-PENDING: each human-owned check with its owner or role/u,
        skillPath,
      );
    });
  });

  it("loads one manifest-owned goat-debug diagnostic reference", () => {
    const manifest = JSON.parse(readProjectFile("workflow/manifest.json")) as {
      skills?: { references?: Record<string, string[]> };
    };
    assert.deepEqual(manifest.skills?.references?.["goat-debug"], [
      "references/diagnostic-techniques.md",
    ]);

    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      assert.match(
        readProjectFile(skillPath),
        /`references\/diagnostic-techniques\.md`/u,
        skillPath,
      );
      // The exclusive loading route names every diagnosis technique the reference owns.
      assert.match(
        readProjectFile(skillPath),
        /only for ranking-matrix detail, mutation classification, reduction-method selection, causal-distinction detail, or worked diagnosis/u,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      (referencePath) => {
        const referenceGuidance = readProjectFile(referencePath);
        assert.match(
          referenceGuidance,
          /Illustrative scenario - input\/output shape only; never evidence/u,
          referencePath,
        );
        // goat-qa owns fix verification, so a report template here would give an applied fix a second route.
        assert.doesNotMatch(
          referenceGuidance,
          /Existing-Fix Verification Report/u,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /## Hypothesis Ranking Matrix/u,
          referencePath,
        );
        // The discovery pointer must name reduction so the D1.5 route is visible before the body is read.
        assert.match(
          referenceGuidance,
          /^description: ".*reduction-method.*"$/mu,
          referencePath,
        );
      },
    );
  });

  it("selects goat-debug reduction by failure shape instead of universal binary search", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      assert.doesNotMatch(
        readProjectFile(skillPath),
        /Binary-search each variable/u,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      (referencePath) => {
        const referenceGuidance = readProjectFile(referencePath);
        assert.match(
          referenceGuidance,
          /Choose the reduction method that preserves the property required for the failure\./u,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /Deterministic unordered input/u,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /Ordered or stateful sequence/u,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /Interacting conditions/u,
          referencePath,
        );
      },
    );
  });

  it("uses decision signal rather than a fixed goat-debug read count", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.doesNotMatch(
        skillGuidance,
        /Can't reproduce after 5 file reads/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /If repeated reads or experiments produce no new decision signal, checkpoint: state what was checked, which hypotheses remain, and the next distinguishing evidence needed\./u,
        skillPath,
      );
    });
  });

  // Ranking decides which hypotheses to test first, so it must appear before tracing rather than after minimisation.
  it("ranks goat-debug hypotheses before expensive tracing", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const diagnoseMode = readMarkdownSection(skillPath, "Diagnose Mode");
      const rankingIndex = diagnoseMode.indexOf("**Hypothesis ranking:**");
      const tracingIndex = diagnoseMode.indexOf("After tracing, mark each");
      assert.ok(rankingIndex !== -1, `${skillPath}: ranking rule missing`);
      assert.ok(tracingIndex !== -1, `${skillPath}: tracing rule missing`);
      assert.ok(
        rankingIndex < tracingIndex,
        `${skillPath}: ranking must precede tracing`,
      );
      assert.match(
        diagnoseMode,
        /\*\*Hypothesis ranking:\*\* Before expensive tracing, reduction, or experiments/u,
        skillPath,
      );
      assert.match(
        diagnoseMode,
        /re-rank whenever evidence changes/u,
        skillPath,
      );
      assert.match(
        diagnoseMode,
        /cheapest authorized distinguishing check, or cite deterministic proof/u,
        skillPath,
      );
      assert.doesNotMatch(
        diagnoseMode,
        /After minimisation, rank surviving hypotheses/u,
        skillPath,
      );
    });
  });

  it("does not eliminate intermittent goat-debug hypotheses after one pass", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      (referencePath) => {
        const referenceGuidance = readProjectFile(referencePath);
        assert.match(
          referenceGuidance,
          /A single passing run cannot eliminate an intermittent hypothesis\./u,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /Record runs and failures only when intermittency is decision-relevant/u,
          referencePath,
        );
      },
    );
  });

  it("preserves the triggering workload during goat-debug performance reduction", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-debug",
        "references/diagnostic-techniques.md",
      ),
      (referencePath) => {
        const referenceGuidance = readProjectFile(referencePath);
        assert.match(
          referenceGuidance,
          /preserve the triggering workload/iu,
          referencePath,
        );
        assert.match(
          referenceGuidance,
          /comparable environment and repeated measurements/u,
          referencePath,
        );
        assert.doesNotMatch(
          referenceGuidance,
          /always run exactly \d+|universal failure-rate threshold/iu,
          referencePath,
        );
      },
    );
  });

  it("requires goat-qa Standard-mode gap output to include Verification Integrity", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /Headless runs get the full Phase 2 report/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /`confirm`[\s\S]+`kill as false positive`[\s\S]+`keep with named missing evidence`/u,
        skillPath,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-qa", "references/output-templates.md"),
      (referencePath) => {
        const outputTemplates = readProjectFile(referencePath);
        assert.match(
          outputTemplates,
          /Intent spec: \[PR\/issue\/test plan URL or `no-intent-spec`\]/,
          referencePath,
        );
        assert.equal(
          outputTemplates.match(/^## Refuted Candidates$/gmu)?.length,
          GOAT_QA_FINAL_OUTPUT_VARIANT_COUNT,
          referencePath,
        );
        assert.match(outputTemplates, /Evidence limit:/, referencePath);
        // Learning entries and findings cite text that survives edits, so killed claims do too (ADR-024).
        assert.equal(
          outputTemplates.match(
            /^\| Claim \| Why Excluded \| File \| Semantic Anchor \|/gmu,
          )?.length,
          GOAT_QA_FINAL_OUTPUT_VARIANT_COUNT,
          referencePath,
        );
      },
    );
  });

  it("loads goat-qa output templates progressively from canonical references", () => {
    assertForEachTarget([CANONICAL_SKILL_ROOT], (skillRoot) => {
      const skillPath = `${skillRoot}/goat-qa/SKILL.md`;
      const referencePath = `${skillRoot}/goat-qa/references/output-templates.md`;
      const outputTemplates = readProjectFile(referencePath);

      assert.match(
        readMarkdownSection(skillPath, "Output Format"),
        /After analysis, read `references\/output-templates\.md`/,
        skillPath,
      );
      assert.match(
        readMarkdownSection(skillPath, "Audit Mode"),
        /Audit post-gate template in `references\/output-templates\.md`/u,
        skillPath,
      );
      assert.match(
        outputTemplates,
        /### Standard mode - Phase 2 output/,
        referencePath,
      );
      assert.match(outputTemplates, /### Audit post-gate plan/, referencePath);
    });

    const manifest = JSON.parse(readProjectFile("workflow/manifest.json")) as {
      skills: { references: Record<string, string[]> };
    };
    assert.deepStrictEqual(manifest.skills.references["goat-qa"], [
      "references/output-templates.md",
      "references/execution.md",
      "references/manual-testing.md",
      "references/scenario-files.md",
    ]);
  });

  it("gives goat-qa Regression Guard users a mode-specific intake checkpoint", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      assert.match(
        intake,
        /CHECKPOINT:[^\n]+Regression Guard:[^\n]+Mapping \[N\] invariants against \[prior fix evidence \/ unavailable evidence\]/u,
        skillPath,
      );
    });
  });

  it("keeps optional machine findings distinct from goat-qa Markdown output", () => {
    assertForEachTarget(
      [
        "workflow/skills/playbooks/skill-quality-testing/adversarial-framing.md",
        ".goat-flow/skill-docs/skill-quality-testing/adversarial-framing.md",
      ],
      (referencePath) => {
        const guidance = readProjectFile(referencePath);
        assert.match(
          guidance,
          /Use this optional schema only when a real downstream consumer requires machine-readable findings/,
          referencePath,
        );
        assert.match(
          guidance,
          /`\/goat-qa` skill \| Human-readable gap tables; not an implementation of the optional JSON schema/,
          referencePath,
        );
      },
    );
  });

  it("routes goat-qa by evidence scope before generic gap vocabulary", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      const recentChangeRoute =
        /Explicit diff, PR, branch, changed-file, or recent-change scope[^\n]+Standard mode[^\n]+even when[^\n]+"audit", "coverage", or "gaps"/u;
      const areaAuditRoute =
        /Explicit codebase area, directory, module, or risk-class coverage audit with no recent-change scope[^\n]+Audit mode/u;

      assert.match(intake, recentChangeRoute, skillPath);
      assert.match(intake, areaAuditRoute, skillPath);
      assert.match(
        intake,
        /Bare "audit", "coverage", or "gaps" with no change or area scope[^\n]+ask whether the user means recent-change Standard or no-diff area Audit/u,
        skillPath,
      );
      assert.match(
        intake,
        /Scope semantics outrank dispatcher depth/u,
        skillPath,
      );
      assert.doesNotMatch(
        intake,
        /"audit"\/"coverage"\/"gaps" → Audit mode/u,
        skillPath,
      );
      assert.ok(
        intake.search(recentChangeRoute) < intake.search(areaAuditRoute),
        `${skillPath}: recent-change routing must precede no-diff area routing`,
      );
    });
  });
  // A user receiving no findings still needs the same assessment and coverage evidence as a user receiving a list of defects.
  it("gives goat-critique one result envelope for clean and non-clean returns", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-critique",
        "references/sub-agent-directives.md",
      ),
      (referencePath) => {
        const directives = readProjectFile(referencePath);
        assertMatchesAll(
          directives,
          [
            /same envelope/iu,
            /empty finding list/iu,
            /Agent identity:/u,
            /Coverage ledger:/u,
            /Lens dispositions:/u,
            /bands rate the reviewed artifact, not the critic/iu,
            /STRONG:\*\*[^\n]*no supported material defect/iu,
            /ADEQUATE:\*\*[^\n]*bounded corrections/iu,
            /WEAK:\*\*[^\n]*substantial rework/iu,
            /FLAWED:\*\*[^\n]*invalidates[^\n]*intended outcome/iu,
            /Critic coverage gaps[^\n]*never become artifact defects/iu,
          ],
          referencePath,
        );
        assert.doesNotMatch(
          directives,
          /returns this schema instead of findings/iu,
          referencePath,
        );
      },
    );
  });
});
