/**
 * Shared CLI runner and quality-history assertion helpers for `quality-subcommands.test.ts`.
 *
 * Keeps temporary Git fixtures, private stdio process runners, and empty-history/receipt-recovery
 * assertions cohesive while keeping the owning test file under the repository size threshold.
 */
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { getQualityRubricId } from "../../src/cli/quality/rubric.js";
import { persistQualityReportText } from "../../src/cli/quality/quality-command.js";
import { makeCurrentQualityReport as currentQualityReport } from "../fixtures/quality-report.js";

/** Signature of `runQualityCommand` supplied by `quality-subcommands.test.ts`. */
export type QualityCommandRunner = (
  args: string[],
  input?: string,
) => SpawnSyncReturns<string>;

/**
 * Create a temporary Git project whose quality report filename family is gitignored.
 * Side effects: creates a temporary directory, initializes Git, and writes `.gitignore`.
 *
 * @returns project root path carrying the ignore rule that `quality save` requires
 */
export function makeIgnoredQualityRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "goat-flow-quality-save-"));
  const result = spawnSync("git", ["-C", root, "init", "--quiet"], {
    stdio: "ignore",
  });
  assert.equal(result.status, 0, result.error?.message);
  assert.equal(result.signal, null);
  assert.ok(
    !result.error || ("code" in result.error && result.error.code === "EPERM"),
    result.error?.message,
  );
  writeFileSync(join(root, ".gitignore"), ".goat-flow/logs/quality/*.json\n");
  return root;
}

/**
 * Persist one current report through injected filesystem dependencies for race fixtures.
 *
 * @param projectRoot - disposable project root
 * @param deps - injected persistence dependencies exercising filesystem edge cases
 * @returns saved report path returned by `persistQualityReportText`
 */
export function persistCurrentQualityReport(
  projectRoot: string,
  deps: Parameters<typeof persistQualityReportText>[1],
): string {
  return persistQualityReportText(
    {
      projectPath: projectRoot,
      rawText: JSON.stringify(currentQualityReport(projectRoot)),
    },
    deps,
  );
}

/**
 * Verify empty `quality history` text and JSON responses preserve explicit filters and omit unselected ones.
 * Side effects: creates and deletes a disposable directory and spawns quality CLI subprocesses.
 *
 * @param runQualityCommand - private-stdio quality CLI runner owned by `quality-subcommands.test.ts`
 */
