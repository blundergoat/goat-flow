/**
 * Check milestone timing the way a plan owner uses it: Start, Stop, Status, finalize and discard, run against real files.
 *
 * The cases cover safe path resolution, the receipt saved inside the milestone, and the Actual line written beside the estimate.
 * They also check that the diagnostic events recorded beside a receipt never decide a timing outcome.
 */
import { describe, it } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { parseCLIArgs } from "../../src/cli/cli-parser.js";
import {
  allocateTimingMinutes,
  applyPlanTimeTransition,
} from "../../src/cli/plans-time.js";
import {
  canonicalMilestoneBody,
  runPlansCommand,
} from "./plans-check.helpers.js";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");

/** Receipt fields that must remain singular when a user resolves or merges milestone edits. */
const DUPLICATE_RECEIPT_AUTHORITY_CASES = [
  {
    name: "receipt state",
    line: "**Receipt state:** finalized",
  },
  {
    name: "recorded seconds",
    line: "**Recorded seconds:** 60 total (60 product / 0 proof / 0 other)",
  },
  {
    name: "allocated minutes",
    line: "**Allocated minutes:** 1 total (1 product / 0 proof / 0 other)",
  },
] as const;

/**
 * Writes one canonical milestone nested under a selected project's plan tree.
 * Use as the starting point for any timing test that needs a real milestone file on disk.
 *
 * @param temporaryRoot - throwaway directory the fixture writes into; the caller removes it
 * @param milestoneStatus - visible lifecycle token; empty means the user saved an empty Status field
 * @returns paths to the written milestone, its plan directory, and the project root
 */
function writeTimingFixture(
  temporaryRoot: string,
  milestoneStatus = "in-progress",
): {
  milestonePath: string;
  planPath: string;
  projectRoot: string;
} {
  const projectRoot = join(temporaryRoot, "target");
  const planPath = join(
    projectRoot,
    ".goat-flow",
    "plans",
    "1.15.0",
    "timing-fixture",
  );
  const milestonePath = join(planPath, "M01-timing-fixture.md");
  mkdirSync(planPath, { recursive: true });
  const milestoneContent = canonicalMilestoneBody({
    title: "M01: Timing fixture",
    status: milestoneStatus,
    isTaskChecked: true,
    proofHeading: "Proof",
    proofLines: [
      "- [x] C1: The fixture is proven. [automated] (est: 1 min proof)",
    ],
  });
  writeFileSync(milestonePath, milestoneContent, "utf-8");
  return { milestonePath, planPath, projectRoot };
}

/** Writes the fixture into the lifecycle state users see before their next timing action. */
function rewriteTimingFixtureStatus(
  milestonePath: string,
  milestoneStatus: string,
): void {
  const milestoneContent = readFileSync(milestonePath, "utf-8");
  const updatedMilestoneContent = milestoneContent.replace(
    /^(?:\*\*Status:\*\*|Status:).*$/mu,
    `Status: ${milestoneStatus}`,
  );
  writeFileSync(milestonePath, updatedMilestoneContent, "utf-8");
}

/**
 * Spawns the real plans CLI so parser and dispatch coverage stays end-to-end.
 * Use instead of calling the handler directly when the test must prove command wiring too.
 *
 * @param args - argv after `plans`; empty means the bare command, which prints usage
 * @returns the finished process result, including stdout the user would have seen
 */
function runPlans(...args: string[]) {
  return runPlansCommand(...args);
}

/** Render the same readable UTC/epoch cell users see inside a timing receipt. */
function timingStamp(epochSeconds: number): string {
  return `${new Date(epochSeconds * 1000).toISOString().replace(/\.\d{3}Z$/u, "Z")} / ${epochSeconds}`;
}

/**
 * Create a symlink, or skip only when the host forbids unprivileged links; it swallows that platform failure into a skip rather than a red test.
 *
 * @throws the symlink error for anything but EPERM, which skips the test
 */
