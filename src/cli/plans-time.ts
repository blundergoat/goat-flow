/**
 * Time the work on one goat-plan milestone, from the moment its owner starts the clock.
 *
 * Owners start, pause, recover and finalize timing with `plans time`, and each step is saved as a receipt inside the milestone they selected.
 * That receipt is the only record the plan checker trusts; the diagnostic events written beside it are best effort and are never read back here.
 */
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fchmodSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs";
import { release } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import { CLIError } from "./cli-error.js";
import { writeOutput } from "./cli-output.js";
import type { ParsedCLI } from "./cli-types.js";
import { readTimingReminderSetting } from "./config/writer.js";
import {
  recordEvidenceEvent,
  type AppendEvidenceEnvelopeResult,
} from "./evidence/envelope.js";
import {
  isNumericActual,
  parseEffortLineValue,
  parseUnknownActual,
  renderActualLine,
  type PlanEffortActual,
} from "./plans-effort.js";
import { renderRecordedBudget } from "./plans-budget.js";
import {
  latestRecordedTimingEpoch,
  parseTimingReceiptMarkdown,
  renderTimingReceiptMarkdown,
  summarizeTimingReceipt,
  type PlanTimeCategory,
  type PlanTimingReceipt,
  type PlanTimingReceiptState,
  type PlanTimingSegment,
} from "./plans-time-receipt.js";
import {
  maskNonRenderedMarkdown,
  readRenderedMarkdownFieldValues,
} from "./rendered-markdown.js";

// Use the same portable binding implementation shipped to target projects.
// Loading the workflow asset also keeps hook candidates outside the CLI build's dist tree.
const timingBindings = (await import(
  new URL("../../workflow/hooks/milestone-timing-state.mjs", import.meta.url)
    .href
)) as {
  /**
   * Remember which milestone an agent session is timing, so the opt-in reminder watches that milestone's clock.
   *
   * @param root - project that owns the milestone; the binding is stored inside it
   * @param provider - agent host the session belongs to
   * @param session - host session id; selecting again for the same session replaces its earlier milestone
   * @param milestone - milestone the session is working on; it must sit inside this project's plans folder
   * @param mode - automatic selection preserves the generation on retry
   * @returns Whether the session's selection changed.
   */
  selectTimingMilestone(
    root: string,
    provider: "claude" | "codex" | "antigravity",
    session: string,
    milestone: string,
    mode?: "automatic",
  ): "selected" | "unchanged";
  /**
   * Forget the session's milestone, so the reminder stops watching it.
   *
   * @param root - project that holds the binding
   * @param provider - agent host the session belongs to
   * @param session - host session id; a session with no binding is left alone without an error
   */
  releaseTimingMilestone(
    root: string,
    provider: "claude" | "codex" | "antigravity",
    session: string,
  ): void;
};

/** Stable CLI errors that tell users how to recover without echoing milestone content. */
const TIMING_ERROR = {
  nonNegativeEpoch: "Timing needs a non-negative whole epoch second.",
  unsupportedDate: "Timing timestamp is outside the supported date range.",
  outsidePlans:
    "Milestone must be inside a project .goat-flow/plans directory.",
  escapingPath: "Milestone path escapes its .goat-flow/plans directory.",
  multipleReceipts: "Milestone has multiple Timing Receipt sections.",
  missingEstimate: "Milestone needs an Effort estimate before Actual.",
  concurrentEdit: "Milestone changed during timing; retry the transition.",
  multipleOpen: "Timing Receipt has more than one open segment.",
  historyClock: "System clock predates timing history; wait before starting.",
  emptyFinalization: "Cannot finalize before recording a timing segment.",
  openClock: "System clock moved backwards in the open span; discard it.",
} as const;
/** A span over two hours needs the owner's confirmation or a discard at stop, so a clock left running is not recorded as work by accident. */
const MAX_UNCONFIRMED_SPAN_SECONDS = 2 * 60 * 60;
/** The rendered `## Timing Receipt` heading; a milestone may show only one. */
const RECEIPT_ATX = /^ {0,3}##[ \t]+Timing Receipt(?:[ \t]+#+)?[ \t]*$/gimu;
/** Any rendered level-two heading: it marks where the receipt section ends and where a first receipt is inserted. */
const LEVEL_TWO_ATX = /^ {0,3}##(?:[ \t]+|$)/mu;
/** An explicit `retrospective:` marker is the owner's own figure; an untagged legacy number stays replaceable by the CLI. */
const OWNER_RETROSPECTIVE_ACTUAL_PATTERN = /^\s*retrospective:\s*\S/iu;
/** The same marker in the older inline position: after `|` on the estimate line, where no separate Actual line exists. */
const OWNER_INLINE_RETROSPECTIVE_PATTERN =
  /\|\s*\*{0,2}Actual:\*{0,2}\s*retrospective:\s*\S/iu;

export {
  allocateTimingMinutes,
  parseTimingReceiptMarkdown,
} from "./plans-time-receipt.js";
export type {
  PlanTimingReceipt,
  PlanTimingSummary,
} from "./plans-time-receipt.js";

/** User-facing timing operations; stop options distinguish pause from recovery/finalization. */
export type PlanTimeTransition =
  | { action: "start"; category: PlanTimeCategory }
  | {
      action: "stop";
      finalize?: boolean;
      discardOpen?: boolean;
      confirmLongSpan?: boolean;
    }
  | { action: "status" };

/** Result returned to the CLI after the milestone write and event attempt. */
export interface PlanTimeCommandResult {
  action: PlanTimeTransition["action"];
  milestonePath: string;
  projectRoot: string;
  receipt: PlanTimingReceipt;
  estimatedMinutes?: number;
  event: AppendEvidenceEnvelopeResult;
}

