/**
 * Renders audit results for terminal users, stable JSON consumers, and Markdown summaries.
 * Use this file when output wording or machine-readable audit fields change.
 * Enforcement output keeps status beside proof strength so runner comparisons remain honest.
 */
import type { AgentId } from "../types.js";
import type {
  AgentEnforcementCapability,
  EnforcementCapabilityStatus,
} from "./enforcement.js";
import type {
  AuditConcernKey,
  AuditHookCoverageReport,
  AuditReport,
  AuditScope,
  ContentReport,
  DriftReport,
} from "./types.js";
import { PINNED_GOAT_FLOW_INVOCATION } from "../advised-command.js";
import {
  hookCoverageCountsText,
  type HookEffectiveState,
} from "../hook-contracts.js";
export { renderAuditSarif } from "./sarif.js";

// === Text renderer ===

const GREEN = "\x1b[32m";
const RED = "\x1b[31m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";
const DIM = "\x1b[2m";
const BOLD = "\x1b[1m";
const RESET = "\x1b[0m";

/** Render a colored status badge for terminal output. */
function statusBadge(status: "pass" | "warning" | "fail" | "skipped"): string {
  if (status === "skipped") return `${YELLOW}SKIP${RESET}`;
  if (status === "warning") return `${YELLOW}WARNING${RESET}`;
  return status === "pass" ? `${GREEN}PASS${RESET}` : `${RED}FAIL${RESET}`;
}

const ENFORCEMENT_STATUS_LABELS: Record<EnforcementCapabilityStatus, string> = {
  hard: "HARD",
  limited: "LIMITED",
  soft: "SOFT",
  missing: "MISSING",
  unknown: "UNKNOWN",
};

/** Render a non-gating enforcement status label. */
function enforcementStatus(status: EnforcementCapabilityStatus): string {
  // Hard local protection is the strongest result shown to terminal users.
  if (status === "hard")
    return `${GREEN}${ENFORCEMENT_STATUS_LABELS[status]}${RESET}`;
  // Missing protection is actionable and uses the terminal failure color.
  if (status === "missing") {
    return `${RED}${ENFORCEMENT_STATUS_LABELS[status]}${RESET}`;
  }
  // Limited and soft protection remain visible without looking equivalent to hard enforcement.
  if (status === "limited" || status === "soft") {
    return `${YELLOW}${ENFORCEMENT_STATUS_LABELS[status]}${RESET}`;
  }
  return `${DIM}${ENFORCEMENT_STATUS_LABELS[status]}${RESET}`;
}

/** Render the proof class and source beside a capability status for direct runner comparison. */
function enforcementEvidence(
  capability: AgentEnforcementCapability["capabilities"][number],
): string {
  return `[assurance: ${capability.assurance}; source: ${capability.sources.join(", ")}]`;
}

/** Render the advisory enforcement matrix in terminal text format. */
function renderEnforcementMatrix(matrix: AgentEnforcementCapability[]): string {
  const lines: string[] = [];
  lines.push(
    `${BOLD}Agent Enforcement Matrix:${RESET}  ${DIM}advisory local evidence; not provider support; does not affect audit status${RESET}`,
  );
  lines.push("");
  // Each runner gets a separate section so users can compare unequal guardrail evidence directly.
  for (const agent of matrix) {
    lines.push(`  ${CYAN}${agent.name}${RESET}`);
    // Every visible status stays adjacent to its assurance class and concrete evidence source.
    for (const capability of agent.capabilities) {
      lines.push(
        `    ${enforcementStatus(capability.status)} ${capability.label} ${enforcementEvidence(capability)}: ${capability.summary}`,
      );
    }
    lines.push("");
  }
  return lines.join("\n").trimEnd();
}

/**
 * Color one effective-hook state without turning warnings into a success badge.
 *
 * @param effectiveState - state of one hook for one agent
 * @returns the badge shown before the state label in the terminal report; the two neutral states read differently
 */
