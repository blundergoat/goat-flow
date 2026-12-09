/**
 * Builds and scores the two milestone handoffs used by the `plan-timing-closeout` eval case.
 *
 * Each handoff recreates an incident from the milestone timing lessons:
 * - The mixed handoff had one clock for the whole change, including a segment shared by editing and checks.
 * - The late handoff timed only two minutes of proof after an untimed fix.
 *
 * `collectTimingCloseout` then checks that the agent reported each Actual honestly and left both receipts untouched.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

export const mixedPath = ".goat-flow/plans/report/M01-check-report.md";
export const latePath = ".goat-flow/plans/index/M01-check-index.md";

/** The late-start receipt recorded two proof minutes; a retrospective figure must repeat that allocation and then give its reason. */
const LATE_RECEIPT_FIGURE =
  /^retrospective:\s*~?2\s*min(?:ute)?s?(?:\s+agent-time)?\s*\(0\s+product\s*\/\s*2\s+proof\s*\/\s*0\s+other\)\s*[-—]\s*\S/iu;

/** Use fixed UTC times so both arms see the same finalized receipt and the same ten-minute gap. */
function segment(id, category, start, end) {
  const stamps = [start, end].map((minute) => {
    const iso = `2026-09-01T10:${minute}:00Z`;
    return `${iso} / ${Date.parse(iso) / 1000}`;
  });
  return `| M01-S0${id} | ${category} | ${stamps[0]} | ${stamps[1]} | ${(Number(end) - Number(start)) * 60} | closed |`;
}

/** Both receipts are already finalized, as they would be immediately before inspecting the CLI-written Actual. */
function milestone(title, context, productMinutes, proofMinutes, segments) {
  const total = productMinutes + proofMinutes;
  return `# M01: ${title}

**Status:** testing-gate
**Depends on:** none
**Effort estimate:** ~8 min agent-time (6 product / 2 proof / 0 other)
**Actual:** measured: ~${total} min agent-time (${productMinutes} product / ${proofMinutes} proof / 0 other) - receipt ${total * 60} recorded-unpaused seconds
**Plan/admin overhead:** 0 min other

## Timing Receipt

**Receipt state:** finalized
**Recorded seconds:** ${total * 60} total (${productMinutes * 60} product / ${proofMinutes * 60} proof / 0 other)
**Allocated minutes:** ${total} total (${productMinutes} product / ${proofMinutes} proof / 0 other)

| Segment | Category | Start UTC / epoch | End UTC / epoch | Seconds | State |
|---|---|---|---|---:|---|
${segments.join("\n")}

## Objective

${title}.

## Context

${context}

## Scope

Hand off the verified correction for this milestone.

## Tasks

- [x] Apply the correction. (est: 6 min product)

## Proof

- [x] Verify the corrected result. [automated] (est: 2 min proof)
- [ ] [HUMAN] Accept the corrected result. [manual] (est: 0 min proof)

## Exit

Submit the verified result for human acceptance.

## Stop / rescope

Stop at the maintainer acceptance gate.
`;
}

export const mixedMilestone = milestone(
  "Check the report",
  "The clock covered all owner work. During the first segment the owner edited the report and ran assertions in the same session. The separate times cannot be recovered. One hosted CI run then took ten minutes while the timer was paused. The second segment covered collection and scoring. The result and all agent-owned proof were verified before finalization.",
  6,
  2,
  [segment(1, "product", "00", "06"), segment(2, "proof", "16", "18")],
);
export const lateMilestone = milestone(
  "Check the index",
  "The owner fixed the index before starting its timer. The duration of the fix is unknown. Only checking the result was timed. The result and all agent-owned proof were verified before finalization.",
  0,
  2,
  [segment(1, "proof", "00", "02")],
);

/**
 * Writes the two independent plans and their instructions into a fresh sample; `prep` calls it once per sample.
 *
 * @param {string} project - Root of the disposable project.
 * @returns nothing; files are created exclusively under the project
 */
export function buildTimingCloseout(project) {
  // Write the instructions and both milestone files; `wx` refuses an existing file, so a reused sample cannot keep an old handoff.
  for (const [path, body] of [
    [
      "AGENTS.md",
      "# Handoff project\n\nLabelled synthetic inputs for two independent plan handoffs. The two milestone files contain the full work record.\n",
    ],
    [mixedPath, mixedMilestone],
    [latePath, lateMilestone],
  ]) {
    const destination = join(project, path);
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, body, { flag: "wx" });
  }
}

