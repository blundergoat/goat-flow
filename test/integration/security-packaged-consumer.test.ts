/**
 * Checks the security playbooks and the optional tools guide on fresh install and reinstall from the npm package.
 * The CLI cases cover skipping both scanners, keeping an unsupported version and previewing both Gitleaks modes without Gitleaks.
 * Where the sandbox is available, they also follow Semgrep leads through review, saving and comparison.
 *
 * Every command runs from an installed tarball, so a file missing from the package fails here even when the checkout still has it.
 * The scanner is a shell stand-in. `npm run build` must run first, because the tarball ships `dist`.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";

import { commitHistoryProbe } from "../helpers/security-fake-gitleaks.js";
import {
  installFakeSemgrep,
  makePrivateFolder,
  makeScanTarget,
  sandboxSkipReason,
  semgrepDocument,
  semgrepFinding,
} from "../helpers/security-fake-scanner.js";
import {
  assertInstalledSecurityGuidance,
  installPackedCandidate,
  runPackageNpm,
  SECURITY_PLAYBOOKS,
} from "./packaged-hook-canary.helpers.js";

const REPOSITORY_ROOT = resolve(import.meta.dirname, "..", "..");
// This guide is for workflow files, so the index links it and goat-security does not.
const WORKFLOW_GUIDE = ".goat-flow/skill-docs/playbooks/actionlint.md";
const PLAYBOOK_INDEX_PATH = ".goat-flow/skill-docs/playbooks/README.md";
const GUIDE_POINTER =
  /Optional tools in \.goat-flow\/skill-docs\/playbooks\/README\.md \(added by goat-flow install\)/u;
const sandboxSkip = sandboxSkipReason();
// Discovery checks platform support before looking for a scanner on PATH.
const emptyPathState =
  process.platform === "linux" ? "unavailable" : "unsupported";
const temporary = makePrivateFolder("runtime");
const folders: string[] = [temporary];
let packageConsumer = "";
let packedCli = "";
let packedPackageRoot = "";

/** Register a disposable folder so the suite removes it even when its case fails. */
function disposable(folder: string): string {
  folders.push(folder);
  return folder;
}

/**
 * Each call starts the packaged CLI in the disposable consumer project, with temporary files and caches under the test directory.
 * An empty searchPath inherits the host's PATH. Pass an empty directory to keep locally installed scanners out of discovery.
 */
function packed(args: string[], searchPath = "", input = "") {
  return spawnSync(process.execPath, [packedCli, ...args], {
    cwd: packageConsumer,
    encoding: "utf8",
    input,
    timeout: 120_000,
    env: {
      HOME: process.env.HOME,
      PATH: searchPath || process.env.PATH,
      TMPDIR: temporary,
      XDG_CACHE_HOME: temporary,
    },
  });
}

/**
 * Run the packaged Claude installer in the disposable project and require success.
 * Calling it again exercises reinstalling the same package version.
 *
 * @param target - project folder for a fresh install or reinstall
 * @returns the installer's printed output
 */