/** Verified project and destination identity used for one atomic milestone write. */
interface PlanFileContext {
  milestonePath: string;
  projectRoot: string;
  plansRoot: string;
  fileStats: Stats;
}

/** Source offsets and readable body for the milestone's one rendered receipt section. */
interface ReceiptSection {
  body: string;
  headingStart: number;
  sectionEnd: number;
}

/** Canonical UTC and epoch forms captured from the same system-clock instant. */
interface TimingStamp {
  iso: string;
  epochSeconds: number;
}

/** Updated receipt plus the optional category copied into diagnostic event metadata. */
interface ReceiptTransitionResult {
  receipt: PlanTimingReceipt;
  eventCategory: PlanTimeCategory | null;
}

/** Test-only callback that simulates a user saving immediately before milestone replacement. */
type BeforeMilestoneReplacement = () => void;

/** Convert an epoch second into the canonical UTC form written to receipts.
 * @throws CLIError - when the supplied instant cannot be represented safely
 */
function stampFromEpoch(epochSeconds: number): TimingStamp {
  // Invalid test or system time cannot become trustworthy user-visible evidence.
  if (!Number.isSafeInteger(epochSeconds) || epochSeconds < 0) {
    throw new CLIError(TIMING_ERROR.nonNegativeEpoch, 2);
  }
  const instant = new Date(epochSeconds * 1000);
  // An out-of-range date cannot be shown consistently in the receipt UI.
  if (Number.isNaN(instant.valueOf())) {
    throw new CLIError(TIMING_ERROR.unsupportedDate, 2);
  }
  return {
    iso: instant.toISOString().replace(".000Z", "Z"),
    epochSeconds,
  };
}

/** Locate the lexical `.goat-flow/plans` ancestor without following it. */
function locatePlansRoot(milestonePath: string): string | null {
  let cursor = dirname(milestonePath);
  // Walk up from the milestone's folder until the project's plans folder appears.
  for (;;) {
    // This folder is `.goat-flow/plans`, so the milestone belongs to the project that contains it.
    if (
      basename(cursor) === "plans" &&
      basename(dirname(cursor)) === ".goat-flow"
    ) {
      return cursor;
    }
    const parent = dirname(cursor);
    // The filesystem root was reached first: the selected file is not inside any goat-flow project.
    if (parent === cursor) return null;
    cursor = parent;
  }
}

/** Read one selected path component without accepting missing or inaccessible entries.
 * @throws CLIError - when the selected path component cannot be inspected
 */
function requiredPathStats(path: string, label: string): Stats {
  try {
    return lstatSync(path);
  } catch (error) {
    // Example: the user selected a milestone and another tool moved it before Start.
    throw new CLIError(
      `Cannot inspect ${label}: ${error instanceof Error ? error.message : String(error)}`,
      2,
    );
  }
}

/** Require the milestone filename shape accepted by the planning workflow.
 * @throws CLIError - when the selected document is not an M*.md milestone
 */
function requireMilestoneFilename(milestonePath: string): void {
  // A non-milestone document must not receive timing fields through this command.
  if (!/^M\d.*\.md$/iu.test(basename(milestonePath)))
    throw new CLIError("plans time requires an M*.md milestone file.", 2);
}

/** Resolve the containing plans directory or explain the required project layout.
 * @throws CLIError - when the milestone is outside a containing `.goat-flow/plans` tree
 */
function requirePlansRoot(milestonePath: string): string {
  const plansRoot = locatePlansRoot(milestonePath);
  // Without a containing plan tree, the command cannot identify the selected project safely.
  if (plansRoot === null) {
    throw new CLIError(TIMING_ERROR.outsidePlans, 2);
  }
  return plansRoot;
}

/**
 * Reject a milestone path that does not remain below the resolved plans directory; it throws rather than write outside the selected plan.
 *
 * @throws {CLIError} when the milestone path does not stay below the plans directory
 */
function requireNestedMilestone(
  plansRoot: string,
  milestonePath: string,
): void {
  const nestedPath = relative(plansRoot, milestonePath);
  // Escaping the selected plan tree would let one project rewrite another file.
  if (
    nestedPath.length === 0 ||
    nestedPath === ".." ||
    nestedPath.startsWith(`..${sep}`)
  ) {
    throw new CLIError(TIMING_ERROR.escapingPath, 2);
  }
}

/** Require a real project directory before inspecting the user's milestone path.
 * @throws CLIError - when the project root is redirected or is not a directory
 */
function requireProjectDirectory(projectRoot: string): void {
  const projectStats = requiredPathStats(
    projectRoot,
    "containing project root",
  );
  // A redirected root would make the selected project identity ambiguous.
  if (projectStats.isSymbolicLink())
    throw new CLIError("Containing project root must not be a symlink.", 2);
  // A non-directory cannot contain the planning workspace shown to the user.
  if (!projectStats.isDirectory())
    throw new CLIError("Containing project root must be a directory.", 2);
}

/**
 * Validate one milestone path component; it throws on a symlink or a shared-identity destination that timing must not replace.
 *
 * @throws {CLIError} when a component is a symlink, the destination is not a single-link regular file, or a parent is not a directory
 */
function validateMilestoneComponent(
  stats: Stats,
  isDestination: boolean,
): void {
  // Redirected parents or files could move a timing write outside the selected project.
  if (stats.isSymbolicLink()) {
    throw new CLIError(
      `${isDestination ? "Milestone file" : "Milestone parent"} must not be a symlink.`,
      2,
    );
  }
  // The final file must keep one stable identity for the adjacent atomic replacement.
  if (isDestination && (!stats.isFile() || stats.nlink !== 1)) {
    throw new CLIError(
      "Milestone destination must be a single-link regular file.",
      2,
    );
  }
  // Every earlier component must remain a real directory in the selected plan tree.
  if (!isDestination && !stats.isDirectory()) {
    throw new CLIError("Every milestone parent must be a real directory.", 2);
  }
}

