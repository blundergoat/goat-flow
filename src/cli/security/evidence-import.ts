/**
 * Read a Semgrep or Gitleaks JSON report that a person produced elsewhere and keep only fields that are safe to show.
 *
 * goat-flow did not run that scan, so it cannot say which files, rules or program produced the report.
 * The result is always marked `UNVERIFIED`. Nothing inside the report is opened, fetched or followed.
 */
import { fstatSync } from "node:fs";

import { readProjectFileBytes } from "../project-file.js";
import {
  emptyCoverage,
  IMPORT_BYTES,
  importedCoveragePath,
  importedPath,
  RULE_NAME,
  SCAN_SCHEMA,
  type ParsedScan,
  type ScanMode,
  type ScannerName,
  type SecurityScanResult,
} from "./contract.js";
import { parseGitleaksReport } from "./gitleaks-adapter.js";
import { readSemgrepDocument, summarizeDocument } from "./semgrep-adapter.js";
import {
  isSupportedSemgrepVersion,
  SEMGREP_VERSIONS,
} from "./tool-discovery.js";

/**
 * Read standard input up to the import limit, whether it is a file, a pipe or a closed stream.
 *
 * @param maxBytes - largest accepted input
 * @returns all supplied bytes, or an empty buffer for empty input or a terminal so the command never waits for typing
 * @throws {Error} when the input is larger than the limit, or the read fails
 */
async function readStandardInput(maxBytes: number): Promise<Buffer> {
  // If someone types `--input -` without a pipe, let the parser report missing evidence immediately.
  if (fstatSync(0).isCharacterDevice()) return Buffer.alloc(0);
  // One bounded buffer prevents a series of small writes from retaining a full allocation for each chunk.
  const input = Buffer.alloc(maxBytes);
  let total = 0;
  // Wait through pauses between writes so a slow producer can finish sending the report.
  for await (const chunk of process.stdin) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    // Stop at the first excess byte instead of passing an incomplete report to the parser.
    if (bytes.length > maxBytes - total)
      throw new Error(`Standard input exceeds ${maxBytes} bytes.`);
    total += bytes.copy(input, total);
  }
  return input.subarray(0, total);
}

/**
 * Read the supplied bytes from standard input or one regular project file.
 *
 * @param projectRoot - selected project
 * @param input - `-` for standard input or a file inside the project. An empty path does not select standard input.
 * @param label - command name used in the message a person sees
 * @returns bounded input bytes, possibly empty if the file or stream supplied no evidence
 * @throws {Error} with a short reason when the input is missing, linked, outside the project or too large
 */
export async function readSuppliedBytes(
  projectRoot: string,
  input: string,
  label: string,
): Promise<Buffer> {
  try {
    return input === "-"
      ? await readStandardInput(IMPORT_BYTES)
      : readProjectFileBytes(projectRoot, input, IMPORT_BYTES);
  } catch {
    // A moved report or a pipe over the limit gets the same input guidance without revealing a local path.
    throw new Error(
      `Cannot read the ${label} input. Use a regular file inside the project, or standard input, up to ${IMPORT_BYTES} bytes.`,
    );
  }
}

/** Keep the reported Semgrep version only for a supported document. A malformed or unsupported import carries a reason and no leads. */
function parseSemgrepImport(bytes: Buffer): {
  parsed: ParsedScan;
  version: string | null;
} {
  const document = readSemgrepDocument(bytes);
  const coverage = emptyCoverage(null);
  // A blank file or interrupted export has no trustworthy version or leads.
  if (document === null) {
    const reasons = ["The report is not complete Semgrep JSON."];
    return {
      parsed: { state: "malformed", reasons, coverage, leads: [] },
      version: null,
    };
  }
  const { version } = document;
  // Keep an unsupported version distinct from malformed JSON so users know to check the scanner release.
  if (!isSupportedSemgrepVersion(version)) {
    const reasons = [
      `The report's Semgrep version is outside the supported range ${SEMGREP_VERSIONS}.`,
    ];
    return {
      parsed: { state: "unsupported", reasons, coverage, leads: [] },
      version: null,
    };
  }
  const parsed = summarizeDocument(document, {
    /** Accept a rule name safe for review even when the original rule set is unknown. */
    acceptRule: (rule) => RULE_NAME.test(rule),
    acceptPath: importedPath,
    acceptScannedPath: importedCoveragePath,
    // An imported list can tell us which files Semgrep reported reading, but the user's original selection is unknown.
    selectedFiles: null,
  });
  return { parsed, version };
}

/**
 * Keep imported leads visible in comparisons. The time of import says nothing about when the scan ran.
 * Invariant: scope, digests, revision and scan time stay unknown because goat-flow only read the report.
 */
function importedResult(
  scanner: ScannerName,
  mode: ScanMode,
  parsed: ParsedScan,
  version: string | null,
): SecurityScanResult {
  return {
    schemaVersion: SCAN_SCHEMA,
    evidenceUse: "lead-only",
    origin: "imported",
    ...parsed,
    leadCount: parsed.leads.length,
    run: {
      scanner,
      mode,
      version,
      // The supplied file is evidence of a scan elsewhere. Its location tells us nothing about that scan's scope or approval.
      scope: [],
      snapshotDigest: null,
      rulesDigest: null,
      limitsDigest: null,
      previewDigest: null,
      revision: "unresolved",
      scannedAt: null,
      provenance: "UNVERIFIED",
    },
    // The import never starts a local scanner or inspects its private workspace.
    discardedErrorBytes: null,
    leftoverCopies: [],
  };
}

/**
 * Import one Semgrep report as unverified leads.
 *
 * A `complete` import lists scanned files with no warnings, errors or dropped entries. Its origin remains unverified.
 *
 * @param bytes - bounded input from a file or standard input. Empty input gives a malformed result.
 * @returns the same result shape as a run, with every digest that goat-flow cannot vouch for set to null
 */
export function importSemgrepReport(bytes: Buffer): SecurityScanResult {
  const { parsed, version } = parseSemgrepImport(bytes);
  return importedResult("semgrep", "files", parsed, version);
}

/**
 * Import one Gitleaks report as unverified leads.
 *
 * A commit on any retained lead selects history mode. An empty list defaults to file mode.
 * Gitleaks supplies neither its version nor a list of files scanned, so coverage stays unknown in both modes.
 *
 * @param bytes - bounded input from a file or standard input. Empty input is malformed, while `[]` is a valid report.
 * @returns the same result shape as a run, with every digest that goat-flow cannot vouch for set to null
 */
export function importGitleaksReport(bytes: Buffer): SecurityScanResult {
  const parsed = parseGitleaksReport(bytes);
  // Without a retained commit, even an empty Gitleaks report is treated as a files import.
  const mode = parsed.leads.some((lead) => lead.commit !== undefined)
    ? "history"
    : "files";
  return importedResult("gitleaks", mode, parsed, null);
}
