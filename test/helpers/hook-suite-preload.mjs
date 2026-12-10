// Test preload that guards only managed hook child processes; test setup keeps its normal process environment.
//
// Hook suites load it as a preload, so a hook that launches an unexpected program fails the test instead of running it.
// Test setup itself, such as creating fixture repositories with Git, is not restricted.
import childProcess from "node:child_process";
import { realpathSync } from "node:fs";
import { delimiter, join, resolve, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { syncBuiltinESMExports } from "node:module";
if (!process.env.GOAT_TEST_HOOK_SUITE_LOG)
  throw new Error("hook suite journal missing");
const preload = pathToFileURL(resolve("test/helpers/spawn-guard.mjs")).href;
/**
 * Resolve a command name to its real path through the environment's PATH, trying the Windows executable suffixes when the name has none; undefined
 * when no entry has it.
 */
const executable = (name, environment) => {
  const searchPath =
    Object.entries(environment).find(
      ([key]) => key.toUpperCase() === "PATH",
    )?.[1] ?? "";
  const suffixes =
    process.platform === "win32" && !extname(name)
      ? [".exe", ".com", ".cmd", ".bat"]
      : [""];
  // Try each PATH folder in order, the way the shell finds the command a hook launches.
  for (const directory of searchPath.split(delimiter))
    for (const suffix of suffixes) {
      try {
        return realpathSync(join(directory, name + suffix));
      } catch {
        // Missing or unreadable PATH entries are expected; continue looking for an executable.
      }
    }
  return undefined;
};
/**
 * Give a hook launch the spawn-guard environment; other launches, and ones already guarded, keep their environment.
 * The guard allows only Node, Git, the platform's process tools and any executable that GOAT_TEST_COMMAND_FAULT names.
 */
function protect(args, environment = process.env) {
  if (environment.GOAT_TEST_SPAWN_PRELOAD) return environment;
  if (
    !args.some(
      (arg) =>
        /(?:^|[\\/])(?:post-turn-safety|gruff-code-quality|run-hook)\.mjs$/u.test(
          arg,
        ) || arg.includes("run-hook.mjs"),
    )
  )
    return environment;
  const allowed = [
    realpathSync(process.execPath),
    executable("git", environment),
    executable("git", process.env),
  ];
  if (process.platform === "win32")
    allowed.push(
      realpathSync(
        join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "taskkill.exe",
        ),
      ),
      realpathSync(
        join(
          process.env.SystemRoot ?? "C:\\Windows",
          "System32",
          "WindowsPowerShell",
          "v1.0",
          "powershell.exe",
        ),
      ),
    );
  else
    allowed.push(executable("ps", environment), executable("ps", process.env));
  if (environment.GOAT_TEST_COMMAND_FAULT)
    allowed.push(JSON.parse(environment.GOAT_TEST_COMMAND_FAULT).executable);
  return {
    ...environment,
    NODE_OPTIONS:
      `${environment.NODE_OPTIONS ?? ""} --import=${preload}`.trim(),
    GOAT_TEST_SPAWN_PRELOAD: preload,
    GOAT_TEST_SPAWN_ALLOWED: JSON.stringify(allowed.filter(Boolean)),
    GOAT_TEST_SPAWN_LOG: process.env.GOAT_TEST_HOOK_SUITE_LOG,
  };
}
const originalSync = childProcess.spawnSync;
childProcess.spawnSync = function (command, args = [], options = {}) {
  return originalSync.call(this, command, args, {
    ...options,
    env: protect(args, options.env),
  });
};
const originalSpawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function (options) {
  const env = Object.fromEntries(
    (options.envPairs ?? []).map((value) => {
      const index = value.indexOf("=", value.startsWith("=") ? 1 : 0);
      return [value.slice(0, index), value.slice(index + 1)];
    }),
  );
  const guarded = protect(options.args ?? [], env);
  return originalSpawn.call(this, {
    ...options,
    envPairs: Object.entries(guarded).map(([key, value]) => `${key}=${value}`),
  });
};
syncBuiltinESMExports();
