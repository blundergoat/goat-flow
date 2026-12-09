/**
 * Exercise the managed-install evidence shown by the real status command.
 *
 * These fixtures keep text and JSON on one vocabulary so stale or ambiguous
 * local state can never silently select an installed agent.
 *
 * The version case pins how status reports the saved project version beside the running CLI version in every format.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  buildManagedInstallEvidenceReport,
  quoteManagedInstallProjectArgument,
  type ManagedInstallEvidenceReport,
} from "../../src/cli/managed-install-evidence.js";
import { pinnedGoatFlowCommand } from "../../src/cli/advised-command.js";
import { AUDIT_VERSION } from "../../src/cli/constants.js";
import { dispatchCommand } from "../../src/cli/cli-handlers.js";
import { parseCLIArgs } from "../../src/cli/cli-parser.js";

import {
  createManagedInstallStateRow,
  managedInstallStateV2Path,
  readManagedInstallStateFacade,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import {
  PROJECT_ROOT,
  makeTempProject,
  runCliInstaller,
} from "./setup-install.helpers.js";

const CLI_ENTRY = join(PROJECT_ROOT, "src", "cli", "cli.ts");
const ORPHAN_PATH = ".goat-flow/retired-orphan.md";
const SHARED_PATH = "AGENTS.md";

/** Minimal public status JSON envelope required by this process contract. */
interface StatusJson {
  managedInstallEvidence?: ManagedInstallEvidenceReport;
}

/** Spawns the public status CLI, captures its output in private files, then removes those files. */
function runStatus(projectPath: string, format: "json" | "text" | "markdown") {
  const directory = mkdtempSync(join(tmpdir(), "goat-install-status-output-"));
  const stdoutPath = join(directory, "stdout");
  const stderrPath = join(directory, "stderr");
  const descriptors: number[] = [];
  try {
    for (const path of [stdoutPath, stderrPath])
      descriptors.push(openSync(path, "wx", 0o600));
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", CLI_ENTRY, "status", projectPath, "--format", format],
      {
        cwd: PROJECT_ROOT,
        encoding: "utf-8",
        timeout: 30_000,
        stdio: ["ignore", ...descriptors],
      },
    );
    return {
      ...result,
      stdout: readFileSync(stdoutPath, "utf8"),
      stderr: readFileSync(stderrPath, "utf8"),
    };
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Save a config version, or no version for null, then run the status command in process and return what it wrote.
 * It writes `.goat-flow/config.yaml` and the status output file in the project.
 *
 * @param projectPath - temporary project whose `.goat-flow` directory already exists
 * @param version - version scalar to save, or null for a config without one
 * @param format - status output format to request
 * @returns the text the status command wrote to its output file
 */
async function savedStatus(
  projectPath: string,
  version: string | null,
  format: "json" | "text" | "markdown",
): Promise<string> {
  writeFileSync(
    join(projectPath, ".goat-flow/config.yaml"),
    version === null
      ? "# no version\n"
      : `version: "${version}" # keep the whole scalar\n`,
  );
  const outputPath = join(projectPath, "status-output.txt");
  await dispatchCommand(
    parseCLIArgs([
      "status",
      projectPath,
      "--format",
      format,
      "--output",
      outputPath,
    ]),
  );
  return readFileSync(outputPath, "utf8");
}

/** Parse status JSON and require the managed evidence envelope. */
function readEvidence(projectPath: string): ManagedInstallEvidenceReport {
  const result = runStatus(projectPath, "json");
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout) as StatusJson;
  assert.ok(
    report.managedInstallEvidence,
    `managed evidence missing from ${result.stdout}`,
  );
  return report.managedInstallEvidence;
}

/** Find the sole entry with one status, failing with the complete report when absent. */
function evidenceEntry(
  report: ManagedInstallEvidenceReport,
  status: ManagedInstallEvidenceReport["entries"][number]["status"],
): ManagedInstallEvidenceReport["entries"][number] {
  const entries = report.entries.filter((entry) => entry.status === status);
  assert.equal(
    entries.length,
    1,
    `expected one ${status} entry, got ${JSON.stringify(report, null, 2)}`,
  );
  return entries[0]!;
}

let codexFixturePath: string | undefined;