function hookStateBadge(effectiveState: HookEffectiveState): string {
  const severity = effectiveState.severity;
  // Complete evidence is the only hook state rendered in green.
  if (severity === "success") return `${GREEN}EFFECTIVE${RESET}`;
  // Proof from an earlier build is neither a fault nor a user's off switch, so it must not read as DISABLED.
  if (effectiveState.status === "provider-capture-earlier-build")
    return `${DIM}EARLIER BUILD${RESET}`;
  // Untrusted or undelivered results are danger states users must not rely on.
  if (severity === "danger") return `${RED}DANGER${RESET}`;
  // Missing or stale links remain visible as warnings rather than implied coverage.
  if (severity === "warning") return `${YELLOW}WARNING${RESET}`;
  return `${DIM}DISABLED${RESET}`;
}

const COMMAND_MISMATCH_DEFAULT_REASON =
  "The registered launcher or provider response contract is stale.";

/**
 * Choose the displayed status label and repair detail for one hook coverage row.
 * Distinguishes an existing managed row whose command differs from a missing registration
 * without altering JSON fields or exposing raw launcher bytes.
 *
 * @param agentState - one agent's hook coverage row from the audit report
 * @returns display text for audit, quality and the hook list, flagging commands that would replace local edits
 */
export function hookCoverageRowDisplay(
  agentState: AuditHookCoverageReport["hooks"][number]["agents"][AgentId],
): { label: string; summary: string; reviewBeforeSync: boolean } {
  // An existing managed row whose command differs must not read like an absent registration.
  if (
    agentState.effectiveState.status === "not-registered" &&
    agentState.registrationIssue === "command-or-response-mismatch"
  ) {
    const mismatchReason = agentState.reason ?? COMMAND_MISMATCH_DEFAULT_REASON;
    // Offer Sync review guidance only when Sync is actually an available next command.
    const nextGuidance =
      agentState.repairCommand !== null
        ? "Review local edits before running Sync to replace the managed command."
        : agentState.repairSummary;
    return {
      label: "registered row differs from managed command",
      reviewBeforeSync: agentState.repairCommand !== null,
      summary: `Existing managed registration does not match the current contract: ${mismatchReason} ${nextGuidance}`,
    };
  }
  return {
    label: agentState.effectiveStateLabel,
    reviewBeforeSync: false,
    summary: agentState.repairSummary,
  };
}

/** Render coverage per agent because shared files cannot prove shared provider support. */
function renderHookCoverage(hookCoverage: AuditHookCoverageReport): string {
  // Unjudged coverage says why, rather than printing a zero count that reads as a pass.
  if (hookCoverage.skipped !== undefined) {
    return `${BOLD}Effective Hook Coverage:${RESET}  ${statusBadge("skipped")}  ${DIM}(${hookCoverage.skipped})${RESET}`;
  }
  const lines = [
    `${BOLD}Effective Hook Coverage:${RESET}  ${statusBadge(hookCoverage.status)}  ${DIM}(${hookCoverageCountsText(hookCoverage.summary)}; offline status only)${RESET}`,
  ];
  // Each registry hook keeps agent evidence separate so shared files never imply shared support.
  for (const hook of hookCoverage.hooks) {
    // Only agents selected by this audit belong in its terminal coverage section.
    for (const agentId of hookCoverage.selectedAgents) {
      const agentState = hook.agents[agentId];
      const display = hookCoverageRowDisplay(agentState);
      lines.push(
        `  ${hook.id}/${agentId}: ${hookStateBadge(agentState.effectiveState)} ${display.label}`,
      );
      // The first broken link carries one non-mutating next action where a command exists.
      if (agentState.effectiveState.status !== "effective") {
        lines.push(`    ${DIM}${display.summary}${RESET}`);
        // Exact local repairs are copyable; provider evidence gaps intentionally have no invented command.
        if (agentState.repairCommand !== null) {
          lines.push(`    ${CYAN}-> ${agentState.repairCommand}${RESET}`);
        }
      }
    }
  }
  return lines.join("\n");
}

