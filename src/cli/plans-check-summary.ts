/**
 * Builds the report lines `plans check` prints above its `warning:` and `error:` lines, so the plan author can see how the plan is going.
 *
 * The checkers answer "is anything wrong"; this file answers "what is running, what can start next, and how are the estimates landing".
 * Example: the author ran `plans check --max-active 2 <plan-dir>` to pick the next milestone and read its `ready:` and `waiting:` lines.
 *
 * - Slots and readiness: one `active:` row per running milestone, then one `ready:` or `waiting:` line per unstarted milestone.
 * - Effort rows: one line per milestone with an estimate or recorded time, plus the `plan:` mix total and any `excluded:` minutes.
 * - Calibration: estimate-to-Actual ratios and work-unit rates need at least three eligible finished milestones.
 * - Coverage and plan-total lines describe smaller cohorts with their sample counts; they do not establish estimator bias.
 * - Advice: `timing:` reminders for executing milestones with a missing or paused clock, and `advised rates:` from project history.
 */
import {
  countAgentWorkUnits,
  sumFixedProofMinutes,
  deriveForecastRangeFromBasis,
  isNumericActual,
  type PlanEffortActual,
  type PlanEffortSplit,
} from "./plans-effort.js";
import type { PlanExportRecord } from "./plans-export.js";
import {
  closedReceiptSeconds,
  hasInvalidReceipt,
  renderRecordedBudget,
} from "./plans-budget.js";
import {
  isMilestoneIdShared,
  readActiveMilestones,
  readDeclaredLane,
  readDependencyGraph,
  readSlotHolders,
  readStatusIssue,
  type DependencyGraph,
  type MilestoneIdentity,
  type SlotHolder,
} from "./plans-check-structure.js";
import { DEFAULT_FORECAST_BAND_QUANTILES } from "./config/config-vocabulary.js";
import type { ForecastBandQuantiles } from "./config/types.js";
import { UNSAFE_SINGLE_LINE_CHARACTER } from "./terminal-safe-text.js";

/** Characters in a milestone's text that could recolour, split or reorder the report line it is printed on. */
const UNSAFE_REPORT_CHARACTERS = new RegExp(
  UNSAFE_SINGLE_LINE_CHARACTER.source,
  "gu",
);

/** Plan-level effort-mix target percentages from goat-plan's estimation guidance. */
const MIX_TARGET: PlanEffortSplit = { product: 70, proof: 20, other: 10 };

// Drift beyond 15 percentage points prints the `advisory:` line; the margin keeps one small proof-heavy milestone from flagging a healthy plan.
// Sustained imbalance still crosses it; retune this limit once real Actual data accumulates.
const MIX_TOLERANCE_POINTS = 15;

/** Effort categories reported in plan summaries. */
const CATEGORIES = ["product", "proof", "other"] as const;

/** Terminal statuses whose estimates stay visible on their own rows but leave the plan total the author steers by. */
const EXCLUDED_FROM_TOTAL_STATUSES = new Set([
  "abandoned",
  "superseded",
  "deferred",
]);

/**
 * Decide whether a milestone's estimate belongs in the plan total.
 *
 * @param record - parsed milestone; a missing status counts as live work
 * @returns true when the milestone is abandoned, superseded or deferred and therefore excluded
 */
function isExcludedFromTotal(record: PlanExportRecord): boolean {
  return EXCLUDED_FROM_TOTAL_STATUSES.has(record.status.trim().toLowerCase());
}

/**
 * Render `(18 product / 5 proof / 2 other)`-style split text for report lines.
 *
 * @param split - minutes per category; zeros render literally so gaps stay visible
 * @returns the parenthesised split text
 */
function renderSplit(split: PlanEffortSplit): string {
  return `(${split.product} product / ${split.proof} proof / ${split.other} other)`;
}

/**
 * Clean the owner's explanation for the report line it shares with other fields.
 * Example: the owner pasted coloured terminal output, and its escape codes must not run in the reader's terminal.
 *
 * @param explanation - author text already redacted for secrets
 * @returns the text with each unsafe character as a space; empty when nothing readable remains
 */
function renderExplanation(explanation: string): string {
  return explanation.replace(UNSAFE_REPORT_CHARACTERS, " ").trim();
}

/** Keep the owner's explanation next to the comparison, including missed work or idle spans. */
function renderMilestoneActual(actual: PlanEffortActual | undefined): string {
  // A milestone without an Actual shows its estimate alone.
  if (!actual) return "";
  const explanation = renderExplanation(actual.reason);
  const reason = explanation ? ` - ${explanation}` : "";
  // For an incomplete or unavailable Actual, display the owner's explanation in place of a duration.
  if (!isNumericActual(actual)) return ` | actual: ${actual.state}${reason}`;
  const split = actual.split ? ` ${renderSplit(actual.split)}` : "";
  return ` | actual: ${actual.state} ~${actual.totalMinutes} min${split}${reason}`;
}

/**
 * Build one stdout report line for a milestone that declared effort data or recorded time.
 * Gives the plan author a per-milestone estimate/actual overview at a glance.
 *
 * @param record - parsed milestone; one with neither an estimate nor a Timing Receipt produces no line
 * @param invalidMeasured - the reported Actual failed the checker's reconciliation
 * @returns the line, or null when the milestone has no effort or time to show
 */
export function renderMilestoneLine(
  record: PlanExportRecord,
  invalidMeasured = false,
): string | null {
  // A terminal row says why its minutes are missing from the plan total instead of silently dropping out.
  const exclusionText = isExcludedFromTotal(record)
    ? ` | ${record.status.trim().toLowerCase()} - excluded from the plan total`
    : "";
  // Without an estimate only recorded time is worth a row, so an ordinary legacy milestone stays off the report.
  if (!record.effort) {
    return record.timingReceipt
      ? `${record.sourceFile}: ${renderMilestoneBudget(record, undefined)}${exclusionText}`
      : null;
  }

  // Echo the split only when the author declared one.
  const splitText = record.effort.split
    ? ` ${renderSplit(record.effort.split)}`
    : "";
  const range = record.effort.forecastRange;
  const rangeText = range
    ? ` | forecast range: ${range.lowMinutes}-${range.highMinutes} min`
    : "";
  const actualText = invalidMeasured
    ? " | actual: measured claim failed validation"
    : renderMilestoneActual(record.effort.actual);
  const budget = renderMilestoneBudget(record, record.effort.totalMinutes);
  return `${record.sourceFile}: ${budget}${splitText}${rangeText}${actualText}${exclusionText}`;
}

/** Show the issued estimate, or that there is none, even when a clock is missing or invalid. */
function renderMilestoneBudget(
  record: PlanExportRecord,
  estimate: number | undefined,
): string {
  const budget = estimate === undefined ? "no estimate" : `~${estimate} min`;
  // Keep the issued estimate visible when a damaged receipt prevents a timing comparison.
  if (hasInvalidReceipt(record.warnings))
    return `${budget} (invalid timing receipt)`;
  // Closed spans can show progress against budget even before the owner finalizes the receipt.
  if (record.timingReceipt)
    return renderRecordedBudget(estimate, record.timingReceipt);
  return budget;
}

/**
 * Prompt the owner at a plan check while the next authorized work can still be timed prospectively.
 * @param records - milestones from the checked plan
 * @returns an advisory for each executing milestone with a missing or paused clock
 */
