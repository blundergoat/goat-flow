/**
 * Reads the words after a goat-flow command and resolves the subcommand the developer intended.
 * It also checks that the selected action received the right number of positional arguments.
 *
 * Mistakes are rejected loudly rather than guessed at.
 *
 * An unknown subcommand or a missing argument raises a CLIError naming the accepted forms, because silently picking a default would run something the
 * user did not ask for - and for commands that write files, that is the difference between a helpful message and an unwanted change to their project.
 */
import { join, resolve } from "node:path";
import { CLIError } from "./cli-error.js";
import {
  HOOK_SUBCOMMANDS,
  type ClaimsSubcommand,
  type Command,
  type CandidacyInputArg,
  type EventsSubcommand,
  type HookScenarioSelection,
  type HookSubcommand,
  type LearnSubcommand,
  type PlansSubcommand,
  type PlansTimeAction,
  type QualitySubcommand,
} from "./cli-types.js";
import { QUALITY_MODES, type QualityMode } from "./quality/schema.js";
import { UNSAFE_SINGLE_LINE_CHARACTER } from "./terminal-safe-text.js";

/**
 * Read the `--mode` filter used to narrow quality history and diff output.
 *
 * @param modeArg - the `--mode` value; omitted means the user wants every mode shown
 * @returns the mode to filter by, or null to leave results unfiltered
 * @throws CLIError when the mode is not one goat-flow records
 */
export function parseQualityModeArg(
  modeArg: string | undefined,
): QualityMode | null {
  // No `--mode` given, so history and diff show every mode rather than filtering.
  if (!modeArg) return null;
  if (!QUALITY_MODES.includes(modeArg as QualityMode)) {
    throw new CLIError(
      `Invalid quality mode: ${modeArg}. Use: ${QUALITY_MODES.join(", ")}`,
      2,
    );
  }
  return modeArg as QualityMode;
}

/**
 * Work out where `--output` should write, relative to the project the user is targeting.
 * A bare filename lands under `.goat-flow/` so a report does not clutter their repo root, while an explicit path is honoured exactly as typed.
 *
 * @param output - the `--output` value; omitted means the user wants terminal output only
 * @param projectRoot - project the command is running against, used as the base for bare names
 * @returns an absolute path to write to, or `null` when nothing should be written to disk
 */
export function resolveOutputPath(
  output: string | undefined,
  projectRoot: string,
): string | null {
  // No `--output`, so results are printed instead of written anywhere.
  if (!output) return null;
  return resolve(
    output.includes("/") || output.includes("\\")
      ? output
      : join(projectRoot, ".goat-flow", output),
  );
}

/**
 * Work out what the user asked `quality candidacy` to assess: a draft file, or a description they typed.
 *
 * The two are mutually exclusive on purpose, because supplying both leaves it ambiguous which one the verdict describes.
 *
 * Error behavior: throws CLIError with exit code 2 when both forms are supplied, or when neither is.
 *
 * @param second - first positional after the subcommand; the start of a typed description when no draft flag is set
 * @param rest - remaining positionals, joined into the description so an unquoted sentence still works
 * @param draftFlag - path from `--draft`; null means the user is describing the artifact instead
 * @returns the selected input, tagged with which form the user used
 * @throws {CLIError} when both --draft and a description are given, or neither is
 */
function parseCandidacyInput(
  second: string | undefined,
  rest: string[],
  draftFlag: string | null,
): CandidacyInputArg {
  // A draft file was named, so any typed description alongside it would be a second, conflicting subject.
  if (draftFlag !== null) {
    if (second !== undefined || rest.length > 0) {
      throw new CLIError(
        "quality candidacy: pass either --draft <path> OR a description, not both.",
        2,
      );
    }
    return { mode: "draft", value: resolve(draftFlag) };
  }
  const description = [second, ...rest]
    .filter(
      (part): part is string => typeof part === "string" && part.length > 0,
    )
    .join(" ");
  // Neither form was supplied, so there is nothing for the candidacy check to assess.
  if (description.length === 0) {
    throw new CLIError(
      "quality candidacy: pass --draft <path> or a description string.",
      2,
    );
  }
  return { mode: "description", value: description };
}