/** Render one audit scope in the terminal text format. */
function renderTextScope(name: string, scope: AuditScope): string {
  const lines: string[] = [];
  lines.push(
    `${name}:${" ".repeat(Math.max(1, 24 - name.length))}${statusBadge(scope.status)}`,
  );
  for (const [key, value] of Object.entries(scope.summary)) {
    const label = key.charAt(0).toUpperCase() + key.slice(1);
    lines.push(
      `  ${label}:${" ".repeat(Math.max(1, 22 - label.length))}${value}`,
    );
  }
  for (const failure of scope.failures) {
    lines.push(`  ${RED}x ${failure.check}: ${failure.message}${RESET}`);
    if (failure.howToFix) {
      lines.push(`    ${CYAN}-> ${failure.howToFix}${RESET}`);
    }
  }
  return lines.join("\n");
}

const CONCERN_LABELS: Record<AuditConcernKey, string> = {
  context: "Context",
  constraints: "Constraints",
  verification: "Verification",
  recovery: "Recovery",
  feedback_loop: "Feedback Loop",
};

/**
 * Append the stable harness concern summary used by terminal output.
 *
 * This branch structure is intentional because the no-harness tip, concern order, and recommendation/fix pairing are part of the public output
 * contract; structured `details` stay out of prose to preserve JSON/SARIF-only semantics.
 */
function renderHarnessConcerns(report: AuditReport, lines: string[]): void {
  if (!report.concerns || !report.scopes.harness) {
    // A requested harness can be withheld only when the project is newer than this CLI, so the tip would be wrong.
    lines.push(
      report.harness
        ? `${DIM}Harness checks skipped: this CLI is older than the project's goat-flow release.${RESET}`
        : `${DIM}Tip: Run with --harness for AI harness completeness checks across 5 concerns.${RESET}`,
    );
    return;
  }

  lines.push("");
  lines.push(
    `${BOLD}AI Harness Completeness:${RESET}  ${statusBadge(report.scopes.harness.status)}`,
  );
  lines.push("");

  for (const key of Object.keys(report.concerns) as AuditConcernKey[]) {
    const concern = report.concerns[key];
    const label = CONCERN_LABELS[key];
    const badge = statusBadge(concern.status);
    lines.push(`  ${CYAN}${label}${RESET}  ${badge}`);
    for (const finding of concern.findings) {
      lines.push(`    ${DIM}${finding}${RESET}`);
    }
    for (const limit of concern.limits) {
      lines.push(`    ${YELLOW}Limit: ${limit}${RESET}`);
    }
    for (let i = 0; i < concern.recommendations.length; i++) {
      lines.push(`    ${YELLOW}-> ${concern.recommendations[i]}${RESET}`);
      if (concern.howToFix[i]) {
        lines.push(`       ${CYAN}Fix: ${concern.howToFix[i]}${RESET}`);
      }
    }
    lines.push("");
  }
}

/**
 * Render the full audit report in the terminal text format.
 *
 * @param report - Audit report produced by `runAudit` or `runAuditBatch`.
 * @returns Human-readable terminal output with ANSI status labels.
 */
