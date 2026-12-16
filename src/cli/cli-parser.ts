/**
 * Resolve the operator's command, options, and input paths before dispatch.
 *
 * Use this entry point to reject malformed usage with an actionable CLIError and exit code 2.
 * Command parsers keep report input, selected projects, and workflow-specific operands separate.
 */

import { parseArgs } from "node:util";
import { resolve } from "node:path";
import type { CLIOptions, AgentId } from "./types.js";
import {
  validAgents,
  validAgentFlags,
  validAgentList,
} from "./cli-agent-options.js";
import { CLIError } from "./cli-error.js";
import {
  validatePlansFlags,
  parsePlansMaxActive,
  parsePlansBandQuantiles,
  parsePlansTimeCategoryArg,
} from "./cli-parser-plans.js";
import {
  COMMANDS,
  REMOVED_COMMANDS,
  VALID_FORMATS,
  type ClaimsSubcommand,
  type Command,
  type DiagnosticsSubcommand,
  type HookSubcommand,
  type LearnEntryType,
  type LearnEvidenceKind,
  type LearnSubcommand,
  type ParsedArgValues,
  type ParsedCLI,
  type PlansSubcommand,
  type PlansTimeAction,
  type QualitySubcommand,
  type SecurityRequest,
  type SkillSubcommand,
} from "./cli-types.js";
import { parseDiagnosticsPositionals } from "./diagnostics-command-parser.js";
import {
  assertTerminalSafeClaimArgument,
  parseCommandPositionals,
  parseClaimsPositionals,
  parseEventsPositionals,
  parseHookScenarioArg,
  parseHooksPositionals,
  parseLearnPositionals,
  parsePlansPositionals,
  parseQualityModeArg,
  parseRecallPositionals,
  resolveOutputPath,
} from "./cli-parser-positionals.js";
import { buildReviewCLIFields } from "./review-command-parser.js";
import { parseSecurityRequest } from "./security-command-parser.js";
import {
  buildSkillCLIFields,
  parseSkillPositionals,
  validateSkillFlags,
  type SkillPositionals,
} from "./skill-command-parser.js";

const GLOBAL_INFORMATIONAL_FLAGS = new Set(["--help", "-h", "--version", "-v"]);
const CLAIM_MARKER_SHA256 = /^[a-f0-9]{64}$/u;

/**
 * Flags a developer can use to describe one learning-loop scaffold.
 *
 * Kept together so strict parsing and command-specific validation expose the same authoring vocabulary.
 * The parser loads this group only as option declarations; validation still prevents other commands from accepting them.
 */
const LEARN_ARG_OPTIONS = {
  type: { type: "string" },
  title: { type: "string" },
  evidence: { type: "string", multiple: true },
  search: { type: "string", multiple: true },
  "evidence-kind": { type: "string" },
} as const;

/**
 * Flags for local scanner evidence.
 *
 * None of them carries a command line, a scanner option or a rule path, so a request cannot widen what a scan may do.
 */
const SECURITY_ARG_OPTIONS = {
  scanner: { type: "string" },
  scope: { type: "string", multiple: true },
  history: { type: "boolean" },
  authorize: { type: "string" },
  input: { type: "string" },
} as const;

/** Every token accepted by strict `parseArgs`; command validators below still own placement and combinations. */
const CLI_ARG_OPTIONS = {
  project: { type: "string", multiple: true },
  "expected-version": { type: "string", multiple: true },
  "fingerprint-only": { type: "boolean" },
  format: { type: "string" },
  agent: { type: "string" },
  mode: { type: "string" },
  verbose: { type: "boolean", default: false },
  output: { type: "string", short: "o" },
  all: { type: "boolean", default: false },
  limit: { type: "string" },
  harness: { type: "boolean", default: false },
  "check-drift": { type: "boolean", default: false },
  "check-content": { type: "boolean", default: false },
  "trusted-target": { type: "boolean", default: false },
  "no-audit-details": { type: "boolean", default: false },
  check: { type: "boolean", default: false },
  apply: { type: "boolean", default: false },
  "dry-run": { type: "boolean", default: false },
  "confirm-upgrade": { type: "string" },
  "migrate-state-only": { type: "boolean", default: false },
  force: { type: "boolean", default: false },
  "force-managed": { type: "boolean", default: false },
  "force-user-owned": { type: "boolean", default: false },
  "force-path": { type: "string", multiple: true },
  "update-config-version": { type: "boolean", default: false },
  "clean-deprecated": { type: "boolean", default: false },
  dev: { type: "boolean", default: false },
  draft: { type: "string" },
  "red-log": { type: "string" },
  interactive: { type: "boolean", default: false },
  name: { type: "string" },
  skill: { type: "string" },
  scenario: { type: "string" },
  strict: { type: "boolean", default: false },
  "max-active": { type: "string" },
  "band-quantiles": { type: "string" },
  category: { type: "string" },
  "session-id": { type: "string" },
  target: { type: "string" },
  "marker-sha256": { type: "string" },
  "confirm-abandoned": { type: "boolean", default: false },
  ...LEARN_ARG_OPTIONS,
  ...SECURITY_ARG_OPTIONS,
  finalize: { type: "boolean", default: false },
  "discard-open": { type: "boolean", default: false },
  "confirm-long-span": { type: "boolean", default: false },
  yes: { type: "boolean", short: "y", default: false },
  json: { type: "boolean", default: false },
  help: { type: "boolean", short: "h", default: false },
  version: { type: "boolean", short: "v", default: false },
} as const;

/**
 * Parse the positional subcommand from raw CLI args; throws CLIError for removed or unknown commands.
 *
 * @throws {CLIError} when the command is unknown or was removed
 */
function parseCommand(argv: string[]): {
  command: Command;
  filteredArgs: string[];
} {
  const filteredArgs = [...argv];
  const first = filteredArgs[0];
  // With no command, open the CLI menu so the operator can choose a task.
  if (first === undefined) return { command: "menu", filteredArgs };
  // Retired command names need their migration message before any current command is selected.
  if (Object.hasOwn(REMOVED_COMMANDS, first)) {
    const message = REMOVED_COMMANDS[first];
    // A known replacement message tells the operator how to retry the removed command.
    if (message !== undefined) throw new CLIError(message, 2);
  }
  // Consume the command name once so the remaining words keep their operand roles.
  if (COMMANDS.includes(first as Command)) {
    return { command: filteredArgs.shift() as Command, filteredArgs };
  }
  // Top-level help and version do not require the operator to choose a workflow first.
  if (GLOBAL_INFORMATIONAL_FLAGS.has(first)) {
    return { command: "menu", filteredArgs };
  }
  throw new CLIError(
    `Unknown command: "${first}". Run "goat-flow --help" to list commands.`,
    2,
  );
}

