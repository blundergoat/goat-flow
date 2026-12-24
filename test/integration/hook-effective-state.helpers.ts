/**
 * Disposable projects, registration checks and audit assertions for hook-effective-state.test.ts.
 * The suite owns cleanup so tests can inspect the same files after each CLI or registrar call.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import {
  createManagedInstallStateRow,
  writeManagedInstallStateV2,
} from "../../src/cli/managed-setup-state.js";
import { hashFile } from "../../src/cli/managed-setup-write-set.js";
import { hookSupportGateAfterLocalProof } from "../../src/cli/server/hook-runtime-proof.js";
import { getPackageVersion } from "../../src/cli/paths.js";
import { renderAuditSummary } from "../../src/cli/prompt/compose-quality-common.js";
import { runAudit } from "../../src/cli/audit/audit.js";
import {
  renderAuditJson,
  renderAuditMarkdown,
  renderAuditText,
} from "../../src/cli/audit/render.js";
import { createFS } from "../../src/cli/facts/fs.js";
import {
  buildAgentHookDescriptor,
  commandEntryReferencesSpec,
} from "../../src/cli/server/agent-hook-command.js";
import {
  readAllHookStates,
  syncHookStates,
  type HookAgentState,
  type HookState,
} from "../../src/cli/server/hook-registrar.js";
import {
  getHookSpec,
  listHookSpecs,
  type HookSpec,
} from "../../src/cli/server/hooks-registry.js";

const CODEX_ALL_FIVE_HOOK_IDS = [
  "deny-dangerous",
  "deny-git-mutations",
  "milestone-timing",
  "gruff-code-quality",
  "post-turn-safety",
] as const;

const UNRELATED_CODEX_HANDLER = "echo user-pretool-sentinel";

/** Minimal Claude settings shape used only to move or alter managed fixture entries. */
export interface ClaudeHookSettingsFixture {
  hooks: Record<
    string,
    Array<{
      matcher?: string;
      hooks?: Array<{ command?: string; args?: string[]; timeout?: number }>;
    }>
  >;
}

const disposableProjects: string[] = [];

/** Remove only the temporary filesystem trees registered by this suite. */
export function cleanupHookProjects(): void {
  // Each recorded path is a suite-owned temporary directory, never a user workspace.
  for (const disposableProjectPath of disposableProjects) {
    rmSync(disposableProjectPath, { recursive: true, force: true });
  }
}

/** Create a temporary project and register its filesystem path for suite cleanup. */
export function createDisposableProject(prefix: string): string {
  const root = mkdtempSync(join(tmpdir(), prefix));
  disposableProjects.push(root);
  return root;
}

/**
 * Create the smallest Claude project that the registrar may safely reconcile.
 * Side effects: creates and writes one disposable project removed by suite cleanup.
 */
export function createClaudeProject(): string {
  const projectPath = createDisposableProject("goat-flow-hook-state-");
  mkdirSync(join(projectPath, ".goat-flow"), { recursive: true });
  mkdirSync(join(projectPath, ".claude"), { recursive: true });
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    'version: "1.15.0"\n',
  );
  writeFileSync(join(projectPath, ".claude", "settings.json"), "{}\n");
  return projectPath;
}

/**
 * Create the smallest Codex project whose generated handlers the local host can replay.
 * Side effects: creates and writes one disposable project removed by suite cleanup.
 */
export function createCodexProject(): string {
  const projectPath = createDisposableProject("goat-flow-codex-state-");
  mkdirSync(join(projectPath, ".goat-flow"), { recursive: true });
  mkdirSync(join(projectPath, ".codex"), { recursive: true });
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    'version: "1.15.0"\n',
  );
  writeFileSync(join(projectPath, ".codex", "config.toml"), "\n");
  return projectPath;
}

/**
 * Record previous managed hook bytes for one disposable agent install.
 *
 * Filesystem side effects: writes that fixture's hash-only install-state JSON.
 * Invariant: each stored hash represents the exact fixture bytes present when this helper runs.
 */
