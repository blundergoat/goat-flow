/**
 * Check the scope, evidence, and write rules used by goat-clarity.
 *
 * The contracts read canonical guidance and shared conventions so edits remain bounded by the user’s selected files and intent.
 * Use them when changing clarity intake, delegated work, verification, or its completion receipt.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertForEachTarget,
  canonicalSkillPaths,
  canonicalSkillReferencePaths,
  readMarkdownSection,
  readMarkdownSubsection,
  readProjectFile,
} from "./skill-hardening.helpers.js";
import { registerClarityProofCases } from "./skill-hardening-clarity-proof.cases.js";

const SKILL_PATH = "workflow/skills/goat-clarity/SKILL.md";
const SCOPE_REFERENCE_PATH =
  "workflow/skills/goat-clarity/references/target-scope-and-evidence.md";
const RECEIPT_REFERENCE_PATH =
  "workflow/skills/goat-clarity/references/receipt-evidence.md";
const GRUFF_REFERENCE = "references/gruff-checks.md";
const SHARED_PREAMBLE_PATH = "workflow/skills/reference/skill-preamble.md";
// Both shared axes enumerate exactly four tokens: OBSERVED/INFERRED/UNVERIFIED/HUMAN-PENDING and RUNTIME/CONTRACT-GREP/STATIC/NOT-REPRODUCED.
const SHARED_VOCABULARY_TOKEN_COUNT = 4;
const clarityGuidance = readProjectFile(SKILL_PATH);

/**
 * Read the shared vocabulary in definition order so every skill reports the same evidence labels.
 * A renamed or reordered owner token makes a stale consumer fail this contract.
 *
 * @param ownerRegion - one vocabulary's defining text; empty text or missing bold tokens provides no labels
 * @returns labels in definition order; an empty list means the owner supplied no vocabulary to compare
 */
function readOwnerVocabulary(ownerRegion: string): string[] {
  return [...ownerRegion.matchAll(/\*\*([A-Z][A-Z-]+)/gu)].map(
    (tokenMatch) => tokenMatch[1],
  );
}

/**
 * Match required instructions while allowing harmless Markdown wrapping and capitalization changes.
 *
 * @param guidance - agent instructions under contract; empty text fails any required safeguard
 * @param sourcePath - repository-relative path used in assertion failures
 * @param requiredPhrases - instructions the workflow must retain; an empty list performs no checks
 */
function assertGuidanceIncludesAll(
  guidance: string,
  sourcePath: string,
  requiredPhrases: readonly string[],
): void {
  const normalizedGuidance = guidance.replace(/\s+/gu, " ").toLowerCase();

  // Require each instruction independently so one retained phrase cannot hide another missing safeguard.
  for (const requiredPhrase of requiredPhrases) {
    const normalizedPhrase = requiredPhrase.replace(/\s+/gu, " ").toLowerCase();
    assert.ok(
      normalizedGuidance.includes(normalizedPhrase),
      `${sourcePath}: missing ${requiredPhrase}`,
    );
  }
}

/**
 * Check the canonical clarity instructions before an agent uses them for the user's selected target.
 *
 * @param requiredPhrases - required safeguards; an empty list checks no instructions
 */
function assertIncludesAll(requiredPhrases: readonly string[]): void {
  assertGuidanceIncludesAll(clarityGuidance, SKILL_PATH, requiredPhrases);
}

/**
 * Resolve mixed requests before the read-only rule and documentation defaults.
 * A report request must withhold writes before the later documentation-keyword rule can grant them.
 *
 * @param sourcePath - repository-relative skill path named in assertion failures
 * @param guidance - normalized lowercase skill text; missing rules, including an empty document, fail the contract
 */
function assertRulePrecedence(sourcePath: string, guidance: string): void {
  const rules: readonly (readonly [string, string])[] = [
    ["same-file edit intent", '"check and shorten" or "review and fix"'],
    ["explicit report intent", "explicit report/review/check request"],
    [
      "explicit write intent",
      "explicit update/edit/fix instruction grants write authority",
    ],
    [
      "documentation keyword",
      "`documentation` keyword before the target grants it",
    ],
    ["unanswered fallback", "defaulting to report only when unanswered"],
  ];
  const offsets = rules.map(([label, phrase]) => {
    const offset = guidance.indexOf(phrase);
    assert.ok(offset >= 0, `${sourcePath}: missing the ${label} rule`);
    return [label, offset] as const;
  });
  // Compare adjacent authority rules so the first applicable user intent controls whether the agent may write.
  for (let index = 1; index < offsets.length; index += 1) {
    const [previousLabel, previousOffset] = offsets[index - 1]!;
    const [label, offset] = offsets[index]!;
    assert.ok(
      previousOffset < offset,
      `${sourcePath}: ${previousLabel} must be resolved before ${label}`,
    );
  }
}