export function assertEmptyQualityHistoryAdvice(
  runQualityCommand: QualityCommandRunner,
): void {
  const emptyProject = mkdtempSync(
    join(tmpdir(), "goat-flow-quality-empty-history-"),
  );
  try {
    const filteredText = runQualityCommand([
      "history",
      emptyProject,
      "--agent",
      "codex",
      "--mode",
      "harness",
      "--format",
      "text",
    ]);
    assert.equal(
      filteredText.status,
      0,
      filteredText.stderr || filteredText.stdout,
    );
    const filteredLines = filteredText.stdout.trim().split(/\r?\n/u);
    assert.equal(
      filteredLines[0],
      "No saved quality history for codex in harness mode.",
    );
    const filteredAdvice = filteredLines[1] ?? "";
    assert.match(filteredAdvice, /selected project/iu);
    assert.match(
      filteredAdvice,
      /`goat-flow quality <project> --agent codex --mode harness`/u,
    );
    assert.match(filteredAdvice, /prompt's save instructions/iu);
    assert.doesNotMatch(filteredAdvice, /goat-flow quality \./u);
    assert.doesNotMatch(filteredAdvice, /--agent <id>/u);
    assert.doesNotMatch(filteredAdvice, /directly/iu);
    assert.doesNotMatch(filteredAdvice, /\.goat-flow\/logs\/quality/u);

    const unfilteredText = runQualityCommand([
      "history",
      emptyProject,
      "--format",
      "text",
    ]);
    assert.equal(
      unfilteredText.status,
      0,
      unfilteredText.stderr || unfilteredText.stdout,
    );
    const unfilteredLines = unfilteredText.stdout.trim().split(/\r?\n/u);
    assert.equal(unfilteredLines[0], "No saved quality history.");
    const unfilteredAdvice = unfilteredLines[1] ?? "";
    assert.match(
      unfilteredAdvice,
      /`goat-flow quality <project> --agent <id>`/u,
    );
    assert.doesNotMatch(
      unfilteredAdvice,
      /--agent (?:claude|codex|antigravity|copilot)\b/u,
    );
    assert.doesNotMatch(unfilteredAdvice, /--mode\b/u);
    assert.match(unfilteredAdvice, /prompt's save instructions/iu);

    const modeOnlyText = runQualityCommand([
      "history",
      emptyProject,
      "--mode",
      "harness",
      "--format",
      "text",
    ]);
    assert.equal(
      modeOnlyText.status,
      0,
      modeOnlyText.stderr || modeOnlyText.stdout,
    );
    const modeOnlyLines = modeOnlyText.stdout.trim().split(/\r?\n/u);
    assert.equal(modeOnlyLines[0], "No saved quality history in harness mode.");
    assert.match(
      modeOnlyLines[1] ?? "",
      /`goat-flow quality <project> --agent <id> --mode harness`/u,
    );

    for (const jsonArgs of [
      [
        "history",
        emptyProject,
        "--agent",
        "codex",
        "--mode",
        "harness",
        "--format",
        "json",
      ],
      ["history", emptyProject, "--format", "json"],
    ]) {
      const emptyJson = runQualityCommand(jsonArgs);
      assert.equal(emptyJson.status, 0, emptyJson.stderr || emptyJson.stdout);
      assert.deepEqual(JSON.parse(emptyJson.stdout), {
        reports: [],
        deltas: [],
      });
    }
  } finally {
    rmSync(emptyProject, { recursive: true, force: true });
  }
}

/**
 * Verify `quality save` prints an exact `OK <path>` receipt that validates cleanly, matches one filtered
 * history row even when an unrelated JSON file sorts last, and stays byte-identical under another mode filter.
 * Side effects: creates and deletes a disposable Git project, writes an unrelated JSON file, and runs CLI subprocesses.
 * Invariant: receipt lookup identifies the exact saved file regardless of directory sort order and never mutates it on read.
 *
 * @param runQualityCommand - private-stdio quality CLI runner owned by `quality-subcommands.test.ts`
 */
export function assertQualityReceiptRecovery(
  runQualityCommand: QualityCommandRunner,
): void {
  const projectRoot = makeIgnoredQualityRoot();
  try {
    const qualityDir = join(projectRoot, ".goat-flow", "logs", "quality");
    mkdirSync(qualityDir, { recursive: true });
    writeFileSync(
      join(qualityDir, "zzzz-unrelated-notes.json"),
      `${JSON.stringify({ note: "unrelated file that sorts last" })}\n`,
    );

    const harnessReport = {
      ...currentQualityReport(projectRoot),
      agent: "codex" as const,
      quality_mode: "harness" as const,
      rubric_version: getQualityRubricId("harness"),
    };
    const saveResult = runQualityCommand(
      ["save", projectRoot],
      `${JSON.stringify(harnessReport)}\n`,
    );
    assert.equal(saveResult.status, 0, saveResult.stderr || saveResult.stdout);
    const receiptMatch = /^OK (.+)$/u.exec(saveResult.stdout.trim());
    assert.ok(
      receiptMatch?.[1],
      `Expected OK <path> receipt, got: ${saveResult.stdout}`,
    );
    const savedPath = receiptMatch[1];
    assert.ok(existsSync(savedPath), `Saved report missing at ${savedPath}`);
    const savedBytesBefore = readFileSync(savedPath, "utf8");

    // Sorting filenames would have picked the unrelated zzzz- file rather than the exact receipt path.
    const sortedJsonNames = readdirSync(qualityDir)
      .filter((name) => name.endsWith(".json"))
      .sort();
    assert.equal(sortedJsonNames.at(-1), "zzzz-unrelated-notes.json");

    const validated = runQualityCommand(["validate", savedPath]);
    assert.equal(validated.status, 0, validated.stderr || validated.stdout);
    assert.equal(validated.stdout.trim(), `OK ${savedPath}`);
    assert.equal(validated.stderr.trim(), "");

    const matchingHistory = runQualityCommand([
      "history",
      projectRoot,
      "--agent",
      "codex",
      "--mode",
      "harness",
      "--all",
      "--format",
      "json",
    ]);
    assert.equal(
      matchingHistory.status,
      0,
      matchingHistory.stderr || matchingHistory.stdout,
    );
    const parsedMatching = JSON.parse(matchingHistory.stdout) as {
      reports: Array<{
        id: string;
        path: string;
        report: { agent: string; quality_mode: string };
      }>;
      deltas: Array<{ id: string }>;
    };
    const expectedId = basename(savedPath, ".json");
    assert.equal(parsedMatching.reports.length, 1);
    assert.equal(parsedMatching.deltas.length, 1);
    assert.equal(parsedMatching.reports[0]?.path, savedPath);
    assert.equal(parsedMatching.reports[0]?.id, expectedId);
    assert.equal(parsedMatching.reports[0]?.report.agent, "codex");
    assert.equal(parsedMatching.reports[0]?.report.quality_mode, "harness");

    const otherModeHistory = runQualityCommand([
      "history",
      projectRoot,
      "--agent",
      "codex",
      "--mode",
      "skills",
      "--all",
      "--format",
      "json",
    ]);
    assert.equal(
      otherModeHistory.status,
      0,
      otherModeHistory.stderr || otherModeHistory.stdout,
    );
    const parsedOtherMode = JSON.parse(otherModeHistory.stdout) as {
      reports: unknown[];
      deltas: unknown[];
    };
    assert.deepEqual(parsedOtherMode, { reports: [], deltas: [] });
    assert.equal(readFileSync(savedPath, "utf8"), savedBytesBefore);
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
}