export function recordManagedHookBaseline(
  projectPath: string,
  agentId: "claude" | "codex",
  managedPaths: readonly string[],
): void {
  const stateDirectory = join(projectPath, ".goat-flow", "state", "install");
  mkdirSync(stateDirectory, { recursive: true });
  writeFileSync(
    join(stateDirectory, `${agentId}.json`),
    `${JSON.stringify(
      {
        schemaVersion: "goat-flow.install-state.v1",
        agent: agentId,
        goatFlowVersion: "previous-test-version",
        files: managedPaths.map((managedPath) => ({
          path: managedPath,
          expectedSha256: hashFile(join(projectPath, managedPath)),
        })),
      },
      null,
      2,
    )}\n`,
  );
}

/**
 * Publish canonical v2 rows for the fixture bytes currently present on disk.
 *
 * Filesystem side effects: atomically writes managed.json inside the disposable project.
 * Invariant: retained v1 files cannot override these path-keyed hashes.
 */
export function recordCanonicalManagedHookBaseline(
  projectPath: string,
  managedPaths: readonly string[],
): void {
  writeManagedInstallStateV2(projectPath, {
    schemaVersion: "goat-flow.install-state.v2",
    files: managedPaths.map((managedPath) =>
      createManagedInstallStateRow({
        path: managedPath,
        expectedSha256: hashFile(join(projectPath, managedPath)),
        provenance: {
          kind: "verified-install",
          goatFlowVersion: "previous-test-version",
        },
      }),
    ),
    receipts: [],
  });
}

/** Return one named hook row; a missing registry hook is an immediate fixture failure. */
export function requiredHook(hooks: HookState[], hookId: string): HookState {
  const hook = hooks.find((hookState) => hookState.id === hookId);
  // A missing row means the user-facing registry no longer contains the fixture's hook.
  assert.ok(hook, `missing hook state: ${hookId}`);
  return hook;
}

/** Return Claude's state for one hook so each assertion names the visible agent surface. */
export function claudeHookState(
  projectPath: string,
  hookId: string,
): HookAgentState {
  return requiredHook(readAllHookStates(projectPath), hookId).agents.claude;
}

/** Return Codex's state for one hook so replay assertions use the host's exact registration. */
export function codexHookState(
  projectPath: string,
  hookId: string,
): HookAgentState {
  return requiredHook(readAllHookStates(projectPath), hookId).agents.codex;
}

/** Check saved Codex proof in isolation and the status users see with the actual delivery captures. */
export function assertCodexProof(
  projectPath: string,
  hookId: string,
  expected: "scenario-unverified" | "effective",
) {
  const localGate = hookSupportGateAfterLocalProof(
    projectPath,
    "codex",
    hookId,
    "scenario-unverified",
  );
  assert.equal(localGate, expected, hookId);
  assert.deepEqual(
    codexHookState(projectPath, hookId).effectiveState,
    { status: "provider-capture-earlier-build", severity: "neutral" },
    hookId,
  );
}

/**
 * Initialize an empty Git worktree so Stop fixtures have a real change boundary.
 * Side effects: spawns `git init`, which writes metadata inside the disposable project.
 */
export function initializeDisposableGitProject(projectPath: string): void {
  const gitInitialization = spawnSync("git", ["init", "--quiet"], {
    cwd: projectPath,
    encoding: "utf-8",
  });
  assert.equal(gitInitialization.status, 0, gitInitialization.stderr);
}

/**
 * Create a Codex fixture with an empty Git worktree so Stop can resolve its change boundary.
 * Writes the project settings and Git metadata inside the disposable project.
 *
 * @returns project root registered for suite cleanup
 */
export function createCodexGitProject(): string {
  const root = createCodexProject();
  initializeDisposableGitProject(root);
  return root;
}

/** Enable Gruff in the disposable config before sync writes its exact registered command. */
export function enableGruffForProject(projectPath: string): void {
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    [
      'version: "1.15.0"',
      "hooks:",
      "  gruff-code-quality:",
      "    enabled: true",
      "",
    ].join("\n"),
  );
}

/** Read the managed Claude fixture after sync so one exact registration field can be changed. */
export function readClaudeHookSettings(
  projectPath: string,
): ClaudeHookSettingsFixture {
  return JSON.parse(
    readFileSync(join(projectPath, ".claude", "settings.json"), "utf-8"),
  ) as ClaudeHookSettingsFixture;
}

