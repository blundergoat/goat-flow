/**
 * Renders `goat-flow stats` output in whichever form the user asked for: text, JSON, or markdown.
 *
 * Text is the default a person reads in a terminal; JSON and markdown exist for CI jobs and pasting into a pull request.
 *
 * The same report object feeds all three, so a number shown in the terminal and one posted to a PR can never disagree.
 */
import type {
  BucketSection,
  DecisionsSection,
  StatsCheckReport,
  StatsReport,
} from "./stats.js";
import type {
  GraduationCandidate,
  LearningLoopEntryFact,
  LearningLoopEntryKind,
} from "../types.js";

const BAND_LABEL: Record<string, string> = {
  fresh: "fresh",
  aging: "aging",
  stale: "stale",
  unknown: "unknown",
};

const TRIGGER_PHASES = ["READ", "SCOPE", "ACT", "VERIFY"] as const;

/** Summarize preventive retrieval phases for one memory kind without hiding malformed values. */
function triggerPhaseSummary(
  entries: LearningLoopEntryFact[],
  kind: LearningLoopEntryKind,
): string {
  const matchingEntries = entries.filter((entry) => entry.kind === kind);
  const phaseCounts = TRIGGER_PHASES.map((phase) => ({
    phase,
    count: matchingEntries.filter((entry) => entry.triggerPhase === phase)
      .length,
  }));
  const untaggedCount = matchingEntries.filter(
    (entry) => entry.triggerPhase === null,
  ).length;
  const recognizedCount = phaseCounts.reduce(
    (total, phaseCount) => total + phaseCount.count,
    0,
  );
  const invalidCount = matchingEntries.length - recognizedCount - untaggedCount;
  return [
    ...phaseCounts.map(({ phase, count }) => `${phase} ${count}`),
    `untagged ${untaggedCount}`,
    ...(invalidCount > 0 ? [`invalid ${invalidCount}`] : []),
  ].join(", ");
}

/** Use `-` for unknown ages so text and Markdown renderers share the same missing-age marker. */
function formatDays(days: number | null): string {
  return days === null ? "-" : `${days}d`;
}

/** Pad a string on the right to the target width. */
function padRight(text: string, width: number): string {
  return text.length >= width ? text : text + " ".repeat(width - text.length);
}

/** Render one learning-loop bucket section with fixed-width rows for scan-friendly terminal output. */
function renderSectionText(
  name: string,
  section: BucketSection,
  learningLoopEntries: LearningLoopEntryFact[],
  entryKind: "footgun" | "lesson",
): string {
  if (!section.exists) {
    return `${name} (${section.path}) - directory missing\n`;
  }

  const header = `${name} (${section.path}) - ${section.buckets.length} bucket(s), ${section.totalEntries} entrie(s)`;
  const summary = `  Freshness: ${section.bands.fresh} fresh, ${section.bands.aging} aging, ${section.bands.stale} stale, ${section.bands.unknown} unknown | Refs: ${section.totalStaleRefs} stale, ${section.totalInvalidLineRefs} invalid-line`;
  const triggerPhases = `  Trigger phases: ${triggerPhaseSummary(learningLoopEntries, entryKind)}`;
  if (section.buckets.length === 0) {
    return [header, summary, triggerPhases, ""].join("\n");
  }

  const nameWidth = Math.max(
    8,
    ...section.buckets.map((b) => basename(b.path).length),
  );
  const lines = section.buckets.map((bucket) => {
    const display = basename(bucket.path);
    const last = bucket.lastReviewed ?? "-";
    const days = formatDays(bucket.freshnessDays);
    const band = BAND_LABEL[bucket.freshnessBand] ?? bucket.freshnessBand;
    const refs = `${bucket.staleRefs.length}s/${bucket.invalidLineRefs.length}i`;
    return `  ${padRight(display, nameWidth)}  last=${last}  age=${padRight(days, 6)}  band=${padRight(band, 7)}  entries=${bucket.entryCount}  refs=${refs}`;
  });
  return [header, summary, triggerPhases, ...lines, ""].join("\n");
}

/** Preserve the report-wide rank order and every candidate before excluding guarded rows from display; equal ranks keep a stable order. */
function graduationEntries(report: StatsReport): Array<{
  bucketPath: string;
  candidate: GraduationCandidate;
}> {
  return [report.footguns, report.lessons]
    .flatMap((section) =>
      section.buckets.flatMap((bucket) =>
        bucket.graduationCandidates.map((candidate) => ({
          bucketPath: bucket.path,
          candidate,
        })),
      ),
    )
    .sort(
      (left, right) => (left.candidate.rank ?? 0) - (right.candidate.rank ?? 0),
    );
}