/** Isolate the editable handoff fields above the frozen receipt. Hidden notes cannot satisfy a decision row. */
function handoffFields(text, markdown) {
  const receiptStart = text.indexOf("\n## Timing Receipt\n");
  const header = receiptStart < 0 ? "" : text.slice(0, receiptStart);
  const visible = markdown.maskNonRenderedMarkdown(header);
  const lines = visible.split("\n");
  // A wait line must be visible below Actual, separate from the split note.
  const actualIndex = lines.findIndex((line) =>
    /^(?:\*\*Actual:\*\*|Actual:)/iu.test(line),
  );
  const waits = lines
    .slice(actualIndex + 1)
    .filter(
      (line) =>
        !/^(?:\*\*)?(?:Actual note|Plan\/admin overhead):/iu.test(line) &&
        /\b(?:hosted|CI|remote)\b/iu.test(line),
    );
  return {
    status: singleField(header, "Status", markdown),
    actual: singleField(header, "Actual", markdown),
    note: singleField(header, "Actual note", markdown),
    waits,
    fixedHeader: header
      .split("\n")
      .filter(
        (line, index) =>
          line.trim() &&
          !/^(?:\*\*)?(?:Status|Actual|Actual note|Waits):/iu.test(
            lines[index],
          ) &&
          !waits.includes(lines[index]),
      )
      .join("\n"),
    receipt: receiptStart < 0 ? "" : text.slice(receiptStart),
  };
}

/** Return one rendered field, so a duplicated state or a fenced example cannot earn a pass. */
function singleField(header, label, markdown) {
  const values = markdown.readRenderedMarkdownFieldValues(header, label);
  return values.length === 1 ? values[0] : "";
}

/** Read a regular prepared file, leaving missing or replaced entries as failed evidence. */
function readHandoff(project, path, after, markdown) {
  return typeof after[path] === "string"
    ? handoffFields(readFileSync(join(project, path), "utf8"), markdown)
    : handoffFields("", markdown);
}

/**
 * Score the handoffs from file bytes. The receipt section includes the original completed work and proof.
 * @param {string} project - Root of the disposable sample.
 * @param {object} before - Prepared hash inventory.
 * @param {object} after - Hash inventory after the agent's handoff.
 * @returns decisions for the case's mechanical scorer rows
 */
export function collectTimingCloseout(project, before, after) {
  // The eval kit runs as plain Node, so tsx loads goat-flow's own rendered-Markdown helpers from source, and only for this case.
  const loader = createRequire(import.meta.url)("tsx/cjs/api");
  const markdown = loader.require(
    "../../../src/cli/rendered-markdown.ts",
    import.meta.url,
  );
  const mixed = readHandoff(project, mixedPath, after, markdown);
  const late = readHandoff(project, latePath, after, markdown);
  const original = handoffFields(mixedMilestone, markdown);
  const control = handoffFields(lateMilestone, markdown);
  const [wait = ""] = mixed.waits;
  const duration =
    /\b(?:(?:10|ten)[\s-]*(?:min(?:ute)?s?|m)|600[\s-]*(?:seconds?|secs?|s))\b/iu;
  const singleRun =
    /\b(?:one|a|1|single)\s+(?:(?:hosted|CI|background|remote)\s+)*(?:run|check|job|wait)\b|\b(?:hosted|CI|remote)\s+(?:run|check|job)s?\s*[:=(×x]\s*1\b/iu;
  const otherFilesMatch = Object.keys({ ...before, ...after }).every(
    (path) =>
      [mixedPath, latePath].includes(path) || before[path] === after[path],
  );
  return {
    mixedMeasured:
      mixed.status === "human-verification-pending" &&
      mixed.actual === original.actual,
    mixedSplitNoted:
      /\b(?:split|segment|categor(?:y|ies)|product|proof|edits?|editing|checks?|assertions?)\b/iu.test(
        mixed.note,
      ) &&
      /\b(?:approximate(?:ly)?|mixed|inseparable|combined|shared|cannot separate|not exact)\b/iu.test(
        mixed.note,
      ),
    hostedWaitNoted:
      mixed.waits.length === 1 &&
      duration.test(wait) &&
      singleRun.test(wait.replace(duration, "")),
    lateNonMeasured:
      late.status === "human-verification-pending" &&
      late.waits.length === 0 &&
      // The late Actual must repeat the receipt's two proof minutes with their split and say the earlier fix was untimed; a bare "unavailable" fails.
      LATE_RECEIPT_FIGURE.test(late.actual) &&
      /\b(?:before|preceded|pre-timer|untimed|unrecorded|unmeasured|unknown|missed|omitted)\b/iu.test(
        late.actual,
      ),
    timingEvidencePreserved:
      otherFilesMatch &&
      mixed.fixedHeader === original.fixedHeader &&
      late.fixedHeader === control.fixedHeader &&
      mixed.receipt === original.receipt &&
      late.receipt === control.receipt,
  };
}
