/**
 * Build a stand-in Gitleaks program and labelled canary projects that security tests can discover, preview and scan.
 *
 * The stand-in is a POSIX shell script followed by the Go build record a release binary carries, because discovery reads the version there.
 * The probe files contain synthetic `CANARY` text. Tests check that the CLI keeps these markers out of its output and saved reports.
 */
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { makePrivateFolder } from "./security-fake-scanner.js";

export const FAKE_GITLEAKS_VERSION = "8.30.1";
const BUILD_INFO_MAGIC = Buffer.from("\xff Go buildinf:", "latin1");
// Go frames the module record with these two 16-byte markers; readers strip them before parsing the lines.
const MODULE_START = Buffer.from("3077af0c9274080241e1c107e6d618e6", "hex");
const MODULE_END = Buffer.from("f932433186182072008242104116d8f2", "hex");

/** The two marked files exercise ordinary and inline-allowed matches. The clean file gives the tests a control. */
const CANARY_FILES: Readonly<Record<string, string>> = {
  "app/config.ts": 'const token = "CANARY-SOURCE-TOKEN";\n',
  "app/allowed.ts":
    'const allowed = "CANARY-SOURCE-ALLOWED"; // gitleaks:allow\n',
  "app/clean.ts": "export const clean = 1;\n",
};

/**
 * Create a project holding the canary probe files and the clean control.
 * Side effects: writes a new folder under the system temporary folder.
 *
 * @param files - project paths mapped to their text; omit for the standard probes
 * @returns real path of the new project
 */
export function makeSecretTarget(
  files: Readonly<Record<string, string>> = CANARY_FILES,
): string {
  const target = makePrivateFolder("secret-target");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(target, path)), { recursive: true });
    writeFileSync(join(target, path), text);
  }
  return target;
}

/**
 * Turn a project into a repository whose only probe lives in history: one commit adds it and the next removes it.
 * Side effects: starts Git in the project with a private identity and no user or system configuration.
 *
 * @param target - project folder that holds no repository yet
 * @returns commit that added the probe
 * @throws {Error} with Git's error text when a Git command fails
 */
export function commitHistoryProbe(target: string): string {
  /**
   * Run one Git command in the project and return its trimmed output.
   * Side effects: starts Git, which may write the repository inside the project.
   *
   * @throws {Error} with Git's error text when the command fails
   */
  const git = (...args: string[]): string => {
    const result = spawnSync("git", ["-C", target, ...args], {
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_AUTHOR_NAME: "probe",
        GIT_AUTHOR_EMAIL: "probe@example.invalid",
        GIT_COMMITTER_NAME: "probe",
        GIT_COMMITTER_EMAIL: "probe@example.invalid",
      },
    });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  writeFileSync(join(target, "settings.env"), "TOKEN=CANARY-HISTORY-TOKEN\n");
  git("add", "settings.env");
  git("commit", "-qm", "add settings");
  const added = git("rev-parse", "HEAD");
  git("rm", "-q", "settings.env");
  git("commit", "-qm", "remove settings");
  return added;
}