/** Build one real CLI installation per process; give each caller an independent copy with a verified receipt. */
function installedCodexProject(): string {
  if (codexFixturePath === undefined) {
    const fixturePath = makeTempProject();
    const install = runCliInstaller(fixturePath, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    codexFixturePath = fixturePath;
  }
  const projectPath = makeTempProject();
  cpSync(codexFixturePath, projectPath, {
    recursive: true,
    errorOnExist: true,
    force: false,
  });
  const facade = readManagedInstallStateFacade(projectPath);
  assert.equal(facade.source, "v2");
  assert.ok(
    facade.state?.receipts.some((receipt) => receipt.agent === "codex"),
    "public install must publish a Codex receipt",
  );
  return projectPath;
}

/**
 * Write one canonical v1 baseline without running the v2 public lifecycle.
 * Side effect: creates the fixture's `.goat-flow/state/install` directory and writes its agent JSON file.
 * Invariant: the fixture contains one known-agent observation for the shared managed path.
 */
function writeLegacyState(
  projectPath: string,
  agent: "antigravity" | "codex",
  expectedSha256: string,
): void {
  const stateDirectory = join(projectPath, ".goat-flow", "state", "install");
  mkdirSync(stateDirectory, { recursive: true });
  writeFileSync(
    join(stateDirectory, `${agent}.json`),
    `${JSON.stringify(
      {
        schemaVersion: "goat-flow.install-state.v1",
        agent,
        goatFlowVersion: "1.16.0",
        files: [{ path: SHARED_PATH, expectedSha256 }],
      },
      null,
      2,
    )}\n`,
  );
}

describe("managed install status evidence", () => {
  /**
   * Fixture purpose: distinguish complete saved scalars and absent versions from the CLI version in all formats.
   * Run every format through the real dispatcher; one version also proves identical public CLI output.
   * It writes the saved config into the temporary project.
   */
  it("distinguishes complete project and CLI versions in JSON, text and Markdown", async () => {
    const projectPath = makeTempProject();
    mkdirSync(join(projectPath, ".goat-flow"));
    const [major, minor, patch] = AUDIT_VERSION.split(".").map(Number);
    // Versions that cannot be refreshed by this CLI: newer, pre-release, or not a release at all.
    const blockedVersions = [
      `${major}.${minor}.${patch + 1}`,
      `${AUDIT_VERSION}-rc.1`,
      "not-a-release",
    ];
    const versions = ["0.0.0", AUDIT_VERSION, ...blockedVersions, null];
    // JSON keeps the saved scalar whole and always reports the running CLI version.
    for (const version of versions) {
      const report = JSON.parse(
        await savedStatus(projectPath, version, "json"),
      );
      assert.equal(report.version, AUDIT_VERSION, `${version}`);
      assert.equal(report.projectVersion, version, `${version}`);
    }
    // A version this CLI cannot refresh is an error with no install action.
    for (const version of blockedVersions) {
      const report = JSON.parse(
        await savedStatus(projectPath, version, "json"),
      );
      assert.equal(report.state, "error", version);
      assert.equal(report.action, "none", version);
      assert.match(report.details, /CLI|review.*version/iu, version);
    }
    // Text and Markdown name both versions, or say the project recorded none.
    for (const version of versions) {
      // Markdown wraps each label in bold; text prints it plain.
      for (const format of ["text", "markdown"] as const) {
        const output = await savedStatus(projectPath, version, format);
        const bold = format === "markdown" ? "**" : "";
        assert.ok(
          output.includes(
            `Project version:${bold} ${version ?? "not recorded"}`,
          ),
          `${version} ${format}: ${output}`,
        );
        assert.ok(
          output.includes(`CLI version:${bold} ${AUDIT_VERSION}`),
          `${version} ${format}: ${output}`,
        );
      }
    }
    // The public CLI prints exactly what the in-process dispatcher wrote, in every format.
    for (const format of ["json", "text", "markdown"] as const) {
      const output = await savedStatus(projectPath, "0.0.0", format);
      const cli = runStatus(projectPath, format);
      assert.equal(cli.status, 0, `${format}: ${cli.stderr}`);
      assert.equal(cli.stdout, output, format);
    }
  });

  it("reports no project version for a fresh target without config", () => {
    const result = runStatus(makeTempProject(), "json");
    assert.equal(result.status, 0, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.projectVersion, null);
    assert.equal(report.version, AUDIT_VERSION);
    assert.equal(report.state, "bare");
  });

  it("quotes recovery project paths as one shell argument", () => {
    const projectPath = String.raw`C:\team dir\$cache's project`;
    const normalizedPath = projectPath.replace(/\\/gu, "/");
    const expected =
      process.platform === "win32"
        ? `'${normalizedPath.replace(/'/gu, "''")}'`
        : `'${normalizedPath.replace(/'/gu, "'\\''")}'`;

    assert.equal(quoteManagedInstallProjectArgument(projectPath), expected);
  });

  it("renders confirmed and orphan evidence in JSON and text", () => {
    const projectPath = installedCodexProject();
    const facade = readManagedInstallStateFacade(projectPath);
    assert.ok(facade.state);
    const orphan = createManagedInstallStateRow({
      path: ORPHAN_PATH,
      expectedSha256: "f".repeat(64),
      provenance: {
        kind: "verified-install",
        goatFlowVersion: "1.16.0",
      },
    });
    const files = [...facade.state.files, orphan].sort((left, right) =>
      Buffer.compare(Buffer.from(left.path), Buffer.from(right.path)),
    );
    writeManagedInstallStateV2(projectPath, { ...facade.state, files });

    const report = readEvidence(projectPath);
    assert.equal(report.schemaVersion, "goat-flow.managed-install-evidence.v1");
    assert.equal(report.baselineStatus, "loaded");

    const confirmed = evidenceEntry(report, "confirmed");
    assert.deepEqual(confirmed.subjects.agents, ["codex"]);
    assert.deepEqual(confirmed.subjects.paths, []);
    assert.equal(confirmed.canSelectInstalledAgent, true);
    assert.equal(confirmed.recovery, null);

    const orphanEntry = evidenceEntry(report, "orphan");
    assert.deepEqual(orphanEntry.subjects.agents, []);
    assert.deepEqual(orphanEntry.subjects.paths, [ORPHAN_PATH]);
    assert.equal(orphanEntry.canSelectInstalledAgent, false);
    assert.match(orphanEntry.reason, /no .*installed-agent.*authority/iu);
    assert.match(orphanEntry.recovery ?? "", /explicit cleanup contract/iu);
    assert.doesNotMatch(orphanEntry.recovery ?? "", /run:.*--force/iu);

    const text = runStatus(projectPath, "text");
    assert.equal(text.status, 0, text.stderr);
    assert.match(text.stdout, /Managed install evidence:/u);
    assert.match(text.stdout, /confirmed.*agent=codex/iu);
    assert.match(text.stdout, new RegExp(`orphan.*path=${ORPHAN_PATH}`, "iu"));
    assert.match(text.stdout, /can-select-installed-agent=(?:yes|no)/u);
  });

  it("reports stale receipts and incompatible cutover markers separately", () => {
    const projectPath = installedCodexProject();
    const managedPath = ".agents/skills/goat/SKILL.md";
    writeFileSync(
      join(projectPath, managedPath),
      `${readFileSync(join(projectPath, managedPath), "utf-8")}\nlocal edit\n`,
    );
    writeFileSync(
      join(projectPath, ".goat-flow", "state", "install", "codex.json"),
      "replaced by a v1-only writer\n",
    );

    const report = readEvidence(projectPath);
    assert.equal(report.baselineStatus, "cutover-incompatible");

    const stale = evidenceEntry(report, "stale");
    assert.deepEqual(stale.subjects.agents, ["codex"]);
    assert.ok(stale.subjects.paths.includes(managedPath));
    const markdown = runStatus(projectPath, "markdown");
    assert.equal(markdown.status, 0, markdown.stderr);
    assert.match(markdown.stdout, /Managed install evidence:/u);
    assert.match(markdown.stdout, /stale.*agent=codex/iu);
    assert.equal(stale.canSelectInstalledAgent, false);
    assert.match(stale.reason, /target bytes|cutover marker/iu);
    assert.ok(
      stale.recovery?.includes(
        pinnedGoatFlowCommand(
          `install ${quoteManagedInstallProjectArgument(projectPath)} --agent codex`,
        ),
      ),
      stale.recovery ?? "",
    );
    assert.doesNotMatch(stale.recovery ?? "", /run:.*--force/iu);

    const cutover = evidenceEntry(report, "cutover-incompatible");
    assert.deepEqual(cutover.subjects.agents, ["codex"]);
    assert.deepEqual(cutover.subjects.paths, [
      ".goat-flow/state/install/codex.json",
    ]);
    assert.equal(cutover.canSelectInstalledAgent, false);
    assert.match(cutover.reason, /cannot select .*installed agent/iu);
    assert.ok(
      cutover.recovery?.includes(
        pinnedGoatFlowCommand(
          `install ${quoteManagedInstallProjectArgument(projectPath)} --agent codex`,
        ),
      ),
      cutover.recovery ?? "",
    );
    assert.doesNotMatch(cutover.recovery ?? "", /run:.*--force/iu);
  });

  it("reports valid v1 evidence as legacy-unconfirmed", () => {
    const projectPath = makeTempProject();
    writeLegacyState(projectPath, "codex", "a".repeat(64));

    const report = buildManagedInstallEvidenceReport(projectPath);
    const legacy = evidenceEntry(report, "legacy-unconfirmed");
    assert.deepEqual(legacy.subjects.agents, ["codex"]);
    assert.deepEqual(legacy.subjects.paths, [SHARED_PATH]);
    assert.equal(legacy.canSelectInstalledAgent, false);
    assert.match(legacy.reason, /no v2 receipt.*current.*target bytes/iu);
    assert.ok(
      legacy.recovery?.includes(
        pinnedGoatFlowCommand(
          `install ${quoteManagedInstallProjectArgument(projectPath)} --agent codex`,
        ),
      ),
      legacy.recovery ?? "",
    );
    assert.doesNotMatch(legacy.recovery ?? "", /run:.*--force/iu);
  });

  it("identifies the malformed legacy agent and evidence path", () => {
    const projectPath = makeTempProject();
    const evidencePath = ".goat-flow/state/install/antigravity.json";
    mkdirSync(join(projectPath, ".goat-flow", "state", "install"), {
      recursive: true,
    });
    writeFileSync(join(projectPath, evidencePath), "not json\n");

    const report = buildManagedInstallEvidenceReport(projectPath);
    assert.equal(report.baselineStatus, "malformed-blocking");
    const malformed = evidenceEntry(report, "malformed-blocking");
    assert.deepEqual(malformed.subjects.agents, ["antigravity"]);
    assert.deepEqual(malformed.subjects.paths, [evidencePath]);
    assert.equal(malformed.canSelectInstalledAgent, false);
    assert.match(malformed.reason, /blocks every agent/iu);
    assert.ok(
      malformed.recovery?.includes(
        pinnedGoatFlowCommand(
          `status ${quoteManagedInstallProjectArgument(projectPath)} --format json`,
        ),
      ),
      malformed.recovery ?? "",
    );
    assert.doesNotMatch(malformed.recovery ?? "", /run:.*--force/iu);
  });

  it("identifies every agent and path in conflicting legacy evidence", () => {
    const projectPath = makeTempProject();
    writeLegacyState(projectPath, "antigravity", "a".repeat(64));
    writeLegacyState(projectPath, "codex", "b".repeat(64));

    const report = buildManagedInstallEvidenceReport(projectPath);
    assert.equal(report.baselineStatus, "conflicting");
    const conflicting = evidenceEntry(report, "conflicting");
    assert.deepEqual(conflicting.subjects.agents, ["antigravity", "codex"]);
    assert.deepEqual(conflicting.subjects.paths, [SHARED_PATH]);
    assert.equal(conflicting.canSelectInstalledAgent, false);
    assert.match(conflicting.reason, /cannot select .*installed agent/iu);
    assert.match(conflicting.recovery ?? "", /one verified historical hash/iu);
    assert.ok(
      conflicting.recovery?.includes(
        pinnedGoatFlowCommand(
          `status ${quoteManagedInstallProjectArgument(projectPath)} --format json`,
        ),
      ),
      conflicting.recovery ?? "",
    );
    assert.doesNotMatch(conflicting.recovery ?? "", /run:.*--force/iu);
  });

  it("keeps malformed v2 evidence scoped to the authoritative state path", () => {
    const projectPath = makeTempProject();
    const evidencePath = ".goat-flow/state/install/managed.json";
    mkdirSync(join(projectPath, ".goat-flow", "state", "install"), {
      recursive: true,
    });
    writeFileSync(managedInstallStateV2Path(projectPath), "not json\n");

    const report = readEvidence(projectPath);
    const malformed = evidenceEntry(report, "malformed-blocking");
    assert.deepEqual(malformed.subjects.agents, []);
    assert.deepEqual(malformed.subjects.paths, [evidencePath]);
    assert.match(malformed.reason, /not valid JSON/iu);
  });

  it("blocks an oversized v2 authority file at the bounded read", () => {
    const projectPath = makeTempProject();
    mkdirSync(join(projectPath, ".goat-flow", "state", "install"), {
      recursive: true,
    });
    // Valid but padded JSON past the 8 MiB ceiling (src/cli/project-file.ts, search: MAX_EVIDENCE_FILE_BYTES): an unbounded
    // read would load and parse it, failing schema checks instead of stopping at the size ceiling.
    writeFileSync(
      managedInstallStateV2Path(projectPath),
      `{}${" ".repeat(9 * 1024 * 1024)}\n`,
    );

    const report = readEvidence(projectPath);
    const malformed = evidenceEntry(report, "malformed-blocking");
    assert.deepEqual(malformed.subjects.paths, [
      ".goat-flow/state/install/managed.json",
    ]);
    assert.match(malformed.reason, /could not be read/iu);
  });
});
