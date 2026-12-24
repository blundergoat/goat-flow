/**
 * Pin how goat-critique settles evidence, disputes and restricted requests before it gives a verdict.
 *
 * Each check binds to the section a host or reviewer reads at that step. These checks prove the written rules are present;
 * how an agent follows them is proven by running a critique.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  assertForEachTarget,
  assertMatchesAll,
  readMarkdownSection,
  readProjectFile,
} from "./skill-hardening.helpers.js";

const CRITIQUE_ROOTS = [
  "workflow/skills/goat-critique",
  ".agents/skills/goat-critique",
  ".claude/skills/goat-critique",
  ".github/skills/goat-critique",
] as const;

describe("goat-critique evidence and dispute rules", () => {
  // Users act on the coverage summary and the verdict, so a claim that fails its check must be settled before either is written.
  it("settles failed evidence checks before deciding what needs cross-examination", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assertMatchesAll(
        readMarkdownSection(skillPath, "Phase 2 - Compare and Verify"),
        [
          /Settle every failed or unsupported claim here using \*\*Evidence routing\*\* in `references\/sub-agent-directives\.md`, then reclassify \(step 2\) from surviving sources/u,
          /first match wins: \*\*Split\*\*[^\n]*any two agents ≥2 severity levels apart, or explicit reject vs blocking[^\n]*\*\*Consensus\*\*[^\n]*\*\*Unique\*\*/u,
        ],
        skillPath,
      );
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Evidence routing"),
        [
          /\*\*Correct\*\* it when the source supports a narrower claim/u,
          /\*\*Withdraw\*\* it when the source disproves it/u,
          /Send an unsupported HIGH or CRITICAL claim, or an unsupported side of a split, to cross-examination before it can become an open question/u,
          /Move an unsupported lower claim to Open Questions/u,
          /Agent A's downstream claims without a named target/u,
          /unsupported claim never sets the gate/iu,
          /HIGH\/MEDIUM\/LOW is Split even though neighbouring pairs agree/u,
          /Two HIGH sources reduced to one leave a unique HIGH, which needs cross-examination/u,
          /adjacent ratings would change the verdict[^\n]*evidenced impact[^\n]*state the reason once/u,
        ],
        directivesPath,
      );
    });
  });

  // A reviewer name or vote count tells the examiner which answer is popular instead of which one the source supports.
  it("examines each claim from the source without reviewer labels", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      const crossExamination = readMarkdownSection(
        skillPath,
        "Phase 3 - Cross-Examine",
      );
      assertMatchesAll(
        crossExamination,
        [
          /no split and no unique or unsupported HIGH\/CRITICAL finding/u,
          /follow \*\*Cross-examination\*\* in `references\/sub-agent-directives\.md`/u,
          /the source and the claims without reviewer labels/u,
          /decide each claim separately/iu,
        ],
        skillPath,
      );
      assert.doesNotMatch(
        crossExamination,
        /Agent [ABC] says|Only one critique raised/u,
        skillPath,
      );
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Cross-examination"),
        [
          /whichever reviewers raised them/u,
          /at most three examiners with three calls each/u,
          /Leave out reviewer names, vote counts and the host's own view/u,
          /supports it, disproves it or does not settle it/u,
          /\*\*Supported:\*\* `RESOLVED`/u,
          /\*\*Disproved:\*\* `RETRACTED`/u,
          /\*\*Not settled or not answered:\*\* `STILL DISPUTED`/u,
        ],
        directivesPath,
      );
    });
  });

  // A crashed examiner says nothing about the user's artifact, so the open claim goes to the user instead of blocking the verdict.
  it("refers unanswered disputes to the user without letting them set the verdict", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assertMatchesAll(
        readMarkdownSection(skillPath, "Phase 3 - Cross-Examine"),
        [
          /Examiner failure, timeout or missing evidence leaves the item `STILL DISPUTED` for Phase 4/u,
          /Only surviving evidenced defects set the gate/u,
        ],
        skillPath,
      );
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Cross-examination"),
        [
          /partial return leaves only the unanswered items `STILL DISPUTED`/u,
          /Record the failure as a limit; it never becomes an artifact defect/u,
        ],
        directivesPath,
      );
      // The audit must follow the same rule, or it would mark a correct verdict as wrong.
      const rubricPath = `${root}/references/rubric-examples.md`;
      assert.match(
        readMarkdownSection(rubricPath, "Meta-audit rubric (Phase 5.5)"),
        /Gate-finding match[^\n]*Count only Validated Findings, never Open Questions or unanswered Human Decisions/u,
        rubricPath,
      );
    });
  });

  // A withdrawn finding left in the coverage summary would tell the user a problem still exists.
  it("refreshes coverage when findings change", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 2 - Compare and Verify"),
        /refresh affected rows whenever findings change/u,
        skillPath,
      );
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Result envelope"),
        [
          /Refresh affected rows after spot-checks, cross-examination and human decisions/u,
          /point merged findings at the surviving ID and remove withdrawn IDs/u,
          /fully verified scope becomes `checked-clean` and a partly verified one `unassessed`/u,
          /Never drop an unassessed scope or its reason/u,
        ],
        directivesPath,
      );
    });
  });
});

