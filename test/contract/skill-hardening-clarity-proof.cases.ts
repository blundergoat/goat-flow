/** Contracts for the authority snapshot, formatter capability and reported proof. */
import { it } from "node:test";
import {
  readMarkdownSection,
  readMarkdownSubsection,
  readProjectFile,
} from "./skill-hardening.helpers.js";

/**
 * Register the proof cases with the Clarity suite's phrase assertions.
 *
 * @param assertGuidanceIncludesAll - checks instructions while allowing harmless Markdown line wrapping
 * @param scopeReferencePath - canonical authority and snapshot reference
 * @param receiptReferencePath - canonical completion and evidence reference
 */
export function registerClarityProofCases(
  assertGuidanceIncludesAll: (
    guidance: string,
    sourcePath: string,
    requiredPhrases: readonly string[],
  ) => void,
  scopeReferencePath: string,
  receiptReferencePath: string,
): void {
  it("uses drift-safe selector inventories and content identity", () => {
    const targetEvidence = readProjectFile(scopeReferencePath);
    const snapshotRecords = readMarkdownSection(
      scopeReferencePath,
      "Snapshot Records",
    );
    const dependencyAuthority = readMarkdownSubsection(
      snapshotRecords,
      "Authority state",
      scopeReferencePath,
    );
    const batchDriftRules = readMarkdownSubsection(
      snapshotRecords,
      "Drift revalidation",
      scopeReferencePath,
    );
    assertGuidanceIncludesAll(dependencyAuthority, scopeReferencePath, [
      "permissions, surface classification, formatter ownership, and exact commands",
      "even outside the selected inventory",
      "canonical identity, existence/type, and provenance",
      "bounded absence/discovery evidence",
      "rediscovery stays within the original scope",
      "stay byte-identical from freeze through the final diff",
    ]);
    assertGuidanceIncludesAll(batchDriftRules, scopeReferencePath, [
      "Revalidate repository HEAD in every selector",
      "Recheck whether governing inputs or bounded discovery changed before every batch",
      "unchanged selected bytes or HEAD do not prove they are current",
      "invalidates the old snapshot and command decision",
      "requires rebinding before continuation",
      "unchanged grants need no new approval",
      "Unrelated files are not dependencies",
    ]);
    assertGuidanceIncludesAll(targetEvidence, scopeReferencePath, [
      "reconcile the complete paginated PR path count",
      "NUL-delimited",
      "never parse paths by newline",
      "bound recursive folder inventory to the canonical selected directory",
      "One selector may list several folders and files",
      "a file selector remains exactly one canonical file",
      "Deduplicate exact path bytes across the list",
      "A listed ignored file stays in inventory; its baseline attribution is `NOT_CHECKED`",
      "content state",
      "file type",
      "containment",
      "before each edit batch",
      "drift stops mutation",
    ]);
  });

  it("discovers formatter capability without executing discovery candidates", () => {
    const targetEvidence = [
      readProjectFile(scopeReferencePath),
      readProjectFile(receiptReferencePath),
    ].join("\n");
    assertGuidanceIncludesAll(targetEvidence, scopeReferencePath, [
      "formatter discovery is read-only",
      "never execute a package resolver, package manager, formatter, or project script merely to discover a command",
      "READY",
      "NOT_FOUND",
      "AMBIGUOUS",
      "preserve repository-owned flags",
      "scope the command to formatter-owned writable paths",
      "under a line limit, run the write command only where the baseline check passed",
      "complete formatter-capability outcome",
      "current project authority",
      "temporary copy inside the repository is forbidden",
      "owned command with a failed availability check has execution status `UNAVAILABLE`, not capability `NOT_FOUND`",
      "baseline `FAIL` remains recorded even when the final check passes",
    ]);
  });

  it("separates command status from claim verdict", () => {
    const targetEvidence = readProjectFile(receiptReferencePath);
    assertGuidanceIncludesAll(targetEvidence, receiptReferencePath, [
      "Command status",
      "PASS | FAIL | NOT_RUN | UNAVAILABLE",
      "Claim verdict",
      "VERIFIED | REFUTED | NOT_CHECKED",
      "a passing command never makes an untested claim verified",
      "Shared evidence quality",
      "OBSERVED | INFERRED | UNVERIFIED | HUMAN-PENDING",
      "Shared proof class",
      "RUNTIME | CONTRACT-GREP | STATIC | NOT-REPRODUCED",
      "proof class states the method that produced",
      "A claim carries both",
      "literal result, proof class",
    ]);
  });
}