function installInto(target: string): string {
  const result = packed(["install", target, "--agent", "claude"]);
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

/** Read the installed index's Optional tools section, which every missing-scanner message names. */
function optionalToolsGuide(target: string): string {
  const index = readFileSync(join(target, PLAYBOOK_INDEX_PATH), "utf8");
  const start = index.indexOf("\n## Optional tools\n");
  assert.notEqual(
    start,
    -1,
    "the installed index has no Optional tools section",
  );
  const next = index.indexOf("\n## ", start + 1);
  return index.slice(start, next === -1 ? undefined : next);
}

/** Check the guidance a consumer can reach through the installed skill and index. */
function assertInstalledPlaybooks(target: string): void {
  assertInstalledSecurityGuidance(target, packedPackageRoot, ".claude/skills");
  const index = readFileSync(
    join(target, ".goat-flow/skill-docs/playbooks/README.md"),
    "utf8",
  );
  const skill = readFileSync(
    join(target, ".claude/skills/goat-security/SKILL.md"),
    "utf8",
  );
  for (const playbook of SECURITY_PLAYBOOKS) {
    assert.match(
      readFileSync(join(target, playbook), "utf8"),
      /## Availability Check/u,
      playbook,
    );
    assert.ok(index.includes(`](./${basename(playbook)})`), playbook);
    assert.ok(skill.includes(playbook), playbook);
  }
  assert.ok(existsSync(join(target, WORKFLOW_GUIDE)), WORKFLOW_GUIDE);
  assert.ok(index.includes(`](./${basename(WORKFLOW_GUIDE)})`), WORKFLOW_GUIDE);
}

before(() => {
  packageConsumer = disposable(makePrivateFolder("package"));
  const archives = disposable(makePrivateFolder("archive"));
  const output = runPackageNpm(REPOSITORY_ROOT, [
    "pack",
    "--json",
    "--ignore-scripts",
    "--dry-run=false",
    "--pack-destination",
    archives,
  ]);
  const [record] = JSON.parse(output);
  const installed = installPackedCandidate(packageConsumer, {
    archive: join(archives, basename(record.filename)),
    files: record.files.map((file: { path: string }) => file.path),
  });
  packedCli = installed.packedCliLaunchPath;
  packedPackageRoot = installed.packedPackageRoot;
});

after(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

describe("packaged security tools", () => {
  it("installs every security playbook linked by goat-security and the index", () => {
    const target = disposable(makeScanTarget());
    installInto(target);
    assertInstalledPlaybooks(target);
    // The rules stay in the package, because a scanned project must not be able to edit them.
    assert.equal(existsSync(join(target, "workflow", "security")), false);
  });

  it("points a fresh install to the guide and lets the user skip both scanners", () => {
    const target = disposable(makeScanTarget());
    const installed = installInto(target);
    assert.match(installed, /Optional tools: goat-flow works without them/u);
    const guide = optionalToolsGuide(target);
    // A supported scanner still cannot run without the sandbox, so the install check has to name both.
    assert.match(guide, /`state` is `available` and the sandbox is `present`/u);
    const emptyBinDir = disposable(makePrivateFolder("empty"));
    const tools = packed(["security", "tools", target], emptyBinDir);
    assert.equal(tools.status, 0, tools.stderr);
    const { scanners } = JSON.parse(tools.stdout);
    // The index links the actionlint guide. Only Semgrep and Gitleaks belong in the output of `security tools`.
    assert.deepEqual(
      scanners.map((scanner: { name: string }) => scanner.name),
      ["semgrep", "gitleaks"],
    );
    for (const scanner of scanners) {
      assert.equal(scanner.state, emptyPathState, scanner.name);
      if (process.platform === "linux")
        assert.match(scanner.problems.join(" "), GUIDE_POINTER, scanner.name);
      assert.ok(
        guide.includes(`\`${scanner.supportedVersions}\``),
        scanner.name,
      );
    }
    const preview = packed(
      [
        "security",
        "preview",
        target,
        "--scanner",
        "gitleaks",
        "--scope",
        "src",
      ],
      emptyBinDir,
    );
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(
      JSON.parse(preview.stdout).decision.execution,
      "execution-withheld",
    );
    // Skipping must never turn into a request to register or sign in.
    assert.doesNotMatch(
      installed + tools.stdout + preview.stdout,
      /sign (?:in|up)|log ?in|create an account/iu,
    );
  });

  // The fixture writes a custom playbook, report and settings that must survive installation of the new guides.
  // On Linux the fixture also checks that the installer leaves an unsupported scanner version alone.
  it("adds the playbooks on reinstall and keeps the user's files", () => {
    const tool =
      process.platform === "linux"
        ? installFakeSemgrep(disposable(makePrivateFolder("tool")), {
            version: "2.0.0",
          })
        : null;
    const toolBytes = tool && readFileSync(tool.entryPath, "utf8");
    const target = disposable(makeScanTarget());
    installInto(target);
    const note = join(target, ".goat-flow", "logs", "security", "mine.md");
    mkdirSync(join(note, ".."), { recursive: true });
    writeFileSync(note, "user-owned report\n");
    const custom = join(target, ".goat-flow/skill-docs/playbooks/mine.md");
    writeFileSync(custom, "user-owned playbook\n");
    const config = join(target, ".goat-flow/config.yaml");
    const settings = `# Project settings\n${readFileSync(config, "utf8")}`;
    writeFileSync(config, settings);
    const recordPath = join(target, ".goat-flow/state/install/managed.json");
    const installState = JSON.parse(readFileSync(recordPath, "utf8"));
    const missingPaths = [
      ...SECURITY_PLAYBOOKS,
      WORKFLOW_GUIDE,
      PLAYBOOK_INDEX_PATH,
    ];
    // Remove the guides from the installation record and every receipt so the next install sees them as new.
    // Deleting the files alone would test repair of an existing installation.
    for (const record of [installState, ...installState.receipts]) {
      const priorFileCount = record.files.length;
      record.files = record.files.filter(
        (file: { path: string }) => !missingPaths.includes(file.path),
      );
      assert.equal(record.files.length, priorFileCount - missingPaths.length);
    }
    writeFileSync(recordPath, `${JSON.stringify(installState, null, 2)}\n`);
    for (const path of missingPaths) rmSync(join(target, path));
    installInto(target);
    assertInstalledPlaybooks(target);
    assert.equal(readFileSync(note, "utf8"), "user-owned report\n");
    assert.equal(readFileSync(custom, "utf8"), "user-owned playbook\n");
    assert.equal(readFileSync(config, "utf8"), settings);
    // Comparison inspects the note to identify its format. It must list the file under `skipped` and leave the user's text intact.
    const compared = packed(["security", "compare", target]);
    assert.equal(compared.status, 0, compared.stderr);
    const { reports, skipped, leads } = JSON.parse(compared.stdout);
    assert.deepEqual([reports, leads], [[], []]);
    assert.deepEqual(
      skipped.map((entry: { file: string }) => entry.file),
      ["mine.md"],
    );
    assert.equal(readFileSync(note, "utf8"), "user-owned report\n");
    // Reinstalling leaves the user's scanner alone. Its next use names the local version beside the packaged range.
    if (!tool) return;
    assert.equal(readFileSync(tool.entryPath, "utf8"), toolBytes);
    const guide = optionalToolsGuide(target);
    const tools = packed(["security", "tools", target], tool.binDirectory);
    assert.equal(tools.status, 0, tools.stderr);
    const [semgrep] = JSON.parse(tools.stdout).scanners;
    assert.equal(semgrep.state, "unsupported");
    const problems = semgrep.problems.join(" ");
    assert.ok(
      problems.includes(
        `Semgrep 2.0.0 is outside the supported range ${semgrep.supportedVersions}.`,
      ),
      problems,
    );
    assert.match(problems, GUIDE_POINTER);
    assert.ok(guide.includes(`\`${semgrep.supportedVersions}\``), guide);
  });

  it("explains an absent scanner and leaves the review free to continue", () => {
    const target = disposable(makeScanTarget());
    const emptyBinDir = disposable(makePrivateFolder("empty"));
    const tools = packed(["security", "tools", target], emptyBinDir);
    assert.equal(tools.status, 0, tools.stderr);
    const { scanners } = JSON.parse(tools.stdout);
    assert.deepEqual(
      scanners.map((scanner: { name: string }) => scanner.name),
      ["semgrep", "gitleaks"],
    );
    assert.equal(scanners[0].state, emptyPathState);
    const preview = packed(
      ["security", "preview", target, "--scanner", "semgrep", "--scope", "src"],
      emptyBinDir,
    );
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(
      JSON.parse(preview.stdout).decision.execution,
      "execution-withheld",
    );
  });

  it("withholds Gitleaks file and history scans without the scanner", () => {
    const target = disposable(makeScanTarget());
    commitHistoryProbe(target);
    const emptyBinDir = disposable(makePrivateFolder("empty"));
    const tools = packed(["security", "tools", target], emptyBinDir);
    assert.equal(tools.status, 0, tools.stderr);
    assert.equal(JSON.parse(tools.stdout).scanners[1].state, emptyPathState);
    /** Preview one Gitleaks mode with no scanner on PATH and return its decision. */
    const decide = (source: string[]) => {
      const preview = packed(
        ["security", "preview", target, "--scanner", "gitleaks", ...source],
        emptyBinDir,
      );
      assert.equal(preview.status, 0, preview.stderr);
      return JSON.parse(preview.stdout).decision.execution;
    };
    assert.equal(decide(["--scope", "src"]), "execution-withheld");
    assert.equal(decide(["--history"]), "execution-withheld");
  });

  // This fixture writes a source file beside the installed package to simulate a local npm install.
  it("does not vouch for rules when the package sits inside the scanned project", () => {
    const emptyBinDir = disposable(makePrivateFolder("empty"));
    writeFileSync(join(packageConsumer, "app.ts"), "export {};\n");
    const preview = packed(
      [
        "security",
        "preview",
        packageConsumer,
        "--scanner",
        "semgrep",
        "--scope",
        "app.ts",
      ],
      emptyBinDir,
    );
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(JSON.parse(preview.stdout).rules.trust, "UNVERIFIED");
  });

  it(
    "compares two approved scans after reinstalling without calling a missing lead fixed",
    { skip: sandboxSkip },
    () => {
      const target = disposable(makeScanTarget());
      installInto(target);
      const folder = join(target, ".goat-flow", "logs", "security");
      const scope = [target, "--scanner", "semgrep", "--scope", "src"];
      const scanned = "/scan/src/src/run.ts";
      const rounds: Array<[string, unknown[]]> = [
        ["first.md", [semgrepFinding(scanned)]],
        ["second.md", []],
      ];
      for (const [name, findings] of rounds) {
        const { binDirectory } = installFakeSemgrep(
          disposable(makePrivateFolder("tool")),
          { response: semgrepDocument([scanned], findings) },
        );
        const preview = packed(["security", "preview", ...scope], binDirectory);
        const { previewDigest } = JSON.parse(preview.stdout);
        const run = packed(
          ["security", "run", ...scope, "--authorize", previewDigest],
          binDirectory,
        );
        assert.equal(run.status, 0, run.stderr || run.stdout);
        const saved = packed(
          [
            "security",
            "report",
            target,
            "--input",
            "-",
            "--output",
            join(folder, name),
          ],
          binDirectory,
          run.stdout,
        );
        assert.equal(saved.status, 0, saved.stderr);
      }
      const first = readFileSync(join(folder, "first.md"), "utf8");
      installInto(target);
      assert.equal(readFileSync(join(folder, "first.md"), "utf8"), first);

      const compared = packed(["security", "compare", target]);
      assert.equal(compared.status, 0, compared.stderr);
      const { reports, leads, note } = JSON.parse(compared.stdout);
      assert.equal(reports.length, 2);
      assert.deepEqual(
        leads.map((lead: { path: string; presence: string }) => [
          lead.path,
          lead.presence,
        ]),
        [["src/run.ts", "not-reported"]],
      );
      assert.match(note, /not proof of a fix/u);
      assert.doesNotMatch(compared.stdout + first, /CANARY/u);
    },
  );

  it(
    "carries one lead from preview through review to a saved report",
    { skip: sandboxSkip },
    () => {
      const tool = installFakeSemgrep(disposable(makePrivateFolder("tool")));
      const target = disposable(makeScanTarget());
      const scope = [target, "--scanner", "semgrep", "--scope", "src"];
      const preview = packed(
        ["security", "preview", ...scope],
        tool.binDirectory,
      );
      const { previewDigest, rules } = JSON.parse(preview.stdout);
      assert.equal(rules.trust, "PACKAGED");
      const run = packed(
        ["security", "run", ...scope, "--authorize", previewDigest],
        tool.binDirectory,
      );
      assert.equal(run.status, 0, run.stderr || run.stdout);
      const reviewed = JSON.parse(run.stdout);
      assert.equal(reviewed.leads.length, 1);
      reviewed.leads[0].status = "refuted";
      reviewed.leads[0].refutation = {
        reason: "the folder name is a fixed example",
        anchor: 'src/run.ts (search: archive("example"))',
      };
      const output = join(
        target,
        ".goat-flow",
        "logs",
        "security",
        "packaged.md",
      );
      const saved = packed(
        ["security", "report", target, "--input", "-", "--output", output],
        tool.binDirectory,
        JSON.stringify(reviewed),
      );
      assert.equal(saved.status, 0, saved.stderr);
      const report = readFileSync(output, "utf8");
      assert.match(report, /## Refuted leads/u);
      assert.match(report, /the folder name is a fixed example/u);
      assert.doesNotMatch(report + run.stdout + run.stderr, /CANARY/u);
    },
  );
});