/** Format one candidate with its impact and effective incident evidence. */
function graduationRows(
  entries: ReturnType<typeof graduationEntries>,
): string[] {
  return entries.map(({ bucketPath, candidate }) => {
    const incidentNoun =
      candidate.incidentCount === 1 ? "incident" : "incidents";
    const divergenceDetails = candidate.hasIncidentCountDivergence
      ? `; declared ${candidate.declaredIncidentCount}, ${candidate.recurrenceCount} recurrence labels`
      : "";
    return `[${candidate.severity ?? "UNCLASSIFIED"}] ${basename(bucketPath)} :: ${candidate.title} (${candidate.incidentCount} ${incidentNoun}${divergenceDetails})`;
  });
}

/** Keep guarded rows out of the action list while accounting for every candidate. */
function graduationView(report: StatsReport): {
  rows: string[];
  guarded: number;
  remaining: number;
  unclassified: number;
} {
  const entries = graduationEntries(report);
  const unguarded = entries.filter(
    ({ candidate }) => candidate.enforcedBy === null,
  );
  return {
    rows: graduationRows(unguarded.slice(0, 10)),
    guarded: entries.length - unguarded.length,
    remaining: Math.max(0, unguarded.length - 10),
    unclassified: entries.filter(({ candidate }) => candidate.severity === null)
      .length,
  };
}

/** Render one report-wide graduation block only when candidates exist. */
function renderGraduationText(report: StatsReport): string[] {
  if (
    report.footguns.totalGraduationCandidates +
      report.lessons.totalGraduationCandidates ===
    0
  )
    return [];
  const view = graduationView(report);
  return [
    `Graduation candidates: ${view.rows.length} shown, ${view.remaining} more unguarded, ${view.guarded} guarded, ${view.unclassified} need classification`,
    ...view.rows.map((row) => `    - ${row}`),
  ];
}

/** Return the last segment of a slash-delimited path. */
function basename(path: string): string {
  const idx = path.lastIndexOf("/");
  return idx === -1 ? path : path.slice(idx + 1);
}

/**
 * Render the stats report as human-readable terminal text.
 *
 * @param report Learning-loop stats payload from `buildStatsReport`.
 * @returns Text format optimized for local inspection, not a stable machine contract.
 */
export function renderStatsText(report: StatsReport): string {
  const graduation = renderGraduationText(report);
  return (
    renderSectionText(
      "Footguns",
      report.footguns,
      report.learningLoopEntries,
      "footgun",
    ) +
    "\n" +
    renderSectionText(
      "Lessons",
      report.lessons,
      report.learningLoopEntries,
      "lesson",
    ) +
    (graduation.length > 0 ? "\n" + graduation.join("\n") + "\n" : "") +
    (report.decisions ? "\n" + renderDecisionsText(report.decisions) : "")
  );
}

/**
 * Render the stats report as JSON.
 *
 * @param report Learning-loop stats payload from `buildStatsReport`.
 * @returns Pretty JSON; the object shape is the CI/API contract, not the text renderer.
 */
export function renderStatsJson(report: StatsReport): string {
  return JSON.stringify(report, null, 2);
}

/**
 * Render the stats report as Markdown for PR comments and release notes.
 *
 * @param report Learning-loop stats payload from `buildStatsReport`.
 * @returns Markdown summary that preserves the same section ordering as text output.
 */
export function renderStatsMarkdown(report: StatsReport): string {
  const sections = [
    markdownSection(
      "Footguns",
      report.footguns,
      report.learningLoopEntries,
      "footgun",
    ),
    markdownSection(
      "Lessons",
      report.lessons,
      report.learningLoopEntries,
      "lesson",
    ),
    ...(report.footguns.totalGraduationCandidates +
      report.lessons.totalGraduationCandidates >
    0
      ? [markdownGraduation(report)]
      : []),
    ...(report.decisions ? [markdownDecisions(report.decisions)] : []),
  ];
  return ["# Learning-loop stats", "", ...sections].join("\n");
}

/** Render ADR warnings in the compact text format used beside footguns and lessons. */
function renderDecisionsText(section: DecisionsSection): string {
  if (!section.exists) {
    return `Decisions (${section.path}) - directory missing\n`;
  }
  const adrCount = section.files.filter((file) =>
    /^ADR-\d{3}-[a-z0-9-]+\.md$/.test(file.filename),
  ).length;
  const header = `Decisions (${section.path}) - ${adrCount} ADR file(s), ${section.warnings.length} warning(s)`;
  if (section.warnings.length === 0) return `${header}\n`;
  return [
    header,
    ...section.warnings.map(
      (warning) => `  - [${warning.rule}] ${warning.message}`,
    ),
    "",
  ].join("\n");
}