/**
 * Inspect each component without following redirects; it throws as soon as one fails, so no write is attempted through a redirected parent.
 *
 * @throws {CLIError} when the path has no destination component, or a component cannot be inspected or fails validation
 */
function inspectMilestonePath(
  projectRoot: string,
  milestonePath: string,
): Stats {
  const pathParts = relative(projectRoot, milestonePath).split(sep);
  let cursor = projectRoot;
  // Each component is inspected in order so no symlinked parent can hide the destination.
  for (const [index, part] of pathParts.entries()) {
    cursor = join(cursor, part);
    const isDestination = index === pathParts.length - 1;
    const stats = requiredPathStats(
      cursor,
      isDestination ? "milestone file" : "milestone parent",
    );
    validateMilestoneComponent(stats, isDestination);
    // The final component supplies the identity checked again immediately before rename.
    if (isDestination) return stats;
  }
  throw new CLIError("Milestone path has no destination component.", 2);
}

/** Resolve one nested milestone while rejecting redirected or linked destinations. */
function resolvePlanFileContext(inputPath: string): PlanFileContext {
  const milestonePath = resolve(inputPath);
  requireMilestoneFilename(milestonePath);
  const plansRoot = requirePlansRoot(milestonePath);
  requireNestedMilestone(plansRoot, milestonePath);
  const projectRoot = dirname(dirname(plansRoot));
  requireProjectDirectory(projectRoot);
  const fileStats = inspectMilestonePath(projectRoot, milestonePath);
  return { milestonePath, projectRoot, plansRoot, fileStats };
}

/** Find the one rendered Timing Receipt section while preserving source offsets.
 * @throws CLIError - when the milestone contains more than one rendered receipt section
 */
function findReceiptSection(content: string): ReceiptSection | null {
  const masked = maskNonRenderedMarkdown(content);
  const headings = Array.from(masked.matchAll(RECEIPT_ATX));
  // Example: a merge or a copy-paste left two receipt sections, so there is no single record to trust until the owner removes one.
  if (headings.length > 1) throw new CLIError(TIMING_ERROR.multipleReceipts, 2);
  const heading = headings[0];
  // No receipt section yet: the owner has not started the clock on this milestone.
  if (heading?.index === undefined) return null;
  const bodyStart = heading.index + heading[0].length;
  const nextHeadingOffset = masked.slice(bodyStart).search(LEVEL_TWO_ATX);
  const sectionEnd =
    nextHeadingOffset >= 0 ? bodyStart + nextHeadingOffset : content.length;
  return {
    body: content.slice(bodyStart, sectionEnd).trim(),
    headingStart: heading.index,
    sectionEnd,
  };
}

/** Replace or insert the rendered receipt before the milestone's first body section. */
function writeReceiptSection(
  content: string,
  receipt: PlanTimingReceipt,
  estimatedMinutes: number | undefined,
): string {
  // A milestone without one readable estimate gets no budget comparison line.
  const comparison =
    estimatedMinutes === undefined
      ? ""
      : `**Budget comparison:** ${renderRecordedBudget(estimatedMinutes, receipt)}\n`;
  const rendered = `## Timing Receipt\n\n${comparison}${renderTimingReceiptMarkdown(receipt)}\n\n`;
  const existing = findReceiptSection(content);
  // The milestone already has a receipt, so it is replaced where it stands.
  if (existing) {
    return `${content.slice(0, existing.headingStart)}${rendered}${content.slice(existing.sectionEnd)}`;
  }
  const firstSection = maskNonRenderedMarkdown(content).match(LEVEL_TWO_ATX);
  // First Start: the receipt goes above the first section, directly below the header fields the owner reads.
  if (firstSection?.index !== undefined) {
    return `${content.slice(0, firstSection.index)}${rendered}${content.slice(firstSection.index)}`;
  }
  // A milestone with no sections yet gets the receipt at its end.
  return `${content.trimEnd()}\n\n${rendered}`;
}

/** Replace the one live Actual field, or insert it after the effort estimate.
 * @throws CLIError - when the milestone has ambiguous Actual fields or no estimate anchor
 */
function writeActualField(content: string, actualLine: string): string {
  const masked = maskNonRenderedMarkdown(content);
  const matches = Array.from(
    masked.matchAll(/^(?:\*\*Actual:\*\*|Actual:).*$/gimu),
  );
  // Example: a merge left two Actual lines; the CLI cannot tell which one the owner means, so it writes neither.
  if (matches.length > 1) {
    throw new CLIError("Milestone contains multiple Actual fields.", 2);
  }
  const existing = matches[0];
  // The milestone already shows an Actual line, so it is replaced where it stands.
  if (existing?.index !== undefined) {
    return `${content.slice(0, existing.index)}${actualLine}${content.slice(existing.index + existing[0].length)}`;
  }
  const effort = masked.match(
    /^(?:\*\*Effort estimate:\*\*|Effort estimate:).*$/imu,
  );
  // A new Actual line belongs directly under the estimate; without an estimate the owner adds one first.
  if (effort?.index === undefined) {
    throw new CLIError(TIMING_ERROR.missingEstimate, 2);
  }
  const insertion = effort.index + effort[0].length;
  return `${content.slice(0, insertion)}\n${actualLine}${content.slice(insertion)}`;
}

