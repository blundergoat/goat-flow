/**
 * Codex launcher mismatch fixture builders and renderer assertions for `hook-effective-state.test.ts`.
 *
 * Isolates the five-command Base64 wrapper fixtures and text/Markdown/JSON renderer assertions so the
 * owning integration test file stays under the repository size threshold without reducing coverage.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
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
  syncHookStates,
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

/** Fixture callbacks provided by `hook-effective-state.test.ts` so cleanup and lookup stay unified. */
export interface CodexDriftFixtureDeps {
  createCodexProject: () => string;
  initializeDisposableGitProject: (projectPath: string) => void;
  requiredHook: (hooks: HookState[], hookId: string) => HookState;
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
function createFullCodexDriftFixture(deps: CodexDriftFixtureDeps): {
  projectPath: string;
  hooksPath: string;
  exactJson: string;
} {
  const projectPath = deps.createCodexProject();
  deps.initializeDisposableGitProject(projectPath);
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
  requiredHook: (hooks: HookState[], hookId: string) => HookState,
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
 *
 * @param deps - suite-owned project factory and hook-lookup helpers
 */
export function verifyCodexMismatchAcrossRenderers(
  deps: CodexDriftFixtureDeps,
): void {
  const { projectPath, hooksPath, exactJson } =
    createFullCodexDriftFixture(deps);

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
      const state = deps.requiredHook(exactReport.hookCoverage.hooks, hookId)
        .agents.codex;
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
      deps.requiredHook,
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
 *
 * @param deps - suite-owned project factory and hook-lookup helpers
 */
export function verifyAbsentVsModifiedCodexRows(
  deps: CodexDriftFixtureDeps,
): void {
  const { projectPath, hooksPath, exactJson } =
    createFullCodexDriftFixture(deps);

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
    deps.requiredHook(absentReport.hookCoverage.hooks, "milestone-timing")
      .agents.codex.registrationIssue,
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
    deps.requiredHook,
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
    deps.requiredHook,
    "deny-git-mutations",
    operandReport,
    stripAnsi(renderAuditText(operandReport)),
    operandMarkdown,
  );
  assert.doesNotMatch(operandMarkdown, /policy-edited/u);
}
