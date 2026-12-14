/**
 * Compare reported and persisted hook outcomes between the CLI (`goat-flow hooks`)
 * and dashboard HTTP API (`/api/hooks`) on equivalent disposable projects.
 *
 * Keeps the dashboard's launch project unselected as an isolation control and
 * verifies intentional consent-transport differences explicitly alongside shared
 * state convergence.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  assert,
  AUDIT_VERSION,
  before,
  DASHBOARD_PROJECT_PATH,
  describe,
  expectRecord,
  fetchJson,
  it,
  join,
  mkdtemp,
  PROJECT_PATH,
  rm,
  tmpdir,
  writeProjectFile,
} from "./dashboard-server.helpers.js";
import { readHookEnabled } from "../../src/cli/config/writer.js";
import { tailEvidenceEvents } from "../../src/cli/evidence/envelope.js";
import {
  syncHookStates,
  type HookState,
} from "../../src/cli/server/hook-registrar.js";
import { assertRepeatSyncAppendedOneUnchangedEvent } from "./hook-registration-history.helpers.js";

const GRUFF_HOOK_ID = "gruff-code-quality";
const SHARED_POLICY_MODULE =
  ".goat-flow/hooks/deny-dangerous/patterns-shell.mjs";
const CONTROL_SERVER_STATE_PATHS = new Set([
  ".goat-flow/dashboard-state.json",
  ".goat-flow/dashboard-projects.json",
]);

/** Normalized per-agent view used to compare CLI and dashboard hook responses across separate project roots. */
interface NormalizedAgentHookState {
  supported: boolean;
  installed: boolean;
  isRegistered: boolean;
  effectiveStatus: string;
  effectiveStateLabel: string;
  drift: string | undefined;
  registrationIssue: string | null;
  installationIssue: string | null;
}

/** Normalized per-hook summary independent of target directory spelling. */
interface NormalizedHookSummary {
  id: string;
  enabled: boolean;
  projectAgentIds: string[];
  agents: Record<string, NormalizedAgentHookState>;
}