/**
 * Parse the `--format` flag; throws CLIError for invalid values before command dispatch.
 *
 * @throws {CLIError} when the format is not json, text, markdown or sarif
 */
function parseFormatArg(rawFormat: string | undefined): CLIOptions["format"] {
  const defaultFormat: CLIOptions["format"] = process.stdout.isTTY
    ? "text"
    : "json";
  // Without an explicit format, use this command's normal presentation.
  if (!rawFormat) return defaultFormat;
  // Reject unsupported formats before a command produces an unreadable or misleading result.
  if (!VALID_FORMATS.includes(rawFormat as (typeof VALID_FORMATS)[number])) {
    throw new CLIError(
      `Invalid format: ${rawFormat}. Use: json, text, markdown, sarif`,
      2,
    );
  }
  return rawFormat as CLIOptions["format"];
}

/**
 * Parse the `--agent` flag; throws CLIError for invalid or deprecated aggregate values.
 *
 * @throws {CLIError} when the agent is `all`, which is no longer supported, or is not a known agent id
 */
function parseAgentArg(rawAgent: string | undefined): AgentId | null {
  // No agent selection leaves the command's own default or selection flow in control.
  if (!rawAgent) return null;
  // Setup now targets one agent per invocation, so an all-agent request needs separate commands.
  if (rawAgent === "all") {
    throw new CLIError(
      `--agent all is no longer supported. Run setup separately for each agent: ${validAgentFlags()}`,
      2,
    );
  }
  // A misspelled agent must not silently install another agent's harness.
  if (!validAgents().includes(rawAgent as AgentId)) {
    throw new CLIError(
      `Invalid agent: ${rawAgent}. Use: ${validAgentList()}`,
      2,
    );
  }
  return rawAgent as AgentId;
}

/**
 * Reject a flag the user placed on a command it does not belong to.
 * Error behavior: throws CLIError with exit code 2 naming the flag and its owning command.
 *
 * @param command - command the user actually invoked
 * @param expectedCommand - the only command this flag is valid for
 *
 * @param flag - flag name as the user typed it, echoed verbatim in the message
 * @param isSet - whether the user supplied the flag; false always passes
 *
 * @returns nothing; returning at all means the placement is valid
 * @throws {CLIError} when the flag is supplied on a command other than the one it belongs to
 */
function rejectFlagOutsideCommand(
  command: Command,
  expectedCommand: Command,
  flag: string,
  isSet: boolean,
): void {
  // An omitted option imposes no restriction; a supplied option belongs only to its owning command.
  if (command === expectedCommand || !isSet) return;
  throw new CLIError(
    `${flag} is only valid for the ${expectedCommand} command.`,
    2,
  );
}

/** Read one repeatable string option as a list; an absent option yields an empty list. */
function parsedStringList(
  values: ParsedArgValues,
  name: string,
): readonly string[] {
  const raw = values[name];
  // `parseArgs` omits the key entirely until the user supplies the option at least once.
  return Array.isArray(raw)
    ? raw.filter((entry): entry is string => typeof entry === "string")
    : [];
}

/** Return whether a raw `parseArgs` boolean flag was explicitly set. */
function parsedFlag(values: ParsedArgValues, name: string): boolean {
  return values[name] === true;
}

/** Return a raw `parseArgs` string value without trusting the option map shape. */
function parsedString(
  values: ParsedArgValues,
  name: string,
): string | undefined {
  const parsedEntry = values[name];
  return typeof parsedEntry === "string" ? parsedEntry : undefined;
}

/** Supply ignored, valid namespace positionals while help or version short-circuits dispatch. */
const INFORMATIONAL_POSITIONALS: Partial<Record<Command, string[]>> = {
  claims: ["inspect"],
  diagnostics: ["context"],
  events: ["tail"],
  hooks: ["list"],
  learn: ["new"],
  plans: ["export", "."],
  recall: ["."],
  review: ["validate"],
  security: ["tools"],
};
/** Choose real positionals unless the CLI will stop after rendering information. */
function selectCommandPositionals(
  command: Command,
  positionals: string[],
  values: ParsedArgValues,
): string[] {
  const isInformational =
    parsedFlag(values, "help") || parsedFlag(values, "version");
  return isInformational
    ? (INFORMATIONAL_POSITIONALS[command] ?? [])
    : positionals;
}

/**
 * Reject shared flags when they are attached to commands that do not support them.
 *
 * Use after parsing so the user sees the first incompatible flag before any command starts.
 * Error behavior: throws `CLIError` with exit code 2 for the first incompatible flag.
 *
 * @throws {CLIError} when a shared flag is attached to a command that does not support it, such as --output on recall
 */
function validateCommonFlags(command: Command, values: ParsedArgValues): void {
  rejectFlagOutsideCommand(
    command,
    "audit",
    "--format sarif",
    parsedString(values, "format") === "sarif",
  );
  rejectFlagOutsideCommand(
    command,
    "quality",
    "--all",
    parsedFlag(values, "all"),
  );
  rejectFlagOutsideCommand(
    command,
    "quality",
    "--mode",
    parsedString(values, "mode") !== undefined,
  );
  rejectFlagOutsideCommand(
    command,
    "events",
    "--limit",
    parsedString(values, "limit") !== undefined,
  );
  rejectFlagOutsideCommand(
    command,
    "audit",
    "--no-audit-details",
    parsedFlag(values, "no-audit-details"),
  );
  // The shared parser recognises these flags on any command. Reject misplaced ones here so an input or approval cannot be silently ignored.
  for (const flag of Object.keys(SECURITY_ARG_OPTIONS)) {
    rejectFlagOutsideCommand(
      command,
      "security",
      `--${flag}`,
      values[flag] !== undefined,
    );
  }
  // Recall is read-only and owns stricter output choices than the shared parser can express.
  if (command === "recall") {
    // Writing recall results to a file would violate the command's read-only user contract.
    if (parsedString(values, "output") !== undefined) {
      throw new CLIError(
        "recall is read-only and does not support --output.",
        2,
      );
    }
    // Recall renders only its text and JSON views, so Markdown is rejected instead of silently changing format.
    if (parsedString(values, "format") === "markdown") {
      throw new CLIError("recall supports only text or json output.", 2);
    }
  }
}