export function renderTimingAdvice(records: PlanExportRecord[]): string[] {
  const lines: string[] = [];
  // Each executing milestone can have its own clock and reminder.
  for (const record of records) {
    // Only advise a start when the milestone has a budget, an active status and a readable timing state.
    if (
      !record.effort ||
      !["in-progress", "testing-gate"].includes(
        record.status.trim().toLowerCase(),
      ) ||
      readStatusIssue(record) ||
      hasInvalidReceipt(record.warnings)
    )
      continue;
    const clock = record.timingReceipt?.state ?? "missing";
    // An active, finalized or incomplete clock does not receive the missing-or-paused reminder.
    if (clock !== "missing" && clock !== "paused") continue;
    lines.push(
      `timing: ${record.sourceFile} - clock ${clock}. Before the next authorized task read, the owner runs plans time start <milestone-file> --category <product|proof|other>.`,
    );
  }
  return lines;
}

/**
 * Print one `active:` row per milestone holding a slot; above cap one, add its lane and the `plan: N active milestones (cap N)` line.
 * Example: the author ran `plans check --max-active 2 <plan-dir>` to see which lanes are busy before starting another milestone.
 *
 * @param records - all parsed milestones; inactive ones and those with an unreadable Status contribute no active row
 * @param maxActive - resolved positive safe integer cap; at one, rows name no lane and no cap total follows
 * @returns active rows and any cap total; empty at cap one when nothing is active. An invalid Lane shows as `lane: <invalid>`
 */
export function renderActivePlanSummary(
  records: PlanExportRecord[],
  maxActive: number,
): string[] {
  // With two competing Status lines the readiness lines say `status invalid`, so a row calling the same milestone active would contradict them.
  const active = readActiveMilestones(
    records.filter((record) => readStatusIssue(record) === null),
  );
  // With one slot there are no lanes to tell apart, and a waiting line already says when the cap is full.
  if (maxActive === 1) {
    return active.map(
      (milestone) => `active: ${milestone.id} (${milestone.status})`,
    );
  }
  return [
    ...active.map(
      (milestone) =>
        `active: ${milestone.id} (${milestone.status}) | lane: ${milestone.lane ?? "<invalid>"}`,
    ),
    `plan: ${active.length} active milestones (cap ${maxActive})`,
  ];
}

/** Statuses that get a readiness line: not-started work and blocked work that cannot continue; active, finished and dropped work gets none. */
const UNSTARTED_STATUSES = new Set(["not-started", "blocked"]);

/**
 * Render milestones that hold or may hold a slot as `M18 (in-progress), M04 (status invalid), M19 (in-progress, lane invalid)`.
 *
 * @param holders - milestones named in one lane or cap clause
 * @param maxActive - resolved cap; an invalid lane is named only above one, where lanes gate work
 * @returns comma-joined IDs, each with its Status or the unreadable fields that make its slot uncertain
 */
function renderHolders(holders: SlotHolder[], maxActive: number): string {
  return holders
    .map((holder) => {
      const details = [
        holder.statusIssue === null
          ? holder.status
          : `status ${holder.statusIssue}`,
      ];
      // An unreadable lane could be any lane, which explains why this holder blocks a lane it does not appear to name.
      if (maxActive > 1 && holder.lane === null) details.push("lane invalid");
      return `${holder.id} (${details.join(", ")})`;
    })
    .join(", ");
}

/**
 * Name the milestone's own Status and ID problems, so a blocked milestone or one whose ID another file shares never reads ready.
 *
 * @param identity - unstarted milestone with one valid Status
 * @param graph - plan graph that knows which milestone numbers several files claim
 * @returns `status blocked` with any recorded reason, and `ID duplicated`; empty when neither applies
 */
function listOwnFieldBlockers(
  identity: MilestoneIdentity,
  graph: DependencyGraph,
): string[] {
  const clauses: string[] = [];
  // Blocked work waits on whatever its Status reason records, even when its prerequisites are done.
  if (identity.record.status.trim().toLowerCase() === "blocked") {
    const reason = renderExplanation(identity.record.statusReason);
    clauses.push(reason ? `status blocked: ${reason}` : "status blocked");
  }
  // Two files with one number cannot both be the milestone the author starts next.
  if (isMilestoneIdShared(graph, identity.id)) clauses.push("ID duplicated");
  return clauses;
}

/**
 * Describe one prerequisite that is not known to be complete.
 *
 * @param dependency - ID from the waiting milestone's `Depends on` list, other than its own
 * @param graph - plan graph; an ID outside the plan reads `missing` and already has its own strict error
 * @returns `M21 (not-started)`-style text, or null when exactly one file has the ID and its one valid Status is `complete`
 */
function describeUnmetPrerequisite(
  dependency: string,
  graph: DependencyGraph,
): string | null {
  // With two files behind one ID, either could be the prerequisite, so neither file's Status settles it.
  if (isMilestoneIdShared(graph, dependency)) {
    return `${dependency} (ID duplicated)`;
  }
  const dependencyRecord = graph.byId.get(dependency)?.record;
  // No file in the plan carries this ID, so it reads as missing until the author fixes the `Depends on` entry or adds the file.
  if (!dependencyRecord) return `${dependency} (missing)`;
  const statusIssue = readStatusIssue(dependencyRecord);
  // An unreadable Status might hide unfinished work, so the prerequisite does not count as done.
  if (statusIssue !== null) return `${dependency} (status ${statusIssue})`;
  const status = dependencyRecord.status.trim().toLowerCase();
  // Only a `complete` prerequisite releases the wait; work still in progress or in testing keeps the milestone waiting.
  return status === "complete" ? null : `${dependency} (${status})`;
}

/**
 * Explain which dependency field or unfinished prerequisites keep a milestone waiting.
 *
 * @param identity - milestone whose `Depends on` list is read
 * @param graph - plan graph used to resolve each prerequisite
 * @returns waiting clauses with prerequisites in declared order; empty when the field is valid and every prerequisite is complete
 */
function listDependencyBlockers(
  identity: MilestoneIdentity,
  graph: DependencyGraph,
): string[] {
  // A missing or invalid `Depends on` field could hide any prerequisite, so the milestone waits until the author fixes it.
  if (identity.dependencyIssue !== null) {
    return [
      identity.dependencyIssue === "missing"
        ? "dependencies missing"
        : "dependency list invalid",
    ];
  }
  const unmet: string[] = [];
  // Every prerequisite not known to be complete joins one `needs ...` clause, in the order the author listed them.
  for (const dependency of identity.dependencies) {
    // Waiting on itself can never be satisfied, even if the field parsed successfully.
    const unmetText =
      dependency === identity.id
        ? `${dependency} (itself)`
        : describeUnmetPrerequisite(dependency, graph);
    // A complete prerequisite adds nothing, so a milestone whose prerequisites are all done gets no `needs` clause.
    if (unmetText !== null) unmet.push(unmetText);
  }
  return unmet.length > 0 ? [`needs ${unmet.join(", ")}`] : [];
}

/**
 * Name the slot holders that could share a milestone's lane above cap one; a holder with an unreadable lane could be in any lane.
 *
 * @param lane - waiting milestone's lane; null means its own Lane field is invalid, so no lane can be checked
 * @param others - slot holders other than the waiting milestone
 * @param maxActive - resolved cap above one
 * @returns `lane invalid`, `lane go occupied by ...` or `lane go may be occupied by ...`; empty when no holder could share the lane
 */
