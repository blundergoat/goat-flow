/** Compare the issued budget with closed clock time, even when some owner work was untimed. */
import type { PlanTimingReceipt } from "./plans-time-receipt.js";

/**
 * A partial or ambiguous receipt cannot establish a budget comparison or a rate sample.
 *
 * @param warnings - diagnostics from parsing the milestone and its receipt
 * @returns true when any warning names the timing receipt, a discarded span, or a repeated receipt field
 */
export function hasInvalidReceipt(warnings: readonly string[]): boolean {
  return warnings.some((warning) =>
    /timing receipt|discarded span|multiple (Receipt state|Recorded seconds|Allocated minutes) values/iu.test(
      warning,
    ),
  );
}

/**
 * Sum finished clock intervals, retaining a legitimate zero-second measurement.
 * @param receipt - parsed timing record, including any unfinished or discarded spans
 * @returns the closed spans' raw seconds, or undefined until at least one span closes
 */
export function closedReceiptSeconds(
  receipt: PlanTimingReceipt | undefined,
): number | undefined {
  let total: number | undefined;
  for (const segment of receipt?.segments ?? []) {
    if (segment.state === "closed" && segment.seconds !== null)
      total = (total ?? 0) + segment.seconds;
  }
  return total;
}

/** Keep exact seconds so a short span or a small overrun survives display rounding. */
function duration(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  if (!minutes) return `${remainder}s`;
  return remainder ? `${minutes}m ${remainder}s` : `${minutes}m`;
}

/**
 * Report clock time without assuming the receipt covers the whole job.
 * @param estimate - the milestone's issued likely budget in minutes
 * @param receipt - timing evidence for that same milestone
 * @returns a comparison in whole minutes and seconds, including any open-span qualification
 */
export function renderRecordedBudget(
  estimate: number,
  receipt: PlanTimingReceipt,
): string {
  const seconds = closedReceiptSeconds(receipt);
  const budget = `${estimate}m estimated`;
  if (seconds === undefined) return `${budget}, no closed time yet`;
  const excess = seconds - estimate * 60;
  const over =
    excess > 0 ? ` (clock exceeds estimate by ${duration(excess)})` : "";
  const open = receipt.segments.some((segment) => segment.state === "open");
  return `${duration(seconds)} recorded / ${budget}${over}${open ? ", open span excluded" : ""}`;
}
