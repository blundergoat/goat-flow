/**
 * Check where `plans time` puts a milestone's Timing Receipt and what it leaves alone.
 *
 * A first receipt goes at the end of the file, so the objective stays at the top. A later update changes only the receipt's own lines, so an
 * owner's notes survive. A write that would leave the receipt hidden or unreadable is refused before the milestone changes.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { parseMilestoneMarkdown } from "../../src/cli/plans-export.js";
import { applyPlanTimeTransition } from "../../src/cli/plans-time.js";
import { maskNonRenderedMarkdown } from "../../src/cli/rendered-markdown.js";
import {
  canonicalMilestoneBody,
  receiptStamp,
  runPlansCheck,
} from "./plans-check.helpers.js";

const TRAILING_NOTE =
  "Owner note: the 09:40 gap was a fire drill 🔥, not work.\n";
const EMOJI_COMMENT =
  "<!-- 💡💡💡 Ask Priya before changing the import order. -->\n";

/**
 * Give a test one saved milestone to time.
 * Filesystem side effects: writes a temporary plan folder and deletes it when the test ends, even after a failure.
 *
 * @param body - milestone Markdown exactly as the owner saved it
 * @param check - assertions to run against the written milestone and its plan folder
 */
function withMilestone(
  body: string,
  check: (milestonePath: string, planPath: string) => void,
): void {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-receipt-placement-"));
  const planPath = join(root, ".goat-flow", "plans", "placement");
  const milestonePath = join(planPath, "M01-placement.md");
  mkdirSync(planPath, { recursive: true });
  writeFileSync(milestonePath, body, "utf-8");
  try {
    check(milestonePath, planPath);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** Build a strict-valid milestone whose work is done, so a finalized receipt can pass the plan check. */
function finishedMilestone(): string {
  return canonicalMilestoneBody({
    title: "M01: Placement",
    status: "in-progress",
    isTaskChecked: true,
    proofHeading: "Proof",
    proofLines: [
      "- [x] C1: The placement is proven. [automated] (est: 1 min proof)",
    ],
  });
}

/** Render a paused receipt with one closed minute, as an earlier Start and Stop would have saved it. */
function pausedReceipt(): string {
  return [
    "## Timing Receipt",
    "",
    "**Budget comparison:** 1m recorded / 2m estimated",
    "**Receipt state:** paused",
    "",
    "| Segment | Category | Start UTC / epoch | End UTC / epoch | Seconds | State |",
    "|---|---|---|---|---:|---|",
    `| M01-S01 | product | ${receiptStamp(100)} | ${receiptStamp(160)} | 60 | closed |`,
    "",
  ].join("\n");
}

/** Start and pause one minute of product work on the selected milestone. */
function recordOneMinute(milestonePath: string, startedAt: number): void {
  applyPlanTimeTransition(
    milestonePath,
    { action: "start", category: "product" },
    startedAt,
  );
  applyPlanTimeTransition(milestonePath, { action: "stop" }, startedAt + 60);
}

describe("plans time: first receipt", () => {
  // Owners' editors end files differently, and none of those endings may be trimmed to make room for the receipt.
  for (const [name, ending] of [
    ["one final newline", "\n"],
    ["no final newline", ""],
    ["blank lines and trailing spaces", "  \n\n\n"],
    [
      "a closed code fence",
      "\n\n```text\n## Timing Receipt\nan example, not a receipt\n```\n",
    ],
  ] as const) {
    it(`goes after every section when the file ends with ${name}`, () => {
      const body = `${finishedMilestone().trimEnd()}${ending}`;
      withMilestone(body, (milestonePath) => {
        recordOneMinute(milestonePath, 200);
        const saved = readFileSync(milestonePath, "utf-8");
        assert.equal(saved.slice(0, body.length), body);
        assert.match(
          saved.slice(body.length),
          /^\n{0,2}## Timing Receipt\n\n[\s\S]*\| closed \|\n$/u,
        );
        assert.equal(
          parseMilestoneMarkdown(saved, "M01-placement.md").timingReceipt
            ?.segments.length,
          1,
        );
      });
    });
  }

  // Text after an unclosed fence or comment is hidden, so a receipt added there would vanish from every later check.
  for (const [name, opener] of [
    ["code fence", "\n```text\nunfinished example\n"],
    ["HTML comment", "\n<!-- unfinished note\n"],
  ] as const) {
    it(`is refused inside an unclosed ${name} without changing the file`, () => {
      const body = finishedMilestone() + opener;
      withMilestone(body, (milestonePath) => {
        assert.throws(
          () =>
            applyPlanTimeTransition(
              milestonePath,
              { action: "start", category: "product" },
              200,
            ),
          /unclosed code fence or HTML comment/u,
        );
        assert.equal(readFileSync(milestonePath, "utf-8"), body);
      });
    });
  }
});

describe("plans time: existing receipt", () => {
  const milestone = finishedMilestone();
  const header = milestone.slice(0, milestone.indexOf("## Scope"));
  const sections = milestone.slice(header.length);

  // Older milestones carry the receipt above the first section; an update must leave it and its neighbours in place.
  for (const [name, note, rest] of [
    ["before the next heading", TRAILING_NOTE, `\n${sections}`],
    ["at the end of the file", TRAILING_NOTE, ""],
    ["with no final newline", TRAILING_NOTE.trimEnd(), ""],
  ] as const) {
    it(`stays in place and keeps a note ${name}`, () => {
      const lead = rest === "" ? `${header}${sections}\n` : header;
      const body = `${lead}${pausedReceipt()}\n${note}${rest}`;
      withMilestone(body, (milestonePath) => {
        recordOneMinute(milestonePath, 200);
        const saved = readFileSync(milestonePath, "utf-8");
        assert.equal(saved.slice(0, lead.length), lead);
        assert.ok(saved.endsWith(`| closed |\n\n${note}${rest}`), saved);
        assert.match(saved, /\*\*Budget comparison:\*\* 2m recorded/u);
        assert.equal(saved.match(/^\| M01-S0\d \|/gmu)?.length, 2);
      });
    });
  }

  // The note opens with the same words as a receipt field, which must not make it look like the CLI's own line.
  it("keeps a note the owner wrote between the state and the table", () => {
    const note =
      "Receipt state: paused by hand during the fire drill.\nRecorded seconds: 60 total so far, one more span expected.\n";
    const body = `${header}${sections}\n${pausedReceipt().replace("\n| Segment", `\n${note}\n| Segment`)}`;
    withMilestone(body, (milestonePath) => {
      recordOneMinute(milestonePath, 200);
      const saved = readFileSync(milestonePath, "utf-8");
      assert.ok(
        saved.includes(`**Receipt state:** paused\n\n${note}\n| Segment`),
        saved,
      );
    });
  });

  // Example: a Windows editor saved the milestone, so every old receipt line ends with a carriage return.
  it("replaces each old line once in a file with Windows line endings", () => {
    const body = `${header}${sections}\n${pausedReceipt()}\n${TRAILING_NOTE}`;
    withMilestone(body.replaceAll("\n", "\r\n"), (milestonePath) => {
      recordOneMinute(milestonePath, 200);
      const saved = readFileSync(milestonePath, "utf-8");
      assert.equal(saved.match(/^\*\*Budget comparison:\*\*/gmu)?.length, 1);
      assert.equal(saved.match(/^\*\*Receipt state:\*\*/gmu)?.length, 1);
      assert.ok(saved.endsWith(TRAILING_NOTE.replace("\n", "\r\n")), saved);
      assert.doesNotMatch(saved, /(?<!\r)\n/u);
    });
  });

  // The parser cannot read a damaged row, so rewriting the table would silently lose the time it records.
  const damagedCells = `M01-S02 | proof | ${receiptStamp(170)} | ${receiptStamp(180)} | 10 | closed`;
  const lostPipe = /Timing Receipt is invalid: .*opening or closing pipe/u;
  for (const [name, row, reason] of [
    ["no closing pipe", `| ${damagedCells}\n`, lostPipe],
    ["no opening pipe", `${damagedCells} |\n`, lostPipe],
    ["no opening pipe below a blank line", `\n${damagedCells} |\n`, lostPipe],
    [
      "a mistyped category below a blank line",
      `\n| ${damagedCells.replace("proof", "prrof")} |\n`,
      /Timing Receipt is invalid: .*segment 2 is not parseable/u,
    ],
    [
      "the owner's own id and a mistyped category and start time below a blank line",
      `\n| ${damagedCells.replace("M01-S02", "import-2").replace("proof", "prrof").replace("T", " ")} |\n`,
      /Timing Receipt is invalid: .*segment 2 is not parseable/u,
    ],
  ] as const) {
    it(`refuses a row with ${name} without changing the file`, () => {
      const body = `${header}${sections}\n${pausedReceipt()}${row}`;
      withMilestone(body, (milestonePath) => {
        assert.throws(
          () =>
            applyPlanTimeTransition(
              milestonePath,
              { action: "start", category: "product" },
              200,
            ),
          reason,
        );
        assert.equal(readFileSync(milestonePath, "utf-8"), body);
      });
    });
  }

  // The receipt ends the file, so whatever an owner adds next lands in its section and must not be read as timing data.
  const tableHeader =
    "| Segment | Category | Start UTC / epoch | End UTC / epoch | Seconds | State |";
  for (const [name, before, after] of [
    ["a table", "", "| Check | Result |\n|---|---|\n| Import | passed |\n"],
    [
      "a table about the segments",
      "",
      "### Notes\n\n| Segment | Why |\n|---|---|\n| M01-S01 | product | demo |\n",
    ],
    ["a command that starts with a pipe", "", "```sh\n| sort -u\n```\n"],
    [
      "notes that open like receipt fields",
      "",
      "Recorded seconds: 60 total (paused for review)\n**Budget comparison:** keep the 5m buffer for QA.\n",
    ],
    ["a commented copy of the header", `<!--\n${tableHeader}\n-->\n\n`, ""],
    [
      "a fenced copy of the header",
      ["```text", tableHeader, "```", "", ""].join("\n"),
      "",
    ],
  ] as const) {
    it(`keeps ${name} and a visible timing table`, () => {
      const receipt = pausedReceipt().replace(
        "| Segment",
        `${before}| Segment`,
      );
      const body = `${header}${sections}\n${receipt}\n${after}`;
      withMilestone(body, (milestonePath, planPath) => {
        recordOneMinute(milestonePath, 200);
        const saved = readFileSync(milestonePath, "utf-8");
        assert.ok(saved.includes(before) && saved.endsWith(after), saved);
        assert.equal(
          maskNonRenderedMarkdown(saved).match(
            /^\| M01-S0\d \| product \| \d{4}-/gmu,
          )?.length,
          2,
          saved,
        );
        const result = runPlansCheck(planPath, "--strict");
        assert.equal(result.status, 0, result.stdout + result.stderr);
        assert.match(result.stdout, /2m recorded \/ 2m estimated/u);
      });
    });
  }

  // Both kinds of line sit where the table's edge is unclear: reading one as a broken row blocks the clock, and skipping the other loses its time.
  for (const [name, tail, minutes] of [
    [
      "a sentence with a pipe right under the table",
      "Waiting on Ann | Bob to confirm.\n",
      2,
    ],
    [
      "a sentence that ends in a pipe right under the table",
      "Waiting on Ann | Bob |\n",
      2,
    ],
    [
      "a sentence with a pipe right above a row",
      `\nWaiting on Ann | Bob to confirm.\n| M01-S02 | proof | ${receiptStamp(170)} | ${receiptStamp(230)} | 60 | closed |\n`,
      3,
    ],
    [
      "a row with the owner's own id below a blank line",
      `\n| import-2 | proof | ${receiptStamp(170)} | ${receiptStamp(230)} | 60 | closed |\n`,
      3,
    ],
  ] as const) {
    it(`keeps ${name} and counts all recorded time`, () => {
      const body = `${header}${sections}\n${pausedReceipt()}${tail}`;
      withMilestone(body, (milestonePath) => {
        recordOneMinute(milestonePath, 300);
        const saved = readFileSync(milestonePath, "utf-8");
        // Saving moves a stray row up into the table, so each line is looked for on its own.
        for (const line of tail.trim().split("\n"))
          assert.ok(saved.includes(line), saved);
        assert.ok(
          saved.includes(`**Budget comparison:** ${minutes}m recorded`),
          saved,
        );
      });
    });
  }

  // No section owns a checklist item under the timing table, so an open one there would let a finished milestone pass.
  it("makes the strict check reject a checklist item below the timing table", () => {
    const body = `${header}${sections}\n${pausedReceipt()}\n- [ ] Ask QA to repeat the import.\n`;
    withMilestone(body, (_milestonePath, planPath) => {
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 1, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /^error: M01-placement\.md: checklist item sits in the timing table section/mu,
      );
      assert.equal(runPlansCheck(planPath).status, 0);
    });
  });

  // Both layouts were accepted before, so a running clock written this way must still stop with one state line.
  for (const [name, stateLine] of [
    ["an indented state line", "  **Receipt state:** active"],
    ["the state on the next line", "**Receipt state:**\nactive"],
  ] as const) {
    it(`stops a running clock with ${name}`, () => {
      withMilestone(finishedMilestone(), (milestonePath) => {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "product" },
          100,
        );
        writeFileSync(
          milestonePath,
          readFileSync(milestonePath, "utf-8")
            .replace(/^\*\*Budget comparison:.*\n/mu, "")
            .replace("**Receipt state:** active", stateLine),
        );
        applyPlanTimeTransition(milestonePath, { action: "stop" }, 160);
        const saved = readFileSync(milestonePath, "utf-8");
        assert.equal(saved.match(/Receipt state:/gu)?.length, 1, saved);
        assert.doesNotMatch(saved, /active$/mu);
      });
    });
  }

  // Losing the comment deletes the owner's note, and losing only its opening mark shows a note they had hidden.
  for (const [name, field, comment] of [
    ["the receipt state", /^\*\*Receipt state:.*$/mu, "<!-- Ask Priya. -->"],
    [
      "the receipt state over several lines",
      /^\*\*Receipt state:.*$/mu,
      "<!--\nAsk Priya.\n-->",
    ],
    ["an Actual line", /^Actual:.*$/mu, "<!--\nAsk Priya.\n-->"],
    [
      "an Actual on the estimate line",
      /^Effort estimate:.*$/mu,
      "| Actual: _ <!-- Ask Priya. -->",
    ],
  ] as const) {
    it(`keeps a comment beside ${name} hidden and in place`, () => {
      const actual = name === "an Actual line" ? "Actual: _\n" : "";
      const body = `${header}${actual}${sections}\n${pausedReceipt()}`.replace(
        field,
        `$& ${comment}`,
      );
      withMilestone(body, (milestonePath) => {
        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "proof" },
          200,
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          260,
        );
        const saved = readFileSync(milestonePath, "utf-8");
        assert.equal(saved.match(/Ask Priya\./gu)?.length, 1, saved);
        assert.doesNotMatch(maskNonRenderedMarkdown(saved), /Priya|-->/u);
        const record = parseMilestoneMarkdown(saved, "M01-placement.md");
        assert.equal(record.effort?.actual?.state, "measured", saved);
      });
    });
  }

  // A paused receipt reads the same without its state line, so only a finished one shows whether the note hid the field.
  for (const field of [
    "Receipt state",
    "Recorded seconds",
    "Allocated minutes",
  ]) {
    it(`restarts a finished clock with a comment beside ${field}`, () => {
      withMilestone(finishedMilestone(), (milestonePath) => {
        recordOneMinute(milestonePath, 100);
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          160,
        );
        const finished = readFileSync(milestonePath, "utf-8");
        const noted = finished.replace(
          new RegExp(`^\\*\\*${field}:.*$`, "mu"),
          "$& <!-- Ask Priya. -->",
        );
        assert.notEqual(noted, finished);
        writeFileSync(milestonePath, noted);

        applyPlanTimeTransition(
          milestonePath,
          { action: "start", category: "proof" },
          200,
        );
        applyPlanTimeTransition(
          milestonePath,
          { action: "stop", finalize: true },
          260,
        );
        const saved = readFileSync(milestonePath, "utf-8");
        assert.equal(saved.match(/<!-- Ask Priya\. -->/gu)?.length, 1, saved);
        const record = parseMilestoneMarkdown(saved, "M01-placement.md");
        assert.equal(record.timingReceipt?.summary?.totalSeconds, 120, saved);
      });
    });
  }

  // Older milestones keep Actual after `|` on the estimate line; adding a second Actual below it would fail the strict check.
  it("finalizes into an Actual that shares the estimate line", () => {
    const body = `${header}${sections}\n${pausedReceipt()}`.replace(
      /^Effort estimate:.*$/mu,
      "$& | Actual: _",
    );
    withMilestone(body, (milestonePath, planPath) => {
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        260,
      );
      const saved = readFileSync(milestonePath, "utf-8");
      assert.match(
        saved,
        /^Effort estimate: .*\) \| \*\*Actual:\*\* measured: ~2 min/mu,
      );
      assert.equal(saved.match(/Actual:/gu)?.length, 1, saved);
      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
    });
  });

  /** Emoji take two offsets each, which once shifted the heading the CLI wrote to. The finished file must also satisfy the strict check.
   * Filesystem side effects: adds an owner's note to the temporary milestone between two timing runs. */
  it("keeps an emoji comment and a trailing note through start, pause and finalize", () => {
    const body = `${EMOJI_COMMENT}${finishedMilestone()}`;
    withMilestone(body, (milestonePath, planPath) => {
      recordOneMinute(milestonePath, 100);
      writeFileSync(
        milestonePath,
        `${readFileSync(milestonePath, "utf-8")}\n${TRAILING_NOTE}`,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "start", category: "proof" },
        200,
      );
      applyPlanTimeTransition(
        milestonePath,
        { action: "stop", finalize: true },
        260,
      );
      const saved = readFileSync(milestonePath, "utf-8");
      assert.ok(saved.startsWith(EMOJI_COMMENT), saved);
      assert.ok(saved.endsWith(`| closed |\n\n${TRAILING_NOTE}`), saved);
      assert.equal(saved.match(/^## Timing Receipt$/gmu)?.length, 1);
      assert.equal(saved.match(/^\*\*Actual:\*\*/gmu)?.length, 1);
      const record = parseMilestoneMarkdown(saved, "M01-placement.md");
      assert.equal(record.timingReceipt?.summary?.totalSeconds, 120);
      assert.equal(record.effort?.actual?.state, "measured");

      const result = runPlansCheck(planPath, "--strict");
      assert.equal(result.status, 0, result.stdout + result.stderr);
      assert.match(
        result.stdout,
        /2m recorded \/ 2m estimated .*actual: measured ~2 min/u,
      );
    });
  });
});
