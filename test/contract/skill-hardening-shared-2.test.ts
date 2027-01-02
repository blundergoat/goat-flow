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
  assertMatchesAll,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

// Assert stable semantic anchors inside one named Markdown section.
function assertSectionPatterns(
  markdownPath: string,
  sectionHeading: string,
  patterns: readonly RegExp[],
): void {
  const section = readMarkdownSection(markdownPath, sectionHeading);
  // Require each rule in the named section so unrelated examples cannot satisfy missing guidance.
  for (const pattern of patterns) assert.match(section, pattern, markdownPath);
}

describe("skill hardening contracts: shared surfaces (2/3)", () => {
  it("keeps glossary continuity terms aligned with the conditional session-log contract", () => {
    const glossary = readProjectFile(".goat-flow/glossary.md");
    assert.match(
      glossary,
      /A current handoff receipt is an optional, redacted session-log fallback written on `\/compact` when no active milestone exists or when the user explicitly requests one/u,
    );
    assert.match(
      glossary,
      /milestone state remains primary; only when no active milestone exists, or the user explicitly requests it, write a redacted session log/u,
    );
    // Contributors need every user-visible skill root before checking mirror drift.
    for (const skillRoot of [
      "workflow/skills",
      ".claude/skills",
      ".agents/skills",
      ".github/skills",
    ]) {
      assert.equal(glossary.includes(skillRoot), true, skillRoot);
    }
    assert.doesNotMatch(glossary, /\| Handoff \| Deprecated in v1\.1\.0\./u);
    assert.doesNotMatch(glossary, /On `\/compact`, session log written/u);
  });

  it("keeps glossary skill-authoring terms on their current canonical owners", () => {
    const glossary = readProjectFile(".goat-flow/glossary.md");
    assert.match(
      glossary,
      /\| CSO \|[^\n]+\| `workflow\/skills\/playbooks\/skill-quality-testing\/deployment\.md` \|/u,
    );
    assert.match(
      glossary,
      /\| Rationalization Table \|[^\n]+\| `workflow\/skills\/playbooks\/skill-quality-testing\/tdd-iteration\.md` \|/u,
    );

    // Canonical and installed deployment guides must send authors to the current TDD definition.
    for (const deploymentPath of [
      "workflow/skills/playbooks/skill-quality-testing/deployment.md",
      ".goat-flow/skill-docs/skill-quality-testing/deployment.md",
    ]) {
      const deployment = readProjectFile(deploymentPath);
      assert.match(
        deployment,
        /skill-quality-testing\/tdd-iteration\.md` \| Core TDD methodology and rationalisation table definition/u,
        deploymentPath,
      );
      assert.doesNotMatch(
        deployment,
        /skill-conventions\.md` \| Rationalisation table definition/u,
        deploymentPath,
      );
    }
  });

  it("keeps historical Claude Write-rule evidence distinct from current guidance", () => {
    const settingsFootguns = readProjectFile(
      ".goat-flow/learning-loop/footguns/agent-settings.md",
    );
    assert.match(settingsFootguns, /At the 2026-06-07 fix/u);
    assert.match(
      settingsFootguns,
      /2026-07-16 follow-up below removed unmatched Write rules/u,
    );
    assert.match(
      settingsFootguns,
      /`audit` drift \(search: `differs from the current goat-flow template`\)/u,
    );
  });

  it("documents task-path classifier examples", () => {
    const skillsDocumentation = readProjectFile("docs/skills.md");
    assert.match(
      skillsDocumentation,
      /Task path classifier examples/,
      "missing table",
    );
    assert.match(
      skillsDocumentation,
      /Bare task directory path\s+\|\s+Read-only orientation; no writes/,
      "path-only input must be read-only",
    );
    assert.match(
      skillsDocumentation,
      /Task directory path plus `start current milestone`\s+\|\s+Implementation may start after normal gates/,
      "start current milestone input must allow implementation after gates",
    );
    assert.match(
      skillsDocumentation,
      /`resume` plus a task directory path\s+\|\s+Confirm current milestone unless the plan clearly records one/,
      "resume input must confirm current milestone",
    );
    assert.match(
      skillsDocumentation,
      /`update current milestone` plus a task directory path\s+\|\s+Update the named milestone file, plus the plan's progress log when it keeps one and the change is meaningful; no code changes/,
      "update current milestone input must stay plan-file scoped",
    );
    assert.match(
      skillsDocumentation,
      /`implement current milestone` plus a task directory path\s+\|\s+Code implementation may proceed after reading gates/,
      "implement current milestone input must allow code implementation after gates",
    );
  });

  it("keeps covered behaviours from deferring uncovered siblings", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const auditMode = readMarkdownSection(skillPath, "Audit Mode");

      assert.match(
        auditMode,
        /Rank each behaviour row by `Risk × uncovered fraction`/u,
        skillPath,
      );
      assert.match(auditMode, /One line per behaviour\/invariant/u, skillPath);
      assert.match(
        auditMode,
        /A BEHAVIOURAL row never defers uncovered sibling behaviours in the same file/u,
        skillPath,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-qa", "references/output-templates.md"),
      (referencePath) => {
        const outputTemplates = readProjectFile(referencePath);
        const auditOutputHeading = "### Audit mode (no diff - A1–A4 shape)";
        const auditOutput = outputTemplates.slice(
          outputTemplates.indexOf(auditOutputHeading),
        );
        assert.match(
          auditOutput,
          /\| File \| Behaviour \/ Invariant \| Risk \| Test file \| Coverage \| Notes \| Proof Class \|/u,
          referencePath,
        );
      },
    );
  });

  it("lets an explicit read-only investigation pass its scope checkpoint", () => {
    assertForEachTarget(canonicalSkillPaths("goat-debug"), (skillPath) => {
      const investigateMode = readMarkdownSection(
        skillPath,
        "Investigate Mode",
      );

      assert.match(
        investigateMode,
        /\*\*CHECKPOINT:\*\* "I'll investigate \[scope\] reading up to \[N\] files\. Adjust\?"/u,
        skillPath,
      );
      assert.match(
        investigateMode,
        /When the goal and scope are explicit, continue to I2 without waiting/u,
        skillPath,
      );
      assert.match(
        investigateMode,
        /Pause only when the goal or boundary is ambiguous, or before exceeding the declared 3x read limit/u,
        skillPath,
      );
      assert.doesNotMatch(
        investigateMode,
        /\*\*BLOCKING GATE:\*\* "I'll investigate/u,
        `${skillPath}: read-only orientation must not wait when scope is explicit`,
      );
    });
  });

  it("keeps the skill-TDD example isolated from repository-history policy", () => {
    const skillTddReferencePaths = [
      "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
    ];

    assertForEachTarget(skillTddReferencePaths, (referencePath) => {
      const fullReference = readProjectFile(referencePath);
      const pressureExamples = readMarkdownSection(
        referencePath,
        "Seven pressure types",
      );
      const globalLabelIndex = fullReference.indexOf(
        "Illustrative scenarios - input/output shape only; never evidence.",
      );
      assert.ok(
        globalLabelIndex > 0 &&
          globalLabelIndex < fullReference.indexOf("## The iron law"),
        `${referencePath}: missing prominent file-wide illustrative label`,
      );
      assert.match(
        pressureExamples,
        /Illustrative scenario - input\/output shape only; never evidence/,
        referencePath,
      );
      assert.match(
        pressureExamples,
        /only the test-first ordering differs/,
        referencePath,
      );
      assert.doesNotMatch(
        pressureExamples,
        /Real goat-flow incident|M33|test\/contract\/skill-hardening-contracts\.test\.ts/,
        referencePath,
      );
      assert.doesNotMatch(pressureExamples, /Commit now/, referencePath);
      assert.doesNotMatch(pressureExamples, /git commit/, referencePath);
      assert.doesNotMatch(
        fullReference,
        /superpowers' own TDD skill|typical ~\$0\.07|A full TDD pass[^\n]+~\$0\.50|Baseline RED typically|Baseline budget[^\n]+6 iterations/,
        `${referencePath}: uncited framework history or fixed-cost claims remain`,
      );
    });
    assert.equal(
      readProjectFile(skillTddReferencePaths[0]),
      readProjectFile(skillTddReferencePaths[1]),
      "workflow Skill TDD methodology and consumer-installed copy must remain byte-identical",
    );
  });

  it("requires mutation-capable skill fixtures to prove fidelity and stability", () => {
    const skillTddReferencePaths = [
      "workflow/skills/playbooks/skill-quality-testing/tdd-iteration.md",
      ".goat-flow/skill-docs/skill-quality-testing/tdd-iteration.md",
    ];

    assertForEachTarget(skillTddReferencePaths, (referencePath) => {
      const reference = readProjectFile(referencePath);

      assert.match(
        reference,
        /exact finding identity[\s\S]+target, semantic anchor, and rule or defect code/u,
        referencePath,
      );
      assert.match(
        reference,
        /clean-input preservation[\s\S]+byte-for-byte/u,
        referencePath,
      );
      assert.match(
        reference,
        /remediation fidelity[\s\S]+non-target bytes and meaning/u,
        referencePath,
      );
      assert.match(reference, /overcorrection[\s\S]+near-miss/u, referencePath);
      assert.match(
        reference,
        /second-pass stability[\s\S]+identical bytes and finding set/u,
        referencePath,
      );
    });
  });

  it("ties the non-Git hook recovery footgun to its current recovery lesson", () => {
    const nonGitRecovery = readMarkdownSection(
      ".goat-flow/learning-loop/footguns/hook-installation.md",
      "Footgun: Hook launchers fail closed when the shell cwd is outside any git repo, wedging every Bash",
    );

    assert.match(
      nonGitRecovery,
      /lessons\/agent-tooling\.md` \(search: "Agent wedged its own shell in \/tmp and tried to bypass the guard instead of recovering"\)/u,
      "non-Git hook recovery lesson",
    );
    assert.doesNotMatch(
      nonGitRecovery,
      /lessons\/agent-behavior\.md[^\n]+wedged its own shell/u,
      "retired non-Git recovery pointer",
    );
  });

  // A user asking what to build next needs evidence-backed ideas that cannot distort merge safety.

  it("keeps direction audits advisory, grounded, and separate from defect verdicts", () => {
    // Every runner must show the evidence classes and rejection routes behind the concise skill rule.
    const reviewExamplePaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-review/references/examples.md`,
    );

    assertForEachTarget(canonicalSkillPaths("goat-review"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Direction \/ Opportunity Audit/, skillPath);
      assert.match(skillGuidance, /advisory opportunity output/, skillPath);
      assert.match(skillGuidance, /does not affect Ship Verdict/, skillPath);
      assert.match(skillGuidance, /repo-grounded evidence/, skillPath);
    });

    assertForEachTarget(reviewExamplePaths, (examplePath) => {
      const reviewExamples = readProjectFile(examplePath);
      assert.match(reviewExamples, /unfinished intent/, examplePath);
      assert.match(reviewExamples, /stated-but-undelivered/, examplePath);
      assert.match(reviewExamples, /surface asymmetry/, examplePath);
      assert.match(reviewExamples, /adjacent possible/, examplePath);
      assert.match(reviewExamples, /friction worth productizing/, examplePath);
      assert.match(reviewExamples, /impact divided by effort/, examplePath);
      assert.match(
        reviewExamples,
        /discounted by confidence and fix risk/,
        examplePath,
      );
      assert.match(reviewExamples, /Per-run refutations/, examplePath);
      assert.match(reviewExamples, /Local cross-run rejections/, examplePath);
      assert.match(reviewExamples, /Durable policy decisions/, examplePath);
    });
  });

  // Users must not receive a separate skill that executes plans; implementation stays with ordinary ACT after planning.

  it("does not install a canonical goat-improve execution skill", () => {
    const workflowManifest = readProjectFile("workflow/manifest.json");
    assert.doesNotMatch(workflowManifest, /goat-improve/);
    assert.doesNotMatch(workflowManifest, /execute <plan>/);
  });

  it("keeps report-only finding outputs aligned with the shared proof-class contract", () => {
    const proofClassContract =
      /RUNTIME\s*\|\s*CONTRACT-GREP\s*\|\s*STATIC\s*\|\s*NOT-REPRODUCED/;

    assertForEachTarget(canonicalSkillPaths("goat-security"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, proofClassContract, skillPath);
      const outputPath = skillPath.replace(
        "SKILL.md",
        "references/project-policy-template.md",
      );
      const output = readMarkdownSection(outputPath, "Full Assessment output");
      assert.match(output, /S-NN:[^\n]+proof-class/, outputPath);
      assert.match(output, /Proof classes:/, outputPath);
    });

    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /skill-preamble\.md/u, skillPath);
      // Shared proof classes apply to all claims; QA additionally extends the Proof Gate beyond completion claims.
      assert.match(
        readMarkdownSection(skillPath, "Constraints"),
        /Proof Gate to every claim made in the gap analysis or testing plan/u,
        skillPath,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-qa", "references/output-templates.md"),
      (referencePath) => {
        const outputTemplates = readProjectFile(referencePath);
        assert.match(
          outputTemplates,
          /\| File \| Lines Changed[^\n]+\| Proof Class \|/,
          referencePath,
        );
        assert.match(
          outputTemplates,
          /\| Code Change \| Risk[^\n]+\| Proof Class \|/,
          referencePath,
        );
        assert.match(outputTemplates, /Proof classes:/, referencePath);
      },
    );

    assertForEachTarget(canonicalSkillPaths("goat-critique"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, proofClassContract, skillPath);
      assert.match(
        skillGuidance,
        /Each sub-agent normally returns[^\n]+Proof class/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Validated Findings[^\n]+proof class/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Recommended Changes[^\n]+proof class/,
        skillPath,
      );
      // Readers trace each recommendation to one explanation: findings are explained once, and every other section cites the ID.
      assert.match(
        skillGuidance,
        /Explain once:[^\n]+Other sections cite the finding ID and add only what they own/,
        skillPath,
      );
    });
  });

  // The full report ran to thousands of words in chat, so users see only the short reply and open the saved record when they want more.
  it("sends only the short goat-critique reply to chat and keeps the full report in the saved record", () => {
    assertForEachTarget(canonicalSkillPaths("goat-critique"), (skillPath) => {
      const outputFormat = readMarkdownSection(skillPath, "Output Format");
      const template = /```markdown\n([\s\S]*?)```/u.exec(outputFormat)?.[1];
      assert.ok(template, `${skillPath}: output template missing`);
      const [replyPart, recordOnlyPart = ""] = template.split(
        "<!-- Saved record only",
      );
      /**
       * List the H2 and H3 headings a reader meets in one part of the template, in order and without trailing comments.
       *
       * @param templatePart - template text on one side of the record-only line
       * @returns headings with their leading hashes; empty when the part has none
       */
      const listHeadings = (templatePart: string): string[] =>
        [...templatePart.matchAll(/^(#{2,3} [^<\n]+?)\s*(?:<!--|$)/gmu)].map(
          ([, heading]) => heading,
        );

      assert.deepEqual(listHeadings(replyPart), ["## Reply"], skillPath);
      assert.deepEqual(
        listHeadings(recordOnlyPart),
        [
          "## Verdict",
          "## Recommended Changes",
          "### Must fix",
          "### Optional",
          "## Validated Findings",
          "## Fact Check",
          "## Open Questions",
          "## What Wasn't Critiqued",
          "## Human Decisions",
          "## How This Was Checked",
          "## Delegation Evidence",
          "## Critique Rubric",
          "## Sub-Agent Comparison Matrix",
          "## Rubric Coverage",
          "## Control Group Delta",
          "## Cross-Examination Results",
          "## Auto-Detected Issues",
          "## Retracted Findings",
          "## Strengths",
        ],
        skillPath,
      );
      assertMatchesAll(
        outputFormat,
        [
          /The saved record holds every section, empty ones as `none`\. Chat gets only the text under `## Reply`/u,
        ],
        skillPath,
      );
      assertMatchesAll(
        readMarkdownSection(
          skillPath.replace(/SKILL\.md$/u, "references/rubric-examples.md"),
          "Report sections",
        ),
        [
          /\*\*Fact Check\*\* appears only when the request asks about facts, staleness or the current repository/u,
          /how many facts were checked and how many still hold, then list only the stale or unverifiable ones/u,
          /`Report checks passed: N of 9`, each failed check by name/u,
        ],
        skillPath,
      );
    });
  });

  // Several choices share the same internal letter, including one that only writes a plan.
  it("limits goat-critique approval to the selected action and eligible findings", () => {
    assertForEachTarget(canonicalSkillPaths("goat-critique"), (skillPath) => {
      const report = readMarkdownSection(
        skillPath,
        "Phase 5 - Write the Report",
      );
      assert.doesNotMatch(
        report,
        /Picking \(A\)|Options: \(A\) apply/u,
        skillPath,
      );
      assertMatchesAll(
        report,
        [
          /`Must fix` holds every CRITICAL and HIGH, plus any MEDIUM that would break a promised result or waste the work; the rest are `Optional`/u,
          /finding ID, one-line reason and smallest change/u,
          /A letter alone grants no permission/u,
          /"Make" choice[^\n]*authorizing only the group it names\. Named findings authorize only those/u,
          /Route plan choices through goat-plan/u,
          /Only chosen changes → accepted/u,
        ],
        skillPath,
      );
      assertMatchesAll(
        readMarkdownSection(
          skillPath.replace(/SKILL\.md$/u, "references/rubric-examples.md"),
          "Saved records and recovery",
        ),
        [
          /For edits and plans, keep findings that depend on a skipped choice `deferred`/u,
          /Mark only the remaining chosen findings `accepted`[^\n]*plan choices cover Must fix[^\n]*"Make every change" covers both groups/iu,
          /Naming findings accepts only those named[^\n]*Record whether each accepted edit was made/u,
        ],
        skillPath,
      );
    });
  });

  it("keeps human-facing prose edits truth-preserving and source-aware through the routed core", () => {
    // Both prose playbooks must preserve the user’s scope, intended meaning, and verified facts.
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-human-facing-prose.md",
      ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
    ]) {
      assert.match(
        readProjectFile(playbookPath),
        /core prose pass after an applicable surface owner settles scope and facts/u,
        playbookPath,
      );
      assertSectionPatterns(playbookPath, "Availability Check", [
        /review authorizes diagnosis, not an unrequested rewrite/u,
      ]);
      assertSectionPatterns(playbookPath, "Scope Gate", [
        /playbooks and other agent-read references/u,
        /Review comments and replies to a person\s*\|\s*Correctness and residue only/u,
        /Code comments and docstrings\s*\|\s*No - see `code-comments\.md`/u,
        /social-meaning guard and Colleague check/u,
        // The replies permission is correctness and residue, widened only by an explicit user request; consolidating the three
        // shipped wordings once deleted this escape outright, so it is pinned here rather than left to prose review.
        /no other style rule applies unless the user asks/u,
        /deliberate control repetition/u,
        /verified facts and safety[\s\S]+user's task, audience, and required meaning[\s\S]+project-documented style and supplied voice/u,
      ]);
      assertSectionPatterns(playbookPath, "Diagnostic Router", [
        /writing-diagnostics\.md[\s\S]+document-level assembly defect[\s\S]+sentence-level reader cost/u,
        /Small edits passing the core checks skip diagnostics/u,
      ]);
      assertSectionPatterns(playbookPath, "Correctness and Meaning", [
        /Answer only what the source supports/u,
        /Promise only what the user authorised, including follow-ups/u,
        /Flag unanswered questions privately[^\n]+outside the draft/u,
        /names, numbers, units, versions, flags, options, and paths/u,
        /proposal[^\n]+decision[^\n]+assumption[^\n]+fact/u,
        /optional[^\n]+required[^\n]+planned or pending check[^\n]+passed check/u,
        /claim strength and specificity to the evidence/u,
        /named attribution to a specific inspectable point/u,
        // `comments only` and `no behavioural changes` have different falsifiers; one rule for both produced a false verdict on a local rename.
        /`comments only` is false when the diff changes executable code/u,
        /a rename may be non-behavioural but is never `comments only`/u,
      ]);
      assertSectionPatterns(playbookPath, "Before Editing Existing Prose", [
        /human-authored, generated, mixed, or unknown/u,
        /lightest effective edit/u,
        /Unknown provenance/u,
        /Protect strong human passages/u,
        /verified claims, not synonym substitutions/u,
      ]);
      assertSectionPatterns(playbookPath, "Audience and Precision", [
        /Precision is not a defect/u,
        /Replies to people carry social meaning/u,
        // One replies permission: Audience defers to the Scope Gate instead of adding a diagnosed social cost as a fourth edit reason.
        /Scope Gate sets the permission/u,
      ]);
      assertSectionPatterns(playbookPath, "How-To Pages and Runbooks", [
        /Outside release notes[^\n]+start each irreversible step with its warning/u,
        /In that step[^\n]+what to check[^\n]+before giving the command or action/u,
        /only recovery advice the source supports/u,
      ]);
      assertSectionPatterns(playbookPath, "Integrity", [
        /shorter draft[^\n]+which facts are missing/u,
        /Never pad it with opinions, reasons or next steps/u,
        /Never invent an incident/u,
        // An added cause or eligibility rule is the measured humaniser failure; the noun list alone never named it.
        /reason, or condition/u,
        /illustrative example must be labelled as illustrative/u,
      ]);
      assertSectionPatterns(playbookPath, "Quick Tests", [
        /Substitution test/u,
        /raises suspicion, not proof/u,
      ]);
      assertSectionPatterns(playbookPath, "Stop Rules", [
        /If the minimum pass is clean, stop editing/u,
      ]);
      assertSectionPatterns(playbookPath, "Verification Gate", [
        /status, requirement level, uncertainty, and provenance/u,
        /Scope Gate[\s\S]+source classification applied/u,
        /claim strength, attribution, and cited claims/u,
      ]);
    }
  });

  it("routes only qualifying prose to the fidelity audit", () => {
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-human-facing-prose.md",
      ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
    ]) {
      assertSectionPatterns(playbookPath, "Diagnostic Router", [
        /writing-fidelity-audit\.md[^\n]+substantive recomposition or derivation with distinct claims, or unresolved fidelity/u,
        /routine corrections and unchanged prose alone do not trigger it/u,
      ]);
    }
  });

  it("keeps the fidelity audit source-visible, two-way and bounded", () => {
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-fidelity-audit.md",
      ".goat-flow/skill-docs/playbooks/writing-fidelity-audit.md",
    ]) {
      assertSectionPatterns(playbookPath, "Availability Check", [
        /source of truth and the proposed revision together/u,
        /Derivation alone does not trigger it/u,
        /minimal corrections and compliant unchanged prose do not automatically require/u,
      ]);
      assertSectionPatterns(playbookPath, "Compare in Both Directions", [
        /source to revision/u,
        /revision to source/u,
        /authorised summary omission/u,
        /task authority alone does not supply missing facts/u,
        /actor, action, number, identifier, scope, condition, qualifier, certainty, commitment and speech act/u,
        /superior-authority correction/u,
      ]);
      assertSectionPatterns(playbookPath, "Record the Result", [
        /every modified qualifying human-prose unit once/u,
        /existing unit and change records instead of duplicating them/u,
        /Minimal edits and compliant unchanged prose do not gain compulsory detailed ledgers/u,
      ]);
      assertSectionPatterns(playbookPath, "Verification", [
        /unsupported meaning change stops the affected rewrite or judgment/u,
      ]);
    }
  });

  it("owns sentence diagnostics without turning lexical signals into verdicts", () => {
    // Sentence guidance must diagnose reader cost without treating a word choice alone as a defect.
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-diagnostics.md",
      ".goat-flow/skill-docs/playbooks/writing-diagnostics.md",
    ]) {
      assertSectionPatterns(playbookPath, "Register", [
        /Neutral and conventional are valid voices/u,
        // Case-insensitive on the verb: the playbook shipped a mid-sentence capital "Do" that this assertion pinned verbatim, so correcting the
        // typo failed a contract meant to guarantee the rule exists, not its capitalisation.
        /reader already knows[\s\S]+do not define it again/iu,
      ]);
      assertSectionPatterns(playbookPath, "Diagnostic Route", [
        /component as the actor when the component performs the action/u,
        /person or team only when responsibility is relevant and evidenced/u,
      ]);
      assertSectionPatterns(playbookPath, "Sentence Patterns", [
        /verified meaning/u,
        /diagnose reader cost, not authorship/u,
        /Assistant voice/u,
        /Residue/u,
      ]);

      const guards = readMarkdownSection(
        playbookPath,
        "Guards Against Misapplication",
      );
      assert.match(guards, /Ordinary writing habits are not defects/u);
      assert.match(
        guards,
        /AI-density, banned-word, and rhythm counts are suspicion signals only/u,
        playbookPath,
      );
      assert.match(
        guards,
        /never diagnose a defect, authorize an edit, or produce a pass\/fail result/u,
        playbookPath,
      );
      assert.match(
        guards,
        /Preserve quotations, code, approved titles, protected text and untouched history/u,
        playbookPath,
      );
      // Edits that only ban the dash reroute it to a semicolon; the guard must name the replacement instead.
      assert.match(
        guards,
        /replace an em dash with a spaced hyphen \(` - `\), never a semicolon/u,
        playbookPath,
      );
      assert.match(
        guards,
        /Limit this to writable sentences already being edited or explicitly targeted for punctuation cleanup/u,
        playbookPath,
      );
      assert.doesNotMatch(
        readProjectFile(playbookPath),
        /\u2014/u,
        `${playbookPath}: new prose must not introduce em dashes`,
      );

      assertSectionPatterns(playbookPath, "Quick Tests", [
        /Read it aloud/u,
        /Feelings check/u,
      ]);

      assertSectionPatterns(playbookPath, "Worked Examples", [
        /Illustrative examples \(not evidence/u,
      ]);
    }
  });

  it("requires prose judges to see the source and score fidelity apart from readability", () => {
    // Judges shown only the output preferred the arm that invented detail; the evaluation step must name the control.
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-agent-facing-instructions.md",
      ".goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md",
    ]) {
      assertSectionPatterns(playbookPath, "Behavioural Evaluation", [
        /must see the source of truth and score fidelity separately from readability/u,
      ]);
    }
  });

  it("owns document-level structure diagnostics and protects parallel forms", () => {
    // Both structure guides must improve readability while preserving useful tables, lists, and plan grammar.
    for (const playbookPath of [
      "workflow/skills/playbooks/writing-diagnostics.md",
      ".goat-flow/skill-docs/playbooks/writing-diagnostics.md",
    ]) {
      const structure = readMarkdownSection(playbookPath, "Structure");
      // Each structure problem needs named guidance so an agent can diagnose the reader’s actual difficulty.
      for (const requiredAnchor of [
        /Duplicate representation/u,
        /Append seam/u,
        /Compound entries/u,
        /Parallel lists/u,
        /Causal prose/u,
        /Padded triads/u,
        /Process bleed/u,
      ]) {
        assert.match(structure, requiredAnchor, playbookPath);
      }
      assert.match(structure, /chronology[\s\S]+cause or constraint/u);
      assert.match(structure, /Catalogue-shaped repetition is exempt/u);
      assert.match(structure, /Reference-list labels remain valid/u);

      const guards = readMarkdownSection(
        playbookPath,
        "Guards Against Misapplication",
      );
      assert.match(guards, /Tables and code are intentionally parallel/u);
      assert.match(guards, /Plan uniformity is control grammar/u);
    }
  });

  it("makes product users and fact-preserving release state explicit", () => {
    // Changelog guidance must describe shipped user consequences and distinguish prepared changes from published releases.
    for (const playbookPath of [
      "workflow/skills/playbooks/changelog.md",
      ".goat-flow/skill-docs/playbooks/changelog.md",
    ]) {
      const audienceGate = readMarkdownSection(playbookPath, "Audience Gate");
      assert.match(
        audienceGate,
        /person who uses, calls, operates, or upgrades the shipped product/u,
        playbookPath,
      );
      assert.match(audienceGate, /Do not invent a UI/u, playbookPath);
      assert.match(
        audienceGate,
        /affected surface, consequence, risk, and required action/u,
        playbookPath,
      );
      assert.match(
        audienceGate,
        /Internal tooling is omitted unless it changes user behaviour or release safety/u,
        playbookPath,
      );

      const releaseState = readMarkdownSection(
        playbookPath,
        "Release State and Version Attribution",
      );
      assert.match(releaseState, /last published release/u, playbookPath);
      assert.match(releaseState, /Unreleased[\s\S]+net state that will ship/u);
      assert.match(
        releaseState,
        /Prepared release[\s\S]+versioned heading[\s\S]+before[^\n]+tag/u,
        playbookPath,
      );
      assert.match(
        releaseState,
        /Published release[\s\S]+tag or release artifact/u,
        playbookPath,
      );
      assert.match(releaseState, /one version and one category/u, playbookPath);

      const sourceOrder = readMarkdownSection(playbookPath, "Source Order");
      assert.match(
        sourceOrder,
        /<previous-published-ref>\.\.<release-ref>/u,
        playbookPath,
      );
      assert.match(
        sourceOrder,
        /`HEAD` before tagging[\s\S]+published tag afterward/u,
        playbookPath,
      );
      assert.doesNotMatch(sourceOrder, /<current-tag>/u, playbookPath);

      assertSectionPatterns(playbookPath, "Prose Routing", [
        /writing-human-facing-prose\.md[\s\S]+core prose pass/u,
        /writing-diagnostics\.md[\s\S]+assembly defect[\s\S]+sentence-level reader cost/u,
        /structure first/u,
        /never[^\n]+change version attribution[^\n]+expand the write scope/u,
      ]);

      const historicalEditing = readMarkdownSection(
        playbookPath,
        "Historical Editing",
      );
      assert.match(historicalEditing, /fact-preserving cleanup/u);
      assert.match(
        historicalEditing,
        /version attribution, public identifiers, measurements, regressions, chronology, and migration facts/u,
        playbookPath,
      );

      const lengthFallback = readMarkdownSection(
        playbookPath,
        "Length Fallback",
      );
      assert.match(
        lengthFallback,
        /project or release surface owns no different shape/u,
      );
      assert.match(lengthFallback, /150 characters/u, playbookPath);
      assert.match(
        lengthFallback,
        /Never generalise an exact public flag, config key, version, error, or measurement to meet the fallback/u,
        playbookPath,
      );
      assert.match(
        lengthFallback,
        /lists the long bullets in one section/u,
        playbookPath,
      );
      assert.doesNotMatch(
        readProjectFile(playbookPath),
        /\u2014/u,
        playbookPath,
      );
    }

    // Release notes must use verified changelog content and preserve the product’s actual publication state.
    for (const playbookPath of [
      "workflow/skills/playbooks/release-notes.md",
      ".goat-flow/skill-docs/playbooks/release-notes.md",
    ]) {
      const audienceGate = readMarkdownSection(playbookPath, "Audience Gate");
      assert.match(
        audienceGate,
        /person who uses, calls, operates, or upgrades the shipped product/u,
        playbookPath,
      );
      assert.match(audienceGate, /Do not invent a UI/u, playbookPath);
      assert.match(
        audienceGate,
        /Internal-only work is excluded unless it changes user behaviour or release safety/u,
        playbookPath,
      );

      const outputProvenance = readMarkdownSection(
        playbookPath,
        "Output Provenance",
      );
      assert.match(outputProvenance, /diff -> changelog -> release notes/u);
      assert.match(outputProvenance, /Do not summarize from memory/u);
      assert.match(
        outputProvenance,
        /changed surface[^\n]+correct the changelog[^\n]+not to bypass it/u,
        playbookPath,
      );
      assert.match(
        outputProvenance,
        /outside the approved write scope[^\n]+stop publication/u,
        playbookPath,
      );
      assert.match(
        outputProvenance,
        /working evidence[^\n]+published copy need not narrate/u,
        playbookPath,
      );
      assert.doesNotMatch(
        outputProvenance,
        /claim must trace to the changelog or a verified changed surface/u,
        playbookPath,
      );

      assertSectionPatterns(playbookPath, "Prose Routing", [
        /writing-human-facing-prose\.md[\s\S]+core prose pass/u,
        /writing-diagnostics\.md[\s\S]+assembly defect[\s\S]+sentence-level reader cost/u,
        /structure first/u,
        /never[^\n]+add or remove release facts[^\n]+expand the write scope/u,
      ]);

      const writingRules = readMarkdownSection(playbookPath, "Writing Rules");
      assert.match(
        writingRules,
        /effect, then consequence, then required action/u,
        playbookPath,
      );
      assert.match(writingRules, /visible regression/u, playbookPath);

      const lengthFallback = readMarkdownSection(
        playbookPath,
        "Length Fallback",
      );
      assert.match(
        lengthFallback,
        /project or release surface owns no different shape/u,
      );
      assert.match(lengthFallback, /150 characters/u, playbookPath);

      const verificationGate = readMarkdownSection(
        playbookPath,
        "Verification Gate",
      );
      assert.match(
        verificationGate,
        /copy or authoritative publication metadata/u,
        playbookPath,
      );
      assert.doesNotMatch(
        readProjectFile(playbookPath),
        /\u2014/u,
        playbookPath,
      );
    }
  });

  it("keeps all routed writing playbooks independently discoverable", () => {
    // Both indexes must expose each writing guide so an agent can discover the right diagnostic workflow.
    for (const readmePath of [
      "workflow/skills/playbooks/README.md",
      ".goat-flow/skill-docs/playbooks/README.md",
    ]) {
      const readme = readProjectFile(readmePath);
      assert.match(
        readme,
        /writing-human-facing-prose\.md[^\n]+correctness router/u,
      );
      assert.match(
        readme,
        /writing-diagnostics\.md[^\n]+document-level assembly[^\n]+sentence-level reader cost/u,
      );
    }
  });

  it("keeps shared report-only and interrupt freeze contracts installed", () => {
    // Users need the same report-only boundary in source and installed references.
    for (const referencePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const referenceGuidance = readProjectFile(referencePath);
      assert.match(
        referenceGuidance,
        /Report-Only Skill Contract/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /are report-only by default/,
        referencePath,
      );
      // One request can ask goat-critique for the review and the fixes, so its exception must be stated where the ban is.
      assert.match(
        referenceGuidance,
        /without a separate apply, edit, update, fix, or implement instruction, except fixes `\/goat-critique` permits in the same request/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /MUST NOT mutate the target artifact/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /a bare or ambiguous task path is context, not a direct planning request/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /a task path alone must not update `\.active`, milestone status, checkboxes, or code/,
        referencePath,
      );
    }

    // Users also need the same interruption behavior in both reference surfaces.
    for (const referencePath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      const referenceGuidance = readProjectFile(referencePath);
      assert.match(
        referenceGuidance,
        /Interrupt Freeze Protocol/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /freeze writes immediately/,
        referencePath,
      );
      assert.match(
        referenceGuidance,
        /Only run read-only status or diff checks/,
        referencePath,
      );
    }
  });

  it("keeps functional-skill Step 0 learning-loop emission doctrine installed", () => {
    // Every reference surface must tell users when prior learning was consulted.
    for (const referencePath of [
      "workflow/skills/reference/skill-preamble.md",
      ".goat-flow/skill-docs/skill-preamble.md",
    ]) {
      const learningLoopSection = readMarkdownSection(
        referencePath,
        "Learning-Loop Retrieval",
      );
      assert.match(learningLoopSection, /MUST emit/, referencePath);
      assert.match(
        learningLoopSection,
        /Relevant prior learnings:/,
        referencePath,
      );
      assert.match(learningLoopSection, /Terms searched:/, referencePath);
    }
  });

  it("keeps unexecuted manual plans at NONE priority across Standard Phase 2, Audit A3-A4 and output templates", () => {
    assertForEachTarget(canonicalSkillPaths("goat-qa"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      const phase2 = readMarkdownSection(skillPath, "Phase 2 - Gap Analysis");
      const auditMode = readMarkdownSection(skillPath, "Audit Mode");

      assert.match(
        intake,
        /check documented runs and plans; keep unexecuted plans at `NONE` and report them separately/u,
        skillPath,
      );
      assert.match(
        phase2,
        /Unexecuted plans stay `NONE` \(pending; CRITICAL Must test\)/u,
        skillPath,
      );
      assert.match(
        auditMode,
        /No applicable active test or documented run → coverage `NONE`; import or construction alone is STRUCTURAL; skipped tests earn no credit; note unexecuted plans separately/u,
        skillPath,
      );
      assert.match(
        auditMode,
        /BEHAVIOURAL=0 \(unexecuted plans use NONE=1\.0\)/u,
        skillPath,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths("goat-qa", "references/output-templates.md"),
      (referencePath) => {
        const templates = readProjectFile(referencePath);
        assert.match(
          templates,
          /Unexecuted manual plans stay Coverage Depth NONE \(Must test for CRITICAL\); list the pending plan in Covered By \/ Gap without treating it as proof/u,
          referencePath,
        );
        assert.match(
          templates,
          /Coverage: NONE \| STRUCTURAL \| PARTIAL-BEHAVIOURAL \| BEHAVIOURAL \(unexecuted manual plans stay NONE, Blocking for CRITICAL; note pending plan in Notes\)/u,
          referencePath,
        );
      },
    );
  });
});
