/**
 * Show one upgrade review for all enrolled agents.
 * Interactive text output can ask for confirmation. Scripts can return a previously confirmed review ID.
 * Both routes use the same writer, which checks that the review still matches the project.
 */
import type { Readable, Writable } from "node:stream";
import { createInterface } from "node:readline";
import { CLIError } from "./cli-error.js";
import { writeOutput } from "./cli-output.js";
import type { ParsedCLI } from "./cli-types.js";
import type { UpgradePreview } from "./upgrade-preview.js";
import { applyUpgrade } from "./upgrade-apply.js";
import { reviewUpgrade } from "./upgrade-review.js";

/**
 * Render a titled block, or nothing when it has no lines, so empty sections do not pad the preview.
 *
 * @param title - heading line
 * @param body - indented lines under the heading
 * @returns the heading, its lines and a trailing blank line; empty when body is empty
 */
function section(title: string, body: readonly string[]): string[] {
  return body.length === 0 ? [] : [title, ...body, ""];
}

/**
 * Render each enrolled agent with its hooks' saved choices and current registrations.
 *
 * @param preview - complete upgrade preview
 * @returns indented agent and hook lines
 */
function agentLines(preview: UpgradePreview): string[] {
  return preview.agents.flatMap((agent) => [
    `  ${agent.agent}: ${agent.changes} change(s); enrolled by ${agent.enrolledBy.join(", ")}`,
    ...agent.hooks.map((hook) => {
      const saved =
        hook.saved === "not saved" ? "no saved choice" : `saved ${hook.saved}`;
      const retired = hook.runsRetiredHook
        ? "; runs the retired Bash hook"
        : "";
      return `    ${hook.hook}: ${saved}; now ${hook.status}${retired}`;
    }),
  ]);
}

/**
 * Render the preview as plain text, attention first, with one grep-friendly line per path.
 *
 * @param preview - complete upgrade preview
 * @returns terminal text; never empty
 */
function renderUpgradePreviewText(preview: UpgradePreview): string {
  return [
    "goat-flow project upgrade preview",
    `Project: ${preview.projectPath}`,
    `Version: ${preview.savedVersion ?? "not recorded"} -> ${preview.targetVersion}`,
    `Verdict: ${preview.verdict}`,
    "",
    // Owner decisions and protection changes lead so they are read before the long change list.
    ...section(
      "Needs your attention first:",
      preview.attention.map((entry) => {
        const marker = entry.kind === "blocker" ? "BLOCKED" : "!";
        const agents =
          entry.agents.length > 0 ? ` (${entry.agents.join(", ")})` : "";
        return `  ${marker} [${entry.kind}]${agents} ${entry.message}`;
      }),
    ),
    ...section("Enrolled agents:", agentLines(preview)),
    ...section(
      `Proposed changes (${preview.changes.length}):`,
      preview.changes.map(
        (change) =>
          `  ${change.action.padEnd(10)} ${change.ownership.padEnd(12)} ${change.path} [${change.state}] (${change.agents.join(", ")}) - ${change.reason}`,
      ),
    ),
    // Kept files are listed apart so the owner sees what the upgrade leaves alone.
    ...section(
      `Kept as they are (${preview.kept.length}):`,
      preview.kept.map(
        (change) =>
          `  ${change.action.padEnd(10)} ${change.ownership.padEnd(12)} ${change.path} [${change.state}] - ${change.reason}`,
      ),
    ),
    ...section(
      "Local state:",
      preview.localState.map((entry) => `  ${entry}`),
    ),
    ...section(
      "Next steps:",
      preview.nextSteps.map((step, index) => `  ${index + 1}. ${step}`),
    ),
    "Limits:",
    ...preview.limits.map((limit) => `  - ${limit}`),
  ].join("\n");
}

/**
 * Only the first line counts. Closing the prompt, interrupting it or submitting a blank line cancels the upgrade.
 *
 * @param input - the terminal answering the review
 * @param output - where the question appears
 * @param question - the reviewed action and any warnings the owner is confirming
 * @returns true only when the trimmed first line is Y or y. Any other answer, including yes, cancels the upgrade.
 */
export async function confirmInTerminal(
  input: Readable = process.stdin,
  output: Writable = process.stdout,
  question = "Apply this upgrade?",
): Promise<boolean> {
  const lines = createInterface({ input, output });
  lines.once("SIGINT", () => {
    lines.close();
  });
  output.write(`${question} [y/N] `);
  try {
    for await (const answer of lines) return /^y$/iu.test(answer.trim());
    return false;
  } finally {
    lines.close();
  }
}

/** Both streams must be interactive so the person answering can read the review first. */
function canConfirm(options: ParsedCLI): boolean {
  return (
    options.format === "text" &&
    options.output === null &&
    process.stdin.isTTY === true &&
    process.stdout.isTTY === true
  );
}

/**
 * Print the review and return its ID only when the terminal user accepts it.
 *
 * @returns null to skip writing. A current project exits successfully. A blocked, cancelled or unconfirmed upgrade sets exit code 1.
 */
async function requestConfirmation(options: ParsedCLI): Promise<string | null> {
  const { preview } = reviewUpgrade(options);
  writeOutput(
    options,
    options.format === "json"
      ? JSON.stringify(preview, null, 2)
      : renderUpgradePreviewText(preview),
  );
  if (preview.verdict === "current") return null;
  if (preview.reviewId && preview.confirmationQuestion && canConfirm(options)) {
    if (
      await confirmInTerminal(
        process.stdin,
        process.stdout,
        preview.confirmationQuestion,
      )
    )
      return preview.reviewId;
    process.stdout.write("Upgrade cancelled. No files changed.\n");
  }
  process.exitCode = 1;
  return null;
}

/**
 * Use a supplied review ID or show a new preview. Only a live terminal can answer the prompt.
 *
 * @param options - project, output preferences and any explicit agent confirmation
 * @returns after printing the review, cancellation or result
 * @throws CLIError for invalid arguments, a stale review or an incomplete upgrade
 */
export async function handleUpgradeCommand(options: ParsedCLI): Promise<void> {
  // One preview covers every enrolled agent, so naming one would suggest a partial upgrade.
  if (options.agent !== null)
    throw new CLIError(
      "upgrade previews every enrolled agent; remove --agent.",
      2,
    );
  // Text serves the owner and JSON serves scripts; other report formats have no upgrade rendering.
  if (options.format !== "text" && options.format !== "json")
    throw new CLIError("upgrade supports --format text or --format json.", 2);
  const confirmedReviewId =
    options.confirmedUpgrade ?? (await requestConfirmation(options));
  if (!confirmedReviewId) return;
  const result = applyUpgrade(options, confirmedReviewId, {
    actor: "cli",
    entryPoint: "upgrade-cli",
    onWarning: (message) => {
      console.error(message);
    },
  });
  writeOutput(
    options,
    options.format === "json"
      ? JSON.stringify(result, null, 2)
      : [result.message, ...result.retained].join("\n"),
  );
}