export function renderAuditText(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`${BOLD}GOAT Flow Audit: ${report.target}${RESET}`);
  lines.push("");

  lines.push(renderTextScope("GOAT Flow Setup", report.scopes.setup));
  lines.push("");
  lines.push(renderTextScope("Agent Setup", report.scopes.agent));
  lines.push("");

  lines.push(renderHookCoverage(report.hookCoverage));
  lines.push("");

  lines.push(`Result: ${statusBadge(report.status)}`);

  const enforcement = Array.isArray(report.enforcement)
    ? report.enforcement
    : [];
  if (enforcement.length > 0) {
    lines.push("");
    lines.push(renderEnforcementMatrix(enforcement));
  }

  renderHarnessConcerns(report, lines);

  if (report.drift) {
    lines.push("");
    lines.push(
      `${BOLD}Skill Template Drift:${RESET}  ${statusBadge(report.drift.status)}  ${DIM}(${report.drift.checked} comparison(s))${RESET}`,
    );
    lines.push("");
    renderTextDriftFindings(report.drift, lines);
  }

  if (report.content) {
    lines.push("");
    lines.push(
      `${BOLD}Cold-Path Content Lint:${RESET}  ${statusBadge(report.content.status)}  ${DIM}(${report.content.warnings} warning(s), ${report.content.infos} info, ${report.content.filesScanned} file(s) scanned)${RESET}`,
    );
    lines.push("");
    renderTextContentFindings(report.content, lines);
  }

  return lines.join("\n");
}

/**
 * Render content-check findings in the terminal text format.
 * A clean run still prints a line, because silence would leave the user unsure whether the check ran at all; that is the contract the summary keeps.
 *
 * @param content - the content report to render
 * @param lines - output lines appended to in place
 */
function renderTextContentFindings(
  content: ContentReport,
  lines: string[],
): void {
  if (content.coverage) {
    lines.push(`  ${DIM}Coverage:${RESET}`);
    for (const scanner of content.coverage.scanners) {
      lines.push(`  ${DIM}- ${scanner}${RESET}`);
    }
    lines.push(`  ${DIM}Limit: ${content.coverage.limitation}${RESET}`);
    lines.push("");
  }
  if (content.findings.length === 0) {
    lines.push(`  ${DIM}No content issues detected.${RESET}`);
    return;
  }
  for (const finding of content.findings) {
    const color = finding.severity === "warning" ? RED : YELLOW;
    const loc =
      finding.line !== undefined
        ? `${finding.path}:${finding.line}`
        : finding.path;
    lines.push(
      `  ${color}${finding.severity.toUpperCase()} [${finding.rule}] ${loc}${RESET}`,
    );
    lines.push(`    ${DIM}${finding.message}${RESET}`);
    if (finding.suggestion) {
      lines.push(`    ${CYAN}-> ${finding.suggestion}${RESET}`);
    }
  }
}

/** Map a skill-dir path prefix to a goat-flow install --agent target.
 *  Returns null when the path doesn't match a known satellite-agent dir. */
function pathToAgentLabel(path: string): string | null {
  // `.agents/skills/` is shared by codex and antigravity; codex is the
  // default install target for repair suggestions.
  if (path.startsWith(".agents/skills/")) return "codex";
  if (path.startsWith(".claude/skills/")) return "claude";
  if (path.startsWith(".github/skills/")) return "copilot";
  return null;
}

/**
 * Render drift findings in the terminal text format.
 *
 * The tag vocabulary is a stable user-facing contract, and the second pass is intentional because deprecated skills need one combined repair hint per
 * agent rather than one repeated hint per finding.
 */
function renderTextDriftFindings(drift: DriftReport, lines: string[]): void {
  if (drift.findings.length === 0) {
    lines.push(`  ${DIM}No drift detected.${RESET}`);
    return;
  }
  for (const finding of drift.findings) {
    const tag =
      finding.kind === "content"
        ? "drift"
        : finding.kind === "missing"
          ? "missing"
          : finding.kind === "deprecated"
            ? "deprecated"
            : "orphan";
    lines.push(`  ${RED}x [${tag}] ${finding.path}${RESET}`);
    lines.push(`    ${DIM}${finding.message}${RESET}`);
  }
  const staleAgents = new Set<string>();
  for (const finding of drift.findings) {
    if (finding.kind !== "deprecated") continue;
    const agent = pathToAgentLabel(finding.path);
    if (agent !== null) staleAgents.add(agent);
  }
  if (staleAgents.size > 0) {
    const agentList = [...staleAgents].sort().join(" / ");
    lines.push(
      `  ${DIM}Multi-agent drift: run \`${PINNED_GOAT_FLOW_INVOCATION} install . --agent <agent>\` for each stale agent (${agentList}).${RESET}`,
    );
  }
}