function listLaneBlockers(
  lane: string | null,
  others: SlotHolder[],
  maxActive: number,
): string[] {
  // Without a readable Lane of its own, the milestone cannot be matched to a free lane, so it waits for the author to fix the field.
  if (lane === null) return ["lane invalid"];
  const sharing = others.filter(
    (holder) => holder.lane === lane || holder.lane === null,
  );
  // No holder is in this lane or could be, so the lane does not hold the milestone back.
  if (sharing.length === 0) return [];
  // Only known active work in this exact lane occupies it for certain; every other holder only might.
  const isOccupied = sharing.some(
    (holder) => holder.statusIssue === null && holder.lane === lane,
  );
  const verb = isOccupied ? "occupied" : "may be occupied";
  return [`lane ${lane} ${verb} by ${renderHolders(sharing, maxActive)}`];
}

/**
 * Name the slot holders that fill, or could fill, the active cap.
 *
 * @param others - slot holders other than the waiting milestone
 * @param maxActive - resolved active cap
 * @returns `cap N full: ...` when known active work reaches the cap, `cap N may be full: ...` when counting unreadable Status values does
 */
function listCapBlockers(others: SlotHolder[], maxActive: number): string[] {
  const active = others.filter((holder) => holder.statusIssue === null);
  // A full cap holds every unstarted milestone until something finishes, whatever its prerequisites say.
  if (active.length >= maxActive) {
    return [`cap ${maxActive} full: ${renderHolders(active, maxActive)}`];
  }
  // Each unreadable Status might be active work, so counting it as active is the worst case the author could be in.
  if (others.length >= maxActive) {
    return [
      `cap ${maxActive} may be full: ${renderHolders(others, maxActive)}`,
    ];
  }
  return [];
}

/**
 * Tell the author which unstarted milestones can start now and what blocks the rest, so picking the next one needs no file reading.
 *
 * - Prints at every cap because cap one is the usual case; lanes are named only above cap one, where they affect eligibility.
 * - Every `ready:` line comes before the `waiting:` lines, so the author sees what can start before what cannot.
 * - A line reads `ready:` only when no correction of an unreadable Status, lane, ID or dependency field could make the milestone wait.
 * - The lines report eligibility only: choosing the next milestone stays a human decision, and a `ready:` line grants no writer ownership.
 *
 * @param records - every parsed milestone in file order; only those with one valid `not-started` or `blocked` Status get a line
 * @param maxActive - resolved active cap; once the active count reaches it, every waiting line names the occupants
 * @returns one `ready:` or `waiting:` line per such milestone, in file order within each group; empty when the plan has none
 */
export function renderReadinessSummary(
  records: PlanExportRecord[],
  maxActive: number,
): string[] {
  const graph = readDependencyGraph(records, []);
  const holders = readSlotHolders(graph.identities);
  const ready: string[] = [];
  const waiting: string[] = [];
  // Each unstarted milestone gets one line: `ready:` when nothing blocks it, otherwise `waiting:` with every blocker at once so all can be fixed.
  for (const identity of graph.identities) {
    const status = identity.record.status.trim().toLowerCase();
    // Active, finished and dropped work is not waiting to start, and an unreadable Status is not known to be unstarted; others still see it.
    if (
      readStatusIssue(identity.record) !== null ||
      !UNSTARTED_STATUSES.has(status)
    ) {
      continue;
    }
    const lane = readDeclaredLane(identity.record);
    const others = holders.filter(
      (holder) => holder.sourceFile !== identity.record.sourceFile,
    );
    const clauses = [
      ...listOwnFieldBlockers(identity, graph),
      ...listDependencyBlockers(identity, graph),
      ...(maxActive > 1 ? listLaneBlockers(lane, others, maxActive) : []),
      ...listCapBlockers(others, maxActive),
    ];
    // Above cap one a ready milestone always has a readable lane, because an invalid one adds a waiting clause.
    const laneText = maxActive > 1 ? ` | lane ${lane}` : "";
    if (clauses.length === 0) ready.push(`ready: ${identity.id}${laneText}`);
    else waiting.push(`waiting: ${identity.id} | ${clauses.join("; ")}`);
  }
  return [...ready, ...waiting];
}

/**
 * Sum every live milestone's split into plan-level per-category totals.
 * Feeds the `plan:` line the author uses to judge the overall mix.
 *
 * @param records - every parsed milestone; one without a split, or one abandoned, superseded or deferred, adds nothing
 * @returns minute totals; all zeros means no live milestone declared a split, so no `plan:` line prints
 */
function sumPlanSplits(records: PlanExportRecord[]): PlanEffortSplit {
  const totals: PlanEffortSplit = { product: 0, proof: 0, other: 0 };

  // Fold each estimate-carrying milestone into the plan-wide picture.
  for (const record of records) {
    // Milestones without a split (legacy or headline-only) cannot shape the mix.
    if (!record.effort?.split) continue;
    // Abandoned, superseded and deferred work is reported on its own line so the total describes what the plan still owes.
    if (isExcludedFromTotal(record)) continue;
    // Each category adds to its own plan-wide total, which the `plan:` line turns into the mix percentages.
    for (const category of CATEGORIES) {
      totals[category] += record.effort.split[category];
    }
  }
  return totals;
}

/**
 * Print the `plan:` line with total minutes and product/proof/other mix, an `advisory:` line when the mix drifts, then any `excluded:` line.
 *
 * The advisory never fails the check: 70/20/10 is a prior to reason against, and a spike-heavy plan may be right to drift with a stated reason.
 * Example: a plan whose splits are mostly proof minutes gets the advisory, prompting the author to look for duplicated proof.
 *
 * @param records - every parsed milestone; only declared splits on live milestones shape the mix
 * @returns summary lines; empty means no milestone declared a split, and `plans check` then skips the calibration block too
 */
export function renderPlanSummary(records: PlanExportRecord[]): string[] {
  const totals = sumPlanSplits(records);
  const totalMinutes = totals.product + totals.proof + totals.other;
  const excludedLines = renderExcludedSummary(records);

  // Without any live splits there is no mix to summarise; excluded rows may still explain where the estimate went.
  if (totalMinutes === 0) return excludedLines;

  // Convert minutes to the percentage mix the author compares against 70/20/10.
  const percentages = CATEGORIES.map((category) =>
    Math.round((totals[category] / totalMinutes) * 100),
  );
  const [productShare = 0, proofShare = 0, otherShare = 0] = percentages;
  const lines = [
    `plan: ${totalMinutes} min estimated - mix ${productShare}% product / ${proofShare}% proof / ${otherShare}% other (rough guide ~70/20/10)`,
  ];

  // Outside tolerance the author gets a review prompt, never forced ratio compliance.
  const hasDrifted = CATEGORIES.some(
    (category, index) =>
      Math.abs((percentages[index] ?? 0) - MIX_TARGET[category]) >
      MIX_TOLERANCE_POINTS,
  );
  // Only a mix outside the tolerance prints the `advisory:` line; a mix within it stays quiet.
  if (hasDrifted) {
    lines.push(
      "advisory: plan mix drifts more than 15 percentage points from the rough ~70/20/10 guide - check for duplicated proof or missing verification; keep and explain the mix when task risk warrants it",
    );
  }
  lines.push(...excludedLines);
  return lines;
}