/**
 * Replace the milestone in one step, after checking that the owner's editor did not save a newer version while the command ran.
 *
 * The recheck covers ordinary local edits, not a hostile actor swapping a parent folder after that final check.
 * The temporary file sits beside the milestone, so the dashboard reads either the old file or the new one, never a partial write.
 *
 * @param initialContext - verified milestone identity captured before reading; never null after path admission
 * @param milestoneContentAtRead - exact content used for the transition; empty means the user selected an empty milestone
 * @param updatedMilestoneContent - generated receipt and Actual content; never empty after a valid transition
 * @param beforeMilestoneReplacement - test-only editor-save simulation; omitted in the user-facing CLI flow
 * @returns nothing; it throws when the file changed under the user, which leaves their selected milestone exactly as their editor saved it
 * @throws {CLIError} when the milestone changed since it was read; a failed write is rethrown
 */
function writeMilestoneAtomically(
  initialContext: PlanFileContext,
  milestoneContentAtRead: string,
  updatedMilestoneContent: string,
  beforeMilestoneReplacement?: BeforeMilestoneReplacement,
): void {
  const tempPath = join(
    dirname(initialContext.milestonePath),
    `.${basename(initialContext.milestonePath)}.plans-time-${process.pid}-${randomUUID()}`,
  );
  let descriptor: number | null = null;
  try {
    descriptor = openSync(tempPath, "wx", 0o600);
    fchmodSync(descriptor, initialContext.fileStats.mode & 0o777);
    writeFileSync(descriptor, updatedMilestoneContent, "utf-8");
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = null;
    // Tests use this seam to reproduce a user saving in another editor at the last safe moment.
    beforeMilestoneReplacement?.();
    const currentContext = resolvePlanFileContext(initialContext.milestonePath);
    const destinationIdentityChanged =
      currentContext.fileStats.dev !== initialContext.fileStats.dev ||
      currentContext.fileStats.ino !== initialContext.fileStats.ino;
    const destinationContentChanged =
      readFileSync(currentContext.milestonePath, "utf-8") !==
      milestoneContentAtRead;
    // Atomic and in-place editor saves both mean the user's newer file must win.
    if (destinationIdentityChanged || destinationContentChanged)
      throw new CLIError(TIMING_ERROR.concurrentEdit, 2);
    // This cooperative check does not pin ancestor handles against a hostile swap before rename.
    renameSync(tempPath, initialContext.milestonePath);
  } catch (error) {
    // Example: the user saves in another editor, or the disk rejects the temporary write.
    // A null descriptor means the temporary file was already closed before this failure.
    if (descriptor !== null) closeSync(descriptor);
    // A failed transition must not leave a hidden temporary file beside the user's milestone.
    if (existsSync(tempPath)) unlinkSync(tempPath);
    throw error;
  }
}

/** Return the sole open segment, rejecting a corrupted multi-open receipt.
 * @throws CLIError - when the receipt contains more than one active span
 */
function readOpenSegment(receipt: PlanTimingReceipt): PlanTimingSegment | null {
  const openSegments = receipt.segments.filter(
    (segment) => segment.state === "open",
  );
  // Example: a hand-edited or badly merged receipt shows two running spans; the owner repairs it before timing continues.
  if (openSegments.length > 1) {
    throw new CLIError(TIMING_ERROR.multipleOpen, 2);
  }
  return openSegments[0] ?? null;
}

/** Generate the next stable segment id after the highest canonical suffix. */
function nextSegmentId(
  milestonePath: string,
  segments: readonly PlanTimingSegment[],
): string {
  const milestoneId = basename(milestonePath).match(/^M\d+/iu)?.[0] ?? "M";
  const prefix = `${milestoneId.toUpperCase()}-S`;
  const suffixPattern = new RegExp(`^${prefix}(\\d+)$`, "iu");
  let highestSuffix = 0;
  // Number the new span after the highest existing one, so its id stays unique even if earlier rows were removed by hand.
  for (const segment of segments) {
    const suffix = Number(segment.id.match(suffixPattern)?.[1]);
    if (Number.isSafeInteger(suffix) && suffix > highestSuffix) {
      highestSuffix = suffix;
    }
  }
  return `${prefix}${String(highestSuffix + 1).padStart(2, "0")}`;
}

/** Parse an existing receipt or initialize paused state for the user's first Start.
 * @throws CLIError - when the embedded receipt cannot be parsed or validated
 */
function readReceipt(content: string): PlanTimingReceipt {
  const section = findReceiptSection(content);
  // No receipt yet: this is the owner's first Start on the milestone, so timing begins from an empty record.
  if (!section) return { state: "paused", segments: [] };
  const warnings: string[] = [];
  const receipt = parseTimingReceiptMarkdown(section.body, warnings);
  // Example: the receipt table was edited by hand and no longer parses; the owner repairs it before a new span is recorded.
  if (!receipt || warnings.length > 0) {
    throw new CLIError(
      `Timing Receipt is invalid: ${warnings.join("; ") || "missing receipt"}.`,
      2,
    );
  }
  return receipt;
}

/** Apply one pure receipt transition and return the category used by its event. */
function transitionReceipt(
  receipt: PlanTimingReceipt,
  transition: Exclude<PlanTimeTransition, { action: "status" }>,
  stamp: TimingStamp,
  milestonePath: string,
): ReceiptTransitionResult {
  const openSegment = readOpenSegment(receipt);
  // Start opens a new span; a stop pauses, finalizes or discards the running one.
  if (transition.action === "start") {
    return startReceipt(
      receipt,
      openSegment,
      transition.category,
      stamp,
      milestonePath,
    );
  }
  return stopReceipt(receipt, openSegment, transition, stamp);
}

/**
 * Add one open span, dropping any old final summary while preserving raw history; it throws on a second Start or a clock behind the history.
 *
 * @throws {CLIError} when a segment is already open or the clock is behind the recorded history
 */
