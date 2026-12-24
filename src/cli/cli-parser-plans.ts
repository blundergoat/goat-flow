/**
 * Parses the flags of `goat-flow plans` commands before dispatch, keeping timing writes and read-only checks on their own routes.
 *
 * A user who types, for example, `plans check --category product` gets a usage error that names the misplaced flag.
 * Usage errors exit with code 2.
 */
import { CLIError } from "./cli-error.js";
import { isForecastBandQuantiles } from "./config/config-vocabulary.js";
import type { ForecastBandQuantiles } from "./config/types.js";
import type {
  Command,
  ParsedArgValues,
  PlansSubcommand,
  PlansTimeAction,
  PlansTimeCategory,
} from "./cli-types.js";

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

/**
 * Automatic selection cannot take a second identity or redirect its response into a project file.
 * @throws {CLIError} for conflicting flags or an action other than select
 */
function validateCurrentSession(
  values: ParsedArgValues,
  action: PlansTimeAction | null,
): void {
  if (
    action !== "select" ||
    values.agent !== undefined ||
    values.output !== undefined ||
    values["session-id"] !== undefined
  ) {
    throw new CLIError(
      "--current-session is only valid for plans time select without --agent, --session-id or --output.",
      2,
    );
  }
}

/**
 * Selection takes one identity source. Release always names the session explicitly.
 *
 * @param values - parsed command-line flags for the current session or an explicit agent and session
 * @param plansTimeAction - the `plans time` action, or null when the command is not a timing command
 * @throws {CLIError} with exit 2 for missing, conflicting or misplaced session flags
 */
function validateBindingFlags(
  values: ParsedArgValues,
  plansTimeAction: PlansTimeAction | null,
): void {
  if (parsedFlag(values, "current-session")) {
    validateCurrentSession(values, plansTimeAction);
    return;
  }
  const isBinding =
    plansTimeAction === "select" || plansTimeAction === "release";
  const session = parsedString(values, "session-id");
  // Selecting or releasing a milestone must name one supported session, so the reminder change reaches exactly that agent.
  if (
    isBinding &&
    (!session ||
      !["codex", "claude", "antigravity"].includes(
        parsedString(values, "agent") ?? "",
      ))
  ) {
    throw new CLIError(
      "Timing selection requires --agent codex, claude or antigravity and --session-id.",
      2,
    );
  }
  // Every other command, including `plans time start` and `stop`, works on the milestone directly and has no session reminder to change.
  if (session !== undefined && !isBinding)
    throw new CLIError(
      "--session-id is only valid for plans time select or release.",
      2,
    );
}

/**
 * Validate plan flags before dispatch so a check cannot acquire timing or export write semantics.
 *
 * @param command - selected namespace; misplaced plan flags are rejected in other namespaces
 * @param values - parsed option map; absent options retain their command's defaults
 * @param plansSubcommand - selected plan route, or null for another command
 * @param plansTimeAction - selected timing action, or null when no clock action was requested
 * @returns nothing when every supplied flag belongs to its selected route
 * @throws CLIError with exit 2 for misplaced or contradictory plan flags
 */
export function validatePlansFlags(
  command: Command,
  values: ParsedArgValues,
  plansSubcommand: PlansSubcommand | null,
  plansTimeAction: PlansTimeAction | null,
): void {
  validateBindingFlags(values, plansTimeAction);
  validatePlansStrictFlag(command, values, plansSubcommand);
  // Choosing forecast percentiles only makes sense when the user asks for a plan check.
  if (
    parsedString(values, "band-quantiles") !== undefined &&
    (command !== "plans" || plansSubcommand !== "check")
  ) {
    throw new CLIError("--band-quantiles is only valid for plans check.", 2);
  }
  // Only a plan check compares active milestones with the requested limit.
  if (
    parsedString(values, "max-active") !== undefined &&
    (command !== "plans" || plansSubcommand !== "check")
  ) {
    throw new CLIError("--max-active is only valid for plans check.", 2);
  }
  validatePlansCategoryFlag(command, values, plansSubcommand, plansTimeAction);
  validatePlansStopFlags(command, values, plansSubcommand, plansTimeAction);
  validatePlansForceFlag(command, values, plansSubcommand);
}

