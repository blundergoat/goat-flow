/**
 * Factual-claim extraction for current, user-facing documentation.
 *
 * Use under `audit --check-content` to catch stale counts, paths, lifetime claims, and removed commands before users copy invalid guidance.
 * Historical learning-loop records stay outside this current-guidance scan.
 */
import type { AuditContext, ContentFinding } from "./types.js";
import { getSkillNames } from "../constants.js";
import { REMOVED_COMMANDS as CLI_REMOVED_COMMANDS } from "../cli-types.js";
import { SETUP_CHECKS } from "./check-goat-flow.js";
import { AGENT_CHECKS } from "./check-agent-setup.js";
import { HARNESS_CHECKS } from "./harness/index.js";
import { CONTEXT_CHECKS } from "./harness/check-context.js";
import { CONSTRAINTS_CHECKS } from "./harness/check-constraints.js";
import { VERIFICATION_CHECKS } from "./harness/check-verification.js";
import { RECOVERY_CHECKS } from "./harness/check-recovery.js";
import { FEEDBACK_LOOP_CHECKS } from "./harness/check-feedback-loop.js";
import { loadManifest } from "../manifest/manifest.js";
import { scanSemanticDrift } from "./check-factual-semantic-drift.js";

const PROSE_TARGETS = [
  "README.md",
  "CONTRIBUTING.md",
  ".goat-flow/architecture.md",
  ".goat-flow/code-map.md",
];

const DOC_GLOB = "docs/*.md";
const GLOSSARY_TARGET = ".goat-flow/glossary.md";
// Instruction files receive command checks without inheriting numeric prose-claim patterns.
const INSTRUCTION_COMMAND_TARGETS = [
  "CLAUDE.md",
  "AGENTS.md",
  ".github/copilot-instructions.md",
];

/** Only the dashboard guide gives unqualified counts like `N views` and `N presets` a clear meaning. */
const DASHBOARD_SCOPED_TARGETS = ["docs/dashboard.md"];

/** Check short labels here so generic uses of "views" elsewhere cannot trigger a dashboard warning. */
const DASHBOARD_SCOPED_CHECKS: CountClaimCheck[] = [
  {
    rule: "dashboard-views-count-drift",
    pattern: /\b(\d+)\s+views?\b/gi,
    /** Compare the guide's view count with the dashboard inventory in the manifest. */
    actual: () => loadManifest().facts.dashboard_views.count,
    label: "views",
  },
  {
    rule: "preset-count-drift",
    pattern: /\b(\d+)\s+presets?\b/gi,
    /** Use the manifest's preset count when a guide omits the word "workspace". */
    actual: () => loadManifest().facts.presets.count,
    label: "presets",
  },
];

/**
 * Compare a number in the documentation with the live project count.
 *
 * Capture the claimed number in group 1 and call `actual` at scan time so a stale total gets a current replacement.
 */
interface CountClaimCheck {
  rule: string;
  /** Regex with ONE capturing group for the claimed number. */
  pattern: RegExp;
  actual: () => number;
  label: string;
  /** Include fenced examples when their totals must match audit output. Other checks skip code samples. */
  scanFenced?: boolean;
  /** Restrict generic wording like "N skills" to these path prefixes. Omit the list to check every target. */
  scopedTo?: string[];
}

/** Check one harness concern's documented total by capturing the concern label first and the claimed number second. */
interface ConcernCountCheck {
  rule: string;
  /** Regex with TWO capturing groups: (1) concern label, (2) claimed number. */
  pattern: RegExp;
  /** Return the registered count for the label. An unknown label yields undefined and no warning. */
  actualFor: (concern: string) => number | undefined;
  label: string;
  /** When true, apply inside fenced code blocks (sample-output drift). */
  scanFenced?: boolean;
}

/**
 * Use the registered checks for each concern as the expected totals in prose and sample audit output.
 * Normalisation lets "Feedback Loop", "Feedback-Loop" and "feedback_loop" share a lookup key.
 */
