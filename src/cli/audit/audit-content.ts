/**
 * Collect documentation findings when the user requests audit --check-content.
 *
 * Quality, factual-claim, and snapshot-claim scanners share the same project facts and configuration.
 * Their findings become one optional report; warning findings fail this section, while information stays advisory.
 */
import { realpathSync } from "node:fs";
import { readGit } from "../review-validate-anchors.js";
import { runContentQualityChecks } from "./check-content-quality.js";
import { runFactualClaimChecks } from "./check-factual-claims.js";
import { runSnapshotClaimChecks } from "./check-snapshot-claims.js";
import type { AuditContext, ContentReport } from "./types.js";

/**
 * Merge the requested content scans into the report shown beside structural audit results.
 * The report contract fails this section only for warnings; information stays advisory, and file counts include each scanner's coverage.
 *
 * @param ctx - shared target filesystem, extracted facts, and configuration used by every content scanner
 * @returns - merged findings and coverage; no warning findings means pass, including an empty findings list
 */
export function computeContent(ctx: AuditContext): ContentReport {
  let visibleMarkdown: Set<string> | undefined;
  let ignoreCase = false;
  let limitation =
    "Does not verify arbitrary project or domain facts. Coverage depends on the documents and snapshots available.";
  // A work tree has a .git file or directory at its root; there, the additional Markdown sweep skips files Git ignores.
  // A selected subfolder has no .git entry, so it keeps the folder walk.
  if (ctx.fs.exists(".git")) {
    try {
      const root = realpathSync(ctx.projectPath);
      const topLevel = readGit(root, ["rev-parse", "--show-toplevel"])
        .toString("utf8")
        .replace(/\n$/u, "");
      // A .git entry that Git resolves to a different top level leaves this folder on the folder walk.
      if (realpathSync(topLevel) === root) {
        ignoreCase =
          readGit(root, [
            "config",
            "--type=bool",
            "--default=false",
            "--get",
            "core.ignorecase",
          ])
            .toString("utf8")
            .trim() === "true";
        const paths = readGit(root, [
          "ls-files",
          "--cached",
          "--others",
          "--exclude-standard",
          "-z",
        ]);
        visibleMarkdown = new Set(
          paths
            .toString("utf8")
            .split("\0")
            .filter((path) => /\.md$/iu.test(path)),
        );
      }
    } catch {
      limitation +=
        " Git could not identify the work tree or list its files, so the additional Markdown scan used the folder walk.";
    }
  }
  const qualityReport = runContentQualityChecks(
    ctx,
    visibleMarkdown,
    ignoreCase,
  );
  const factualClaimReport = runFactualClaimChecks(ctx);
  const snapshotClaimReport = runSnapshotClaimChecks(ctx);
  const findings = [
    ...qualityReport.findings,
    ...factualClaimReport.findings,
    ...snapshotClaimReport.findings,
  ];
  // Only warnings affect audit status; information remains available for the user's review.
  const warnings = findings.filter(
    (finding) => finding.severity === "warning",
  ).length;
  const infos = findings.filter(
    (finding) => finding.severity === "info",
  ).length;
  return {
    status: warnings === 0 ? "pass" : "fail",
    findings,
    warnings,
    infos,
    filesScanned:
      qualityReport.filesScanned +
      factualClaimReport.filesScanned +
      snapshotClaimReport.filesScanned,
    coverage: {
      scanners: [
        "Prose, readiness and semantic anchors in selected Markdown.",
        "Supported framework claims in current guidance against live goat-flow registries and source.",
        "Release count claims in CHANGELOG.md and .goat-flow/scratchpad/release.md against available manifest snapshots.",
      ],
      limitation,
    },
  };
}