function startReceipt(
  receipt: PlanTimingReceipt,
  openSegment: PlanTimingSegment | null,
  category: PlanTimeCategory,
  stamp: TimingStamp,
  milestonePath: string,
): ReceiptTransitionResult {
  // Starting twice would create two clocks the user cannot stop independently.
  if (openSegment)
    throw new CLIError("Timing Receipt already has an open segment.", 2);
  const latestHistoryEpoch = latestRecordedTimingEpoch(receipt.segments);
  // A Start before visible history would overlap work and make the receipt impossible to verify.
  if (latestHistoryEpoch !== null && stamp.epochSeconds < latestHistoryEpoch)
    throw new CLIError(TIMING_ERROR.historyClock, 2);
  const next: PlanTimingSegment = {
    id: nextSegmentId(milestonePath, receipt.segments),
    category,
    startIso: stamp.iso,
    startEpochSeconds: stamp.epochSeconds,
    endIso: null,
    endEpochSeconds: null,
    seconds: null,
    state: "open",
    discardedAtIso: null,
    discardedAtEpochSeconds: null,
  };
  return {
    receipt: {
      state: receipt.state === "incomplete" ? "incomplete" : "active",
      segments: [...receipt.segments, next],
    },
    eventCategory: category,
  };
}

/** Close, discard, pause, or finalize the sole open span. */
function stopReceipt(
  receipt: PlanTimingReceipt,
  openSegment: PlanTimingSegment | null,
  transition: Extract<PlanTimeTransition, { action: "stop" }>,
  stamp: TimingStamp,
): ReceiptTransitionResult {
  validateStopTransition(receipt, openSegment, transition, stamp);
  const segments = receipt.segments.map((segment) =>
    updateStoppedSegment(segment, openSegment, transition, stamp),
  );
  const isIncomplete = receiptWillBeIncomplete(receipt, transition, segments);
  // Finalize closes the record with its totals, unless a discarded span has left it without a complete total.
  if (transition.finalize && !isIncomplete) {
    return {
      receipt: {
        state: "finalized",
        segments,
        summary: summarizeTimingReceipt(segments),
      },
      eventCategory: openSegment?.category ?? null,
    };
  }
  // Otherwise the clock is paused, or stays incomplete after a discard, and the owner can start it again.
  return {
    receipt: {
      state: isIncomplete ? "incomplete" : "paused",
      segments,
    },
    eventCategory: openSegment?.category ?? null,
  };
}

/**
 * Check recovery flags, clock order, and long spans before any receipt write.
 *
 * @throws {CLIError} when flags conflict, there is nothing to close, the clock reversed, or a span over two hours needs confirmation
 */
function validateStopTransition(
  receipt: PlanTimingReceipt,
  openSegment: PlanTimingSegment | null,
  transition: Extract<PlanTimeTransition, { action: "stop" }>,
  stamp: TimingStamp,
): void {
  // Contradictory flags cannot tell the user whether the running span should count or be discarded.
  if (transition.discardOpen) {
    if (transition.finalize)
      throw new CLIError(
        "--discard-open and --finalize cannot be combined.",
        2,
      );
    if (transition.confirmLongSpan)
      throw new CLIError(
        "--confirm-long-span and --discard-open cannot be combined.",
        2,
      );
  }
  // No span is running, for example after a pause or a second Stop.
  if (!openSegment) {
    // A paused receipt can finalize after the first span has been recorded.
    if (transition.finalize && receipt.segments.length > 0) return;
    throw new CLIError(
      transition.finalize
        ? TIMING_ERROR.emptyFinalization
        : "Timing Receipt has no open segment to stop.",
      2,
    );
  }
  // Discard records no duration, so it skips the clock checks; that is how the owner recovers after the clock moved backwards.
  if (transition.discardOpen) return;
  validateClosingDuration(
    stamp.epochSeconds - openSegment.startEpochSeconds,
    transition.confirmLongSpan === true,
  );
}

/**
 * Require an ordered clock and an explicit decision before recording more than two hours.
 * @throws {CLIError} when elapsed time is negative or an open span over two hours lacks confirmation
 */
function validateClosingDuration(
  elapsedSeconds: number,
  confirmLongSpan: boolean,
): void {
  // Example: the system clock was set back while the span was open; no honest duration exists, so the owner discards the span.
  if (elapsedSeconds < 0) throw new CLIError(TIMING_ERROR.openClock, 2);
  // Example: the clock was left running overnight; the owner confirms the long span or discards it before it counts as work.
  if (elapsedSeconds > MAX_UNCONFIRMED_SPAN_SECONDS && !confirmLongSpan) {
    throw new CLIError(
      "The open timing span exceeds two hours. Use --confirm-long-span to record it or --discard-open to discard it (omit --finalize when discarding).",
      2,
    );
  }
}

/** Preserve incomplete state after any discarded span. */
function receiptWillBeIncomplete(
  receipt: PlanTimingReceipt,
  transition: Extract<PlanTimeTransition, { action: "stop" }>,
  segments: readonly PlanTimingSegment[],
): boolean {
  // Once any span has been discarded, earlier or by this stop, the record's total can no longer cover all the work.
  if (receipt.state === "incomplete") return true;
  if (transition.discardOpen === true) return true;
  return segments.some((segment) => segment.state === "discarded");
}

/** Transform only the matching open segment, preserving every earlier raw span. */
function updateStoppedSegment(
  segment: PlanTimingSegment,
  openSegment: PlanTimingSegment | null,
  transition: Extract<PlanTimeTransition, { action: "stop" }>,
  stamp: TimingStamp,
): PlanTimingSegment {
  // Earlier spans are history and stay exactly as recorded.
  if (segment !== openSegment) return segment;
  // Discard keeps the span visible in the receipt but records no duration for it.
  if (transition.discardOpen) {
    return {
      ...segment,
      state: "discarded",
      discardedAtIso: stamp.iso,
      discardedAtEpochSeconds: stamp.epochSeconds,
    };
  }
  // A normal stop closes the span and records how long it ran.
  return {
    ...segment,
    endIso: stamp.iso,
    endEpochSeconds: stamp.epochSeconds,
    seconds: stamp.epochSeconds - segment.startEpochSeconds,
    state: "closed",
  };
}