const CONCERN_SIZES: Record<string, number> = {
  context: CONTEXT_CHECKS.length,
  constraints: CONSTRAINTS_CHECKS.length,
  verification: VERIFICATION_CHECKS.length,
  recovery: RECOVERY_CHECKS.length,
  feedback_loop: FEEDBACK_LOOP_CHECKS.length,
};

/** Convert a concern label from the guide to its lookup key, so spaces and hyphens have the same meaning. */
function normaliseConcern(raw: string): string {
  return raw.toLowerCase().replace(/[\s-]+/g, "_");
}

/** Look up the count for a documented concern. Skip the comparison if the registry has no such key. */
function concernActualFor(raw: string): number | undefined {
  return CONCERN_SIZES[normaliseConcern(raw)];
}

/** Match the five concern names in both prose and sample output. */
const CONCERN_ALTERNATION =
  "Context|Constraints|Verification|Recovery|Feedback[\\s-]?Loop";

/** Check concern counts in headings and lists, and the total after the slash in fenced audit results. */
const CONCERN_CHECKS: ConcernCountCheck[] = [
  {
    // In a list such as `**Context** (4)`, the count follows the bold label.
    rule: "concern-count-drift-bullet",
    pattern: new RegExp(
      `\\*\\*(${CONCERN_ALTERNATION})\\*\\*\\s*\\((\\d+)\\)`,
      "g",
    ),
    actualFor: concernActualFor,
    label: "concern bullet count",
  },
  {
    // Matches `**Context checks (4):**` style from harness-audit.md prose.
    rule: "concern-count-drift-checks-label",
    pattern: new RegExp(
      `\\*\\*(${CONCERN_ALTERNATION})\\s+checks?\\s*\\((\\d+)\\)`,
      "gi",
    ),
    actualFor: concernActualFor,
    label: "concern checks count",
  },
  {
    // Matches `Context: PASS (3/3)` sample-output style inside fenced blocks
    rule: "concern-sample-output-drift",
    pattern: new RegExp(
      `\\b(${CONCERN_ALTERNATION}):\\s+(?:PASS|FAIL)\\s+\\(\\d+\\/(\\d+)\\)`,
      "g",
    ),
    actualFor: concernActualFor,
    label: "concern sample-output total",
    scanFenced: true,
  },
];