/**
 * Reject claims-only flags before another command can silently ignore them. Error behavior: throws CLIError for the first misplaced option.
 *
 * @throws {CLIError} when a claims-only flag is supplied to another command
 */
function rejectClaimsFlagsOutsideCommand(values: ParsedArgValues): void {
  const claimsOnlyFlags: Array<[string, boolean]> = [
    ["--target", parsedString(values, "target") !== undefined],
    ["--marker-sha256", parsedString(values, "marker-sha256") !== undefined],
    ["--confirm-abandoned", parsedFlag(values, "confirm-abandoned")],
  ];
  // Recovery-only options must not acquire meaning in an unrelated CLI workflow.
  for (const [flag, isSupplied] of claimsOnlyFlags) {
    // An option the operator did not supply cannot invalidate another command.
    if (!isSupplied) continue;
    throw new CLIError(
      `${flag} is only valid for ${flag === "--target" ? "claims" : "claims recover"}.`,
      2,
    );
  }
}

/**
 * Require terminal text/JSON output because claim inspection is not a report-file writer. Error behavior: throws CLIError before dispatch.
 *
 * @throws {CLIError} when claims is given --output or a format other than text or json
 */
function validateClaimsOutput(values: ParsedArgValues): void {
  // Claim inspection and recovery report to the terminal; they do not create an output artifact.
  if (parsedString(values, "output") !== undefined) {
    throw new CLIError(
      "claims is terminal-only and does not support --output.",
      2,
    );
  }
  const selectedFormat = parsedString(values, "format");
  // Claim results support human text or machine JSON, with no implied conversion to other report formats.
  if (
    selectedFormat !== undefined &&
    selectedFormat !== "text" &&
    selectedFormat !== "json"
  ) {
    throw new CLIError("claims supports only text or json output.", 2);
  }
}

/**
 * Keep recovery-only proof away from read-only inspection. Error behavior: throws CLIError when either mutation flag is supplied.
 *
 * @throws {CLIError} when --marker-sha256 or --confirm-abandoned is supplied to claims inspect
 */
function validateClaimsInspectFlags(values: ParsedArgValues): void {
  // A marker hash authorizes a specific recovery candidate and has no role in inspection.
  if (parsedString(values, "marker-sha256") !== undefined) {
    throw new CLIError("--marker-sha256 is only valid for claims recover.", 2);
  }
  // Inspecting a claim does not consume a declaration that its writer has abandoned it.
  if (parsedFlag(values, "confirm-abandoned")) {
    throw new CLIError(
      "--confirm-abandoned is only valid for claims recover.",
      2,
    );
  }
}

/**
 * Require exact digest syntax and a separate human confirmation before recovery dispatch. Error behavior: throws CLIError before marker access.
 *
 * @throws {CLIError} when --marker-sha256 is missing or is not 64 lowercase hex characters, or --confirm-abandoned is missing
 */
function validateClaimsRecoveryFlags(values: ParsedArgValues): void {
  const markerSha256 = parsedString(values, "marker-sha256");
  // Recovery needs the exact marker the operator inspected so a newer claim cannot be released accidentally.
  if (markerSha256 === undefined) {
    throw new CLIError(
      "claims recover requires --marker-sha256 <64-lowercase-hex>.",
      2,
    );
  }
  // A malformed marker hash cannot identify the claim the operator intended to recover.
  if (!CLAIM_MARKER_SHA256.test(markerSha256)) {
    throw new CLIError(
      "--marker-sha256 must be exactly 64 lowercase hexadecimal characters.",
      2,
    );
  }
  // Recovery requires the operator's explicit abandoned-writer declaration before releasing a claim.
  if (!parsedFlag(values, "confirm-abandoned")) {
    throw new CLIError(
      "claims recover requires --confirm-abandoned after you verify that no writer still owns the target.",
      2,
    );
  }
}

/**
 * Keep marker identity and explicit confirmation on the single recovery route that consumes them.
 *
 * The branches stay separate because inspection must remain read-only while recovery requires two independent operator inputs.
 * Error behavior: throws CLIError with exit code 2 before marker access for misplaced, missing, malformed, or persistence-capable options.
 *
 * @throws {CLIError} when a claims-only flag is given to another command, --target is missing or holds a terminal control character, the output or
 *   format is not allowed for claims, or a recovery flag is missing, malformed or given to inspect
 */
function validateClaimsFlags(
  command: Command,
  values: ParsedArgValues,
  claimsSubcommand: ClaimsSubcommand | null,
): void {
  // Other workflows reject claim-specific options instead of ignoring a misplaced recovery request.
  if (command !== "claims") {
    rejectClaimsFlagsOutsideCommand(values);
    return;
  }
  // Operators can inspect usage or version without supplying a claim target.
  if (parsedFlag(values, "help") || parsedFlag(values, "version")) return;
  validateClaimsOutput(values);
  // Claim inspection and recovery both need the project-relative target being investigated.
  if (parsedString(values, "target") === undefined) {
    throw new CLIError(
      `claims ${claimsSubcommand ?? "inspect"} requires --target <project-relative-path>.`,
      2,
    );
  }
  assertTerminalSafeClaimArgument(
    "target path",
    parsedString(values, "target") ?? "",
  );
  // Inspection checks its own options and never enters the recovery confirmation route.
  if (claimsSubcommand === "inspect") {
    validateClaimsInspectFlags(values);
    return;
  }
  validateClaimsRecoveryFlags(values);
}

/**
 * Reject runtime scenario flags outside the explicit hooks verification route.
 *
 * Error behavior: throws CLIError with exit code 2; a scenario name has no meaning for listing, toggling, or syncing, so accepting it silently would
 * imply a check that never ran.
 *
 * @param command - command the user invoked
 * @param values - parsed flag map; only `--scenario` is inspected here
 *
 * @param hookSubcommand - hooks subcommand, or null when the command is not `hooks`
 * @returns nothing; returning means no misplaced scenario flag was supplied
 * @throws {CLIError} when --scenario is used outside hooks verify
 */
function validateHookFlags(
  command: Command,
  values: ParsedArgValues,
  hookSubcommand: HookSubcommand | null,
): void {
  const scenario = parsedString(values, "scenario");
  // A scenario name has no meaning for listing, toggling, syncing, or another command.
  if (
    scenario !== undefined &&
    (command !== "hooks" || hookSubcommand !== "verify")
  ) {
    throw new CLIError(
      "--scenario is only valid for the hooks verify command.",
      2,
    );
  }
}

