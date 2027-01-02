/**
 * Pin goat-qa's authority to run a target project's existing checks without writing tests or fixing code.
 * Check that the skill, dispatcher, public descriptions and decision record agree on that authority.
 * Check the scenario templates and approval rules in each installed copy. Registered skill trials exercise live behavior.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  assertForEachTarget,
  assertMatchesAll,
  readMarkdownSection,
  readProjectFile,
} from "./skill-hardening.helpers.js";

const QA_ROOTS = [
  "workflow/skills/goat-qa",
  ".agents/skills/goat-qa",
  ".claude/skills/goat-qa",
  ".github/skills/goat-qa",
] as const;

const DISPATCHER_PATHS = [
  "workflow/skills/goat/SKILL.md",
  ".agents/skills/goat/SKILL.md",
  ".claude/skills/goat/SKILL.md",
  ".github/skills/goat/SKILL.md",
] as const;

const PREAMBLE_PATHS = [
  "workflow/skills/reference/skill-preamble.md",
  ".goat-flow/skill-docs/skill-preamble.md",
] as const;

/**
 * Read one H3 template block from the QA output reference, up to the next named template.
 * The reference's fenced templates contain their own H3 headings, so a generic H3 splitter would stop too early.
 *
 * @param templatesPath - output reference to read
 * @param startHeading - start of the H3 heading that opens the wanted template
 * @param endHeading - start of the H3 heading that opens the following template
 * @returns the template text between the two headings; a missing heading fails the assertion
 */
function readTemplateBlock(
  templatesPath: string,
  startHeading: string,
  endHeading: string,
): string {
  const content = readProjectFile(templatesPath);
  const start = content.indexOf(startHeading);
  const end = content.indexOf(endHeading);
  assert.notEqual(start, -1, `${templatesPath}: missing ${startHeading}`);
  assert.ok(
    end > start,
    `${templatesPath}: missing ${endHeading} after ${startHeading}`,
  );
  return content.slice(start, end);
}