/**
 * Print the `excluded:` line for estimates that left the plan total because their milestones are abandoned, superseded or deferred.
 * The author sees exactly which files carry those minutes, so the total never looks like it silently shrank.
 *
 * @param records - every parsed milestone; only abandoned, superseded or deferred ones with an estimate are listed
 * @returns one line naming every excluded milestone with its status and minutes; empty means nothing is excluded
 */
function renderExcludedSummary(records: PlanExportRecord[]): string[] {
  const excludedRecords = records.filter(
    (record) => record.effort !== undefined && isExcludedFromTotal(record),
  );
  // No excluded rows means the plan total already describes every estimate.
  if (excludedRecords.length === 0) return [];
  const excludedMinutes = excludedRecords.reduce(
    (sum, record) => sum + (record.effort?.totalMinutes ?? 0),
    0,
  );
  const excludedRows = excludedRecords
    .map(
      (record) =>
        `${record.sourceFile} ${record.status.trim().toLowerCase()} ${record.effort?.totalMinutes ?? 0}`,
    )
    .join(", ");
  return [
    `excluded: ${excludedMinutes} min in ${excludedRecords.length} abandoned, superseded or deferred milestone${excludedRecords.length === 1 ? "" : "s"} - ${excludedRows}`,
  ];
}
/** Minimum number of eligible finished milestones for reporting local calibration rates. */
const MINIMUM_CALIBRATION_SAMPLES = 3;

/** One milestone's measured-versus-estimated outcome, expressed as a raw-seconds ratio. */
interface CalibrationSample {
  sourceFile: string;
  ratio: number;
  measuredSeconds: number;
  estimatedMinutes: number;
}

/** One receipt-backed outcome normalized by the plan's countable agent work units. */
interface WorkUnitCalibrationSample {
  sourceFile: string;
  measuredSeconds: number;
  agentWorkUnits: number;
  minutesPerUnit: number;
}

/** An exclusion retains the reason that the author sees beside the affected pool. */
type CalibrationDisposition<T> =
  { sample: T; reason?: never } | { sample?: never; reason: string };

/**
 * Decide whether a finished milestone's receipt can calibrate estimates, or give the reason its `calibration exclusion:` line prints.
 *
 * Both pools need a human-ratified `complete` Status and a receipt-backed `measured` Actual.
 * Anything pending, retrospective, unavailable or incomplete stays out; raw positive seconds keep short receipts even when they display as 0 min.
 *
 * @param record - candidate milestone; missing effort or receipt summary excludes it from both pools
 * @returns the sample or one factual exclusion reason shared by both pools
 */
function readCalibrationDisposition(
  record: PlanExportRecord,
): CalibrationDisposition<CalibrationSample> {
  const effort = record.effort;

  // Raw seconds are the authority; the rounded Actual minutes would compound rounding.
  const summary = record.timingReceipt?.summary;
  // Only human-ratified finished work has a final duration; unfinished milestones are only counted in the `calibration eligibility:` line.
  if (record.status.trim().toLowerCase() !== "complete") {
    return { reason: "status is not complete" };
  }
  // Without an estimate there is nothing for the measured time to be compared against.
  if (!effort) return { reason: "missing effort estimate" };
  // Only a `measured` Actual is receipt-backed; retrospective, unavailable and incomplete ones cannot move calibration.
  if (effort.actual?.state !== "measured") {
    return { reason: "Actual is not measured" };
  }
  // A `measured` Actual whose timing receipt has no summary leaves no raw seconds to trust.
  if (!summary) return { reason: "missing receipt summary" };

  // A zero-minute estimate has no ratio to report, so it contributes nothing.
  if (effort.totalMinutes <= 0) return { reason: "estimate is not positive" };

  // Same-second receipts provide no positive elapsed time for calibration.
  if (summary.totalSeconds <= 0) {
    return { reason: "raw receipt seconds are not positive" };
  }
  return {
    sample: {
      sourceFile: record.sourceFile,
      ratio: summary.totalSeconds / (effort.totalMinutes * 60),
      measuredSeconds: summary.totalSeconds,
      estimatedMinutes: effort.totalMinutes,
    },
  };
}

/** Reuse the decision behind the `calibration exclusion:` lines, so the calibration numbers never count a milestone the report excluded. */
function readCalibrationSample(
  record: PlanExportRecord,
): CalibrationSample | undefined {
  return readCalibrationDisposition(record).sample;
}

/**
 * Select the milestones whose Actual may legitimately calibrate a forecast.
 *
 * @param records - every parsed milestone in the plan directory
 * @returns one sample per eligible milestone, in source order
 */
function collectCalibrationSamples(
  records: PlanExportRecord[],
): CalibrationSample[] {
  return records
    .map(readCalibrationSample)
    .filter((sample): sample is CalibrationSample => sample !== undefined);
}

/** One eligible receipt compared with the forecast range its author recorded. */
interface BandCoverageSample {
  measuredMinutes: number;
  lowMinutes: number;
  highMinutes: number;
  widthRatio: number;
}

/** Reuse calibration eligibility, adding only the stored range needed for coverage. */
function readBandCoverageSample(
  record: PlanExportRecord,
): BandCoverageSample | undefined {
  const sample = readCalibrationSample(record);
  const range = record.effort?.forecastRange;
  // An ineligible milestone, or one whose author recorded no forecast range, cannot be scored for band coverage.
  if (!sample || !range) return undefined;
  return {
    measuredMinutes: sample.measuredSeconds / 60,
    lowMinutes: range.lowMinutes,
    highMinutes: range.highMinutes,
    widthRatio: range.highMinutes / range.lowMinutes,
  };
}

/**
 * Print the `band coverage:` line: how many measured milestones landed inside, below or above the forecast range their author recorded.
 * Raw receipt minutes on either endpoint must count as inside; an empty cohort shows `n/a`, and the line never promises future coverage.
 *
 * @param records - parsed milestones whose stored ranges remain unchanged
 * @returns one advisory line with the scoreable count, observed coverage and median high/low width
 */
function renderBandCoverageSummary(records: PlanExportRecord[]): string {
  const samples = records
    .map(readBandCoverageSample)
    .filter((sample): sample is BandCoverageSample => sample !== undefined);
  const below = samples.filter((s) => s.measuredMinutes < s.lowMinutes).length;
  const above = samples.filter((s) => s.measuredMinutes > s.highMinutes).length;
  const inside = samples.length - below - above;
  // Before any milestone can be scored the author sees `n/a`, not a misleading 0%.
  const percentage =
    samples.length === 0
      ? "n/a"
      : `${((inside / samples.length) * 100).toFixed(1)}%`;
  const medianWidth = medianRatio(
    samples.map((s) => s.widthRatio).sort((a, b) => a - b),
  );
  // Zero lower bounds are valid legacy ranges and have unbounded multiplicative width.
  const width =
    samples.length === 0
      ? "n/a"
      : Number.isFinite(medianWidth)
        ? renderRatio(medianWidth)
        : "unbounded";
  return `band coverage: ${inside} of ${samples.length} inside (${percentage}) - ${below} below, ${above} above; median width ${width}`;
}

/** Print the `plan total:` line: summed measured minutes over summed estimates for the same eligible milestones, with or without forecast ranges. */
function renderPlanTotalSummary(samples: CalibrationSample[]): string {
  // With no eligible measured milestone yet there is no ratio, so the author sees `unavailable` and the zero count.
  if (samples.length === 0) return "plan total: unavailable over 0 measured";
  const actualMinutes =
    samples.reduce((sum, sample) => sum + sample.measuredSeconds, 0) / 60;
  const forecastMinutes = samples.reduce(
    (sum, sample) => sum + sample.estimatedMinutes,
    0,
  );
  return `plan total: ${actualMinutes.toFixed(2)}/${forecastMinutes} = ${renderRatio(actualMinutes / forecastMinutes)} over ${samples.length} measured`;
}