/**
 * Choose the Actual line a timing action should write beside the estimate, if any.
 *
 * @param previousState - receipt state before this action; `finalized` means the owner is reopening finished timing
 * @param transition - the start or stop the owner asked for
 * @param receipt - the receipt as it stands after the action
 * @param hasDeclaredGap - true when the owner's own Actual already says the clock missed work
 * @returns the replacement line; null means the milestone's Actual stays exactly as it is
 */
function actualForReceipt(
  previousState: PlanTimingReceiptState,
  transition: Exclude<PlanTimeTransition, { action: "status" }>,
  receipt: PlanTimingReceipt,
  hasDeclaredGap: boolean,
): string | null {
  // The owner already said the clock missed work, so neither a resume nor a finalize may replace their Actual line.
  if (hasDeclaredGap) return null;
  // Resuming a finalized milestone clears the CLI's own measured line, because more work is about to be recorded.
  if (transition.action === "start" && previousState === "finalized") {
    return "**Actual:** _";
  }
  // A finalized record with totals becomes the measured Actual the owner reads beside the estimate.
  if (receipt.state === "finalized" && receipt.summary) {
    return renderActualLine({
      state: "measured",
      totalMinutes: receipt.summary.totalMinutes,
      split: receipt.summary.minutes,
      reason: `receipt ${receipt.summary.totalSeconds} recorded-unpaused seconds`,
    });
  }
  // A record with a discarded span cannot give a full total, so Actual says so.
  if (receipt.state === "incomplete") {
    return renderActualLine({
      state: "incomplete",
      reason: "receipt contains a discarded open span",
    });
  }
  // A pause or an ordinary start changes nothing the owner reads in Actual.
  return null;
}

/** Attempt bounded diagnostic metadata only after the receipt write succeeds. */
function recordTimingEvent(
  context: PlanFileContext,
  transition: Exclude<PlanTimeTransition, { action: "status" }>,
  receipt: PlanTimingReceipt,
  category: PlanTimeCategory | null,
  stamp: TimingStamp,
): AppendEvidenceEnvelopeResult {
  return recordEvidenceEvent(
    {
      producer: "plans-time",
      eventType: "plan.time",
      actor: "cli",
      projectRoot: context.projectRoot,
      timestamp: stamp.iso,
      payload: {
        action: transition.action,
        category,
        receipt_state: receipt.state,
        segment_count: receipt.segments.length,
        finalized_total_seconds: receipt.summary?.totalSeconds ?? null,
      },
    },
    { onWarning: () => undefined },
  );
}

/**
 * Apply one timing action to the milestone the owner selected and save the result in its receipt.
 * Every `plans time` start, stop and status goes through here; the optional clock and callback exist only for deterministic tests.
 *
 * @param milestoneInputPath - milestone selected by the user; empty or invalid paths are rejected
 * @param transition - requested timing action; status reads without writing or recording an event
 * @param nowEpochSeconds - system-clock instant; omitted means capture the current whole second
 * @param beforeMilestoneReplacement - test-only editor-save simulation; omitted for user commands
 * @returns the verified project, updated receipt, and best-effort diagnostic event result
 * @throws CLIError - when the path, receipt, transition, clock, or atomic write is invalid
 */
export function applyPlanTimeTransition(
  milestoneInputPath: string,
  transition: PlanTimeTransition,
  nowEpochSeconds?: number,
  beforeMilestoneReplacement?: BeforeMilestoneReplacement,
): PlanTimeCommandResult {
  const context = resolvePlanFileContext(milestoneInputPath);
  const content = readFileSync(context.milestonePath, "utf-8");

  // Start is available only while the milestone shows one active execution state to the user.
  if (transition.action === "start") {
    const milestoneStatuses = readRenderedMarkdownFieldValues(
      content,
      "Status",
    );
    // Missing, competing, empty, or inactive values leave no trustworthy execution state.
    const hasOneActiveMilestoneStatus =
      milestoneStatuses.length === 1 &&
      ["in-progress", "testing-gate"].includes(
        milestoneStatuses[0]?.toLowerCase() ?? "",
      );
    // Without one active state, no new clock starts; later receipt recovery remains available.
    if (!hasOneActiveMilestoneStatus) {
      throw new CLIError(
        "Timing Start requires exactly one rendered Status field set to `in-progress` or `testing-gate`.",
        2,
      );
    }
  }

  const receipt = readReceipt(content);
  const { budget, hasDeclaredGap } = readTimingBudget(content);

  // Status lets the author inspect existing evidence without changing the milestone or its clock.
  if (transition.action === "status") {
    // Without recorded work, there is no receipt state for the command to show.
    if (receipt.segments.length === 0) {
      throw new CLIError("Milestone has no Timing Receipt yet.", 2);
    }
    return {
      action: transition.action,
      milestonePath: context.milestonePath,
      projectRoot: context.projectRoot,
      receipt,
      ...budget,
      event: { ok: true, path: null },
    };
  }

  // User commands omit the deterministic test clock and use the current whole second.
  const transitionEpochSeconds =
    nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const stamp = stampFromEpoch(transitionEpochSeconds);
  const transitioned = transitionReceipt(
    receipt,
    transition,
    stamp,
    context.milestonePath,
  );
  let nextContent = writeReceiptSection(
    content,
    transitioned.receipt,
    budget.estimatedMinutes,
  );
  const actualLine = actualForReceipt(
    receipt.state,
    transition,
    transitioned.receipt,
    hasDeclaredGap,
  );
  // Finalize writes the measured Actual, a discarded span writes incomplete, and reopening finished timing clears the line.
  if (actualLine) nextContent = writeActualField(nextContent, actualLine);
  writeMilestoneAtomically(
    context,
    content,
    nextContent,
    beforeMilestoneReplacement,
  );
  const event = recordTimingEvent(
    context,
    transition,
    transitioned.receipt,
    transitioned.eventCategory,
    stamp,
  );
  return {
    action: transition.action,
    milestonePath: context.milestonePath,
    projectRoot: context.projectRoot,
    receipt: transitioned.receipt,
    ...budget,
    event,
  };
}