/** Returns true when the command resolves to a deterministic install or setup preview/apply path. */
function isInstallCommand(command: Command, values: ParsedArgValues): boolean {
  return (
    command === "install" ||
    (command === "setup" &&
      (parsedFlag(values, "apply") || parsedFlag(values, "dry-run")))
  );
}
/**
 * Validate managed-preview combinations; throws CLIError before ignored write flags confuse users.
 *
 * @throws {CLIError} when --dry-run is used outside install, setup or learn new
 */
function validateDryRunFlag(command: Command, values: ParsedArgValues): void {
  const shouldDryRun = parsedFlag(values, "dry-run");
  const commandSupportsDryRun =
    command === "install" || command === "setup" || command === "learn";
  // A dry run on another command would promise a preview that command cannot produce, so the CLI rejects it before dispatch.
  if (shouldDryRun && !commandSupportsDryRun) {
    throw new CLIError(
      "--dry-run is only valid for install, setup, or learn new.",
      2,
    );
  }
  // Authority flags stay valid on a preview because they change what apply would do; --migrate-state-only is rejected separately.
}

/**
 * Reject authority combinations that would widen a write past what the user named.
 *
 * Error behavior: throws CLIError with exit code 2 for a force flag outside install/setup, and again for `--force-user-owned` with no `--force-path`,
 * because replacing user-owned content is never a broad choice; every such file must be named explicitly.
 *
 * @param command - command the user invoked; only install and setup routes may carry force flags
 *
 * @param values - parsed flag map; the three force flags are inspected here
 * @returns nothing; returning means no force flag widens the write beyond the named paths
 * @throws {CLIError} when an authority flag is used outside install or setup --apply/--dry-run, or --force-user-owned has no --force-path
 */
function validateAuthorityFlags(
  command: Command,
  values: ParsedArgValues,
): void {
  const authorityFlags: Array<[string, boolean]> = [
    ["--force-managed", parsedFlag(values, "force-managed")],
    ["--force-user-owned", parsedFlag(values, "force-user-owned")],
    ["--force-path", parsedStringList(values, "force-path").length > 0],
  ];
  // Installation authority options apply only where the CLI can plan or write an installation.
  for (const [flag, isSupplied] of authorityFlags) {
    // Reject an installation approval flag on a command that cannot use that approval.
    if (isSupplied && !isInstallCommand(command, values)) {
      throw new CLIError(
        `${flag} is only valid for install or setup --apply/--dry-run.`,
        2,
      );
    }
  }
  // Replacing user-owned content is never a broad choice; it names each path it touches.
  if (
    parsedFlag(values, "force-user-owned") &&
    parsedStringList(values, "force-path").length === 0
  ) {
    throw new CLIError(
      "--force-user-owned requires at least one --force-path <path>. Name each user-owned file to replace; there is no broad user-owned override.",
      2,
    );
  }
}

/**
 * Keep recovery storage-only; throws CLIError before dispatch when the user's command or flags conflict.
 *
 * @throws {CLIError} when --migrate-state-only is used outside install, or with --dry-run, a force option, --update-config-version or
 *   --clean-deprecated
 */
function validateStateMigrationFlag(
  command: Command,
  values: ParsedArgValues,
): void {
  // Ordinary commands keep their existing validation when the user has not selected storage recovery.
  if (!parsedFlag(values, "migrate-state-only")) return;
  // Only the explicit install recovery action may relocate the selected project's old bookkeeping.
  if (command !== "install") {
    throw new CLIError("--migrate-state-only is only valid for install.", 2);
  }
  const conflictingFlags = [
    "dry-run",
    "force",
    "force-managed",
    "force-user-owned",
    "update-config-version",
    "clean-deprecated",
  ];
  // A recovery request must not also authorize preview, replacement, or installation cleanup.
  if (
    conflictingFlags.some((flag) => parsedFlag(values, flag)) ||
    parsedStringList(values, "force-path").length > 0
  ) {
    throw new CLIError(
      "--migrate-state-only cannot be combined with --dry-run, force options, --update-config-version, or --clean-deprecated.",
      2,
    );
  }
}

/**
 * Validate deterministic install/setup flags; throws CLIError when flags target the wrong command.
 *
 * @throws {CLIError} when an install, dry-run, authority or state-migration flag is attached to a command that does not take it, --migrate-state-only
 *   is combined with a conflicting flag, or --force-user-owned has no --force-path
 */
function validateInstallFlags(command: Command, values: ParsedArgValues): void {
  validateStateMigrationFlag(command, values);
  validateDryRunFlag(command, values);
  validateAuthorityFlags(command, values);
  // Applying setup changes is specific to setup; another command cannot inherit that request.
  if (command !== "setup" && parsedFlag(values, "apply")) {
    throw new CLIError("--apply is only valid for the setup command.", 2);
  }
  // Plan exports may also use force, but only to regenerate an explicit local output path.
  if (
    parsedFlag(values, "force") &&
    !isInstallCommand(command, values) &&
    command !== "plans"
  ) {
    throw new CLIError(
      "--force is only valid for install, setup --apply, or plans export.",
      2,
    );
  }
  const installOnly: Array<[string, boolean | undefined]> = [
    ["--update-config-version", parsedFlag(values, "update-config-version")],
    ["--clean-deprecated", parsedFlag(values, "clean-deprecated")],
  ];
  // Installation-only settings must not silently change the meaning of another workflow.
  for (const [flag, set] of installOnly) {
    // Only supplied installation settings need this command-boundary check.
    if (set === true && !isInstallCommand(command, values)) {
      throw new CLIError(
        `${flag} is only valid for install or setup --apply/--dry-run.`,
        2,
      );
    }
  }
}

/** Return whether this route can execute code from the selected target. */
function routeCanExecuteTarget(
  command: Command,
  values: ParsedArgValues,
  qualitySubcommand: QualitySubcommand,
  hookSubcommand: HookSubcommand | null,
): boolean {
  // These routes can reach target-controlled commands, so their trust declarations are meaningful.
  if (
    command === "audit" ||
    (command === "quality" && qualitySubcommand === "prompt") ||
    (command === "hooks" && hookSubcommand === "verify")
  ) {
    return true;
  }
  return (
    command === "setup" &&
    !parsedFlag(values, "apply") &&
    !parsedFlag(values, "dry-run")
  );
}