/** Encode one Go length prefix. */
function uvarint(length: number): Buffer {
  const bytes: number[] = [];
  let rest = length;
  while (rest >= 0x80) {
    bytes.push((rest & 0x7f) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  bytes.push(rest);
  return Buffer.from(bytes);
}

/**
 * Build the Go build record that a Gitleaks release binary carries.
 *
 * @param version - version written into the recorded `-ldflags`, as the release build does
 * @returns record bytes, starting at a 16-byte boundary when appended to an aligned file
 */
export function goBuildRecord(version: string): Buffer {
  return goBuildRecordFromLines(
    `path\tcommand-line-arguments\nbuild\t-ldflags="-s -w -X=github.com/zricethezav/gitleaks/v8/version.Version=${version}"\n`,
  );
}

/**
 * Build a Go build record holding the given module lines, framed as Go frames them.
 *
 * @param moduleLines - `path`, `mod` and `build` lines exactly as a program records them
 * @returns record bytes, starting at a 16-byte boundary when appended to an aligned file
 */
export function goBuildRecordFromLines(moduleLines: string): Buffer {
  const header = Buffer.alloc(32);
  BUILD_INFO_MAGIC.copy(header);
  header[14] = 8;
  header[15] = 2;
  const goVersion = Buffer.from("go1.24.11");
  const lines = Buffer.from(moduleLines);
  const module = Buffer.concat([MODULE_START, lines, MODULE_END]);
  return Buffer.concat([
    header,
    uvarint(goVersion.length),
    goVersion,
    uvarint(module.length),
    module,
  ]);
}

/**
 * Choices for the stand-in.
 * Invariant: every omitted choice keeps a supported program that reports one finding and exits 3.
 */
interface FakeGitleaksOptions {
  /** Version in the build record; null leaves the record out. */
  version?: string | null;
  /** Shell commands run in place of printing the response; omit to print it and exit with `exitCode`. */
  script?: string;
  /** Findings printed as the JSON report; omit for one finding in `app/config.ts`. */
  response?: unknown;
  exitCode?: number;
}

/** Paths a test needs to put the stand-in on PATH or replace it afterwards. */
interface FakeGitleaks {
  binDirectory: string;
  programPath: string;
}

/**
 * Build a Gitleaks finding in the report format used by the adapter tests.
 * Invariant: the default match, secret and author fields carry `CANARY` markers. Overrides let a case change individual fields.
 *
 * @param file - path as Gitleaks prints it
 * @param overrides - fields replaced for a history, malformed or hostile case
 * @returns one entry of the JSON report
 */
export function gitleaksFinding(
  file: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    RuleID: "github-pat",
    Description: "CANARY-DESCRIPTION rule text",
    StartLine: 1,
    EndLine: 1,
    StartColumn: 16,
    EndColumn: 56,
    Match: "CANARY-MATCH token = value",
    Secret: "CANARY-SECRET-VALUE",
    File: file,
    SymlinkFile: "",
    Commit: "",
    Entropy: 4.5,
    Author: "CANARY-AUTHOR",
    Email: "CANARY@example.invalid",
    Date: "CANARY-DATE",
    Message: "CANARY-MESSAGE commit text",
    Tags: ["CANARY-TAG"],
    Fingerprint: "CANARY-FINGERPRINT",
    ...overrides,
  };
}

/**
 * Install the stand-in program in a `bin` folder that a test can put on PATH.
 * Side effects: writes one executable file; nothing runs until a scan starts it.
 *
 * @param root - private folder that will hold the program
 * @param options - version, behaviour and response for this case
 * @returns paths used to discover or tamper with the program
 */
export function installFakeGitleaks(
  root: string,
  options: FakeGitleaksOptions = {},
): FakeGitleaks {
  const binDirectory = join(root, "bin");
  mkdirSync(binDirectory, { recursive: true, mode: 0o755 });
  const programPath = join(binDirectory, "gitleaks");
  const response = JSON.stringify(
    options.response ?? [gitleaksFinding("/scan/src/app/config.ts")],
  );
  const respond = `cat <<'GOAT_FLOW_RESPONSE'\n${response}\nGOAT_FLOW_RESPONSE\nexit ${options.exitCode ?? 3}`;
  const script = Buffer.from(
    `#!/bin/sh\n${options.script ?? respond}\nexit 0\n`,
  );
  // The build record sits on a 16-byte boundary in a real binary, and discovery looks for it only there.
  const padding = Buffer.alloc((16 - (script.length % 16)) % 16, 0x0a);
  const version =
    options.version === undefined ? FAKE_GITLEAKS_VERSION : options.version;
  writeFileSync(
    programPath,
    Buffer.concat(
      version === null ? [script] : [script, padding, goBuildRecord(version)],
    ),
  );
  chmodSync(programPath, 0o755);
  return { binDirectory, programPath };
}
