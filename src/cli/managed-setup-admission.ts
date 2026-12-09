/**
 * Decides whether an install may start, and explains the refusal when it may not.
 *
 * Admission is the last gate before Bash runs, so every refusal here names the exact paths and the narrowest authority that would clear them.
 * Path safety is decided from filesystem evidence and is deliberately unreachable by any flag combination.
 */
import { unmatchedAuthorityPaths } from "./managed-setup-authority.js";
import type { ManagedSetupAuthority } from "./managed-setup-authority.js";
import {
  isBlockingManagedFile,
  type ManagedSetupPreview,
  type ManagedSetupPreviewFile,
} from "./managed-setup-preview.js";
import { RETIRED_PATHS, RETIRED_RUNTIME_PATHS } from "./retired-paths.js";

/**
 * Return concise conflict rows for the normal install error shown before any mutation.
 *
 * @param preview - managed report to summarize; no blocking files yields an empty list
 * @returns user-facing conflict lines; empty means the managed admission gate can proceed
 */
function managedSetupBlockingSummary(preview: ManagedSetupPreview): string[] {
  // Conflicts and unsafe write-set destinations both need a path-specific repair line.
  const blockingFiles = preview.files.filter(
    (file) => isBlockingManagedFile(file) || isUnsafeManagedTarget(file),
  );
  // Each path stays on one line so users can inspect or copy it directly.
  const lines = blockingFiles.map(
    (file) => `${file.path} [${file.state}]: ${file.reason}`,
  );
  // Invalid state may block without producing a path-specific classification row.
  if (preview.baselineStatus === "invalid") {
    lines.push(
      "Install state is invalid; inspect the preview limits for repair evidence.",
    );
  }
  return lines;
}

/**
 * Detect target paths that cannot safely receive any managed write.
 * Use before honoring force so explicit conflict replacement never becomes path redirection.
 */
function hasUnsafeManagedTarget(preview: ManagedSetupPreview): boolean {
  return preview.files.some(isUnsafeManagedTarget);
}

/**
 * Identify retired rows that do not require admission or claims as write targets.
 * @param file - preview row, including any named authority
 * @returns true when install only observes the retired path
 */
export function isPreservedRetiredPath(file: ManagedSetupPreviewFile): boolean {
  return (
    file.state === "removed" &&
    file.action === "preserve" &&
    file.authority === "not-required" &&
    RETIRED_PATHS.includes(file.path)
  );
}

/** Keep path safety in force for destinations that may receive a write. */
function isUnsafeManagedTarget(file: ManagedSetupPreviewFile): boolean {
  if (isPreservedRetiredPath(file)) return false;
  return (
    file.currentStatus === "non-regular" || file.currentStatus === "unreadable"
  );
}

/** Explain why one named path authorized nothing, so the user knows which flag is missing. */
function unmatchedPathReason(
  preview: ManagedSetupPreview,
  namedPath: string,
): string {
  const row = preview.files.find((file) => file.path === namedPath);
  // A path absent from the write set is a typo or belongs to another agent's mirror.
  if (!row) return "--force-path names no path in this preview.";
  if (row.authority === "refused-replaceability") {
    return "--force-path names a user-owned file that is not replaceable from a package source.";
  }
  if (row.authority === "refused-path-safety") {
    return "--force-path names a symlinked, non-regular, or unreadable target; no authority bypasses path safety.";
  }
  // Naming a user-owned path is the common near-miss: the second authority is missing.
  if (row.ownership === "user-owned") {
    return "--force-path names a user-owned file; add --force-user-owned to replace it.";
  }
  return "--force-path names no conflict in this preview; this path needs no authority.";
}

/**
 * Decide whether a named path simply needs no authority now: a managed row whose conflict a previous run already resolved, or a
 * retired file a previous run already deleted. Typos, user-owned rows missing `--force-user-owned` and refused rows stay blocking.
 */