/** What one `quality` subcommand's positionals resolve to, before the flag validators see them. */
interface QualityPositionals {
  qualitySubcommand: QualitySubcommand;
  projectPath: string;
  qualityDiffPair: string | null;
  qualityValidatePath: string | null;
  candidacyInput: CandidacyInputArg | null;
}

/** The positional arguments one subcommand parser is handed, after the subcommand word itself is consumed. */
interface QualityPositionalArgs {
  second: string | undefined;
  rest: string[];
  draftFlag: string | null;
}

/**
 * Build one subcommand result, defaulting every field the subcommand does not use.
 *
 * Defaulting here means each parser states only what makes it different, so a reader sees the subcommand's actual contract
 * rather than four repeated nulls.
 *
 * @param subcommand - the resolved subcommand
 * @param overrides - only the fields this subcommand populates
 * @returns the complete positional result
 */
function qualityPositionals(
  subcommand: QualitySubcommand,
  overrides: Partial<Omit<QualityPositionals, "qualitySubcommand">> = {},
): QualityPositionals {
  return {
    qualitySubcommand: subcommand,
    projectPath: resolve("."),
    qualityDiffPair: null,
    qualityValidatePath: null,
    candidacyInput: null,
    ...overrides,
  };
}

/**
 * One parser per `quality` subcommand, so each subcommand's argument rules and error text sit together.
 *
 * An unrecognized first positional falls through to an implicit `prompt`, which is what lets `goat-flow quality <path>` work.
 */
const QUALITY_SUBCOMMAND_PARSERS = {
  /** Prompt takes one optional project path in both its explicit and implicit forms. */
  prompt: ({ second, rest }) => {
    if (rest.length > 0) {
      throw new CLIError(
        "quality prompt accepts at most one positional project path.",
        2,
      );
    }
    return qualityPositionals("prompt", {
      projectPath: resolve(second ?? "."),
    });
  },
  /** History takes an optional project path and nothing else. */
  history: ({ second, rest }) => {
    if (rest.length > 0) {
      throw new CLIError(
        "quality history accepts at most one positional project path.",
        2,
      );
    }
    return qualityPositionals("history", {
      projectPath: second !== undefined ? resolve(second) : resolve("."),
    });
  },
  /** Candidacy takes either a draft path or a typed description, never both. */
  candidacy: ({ second, rest, draftFlag }) =>
    qualityPositionals("candidacy", {
      candidacyInput: parseCandidacyInput(second, rest, draftFlag),
    }),
  /** Diff takes one optional `<from-id>:<to-id>` pair; omitting it compares the two latest runs. */
  diff: ({ second, rest }) => {
    if (rest.length > 0) {
      throw new CLIError(
        "quality diff accepts at most one positional pair in the form <from-id>:<to-id>.",
        2,
      );
    }
    return qualityPositionals("diff", { qualityDiffPair: second ?? null });
  },
  /** Validate needs the report file to check, so an omitted path is an error rather than a default. */
  validate: ({ second, rest }) => {
    if (second === undefined || rest.length > 0) {
      throw new CLIError(
        "quality validate requires exactly one positional <path-to-report>.",
        2,
      );
    }
    return qualityPositionals("validate", {
      qualityValidatePath: resolve(second),
    });
  },
  /** Save names the project that will own the stored report, so it is never inferred. */
  save: ({ second, rest }) => {
    if (second === undefined || rest.length > 0) {
      throw new CLIError(
        "quality save requires exactly one positional project path.",
        2,
      );
    }
    return qualityPositionals("save", { projectPath: resolve(second) });
  },
} satisfies Record<
  QualitySubcommand,
  (args: QualityPositionalArgs) => QualityPositionals
