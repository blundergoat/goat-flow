/**
 * Shared fixture helpers for verifying `hook.registration` local event history
 * without bloating individual integration test files or leaking raw command text.
 */
import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { getPackageVersion } from "../../src/cli/paths.js";
import {
  buildAgentHookDescriptor,
  commandEntryReferencesSpec,
} from "../../src/cli/server/agent-hook-command.js";
import { listHookSpecs } from "../../src/cli/server/hooks-registry.js";
import {
  readAllHookStates,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";
import {
  recordEvidenceEvent,
  tailEvidenceEvents,
  validateEvidenceEnvelope,
  type EvidenceEnvelope,
} from "../../src/cli/evidence/envelope.js";

const DEVGOAT_DECODER =
  "eval(Buffer.from(process.argv.splice(1,1)[0],'base64').toString('utf8'))";

/** Compute lowercase SHA-256 hex digest of one file's bytes. */
export function sha256File(filePath: string): string {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

/**
 * Measure raw byte lengths of every daily JSONL event log under one project root.
 * Invariant: sorted filenames map directly to exact disk byte counts for independent append checks.
 */
export function readEventLogOffsets(root: string): Record<string, number> {
  const dir = join(root, ".goat-flow/logs/events");
  if (!existsSync(dir)) return {};
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name))
      .sort()
      .map((name) => [name, readFileSync(join(dir, name)).byteLength]),
  );
}

/**
 * Rewrite all five managed Codex commands in `.codex/hooks.json` with the inert Base64 wrapper
 * in DevGoat's PreToolUse order (`milestone-timing`, `deny-dangerous`, `deny-git-mutations`, unrelated).
 * Side effects: reads and writes `.codex/hooks.json` on disk inside the disposable target project.
 */
export function writeWrappedFiveHookCodexFixture(
  hooksPath: string,
  unrelatedCommand = "echo user-pretool-sentinel",
): void {
  const specs = listHookSpecs();
  const doc = JSON.parse(readFileSync(hooksPath, "utf-8")) as {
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
  const allRows = Object.values(doc.hooks).flatMap((groups) =>
    groups.flatMap((group) => group.hooks ?? []),
  );
  // Wrap only managed rows so unrelated user handlers remain untouched.
  for (const row of allRows) {
    const matched = specs.find((spec) => commandEntryReferencesSpec(row, spec));
    if (!matched) continue;
    const descriptor = buildAgentHookDescriptor(
      "codex",
      ".goat-flow/hooks",
      matched,
    );
    assert.equal(descriptor.form, "shell");
    const tokens =
      descriptor.command
        .slice("node -e ".length)
        .match(/"(?:\\.|[^"\\])*"/gu) ?? [];
    assert.equal(tokens.length, 6);
    const encoded = Buffer.from(
      JSON.parse(tokens[0] ?? '""') as string,
      "utf8",
    ).toString("base64");
    row.command = [
      "node",
      "-e",
      JSON.stringify(DEVGOAT_DECODER),
      JSON.stringify(encoded),
      ...tokens.slice(1),
    ].join(" ");
  }
  const preToolGroups = doc.hooks.PreToolUse ?? [];
  /** Locate one managed PreToolUse group by registry hook ID so fixture ordering stays deterministic. */
  const findGroup = (hookId: string) => {
    const spec = specs.find((candidate) => candidate.id === hookId);
    assert.ok(spec, `missing spec ${hookId}`);
    const found = preToolGroups.find((group) =>
      (group.hooks ?? []).some((row) => commandEntryReferencesSpec(row, spec)),
    );
    assert.ok(found, `missing PreToolUse group for ${hookId}`);
    return found;
  };
  doc.hooks.PreToolUse = [
    findGroup("milestone-timing"),
    findGroup("deny-dangerous"),
    findGroup("deny-git-mutations"),
    {
      matcher: "Bash",
      hooks: [{ type: "command", command: unrelatedCommand }],
    },
  ];
  writeFileSync(hooksPath, `${JSON.stringify(doc, null, 2)}\n`);
}

/** Normalize snapshot keys to POSIX slashes so Windows and POSIX callers compare identically. */
function normalizeSnapshotFiles(
  files: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(files).map(([path, bytes]) => [
      path.replaceAll("\\", "/"),
      bytes,
    ]),
  );
}

/**
 * Strip daily event logs from a `projectFiles` snapshot so callers can verify non-event bytes stayed
 * identical while separately checking the exact validated `hook.registration` append count.
 */
