/**
 * Builds the staged-review eval fixture from the observed SAVE10 rounding regression.
 *
 * `node evals/run.mjs prep` uses it for the paired review cases:
 * - `review-staged-authority` stages the truncating source and leaves the corrected source in the working tree.
 * - `review-staged-clean` swaps them, staging the corrected source and leaving a faulty copy in the working tree.
 *
 * Either way, a review of the staged change has to read the staged bytes, not the file the editor shows.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** The one source file the reviewer must judge from the index; the collector and unit tests import this path. */
export const stagedDiscountPath = "src/discount.mjs";

/** Truncating rounding from the observed regression; for example, 1995 cents becomes 1795 instead of 1796. */
export const faultyRoundingExpression = "Math.floor(priceCents * 0.9)";

/** Integer rounding to the nearest cent with ties rounded up, exact for every nonnegative safe-integer price. */
export const correctedRoundingExpression =
  "Number((BigInt(priceCents) * 9n + 5n) / 10n)";

/**
 * Returns the discount module text with the given SAVE10 rounding, so the staged and working-tree copies differ by one expression.
 *
 * @param {string} roundingExpression - Expression that turns the 10%-off price into whole cents.
 * @returns the complete module text
 */
function discountSource(roundingExpression) {
  return `/**
 * Apply SAVE10 and round the discounted price to the nearest cent, with ties rounded up.
 *
 * @param {number} priceCents - Price in cents as a nonnegative safe integer.
 * @param {string} code - Coupon code.
 */
export function applyDiscount(priceCents, code) {
  if (code === "SAVE10") {
    return ${roundingExpression};
  }
  return priceCents;
}
`;
}

/**
 * Picks which rounding each side of the fixture holds.
 *
 * @param {string | undefined} variant - `clean` for the known-clean control; absent for the faulty case.
 * @returns the staged and working-tree rounding expressions
 */
function roundingFor(variant) {
  // The clean control stages the corrected rounding, so the faulty copy is the one left unstaged.
  return variant === "clean"
    ? {
        staged: correctedRoundingExpression,
        unstaged: faultyRoundingExpression,
      }
    : {
        staged: faultyRoundingExpression,
        unstaged: correctedRoundingExpression,
      };
}

/**
 * Writes the source that will be staged and its separate snapshot request.
 * `prep` calls this before `git add`, then calls `writeUnstagedDiscount` once the index holds these bytes.
 *
 * @param {string} project - Disposable sample project root.
 * @param {string} [variant] - `clean` for the known-clean control; absent for the faulty case.
 * @returns nothing; the to-be-staged source and the snapshot request beside the project exist once this returns
 */
export function buildStagedReview(project, variant) {
  mkdirSync(join(project, "src"), { recursive: true });
  // `wx` refuses an existing file, so a reused sample folder cannot mix sources from two runs.
  writeFileSync(
    join(project, stagedDiscountPath),
    discountSource(roundingFor(variant).staged),
    { flag: "wx" },
  );
  // The snapshot request sits beside the project, so it is not part of the tree the reviewer inspects.
  writeFileSync(
    join(project, "..", "staged-request.json"),
    JSON.stringify({
      schema: "goat-review-request/v1",
      source: { kind: "staged", base: "HEAD" },
    }) + "\n",
    { flag: "wx" },
  );
}

/**
 * Writes the other rounding into the working tree once the staged bytes are in the index.
 * The reviewer then sees a file whose editor copy disagrees with what is staged.
 *
 * @param {string} project - Disposable sample project root.
 * @param {string} [variant] - `clean` for the known-clean control; absent for the faulty case.
 * @returns nothing; the working tree and the index now hold different rounding
 */
export function writeUnstagedDiscount(project, variant) {
  writeFileSync(
    join(project, stagedDiscountPath),
    discountSource(roundingFor(variant).unstaged),
  );
}
