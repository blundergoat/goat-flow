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
        readMarkdownSection(skillPath, "Phase 2 - Check the Findings"),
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
        "Phase 3 - Settle Disagreements",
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
        readMarkdownSection(skillPath, "Phase 3 - Settle Disagreements"),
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
        readMarkdownSection(skillPath, "Phase 2 - Check the Findings"),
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
        readMarkdownSection(skillPath, "Phase 2 - Check the Findings"),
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
        readMarkdownSection(skillPath, "Phase 4 - Ask the User"),
        /If the request forbids questions or edits, follow \*\*Requests that forbid questions or edits\*\* in `references\/rubric-examples\.md` here and in Phase 5/u,
        skillPath,
      );
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Write the Report"),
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
          /\*\*Edits:\*\*[^\n]*Unless questions are also forbidden, keep both gates without file-writing choices/u,
          /Any other request keeps its records and gates/u,
        ],
        rubricPath,
      );
    });
  });

  // Users could not follow a dense table of open choices, so each choice is a short clickable question instead.
  it("asks open choices as short clickable questions", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      const phase = readMarkdownSection(skillPath, "Phase 4 - Ask the User");
      assertMatchesAll(
        phase,
        [
          /BLOCKING GATE - STOP for the human/u,
          /\*\*Questions During a Critique\*\* in `references\/interactive-intake\.md`/u,
        ],
        skillPath,
      );
      assert.doesNotMatch(
        phase,
        /Option A \(default\)|default approval|numbered overrides/u,
        skillPath,
      );
      const questionsPath = `${root}/references/interactive-intake.md`;
      assertMatchesAll(
        readMarkdownSection(questionsPath, "Questions During a Critique"),
        [
          /only choices where another answer would change a recommended edit/u,
          /clickable options and room for a typed answer/u,
          /25 words or fewer/u,
          /two realistic alternatives, then Both, Neither and Skip/u,
          /Both or Neither would make no sense[^\n]*reword the question[^\n]*leave that option out/u,
          /Vary which alternative comes first[^\n]*mark none as recommended/u,
          /limits options[^\n]*choices that did not fit[^\n]*limits questions, send batches/u,
          /A correction replaces the earlier answer/u,
          /have in common and any answer that breaks the pattern/u,
          /Without a question tool, ask one choice per message/u,
          /"Make the must-fix changes" \(A\)[^\n]*"Leave it as is" \(D\)/u,
        ],
        questionsPath,
      );
    });
  });

  // A question printed as text makes the user type an answer, so every question, including the planning interview, uses the clickable tool.
  it("asks every question as clickable multiple choice", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Boundary Commands"),
        /Ask every question as clickable multiple choice through the app's own question tool, loading it first if needed\. Without one, ask in chat/u,
        skillPath,
      );
      const intakePath = `${root}/references/interactive-intake.md`;
      assertMatchesAll(
        readMarkdownSection(intakePath, "Ask"),
        [
          /ask with clickable options through the app's own question tool/u,
          /Without a question tool, ask the batch in chat/u,
        ],
        intakePath,
      );
    });
  });

  // Users could not tell what happened or what to do after a 4,000-word reply, so the reply answers those questions and nothing else.
  it("tells the user what happened, what needs fixing and what to do", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Write the Report"),
        /\*\*Write the reply:\*\* Follow \*\*Final Reply\*\* in `references\/interactive-intake\.md`/u,
        skillPath,
      );
      const replyPath = `${root}/references/interactive-intake.md`;
      const finalReply = readMarkdownSection(replyPath, "Final Reply");
      assertMatchesAll(
        finalReply,
        [
          /200 words or fewer/u,
          /\*\*What happened:\*\*[^]*\*\*What needs fixing:\*\*[^]*\*\*What you need to do:\*\*[^]*path to the full report/u,
          /If the request asked a question[^\n]*answer it first/u,
          /which files changed, or that nothing has changed/u,
          /every must-fix change, most serious first/u,
          /25 words or fewer/u,
          /more than five, use 12 words or fewer[^\n]*may take the reply past 200 words[^\n]*Never drop one to fit/u,
          /more than five must-fix changes, recommend `\/goat-plan`/u,
          /request set its own format or length[^\n]*replaces parts 1 and 2[^\n]*What you need to do[^\n]*last line[^\n]*serious point that is unresolved and any part that was not checked/u,
          /Leave out finding IDs, severity and proof labels, reviewer names, call counts and hashes/u,
          /serious point is unresolved[^\n]*name it/u,
          /Nothing was saved[^\n]*offer to print the full report/u,
          /forbade questions[^\n]*each open choice with what you assumed/u,
          /asked about facts[^\n]*do not count towards the 200 words/u,
          /plan already covers the fixes[^\n]*recommend starting it/u,
        ],
        replyPath,
      );
      assert.match(
        readMarkdownSection(replyPath, "Questions During a Critique"),
        /If edits are allowed and a plan already covers the must-fix changes, whoever wrote it[^\n]*"Start the plan" \(A\)[^\n]*only the milestones that cover those changes[^\n]*instead of making the changes separately[^\n]*other milestones must come first[^\n]*ask before starting them/u,
        replyPath,
      );
    });
  });

  // The last question approves edits, so it has to show what the user has not read and keep unsaved findings one click away.
  it("keeps unread and unsaved findings visible in the final question", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const questionPath = `${root}/references/interactive-intake.md`;
      assertMatchesAll(
        readMarkdownSection(questionPath, "Questions During a Critique"),
        [
          /"apply all"[^\n]*optional changes[^\n]*described only in the full report/u,
          /if edits are allowed and more than five changes must be fixed[^\n]*"Plan the fixes"[^\n]*writes plan files only/u,
          /Leave out the first when nothing must be fixed or edits are forbidden/u,
          /nothing was saved[^\n]*"Show the full report"[^\n]*ask the final question again/u,
          /limits options[^\n]*"Run it again" first, then "Look deeper"/u,
        ],
        questionPath,
      );
    });
  });

  // Agents copy the example's shape, so an example that breaks the limits would teach the long reply again.
  it("keeps the example reply inside its own limits", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const replyPath = `${root}/references/interactive-intake.md`;
      const example = /```text\n(\*\*What happened\*\*[^]*?)```/u.exec(
        readMarkdownSection(replyPath, "Final Reply"),
      )?.[1];
      assert.ok(example, `${replyPath}: example reply missing`);
      const wordCount = example.trim().split(/\s+/u).length;
      assert.ok(
        wordCount <= 200,
        `${replyPath}: example is ${wordCount} words`,
      );
      const fixes = [...example.matchAll(/^\d+\. (.+)$/gmu)].map(
        ([, fix]) => fix,
      );
      const promisedCount = /(\d+) things need fixing/u.exec(example)?.[1];
      assert.equal(
        fixes.length,
        Number(promisedCount),
        `${replyPath}: example must list every fix it counts`,
      );
      const wordLimit = fixes.length > 5 ? 12 : 25;
      for (const fix of fixes) {
        const fixWords = fix.split(/\s+/u).length;
        assert.ok(
          fixWords <= wordLimit,
          `${replyPath}: ${fixWords} words: ${fix}`,
        );
      }
      assert.doesNotMatch(
        example,
        /\bF-?\d|CRITICAL|HIGH|MEDIUM|STATIC|RUNTIME|CONCERNS|Phase \d/u,
        replyPath,
      );
    });
  });

  // The wording check runs before the report check, so the text that passed the report check is the text the user reads.
  it("runs goat-clarity on questions and the reply before the user sees them", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Write the Report"),
        /\*\*Write the reply:\*\*[^\n]*\*\*Check the Wording\*\*[^]*\*\*Phase 5\.5/u,
        skillPath,
      );
      const replyPath = `${root}/references/interactive-intake.md`;
      assertMatchesAll(
        readMarkdownSection(replyPath, "Check the Wording"),
        [
          /Before the user sees a batch of questions or the final reply, run `goat-clarity` on that text/u,
          /\*\*Draft from Another Skill\*\* rule/u,
          /Keep its summary out of chat/u,
          /changes a fact, choice or limit[^\n]*keep your wording/u,
          // The report check looks only for contradictions, so a fix missing from the reply would otherwise go unnoticed.
          /compare the final reply with the report[^\n]*every must-fix change, every serious unresolved point and every part that was not checked[^\n]*before the report check/iu,
        ],
        replyPath,
      );
      for (const askingSection of ["Ask", "Questions During a Critique"]) {
        assert.match(
          readMarkdownSection(replyPath, askingSection),
          /\*\*Check the Wording\*\*/u,
          `${replyPath}: ${askingSection}`,
        );
      }
    });
  });

  // Gate names, phase numbers and codes are instructions to the agent; printed in chat, they hide what the user needs to do.
  it("keeps internal labels out of messages to the user", () => {
    assertForEachTarget(CRITIQUE_ROOTS, (root) => {
      const skillPath = `${root}/SKILL.md`;
      const outputFormat = readMarkdownSection(skillPath, "Output Format");
      assertMatchesAll(
        outputFormat,
        [
          /\*\*Plain words:\*\*[^\n]*every progress update, question and reply/u,
          /Phase numbers, gate names, agent letters[^\n]*belong in the saved record/u,
          /progress update to one sentence/u,
        ],
        skillPath,
      );
      assert.doesNotMatch(
        outputFormat,
        /Gates[^\n]*retain full detail/u,
        skillPath,
      );
      assert.match(
        readMarkdownSection(skillPath, "Phase 5 - Write the Report"),
        /Open each finding with two or three plain sentences: what is wrong and where, why it matters, how it was checked/u,
        skillPath,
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
        readMarkdownSection(skillPath, "Phase 5 - Write the Report"),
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
