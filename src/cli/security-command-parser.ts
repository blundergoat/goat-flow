/**
 * Parses `goat-flow security <action>` before any project file is read.
 *
 * Each action accepts a fixed set of flags. There is no flag for a command line, a scanner option, a rule file or a configuration file,
 * so a request can only ever describe one of the scans goat-flow already knows.
 */
import { resolve } from "node:path";

import { CLIError } from "./cli-error.js";
import type { SecurityAction, SecurityRequest } from "./cli-types.js";
import type { ScannerName } from "./security/contract.js";

const SCANNERS: readonly ScannerName[] = ["semgrep", "gitleaks"];

/**
 * Raw flag values for one security request.
 * An empty scope list means no --scope flag was supplied. A list containing an empty string is an explicit, invalid path.
 */
interface SecurityFlags {
  scanner: string | undefined;
  scope: readonly string[];
  history: boolean;
  authorize: string | undefined;
  input: string | undefined;
  output: string | undefined;
  format: string | undefined;
}

/** Flags that each action either requires or rejects. Source selection and output format have separate checks. */
type SecurityFlagName = Exclude<
  keyof SecurityFlags,
  "format" | "scope" | "history"
>;

/** An empty list means the action takes none of the flags in FLAG_NAMES. */
const REQUIRED_FLAGS: Readonly<
  Record<SecurityAction, readonly SecurityFlagName[]>
> = {
  tools: [],
  preview: ["scanner"],
  run: ["scanner", "authorize"],
  import: ["scanner", "input"],
  report: ["input", "output"],
  compare: [],
};

const FLAG_NAMES: readonly SecurityFlagName[] = [
  "scanner",
  "authorize",
  "input",
  "output",
];

/** Preview and run need the same source selection so the user can approve exactly what will run. */
const SCANNING_ACTIONS: readonly SecurityAction[] = ["preview", "run"];

/** Tell a supported action apart from any other word the person typed. */
function isSecurityAction(word: string | undefined): word is SecurityAction {
  return word !== undefined && Object.hasOwn(REQUIRED_FLAGS, word);
}

/** Tell a supported scanner apart from any other value the person typed. */
function isScannerName(scanner: string | undefined): scanner is ScannerName {
  return SCANNERS.some((name) => name === scanner);
}

/**
 * Require every flag an action needs and refuse every flag it does not use.
 *
 * @throws {CLIError} for the first missing or unused flag
 */
function validateFlagSet(action: SecurityAction, flags: SecurityFlags): void {
  for (const name of FLAG_NAMES) {
    const isRequired = REQUIRED_FLAGS[action].includes(name);
    if (isRequired === (flags[name] !== undefined)) continue;
    throw new CLIError(
      `security ${action} ${isRequired ? "requires" : "does not accept"} --${name}.`,
      2,
    );
  }
}

/**
 * Only preview and run let the user choose a source. Import and report read supplied evidence, and compare reads saved reports.
 *
 * @throws {CLIError} when the action rejects source flags or the source is invalid for the scanner
 */
function validateSourceFlags(
  action: SecurityAction,
  flags: SecurityFlags,
): void {
  const hasScope = flags.scope.length > 0;
  if (!SCANNING_ACTIONS.includes(action)) {
    const typed = hasScope ? "--scope" : flags.history ? "--history" : null;
    if (typed !== null)
      throw new CLIError(`security ${action} does not accept ${typed}.`, 2);
    return;
  }
  requireScanSource(action, flags, hasScope);
}

/**
 * Repeated --scope flags select files together. Only Gitleaks can use --history in place of those scopes.
 *
 * @throws {CLIError} when the user selects both sources, neither source or history with Semgrep
 */
function requireScanSource(
  action: SecurityAction,
  flags: SecurityFlags,
  hasScope: boolean,
): void {
  if (flags.history && flags.scanner !== "gitleaks")
    throw new CLIError(
      "--history is only for gitleaks. Use --scope for semgrep.",
      2,
    );
  if (flags.history && hasScope)
    throw new CLIError(
      `security ${action} takes either --scope or --history, not both.`,
      2,
    );
  if (!flags.history && !hasScope)
    throw new CLIError(
      `security ${action} requires ${flags.scanner === "gitleaks" ? "--scope or --history" : "--scope"}.`,
      2,
    );
}

/**
 * Check the values a person typed, whichever action they belong to.
 *
 * @throws {CLIError} when the format, scanner or digest is not supported
 */
function validateFlagValues(flags: SecurityFlags): void {
  // Results are evidence for another tool or agent, so a text view could only drop fields from them.
  if (flags.format !== undefined && flags.format !== "json")
    throw new CLIError("security prints JSON only.", 2);
  if (flags.scanner !== undefined && !isScannerName(flags.scanner))
    throw new CLIError("--scanner supports semgrep or gitleaks.", 2);
  if (
    flags.authorize !== undefined &&
    !/^[a-f0-9]{64}$/u.test(flags.authorize)
  ) {
    throw new CLIError(
      "--authorize must be the 64-character previewDigest from security preview.",
      2,
    );
  }
}

/**
 * Parse one security request, or explain the first mistake with exit code 2.
 *
 * @param positionals - action and optional project path typed after `security`
 * @param flags - raw values of the flags this namespace owns, plus the shared output and format flags
 * @returns validated request and the absolute project path
 * @throws {CLIError} when the action, project, flags, scanner, digest or format is not supported
 */
export function parseSecurityRequest(
  positionals: readonly string[],
  flags: SecurityFlags,
): { request: SecurityRequest; projectPath: string } {
  const [action, projectPath, ...extraPositionals] = positionals;
  if (!isSecurityAction(action)) {
    throw new CLIError(
      'security requires "tools", "preview", "run", "import", "report", or "compare".',
      2,
    );
  }
  // The optional project path is the last positional argument. Extra words never reach the scanner.
  if (extraPositionals.length > 0) {
    throw new CLIError(
      `security ${action} accepts one project path and no scanner arguments.`,
      2,
    );
  }
  validateFlagValues(flags);
  validateFlagSet(action, flags);
  validateSourceFlags(action, flags);
  return {
    request: {
      action,
      scanner: isScannerName(flags.scanner) ? flags.scanner : null,
      scopes: flags.scope,
      history: flags.history,
      authorizedDigest: flags.authorize ?? null,
      input: flags.input ?? null,
    },
    projectPath: resolve(projectPath ?? "."),
  };
}