function namesUnneededAuthority(
  preview: ManagedSetupPreview,
  namedPath: string,
): boolean {
  const row = preview.files.find((file) => file.path === namedPath);
  // A retired file an earlier run already deleted has no row left, so naming it again needs nothing.
  if (row === undefined) return RETIRED_PATHS.includes(namedPath);
  return row.authority === "not-required" && row.ownership !== "user-owned";
}

/**
 * Return one warning per named path that needs no authority in this preview, so a retried command can continue.
 *
 * @param preview - current managed report already resolved against the same authority
 * @param authority - every authority the user supplied
 * @returns warning lines for the CLI to print; empty when every named path matched an admitted conflict
 */
export function managedSetupAuthorityWarnings(
  preview: ManagedSetupPreview,
  authority: ManagedSetupAuthority,
): string[] {
  return unmatchedAuthorityPaths(authority, admittedAuthorityPaths(preview))
    .filter((path) => namesUnneededAuthority(preview, path))
    .map(
      (path) =>
        `Warning: --force-path ${path} names no conflict in this preview; this path needs no authority. Continuing.`,
    );
}

/** List paths whose rows the supplied authority actually granted, for name matching. */
function admittedAuthorityPaths(preview: ManagedSetupPreview): string[] {
  return preview.files
    .filter(
      (file) =>
        file.authority === "granted-path" ||
        file.authority === "granted-user-owned",
    )
    .map((file) => file.path);
}

/**
 * Return a complete pre-write error when the supplied authority does not admit every conflict.
 * A conflict the user never authorized, a named path that matches no admitted row, and any unsafe destination each stop the install before the first
 * byte changes.
 *
 * @param preview - current managed report already resolved against the same authority
 * @param authority - every authority the user supplied; the empty authority admits nothing
 * @returns error text for the CLI, or null when the installer may proceed
 */
export function managedSetupAdmissionFailure(
  preview: ManagedSetupPreview,
  authority: ManagedSetupAuthority,
): string | null {
  const unsafeManagedTarget =
    preview.baselineStatus === "invalid" || hasUnsafeManagedTarget(preview);
  // A named path that matched nothing is a typo or stale instruction, never a silent no-op; a path that needs no authority only warns.
  const unmatchedPaths = unmatchedAuthorityPaths(
    authority,
    admittedAuthorityPaths(preview),
  ).filter((path) => !namesUnneededAuthority(preview, path));
  if (unmatchedPaths.length > 0) {
    return `Managed setup blocked before changes:\n${unmatchedPaths
      .map((path) => `  - ${path}: ${unmatchedPathReason(preview, path)}`)
      .join("\n")}\nRun with --dry-run for the full report.`;
  }
  // Every remaining conflict must carry its own grant before Bash may start.
  const withheldFiles = preview.files.filter(
    (file) => file.authority === "withheld",
  );
  // A pass, ready or warning preview, or one with nothing withheld, needs no override unless a target is unsafe.
  if (preview.verdict !== "blocked" && !unsafeManagedTarget) return null;
  if (withheldFiles.length === 0 && !unsafeManagedTarget) return null;
  // Every conflict stays on its own bullet so the user can inspect the exact paths first.
  const conflicts = managedSetupBlockingSummary(preview)
    .map((line) => `  - ${line}`)
    .join("\n");
  const nextAction = unsafeManagedTarget
    ? "Repair symlinked, non-regular, or unreadable target paths first; no authority bypasses path safety."
    : "After reviewing the differences, authorize each named replacement with --force-path <path>, or every listed managed conflict with --force-managed. These flags may recreate missing paths or discard local content where present.";
  // For an edited retired hook file the two flags differ: naming it deletes it, while --force-managed keeps it.
  const retiredNote = withheldFiles.some((file) =>
    RETIRED_RUNTIME_PATHS.includes(file.path),
  )
    ? " For an edited retired hook file, --force-path <path> switches its registration and deletes the file once no provider runs it; --force-managed switches the registration and keeps the file."
    : "";
  return `Managed setup blocked before changes:\n${conflicts}\nRun with --dry-run for the full report. ${nextAction}${retiredNote}`;
}