const COUNT_CHECKS: CountClaimCheck[] = [
  {
    rule: "skill-count-drift",
    pattern: /\b(\d+)\s+skills?\b/gi,
    /** Compare the documented total with the current skill list. */
    actual: () => getSkillNames().length,
    label: "skills",
    scopedTo: [".goat-flow/", "ai-docs/"],
  },
  {
    rule: "agent-check-count-drift",
    pattern: /\b(\d+)\s+checks?\s+per\s+(?:configured\s+)?agent\b/gi,
    /** Count checks for one configured agent, regardless of how many agents the user installed. */
    actual: () => AGENT_CHECKS.length,
    label: "checks per configured agent",
  },
  {
    rule: "harness-check-count-drift",
    // The code map adds qualifiers such as "advisory/integrity/metric" before "checks".
    // The same inventory appears with bold counts in guides and as "N checks grouped by 5 concerns" in CONTRIBUTING.md.
    pattern:
      /\b(\d+)(?:\*\*)?\s+(?:(?:[\w/-]+\s+){0,3}checks\s+(?:across|grouped\s+by)\s+(?:the\s+)?\d+\s+(?:harness\s+)?concerns|deterministic\s+harness-completeness\s+checks?)\b/gi,
    /** Use the full registry when a guide counts harness checks across 5 concerns. */
    actual: () => HARNESS_CHECKS.length,
    label: "harness checks across 5 concerns",
    // code-map.md states this count inside its fenced directory tree, so skipping fences would leave that copy unchecked.
    scanFenced: true,
  },
  {
    rule: "ai-harness-count-drift",
    pattern: /\b(\d+)\s+AI\s+[Hh]arness\b/g,
    /** Compare the AI harness total with all registered harness checks. */
    actual: () => HARNESS_CHECKS.length,
    label: "AI harness installation checks",
  },
  {
    rule: "harness-structural-count-drift",
    pattern: /\b(\d+)\s+structural\s+installation\s+checks?\b/gi,
    /** The structural installation total refers to the same harness registry. */
    actual: () => HARNESS_CHECKS.length,
    label: "structural installation checks",
  },
  {
    rule: "harness-scope-flag-count-drift",
    pattern: /AI\s+Harness\s+Completeness\s+scope\s*\((\d+)\s+checks?\b/gi,
    /** Use the registered harness total to verify the documented scope of the completeness check. */
    actual: () => HARNESS_CHECKS.length,
    label: "AI Harness Completeness scope",
  },
  {
    rule: "harness-checks-by-type-drift",
    pattern: /\bThe\s+(\d+)\s+checks?\s+by\s+type\b/gi,
    /** Verify the total above the breakdown by type against the full harness list. */
    actual: () => HARNESS_CHECKS.length,
    label: "checks by type",
  },
  {
    rule: "setup-check-count-drift",
    pattern: /\b(\d+)\s+checks\s+on\s+goat-flow-owned\s+surfaces\b/gi,
    /** Count shared setup checks separately from checks repeated for each agent. */
    actual: () => SETUP_CHECKS.length,
    label: "setup checks on goat-flow-owned surfaces",
  },
  {
    rule: "dashboard-views-count-drift",
    pattern: /\b(\d+)\s+dashboard\s+views?\b/gi,
    /** Check named dashboard view totals against the manifest. */
    actual: () => loadManifest().facts.dashboard_views.count,
    label: "dashboard views",
  },
  {
    rule: "preset-count-drift",
    pattern: /\b(\d+)\s+workspace\s+presets?\b/gi,
    /** Check workspace preset totals against the manifest. */
    actual: () => loadManifest().facts.presets.count,
    label: "workspace presets",
  },
];

/** Recognise a triple-backtick delimiter so audit can distinguish examples from instructions. */
function isFenceLine(line: string): boolean {
  return /^\s*```/.test(line);
}

/** Removed command pattern that should be reported anywhere it appears in docs. */
interface RemovedCommand {
  rule: string;
  pattern: RegExp;
  message: string;
}

/** Check fenced commands too, since readers can copy a retired command directly from an example. */
const REMOVED_COMMAND_CHECKS: RemovedCommand[] = [
  {
    rule: "removed-command-quality-capture",
    // The glossary can show the shorthand `quality capture` even when a guide spells out the full CLI command.
    pattern: /\bgoat-flow\s+quality\s+capture\b|`quality\s+capture`/g,
    message:
      "`goat-flow quality capture` was removed in v1.2.0; agents now write reports directly to `.goat-flow/logs/quality/`.",
  },
  ...Object.entries(CLI_REMOVED_COMMANDS).map(([command, message]) => ({
    rule: `removed-command-${command}`,
    pattern: new RegExp(
      `(?:\`goat-flow\\s+${command}(?=\\s|\`)[^\`]*\`|^\\s*(?:\\$\\s*)?goat-flow\\s+${command}(?=\\s|$))`,
      "g",
    ),
    message,
  })),
];

/**
 * Warn about retired commands wherever a reader could copy one, including fenced examples.
 * Each warning identifies the source line and gives the command's migration guidance.
 *
 * @param path - Project-relative file to show in the warning.
 * @param text - Markdown to scan. A blank document produces no matches.
 * @param removed - Use the CLI migration rules by default. An empty list disables these warnings.
 * @returns One warning per matching rule and line, or an empty list when no retired command appears.
 */
function scanRemovedCommands(
  path: string,
  text: string,
  removed: RemovedCommand[] = REMOVED_COMMAND_CHECKS,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const lines = text.split(/\r?\n/);

  // Each current documentation line may teach a command the CLI no longer accepts.
  for (let i = 0; i < lines.length; i++) {
    // Treat an absent line as blank so a later warning keeps its original line number.
    const line = lines[i] ?? "";

    // One command may need different migration advice from another on the same line.
    for (const cmd of removed) {
      const rx = new RegExp(cmd.pattern.source, cmd.pattern.flags);

      // Repeated references to the same command on this line need only one warning.
      if (rx.test(line)) {
        findings.push({
          severity: "warning",
          rule: cmd.rule,
          path,
          line: i + 1,
          message: cmd.message,
        });
      }
    }
  }
  return findings;
}