/**
 * Decide whether the owner has already said the clock missed work, so resume and finalize must leave Actual alone.
 *
 * @param actualFields - rendered `Actual` field values; more than one gives no single owner statement and never counts
 * @param inlineActual - Actual parsed from the estimate line, used only when no separate field exists
 * @param estimateLine - the milestone's one estimate line as written; empty when it has none, so no inline Actual can exist
 * @returns true for one unavailable or incomplete reason, or one explicit retrospective figure in either position
 */
function hasOwnerDeclaredGap(
  actualFields: readonly string[],
  inlineActual: PlanEffortActual | undefined,
  estimateLine: string,
): boolean {
  // Duplicate Actual fields give no single owner statement to preserve.
  if (actualFields.length > 1) return false;
  const actualField = actualFields[0];
  // Without a separate field, the owner's statement can only sit after the estimate on the same line.
  if (actualField === undefined) {
    // Example: an older milestone reads `Effort estimate: ~50 min ... | Actual: retrospective: ~12 min ...`.
    // Writing a new Actual line beside that figure would leave two, which the plan check rejects.
    if (OWNER_INLINE_RETROSPECTIVE_PATTERN.test(estimateLine)) return true;
    // An inline reason that carries no number is the owner's statement as well.
    return !!inlineActual && !isNumericActual(inlineActual);
  }
  // Example: the owner saved `retrospective: ~12 min ...` at handoff, then resumed for requested changes; that figure must survive.
  if (OWNER_RETROSPECTIVE_ACTUAL_PATTERN.test(actualField)) return true;
  // An `unavailable` or `incomplete` reason is the owner's statement too; a measured or empty Actual still belongs to the CLI.
  return parseUnknownActual(actualField) !== undefined;
}

/** Read the estimated minutes and whether the owner already said the clock missed work, both from the content read before this write. */
function readTimingBudget(content: string) {
  const estimates = readRenderedMarkdownFieldValues(content, "Effort estimate");
  // Two or more estimate lines give no single budget to compare against, so none is used.
  const effort =
    estimates.length === 1
      ? parseEffortLineValue(estimates[0] ?? "", [])
      : undefined;
  const actuals = readRenderedMarkdownFieldValues(content, "Actual");
  return {
    budget: effort ? { estimatedMinutes: effort.totalMinutes } : {},
    hasDeclaredGap: hasOwnerDeclaredGap(
      actuals,
      effort?.actual,
      estimates.length === 1 ? (estimates[0] ?? "") : "",
    ),
  };
}

/** Render timing output according to the shared CLI format field. */
function renderPlanTimeResult(
  options: ParsedCLI,
  result: PlanTimeCommandResult,
): string {
  // Without a readable estimate there is no budget to set the recorded time against.
  const comparison =
    result.estimatedMinutes === undefined
      ? undefined
      : renderRecordedBudget(result.estimatedMinutes, result.receipt);
  // JSON carries the whole result for scripts, with the comparison as one extra field.
  if (options.format === "json")
    return JSON.stringify({ budgetComparison: comparison, ...result }, null, 2);
  // Markdown uses the same bold labels the owner sees in the milestone's receipt.
  if (options.format === "markdown") {
    return [
      `**Action:** ${result.action}`,
      `**Milestone:** ${result.milestonePath}`,
      `**Receipt state:** ${result.receipt.state}`,
      ...(comparison ? [`**Budget comparison:** ${comparison}`] : []),
      `**Segments:** ${result.receipt.segments.length}`,
      `**Event recorded:** ${result.event.ok ? "yes" : "no"}`,
    ].join("\n");
  }
  // Plain text is what the owner sees in a terminal when no format is requested.
  return [
    `action: ${result.action}`,
    `milestone: ${result.milestonePath}`,
    `receipt: ${result.receipt.state}`,
    ...(comparison ? [`budget: ${comparison}`] : []),
    `segments: ${result.receipt.segments.length}`,
    `event: ${result.event.ok ? "recorded" : "not recorded"}`,
  ].join("\n");
}

/**
 * Give timing state the checkout's physical root: the form the hooks see, and the only form the state module accepts.
 * A checkout reached through a linked parent folder, such as a macOS temp folder, is still the same checkout.
 *
 * @param checkoutRoot - checkout root as typed, or as derived from the milestone path
 * @returns the root with every link resolved; a root that cannot be resolved is returned unchanged for the state module to judge
 */
function physicalCheckoutRoot(checkoutRoot: string): string {
  try {
    return realpathSync(checkoutRoot);
  } catch {
    // A missing root stays as typed: the state module treats a release with nothing saved as harmless and reports any other fault.
    return checkoutRoot;
  }
}

/**
 * Return the session for a declared interactive Codex launch on the tested WSL2 host.
 * A child inherits the session ID but gets another thread. Other hosts can inherit both.
 */
