/**
 * Process controls for child processes only; the developer's shell keeps its normal environment.
 *
 * Fixtures use them to give a child an explicit PATH and a preload journal.
 * A test can then prove exactly which programs a consumer was allowed to launch.
 */
import {
  constants,
  accessSync,
  mkdirSync,
  realpathSync,
  symlinkSync,
} from "node:fs";
import {
  delimiter,
  dirname,
  extname,
  isAbsolute,
  join,
  resolve,
} from "node:path";
import { pathToFileURL } from "node:url";

/**
 * Find an executable without invoking a shell or accepting a PATH fallback.
 *
 * @throws {Error} when no admitted location holds an executable with that name
 */
export function resolveExecutable(
  command: string,
  environment = process.env,
): string {
  const pathValue =
    Object.entries(environment).find(
      ([key]) => key.toUpperCase() === "PATH",
    )?.[1] ?? "";
  const suffixes =
    process.platform === "win32" && !extname(command)
      ? (environment.PATHEXT ?? ".EXE;.COM;.CMD;.BAT").split(";")
      : [""];
  const directories = isAbsolute(command)
    ? [""]
    : pathValue.split(delimiter).filter(Boolean);
  for (const directory of directories) {
    for (const suffix of suffixes) {
      const candidate = resolve(directory, command + suffix);
      try {
        accessSync(candidate, constants.X_OK);
        return realpathSync(candidate);
      } catch {
        /* Missing or non-executable candidates are ignored; try next location in host order. */
      }
    }
  }
  throw new Error(`required executable unavailable: ${command}`);
}

/**
 * Build an explicit PATH and preload journal for a caller-owned disposable fixture.
 * Admits only Node, Git, native cleanup/provider tools and declared analyzers, plus the shell Antigravity fixtures opt into.
 * The guard observes Node child-process APIs, not subprocesses inside native tools or workers.
 *
 * @param directory - caller-owned disposable fixture directory; holds the restricted-tools folder and the spawn journal
 * @param analyzers - absolute analyzer executable paths to admit; a relative path throws
 * @param includeAntigravityShell - also admit `sh`, or `cmd.exe` on Windows, for fixtures whose provider starts a shell
 * @returns a copy of the current environment with PATH and NODE_OPTIONS replaced and the spawn-guard settings added
 * @throws {Error} when a declared analyzer path is not absolute or a required executable is not found
 */
export function restrictedConsumerEnvironment(
  directory: string,
  analyzers: string[] = [],
  includeAntigravityShell = false,
): NodeJS.ProcessEnv {
  const allowed = [realpathSync(process.execPath), resolveExecutable("git")];
  const toolDirectory = join(directory, "restricted-tools");
  mkdirSync(toolDirectory, { recursive: true });
  let pathValue: string;
  if (process.platform === "win32") {
    const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
    const powershellDirectory = join(system, "WindowsPowerShell", "v1.0");
    for (const helper of [
      join(system, "taskkill.exe"),
      join(powershellDirectory, "powershell.exe"),
      ...(includeAntigravityShell ? [join(system, "cmd.exe")] : []),
    ]) {
      allowed.push(resolveExecutable(helper));
    }
    pathValue = [
      dirname(process.execPath),
      dirname(allowed[1]),
      system,
      powershellDirectory,
    ].join(delimiter);
  } else {
    allowed.push(resolveExecutable("ps"));
    const names = ["node", "git", "ps"];
    if (includeAntigravityShell) {
      allowed.push(resolveExecutable("sh"));
      names.push("sh");
    }
    for (const [index, name] of names.entries()) {
      symlinkSync(allowed[index], join(toolDirectory, name));
    }
    pathValue = toolDirectory;
  }
  for (const analyzer of analyzers) {
    if (!isAbsolute(analyzer))
      throw new Error(`analyzer must be absolute: ${analyzer}`);
    allowed.push(resolveExecutable(analyzer));
  }
  const environment = { ...process.env };
  for (const key of Object.keys(environment)) {
    if (key.toUpperCase() === "PATH") delete environment[key];
  }
  const preload = pathToFileURL(
    resolve(import.meta.dirname, "spawn-guard.mjs"),
  ).href;
  return {
    ...environment,
    PATH: pathValue,
    NODE_OPTIONS: `--import=${preload}`,
    GOAT_TEST_SPAWN_PRELOAD: preload,
    GOAT_TEST_SPAWN_ALLOWED: JSON.stringify(allowed),
    GOAT_TEST_SPAWN_LOG: join(directory, "spawn-journal.jsonl"),
  };
}
