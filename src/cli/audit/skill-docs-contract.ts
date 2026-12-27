/**
 * Validates the skill-doc discovery contract used by `goat-flow audit`.
 *
 * Use it to check instruction routing and installed playbooks without mixing Markdown parsing into the main setup-check registry.
 * It reads project files only and returns user-facing failures without writes.
 */
import { AUDIT_VERSION } from "../constants.js";
import type { AuditContext, AuditFailure } from "./types.js";

const READ_RULE_PATTERNS = [
  /Before declaring any tool(?: or capability)? unavailable/i,
  // The web UI rule also names a playbook, so only the folder or its index counts as the general route.
  /\.goat-flow\/skill-docs\/playbooks\/(?:README\.md|(?![\w-]))/,
  /Availability Check/i,
];

/** Keep the required trigger and its destination together in setup and audit repairs. */
export const WEB_UI_READ_RULE =
  "Before planning, designing, building, changing, reviewing or testing a web UI, read `.goat-flow/skill-docs/playbooks/ui-ux-design.md`.";

export const SKILL_REFERENCE_REPAIRS = {
  "READ rule":
    'In READ, add "Before declaring any tool or capability unavailable, read the matching playbook in `.goat-flow/skill-docs/playbooks/` and run its Availability Check verbatim. Tools at `~/.local/bin/` count."',
  "web UI READ rule": `In READ, use "${WEB_UI_READ_RULE} Include labels, controls, layouts and flows. Skip capture-only requests." The audit checks the first sentence for exact wording and punctuation.`,
  "Router Table pointer":
    "Add a Router Table row for tool playbooks. | Skill playbooks (tools) | `.goat-flow/skill-docs/playbooks/` (README.md index) |",
};

const ROUTER_POINTER_PATTERNS = [
  /\.goat-flow\/skill-docs\/playbooks\//,
  /tool playbooks?|skill docs?|skill playbooks?/i,
];

/** Setup checks each installed playbook here for a current version, an Availability Check heading and a link in the playbook index. */
export const STANDALONE_PLAYBOOK_FILES = [
  ".goat-flow/skill-docs/playbooks/ai-image-creation.md",
  ".goat-flow/skill-docs/playbooks/answering-review-comments.md",
  ".goat-flow/skill-docs/playbooks/manual-test-gif.md",
  ".goat-flow/skill-docs/playbooks/browser-use.md",
  ".goat-flow/skill-docs/playbooks/changelog.md",
  ".goat-flow/skill-docs/playbooks/code-comments.md",
  ".goat-flow/skill-docs/playbooks/github-bug-issues.md",
  ".goat-flow/skill-docs/playbooks/ticket-notes.md",
  ".goat-flow/skill-docs/playbooks/gruff-code-quality.md",
  ".goat-flow/skill-docs/playbooks/hook-policy-testing.md",
  ".goat-flow/skill-docs/playbooks/naming-and-placement.md",
  ".goat-flow/skill-docs/playbooks/observability.md",
  ".goat-flow/skill-docs/playbooks/page-capture.md",
  ".goat-flow/skill-docs/playbooks/cypress.md",
  ".goat-flow/skill-docs/playbooks/release-notes.md",
  ".goat-flow/skill-docs/playbooks/semgrep.md",
  ".goat-flow/skill-docs/playbooks/gitleaks.md",
  ".goat-flow/skill-docs/playbooks/security-regression-testing.md",
  ".goat-flow/skill-docs/playbooks/passive-runtime-evidence.md",
  ".goat-flow/skill-docs/playbooks/dependabot.md",
  ".goat-flow/skill-docs/playbooks/vulnerability-report-triage.md",
  ".goat-flow/skill-docs/playbooks/security-incident-handoff.md",
  ".goat-flow/skill-docs/playbooks/actionlint.md",
  ".goat-flow/skill-docs/playbooks/test-selection.md",
  ".goat-flow/skill-docs/playbooks/ui-ux-design.md",
  ".goat-flow/skill-docs/playbooks/agent-instruction-files.md",
  ".goat-flow/skill-docs/playbooks/writing-agent-facing-instructions.md",
  ".goat-flow/skill-docs/playbooks/writing-fidelity-audit.md",
  ".goat-flow/skill-docs/playbooks/writing-diagnostics.md",
  ".goat-flow/skill-docs/playbooks/writing-human-facing-prose.md",
] as const;

/**
 * Stores one parsed Markdown heading so user-facing sections can be isolated.
 * String offsets preserve the instruction file's original LF or CRLF shape.
 */
interface MarkdownHeading {
  index: number;
  end: number;
  level: number;
  title: string;
}

/**
 * Check each existing instruction file once, even when multiple agents share it.
 *
 * @param auditContext - selected-project audit state; an empty agent map means there are no instruction paths to show
 * @returns unique existing paths; empty means no supported instruction surface is present
 */