/**
 * Keep strict plan accounting on the read-only check route.
 * Error behavior: throws CLIError with exit code 2 when `--strict` appears anywhere else.
 *
 * @param command - command the user invoked
 * @param values - parsed flag map; only `--strict` is inspected here
 * @param plansSubcommand - plans subcommand, or null when the command is not `plans`
 * @returns nothing; returning means the flag is on its only valid route
 * @throws {CLIError} when --strict is used outside plans check
 */
function validatePlansStrictFlag(
  command: Command,
  values: ParsedArgValues,
  plansSubcommand: PlansSubcommand | null,
): void {
  // Strict validation belongs to a plan check and cannot change how an export or timing command runs.
  if (
    parsedFlag(values, "strict") &&
    (command !== "plans" || plansSubcommand !== "check")
  ) {
    throw new CLIError("--strict is only valid for plans check.", 2);
  }
}

/**
 * Require a category on timing starts, accept it on learn new, and reject it everywhere else.
 *
 * Error behavior: throws CLIError with exit code 2 in both directions, because a start with no category would record time that no later report can
 * attribute.
 *
 * @param command - command the user invoked
 * @param values - parsed flag map; only `--category` is inspected here
 * @param plansSubcommand - plans subcommand, or null when the command is not `plans`
 * @param plansTimeAction - timing action, or null when the subcommand is not `time`
 * @returns nothing; returning means the category is present exactly where it is required
 * @throws {CLIError} when --category is used outside plans time start or learn new, or plans time start omits it
 */
function validatePlansCategoryFlag(
  command: Command,
  values: ParsedArgValues,
  plansSubcommand: PlansSubcommand | null,
  plansTimeAction: PlansTimeAction | null,
): void {
  const category = parsedString(values, "category");
  const isTimingStart =
    command === "plans" &&
    plansSubcommand === "time" &&
    plansTimeAction === "start";
  // A category describes either recorded plan time or a learning bucket; every other command rejects it instead of silently ignoring it.
  if (category !== undefined && !isTimingStart && command !== "learn") {
    throw new CLIError(
      "--category is only valid for plans time start or learn new.",
      2,
    );
  }
  // A timing start without a category would create unattributed time, so the developer must choose one before the receipt changes.
  if (isTimingStart && category === undefined) {
    throw new CLIError("plans time start requires --category.", 2);
  }
}

/**
 * Keep timing stop flags on the stop route. A span may be retained or discarded.
 *
 * Finalization can retain a confirmed long span. Discarding leaves the receipt incomplete.
 *
 * @param command - command the user invoked
 * @param values - parsed flag map containing the stop options
 * @param plansSubcommand - plans subcommand, or null when the command is not `plans`
 * @param plansTimeAction - timing action, or null when the subcommand is not `time`
 * @returns nothing; returning means the stop options can be applied together on this route
 * @throws {CLIError} when a stop flag is used outside plans time stop or discard conflicts with confirmation or finalization
 */
function validatePlansStopFlags(
  command: Command,
  values: ParsedArgValues,
  plansSubcommand: PlansSubcommand | null,
  plansTimeAction: PlansTimeAction | null,
): void {
  const shouldFinalize = parsedFlag(values, "finalize");
  const shouldDiscardOpen = parsedFlag(values, "discard-open");
  const shouldConfirmLongSpan = parsedFlag(values, "confirm-long-span");
  const isTimingStop =
    command === "plans" &&
    plansSubcommand === "time" &&
    plansTimeAction === "stop";
  // Only stopping the clock lets the owner decide what to do with the open span.
  if (isTimingStop) {
    // Keeping the span allows a normal pause or finalization, including confirmation of a long run.
    if (!shouldDiscardOpen) return;
    // A discarded span leaves time unknown, so the same command cannot declare the receipt final.
    if (shouldFinalize)
      throw new CLIError(
        "--finalize and --discard-open cannot be combined.",
        2,
      );
    // Confirming a long span records it. The owner must choose whether to keep or discard that time.
    if (shouldConfirmLongSpan)
      throw new CLIError(
        "--confirm-long-span and --discard-open cannot be combined.",
        2,
      );
    return;
  }
  // No command other than `plans time stop` closes a span, so none can finalize or discard one.
  if (shouldFinalize || shouldDiscardOpen) {
    throw new CLIError(
      "--finalize and --discard-open are only valid for plans time stop.",
      2,
    );
  }
  // The owner confirms a long run when closing it, once its duration is known.
  if (shouldConfirmLongSpan) {
    throw new CLIError(
      "--confirm-long-span is only valid for plans time stop.",
      2,
    );
  }
}