/**
 * Restrict the target-code trust choice to executing routes; throws CLIError for an inert route and for a trusted audit that names no agent.
 *
 * @throws {CLIError} when --trusted-target is used on a route that cannot run target code, or on audit without --agent
 */
function validateTargetTrustFlag(
  command: Command,
  values: ParsedArgValues,
  qualitySubcommand: QualitySubcommand,
  hookSubcommand: HookSubcommand | null,
): void {
  // Without an explicit trust declaration, leave the route's normal execution checks in control.
  if (!parsedFlag(values, "trusted-target")) return;

  // The trust flag must not imply an execution policy on a route that cannot run target code.
  if (
    !routeCanExecuteTarget(command, values, qualitySubcommand, hookSubcommand)
  ) {
    throw new CLIError(
      "--trusted-target is only valid for audit, setup prompt, quality prompt, or hooks verify.",
      2,
    );
  }

  // Trusted audit needs full runtime deny proof for a selected agent.
  // Refuse an omitted agent here so the user's report cannot claim a probe that never ran.
  if (command === "audit" && typeof values["agent"] !== "string") {
    throw new CLIError(
      "audit --trusted-target requires --agent <id> so the runtime deny check has an agent to execute.",
      2,
    );
  }
}

/**
 * Validate quality mode flags against the selected quality subcommand.
 *
 * Error behavior: throws CLIError with exit code 2 for `--mode` off its three routes, and for `--output` on save, which owns its report destination
 * and must not be redirected.
 *
 * @param command - command the user invoked; non-quality commands pass through untouched
 * @param values - parsed flag map; `--mode` and `--output` are inspected here
 *
 * @param qualitySubcommand - selected quality subcommand
 * @returns nothing; returning means both flags are on routes that honour them
 * @throws {CLIError} when --mode is used outside quality prompt, history and diff, or --output is given to quality save
 */
function validateQualityFlags(
  command: Command,
  values: ParsedArgValues,
  qualitySubcommand: QualitySubcommand,
): void {
  // A quality mode selects prompt or historical results; it cannot alter report persistence.
  if (
    command === "quality" &&
    parsedString(values, "mode") !== undefined &&
    !["prompt", "history", "diff"].includes(qualitySubcommand)
  ) {
    throw new CLIError(
      "--mode is only valid for quality prompt, quality history, and quality diff.",
      2,
    );
  }
  // Quality save chooses its own receipt destination so the caller cannot redirect the saved assessment.
  if (
    command === "quality" &&
    qualitySubcommand === "save" &&
    parsedString(values, "output") !== undefined
  ) {
    throw new CLIError(
      "--output is not valid for quality save; the command owns its report destination.",
      2,
    );
  }
}

/**
 * Keep learning-entry details on `learn new`, where the developer can see what they affect.
 * Use during cross-flag validation before any command handler runs.
 *
 * @throws CLIError with exit code 2 for the first misplaced learn-only flag
 */
function validateLearnFlagPlacement(
  command: Command,
  values: ParsedArgValues,
): void {
  const learnOnlyFlags: Array<[string, boolean]> = [
    ["--type", parsedString(values, "type") !== undefined],
    ["--title", parsedString(values, "title") !== undefined],
    ["--evidence", parsedStringList(values, "evidence").length > 0],
    ["--search", parsedStringList(values, "search").length > 0],
    ["--evidence-kind", parsedString(values, "evidence-kind") !== undefined],
  ];
  // The learn command owns every listed flag, so its request proceeds to the content validators below.
  if (command === "learn") return;
  // Another command may have received a learn-only flag, so report the first misplaced option rather than ignore author intent.
  for (const [flag, isSupplied] of learnOnlyFlags) {
    // A supplied flag would otherwise have no user-visible effect on this command.
    if (isSupplied) {
      throw new CLIError(`${flag} is only valid for learn new.`, 2);
    }
  }
}

/**
 * Read the entry type after confirming the developer named a type, category, and title.
 * Use before validating type-specific citations or evidence taxonomy.
 *
 * @throws CLIError with exit code 2 when a required value is absent or the entry type is unknown
 */
function requireLearnEntryType(values: ParsedArgValues): LearnEntryType {
  const entryType = parsedString(values, "type");
  const category = parsedString(values, "category");
  const title = parsedString(values, "title");
  // A missing core value leaves either the bucket or heading unknown, so the CLI stops before resolving a destination.
  if (
    entryType === undefined ||
    category === undefined ||
    title === undefined
  ) {
    throw new CLIError(
      "learn new requires --type, --category, and --title.",
      2,
    );
  }
  // Decisions require human routing and are intentionally absent; any other unknown type gets the supported scaffold list.
  if (
    entryType !== "footgun" &&
    entryType !== "lesson" &&
    entryType !== "pattern"
  ) {
    throw new CLIError("--type must be footgun, lesson, or pattern.", 2);
  }
  return entryType;
}

/**
 * Pair each cited project file with the literal text the developer verified there.
 * Use before the writer asks the shared anchor checker to resolve those pairs.
 *
 * @throws CLIError with exit code 2 for unequal pairs or a footgun with no citation
 */
function validateLearnCitationFlags(
  entryType: LearnEntryType,
  values: ParsedArgValues,
): void {
  const evidencePaths = parsedStringList(values, "evidence");
  const searchLiterals = parsedStringList(values, "search");
  // Unequal lists cannot identify which literal belongs to which file, so no prospective entry is built.
  if (evidencePaths.length !== searchLiterals.length) {
    throw new CLIError(
      "Each --evidence <path> requires one paired --search <literal>, in the same order.",
      2,
    );
  }
  // A footgun without local file evidence would be an unsupported warning rather than a durable architectural trap.
  if (entryType === "footgun" && evidencePaths.length === 0) {
    throw new CLIError(
      "Footgun scaffolds require at least one --evidence/--search pair.",
      2,
    );
  }
}

/**
 * Validate the evidence label shown to readers of a footgun entry.
 * Use after the entry type is known, because lessons and patterns do not carry this taxonomy.
 *
 * @throws CLIError with exit code 2 for a missing, misplaced, or unknown taxonomy value
 */
