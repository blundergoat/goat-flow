/**
 * Test preload that journals every child launch and carries the same guard into child environments.
 *
 * A shell, an exec call or a program outside the allowlist is recorded and refused, so the test sees exactly what a hook tried to run.
 * A declared command missing from PATH is let through, so its normal not-found error still reaches the test.
 */
import childProcess from "node:child_process";
import { appendFileSync, realpathSync } from "node:fs";
import { basename, delimiter, isAbsolute, resolve } from "node:path";
import { syncBuiltinESMExports } from "node:module";

const journal = process.env.GOAT_TEST_SPAWN_LOG;
const preload = process.env.GOAT_TEST_SPAWN_PRELOAD;
const encodedAllowlist = process.env.GOAT_TEST_SPAWN_ALLOWED;
if (!journal || !preload || !encodedAllowlist) throw new Error("spawn guard configuration missing");
/** Compare paths case-insensitively on Windows, where the filesystem does. */
const normalize = (path) => process.platform === "win32" ? path.toLowerCase() : path;
const allowed = new Set(JSON.parse(encodedAllowlist).map(normalize));
/** Reduce an executable path to its command name, without folder or `.exe` suffix, case-folded on Windows. */
const commandName = (path) => normalize(basename(path)).replace(/\.exe$/u, "");
const allowedNames = new Set([...allowed].map(commandName));
const settings = {
  GOAT_TEST_SPAWN_LOG: journal,
  GOAT_TEST_SPAWN_PRELOAD: preload,
  GOAT_TEST_SPAWN_ALLOWED: encodedAllowlist,
};

/** Append one spawn event, tagged with this process ID, to the shared journal file; it writes to the filesystem. */
function record(event) {
  appendFileSync(journal, JSON.stringify({ pid: process.pid, ...event }) + "\n");
}

/** Return an environment that loads this guard in child Node processes too, so their spawns are checked against the same allowlist. */
function propagate(environment = process.env) {
  const options = environment.NODE_OPTIONS ?? "";
  return {
    ...environment,
    ...settings,
    NODE_OPTIONS: options.includes(preload) ? options : `${options} --import=${preload}`.trim(),
  };
}

// Resolve to the real path of the first existing candidate, or null when none exists; only that path can reach the allowlist.
function resolveGuardExecutable(executable, environment, cwd) {
  const pathValue = Object.entries(environment).find(([key]) => key.toUpperCase() === "PATH")?.[1] ?? (process.platform === "win32" ? process.env.PATH ?? "" : "/usr/bin:/bin");
  const suffixes = process.platform === "win32" && !/\.[a-z]+$/iu.test(executable)
    ? [".exe", ".com", ".cmd", ".bat"] : [""];
  const directories = isAbsolute(executable) ? [""]
    : /[\\/]/u.test(executable) ? [cwd]
    : pathValue.split(delimiter).map((directory) => resolve(cwd, directory || "."));
  for (const directory of directories) {
    for (const suffix of suffixes) {
      try { return normalize(realpathSync(resolve(directory, executable + suffix))); }
      catch { /* A missing candidate cannot be admitted. */ }
    }
  }
  return null;
}

/**
 * Record each spawn attempt and deny a shell, an exec call or an executable outside the allowlist; a declared command missing from PATH is allowed
 * through so its native ENOENT still happens.
 *
 * @throws {Error} with code GOAT_TEST_SPAWN_DENIED when the spawn is denied
 */
function inspect(api, executable, options = {}) {
  const environment = options.env ?? process.env;
  const resolved = resolveGuardExecutable(executable, environment, options.cwd ?? process.cwd());
  // A missing declared dependency cannot launch; retain the native ENOENT result for recovery fixtures.
  const unavailable = resolved === null && executable === basename(executable) && allowedNames.has(commandName(executable));
  const denied = options.shell || api === "exec" || api === "execSync" || (!allowed.has(resolved) && !unavailable);
  record({ event: denied ? "denied" : unavailable ? "unavailable" : "allowed", api, executable: resolved ?? executable });
  if (denied) {
    const error = new Error(`restricted consumer denied ${api}: ${executable}`);
    error.code = "GOAT_TEST_SPAWN_DENIED";
    throw error;
  }
  return { ...options, env: propagate(environment) };
}

// Async spawn is reached through the prototype even when a caller cached spawn itself.
const originalSpawn = childProcess.ChildProcess.prototype.spawn;
childProcess.ChildProcess.prototype.spawn = function (options) {
  const environment = Object.fromEntries((options.envPairs ?? []).map((entry) => {
    const separator = entry.indexOf("=", entry.startsWith("=") ? 1 : 0);
    return [entry.slice(0, separator), entry.slice(separator + 1)];
  }));
  const checked = inspect("spawn", options.file, { ...options, env: environment });
  return originalSpawn.call(this, {
    ...options,
    envPairs: Object.entries(checked.env).map(([key, value]) => `${key}=${value}`),
  });
};

for (const api of ["spawnSync", "execFileSync", "execFile", "exec", "execSync"]) {
  const original = childProcess[api];
  childProcess[api] = function (executable, ...operands) {
    const optionsIndex = Array.isArray(operands[0]) ? 1 : 0;
    const options = operands[optionsIndex];
    const checked = inspect(api, executable, options && typeof options === "object" ? options : {});
    if (typeof options === "function") operands.splice(optionsIndex, 0, checked);
    else operands[optionsIndex] = checked;
    return original.call(this, executable, ...operands);
  };
}
syncBuiltinESMExports();
record({ event: "loaded", executable: normalize(realpathSync(process.execPath)) });
