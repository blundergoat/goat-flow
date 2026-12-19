/**
 * Compare saved scanner reports and say what each lead's history shows.
 *
 * Every report that lists a lead contributes a sighting, including an undated import.
 * Only a later, complete scan with comparable coverage can support `not-reported`. Confirming a fix still requires review.
 */
import { canonicalDigest, type ScanMode } from "./contract.js";
import {
  loadSavedReports,
  type ReviewStatus,
  type SavedLead,
  type SavedReport,
} from "./saved-reports.js";

const COMPARISON_SCHEMA = "goat-flow.security-comparison.v1";
// A rename of a whole folder can give every old lead the same long list of destinations.
const MOVE_SAMPLE_SIZE = 5;
const MOVE_OUTPUT_BYTES = 8 * 1024 * 1024;
const NOTE =
  "Reports are compared as saved. A lead that a later scan does not list is not proof of a fix: confirm the change in code and with a test.";

/** What the saved reports show about one lead. `not-reported` is given only after a later equivalent scan, and never means fixed. */
type Presence =
  "reported" | "not-reported" | "possibly-moved" | "ambiguous" | "not-compared";

/**
 * One report's record of a lead, with the review it carried at that time.
 * Invariant: `findingId` is set only for a verified finding.
 */
interface Sighting {
  report: string;
  status: ReviewStatus;
  findingId: string | null;
}

/** The conclusion for one lead and the reason a person can check. */
interface Judgement {
  presence: Presence;
  reason: string;
  /** A bounded sample of new paths, or commits for a history lead. The reason reports any omissions. */
  movedTo: string[];
}

/**
 * One lead across every saved report.
 * Invariant: `sightings` keeps each earlier review, so a later scan never removes a verified finding or a refutation from view.
 */
interface ComparedLead extends Judgement {
  id: string;
  scanner: string;
  mode: ScanMode;
  rule: string;
  path: string;
  commit: string | undefined;
  /** Lines from the latest dated sighting, falling back to the last sighting in file name order if all are undated. */
  startLine: number | null;
  endLine: number | null;
  ambiguous: boolean;
  sightings: Sighting[];
}

/**
 * One report as the comparison used it.
 * Invariant: a report with a `limitation` can still show that a lead is present, but never that one is gone.
 */
interface ReportSummary {
  file: string;
  scanner: string;
  mode: ScanMode;
  version: string | null;
  scope: string[];
  state: string;
  scannedAt: string | null;
  revision: string | null;
  leads: number;
  /** Reason this scan cannot help establish an omission, or null when its settings can be compared with another complete scan. */
  limitation: string | null;
}

/**
 * Machine-readable result of `security compare`.
 * Invariant: every Markdown file except the README appears in `reports` or `skipped`, so nothing is left out silently.
 */
interface SecurityComparison {
  schemaVersion: typeof COMPARISON_SCHEMA;
  note: string;
  reports: ReportSummary[];
  skipped: Array<{ file: string; reason: string }>;
  leads: ComparedLead[];
}

/**
 * One lead together with the report that holds it.
 * Invariant: lists of entries follow scan time, with undated reports last.
 */
interface Entry {
  report: SavedReport;
  lead: SavedLead;
}

/**
 * Every saved report, oldest first, with the work each usable one did.
 * Invariant: only reports with comparable coverage get a work digest. Other reports can still add sightings.
 */
interface History {
  reports: readonly SavedReport[];
  workDigests: ReadonlyMap<SavedReport, string>;
  /** Cache the destinations for each earlier report and the latest comparable scan used with it. */
  moves: Map<
    SavedReport,
    { newest: SavedReport; places: Map<string, string[]> }
  >;
  /** Shared by all leads in this comparison. Exhaustion shortens suggestions but leaves sightings intact. */
  remainingMoveBytes: number;
}