function validateLearnEvidenceKindFlag(
  entryType: LearnEntryType,
  values: ParsedArgValues,
): void {
  const evidenceKind = parsedString(values, "evidence-kind");
  // A footgun reader needs to know whether its warning was measured, observed, or externally sourced.
  if (entryType === "footgun" && evidenceKind === undefined) {
    throw new CLIError("Footgun scaffolds require --evidence-kind.", 2);
  }
  // Lessons and patterns have no evidence-kind schema field, so accepting one would misrepresent their generated shape.
  if (entryType !== "footgun" && evidenceKind !== undefined) {
    throw new CLIError(
      "--evidence-kind is only valid for footgun scaffolds.",
      2,
    );
  }
  // Unknown taxonomy text cannot pass the same stats check that later verifies the written bucket.
  if (
    evidenceKind !== undefined &&
    evidenceKind !== "ACTUAL_MEASURED" &&
    evidenceKind !== "OBSERVED" &&
    evidenceKind !== "EXTERNAL_REFERENCE"
  ) {
    throw new CLIError(
      "--evidence-kind must be ACTUAL_MEASURED, OBSERVED, or EXTERNAL_REFERENCE.",
      2,
    );
  }
}

/**
 * Validate the flags that define one explicit learning-loop scaffold request.
 * The checks stay separated by concern so placement, paired citations, and taxonomy failures each produce one stable usage error.
 *
 * @throws CLIError with exit code 2 when a learn-only flag is misplaced or the scaffold grammar is incomplete
 */
function validateLearnFlags(command: Command, values: ParsedArgValues): void {
  validateLearnFlagPlacement(command, values);
  // Non-learning commands have no scaffold content to validate after placement checks pass.
  if (command !== "learn") return;
  // Help and version stop before dispatch, so developers can discover required authoring flags without supplying a fake scaffold request.
  if (parsedFlag(values, "help") || parsedFlag(values, "version")) return;
  const entryType = requireLearnEntryType(values);
  validateLearnCitationFlags(entryType, values);
  validateLearnEvidenceKindFlag(entryType, values);
}

/** Subcommands resolved from positionals, passed together so each flag validator can check the route it guards. */
interface SelectedSubcommands {
  claims: ClaimsSubcommand | null;
  quality: QualitySubcommand;
  skill: SkillSubcommand | null;
  hooks: HookSubcommand | null;
  plans: PlansSubcommand | null;
  plansTimeAction: PlansTimeAction | null;
}

/**
 * Apply every command-specific flag contract in one deterministic order.
 * The fixed order preserves one stable diagnostic when several supplied flags conflict.
 *
 * @throws CLIError with usage exit code 2 for the first invalid combination
 */
function validateFlagCombinations(
  command: Command,
  values: ParsedArgValues,
  selected: SelectedSubcommands,
): void {
  validateClaimsFlags(command, values, selected.claims);
  validateTargetTrustFlag(command, values, selected.quality, selected.hooks);
  validateCommonFlags(command, values);
  validateInstallFlags(command, values);
  validateQualityFlags(command, values, selected.quality);
  validateLearnFlags(command, values);
  validateSkillFlags(command, values, selected.quality, selected.skill);
  validateHookFlags(command, values, selected.hooks);
  validatePlansFlags(command, values, selected.plans, selected.plansTimeAction);
}

/**
 * Parse the events tail limit; throws CLIError for invalid values before clamping to the display cap.
 *
 * @throws {CLIError} when the limit is not a positive integer
 */
function parseEventsLimitArg(rawLimit: string | undefined): number {
  // Without --limit, events tail shows the 20 most recent entries.
  if (rawLimit === undefined) return 20;
  const parsed = Number.parseInt(rawLimit, 10);
  // Reject malformed limits instead of silently truncating or widening the requested result set.
  if (!Number.isFinite(parsed) || parsed <= 0 || String(parsed) !== rawLimit) {
    throw new CLIError("--limit must be a positive integer.", 2);
  }
  return Math.min(parsed, 500);
}

/**
 * Project choices produced by each positional grammar before the active command selects one.
 *
 * Every value is absolute, so dispatch never has to reinterpret what directory the developer named.
 * Keeping all namespaces visible here prevents a new command from accidentally using another command's path.
 */
interface CommandProjectPaths {
  review: string | null;
  quality: string;
  claims: string;
  events: string;
  hooks: string;
  plans: string;
  diagnostics: string;
  skill: string;
  learn: string;
  security: string;
}

/**
 * Commands whose first words name an action, so their project comes later and each parser resolves its own path.
 * For `plans` that path is a plan artifact rather than a project; for `hooks` a hook id can come before it.
 */
const ACTION_FIRST_COMMANDS = [
  "claims",
  "events",
  "hooks",
  "plans",
  "diagnostics",
  "skill",
  "learn",
  "security",
] as const;

/** Select the absolute project path owned by the command the developer invoked. */
function selectCommandProjectPath(
  command: Command,
  paths: CommandProjectPaths,
): string {
  // Review input files stay relative to the invoking directory; evidence comes from the separately selected project.
  if (command === "review") return paths.review ?? paths.quality;
  const owner = ACTION_FIRST_COMMANDS.find((name) => name === command);
  // Simple commands and quality's default route use the first project positional, or the current directory when it is absent.
  return owner === undefined ? paths.quality : paths[owner];
}

/** Read claim positionals only for the claim namespace; other commands keep their resolved project path. */
function parseOptionalClaimsPositionals(
  command: Command,
  commandPositionals: string[],
  fallbackProjectPath: string,
): { claimsSubcommand: ClaimsSubcommand | null; projectPath: string } {
  return command === "claims"
    ? parseClaimsPositionals(commandPositionals)
    : { claimsSubcommand: null, projectPath: fallbackProjectPath };
}

/** Read skill positionals only when the developer invoked `skill`; other commands receive inert fields and their existing project path. */
function parseOptionalSkillPositionals(
  command: Command,
  commandPositionals: string[],
  fallbackProjectPath: string,
): SkillPositionals {
  return command === "skill"
    ? parseSkillPositionals(commandPositionals)
    : {
        skillSubcommand: null,
        skillDescription: null,
        projectPath: fallbackProjectPath,
      };
}

/** Read `learn new` positionals only for that authoring route; other commands keep their existing project path and no learn action. */
function parseOptionalLearnPositionals(
  command: Command,
  commandPositionals: string[],
  fallbackProjectPath: string,
) {
  return command === "learn"
    ? parseLearnPositionals(commandPositionals)
    : { learnSubcommand: null, projectPath: fallbackProjectPath };
}