/** Captured stdout, stderr, and exit code from running the public source CLI hooks command. */
interface CliHooksRun {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** Disposable CLI and dashboard project pair with shared cleanup. */
interface EquivalentTargetPair {
  cliTarget: string;
  dashboardTarget: string;
  cleanup: () => Promise<void>;
}

/**
 * Spawn a synchronous child process (`spawnSync`) running `goat-flow hooks ...` through the source CLI.
 * Side effects: executes a subprocess that reads or writes files inside the supplied disposable target
 * directory; never mutates the controlling repository checkout.
 */
function runCliHooks(args: readonly string[]): CliHooksRun {
  const result = spawnSync(
    process.execPath,
    ["--import", "tsx", "src/cli/cli.ts", "hooks", ...args],
    {
      cwd: PROJECT_PATH,
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
  };
}

/**
 * Run a CLI hooks command expected to exit 0 and return its parsed JSON payload.
 */
function runCliHooksJson(args: readonly string[]): Record<string, unknown> {
  const run = runCliHooks([...args, "--format", "json"]);
  assert.equal(
    run.status,
    0,
    `CLI hooks ${args.join(" ")} failed (exit ${run.status}): ${run.stderr || run.stdout}`,
  );
  return expectRecord(JSON.parse(run.stdout), `CLI hooks ${args.join(" ")}`);
}

/**
 * Snapshot every file in a disposable project in base64, excluding transient lock directories
 * and optional server-owned state files so byte comparisons stay exact and deterministic.
 */
function snapshotProjectFiles(
  projectPath: string,
  ignoredPaths: ReadonlySet<string> = new Set(),
): Record<string, string> {
  const files: Record<string, string> = {};

  /**
   * Recursively collect base64 file bytes under one relative directory.
   * Invariant: entries are visited in deterministic lexical order, omitting `.goat-flow/state/locks`
   * and caller-excluded server state files; returns nothing.
   */
  function visit(relativePath: string): void {
    const entries = readdirSync(join(projectPath, relativePath), {
      withFileTypes: true,
    }).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const entryPath = relativePath
        ? `${relativePath}/${entry.name}`
        : entry.name;
      if (
        entryPath === ".goat-flow/state/locks" ||
        ignoredPaths.has(entryPath)
      ) {
        continue;
      }
      if (entry.isDirectory()) {
        visit(entryPath);
      } else if (entry.isFile()) {
        files[entryPath] = readFileSync(join(projectPath, entryPath)).toString(
          "base64",
        );
      }
    }
  }

  visit("");
  return files;
}

/**
 * Normalize one `HookState` row for cross-target equality checks.
 * Invariant: preserves hook ID, desired enabled flag, project agent list, and every sorted agent's
 * support, registration, drift, and effective status while omitting absolute target paths.
 */
function normalizeHookState(hook: HookState): NormalizedHookSummary {
  const normalizedAgents: Record<string, NormalizedAgentHookState> = {};
  for (const agentId of Object.keys(hook.agents).sort()) {
    const state = hook.agents[agentId as keyof HookState["agents"]];
    normalizedAgents[agentId] = {
      supported: state.supported,
      installed: state.installed,
      isRegistered: state.isRegistered,
      effectiveStatus: state.effectiveState.status,
      effectiveStateLabel: state.effectiveStateLabel,
      drift: state.drift,
      registrationIssue: state.registrationIssue,
      installationIssue: state.installationIssue,
    };
  }
  return {
    id: hook.id,
    enabled: hook.enabled,
    projectAgentIds: [...hook.projectAgentIds],
    agents: normalizedAgents,
  };
}

/**
 * Normalize every hook row returned by CLI or dashboard list/sync responses.
 */
function normalizeHookList(
  hooks: readonly HookState[],
): NormalizedHookSummary[] {
  return hooks.map(normalizeHookState);
}

/**
 * Normalize install-state JSON for cross-target comparison.
 * Invariant: strips volatile timestamps while preserving `schemaVersion` and every tracked
 * file's `path`, `expectedSha256`, and `provenance` sorted by path.
 */
function normalizeManagedInstallState(rawJson: string): unknown {
  const parsed = expectRecord(JSON.parse(rawJson), "managed install state");
  const files = Array.isArray(parsed.files)
    ? parsed.files
        .map((row) => {
          const record = expectRecord(row, "managed install row");
          return {
            path: record.path,
            expectedSha256: record.expectedSha256,
            provenance: record.provenance,
          };
        })
        .sort((a, b) => String(a.path).localeCompare(String(b.path)))
    : [];
  return {
    schemaVersion: parsed.schemaVersion,
    files,
  };
}

/**
 * Seed one disposable Claude-only project and run an initial Sync so all targets start identically
 * with `gruff-code-quality` disabled by default and managed hook files present on disk.
 */
async function seedEquivalentClaudeProject(projectPath: string): Promise<void> {
  await writeProjectFile(projectPath, ".claude/settings.json", "{}\n");
  await writeProjectFile(
    projectPath,
    ".goat-flow/config.yaml",
    `version: "${AUDIT_VERSION}"\n`,
  );
  syncHookStates(projectPath);
  assert.equal(
    readHookEnabled(projectPath, GRUFF_HOOK_ID),
    undefined,
    `Expected ${GRUFF_HOOK_ID} to inherit disabled default in ${projectPath}`,
  );
}

/**
 * Create a disposable pair of equivalent Claude targets outside the dashboard launch project.
 * Side effects: creates a temporary directory on disk, writes fixture configs and synced hooks
 * for both targets, and returns a cleanup function that deletes the temporary directory.
 */
async function createEquivalentTargetPair(): Promise<EquivalentTargetPair> {
  const workspace = await mkdtemp(join(tmpdir(), "goat-flow-m04-parity-"));
  const cliTarget = join(workspace, "cli-target");
  const dashboardTarget = join(workspace, "dashboard-target");
  await seedEquivalentClaudeProject(cliTarget);
  await seedEquivalentClaudeProject(dashboardTarget);
  assert.notEqual(DASHBOARD_PROJECT_PATH, cliTarget);
  assert.notEqual(DASHBOARD_PROJECT_PATH, dashboardTarget);
  return {
    cliTarget,
    dashboardTarget,
    cleanup: () => rm(workspace, { recursive: true, force: true }),
  };
}

const CONVERGENCE_IGNORED_PATHS = new Set([".goat-flow/logs/events"]);

/**
 * Assert that CLI and dashboard targets converged on identical persisted hook files.
 * Invariant: non-event file sets match exactly (CLI and dashboard record distinct actor/operation IDs
 * in `.goat-flow/logs/events`), no uninstalled agent configs are scaffolded, managed install hashes
 * match after stripping timestamps, and every other managed file matches byte-for-byte.
 */
function assertPersistedTargetsConverge(
  cliTarget: string,
  dashboardTarget: string,
  stepLabel: string,
): void {
  const cliFiles = snapshotProjectFiles(cliTarget, CONVERGENCE_IGNORED_PATHS);
  const dashboardFiles = snapshotProjectFiles(
    dashboardTarget,
    CONVERGENCE_IGNORED_PATHS,
  );

  assert.deepEqual(
    Object.keys(cliFiles).sort(),
    Object.keys(dashboardFiles).sort(),
    `${stepLabel}: persisted file sets must match across CLI and dashboard targets`,
  );

  for (const relativePath of Object.keys(cliFiles)) {
    assert.equal(
      relativePath.startsWith(".codex/") ||
        relativePath.startsWith(".agents/") ||
        relativePath.startsWith(".github/"),
      false,
      `${stepLabel}: must not scaffold uninstalled agent surface ${relativePath}`,
    );
    if (relativePath === ".goat-flow/state/install/managed.json") {
      assert.deepEqual(
        normalizeManagedInstallState(
          Buffer.from(cliFiles[relativePath] ?? "", "base64").toString("utf8"),
        ),
        normalizeManagedInstallState(
          Buffer.from(dashboardFiles[relativePath] ?? "", "base64").toString(
            "utf8",
          ),
        ),
        `${stepLabel}: managed install hashes must match across targets`,
      );
      continue;
    }
    assert.equal(
      cliFiles[relativePath],
      dashboardFiles[relativePath],
      `${stepLabel}: persisted bytes differ at ${relativePath}`,
    );
  }
}

/**
 * Fetch fresh hook lists from both CLI and dashboard endpoints and verify they report identical rows.
 */
async function assertFreshListsMatch(
  cliTarget: string,
  dashboardTarget: string,
  stepLabel: string,
): Promise<{ cliHooks: HookState[]; dashboardHooks: HookState[] }> {
  const cliBody = runCliHooksJson(["list", cliTarget]);
  const dashboardResponse = await fetchJson(
    `/api/hooks?path=${encodeURIComponent(dashboardTarget)}`,
  );
  assert.equal(
    dashboardResponse.res.status,
    200,
    `${stepLabel}: dashboard list must return HTTP 200`,
  );
  const dashboardBody = expectRecord(
    dashboardResponse.body,
    `${stepLabel}: dashboard list`,
  );
  const cliHooks = cliBody.hooks as HookState[];
  const dashboardHooks = dashboardBody.hooks as HookState[];

  assert.ok(cliHooks.length > 0, `${stepLabel}: expected non-empty hook rows`);
  assert.deepEqual(
    normalizeHookList(cliHooks),
    normalizeHookList(dashboardHooks),
    `${stepLabel}: fresh CLI and dashboard hook lists must agree`,
  );
  return { cliHooks, dashboardHooks };
}

/**
 * Verify that the unselected dashboard launch project kept its exact managed-file bytes.
 */
function assertControlUntouched(
  controlBaseline: Record<string, string>,
  stepLabel: string,
): void {
  assert.deepEqual(
    snapshotProjectFiles(DASHBOARD_PROJECT_PATH, CONTROL_SERVER_STATE_PATHS),
    controlBaseline,
    `${stepLabel}: unselected dashboard launch project must remain unchanged`,
  );
}

/**
 * Check whether Claude settings currently register the Gruff hook script.
 */
function claudeRegistersGruffHook(projectPath: string): boolean {
  const settings = readFileSync(
    join(projectPath, ".claude/settings.json"),
    "utf8",
  );
  return settings.includes("gruff-code-quality.mjs");
}

describe("CLI and dashboard hook interface outcomes", () => {
  let controlBaseline: Record<string, string> = {};

  before(async () => {
    if (!existsSync(join(DASHBOARD_PROJECT_PATH, ".claude/settings.json"))) {
      await seedEquivalentClaudeProject(DASHBOARD_PROJECT_PATH);
    }
    controlBaseline = snapshotProjectFiles(
      DASHBOARD_PROJECT_PATH,
      CONTROL_SERVER_STATE_PATHS,
    );
    assert.ok(
      Object.keys(controlBaseline).includes(".claude/settings.json") &&
        Object.keys(controlBaseline).includes(".goat-flow/config.yaml"),
      "Control launch project must hold seeded managed hook files before operations begin",
    );
  });

  it("matches list, enable, and disable outcomes across CLI and dashboard while keeping the launch control untouched", async () => {
    const pair = await createEquivalentTargetPair();
    try {
      // List: match all hook IDs, enabled flags, and per-agent effective statuses; require Gruff disabled.
      const initial = await assertFreshListsMatch(
        pair.cliTarget,
        pair.dashboardTarget,
        "initial list",
      );
      const initialGruffCli = initial.cliHooks.find(
        (hook) => hook.id === GRUFF_HOOK_ID,
      );
      const initialGruffDashboard = initial.dashboardHooks.find(
        (hook) => hook.id === GRUFF_HOOK_ID,
      );
      assert.ok(
        initialGruffCli && initialGruffDashboard,
        `Both interfaces must expose ${GRUFF_HOOK_ID}`,
      );
      assert.equal(initialGruffCli.enabled, false);
      assert.equal(initialGruffDashboard.enabled, false);
      assert.equal(
        initialGruffCli.agents.claude.effectiveState.status,
        "disabled",
      );
      assert.equal(
        initialGruffDashboard.agents.claude.effectiveState.status,
        "disabled",
      );
      assertControlUntouched(controlBaseline, "initial list");

      // Enable: require true in both responses, saved settings, and fresh lists.
      const cliEnabledBody = runCliHooksJson([
        "enable",
        GRUFF_HOOK_ID,
        pair.cliTarget,
      ]);
      const dashboardEnabledRes = await fetchJson(
        `/api/hooks/${GRUFF_HOOK_ID}/toggle?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: JSON.stringify({ enabled: true }) },
      );
      assert.equal(dashboardEnabledRes.res.status, 200);
      const dashboardEnabledBody = expectRecord(
        dashboardEnabledRes.body,
        "dashboard enable",
      );

      // Deliberate shape difference: CLI returns { hook }; dashboard returns { hook, hooks }.
      assert.equal("hooks" in cliEnabledBody, false);
      assert.ok(Array.isArray(dashboardEnabledBody.hooks));

      const cliEnabledHook = cliEnabledBody.hook as HookState;
      const dashboardEnabledHook = dashboardEnabledBody.hook as HookState;
      assert.equal(cliEnabledHook.id, GRUFF_HOOK_ID);
      assert.equal(cliEnabledHook.enabled, true);
      assert.equal(dashboardEnabledHook.id, GRUFF_HOOK_ID);
      assert.equal(dashboardEnabledHook.enabled, true);
      assert.deepEqual(
        normalizeHookState(cliEnabledHook),
        normalizeHookState(dashboardEnabledHook),
      );
      assert.equal(readHookEnabled(pair.cliTarget, GRUFF_HOOK_ID), true);
      assert.equal(readHookEnabled(pair.dashboardTarget, GRUFF_HOOK_ID), true);
      assert.equal(claudeRegistersGruffHook(pair.cliTarget), true);
      assert.equal(claudeRegistersGruffHook(pair.dashboardTarget), true);
      assertPersistedTargetsConverge(
        pair.cliTarget,
        pair.dashboardTarget,
        "after enable",
      );

      const afterEnable = await assertFreshListsMatch(
        pair.cliTarget,
        pair.dashboardTarget,
        "list after enable",
      );
      assert.equal(
        afterEnable.cliHooks.find((hook) => hook.id === GRUFF_HOOK_ID)?.enabled,
        true,
      );
      assert.deepEqual(
        normalizeHookList(dashboardEnabledBody.hooks as HookState[]),
        normalizeHookList(afterEnable.dashboardHooks),
      );
      assertControlUntouched(controlBaseline, "after enable");

      // Disable: require false in both responses, saved settings, and fresh lists.
      const cliDisabledBody = runCliHooksJson([
        "disable",
        GRUFF_HOOK_ID,
        pair.cliTarget,
      ]);
      const dashboardDisabledRes = await fetchJson(
        `/api/hooks/${GRUFF_HOOK_ID}/toggle?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: JSON.stringify({ enabled: false }) },
      );
      assert.equal(dashboardDisabledRes.res.status, 200);
      const dashboardDisabledBody = expectRecord(
        dashboardDisabledRes.body,
        "dashboard disable",
      );

      const cliDisabledHook = cliDisabledBody.hook as HookState;
      const dashboardDisabledHook = dashboardDisabledBody.hook as HookState;
      assert.equal(cliDisabledHook.enabled, false);
      assert.equal(dashboardDisabledHook.enabled, false);
      assert.deepEqual(
        normalizeHookState(cliDisabledHook),
        normalizeHookState(dashboardDisabledHook),
      );
      assert.equal(readHookEnabled(pair.cliTarget, GRUFF_HOOK_ID), false);
      assert.equal(readHookEnabled(pair.dashboardTarget, GRUFF_HOOK_ID), false);
      assert.equal(claudeRegistersGruffHook(pair.cliTarget), false);
      assert.equal(claudeRegistersGruffHook(pair.dashboardTarget), false);
      assertPersistedTargetsConverge(
        pair.cliTarget,
        pair.dashboardTarget,
        "after disable",
      );

      const afterDisable = await assertFreshListsMatch(
        pair.cliTarget,
        pair.dashboardTarget,
        "list after disable",
      );
      assert.equal(
        afterDisable.cliHooks.find((hook) => hook.id === GRUFF_HOOK_ID)
          ?.enabled,
        false,
      );
      assertControlUntouched(controlBaseline, "after disable");
    } finally {
      await pair.cleanup();
    }
  });

  it("converges on sync from equivalent saved choices and preserves reviewed state on a second sync", async () => {
    const pair = await createEquivalentTargetPair();
    try {
      runCliHooksJson(["enable", GRUFF_HOOK_ID, pair.cliTarget]);
      const enabledRes = await fetchJson(
        `/api/hooks/${GRUFF_HOOK_ID}/toggle?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: JSON.stringify({ enabled: true }) },
      );
      assert.equal(enabledRes.res.status, 200);
      assertPersistedTargetsConverge(
        pair.cliTarget,
        pair.dashboardTarget,
        "before sync",
      );

      const cliFirstSync = runCliHooksJson(["sync", pair.cliTarget]);
      const dashboardFirstSyncRes = await fetchJson(
        `/api/hooks?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: "{}" },
      );
      assert.equal(dashboardFirstSyncRes.res.status, 200);
      const dashboardFirstSync = expectRecord(
        dashboardFirstSyncRes.body,
        "dashboard first sync",
      );
      assert.deepEqual(
        normalizeHookList(cliFirstSync.hooks as HookState[]),
        normalizeHookList(dashboardFirstSync.hooks as HookState[]),
      );
      assert.equal(
        (cliFirstSync.hooks as HookState[]).find(
          (hook) => hook.id === GRUFF_HOOK_ID,
        )?.enabled,
        true,
      );
      assertPersistedTargetsConverge(
        pair.cliTarget,
        pair.dashboardTarget,
        "after first sync",
      );
      assertControlUntouched(controlBaseline, "after first sync");

      const cliFilesBeforeRepeat = snapshotProjectFiles(pair.cliTarget);
      const dashboardFilesBeforeRepeat = snapshotProjectFiles(
        pair.dashboardTarget,
      );
      const cliEventsBeforeRepeat = tailEvidenceEvents(
        pair.cliTarget,
        50,
        "hook.registration",
      ).length;
      const dashboardEventsBeforeRepeat = tailEvidenceEvents(
        pair.dashboardTarget,
        50,
        "hook.registration",
      ).length;

      const cliSecondSync = runCliHooksJson(["sync", pair.cliTarget]);
      const dashboardSecondSyncRes = await fetchJson(
        `/api/hooks?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: "{}" },
      );
      assert.equal(dashboardSecondSyncRes.res.status, 200);
      const dashboardSecondSync = expectRecord(
        dashboardSecondSyncRes.body,
        "dashboard second sync",
      );
      assert.deepEqual(
        normalizeHookList(cliSecondSync.hooks as HookState[]),
        normalizeHookList(cliFirstSync.hooks as HookState[]),
      );
      assert.deepEqual(
        normalizeHookList(dashboardSecondSync.hooks as HookState[]),
        normalizeHookList(dashboardFirstSync.hooks as HookState[]),
      );
      assertRepeatSyncAppendedOneUnchangedEvent(
        pair.cliTarget,
        cliFilesBeforeRepeat,
        snapshotProjectFiles(pair.cliTarget),
        cliEventsBeforeRepeat,
        "Second CLI sync",
      );
      assertRepeatSyncAppendedOneUnchangedEvent(
        pair.dashboardTarget,
        dashboardFilesBeforeRepeat,
        snapshotProjectFiles(pair.dashboardTarget),
        dashboardEventsBeforeRepeat,
        "Second dashboard sync",
      );
      assertControlUntouched(controlBaseline, "after repeat sync");
    } finally {
      await pair.cleanup();
    }
  });

  // Mutates the same managed shared policy file in both targets to prove both interfaces refuse unreviewed replacement without writing target or control files.
  it("refuses unreviewed replacement on both targets while preserving files and deliberate consent differences", async () => {
    const pair = await createEquivalentTargetPair();
    try {
      for (const target of [pair.cliTarget, pair.dashboardTarget]) {
        const modulePath = join(target, SHARED_POLICY_MODULE);
        const officialBytes = readFileSync(modulePath, "utf8");
        writeFileSync(
          modulePath,
          `${officialBytes}\n// local hook customization\n`,
        );
      }
      const cliBeforeRefusal = snapshotProjectFiles(pair.cliTarget);
      const dashboardBeforeRefusal = snapshotProjectFiles(pair.dashboardTarget);

      // CLI fails closed with exit 1 and actionable stderr naming the modified path; no override flag exists.
      const cliRefusal = runCliHooks([
        "sync",
        pair.cliTarget,
        "--format",
        "json",
      ]);
      assert.equal(
        cliRefusal.status,
        1,
        `Unreviewed CLI sync must fail with exit 1; got ${cliRefusal.status}`,
      );
      assert.match(
        cliRefusal.stderr,
        /patterns-shell\.mjs/u,
        "CLI refusal must name the modified managed path",
      );
      assert.match(
        cliRefusal.stderr,
        /modified|replace|review|approval/iu,
        "CLI refusal must explain why replacement was refused",
      );
      assert.deepEqual(
        snapshotProjectFiles(pair.cliTarget),
        cliBeforeRefusal,
        "Refused CLI sync must leave target project files unchanged",
      );

      // Dashboard refuses with HTTP 409 and structured confirmation details for interactive approval.
      const dashboardRefusalRes = await fetchJson(
        `/api/hooks?path=${encodeURIComponent(pair.dashboardTarget)}`,
        { method: "POST", body: "{}" },
      );
      assert.equal(dashboardRefusalRes.res.status, 409);
      const dashboardRefusal = expectRecord(
        dashboardRefusalRes.body,
        "dashboard replacement refusal",
      );
      assert.equal(dashboardRefusal.code, "hook-replacement-required");
      assert.equal(dashboardRefusal.replacementAvailable, true);
      assert.match(
        String(dashboardRefusal.confirmationIdentity),
        /^[a-f0-9]{64}$/u,
      );
      assert.ok(
        Array.isArray(dashboardRefusal.paths) &&
          dashboardRefusal.paths.includes(SHARED_POLICY_MODULE),
        "Dashboard refusal must include the modified managed path",
      );
      assert.deepEqual(
        snapshotProjectFiles(pair.dashboardTarget),
        dashboardBeforeRefusal,
        "Refused dashboard sync must leave target project files unchanged",
      );
      assertControlUntouched(controlBaseline, "after unreviewed refusal");
    } finally {
      await pair.cleanup();
    }
  });
});