describe("goat-qa existing-test execution", () => {
  it("routes requested recordings from authorized browser execution", () => {
    assertForEachTarget(QA_ROOTS, (root) => {
      const checks = readMarkdownSection(
        `${root}/references/execution.md`,
        "Browser Checks",
      );
      assert.match(
        checks,
        /execution is authorized and the user requests a recording[^\n]*manual-test-gif\.md[^\n]*Set `TESTED_SIZE` to the size the check uses/u,
      );
    });
  });

  it("captures the selected PR and checkout at intake", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      assertMatchesAll(
        intake,
        [
          /PR number, URL, target branch and head SHA at intake/u,
          /checkout branch, commit and working-tree state before the first project check/u,
        ],
        skillPath,
      );
    });
  });

  it("runs a named check alone without inventing a diff or claiming coverage", () => {
    assertForEachTarget(QA_ROOTS, (root) => {
      const intake = readMarkdownSection(`${root}/SKILL.md`, "Step 0 - Intake");
      assert.match(
        intake,
        /named checks only[^\n]+Existing Checks[^\n]+skip Phases 1-3/iu,
        root,
      );
      const checks = readMarkdownSection(
        `${root}/references/execution.md`,
        "Existing Checks",
      );
      assert.match(
        checks,
        /named checks only[^\n]+requested checks[^\n]+required/iu,
        root,
      );
      assert.match(
        readProjectFile(`${root}/references/output-templates.md`),
        /named checks only[^\n]+Existing-Test Results[^\n]+Verification Integrity[^\n]+no coverage/iu,
        root,
      );
    });
  });

  it("opens each report with one tested or assessed revision", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/output-templates.md`;
      const templates = readProjectFile(path);
      const firstLines = Array.from(
        templates.matchAll(/^```markdown\r?\n([^\r\n]*)/gmu),
        (match) => match[1],
      );
      assert.deepEqual(
        firstLines,
        [
          "Assessed: [revision identity]",
          ...Array<string>(5).fill(
            "[Tested: or Assessed:] [revision identity]",
          ),
        ],
        path,
      );
      assertMatchesAll(
        templates,
        [
          /`Tested:` when .*ran a project check/u,
          /`Assessed:` when .*ran none/u,
          /combined Standard response, print the identity line once/u,
          /flag the mismatch/u,
        ],
        path,
      );
    });
  });

  it("lets QA run existing checks while it still never writes tests or fixes code", () => {
    // Every installed copy is what a user's agent loads, so each must carry the execution boundary.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const content = readProjectFile(skillPath);
      assert.doesNotMatch(content, /neither writes nor runs tests/u, skillPath);
      assert.doesNotMatch(
        content,
        /NEVER:[^\n]*Run or write tests/u,
        skillPath,
      );
      assertMatchesAll(
        content,
        [
          /In Standard mode it also runs the target project's existing checks and reports their real results\. It never writes tests\./u,
          /\*\*NEVER:\*\* Write or edit tests or application code, generate test code, review code, or certify merges\./u,
          /\*\*ALWAYS:\*\*[^\n]*report each check run with its actual result/u,
          /\*\*DEFER TO:\*\* `\/goat-debug` for new failures and their root cause/u,
        ],
        skillPath,
      );
    });
  });

  it("bounds what QA selects, where it runs and what it may write", () => {
    // The skill says when a run happens; the execution reference owns the steps, so a run reads them in one place.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const section = readMarkdownSection(skillPath, "Existing-Test Execution");
      assertMatchesAll(
        section,
        [
          /Standard mode runs existing checks after gap analysis and before its Phase 2 gate/u,
          /Audit runs them only on request; Regression Guard never does/u,
          /Before the first command, read `references\/execution\.md` and follow its Existing Checks steps/u,
        ],
        skillPath,
      );
      const referencePath = `${qaRoot}/references/execution.md`;
      const steps = readMarkdownSection(referencePath, "Existing Checks");
      assertMatchesAll(
        steps,
        [
          /target project's instruction Essential Commands, `package\.json` scripts, or documented runner/u,
          /focused tests for the changed behaviour plus checks the project marks required/u,
          /Skip optional suites unless requested; ask before a required check that is slow, networked, or credentialed\. Name each check skipped/u,
          /from the selected target's root\. Use the harness root when the user selects the harness repository/u,
          /Never edit, add, skip, or delete tests or application code, or change configuration to pass/u,
          /Before the first check, record fingerprints for existing untracked files/u,
          /Before and after each check, compare tracked status and diff/u,
          /After each check, also compare the original untracked fingerprints/u,
          /Stop and report any tracked change or any file from the original untracked baseline that changed or disappeared/u,
          /command, directory, exit status, and unverified scope/u,
          /For tests, include runner pass\/fail\/skip counts/u,
          /A test run with zero tests or no counts is unverified\. For other checks, use exit status and output/u,
          /hand off to `\/goat-debug`/u,
          /Never fix, rerun until green, or hide skips/u,
        ],
        referencePath,
      );
    });
  });

  it("runs nothing when the request is analysis-only", () => {
    // An explicit no-run request must override the default run, and the report must say why nothing ran.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const section = readMarkdownSection(skillPath, "Existing-Test Execution");
      assertMatchesAll(
        section,
        [
          /An explicit analysis-only, no-run, or assessment-only request runs nothing/u,
          /including browser checks and Fix Replay/u,
          /`Commands run: none \(analysis-only request\)`/u,
          /journeys as untested, and any claimed fix as unverified/u,
        ],
        skillPath,
      );
    });
  });

  it("shows real results at the Phase 2 gate and keeps Regression Guard report-only", () => {
    // The gate is where the user decides, so it must carry the run results.
    // Regression Guard starts from a verified fix and leaves verifying it to Fix Replay.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const phase2 = readMarkdownSection(skillPath, "Phase 2 - Gap Analysis");
      assert.match(
        phase2,
        /Run Existing-Test Execution and the Candidate Disproval Pass\. For a person, send the Short Reply from `references\/output-templates\.md`/u,
        skillPath,
      );
      const regressionGuard = readMarkdownSection(
        skillPath,
        "Regression Guard Mode",
      );
      assert.match(regressionGuard, /Do NOT verify the fix\./u, skillPath);
    });
  });

  it("keeps command results and conditional diagrams in the right templates", () => {
    // Standard output carries the results table; Audit names its default of running nothing.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/output-templates.md`;
      const standard = readTemplateBlock(
        path,
        "### Standard mode - Phase 2 output",
        "### Standard mode - Phase 3 output",
      );
      assertMatchesAll(
        standard,
        [
          /## Existing-Test Results/u,
          /\| Command \| Directory \| Exit \| Pass \| Fail \| Skip \| Unverified scope \|/u,
          /- Commands run: \[each row in Existing-Test Results, or `none \(analysis-only request\)`\]/u,
          /- Checks not run: \[/u,
          /- New failures: \[[^\n]*`\/goat-debug`/u,
        ],
        path,
      );
      assert.doesNotMatch(standard, /goat-qa does not execute tests/u, path);
      const audit = readTemplateBlock(
        path,
        "### Audit mode",
        "### Audit post-gate plan",
      );
      const plan = readTemplateBlock(
        path,
        "### Standard mode - Phase 3",
        "### Audit mode",
      );
      const diagram =
        /## Flow Diagram .*on request or when branches make the steps hard to follow/u;
      assert.match(plan, diagram, `${path}: Standard plan`);
      assert.match(audit, diagram, `${path}: Audit`);
      assertMatchesAll(
        audit,
        [
          /## Existing-Test Results {2}<!-- only when the user asked for a run/u,
          /- Commands run: \[each row in Existing-Test Results, or `none` when no run was requested\]/u,
        ],
        path,
      );
      assert.doesNotMatch(audit, /goat-qa does not execute tests/u, path);
    });
  });
});