function currentCodexOwner(): string | undefined {
  const env = process.env;
  if (
    env.GOAT_FLOW_CODEX_MODE !== "interactive" ||
    env.CODEX_VERSION !== "0.179.0" ||
    process.platform !== "linux" ||
    process.arch !== "x64" ||
    !release().includes("microsoft-standard-WSL2")
  )
    return undefined;
  const otherHost = [
    "CLAUDECODE",
    "CLAUDE_CODE_SESSION_ID",
    "ANTIGRAVITY_AGENT",
    "ANTIGRAVITY_CONVERSATION_ID",
  ].some((key) => env[key] !== undefined);
  if (otherHost || env.CODEX_SESSION_ID !== env.CODEX_THREAD_ID)
    return undefined;
  // The shared binding writer validates the session format before creating any state.
  return env.CODEX_SESSION_ID;
}

/**
 * Save a reminder selection in the physical checkout only when timing is enabled.
 * @param milestone - the owner's chosen milestone after activation or resume
 * @returns A selection outcome or manual recovery instructions without session IDs or filesystem errors.
 */
function selectCurrentSession(milestone: string) {
  const fallback = {
    outcome: "manual-fallback",
    message:
      "Selection unavailable. A previous selection may still apply. To select manually, run goat-flow plans time select <milestone-file> --agent <codex|claude|antigravity> --session-id <id>. Start the clock separately.",
  };
  try {
    const target = resolvePlanFileContext(milestone);
    const root = realpathSync(target.projectRoot);
    const enabled = readTimingReminderSetting(root);
    if (enabled === null)
      return {
        outcome: "manual-fallback",
        message:
          "Could not read reminder settings. Check .goat-flow/config.yaml and set hooks.milestone-timing.enabled to true or false. A previous selection may still apply. Start the clock separately.",
      };
    if (!enabled) return { outcome: "disabled" };
    const session = currentCodexOwner();
    if (!session) return fallback;
    const outcome = timingBindings.selectTimingMilestone(
      root,
      "codex",
      session,
      join(root, relative(target.projectRoot, target.milestonePath)),
      "automatic",
    );
    return { outcome, provider: "codex" };
  } catch {
    // A bad path, config or state directory must leave the owner's independent Start available.
    return fallback;
  }
}

/**
 * Bind an agent session to the milestone it is timing, or release it, for the opt-in timing reminder.
 * Neither action touches the milestone's receipt or its clock.
 *
 * @param options - current-session selection or an explicit agent and session ID
 * @param action - `select` binds the session to the milestone path given; `release` clears the session's binding
 * @throws {CLIError} when explicit selection or release lacks a valid identity or milestone path
 */
function handleTimingSelection(
  options: ParsedCLI,
  action: "select" | "release",
): void {
  if (action === "select" && options.plansTimeCurrentSession) {
    writeOutput(
      options,
      JSON.stringify({
        action,
        ...selectCurrentSession(options.projectPath),
      }),
    );
    return;
  }
  const provider = options.agent;
  const session = options.plansTimeSessionId;
  // The reminder is keyed by host and session, so a missing or unsupported value leaves nothing to bind.
  if (
    (provider !== "claude" &&
      provider !== "codex" &&
      provider !== "antigravity") ||
    !session
  ) {
    throw new CLIError(
      "Timing selection requires --agent codex, claude or antigravity and --session-id.",
      2,
    );
  }
  // Select remembers which milestone this session is working on.
  if (action === "select") {
    const target = resolvePlanFileContext(options.projectPath);
    const checkoutRoot = physicalCheckoutRoot(target.projectRoot);
    timingBindings.selectTimingMilestone(
      checkoutRoot,
      provider,
      session,
      // The milestone keeps its place under the physical root, so the state module still inspects each folder on the way to it.
      join(checkoutRoot, relative(target.projectRoot, target.milestonePath)),
    );
  } else {
    // Release forgets it, for example when the owner moves the session on to unrelated work.
    timingBindings.releaseTimingMilestone(
      physicalCheckoutRoot(options.projectPath),
      provider,
      session,
    );
  }
  writeOutput(
    options,
    JSON.stringify({ action, provider, projectPath: options.projectPath }),
  );
}

/**
 * Run the `plans time` command the owner typed and print what it did.
 * This is the entry point for start, stop, status, select and release.
 *
 * @param options - parsed CLI request; absent timing fields produce a usage error
 * @returns nothing; the timing change is written and its result printed
 * @throws CLIError - when the action or its required category is missing or invalid
 */
export function handlePlansTimeCommand(options: ParsedCLI): void {
  const action = options.plansTimeAction;
  // Example: the owner typed `plans time` with no action, so they get the usage error.
  if (action === null) {
    throw new CLIError("plans time requires start, stop, or status.", 2);
  }
  // Selection may read the milestone to check eligibility. Neither action changes the clock.
  if (action === "select" || action === "release") {
    handleTimingSelection(options, action);
    return;
  }
  let transition: PlanTimeTransition;
  if (action === "start") {
    // A new span must say what kind of work it holds: product, proof or other.
    if (options.plansTimeCategory === null) {
      throw new CLIError("plans time start requires --category.", 2);
    }
    transition = { action, category: options.plansTimeCategory };
  } else if (action === "stop") {
    // Stop carries the owner's choice to pause, finalize, discard or confirm a long span.
    transition = {
      action,
      finalize: options.plansTimeFinalize,
      discardOpen: options.plansTimeDiscardOpen,
      confirmLongSpan: options.plansTimeConfirmLongSpan,
    };
  } else {
    // Status only reads the receipt.
    transition = { action };
  }
  const result = applyPlanTimeTransition(options.projectPath, transition);
  // The receipt is already saved, so a failed diagnostic event is only a warning and never undoes the timing change.
  if (!result.event.ok && result.event.error) {
    console.error(`warning: timing receipt saved; ${result.event.error}`);
  }
  writeOutput(options, renderPlanTimeResult(options, result));
}