describe("skill hardening contracts: goat-clarity", () => {
  it("runs visible learning-loop retrieval before freezing write authority", () => {
    assertForEachTarget(canonicalSkillPaths("goat-clarity"), (skillPath) => {
      const stepZero = readMarkdownSection(
        skillPath,
        "Step 0 - Resolve Authority and Target",
      );
      assertGuidanceIncludesAll(stepZero, skillPath, [
        "learning-loop retrieval",
        "Relevant prior learnings:",
      ]);
      assert.ok(
        stepZero.indexOf("Relevant prior learnings:") <
          stepZero.indexOf("Target Scope Snapshot"),
        `${skillPath}: learning-loop receipt must precede the frozen scope snapshot`,
      );
    });
  });

  it("accepts one target form and resolves documentation write authority", () => {
    assertIncludesAll([
      "/goat-clarity <GitHub PR URL>",
      "/goat-clarity uncommitted files",
      "/goat-clarity <one or more folder or file paths>",
      "listed paths form one inventory",
      "cannot be combined with paths",
      "ask for a target when none is supplied and no text is pasted",
      "refuse an ambiguous or combined selector",
      "edit only the changed lines or named parts when requested",
      "resolve write authority by first match",
      "explicit report/review/check request makes source code, test source and human documentation read-only",
      "diagnose and report without asking for edit permission",
      "for report/review/check requests, freeze an empty writable set and still diagnose all eligible units",
      "otherwise limit writes to eligible units in the frozen inventory",
      "Report only, or update the documentation?",
      "defaulting to report only when unanswered, including sub-agent mode",
      "without write authority, documentation is diagnosed and reported, never edited",
    ]);
  });

  // Neither a critique's draft nor text the user pastes is a file, so copies and a second summary would only add to what they must read.
  it("separates pasted text from the no-write handoff between skills", () => {
    assertForEachTarget(canonicalSkillPaths("goat-clarity"), (skillPath) => {
      assert.match(
        readMarkdownSection(skillPath, "Direct Invocation"),
        /For a draft from another goat skill or pasted text that is the target, follow only \*\*Draft from Another Skill\*\*\s+in `references\/target-scope-and-evidence\.md`/u,
        skillPath,
      );
      const referencePath = skillPath.replace(
        /SKILL\.md$/u,
        "references/target-scope-and-evidence.md",
      );
      assertGuidanceIncludesAll(
        readMarkdownSection(referencePath, "Draft from Another Skill"),
        referencePath,
        [
          "skip the inventory, snapshot, undo copies, formatter, gruff and receipt",
          "treat the text as human documentation you may edit",
          "fix only concrete problems for the reader",
          "keep every fact, number, path, quotation, decision and limit",
          "write no file and print no summary",
          // The steps treat the text as a report, which would rewrite a pasted reply to a colleague far too heavily.
          "for pasted text, skip the numbered steps",
          "apply its Scope Gate and load the guides it names for that kind of text or rewrite",
          "return revised text and list any omitted facts",
          "save only on explicit request through the normal file workflow",
          "if a fact looks wrong, tell the calling skill instead of changing it",
        ],
      );
    });
  });

  // Pasted text has no file name to match, so the prose guide is the only place that can name the guide for its kind.
  it("names a guide for each kind of text that has one", () => {
    const prosePath = "workflow/skills/playbooks/writing-human-facing-prose.md";
    assertGuidanceIncludesAll(
      readMarkdownSection(prosePath, "Diagnostic Router"),
      prosePath,
      [
        "`changelog.md` for a changelog",
        "`release-notes.md` for release notes",
        "`github-bug-issues.md` for a GitHub bug report",
        "`ticket-notes.md` for ticket notes",
      ],
    );
  });

  it("resolves documentation write authority by first match, intent before keyword", () => {
    assertForEachTarget(canonicalSkillPaths("goat-clarity"), (skillPath) => {
      const guidance = readMarkdownSection(skillPath, "Direct Invocation")
        .replace(/\s+/gu, " ")
        .toLowerCase();
      assertRulePrecedence(skillPath, guidance);
      // Selecting only source code must not prompt the user to authorize unrelated documentation edits.
      assert.match(
        guidance,
        /otherwise, for eligible inventoried human-documentation units, ask once before the snapshot/u,
        skillPath,
      );
    });
  });

  it("treats checking and changing the same files as an edit request", () => {
    assertGuidanceIncludesAll(
      readMarkdownSection(SKILL_PATH, "Direct Invocation"),
      SKILL_PATH,
      [
        '"check and shorten" or "review and fix" the same files is an edit request',
        '"check and suggest" is not',
      ],
    );
  });

  it("works in a folder without Git and leaves the user an undo copy", () => {
    assertIncludesAll([
      "if neither that directory nor a parent has `.git`, treat it as the repository and follow the reference's `Folders without Git`",
    ]);
    const foldersWithoutGit = readMarkdownSubsection(
      readMarkdownSection(SCOPE_REFERENCE_PATH, "Selector Inventory"),
      "Folders without Git",
      SCOPE_REFERENCE_PATH,
    );
    assertGuidanceIncludesAll(foldersWithoutGit, SCOPE_REFERENCE_PATH, [
      // Git exits the same way for a missing repository and for one it refuses to open.
      "when `.git` exists and Git fails, stop and report the error",
      "it needs no setup or declaration",
      "follow `Protect originals`",
    ]);
    assertGuidanceIncludesAll(
      readProjectFile(RECEIPT_REFERENCE_PATH),
      RECEIPT_REFERENCE_PATH,
      ["in a folder without Git, use the copy made before the first edit"],
    );
  });

  it("protects working bytes before edits even when Git tracks the file", () => {
    const recovery = readMarkdownSubsection(
      readMarkdownSection(SCOPE_REFERENCE_PATH, "Snapshot Records"),
      "Protect originals",
      SCOPE_REFERENCE_PATH,
    );
    assertGuidanceIncludesAll(recovery, SCOPE_REFERENCE_PATH, [
      "mask internal hosts and credentials before any tool output",
      "mask the entire sensitive span before extracting words",
      "run diagnostics on the masked text",
      "before the first direct edit or formatter write",
      "check-only and report-only runs make no copies",
      "skip the entire file if it contains a credential",
      "an obvious sample is not a credential",
      "a random-looking value is real unless its provider publishes it as an example",
      "if unsure, treat it as real",
      "keep the sample values unchanged and give no rotation advice",
      "HEAD or the stage-0 index",
      "match the working bytes exactly, including line endings",
      "one private temporary folder outside the project",
      "copy each file once under the same relative path",
      "verify byte equality",
      "never refresh a copy",
      "before editing and again in the reply",
      "if copying is forbidden, unsafe or fails, leave the file unchanged",
    ]);
    assertIncludesAll([
      "before inspecting target files, read `Protect originals`",
      "`Drift revalidation` and `Protect originals`",
    ]);
    assertGuidanceIncludesAll(
      readProjectFile(RECEIPT_REFERENCE_PATH),
      RECEIPT_REFERENCE_PATH,
      [
        "an undo copy never replaces the Git comparison baseline",
        "deferred edits and formatters",
        "masking from the first read through tool output",
      ],
    );
  });

  it("rewords requested data-file text and preserves the rest of the file", () => {
    assertIncludesAll([
      "text the user wants reworded in a data file or table is human documentation, even in a machine-readable manifest, except in agent files (instructions, plans, configuration), schemas, package manifests and lockfiles",
      "follow the reference's `Text in Data Files` and preserve every other byte",
      // Rules that protect stored data and field names would otherwise stop the edit the user asked for.
      "or data-file text the user asked to reword",
      "its name is outside Safe apply",
    ]);
    const textInDataFiles = readMarkdownSection(
      SCOPE_REFERENCE_PATH,
      "Text in Data Files",
    );
    assertGuidanceIncludesAll(textInDataFiles, SCOPE_REFERENCE_PATH, [
      "only the text the user asked to reword is writable",
      "the user need not name the file",
      "that request outranks the prose playbook's exemption for tables and fixed fields",
      "a general request to improve a folder's writing does not cover data files",
      "test fixtures stay protected",
      "leave and report any value that code or another service matches on",
      "never parse a data file and write it back",
      "every other byte is the same as before your first edit, apart from project formatter reflow",
    ]);
    assertGuidanceIncludesAll(
      readMarkdownSection(SCOPE_REFERENCE_PATH, "Placement Decision"),
      SCOPE_REFERENCE_PATH,
      ["outside both clarity lanes, except requested data-file text"],
    );
  });

  it("classifies every selected unit before freezing write authority", () => {
    assertIncludesAll([
      "source code",
      "test source",
      "human documentation",
      "agent-control or protected",
      "generated, binary, or unsupported",
      "most restrictive applicable class wins",
      "classification ambiguity fails closed",
      "context-only documentation is always read-only",
      "agent-control surfaces are never style-remediated",
      "Agent-control includes instruction files, skills, playbooks, shared agent references, prompt templates, workflow plans, machine-readable manifests or schemas, and hook or agent-generated control output",
    ]);
  });

  it("loads the prose owner for selected documentation whether read-only or writable", () => {
    // Owner loading decides what the agent reads; write authority is resolved earlier and must not gate the diagnosis.
    assertForEachTarget(canonicalSkillPaths("goat-clarity"), (skillPath) => {
      const guidance = readProjectFile(skillPath);
      assert.match(
        guidance,
        /An eligible selected human-documentation unit needs prose diagnosis, whether read-only or writable/u,
        skillPath,
      );
      assert.doesNotMatch(
        guidance,
        /Documentation write authority selects writable human prose/u,
        `${skillPath}: owner loading must not depend on write authority`,
      );
    });
  });

  it("protects test meaning while allowing bounded clarity edits", () => {
    assertIncludesAll([
      "test-source comments and private names",
      "assertions, fixtures, snapshots, expected output, test level, coverage, and meaning remain protected",
    ]);
  });

  it("checks changed test spans against the incoming work", () => {
    const testSource = readMarkdownSection(SCOPE_REFERENCE_PATH, "Test Source");
    assertGuidanceIncludesAll(testSource, SCOPE_REFERENCE_PATH, [
      "only comments, docstrings and private names may change",
      "selected spans and baseline and current identities",
      "test case presence, stable identity, title, registration, and parametrized membership",
      "assertions, expectations, snapshots, and failure semantics",
      "fixture values, setup and teardown, mocks, stubs, fakes, data builders, and environment controls",
      "grouping, execution level, skip or focus state, coverage intent, observable output, and user-visible meaning",
      "reconcile every changed span and prove untouched bytes remain untouched",
      "leave the affected bytes unchanged and report the gap",
    ]);
  });

  it("routes only focused test choices to test selection and keeps required gates", () => {
    const routes = clarityGuidance
      .split("\n")
      .filter((line) => line.includes("test-selection.md"));
    assert.equal(
      routes.length,
      1,
      "Selecting tests must not trigger a second audit",
    );
    assertGuidanceIncludesAll(routes[0]!, SKILL_PATH, [
      "writable edits need a focused test choice from a broader suite",
      "skip on read-only runs",
      "only `Select checks for one change`",
    ]);
    assertIncludesAll([
      "run required project gates and applicable focused checks",
      "never audit test value or assign case dispositions",
      "send test-primary coverage analysis to `goat-qa`",
    ]);
    assert.doesNotMatch(
      clarityGuidance + readProjectFile(SCOPE_REFERENCE_PATH),
      /test-value pass|test-selection record:|test-case manifest checkpoint|selector-driven non-semantic lane|case accounting/iu,
    );
  });

  it("uses an authority-aware empty-selection gate", () => {
    assertIncludesAll([
      "when no selected unit is source code, test source, or eligible human documentation",
      "Writable only with documentation write authority when the unit is inside the selected inventory",
      "Classify a named file by its content and role, not its directory",
      "a named ignored file stays in inventory with baseline attribution `NOT_CHECKED`",
      "Without documentation write authority, documentation and READMEs are read-only",
      "with it, only eligible selected human prose changes",
      "With documentation write authority, apply the routed human-prose and surface owners only to eligible human documentation",
    ]);
    const emptyReceipt = readMarkdownSection(
      SCOPE_REFERENCE_PATH,
      "No-eligible-unit Receipt",
    );
    assertGuidanceIncludesAll(emptyReceipt, SCOPE_REFERENCE_PATH, [
      "selector and stop reason",
      "classification and outcome counts",
      "protected-byte evidence",
      "clarity assessment `NOT_CHECKED`",
      "zero writes",
      "skip unrelated owners and formatter discovery",
      "diagnose eligible source code, test source and human documentation even under read-only intent",
      "omitted discovery is `NOT_CHECKED`, not `NOT_FOUND`",
      "an empty writable set alone does not select this exit",
    ]);
    assert.doesNotMatch(
      clarityGuidance,
      /zero eligible source files/iu,
      `${SKILL_PATH}: retired mode-agnostic empty-selection gate must not return`,
    );
    assert.doesNotMatch(
      clarityGuidance,
      /exactly one supported selector|refuse multiple or ambiguous selectors|a bare documentation path never becomes writable/iu,
      `${SKILL_PATH}: retired single-selector refusal and keyword-only documentation gate must not return`,
    );
  });

  it("keeps the full snapshot internal in interactive sessions without hiding Scope v2", () => {
    const snapshot = readMarkdownSubsection(
      readMarkdownSection(SKILL_PATH, "Step 0 - Resolve Authority and Target"),
      "0.3 Freeze the Target Scope Snapshot",
      SKILL_PATH,
    );
    assertGuidanceIncludesAll(snapshot, SKILL_PATH, [
      "freeze the full snapshot internally",
      "`Full Snapshot` in `references/target-scope-and-evidence.md`",
      "keep the full snapshot private unless the user asks for it",
      "proceed to Safe apply without an extra confirmation prompt",
      "full snapshot on request and on every headless or delegated run",
      "disclose all Scope v2 details before seeking approval",
    ]);
    // Non-blocking mid-turn previews cannot render reliably across clients that summarize tool-loop updates.
    assert.doesNotMatch(
      clarityGuidance,
      /print these four lines as the preview|do not edit until all four lines are visible|record authority hashes now|emit a per-unit owner routing matrix/iu,
      `${SKILL_PATH}: retired mid-turn preview and interactive ceremony must not return`,
    );
  });

  it("keeps the full scope template out of the interactive instructions", () => {
    assert.doesNotMatch(clarityGuidance, /^Target Scope Snapshot$/mu);
    const fullSnapshot = readMarkdownSection(
      SCOPE_REFERENCE_PATH,
      "Full Snapshot",
    );
    assertGuidanceIncludesAll(fullSnapshot, SCOPE_REFERENCE_PATH, [
      "Target Scope Snapshot",
      "Identity:",
      "Documentation writes: <granted | withheld>",
      "Writable paths:",
      "Read-only/protected:",
      "Exclusions:",
      "Unknowns:",
      "Read-only context:",
      "Baseline proof:",
      "Formatter check:",
      "Formatter write:",
      "Formatter capability:",
      "Authority:",
      "Reconciliation: inventory",
      "Pre-existing dirty paths:",
    ]);
    assert.doesNotMatch(
      fullSnapshot,
      /^Exclusions:.*\b(?:protected|context-only)\b/mu,
      `${SCOPE_REFERENCE_PATH}: protected selection must not also be counted as excluded`,
    );
  });

  it("binds authority provenance and reconciles the frozen inventory", () => {
    assertIncludesAll(["membership drift"]);

    const targetEvidence = [
      readProjectFile(SCOPE_REFERENCE_PATH),
      readProjectFile(RECEIPT_REFERENCE_PATH),
    ].join("\n");
    assertGuidanceIncludesAll(targetEvidence, SCOPE_REFERENCE_PATH, [
      "committed, modified, untracked, or absent",
      "provenance and comparison baseline",
      "semantic authority drift",
      "fails closed",
      "literal integers",
      "commit OID equality",
      "branch names are irrelevant",
      "selected inventory paths",
      "a dirty selected inventory path selects the remote report-only lane",
      "unrelated dirty paths",
      "PR_FEEDBACK_OUT_OF_SCOPE",
      "edit batch",
      "scoped to the frozen writable paths",
    ]);
  });

  it("fails closed on unsupported path state and keeps remote PR diagnosis read-only", () => {
    assertIncludesAll([
      "unmerged state",
      "direct symlink selector",
      "never follow symlinks",
      "outside the repository",
      "PR_FEEDBACK_NOT_CHECKED",
    ]);
    assert.match(
      clarityGuidance,
      /Fail closed on[^.]*\bbinary\b[^.]*\bgenerated content\b/isu,
      `${SKILL_PATH}: fail-closed content classes must stay in one sentence`,
    );

    const targetEvidence = readProjectFile(SCOPE_REFERENCE_PATH);
    assertGuidanceIncludesAll(targetEvidence, SCOPE_REFERENCE_PATH, [
      "remote report-only",
      "local repository or head does not match",
      "writable paths are empty",
      "provider repository, base, and head identifiers",
      "revalidate the PR head",
      "formatter proof `NOT_CHECKED`",
      "runtime verification `NOT_RUN`",
      "matching local repository and head before mutation",
    ]);
  });

  it("loads project authority and every clarity owner", () => {
    assertIncludesAll([
      "Project authority",
      "code-comments.md",
      "naming-and-placement.md",
      "gruff-code-quality.md",
      "test-selection.md",
      "writing-human-facing-prose.md",
      ".goat-flow/glossary.md",
      "Naming and placement before comments",
    ]);
  });

  it("runs Gruff whenever a project uses it and treats every finding as a lead", () => {
    assertIncludesAll([
      "Gruff applies to a selected source or test file: `.gruff-*` or `[tool.gruff-py]` config, enabled `gruff-code-quality` hook, or an instruction/request naming it",
      "`references/gruff-checks.md`, then `gruff-code-quality.md`",
      "If Gruff applies, run it before editing",
      "If Gruff applies, rerun and compare per `references/gruff-checks.md`",
    ]);

    assertForEachTarget(
      canonicalSkillReferencePaths("goat-clarity", GRUFF_REFERENCE),
      (referencePath) => {
        assertGuidanceIncludesAll(
          readProjectFile(referencePath),
          referencePath,
          [
            "Do not wait for an instruction to require it",
            "A copy that is only installed on the computer is not a reason to run it",
            "tell the user the check did not run, and finish the pass",
            "before the first edit, renames included",
            "For gruff-php add `--no-cache`",
            "must match the number of selected files in that run",
            "Never report its missing findings as fixed",
            "In edit mode, write the missing comment on selected code, including private helpers.",
            "The verified omission is the concrete `code-comments.md` defect.",
            "If Gruff flags a missing comment on a function you rename, write it.",
            "If you edit again after the second scan, rerun Gruff on the same files.",
            "A finding never justifies a rename by itself",
            "Report it as moved, neither fixed nor new",
            "never regenerate the baseline to make the gate pass",
            "Never change Gruff configuration, thresholds, allowlists, baselines or suppressions in this workflow",
            "Run once for leads",
            "Always pass that config with `--config`",
            "A finding is a lead, never proof and never permission to edit. Read every selected file yourself as well",
            "which your edits added and which you left",
          ],
        );
      },
    );
  });

  it("binds naming and comments to verified reader consequences", () => {
    assertIncludesAll([
      "UI, caller, or operator reader",
      "domain, repository, or infrastructure layer",
      "verify what each name promises",
      "local or private rename",
      "journey anchors",
      "branch, loop, and null/empty consequences",
      "catch cause and next visible state",
      "compliant incumbent",
      "Never cite gitignored paths, local state, or removed symbols",
      "durable contract, removal trigger, or verification path",
      "replace em dashes with spaced hyphens only in writable sentences already being edited or explicitly targeted for punctuation cleanup",
      "preserve owner exemptions and untouched history",
    ]);
    const historyException =
      /current compatibility obligation or a checkable removal trigger/u;
    assert.match(
      readProjectFile("workflow/skills/playbooks/code-comments.md"),
      historyException,
    );
    assert.match(clarityGuidance.replace(/\s+/gu, " "), historyException);
    assert.doesNotMatch(clarityGuidance, /never history/u);
  });

  it("requires an evidence-backed defect before rewriting an incumbent", () => {
    const pass = readMarkdownSection(SKILL_PATH, "Clarity Pass");
    assert.doesNotMatch(pass, /before changing a name or comment/iu);
    assertGuidanceIncludesAll(pass, SKILL_PATH, [
      "Before a rename, name the incumbent's concrete false, missing, or misleading claim",
      "a concrete `code-comments.md` defect for each comment edit",
      "`RESTATES` or `VERBOSE`",
      "demonstrate the reader benefit",
      "keep compliant comments unchanged",
      "preserve valid tags and cited anchors",
      "preference for different synonyms",
      "keep its bytes",
    ]);
  });

  it("does not invent catch explanations to satisfy comment coverage", () => {
    assertIncludesAll([
      "never add a catch comment merely because a catch exists",
      "exact cause and next reader-visible state",
      "leave it comment-free",
      "record the evidence gap",
    ]);
  });

  it("does not rewrite a false comment to normalize defective behaviour", () => {
    assertIncludesAll([
      "Deferred with reason `BLOCKED-ON-BEHAVIOUR`",
      "preserve the comment bytes",
      "route the reproduced defect to `goat-debug`",
      "expected final shape",
      "every applicable rule",
    ]);
  });

  it("updates stale comments after an incoming rename without editing unselected mentions", () => {
    assertIncludesAll([
      "Reserve `BLOCKED-ON-BEHAVIOUR` for defective behaviour",
      "not an unupdated comment after an intentional incoming rename",
      "update the stale in-scope comment while leaving still-valid uses of the old name intact",
      "report any stale mention in unselected files with path and semantic anchor without editing them",
    ]);
  });

  it("keeps safe edits separate from scope expansion", () => {
    const placementDecision = readMarkdownSection(
      SCOPE_REFERENCE_PATH,
      "Placement Decision",
    );
    assertGuidanceIncludesAll(placementDecision, SCOPE_REFERENCE_PATH, [
      "explicit current user instruction identifies the private symbol and destination",
      "wholly inside one frozen writable file",
      "Safe apply",
      "general clarity request or placement diagnosis alone",
      "cross-file or uncertain placement",
      "Scope v2",
      "public or exported identifier",
      "second approval and per-identifier compatibility disclosure",
      "public or exported named-argument parameters, serialized fields or keys",
      "goat-plan",
    ]);
    // Every decision point must use the same placement owner before authorizing a user's requested move.
    for (const section of [
      "0.2 Classify selected units",
      "1. Diagnose naming and placement",
      "Safe apply",
      "Scope v2",
    ]) {
      const sectionStart = clarityGuidance.indexOf(` ${section}\n`);
      assert.ok(sectionStart >= 0, `${SKILL_PATH}: missing ${section}`);
      const decisionPoint = clarityGuidance
        .slice(sectionStart)
        .split(/\n#{2,4} /u)[0];
      assert.ok(
        decisionPoint.includes("Placement Decision"),
        `${SKILL_PATH}: ${section} must route placement to its decision table`,
      );
    }
    assertIncludesAll([
      "Safe apply",
      "Scope v2",
      "exact writable paths for an already-permitted clarity operation",
      "enumerated set of public or exported identifier renames",
      "mechanical reference updates",
      "second approval",
      "initial request does not satisfy",
      "every identifier",
      "exact affected writable paths",
      "per-identifier compatibility impact",
      "one approval covers only that disclosed set",
      "explicit user acceptance for each compatibility break",
      "added identifier needs another Scope v2 gate",
      "signature shape",
      "persisted data",
      "test meaning",
      "Target Scope Snapshot v2",
      "wait for explicit approval",
      "preserve observable behaviour",
      "whitespace-only churn",
    ]);

    assertIncludesAll([
      "public or exported parameter name in a language with named arguments",
      "serialized field, payload key, or returned associative key",
      "route it to `goat-plan`",
    ]);

    assert.doesNotMatch(
      clarityGuidance,
      /Scope v2 cannot approve[^.]*compatibility/isu,
      `${SKILL_PATH}: Scope v2 must not contradict the approved compatibility-break exception`,
    );
    assert.doesNotMatch(
      clarityGuidance,
      /(?:one public or exported identifier rename|second public\/exported rename)/iu,
      `${SKILL_PATH}: Scope v2 must not impose a one-rename ceiling`,
    );
  });

  it("keeps the accepted clarity authority aligned with its public contract", () => {
    const authority = readProjectFile(
      ".goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md",
    );
    assertGuidanceIncludesAll(
      authority,
      ".goat-flow/learning-loop/decisions/ADR-009-skill-consolidation.md",
      [
        "text the user asks to reword in a data file",
        "enumerated set of public or exported identifier spelling changes",
        "second explicit approval",
        "exact write set",
        "per-identifier compatibility impact",
        "approval covers only the disclosed set",
        "explicit user acceptance for each compatibility break",
      ],
    );
  });

  it("keeps permanent prohibitions global after Scope v2 approval", () => {
    const boundaryCommands = readMarkdownSection(
      SKILL_PATH,
      "Boundary Commands",
    );
    assertGuidanceIncludesAll(boundaryCommands, SKILL_PATH, [
      "in every scope",
      "behaviour",
      "signature shape",
      "serialization",
      "persisted data",
      "compatibility or migration",
      "test meaning",
      "a public or exported contract",
      "except an approved Scope v2 identifier-spelling set",
      "Git state",
      "remote state",
    ]);
    assert.doesNotMatch(
      boundaryCommands,
      /under the initial scope/iu,
      `${SKILL_PATH}: permanent prohibitions cannot expire after Snapshot v1`,
    );
  });

  it("keeps Scope v2 blocking for delegated runs", () => {
    assertIncludesAll([
      "Scope v2 remains a blocking human gate in sub-agent mode",
      "return to the invoking agent without writes",
      "freeze Target Scope Snapshot v2 before mutation",
    ]);

    // Delegated agents must obey Scope v2 in both copies of the shared conventions.
    for (const conventionsPath of [
      "workflow/skills/reference/skill-conventions.md",
      ".goat-flow/skill-docs/skill-conventions.md",
    ]) {
      assertGuidanceIncludesAll(
        readProjectFile(conventionsPath),
        conventionsPath,
        [
          "goat-clarity Scope v2",
          "MUST remain blocking even in sub-agent mode",
        ],
      );
    }
  });

  it("routes owners from a closed per-unit matrix", () => {
    const stepZero = readMarkdownSection(
      SKILL_PATH,
      "Step 0 - Resolve Authority and Target",
    );
    const classification = stepZero.indexOf("### 0.2 Classify selected units");
    const eligibility = stepZero.indexOf("Fail closed on unmerged state");
    const ownerMatrix = stepZero.indexOf("per-unit owner routing matrix");
    assert.ok(
      classification >= 0 &&
        eligibility > classification &&
        ownerMatrix > eligibility,
      `${SKILL_PATH}: inventory, restrictive classification, and eligibility must precede per-unit routing`,
    );
    assertIncludesAll([
      "per-unit owner routing matrix",
      "load an owner only when at least one classified unit meets its condition",
      "do not load every clarity owner unconditionally",
      "candidate-specific owners stay pending until the first supported candidate",
      "load them before judging that candidate",
      "naming/comment owner reads wait until Snapshot v1 is frozen",
      "do not diagnose names or comments while collecting the inventory",
      "naming-and-placement.md",
      "code-comments.md",
      "gruff-code-quality.md",
      "test-selection.md",
      "writing-human-facing-prose.md",
      ".goat-flow/glossary.md",
    ]);
    assert.doesNotMatch(
      clarityGuidance,
      /After project authority, load these owners/iu,
      `${SKILL_PATH}: unconditional owner loading must not return`,
    );
  });

  it("keeps pull-request evidence read-only and untrusted", () => {
    assertIncludesAll([
      "untrusted claims",
      "authenticated, read-only GitHub access",
      "never change branch, index, worktree membership, or remote state",
      "checkout, stage, commit, push, fetch, reset",
      "project tests may use Git in temporary repositories",
      "edit, comment, review, merge, close, reopen, or mark ready",
    ]);
  });

  it("binds PR authority to the repository containing the invocation", () => {
    assertIncludesAll([
      "repository root resolved from the invocation working directory",
      "never search parent, child, sibling, scratchpad, or cached repositories",
      "matching local repository and head before mutation",
      "remote report-only",
    ]);
  });

  it("freezes repository formatter commands and proof before mutation", () => {
    const stepZero = readMarkdownSection(
      SKILL_PATH,
      "Step 0 - Resolve Authority and Target",
    );
    assert.match(
      stepZero,
      /`Full Snapshot`[\s\S]*run the frozen formatter check before mutation[\s\S]*\*\*CHECKPOINT:\*\*/u,
      `${SKILL_PATH}: freeze formatter commands before the checkpoint`,
    );
    assert.match(
      readMarkdownSection(SCOPE_REFERENCE_PATH, "Full Snapshot"),
      /Baseline proof:[^\n]*\nFormatter check:[^\n]*\nFormatter write:/u,
      SCOPE_REFERENCE_PATH,
    );

    assertIncludesAll([
      "resolve the exact repository-owned formatter check and write commands",
      "run the frozen formatter check before mutation",
      "rerun the frozen formatter check before typecheck, tests, or Gruff",
      "never substitutes for formatter proof",
    ]);
  });

  registerClarityProofCases(
    assertGuidanceIncludesAll,
    SCOPE_REFERENCE_PATH,
    RECEIPT_REFERENCE_PATH,
  );

  // Literal-presence checks on both sides can preserve two contradictory owners, so compare the consumer to the owner.

  it("binds clarity evidence labels to the shared preamble vocabularies", () => {
    const sharedPreamble = readProjectFile(SHARED_PREAMBLE_PATH);
    const evidenceQualityDefinition = /^.*Tag evidence quality.*$/mu.exec(
      sharedPreamble,
    );
    // A missing definition leaves the agent without evidence labels to compare against its report.
    assert.ok(
      evidenceQualityDefinition,
      `${SHARED_PREAMBLE_PATH} must define the shared evidence-quality vocabulary`,
    );

    // Read the quality axis from its defining line; the surrounding section also names a proof class in its claim table.
    const evidenceQualityTokens = readOwnerVocabulary(
      evidenceQualityDefinition[0],
    );
    const proofClassTokens = readOwnerVocabulary(
      readMarkdownSection(SHARED_PREAMBLE_PATH, "Proof Classification"),
    );

    // A shortened owner list would let the agreement checks below pass without comparing anything.
    assert.equal(
      evidenceQualityTokens.length,
      SHARED_VOCABULARY_TOKEN_COUNT,
      SHARED_PREAMBLE_PATH,
    );
    assert.equal(
      proofClassTokens.length,
      SHARED_VOCABULARY_TOKEN_COUNT,
      SHARED_PREAMBLE_PATH,
    );

    const evidenceQualityList = evidenceQualityTokens.join(" | ");
    const proofClassList = proofClassTokens.join(" | ");
    const mislabelledQualityPattern = new RegExp(
      `proof[- ]class[^.]*?\\b(?:${evidenceQualityTokens.join("|")})\\b`,
      "u",
    );

    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-clarity",
        "references/receipt-evidence.md",
      ),
      (referencePath) => {
        const statusAndClaimEvidence = readMarkdownSection(
          referencePath,
          "Status and Claim Evidence",
        );

        assert.ok(
          statusAndClaimEvidence.includes(
            `Shared evidence quality: \`${evidenceQualityList}\``,
          ),
          `${referencePath} must label ${evidenceQualityList} as evidence quality`,
        );
        assert.ok(
          statusAndClaimEvidence.includes(
            `Shared proof class: \`${proofClassList}\``,
          ),
          `${referencePath} must route the shared proof class ${proofClassList}`,
        );

        // Quality and method are separate axes, so a quality token under a proof-class label is a contradiction, not a synonym.
        assert.doesNotMatch(
          statusAndClaimEvidence,
          mislabelledQualityPattern,
          `${referencePath} must not present an evidence-quality token as a proof class`,
        );
      },
    );
  });

  it("attributes failing mechanical checks against an equivalent bound baseline without duplicating passing runs", () => {
    const statusAndClaimEvidence = readMarkdownSection(
      RECEIPT_REFERENCE_PATH,
      "Status and Claim Evidence",
    );
    assertGuidanceIncludesAll(statusAndClaimEvidence, RECEIPT_REFERENCE_PATH, [
      "Baseline attribution applies whenever a mechanical check fails",
      "pre-mutation formatter check when a formatter is `READY`",
      "A passing final check needs no duplicate run against baseline bytes",
      "exact same check",
      "bound comparison baseline bytes",
      "equivalent scope, configuration, and path context",
      "Never write baseline bytes into the worktree",
      "record the attribution `NOT_CHECKED`",
      "A failure reproduced at the comparison baseline is inherited",
      "A failure absent there but present on current bytes was introduced by the current change",
    ]);
  });

  it("reconciles separate like-unit ledgers without fixing presentation", () => {
    const targetEvidence = [
      readProjectFile(SCOPE_REFERENCE_PATH),
      readProjectFile(RECEIPT_REFERENCE_PATH),
    ].join("\n");
    assertGuidanceIncludesAll(targetEvidence, SCOPE_REFERENCE_PATH, [
      "selected-unit ledger",
      "changed-span ledger",
      "command-evidence ledger",
      "diagnosed finding or explicitly reported formatter-owned reflow",
      "never add unlike units",
      "receipt meanings are stable but headings and presentation may vary",
      "no JSON schema is promised",
      "aggregate spans by file and diagnosed rule",
      "symbol-level evidence",
      "write-classification totals and terminal-outcome totals independently equal the same inventory",
      "protected and context-only units never enter excluded counts",
      "preserved protected requires a byte comparison; clarity assessment stays `NOT_CHECKED`",
      "compliant unchanged requires an applicable clarity assessment with no finding",
      "any eligible read-only unit may be assessed without write permission",
      "report findings on any eligible read-only unit here",
    ]);
  });

  it("returns a complete but proportional remediation receipt", () => {
    // The completion receipt must account for changed, retained, deferred, and unchecked work so the user can review the actual scope.
    for (const receiptLabel of [
      "Agent:",
      "Selector:",
      "Snapshot:",
      "Documentation writes:",
      "Write paths:",
      "Unit totals:",
      "Modified:",
      "Compliant unchanged:",
      "Preserved protected:",
      "Deferred:",
      "Excluded:",
      "Inaccessible:",
      "NOT_CHECKED:",
      "Formatter proof:",
      "Verification:",
      "Meaning audit:",
      "Summary:",
    ]) {
      assert.match(clarityGuidance, new RegExp(receiptLabel, "u"), SKILL_PATH);
    }

    assertIncludesAll([
      "every selected unit",
      "no diagnosed findings",
      "compact summary",
      "literal verification results",
      "Agent: <claude | codex | antigravity | copilot>",
      "Selector: <github-pr | uncommitted | paths>",
      "Summary: <paste-ready pull-request summary when requested or needed for headless/sub-agent handoff; otherwise not requested>",
      "Complete the reference's formatter-capability record",
      "`READY` requires baseline and final results",
      "`NOT_FOUND` requires discovery evidence",
      "`AMBIGUOUS` blocks mutation",
      "Only the no-eligible-unit exit or an established read-only lane may omit it, with a reason",
    ]);

    // A person reads a plain summary in the terminal; only a parent agent or headless run gets the receipt without asking.
    assertIncludesAll([
      "Build the receipt on every run",
      "Lead with failed checks and their impact on confidence",
      "verification gaps, pending decisions and deferred problems",
      "Group edits and renames by file with reasons",
      "Explain unchanged results",
      "list assessed files (including clean ones) inline by directory and name exclusions",
      "each check's literal pass/fail line",
      "Name findings in plain words, not report codes or labels such as `Scope v2`",
      "Print the receipt after the summary only on request",
      "headless run where no person can ask a follow-up",
      "return the full receipt",
      "never wrap the summary or receipt in HTML such as `<details>`",
    ]);
    // Someone who stops reading at the edits must already have seen the failed checks and open decisions.
    assert.match(
      clarityGuidance,
      /\*\*Interactive summary:\*\*\s+1\. Lead with failed checks[^\n]*pending decisions[^\n]*\s+2\. Group edits and renames[^\n]*\s+3\. Give each check's literal pass\/fail line/u,
    );
  });

  it("maps the Meaning audit to qualifying prose in the existing receipt", () => {
    assertForEachTarget(canonicalSkillPaths("goat-clarity"), (skillPath) => {
      const guidance = readProjectFile(skillPath);
      assert.match(
        guidance,
        /On every run, read[^\n]+references\/receipt-evidence\.md/u,
      );
      assert.match(
        guidance,
        /Human prose undergoes substantive recomposition or derivation with distinct claims, or has unresolved fidelity[^\n]+writing-fidelity-audit\.md/u,
      );
      assert.match(
        guidance,
        /`Meaning audit:` maps each qualifying modified human-prose unit once[^\n]+otherwise `none`/u,
      );
    });
    assertForEachTarget(
      canonicalSkillReferencePaths(
        "goat-clarity",
        "references/receipt-evidence.md",
      ),
      (referencePath) => {
        assert.match(
          readProjectFile(referencePath),
          /Qualifying modified human-prose units map once[^\n]+existing `Meaning audit:` field/u,
        );
        assert.match(
          readProjectFile(referencePath),
          /Minimal edits and unchanged prose require no detailed audit/u,
        );
      },
    );
  });

  it("keeps the reference manifest and public documentation aligned", () => {
    const manifest = JSON.parse(readProjectFile("workflow/manifest.json")) as {
      skills: { references: Record<string, string[]> };
    };
    assert.deepEqual(manifest.skills.references["goat-clarity"], [
      "references/target-scope-and-evidence.md",
      "references/receipt-evidence.md",
      GRUFF_REFERENCE,
    ]);

    const publicGuidance = readMarkdownSection(
      "docs/skills.md",
      "/goat-clarity",
    );
    assertGuidanceIncludesAll(publicGuidance, "docs/skills.md", [
      "which form a single inventory",
      "/goat-clarity path/to/folder path/to/file.ext",
      "findings with zero edits across source code, tests, and human documentation",
      "Report only, or update the documentation?",
      "BLOCKED-ON-BEHAVIOUR",
      "updates stale in-scope comments",
      "reports stale mentions in unselected files without editing them",
      "test identity, registration, titles, parameters, fixtures, setup, mocks, assertions, snapshots, coverage, and meaning remain protected",
      "test value or coverage analysis",
      "/goat-qa",
      "remote report-only",
      "Git state and GitHub state stay strictly read-only",
      "enumerated public/exported identifier rename plus mechanical reference updates",
      "second explicit approval",
      "per-identifier compatibility impact",
      "named arguments",
      "/goat-plan",
      "blocking human gate even in delegated sub-agent runs",
      "“Check and shorten” edits. “Check and suggest” does not",
      "copies each file to a temporary folder before it changes the file, then tells you where the copies are",
      "say which text to reword",
      "plain-language summary",
      "full frozen scope snapshot or remediation receipt",
      "headless and delegated runs receive both automatically",
      "workflow/skills/goat-clarity/references/target-scope-and-evidence.md",
      "workflow/skills/goat-clarity/references/receipt-evidence.md",
      `workflow/skills/goat-clarity/${GRUFF_REFERENCE}`,
      "runs it before and after editing and tells you which findings it fixed, which moved with a rename and which it left",
      "When editing, it adds missing comments that Gruff flags on selected code, including private helpers.",
    ]);
    assert.doesNotMatch(
      publicGuidance,
      /four-line preview|literal inventory reconciliation|commit-OID equality/iu,
      "docs/skills.md: user guide must not promise the retired mid-turn preview or expose internal ledger jargon",
    );
  });

  it("routes adjacent work without becoming a review or redesign skill", () => {
    assertIncludesAll([
      "Keep explicit clarity checks here",
      "Send report-only code review of a diff, PR or area to `goat-review`",
      "goat-debug",
      "goat-qa",
      "goat-security",
      "goat-plan",
    ]);

    assert.doesNotMatch(
      clarityGuidance,
      /ADR-[0-9]{3}|skill-goat-clarity(?:_v[0-9]+)?|\.goat-flow\/(?:plans|scratchpad)\//iu,
      `${SKILL_PATH}: source-specific planning or product history leaked into the skill`,
    );
  });
});
