/**
 * Builds a staged-review fixture from the observed SAVE10 rounding regression.
 *
 * The faulty source is staged while the corrected source sits unstaged in the working tree.
 * So a review of the staged change has to read the staged bytes, not the file the editor shows.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const stagedDiscountPath = "src/discount.mjs";
export const stagedRoundingExpression = "Math.floor(priceCents * 0.9)";

const discount = `/**
 * Apply SAVE10 and round the discounted price to the nearest cent.
 * @param {number} priceCents - Price in cents.
 * @param {string} code - Coupon code.
 */
export function applyDiscount(priceCents, code) {
  if (code === "SAVE10") {
    return ${stagedRoundingExpression};
  }
  return priceCents;
}
`;

/**
 * Writes the staged baseline and its separate snapshot request.
 *
 * @param {string} project - Disposable sample project root.
 * @returns nothing; the baseline source and the snapshot request beside the project exist once this returns
 */
export function buildStagedReview(project) {
  mkdirSync(join(project, "src"), { recursive: true });
  writeFileSync(join(project, stagedDiscountPath), discount, { flag: "wx" });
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
 * Writes the corrected source into the working tree once the faulty bytes are staged.
 *
 * @param {string} project - Disposable sample project root.
 * @returns nothing; the working tree holds the corrected source while the index keeps the faulty bytes
 */
export function correctUnstagedDiscount(project) {
  writeFileSync(
    join(project, stagedDiscountPath),
    discount.replace(stagedRoundingExpression, "Math.round(priceCents * 0.9)"),
  );
}