describe("goat-critique reviewer instructions", () => {
  // Reviewers run in isolation, so an instruction about other reviewers can only be answered by guessing.
  it("asks each reviewer only for what an isolated reviewer can know", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      const directives = readProjectFile(directivesPath);
      assertMatchesAll(
        directives,
        [
          /naming the evidence re-read and the residual uncertainty/u,
          /MUST return at least one ranked alternative, even on a clean result/u,
          /Recommend it only when the evidence favours it/u,
          /A claim without a named target is unsupported/u,
        ],
        directivesPath,
      );
      assert.doesNotMatch(
        directives,
        /convergence with other agents|MUST recommend at least one alternative|gets retracted in Phase 3/u,
        directivesPath,
      );
    });
  });

  // Partial reading must not look like full coverage, so a reviewer handed a cut-off file has to say so.
  it("makes reviewers disclose missing or oversized inputs", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      // Agents A and B can fill a gap from their own reading list.
      for (const reviewerSection of [
        "Sub-agent A (Risk Focus - backward-looking context)",
        "Sub-agent B (Alternatives Focus - current-state context)",
      ]) {
        assertMatchesAll(
          readMarkdownSection(directivesPath, reviewerSection),
          [
            /If an input is missing, truncated or too large, say which/u,
            /use remaining calls on this list to fill the gap/u,
            /mark what you did not verify `unassessed`/u,
            /Never claim full coverage from a truncated packet/u,
          ],
          `${directivesPath}: ${reviewerSection}`,
        );
      }
      // Agent C has no reading list, so filling a gap itself would break its isolation.
      assertMatchesAll(
        readMarkdownSection(
          directivesPath,
          "Sub-agent C (Fresh Eyes - NO project context)",
        ),
        [
          /If any of it is missing or truncated, say so, mark that scope `unassessed` and read nothing else/u,
        ],
        directivesPath,
      );
    });
  });

  // Discarding a clean review because it cites the file the user supplied wastes the only replacement that reviewer gets.
  it("accepts a supplied path and still discards an unauthorized read", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Fresh-eyes boundary and recovery"),
        [
          /A supplied reference is permitted regardless of its path/u,
          /Generic words such as tests are not navigation/u,
          /An unauthorized read is a leak even with no matching term in the response\. Discard that return/u,
        ],
        directivesPath,
      );
    });
  });

  // Whole-directory reads would spend a reviewer's five calls before it reached the artifact.
  it("bounds the extra reading each rubric adds", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const rubricPath = `${root}/references/rubric-examples.md`;
      const contextMaps = readMarkdownSection(
        rubricPath,
        "Rubric Context Maps",
      );
      assert.equal(
        contextMaps.match(/targeted INDEX-first decision hits/gu)?.length,
        5,
        rubricPath,
      );
      assert.match(
        contextMaps,
        /up to three overlapping session logs/u,
        rubricPath,
      );
      // The fixed Context split already gives A and B these inputs, so a map that repeats them hides what the rubric adds.
      assert.doesNotMatch(
        contextMaps,
        /learning-loop\/decisions\/|logs\/sessions\/|git log --oneline|footgun\/lesson hits/u,
        rubricPath,
      );
    });
  });
});