/**
 * Parse the scanner request only for `security`; other commands keep their project path and no request.
 * Help and version requests stop before dispatch, so they are not asked for the flags a real request needs.
 */
function parseOptionalSecurityRequest(
  command: Command,
  commandPositionals: string[],
  values: ParsedArgValues,
  fallbackProjectPath: string,
): { request: SecurityRequest | null; projectPath: string } {
  if (
    command !== "security" ||
    parsedFlag(values, "help") ||
    parsedFlag(values, "version")
  ) {
    return { request: null, projectPath: fallbackProjectPath };
  }
  return parseSecurityRequest(commandPositionals, {
    scanner: parsedString(values, "scanner"),
    scope: parsedStringList(values, "scope"),
    history: parsedFlag(values, "history"),
    authorize: parsedString(values, "authorize"),
    input: parsedString(values, "input"),
    output: parsedString(values, "output"),
    format: parsedString(values, "format"),
  });
}

/**
 * Build the learning fields consumed by the scaffold handler after flag validation succeeds.
 * Use inert null and empty values on other commands so dispatch sees one stable `ParsedCLI` shape.
 */
function buildLearnCLIFields(
  command: Command,
  values: ParsedArgValues,
  learnSubcommand: LearnSubcommand | null,
): Pick<
  ParsedCLI,
  | "learnSubcommand"
  | "learnEntryType"
  | "learnCategory"
  | "learnTitle"
  | "learnEvidencePaths"
  | "learnSearchLiterals"
  | "learnEvidenceKind"
> {
  // Another command must not receive stale learning values that could imply it will write a bucket.
  if (command !== "learn") {
    return {
      learnSubcommand: null,
      learnEntryType: null,
      learnCategory: null,
      learnTitle: null,
      learnEvidencePaths: [],
      learnSearchLiterals: [],
      learnEvidenceKind: null,
    };
  }
  return {
    learnSubcommand,
    learnEntryType: (parsedString(values, "type") ??
      null) as LearnEntryType | null,
    learnCategory: parsedString(values, "category") ?? null,
    learnTitle: parsedString(values, "title") ?? null,
    learnEvidencePaths: parsedStringList(values, "evidence"),
    learnSearchLiterals: parsedStringList(values, "search"),
    learnEvidenceKind: (parsedString(values, "evidence-kind") ??
      null) as LearnEvidenceKind | null,
  };
}

/** Route top-level quality/review/recall operands without adding command branches to the main parser. */
function parsePrimaryPositionals(
  command: Command,
  commandPositionals: string[],
  draftFlag: string | null,
): {
  qualityPositionals: ReturnType<typeof parseCommandPositionals>;
  recallPaths: readonly string[];
} {
  const isRecall = command === "recall";
  return {
    qualityPositionals: parseCommandPositionals(
      command,
      command === "review" || isRecall ? [] : commandPositionals,
      draftFlag,
    ),
    recallPaths: isRecall ? parseRecallPositionals(commandPositionals) : [],
  };
}

/**
 * Security scripts use exit 1 for incomplete evidence, so every option error on that route must exit 2.
 * Other commands keep their existing handling of unrecognised options.
 *
 * @param command - route selected before parsing options
 * @param filteredArgs - argument tokens left after command selection
 * @throws CLIError with exit 2 for invalid security options or a missing or ambiguous value on a listed flag
 */
function parseCLITokens(command: Command, filteredArgs: string[]) {
  try {
    return parseArgs({
      args: filteredArgs,
      options: CLI_ARG_OPTIONS,
      allowPositionals: true,
      strict: true,
    });
  } catch (error) {
    if (!(error instanceof TypeError) || !("code" in error)) throw error;
    if (
      command === "security" &&
      String(error.code).startsWith("ERR_PARSE_ARGS_")
    )
      throw new CLIError(error.message, 2);
    if (
      error.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" &&
      /'--(?:max-active|band-quantiles|project|expected-version|scanner|scope|authorize|input)\b/u.test(
        error.message,
      )
    ) {
      throw new CLIError(error.message, 2);
    }
    throw error;
  }
}

/**
 * Validate the flag's format here. The upgrade handler checks the ID against a fresh review before writing.
 *
 * @param command - only upgrade accepts a review ID
 * @param values - parsed flags, including any request to export the preview
 * @returns no override when the caller omitted the flag, leaving the terminal free to ask for confirmation
 * @throws CLIError if the ID is malformed or attached to an unrelated command or export
 */
function upgradeConfirmation(
  command: Command,
  values: ParsedArgValues,
): Pick<ParsedCLI, "confirmedUpgrade"> {
  const confirmedUpgrade = parsedString(values, "confirm-upgrade");
  if (confirmedUpgrade === undefined) return {};
  if (
    command !== "upgrade" ||
    !/^[a-f0-9]{64}$/u.test(confirmedUpgrade) ||
    values.output !== undefined
  )
    throw new CLIError(
      "--confirm-upgrade requires the exact upgrade review ID and cannot be used with --output.",
      2,
    );
  return { confirmedUpgrade };
}

/**
 * Parse raw CLI argv into structured command options.
 * Throws CLIError when a command, flag, positional, or value combination is invalid.
 *
 * @param argv - raw CLI arguments after the executable and script path
 * @returns normalized options consumed by command dispatch
 */