/** Report closed time in completed milestones without a measured Actual, including incomplete receipts without summaries. */
function renderUnmeasuredTimingSuffix(records: PlanExportRecord[]): string {
  let seconds = 0;
  let count = 0;
  // A completed milestone may have usable closed spans even when its Actual is unmeasured.
  for (const record of records) {
    // Measured totals are counted separately, and pending milestones have yet to be accepted.
    if (
      record.status.trim().toLowerCase() !== "complete" ||
      record.effort?.actual?.state === "measured"
    )
      continue;
    const closedSeconds = validClosedSeconds(record);
    // Count a milestone toward partial coverage only when it contributes recorded time.
    if (closedSeconds > 0) {
      count += 1;
      seconds += closedSeconds;
    }
  }
  // Omit the partial subtotal when no finished milestone contributes closed seconds.
  if (count === 0) return "";
  const noun = count === 1 ? "milestone" : "milestones";
  return `; ${(seconds / 60).toFixed(2)} recorded min in ${count} unmeasured ${noun}`;
}

/** Exclude clock evidence the receipt parser could not verify from the partial subtotal. */
function validClosedSeconds(record: PlanExportRecord): number {
  return hasInvalidReceipt(record.warnings)
    ? 0
    : (closedReceiptSeconds(record.timingReceipt) ?? 0);
}

/** Count the agent-owned units on a milestone's checklist today; missing plan/admin time contributes no unit. */
function countRecordAgentWorkUnits(record: PlanExportRecord): number {
  return countAgentWorkUnits([
    ...record.tasks,
    ...record.testingGateItems,
    ...record.midProofItems,
    record.planAdminEstimate ?? {},
  ]);
}

/** A finished checklist can differ from its issued count after items are added, removed or split. */
function renderUnitGrowthSummary(records: PlanExportRecord[]): string[] {
  const count = records.filter(
    (record) =>
      record.status.trim().toLowerCase() === "complete" &&
      record.effort?.forecastBasis !== undefined &&
      record.effort.forecastBasis.agentWorkUnits !==
        countRecordAgentWorkUnits(record),
  ).length;
  // A matching work-unit count needs no change note in the calibration report.
  if (count === 0) return [];
  const description =
    count === 1
      ? "1 finished milestone counts differently from its forecast basis"
      : `${count} finished milestones count differently from their forecast bases`;
  return [`unit growth: ${description} (direction unknown)`];
}

/**
 * Turn one eligible receipt into a minutes-per-unit rate, or give the reason the `calibration exclusion:` line shows for the work-unit pool.
 *
 * @param record - completed milestone; absent or stale basis means no unit evidence
 * @returns a minutes-per-unit sample or the common/basis-specific exclusion reason
 */
function readWorkUnitCalibrationDisposition(
  record: PlanExportRecord,
): CalibrationDisposition<WorkUnitCalibrationSample> {
  const calibration = readCalibrationDisposition(record);
  const forecastBasis = record.effort?.forecastBasis;

  // Both a receipt-backed Actual and a parsed basis are required to compare like with like.
  if (!calibration.sample) return { reason: calibration.reason };
  // A fixed-duration check contributes to total effort, but its minutes cannot establish an ordinary work-unit rate.
  if (
    sumFixedProofMinutes([
      ...record.testingGateItems,
      ...record.midProofItems,
    ]) > 0 ||
    record.warnings.some((warning) =>
      warning.includes("fixed proof estimate not parseable"),
    )
  ) {
    return {
      reason:
        "fixed proof time cannot be separated from ordinary work in the receipt",
    };
  }
  // Without the original unit count, the checker cannot calculate minutes per unit.
  if (!forecastBasis) return { reason: "missing countable forecast basis" };

  const countedAgentWorkUnits = countRecordAgentWorkUnits(record);

  // A stale declared count cannot become evidence for the next user's forecast.
  if (countedAgentWorkUnits !== forecastBasis.agentWorkUnits) {
    return {
      reason: `forecast basis declares ${forecastBasis.agentWorkUnits} units; current count is ${countedAgentWorkUnits}`,
    };
  }

  return {
    sample: {
      sourceFile: record.sourceFile,
      measuredSeconds: calibration.sample.measuredSeconds,
      agentWorkUnits: countedAgentWorkUnits,
      minutesPerUnit:
        calibration.sample.measuredSeconds / 60 / countedAgentWorkUnits,
    },
  };
}

/** Return one milestone's work-unit sample; a basis-only exclusion here never removes the same receipt from estimate-ratio history. */
function readWorkUnitCalibrationSample(
  record: PlanExportRecord,
): WorkUnitCalibrationSample | undefined {
  return readWorkUnitCalibrationDisposition(record).sample;
}

/**
 * Print the `calibration eligibility:`, `calibration exclusion:` and `calibration note:` lines that explain which finished milestones count.
 * Plans with no `complete` milestone print none of these, so early plans are not flooded with exclusions.
 */
function renderCalibrationEligibility(
  records: PlanExportRecord[],
  invalidMeasured: ReadonlySet<string>,
): string[] {
  const completed = records.filter(
    (record) => record.status.trim().toLowerCase() === "complete",
  );
  // No finished milestone means there is no history to explain yet.
  if (completed.length === 0) return [];
  const lines: string[] = [];
  const nonCompleteCount = records.length - completed.length;
  // One summary line covers every unfinished milestone instead of an exclusion line each.
  if (nonCompleteCount > 0) {
    lines.push(
      `calibration eligibility: ${nonCompleteCount} non-complete milestones excluded from both pools`,
    );
  }
  // A finished milestone gets a line only when a pool excludes it or its receipt displays as 0 min.
  for (const record of completed) {
    const calibration = invalidMeasured.has(record.sourceFile)
      ? { reason: "measured Actual and receipt do not reconcile" }
      : readCalibrationDisposition(record);
    // Failing the shared rules removes it from both pools, so the work-unit check is not run.
    if (!calibration.sample) {
      lines.push(
        `calibration exclusion: ${record.sourceFile} - both pools: ${calibration.reason}`,
      );
      continue;
    }
    const workUnit = readWorkUnitCalibrationDisposition(record);
    // The receipt still calibrates estimate ratios; only its unit-count basis is unusable.
    if (!workUnit.sample) {
      lines.push(
        `calibration exclusion: ${record.sourceFile} - work-unit pool only: ${workUnit.reason}; estimate-ratio eligible`,
      );
    }
    // Rounding a positive receipt to zero changes its display, not its admission or provenance.
    if (Math.round(calibration.sample.measuredSeconds / 60) === 0) {
      lines.push(
        `calibration note: ${record.sourceFile} - ${calibration.sample.measuredSeconds}s raw rounds to 0 min; estimate-ratio eligible; work-unit ${workUnit.sample ? "eligible" : "excluded"}`,
      );
    }
  }
  return lines;
}

/** Select completed milestones whose receipts have a matching countable basis. */
function collectWorkUnitCalibrationSamples(
  records: PlanExportRecord[],
): WorkUnitCalibrationSample[] {
  // Only receipt-backed milestones with a matching basis can guide the next user's forecast.
  return records
    .map(readWorkUnitCalibrationSample)
    .filter(
      (sample): sample is WorkUnitCalibrationSample => sample !== undefined,
    );
}