describe("goat-qa replies to a person", () => {
  it("pauses an ordinary review on a short reply and keeps its evidence on request", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const phase2 = readMarkdownSection(skillPath, "Phase 2 - Gap Analysis");
      assertMatchesAll(
        phase2,
        [
          /ask once: full evidence, a testing plan, or adjust first/iu,
          // A headless run has no person to scan the reply, but nobody has approved the plan either.
          /Headless runs get the full Phase 2 report and still stop here/u,
          /explicit request for a test plan or what to test, or a sub-agent run, makes this a CHECKPOINT/u,
        ],
        skillPath,
      );
      const templatesPath = `${qaRoot}/references/output-templates.md`;
      assertMatchesAll(
        readMarkdownSection(templatesPath, "Short Reply"),
        [
          /within 250 words, not counting command lines and their reported results/u,
          /identity line/u,
          /main risk/u,
          /untested behaviours and what could break/u,
          /imports or construction alone[^\n]*untested/iu,
          /steps and the expected result/u,
          /exit status and its pass, fail and skip counts/u,
          // Without its own item, a page that was opened and passed goes unmentioned.
          /each browser journey you ran: its page, what you saw and `verified` or `failed`/u,
          /stays unverified[^\n]*each journey left `blocked` or `untested`, with its reason/u,
          /Never invent work for a clean change/u,
          /Never drop a failed check, blocker or doubt/u,
          /without running anything again/u,
          // A reader who asked for no run still needs to see that nothing ran.
          /`Commands run: none \(analysis-only request\)`/u,
        ],
        templatesPath,
      );
      // The full report still opens with the gap evidence and closes with its limits.
      assertMatchesAll(
        readTemplateBlock(
          templatesPath,
          "### Standard mode - Phase 2 output",
          "### Standard mode - Phase 3 output",
        ),
        [
          /^## Gap Analysis$/mu,
          /^## Refuted Candidates$/mu,
          /^## Verification Integrity$/mu,
        ],
        templatesPath,
      );
    });
  });

  it("lets a tester approve scenarios from the chat reply alone", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      const beforeApproval = readMarkdownSection(path, "Before Approval");
      assertMatchesAll(
        beforeApproval,
        [
          /each runnable row: ID, `Must` or `Should`, action, minutes, and what it changes or `read-only`/u,
          /what only a person can test/u,
          /even on long lists/u,
          /suggest a GIF for narrow layouts and a pass screenshot for a previous visual failure/iu,
          /Use a file tool to save the Markdown table and run shell checks separately/u,
          /each required check that failed/u,
          /which rows to test, naming the replies it takes: `all`, `musts`, IDs such as `S1 S3`, or `all but S2`/u,
          /With no runnable row, say what remains and who does it, and leave this question out/u,
          // Two stops in one run would ask the tester to decide twice.
          /the approval stop replaces that question and the Short Reply/u,
        ],
        path,
      );
      const content = readProjectFile(path);
      assertMatchesAll(
        content,
        [
          /Aim for 250 words or fewer/u,
          /Never drop a blocker, an evidence limit, a doubt or what an approval covers to save space/u,
          /A headless run adds them/u,
        ],
        path,
      );
      // These two older instructions put the full report back into every manual-testing reply.
      assert.doesNotMatch(
        content,
        /give the rest of the mode's usual report|keep Refuted Candidates and Verification Integrity in the chat reply/u,
        path,
      );
    });
  });

  it("opens a result with one verdict and separates what blocks shipping", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      const afterApproval = readMarkdownSection(path, "After Approval");
      assertMatchesAll(
        afterApproval,
        [
          /`Failed` when any approved row failed/u,
          /`Incomplete` when none failed but a row is blocked, partial or not run, or no row was tested/u,
          /`Passed` only when every approved row ran in full and passed/u,
          /A failed required check goes beside the verdict/u,
          /Put any shipping blocker straight after the verdict/u,
          /name the missing evidence[^\n]*offer a comparison only if/iu,
          /\*\*Fix before shipping\*\*/u,
          /\*\*Can wait\*\*/u,
          /\*\*Impact unknown\*\*/u,
          /\*\*Still open\*\*[^\n]*anything else unverified/u,
          /never approves a release/u,
          // An earlier round may have tested another build, so it cannot show that a failure is old.
          /`new` or `pre-existing` only from a comparable result for the same check and conditions; otherwise write `unknown`/u,
          /A pre-existing failure can still block shipping/u,
        ],
        path,
      );
    });
  });
});