/**
 * Compare documented counts with current project data and suggest replacements for stale numbers.
 * Fenced examples participate only when the rule covers sample output.
 *
 * @param path - Project-relative file used for rule selection and warning locations.
 * @param text - Markdown to scan. Blank lines contribute no claims.
 * @param checks - Apply the standard count rules by default. Pass an empty list to skip these checks.
 * @returns Warnings for mismatched counts, or an empty list if no applicable claim disagrees with the project.
 */
function scanCountClaims(
  path: string,
  text: string,
  checks: CountClaimCheck[] = COUNT_CHECKS,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  // Without a path restriction, a claim in any selected guide can produce a warning.
  const applicable = checks.filter(
    (c) => !c.scopedTo || c.scopedTo.some((p) => path.startsWith(p)),
  );
  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  // Keep the guide's line numbers so the suggested correction leads the reader back to the claim.
  for (let i = 0; i < lines.length; i++) {
    // A missing line contributes no claims and leaves later warning locations unchanged.
    const line = lines[i] ?? "";
    // A fence changes which checks apply on the following lines.
    if (isFenceLine(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    // One sentence can give totals for several different parts of the project.
    for (const check of applicable) {
      // Ignore numbers in code samples unless the rule explicitly covers them.
      if (inCodeBlock && !check.scanFenced) continue;
      // Global patterns remember their last match. Start fresh so the previous line cannot hide a number here.
      const rx = new RegExp(check.pattern.source, check.pattern.flags);
      let match: RegExpExecArray | null;
      // Report each stale claim even when a guide lists several totals together.
      while ((match = rx.exec(line)) !== null) {
        const claimed = Number(match[1]);
        const actual = check.actual();
        // Only a mismatch needs a suggested replacement in the audit report.
        if (claimed !== actual) {
          findings.push({
            severity: "warning",
            rule: check.rule,
            path,
            line: i + 1,
            message: `Doc claims ${claimed} ${check.label}, code says ${actual}.`,
            suggestion: `Update "${match[0]}" to match the actual count (${actual}).`,
          });
        }
      }
    }
  }
  return findings;
}

/**
 * Compare each recognised concern on a line with its registered checks and suggest corrections.
 * Start the search at the beginning of each line so a prior match cannot hide a later claim.
 *
 * @param line - single source line to match against
 * @param lineNum - 1-based line number recorded on any finding
 * @param path - repo-relative source path used in findings
 * @param check - concern-count check supplying the pattern and authoritative counts
 * @returns Warnings for incorrect totals. No warning means the numbers agree or the line has no count we can verify.
 */
function matchConcernCheckOnLine(
  line: string,
  lineNum: number,
  path: string,
  check: ConcernCountCheck,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const rx = new RegExp(check.pattern.source, check.pattern.flags);
  let match: RegExpExecArray | null;
  // A summary can list several concerns on one line. Compare each against its own registry.
  while ((match = rx.exec(line)) !== null) {
    const concernRaw = match[1];
    const claimedStr = match[2];
    // Without both a name and a number, audit cannot suggest a correction.
    if (concernRaw === undefined || claimedStr === undefined) continue;
    const actual = check.actualFor(concernRaw);
    // An unrecognised label has no reference total, so leave its number alone.
    if (actual === undefined) continue;
    const claimed = Number(claimedStr);
    // A matching count needs no warning even if another concern on this line is out of date.
    if (claimed === actual) continue;
    findings.push({
      severity: "warning",
      rule: check.rule,
      path,
      line: lineNum,
      message: `${check.label}: doc says ${concernRaw} has ${claimed}, code says ${actual}.`,
      suggestion: `Update "${match[0]}" to match the ${concernRaw} concern's actual count (${actual}).`,
    });
  }
  return findings;
}

/**
 * Check each harness concern's totals in the guide and in examples of audit output.
 *
 * @param path - Project-relative source shown in each warning.
 * @param text - Markdown to scan. Empty documents contain no claims.
 * @param checks - Use the standard concern rules by default. An empty list omits this comparison.
 * @returns Warnings for incorrect totals, or an empty list when no verifiable total disagrees.
 */
function scanConcernCountClaims(
  path: string,
  text: string,
  checks: ConcernCountCheck[] = CONCERN_CHECKS,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  // Check the guide in order so each sample result appears at its original location in the report.
  for (let i = 0; i < lines.length; i++) {
    // An absent line contains no totals and leaves the surrounding example open or closed as before.
    const line = lines[i] ?? "";
    // The fence itself carries no result. Track whether the next line is part of an example.
    if (isFenceLine(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    // Lists, headings and sample results can all describe the same concern.
    for (const check of checks) {
      // Inside an example, check only the formats explicitly intended for sample output.
      if (inCodeBlock && !check.scanFenced) continue;
      findings.push(...matchConcernCheckOnLine(line, i + 1, path, check));
    }
  }
  return findings;
}

/**
 * Find project paths in inline code that readers cannot open in the selected checkout.
 * A guide can mention a file that setup has yet to create, so unresolved references are informational.
 *
 * @param path - Project-relative guide where the reference appears.
 * @param text - Markdown to scan. A blank document has no paths to check.
 * @param ctx - Use the selected project's filesystem to resolve each path.
 * @returns Informational findings, or an empty list if no checkable reference is missing.
 */
function scanPathReferences(
  path: string,
  text: string,
  ctx: AuditContext,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  // Only inline code without spaces can supply a single path to check.
  const rx = /`([^`\s]+)`/g;
  // Use the guide and line together to distinguish an old location in migration instructions from a broken link.
  for (let i = 0; i < lines.length; i++) {
    // Blank lines have no references and still count toward the reported location.
    const line = lines[i] ?? "";
    // Track fenced examples separately so sample file names stay out of the path report.
    if (isFenceLine(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    // A sample command can name files that exist only in the reader's own project.
    if (inCodeBlock) continue;
    let match: RegExpExecArray | null;
    rx.lastIndex = 0;
    // Check both ends of a migration independently so a retired path cannot hide a broken replacement.
    while ((match = rx.exec(line)) !== null) {
      // A missing capture supplies no path to look up.
      const candidate = match[1] ?? "";
      // Only literal local paths can be checked against the selected project's files.
      if (!looksLikeRepoPath(candidate)) continue;
      const cleaned = candidate.replace(/[)\].,;:]+$/, ""); // trim trailing punctuation
      // Some files appear only after setup, or describe an earlier installation the user may be upgrading.
      if (isIntentionalMissingPath(cleaned, path, line, match.index)) continue;
      // A path that resolves in the selected project needs no missing-file notice.
      if (ctx.fs.exists(cleaned)) continue;
      findings.push({
        severity: "info",
        rule: "path-ref-unresolved",
        path,
        line: i + 1,
        message: `Referenced path \`${cleaned}\` does not exist in the project.`,
      });
    }
  }
  return findings;
}