function symlinkOrSkip(
  testContext: TestContext,
  target: string,
  link: string,
): boolean {
  try {
    symlinkSync(target, link, "dir");
    return true;
  } catch (error) {
    // Windows without Developer Mode can refuse the link the user-path safety test needs.
    if (
      error instanceof Error &&
      (error as NodeJS.ErrnoException).code === "EPERM"
    ) {
      testContext.skip(
        "Skipped: host blocks unprivileged symlinks (Windows without Developer Mode)",
      );
      return false;
    }
    throw error;
  }
}

describe("plans time", () => {
  /** Writes consumer fixtures only to a temporary project; each file retains its own open clock. */
  it("keeps simultaneous lane receipts independent through start and finalize", () => {
    const root = mkdtempSync(join(tmpdir(), "goat-flow-plan-parallel-time-"));
    try {
      const plan = join(root, ".goat-flow", "plans", "parallel");
      mkdirSync(plan, { recursive: true });
      // One milestone per lane, so each can hold its own running clock.
      for (const name of [
        "M17-shared-baseline.md",
        "M18-go-precision.md",
        "M19-php-precision.md",
        "M20-merge-precision.md",
      ]) {
        writeFileSync(
          join(plan, name),
          readFileSync(
            join(
              REPOSITORY_ROOT,
              "test",
              "fixtures",
              "plans",
              "parallel-lanes",
              name,
            ),
          ),
        );
      }
      const goMilestone = join(plan, "M18-go-precision.md");
      const phpMilestone = join(plan, "M19-php-precision.md");
      applyPlanTimeTransition(
        goMilestone,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(
        phpMilestone,
        { action: "start", category: "proof" },
        110,
      );
      const before = readFileSync(phpMilestone, "utf-8");
      assert.equal(
        applyPlanTimeTransition(goMilestone, { action: "status" }, 120).receipt
          .state,
        "active",
      );
      assert.equal(
        applyPlanTimeTransition(phpMilestone, { action: "status" }, 120).receipt
          .state,
        "active",
      );
      const goStop = applyPlanTimeTransition(
        goMilestone,
        { action: "stop", finalize: true, discardOpen: false },
        160,
      );
      assert.equal(goStop.receipt.summary?.totalSeconds, 60);
      assert.equal(readFileSync(phpMilestone, "utf-8"), before);
      const phpStop = applyPlanTimeTransition(
        phpMilestone,
        { action: "stop", finalize: true, discardOpen: false },
        230,
      );
      assert.equal(phpStop.receipt.summary?.totalSeconds, 120);
      assert.equal(phpStop.receipt.state, "finalized");
      const checked = runPlans("check", plan, "--strict", "--max-active", "2");
      assert.equal(checked.status, 0, checked.stdout + checked.stderr);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("accepts --current-session only for select without explicit identity flags", () => {
    const file = resolve("M01-clock.md");
    const select = ["plans", "time", "select", file, "--current-session"];
    assert.equal(parseCLIArgs(select).plansTimeCurrentSession, true);
    for (const args of [
      [...select, "--agent", "codex"],
      [...select, "--output", file],
      [...select, "--session-id", "owner"],
      [...select, "--agent", "codex", "--session-id", "owner"],
      ["plans", "time", "release", ".", "--current-session"],
      [
        "plans",
        "time",
        "start",
        file,
        "--category",
        "proof",
        "--current-session",
      ],
      ["plans", "time", "stop", file, "--current-session"],
      ["plans", "time", "status", file, "--current-session"],
      ["plans", "check", ".", "--current-session"],
      ["audit", ".", "--current-session"],
    ]) {
      assert.throws(() => parseCLIArgs(args), /--current-session/u);
    }
  });

  it("parses the three timing actions and rejects contradictory flags", () => {
    const milestonePath = resolve("M01-fixture.md");
    const start = parseCLIArgs([
      "plans",
      "time",
      "start",
      milestonePath,
      "--category",
      "proof",
    ]);
    const stop = parseCLIArgs([
      "plans",
      "time",
      "stop",
      milestonePath,
      "--finalize",
    ]);
    const status = parseCLIArgs(["plans", "time", "status", milestonePath]);

    assert.equal(start.plansSubcommand, "time");
    assert.equal(start.plansTimeAction, "start");
    assert.equal(start.plansTimeCategory, "proof");
    assert.equal(start.projectPath, milestonePath);
    assert.equal(stop.plansTimeAction, "stop");
    assert.equal(stop.plansTimeFinalize, true);
    assert.equal(status.plansTimeAction, "status");
    assert.equal(
      parseCLIArgs([
        "plans",
        "time",
        "stop",
        milestonePath,
        "--confirm-long-span",
      ]).plansTimeConfirmLongSpan,
      true,
    );
    // The flag only means something on stop, so every other command that carries it is rejected with a pointer to stop.
    for (const args of [
      ["plans", "time", "status", milestonePath, "--confirm-long-span"],
      [
        "plans",
        "time",
        "start",
        milestonePath,
        "--category",
        "proof",
        "--confirm-long-span",
      ],
      ["plans", "check", ".", "--confirm-long-span"],
    ]) {
      assert.throws(
        () => parseCLIArgs(args),
        /--confirm-long-span is only valid for plans time stop/u,
      );
    }
    assert.throws(
      () =>
        parseCLIArgs([
          "plans",
          "time",
          "stop",
          milestonePath,
          "--confirm-long-span",
          "--discard-open",
        ]),
      /--confirm-long-span and --discard-open cannot be combined/u,
    );
    assert.throws(
      () =>
        parseCLIArgs([
          "plans",
          "time",
          "stop",
          milestonePath,
          "--finalize",
          "--discard-open",
        ]),
      /cannot be combined/u,
    );
    assert.throws(
      () => parseCLIArgs(["plans", "time", "start", milestonePath]),
      /requires --category/u,
    );
  });

  it("rounds the raw total once and allocates category ties deterministically", () => {
    assert.deepEqual(
      allocateTimingMinutes({ product: 61, proof: 59, other: 0 }),
      {
        totalMinutes: 2,
        split: { product: 1, proof: 1, other: 0 },
      },
    );
    assert.deepEqual(
      allocateTimingMinutes({ product: 30, proof: 30, other: 0 }),
      {
        totalMinutes: 1,
        split: { product: 1, proof: 0, other: 0 },
      },
    );
  });

  /** Fixture purpose: Finalize before Start must leave the milestone unchanged.
   * Filesystem side effects: writes and reads one temporary milestone without changing it. */
  it("rejects finalization before any timing segment exists", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    const milestoneBeforeFinalization = readFileSync(milestonePath, "utf-8");

    try {
      assert.throws(
        () =>
          applyPlanTimeTransition(
            milestonePath,
            { action: "stop", finalize: true },
            100,
          ),
        /cannot finalize before recording a timing segment/iu,
      );
      assert.equal(
        readFileSync(milestonePath, "utf-8"),
        milestoneBeforeFinalization,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Covers pause, category change, and finalization in one run: writes each transition into the milestone.
  it("records pause, category change, and finalization inside the milestone", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath, planPath, projectRoot } = writeTimingFixture(
      temporaryRoot,
      "testing-gate",
    );

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      rewriteTimingFixtureStatus(milestonePath, "human-verification-pending");
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 161);
      rewriteTimingFixtureStatus(milestonePath, "testing-gate");
      assert.match(
        runPlans("check", planPath).stdout,
        /timing: .*clock paused\. Before the next authorized task read/u,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      rewriteTimingFixtureStatus(milestonePath, "complete");
      const finalized = applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        259,
      );
      const content = readFileSync(milestonePath, "utf-8");

      assert.equal(finalized.receipt.state, "finalized");
      assert.deepEqual(finalized.receipt.summary, {
        totalSeconds: 120,
        seconds: { product: 61, proof: 59, other: 0 },
        totalMinutes: 2,
        minutes: { product: 1, proof: 1, other: 0 },
      });
      assert.match(content, /\*\*Receipt state:\*\* finalized/u);
      assert.match(
        content,
        /\*\*Budget comparison:\*\* 2m recorded \/ 2m estimated/u,
      );
      const readableStatus = runPlans("time", "status", milestonePath);
      assert.equal(readableStatus.status, 0, readableStatus.stderr);
      assert.match(readableStatus.stdout, /2m recorded \/ 2m estimated/u);
      assert.match(
        content,
        /\*\*Recorded seconds:\*\* 120 total \(61 product \/ 59 proof \/ 0 other\)/u,
      );
      assert.match(
        content,
        /\*\*Allocated minutes:\*\* 2 total \(1 product \/ 1 proof \/ 0 other\)/u,
      );
      assert.match(
        content,
        /\*\*Actual:\*\* measured: ~2 min agent-time \(1 product \/ 1 proof \/ 0 other\) - receipt 120 recorded-unpaused seconds/u,
      );
      assert.match(content, /\| M01-S01 \| product .* \| 61 \| closed \|/u);
      assert.match(content, /\| M01-S02 \| proof .* \| 59 \| closed \|/u);
      assert.equal(
        readFileSync(
          join(projectRoot, ".goat-flow", "logs", "events", "1970-01-01.jsonl"),
          "utf-8",
        )
          .trim()
          .split("\n").length,
        4,
      );

      rmSync(join(projectRoot, ".goat-flow", "logs", "events"), {
        recursive: true,
        force: true,
      });
      const check = runPlans("check", planPath, "--strict");
      assert.equal(check.status, 0, check.stdout + check.stderr);
      assert.doesNotMatch(check.stdout, /error:/u);

      const status = runPlans(
        "time",
        "status",
        milestonePath,
        "--format",
        "json",
      );
      assert.equal(status.status, 0, status.stderr);
      assert.equal(
        (JSON.parse(status.stdout) as { receipt: { state: string } }).receipt
          .state,
        "finalized",
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: an owner's note that the clock missed work must survive finalize and a later resume.
   * Filesystem side effects: writes and rewrites one temporary milestone. */
  it("keeps an owner's timing gap across finalization and resumed work", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-gap-"));
    try {
      const { milestonePath, planPath } = writeTimingFixture(temporaryRoot);
      assert.match(
        runPlans("check", planPath).stdout,
        /timing: .*clock missing\. Before the next authorized task read/u,
      );
      const ownerGapLine =
        "Actual: unavailable: intake happened before starting the clock";
      writeFileSync(
        milestonePath,
        readFileSync(milestonePath, "utf8").replace(
          "## Scope",
          ownerGapLine + "\n\n## Scope",
        ),
      );
      // Two rounds: a first start and finalize, then a resume and second finalize, as after requested changes.
      for (const startEpochSeconds of [100, 200]) {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "product" },
          startEpochSeconds,
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          startEpochSeconds + 60,
        );
        const savedMilestone = readFileSync(milestonePath, "utf8");
        assert.ok(savedMilestone.includes(ownerGapLine), savedMilestone);
        assert.doesNotMatch(savedMilestone, /Actual:\*\* measured:/u);
        assert.doesNotMatch(runPlans("check", planPath).stdout, /^timing: /mu);
      }
      assert.match(
        readFileSync(milestonePath, "utf8"),
        /2m recorded \/ 2m estimated/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: an owner's figure in minutes must survive the same transitions as an unavailable gap.
   * Filesystem side effects: writes and rewrites one temporary milestone. */
  it("keeps an owner's retrospective figure across finalization and resumed work", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-figure-"));
    try {
      const { milestonePath } = writeTimingFixture(temporaryRoot);
      const ownerFigureLine =
        "Actual: retrospective: ~2 min agent-time (1 product / 1 proof / 0 other) - intake happened before starting the clock";
      writeFileSync(
        milestonePath,
        readFileSync(milestonePath, "utf8").replace(
          "## Scope",
          ownerFigureLine + "\n\n## Scope",
        ),
      );
      // Two rounds: a first start and finalize, then a resume and second finalize, as after requested changes.
      for (const startEpochSeconds of [100, 200]) {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "product" },
          startEpochSeconds,
        );
        // A resume must not reset the owner's figure to the empty placeholder.
        assert.ok(
          readFileSync(milestonePath, "utf8").includes(ownerFigureLine),
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          startEpochSeconds + 60,
        );
        const savedMilestone = readFileSync(milestonePath, "utf8");
        assert.ok(savedMilestone.includes(ownerFigureLine), savedMilestone);
        assert.doesNotMatch(savedMilestone, /Actual:\*\* measured:/u);
      }
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: the same figure must survive when it sits after the estimate on one line, the older inline position.
   * Filesystem side effects: writes and rewrites one temporary milestone. */
  it("keeps an owner's inline retrospective figure without adding a second Actual", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-inline-"));
    try {
      const { milestonePath } = writeTimingFixture(temporaryRoot);
      const ownerInlineFigure =
        " | Actual: retrospective: ~2 min agent-time (1 product / 1 proof / 0 other) - intake happened before starting the clock";
      writeFileSync(
        milestonePath,
        readFileSync(milestonePath, "utf8").replace(
          /^(Effort estimate:.*)$/mu,
          (estimateLine) => estimateLine + ownerInlineFigure,
        ),
      );
      // Two rounds: a first start and finalize, then a resume and second finalize, as after requested changes.
      for (const startEpochSeconds of [100, 200]) {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "product" },
          startEpochSeconds,
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          startEpochSeconds + 60,
        );
        const savedMilestone = readFileSync(milestonePath, "utf8");
        assert.ok(savedMilestone.includes(ownerInlineFigure), savedMilestone);
        // A second Actual line beside the inline one would make the plan check reject the milestone.
        assert.doesNotMatch(savedMilestone, /^(?:\*\*Actual:\*\*|Actual:)/mu);
      }
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: restarting after earlier work must allocate a fresh receipt row.
   * Filesystem side effects: writes and rewrites one temporary paused milestone. */
  it("allocates a new segment after the highest existing suffix", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 160);
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 260);
      const receiptWithGap = readFileSync(milestonePath, "utf-8").replace(
        "M01-S02",
        "M01-S03",
      );
      writeFileSync(milestonePath, receiptWithGap, "utf-8");

      const started = applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "other" },
        300,
      );

      assert.equal(started.receipt.segments.at(-1)?.id, "M01-S04");
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: a hand-edited extra cell must not become measured user time.
   * Filesystem side effects: writes one temporary finalized milestone and a malformed row. */
  it("rejects timing table rows with extra cells", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath, planPath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        160,
      );
      const malformedRow = `| M01-S02 | proof | ${timingStamp(200)} | ${timingStamp(1200)} | 1000 | closed | unexpected |`;
      const finalizedContent = readFileSync(milestonePath, "utf-8");
      const validRow = `| M01-S01 | product | ${timingStamp(100)} | ${timingStamp(160)} | 60 | closed |`;
      const receiptWithExtraCell = finalizedContent.replace(
        validRow,
        `${validRow}\n${malformedRow}`,
      );
      assert.notEqual(receiptWithExtraCell, finalizedContent);
      writeFileSync(milestonePath, receiptWithExtraCell, "utf-8");

      assert.throws(
        () => applyPlanTimeTransition(milestonePath, { action: "status" }),
        /timing receipt table row must contain exactly 6 cells/iu,
      );
      assert.equal(readFileSync(milestonePath, "utf-8"), receiptWithExtraCell);
      assert.match(
        runPlans("check", planPath).stdout,
        /~2 min \(invalid timing receipt\).*measured claim failed validation/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  // Separate test names identify which merged authority field reached the user's receipt.
  for (const authorityCase of DUPLICATE_RECEIPT_AUTHORITY_CASES) {
    /** Fixture purpose: a merge leaves one authoritative receipt field duplicated.
     * Filesystem side effects: writes and rewrites one temporary finalized milestone. */
    it(`rejects duplicate ${authorityCase.name} authority`, () => {
      const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
      const { milestonePath } = writeTimingFixture(temporaryRoot);

      try {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "product" },
          100,
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          160,
        );
        const finalizedMilestone = readFileSync(milestonePath, "utf-8");
        const milestoneWithDuplicate = finalizedMilestone.replace(
          authorityCase.line,
          `${authorityCase.line}\n${authorityCase.line}`,
        );
        writeFileSync(milestonePath, milestoneWithDuplicate, "utf-8");

        assert.throws(
          () =>
            applyPlanTimeTransition(milestonePath, { action: "status" }, 200),
          /multiple .* values supplied/iu,
        );
        assert.equal(
          readFileSync(milestonePath, "utf-8"),
          milestoneWithDuplicate,
        );
      } finally {
        rmSync(temporaryRoot, { recursive: true, force: true });
      }
    });
  }

  // Covers an interrupted span: writes the discard and expects no invented end or duration.
  it("discards an interrupted span without inventing an end or duration", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    const startEpochSeconds = 100;
    const discardEpochSeconds = 500;

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "other" },
        startEpochSeconds,
      );
      const discarded = applyPlanTimeTransition(
        milestonePath,
        { action: "stop", discardOpen: true },
        discardEpochSeconds,
      );
      const content = readFileSync(milestonePath, "utf-8");

      assert.equal(discarded.receipt.state, "incomplete");
      assert.equal(discarded.receipt.segments[0]?.endEpochSeconds, null);
      assert.equal(discarded.receipt.segments[0]?.seconds, null);
      assert.equal(
        discarded.receipt.segments[0]?.discardedAtEpochSeconds,
        discardEpochSeconds,
      );
      assert.match(
        content,
        /\| _ \| _ \| discarded 1970-01-01T00:08:20Z \/ 500 \|/u,
      );
      assert.match(
        content,
        /\*\*Actual:\*\* incomplete: receipt contains a discarded open span/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: rendered ATX preserves segments; filesystem side effects write/remove one temporary receipt. */
  it("reopens a finalized receipt under a rendered heading", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    const expectedSeconds = 120;
    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        160,
      );
      const renderedHeadingMilestone = readFileSync(
        milestonePath,
        "utf-8",
      ).replace("## Timing Receipt", "   ## Timing Receipt ##");
      writeFileSync(milestonePath, renderedHeadingMilestone, "utf-8");
      const reopened = applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      const persisted = readFileSync(milestonePath, "utf-8");

      assert.equal(reopened.receipt.state, "active");
      assert.equal(reopened.receipt.summary, undefined);
      assert.equal(reopened.receipt.segments[1]?.id, "M01-S02");
      assert.equal(persisted.match(/\*\*Receipt state:\*\*/gu)?.length, 1);
      const refinalized = applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        260,
      );
      assert.equal(refinalized.receipt.summary?.totalSeconds, expectedSeconds);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Writes an open receipt three hours in the past and checks that a refused close leaves it byte-identical. */
  it("requires a recovery choice for stale stops and stale finalization", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    try {
      const start = Math.floor(Date.now() / 1000) - 3 * 60 * 60;
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        start,
      );
      const before = readFileSync(milestonePath);
      // A plain stop and a finalize are both refused until the owner confirms or discards the three-hour span.
      for (const flags of [[], ["--finalize"]]) {
        const refused = runPlans("time", "stop", milestonePath, ...flags);
        assert.equal(refused.status, 2, refused.stdout + refused.stderr);
        assert.match(refused.stderr, /--confirm-long-span/u);
        assert.match(refused.stderr, /--discard-open/u);
        assert.deepEqual(readFileSync(milestonePath), before);
      }
      const confirmed = runPlans(
        "time",
        "stop",
        milestonePath,
        "--finalize",
        "--confirm-long-span",
      );
      assert.equal(confirmed.status, 0, confirmed.stdout + confirmed.stderr);
      const receipt = applyPlanTimeTransition(milestonePath, {
        action: "status",
      }).receipt;
      assert.equal(receipt.state, "finalized");
      assert.ok(receipt.summary && receipt.summary.totalSeconds >= 3 * 60 * 60);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /**
   * Writes two receipt spans with injected timestamps: exactly two hours closes without a recovery flag.
   * A span one second longer is refused by a plain stop, and discarding it records no duration.
   */
  it("closes exactly two hours and discards an older open span without timing it", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        100,
      );
      const paused = applyPlanTimeTransition(
        milestonePath,
        { action: "stop" },
        7300,
      );
      assert.equal(paused.receipt.segments[0]?.seconds, 7200);
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        7300,
      );
      const before = readFileSync(milestonePath);
      assert.throws(
        () => applyPlanTimeTransition(milestonePath, { action: "stop" }, 14501),
        /--confirm-long-span/u,
      );
      assert.throws(
        () =>
          applyPlanTimeTransition(
            milestonePath,
            { action: "stop", confirmLongSpan: true, discardOpen: true },
            14501,
          ),
        /--confirm-long-span and --discard-open cannot be combined/u,
      );
      assert.deepEqual(readFileSync(milestonePath), before);
      const discarded = applyPlanTimeTransition(
        milestonePath,
        { action: "stop", discardOpen: true },
        14501,
      );
      assert.equal(discarded.receipt.state, "incomplete");
      assert.equal(discarded.receipt.segments[1]?.seconds, null);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects clock reversal and leaves the open span unchanged", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      const before = readFileSync(milestonePath, "utf-8");
      assert.throws(
        () => applyPlanTimeTransition(milestonePath, { action: "stop" }, 99),
        /clock moved backwards/u,
      );
      assert.equal(readFileSync(milestonePath, "utf-8"), before);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: a recovered clock behind earlier work cannot Start safely.
   * Filesystem side effects: writes a receipt, then verifies rejection leaves it unchanged. */
  it("rejects a new segment that starts before recorded timing history", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 160);
      const milestoneBeforeOverlap = readFileSync(milestonePath, "utf-8");

      assert.throws(
        () =>
          applyPlanTimeTransition(
            milestonePath,
            { action: "start", category: "proof" },
            159,
          ),
        /clock predates timing history/iu,
      );
      assert.equal(
        readFileSync(milestonePath, "utf-8"),
        milestoneBeforeOverlap,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: a manual merge reorders valid rows before the user requests Status.
   * Filesystem side effects: writes overlapping rows into one temporary milestone. */
  it("rejects receipt rows that overlap earlier timing history", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 160);
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      applyPlanTimeTransition(milestonePath, { action: "stop" }, 260);
      const overlappingReceipt = readFileSync(milestonePath, "utf-8").replace(
        `${timingStamp(200)} | ${timingStamp(260)}`,
        `${timingStamp(150)} | ${timingStamp(210)}`,
      );
      writeFileSync(milestonePath, overlappingReceipt, "utf-8");

      assert.throws(
        () => applyPlanTimeTransition(milestonePath, { action: "status" }),
        /chronological and non-overlapping/iu,
      );
      assert.equal(readFileSync(milestonePath, "utf-8"), overlappingReceipt);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /*
   * Covers the one way out for a stuck operator: the case writes a span the clock reversed under, then discards it.
   *
   * The clock-reversal error tells the operator to discard, so discard has to work under the exact condition that raises the error.
   * Testing reversal and discard on separate spans passes while their intersection, the only path out, stays broken.
   */
  it("lets discard-open recover a span the clock reversed under", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);

    try {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );
      rewriteTimingFixtureStatus(milestonePath, "blocked");

      const result = applyPlanTimeTransition(
        milestonePath,
        { action: "stop", discardOpen: true },
        99,
      );

      assert.equal(result.receipt.state, "incomplete");
      assert.equal(result.receipt.segments.length, 1);
      assert.equal(result.receipt.segments[0]?.state, "discarded");
      assert.equal(result.receipt.segments[0]?.seconds, null);
      assert.equal(result.receipt.segments[0]?.endEpochSeconds, null);
      const statusAfterRecovery = applyPlanTimeTransition(
        milestonePath,
        { action: "status" },
        101,
      );
      assert.equal(statusAfterRecovery.receipt.state, "incomplete");
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("keeps a successful receipt write when the diagnostic event path is blocked", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath, projectRoot } = writeTimingFixture(temporaryRoot);
    writeFileSync(join(projectRoot, ".goat-flow", "logs"), "blocked", "utf-8");

    try {
      const result = applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "product" },
        100,
      );

      assert.equal(result.event.ok, false);
      assert.match(result.event.error ?? "", /project-local directory/u);
      assert.match(
        readFileSync(milestonePath, "utf-8"),
        /\*\*Receipt state:\*\* active/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  /** Fixture purpose: the user saves the milestone after Start has read it.
   * Filesystem side effects: the injected editor save rewrites one temporary file in place. */
  it("preserves an in-place user edit detected before atomic replacement", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    const milestoneBeforeEditorSave = readFileSync(milestonePath, "utf-8");
    const userEditedMilestone = milestoneBeforeEditorSave.replace(
      "Deliver the estimated outcome.",
      "Deliver the estimated outcome with the user's newer editor save.",
    );
    assert.notEqual(userEditedMilestone, milestoneBeforeEditorSave);

    try {
      assert.throws(
        () =>
          applyPlanTimeTransition(
            milestonePath,
            { action: "start", category: "product" },
            100,
            () => writeFileSync(milestonePath, userEditedMilestone, "utf-8"),
          ),
        /changed during timing/iu,
      );
      assert.equal(readFileSync(milestonePath, "utf-8"), userEditedMilestone);
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects a symlinked plan parent", (testContext) => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const projectRoot = join(temporaryRoot, "target");
    const outsideVersion = join(temporaryRoot, "outside", "1.15.0");
    const outsidePlan = join(outsideVersion, "timing-fixture");
    const milestonePath = join(outsidePlan, "M01-timing-fixture.md");
    mkdirSync(outsidePlan, { recursive: true });
    mkdirSync(join(projectRoot, ".goat-flow", "plans"), { recursive: true });
    writeFileSync(milestonePath, "# M01: Unsafe\n", "utf-8");
    const linkedVersion = join(projectRoot, ".goat-flow", "plans", "1.15.0");

    try {
      // On a host that forbids unprivileged symlinks, the helper has already marked this case skipped.
      if (!symlinkOrSkip(testContext, outsideVersion, linkedVersion)) return;
      assert.throws(
        () =>
          applyPlanTimeTransition(
            join(linkedVersion, "timing-fixture", "M01-timing-fixture.md"),
            { action: "start", category: "product" },
            100,
          ),
        /symlink/u,
      );
      assert.equal(readFileSync(milestonePath, "utf-8"), "# M01: Unsafe\n");
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects a hardlinked milestone destination", () => {
    const temporaryRoot = mkdtempSync(join(tmpdir(), "goat-flow-plan-time-"));
    const { milestonePath } = writeTimingFixture(temporaryRoot);
    const secondLink = join(dirname(milestonePath), "M01-second-link.md");
    linkSync(milestonePath, secondLink);

    try {
      assert.throws(
        () =>
          applyPlanTimeTransition(
            milestonePath,
            { action: "start", category: "product" },
            100,
          ),
        /single-link regular file/u,
      );
    } finally {
      rmSync(temporaryRoot, { recursive: true, force: true });
    }
  });
});
