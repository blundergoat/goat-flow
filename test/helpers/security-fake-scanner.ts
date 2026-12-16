/**
 * Build a stand-in Semgrep installation that security tests can discover, preview and run without the real scanner.
 *
 * The layout copies what `uv tool install` and `pipx install` leave on Linux, because discovery reads the version from that layout.
 * The stand-in is a POSIX shell script, so each test decides exactly what the "scanner" prints, spawns or refuses.
 */
import { spawnSync } from "node:child_process";
import {
  accessSync,
  chmodSync,
  constants,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");
export const SEMGREP_FIXTURES = join(
  REPOSITORY_ROOT,
  "test",
  "fixtures",
  "security",
  "semgrep",
);
export const FAKE_VERSION = "1.189.0";

/**
 * Choices that change what discovery sees or what the stand-in does when it runs.
 * Invariant: every omitted choice keeps a supported `uv` installation that reports one finding.
 */
interface FakeSemgrepOptions {
  version?: string;
  installer?: "uv" | "pipx" | "none";
  /** Shell commands run in place of printing `response.json`; omit to print the response and exit 0. */
  script?: string;
  /** Object printed as the scanner's JSON; omit for one finding in `src/run.ts`. */
  response?: unknown;
}

/** Paths a test needs to find the stand-in on PATH or to swap one of its programs afterwards. */
interface FakeSemgrep {
  binDirectory: string;
  entryPath: string;
  corePath: string;
  installation: string;
}

/**
 * Create a private folder whose real path is known, so path comparisons in assertions never differ by a link.
 *
 * @param label - short case name kept in the folder name to identify a leftover
 * @returns real path of a new folder readable only by the test user
 */
export function makePrivateFolder(label: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), `goat-flow-${label}-`)));
}

/**
 * Describe one scanner finding in Semgrep's JSON shape, including the source-bearing fields that must never be shown.
 *
 * @param path - file the stand-in claims to have matched, as the scanner would print it
 * @param overrides - fields replaced for a malformed or hostile case
 * @returns one `results` entry
 */
export function semgrepFinding(
  path: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    check_id: "goat-flow.command-injection.typescript",
    path,
    start: { line: 6, col: 3, offset: 90 },
    end: { line: 6, col: 30, offset: 117 },
    extra: {
      message: "CANARY-MESSAGE expanded source",
      severity: "ERROR",
      lines: "CANARY-LINES exec(userInput)",
      metavars: { $CMD: { abstract_content: "CANARY-METAVAR" } },
      fix: "CANARY-FIX",
    },
    ...overrides,
  };
}

/**
 * Build a complete Semgrep JSON document with every file reported as scanned.
 *
 * @param scanned - file paths the stand-in claims to have scanned
 * @param results - findings to report; an empty list means a clean scan
 * @param overrides - top-level fields replaced for a malformed or degraded case
 * @returns document ready for `JSON.stringify`
 */
export function semgrepDocument(
  scanned: string[],
  results: unknown[] = [],
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    version: FAKE_VERSION,
    results,
    errors: [],
    paths: { scanned },
    ...overrides,
  };
}

/**
 * Install the stand-in under one folder and link it from a `bin` folder that a test can put on PATH.
 * Side effects: writes the fake tool environment; nothing runs until a scan starts it.
 *
 * @param root - private folder that will hold the installation
 * @param options - version, installer marker and behaviour for this case
 * @returns paths used to discover or tamper with the installation
 */
export function installFakeSemgrep(
  root: string,
  options: FakeSemgrepOptions = {},
): FakeSemgrep {
  const version = options.version ?? FAKE_VERSION;
  const installer = options.installer ?? "uv";
  const installation = join(root, "tools", "semgrep");
  const sitePackages = join(installation, "lib", "python3.12", "site-packages");
  const corePath = join(sitePackages, "semgrep", "bin", "semgrep-core");
  const entryPath = join(installation, "bin", "semgrep");
  const binDirectory = join(root, "bin");
  for (const folder of [
    dirname(entryPath),
    dirname(corePath),
    join(sitePackages, `semgrep-${version}.dist-info`),
    join(sitePackages, "certifi"),
    binDirectory,
  ]) {
    mkdirSync(folder, { recursive: true, mode: 0o755 });
  }
  if (installer === "uv") {
    writeFileSync(join(installation, "uv-receipt.toml"), "[tool]\n");
  }
  if (installer === "pipx") {
    writeFileSync(join(installation, "pipx_metadata.json"), "{}\n");
  }
  writeFileSync(join(installation, "pyvenv.cfg"), "home = /usr/bin\n");
  // The scanner's interpreter is a link in real installations too; here it starts the shell that runs the stand-in.
  symlinkSync("/usr/bin/sh", join(installation, "bin", "python"));
  writeFileSync(corePath, "stand-in core\n");
  writeFileSync(join(sitePackages, "certifi", "cacert.pem"), "stand-in list\n");
  chmodSync(corePath, 0o755);
  writeFileSync(
    join(installation, "response.json"),
    JSON.stringify(
      options.response ??
        semgrepDocument(
          ["/scan/src/src/run.ts"],
          [semgrepFinding("/scan/src/src/run.ts")],
        ),
    ),
  );
  const respond = 'cat "$(dirname "$0")/../response.json"';
  writeFileSync(entryPath, `${options.script ?? respond}\n`);
  chmodSync(entryPath, 0o755);
  symlinkSync(entryPath, join(binDirectory, "semgrep"));
  return { binDirectory, entryPath, corePath, installation };
}

/**
 * Create a small project holding the named labelled fixtures.
 * Side effects: writes a new folder under the system temporary folder.
 *
 * @param files - target path under the project mapped to a fixture file name
 * @returns real path of the new project
 */
export function makeScanTarget(
  files: Record<string, string> = { "src/run.ts": "command-injection.ts" },
): string {
  const target = makePrivateFolder("scan-target");
  for (const [path, fixture] of Object.entries(files)) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    copyFileSync(join(SEMGREP_FIXTURES, fixture), join(target, path));
  }
  return target;
}

/** Check host prerequisites independently of the CLI so a broken preview still fails its test. */
export const missingSandboxTools = [
  "/usr/bin/bwrap",
  "/usr/bin/prlimit",
  "/usr/bin/flock",
].filter((path) => {
  try {
    accessSync(path, constants.X_OK);
    return false;
  } catch {
    return true;
  }
});

/**
 * Give the test runner a skip reason when a real sandbox is unavailable. Check the platform and required tools before starting a process.
 * Side effects: starts one sandbox process to run `/usr/bin/true` only on Linux with all required tools present.
 *
 * @returns reason to show beside the skipped case, or false when the sandbox works here
 */
export function sandboxSkipReason(): string | false {
  if (process.platform !== "linux") return "needs Linux namespaces";
  if (missingSandboxTools.length)
    return `needs ${missingSandboxTools.join(", ")}`;
  const probe = spawnSync(
    "/usr/bin/bwrap",
    ["--unshare-all", "--ro-bind", "/", "/", "/usr/bin/true"],
    { encoding: "utf8", timeout: 10_000 },
  );
  if (probe.error) return "needs /usr/bin/bwrap";
  return probe.status === 0 ? false : "this host blocks unprivileged sandboxes";
}
