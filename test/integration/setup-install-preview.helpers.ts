/**
 * Row checks for the JSON preview the installer prints with `--dry-run --format json`, used by the managed setup preview tests.
 * Each check reads one row as the preview's JSON contract publishes it.
 */
import assert from "node:assert/strict";

/** One preview row as the JSON contract publishes it. */
export interface PreviewRow {
  path: string;
  ownership: string;
  state: string;
  action: string;
  reason: string;
  currentStatus: string;
  newExpectedSha256: string | null;
}

/**
 * Every row on a fresh target names a safe relative path with an explained absent destination.
 *
 * @param file - one row from a fresh target's preview
 * @returns true when the row has a relative path, a reason and a missing destination
 */
export function isSafeFreshTargetRow(file: PreviewRow): boolean {
  return (
    file.path.length > 0 &&
    !file.path.startsWith("/") &&
    file.reason.length > 0 &&
    file.currentStatus === "missing"
  );
}

/**
 * An exact-copy template on a fresh target is created from a package hash.
 *
 * @param file - one template row from a fresh target's preview
 * @returns true when the row creates an added file with a 64-character SHA-256
 */
export function isFreshTemplateCreate(file: PreviewRow): boolean {
  return (
    file.state === "added" &&
    file.action === "create" &&
    /^[a-f0-9]{64}$/u.test(file.newExpectedSha256 ?? "")
  );
}

/**
 * A non-template destination declares user or generated ownership and carries no template hash.
 *
 * @param file - one non-template row from the preview
 * @returns true when the row is user-owned or generated and has no expected hash
 */
export function isProjectWriteRow(file: PreviewRow): boolean {
  return (
    (file.ownership === "user-owned" || file.ownership === "generated") &&
    file.newExpectedSha256 === null
  );
}

/**
 * Assert the preview lists one path, optionally with the exact fields the user must see.
 *
 * @param files - every row the preview reported for this target
 * @param expected - path to find plus any row fields that must match it
 * @returns nothing; the assertion fails when the path is missing or a named field differs
 */
export function assertPreviewLists(
  files: PreviewRow[],
  expected: Partial<PreviewRow> & { path: string },
): void {
  const row = files.find((file) => file.path === expected.path);
  assert.ok(row, `preview must list ${expected.path}`);
  for (const [field, value] of Object.entries(expected)) {
    assert.equal(row[field as keyof PreviewRow], value, expected.path);
  }
}
