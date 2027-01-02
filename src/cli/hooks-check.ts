/**
 * Preview the packaged shell policies without launching the user's command or any project hook.
 * Local settings describe what is enabled. They never suppress a preview.
 */
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import type { PolicyHookId } from "../../workflow/hooks/hook-policy-state.cjs";
import { CLIError } from "./cli-error.js";
import { writeOutput } from "./cli-output.js";
import type { ParsedCLI } from "./cli-types.js";
import { readHookEnabled } from "./config/writer.js";
import { getTemplatePath } from "./paths.js";

const guards: readonly PolicyHookId[] = [
  "deny-dangerous",
  "deny-git-mutations",
];
const scope =
  "Packaged rules only. Reads .goat-flow/config.yaml when present and may make bounded, read-only Git config lookups for aliases. Neither the command nor project hooks run.";

type Decision =
  { verdict: "ALLOW"; reason: null } | { verdict: "BLOCK"; reason: string };

/** Return the saved setting or the policy default without treating malformed settings as a decision. */
function policySetting(projectPath: string, guard: PolicyHookId) {
  try {
    return readHookEnabled(projectPath, guard, true) ? "enabled" : "disabled";
  } catch {
    return "unreadable";
  }
}

/**
 * Decode the plain --check response. A failed evaluator also exits 2 through the guard's denial channel.
 *
 * @throws {CLIError} if the evaluator could not classify the command or returned an unexpected response
 */
function checkDecision(
  guard: PolicyHookId,
  response: {
    kind: string;
    exitCode: number;
    stdout: string;
    stderr: string;
  },
): Decision {
  if (response.kind === "response" && response.stdout === "") {
    if (response.exitCode === 0 && response.stderr === "")
      return { verdict: "ALLOW", reason: null };
    if (
      response.exitCode === 2 &&
      response.stderr.startsWith("BLOCKED: Policy ") &&
      !response.stderr.startsWith(
        `BLOCKED: Policy ${guard}: Policy hook unavailable:`,
      )
    ) {
      return {
        verdict: "BLOCK",
        reason: response.stderr.slice("BLOCKED: ".length).trimEnd(),
      };
    }
  }
  throw new CLIError(
    "Packaged policy evaluator unavailable. Could not classify the command.",
    1,
  );
}

/**
 * Load the evaluator relative to this CLI package, independently of the selected project.
 * Each guard shares a 23-second budget across its Git alias lookups, matching the default standalone budget.
 *
 * @throws {CLIError} if loading or running either packaged guard fails
 */
async function checkPolicies(command: string, projectPath: string) {
  const inheritedOverrides = new Set([
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_COMMON_DIR",
    "GIT_CONFIG",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_SYSTEM",
    "GIT_CONFIG_COUNT",
    "GIT_CONFIG_PARAMETERS",
    "GOAT_FLOW_ROOT",
    "GOAT_HOOK_LIB_DIR",
  ]);
  // Use the selected repository and Git's normal config files, without the caller's injected pairs.
  const environment = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) =>
        !inheritedOverrides.has(key.toUpperCase()) &&
        !/^GIT_CONFIG_(?:KEY|VALUE)_[0-9]+$/iu.test(key),
    ),
  );
  const evaluator = pathToFileURL(
    getTemplatePath("workflow/hooks/policy-evaluation.mjs"),
  ).href;
  try {
    const { runPolicyHook } = await import(evaluator);
    const results = [];
    for (const guard of guards) {
      // The attached value keeps a leading dash or --self-test inside the input string.
      const response = await runPolicyHook(
        {
          guard,
          directory: projectPath,
          homeDirectory: homedir(),
          environment,
          deadlineAt: Date.now() + 23_000,
        },
        {
          argv: ["--check=" + command],
          stdinIsTerminal: true,
          readStdin: () => new Uint8Array(),
        },
      );
      results.push({
        guard,
        ...checkDecision(guard, response),
        setting: policySetting(projectPath, guard),
      });
    }
    return results;
  } catch (error) {
    if (error instanceof CLIError) throw error;
    throw new CLIError(
      "Packaged policy evaluator unavailable. Check the goat-flow installation.",
      1,
    );
  }
}

/**
 * Print both decisions together so a failed check never publishes a partial verdict.
 *
 * @param options - parsed command text, selected project and requested output format
 * @returns completion after writing the report
 * @throws {CLIError} for missing command text, an invalid project directory or a failed evaluation
 */
export async function handleHooksCheck(options: ParsedCLI): Promise<void> {
  if (!options.hookCheckCommand)
    throw new CLIError("hooks check requires a command.", 2);
  // An unquoted second word is parsed as the project path. Catch that mistake before evaluation.
  let isDirectory = false;
  try {
    isDirectory = statSync(options.projectPath).isDirectory();
  } catch {
    // Missing and inaccessible paths need the same guidance as a file passed in place of a directory.
  }
  if (!isDirectory)
    throw new CLIError(
      'hooks check requires an existing project directory. Quote the whole command, e.g. goat-flow hooks check "git status".',
      2,
    );
  const results = await checkPolicies(
    options.hookCheckCommand,
    options.projectPath,
  );
  const project = options.projectPath;
  const lines = results.map(
    ({ guard, verdict, reason, setting }) =>
      `${guard}: ${verdict} (project setting: ${setting})${reason ? " — " + reason : ""}`,
  );
  const report = [`Project: ${project}`, ...lines, scope];
  if (!/\s/u.test(options.hookCheckCommand) && project !== process.cwd())
    report.push("Quote the whole command as one argument.");
  writeOutput(
    options,
    options.format === "json"
      ? JSON.stringify({ project, scope, guards: results }, null, 2)
      : report.join("\n"),
  );
}