describe("goat-critique limits set by the user", () => {
  // The reply promises a count of checked facts, so a step must do the checking or the count is invented.
  it("runs the fact check that the reply reports", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 2 - Compare and Verify"),
        /`references\/sub-agent-directives\.md`[^\n]*If the request asks about facts, run \*\*Fact Check\*\* there first/u,
        skillPath,
      );
      const directivesPath = `${root}/references/sub-agent-directives.md`;
      assertMatchesAll(
        readMarkdownSection(directivesPath, "Fact Check"),
        [
          /The host owns it/u,
          /the three checks under \*\*Check an Existing Plan\*\* in `interactive-intake\.md`/u,
          /Count every fact checked/u,
          /Raise a finding when a stale fact would break a promised result or waste the work/u,
        ],
        directivesPath,
      );
      const intakePath = `${root}/references/interactive-intake.md`;
      assert.match(
        readMarkdownSection(intakePath, "Check an Existing Plan"),
        /Resolve every cited path[^]*Recompute stated totals[^]*Compare dated facts/u,
        intakePath,
      );
    });
  });

  // "No edits" alone must not silence the questions, and "no questions" alone must not cancel an apply the user already asked for.
  it("honours requests that forbid questions or edits", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 4 - Clarify"),
        /If the request forbids questions or edits, follow \*\*Requests that forbid questions or edits\*\* in `references\/rubric-examples\.md` here and in Phase 5/u,
        skillPath,
      );
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Synthesise"),
        /Unless edits are forbidden, save the audited report/u,
        skillPath,
      );
      const rubricPath = `${root}/references/rubric-examples.md`;
      assertMatchesAll(
        readMarkdownSection(rubricPath, "Saved records and recovery"),
        [
          /### Requests that forbid questions or edits/u,
          /Follow only what was forbidden/u,
          /\*\*Questions:\*\* instead of asking, list each open decision with its default under Human Decisions, marked unanswered/u,
          /unresolved HIGH or CRITICAL item beside the verdict, never as a blocker/u,
          /\*\*Questions:\*\*[^\n]*Skip both human gates\. Apply Must fix only if the request already asked to apply/u,
          /\*\*Edits:\*\* apply nothing, write no record and say so in How This Was Checked/u,
          /\*\*Edits:\*\*[^\n]*Unless questions are also forbidden, keep both gates without the apply option/u,
          /Any other request keeps its records and gates/u,
        ],
        rubricPath,
      );
    });
  });

  // A later session sees only the saved record, so the record must say that the user ruled out questions.
  it("does not ask a skipped question when a saved critique resumes", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const rubricPath = `${root}/references/rubric-examples.md`;
      assertMatchesAll(
        readMarkdownSection(rubricPath, "Saved records and recovery"),
        [
          /\| `human_gates` \| `open`, or `skipped` when questions are forbidden \|/u,
          /\*\*Questions:\*\*[^\n]*Save records with `human_gates: skipped`/u,
          /\| `finalized` \|[^\n]*any pending final question[^\n]*\| Final human gate, unless skipped \|/u,
          /When `human_gates` is `skipped`, keep both gates skipped; a finalized record is complete\. Otherwise, a finalized record without outcomes resumes the final human gate[^.]*; if an actual reply was not saved, ask for it again/u,
        ],
        rubricPath,
      );
    });
  });

  // Choosing to apply a critique is not approval for a protected boundary the project asks about separately.
  it("keeps Ask First approval when applying fixes", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Synthesise"),
        /Ask First boundaries still need their own approval/u,
        skillPath,
      );
    });
  });

  // The guard reads a report as text only when the heredoc feeds the save command directly.
  it("tells the host how to pass a report to the save command", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const rubricPath = `${root}/references/rubric-examples.md`;
      assert.match(
        readMarkdownSection(rubricPath, "Saved records and recovery"),
        /quoted heredoc \(`<<'EOF'`\) directly on that command/u,
        rubricPath,
      );
    });
  });

  // Saying a mode was removed hints that a reader could still ask for it.
  it("states that no quick mode exists", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      const boundaries = readMarkdownSection(skillPath, "Boundary Commands");
      assert.match(
        boundaries,
        /There is no quick mode: one context/u,
        skillPath,
      );
      assert.doesNotMatch(boundaries, /Quick mode was removed/u, skillPath);
    });
  });

  // The accepted decision and the skill must agree on when a finding may become an open question.
  it("matches the accepted decision on open questions", () => {
    const decisionPath =
      ".goat-flow/learning-loop/decisions/ADR-021-goat-critique-full-mode-only.md";
    assert.match(
      readMarkdownSection(decisionPath, "Consequences"),
      /Open Questions appear only when cross-examination was inconclusive[^\n]*splits and HIGH or CRITICAL findings[^\n]*lower-severity finding without evidence may become an open question directly/u,
      decisionPath,
    );
  });
});