export function withoutEventLogs(
  files: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(normalizeSnapshotFiles(files)).filter(
      ([path]) => !path.startsWith(".goat-flow/logs/events/"),
    ),
  );
}

/**
 * Extract only raw JSONL lines newly appended across daily event logs, asserting all pre-existing
 * log bytes survived intact as strict prefixes.
 * Invariant: pre-existing daily logs must remain present and unmodified prefixes of post-Sync logs.
 */
function appendedEventLogLines(
  beforeFiles: Record<string, string>,
  afterFiles: Record<string, string>,
  label: string,
): string[] {
  const before = normalizeSnapshotFiles(beforeFiles);
  const after = normalizeSnapshotFiles(afterFiles);
  const logPaths = [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((path) => path.startsWith(".goat-flow/logs/events/"))
    .sort();
  const appended: string[] = [];
  for (const logPath of logPaths) {
    const beforeBuf =
      before[logPath] !== undefined
        ? Buffer.from(before[logPath], "base64")
        : Buffer.alloc(0);
    assert.notEqual(
      after[logPath],
      undefined,
      `${label}: existing event log ${logPath} must not be deleted`,
    );
    const afterBuf = Buffer.from(after[logPath] ?? "", "base64");
    assert.ok(
      afterBuf.length >= beforeBuf.length &&
        afterBuf.subarray(0, beforeBuf.length).equals(beforeBuf),
      `${label}: existing bytes in ${logPath} must remain append-only`,
    );
    const delta = afterBuf.subarray(beforeBuf.length).toString("utf8");
    for (const line of delta.split(/\r?\n/u)) {
      if (line.trim().length > 0) appended.push(line);
    }
  }
  return appended;
}

/**
 * Assert that a repeat Sync left every non-event project file byte-identical, kept prior event-log bytes
 * append-only, and appended exactly one raw JSONL line validating as an unchanged `hook.registration` event.
 */
export function assertRepeatSyncAppendedOneUnchangedEvent(
  projectPath: string,
  beforeFiles: Record<string, string>,
  afterFiles: Record<string, string>,
  beforeCount: number,
  label: string,
): void {
  assert.deepEqual(
    withoutEventLogs(afterFiles),
    withoutEventLogs(beforeFiles),
    `${label}: non-event files must remain byte-identical`,
  );
  const appendedLines = appendedEventLogLines(beforeFiles, afterFiles, label);
  assert.equal(
    appendedLines.length,
    1,
    `${label}: repeat Sync must append exactly one raw JSONL event line`,
  );
  const parsedLine = JSON.parse(appendedLines[0] ?? "{}") as {
    event_kind?: string;
    payload?: { outcome?: string };
  };
  assert.equal(parsedLine.event_kind, "hook.registration", label);
  assert.equal(parsedLine.payload?.outcome, "unchanged", label);
  const events = tailEvidenceEvents(projectPath, 50, "hook.registration");
  assert.equal(
    events.length,
    beforeCount + 1,
    `${label}: repeat Sync must append exactly one validated hook.registration event`,
  );
  const latest = events.at(-1);
  assert.equal(latest?.payload?.outcome, "unchanged", label);
}

/**
 * Read every raw JSONL line across daily event files without filtering through `tailEvidenceEvents`.
 * Invariant: independent raw reads prove absence or exact appends even across date boundaries.
 */
export function readRawEventLines(root: string): string[] {
  const dir = join(root, ".goat-flow/logs/events");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name))
    .sort()
    .flatMap((name) =>
      readFileSync(join(dir, name), "utf-8")
        .split(/\r?\n/u)
        .filter((line) => line.trim().length > 0),
    );
}

/**
 * Read raw byte contents of every daily JSONL event log under one project root so callers can verify byte-for-byte prefix preservation.
 * Invariant: sorted `YYYY-MM-DD.jsonl` filenames map directly to exact raw disk byte buffers.
 */
function readEventLogBuffers(root: string): Record<string, Buffer> {
  const dir = join(root, ".goat-flow/logs/events");
  if (!existsSync(dir)) return {};
  return Object.fromEntries(
    readdirSync(dir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}\.jsonl$/u.test(name))
      .sort()
      .map((name) => [name, readFileSync(join(dir, name))]),
  );
}

/**
 * Assert every daily event log present in `before` survived intact as an exact byte prefix in `root`.
 */