/** Write one intentionally drifted Claude fixture; filesystem side effect: replaces disposable settings. */
export function writeClaudeHookSettings(
  projectPath: string,
  settings: ClaudeHookSettingsFixture,
): void {
  writeFileSync(
    join(projectPath, ".claude", "settings.json"),
    `${JSON.stringify(settings, null, 2)}\n`,
  );
}

/**
 * Spawns the CLI once per format and compares the JSON with the registrar.
 * Use a disposable project because Sync and toggles write to it on both runs.
 */
export function hookStatus(projectPath: string, ...args: string[]): string {
  /** Run the source CLI in the requested format and return stdout. Side effects: spawns a Node process. */
  const run = (format: string) => {
    const result = spawnSync(
      process.execPath,
      [
        "--import",
        "tsx",
        join(import.meta.dirname, "../../src/cli/cli.ts"),
        "hooks",
        ...args,
        projectPath,
        "--format",
        format,
      ],
      { encoding: "utf8" },
    );
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  const text = run("text");
  const json = run("json");
  const hooks = readAllHookStates(projectPath);
  const expected = args[1] ? { hook: requiredHook(hooks, args[1]) } : { hooks };
  assert.equal(json, JSON.stringify(expected, null, 2) + "\n");
  return text;
}

/**
 * Assume current Claude delivery while testing what the Hooks page shows for a local install.
 * Side effects: temporarily mutates registry provider evidence for the selected hooks and restores it via `testContext.after`.
 *
 * @param testContext - node:test context that restores original provider evidence after the test
 * @param hookIds - hooks to mark as reviewed; omit for both policy hooks
 */
export function assumeReviewedClaudeHooks(
  testContext: TestContext,
  hookIds = ["deny-dangerous", "deny-git-mutations"],
): void {
  // Give only the selected rows a reviewed delivery gate, then restore them so other tests still see release evidence.
  for (const hookId of hookIds) {
    const evidence = getHookSpec(hookId)?.providerEvidence.claude;
    assert.ok(evidence);
    const previous = evidence.effectiveSupportGate;
    evidence.effectiveSupportGate = "scenario-unverified";
    testContext.after(() => {
      evidence.effectiveSupportGate = previous;
    });
  }
}

type CodexHooksDocument = {
  hooks: Record<
    string,
    Array<{
      matcher?: string;
      hooks?: Array<{
        type?: string;
        command?: string;
        commandWindows?: string;
        timeout?: number;
      }>;
    }>
  >;
};

/**
 * Re-encode one exact Codex bootstrap as a Base64 Bash wrapper while preserving
 * the five trailing operands. Used only as inert registration text; never executed.
 */
function buildBase64WrappedCodexCommand(spec: HookSpec): string {
  const descriptor = buildAgentHookDescriptor(
    "codex",
    ".goat-flow/hooks",
    spec,
  );
  assert.equal(descriptor.form, "shell");
  const prefix = "node -e ";
  assert.ok(descriptor.command.startsWith(prefix));
  const quotedTokens =
    descriptor.command.slice(prefix.length).match(/"(?:\\.|[^"\\])*"/gu) ?? [];
  assert.equal(
    quotedTokens.length,
    6,
    `expected 6 quoted tokens for ${spec.id}`,
  );
  const bootstrap = JSON.parse(quotedTokens[0] ?? '""') as string;
  const encoded = Buffer.from(bootstrap, "utf8").toString("base64");
  const decoder =
    "eval(Buffer.from(process.argv.splice(1,1)[0],'base64').toString('utf8'))";
  return [
    "node",
    "-e",
    JSON.stringify(decoder),
    JSON.stringify(encoded),
    ...quotedTokens.slice(1),
  ].join(" ");
}

/**
 * Create a disposable Git-initialized Codex project with all five managed hooks
 * enabled plus one unrelated PreToolUse handler.
 * Side effects: initializes Git and writes managed hook files in a disposable directory.
 */