export function parseCLIArgs(argv: string[]): ParsedCLI {
  const { command, filteredArgs } = parseCommand(argv);

  const { values, positionals } = parseCLITokens(command, filteredArgs);
  const parsedValues = values as ParsedArgValues;
  const commandPositionals = selectCommandPositionals(
    command,
    positionals,
    parsedValues,
  );
  const { qualityPositionals, recallPaths } = parsePrimaryPositionals(
    command,
    commandPositionals,
    parsedString(parsedValues, "draft") ?? null,
  );
  const claimsPositionals = parseOptionalClaimsPositionals(
    command,
    commandPositionals,
    qualityPositionals.projectPath,
  );
  const eventsPositionals =
    command === "events"
      ? parseEventsPositionals(commandPositionals)
      : { eventsSubcommand: null, projectPath: qualityPositionals.projectPath };
  const hooksPositionals =
    command === "hooks"
      ? parseHooksPositionals(commandPositionals)
      : {
          hookSubcommand: null,
          hookId: null,
          projectPath: qualityPositionals.projectPath,
        };
  const plansPositionals =
    command === "plans"
      ? parsePlansPositionals(commandPositionals)
      : {
          plansSubcommand: null,
          plansTimeAction: null,
          projectPath: qualityPositionals.projectPath,
        };
  const { reviewProjectPath, ...reviewFields } = buildReviewCLIFields(
    command,
    commandPositionals,
    parsedStringList(parsedValues, "project"),
    parsedStringList(parsedValues, "expected-version"),
    parsedFlag(parsedValues, "fingerprint-only"),
  );
  const diagnosticsPositionals: {
    diagnosticsSubcommand: DiagnosticsSubcommand | null;
    projectPath: string;
  } =
    command === "diagnostics"
      ? parseDiagnosticsPositionals(commandPositionals)
      : {
          diagnosticsSubcommand: null,
          projectPath: qualityPositionals.projectPath,
        };
  const skillPositionals = parseOptionalSkillPositionals(
    command,
    commandPositionals,
    qualityPositionals.projectPath,
  );
  const learnPositionals = parseOptionalLearnPositionals(
    command,
    commandPositionals,
    qualityPositionals.projectPath,
  );
  const security = parseOptionalSecurityRequest(
    command,
    commandPositionals,
    parsedValues,
    qualityPositionals.projectPath,
  );
  const projectPath = selectCommandProjectPath(command, {
    review: reviewProjectPath,
    quality: qualityPositionals.projectPath,
    claims: claimsPositionals.projectPath,
    events: eventsPositionals.projectPath,
    hooks: hooksPositionals.projectPath,
    plans: plansPositionals.projectPath,
    diagnostics: diagnosticsPositionals.projectPath,
    skill: skillPositionals.projectPath,
    learn: learnPositionals.projectPath,
    security: security.projectPath,
  });
  const skillFields = buildSkillCLIFields(
    command,
    parsedValues,
    skillPositionals,
  );
  validateFlagCombinations(command, parsedValues, {
    claims: claimsPositionals.claimsSubcommand,
    quality: qualityPositionals.qualitySubcommand,
    skill: skillPositionals.skillSubcommand,
    hooks: hooksPositionals.hookSubcommand,
    plans: plansPositionals.plansSubcommand,
    plansTimeAction: plansPositionals.plansTimeAction,
  });
  const learnFields = buildLearnCLIFields(
    command,
    parsedValues,
    learnPositionals.learnSubcommand,
  );

  return {
    command,
    projectPath,
    format: parseFormatArg(
      parsedFlag(parsedValues, "json")
        ? "json"
        : parsedString(parsedValues, "format"),
    ),
    agent: parseAgentArg(parsedString(parsedValues, "agent")),
    isVerbose: parsedFlag(parsedValues, "verbose"),
    output: resolveOutputPath(
      parsedString(parsedValues, "output"),
      command === "plans" ? resolve(".") : projectPath,
    ),
    includeHarness: parsedFlag(parsedValues, "harness"),
    checkDrift: parsedFlag(parsedValues, "check-drift"),
    checkContent: parsedFlag(parsedValues, "check-content"),
    isTargetTrusted: parsedFlag(parsedValues, "trusted-target"),
    includeAuditDetails: !parsedFlag(parsedValues, "no-audit-details"),
    shouldCheck: parsedFlag(parsedValues, "check"),
    shouldApply: parsedFlag(parsedValues, "apply"),
    shouldDryRun: parsedFlag(parsedValues, "dry-run"),
    ...upgradeConfirmation(command, parsedValues),
    shouldMigrateStateOnly: parsedFlag(parsedValues, "migrate-state-only"),
    shouldForce: parsedFlag(parsedValues, "force"),
    shouldForceManaged: parsedFlag(parsedValues, "force-managed"),
    shouldForceUserOwned: parsedFlag(parsedValues, "force-user-owned"),
    forcePaths: parsedStringList(parsedValues, "force-path"),
    updateConfigVersion: parsedFlag(parsedValues, "update-config-version"),
    cleanDeprecated: parsedFlag(parsedValues, "clean-deprecated"),
    qualitySubcommand: qualityPositionals.qualitySubcommand,
    qualityDiffPair: qualityPositionals.qualityDiffPair,
    qualityValidatePath: qualityPositionals.qualityValidatePath,
    qualityMode: parseQualityModeArg(parsedString(parsedValues, "mode")),
    candidacyInput: qualityPositionals.candidacyInput,
    ...skillFields,
    eventsSubcommand: eventsPositionals.eventsSubcommand,
    eventsLimit: parseEventsLimitArg(parsedString(parsedValues, "limit")),
    hookSubcommand: hooksPositionals.hookSubcommand,
    hookId: hooksPositionals.hookId,
    hookScenario: parseHookScenarioArg(
      hooksPositionals.hookSubcommand,
      parsedString(parsedValues, "scenario"),
    ),
    claimsSubcommand: claimsPositionals.claimsSubcommand,
    claimsTargetPath: parsedString(parsedValues, "target") ?? null,
    claimsMarkerSha256: parsedString(parsedValues, "marker-sha256") ?? null,
    shouldConfirmAbandoned: parsedFlag(parsedValues, "confirm-abandoned"),
    ...reviewFields,
    plansSubcommand: plansPositionals.plansSubcommand,
    plansStrict: parsedFlag(parsedValues, "strict"),
    plansBandQuantiles: parsePlansBandQuantiles(
      parsedString(parsedValues, "band-quantiles"),
    ),
    plansMaxActive: parsePlansMaxActive(
      parsedString(parsedValues, "max-active"),
    ),
    plansTimeAction: plansPositionals.plansTimeAction,
    plansTimeCategory: parsePlansTimeCategoryArg(
      parsedString(parsedValues, "category"),
      plansPositionals.plansTimeAction,
    ),
    plansTimeSessionId: parsedString(parsedValues, "session-id"),
    plansTimeFinalize: parsedFlag(parsedValues, "finalize"),
    plansTimeDiscardOpen: parsedFlag(parsedValues, "discard-open"),
    plansTimeConfirmLongSpan: parsedFlag(parsedValues, "confirm-long-span"),
    ...learnFields,
    recallPaths,
    diagnosticsSubcommand: diagnosticsPositionals.diagnosticsSubcommand,
    securityRequest: security.request,
    includeAll: parsedFlag(parsedValues, "all"),
    isDevMode: parsedFlag(parsedValues, "dev"),
    showHelp: parsedFlag(parsedValues, "help"),
    showVersion: parsedFlag(parsedValues, "version"),
  };
}