/** Order text the same way on every machine, whatever its language settings. */
function byText(left: string, right: string): number {
  // A tie lets the caller use the next detail, such as the report name, to keep the comparison order stable.
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/** Put dated reports first, oldest to newest, then undated ones; names settle a tie. */
function byScanTime(left: SavedReport, right: SavedReport): number {
  // Imports without a scan time still appear in the history, after all dated reports.
  const undated =
    Number(left.scannedAt === null) - Number(right.scannedAt === null);
  return (
    undated ||
    byText(left.scannedAt ?? "", right.scannedAt ?? "") ||
    byText(left.file, right.file)
  );
}

/** A complete Semgrep result accounts for every file in a nonempty selection. */
function semgrepCoverageProblem(report: SavedReport): string | null {
  // A missing lead could be in a file Semgrep skipped, even when the scan produced usable matches elsewhere.
  if (report.unscannedFiles !== null && report.unscannedFiles > 0)
    return "Some selected files were not scanned.";
  // Unknown counts cannot establish that Semgrep covered the full selection.
  return report.mode === "files" &&
    report.scannedFiles === report.selectedFiles &&
    report.unscannedFiles === 0
    ? null
    : "The report does not account for every selected file.";
}

/** Only Semgrep reports which files it read. For Gitleaks, unknown counts are expected even after a complete scan. */
function coverageLimitation(report: SavedReport): string | null {
  const { selectedFiles, scannedFiles, unscannedFiles } = report;
  // Different paths can share the same redacted display name, including in reports written by earlier versions.
  if (report.scope.some((path) => path.includes("[REDACTED:")))
    return "The scope contains a redacted path, so the selections cannot be compared.";
  // For a files scan, reviewers need both the requested scope and the size of the selection.
  if (
    report.mode === "files" &&
    (report.scope.length === 0 || selectedFiles === null)
  )
    return "The report does not identify the selected files.";
  // Semgrep lists the files it read, so reviewers can check whether any selected files were missed.
  if (report.scanner === "semgrep") return semgrepCoverageProblem(report);
  // Gitleaks cannot supply read counts, and a history run has no file selection to count.
  if (
    scannedFiles !== null ||
    unscannedFiles !== null ||
    (report.mode === "history" && selectedFiles !== null)
  )
    return "The file counts do not match the Gitleaks scan mode.";
  // The counts fit the scan mode. Approval and scan details still need to match before comparing omissions.
  return null;
}

/** Explain why a report can show a lead but cannot establish its omission. Null means it qualifies for comparison. */
function limitationOf(report: SavedReport): string | null {
  // An imported lead can be reviewed even though the scan cannot be placed in time.
  if (report.origin === "imported")
    return "An import has no scan time, scope or digests.";
  // Without an approved run and trusted rules, a missing match tells the reviewer too little.
  if (report.provenance !== "AUTHORIZED-PREVIEW")
    return "goat-flow could not vouch for this scan's approval or rules.";
  // A partial list can preserve sightings but cannot rule out a match.
  if (report.state !== "complete") return "The scan did not complete.";
  // An empty selection can make an unchanged lead appear to have disappeared.
  if (report.selectedFiles === 0 || report.scannedFiles === 0)
    return "The scan read no files.";
  // A rejected entry could be the very lead the reviewer is looking for.
  if (report.droppedEntries !== 0) return "Some scanner entries were dropped.";
  const coverageProblem = coverageLimitation(report);
  // Give the reviewer the specific coverage problem before checking whether the scan settings match.
  if (coverageProblem) return coverageProblem;
  const identity = [
    report.scannedAt,
    report.version,
    report.previewDigest,
    report.snapshotDigest,
    report.rulesDigest,
    report.limitsDigest,
  ];
  // Without a date or a record of what ran, the report cannot establish a later omission.
  return identity.includes(null)
    ? "The report does not record when or how the scan ran."
    : null;
}

/**
 * Group scans by the settings that determine what they check. Repeating a scope or changing its order leaves the selection unchanged.
 * Invariant: the source digest and revision stay out of this key so a code change can be compared with the previous scan.
 */
function scanSettingsDigest(report: SavedReport): string {
  return canonicalDigest([
    report.scanner,
    report.version,
    report.mode,
    [...new Set(report.scope)].sort(),
    report.rulesDigest,
    report.limitsDigest,
  ]);
}

/** Pair the newest comparable scan after the last sighting with the most recent equivalent scan that listed the lead. */
function equivalentPair(
  entries: readonly Entry[],
  later: readonly SavedReport[],
  workDigests: History["workDigests"],
): { earlier: SavedReport; newest: SavedReport } | null {
  const earlierByWork = new Map<string, SavedReport>();
  // Sightings arrive oldest first, so each set of settings keeps its most recent comparable scan.
  for (const { report } of entries) {
    const work = workDigests.get(report);
    // Reports with limited coverage still show in the history but cannot serve as the earlier scan.
    if (work !== undefined) earlierByWork.set(work, report);
  }
  // Search newest first so a more recent comparable run takes precedence.
  for (const newest of [...later].reverse()) {
    // A run without comparable settings cannot take the place of an approved earlier scan.
    const earlier = earlierByWork.get(workDigests.get(newest) ?? "");
    // A match lets the reviewer compare results across code changes without mixing scan settings.
    if (earlier !== undefined) return { earlier, newest };
  }
  // Without a comparable pair, a missing match stays open.
  return null;
}

/** Group file matches by rule so a rename can cross paths. History matches also need the same path to suggest a rewritten commit. */
function moveGroupKey(mode: ScanMode, lead: SavedLead): string {
  return mode === "history" ? `${lead.rule}\0${lead.path}` : lead.rule;
}

/**
 * Index the paths or commits that first appear in the later report.
 * Invariant: a destination counts once even when several matches in that report share an identity.
 */
function indexMoves(
  earlier: SavedReport,
  newest: SavedReport,
): Map<string, string[]> {
  const seenLeadIds = new Set(earlier.leads.map((candidate) => candidate.id));
  const groups = new Map<string, string[]>();
  for (const candidate of newest.leads) {
    const place = newest.mode === "history" ? candidate.commit : candidate.path;
    // Ignore earlier identities and duplicates in this scan. A history match also needs a commit to suggest.
    if (place === undefined || seenLeadIds.has(candidate.id)) continue;
    seenLeadIds.add(candidate.id);
    const key = moveGroupKey(newest.mode, candidate);
    const places = groups.get(key) ?? [];
    places.push(place);
    groups.set(key, places);
  }
  for (const places of groups.values()) places.sort();
  return groups;
}

/**
 * Return null when there is no candidate move. A move can still have an empty destination list if earlier leads used the byte budget.
 * The reason gives the full count whenever the displayed list is shorter.
 */
function possibleMove(
  history: History,
  lead: SavedLead,
  earlier: SavedReport,
  newest: SavedReport,
): Judgement | null {
  let index = history.moves.get(earlier);
  if (index?.newest !== newest) {
    index = { newest, places: indexMoves(earlier, newest) };
    history.moves.set(earlier, index);
  }
  const places = index.places.get(moveGroupKey(newest.mode, lead));
  if (!places) return null;
  const movedTo: string[] = [];
  for (const place of places) {
    // Allow for the indentation, comma and newline in the CLI's pretty-printed JSON.
    const bytes = Buffer.byteLength(JSON.stringify(place)) + 12;
    if (
      movedTo.length === MOVE_SAMPLE_SIZE ||
      bytes > history.remainingMoveBytes
    )
      break;
    history.remainingMoveBytes -= bytes;
    movedTo.push(place);
  }
  const detail =
    movedTo.length < places.length
      ? ` Showing ${movedTo.length} of ${places.length} possible destinations.`
      : "";
  return {
    presence: "possibly-moved",
    reason: `${newest.file} does not list it here, but lists the same rule in a new place.${detail}`,
    movedTo,
  };
}

/** Decide what one equivalent later scan shows about a lead it does not list. */
function judgeAbsence(
  history: History,
  entries: readonly Entry[],
  lead: SavedLead,
  pair: { earlier: SavedReport; newest: SavedReport },
): Judgement {
  const { earlier, newest } = pair;
  // When multiple matches share an ID, comparison cannot track the fate of any one of them.
  if (entries.some((entry) => entry.lead.ambiguous))
    return {
      presence: "ambiguous",
      reason:
        "Several matches share this identity, so no scan can show which one is gone.",
      movedTo: [],
    };
  // A file that was renamed out of scope, or grew past the size limit, also makes its leads disappear.
  if ((newest.selectedFiles ?? 0) < (earlier.selectedFiles ?? 0))
    return {
      presence: "not-compared",
      reason: `${newest.file} read fewer files than ${earlier.file}, so this file may have left the scan.`,
      movedTo: [],
    };
  const move = possibleMove(history, lead, earlier, newest);
  if (move) return move;
  // Matching settings establish an omission only. They cannot confirm that anyone fixed the underlying issue.
  return {
    presence: "not-reported",
    reason:
      `${newest.file} used the same scan settings later and does not list it.` +
      (newest.mode === "files"
        ? " File counts cannot confirm that the later scan included this path."
        : ""),
    movedTo: [],
  };
}

/** Judge one lead from every report that lists it and every later scan of the same kind. */
function judge(
  entries: readonly Entry[],
  lead: SavedLead,
  history: History,
): Judgement {
  /** Leave the lead open and say why. */
  const open = (presence: Presence, reason: string): Judgement => ({
    presence,
    reason,
    movedTo: [],
  });
  // Even a partial scan can place a sighting after the last complete scan.
  const sightingTimes = entries.flatMap(
    (entry) => entry.report.scannedAt ?? [],
  );
  const lastSeen = sightingTimes.at(-1);
  // When every sighting is undated, reviewers cannot tell which scan came later.
  if (lastSeen === undefined)
    return open("not-compared", "Only reports without a scan time list it.");
  const firstReport = entries[0]?.report;
  // A scan of files cannot supersede history evidence, even if the same program ran later.
  const later = history.reports.filter(
    (report) =>
      report.scanner === firstReport?.scanner &&
      report.mode === firstReport.mode &&
      report.scannedAt !== null &&
      report.scannedAt > lastSeen,
  );
  // If this is still the most recent evidence, keep the lead listed as reported.
  if (later.length === 0)
    return open("reported", "No later scan of this kind is saved.");
  // An undated sighting could postdate even the newest scan, so the comparison must leave this lead open.
  if (sightingTimes.length < entries.length)
    return open("not-compared", "A report without a scan time also lists it.");
  const pair = equivalentPair(entries, later, history.workDigests);
  // For example, a narrower scope on the next run may leave no comparable scan.
  if (pair === null)
    return open(
      "not-compared",
      "No later scan did the same work: the scope, version, rules or limits differ, or it did not finish.",
    );
  return judgeAbsence(history, entries, lead, pair);
}

/** Describe one lead from all of its entries, which are in scan order. */
function describeLead(
  entries: readonly Entry[],
  newest: Entry,
  history: History,
): ComparedLead {
  const { lead, report } = newest;
  return {
    id: lead.id,
    scanner: report.scanner,
    mode: report.mode,
    rule: lead.rule,
    path: lead.path,
    commit: lead.commit,
    startLine: lead.startLine,
    endLine: lead.endLine,
    ambiguous: entries.some((entry) => entry.lead.ambiguous),
    ...judge(entries, lead, history),
    sightings: entries.map((entry) => ({
      report: entry.report.file,
      status: entry.lead.status,
      findingId: entry.lead.findingId,
    })),
  };
}

/**
 * Compare every saved scanner report in one project.
 * Invariant: this reads files only, and keeps nothing between calls.
 *
 * @param projectRoot - real path of the selected project
 * @returns reports, skipped files with reasons and one entry per lead. All three lists are empty when there is no report folder.
 * @throws {Error} when the report folder is linked or holds too many files
 */
export function compareSavedReports(projectRoot: string): SecurityComparison {
  const { reports, skipped } = loadSavedReports(projectRoot);
  reports.sort(byScanTime);
  // Compute the settings digest once per comparable report. All reports still contribute sightings below.
  const workDigests = new Map(
    reports
      .filter((report) => limitationOf(report) === null)
      .map((report) => [report, scanSettingsDigest(report)]),
  );
  const history: History = {
    reports,
    workDigests,
    moves: new Map(),
    remainingMoveBytes: MOVE_OUTPUT_BYTES,
  };
  const entriesById = new Map<string, Entry[]>();
  // Retain sightings from incomplete runs and imports even when those reports cannot establish an omission.
  for (const report of reports) {
    // Each match keeps its review, including conflicting judgements about the same lead.
    for (const lead of report.leads) {
      const entries = entriesById.get(lead.id);
      // A new sighting extends the history without replacing a previous finding or refutation.
      if (entries) entries.push({ report, lead });
      else entriesById.set(lead.id, [{ report, lead }]);
    }
  }
  const leads = [...entriesById.values()].flatMap((entries) => {
    // Undated reports sort last for display. Keep them from displacing a known scan time when choosing line numbers.
    const newest =
      entries.filter((entry) => entry.report.scannedAt !== null).at(-1) ??
      entries.at(-1);
    // Without a sighting there is no location or review history to show for this lead.
    return newest === undefined ? [] : [describeLead(entries, newest, history)];
  });
  // For the same path and rule, reviewers see leads without a commit before those tied to a revision.
  leads.sort(
    (left, right) =>
      byText(left.path, right.path) ||
      byText(left.rule, right.rule) ||
      byText(left.commit ?? "", right.commit ?? ""),
  );
  return {
    schemaVersion: COMPARISON_SCHEMA,
    note: NOTE,
    reports: reports.map((report) => ({
      file: report.file,
      scanner: report.scanner,
      mode: report.mode,
      version: report.version,
      scope: report.scope,
      state: report.state,
      scannedAt: report.scannedAt,
      revision: report.revision,
      leads: report.leads.length,
      limitation: limitationOf(report),
    })),
    skipped,
    leads,
  };
}