>;

/** Narrow one first positional to a parser-table key without treating prototype names as commands. */
function isQualitySubcommand(
  candidate: string | undefined,
): candidate is QualitySubcommand {
  return (
    candidate !== undefined &&
    Object.prototype.hasOwnProperty.call(QUALITY_SUBCOMMAND_PARSERS, candidate)
  );
}

/**
 * Resolve which `quality` subcommand the user invoked, and what its positional arguments mean.
 *
 * A first positional that names no subcommand is treated as a project path for `quality prompt`, which is what makes
 * `goat-flow quality .` work the way users expect.
 *
 * @param positionals - positional arguments after the `quality` command word
 * @param draftFlag - value of `--draft`, which only `candidacy` consumes; null means it was not supplied
 * @returns the resolved subcommand and its arguments
 * @throws {CLIError} with exit code 2 when the removed capture subcommand is requested, or a subcommand's own argument rules are broken
 */
export function parseQualityPositionals(
  positionals: string[],
  draftFlag: string | null,
): QualityPositionals {
  const [first, second, ...rest] = positionals;

  if (first === "capture") {
    throw new CLIError(
      '"quality capture" was removed in v1.2.0. Agents now write reports directly to `.goat-flow/logs/quality/`; no capture step is needed.',
      2,
    );
  }

  // Bracket lookup on an object literal resolves inherited names like __proto__, so only own keys may dispatch.
  const parseSubcommand = isQualitySubcommand(first)
    ? QUALITY_SUBCOMMAND_PARSERS[first]
    : undefined;
  if (parseSubcommand) return parseSubcommand({ second, rest, draftFlag });

  // No subcommand matched, so the first positional is the project path for a prompt run.
  return qualityPositionals("prompt", { projectPath: resolve(first ?? ".") });
}

/**
 * Work out which project the user wants to tail events for.
 *
 * @param positionals - words typed after `events`; the path may be omitted to use the
 *   current directory
 * @returns the subcommand and the resolved project path
 * @throws CLIError when the subcommand is not `tail` or extra arguments were given
 */
export function parseEventsPositionals(positionals: string[]): {
  eventsSubcommand: EventsSubcommand;
  projectPath: string;
} {
  const [first, second, ...rest] = positionals;
  if (first !== "tail") {
    throw new CLIError('events requires subcommand "tail".', 2);
  }
  if (rest.length > 0) {
    throw new CLIError(
      "events tail accepts at most one positional project path.",
      2,
    );
  }
  return {
    eventsSubcommand: "tail",
    projectPath: resolve(second ?? "."),
  };
}

/**
 * Keep operator-supplied claim paths from changing the shape of terminal diagnostics or copyable commands.
 * Error behavior: throws CLIError before path resolution or marker access when C0, DEL, C1, line-separator, or bidirectional
 * control characters are present, so a path cannot reorder or split the `Target:` line and recovery commands.
 *
 * @param label - public claim field named by a refusal
 * @param argumentValue - exact operator-supplied path checked before display
 * @returns nothing; returning normally means the path is safe to show
 * @throws {CLIError} when the argument contains a terminal control character
 */
export function assertTerminalSafeClaimArgument(
  label: "project path" | "target path",
  argumentValue: string,
): void {
  if (UNSAFE_SINGLE_LINE_CHARACTER.test(argumentValue)) {
    throw new CLIError(
      `claims ${label} must not contain terminal control characters.`,
      2,
    );
  }
}

/**
 * Resolve one explicit claim inspection or recovery action and its selected project.
 * Error behavior: unknown actions or extra project paths fail before any marker is read.
 *
 * @param positionals - subcommand followed by at most one project path
 * @returns the selected claim action and absolute project path
 * @throws CLIError when the action or positional count is invalid
 */