/** Middle value of a sorted ratio list, averaging the pair when the count is even. */
function medianRatio(sortedRatios: number[]): number {
  const middle = Math.floor(sortedRatios.length / 2);
  // An odd count has one middle ratio; an even count falls through and averages the two middle ratios.
  if (sortedRatios.length % 2 === 1) return sortedRatios[middle] ?? 0;
  return ((sortedRatios[middle - 1] ?? 0) + (sortedRatios[middle] ?? 0)) / 2;
}

/**
 * Interpolate at index (n - 1) * p in an ascending rate sample.
 * This convention keeps the reported endpoints deterministic, including small samples.
 *
 * @param sortedRates - ascending measured rates; empty returns zero, one sample returns itself
 * @param quantile - fraction from zero to one, including the observed endpoints
 * @returns the interpolated rate before rounding to the published two-decimal precision
 */
export function interpolatedQuantile(
  sortedRates: readonly number[],
  quantile: number,
): number {
  const position = (sortedRates.length - 1) * quantile;
  const lowerIndex = Math.floor(position);
  const lower = sortedRates[lowerIndex] ?? 0;
  const upper = sortedRates[Math.ceil(position)] ?? lower;
  return lower + (upper - lower) * (position - lowerIndex);
}

/** Format a ratio the way the report shows it, so comparisons stay eyeball-able. */
function renderRatio(ratio: number): string {
  return `${ratio.toFixed(2)}x`;
}

/** Format a per-unit rate at the precision authors copy into `Forecast basis:`. */
function renderMinutesPerUnit(minutesPerUnit: number): string {
  return minutesPerUnit.toFixed(2);
}

/** Local low, median, and high rates derived from completed receipt evidence. */
interface LocalWorkUnitRates {
  lowMinutesPerUnit: number;
  likelyMinutesPerUnit: number;
  highMinutesPerUnit: number;
}

/** Turn eligible receipts into the low, likely and high min/unit rates used for the next forecast; sorting first keeps those values stable. */
function readLocalWorkUnitRates(
  workUnitSamples: WorkUnitCalibrationSample[],
  quantiles: ForecastBandQuantiles,
): LocalWorkUnitRates {
  // Interpolated endpoints reduce sensitivity to isolated extremes without removing samples.
  const sortedRates = workUnitSamples
    .map((workUnitSample) => workUnitSample.minutesPerUnit)
    .sort((leftRate, rightRate) => leftRate - rightRate);
  return {
    lowMinutesPerUnit: interpolatedQuantile(sortedRates, quantiles[0] / 100),
    likelyMinutesPerUnit: medianRatio(sortedRates),
    highMinutesPerUnit: interpolatedQuantile(sortedRates, quantiles[1] / 100),
  };
}

/**
 * Print the `work-unit calibration:` line and, with `--verbose`, one `work-unit sample:` line per eligible receipt.
 * Below the minimum sample count the first line says `uncalibrated` and gives no rates.
 *
 * @param records - every milestone in the plan directory; empty yields uncalibrated
 * @param quantiles - selected historical percentiles; the median and rounding rules stay fixed
 * @param isVerbose - true lists each receipt behind the rates
 * @returns unit evidence; these lines never mutate files or fail the check
 */
function renderWorkUnitCalibrationSummary(
  records: PlanExportRecord[],
  quantiles: ForecastBandQuantiles,
  isVerbose: boolean,
): string[] {
  const workUnitSamples = collectWorkUnitCalibrationSamples(records);
  // Each sample line lets the author verify the summary from raw seconds and unit count.
  const sampleLines = (isVerbose ? workUnitSamples : []).map(
    (workUnitSample) =>
      `work-unit sample: ${workUnitSample.sourceFile} ${renderMinutesPerUnit(workUnitSample.minutesPerUnit)} min/unit (${workUnitSample.measuredSeconds}s / ${workUnitSample.agentWorkUnits} units)`,
  );

  // Below the sample threshold, report the count without estimating local rates.
  if (workUnitSamples.length < MINIMUM_CALIBRATION_SAMPLES) {
    return [
      `work-unit calibration: uncalibrated - ${workUnitSamples.length} of ${MINIMUM_CALIBRATION_SAMPLES} eligible measured samples with countable bases`,
      ...sampleLines,
    ];
  }

  const localMinutesPerUnitRates = readLocalWorkUnitRates(
    workUnitSamples,
    quantiles,
  );
  return [
    `work-unit calibration: ${workUnitSamples.length} eligible measured samples - median ${renderMinutesPerUnit(localMinutesPerUnitRates.likelyMinutesPerUnit)} min/unit, p${quantiles[0]}-p${quantiles[1]} ${renderMinutesPerUnit(localMinutesPerUnitRates.lowMinutesPerUnit)}-${renderMinutesPerUnit(localMinutesPerUnitRates.highMinutesPerUnit)} min/unit`,
    ...sampleLines,
  ];
}

/** Completion time binds a measured rate to the history that was available before its completion group. */
interface TimedWorkUnitSample extends WorkUnitCalibrationSample {
  completionEpoch: number;
}

/**
 * Split eligible work-unit samples into those with a usable completion time, in a stable oldest-first order, and the file names of those without one.
 * Untimed samples must still count in the `rule coverage:` cohort but cannot train or receive a replay prediction.
 */
function collectReplaySamples(records: PlanExportRecord[]): {
  timed: TimedWorkUnitSample[];
  missing: string[];
} {
  const timed: TimedWorkUnitSample[] = [];
  const missing: string[] = [];
  // Each milestone in the work-unit pool is placed in completion order for the replay behind the `rule coverage:` line.
  for (const record of records) {
    const sample = readWorkUnitCalibrationSample(record);
    // Milestones outside the work-unit pool take no part in the replay.
    if (!sample) continue;
    const ends =
      record.timingReceipt?.segments
        .filter((segment) => segment.state === "closed")
        .map((segment) => segment.endEpochSeconds)
        .filter(
          (epoch): epoch is number =>
            epoch !== null && Number.isSafeInteger(epoch) && epoch >= 0,
        ) ?? [];
    // Without a valid closed end time the receipt cannot be placed in completion order, so the author sees a `rule skip:` line for it.
    if (ends.length === 0) {
      missing.push(sample.sourceFile);
      continue;
    }
    timed.push({ ...sample, completionEpoch: Math.max(...ends) });
  }
  // Oldest completion first, with file name breaking ties, so the replay and its lines read the same on every run.
  timed.sort(
    (a, b) =>
      a.completionEpoch - b.completionEpoch ||
      a.sourceFile.localeCompare(b.sourceFile),
  );
  missing.sort();
  return { timed, missing };
}

/**
 * Select the newest 40 receipts available when the forecast was issued.
 * The sample order must stay stable when several milestones finish in the same second.
 *
 * @param records - project milestones with reconciled timing evidence
 * @param cutoffEpoch - exclusive issuance time in Unix seconds
 * @returns ordered samples and the count eligible before the limit
 */