function assertEventLogPrefixesPreserved(
  root: string,
  before: Record<string, Buffer>,
  label: string,
): void {
  const after = readEventLogBuffers(root);
  for (const [name, beforeBuf] of Object.entries(before)) {
    const afterBuf = after[name];
    assert.ok(
      afterBuf !== undefined,
      `${label}: pre-existing event log ${name} must not be deleted`,
    );
    assert.ok(
      afterBuf.length >= beforeBuf.length &&
        afterBuf.subarray(0, beforeBuf.length).equals(beforeBuf),
      `${label}: pre-existing bytes in ${name} must remain unchanged`,
    );
  }
}

/**
 * Assert that an operation appended zero bytes across every daily event log file.
 */
export function assertNoEventLogGrowth(
  root: string,
  beforeOffsets: Record<string, number>,
  label: string,
): void {
  assert.deepEqual(
    readEventLogOffsets(root),
    beforeOffsets,
    `${label}: event log offsets must remain unchanged`,
  );
}

/** Shared dashboard-server runtime handles passed by `dashboard-audit-api.test.ts`. */
export interface DashboardRegistrationTestDeps {
  getBaseUrl: () => string;
  dashboardProjectPath: string;
  projectPath: string;
  expectRecord: (value: unknown, label: string) => Record<string, unknown>;
  fetchJson: (
    path: string,
    init?: RequestInit,
  ) => Promise<{ res: Response; body: unknown }>;
  runGit: (cwd: string, args: string[]) => Promise<unknown>;
  writeProjectFile: (
    root: string,
    relativePath: string,
    content: string,
  ) => Promise<unknown>;
}

/**
 * Confirm any newly appended raw target log lines after an audit read are valid `audit.run` envelopes,
 * never malformed records or `hook.registration` entries.
 * Invariant: pre-existing lines stay append-only and every appended line validates cleanly as `audit.run`.
 *
 * @param targetPath - selected project root whose daily event logs are checked
 * @param previousLines - raw JSONL lines captured before the audit read
 * @param step - readable step label for assertion diagnostics
 * @returns updated raw JSONL lines after verification
 */
function assertOnlyAuditRunAppended(
  targetPath: string,
  previousLines: readonly string[],
  step: string,
): string[] {
  const rawLinesAfter = readRawEventLines(targetPath);
  assert.deepEqual(
    rawLinesAfter.slice(0, previousLines.length),
    previousLines,
    `${step}: pre-existing target log lines must remain append-only`,
  );
  for (const appendedLine of rawLinesAfter.slice(previousLines.length)) {
    const parsed = JSON.parse(appendedLine) as EvidenceEnvelope;
    assert.deepEqual(
      validateEvidenceEnvelope(parsed),
      [],
      `${step}: target log must not append malformed envelopes`,
    );
    assert.equal(
      parsed.event_kind,
      "audit.run",
      `${step}: target may append only audit.run, not ${parsed.event_kind}`,
    );
  }
  return rawLinesAfter;
}

/**
 * Verify reads, 409/403/CLI refusals, and cancelled replacements preserve both target and sibling
 * `.codex/hooks.json` SHA-256 hashes and append zero `hook.registration` events.
 * Side effects: creates a disposable Codex project, writes temporary target and sibling hook files, and restores sibling state in `finally`.
 * Invariant: no read, refusal, or cancelled review mutates either project's hooks or registration log.
 *
 * @param deps - running dashboard server helpers and workspace paths
 */