export function parseClaimsPositionals(positionals: string[]): {
  claimsSubcommand: ClaimsSubcommand;
  projectPath: string;
} {
  const [subcommand, projectPath, ...extraPositionals] = positionals;
  if (subcommand !== "inspect" && subcommand !== "recover") {
    throw new CLIError('claims requires subcommand "inspect" or "recover".', 2);
  }
  if (extraPositionals.length > 0) {
    throw new CLIError(
      `claims ${subcommand} accepts at most one positional project path.`,
      2,
    );
  }
  if (projectPath !== undefined) {
    assertTerminalSafeClaimArgument("project path", projectPath);
  }
  return {
    claimsSubcommand: subcommand,
    projectPath: resolve(projectPath ?? "."),
  };
}

/**
 * Work out which hooks action the user asked for and which project it applies to.
 *
 * @param positionals - words typed after `hooks`; the path may be omitted to use the
 *   current directory
 * @returns the subcommand, optional check text or hook ID, and resolved project path
 * @throws CLIError when the subcommand is unknown or given the wrong number of arguments
 */
export function parseHooksPositionals(positionals: string[]): {
  hookSubcommand: HookSubcommand;
  hookId: string | null;
  hookCheckCommand: string | null;
  projectPath: string;
} {
  const [first, second, third, ...rest] = positionals;
  if (!first || !HOOK_SUBCOMMANDS.has(first)) {
    throw new CLIError(
      'hooks requires subcommand "list", "check", "enable", "disable", "sync", or "verify".',
      2,
    );
  }
  const subcommand = first as HookSubcommand;
  if (subcommand === "check")
    return parseHookCheckPositionals(second, third, rest);
  if (subcommand === "enable" || subcommand === "disable")
    return parseHookTogglePositionals(subcommand, second, third, rest);
  if (third !== undefined || rest.length > 0) {
    throw new CLIError(
      `hooks ${subcommand} accepts at most one project path.`,
      2,
    );
  }
  return {
    hookSubcommand: subcommand,
    hookId: null,
    hookCheckCommand: null,
    projectPath: resolve(second ?? "."),
  };
}

/**
 * Preserve the quoted command verbatim and resolve only the separate optional project path.
 *
 * @throws {CLIError} when either operand is blank, the command is missing or extra operands follow
 */
function parseHookCheckPositionals(
  command: string | undefined,
  projectPath: string | undefined,
  rest: string[],
) {
  if (!command?.trim() || projectPath?.trim() === "" || rest.length > 0) {
    throw new CLIError(
      'Usage: goat-flow hooks check "<command>" [project-path] [--format text|json]',
      2,
    );
  }
  return {
    hookSubcommand: "check" as const,
    hookId: null,
    hookCheckCommand: command,
    projectPath: resolve(projectPath ?? "."),
  };
}

/**
 * Read the scenario name for `hooks verify`, the only command that accepts one.
 *
 * @param subcommand - hooks action being run; anything other than verify takes no scenario
 * @param scenarioArg - the `--scenario` value; omitted means the user did not request one
 * @returns the scenario to run, or null when this command takes no scenario at all
 * @throws CLIError when the named scenario is not one goat-flow can run
 */
export function parseHookScenarioArg(
  subcommand: HookSubcommand | null,
  scenarioArg: string | undefined,
): HookScenarioSelection | null {
  // Other hooks operations do not run runtime scenarios or receive a default group.
  if (subcommand !== "verify") return null;
  // Verification must not choose a proof group the user did not explicitly request.
  if (scenarioArg === undefined) {
    throw new CLIError(
      'hooks verify requires --scenario "deny-hook", "git-mutations-hook", "post-turn-hook", "gruff-hook", "timing-hook", or "all".',
      2,
    );
  }
  // `all` is the only non-group word accepted; every other value must fail before a proof looks like it ran.
  if (
    scenarioArg !== "deny-hook" &&
    scenarioArg !== "git-mutations-hook" &&
    scenarioArg !== "post-turn-hook" &&
    scenarioArg !== "timing-hook" &&
    scenarioArg !== "gruff-hook" &&
    scenarioArg !== "all"
  ) {
    throw new CLIError(
      '--scenario must be "deny-hook", "git-mutations-hook", "post-turn-hook", "gruff-hook", "timing-hook", or "all".',
      2,
    );
  }
  return scenarioArg;
}