export function selectProjectRatePool(
  records: PlanExportRecord[],
  cutoffEpoch: number,
) {
  const earlier = collectReplaySamples(records).timed.filter(
    (sample) => sample.completionEpoch < cutoffEpoch,
  );
  earlier.sort((left, right) => {
    // More recent work informs the next forecast first.
    if (left.completionEpoch !== right.completionEpoch)
      return right.completionEpoch - left.completionEpoch;
    // Paths settle ties at the 40-receipt cutoff, regardless of directory traversal order.
    if (left.sourceFile === right.sourceFile) return 0;
    return left.sourceFile < right.sourceFile ? -1 : 1;
  });
  return { samples: earlier.slice(0, 40), eligible: earlier.length };
}

/**
 * Build the `advised rates:` line authors can copy into a new forecast basis.
 * The default band stands in when the plan has no owning project, too few eligible samples, or a band too low to price whole-minute checklists.
 *
 * @param pool - eligible project history at issuance, or null for an external plan
 * @param quantiles - configured percentiles for the low and high rates
 * @param unstarted - unstarted milestones whose issued forecasts passed validation
 * @returns the `advised rates:` line, then one `planning comparison:` line per unstarted milestone whose budget changes at project rates
 */
export function renderAdvisedRates(
  pool: ReturnType<typeof selectProjectRatePool> | null,
  quantiles: ForecastBandQuantiles,
  unstarted: PlanExportRecord[],
): string[] {
  const fallback = "advised rates: 0.50-2.50-6.00 min/unit - default; ";
  // A plan outside a known project has no project history from which to advise rates.
  if (!pool) return [fallback + "no owning project"];
  // Use the published default until enough eligible receipts exist for project-specific advice.
  if (pool.eligible < MINIMUM_CALIBRATION_SAMPLES) {
    return [
      fallback +
        `${pool.eligible} of ${MINIMUM_CALIBRATION_SAMPLES} required eligible project samples`,
    ];
  }
  const source = `newest ${pool.samples.length} of ${pool.eligible} eligible project samples`;
  const rates = readLocalWorkUnitRates(pool.samples, quantiles);
  const low = renderMinutesPerUnit(rates.lowMinutesPerUnit);
  const median = renderMinutesPerUnit(rates.likelyMinutesPerUnit);
  const high = renderMinutesPerUnit(rates.highMinutesPerUnit);
  // A band that rounds to zero at the low end or stays below one minute at the high end cannot price whole-minute checklists.
  if (Number(low) === 0 || Number(high) < 1)
    return [fallback + "unusable published band from " + source];
  const floored = Number(median) < 1;
  const likely = floored ? "1.00" : median;
  const advice =
    `advised rates: ${low}-${likely}-${high} min/unit - ${source}; p${quantiles[0]}/median/p${quantiles[1]}` +
    (floored ? `; likely floored from ${median}` : "");
  const published = {
    lowMinutesPerUnit: Number(low),
    likelyMinutesPerUnit: Number(likely),
    highMinutesPerUnit: Number(high),
  };
  return [
    advice,
    ...unstarted.flatMap((record) => previewUnstartedBudget(record, published)),
  ];
}

/** Price the issued checklist at today's published rates while preserving its fixed proof and original scoring baseline. */
function previewUnstartedBudget(
  record: PlanExportRecord,
  rates: LocalWorkUnitRates,
): string[] {
  const effort = record.effort;
  // Compare rates only for unstarted work with an issued basis and range. An Actual or receipt means the work has already begun.
  if (
    !effort?.forecastBasis ||
    !effort.forecastRange ||
    effort.actual ||
    record.timingReceipt
  )
    return [];
  const fixedMinutes = sumFixedProofMinutes([
    ...record.testingGateItems,
    ...record.midProofItems,
  ]);
  const current = deriveForecastRangeFromBasis(
    { ...effort.forecastBasis, ...rates },
    fixedMinutes,
  );
  const issued = effort.forecastRange;
  // Omit a planning comparison when today's rates reproduce every issued bound.
  if (
    current.lowMinutes === issued.lowMinutes &&
    current.likelyMinutes === issued.likelyMinutes &&
    current.highMinutes === issued.highMinutes
  )
    return [];
  return [
    `planning comparison: ${record.sourceFile} - ${current.likelyMinutes} min likely (${current.lowMinutes}-${current.highMinutes} min) at current project rates; issued ${effort.totalMinutes} min (${issued.lowMinutes}-${issued.highMinutes} min)`,
  ];
}

/**
 * Score one past milestone against the band its earlier history would have given: `inside`, `below` or `above`.
 *
 * Replay predictions use the rounded low and high rates a planner could have copied at that time.
 * Coverage uses only the low and high endpoints; the median-rate likely value is reported on each `rule sample:` line but never scored.
 *
 * @param sample - the finished milestone being scored
 * @param prior - eligible samples that completed strictly earlier; the caller skips milestones with fewer than eight
 * @param quantiles - percentile pair that sets the low and high rates
 * @returns the rounded rates, the band in minutes and where the measured time landed
 */
function replayForecast(
  sample: WorkUnitCalibrationSample,
  prior: WorkUnitCalibrationSample[],
  quantiles: ForecastBandQuantiles,
) {
  const rates = readLocalWorkUnitRates(prior, quantiles);
  const published = {
    lowMinutesPerUnit: Number(renderMinutesPerUnit(rates.lowMinutesPerUnit)),
    likelyMinutesPerUnit: Number(
      renderMinutesPerUnit(rates.likelyMinutesPerUnit),
    ),
    highMinutesPerUnit: Number(renderMinutesPerUnit(rates.highMinutesPerUnit)),
  };
  const range = deriveForecastRangeFromBasis({
    ...published,
    agentWorkUnits: sample.agentWorkUnits,
    source: "completion-ordered history",
  });
  const actualMinutes = sample.measuredSeconds / 60;
  // A measured time on either edge of the band counts as inside, matching the `band coverage:` line.
  const outcome =
    actualMinutes < range.lowMinutes
      ? "below"
      : actualMinutes > range.highMinutes
        ? "above"
        : "inside";
  return { published, range, outcome };
}

/**
 * Print the `forecast rule:` and `rule coverage:` lines: how often past milestones landed inside the band their earlier history would have given.
 *
 * Each milestone is scored only against milestones that finished before it, and needs at least eight of them.
 * Equal completion times share one frozen training history, so ties cannot train each other.
 *
 * @param records - every parsed milestone; only work-unit-eligible ones are replayed
 * @param quantiles - percentile pair the replayed bands use
 * @param isVerbose - true lists each scored or skipped milestone
 * @returns the rule and coverage lines; with `isVerbose`, one `rule skip:` or `rule sample:` line per eligible milestone follows
 */
