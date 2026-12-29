/**
 * Check the guidance shared by goat-flow skills, including preambles, conventions, and writing playbooks.
 *
 * These contracts inspect canonical and installed copies so supported agents receive consistent instructions.
 * Use them when changing shared guidance, reference ownership, or installation parity.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertForEachTarget,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
} from "./skill-hardening.helpers.js";

describe("skill hardening contracts: shared surfaces (1/3)", () => {
  it("keeps canonical skill boundaries explicit and route-focused", () => {
    const canonicalSkills = [
      "goat",
      "goat-debug",
      "goat-plan",
      "goat-review",
      "goat-critique",
      "goat-security",
      "goat-qa",
      "goat-clarity",
    ];

    assertForEachTarget(canonicalSkills, (skillName) => {
      assertForEachTarget(canonicalSkillPaths(skillName), (skillPath) => {
        const boundaryCommands = readMarkdownSection(
          skillPath,
          "Boundary Commands",
        );
        assert.match(boundaryCommands, /\*\*NEVER:\*\*/, skillPath);
        assert.match(
          boundaryCommands,
          /\*\*ALWAYS(?: in Diagnose mode)?:\*\*/u,
          skillPath,
        );
        assert.match(boundaryCommands, /\*\*DEFER TO:\*\*/, skillPath);
      });
    });
  });

  it("enrolls goat-clarity in canonical registry and release owners", () => {
    // Every release owner must expose goat-clarity so users can discover the same canonical skill.
    for (const ownerPath of [
      "workflow/manifest.json",
      ".goat-flow/config.yaml",
      "scripts/check-versions.mjs",
      ".github/workflows/context-validation.yml",
    ]) {
      assert.match(readProjectFile(ownerPath), /goat-clarity/u, ownerPath);
    }
  });

  it("keeps the shared skill-document index identical after installation", () => {
    assert.equal(
      readProjectFile(".goat-flow/skill-docs/README.md"),
      readProjectFile("workflow/skills/reference/README.md"),
    );
  });

  it("includes goat-clarity in every setup inventory", () => {
    // Each setup surface must offer goat-clarity wherever a user chooses or reviews installed skills.
    for (const ownerPath of [
      "workflow/setup/01-system-overview.md",
      "workflow/setup/03-install-skills.md",
      "src/dashboard/views/setup.html",
    ]) {
      assert.match(readProjectFile(ownerPath), /goat-clarity/u, ownerPath);
    }
  });

  it("carries explicit build intent through planning into ordinary ACT", () => {
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      const routeMap = readMarkdownSection(skillPath, "Route Map");
      const constraints = readMarkdownSection(skillPath, "Constraints");

      assert.match(
        routeMap,
        /Plan\/design or non-trivial build\/change[^\n]+return-to-implement[^\n]+plan\/design stops after planning/u,
        skillPath,
      );
      assert.match(
        constraints,
        /return-to-implement` preserves build authorization, but Ask First boundaries still gate/u,
        skillPath,
      );
    });

    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const delivery = readMarkdownSection(
        skillPath,
        "Phase 2 - Deliver Milestones",
      );

      assert.match(delivery, /\*\*Post-plan return:\*\*/u, skillPath);
      assert.match(delivery, /After Phase 2 finishes/u, skillPath);
      assert.match(delivery, /return-to-implement/u, skillPath);
      assert.match(
        delivery,
        /hands ordinary ACT the existing build authorization/u,
        skillPath,
      );
      assert.match(delivery, /new Ask First boundaries still gate/u, skillPath);
      assert.match(delivery, /Plan-only stops/u, skillPath);
    });

    const publicGuidance = readProjectFile("docs/skills.md");
    assert.match(publicGuidance, /return-to-implement/u);
    assert.match(publicGuidance, /ordinary ACT implementation/u);
    assert.match(publicGuidance, /new Ask First boundaries still gate/u);

    const implementationDecision = readProjectFile(
      ".goat-flow/learning-loop/decisions/ADR-005-no-implementation-skill.md",
    );
    assert.match(implementationDecision, /return-to-implement/u);
    assert.match(
      implementationDecision,
      /authorized build\/change work to ordinary ACT/u,
    );
    assert.match(implementationDecision, /Ask First boundaries still gate/u);
    assert.doesNotMatch(
      implementationDecision,
      /invoke the implementation directly after planning/u,
    );
  });

  it("forces Full depth for one material-risk class regardless of size", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const scope = readMarkdownSection(
        skillPath,
        "Step 0 - Scope, Size, Spec",
      );
      assert.match(scope, /material-risk override[^\n]+Full/iu, skillPath);
      assert.match(scope, /risk-depth-declined[^\n]+PARTIAL/u, skillPath);
    });

    assertForEachTarget(
      canonicalSkillReferencePaths("goat-review", "references/examples.md"),
      (referencePath) => {
        const reference = readMarkdownSection(
          referencePath,
          "Scope, Gates, and Frozen Bundle Procedure",
        );
        assert.match(reference, /### Material-Risk Override/u, referencePath);
        assert.match(
          reference,
          /One matching class selects Full regardless of size/u,
          referencePath,
        );
        // Every user-visible material-risk class must select Full review depth, regardless of diff size.
        for (const riskClass of [
          "Security or trust boundary",
          "Migration or persistence",
          "Public contract",
          "Concurrency or state transition",
          "Hook, CI, or verification",
        ]) {
          assert.match(reference, new RegExp(riskClass, "u"), referencePath);
        }
        assert.match(
          reference,
          /Quick request[\s\S]{0,180}risk-depth-declined[\s\S]{0,120}PARTIAL/u,
          referencePath,
        );
      },
    );
  });

  it("classifies gate evidence without inventing changed-code causality", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const scope = readMarkdownSection(
        skillPath,
        "Step 0 - Scope, Size, Spec",
      );
      const integrity = readMarkdownSection(
        skillPath,
        "Review Integrity (confidence signal)",
      );
      const output = readMarkdownSection(skillPath, "Output Format");
      assert.match(
        scope,
        /changed-code[^\n]+pre-existing[^\n]+infrastructure[^\n]+unresolved/u,
        skillPath,
      );
      assert.match(scope, /only host-proven changed-code/iu, skillPath);
      assert.match(integrity, /\*\*Gate evidence:\*\*/u, skillPath);
      assert.match(integrity, /gate-evidence-incomplete/u, skillPath);
      assert.match(output, /Gate evidence:/u, skillPath);
    });

    assertForEachTarget(
      canonicalSkillReferencePaths("goat-review", "references/examples.md"),
      (referencePath) => {
        const reference = readMarkdownSection(
          referencePath,
          "Scope, Gates, and Frozen Bundle Procedure",
        );
        assert.match(
          reference,
          /### Gate Evidence Classification/u,
          referencePath,
        );
        assert.match(
          reference,
          /Passing tests and checks are positive evidence/u,
          referencePath,
        );
        assert.match(
          reference,
          /changed-code[^\n]+host[^\n]+changed anchor/iu,
          referencePath,
        );
        assert.match(
          reference,
          /pre-existing[^\n]+base or unchanged authority/iu,
          referencePath,
        );
        assert.match(
          reference,
          /infrastructure[^\n]+never a code finding/iu,
          referencePath,
        );
        assert.match(
          reference,
          /unresolved[^\n]+causality remains unproven/iu,
          referencePath,
        );
      },
    );
  });

  it("teaches compact clean output and provenance without real-incident claims", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-review", "references/examples.md"),
      (referencePath) => {
        const examples = readMarkdownSection(
          referencePath,
          "Conditional Output and Provenance Shapes",
        );
        assert.match(
          examples,
          /Illustrative scenario[^\n]+never evidence/iu,
          referencePath,
        );
        assert.match(examples, /Clean review compact surface/u, referencePath);
        assert.match(
          examples,
          /Scope:[^\n]+chunking=<no\|accepted>/u,
          referencePath,
        );
        assert.match(
          examples,
          /More than five surfaced findings/u,
          referencePath,
        );
        assert.match(
          examples,
          /Automated findings the local review missed/u,
          referencePath,
        );
        assert.match(
          examples,
          /Local findings every bot missed/u,
          referencePath,
        );
        assert.match(examples, /bot-only-locally-verified/u, referencePath);
        assert.match(examples, /disputed-match/u, referencePath);
      },
    );
  });

  it("defines two evidence-producing area audit passes", () => {
    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const areaAudit = readMarkdownSection(skillPath, "Area Audit (Full)");
      const passOneIndex = areaAudit.indexOf(
        "### Area Pass 1 - Inventory and Risk Hypotheses",
      );
      const passTwoIndex = areaAudit.indexOf(
        "### Area Pass 2 - Implementation and Consumer Verification",
      );

      assert.ok(passOneIndex >= 0, `${skillPath}: missing Area Pass 1`);
      assert.ok(
        passTwoIndex > passOneIndex,
        `${skillPath}: Area Pass 2 must follow Area Pass 1`,
      );
      assert.match(
        areaAudit,
        /inventory responsibilities, interfaces, trust\/state boundaries, and critical paths without using recent diff as scope/u,
        skillPath,
      );
      assert.match(
        areaAudit,
        /Record raw suspicions with `file \+ semantic anchor`; do not resolve them/u,
        skillPath,
      );
      assert.match(
        areaAudit,
        /Open implementation, tests, and consumers/u,
        skillPath,
      );
      assert.match(
        areaAudit,
        /Mark each suspicion `CONFIRMED`, `ADJUSTED`, `REFUTED`, or `UNRESOLVED` and retain the Refutation Ledger/u,
        skillPath,
      );
    });
  });

  it("requires minimum evidence and rejects false proof for every claim type", () => {
    // Users may request counts, accept check results, or compare timings; every installed preamble must demand evidence that fits each claim.
    for (const preamblePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const evidenceStandard = readMarkdownSection(
        preamblePath,
        "Evidence Standard",
      );
      const proofGate = readMarkdownSection(preamblePath, "Proof Gate");

      assert.match(
        evidenceStandard,
        /exact, untruncated command.*raw total/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /Truncated output, sampled scopes, and totals inferred/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /exact zero-result search.*exact region/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /Subagent negatives, broad-pattern hits, truncated output/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /foreground.*process exit code.*per-check result row/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /clean exit paired with any failing row/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /RUNTIME.*falsifiable hypothesis.*declared cache state/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /5\+ iterations.*median plus spread.*byte-identical correctness/iu,
        preamblePath,
      );
      assert.match(
        evidenceStandard,
        /One timing, undeclared or mixed cache states, a mean without spread, and timings from changed outputs/iu,
        preamblePath,
      );
      assert.match(
        proofGate,
        /all output, the process exit code, and every parsed result row/iu,
        preamblePath,
      );
    }
  });

  it("records the current ceremony contract in ADR-006", () => {
    const decision = readProjectFile(
      ".goat-flow/learning-loop/decisions/ADR-006-autonomous-skill-mode.md",
    );

    assert.match(decision, /\*\*Status:\*\* Accepted\n/u);
    assert.doesNotMatch(decision, /\*\*Status:\*\* Accepted \(partial\)/u);
    assert.match(decision, /Complexity controls pre-invocation routing/u);
    assert.match(
      decision,
      /Once a skill is invoked, complexity MUST NOT skip that skill's required phases or verification gates/u,
    );
    assert.match(decision, /Sub-agent gate conversion remains accepted/u);
    assert.match(decision, /## Superseded Portion/u);
  });

  it("names only real safety-critical sub-agent gates", () => {
    // Delegation must preserve the approvals that authorize consequential actions.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const conventions = readProjectFile(conventionsPath);
      // D3 carries its own implementation approval, so naming only the D2 handoff leaves the second gate convertible.
      assert.match(
        conventions,
        /goat-debug D2→D3 "human decides before fixing"/,
        conventionsPath,
      );
      assert.match(conventions, /D3 implementation approval/u, conventionsPath);
      // Mutation approvals are worded as explicit current-session approval, not BLOCKING GATE, so state they never convert.
      assert.match(
        conventions,
        /are not gate conversions and never downgrade/u,
        conventionsPath,
      );
      assert.match(
        conventions,
        /goat-clarity Scope v2 approval gate MUST remain blocking even in sub-agent mode/u,
        conventionsPath,
      );
      assert.doesNotMatch(
        conventions,
        /goat-security final report/,
        conventionsPath,
      );
    }
  });

  it("assigns learning-loop retrieval to exactly one route owner", () => {
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      const routingFlow = readMarkdownSection(skillPath, "How It Works");
      assert.match(
        routingFlow,
        /Routed skills own learning-loop retrieval; do not pre-read their learning-loop indexes in the dispatcher/u,
        skillPath,
      );
      assert.match(
        routingFlow,
        /Direct execution only: run the shared preamble's INDEX-first retrieval before emitting the Route Snapshot/u,
        skillPath,
      );
      assert.doesNotMatch(
        routingFlow,
        /Footgun matches: grep/u,
        `${skillPath}: dispatcher must not duplicate the routed skill's Step 0 retrieval`,
      );
    });
  });

  it("assigns the first browser observation to the debug skill", () => {
    const browserRoute =
      /\| Browser-visible issue \| `\/goat-debug` gathers browser evidence first/u;
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      assert.match(
        readMarkdownSection(skillPath, "Route Map"),
        browserRoute,
        skillPath,
      );
    });
    assert.match(readProjectFile("docs/skills.md"), browserRoute);

    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const diagnose = readMarkdownSection(skillPath, "Diagnose Mode");
      const observationIndex = diagnose.indexOf(
        "Use the browser playbook to observe the symptom before forming hypotheses.",
      );
      const hypothesesIndex = diagnose.indexOf("Write 2-3 hypotheses");
      assert.ok(
        observationIndex >= 0 && observationIndex < hypothesesIndex,
        skillPath,
      );
    });
  });

  it("records routing depth and direct-execution learnings in the Route Snapshot", () => {
    assertForEachTarget(canonicalSkillPaths("goat"), (skillPath) => {
      const routingFlow = readMarkdownSection(skillPath, "How It Works");
      assert.match(
        routingFlow,
        /Depth: <user request \| destination Step 0 \| not applicable>/u,
        skillPath,
      );
      assert.match(
        routingFlow,
        /Only user-requested depth is forwarded/u,
        skillPath,
      );
      assert.match(
        routingFlow,
        /otherwise destination Step 0 selects/u,
        skillPath,
      );
      assert.match(routingFlow, /Markers are not depth arguments/u, skillPath);
      assert.match(
        routingFlow,
        /Direct: not applicable; quality: no Route Snapshot/u,
        skillPath,
      );
      assert.match(
        routingFlow,
        /Relevant prior learnings: <direct route: matches \| none \| retrieval miss; routed skill: omit>/u,
        skillPath,
      );
      assert.match(
        routingFlow,
        /Only direct-execution snapshots include the retrieval result/u,
        skillPath,
      );
    });
  });

  it("keeps shared depth guidance subordinate to destination intake", () => {
    for (const path of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const depth = readMarkdownSection(path, "Depth Choice");
      assert.match(
        depth,
        /Destination Step 0 selects unspecified depth/u,
        path,
      );
      assert.match(
        depth,
        /explicit user requests remain subject to destination rules/u,
        path,
      );
      assert.doesNotMatch(depth, /Dispatcher-selected depth/u, path);
    }
  });

  it("keeps public skill workflows aligned with the installed control flow", () => {
    const debugDocumentation = readMarkdownSection(
      "docs/skills.md",
      "/goat-debug",
    );
    assert.match(
      debugDocumentation,
      /I1 -->\|"CHECKPOINT"\| I2/u,
      "explicitly scoped investigation must not be documented as a blocking gate",
    );
    assert.match(
      debugDocumentation,
      /explicit goal and scope continue without waiting/u,
    );
    assert.doesNotMatch(debugDocumentation, /I1 -->\|"BLOCKING GATE"\| I2/u);
    // Verifying a fix that is already applied is documented as goat-qa's job, so the diagram has no intake edge into D4.
    assert.doesNotMatch(debugDocumentation, /S0 -->\|"Existing fix"\| D4/u);
    assert.match(
      debugDocumentation,
      /verify a fix that is already applied goes to `\/goat-qa`/u,
    );
    assert.match(debugDocumentation, /D3 -->\|"BLOCKING GATE"\| Implement/u);
    assert.match(debugDocumentation, /Implement --> D4/u);
    assert.match(
      debugDocumentation,
      /cleanup first[\s\S]*intended state[\s\S]*original reproduction/u,
    );
    assert.doesNotMatch(debugDocumentation, /D3 -->\|"BLOCKING GATE"\| D4/u);
    // A visual bug is observed first, and both branches read the primary file before forming hypotheses.
    assert.match(
      debugDocumentation,
      /D1\{[^\n]*UI bug\?"\} -->\|Yes\| Browser\["Observe the symptom/u,
    );
    assert.match(debugDocumentation, /D1 -->\|No\| ReadPrimary\b/u);
    assert.match(
      debugDocumentation,
      /Browser --> ReadPrimary\[[^\n]+\n\s+ReadPrimary --> Hypotheses\[[^\n]+\n\s+Hypotheses --> D15\[/u,
    );
    assert.doesNotMatch(
      debugDocumentation,
      /\b(?:D1|Browser) -->(?:\|[^|\n]*\|)? (?:Hypotheses|D15|D2)\b/u,
    );
    assert.match(debugDocumentation, /D15 --> D2/u);
    assert.match(debugDocumentation, /browser-use\.md[^\n]+manual fallback/u);
    assert.match(debugDocumentation, /Learning loop if triggered/u);
    assert.match(
      debugDocumentation,
      /verification catches a failure, the agent corrects course, or the user requests/u,
    );
    assert.match(debugDocumentation, /Check -->\|Yes\| Pause/u);
    assert.match(debugDocumentation, /Pause --> I1/u);
    assert.doesNotMatch(debugDocumentation, /covers stack detection/u);

    const reviewDocumentation = readMarkdownSection(
      "docs/skills.md",
      "/goat-review",
    );
    assert.match(reviewDocumentation, /Pass 1: Blind Suspicion/u);
    assert.match(reviewDocumentation, /Pass 2: Grounded Verification/u);
    assert.match(
      reviewDocumentation,
      /Confirm \/ Adjust \/ Refute \/ Unresolve/u,
    );
    assert.match(
      reviewDocumentation,
      /Automated-review conclusions stay unread until both local passes finish/u,
    );
    assert.match(reviewDocumentation, /R-NNN \[SEVERITY:ACTION\]/u);
    assert.match(
      reviewDocumentation,
      /version-matched CLI[^\n]+goat-flow review validate-ledger[^\n]+goat-flow review validate-draft[^\n]+before redaction[^\n]+final `goat-flow review validate`[^\n]+does not block/iu,
    );
    assert.match(
      reviewDocumentation,
      /MUST[^\n]+host verifies[^\n]+citation/iu,
    );
    assert.doesNotMatch(reviewDocumentation, /Severity-Ordered Scan/u);

    const securityDocumentation = readMarkdownSection(
      "docs/skills.md",
      "/goat-security",
    );
    assert.match(securityDocumentation, /\*\*Quick Scan\*\*/u);
    assert.match(securityDocumentation, /\*\*Full Assessment\*\*/u);
    assert.doesNotMatch(securityDocumentation, /\*\*Threat model mode:\*\*/u);
    assert.doesNotMatch(securityDocumentation, /\*\*Dependency audit\*\*/u);
    assert.doesNotMatch(securityDocumentation, /\*\*Compliance\*\*/u);

    const qaDocumentation = readMarkdownSection("docs/skills.md", "/goat-qa");
    assert.match(
      qaDocumentation,
      /BLOCKING GATE unless test-plan intent is explicit or a sub-agent runs it/u,
    );
    assert.match(
      qaDocumentation,
      /explicit "what should I test" or "test plan" intent auto-releases the gate/u,
    );
  });

  it("defers stale-index regeneration when committed writes are forbidden", () => {
    // Each installed preamble must keep read-only users from triggering an unauthorized generated-index write.
    for (const preamblePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const retrievalContract = readMarkdownSection(
        preamblePath,
        "Learning-Loop Retrieval",
      );
      assert.match(
        retrievalContract,
        /reporting-only\/read-only\/no-write\/no-implementation modes defer regeneration/u,
        preamblePath,
      );
      assert.match(
        retrievalContract,
        /Otherwise run `goat-flow index` only with user authorization/u,
        preamblePath,
      );
    }
  });

  it("bounds aggregate INDEX retrieval independently of raw file size", () => {
    // Both preambles must bound total INDEX retrieval so an agent leaves room for the task’s source evidence.
    for (const preamblePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const retrievalContract = readMarkdownSection(
        preamblePath,
        "Learning-Loop Retrieval",
      );
      assert.match(
        retrievalContract,
        /Cap search output across the INDEXes you search at 13 rows; never load one wholesale/u,
        preamblePath,
      );
      assert.match(
        retrievalContract,
        /Row 13 requires refinement; inspect at most 12 matches/u,
        preamblePath,
      );
      assert.match(
        retrievalContract,
        /Open footgun\/lesson hits at `Prevention` or `Decision changed` first/u,
        preamblePath,
      );
    }
  });
});