/**
 * Parse read-only plan paths or `plans time <action> <milestone-file>`.
 *
 * @param positionals - words typed after `plans`; an omitted path means the current directory
 * @returns the plans subcommand plus any timing action and milestone path it carries
 * @throws CLIError when the operation is unknown or the plan-path arity is wrong
 */
export function parsePlansPositionals(positionals: string[]): {
  plansSubcommand: PlansSubcommand;
  plansTimeAction: PlansTimeAction | null;
  projectPath: string;
} {
  const [subcommand, second, third, ...extraPositionals] = positionals;

  if (subcommand === "time") {
    return parsePlansTimePositionals(second, third, extraPositionals);
  }

  return parsePlansReadPositionals(subcommand, second, third, extraPositionals);
}

/**
 * Read the timing action and milestone file the user wants to record against.
 *
 * @param action - timing verb such as start or stop; omitted means none was typed
 * @param milestonePath - milestone file to record against; for release it is an optional checkout path that defaults to the current directory
 * @param extraPositionals - anything typed beyond those two, which is always a mistake
 * @returns the parsed timing action and resolved milestone or checkout path
 * @throws CLIError when the action is unknown, a non-release action has no milestone file, or extra arguments were supplied
 */
function parsePlansTimePositionals(
  action: string | undefined,
  milestonePath: string | undefined,
  extraPositionals: string[],
): {
  plansSubcommand: "time";
  plansTimeAction: PlansTimeAction;
  projectPath: string;
} {
  const validActions: readonly string[] = [
    "start",
    "stop",
    "status",
    "select",
    "release",
  ];
  if (!action || !validActions.includes(action))
    throw new CLIError(
      'plans time requires action "start", "stop", or "status", or an explicit "select" or "release".',
      2,
    );
  if (action === "release") {
    if (extraPositionals.length)
      throw new CLIError("plans time release accepts one checkout path.", 2);
    return {
      plansSubcommand: "time",
      plansTimeAction: action,
      projectPath: resolve(milestonePath ?? "."),
    };
  }
  if (!milestonePath || extraPositionals.length > 0) {
    throw new CLIError(
      `plans time ${action} requires one <milestone-file>.`,
      2,
    );
  }
  return {
    plansSubcommand: "time",
    plansTimeAction: action as PlansTimeAction,
    projectPath: resolve(milestonePath),
  };
}

/**
 * Parse the single plan directory consumed by export and check; it throws a usage error naming the accepted subcommands rather than guessing one.
 *
 * @throws {CLIError} when the subcommand is neither export nor check, or the plan path is missing or followed by extra arguments
 */
function parsePlansReadPositionals(
  subcommand: string | undefined,
  planPath: string | undefined,
  third: string | undefined,
  extraPositionals: string[],
): {
  plansSubcommand: "export" | "check";
  plansTimeAction: null;
  projectPath: string;
} {
  if (subcommand !== "export" && subcommand !== "check") {
    throw new CLIError(
      'plans requires subcommand "export", "check", or "time".',
      2,
    );
  }
  // Read-only consumers accept exactly one plan directory after their subcommand.
  if (!planPath || third !== undefined || extraPositionals.length > 0) {
    throw new CLIError(`plans ${subcommand} requires one <plan-path>.`, 2);
  }
  return {
    plansSubcommand: subcommand,
    plansTimeAction: null,
    projectPath: resolve(planPath),
  };
}

