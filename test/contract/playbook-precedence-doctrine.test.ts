/**
 * Check how discipline playbooks apply project conventions within the active instruction contract.
 *
 * Canonical and installed copies must preserve safety, architecture, evidence, and verification requirements.
 * These tests also protect Gruff discovery and explicit controls for analyzer policy changes.
 */
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

const PLAYBOOK_ROOTS = [
  ".goat-flow/skill-docs/playbooks",
  "workflow/skills/playbooks",
] as const;

const AUTHORITY_PLAYBOOKS = [
  "ai-image-creation.md",
  "code-comments.md",
  "cypress.md",
  "changelog.md",
  "release-notes.md",
  "observability.md",
  "semgrep.md",
  "gitleaks.md",
  "security-regression-testing.md",
  "passive-runtime-evidence.md",
  "dependabot.md",
  "vulnerability-report-triage.md",
  "security-incident-handoff.md",
  "actionlint.md",
  "github-bug-issues.md",
  "ticket-notes.md",
  "gruff-code-quality.md",
  "skill-playbook-authoring-sync.md",
  "naming-and-placement.md",
  "test-selection.md",
  "agent-instruction-files.md",
  "writing-agent-facing-instructions.md",
  "writing-fidelity-audit.md",
  "writing-sentence-diagnostics.md",
  "writing-structure-diagnostics.md",
  "writing-human-facing-prose.md",
] as const;

const WRITING_PLAYBOOKS = [
  "writing-human-facing-prose.md",
  "writing-sentence-diagnostics.md",
  "writing-structure-diagnostics.md",
] as const;

// Reads one playbook copy without normalizing bytes.
function readPlaybook(root: string, name: string): string {
  return readFileSync(`${root}/${name}`, "utf8");
}

// Read the requested H2 and its following text; a missing heading throws so absent authority cannot pass silently.
function readPlaybookSection(
  content: string,
  sectionName: string,
  playbookPath: string,
): string {
  const heading = `## ${sectionName}`;
  const start = content.indexOf(heading);
  assert.notEqual(start, -1, `${playbookPath}: missing ${heading}`);

  const nextHeading = content.indexOf("\n## ", start + heading.length);
  // With no later H2, the requested authority section extends to the end of the supplied playbook.
  return content.slice(start, nextHeading === -1 ? undefined : nextHeading);
}

/**
 * Assert one playbook keeps project authority bounded, so a consumer project cannot be told it may override safety or evidence rules.
 *
 * @param content - text from the canonical playbook or its installed copy
 * @param playbookPath - path named in the failure message so the reader knows which file to open
 */
function assertBoundedProjectAuthority(
  content: string,
  playbookPath: string,
): void {
  const authority = readPlaybookSection(
    content,
    "Project Authority",
    playbookPath,
  );

  assert.match(
    authority,
    /project[\s\S]{0,100}(?:standard|canon|policy|convention|configuration|vocabulary|patterns?)/iu,
    `${playbookPath}: project discipline authority is not named`,
  );
  assert.match(
    authority,
    /(?:governs?|controls?|takes precedence|wins|owns?|yields?|defers?)/iu,
    `${playbookPath}: precedence direction is not stated`,
  );
  assert.match(
    authority,
    /(?:\b(?:absent|without|if no|when no|unless)\b[\s\S]{0,120}\b(?:defaults?|fallback)\b|\b(?:defaults?|fallback)\b[\s\S]{0,120}\b(?:absent|without|if no|when no|unless)\b)/iu,
    `${playbookPath}: generic fallback is not bounded to absent project guidance`,
  );
  assert.match(
    authority,
    /(?:current|active|explicit)[\s-]+instructions?/iu,
    `${playbookPath}: current instructions are not protected`,
  );
  assert.match(
    authority,
    /(?:authoritative project hierarchy|project(?:'s)? authoritative hierarchy|accepted architecture)/iu,
    `${playbookPath}: authoritative project hierarchy is not protected`,
  );
  assert.match(
    authority,
    /\bsafety\b/iu,
    `${playbookPath}: safety is not protected`,
  );
  assert.match(
    authority,
    /\barchitecture\b/iu,
    `${playbookPath}: architecture is not protected`,
  );
  assert.match(
    authority,
    /\bverified facts\b/iu,
    `${playbookPath}: verified facts are not protected`,
  );
  assert.match(
    authority,
    /\bevidence\b/iu,
    `${playbookPath}: evidence is not protected`,
  );
  assert.match(
    authority,
    /\bverification\b/iu,
    `${playbookPath}: verification is not protected`,
  );
  assert.match(
    authority,
    /(?:cannot|must not|never|does not)[\s\S]{0,160}(?:override|weaken|alter|change|supersede)/iu,
    `${playbookPath}: lower authority is not explicitly bounded`,
  );
}

describe("playbook project-precedence doctrine", () => {
  it("keeps routed writing playbooks mirrored without whole-file digest pins", () => {
    // Readers must receive identical writing rules from the canonical and installed playbooks.
    for (const playbookName of WRITING_PLAYBOOKS) {
      const copies = PLAYBOOK_ROOTS.map((root) =>
        readPlaybook(root, playbookName),
      );
      assert.equal(copies[0], copies[1], `${playbookName} mirrors drifted`);
    }
  });

  // Every discipline owner must keep project conventions within the active safety and evidence contract.
  for (const playbookName of AUTHORITY_PLAYBOOKS) {
    // Include the path in each case name so a failure identifies the shipped source or the installed copy.
    for (const playbookRoot of PLAYBOOK_ROOTS) {
      const playbookPath = `${playbookRoot}/${playbookName}`;
      it(`${playbookPath} gives project conventions bounded authority`, () => {
        assertBoundedProjectAuthority(
          readPlaybook(playbookRoot, playbookName),
          playbookPath,
        );
      });
    }
  }
});

describe("Gruff availability and policy controls", () => {
  // Both Gruff guides must preserve safe availability discovery and explicit analyzer-policy controls.
  for (const playbookRoot of PLAYBOOK_ROOTS) {
    const playbookPath = `${playbookRoot}/gruff-code-quality.md`;

    it(`${playbookPath} discovers existing tools without resolver execution`, () => {
      const content = readPlaybook(playbookRoot, "gruff-code-quality.md");
      const availability = readPlaybookSection(
        content,
        "Availability Check",
        playbookPath,
      );

      assert.match(
        availability,
        /Availability discovery only inspects wrappers and existing executable paths/u,
        playbookPath,
      );
      assert.match(
        availability,
        /never invokes a package resolver, installer, init command, or dependency-fetching wrapper/u,
        playbookPath,
      );
      assert.doesNotMatch(
        availability,
        /\bnpx\b|\bbunx\b|\bpnpm dlx\b|\byarn dlx\b|\bgo tool\b|\buv run\b|\bpipx run\b/u,
        playbookPath,
      );
    });

    it(`${playbookPath} gates CONFIGURE and BASELINE with two exact controls`, () => {
      const content = readPlaybook(playbookRoot, "gruff-code-quality.md");

      assert.match(
        content,
        /Before CONFIGURE or BASELINE, run one exact true positive and one known-good negative control/u,
        playbookPath,
      );
      assert.match(
        content,
        /expected rule ID and target identity exposed by the installed port/u,
        playbookPath,
      );
      assert.match(
        content,
        /negative control emits no finding for that rule/u,
        playbookPath,
      );
    });
  }
});