function renderRuleCoverage(
  records: PlanExportRecord[],
  quantiles: ForecastBandQuantiles,
  isVerbose: boolean,
): string[] {
  const { timed, missing } = collectReplaySamples(records);
  const groups = new Map<number, TimedWorkUnitSample[]>();
  // Milestones that finished in the same second form one group, so they are scored against the same history.
  for (const sample of timed) {
    const group = groups.get(sample.completionEpoch) ?? [];
    group.push(sample);
    groups.set(sample.completionEpoch, group);
  }
  const prior: WorkUnitCalibrationSample[] = [];
  const ruleDetailLines = missing.map(
    (sourceFile) =>
      `rule skip: ${sourceFile} - no usable closed completion time; excluded from replay and training`,
  );
  let insufficient = 0;
  let inside = 0;
  let below = 0;
  let above = 0;
  // Groups run oldest first, so each milestone is scored only against history that already existed when it finished.
  for (const [epoch, group] of groups) {
    // Every sample in one completion group is scored against the same earlier history, so tied milestones never train each other.
    for (const sample of group) {
      // Under eight earlier samples the milestone is not scored; the author sees a `rule skip:` line naming the shortfall.
      if (prior.length < 8) {
        insufficient++;
        ruleDetailLines.push(
          `rule skip: ${sample.sourceFile} - completion epoch ${epoch}; only ${prior.length} earlier samples (minimum 8)`,
        );
        continue;
      }
      const { published, range, outcome } = replayForecast(
        sample,
        prior,
        quantiles,
      );
      // Each scored milestone lands inside, below or above its replayed band, and the `rule coverage:` line totals the three.
      if (outcome === "inside") inside++;
      else if (outcome === "below") below++;
      else above++;
      ruleDetailLines.push(
        `rule sample: ${sample.sourceFile} - completion epoch ${epoch}; prior ${prior.length}; rates ${renderMinutesPerUnit(published.lowMinutesPerUnit)}-${renderMinutesPerUnit(published.likelyMinutesPerUnit)}-${renderMinutesPerUnit(published.highMinutesPerUnit)} min/unit; ${sample.agentWorkUnits} units; band ${range.lowMinutes}-${range.highMinutes} min; likely ${range.likelyMinutes}; actual ${sample.measuredSeconds}s; ${outcome}`,
      );
    }
    // Only after every tied prediction is fixed may this completion group enter the next group's history.
    prior.push(...group);
  }
  const scored = inside + below + above;
  // With nothing scored yet the author sees `no score (n/a)` rather than a 0% coverage figure.
  const coverage =
    scored === 0
      ? "no score (n/a)"
      : `${inside} of ${scored} inside (${((inside / scored) * 100).toFixed(1)}%) - ${below} below, ${above} above`;
  return [
    `forecast rule: historical p${quantiles[0]}/p${quantiles[1]}; nominal span ${quantiles[1] - quantiles[0]} percentage points is not a future coverage promise`,
    `rule coverage: scored ${scored} of ${timed.length + missing.length} eligible work-unit samples; ${coverage}; skipped ${insufficient} insufficient history, ${missing.length} missing completion time`,
    ...(isVerbose ? ruleDetailLines : []),
  ];
}

/**
 * Print the calibration block after the plan summary: how past measured milestones landed against their estimates.
 *
 * Contract: this block is advisory-only; it never contributes errors, never changes a forecast, and leaves the judgement to the author.
 * Below three eligible samples the `calibration:` line says `uncalibrated`; coverage and plan-total lines still report the available cohort.
 * By default a plan with no finished milestone prints nothing here, because every line would report an empty cohort.
 *
 * @param allRecords - every parsed milestone in the plan directory
 * @param quantiles - validated historical percentiles; omitted uses p10/p90 without changing the median
 * @param invalidMeasured - measured claims the CLI could not reconcile with their receipts
 * @param isVerbose - true for `--verbose`: print the empty summaries and one line per calibration, work-unit and rule sample
 * @returns report lines; empty by default until one milestone is `complete`
 */
export function renderCalibrationSummary(
  allRecords: PlanExportRecord[],
  quantiles: ForecastBandQuantiles = DEFAULT_FORECAST_BAND_QUANTILES,
  invalidMeasured: ReadonlySet<string> = new Set(),
  isVerbose = false,
): string[] {
  // Before anything finishes, six empty statistics would push the next decision off the author's screen.
  if (
    !isVerbose &&
    !allRecords.some(
      (record) => record.status.trim().toLowerCase() === "complete",
    )
  ) {
    return [];
  }
  const records = allRecords.filter(
    (record) => !invalidMeasured.has(record.sourceFile),
  );
  const estimateComparisonSamples = collectCalibrationSamples(records);
  let estimateComparisonLine: string;

  // Thin history stays explicitly uncalibrated instead of manufacturing a correction factor.
  if (estimateComparisonSamples.length < MINIMUM_CALIBRATION_SAMPLES) {
    estimateComparisonLine = `calibration: uncalibrated - ${estimateComparisonSamples.length} of ${MINIMUM_CALIBRATION_SAMPLES} eligible measured samples`;
  } else {
    // With enough history, sort outcomes so users see the median and full observed spread.
    const sortedRatios = estimateComparisonSamples
      .map((estimateComparison) => estimateComparison.ratio)
      .sort((leftRatio, rightRatio) => leftRatio - rightRatio);
    // Three or more samples guarantee both ends; fallbacks keep the formatter total.
    const lowestRatio = sortedRatios[0] ?? 0;
    const highestRatio = sortedRatios.at(-1) ?? 0;
    estimateComparisonLine = `calibration: ${estimateComparisonSamples.length} eligible measured samples - median ${renderRatio(medianRatio(sortedRatios))}, observed ${renderRatio(lowestRatio)}-${renderRatio(highestRatio)}`;
  }
  return [
    estimateComparisonLine,
    // Per-milestone lines let the author verify the median, or see the samples so far, against each receipt.
    ...(isVerbose ? estimateComparisonSamples : []).map(
      (estimateComparison) =>
        `calibration sample: ${estimateComparison.sourceFile} ${renderRatio(estimateComparison.ratio)} (${estimateComparison.measuredSeconds}s measured / ${estimateComparison.estimatedMinutes} min estimated)`,
    ),
    ...budgetAccuracyLines(allRecords, estimateComparisonSamples),
    renderBandCoverageSummary(records),
    renderPlanTotalSummary(estimateComparisonSamples) +
      renderUnmeasuredTimingSuffix(records),
    ...renderUnitGrowthSummary(allRecords),
    ...renderWorkUnitCalibrationSummary(records, quantiles, isVerbose),
    ...renderRuleCoverage(records, quantiles, isVerbose),
    ...renderCalibrationEligibility(allRecords, invalidMeasured),
  ];
}

/**
 * Build the `budget accuracy:` line of the `plans check` calibration report: how far finished milestones missed their budgets.
 * Coverage must count every completed estimate; only reconciled receipts feed the median miss and the over-budget count.
 *
 * @param records - every milestone in the plan; only completed ones with an estimate count toward coverage
 * @param samples - reconciled measured receipts; empty means coverage is shown without a numeric miss
 * @returns one summary line, or no lines when no estimated milestone has finished
 */
function budgetAccuracyLines(
  records: PlanExportRecord[],
  samples: CalibrationSample[],
): string[] {
  const completed = records.filter(
    (record) =>
      record.status.trim().toLowerCase() === "complete" && record.effort,
  ).length;
  // There is no accuracy row until at least one estimated milestone finishes.
  if (!completed) return [];
  const label = `budget accuracy: ${samples.length} measured of ${completed} completed with estimates`;
  // With no valid receipts the author still sees coverage, but there is no numeric miss to report.
  if (!samples.length) return [`${label}; no measured comparison`];
  const differencesInSeconds = samples.map(
    (sample) => sample.measuredSeconds - sample.estimatedMinutes * 60,
  );
  const absoluteMisses = differencesInSeconds
    .map(Math.abs)
    .sort((a, b) => a - b);
  const overBudgetCount = differencesInSeconds.filter(
    (seconds) => seconds > 0,
  ).length;
  return [
    `${label}; median absolute miss ${(medianRatio(absoluteMisses) / 60).toFixed(2)} min; ${overBudgetCount} over budget`,
  ];
}