/**
 * Read the hook id and project path for `hooks enable` and `hooks disable`, so a toggle names exactly one hook in one project.
 * It throws a usage error rather than toggling something the user did not name.
 *
 * @param subcommand - whether the user is enabling or disabling
 * @param hookId - hook the user named; missing raises a usage error rather than toggling something unnamed
 * @param projectPath - project the user named; missing defaults to the current directory
 * @param rest - any further words typed, which have no meaning here and are rejected
 * @returns the resolved toggle request
 * @throws {CLIError} when the hook id is missing or extra arguments follow
 */
function parseHookTogglePositionals(
  subcommand: "enable" | "disable",
  hookId: string | undefined,
  projectPath: string | undefined,
  rest: string[],
): {
  hookSubcommand: HookSubcommand;
  hookId: string;
  hookCheckCommand: null;
  projectPath: string;
} {
  if (hookId === undefined || rest.length > 0) {
    throw new CLIError(
      `hooks ${subcommand} requires <hook-id> [project-path].`,
      2,
    );
  }
  return {
    hookSubcommand: subcommand,
    hookId,
    hookCheckCommand: null,
    projectPath: resolve(projectPath ?? "."),
  };
}

/**
 * Route a command's positionals to the grammar that owns them.
 * Single entry point used by the parser, so each command's argument rules stay in one place.
 *
 * @param command - command the user typed
 * @param positionals - words that followed it; empty means defaults apply
 * @param draftFlag - `--draft` path when quality candidacy was used; null otherwise
 * @returns resolved project path plus any quality-specific fields for this command
 * @throws CLIError when the command's positional grammar is not satisfied
 */
export function parseCommandPositionals(
  command: Command,
  positionals: string[],
  draftFlag: string | null,
): ReturnType<typeof parseQualityPositionals> {
  if (command === "quality")
    return parseQualityPositionals(positionals, draftFlag);
  return {
    qualitySubcommand: "prompt",
    projectPath: resolve(positionals[0] ?? "."),
    qualityDiffPair: null,
    qualityValidatePath: null,
    candidacyInput: null,
  };
}

/**
 * Preserve every file/directory operand supplied to the recall command.
 * Error behavior: throws CLIError with exit code 2 when no recall subject was named.
 *
 * @param positionals - project-relative files or directories typed after `recall`
 * @returns the operands in caller order; path safety and canonicalization happen against the selected filesystem
 * @throws {CLIError} when no file or directory is named
 */
export function parseRecallPositionals(
  positionals: string[],
): readonly string[] {
  if (positionals.length === 0) {
    throw new CLIError(
      "recall requires at least one file or directory path.",
      2,
    );
  }
  return positionals;
}

/**
 * Read `learn new [project]` so an author knows which project will receive the scaffold.
 * Use before any learning-loop file is inspected or written.
 *
 * @param positionals - words typed after `learn`; an omitted project path means the author's current directory
 * @returns the `new` action and absolute project path; the returned path is never empty
 * @throws CLIError when the action is missing or unknown, or when extra paths leave the selected project ambiguous
 */
export function parseLearnPositionals(positionals: string[]): {
  learnSubcommand: LearnSubcommand;
  projectPath: string;
} {
  const [subcommand, projectPath, ...extraPositionals] = positionals;
  // A different first word names no safe authoring flow, so the developer sees the one accepted action before any file lookup.
  if (subcommand !== "new") {
    throw new CLIError('learn requires subcommand "new".', 2);
  }
  // More than one project path leaves the write target ambiguous, so the CLI rejects the request before opening the learning loop.
  if (extraPositionals.length > 0) {
    throw new CLIError(
      "learn new accepts at most one positional project path.",
      2,
    );
  }
  // No path means the developer selected the current project, matching other project-scoped goat-flow commands.
  return {
    learnSubcommand: "new",
    projectPath: resolve(projectPath ?? "."),
  };
}
