/**
 * Finds and runs the Gruff analyzer configured for edited source.
 *
 * Use when the hook needs capabilities or findings from a project's analyzer.
 * Results keep startup, timeout, and output failures visible to the calling check.
 */
import { spawn } from "node:child_process";
import {
  accessSync,
  closeSync,
  constants,
  existsSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { delimiter, dirname, extname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { captureHookProcessUntilDeadline } from "../hook-supervisor.mjs";
import { detachHookHelper } from "../process-tree.mjs";
import {
  AnalyzerBudgetExceeded,
  beneath,
  object,
  ownerSettings,
} from "./scope.mjs";

/** A resolved analyzer launch with the original path retained for diagnostics and retries. */
export interface AnalyzerCommand {
  executable: string;
  args: string[];
  path: string;
}
/** The selected launch command or a reason the hook must report it as unavailable. */
export interface AnalyzerDiscovery {
  command: AnalyzerCommand | null;
  reason: string;
  setting?: string;
}
/** Bounded process output and the conditions that prevent treating it as a completed analysis. */
export interface AnalyzerReply {
  status: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  invalid: boolean;
}
/** The protocol features negotiated with one analyzer, or the diagnostic that prevented a scan. */
export type Capabilities =
  | {
      version: string;
      changedRangesFlag?: string;
      analyzerName?: string;
      analyzerVersion?: string;
    }
  | {
      error:
        | "analyzer-capability-unsupported"
        | "analyzer-probe-failed"
        | "analyzer-timeout";
      message: string;
    };

/**
 * Admit only runnable files so a directory or inaccessible path cannot satisfy discovery.
 *
 * @param path - candidate analyzer path before wrapper classification
 * @returns true when a file exists and the current process may execute it
 */
function executableFile(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Inspect only the interpreter line; native analyzer binaries may be large. */
function interpreterPrefix(path: string): string {
  const descriptor = openSync(path, "r");
  try {
    const bytes = Buffer.alloc(512);
    const length = readSync(descriptor, bytes, 0, bytes.length, 0);
    return bytes.subarray(0, length).toString("utf8");
  } finally {
    closeSync(descriptor);
  }
}

/** Older gruff-ts packages declare a shell launcher. Only that layout needs a direct TypeScript invocation on Windows. */
function packagedGruffCommand(
  entry: string,
  path: string,
): AnalyzerCommand | null {
  const packageRoot = dirname(dirname(entry));
  if (entry !== join(packageRoot, "bin", "gruff-ts")) return null;
  const manifest = join(packageRoot, "package.json");
  if (!existsSync(manifest)) return null;
  const metadata = object(JSON.parse(readFileSync(manifest, "utf8")));
  if (metadata.name !== "@blundergoat/gruff-ts") return null;
  const declared = object(metadata.bin)["gruff-ts"];
  if (
    typeof declared !== "string" ||
    resolve(packageRoot, declared) !== entry ||
    !/^#![^\r\n]*\b(?:ba)?sh\b/u.test(interpreterPrefix(entry))
  )
    return null;
  const cli = join(packageRoot, "src/cli.ts");
  if (!existsSync(cli) || !statSync(cli).isFile()) return null;
  const loader = createRequire(manifest).resolve("tsx");
  return {
    executable: process.execPath,
    args: ["--import", pathToFileURL(loader).href, realpathSync(cli)],
    path,
  };
}

/** Recognize the generated npm command form without evaluating batch source. */
function npmCommand(path: string): AnalyzerCommand | null {
  const directory = dirname(path);
  const localBin =
    directory.replaceAll("\\", "/").split("/").slice(-2).join("/") ===
    "node_modules/.bin";
  const packages = localBin
    ? dirname(directory)
    : join(directory, "node_modules");
  const script = readFileSync(path, "utf8");
  if (!script.includes("%*")) return null;
  const matches = [...script.matchAll(/"%dp0%[\\/]([^"\r\n]+)"/giu)];
  for (const match of matches) {
    const entry = resolve(
      dirname(path),
      (match[1] ?? "").replaceAll("\\", "/"),
    );
    if (!beneath(entry, packages) || !existsSync(entry)) continue;
    const packaged = packagedGruffCommand(entry, path);
    if (packaged) return packaged;
    if (
      script.includes("node.exe") &&
      [".js", ".mjs", ".cjs"].includes(extname(entry))
    )
      return { executable: process.execPath, args: [entry], path };
  }
  return null;
}

/**
 * Identify scripts the hook can start with the current Node process.
 *
 * @param path - resolved candidate checked by its filename or interpreter line
 * @returns true when the file has a Node script extension or a Node shebang
 */
function nodeProgram(path: string): boolean {
  return (
    [".js", ".mjs", ".cjs"].includes(extname(path)) ||
    /^#![^\r\n]*\bnode(?:[ \t]|$)/u.test(
      interpreterPrefix(path).split("\n")[0] ?? "",
    )
  );
}

/**
 * Standard npm shims identify one script; other Windows batch wrappers stay unsupported.
 *
 * @param path - discovered executable or package-manager shim
 * @param platform - host whose executable and wrapper conventions apply
 * @returns the physical program and argument prefix, or null when it cannot be launched safely
 */
export function analyzerCommand(
  path: string,
  platform: NodeJS.Platform = process.platform,
): AnalyzerCommand | null {
  try {
    const physical = realpathSync(path);
    const extension = extname(path).toLowerCase();
    if (platform === "win32" && [".cmd", ".bat", ".ps1"].includes(extension))
      return npmCommand(path);
    const packaged = packagedGruffCommand(physical, path);
    if (packaged) return packaged;
    if ([".exe", ".com"].includes(extension))
      return { executable: physical, args: [], path };
    if (nodeProgram(physical))
      return { executable: process.execPath, args: [physical], path };
    return platform === "win32"
      ? null
      : { executable: physical, args: [], path };
  } catch {
    return null;
  }
}

/**
 * Resolve the configured spelling before checking the executable's physical containment.
 *
 * @param owner - goat-flow install that owns the binary setting
 * @param configuredPath - relative spelling supplied for this analyzer
 * @returns an absolute candidate path, or null for an empty, absolute, or traversing setting
 */
function configPath(owner: string, configuredPath: string): string | null {
  const path = configuredPath.replaceAll("\\", "/").replace(/^\.\//u, "");
  if (
    !path ||
    /^(?:\/|~|[A-Za-z]:)/u.test(path) ||
    path.split("/").some((part) => part === "." || part === "..")
  )
    return null;
  return resolve(owner, path);
}

/**
 * Distinguish a missing executable from a wrapper the hook cannot launch.
 *
 * @param path - one binary candidate in the discovery order
 * @param platform - host whose wrapper formats are recognized
 * @returns the launch command or the missing or unsupported reason for this candidate
 */
function discoveryAt(
  path: string,
  platform: NodeJS.Platform,
): AnalyzerDiscovery {
  if (!executableFile(path)) return { command: null, reason: "missing" };
  const command = analyzerCommand(path, platform);
  return { command, reason: command ? "" : "unsupported-wrapper" };
}

/** Check every candidate's physical location before admitting a configured executable. */
function configuredAnalyzer(
  owner: string,
  configured: unknown,
  platform: NodeJS.Platform,
  suffixes: string[],
): AnalyzerDiscovery {
  const path = typeof configured === "string" && configPath(owner, configured);
  if (!path) return { command: null, reason: "invalid-config-path" };
  let unavailable: AnalyzerDiscovery = { command: null, reason: "missing" };
  const hasExecutableSuffix = suffixes
    .slice(1)
    .includes(extname(path).toLowerCase());
  for (const suffix of hasExecutableSuffix ? [""] : suffixes) {
    const candidate = path + suffix;
    if (!existsSync(candidate)) continue;
    try {
      if (!beneath(realpathSync(candidate), realpathSync(owner)))
        return { command: null, reason: "outside" };
    } catch {
      // A candidate removed or replaced after the existence check cannot be resolved, so the configured analyzer counts as missing.
      return { command: null, reason: "missing" };
    }
    const found = discoveryAt(candidate, platform);
    if (found.command) return found;
    if (found.reason === "unsupported-wrapper") unavailable = found;
  }
  return unavailable;
}

/**
 * Resolve the home-based analyzer search without requiring a POSIX home setting on Windows.
 *
 * @returns HOME, then USERPROFILE, or an empty string when neither is set
 */
function userHome(): string {
  return process.env.HOME || process.env.USERPROFILE || "";
}

/** Try co-installed npm shims before reporting an unusable analyzer in this directory. */
function discoverInDirectory(
  directory: string,
  binary: string,
  suffixes: string[],
  platform: NodeJS.Platform,
): AnalyzerDiscovery | undefined {
  let unsupported: AnalyzerDiscovery | undefined;
  for (const suffix of suffixes) {
    const candidate = discoveryAt(join(directory, binary + suffix), platform);
    if (candidate.command) return candidate;
    if (candidate.reason === "unsupported-wrapper") unsupported ??= candidate;
  }
  return unsupported;
}

/**
 * An explicit but unusable override ends discovery; it never silently selects another binary.
 *
 * @param root - project root where the hook entry point began
 * @param owner - goat-flow install that owns the edited path
 * @param target - nearest analyzer config directory
 * @param binary - language-specific command name
 * @param platform - host used to choose executable suffixes
 * @returns the first usable command or an unavailable reason and any owning setting
 */
export function discoverAnalyzer(
  root: string,
  owner: string,
  target: string,
  binary: string,
  platform: NodeJS.Platform = process.platform,
): AnalyzerDiscovery {
  const language = binary.slice("gruff-".length);
  const setting = `GRUFF_${language.toUpperCase()}_BIN`;
  const override = process.env[setting];
  if (override) return { ...discoveryAt(override, platform), setting };
  const suffixes =
    platform === "win32" ? ["", ".exe", ".cmd", ".bat", ".com"] : [""];
  const configured = ownerSettings(owner).binaries[language];
  if (configured !== undefined)
    return {
      ...configuredAnalyzer(owner, configured, platform, suffixes),
      setting: `hooks.gruff-code-quality.binaries.${language}`,
    };
  const directories = [
    ...[target, owner, root].flatMap((base) =>
      ["vendor/bin", "node_modules/.bin", "bin", ".venv/bin"].map((part) =>
        join(base, part),
      ),
    ),
    join(userHome(), ".local/bin"),
    ...(process.env.PATH ?? "").split(delimiter).filter(Boolean),
  ];
  for (const directory of [...new Set(directories)]) {
    const candidate = discoverInDirectory(
      directory,
      binary,
      suffixes,
      platform,
    );
    if (candidate) return candidate;
  }
  return { command: null, reason: "missing" };
}

/**
 * Give a language-specific timeout precedence over the shared hook setting.
 *
 * @param binary - Gruff command name whose suffix selects the environment variable
 * @returns the configured positive whole seconds, or 60 for an absent or invalid setting
 */
export function timeoutSeconds(binary: string): number {
  const configuredSeconds =
    process.env[`GRUFF_${binary.slice(6).toUpperCase()}_TIMEOUT_SECONDS`] ||
    process.env.GRUFF_CODE_QUALITY_TIMEOUT_SECONDS ||
    "60";
  return /^[0-9]+$/u.test(configuredSeconds) && Number(configuredSeconds) >= 1
    ? Number(configuredSeconds)
    : 60;
}

/**
 * Run one Gruff request so the edit hook can show findings or explain why analysis stopped.
 *
 * Spawns an analyzer child process and captures output under a deadline and byte limit.
 *
 * @param args - Arguments for this request. An empty list adds nothing to the analyzer command's saved arguments.
 * @returns Analyzer output and failure details. A null status means no exit code, and empty diagnostics mean no error text was captured.
 * @param command - resolved executable and its package-loader arguments
 * @param root - analyzer config directory used as the child process working directory
 * @param binary - language-specific command name used to pick the timeout
 * @param deadlineMs - shared deadline on the performance clock. Standalone calls use only the analyzer's own timeout.
 * @throws {AnalyzerBudgetExceeded} when the edit's remaining time runs out
 */
export async function invokeAnalyzer(
  command: AnalyzerCommand,
  args: string[],
  root: string,
  binary: string,
  deadlineMs = Infinity,
): Promise<AnalyzerReply> {
  const remaining = deadlineMs - performance.now();
  if (remaining <= 0) throw new AnalyzerBudgetExceeded();
  const timeoutMs = timeoutSeconds(binary) * 1000;
  const environment = {
    ...process.env,
    GOAT_FLOW_HOOK_PROVIDER_MODE: "managed",
  };
  // An installed hook's launcher can stop the analyzer with the rest of its workers.
  const detached = detachHookHelper(environment);
  const child = spawn(command.executable, [...command.args, ...args], {
    cwd: root,
    env: environment,
    detached,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Capture the full analyzer report within its own limit before choosing what fits in the agent's reply.
  const analyzerRun = await captureHookProcessUntilDeadline(
    child,
    environment,
    Math.min(remaining, timeoutMs),
    process.platform,
    true,
    { stdoutLimitBytes: 16_777_216, ownsProcessGroup: detached },
  );
  // A shorter per-language timeout still belongs to this file. The next file can use the remaining time.
  if (analyzerRun.timedOut && remaining <= timeoutMs)
    throw new AnalyzerBudgetExceeded();
  return {
    status: analyzerRun.status,
    stdout: analyzerRun.stdout,
    // Prefer the output-limit reason, then analyzer diagnostics or a startup error. A clean run may have no diagnostic.
    stderr: analyzerRun.hasExceededOutputLimit
      ? "Analyzer output exceeded its capture limit"
      : analyzerRun.stderr || analyzerRun.launchError?.message || "",
    timedOut: analyzerRun.timedOut,
    invalid:
      analyzerRun.hasExceededOutputLimit || analyzerRun.hasInvalidUtf8Output,
  };
}

/**
 * Decode analyzer output before validating its protocol fields.
 *
 * @param text - captured standard output from one analyzer invocation
 * @returns the decoded JSON object, or null for invalid JSON or a non-object value
 */
export function parseReply(text: string): Record<string, unknown> | null {
  try {
    const parsedReply: unknown = JSON.parse(text);
    return parsedReply &&
      typeof parsedReply === "object" &&
      !Array.isArray(parsedReply)
      ? object(parsedReply)
      : null;
  } catch {
    return null;
  }
}

/**
 * Format the selected executable and literal arguments for a retry from the same analyzer root.
 *
 * @param command - selected command whose original path is shown to the user
 * @param args - arguments for the same analyzer request
 * @param root - directory the retry must use to retain the same config
 * @returns a retry instruction with arguments escaped for the host shell
 */
export function rerunAnalyzer(
  command: AnalyzerCommand,
  args: string[],
  root: string,
): string {
  const windows = process.platform === "win32";
  // Windows retries target PowerShell, which escapes a single quote by doubling it and runs a quoted path only through the & operator.
  const words = [resolve(command.path), ...args].map((word) => {
    if (/^[A-Za-z0-9_./:-]+$/u.test(word)) return word;
    return "'" + word.replaceAll("'", windows ? "''" : "'\\''") + "'";
  });
  return `From ${root}, run ${windows ? "& " : ""}${words.join(" ")}`;
}

/** Decode the protocol advertisement. An unreadable shape leaves the probe diagnostic in charge. */
function advertisedCapabilities(
  parsed: Record<string, unknown> | null,
  binary: string,
): Capabilities | null {
  if (!parsed || typeof parsed.contractVersion !== "string") return null;
  const version = parsed.contractVersion;
  if (version !== "gruff.hook.v1" && version !== "gruff.hook.v2") {
    if (!/^gruff\.hook\.v[0-9]+$/u.test(version)) return null;
    return {
      error: "analyzer-capability-unsupported",
      message: `${binary} advertises ${version}, which this hook cannot read. Update goat-flow.`,
    };
  }
  if (
    !parsed.flags ||
    typeof parsed.flags !== "object" ||
    Array.isArray(parsed.flags)
  )
    return null;
  return {
    version,
    ...advertisedRanges(parsed),
    ...advertisedIdentity(parsed),
  };
}

/** Older analyzers can support the protocol without reporting a name or package version. */
function advertisedIdentity(parsed: Record<string, unknown>) {
  const { name, version: packageVersion } = object(parsed.analyzer);
  return {
    ...(typeof name === "string" && name.trim()
      ? { analyzerName: name.trim() }
      : {}),
    ...(typeof packageVersion === "string" && packageVersion.trim()
      ? { analyzerVersion: packageVersion.trim() }
      : {}),
  };
}

/** Trust a native range flag only when the advertised support and spelling agree. */
function advertisedRanges(parsed: Record<string, unknown>): {
  changedRangesFlag?: string;
} {
  const flag = object(parsed.flags).changedRanges;
  if (
    object(parsed.supports).changedRanges === true &&
    typeof flag === "string" &&
    /^--[a-z][a-z0-9-]*$/u.test(flag)
  )
    return { changedRangesFlag: flag };
  return {};
}

/** Interpret the probe exit before trusting stdout. Only a missing subcommand calls for an analyzer upgrade. */
function parseCapabilities(
  reply: AnalyzerReply,
  binary: string,
  rerun: string,
): Capabilities {
  if (reply.timedOut)
    return {
      error: "analyzer-timeout",
      message: `${binary} capability probe exceeded ${timeoutSeconds(binary)}s. ${rerun}`,
    };
  const detail =
    reply.stderr.trim().split(/\r?\n/u)[0] ||
    "no readable capability advertisement";
  // Each phrasing is an argument parser's unknown-command error, which means the analyzer predates the hook protocol.
  if (
    reply.status !== 0 &&
    !reply.invalid &&
    /(?:\b(?:unknown|unrecognized) (?:sub)?command[: \t]+['"`]?hook(?:['"`]|[ \t:.]|$)|\bno such command ['"`]hook['"`]|\bcommand ["']hook["'] is not defined|\binvalid choice: ['"]hook['"])/imu.test(
      reply.stderr,
    )
  )
    return {
      error: "analyzer-capability-unsupported",
      message: `${binary} has no hook command. Upgrade ${binary} to a release that supports the hook protocol.`,
    };
  if (reply.status === 0 && !reply.invalid) {
    const advertised = advertisedCapabilities(parseReply(reply.stdout), binary);
    if (advertised) return advertised;
  }
  const status =
    reply.status === null ? "no exit status" : `exit ${reply.status}`;
  return {
    error: "analyzer-probe-failed",
    message: `${binary} capability probe failed (${status}): ${detail}. ${rerun}`,
  };
}

/**
 * Key negotiated features by the selected program and its config root.
 *
 * @param command - selected analyzer
 * @param root - config folder it runs from
 * @returns key for the features learned during this hook run
 */
export function capabilityKey(command: AnalyzerCommand, root: string): string {
  return JSON.stringify([command.path, root]);
}

/**
 * Reuse the first scan's protocol and analyzer identity to avoid a separate capability probe.
 *
 * @param reply - result of the first scan for this analyzer and config root
 * @param changedRangesFlag - flag that carried the edited lines, or undefined for a whole-file scan
 * @returns the inferred capabilities, or null to probe if the protocol, analyzer name or requested range mode is unconfirmed
 */
export function scanCapabilities(
  reply: AnalyzerReply,
  changedRangesFlag?: string,
): Extract<Capabilities, { version: string }> | null {
  const output = reply.invalid ? null : parseReply(reply.stdout);
  const version = output?.contractVersion;
  if (!output || (version !== "gruff.hook.v1" && version !== "gruff.hook.v2"))
    return null;
  const identity = advertisedIdentity(output);
  if (!identity.analyzerName) return null;
  if (!changedRangesFlag) return { version, ...identity };
  // An analyzer that ignored the flag would pass off whole-file findings as the edit's own.
  return object(output.run).mode === "changed-ranges"
    ? { version, changedRangesFlag, ...identity }
    : null;
}

/**
 * Probe an analyzer's hook protocol, spawning it only when this hook run has no result for the same analyzer path and root.
 *
 * @param command - analyzer to run; its path keys the cache and starts the retry command in a failure message
 * @param root - directory the probe runs from; a different root probes again
 * @param binary - analyzer name, such as gruff-ts, used in messages and to choose the timeout
 * @param cache - results already probed during this hook run; a new result is stored here
 * @param deadlineMs - the edit's shared deadline, including the capability handshake
 * @returns the advertised protocol version and any native changed-range flag, or an error explaining why the analyzer cannot be used
 */
export async function capabilities(
  command: AnalyzerCommand,
  root: string,
  binary: string,
  cache: Map<string, Capabilities>,
  deadlineMs: number,
): Promise<Capabilities> {
  const key = capabilityKey(command, root);
  const known = cache.get(key);
  if (known) return known;
  const args = ["hook", "--capabilities", "--format", "json"];
  const reply = await invokeAnalyzer(command, args, root, binary, deadlineMs);
  const capabilities = parseCapabilities(
    reply,
    binary,
    rerunAnalyzer(command, args, root),
  );
  cache.set(key, capabilities);
  return capabilities;
}