function createFullCodexDriftFixture(): {
  projectPath: string;
  hooksPath: string;
  exactJson: string;
} {
  const projectPath = createCodexProject();
  initializeDisposableGitProject(projectPath);
  writeFileSync(
    join(projectPath, ".goat-flow", "config.yaml"),
    [
      `version: "${getPackageVersion()}"`,
      "hooks:",
      "  milestone-timing:",
      "    enabled: true",
      "  gruff-code-quality:",
      "    enabled: true",
      "",
    ].join("\n"),
  );
  syncHookStates(projectPath);
  const hooksPath = join(projectPath, ".codex", "hooks.json");
  const parsed = JSON.parse(
    readFileSync(hooksPath, "utf-8"),
  ) as CodexHooksDocument;
  parsed.hooks.PreToolUse = [
    ...(parsed.hooks.PreToolUse ?? []),
    {
      matcher: "Bash",
      hooks: [{ type: "command", command: UNRELATED_CODEX_HANDLER }],
    },
  ];
  const exactJson = `${JSON.stringify(parsed, null, 2)}\n`;
  writeFileSync(hooksPath, exactJson);
  return { projectPath, hooksPath, exactJson };
}

/** Strip ANSI escapes so terminal assertions compare visible wording directly. */
function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;]*m/gu, "");
}

/**
 * Assert that text, Markdown, and JSON audit renderers all report one Codex hook
 * as an existing mismatched row without implying absence or leaking raw commands.
 */
function assertCodexMismatchRendered(
  hookId: string,
  report: { hookCoverage: { hooks: HookState[] } },
  text: string,
  markdown: string,
): void {
  const state = requiredHook(report.hookCoverage.hooks, hookId).agents.codex;
  assert.equal(state.isRegistered, false, hookId);
  assert.equal(state.registrationIssue, "command-or-response-mismatch", hookId);
  assert.deepEqual(
    state.effectiveState,
    { status: "not-registered", severity: "warning" },
    hookId,
  );
  assert.match(
    text,
    new RegExp(
      `${hookId}/codex: WARNING registered row differs from managed command`,
      "u",
    ),
    hookId,
  );
  assert.doesNotMatch(
    text,
    new RegExp(`${hookId}/codex: WARNING not registered`, "u"),
    hookId,
  );
  assert.match(
    markdown,
    new RegExp(
      `- \\*\\*${hookId}/codex: WARNING\\*\\* - registered row differs from managed command`,
      "u",
    ),
    hookId,
  );
  assert.doesNotMatch(
    markdown,
    new RegExp(`- \\*\\*${hookId}/codex: WARNING\\*\\* - not registered`, "u"),
    hookId,
  );
}

/**
 * Rewrite every managed Codex command in a parsed hooks document with the inert
 * Base64 wrapper so the fixture reproduces DevGoat's five-hook drift while preserving
 * `commandWindows`, matchers, timeouts, and unrelated user rows.
 */
function wrapAllCodexHooksAsBase64(exactJson: string): string {
  const specs = listHookSpecs();
  const doc = JSON.parse(exactJson) as CodexHooksDocument;
  const allRows = Object.values(doc.hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks ?? []),
  );
  // Rewrite only managed rows because user-owned handlers must stay byte-identical.
  for (const row of allRows) {
    const matched = specs.find((spec) => commandEntryReferencesSpec(row, spec));
    if (matched) row.command = buildBase64WrappedCodexCommand(matched);
  }
  return `${JSON.stringify(doc, null, 2)}\n`;
}

/**
 * Reproduce the five-command Base64 mismatch against an exact Codex baseline without
 * executing wrapped commands, proving all three audit outputs stay consistent and read-only.
 * Side effects: creates disposable Git and Codex hook files and writes wrapped `.codex/hooks.json` bytes on disk.
 * Invariant: JSON keeps `isRegistered=false` and advisory coverage while terminal and Markdown distinguish mismatch from absence without leaking raw commands.
 */