export function presentInstructionFiles(auditContext: AuditContext): string[] {
  const configuredInstructionPaths = Object.values(
    auditContext.structure.agents,
  ).map((configuredAgent) => configuredAgent.instruction_file);
  // Missing paths are omitted so the audit lists only instruction surfaces users can open.
  return [...new Set(configuredInstructionPaths)].filter((instructionPath) =>
    auditContext.fs.exists(instructionPath),
  );
}

/**
 * Record heading levels and offsets so the audit can isolate a section without changing the original line endings.
 */
function parseMarkdownHeadings(markdownContent: string): MarkdownHeading[] {
  const headingPattern = /^(#{1,6})\s+(.+?)\s*$/gm;
  const headings: MarkdownHeading[] = [];
  let headingMatch: RegExpExecArray | null;
  while ((headingMatch = headingPattern.exec(markdownContent)) !== null) {
    headings.push({
      index: headingMatch.index,
      end: headingMatch.index + headingMatch[0].length,
      level: headingMatch[1]?.length ?? 0,
      title: headingMatch[2] ?? "",
    });
  }
  return headings;
}

/**
 * Skip the heading's line ending if present. A heading at the end of the file has an empty body.
 */
function contentStartAfterHeading(
  markdownContent: string,
  headingEnd: number,
): number {
  if (markdownContent.slice(headingEnd, headingEnd + 2) === "\r\n") {
    return headingEnd + 2;
  }
  if (markdownContent[headingEnd] === "\n") return headingEnd + 1;
  return headingEnd;
}

/**
 * Read the first matching section, including its subheadings, up to the next heading of the same or a higher level.
 * A missing heading returns null. An empty section returns an empty string and still takes precedence over a bold READ step.
 */
function extractMarkdownSection(
  markdownContent: string,
  headingTitlePattern: RegExp,
): string | null {
  const headings = parseMarkdownHeadings(markdownContent);
  const matchingHeadingIndex = headings.findIndex((headingEntry) =>
    headingTitlePattern.test(headingEntry.title),
  );
  if (matchingHeadingIndex < 0) return null;

  const matchingHeading = headings[matchingHeadingIndex];
  if (matchingHeading === undefined) return null;
  const sectionBoundary = headings
    .slice(matchingHeadingIndex + 1)
    .find((headingEntry) => headingEntry.level <= matchingHeading.level);
  // An undefined end offset includes the rest of the file when there is no closing heading.
  return markdownContent
    .slice(
      contentStartAfterHeading(markdownContent, matchingHeading.end),
      sectionBoundary?.index,
    )
    .trim();
}

/**
 * A bold READ step ends at the next bold execution step or H2 or H3 heading. Guidance beyond that boundary cannot satisfy READ.
 */
function extractBoldExecutionStep(
  instructionContent: string,
  executionStepName: string,
): string | null {
  const boldStepPattern = new RegExp(
    String.raw`(?:^|\n)\s*(?:[-*]\s*)?\*\*${executionStepName}\*\*[\s:–-]*(?<body>[\s\S]*?)(?=\n\s*(?:[-*]\s*)?\*\*(?:READ|SCOPE|ACT|VERIFY)\*\*[\s:–-]*|\n##\s|\n###\s|$)`,
    "i",
  );
  return boldStepPattern.exec(instructionContent)?.groups?.body?.trim() ?? null;
}

/** Only instructions in the execution loop's READ step count as discovery rules. */
function skillReferenceReadSection(instructionContent: string): string {
  const executionLoop = extractMarkdownSection(
    instructionContent,
    /^Execution Loop\b/i,
  );
  if (executionLoop === null) return "";
  return (
    extractMarkdownSection(executionLoop, /^READ\b/i) ??
    extractBoldExecutionStep(executionLoop, "READ") ??
    ""
  );
}

/**
 * Check that the Router Table exposes playbooks for future user requests.
 * Use when setup audit verifies a cold-start agent can find installed capabilities.
 */
function hasSkillReferenceRouterPointer(instructionContent: string): boolean {
  const routerTable = extractMarkdownSection(
    instructionContent,
    /^Router Table\b/i,
  );
  // A missing router cannot direct a user request to the installed capability docs.
  if (routerTable === null) return false;
  // Every pointer is required so users can find both the directory and its purpose.
  return ROUTER_POINTER_PATTERNS.every((pattern) => pattern.test(routerTable));
}

/**
 * Check whether prose contains one complete repository-relative path rather than a longer lookalike.
 *
 * @param content - prose or Markdown section to inspect
 * @param projectPath - repository-relative path that must appear as a complete token
 * @returns `true` when the complete path appears, otherwise `false`
 */
export function textReferencesProjectPath(
  content: string,
  projectPath: string,
): boolean {
  const escapedPath = projectPath.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  const pathBoundary = new RegExp(
    `(?:^|[^A-Za-z0-9._/-])${escapedPath}(?:$|[^A-Za-z0-9._/-])`,
    "u",
  );
  return pathBoundary.test(content);
}

/**
 * Check whether an instruction file routes users to one exact project path.
 * The Router Table section is isolated before matching so an incidental mention elsewhere cannot satisfy a discovery contract.
 *
 * @param instructionContent - complete instruction text; an absent Router Table cannot reference the path
 * @param projectPath - repository-relative path users must be able to discover
 * @returns `true` only when the exact path appears inside the Router Table section
 */
export function instructionRouterReferencesPath(
  instructionContent: string,
  projectPath: string,
): boolean {
  const routerTable = extractMarkdownSection(
    instructionContent,
    /^Router Table\b/i,
  );
  return (
    routerTable !== null && textReferencesProjectPath(routerTable, projectPath)
  );
}

/**
 * List the playbook discovery instructions the operator needs to add.
 *
 * @param instructionContent - complete text of one agent's instruction file
 * @returns missing requirement labels with corresponding setup repairs
 */
export function missingSkillReferenceInstructionRequirements(
  instructionContent: string,
): (keyof typeof SKILL_REFERENCE_REPAIRS)[] {
  const missingRequirements: (keyof typeof SKILL_REFERENCE_REPAIRS)[] = [];
  const read = skillReferenceReadSection(instructionContent)
    .replaceAll("`", "")
    .replace(/\s+/gu, " ");
  if (!READ_RULE_PATTERNS.every((pattern) => pattern.test(read))) {
    missingRequirements.push("READ rule");
  }
  // Peer parity cannot catch a rule omitted from every instruction file.
  if (!read.includes(WEB_UI_READ_RULE.replaceAll("`", ""))) {
    missingRequirements.push("web UI READ rule");
  }
  // Users also need a stable Router Table path for cold-start discovery.
  if (!hasSkillReferenceRouterPointer(instructionContent)) {
    missingRequirements.push("Router Table pointer");
  }
  return missingRequirements;
}

/**
 * Validate one installed playbook's version and first user-facing section.
 * Use before discovery checks so users receive the nearest actionable repair.
 */
function standalonePlaybookShapeFailure(
  auditContext: AuditContext,
  playbookPath: (typeof STANDALONE_PLAYBOOK_FILES)[number],
): AuditFailure | null {
  // An unreadable file is treated as empty so the user receives the shape repair.
  const playbookContent = auditContext.fs.readFile(playbookPath) ?? "";
  // Missing frontmatter becomes undefined so the audit can explain the exact repair.
  const playbookFrontmatter = playbookContent.match(
    /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u,
  )?.[1];
  const expectedReferenceVersionLine = `goat-flow-reference-version: "${AUDIT_VERSION}"`;

  // Missing or stale version metadata makes the installed reference unverifiable.
  if (
    playbookFrontmatter === undefined ||
    !playbookFrontmatter.includes(expectedReferenceVersionLine)
  ) {
    return {
      check: "Instruction file skill-docs pointer",
      message: `${playbookPath} is missing current goat-flow-reference-version frontmatter`,
      evidence: playbookPath,
      howToFix: `Start the playbook with YAML frontmatter containing ${expectedReferenceVersionLine}.`,
    };
  }

  // Missing H2 content becomes undefined and triggers the user-facing ordering repair.
  const firstLevelTwoHeading = playbookContent.match(/^##\s+(.+?)\s*$/mu)?.[1];
  // A browser-evidence request, for example, needs Availability Check before workflow steps.
  if (firstLevelTwoHeading !== "Availability Check") {
    return {
      check: "Instruction file skill-docs pointer",
      message: `${playbookPath} must use Availability Check as its first H2 heading`,
      evidence: playbookPath,
      howToFix:
        "Move `## Availability Check` before every other H2 and state the runnable probe or documentary load condition.",
    };
  }
  return null;
}

/**
 * Check each registered playbook's version and first H2 before looking for its relative link in the index.
 *
 * @param auditContext - selected-project audit state. Unreadable playbooks are treated as empty and invalid.
 * @returns the first repair to show the user, or null when every registered playbook meets these checks
 */
export function standalonePlaybookContractFailure(
  auditContext: AuditContext,
): AuditFailure | null {
  const playbookReadmePath = ".goat-flow/skill-docs/playbooks/README.md";
  // An unreadable index is empty so the user receives the missing-row repair.
  const playbookReadme = auditContext.fs.readFile(playbookReadmePath) ?? "";

  // Every registered playbook needs a valid body and a discoverable README row.
  for (const playbookPath of STANDALONE_PLAYBOOK_FILES) {
    const playbookShapeFailure = standalonePlaybookShapeFailure(
      auditContext,
      playbookPath,
    );
    // Shape failures are more actionable than the downstream discovery result.
    if (playbookShapeFailure !== null) return playbookShapeFailure;
    const playbookFilename = playbookPath.split("/").at(-1) ?? playbookPath;
    // The README row is how a future agent discovers this registered playbook.
    if (!playbookReadme.includes(`](./${playbookFilename})`)) {
      return {
        check: "Instruction file skill-docs pointer",
        message: `${playbookReadmePath} has no Available playbooks row for ${playbookFilename}`,
        evidence: playbookReadmePath,
        howToFix: `Add a table row linking to ./${playbookFilename} with its load condition and capability.`,
      };
    }
  }
  return null;
}