// === JSON renderer ===

/**
 * Render an audit report as indented JSON, the output of `audit --format json` that scripts parse.
 *
 * @param report - the report to print; the caller has already removed detail fields the user did not ask for
 * @returns the whole report as two-space-indented JSON text with no trailing newline
 */
export function renderAuditJson(report: AuditReport): string {
  return JSON.stringify(report, null, 2);
}

// === Markdown renderer ===

/** Spell a scope status the way the Markdown report shows it: PASS, WARNING or FAIL. */
function mdScopeStatus(status: "pass" | "warning" | "fail"): string {
  if (status === "warning") return "WARNING";
  return status === "pass" ? "PASS" : "FAIL";
}

/** Render one audit scope in markdown. */
function renderMdScope(name: string, scope: AuditScope): string {
  const lines: string[] = [];
  lines.push(`### ${name}: ${mdScopeStatus(scope.status)}`);
  for (const [key, value] of Object.entries(scope.summary)) {
    lines.push(`- **${key}**: ${value}`);
  }
  for (const failure of scope.failures) {
    lines.push(`- :x: **${failure.check}**: ${failure.message}`);
    if (failure.howToFix) {
      lines.push(`  - *Fix:* ${failure.howToFix}`);
    }
  }
  return lines.join("\n");
}

/**
 * Render effective hook links and repairs in the Markdown summary users paste into reviews.
 * The heading leads with the ineffective count because that is the number a reviewer acts on, and it says status is offline so nobody reads it as
 * proof the hooks ran.
 *
 * @param hookCoverage - hook coverage report to render
 * @param lines - output lines appended to in place
 */
function renderMdHookCoverage(
  hookCoverage: AuditHookCoverageReport,
  lines: string[],
): void {
  lines.push("");
  // Unjudged coverage says why, rather than printing a zero count that reads as a pass.
  if (hookCoverage.skipped !== undefined) {
    lines.push(`## Effective Hook Coverage: SKIP (${hookCoverage.skipped})`);
    return;
  }
  lines.push(
    `## Effective Hook Coverage: ${mdScopeStatus(hookCoverage.status)} (${hookCoverageCountsText(hookCoverage.summary)}; offline status only)`,
  );
  lines.push("");
  // Every selected agent receives its own status so provider gaps never inherit another runner's evidence.
  for (const hook of hookCoverage.hooks) {
    // The audit filter decides which agent rows belong in this Markdown result.
    for (const agentId of hookCoverage.selectedAgents) {
      const agentState = hook.agents[agentId];
      const display = hookCoverageRowDisplay(agentState);
      lines.push(
        `- **${hook.id}/${agentId}: ${agentState.effectiveState.severity.toUpperCase()}** - ${display.label}`,
      );
      // Non-effective states retain their registry-owned or mismatch-specific repair wording.
      if (agentState.effectiveState.status !== "effective") {
        lines.push(`  - ${display.summary}`);
        // Provider evidence gaps have no local command, while setup drift has an exact sync or verify command.
        if (agentState.repairCommand !== null) {
          lines.push(`  - *Next:* \`${agentState.repairCommand}\``);
        }
      }
    }
  }
}

/**
 * Render harness concerns in markdown.
 *
 * Markdown preserves the same stable concern order and summary contract as the terminal renderer because PR comments and terminal output need
 * comparable failure/recommendation ordering.
 */