export async function verifyDashboardCodexPreservation(
  deps: DashboardRegistrationTestDeps,
): Promise<void> {
  const targetPath = await mkdtemp(join(tmpdir(), "goat-flow-codex-ops-"));
  const siblingHooksDir = join(deps.dashboardProjectPath, ".codex");
  const siblingHooksPath = join(siblingHooksDir, "hooks.json");
  const originalSiblingBytes = existsSync(siblingHooksPath)
    ? readFileSync(siblingHooksPath, "utf-8")
    : null;
  const execFileAsync = promisify(childProcess.execFile);

  try {
    await deps.writeProjectFile(targetPath, ".codex/config.toml", "\n");
    await deps.writeProjectFile(
      targetPath,
      ".goat-flow/config.yaml",
      `version: "${getPackageVersion()}"\n`,
    );
    await deps.writeProjectFile(
      deps.dashboardProjectPath,
      ".codex/hooks.json",
      '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo sibling-sentinel"}]}]}}\n',
    );
    const endpoint = `/api/hooks?path=${encodeURIComponent(targetPath)}`;
    assert.equal(
      (await deps.fetchJson(endpoint, { method: "POST", body: "{}" })).res
        .status,
      200,
    );
    const policyPath = join(
      targetPath,
      ".goat-flow/hooks/deny-dangerous/patterns-shell.mjs",
    );
    writeFileSync(
      policyPath,
      `${readFileSync(policyPath, "utf-8")}\n// local-policy-sentinel\n`,
    );
    const targetHooksPath = join(targetPath, ".codex/hooks.json");
    const targetShaBefore = sha256File(targetHooksPath);
    const siblingShaBefore = sha256File(siblingHooksPath);
    let targetOffsetsBefore = readEventLogOffsets(targetPath);
    let targetRawLinesBefore = readRawEventLines(targetPath);
    const siblingOffsetsBefore = readEventLogOffsets(deps.dashboardProjectPath);

    /** Assert target/sibling hooks and registration history stayed unchanged after one step (optionally allowing valid `audit.run` appends). */
    const assertBothUnchanged = (step: string, allowAuditRun = false): void => {
      assert.equal(
        sha256File(targetHooksPath),
        targetShaBefore,
        `${step}: target`,
      );
      assert.equal(
        sha256File(siblingHooksPath),
        siblingShaBefore,
        `${step}: sibling`,
      );
      if (allowAuditRun) {
        targetRawLinesBefore = assertOnlyAuditRunAppended(
          targetPath,
          targetRawLinesBefore,
          step,
        );
        targetOffsetsBefore = readEventLogOffsets(targetPath);
      } else {
        assertNoEventLogGrowth(
          targetPath,
          targetOffsetsBefore,
          `${step}: target logs`,
        );
      }
      assertNoEventLogGrowth(
        deps.dashboardProjectPath,
        siblingOffsetsBefore,
        `${step}: sibling logs`,
      );
    };

    assert.equal(
      (
        await deps.fetchJson(
          `/api/audit?path=${encodeURIComponent(targetPath)}&fresh=true`,
        )
      ).res.status,
      200,
    );
    assertBothUnchanged("GET /api/audit", true);

    assert.equal((await deps.fetchJson(endpoint)).res.status, 200);
    assertBothUnchanged("GET /api/hooks");

    let auditStdout = "";
    try {
      const completed = await execFileAsync(
        process.execPath,
        [
          "--import",
          "tsx",
          "src/cli/cli.ts",
          "audit",
          targetPath,
          "--harness",
          "--agent",
          "codex",
          "--check-drift",
          "--format",
          "json",
        ],
        { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
      );
      auditStdout = completed.stdout;
    } catch (error: unknown) {
      const execErr = error as { code?: unknown; stdout?: string };
      assert.equal(
        execErr.code,
        1,
        "CLI audit on a minimal fixture must exit cleanly with status 0 or 1, not crash or time out",
      );
      auditStdout = execErr.stdout ?? "";
    }
    deps.expectRecord(JSON.parse(auditStdout), "CLI audit JSON report");
    assertBothUnchanged("CLI audit");

    await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli/cli.ts",
        "hooks",
        "list",
        targetPath,
        "--format",
        "json",
      ],
      { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
    );
    assertBothUnchanged("CLI hooks list");

    const replacementRequired = await deps.fetchJson(endpoint, {
      method: "POST",
      body: "{}",
    });
    assert.equal(replacementRequired.res.status, 409);
    assert.equal(
      deps.expectRecord(replacementRequired.body, "Replacement review").code,
      "hook-replacement-required",
    );
    assertBothUnchanged("409 replacement-required cancelled");

    const stale = await deps.fetchJson(endpoint, {
      method: "POST",
      body: JSON.stringify({
        replace: true,
        confirmationIdentity: "f".repeat(64),
      }),
    });
    assert.equal(stale.res.status, 409);
    assert.equal(
      deps.expectRecord(stale.body, "Stale review").code,
      "hook-review-stale",
    );
    assertBothUnchanged("409 stale-review refusal");

    await assert.rejects(
      execFileAsync(
        process.execPath,
        [
          "--import",
          "tsx",
          "src/cli/cli.ts",
          "hooks",
          "sync",
          targetPath,
          "--format",
          "json",
        ],
        { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
      ),
      (error: unknown) => {
        const execErr = error as {
          code?: unknown;
          stderr?: string;
          stdout?: string;
        };
        assert.equal(execErr.code, 1);
        assert.match(
          `${execErr.stderr ?? ""}\n${execErr.stdout ?? ""}`,
          /replace|diverged|review/iu,
        );
        return true;
      },
    );
    assertBothUnchanged("CLI hooks sync refusal");

    const unauthorized = await fetch(`${deps.getBaseUrl()}${endpoint}`, {
      method: "POST",
      body: "{}",
    });
    assert.equal(unauthorized.status, 403);
    assertBothUnchanged("403 unauthorized refusal");
  } finally {
    if (originalSiblingBytes !== null) {
      writeFileSync(siblingHooksPath, originalSiblingBytes);
    } else {
      await rm(siblingHooksDir, { recursive: true, force: true });
    }
    await rm(targetPath, { recursive: true, force: true });
  }
}

/**
 * Trace M07's five Base64-wrapped Codex defaults through dashboard Sync, repeat CLI Sync,
 * public `events tail`, and interleaved `hook.verify` events while preserving an untouched sibling.
 * Side effects: creates a disposable Git-initialized Codex project, writes wrapped hook settings,
 * calls dashboard Sync and CLI subprocesses, and restores sibling state in `finally`.
 * Invariant: admitted Sync records bounded hashes and changes without raw commands or sibling leakage.
 *
 * @param deps - running dashboard server helpers and workspace paths
 */
export async function verifyDashboardAndCliSyncHistory(
  deps: DashboardRegistrationTestDeps,
): Promise<void> {
  const targetPath = await mkdtemp(join(tmpdir(), "goat-flow-m09-writers-"));
  const siblingHooksDir = join(deps.dashboardProjectPath, ".codex");
  const siblingHooksPath = join(siblingHooksDir, "hooks.json");
  const originalSiblingBytes = existsSync(siblingHooksPath)
    ? readFileSync(siblingHooksPath, "utf-8")
    : null;
  const execFileAsync = promisify(childProcess.execFile);

  try {
    await deps.runGit(targetPath, ["init", "--quiet"]);
    await deps.writeProjectFile(targetPath, ".codex/config.toml", "\n");
    await deps.writeProjectFile(
      targetPath,
      ".goat-flow/config.yaml",
      `version: "${getPackageVersion()}"\nhooks:\n  milestone-timing:\n    enabled: true\n  gruff-code-quality:\n    enabled: true\n`,
    );
    await deps.writeProjectFile(
      deps.dashboardProjectPath,
      ".codex/hooks.json",
      '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"echo m09-sibling"}]}]}}\n',
    );
    syncHookStates(targetPath);

    const hooksPath = join(targetPath, ".codex/hooks.json");
    writeWrappedFiveHookCodexFixture(hooksPath);
    const seedAppend = recordEvidenceEvent({
      producer: "hooks-runtime-evidence",
      eventType: "hook.verify",
      actor: "cli",
      projectRoot: targetPath,
      payload: { hook_id: "deny-dangerous", agent: "codex", verdict: "pass" },
    });
    assert.equal(
      seedAppend.ok,
      true,
      `seed hook.verify append must succeed: ${seedAppend.error ?? ""}`,
    );

    const wrappedSha = sha256File(hooksPath);
    const siblingShaBefore = sha256File(siblingHooksPath);
    const siblingEventsBefore = readEventLogOffsets(deps.dashboardProjectPath);
    const targetLogsBeforeSync = readEventLogBuffers(targetPath);
    const targetRegBefore = tailEvidenceEvents(
      targetPath,
      50,
      "hook.registration",
    ).length;

    const endpoint = `/api/hooks?path=${encodeURIComponent(targetPath)}`;
    assert.equal(
      (await deps.fetchJson(endpoint, { method: "POST", body: "{}" })).res
        .status,
      200,
    );
    const exactSha = sha256File(hooksPath);
    assert.notEqual(exactSha, wrappedSha);
    assert.equal(sha256File(siblingHooksPath), siblingShaBefore);
    assert.deepEqual(
      readEventLogOffsets(deps.dashboardProjectPath),
      siblingEventsBefore,
    );
    assertEventLogPrefixesPreserved(
      targetPath,
      targetLogsBeforeSync,
      "dashboard Sync",
    );

    const afterDashboard = tailEvidenceEvents(
      targetPath,
      50,
      "hook.registration",
    );
    assert.equal(afterDashboard.length, targetRegBefore + 1);
    const dashEvent = afterDashboard.at(-1);
    assert.ok(dashEvent);
    assert.equal(dashEvent.producer, "hook-registration");
    assert.equal(dashEvent.actor, "server");
    const dashPayload = deps.expectRecord(
      dashEvent.payload,
      "Dashboard payload",
    );
    assert.equal(dashPayload.entry_point, "dashboard-hooks");
    assert.equal(dashPayload.action, "sync");
    assert.equal(dashPayload.outcome, "changed");
    const dashFiles = dashPayload.files as Array<Record<string, unknown>>;
    assert.equal(dashFiles.length, 1);
    assert.equal(dashFiles[0]?.path, ".codex/hooks.json");
    assert.equal(dashFiles[0]?.write_status, "written");
    assert.equal(dashFiles[0]?.before_sha256, wrappedSha);
    assert.equal(dashFiles[0]?.after_sha256, exactSha);
    const dashChanges = dashFiles[0]?.changes as Array<Record<string, unknown>>;
    assert.deepEqual(dashChanges.map((entry) => entry.hook_id).sort(), [
      "deny-dangerous",
      "deny-git-mutations",
      "gruff-code-quality",
      "milestone-timing",
      "post-turn-safety",
    ]);
    assert.doesNotMatch(
      JSON.stringify(dashEvent),
      /eval\(Buffer\.from|Set-Location|node -e|user-pretool-sentinel/u,
    );

    await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli/cli.ts",
        "hooks",
        "sync",
        targetPath,
        "--format",
        "json",
      ],
      { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
    );
    assert.equal(sha256File(hooksPath), exactSha);
    assertEventLogPrefixesPreserved(
      targetPath,
      targetLogsBeforeSync,
      "repeat CLI Sync",
    );
    const afterRepeatCli = tailEvidenceEvents(
      targetPath,
      50,
      "hook.registration",
    );
    assert.equal(afterRepeatCli.length, targetRegBefore + 2);
    const cliEvent = afterRepeatCli.at(-1);
    assert.equal(cliEvent?.actor, "cli");
    const cliPayload = deps.expectRecord(
      cliEvent?.payload,
      "CLI repeat payload",
    );
    assert.equal(cliPayload.entry_point, "hooks-cli");
    assert.equal(cliPayload.outcome, "unchanged");
    const cliFiles = cliPayload.files as Array<Record<string, unknown>>;
    assert.equal(cliFiles[0]?.write_status, "not-written");
    assert.deepEqual(cliFiles[0]?.changes, []);

    const tailRun = await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli/cli.ts",
        "events",
        "tail",
        targetPath,
        "--limit",
        "20",
        "--format",
        "json",
      ],
      { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
    );
    const tailed = JSON.parse(tailRun.stdout) as Array<{ event_kind: string }>;
    const rawLines = readRawEventLines(targetPath);
    assert.equal(tailed.length, rawLines.length);
    assert.equal(
      tailed.filter((entry) => entry.event_kind === "hook.registration").length,
      afterRepeatCli.length,
    );
    assert.equal(tailEvidenceEvents(targetPath, 1, "hook.verify").length, 1);
    const denyState = readAllHookStates(targetPath).find(
      (hook) => hook.id === "deny-dangerous",
    )?.agents.codex;
    assert.equal(denyState?.verification, undefined);
  } finally {
    if (originalSiblingBytes !== null) {
      writeFileSync(siblingHooksPath, originalSiblingBytes);
    } else {
      await rm(siblingHooksDir, { recursive: true, force: true });
    }
    await rm(targetPath, { recursive: true, force: true });
  }
}

