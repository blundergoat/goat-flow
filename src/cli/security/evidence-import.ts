/**
 * Read a Semgrep or Gitleaks JSON report that a person produced elsewhere and keep only fields that are safe to show.
 *
 * goat-flow did not run that scan, so it cannot say which files, rules or program produced the report.
 * The result is always marked `UNVERIFIED`. Nothing inside the report is opened, fetched or followed.
 */
import { fstatSync, readSync } from "node:fs";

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

const READ_CHUNK_BYTES = 64 * 1024;

/**
 * Read standard input up to the import limit, whether it is a file, a pipe or a closed stream.
 *
 * @param maxBytes - largest accepted input
 * @returns bytes read through the end of the stream, or an empty buffer for a terminal so the command never waits for typing
 * @throws {Error} when the input is larger than the limit, or the read fails
 */
function readStandardInput(maxBytes: number): Buffer {
  const chunks: Buffer[] = [];
  let total = 0;
  if (fstatSync(0).isCharacterDevice()) return Buffer.alloc(0);
  for (;;) {
    const chunk = Buffer.alloc(READ_CHUNK_BYTES);
    const count = readSync(0, chunk, 0, chunk.length, null);
    if (count === 0) return Buffer.concat(chunks);
    total += count;
    if (total > maxBytes)
      throw new Error(`Standard input exceeds ${maxBytes} bytes.`);
    chunks.push(chunk.subarray(0, count));
  }
}

/**
 * Read the supplied bytes from standard input or one regular project file.
 *
 * @param projectRoot - selected project
 * @param input - `-` for standard input, otherwise a file inside the project
 * @param label - command name used in the message a person sees
 * @returns bounded input bytes
 * @throws {Error} with a short reason when the input is missing, linked, outside the project or too large
 */
export function readSuppliedBytes(
  projectRoot: string,
  input: string,
  label: string,
): Buffer {
  try {
    return input === "-"
      ? readStandardInput(IMPORT_BYTES)
      : readProjectFileBytes(projectRoot, input, IMPORT_BYTES);
  } catch {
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
  if (document === null) {
    const reasons = ["The report is not complete Semgrep JSON."];
    return {
      parsed: { state: "malformed", reasons, coverage, leads: [] },
      version: null,
    };
  }
  const { version } = document;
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
    acceptRule: (rule) => RULE_NAME.test(rule),
    acceptPath: importedPath,
    acceptScannedPath: importedCoveragePath,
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
      scope: [],
      snapshotDigest: null,
      rulesDigest: null,
      limitsDigest: null,
      previewDigest: null,
      revision: "unresolved",
      scannedAt: null,
      provenance: "UNVERIFIED",
    },
    discardedErrorBytes: null,
    leftoverCopies: [],
  };
}

/**
 * Import one Semgrep report as unverified leads.
 *
 * `complete` here describes the report alone: it parsed, listed scanned files and declared no problems.
 *
 * @param projectRoot - selected project
 * @param input - `-` for standard input, otherwise a regular file inside the project
 * @returns the same result shape as a run, with every digest that goat-flow cannot vouch for set to null
 * @throws {Error} when the input cannot be read within the import rules
 */
export function importSemgrepReport(
  projectRoot: string,
  input: string,
): SecurityScanResult {
  const { parsed, version } = parseSemgrepImport(
    readSuppliedBytes(projectRoot, input, "import"),
  );
  return importedResult("semgrep", "files", parsed, version);
}

/**
 * Import one Gitleaks report as unverified leads.
 *
 * A commit on any retained lead selects history mode. An empty list defaults to file mode.
 * Gitleaks supplies neither its version nor a list of files scanned, so coverage stays unknown in both modes.
 *
 * @param projectRoot - selected project
 * @param input - `-` for standard input, otherwise a regular file inside the project
 * @returns the same result shape as a run, with every digest that goat-flow cannot vouch for set to null
 * @throws {Error} when the input cannot be read within the import rules
 */
export function importGitleaksReport(
  projectRoot: string,
  input: string,
): SecurityScanResult {
  const parsed = parseGitleaksReport(
    readSuppliedBytes(projectRoot, input, "import"),
  );
  const mode = parsed.leads.some((lead) => lead.commit !== undefined)
    ? "history"
    : "files";
  return importedResult("gitleaks", mode, parsed, null);
}