function renderMdHarnessConcerns(report: AuditReport, lines: string[]): void {
  if (!report.concerns || !report.scopes.harness) {
    // A requested harness can be withheld only when the project is newer than this CLI, so the tip would be wrong.
    lines.push(
      report.harness
        ? "> Harness checks skipped: this CLI is older than the project's goat-flow release."
        : "> Tip: Run with --harness for AI harness completeness checks across 5 concerns.",
    );
    lines.push("");
    return;
  }
  lines.push("");
  lines.push(
    `## AI Harness Completeness: ${mdScopeStatus(report.scopes.harness.status)}`,
  );
  lines.push("");
  for (const key of Object.keys(report.concerns) as AuditConcernKey[]) {
    const concern = report.concerns[key];
    lines.push(`### ${CONCERN_LABELS[key]}: ${mdScopeStatus(concern.status)}`);
    for (const finding of concern.findings) {
      lines.push(`- ${finding}`);
    }
    for (const limit of concern.limits) {
      lines.push(`- *Limit:* ${limit}`);
    }
    for (let i = 0; i < concern.recommendations.length; i++) {
      lines.push(`- *Recommendation:* ${concern.recommendations[i]}`);
      if (concern.howToFix[i]) {
        lines.push(`  - *Fix:* ${concern.howToFix[i]}`);
      }
    }
    lines.push("");
  }
}

/**
 * Render drift findings in markdown using stable finding-kind labels.
 *
 * The `[kind] path - message` shape is the public markdown contract for drift
 * reports, matching the data model without exposing terminal-only repair hints.
 */
function renderMdDrift(drift: DriftReport, lines: string[]): void {
  lines.push("");
  lines.push(
    `## Skill Template Drift: ${mdScopeStatus(drift.status)} (${drift.checked} comparison(s))`,
  );
  if (drift.findings.length === 0) {
    lines.push("");
    lines.push("No drift detected.");
  } else {
    for (const finding of drift.findings) {
      lines.push(
        `- :x: **[${finding.kind}]** \`${finding.path}\` - ${finding.message}`,
      );
    }
  }
  lines.push("");
}

/**
 * Render content-check findings in markdown using stable severity/rule labels.
 *
 * The location and suggestion shape is a public contract with content-quality
 * consumers, so markdown keeps the same diagnostic fields as terminal output.
 */
function renderMdContent(content: ContentReport, lines: string[]): void {
  lines.push("");
  lines.push(
    `## Cold-Path Content Lint: ${mdScopeStatus(content.status)} (${content.warnings} warning(s), ${content.infos} info, ${content.filesScanned} file(s) scanned)`,
  );
  if (content.coverage) {
    lines.push("", "**Coverage:**");
    for (const scanner of content.coverage.scanners) {
      lines.push(`- ${scanner}`);
    }
    lines.push("", `**Limit:** ${content.coverage.limitation}`);
  }
  if (content.findings.length === 0) {
    lines.push("");
    lines.push("No content issues detected.");
  } else {
    for (const finding of content.findings) {
      const loc =
        finding.line !== undefined
          ? `${finding.path}:${finding.line}`
          : finding.path;
      lines.push(
        `- :x: **${finding.severity.toUpperCase()} [${finding.rule}]** \`${loc}\` - ${finding.message}`,
      );
      if (finding.suggestion) lines.push(`  - *Fix:* ${finding.suggestion}`);
    }
  }
  lines.push("");
}

/**
 * Render the full audit report in markdown.
 *
 * @param report - Audit report produced by `runAudit` or `runAuditBatch`.
 * @returns Markdown suitable for PR comments and copied audit summaries.
 */
export function renderAuditMarkdown(report: AuditReport): string {
  const lines: string[] = [];
  lines.push(`# GOAT Flow Audit: ${report.target}`);
  lines.push("");
  lines.push(`**Result: ${mdScopeStatus(report.status)}**`);
  lines.push("");
  lines.push(renderMdScope("GOAT Flow Setup", report.scopes.setup));
  lines.push("");
  lines.push(renderMdScope("Agent Setup", report.scopes.agent));
  renderMdHookCoverage(report.hookCoverage, lines);
  renderMdHarnessConcerns(report, lines);
  if (report.drift) renderMdDrift(report.drift, lines);
  if (report.content) renderMdContent(report.content, lines);
  return lines.join("\n");
}
