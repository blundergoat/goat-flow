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
  assertTimingObligationsDocumented,
  countSkillBodyWords,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readProjectFile,
  CANONICAL_SKILL_ROOT,
} from "./skill-hardening.helpers.js";

const ISSUE_FORMAT_PATH =
  "workflow/skills/goat-plan/references/issue-format.md";

describe("skill hardening contracts: goat-plan (1/2)", () => {
  it("carries one timing and forecast contract into every installed harness", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const breakdown = readMarkdownSection(
        skillPath,
        "Phase 1 - Milestone Breakdown",
      );
      const betweenMilestones = readMarkdownSection(
        skillPath,
        "Phase 3 - Between Milestones",
      );

      assert.match(
        breakdown,
        /Before starting or resuming milestone work, read `references\/milestone-examples\.md` → Timing receipts/u,
        skillPath,
      );
      // The counting, fixed-minute and range rules live in the reference, so the skill must send authors there first.
      assert.match(
        breakdown,
        /Before drafting or revising forecasts, read `references\/milestone-examples\.md` → Effort Estimates/u,
        `${skillPath}: authors can write a forecast without reading its rules`,
      );
      assert.match(
        breakdown,
        /0\.5-2\.5-6 min\/unit/u,
        `${skillPath}: cold-start prior is missing`,
      );
      assert.match(
        breakdown,
        /scope changes.*reforecast.*before implementation/isu,
        `${skillPath}: scope drift does not block on a fresh forecast`,
      );
      assert.match(
        betweenMilestones,
        /Timing receipts: finalize before Actual/u,
        skillPath,
      );
      assert.match(
        betweenMilestones,
        /instead of inventing minutes/u,
        skillPath,
      );
      assert.match(
        betweenMilestones,
        /Calibration eligibility starts at `complete` with reconciled measured time/u,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/milestone-examples.md",
      ),
      (referencePath) => {
        // Planning-time grammar and execution-time receipts are separate sections; the obligations span both.
        const effortEstimates = readMarkdownSection(
          referencePath,
          "Effort Estimates",
        );
        const timing = readMarkdownSection(referencePath, "Timing receipts");
        assertTimingObligationsDocumented(
          `${effortEstimates}\n${timing}`,
          referencePath,
        );
        assert.match(
          effortEstimates,
          /0\.5-2\.5-6 min\/unit/u,
          `${referencePath}: cold-start prior is missing`,
        );
        assert.match(
          effortEstimates,
          /\[HUMAN\].*excluded.*agent work units/isu,
          `${referencePath}: human-only work is not excluded from agent forecasts`,
        );
        // The skill only points here, so an author who loses one of these rules cannot find it anywhere else.
        for (const forecastRule of [
          /`\[FIXED\]` are excluded from agent work units/u,
          /add the fixed minutes once to each rounded bound/u,
          /source: <project receipt count and quantiles/u,
          /A basis requires its derived range\/headline in both modes/u,
          /Legacy points and range-only estimates remain valid/u,
          /Paste the forecast lines `plans check` prints/u,
          /Writable modes apply corrections and rerun; read-only modes only propose them/u,
        ]) {
          assert.match(effortEstimates, forecastRule, referencePath);
        }
        assert.doesNotMatch(
          effortEstimates,
          /goat-flow plans time start/u,
          `${referencePath}: execution commands must not sit inside the planning-time grammar`,
        );
        assert.match(
          timing,
          /set exactly one rendered Status to `in-progress` or `testing-gate`, then start and inspect/u,
          referencePath,
        );
        assert.match(
          timing,
          /Pending consumes capacity but cannot Start/u,
          referencePath,
        );
        assert.match(timing, /acceptance never reopens timing/u, referencePath);
        assert.match(
          timing,
          /Authorized reset.*stop timing.*fence exact historical receipts and Actual.*Reset history.*remove their live representations.*Reopen scoped Tasks\/Proof\/Mid-implementation proof\/Exit checkboxes.*clear current Actual and stale Status reason.*`not-started`; validate/su,
          referencePath,
        );
        assert.match(
          timing,
          /Fenced history supplies no live metadata/u,
          referencePath,
        );
        assert.match(
          timing,
          /Never erase inconvenient measurements/u,
          referencePath,
        );
      },
    );
  });

  it("keeps goat-plan failure-first thinking inside the existing risk flow", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /If this plan fails, the most likely cause is/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /existing task, assumption, or Stop \/ rescope condition/,
        skillPath,
      );
    });
  });

  it("keeps goat-plan mid-implementation proof explicit and within budget", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /Mid-implementation proof/,
        `${skillPath} missing mid-proof`,
      );
      assert.match(
        skillGuidance,
        /before switching modules or after a bounded edit batch/,
        `${skillPath} missing bounded proof timing`,
      );
    });
    assert.ok(
      countSkillBodyWords("workflow/skills/goat-plan/SKILL.md") < 2500,
      "workflow goat-plan must stay below the functional-skill limit of 2500 words",
    );
  });

  it("keeps goat-plan path-only task intake read-only", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Path-only guard runs first/, skillPath);
      assert.match(
        skillGuidance,
        /Path-Only Intake \/ Read-Only Orientation/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Do NOT update `\.active`, milestone status fields, task checkboxes, or code/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /A path alone is not write approval/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Do NOT mutate `\.goat-flow\/plans\/\.active`, milestone status, checkboxes, or code/,
        skillPath,
      );
      assert.match(skillGuidance, /One session owns one milestone/u, skillPath);
      const checkpoint = skillGuidance.match(
        /\*\*CHECKPOINT \(Path-Only Intake\):\*\* ([^\n]+)/u,
      )?.[1];
      assert.ok(checkpoint, skillPath);
      // Each field tells the person who pasted a bare path one thing about the plan's state, so none may be dropped.
      for (const field of [
        "Plan pointer",
        "Active set",
        "Cap provenance",
        "Session milestone",
        "Next item",
      ]) {
        assert.ok(
          checkpoint.includes(field),
          `${skillPath}: checkpoint omits ${field}`,
        );
      }
      assert.match(
        skillGuidance,
        /With several active milestones and no selection,[\s\S]*?ask which milestone this session owns/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Read only the bounded next item: implementation task, executor proof, or human item according to status/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /CHECKPOINT \(Named-File Update\)/,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Edit \[file\] in place for \[delta\]/,
        skillPath,
      );
      assert.doesNotMatch(
        skillGuidance,
        /CHECKPOINT \(all other modes\)/,
        skillPath,
      );
    });

    const milestoneExamplePaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-plan/references/milestone-examples.md`,
    );
    assertForEachTarget(milestoneExamplePaths, (examplePath) => {
      const milestoneExample = readProjectFile(examplePath);
      assert.match(
        milestoneExample,
        /the bounded follow-up read returns only its first unchecked task line/u,
        examplePath,
      );
      const pathOnlyOutput = readMarkdownSection(
        examplePath,
        "Path-only intake",
      ).match(/```markdown\n([\s\S]*?)\n```/u)?.[1];
      assert.ok(pathOnlyOutput, examplePath);
      assert.match(pathOnlyOutput, /Cap provenance: default one/u, examplePath);
    });
  });

  // Lane metadata changes scheduling; these contracts preserve the checks that authorize a session's next action.
  it("bounds lane orientation by current cap authority and one session milestone", () => {
    const skillPath = "workflow/skills/goat-plan/SKILL.md";
    const delivery = readMarkdownSection(
      skillPath,
      "Phase 2 - Deliver Milestones",
    );
    assert.match(
      delivery,
      /filenames plus Status, Lane, and Depends on/u,
      skillPath,
    );
    assert.match(delivery, /plans check <plan-path> --strict/u, skillPath);
    assert.match(delivery, /Checker errors stop body reads/u, skillPath);
    assert.match(
      delivery,
      /--max-active.*operator supplied it for this session/u,
      skillPath,
    );
    assert.match(
      delivery,
      /otherwise omit it for canonical config or default one/u,
      skillPath,
    );
    assert.match(
      delivery,
      /Never infer a cap from the active count or borrow an earlier override/u,
      skillPath,
    );
    assert.match(
      delivery,
      /absent override is needed, stop and ask/u,
      skillPath,
    );
    assert.match(
      delivery,
      /Active means `in-progress`, `testing-gate`, or `human-verification-pending`/u,
      skillPath,
    );
    assert.match(delivery, /absent or empty Lane means `default`/u, skillPath);
    assert.match(
      delivery,
      /explicit path or user instruction selects it; select the sole active milestone automatically/u,
      skillPath,
    );
    assert.match(
      delivery,
      /Report other lanes as state, never implementation authority/u,
      skillPath,
    );
    assert.match(
      delivery,
      /Check the final join below before source work or timing/u,
      skillPath,
    );
  });

  it("keeps lane eligibility and one participating dependency join explicit", () => {
    const skillPath = "workflow/skills/goat-plan/SKILL.md";
    const lifecycle = readMarkdownSection(
      skillPath,
      "Phase 3 - Between Milestones",
    );
    const completion = readMarkdownSection(
      "workflow/skills/goat-plan/references/plan-completion.md",
      "Phase 4 - Plan Complete",
    );
    assert.match(
      readMarkdownSection(skillPath, "Phase 4 - Plan Complete"),
      /Before closing a plan, read `references\/plan-completion\.md`/u,
    );
    assert.match(
      lifecycle,
      /every dependency is complete, its lane is free, and the active count is below the cap/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /contention, show eligible IDs, lanes, and dependencies; ask, never select by number/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /Each milestone retains its own receipt and blocking human gate/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /unrelated active lanes keep their state and receipts/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /Exclude `abandoned`, `superseded`, and `deferred`; `blocked` still participates/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /participating dependency sink whose transitive dependency closure covers every other participating milestone/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /Multiple sinks or uncovered work requires a plan amendment before source work or timing/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /Authors join every participating lane tip/u,
      skillPath,
    );
    assert.match(
      lifecycle,
      /Lanes grant no writer ownership; use disjoint scopes, applicable write claims, and an agreed merge boundary/u,
      skillPath,
    );
    assert.match(
      completion,
      /unique final join is `human-verification-pending`/u,
      skillPath,
    );
    assert.match(
      completion,
      /every other participating milestone and every join dependency is complete, and no sibling active work remains/u,
      skillPath,
    );
    assert.match(completion, /Cap-one plans keep one final review/u, skillPath);
    assert.doesNotMatch(
      lifecycle,
      /no later milestone becomes active|M\[N\+1\]/u,
      skillPath,
    );
  });

  it("documents optional lanes, independent receipts, and downgrade recovery at their owners", () => {
    const examplesPath =
      "workflow/skills/goat-plan/references/milestone-examples.md";
    const examples = readProjectFile(examplesPath);
    const laneGuide = readMarkdownSection(examplesPath, "Lane lifecycle");
    assert.match(
      examples,
      /\*\*Depends on:\*\*[^\n]+\n\*\*Lane:\*\* <optional lowercase lane token>\n\*\*Effort estimate:/u,
    );
    assert.match(laneGuide, /Omitted or empty Lane means `default`/u);
    // Only someone moving to an older release needs the downgrade steps, so the CLI guide is their one home.
    assert.doesNotMatch(examples, /older checker|downgrade/iu);

    // The lifecycle rules live with goat-plan; the shared conventions only point there.
    const skillPath = "workflow/skills/goat-plan/SKILL.md";
    const betweenMilestones = readMarkdownSection(
      skillPath,
      "Phase 3 - Between Milestones",
    );
    const planComplete = readMarkdownSection(
      "workflow/skills/goat-plan/references/plan-completion.md",
      "Phase 4 - Plan Complete",
    );
    assert.match(
      betweenMilestones,
      /Each milestone retains its own receipt and blocking human gate; unrelated active lanes keep their state and receipts/u,
    );
    assert.match(
      betweenMilestones,
      /After approval for a non-final milestone, complete it/u,
    );
    assert.match(
      betweenMilestones,
      /Capture learnings only after verification failure, course correction or explicit request/u,
    );
    assert.match(planComplete, /no sibling active work/u);
    assert.match(
      planComplete,
      /State forecast against recorded totals per `issue-format\.md` → Forecast presentation/u,
    );
    // Folding dropped work into the totals would make the closing comparison describe work nobody delivered.
    assert.match(
      planComplete,
      /across participating milestones, including this pending final one.*Show abandoned, deferred and superseded estimates and recorded time separately/u,
    );
    assert.doesNotMatch(betweenMilestones, /no later milestone activates/u);

    const conventions = readMarkdownSection(
      "workflow/skills/reference/skill-conventions.md",
      "Milestone Lifecycle (goat-plan)",
    );
    assert.match(
      conventions,
      /`goat-plan` owns milestone status, lanes, receipts, human gates, and the final join/u,
    );
    assert.match(
      conventions,
      /never changes a status, lane, receipt, or another lane's work/u,
    );
    assert.doesNotMatch(conventions, /^\d\. /mu);

    const cli = readProjectFile("docs/cli.md");
    assert.match(cli, /plans\.maxActiveMilestones/u);
    assert.match(
      cli,
      /At cap one, `active:` rows omit the lane and cap, and strict checks report `multiple active milestones`/u,
    );
    assert.match(cli, /lane names grant no writer ownership/u);
    assert.match(
      cli,
      /Before using an older checker, stop every extra open receipt, retain one active milestone/u,
    );
    assert.match(
      cli,
      /restore prior states only after lane-cap support returns, preserving task and receipt history/u,
    );
    assert.match(
      cli,
      /One span is open per milestone file; separate valid lanes may hold simultaneous spans/u,
    );
  });

  it("makes explicit no-write signals outrank named-file mutation verbs", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      const pathOnlyIndex = intake.indexOf("**0: Path-Only Intake");
      const readOnlyIndex = intake.indexOf("**No-file guard: Mode R or 2**");
      const namedFileIndex = intake.indexOf("**1: Named-File Update**");

      assert.notEqual(
        readOnlyIndex,
        -1,
        `${skillPath}: missing early no-file guard`,
      );
      assert.notEqual(
        namedFileIndex,
        -1,
        `${skillPath}: missing named-file update mode`,
      );
      assert.ok(
        pathOnlyIndex !== -1 &&
          pathOnlyIndex < readOnlyIndex &&
          readOnlyIndex < namedFileIndex,
        `${skillPath}: explicit no-write signals lose first-match selection`,
      );
      assert.match(
        intake,
        /reporting-only\/no-file constraints forbid writes: reconcile\/audit requests select read-only Mode R; other requests select Mode 2\. No-implementation alone does not forbid plan edits/u,
        `${skillPath}: plan-file and implementation permissions are conflated`,
      );
      assert.match(
        intake,
        /Named-File Update.*explicit plan edits, including reconcile-and-fix with implementation prohibited/su,
        `${skillPath}: authorized named-plan edits lose their update mode`,
      );
      const modeIds = Array.from(
        intake.matchAll(/^\*\*([0-4R]): .+?\*\*/gmu),
        (match) => match[1],
      );
      assert.deepEqual(
        modeIds,
        ["0", "1", "R", "2", "3", "4"],
        `${skillPath}: list each mode once; retain the inline fallback after reconciliation`,
      );
      const delivery = readMarkdownSection(
        skillPath,
        "Phase 2 - Deliver Milestones",
      );
      // Every admitted plan mode needs matching delivery guidance so the agent can finish the user's selected workflow.
      for (const modeId of new Set(modeIds)) {
        assert.ok(
          delivery.includes(`### Mode ${modeId}:`),
          `${skillPath}: intake mode ${modeId} has no matching delivery block`,
        );
      }
    });
  });

  it("routes dispatcher build handoffs to File-Write with milestone gates", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      const noFileIndex = intake.indexOf("**No-file guard: Mode R or 2**");
      const existingPlanIndex = intake.indexOf(
        "**Existing plan: resume to ACT**",
      );
      const handoffIndex = intake.indexOf("**Build handoff: Mode 3 or 4**");
      const inlineIndex = intake.indexOf("**2: Read-Only Analysis**");

      // A reporting-only request must still win before carried build authority is considered.
      assert.ok(
        noFileIndex !== -1 &&
          noFileIndex < handoffIndex &&
          handoffIndex < inlineIndex,
        `${skillPath}: build handoff must follow the no-file guard and precede the inline fallback`,
      );
      // Starting an existing milestone must win before a carried build brief writes a second plan for the same work.
      assert.ok(
        noFileIndex < existingPlanIndex && existingPlanIndex < handoffIndex,
        `${skillPath}: existing-plan resume must follow the no-file guard and precede the build handoff`,
      );
      assert.match(
        intake,
        /start, resume or implement the current or a named milestone of an existing plan \(its path, or the valid `\.active` plan\) writes no new milestones: confirm the milestone \(ask when the plan records none\), apply Phase 3 lane eligibility, then continue to ACT; Phase 3 gates it\. A new build brief is never a resume\./u,
        `${skillPath}: resuming an existing plan can re-plan its milestones, skip milestone gates, or capture a new build brief`,
      );
      assert.match(
        intake,
        /`return-to-implement` build\/change brief authorizes gitignored planning artifacts, never Mode 2 or Ask First boundaries: Hotfix\/Small Feature selects Mode 3; Standard\+ selects Mode 4/u,
        `${skillPath}: a carried build loses its plan-file authority or its complexity split`,
      );
      assert.match(
        intake,
        /Post-plan return then continues to ACT; Phase 3 gates each milestone/u,
        `${skillPath}: a carried build can reach implementation without milestone gates`,
      );
      const delivery = readMarkdownSection(
        skillPath,
        "Phase 2 - Deliver Milestones",
      );
      assert.match(
        delivery,
        /^### Mode 4: File-Write \(Standard\+\)$/mu,
        `${skillPath}: the Mode 4 heading admits a second file-write trigger`,
      );
    });
  });

  it("saves files for a plain planning request and answers an approach question in chat", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      assert.match(
        intake,
        /\*\*2: Read-Only Analysis\*\* - a question about approach \("how would you approach this\?"\) or a plan wanted in chat/u,
        `${skillPath}: a question about approach can write plan files`,
      );
      // Without a stated default, "/goat-plan add CSV export" could end in chat with nothing saved.
      for (const mode of ["3: Small File-Write", "4: File-Write (Standard+)"]) {
        assert.ok(
          intake.includes(`**${mode}** - any other planning request for `),
          `${skillPath}: mode ${mode} no longer takes a plain planning request`,
        );
      }
      assert.match(
        intake,
        /holds only plan folders, list those and ask/u,
        `${skillPath}: a pointer to a folder of plans dead-ends the lookup`,
      );
    });
    assert.match(
      readProjectFile("docs/skills.md"),
      /a planning request saves plan files, while a question about approach/u,
    );
  });

  it("corrects only wrong totals when a saved milestone fails its check", () => {
    // A trial agent changed the plan to pass the check and started work, so the one edit it may make must be explicit.
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/milestone-examples.md",
      ),
      (referencePath) => {
        // Resuming work never opens Effort Estimates, so the rule has to sit in the section that every check and timer loads.
        assert.match(
          readMarkdownSection(referencePath, "Find the command"),
          /Before activating or resuming, require a strict pass\. If only totals are wrong, correct and report them, then rerun\. For any other error, change nothing and ask\./u,
          referencePath,
        );
        assert.match(
          readMarkdownSection(referencePath, "Effort Estimates"),
          /Writable modes apply corrections and rerun; read-only modes only propose them\. For saved work, follow Find the command\./u,
          referencePath,
        );
      },
    );
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      assert.match(
        readMarkdownSection(skillPath, "Phase 3 - Between Milestones"),
        /\*\*Owner activation\/resume:\*\* Require authorization, a strict pass, lane checks/u,
        skillPath,
      );
      assert.match(
        readProjectFile(skillPath),
        /supersession or deferral\. Corrected totals need only reporting\./u,
        skillPath,
      );
    });
    assert.match(
      readProjectFile("docs/skills.md"),
      /If only a total is wrong, the agent corrects it, tells you and carries on\. Other errors wait for your answer\./u,
    );
  });

  it("says what to do when the goat-flow command is missing", () => {
    assert.match(
      readMarkdownSection(
        "workflow/skills/goat-plan/SKILL.md",
        "Step 0 - Intake",
      ),
      /Before checks or timing, follow `references\/milestone-examples\.md` → Find the command/u,
    );
    const fallback = readMarkdownSection(
      "workflow/skills/goat-plan/references/milestone-examples.md",
      "Find the command",
    );
    assert.match(
      fallback,
      /verify trusted paths and matching versions.*`npx --no --offline -- @blundergoat\/goat-flow@<goat-flow-skill-version> --version`/u,
    );
    // An untrusted project can supply its own copy, so the lookup has to start somewhere else.
    assert.match(
      fallback,
      /For an untrusted project, look from a folder outside it/u,
    );
    // Finding an npx copy does not replace a wrong version that plain `goat-flow` still starts.
    assert.match(
      fallback,
      /Use the matching command for every check and timer/u,
    );
    assert.match(fallback, /offer one download with consent and recheck/u);
    // A plan check or time that never happened must not be reported as a pass or as measured minutes.
    assert.match(
      fallback,
      /report checks unrun and block activation\. Preserve checker failures/u,
    );
  });

  it("keeps an inline Small plan compact when file writing is authorized later", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const delivery = readMarkdownSection(
        skillPath,
        "Phase 2 - Deliver Milestones",
      );
      const transition = delivery.match(/^\*\*Transition out:\*\* .+$/mu)?.[0];
      assert.ok(transition, `${skillPath}: missing inline-to-file transition`);
      assert.match(
        transition,
        /Hotfix\/Small Feature.*Mode 3.*Standard\+.*Mode 4/u,
        `${skillPath}: an approved Small plan must keep compact Mode 3 rendering`,
      );
    });
  });

  it("orders goat-plan path-only classification before bounded retrieval and plan reads", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      const classifyIndex = skillGuidance.indexOf(
        "1. **Classify the input shape before any plan-state read.**",
      );
      const retrievalIndex = skillGuidance.indexOf(
        "2. **Run learning-loop retrieval before mode-specific reads.**",
      );
      const planStateIndex = skillGuidance.indexOf(
        "3. **Inspect existing plan state only after retrieval.**",
      );
      const modeIndex = skillGuidance.indexOf("4. **Pick exactly one mode.**");

      assert.notEqual(
        classifyIndex,
        -1,
        `${skillPath}: missing classification`,
      );
      assert.notEqual(retrievalIndex, -1, `${skillPath}: missing retrieval`);
      assert.notEqual(
        planStateIndex,
        -1,
        `${skillPath}: missing plan-state step`,
      );
      assert.notEqual(modeIndex, -1, `${skillPath}: missing mode selection`);
      assert.ok(
        classifyIndex < retrievalIndex &&
          retrievalIndex < planStateIndex &&
          planStateIndex < modeIndex,
        `${skillPath}: Step 0 order is ambiguous`,
      );
      assert.match(
        skillGuidance,
        /For path-only intake, search only for plan-orientation and task-state failure classes/u,
        `${skillPath}: path-only retrieval is not bounded to orientation`,
      );
      assert.match(
        skillGuidance,
        /Do not retrieve implementation-domain learnings from the task path/u,
        `${skillPath}: path-only intake can load unrelated implementation context`,
      );
    });
  });

  it("lets goat-plan File-Write persist without phase-one approval or critique handoff", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Small File-Write/, skillPath);
      assert.match(skillGuidance, /no Phase 1 approval pause/, skillPath);
      assert.match(
        skillGuidance,
        /Write (?:compact|Standard or triggered high-risk) artifacts immediately/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /MUST NOT invoke or prompt for `\/goat-critique`/,
        skillPath,
      );
      assert.doesNotMatch(skillGuidance, /After Phase 1 approval/, skillPath);
      assert.doesNotMatch(
        skillGuidance,
        /Approve milestones and start implementing/,
        skillPath,
      );
      assert.doesNotMatch(
        skillGuidance,
        /delegated alternatives pass before writing milestone files/,
        skillPath,
      );
    });
  });

  it("keeps goat-plan amendments behind the milestone approval gate", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(
        skillGuidance,
        /After approval for a non-final milestone, complete it, re-read\/update the selected eligible milestone/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /do not mark it complete in Phase 3/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /Human-requested changes return the milestone to `in-progress`; this applies only to the reviewed milestone; never amend silently/u,
        skillPath,
      );
    });

    // A user reaches this example after an assumption fails during milestone verification.
    const milestoneExamplePaths = [CANONICAL_SKILL_ROOT].map(
      (skillRoot) => `${skillRoot}/goat-plan/references/milestone-examples.md`,
    );

    assertForEachTarget(milestoneExamplePaths, (examplePath) => {
      const milestoneExample = readProjectFile(examplePath);
      assert.match(milestoneExample, /Proposed M02 amendment/, examplePath);
      assert.match(milestoneExample, /No plan file changed yet/, examplePath);
      assert.match(milestoneExample, /After the human approves/, examplePath);
      assert.match(
        milestoneExample,
        /applies the M02 amendment before changing statuses/,
        examplePath,
      );
      assert.doesNotMatch(milestoneExample, /already amended/, examplePath);
    });
  });

  it("keeps goat-plan ISSUE close-out conditional for compact Small plans", () => {
    const triggers =
      /only for a requested GitHub brief, multiple milestones, or shared requirements and budget/u;
    assert.match(
      readMarkdownSection(ISSUE_FORMAT_PATH, "When to emit it"),
      triggers,
    );
    assert.match(readMarkdownSection("docs/skills.md", "/goat-plan"), triggers);
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const artifactRules = readMarkdownSection(
        skillPath,
        "Phase 2 - Deliver Milestones",
      );
      assert.match(artifactRules, triggers, skillPath);
    });
  });

  // The close-out gate must name ISSUE sections its format owner actually defines, so derive both names from that owner.

  it("closes ISSUE work through the section names its format owner defines", () => {
    const issueFormat = readProjectFile(ISSUE_FORMAT_PATH);
    const tickedSectionMatch =
      /completion ticks verified (\w+) instead of rewriting requirements/u.exec(
        issueFormat,
      );
    const stableSectionMatch = /Preserve stable requirements in (\w+);/u.exec(
      issueFormat,
    );
    assert.ok(
      tickedSectionMatch,
      `${ISSUE_FORMAT_PATH} must name the ISSUE section completion ticks`,
    );
    assert.ok(
      stableSectionMatch,
      `${ISSUE_FORMAT_PATH} must name the ISSUE section that stays stable`,
    );

    const tickedSectionName = tickedSectionMatch[1];
    const stableSectionName = stableSectionMatch[1];

    // Both names must be real ISSUE headings; otherwise the close-out gate sends authors to a section that does not exist.
    assertForEachTarget(
      [tickedSectionName, stableSectionName],
      (sectionName) => {
        assert.match(
          issueFormat,
          new RegExp(`^## ${sectionName}$`, "mu"),
          `${ISSUE_FORMAT_PATH} must define a ${sectionName} section`,
        );
      },
    );

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/plan-completion.md",
      ),
      (skillPath) => {
        const completionGate = readMarkdownSection(
          skillPath,
          "Phase 4 - Plan Complete",
        );

        assert.match(
          completionGate,
          new RegExp(
            `when \`ISSUE\\.md\` exists, every ISSUE ${tickedSectionName} item`,
            "u",
          ),
          skillPath,
        );
        assert.match(
          completionGate,
          new RegExp(`Keep ${stableSectionName} stable`, "u"),
          skillPath,
        );

        // How and What are not ISSUE sections; naming them sends close-out to a heading the format owner does not define.
        assert.doesNotMatch(
          completionGate,
          /ISSUE How item|Keep What as/u,
          skillPath,
        );
      },
    );
  });

  // Effort guidance exists to change agent behaviour; pin it so compaction cannot silently drop it.

  it("keeps goat-plan effort estimation agent-calibrated and plan-level", () => {
    assertForEachTarget(canonicalSkillPaths("goat-plan"), (skillPath) => {
      const skillGuidance = readProjectFile(skillPath);
      assert.match(skillGuidance, /Effort estimate \(agent-time\)/, skillPath);
      assert.match(skillGuidance, /Never use duration intuition/, skillPath);
      assert.match(skillGuidance, /~70\/20\/10 stays advisory/, skillPath);
      assert.match(
        skillGuidance,
        /goat-flow plans check \.goat-flow\/plans\/<active> --strict/,
        skillPath,
      );
      assert.match(skillGuidance, /records structured `Actual:`/, skillPath);
      assert.match(
        skillGuidance,
        /start it only when `Depends on` permits/u,
        skillPath,
      );
      assert.match(
        skillGuidance,
        /rerun only stale\/failed checks or when risk requires it/,
        skillPath,
      );
    });

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-plan",
        "references/milestone-examples.md",
      ),
      (examplePath) => {
        const milestoneExample = readProjectFile(examplePath);
        assert.match(milestoneExample, /## Effort Estimates/, examplePath);
        assert.match(milestoneExample, /\*\*Actual:\*\*/, examplePath);
        assert.match(
          milestoneExample,
          /Plan\/admin overhead: n min other/,
          examplePath,
        );
        assert.match(
          milestoneExample,
          /must reproduce product\/proof\/other categories and headline/,
          examplePath,
        );
        assert.match(
          milestoneExample,
          /70\/20\/10 is diagnostic, never a quota\/gate/,
          examplePath,
        );
        assert.equal(
          milestoneExample.match(
            /\*\*Effort estimate:\*\* ~<total> min agent-time \(<product> product \/ <proof> proof \/ <other> other\)/gu,
          )?.length,
          2,
          `${examplePath}: both plan templates must show the strict effort grammar`,
        );
        assert.match(
          milestoneExample,
          /## Deferred and Backlog Routing/,
          examplePath,
        );
      },
    );
  });
});