export function verifyCodexMismatchAcrossRenderers(): void {
  const { projectPath, hooksPath, exactJson } = createFullCodexDriftFixture();

  // Exact baseline: all five hooks registered cleanly with zero .codex/hooks.json drift.
  const exactReport = runAudit(createFS(projectPath), projectPath, {
    agentFilter: "codex",
    harness: true,
    checkDrift: true,
    denyMechanismEvidenceLevel: "present-only",
  });
  assert.equal(readFileSync(hooksPath, "utf-8"), exactJson);
  assert.deepEqual(
    (exactReport.drift?.findings ?? []).filter(
      (finding) => finding.path === ".codex/hooks.json",
    ),
    [],
  );
  assert.equal(
    CODEX_ALL_FIVE_HOOK_IDS.every((hookId) => {
      const state = requiredHook(exactReport.hookCoverage.hooks, hookId).agents
        .codex;
      return state.isRegistered && state.registrationIssue === null;
    }),
    true,
  );

  const wrappedJson = wrapAllCodexHooksAsBase64(exactJson);
  writeFileSync(hooksPath, wrappedJson);

  const wrappedReport = runAudit(createFS(projectPath), projectPath, {
    agentFilter: "codex",
    harness: true,
    checkDrift: true,
    denyMechanismEvidenceLevel: "present-only",
  });
  assert.equal(readFileSync(hooksPath, "utf-8"), wrappedJson);

  const list = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      join(import.meta.dirname, "../../src/cli/cli.ts"),
      "hooks",
      "list",
      projectPath,
      "--format",
      "text",
    ],
    { encoding: "utf8" },
  );
  assert.equal(list.status, 0, list.stderr);
  assert.match(
    list.stdout,
    /codex: registered row differs from managed command .*review local edits before Sync/u,
  );
  const quality = renderAuditSummary(wrappedReport);
  assert.match(
    quality,
    /codex: WARNING - registered row differs from managed command/u,
  );
  assert.match(quality, /Review local edits before running Sync/u);
  const wrappedText = stripAnsi(renderAuditText(wrappedReport));
  const wrappedMarkdown = renderAuditMarkdown(wrappedReport);
  const wrappedParsedJson = JSON.parse(renderAuditJson(wrappedReport)) as {
    hookCoverage: typeof wrappedReport.hookCoverage;
    drift?: typeof wrappedReport.drift;
    scopes: {
      harness?: {
        checks: Array<{
          id: string;
          name: string;
          status: string;
          findings: string[];
        }>;
      };
    };
  };

  const hooksRegisteredCheck = wrappedParsedJson.scopes.harness?.checks.find(
    (check) => check.id === "hooks-registered",
  );
  assert.equal(hooksRegisteredCheck?.status, "pass");
  assert.match(hooksRegisteredCheck?.name ?? "", /post-turn/iu);
  assert.doesNotMatch(wrappedText, /Hook registrations and files are in sync/u);
  assert.doesNotMatch(
    wrappedMarkdown,
    /Hook registrations and files are in sync/u,
  );
  assert.equal(wrappedParsedJson.hookCoverage.status, "warning");

  CODEX_ALL_FIVE_HOOK_IDS.forEach((hookId) =>
    assertCodexMismatchRendered(
      hookId,
      wrappedParsedJson,
      wrappedText,
      wrappedMarkdown,
    ),
  );
  assert.match(
    wrappedText,
    /The registered launcher or provider response contract is stale\./u,
  );
  assert.match(
    wrappedMarkdown,
    /The registered launcher or provider response contract is stale\./u,
  );
  assert.doesNotMatch(wrappedText, /eval\(Buffer\.from|Set-Location|node -e/u);
  assert.doesNotMatch(
    wrappedMarkdown,
    /eval\(Buffer\.from|Set-Location|node -e/u,
  );

  const codexDrift = (wrappedParsedJson.drift?.findings ?? []).filter(
    (finding) => finding.path === ".codex/hooks.json",
  );
  assert.equal(codexDrift.length, 5);
  assert.equal(
    codexDrift.every(
      (finding) =>
        /registered launcher command/u.test(finding.message) &&
        /review local edits/iu.test(finding.message) &&
        /hooks sync/u.test(finding.message) &&
        !/eval\(Buffer\.from|Set-Location|node -e/u.test(finding.message),
    ),
    true,
  );
}

/**
 * Prove genuine absences keep `not registered` wording while changed `commandWindows` overrides
 * and changed trailing operands report mismatch without leaking raw launcher bytes.
 * Side effects: creates a disposable Codex fixture and writes mutated `.codex/hooks.json` variants.
 */
export function verifyAbsentVsModifiedCodexRows(): void {
  const { projectPath, hooksPath, exactJson } = createFullCodexDriftFixture();

  // Absent row keeps `registration-missing` and `not registered` wording in both renderers.
  const absentDoc = JSON.parse(exactJson) as CodexHooksDocument;
  const timingSpec = getHookSpec("milestone-timing");
  assert.ok(timingSpec);
  absentDoc.hooks.PreToolUse = (absentDoc.hooks.PreToolUse ?? []).filter(
    (group) =>
      !(group.hooks ?? []).some((row) =>
        commandEntryReferencesSpec(row, timingSpec),
      ),
  );
  writeFileSync(hooksPath, `${JSON.stringify(absentDoc, null, 2)}\n`);
  const absentReport = runAudit(createFS(projectPath), projectPath, {
    agentFilter: "codex",
    harness: false,
    checkDrift: true,
    denyMechanismEvidenceLevel: "present-only",
  });
  assert.equal(
    requiredHook(absentReport.hookCoverage.hooks, "milestone-timing").agents
      .codex.registrationIssue,
    "registration-missing",
  );
  assert.match(
    stripAnsi(renderAuditText(absentReport)),
    /milestone-timing\/codex: WARNING not registered/u,
  );
  assert.match(
    renderAuditMarkdown(absentReport),
    /- \*\*milestone-timing\/codex: WARNING\*\* - not registered/u,
  );

  // Changed Windows override alone triggers mismatch + drift without leaking raw command bytes.
  const overrideDoc = JSON.parse(exactJson) as CodexHooksDocument;
  const denySpec = getHookSpec("deny-dangerous");
  assert.ok(denySpec);
  const denyRow = overrideDoc.hooks.PreToolUse?.flatMap(
    (group) => group.hooks ?? [],
  ).find((row) => commandEntryReferencesSpec(row, denySpec));
  assert.ok(denyRow?.commandWindows);
  denyRow.commandWindows = `${denyRow.commandWindows} # local-override`;
  writeFileSync(hooksPath, `${JSON.stringify(overrideDoc, null, 2)}\n`);
  const overrideReport = runAudit(createFS(projectPath), projectPath, {
    agentFilter: "codex",
    harness: false,
    checkDrift: true,
    denyMechanismEvidenceLevel: "present-only",
  });
  const overrideText = stripAnsi(renderAuditText(overrideReport));
  assertCodexMismatchRendered(
    "deny-dangerous",
    overrideReport,
    overrideText,
    renderAuditMarkdown(overrideReport),
  );
  assert.doesNotMatch(overrideText, /local-override|Set-Location/u);

  // Changed trailing operand triggers mismatch + drift without leaking raw command bytes.
  const operandDoc = JSON.parse(exactJson) as CodexHooksDocument;
  const gitSpec = getHookSpec("deny-git-mutations");
  assert.ok(gitSpec);
  const gitRow = operandDoc.hooks.PreToolUse?.flatMap(
    (group) => group.hooks ?? [],
  ).find((row) => commandEntryReferencesSpec(row, gitSpec));
  assert.ok(gitRow?.command);
  gitRow.command = gitRow.command.replace('"policy"', '"policy-edited"');
  writeFileSync(hooksPath, `${JSON.stringify(operandDoc, null, 2)}\n`);
  const operandReport = runAudit(createFS(projectPath), projectPath, {
    agentFilter: "codex",
    harness: false,
    checkDrift: true,
    denyMechanismEvidenceLevel: "present-only",
  });
  const operandMarkdown = renderAuditMarkdown(operandReport);
  assertCodexMismatchRendered(
    "deny-git-mutations",
    operandReport,
    stripAnsi(renderAuditText(operandReport)),
    operandMarkdown,
  );
  assert.doesNotMatch(operandMarkdown, /policy-edited/u);
}