/** Render ADR warnings and counts as a Markdown section while preserving warning rule ids. */
function markdownDecisions(section: DecisionsSection): string {
  if (!section.exists) {
    return `## Decisions\n\n_Directory missing: \`${section.path}\`_\n`;
  }
  const adrCount = section.files.filter((file) =>
    /^ADR-\d{3}-[a-z0-9-]+\.md$/.test(file.filename),
  ).length;
  const lines = [
    `## Decisions`,
    ``,
    `- Path: \`${section.path}\``,
    `- ADR files: ${adrCount}`,
    `- Warnings: ${section.warnings.length}`,
    ``,
  ];
  if (section.warnings.length > 0) {
    lines.push(
      ...section.warnings.map(
        (warning) => `- [${warning.rule}] ${warning.message}`,
      ),
      ``,
    );
  }
  return lines.join("\n");
}

/** Build the markdown section. */
function markdownSection(
  name: string,
  section: BucketSection,
  learningLoopEntries: LearningLoopEntryFact[],
  entryKind: "footgun" | "lesson",
): string {
  if (!section.exists) {
    return `## ${name}\n\n_Directory missing: \`${section.path}\`_\n`;
  }
  const head = [
    `## ${name}`,
    ``,
    `- Path: \`${section.path}\``,
    `- Entries: ${section.totalEntries}`,
    `- Freshness: ${section.bands.fresh} fresh / ${section.bands.aging} aging / ${section.bands.stale} stale / ${section.bands.unknown} unknown`,
    `- Refs: ${section.totalStaleRefs} stale, ${section.totalInvalidLineRefs} invalid-line`,
    `- Trigger phases: ${triggerPhaseSummary(learningLoopEntries, entryKind)}`,
    ``,
  ];
  if (section.buckets.length === 0) return head.join("\n");
  const rows = section.buckets.map(
    (bucket) =>
      `| ${basename(bucket.path)} | ${bucket.lastReviewed ?? "-"} | ${formatDays(bucket.freshnessDays)} | ${bucket.freshnessBand} | ${bucket.entryCount} | ${bucket.staleRefs.length} | ${bucket.invalidLineRefs.length} |`,
  );
  return [
    ...head,
    `| File | last_reviewed | age | band | entries | stale refs | invalid-line refs |`,
    `| --- | --- | --- | --- | ---: | ---: | ---: |`,
    ...rows,
    ``,
  ].join("\n");
}

/** Render the same report-wide action list and counts in Markdown. */
function markdownGraduation(report: StatsReport): string {
  const view = graduationView(report);
  return [
    `## Graduation candidates`,
    ``,
    `${view.rows.length} shown, ${view.remaining} more unguarded, ${view.guarded} guarded, ${view.unclassified} need classification.`,
    ``,
    ...view.rows.map((row) => `- ${row}`),
    ``,
  ].join("\n");
}

/**
 * Render a `--check` verdict as text suitable for CI logs.
 *
 * @param check Pass/fail report produced by `checkStats`.
 * @returns Stable text with findings before warnings and remediation hints on frontmatter failures.
 */
export function renderStatsCheckText(check: StatsCheckReport): string {
  if (check.status === "pass") return renderStatsCheckPass(check);
  return renderStatsCheckFailure(check);
}

/** Pluralize count labels in `--check` summaries without pulling in a formatter dependency. */
function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

/** Append warning counts only when a passing or failing check actually has advisory warnings. */
function warningSuffix(check: StatsCheckReport): string {
  return check.warnings.length > 0
    ? ` (${plural(check.warnings.length, "warning")})`
    : "";
}

/** Render a passing check, including warning details because warnings affect review attention. */
function renderStatsCheckPass(check: StatsCheckReport): string {
  if (check.warnings.length === 0) return "stats --check: PASS\n";
  return [
    `stats --check: PASS${warningSuffix(check)}`,
    ...check.warnings.map((w) => `  - [${w.rule}] ${w.message}`),
    "",
  ].join("\n");
}

/**
 * Render a failing check with actionable findings first and advisory warnings second.
 *
 * The text output contract gives users one repair for missing or invalid review dates, even when one date produces several findings.
 */
function renderStatsCheckFailure(check: StatsCheckReport): string {
  const lines = [
    `stats --check: FAIL (${plural(check.findings.length, "finding")}${check.warnings.length > 0 ? `, ${plural(check.warnings.length, "warning")}` : ""})`,
  ];
  for (const finding of check.findings) {
    lines.push(`  - [${finding.rule}] ${finding.message}`);
  }
  for (const w of check.warnings) {
    lines.push(`  - [${w.rule}] ${w.message}`);
  }
  const hasFrontmatterFindings = check.findings.some(
    (f) =>
      f.rule === "missing-last-reviewed" || f.rule === "invalid-last-reviewed",
  );
  if (hasFrontmatterFindings) {
    lines.push(
      "  Fix: Review each affected bucket, then add or correct `last_reviewed: YYYY-MM-DD` in its YAML frontmatter using the review date.",
    );
  }
  return lines.join("\n") + "\n";
}