/**
 * Keep plan-force semantics limited to generated export replacement.
 *
 * Error behavior: throws CLIError with exit code 2 when `--force` is used on another plans route, so force can never mean "overwrite" for a command
 * that was not designed to replace a file.
 *
 * @param command - command the user invoked; non-plans commands are left to their own validators
 * @param values - parsed flag map; only `--force` is inspected here
 * @param plansSubcommand - plans subcommand, or null when the command is not `plans`
 * @returns nothing; returning means force is absent or on the export route
 * @throws {CLIError} when --force is used with a plans subcommand other than export
 */
function validatePlansForceFlag(
  command: Command,
  values: ParsedArgValues,
  plansSubcommand: PlansSubcommand | null,
): void {
  // Only a plan export can explicitly replace an existing output file.
  if (
    parsedFlag(values, "force") &&
    command === "plans" &&
    plansSubcommand !== "export"
  ) {
    throw new CLIError("--force is only valid for plans export.", 2);
  }
}

/**
 * Parse a start category after route validation has rejected misplaced flags.
 * Error behavior: throws CLIError with exit code 2 for an unrecognised category name.
 *
 * @param rawCategory - flag text as typed; undefined is only valid on a non-start action
 * @param action - timing action; anything but `start` yields null without inspecting the text
 * @returns the category, or null when this action does not carry one
 * @throws {CLIError} when the category is not product, proof or other
 */
export function parsePlansTimeCategoryArg(
  rawCategory: string | undefined,
  action: PlansTimeAction | null,
): PlansTimeCategory | null {
  // Only a new timing segment needs a category. The start command checks separately that one was supplied.
  if (action !== "start" || rawCategory === undefined) return null;
  // Reject an unknown category before its minutes can enter the milestone receipt.
  if (
    rawCategory !== "product" &&
    rawCategory !== "proof" &&
    rawCategory !== "other"
  ) {
    throw new CLIError("--category must be product, proof, or other.", 2);
  }
  return rawCategory;
}

/**
 * Read a canonical decimal cap, or null when project policy should decide.
 *
 * @param rawCap - option text; undefined leaves config/default selection to the checker
 * @returns the positive safe integer override, or null when the flag is absent
 * @throws CLIError with exit 2 when the value is not a positive safe integer.
 */
export function parsePlansMaxActive(rawCap: string | undefined): number | null {
  // Omitting the limit keeps the project's existing cap for this check.
  if (rawCap === undefined) return null;
  const cap = Number(rawCap);
  // A fractional, zero or oversized limit cannot describe a number of active milestones.
  if (!/^[1-9][0-9]*$/u.test(rawCap) || !Number.isSafeInteger(cap)) {
    throw new CLIError(
      "--max-active must be a positive safe integer in decimal notation.",
      2,
    );
  }
  return cap;
}

/**
 * Parse the one-command historical percentile override; an omitted flag leaves project selection to the checker.
 *
 * @param rawPair - comma-separated decimal percentiles, or undefined when the flag is absent
 * @returns validated endpoints, or null to use config/defaults
 * @throws CLIError with exit 2 for malformed syntax or a band that does not straddle 50
 */
export function parsePlansBandQuantiles(
  rawPair: string | undefined,
): ForecastBandQuantiles | null {
  // With no override, the checker uses the project's forecast percentiles.
  if (rawPair === undefined) return null;
  const pair = rawPair.split(",").map(Number);
  // An invalid pair cannot define the low and high sides of the displayed forecast band.
  if (
    !/^\d+(?:\.\d+)?,\d+(?:\.\d+)?$/u.test(rawPair) ||
    !isForecastBandQuantiles(pair)
  ) {
    throw new CLIError(
      "--band-quantiles must be low,high with 0 < low < 50 < high < 100.",
      2,
    );
  }
  return pair;
}
