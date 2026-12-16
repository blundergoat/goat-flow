/**
 * Run public installs in disposable targets to check the verified closing summary that `goat-flow install` prints.
 *
 * - Removed or renamed managed playbooks are counted, and tracked deletions come with a reminder to stage them.
 * - Each fresh install recommends one all-groups `hooks verify` command that passes and reports each optional group it skipped.
 * - Local edits and disabled hooks exercise actual writes; the summary names replaced content and removed registrations.
 * - Runtime verification names a locally edited hook as diverged.
 * - Child-only Node filesystem failures reproduce an incomplete apply without changing production code; no verified completion is printed.
 */
import assert from "node:assert/strict";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { HOOK_VERIFICATION_CONTRACTS } from "../../src/cli/hook-verification-contracts.js";
import type { HookRuntimeBatchReport } from "../../src/cli/hooks-runtime-evidence.js";
import { getPackageVersion } from "../../src/cli/paths.js";
import { tailEvidenceEvents } from "../../src/cli/evidence/envelope.js";
import {
  assertNoEventLogGrowth,
  readEventLogOffsets,
  readRawEventLines,
  sha256File,
} from "./hook-registration-history.helpers.js";
import {
  git,
  makeTempProject,
  PROJECT_ROOT,
  recordStaleBaselineHashes,
  runCliInstaller,
  spawnSync,
} from "./setup-install.helpers.js";

// A managed hook file the tests edit to stand in for a user's local change.
const LOCAL_PATH = ".goat-flow/hooks/run-hook.mjs";
const SUMMARY = "Install verified for";
const HOOK_VERIFY_COMMAND_TIMEOUT_MS = 60_000;
// Matches the per-probe Windows replay budget in hooks-runtime-evidence.ts.
const WINDOWS_POWERSHELL_PROBE_TIMEOUT_MS = 90_000;
const WINDOWS_POWERSHELL_REPLAY_AGENTS: ReadonlySet<string> = new Set([
  "codex",
  "copilot",
]);

type HookVerificationScenario = keyof typeof HOOK_VERIFICATION_CONTRACTS;

// Default fixtures leave timing and Gruff off where those hooks are supported.
const DEFAULT_VERIFICATION = {
  claude: {
    pass: 11,
    skippedGroups: [
      { scenarioGroup: "gruff-hook", reasonCode: "hook-disabled" },
      { scenarioGroup: "timing-hook", reasonCode: "hook-disabled" },
    ],
  },
  codex: {
    pass: 11,
    skippedGroups: [
      { scenarioGroup: "gruff-hook", reasonCode: "hook-disabled" },
      { scenarioGroup: "timing-hook", reasonCode: "hook-disabled" },
    ],
  },
  antigravity: {
    pass: 11,
    skippedGroups: [
      { scenarioGroup: "gruff-hook", reasonCode: "hook-disabled" },
      { scenarioGroup: "timing-hook", reasonCode: "hook-disabled" },
    ],
  },
  copilot: {
    pass: 9,
    skippedGroups: [
      { scenarioGroup: "post-turn-hook", reasonCode: "agent-hook-unsupported" },
      { scenarioGroup: "gruff-hook", reasonCode: "hook-disabled" },
      { scenarioGroup: "timing-hook", reasonCode: "agent-hook-unsupported" },
    ],
  },
};

let codexFixturePath: string | undefined;

/** Budget one verify command: a fixed minute, plus the Windows PowerShell replay budget per required scenario for Codex and Copilot. */
function hookVerificationTimeoutMs(
  agent: string,
  scenario: HookVerificationScenario | "all",
): number {
  if (
    process.platform !== "win32" ||
    !WINDOWS_POWERSHELL_REPLAY_AGENTS.has(agent)
  ) {
    return HOOK_VERIFY_COMMAND_TIMEOUT_MS;
  }
  const scenarioCount =
    scenario === "all"
      ? Object.values(HOOK_VERIFICATION_CONTRACTS).reduce(
          (count, contract) => count + contract.requiredScenarioIds.length,
          0,
        )
      : HOOK_VERIFICATION_CONTRACTS[scenario].requiredScenarioIds.length;
  return (
    HOOK_VERIFY_COMMAND_TIMEOUT_MS +
    scenarioCount * WINDOWS_POWERSHELL_PROBE_TIMEOUT_MS
  );
}