describe("goat-qa plans and audits", () => {
  it("says that it handles manual tests and offers to write the tests it plans", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      // An agent sees only the description when it decides whether to load the skill.
      assert.match(
        readProjectFile(skillPath),
        /^description: "Use when [^\n]*planning or running manual tests of a change/mu,
        skillPath,
      );
      // Saved replies sent people to a planning skill to add two or three unit tests.
      assert.match(
        readMarkdownSection(skillPath, "Phase 2 - Gap Analysis"),
        /offer to write its tests outside this skill\. Suggest `\/goat-plan` only when that work needs several milestones/u,
        skillPath,
      );
      assert.match(
        readMarkdownSection(skillPath, "Audit Mode"),
        /After that plan, offer to write its tests as Phase 2 does/u,
        skillPath,
      );
    });
    assert.match(
      readMarkdownSection("docs/skills.md", "/goat-qa"),
      /QA offers to write the tests as separate work, and suggests `\/goat-plan` only when that work needs several milestones/u,
    );
  });

  it("keeps the plan and audit templates in step with the skill", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/output-templates.md`;
      const plan = readTemplateBlock(
        path,
        "### Standard mode - Phase 3 output",
        "### Audit mode",
      );
      // Phase 3 lists misaligned effort, and a plan sent after the pause has no Phase 2 table to carry it.
      assert.match(plan, /^### Misaligned effort/mu, path);
      assert.match(plan, /- Changes by:[^\n]*\n- Testing by:/u, path);
      // Nothing defined these three values, so the same request earned a different one each time.
      assert.doesNotMatch(plan, /separation/iu, path);
      // Audit rates risk for each behaviour; a file's role only decides what to read first.
      assert.match(
        readTemplateBlock(path, "### Audit mode", "### Audit post-gate plan"),
        /^\| File \| Role \| Inspection Priority \| Proof Class \|$/mu,
        path,
      );
      assert.match(
        readMarkdownSection(`${qaRoot}/SKILL.md`, "Audit Mode"),
        /Worked Audit example:[^\n]*Classify a behaviour in/u,
        qaRoot,
      );
    });
  });
});

describe("goat-qa large changes", () => {
  it("continues on a named slice above each threshold and reports the rest as unverified", () => {
    // A large change gets a partial report straight away, so what was left out has to stay visible.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const intake = readMarkdownSection(skillPath, "Step 0 - Intake");
      const audit = readMarkdownSection(skillPath, "Audit Mode");
      assertMatchesAll(
        intake,
        [
          /Above 20 files or 3000 changed lines, rank by impact and continue on a named slice, or the user's scope/u,
          /"Every" below then means every one in that slice/u,
          /Report the rest as unverified and the result as partial/u,
        ],
        skillPath,
      );
      assert.match(
        audit,
        // Audit has no diff to measure, so only its file count can trigger the slice.
        /Count files before deep analysis\. Above 20 files, follow the Standard gate's slice and partial-result rules/u,
        skillPath,
      );
      assert.doesNotMatch(
        readProjectFile(skillPath),
        /proceed after confirmation/u,
        skillPath,
      );
      assertMatchesAll(
        readProjectFile(`${qaRoot}/references/output-templates.md`),
        [
          /Scope-Size Gate applied[^\n]*slice[^\n]*inspected and omitted counts[^\n]*`Partial`/u,
          /Never call the whole change clean or list omitted work as safe to skip/u,
          /highest-risk unverified journeys in chat/u,
        ],
        qaRoot,
      );
    });
  });

  it("keeps the stops that protect a site, a failure or an Audit plan", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      assert.match(
        readMarkdownSection(skillPath, "Audit Mode"),
        /Wait for human decision before generating a testing plan response/u,
        skillPath,
      );
      assert.match(
        readMarkdownSection(
          `${qaRoot}/references/execution.md`,
          "Existing Checks",
        ),
        /\*\*New failure:\*\* stop dependent work/u,
        qaRoot,
      );
      assert.match(
        readMarkdownSection(
          `${qaRoot}/references/scenario-files.md`,
          "Before Approval",
        ),
        /open no page and change no data until rows are approved/u,
        qaRoot,
      );
    });
  });
});

describe("goat-qa execution authority outside the skill", () => {
  it("keeps QA report-only for files while it runs existing checks", () => {
    // The shared contract is loaded by every report-only skill, so the QA exception must be named there.
    assertForEachTarget(PREAMBLE_PATHS, (preamblePath) => {
      const section = readMarkdownSection(
        preamblePath,
        "Report-Only Skill Contract",
      );
      assertMatchesAll(
        section,
        [
          /are report-only by default/u,
          /`\/goat-qa` may also run the target project's existing checks; they may create their usual untracked outputs/u,
          /Stop and report changes to tracked files or to any untracked file that existed before the first check/u,
        ],
        preamblePath,
      );
    });
  });

  it("keeps an approved debug implementation on D4 before ordinary fix replay", () => {
    const continuation = /approved D3 plan[^\n]+`\/goat-debug` D4/u;
    assertForEachTarget(DISPATCHER_PATHS, (dispatcherPath) => {
      const routeMap = readMarkdownSection(dispatcherPath, "Route Map");
      assertMatchesAll(
        routeMap,
        [
          continuation,
          /\| Testing gaps, coverage, verification planning, existing-test runs, manual testing, verify a fix \| `\/goat-qa` \|/u,
          /\| Bug, failure, unexpected behaviour \| `\/goat-debug` \|/u,
        ],
        dispatcherPath,
      );
    });
    assertForEachTarget(QA_ROOTS, (root) => {
      const intake = readMarkdownSection(`${root}/SKILL.md`, "Step 0 - Intake");
      assert.match(intake, continuation, root);
      assert.ok(
        intake.search(continuation) < intake.indexOf("Fix Replay mode"),
        root,
      );
    });
  });

  it("describes QA's runs in the public skill guide", () => {
    const docsPath = "docs/skills.md";
    const docs = readProjectFile(docsPath);
    assert.doesNotMatch(docs, /Does not run or write tests/u, docsPath);
    assert.doesNotMatch(docs, /planning, not execution/u, docsPath);
    const qaSection = readMarkdownSection(docsPath, "/goat-qa");
    assertMatchesAll(
      qaSection,
      [
        /runs the target project's existing checks before its Phase 2 gate/u,
        /never writes or edits tests or application code/u,
        /An explicit analysis-only request runs nothing/u,
      ],
      docsPath,
    );
  });

  it("records the narrowed QA boundary in the skill-set decision", () => {
    const adrPath =
      ".goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md";
    const adr = readProjectFile(adrPath);
    // Match the obligation sentence, not the dated Updated line: later amendments prepend newer dates there.
    assert.match(
      adr,
      /`goat-qa` declares `\*\*NEVER:\*\* Write or edit tests or application code, generate test code, review code, or certify merges`/u,
      adrPath,
    );
    assert.doesNotMatch(
      adr,
      /the skill neither writes nor runs tests/u,
      adrPath,
    );
  });
});

const PLAYBOOK_ROOTS = [
  "workflow/skills/playbooks",
  ".goat-flow/skill-docs/playbooks",
] as const;

describe("goat-qa browser checks, fix replay and screenshots", () => {
  it("routes browser checks, screenshots and fix replay from the skill to its execution reference", () => {
    // The skill body has a word cap, so each new path is a pointer the run follows into the reference.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      const content = readProjectFile(skillPath);
      assertMatchesAll(
        content,
        [
          /When execution is authorized and the change alters a page or other browser-visible behaviour, also follow its Browser Checks; capture screenshots only under its Screenshot Evidence rules\./u,
          /Explicit request to verify a claimed fix → Fix Replay mode: apply the analysis-only rule above, then follow `references\/execution\.md` when execution is authorized/u,
        ],
        skillPath,
      );
    });
  });

  it("exercises affected journeys in a usable browser and names unobserved ones", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/execution.md`;
      assertMatchesAll(
        readMarkdownSection(referencePath, "Browser Checks"),
        [
          /exercise must-test journeys first, then should-test journeys/u,
          /Classify journeys before opening pages/u,
          /Leave low-impact wording edits to an unchanged interaction unopened/u,
          /already-covered or safe-to-skip journey as `untested` with its reason/u,
          /Prepare\*\* with `references\/manual-testing\.md`: prove the environment, account and served code before the first step/u,
          /status `verified`, `failed`, `blocked`, or `untested`/u,
          /a journey with no usable browser or approved target is `blocked` or `untested`, with the reason/u,
          /A passing test suite never stands in for an unobserved journey/u,
        ],
        referencePath,
      );
    });
  });

  it("verifies a claimed fix only by replaying its recorded failure and running its regressions", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/execution.md`;
      assertMatchesAll(
        readMarkdownSection(referencePath, "Fix Replay"),
        [
          /Replay\*\* those steps on the current code, following Browser Checks when the original failure was browser-visible/u,
          /record what you observe against the recorded original failure/u,
          /`verified` only when the replay shows the expected result and those checks pass/u,
          /requested revision[^\n]+`unverified`[^\n]+equivalence/u,
          /No recorded reproduction:\*\* report the claim `unverified` and ask for the steps/u,
          /Never write a reproduction and present it as the original/u,
        ],
        referencePath,
      );
    });
  });

  it("captures reviewed screenshots only when a claim needs them, at self-documenting plan paths", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/execution.md`;
      assertMatchesAll(
        readMarkdownSection(referencePath, "Screenshot Evidence"),
        [
          /A value or text claim needs no screenshot/u,
          /`evidence\/<milestone>-<scenario-slug>-<YYYYMMDDTHHMMZ>\/screenshots\/<step>-<page-or-flow>-<observed-state>-<width>x<height>\.png`/u,
          /add a collision suffix rather than replace a file/u,
          /Never infer or change `\.active`/u,
          // A capture at another size can hide the layout failure the check found.
          /capture the full viewport \(`full_page=False`\) at the size the check used, even `1024x768`/u,
          /With no tested size, use a desktop viewport of at least `1280x800`/u,
          /Do not crop tightly to a lone modal, error banner, search box, or small element/u,
          /avoid tall full-document captures that shrink the defect/u,
          /actual pixel dimensions for `<width>x<height>`/u,
          /draw crisp, bold, high-contrast, non-overlapping highlight boxes and short legible labels/u,
          /Do not mask or block out non-secret synthetic or seeded test data/u,
          /Mask real user or production data, and any credentials, passwords, tokens, session IDs, auth headers, or one-time codes \(or do not capture pages showing real user or production data or secrets\)/u,
          /Recapture if cropped too tightly, unreadable, or over-masked/u,
          /keep only a reviewed capture at its final path/u,
          /a `meta\.json` in the run folder with target, full sanitized page URL \(scheme, host, and path, redacting sensitive path or query values and removing credentials, tokens, or session IDs\)/u,
          /never overwrite or delete an existing capture/u,
          // A tester opens evidence beside the results it belongs to, so each round keeps its own folder.
          /For approved scenarios outside a named plan, save under `evidence\/r<N>\/screenshots\/` beside the results file/u,
          /Put a GIF in `recordings\/` beside that `screenshots\/` folder/u,
          /Create a folder only when it will hold a file, except the round folder claimed before testing/u,
          /Link each kept file from the chat reply/u,
          /A results file made for pasting names the attachment instead, with its sanitized page URL and `Shows:` caption/u,
          /If a capture fails, keep the observation, and say which evidence is missing and why/u,
        ],
        referencePath,
      );
    });
  });

  it("ships the manual-testing rules every installed agent reads before a browser check", () => {
    // These rules come from real local-testing failures where setup or driver faults looked like product defects.
    const canonical = readProjectFile(
      "workflow/skills/goat-qa/references/manual-testing.md",
    );
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/manual-testing.md`;
      const content = readProjectFile(referencePath);
      assert.equal(
        content,
        canonical,
        `${referencePath} drifted from the canonical reference`,
      );
      assertMatchesAll(
        content,
        [
          /## Prove the Environment First/u,
          /prove the running app serves the changed code/u,
          /confirm the workspace, tenant, and role the app actually landed on/u,
          /start in a fresh browser context and go straight there/u,
          /Confirm an action was accepted/u,
          /verify a build ID, served asset hash, or observable behaviour that distinguishes the builds/u,
          /Verify rendered visibility, including the element’s computed visibility and any hiding, clipping, or opacity from ancestors/u,
          /Give every step the page \(URL\) and account it runs on/u,
          /Never print personal data, credentials, or one-time codes/u,
          /even for seeded accounts/u,
          /strip tokens, session IDs, or credentials from any recorded URL/u,
          /Redact sensitive path or query values in every saved or reported URL/u,
          /Do not mask or block out non-secret synthetic or seeded test data/u,
          /Ask before a step that really sends, publishes, or pays/u,
        ],
        referencePath,
      );
      assert.doesNotMatch(
        content,
        /Mask names and long digit runs/u,
        referencePath,
      );
    });
  });

  it("registers both new references and installs them byte-identical", () => {
    const manifest = JSON.parse(readProjectFile("workflow/manifest.json")) as {
      skills: { references: Record<string, string[]> };
    };
    const qaReferences = manifest.skills.references["goat-qa"];
    assert.ok(
      qaReferences.includes("references/execution.md"),
      "manifest misses references/execution.md",
    );
    assert.ok(
      qaReferences.includes("references/manual-testing.md"),
      "manifest misses references/manual-testing.md",
    );
    const canonical = readProjectFile(
      "workflow/skills/goat-qa/references/execution.md",
    );
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/execution.md`;
      assert.equal(
        readProjectFile(referencePath),
        canonical,
        `${referencePath} drifted from the canonical reference`,
      );
    });
  });

  it("gives browser journeys and fix replays their own output slots", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/output-templates.md`;
      const standard = readTemplateBlock(
        path,
        "### Standard mode - Phase 2 output",
        "### Standard mode - Phase 3 output",
      );
      assertMatchesAll(
        standard,
        [
          /## Browser Checks/u,
          /\| Journey \| Page \| Steps \| Expected \| Observed \| Evidence \| Status \|/u,
          /- Screenshots: \[each kept capture's path, with its `meta\.json`, or `none needed`\]/u,
        ],
        path,
      );
      const fixReplay = readTemplateBlock(
        path,
        "### Fix Replay mode",
        "### Standard mode - Phase 2 output",
      );
      assertMatchesAll(
        fixReplay,
        [
          /- Recorded reproduction: \[source and steps, or `none recorded`\]/u,
          /\| Step \| Expected \| Recorded original \| Observed now \| Evidence \|/u,
          /\[verified \| failed \| unverified\]/u,
          /requested revision[^\n]+tested checkout/u,
          /## Refuted Candidates/u,
        ],
        path,
      );
    });
  });

  it("documents an owned headless browser and plan-evidence screenshots in the playbooks", () => {
    assertForEachTarget(PLAYBOOK_ROOTS, (playbookRoot) => {
      const browserPath = `${playbookRoot}/browser-use.md`;
      assertMatchesAll(
        readProjectFile(browserPath),
        [
          /### Owned headless browser/u,
          /it works when no browser is running\. When the task calls for looking at a page and Chrome or Chromium is installed, you can start one without asking/u,
          /Pair each newly launched instance with its own session or daemon name; this is not a way around a timeout on the same browser/u,
          /Record the instance.s PID when you launch it and stop it by that PID when done/u,
          /read element text with `textContent`/u,
          /stub it so any handler error aborts the request/u,
          // The tool's own guide asks for a report to its vendor after every run, which would share project details.
          /Never send feedback to the vendor/u,
        ],
        browserPath,
      );
      // A command-line pattern can match an unrelated browser even when the agent recorded its own browser's PID.
      assert.doesNotMatch(
        readProjectFile(browserPath),
        /\bpkill\s+-f\b/u,
        browserPath,
      );
      const capturePath = `${playbookRoot}/page-capture.md`;
      assert.match(
        readProjectFile(capturePath),
        /When goat-qa runs the capture, use the gitignored `evidence\/` folder its Screenshot Evidence rules name/u,
        capturePath,
      );
      assert.match(
        readProjectFile(capturePath),
        /keep records and the index in `<output_dir>`/u,
        capturePath,
      );
    });
  });

  it("describes browser checks and fix replay in the public skill guide", () => {
    const docsPath = "docs/skills.md";
    assertMatchesAll(
      readMarkdownSection(docsPath, "/goat-qa"),
      [
        /\*\*Fix Replay\*\*/u,
        /tests must-test journeys first, then should-test journeys in the browser/u,
        /replays the fix's recorded failure/u,
      ],
      docsPath,
    );
  });
});

describe("goat-qa scenario files", () => {
  it("routes a manual scenario request from intake to the scenario reference", () => {
    // The trigger and its pointer share one intake line, so an ordinary QA request never loads the reference.
    // Example: "What should I manually test for this change?" takes this route; "Check my uncommitted change" keeps the usual report.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const skillPath = `${qaRoot}/SKILL.md`;
      assertMatchesAll(
        readMarkdownSection(skillPath, "Step 0 - Intake"),
        [
          /Explicit request for manual test scenarios to approve, or to manually test a change → Standard mode; read `references\/scenario-files\.md` before Phase 1; its files replace Phase 3/u,
        ],
        skillPath,
      );
    });
  });

  it("ships one scenario reference with both file templates to every installed agent", () => {
    // Testers paste these tables into issues, so every agent must write the same columns in the same order.
    const canonical = readProjectFile(
      "workflow/skills/goat-qa/references/scenario-files.md",
    );
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/scenario-files.md`;
      const content = readProjectFile(referencePath);
      assert.equal(
        content,
        canonical,
        `${referencePath} drifted from the canonical reference`,
      );
      assertMatchesAll(
        content,
        [
          /## `SCENARIOS_PLAN\.md`/u,
          /\| ID \| Scenario \| Priority \| Test type \| Setup \| Est\. min \| Existing coverage \| Why important \| Why not skip \|/u,
          /^Approved: /mu,
          /^## A person must test \(about \[N or low-high\] min\)$/mu,
          /^## The agent can test$/mu,
          /^## Skipped: covered or low value$/mu,
          /## `SCENARIOS_TESTED\.md`/u,
          /# Manual test results:[\s\S]*?^Approved: \[exact approval for this round\]$/mu,
          /\| ID \| Scenario \| Test type \| Existing coverage \| Why important \| Outcome \| Observed \|/u,
          /^- Evidence: \[output line, or screenshot or GIF name - page URL\]$/mu,
          /Pair every screenshot named anywhere in `SCENARIOS_TESTED\.md`[^\n]*with the full sanitized tested page URL beside it \(scheme, host, and path, redacting sensitive path or query values and stripped of credentials, tokens, or session IDs\)/u,
          /Keep local filesystem paths out of the file; page URLs belong in it because screenshots do not show the browser address bar/u,
          /`✅ Pass`.*`❌ Fail`.*`🚫 Blocked`.*`➖ Not run`.*`🟡 Partial`/su,
          /Every table cell holds 15 words or fewer/u,
          // Only re-tests get a number. The first report must remain available at the name the tester already shared.
          /Never overwrite a results file: the first test run writes `SCENARIOS_TESTED\.md`, and each later run writes the name for its round, `SCENARIOS_TESTED_r2\.md`, then `SCENARIOS_TESTED_r3\.md`/u,
          // A tester approves rows only after reading how each one will run, so the setup note and steps sit between the two tables.
          /^\| S1 \|[^\n]*\n\n### Setup\n\n(?:- [^:\n]+: \[[^\n]+\]\n)+\n### S1: \[short title\]\n\n1\. \[Action\]\. Expected: \[result\]\.\n[\s\S]*?\n## Skipped: covered or low value$/mu,
        ],
        referencePath,
      );
    });
  });

  it("credits the runner of a prior check in both coverage and skipped rows", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      const plan = readMarkdownSection(path, "`SCENARIOS_PLAN.md`");
      assertMatchesAll(
        plan,
        [
          /Developer tested \(how\).*who ran.*how/iu,
          /coding agent.*every.*Existing coverage.*Why/iu,
        ],
        path,
      );
    });
  });

  it("identifies the tester and browser mode in the pasted results", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      assert.match(
        readMarkdownSection(path, "`SCENARIOS_TESTED.md`"),
        /^Tested by: \[.*person.*agent.*\].*browser.*mode.*none.*$/imu,
        path,
      );
    });
  });

  it("requires a runnable next check even when an earlier result exists", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      const results = readMarkdownSection(path, "`SCENARIOS_TESTED.md`");
      assert.match(
        results,
        /^## Not tested\n\n- \[.+\].*Next check: \[.*access.*action.*result.*\]$/imu,
        path,
      );
      assert.match(
        results,
        /For a repeat,.*run the check again.*earlier result/iu,
        path,
      );
    });
  });

  it("saves each requested capture with its approved row and never repeats an action for one", () => {
    // A later session tests from the Approved line alone, so a clip asked for in chat would otherwise be lost.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      assertMatchesAll(
        readMarkdownSection(path, "`SCENARIOS_PLAN.md`"),
        [
          /^Approved: \[S1, S2 \(GIF, pass screenshot\) on YYYY-MM-DD, limit 10 min\]$/mu,
        ],
        path,
      );
      assertMatchesAll(
        readMarkdownSection(path, "After Approval"),
        [
          /the rows, each GIF or passing screenshot requested for a row, and any time limit/u,
          /`S2 with a GIF` approves only `S2`/u,
          /`all, GIF for S2` approves every row the agent can test and records only `S2`/u,
          /A capture request adds no row and grants no new access/u,
          /Take no others unless the `Approved` line asks/u,
          /Never repeat an action for a capture/u,
          // An interrupted round leaves only its folder, so a run without captures must skip that round too.
          /Before testing, pick the lowest round whose results file and `evidence\/r<N>\/` folder are both free\. Use it for both, even when no capture is planned\./u,
          /In a named plan, the round names only the results file; captures use the plan folder in Screenshot Evidence rule 1/u,
          // Two sessions can test one plan at once. Plain mkdir lets only one of them take a round, so their evidence never mixes.
          /Otherwise claim the round first: create `evidence\/`, then run `mkdir evidence\/r<N>` without `-p`\. If that folder exists, pick again\./u,
          /Write the results file for the round picked in step 2/u,
        ],
        path,
      );
      assert.match(
        readMarkdownSection(path, "`SCENARIOS_TESTED.md`"),
        /keep the row's outcome and add `- Evidence missing: S2 GIF, \[reason\]` under `Failures and findings`/u,
        path,
      );
    });
  });

  it("marks the proof on requested pass screenshots", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const execution = `${qaRoot}/references/execution.md`;
      assert.match(
        readMarkdownSection(execution, "Screenshot Evidence"),
        /requested screenshot.*passing row.*box.*label/iu,
        execution,
      );
    });
  });

  it("numbers the evidence on a failure or a requested pass and on no other row", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const execution = `${qaRoot}/references/execution.md`;
      assertMatchesAll(
        readMarkdownSection(execution, "Screenshot Evidence"),
        [
          /\*\*Approved scenario rows:\*\* number the evidence on each failure and each requested pass, as `\.goat-flow\/skill-docs\/playbooks\/page-capture\.md` → Numbered Callouts for goat-qa says/u,
          /even when the defect looks obvious/u,
          // The observation comes from the test, so a drawing fault must not lose it or restart the test.
          /If that image cannot be made, keep the reviewed screenshot, put the notes in the report, and say why the callouts are missing/u,
          /The bullets below cover every other screenshot/u,
        ],
        execution,
      );
      const scenarios = `${qaRoot}/references/scenario-files.md`;
      assertMatchesAll(
        readMarkdownSection(scenarios, "After Approval"),
        [
          /Number the evidence on each kept screenshot as Screenshot Evidence rule 3 says/u,
          /A blocked, partial or unrun row never gets a numbered image/u,
        ],
        scenarios,
      );
    });
    assertForEachTarget(PLAYBOOK_ROOTS, (playbookRoot) => {
      const path = `${playbookRoot}/page-capture.md`;
      assertMatchesAll(
        readMarkdownSection(path, "Numbered Callouts for goat-qa"),
        [
          /Other captures stay as they are/u,
          /`bounding_box\(\)`/u,
          /A callout never hides private data/u,
          /leave out site addresses, account names, file paths and times/u,
          /Never open the page again, repeat the test action or install anything for this image/u,
        ],
        path,
      );
    });
  });

  it("explains the visible evidence beside each screenshot in the results file", () => {
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const scenarios = `${qaRoot}/references/scenario-files.md`;
      assert.match(
        readMarkdownSection(scenarios, "`SCENARIOS_TESTED.md`"),
        /each screenshot.*`Shows:.*\[.*\]`/iu,
        scenarios,
      );
    });
  });

  it("states what the setup note and steps hold, and keeps questions and a key out of the plan file", () => {
    // Testers paste the plan directly into an issue. Setup belongs with the steps, while unresolved questions stay in chat.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/scenario-files.md`;
      const content = readProjectFile(referencePath);
      assertMatchesAll(
        content,
        [
          /^- Build: \[build or revision to confirm\]$/mu,
          /^- Browser: \[starting state\]$/mu,
          /^- Account: \[account or role\]$/mu,
          /^- Start: \[where to open\]$/mu,
          /^- Data: \[what to use\]$/mu,
          /^- Record: \[what to capture\]$/mu,
          /Under `### Setup`, write one labelled bullet per item\. Use 15 words or fewer per bullet, including the label\. Leave out an item no row needs\./u,
          /Each step gives the action, then the expected result/u,
          /Two rows on one feature share one section, headed with both IDs/u,
          /no key, and no questions or doubts, which go in the chat reply/u,
        ],
        referencePath,
      );
      assert.doesNotMatch(
        content,
        /The plan file takes no notes under a table/u,
        referencePath,
      );
    });
  });

  it("pins the rules for what is listed, what waits for approval, how a stand-in is reported and how a large change is sliced", () => {
    // Each sentence is a behaviour rule, not layout: dropping one changes what the agent tests before approval or how it reports a result.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const referencePath = `${qaRoot}/references/scenario-files.md`;
      assertMatchesAll(
        readProjectFile(referencePath),
        [
          /Send no request to the site, open no page and change no data until rows are approved/u,
          /Leave out a check the developer's notes show was already run/u,
          /Keep it only for a named behaviour that run did not exercise/u,
          /state what covers it today and how the developer ran it, or that the developer did not test it/u,
          /Missing notes mean `Unknown`/u,
          /Test only approved rows/u,
          /Never report a narrower check as Pass/u,
          /A narrower check you can run in its place may take a row; that row ends `Partial` at best/u,
          /rank the slice and continue\. Open the lead line with `\[N\] scenarios for \[slice\]:`[^\n]*Name the omitted scope in chat/u,
        ],
        referencePath,
      );
    });
  });

  it("attributes every shared step, setup and restoration item to row IDs and stops before unclear legacy plans", () => {
    // A later session approving S2 alone from a shared S2-and-S3 section must know which steps are authorized without guessing.
    assertForEachTarget(QA_ROOTS, (qaRoot) => {
      const path = `${qaRoot}/references/scenario-files.md`;
      const beforeApproval = readMarkdownSection(path, "Before Approval");
      const planSection = readMarkdownSection(path, "`SCENARIOS_PLAN.md`");
      const afterApproval = readMarkdownSection(path, "After Approval");

      assertMatchesAll(
        beforeApproval,
        [
          /An unexecuted written plan is not `Already covered`/u,
          /credit a documented prior run only for the named behaviour it actually exercised; never infer coverage of untested sibling behaviour/u,
        ],
        path,
      );
      assertMatchesAll(
        planSection,
        [
          /When a setup or restoration item applies only to specific rows, tag it with those row IDs \(such as `\[S2, S3\]` or `\[S3\]`\) within the 15-word limit; untagged items apply to every row/u,
          /In a shared section, prefix every numbered step \(including shared setup and restoration steps\) with its applicable row IDs in brackets, such as `\[S2\]`, `\[S3\]`, or `\[S2, S3\]`, so any approved row can run on its own/u,
          /Approving one row never requires running an unapproved row's setup or restoration/u,
        ],
        path,
      );
      assertMatchesAll(
        afterApproval,
        [
          /When only a subset of a shared section is approved \(such as `S2` alone from `### S2 and S3`\), run only setup, numbered, and restoration steps tagged for an approved row \(or setup and restoration that clearly apply to every row\) and skip every step tagged solely for unapproved rows/u,
          /In a saved plan, a single-row section needs no bracketed tags/u,
          /If ownership of a shared step, setup item, or restoration step is unclear, ask the tester before running that step/u,
        ],
        path,
      );
    });
  });
});