const INTENTIONAL_LOCAL_STATE_PATHS = new Set([".goat-flow/project-id"]);
const INTENTIONAL_LOCAL_STATE_PREFIXES = [
  ".goat-flow/state/",
  ".goat-flow/install-state/", // Legacy upgrade input, absent after migration.
  ".goat-flow/write-claims/", // Legacy recovery input, absent after migration.
] as const;

/** ADR-051 compatibility alias; remove this entry only when support for the former commit-guide path retires. */
const INTENTIONAL_COMPAT_PATHS = new Set([
  "docs/coding-standards/git-commit.md",
]);

/** Limit migration exceptions to the retired reference so users still see broken replacement paths. */
function isMigrationSource(
  doc: string,
  line: string,
  index: number,
  path: string,
): boolean {
  // In the CLI migration guide, exempt the previous decisions folder only when the text labels it old.
  if (doc === "docs/cli.md" && path === ".goat-flow/decisions/")
    return line.slice(0, index).endsWith("old ");
  // In the guardrail table, only a retired hook in the first column gets the exemption.
  return (
    doc === "docs/guardrails.md" &&
    line.slice(0, index) === "| " &&
    RETIRED_HOOK_PATHS.has(path)
  );
}

const RETIRED_HOOK_PATHS = new Set([
  ".goat-flow/hooks/deny-dangerous.sh",
  ".goat-flow/hooks/deny-git-mutations.sh",
  ".goat-flow/hooks/deny-dangerous/deny-dangerous-self-test.sh",
  ".goat-flow/hooks/run-with-bash.mjs",
  ".goat-flow/hooks/deny-dangerous/guard-runtime.sh",
]);