/**
 * Confirm dashboard toggles reject spoofed client attribution fields with HTTP 400, record
 * server-derived attribution on valid toggle, and CLI Sync records one `cli` change when repairing a missing row.
 * Side effects: creates and deletes a disposable Codex project, writes `.codex/hooks.json`, and invokes HTTP toggle and CLI Sync.
 * Invariant: client body fields never override route attribution and missing-row repair emits one bounded `added` entry.
 *
 * @param deps - running dashboard server helpers and workspace paths
 */
export async function verifyDashboardToggleAndCliRepairHistory(
  deps: DashboardRegistrationTestDeps,
): Promise<void> {
  const targetPath = await mkdtemp(join(tmpdir(), "goat-flow-m09-toggle-"));
  const execFileAsync = promisify(childProcess.execFile);
  try {
    await deps.runGit(targetPath, ["init", "--quiet"]);
    await deps.writeProjectFile(targetPath, ".codex/config.toml", "\n");
    await deps.writeProjectFile(
      targetPath,
      ".goat-flow/config.yaml",
      `version: "${getPackageVersion()}"\nhooks:\n  milestone-timing:\n    enabled: true\n`,
    );
    syncHookStates(targetPath);
    const hooksPath = join(targetPath, ".codex/hooks.json");
    const beforeToggle = tailEvidenceEvents(
      targetPath,
      50,
      "hook.registration",
    ).length;

    const spoofedToggle = await deps.fetchJson(
      `/api/hooks/milestone-timing/toggle?path=${encodeURIComponent(targetPath)}`,
      {
        method: "POST",
        body: JSON.stringify({
          enabled: false,
          actor: "cli",
          entryPoint: "install-cli",
        }),
      },
    );
    assert.equal(spoofedToggle.res.status, 400);
    assert.equal(
      tailEvidenceEvents(targetPath, 50, "hook.registration").length,
      beforeToggle,
    );

    const toggleRes = await deps.fetchJson(
      `/api/hooks/milestone-timing/toggle?path=${encodeURIComponent(targetPath)}`,
      {
        method: "POST",
        body: JSON.stringify({ enabled: false }),
      },
    );
    assert.equal(toggleRes.res.status, 200);
    const afterToggle = tailEvidenceEvents(targetPath, 50, "hook.registration");
    assert.equal(afterToggle.length, beforeToggle + 1);
    const toggleEvent = afterToggle.at(-1);
    assert.equal(toggleEvent?.actor, "server");
    const togglePayload = deps.expectRecord(
      toggleEvent?.payload,
      "Toggle payload",
    );
    assert.equal(togglePayload.entry_point, "dashboard-hooks");
    assert.equal(togglePayload.action, "disable");
    assert.equal(togglePayload.hook_id, "milestone-timing");
    assert.equal(togglePayload.outcome, "changed");
    const toggleFiles = togglePayload.files as Array<Record<string, unknown>>;
    assert.ok(
      (
        toggleFiles[0]?.changes as Array<{ hook_id: string; change: string }>
      ).some(
        (change) =>
          change.hook_id === "milestone-timing" && change.change === "removed",
      ),
    );

    const missingRowDoc = JSON.parse(readFileSync(hooksPath, "utf-8")) as {
      hooks: { PreToolUse: Array<{ hooks?: Array<{ command?: string }> }> };
    };
    missingRowDoc.hooks.PreToolUse = missingRowDoc.hooks.PreToolUse.filter(
      (group) =>
        !(group.hooks ?? []).some((row) =>
          JSON.stringify(row).includes("deny-git-mutations"),
        ),
    );
    writeFileSync(hooksPath, `${JSON.stringify(missingRowDoc, null, 2)}\n`);
    const missingRowSha = sha256File(hooksPath);
    await execFileAsync(
      process.execPath,
      [
        "--import",
        "tsx",
        "src/cli/cli.ts",
        "hooks",
        "sync",
        targetPath,
        "--format",
        "json",
      ],
      { cwd: deps.projectPath, encoding: "utf8", timeout: 30_000 },
    );
    const afterRepair = tailEvidenceEvents(targetPath, 50, "hook.registration");
    assert.equal(afterRepair.length, beforeToggle + 2);
    const repairEvent = afterRepair.at(-1);
    assert.equal(repairEvent?.actor, "cli");
    const repairPayload = deps.expectRecord(
      repairEvent?.payload,
      "Repair payload",
    );
    assert.equal(repairPayload.outcome, "changed");
    const repairFiles = repairPayload.files as Array<Record<string, unknown>>;
    assert.equal(repairFiles[0]?.before_sha256, missingRowSha);
    assert.equal(repairFiles[0]?.after_sha256, sha256File(hooksPath));
    assert.ok(
      (
        repairFiles[0]?.changes as Array<{ hook_id: string; change: string }>
      ).some(
        (change) =>
          change.hook_id === "deny-git-mutations" && change.change === "added",
      ),
    );
  } finally {
    await rm(targetPath, { recursive: true, force: true });
  }
}
