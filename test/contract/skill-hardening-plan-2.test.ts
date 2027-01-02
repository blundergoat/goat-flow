/**
 * Check the planning and timing guidance users receive across supported agent integrations.
 *
 * These contracts inspect canonical and installed instructions for milestone structure, effort records, and forecast obligations.
 * Use them when changing the planning workflow or its reference material.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertForEachTarget,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

describe("skill hardening contracts: goat-plan (2/2)", () => {
  it("names the next permitted action and current proof at handoff", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-plan", "references/issue-format.md"),
      (referencePath) => {
        const guidance = readProjectFile(referencePath);
        assert.match(
          guidance,
          /next permitted action, target and current proof/u,
        );
        assert.match(
          guidance,
          /resumable work, verified-awaiting-acceptance and completion/u,
        );
        assert.match(guidance, /Unresolved review blockers prevent handoff/u);
      },
    );
  });

  it("ends planning with saved paths and the next authorized action", () => {
    const delivery = readMarkdownSection(
      "workflow/skills/goat-plan/SKILL.md",
      "Phase 2 - Deliver Milestones",
    );
    assert.match(
      delivery,
      /\*\*CHECKPOINT:\*\* "Saved: \[paths\]\. Next: \[authorized action or blocker\]\."/u,
    );
    assert.match(delivery, /Plan-only stops/u);
    // Saying this after a plan-only request would invite building work the user never authorized.
    assert.doesNotMatch(delivery, /Ready to start implementation/u);
  });

  // Every approval pause costs the owner a reply, so only decisions that change what gets delivered may ask for one.
  it("asks once for each lifecycle decision and never to report a blocker", () => {
    const skillPath = "workflow/skills/goat-plan/SKILL.md";
    const lifecycle = readMarkdownSection(
      skillPath,
      "Phase 3 - Between Milestones",
    );
    assert.match(
      lifecycle,
      /stop timing, set `blocked` with its Status reason, report why and stop; no approval needed/u,
    );
    // A question marked as a blocker would cost the owner a second reply just to resume.
    assert.match(lifecycle, /An unanswered question only stops timing/u);
    assert.match(lifecycle, /Unstarted dependency waits stay `not-started`/u);
    assert.match(
      lifecycle,
      /explicit resume request is approval: recheck blocker, scope, permissions, lane and capacity before reactivating and restarting timing/u,
    );
    assert.match(
      lifecycle,
      /sets `human-verification-pending` with only human items open, without another prompt/u,
    );
    assert.match(
      readMarkdownSection(skillPath, "Constraints"),
      /MUST obtain approval before amendments, reopening, completion, abandonment, supersession or deferral/u,
    );
    const timing = readMarkdownSection(
      "workflow/skills/goat-plan/references/milestone-examples.md",
      "Timing receipts",
    );
    assert.match(timing, /Stop before setting `blocked`/u);
    assert.match(timing, /obtain approval unless the human asked for them/u);
  });

  it("lets an accepted no-change result close without crediting skipped work", () => {
    // Without this rule a valid "leave it alone" decision leaves a checklist that can never close (lesson: milestone-accounting.md).
    assert.match(
      readMarkdownSection(
        "workflow/skills/goat-plan/SKILL.md",
        "Phase 1 - Milestone Breakdown",
      ),
      new RegExp(
        "check that Tasks, Proof and Exit can close on it\\. Never credit skipped work\\. " +
          "Amending conditional work needs approval: keep issued estimates, reforecast, and reconcile dependencies",
        "u",
      ),
    );
  });

  it("limits milestone length by lines and headings, not by words or the generated receipt", () => {
    const examples = readProjectFile(
      "workflow/skills/goat-plan/references/milestone-examples.md",
    );
    assert.match(
      examples,
      /at most 40 nonblank lines, excluding the generated Timing Receipt/u,
    );
    assert.match(
      examples,
      /at most ten H2 headings, excluding the generated Timing Receipt, unless a named risk requires more/u,
    );
    assert.match(
      examples,
      /With neither, `plans check` prints two nonblocking advisories; with only one, `--strict` fails/u,
    );
    assert.doesNotMatch(examples, /[59]00 words/u);
  });

  it("requires attributable milestone review before the human gate", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const lifecycle = readMarkdownSection(
        skillPath,
        "Phase 3 - Between Milestones",
      );
      assert.match(lifecycle, /goat-review/u, skillPath);
      assert.match(
        lifecycle,
        /Capture starting bytes and record written paths before the first milestone edit/u,
        skillPath,
      );
      assert.match(lifecycle, /each promised file['’]s contents/iu, skillPath);
      assert.match(
        lifecycle,
        /creation from absence.*updates against starting bytes/iu,
        skillPath,
      );
      assert.match(lifecycle, /verification alone needs no edit/iu, skillPath);
      assert.match(lifecycle, /missing proof blocks handoff/iu, skillPath);
      assert.match(lifecycle, /both passes|two-pass/iu, skillPath);
      assert.match(lifecycle, /starting (?:state|bytes)/iu, skillPath);
      assert.match(lifecycle, /untracked.*ignored/iu, skillPath);
      assert.match(lifecycle, /unresolved blockers/iu, skillPath);
      assert.match(
        lifecycle,
        /authorized repairs|repairs.*authority/iu,
        skillPath,
      );
    });
  });

  it("uses plan mode selection as the shared depth decision", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      assert.match(
        readMarkdownSection(skillPath, "Shared Conventions"),
        /Mode selection discharges the shared Quick\/Full depth choice; ceremony follows the preamble's complexity table\./u,
        skillPath,
      );
    });
  });

  it("defines proportional goat-plan renderings and a mixed-audience ISSUE contract", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /Budget determines must-deliver scope, ranked stretch work, and cut order/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Small, Standard, or high-risk rendering/u,
        skillPath,
      );
      assert.match(skillGuidance, /Archetypes are optional lenses/u, skillPath);
    });

    assertForEachTarget(
      canonicalSkillReferencePaths("goat-plan", "references/issue-format.md"),
      (issuePath) => {
        const issueGuidance = readProjectFile(issuePath);
        const orderedHeadings = [
          "## Outcome",
          "## At a glance",
          "## What problem are we solving",
          "## Who benefits and how",
          "## Requirements",
          "## Tasks",
          "## What each task gives the user",
          "## Before and After Goals",
          "## Out of scope",
        ];
        const issueLines = issueGuidance.split(/\r?\n/u);
        const headingIndexes = orderedHeadings.map((heading) =>
          issueLines.findIndex((line) => line === heading),
        );

        assert.ok(
          headingIndexes.every((index) => index >= 0),
          `${issuePath}: missing mixed-audience ISSUE heading`,
        );
        assert.ok(
          headingIndexes.every(
            (index, position) => (headingIndexes[position - 1] ?? -1) < index,
          ),
          `${issuePath}: mixed-audience ISSUE headings are out of order`,
        );
        assert.match(
          issueGuidance,
          /GitHub readers across technical levels/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /6-25 visible words on one physical line/u,
          issuePath,
        );
        // Adjective bars such as "plain language" measurably fail to bind consuming agents.
        //
        // Their checkable replacements are pinned the same way the milestone derivation rules are:
        // banned referents, required subjects, a word swap table and a labelled worked sample.
        assert.match(
          issueGuidance,
          /no milestone ID, ADR number, version number, flag, internal file path, or bare command/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /problem section names who is hit/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /names what someone can now do, never what ships/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /\| leverage, utilize \| use \|/u,
          issuePath,
        );
        assert.match(issueGuidance, /Cut words, never facts/u, issuePath);
        assert.match(
          issueGuidance,
          /names each distinct deliverable/u,
          issuePath,
        );
        assert.match(issueGuidance, /three to six delivery phases/u, issuePath);
        assert.match(issueGuidance, /Fix three command-line bugs/u, issuePath);
        assert.match(
          issueGuidance,
          /\| How long will it take\? \|/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /the row lists, this section explains/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /an illustrative brief for a made-up home-services product, never repository evidence/u,
          issuePath,
        );
        assert.doesNotMatch(
          issueGuidance,
          /^## What$|^## How$|^## The problem$|^## What you get$/mu,
          `${issuePath}: superseded ISSUE headings are still present`,
        );
        assert.match(
          issueGuidance,
          /open at authoring and close only after verified delivery/u,
          issuePath,
        );
        assert.match(issueGuidance, /= <likely> min/u, issuePath);
        assert.match(
          issueGuidance,
          /rounded to the nearest half hour/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /One bullet per task, in task order, 6-25 words/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /one row per task in task order/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /minutes are the likely figure from the milestones it covers/u,
          `${issuePath}: ISSUE minutes are not taken from milestone likely estimates`,
        );
        assert.match(
          issueGuidance,
          /never.*input.*milestone estimate/isu,
          `${issuePath}: ISSUE minutes can still anchor milestone estimates`,
        );
        assert.match(
          issueGuidance,
          /about 800 words of prose outside tables and headings, about 1,500 words and 70 nonblank lines/u,
          issuePath,
        );
        assert.match(
          issueGuidance,
          /prose above 1,200 words names the safety reason/u,
          issuePath,
        );
      },
    );
  });

  // Keep the problem and beneficiary sections understandable to readers outside the project.
  // The worked example must demonstrate that wording as well as preserve the section names.
  it("pins the plain-language milestone sections and the example that shows their register", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      assert.match(
        readProjectFile(skillPath),
        /`## What problem are we solving` and `## Who benefits and how` between Objective and Context, one plain line each/u,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/milestone-examples.md",
      ),
      (examplesPath) => {
        const examples = readProjectFile(examplesPath);
        const templateLines = examples.split(/\r?\n/u);
        const lossIndex = templateLines.indexOf(
          "## What problem are we solving",
        );
        const helpIndex = templateLines.indexOf("## Who benefits and how");

        assert.ok(lossIndex >= 0, `${examplesPath}: missing loss section`);
        assert.ok(
          helpIndex > lossIndex,
          `${examplesPath}: cost must precede benefit in the milestone template`,
        );
        // Two worked pairs, not one: an external agent given a single security-flavoured pair on 2026-08-16 read it as a
        // special case and wrote fourteen benefit lines describing what ships. The second pair is that corrected failure.
        assert.ok(
          (examples.match(/^- BAD: /gmu)?.length ?? 0) >= 2 &&
            (examples.match(/^- GOOD: /gmu)?.length ?? 0) >= 2,
          `${examplesPath}: needs both worked BAD/GOOD pairs`,
        );

        // These rules are checkable on purpose. One external run satisfied adjective-only guidance while averaging 33 words and naming internal IDs.
        // The checker now owns length and identifier enforcement; this delivery contract keeps its reference pointer and human-only subject rules.
        for (const derivationRule of [
          /not by shortening the Objective/u,
          /`goat-flow plans check --strict` enforces current-heading length and internal identifiers/u,
          /Name commands with their tool/u,
          /names what they can now do, never what ships/u,
          /Neither restates the other/u,
          /spike that ships nothing says so/u,
        ]) {
          assert.match(examples, derivationRule, examplesPath);
        }
        assert.match(
          examples,
          /a literal command appears once per milestone/u,
          examplesPath,
        );
        assert.match(
          examples,
          /Objective is one plain sentence/u,
          examplesPath,
        );
        assert.doesNotMatch(
          examples,
          /How users will notice the difference|^\| Motivation \||What we lose without this|Why this helps|^## The problem$|^## What you get$/mu,
          `${examplesPath}: superseded section names are still present`,
        );
      },
    );
  });

  // Standard plans need an ISSUE.md beside their milestones; this contract preserves the format reference that guides authors.
  it("writes the user-facing ISSUE artifact without treating its format reference as output", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const planGuidance = readProjectFile(skillPath);

      assert.match(
        planGuidance,
        /\*\*ISSUE\.md:\*\* Standard\+ writes `ISSUE\.md` using `references\/issue-format\.md`/u,
        skillPath,
      );
      assert.doesNotMatch(
        planGuidance,
        /Standard\+ writes `references\/issue-format\.md`/u,
        skillPath,
      );
    });
  });

  it("keeps public goat-plan consumers aligned with proportional planning", () => {
    const presetCatalog = JSON.parse(
      readProjectFile("src/dashboard/preset-prompts.json"),
    ) as { id?: string; prompt?: string }[];
    const milestonePreset = presetCatalog.find(
      (preset) => preset.id === "milestones",
    );
    assert.ok(milestonePreset?.prompt, "missing milestones preset");
    assert.match(milestonePreset.prompt, /delivery budget/u);
    assert.match(milestonePreset.prompt, /coding-agent time/u);
    assert.match(milestonePreset.prompt, /named uncertainty/u);
    assert.match(milestonePreset.prompt, /merge or omit/u);
    assert.doesNotMatch(milestonePreset.prompt, /always a spike/u);
    assert.doesNotMatch(milestonePreset.prompt, /\d+-\d+ days/u);

    const publicPlanGuidance = readMarkdownSection(
      "docs/skills.md",
      "/goat-plan",
    );
    assert.match(publicPlanGuidance, /delivery budget controls scope/u);
    assert.match(publicPlanGuidance, /coding-agent time/u);
    assert.match(publicPlanGuidance, /optional planning lenses/u);
    assert.match(publicPlanGuidance, /compact milestone files/u);
    assert.match(publicPlanGuidance, /claim → evidence/u);

    const exporterLesson = readMarkdownSection(
      ".goat-flow/learning-loop/lessons/milestone-accounting.md",
      "Lesson: Milestone plans need exporter-contract verification before handoff",
    );
    assert.match(
      exporterLesson,
      /exporter then accepted only the bold `Objective` field/u,
    );
    assert.match(
      exporterLesson,
      /Current objective parsing accepts a bold field, an `## Objective` section, or the outcome title/u,
    );
  });

  it("wires appended or inserted milestones through the prior final join without losing lane dependencies", () => {
    // Without this rule, a milestone added to an existing plan can be left out of the prior final milestone's `Depends on`
    // and the ISSUE totals, so the plan closes without it (lesson: milestone-accounting.md).
    const rule =
      /Existing plan: identify its prior final join covering every participating lane; amend a missing join first\. Append: new `Depends on` prior join\. Insert before prior: preserve its existing dependencies and add new\. Re-derive `ISSUE\.md` minutes and totals\./u;
    assert.match(
      readProjectFile("workflow/skills/goat-plan/SKILL.md"),
      rule,
      "workflow/skills/goat-plan/SKILL.md",
    );
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      assert.match(readProjectFile(skillPath), rule, skillPath);
    });
  });

  it("aligns goat-plan lifecycle guidance with human-verification-pending", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /Successful AI proof records structured `Actual:` and sets `human-verification-pending`/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Human-requested changes return the milestone to `in-progress`/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /final pending milestone enters the combined Phase 4 review/u,
        skillPath,
      );
    });

    // Shared conventions must not duplicate the lifecycle rules owned by goat-plan.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const conventions = readProjectFile(conventionsPath);
      assert.doesNotMatch(
        conventions,
        /Successful AI proof records structured `Actual:`/u,
        conventionsPath,
      );
    }
  });

  it("requires current reasons for all exceptional milestones", () => {
    const compactSkillRule =
      /For exceptional states, use `references\/milestone-examples\.md` → Status reason; remove stale reasons on ordinary states/u;

    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, compactSkillRule, skillPath);
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/milestone-examples.md",
      ),
      (referencePath) => {
        const reference = readProjectFile(referencePath);
        const reasons = readMarkdownSection(referencePath, "Status reason");
        assert.match(
          reasons,
          /one current `\*\*Status reason:\*\*`/u,
          referencePath,
        );
        // Each exceptional state needs its own row, or an owner in that state is not told what reason to give.
        for (const state of [
          "blocked",
          "abandoned",
          "superseded",
          "deferred",
        ]) {
          assert.match(
            reasons,
            new RegExp(`^\\| ${state} \\|`, "mu"),
            referencePath,
          );
        }
        assert.match(reference, /evidence\/action needed to resume/u);
        assert.match(
          reference,
          /Preserve the human decision and why work stops/u,
        );
        assert.match(reference, /resolvable non-self successor milestone/u);
        assert.match(reference, /later release or record owning the scope/u);
        assert.match(reference, /Remove stale reasons on ordinary states/u);
        // The examples own the reopening rule; the shared conventions only point here.
        assert.match(
          reasons,
          /Remove stale reasons on ordinary states; reopening invalidates proof/u,
          referencePath,
        );
      },
    );

    // Shared conventions point at the owner instead of restating the exceptional-state obligations.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const conventions = readProjectFile(conventionsPath);
      assert.doesNotMatch(
        conventions,
        /`superseded` and `deferred` are terminal/u,
        conventionsPath,
      );
      assert.match(
        conventions,
        /its milestone-examples reference → Status reason, Lane lifecycle, and Timing receipts/u,
        conventionsPath,
      );
    }
  });

  it("links verified project guidance only where a milestone needs it", () => {
    const root = `${CANONICAL_SKILL_ROOT}/goat-plan`;
    const examples = `${root}/references/milestone-examples.md`;
    const breakdown = readMarkdownSection(
      `${root}/SKILL.md`,
      "Phase 1 - Milestone Breakdown",
    );
    assert.match(
      breakdown,
      /standards and playbooks.*`references\/milestone-examples\.md` → Project guidance/u,
    );
    assert.match(
      readMarkdownSection(`${root}/SKILL.md`, "Phase 2 - Deliver Milestones"),
      /Transition out:.*inline links relative to each milestone/u,
    );

    const guidance = readMarkdownSection(examples, "Project guidance");
    for (const directory of [
      "docs/coding-standards/",
      "docs/playbooks/",
      ".goat-flow/skill-docs/playbooks/README.md",
    ]) {
      assert.ok(guidance.includes(directory), directory);
    }
    assert.match(guidance, /project instructions/iu);
    assert.match(guidance, /handbook.*(?:task|symptom)/iu);
    assert.match(guidance, /project-owned `playbooks\/`.*any depth/iu);
    assert.match(guidance, /unindexed/iu);
    assert.match(guidance, /tasks and affected files/iu);
    assert.match(guidance, /verify .*path.*(?:heading|anchor)/iu);
    assert.match(guidance, /link directly to .*sections/iu);
    assert.match(guidance, /Read first[^.\n]*why it matters/iu);
    assert.match(guidance, /relative to the milestone/iu);
    assert.match(guidance, /skip .*missing.*irrelevant/iu);

    const small = readMarkdownSection(examples, "Compact Small rendering");
    const standard = readMarkdownSection(
      examples,
      "Handoff-grade milestone template",
    );
    assert.match(small, /Read first[^.\n]*only for matches/iu);
    assert.match(
      standard,
      /## Context\n- Read first: .*\[.+\]\(.+\).*<semantic anchor>/u,
    );
  });

  // A user handing work to a fresh agent needs the same drift-safe plan in every runner.

  it("keeps goat-plan handoff artifacts drift-aware without burdening small plans", () => {
    // The canonical reference must expose the detailed template linked from its skill.
    const milestoneExamplePaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-plan/references/milestone-examples.md`,
    );

    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Handoff-grade artifacts/, skillPath);
      assert.match(
        skillGuidance,
        /references\/milestone-examples\.md/u,
        skillPath,
      );
      assert.match(skillGuidance, /Small File-Write stays compact/, skillPath);
    });

    assertForEachTarget(milestoneExamplePaths, (examplePath) => {
      const milestoneExample = readProjectFile(examplePath);
      assert.match(
        milestoneExample,
        /## Handoff-grade milestone template/,
        examplePath,
      );
      assert.match(milestoneExample, /\*\*Planned at:\*\*/, examplePath);
      assert.match(
        milestoneExample,
        /git diff --stat <sha> -- <paths>/,
        examplePath,
      );
      assert.match(
        milestoneExample,
        /git status --short -- <paths>/,
        examplePath,
      );
      assert.match(
        milestoneExample,
        /\| Command \| Expected result \|/,
        examplePath,
      );
      assert.match(milestoneExample, /### Verification baseline/, examplePath);
      assert.match(milestoneExample, /### Maintenance notes/, examplePath);
    });
  });

  // A user resuming old local work needs status reconciliation without accidental implementation.

  it("keeps goat-plan reconciliation local and status-aware", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /### Reconcile Existing Plan State/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /report each canonical Status token with a plain-language explanation/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /local workflow state, not a setup invariant/,
        skillPath,
      );
      assert.doesNotMatch(skillGuidance, /execute <plan>/, skillPath);
    });
  });

  it("makes goat-qa Audit mode assess misaligned effort without inventing it", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const auditMode = readMarkdownSection(skillPath, "Audit Mode");
      const constraints = readMarkdownSection(skillPath, "Constraints");

      assert.match(
        auditMode,
        /Misaligned effort is an observed test-to-risk mismatch/u,
        skillPath,
      );
      assert.match(
        auditMode,
        /Do not infer misalignment from high coverage alone/u,
        skillPath,
      );
      assert.match(
        auditMode,
        /If no item meets these evidence conditions, report `none found`/u,
        skillPath,
      );
      assert.match(
        constraints,
        /MUST assess gaps in BOTH directions/u,
        skillPath,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-qa", "references/output-templates.md"),
      (referencePath) => {
        const outputTemplates = readProjectFile(referencePath);
        const auditOutputHeading = "### Audit mode (no diff - A1–A4 shape)";
        const auditOutputIndex = outputTemplates.indexOf(auditOutputHeading);
        assert.notEqual(
          auditOutputIndex,
          -1,
          `${referencePath}: missing Audit output`,
        );
        assert.match(
          outputTemplates.slice(auditOutputIndex),
          /### Misaligned effort/u,
          referencePath,
        );
      },
    );
  });

  it("labels goat-plan issue examples as non-evidence placeholders", () => {
    const issueFormatPaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-plan/references/issue-format.md`,
    );

    assertForEachTarget(issueFormatPaths, (referencePath) => {
      const issueFormat = readProjectFile(referencePath);
      assert.match(
        issueFormat,
        /illustrative input\/output shape only, never repository evidence/iu,
        referencePath,
      );
      assert.doesNotMatch(
        issueFormat,
        /Dashboard users cannot sign in|refresh-token rotation|OAuth callback/,
        referencePath,
      );
    });
  });

  // The worked sample lives in its own reference so the format file stays under its cap; its label must say the content is
  // invented so no reader treats the brief as evidence about this repository.
  it("labels the goat-plan worked sample as invented placeholder content", () => {
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-plan", "references/issue-sample.md"),
      (samplePath) => {
        const sample = readProjectFile(samplePath);
        assert.match(
          sample,
          /never repository evidence; every name and number below is invented/u,
          samplePath,
        );
        assert.match(sample, /^## Worked sample$/mu, samplePath);
      },
    );
  });

  it("routes planning narrative through writing style without styling plan mechanics", () => {
    // Each installed preamble must route user-facing narrative without styling fixed plan controls.
    for (const referencePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const engineeringStandards = readMarkdownSection(
        referencePath,
        "Engineering Standards",
      );
      assert.match(
        engineeringStandards,
        /milestone and testing-plan narrative/u,
        referencePath,
      );
      assert.match(
        engineeringStandards,
        new RegExp(
          "fixed schema fields, exact paths, commands, approved requirements and acceptance/proof/verification/exit criteria, " +
            "task/proof checklists, tables, catalogues, and deliberate control repetition stay exempt",
          "u",
        ),
        referencePath,
      );
    }

    // Both human-facing prose copies must expose the same plan-authoring scope gate.
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-human-facing-prose.md",
      ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
    ]) {
      const scopeGate = readMarkdownSection(playbookPath, "Scope Gate");
      assert.match(
        scopeGate,
        /`ISSUE\.md`, milestone narrative, and testing-plan narrative\s*\|\s*Yes/u,
        playbookPath,
      );
      assert.match(
        scopeGate,
        new RegExp(
          "fixed schema fields, task/proof checklists, commands, approved requirements and acceptance/proof/verification/exit criteria, " +
            "tables, INDEX and catalogue formats\\s*\\|\\s*No",
          "u",
        ),
        playbookPath,
      );
      assert.match(scopeGate, /Mixed planning artifacts/u, playbookPath);
      assert.match(
        scopeGate,
        /Objective, Context, Scope, assumptions, rollback, and testing-rationale prose/u,
        playbookPath,
      );
      assert.match(
        scopeGate,
        /If an exempt control surface conflicts with a source of truth, report the discrepancy/u,
        playbookPath,
      );
    }
  });

  it("routes writable bug-fix plans to a saved report without widening read-only or named-file scope", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /For bug drafts or bug-fix plans, read `\.goat-flow\/skill-docs\/playbooks\/github-bug-issues\.md`/u,
        skillPath,
      );
      // A GitHub draft stays read-only, and a plan write saves the evidence its tasks depend on.
      assert.match(
        skillGuidance,
        /A draft alone selects Mode 2: return it before plan-state lookup/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Writable bug-fix plans with `investigation-notes\/` save one report per evidenced bug, linked from its milestones; symptoms alone put reproduction first/u,
        skillPath,
      );
      // The report rule adds no write authority.
      //
      // Review stays read-only, a named file stays the only target, and an older plan adopts the notes layout only on request.
      assert.match(
        skillGuidance,
        /reconcile\/audit requests select read-only Mode R/u,
        skillPath,
      );
      assert.match(skillGuidance, /Edit the named file in place/u, skillPath);
      assert.match(
        skillGuidance,
        /Existing plans adopt these only explicitly/u,
        skillPath,
      );
    });
    const playbook = readMarkdownSection(
      "workflow/skills/playbooks/github-bug-issues.md",
      "Saving a report",
    );
    assert.match(
      playbook,
      /Findings qualify when they say what was checked and what it showed, or which evidence is still missing; a symptom alone does not/u,
    );
    assert.match(playbook, /who supplied each finding/u);
    // Without this rule an agent can create the notes folder in an older plan unasked, so adoption must stay an explicit request.
    assert.match(
      playbook,
      /A plan without an `investigation-notes\/` folder gets one only when the user asks to adopt that layout/u,
    );
  });

  it("routes artifacts during milestone execution even when resuming an existing plan", () => {
    const execution = readMarkdownSection(
      "workflow/skills/goat-plan/SKILL.md",
      "Phase 3 - Between Milestones",
    );
    for (const direction of [
      "Save outputs in `<plan>/evidence/`",
      "findings in `<plan>/investigation-notes/`",
      "helpers in `<plan>/scripts/`",
      "disposable fixtures in `.goat-flow/scratchpad/`",
      "Follow `.goat-flow/plans/README.md`",
    ]) {
      assert.ok(execution.includes(direction), direction);
    }
  });

  it("directs scratchpad users to the selected plan for saved work", () => {
    const scratchpad = readProjectFile(
      "workflow/setup/reference/scratchpad-readme.md",
    );
    for (const direction of [
      "verification output in `<plan>/evidence/`",
      "investigation notes in `<plan>/investigation-notes/`",
      "helper scripts in `<plan>/scripts/`",
      "`.goat-flow/plans/README.md`",
    ]) {
      assert.ok(scratchpad.includes(direction), direction);
    }
  });

  it("defines one new-plan layout with metadata only for cited runs", () => {
    const skill = readProjectFile("workflow/skills/goat-plan/SKILL.md");
    const readme = readProjectFile("workflow/setup/reference/plans-readme.md");
    assert.match(
      skill,
      /Fresh plan:.*`investigation-notes`.*`evidence`.*`scripts`.*`_PROGRESS\.md`.*adopt these only explicitly/u,
    );
    assert.doesNotMatch(readme, /New Small and Standard plans/u);
    assert.match(readme, /Existing plans adopt.*only on explicit request/u);
    assert.match(readme, /Note.*What it answers.*Read when/u);
    assert.match(readme, /notes.*stable.*dated.*progress/is);
    assert.match(
      readme,
      /another plan.*link.*copy.*source plan is being deleted/is,
    );
    assert.match(readme, /subdirectory.*own README/isu);
    assert.match(readme, /<milestone>-<purpose>-<YYYYMMDDTHHMMZ>/u);
    assert.match(readme, /cited.*Proof.*Results.*meta\.json/isu);
    assert.match(
      readme,
      /milestone.*purpose.*commit.*started.*finished.*verdict/u,
    );
    assert.match(readme, /Scratch.*not cited.*no metadata/isu);
    assert.match(readme, /outputs.*not.*input|results.*not.*input/isu);
    assert.match(readme, /narrative Markdown.*investigation-notes/isu);
    // Bug reports follow the playbook's save procedure, and an interrupted save is repaired at the index, not by rewriting.
    assert.match(
      readme,
      /bug investigation.*one note per bug.*github-bug-issues\.md` → Saving a report/isu,
    );
    assert.match(
      readme,
      /stopped before indexing.*missing row.*without rewriting the report/isu,
    );
    assert.match(readme, /header.*purpose.*task.*usage.*output/isu);
    assert.match(readme, /after the plan.*scripts\/.*test\/.*milestone/isu);
  });

  it("attributes timed progress entries to their reported work without backfilling", () => {
    const reference = readProjectFile(
      "workflow/skills/goat-plan/references/issue-format.md",
    );
    const progress = reference.slice(
      reference.indexOf("### Plan progress updates"),
      reference.indexOf("The headings below"),
    );
    const readme = readProjectFile("workflow/setup/reference/plans-readme.md");
    assert.match(progress, /## YYYY-MM-DD HH:MM \+HH:MM: <short subject>/u);
    assert.match(progress, /date command/u);
    assert.match(
      progress,
      /outcome notes.*`Agent time for this update:`.*`Checks:`.*`Next:`/su,
    );
    assert.match(
      progress,
      /underlying work.*investigation.*implementation.*verification.*administration/su,
    );
    assert.match(progress, /not.*writing.*summary/isu);
    assert.match(progress, /recorded.*non-overlapping.*intervals.*once/su);
    assert.match(
      progress,
      /Exclude.*approval waits.*paused.*idle.*unrelated/su,
    );
    assert.match(progress, /delegated.*separate/isu);
    assert.match(progress, /timing receipt covers.*otherwise omit the line/su);
    assert.match(
      progress,
      /covers only part.*recorded minutes.*missing part/su,
    );
    assert.doesNotMatch(progress, /Agent time for this update: unmeasured/u);
    assert.match(progress, /Never infer.*timestamps.*gaps.*estimates/su);
    assert.match(
      progress,
      /without requiring.*level tokens.*owner tags.*`Milestone:`/su,
    );
    assert.match(progress, /Preserve earlier entries verbatim/u);
    assert.match(progress, /do not backfill/u);
    assert.match(progress, /Preserve literal.*checks/isu);
    assert.match(readme, /Agent time for this update:/u);
  });
});