/** Build one real Codex install, then copy files and permissions into independent temporary targets. */
function installedCodexProject(): string {
  if (codexFixturePath === undefined) {
    const fixturePath = makeTempProject();
    const initial = runCliInstaller(fixturePath, "--agent", "codex");
    assert.equal(initial.status, 0, initial.stderr || initial.stdout);
    codexFixturePath = fixturePath;
  }
  const projectPath = makeTempProject();
  const directories: Array<{ path: string; mode: number }> = [];
  cpSync(codexFixturePath, projectPath, {
    recursive: true,
    errorOnExist: true,
    force: false,
    // Reads directory modes so copied fixtures retain private permissions.
    filter(source, destination) {
      const stats = lstatSync(source);
      if (stats.isDirectory()) {
        directories.push({ path: destination, mode: stats.mode & 0o777 });
      }
      return true;
    },
  });
  for (const { path, mode } of directories) chmodSync(path, mode);
  return projectPath;
}

/**
 * Run hooks verify from this checkout for one agent and group; the printed command pins the npm release, which a checkout cannot run.
 * Spawns a Node subprocess whose hook probes run inside the fixture and record their verification events there.
 *
 * @param projectPath - installed fixture whose hooks are verified
 * @param agent - agent whose configured hooks run
 * @param scenario - one scenario group, or `all`
 * @param extraArgs - further CLI flags, such as `--format json`
 * @returns the spawned CLI result
 */
function runHooksVerify(
  projectPath: string,
  agent: string,
  scenario: HookVerificationScenario | "all",
  ...extraArgs: string[]
) {
  return spawnSync(
    "node",
    [
      "--import",
      "tsx",
      join(PROJECT_ROOT, "src/cli/cli.ts"),
      "hooks",
      "verify",
      projectPath,
      "--agent",
      agent,
      "--trusted-target",
      "--scenario",
      scenario,
      ...extraArgs,
    ],
    {
      cwd: PROJECT_ROOT,
      encoding: "utf-8",
      timeout: hookVerificationTimeoutMs(agent, scenario),
    },
  );
}

/**
 * Read the scenario each `hooks verify` line of one closing summary recommends.
 *
 * @param output - install stdout holding the closing summary
 * @returns recommended scenario values in printed order; empty when no verify line is printed
 */
function recommendedScenarios(output: string): string[] {
  const closing = output.slice(output.indexOf(SUMMARY));
  return [
    ...closing.matchAll(
      / hooks verify .* --trusted-target --scenario (\S+)$/gmu,
    ),
  ].map((match) => match[1] ?? "");
}

/**
 * Writes two renamed playbooks and an older release's Codex install record under root, so the next install deletes both.
 * Invariant: the recorded hashes match the written bytes, so install treats both copies as unedited.
 *
 * @param root - disposable project that receives the files and the record
 * @returns the two playbook paths install will remove
 */
function seedRetiredPlaybooks(root: string): string[] {
  const retired = ["writing-for-agents.md", "writing-style.md"].map(
    (name) => `.goat-flow/skill-docs/playbooks/${name}`,
  );
  const bytes = "Retired managed playbook fixture\n";
  for (const path of retired) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), bytes);
  }
  const state = join(root, ".goat-flow/state/install/codex.json");
  mkdirSync(dirname(state), { recursive: true });
  writeFileSync(
    state,
    JSON.stringify(
      {
        schemaVersion: "goat-flow.install-state.v1",
        agent: "codex",
        goatFlowVersion: "1.16.0",
        files: retired.map((path) => ({
          path,
          expectedSha256: createHash("sha256").update(bytes).digest("hex"),
        })),
      },
      null,
      2,
    ) + "\n",
  );
  return retired;
}