/** Recognize local-state and compatibility paths that are valid even when absent from this checkout. */
function isIntentionalMissingPath(
  path: string,
  doc: string,
  line: string,
  index: number,
): boolean {
  return (
    INTENTIONAL_LOCAL_STATE_PATHS.has(path) ||
    INTENTIONAL_LOCAL_STATE_PREFIXES.some((prefix) =>
      path.startsWith(prefix),
    ) ||
    INTENTIONAL_COMPAT_PATHS.has(path) ||
    isMigrationSource(doc, line, index, path)
  );
}

/**
 * Identify lifetime, retention and size limits that readers need to verify against code.
 * A nearby reference helps maintainers revisit the published number when a limit changes.
 */
const LIFETIME_PHRASE_RE =
  /\b(?:retained for|expires after|expires in|TTL(?:\s+of)?|ceiling of|max(?:imum)? of|limit of)\s+(\d+)\s+(days?|hours?|minutes?|seconds?|chars?|characters?|entries|items|sessions?|lines?)/gi;

/**
 * Accept a project path in backticks, a `(search: ...)` anchor or a `(file: ...)` anchor on the claim's own line.
 */
const EVIDENCE_ANCHOR_RE =
  /`(?:src|workflow|scripts|\.goat-flow|\.github|test|docs|\.claude|\.codex|\.agents)\/[^`]+`|\(search:\s*["'][^"']+["']\)|\(file:\s*[^)]+\)/u;

/**
 * Flag limits and retention periods readers cannot trace to an implementation reference on the same line.
 * Skip code samples where numbers may describe an example run.
 *
 * @param path - Project-relative guide where the claim appears.
 * @param text - Markdown to scan. A blank document has no limits to verify.
 * @returns Informational findings, or an empty list if every detected claim has a reference.
 */
function scanLifetimeClaimEvidence(
  path: string,
  text: string,
): ContentFinding[] {
  const findings: ContentFinding[] = [];
  const lines = text.split(/\r?\n/);
  let inCodeBlock = false;
  // Read one line at a time so a reference elsewhere in the guide cannot vouch for an unrelated limit.
  for (let i = 0; i < lines.length; i++) {
    // Missing text leaves this line free of claims and keeps later line numbers intact.
    const line = lines[i] ?? "";
    // Track fenced examples so numbers copied from sample output need no implementation reference.
    if (isFenceLine(line)) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    // Only limits in the surrounding guidance need supporting evidence.
    if (inCodeBlock) continue;
    const rx = new RegExp(LIFETIME_PHRASE_RE.source, LIFETIME_PHRASE_RE.flags);
    let match: RegExpExecArray | null;
    // One line may promise several limits, each of which can need a separate notice.
    while ((match = rx.exec(line)) !== null) {
      // A single source reference on the line covers every limit cited there.
      if (EVIDENCE_ANCHOR_RE.test(line)) continue;
      findings.push({
        severity: "info",
        rule: "lifetime-claim-evidence-missing",
        path,
        line: i + 1,
        message: `Lifetime claim "${match[0]}" has no enforcing-code anchor on this line.`,
        suggestion:
          'Add a backtick repo path (e.g. `src/cli/server/terminal.ts`) or `(search: "CONSTANT_NAME")` on the same line so future edits cannot silently drift.',
      });
    }
  }
  return findings;
}

const REPO_PATH_PREFIXES = [
  "src/",
  "workflow/",
  ".goat-flow/",
  "scripts/",
  "docs/",
  "test/",
  ".claude/",
  ".codex/",
  ".agents/",
  ".github/",
];

/** Decide whether the reader could follow an inline reference to a specific file or folder in the project. */
function looksLikeRepoPath(candidate: string): boolean {
  // An empty or very short token cannot name any of the project locations checked here.
  if (candidate.length < 3) return false;
  // The local checkout cannot tell readers whether a web link works.
  if (candidate.startsWith("http")) return false;
  // A glob can cover many files. Checking its literal spelling would flag a valid selection.
  if (candidate.includes("*") || candidate.includes("?")) return false;
  // Curly braces mark values the reader supplies before looking up a path.
  if (candidate.includes("{") || candidate.includes("}")) return false;
  // Angle brackets also mark a placeholder the reader must replace.
  if (candidate.includes("<") || candidate.includes(">")) return false;
  return REPO_PATH_PREFIXES.some((p) => candidate.startsWith(p));
}

/** Select guidance that describes this checkout. An empty list leaves only the specialised checks to run. */
function collectTargets(ctx: AuditContext): string[] {
  const targets: string[] = [];
  // Include the project's main guides alongside the docs folder.
  for (const rel of PROSE_TARGETS) {
    // A missing guide contributes no claims and does not count as scanned.
    if (ctx.fs.exists(rel)) targets.push(rel);
  }
  // New top-level Markdown guides under docs/ enter the audit without a registry change.
  for (const rel of ctx.fs.glob(DOC_GLOB)) {
    targets.push(rel);
  }
  return targets;
}

/**
 * Build the content audit's list of stale claims and unresolved references across the selected project.
 * Skip unreadable guides and continue checking the rest so the user sees all available findings in one report.
 *
 * @param ctx - Read the files in the project selected for audit.
 * @returns Findings and file count. An empty list means no issues were detected in the material checked, which may exclude unreadable files.
 */
export function runFactualClaimChecks(ctx: AuditContext): {
  findings: ContentFinding[];
  filesScanned: number;
} {
  const findings: ContentFinding[] = [];
  let filesScanned = 0;
  // Run all prose checks on the same text so each warning refers to the copy the user selected.
  for (const rel of collectTargets(ctx)) {
    const text = ctx.fs.readFile(rel);
    // If a guide is unreadable, leave it out of the file count. A readable but empty guide still counts.
    if (text === null) continue;
    filesScanned++;
    findings.push(...scanCountClaims(rel, text));
    findings.push(...scanConcernCountClaims(rel, text));
    findings.push(...scanPathReferences(rel, text, ctx));
    findings.push(...scanRemovedCommands(rel, text));
    findings.push(...scanLifetimeClaimEvidence(rel, text));
  }
  // The glossary includes retired terms, so historical paths and time limits can be valid there.
  const glossary = ctx.fs.readFile(GLOSSARY_TARGET);
  // A readable glossary still needs current counts and commands, even when it describes past releases.
  if (glossary !== null) {
    filesScanned++;
    findings.push(...scanCountClaims(GLOSSARY_TARGET, glossary));
    findings.push(...scanConcernCountClaims(GLOSSARY_TARGET, glossary));
    findings.push(...scanRemovedCommands(GLOSSARY_TARGET, glossary));
  }
  // Check each agent's instructions for commands the developer can no longer run.
  for (const path of INSTRUCTION_COMMAND_TARGETS) {
    const text = ctx.fs.readFile(path);
    // Skip missing or unreadable instructions without reporting a scan of that agent's file.
    if (text === null) continue;
    filesScanned++;
    findings.push(...scanRemovedCommands(path, text));
  }
  // Recheck dashboard guides for short labels such as "views" without adding them to the scanned-file count twice.
  for (const rel of DASHBOARD_SCOPED_TARGETS) {
    // Projects without a dashboard guide have no additional view or preset totals to check.
    if (!ctx.fs.exists(rel)) continue;
    const text = ctx.fs.readFile(rel);
    // Skip the extra comparisons if audit cannot read this guide.
    if (text === null) continue;
    findings.push(...scanCountClaims(rel, text, DASHBOARD_SCOPED_CHECKS));
  }
  const semantic = scanSemanticDrift(ctx);
  return {
    findings: [...findings, ...semantic.findings],
    filesScanned: filesScanned + semantic.filesScanned,
  };
}