describe("verified install summary", () => {
  // A retained legacy baseline puts both renamed paths in the admitted preview before installer cleanup removes them.
  it("counts renamed managed playbook removals in the public closing summary", () => {
    const root = makeTempProject();
    const retired = seedRetiredPlaybooks(root);
    const install = runCliInstaller(root, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.ok(retired.every((path) => !existsSync(join(root, path))));
    const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
    assert.match(closing, /Files changed: .*2 removed;/u);
    // Outside Git nothing is tracked, so the staging notice stays silent.
    assert.doesNotMatch(closing, /Tracked files removed/u);
  });

  // Setup never looks for optional scanners, so the summary says it is complete without them and names the installed guide.
  it("points to the optional tools guide once after a verified install", () => {
    const root = makeTempProject();
    const install = runCliInstaller(root, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
    const pointers = closing
      .split("\n")
      .filter((line) => line.includes("Optional tools"));
    assert.equal(pointers.length, 1, closing);
    assert.match(pointers[0] ?? "", /goat-flow works without them/u);
    assert.match(pointers[0] ?? "", /did not check or change/u);
    assert.ok(
      pointers[0]?.includes(".goat-flow/skill-docs/playbooks/README.md"),
      closing,
    );
    assert.match(
      readFileSync(
        join(root, ".goat-flow/skill-docs/playbooks/README.md"),
        "utf-8",
      ),
      /^## Optional tools$/mu,
    );
  });

  // Commits the same playbooks in a fresh Git project; a `git ls-files` gate fails on deletions nobody staged.
  it("lists tracked files the install removed and says to stage the deletions", () => {
    const root = makeTempProject();
    git(root, ["init", "--initial-branch", "fixture"]);
    const retired = seedRetiredPlaybooks(root);
    git(root, ["add", "--", ...retired]);
    git(root, ["commit", "--message", "fixture playbooks"]);
    const install = runCliInstaller(root, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
    assert.match(
      closing,
      /^Tracked files removed \(stage the deletions before you commit\):$/mu,
    );
    const lines = closing.split("\n");
    assert.deepEqual(
      retired.filter((path) => !lines.includes(`  ${path}`)),
      [],
      closing,
    );
  });

  // Makes two installed files executable in a copied Codex project; reinstall writes them back as data files with the same bytes.
  it(
    "reports files whose mode changed while their content did not",
    { skip: process.platform === "win32" ? "POSIX file modes" : false },
    () => {
      const projectPath = installedCodexProject();
      const paths = [
        ".agents/skills/goat/SKILL.md",
        ".goat-flow/hooks/hook-policy-state.cjs",
      ];
      for (const path of paths) chmodSync(join(projectPath, path), 0o755);
      const install = runCliInstaller(projectPath, "--agent", "codex");
      assert.equal(install.status, 0, install.stderr || install.stdout);
      const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
      assert.match(closing, /^File modes changed \(content unchanged\):$/mu);
      const lines = closing.split("\n");
      assert.deepEqual(
        paths.filter((path) => !lines.includes(`  ${path}: 755 -> 644`)),
        [],
        closing,
      );
    },
  );

  // Each fresh install advertises one command that reports exactly why any optional group was skipped.
  for (const [agent, expected] of Object.entries(DEFAULT_VERIFICATION)) {
    it(`runs the recommended all-groups check for a fresh ${agent} install`, () => {
      const projectPath = makeTempProject();
      git(projectPath, ["init", "--initial-branch", "fixture"]);
      const install = runCliInstaller(projectPath, "--agent", agent);
      assert.equal(install.status, 0, install.stderr || install.stdout);
      assert.deepEqual(recommendedScenarios(install.stdout), ["all"]);
      // Both policy hooks start enabled, so a fresh install prints no disabled-policy warning.
      assert.doesNotMatch(install.stdout, /requires both policy hooks/u);

      const verify = runHooksVerify(
        projectPath,
        agent,
        "all",
        "--format",
        "json",
      );
      assert.equal(verify.status, 0, verify.stderr || verify.stdout);
      const report = JSON.parse(verify.stdout) as HookRuntimeBatchReport;
      assert.equal(report.status, "pass");
      assert.equal(report.summary.pass, expected.pass);
      assert.deepEqual(report.skippedGroups, expected.skippedGroups);
    });
  }

  // Writes a fresh Git project, turns the opt-in Gruff hook on, reinstalls and spawns the single recommended all-groups run.
  it("passes the recommended batch with Gruff enabled and timing disabled", () => {
    const projectPath = makeTempProject();
    git(projectPath, ["init", "--initial-branch", "fixture"]);
    const install = runCliInstaller(projectPath, "--agent", "claude");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const configPath = join(projectPath, ".goat-flow/config.yaml");
    writeFileSync(
      configPath,
      readFileSync(configPath, "utf-8").replace(
        /gruff-code-quality:\n(\s*)enabled: false/u,
        "gruff-code-quality:\n$1enabled: true",
      ),
    );
    const reinstall = runCliInstaller(projectPath, "--agent", "claude");
    assert.equal(reinstall.status, 0, reinstall.stderr || reinstall.stdout);
    assert.deepEqual(recommendedScenarios(reinstall.stdout), ["all"]);
    const verifyAll = runHooksVerify(
      projectPath,
      "claude",
      "all",
      "--format",
      "json",
    );
    assert.equal(verifyAll.status, 0, verifyAll.stderr || verifyAll.stdout);
    const report = JSON.parse(verifyAll.stdout) as HookRuntimeBatchReport;
    assert.equal(report.summary.pass, 14);
    assert.deepEqual(report.skippedGroups, [
      { scenarioGroup: "timing-hook", reasonCode: "hook-disabled" },
    ]);
  });

  // Installs Codex into a fresh Git project (the post-turn hook registers only there), edits that hook and spawns hooks verify.
  it("names a locally edited hook as diverged in runtime verification", () => {
    const projectPath = makeTempProject();
    git(projectPath, ["init", "--initial-branch", "fixture"]);
    const install = runCliInstaller(projectPath, "--agent", "codex");
    assert.equal(install.status, 0, install.stderr || install.stdout);
    const hookPath = join(projectPath, ".goat-flow/hooks/post-turn-safety.mjs");
    writeFileSync(
      hookPath,
      `${readFileSync(hookPath, "utf-8")}\n// local edit\n`,
    );
    const verify = runHooksVerify(
      projectPath,
      "codex",
      "post-turn-hook",
      "--format",
      "json",
    );
    assert.equal(verify.status, 1, verify.stderr || verify.stdout);
    const report = JSON.parse(verify.stdout) as {
      scenarios: Array<{ reasonCode: string }>;
    };
    assert.deepEqual(
      [...new Set(report.scenarios.map((scenario) => scenario.reasonCode))],
      ["installed-content-diverged"],
    );
  });

  it("names replaced local content and disabled registration removals after verification", () => {
    const projectPath = join(makeTempProject(), "project with spaces");
    mkdirSync(projectPath);
    git(projectPath, ["init", "--initial-branch", "fixture"]);
    const initial = runCliInstaller(projectPath, "--agent", "claude");
    assert.equal(initial.status, 0, initial.stderr || initial.stdout);
    const expectedBytes = readFileSync(join(projectPath, LOCAL_PATH), "utf-8");
    writeFileSync(
      join(projectPath, LOCAL_PATH),
      `${expectedBytes}\n// local edit\n`,
    );
    recordStaleBaselineHashes(projectPath, "claude", [LOCAL_PATH]);
    const configPath = join(projectPath, ".goat-flow/config.yaml");
    writeFileSync(
      configPath,
      readFileSync(configPath, "utf-8")
        .replace(
          /post-turn-safety:\n(\s*)enabled: true/u,
          "post-turn-safety:\n$1enabled: false",
        )
        .replace(
          /deny-dangerous:\n(\s*)enabled: true/u,
          "deny-dangerous:\n$1enabled: false",
        ),
    );
    const settingsPath = join(projectPath, ".claude/settings.json");
    const settings = JSON.parse(readFileSync(settingsPath, "utf-8"));
    assert.match(JSON.stringify(settings.hooks), /post-turn-safety\.mjs/u);
    settings.userMarker = "keep";
    writeFileSync(settingsPath, `${JSON.stringify(settings, null, 2)}\n`);

    const install = runCliInstaller(
      projectPath,
      "--agent",
      "claude",
      "--force-managed",
    );
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.equal(
      readFileSync(join(projectPath, LOCAL_PATH), "utf-8"),
      expectedBytes,
    );
    assert.match(
      readFileSync(configPath, "utf-8"),
      /post-turn-safety:\n\s*enabled: false/u,
    );
    const finalSettings = readFileSync(settingsPath, "utf-8");
    assert.equal(JSON.parse(finalSettings).userMarker, "keep");
    assert.doesNotMatch(finalSettings, /post-turn-safety\.mjs/u);
    assert.match(finalSettings, /deny-dangerous\.mjs/u);
    assert.match(install.stdout, /Install verified for claude/u);
    const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
    assert.ok(
      closing.includes(`Replaced local content: ${LOCAL_PATH}`),
      closing,
    );
    assert.match(closing, /claude\/post-turn-safety removed \(disabled\)/u);
    assert.doesNotMatch(closing, /claude\/deny-dangerous removed/u);
    assert.ok(
      install.stdout.indexOf(SUMMARY) > install.stdout.indexOf("HELPER DONE:"),
    );
    const pinned = `npx @blundergoat/goat-flow@${getPackageVersion()}`;
    const quotedTarget = `'${projectPath.replace(/\\/gu, "/")}'`;
    assert.ok(
      closing.includes(`${pinned} audit ${quotedTarget} --agent claude`),
      closing,
    );
    assert.ok(
      closing.includes(`${pinned} stats ${quotedTarget} --check`),
      closing,
    );
    // The all-groups command includes the disabled post-turn group in its skip report.
    assert.ok(
      closing.includes(
        `${pinned} hooks verify ${quotedTarget} --agent claude --trusted-target --scenario all`,
      ),
      closing,
    );
    assert.doesNotMatch(closing, /--scenario (?:deny-hook|post-turn-hook)\b/u);
    // deny-dangerous was disabled above, so the summary explains why that all-groups command will fail.
    assert.match(
      closing,
      /The all-groups check requires both policy hooks, so it fails while deny-dangerous is disabled\./u,
    );
    assert.match(closing, /audit and runtime checks have not run/u);
    assert.doesNotMatch(install.stdout, /hooks sync/u);
  });

  it("preserves local content and does not report force authority as a replacement", () => {
    const projectPath = installedCodexProject();
    const localBytes = `${readFileSync(join(projectPath, LOCAL_PATH), "utf-8")}\n// preserved local edit\n`;
    writeFileSync(join(projectPath, LOCAL_PATH), localBytes);
    const install = runCliInstaller(
      projectPath,
      "--agent",
      "codex",
      "--force-managed",
    );
    assert.equal(install.status, 0, install.stderr || install.stdout);
    assert.equal(
      readFileSync(join(projectPath, LOCAL_PATH), "utf-8"),
      localBytes,
    );
    assert.match(install.stdout, /Install verified for codex/u);
    const closing = install.stdout.slice(install.stdout.indexOf(SUMMARY));
    assert.match(closing, /1 local change\(s\) preserved/u);
    assert.doesNotMatch(closing, /Replaced local content:/u);
    assert.doesNotMatch(closing, /codex\/.* removed/u);
  });

  // Each wrapper changes only the child process; real install and verification retain ownership of the outcome.
  for (const failure of ["exit", "signal", "mismatch", "receipt"] as const) {
    it(
      `does not print verified completion after ${failure} failure`,
      {},
      () => {
        const projectPath = installedCodexProject();
        const statePath = join(
          projectPath,
          ".goat-flow/state/install/managed.json",
        );
        // Changed baseline history makes post-write corruption blocking rather than an intentionally preserved local edit.
        if (failure === "mismatch")
          recordStaleBaselineHashes(projectPath, "codex", [LOCAL_PATH]);
        // A healthy repeat install skips identical state bytes; missing selected history requires receipt publication.
        if (failure === "receipt") {
          const state = JSON.parse(readFileSync(statePath, "utf-8"));
          state.receipts = state.receipts.filter(
            (receipt: { agent: string }) => receipt.agent !== "codex",
          );
          writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
        }
        const oldState = readFileSync(statePath, "utf-8");
        const binaryDirectory = join(makeTempProject(), "bin");
        mkdirSync(binaryDirectory);
        const preload = join(binaryDirectory, "failure.cjs");
        writeFileSync(
          preload,
          `const fs = require("node:fs");
const failure = ${JSON.stringify(failure)};
const copy = fs.copyFileSync;
const rename = fs.renameSync;
fs.copyFileSync = (...args) => {
  if (failure === "exit") process.exit(71);
  if (failure === "signal") process.kill(process.pid, "SIGTERM");
  return copy(...args);
};
fs.renameSync = (source, destination) => {
  if (failure === "receipt" && destination === ${JSON.stringify(statePath)}) throw new Error("injected receipt failure");
  const result = rename(source, destination);
  if (failure === "mismatch" && destination === ${JSON.stringify(join(projectPath, LOCAL_PATH))}) fs.appendFileSync(destination, "\\n// interrupted bytes\\n");
  return result;
};
require("node:module").syncBuiltinESMExports();\n`,
        );
        const install = spawnSync(
          "node",
          [
            "--import",
            "tsx",
            join(PROJECT_ROOT, "src/cli/cli.ts"),
            "install",
            projectPath,
            "--agent",
            "codex",
          ],
          {
            cwd: PROJECT_ROOT,
            encoding: "utf-8",
            timeout: 30_000,
            env: {
              ...process.env,
              NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${JSON.stringify(preload)}`,
            },
          },
        );
        if (failure === "signal") {
          assert.notEqual(install.status, 0);
          if (process.platform !== "win32")
            assert.equal(install.signal, "SIGTERM");
        } else
          assert.equal(
            install.status,
            failure === "exit" ? 71 : 1,
            install.stderr || install.stdout,
          );
        assert.doesNotMatch(
          install.stdout,
          /Install verified for|Next steps:|Remaining review:|Optional tools/u,
        );
        assert.equal(readFileSync(statePath, "utf-8"), oldState);
        const expectedError = {
          exit: /.+/u,
          signal: /terminated by signal SIGTERM/u,
          mismatch: /do not match their templates/u,
          receipt: /install state was not recorded/u,
        }[failure];
        if (failure !== "exit" && failure !== "signal")
          assert.match(install.stderr, expectedError);
      },
    );
  }

  /**
   * Fixture purpose: confirm fresh installs and peer policy protection each emit one cli
   * `hook.registration` event with accurate before/after digests while `--dry-run` emits zero.
   *
   * Side effects: creates disposable Git projects, writes edited `.claude/settings.json` fixtures,
   * and spawns real CLI installs.
   */
  it("records one hook.registration event for fresh install and peer policy protection, and zero on dry-run", () => {
    const freshProject = makeTempProject();
    git(freshProject, ["init", "--initial-branch", "fixture"]);
    const offsetsBeforeDryRun = readEventLogOffsets(freshProject);
    const dryRun = runCliInstaller(
      freshProject,
      "--agent",
      "codex",
      "--dry-run",
    );
    assert.equal(dryRun.status, 0, dryRun.stderr || dryRun.stdout);
    assertNoEventLogGrowth(
      freshProject,
      offsetsBeforeDryRun,
      "install dry-run",
    );

    const rawBeforeFresh = readRawEventLines(freshProject);
    const freshInstall = runCliInstaller(freshProject, "--agent", "codex");
    assert.equal(
      freshInstall.status,
      0,
      freshInstall.stderr || freshInstall.stdout,
    );
    const rawAfterFresh = readRawEventLines(freshProject);
    assert.equal(
      rawAfterFresh.length,
      rawBeforeFresh.length + 1,
      "fresh install must append exactly one raw event log line",
    );
    const freshEvents = tailEvidenceEvents(
      freshProject,
      20,
      "hook.registration",
    );
    assert.equal(freshEvents.length, 1);
    const freshEvent = freshEvents[0];
    assert.deepEqual(JSON.parse(rawAfterFresh.at(-1) ?? "{}"), freshEvent);
    assert.equal(freshEvent?.actor, "cli");
    assert.equal(freshEvent?.producer, "hook-registration");
    assert.equal(freshEvent?.payload?.entry_point, "install-cli");
    assert.equal(freshEvent?.payload?.action, "install");
    assert.equal(freshEvent?.payload?.outcome, "changed");
    const freshFiles = freshEvent?.payload?.files as Array<
      Record<string, unknown>
    >;
    assert.equal(freshFiles.length, 1);
    assert.equal(freshFiles[0]?.path, ".codex/hooks.json");
    assert.equal(freshFiles[0]?.before_state, "missing");
    assert.equal(freshFiles[0]?.after_state, "present");
    assert.equal(freshFiles[0]?.before_sha256, null);
    assert.equal(
      freshFiles[0]?.after_sha256,
      sha256File(join(freshProject, ".codex/hooks.json")),
    );
    assert.equal(freshFiles[0]?.write_status, "written");
    const addedHookIds = (
      freshFiles[0]?.changes as Array<{ hook_id: string; change: string }>
    )
      .filter((entry) => entry.change === "added")
      .map((entry) => entry.hook_id);
    assert.ok(addedHookIds.includes("deny-dangerous"));
    assert.ok(addedHookIds.includes("deny-git-mutations"));

    // Peer policy protection: an enrolled Claude config missing deny-git-mutations is repaired under the Codex install event.
    const peerProject = makeTempProject();
    git(peerProject, ["init", "--initial-branch", "fixture"]);
    const claudeInstall = runCliInstaller(peerProject, "--agent", "claude");
    assert.equal(
      claudeInstall.status,
      0,
      claudeInstall.stderr || claudeInstall.stdout,
    );
    const claudeSettingsPath = join(peerProject, ".claude/settings.json");
    const claudeSettings = JSON.parse(
      readFileSync(claudeSettingsPath, "utf-8"),
    ) as {
      hooks: { PreToolUse: Array<{ hooks?: Array<{ command?: string }> }> };
    };
    claudeSettings.hooks.PreToolUse = claudeSettings.hooks.PreToolUse.filter(
      (group) =>
        !(group.hooks ?? []).some((row) =>
          JSON.stringify(row).includes("deny-git-mutations"),
        ),
    );
    writeFileSync(
      claudeSettingsPath,
      `${JSON.stringify(claudeSettings, null, 2)}\n`,
    );
    const claudeBeforeSha = sha256File(claudeSettingsPath);
    const rawBeforePeer = readRawEventLines(peerProject);
    const beforePeerCount = tailEvidenceEvents(
      peerProject,
      20,
      "hook.registration",
    ).length;

    const codexPeerInstall = runCliInstaller(peerProject, "--agent", "codex");
    assert.equal(
      codexPeerInstall.status,
      0,
      codexPeerInstall.stderr || codexPeerInstall.stdout,
    );
    const rawAfterPeer = readRawEventLines(peerProject);
    assert.equal(
      rawAfterPeer.length,
      rawBeforePeer.length + 1,
      "peer install must append exactly one raw event log line",
    );
    assert.deepEqual(
      rawAfterPeer.slice(0, rawBeforePeer.length),
      rawBeforePeer,
      "peer install must keep prior raw event log lines intact",
    );
    const peerEvents = tailEvidenceEvents(peerProject, 20, "hook.registration");
    assert.equal(peerEvents.length, beforePeerCount + 1);
    const peerEvent = peerEvents.at(-1);
    assert.deepEqual(JSON.parse(rawAfterPeer.at(-1) ?? "{}"), peerEvent);
    assert.equal(peerEvent?.actor, "cli");
    assert.equal(peerEvent?.payload?.action, "install");
    assert.equal(peerEvent?.payload?.outcome, "changed");
    const peerFiles = peerEvent?.payload?.files as Array<
      Record<string, unknown>
    >;
    const claudeRow = peerFiles.find(
      (file) => file.path === ".claude/settings.json",
    );
    const codexRow = peerFiles.find(
      (file) => file.path === ".codex/hooks.json",
    );
    assert.ok(
      claudeRow,
      "peer Claude settings must be tracked in install event",
    );
    assert.ok(
      codexRow,
      "selected Codex hooks.json must be tracked in install event",
    );
    assert.equal(claudeRow.write_status, "written");
    assert.equal(claudeRow.before_sha256, claudeBeforeSha);
    assert.equal(claudeRow.after_sha256, sha256File(claudeSettingsPath));
    assert.ok(
      (claudeRow.changes as Array<{ hook_id: string; change: string }>).some(
        (change) =>
          change.hook_id === "deny-git-mutations" && change.change === "added",
      ),
    );
    assert.equal(codexRow.before_state, "missing");
    assert.equal(codexRow.after_state, "present");
    assert.equal(codexRow.write_status, "written");
  });
});
