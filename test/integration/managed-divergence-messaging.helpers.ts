/**
 * Recovery-boundary runners for `hook.registration` event history in `managed-divergence-messaging.test.ts`.
 *
 * Isolates no-write, same-byte-rewrite, external-save, partial-apply, claim-release, unreadable-result,
 * and unavailable-log assertions so the owning integration test stays under the repository size threshold.
 */
import assert from "node:assert/strict";
import fileSystem, {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { tailEvidenceEvents } from "../../src/cli/evidence/envelope.js";
import { HookRegistrationTracker } from "../../src/cli/evidence/hook-registration.js";
import { applyInstaller } from "../../src/cli/installer/apply.js";
import { readManagedInstallStateFacade } from "../../src/cli/managed-setup-state.js";
import {
  applyHookState,
  HookRegistrarError,
  syncHookStates,
} from "../../src/cli/server/hook-registrar.js";
import { sha256File } from "./hook-registration-history.helpers.js";

/**
 * Verify repeat Sync emits `not-written`, identical-byte writes emit `same-byte-rewrite`, and an
 * external save to an untouched provider config is never attributed as written or changed.
 * Side effects: creates and deletes a disposable project, writes Claude and Codex hook configs, and mocks `fs.renameSync`.
 * Invariant: untouched files retain `write_status: "not-written"` and `changes: []` even when externally modified.
 *
 * @param context - node:test context providing mock lifecycle cleanup
 * @param createClaudeProject - suite factory creating a disposable Git-initialized Claude project
 */
export function verifyRegistrationNoWriteSameByteAndExternalSave(
  context: TestContext,
  createClaudeProject: () => string,
): void {
  const projectPath = createClaudeProject();
  const originalRename = fileSystem.renameSync;
  try {
    const claudePath = join(projectPath, ".claude/settings.json");
    const claudeBytes = readFileSync(claudePath, "utf-8");
    const claudeSha = sha256File(claudePath);

    // 1. No write on repeat Sync emits outcome=unchanged and write_status=not-written.
    const beforeNoWrite = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).length;
    syncHookStates(projectPath);
    const noWriteEvents = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    );
    assert.equal(noWriteEvents.length, beforeNoWrite + 1);
    assert.equal(noWriteEvents.at(-1)?.payload?.outcome, "unchanged");
    const noWriteFiles = noWriteEvents.at(-1)?.payload?.files as Array<
      Record<string, unknown>
    >;
    assert.equal(noWriteFiles[0]?.write_status, "not-written");
    assert.deepEqual(noWriteFiles[0]?.changes, []);

    // 2. Same-byte rewrite records write_status=same-byte-rewrite with identical digests and empty changes.
    const sameByteTracker = new HookRegistrationTracker();
    sameByteTracker.captureBefore(projectPath, ".claude/settings.json");
    writeFileSync(claudePath, claudeBytes);
    sameByteTracker.markWritten(
      projectPath,
      ".claude/settings.json",
      claudeBytes,
    );
    sameByteTracker.freezeAfter(projectPath);
    sameByteTracker.finalizeAndRecord(projectPath, {
      actor: "cli",
      entryPoint: "hooks-cli",
      action: "sync",
      failed: false,
    });
    const sameByteEvent = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).at(-1);
    assert.equal(sameByteEvent?.payload?.outcome, "changed");
    const sameByteFile = (
      sameByteEvent?.payload?.files as Array<Record<string, unknown>>
    )[0];
    assert.equal(sameByteFile?.write_status, "same-byte-rewrite");
    assert.equal(sameByteFile?.before_sha256, claudeSha);
    assert.equal(sameByteFile?.after_sha256, claudeSha);
    assert.deepEqual(sameByteFile?.changes, []);

    // 3. External save to an untouched file during a multi-provider Sync is never attributed.
    mkdirSync(join(projectPath, ".codex"), { recursive: true });
    const codexPath = join(projectPath, ".codex/hooks.json");
    writeFileSync(codexPath, "{}\n");
    const codexBeforeSha = sha256File(codexPath);
    const claudeExternalBytes = `${claudeBytes.trimEnd()}\n  \n`;
    const renameMock = context.mock.method(
      fileSystem,
      "renameSync",
      (source, destination) => {
        const out = originalRename(source, destination);
        // Simulate an external save to untouched `.claude/settings.json` while `.codex/hooks.json` is applied.
        if (String(destination) === codexPath) {
          writeFileSync(claudePath, claudeExternalBytes);
        }
        return out;
      },
    );
    syncBuiltinESMExports();
    assert.throws(
      () => syncHookStates(projectPath),
      (error: unknown) =>
        error instanceof HookRegistrarError &&
        error.details?.code === "hook-apply-failed",
    );
    renameMock.mock.restore();
    syncBuiltinESMExports();
    const externalEvent = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).at(-1);
    assert.equal(externalEvent?.payload?.outcome, "failed");
    const externalFiles = externalEvent?.payload?.files as Array<
      Record<string, unknown>
    >;
    const externalClaude = externalFiles.find(
      (file) => file.path === ".claude/settings.json",
    );
    const externalCodex = externalFiles.find(
      (file) => file.path === ".codex/hooks.json",
    );
    assert.equal(externalClaude?.write_status, "not-written");
    assert.equal(externalClaude?.before_sha256, claudeSha);
    assert.equal(externalClaude?.after_sha256, sha256File(claudePath));
    assert.deepEqual(externalClaude?.changes, []);
    assert.equal(externalCodex?.write_status, "written");
    assert.equal(externalCodex?.before_sha256, codexBeforeSha);
    assert.equal(externalCodex?.after_sha256, sha256File(codexPath));
  } finally {
    fileSystem.renameSync = originalRename;
    syncBuiltinESMExports();
    rmSync(projectPath, { recursive: true, force: true });
  }
}

/**
 * Verify partial apply failures, claim-release failures, and unreadable post-write results
 * each emit one failed `hook.registration` event retaining observed writes and unknowns.
 * Side effects: creates and deletes a disposable project, writes hook configs, mocks `fs.renameSync`, and replaces a file with a symlink on POSIX.
 * Invariant: failed operations preserve observed pre/post digests and mark uncertain writes `"unknown"`.
 *
 * @param context - node:test context providing mock lifecycle cleanup
 * @param createClaudeProject - suite factory creating a disposable Git-initialized Claude project
 */
export function verifyRegistrationPartialReleaseAndUnreadableFailures(
  context: TestContext,
  createClaudeProject: () => string,
): void {
  const projectPath = createClaudeProject();
  const originalRename = fileSystem.renameSync;
  try {
    const claudePath = join(projectPath, ".claude/settings.json");
    mkdirSync(join(projectPath, ".codex"), { recursive: true });
    const codexPath = join(projectPath, ".codex/hooks.json");

    // 1. Partial apply failure after `.claude/settings.json` write retains written file + unknown failed write.
    writeFileSync(claudePath, "{}\n");
    writeFileSync(codexPath, "{}\n");
    const claudeEmptySha = sha256File(claudePath);
    const countBeforePartial = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).length;
    let renameMock = context.mock.method(
      fileSystem,
      "renameSync",
      (source, destination) => {
        if (String(destination) === codexPath) {
          throw Object.assign(new Error("codex rename denied"), {
            code: "EACCES",
          });
        }
        return originalRename(source, destination);
      },
    );
    syncBuiltinESMExports();
    assert.throws(
      () => syncHookStates(projectPath),
      (error: unknown) =>
        error instanceof HookRegistrarError &&
        error.details?.code === "hook-apply-failed",
    );
    renameMock.mock.restore();
    syncBuiltinESMExports();
    const afterPartial = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    );
    assert.equal(afterPartial.length, countBeforePartial + 1);
    assert.equal(afterPartial.at(-1)?.payload?.outcome, "failed");
    const partialFiles = afterPartial.at(-1)?.payload?.files as Array<
      Record<string, unknown>
    >;
    const partialClaude = partialFiles.find(
      (file) => file.path === ".claude/settings.json",
    );
    const partialCodex = partialFiles.find(
      (file) => file.path === ".codex/hooks.json",
    );
    assert.equal(partialClaude?.write_status, "written");
    assert.equal(partialClaude?.before_sha256, claudeEmptySha);
    assert.equal(partialClaude?.after_sha256, sha256File(claudePath));
    assert.equal(partialCodex?.write_status, "unknown");

    // 2. Claim-release failure after an admitted write still records one failed event with frozen writes.
    syncHookStates(projectPath);
    const countBeforeReleaseFail = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).length;
    const locksDir = join(projectPath, ".goat-flow/state/locks");
    renameMock = context.mock.method(
      fileSystem,
      "renameSync",
      (source, destination) => {
        const out = originalRename(source, destination);
        if (String(destination) === codexPath) {
          for (const entry of readdirSync(locksDir)) {
            writeFileSync(join(locksDir, entry), '{"owner":"other"}\n');
          }
        }
        return out;
      },
    );
    syncBuiltinESMExports();
    writeFileSync(codexPath, "{}\n");
    const codexBeforeReleaseFailSha = sha256File(codexPath);
    assert.throws(
      () => syncHookStates(projectPath),
      (error: unknown) =>
        error instanceof HookRegistrarError &&
        error.details?.code === "hook-claim-release-failed",
    );
    renameMock.mock.restore();
    syncBuiltinESMExports();
    rmSync(locksDir, { recursive: true, force: true });
    const afterReleaseFail = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    );
    assert.equal(afterReleaseFail.length, countBeforeReleaseFail + 1);
    const releaseFailEvent = afterReleaseFail.at(-1);
    assert.equal(releaseFailEvent?.payload?.outcome, "failed");
    const releaseFailFiles = releaseFailEvent?.payload?.files as Array<
      Record<string, unknown>
    >;
    const releaseFailCodex = releaseFailFiles.find(
      (file) => file.path === ".codex/hooks.json",
    );
    assert.equal(releaseFailCodex?.write_status, "written");
    assert.equal(releaseFailCodex?.before_sha256, codexBeforeReleaseFailSha);
    assert.equal(releaseFailCodex?.after_sha256, sha256File(codexPath));

    // 3. Unreadable post-write result (symlink replacement before freeze) records unknown state and failed outcome.
    if (process.platform !== "win32") {
      const tracker = new HookRegistrationTracker();
      tracker.captureBefore(projectPath, ".codex/hooks.json");
      tracker.markWritten(projectPath, ".codex/hooks.json", "{}\n");
      rmSync(codexPath);
      symlinkSync(claudePath, codexPath);
      tracker.freezeAfter(projectPath);
      tracker.finalizeAndRecord(projectPath, {
        actor: "cli",
        entryPoint: "hooks-cli",
        action: "sync",
        failed: false,
      });
      const unknownEvent = tailEvidenceEvents(
        projectPath,
        50,
        "hook.registration",
      ).at(-1);
      assert.equal(unknownEvent?.payload?.outcome, "failed");
      const unknownFile = (
        unknownEvent?.payload?.files as Array<Record<string, unknown>>
      )[0];
      assert.equal(unknownFile?.write_status, "unknown");
      assert.equal(unknownFile?.after_state, "unknown");
      assert.equal(unknownFile?.after_sha256, null);
    }
  } finally {
    fileSystem.renameSync = originalRename;
    syncBuiltinESMExports();
    rmSync(projectPath, { recursive: true, force: true });
  }
}

/**
 * Prove an unavailable event log warns once via sanitized `onWarning`, preserves both success
 * and failure outcomes plus install state, and never retries the mutation.
 * Side effects: creates and deletes a disposable project, writes a blocker file at `.goat-flow/logs/events`, and mocks `fs.renameSync`.
 * Invariant: logging failures emit one sanitized warning free of host paths/raw errors and never trigger a second write.
 *
 * @param context - node:test context providing mock lifecycle cleanup
 * @param createClaudeProject - suite factory creating a disposable Git-initialized Claude project
 */
export function verifyRegistrationUnavailableLogWarning(
  context: TestContext,
  createClaudeProject: () => string,
): void {
  const projectPath = createClaudeProject();
  const originalRename = fileSystem.renameSync;
  try {
    const eventsPath = join(projectPath, ".goat-flow/logs/events");
    rmSync(eventsPath, { recursive: true, force: true });
    writeFileSync(eventsPath, "not-a-directory\n");

    const claudePath = join(projectPath, ".claude/settings.json");
    writeFileSync(claudePath, "{}\n");
    const warnings: string[] = [];
    let claudeWriteCount = 0;
    const renameSpy = context.mock.method(
      fileSystem,
      "renameSync",
      (source, destination) => {
        if (String(destination) === claudePath) claudeWriteCount += 1;
        return originalRename(source, destination);
      },
    );
    syncBuiltinESMExports();

    syncHookStates(projectPath, undefined, {
      actor: "cli",
      entryPoint: "hooks-cli",
      onWarning: (message) => {
        warnings.push(message);
      },
    });
    renameSpy.mock.restore();
    syncBuiltinESMExports();

    assert.equal(
      claudeWriteCount,
      1,
      "logging failure must never retry writes",
    );
    assert.equal(warnings.length, 1);
    assert.ok(
      !warnings[0]?.includes(projectPath) &&
        !warnings[0]?.includes(tmpdir()) &&
        !/ENOTDIR|EACCES|ENOENT|Error:/u.test(warnings[0] ?? ""),
      `warning leaked host path or raw error: ${warnings[0]}`,
    );
    assert.match(readFileSync(claudePath, "utf-8"), /deny-dangerous/u);
    assert.ok(readManagedInstallStateFacade(projectPath).state);

    // Failure outcome is also preserved unchanged when event logging fails.
    const failWarnings: string[] = [];
    writeFileSync(claudePath, "{}\n");
    const failMock = context.mock.method(
      fileSystem,
      "renameSync",
      (source, destination) => {
        if (String(destination) === claudePath) {
          throw Object.assign(new Error("blocked write"), { code: "EACCES" });
        }
        return originalRename(source, destination);
      },
    );
    syncBuiltinESMExports();
    assert.throws(
      () =>
        syncHookStates(projectPath, undefined, {
          actor: "cli",
          entryPoint: "hooks-cli",
          onWarning: (message) => {
            failWarnings.push(message);
          },
        }),
      (error: unknown) =>
        error instanceof HookRegistrarError &&
        error.details?.code === "hook-apply-failed",
    );
    failMock.mock.restore();
    syncBuiltinESMExports();
    assert.equal(failWarnings.length, 1);
  } finally {
    fileSystem.renameSync = originalRename;
    syncBuiltinESMExports();
    rmSync(projectPath, { recursive: true, force: true });
  }
}

/**
 * Verify multi-row Gruff diffs (Claude Bash row and Antigravity PreInvocation row), retired
 * `plan-checkbox-guard` tombstone removal, unknown-baseline handling, and direct installer permission tracking.
 * Side effects: creates and deletes disposable Claude/Antigravity fixtures and mutates hook configs on disk.
 * Invariant: secondary-row edits and tombstone removals appear in `changes`, unknown baselines emit `unknown`,
 * and installer observation never aborts a completed write.
 *
 * @param createClaudeProject - suite factory creating a disposable Git-initialized Claude project
 */
export function verifyMultiRowTombstoneUnknownAndObservationBoundaries(
  createClaudeProject: () => string,
): void {
  const projectPath = createClaudeProject();
  try {
    applyHookState("gruff-code-quality", true, projectPath);
    const claudePath = join(projectPath, ".claude/settings.json");

    // 1. Secondary-row edit on Claude's 3-row Gruff registration (Bash matcher) must be reported.
    const claudeDoc = JSON.parse(readFileSync(claudePath, "utf-8")) as {
      hooks: {
        PostToolUse: Array<{
          matcher?: string;
          hooks?: Array<{ timeout?: number; command?: string }>;
        }>;
        Stop?: Array<{
          matcher?: string;
          hooks?: Array<{ type?: string; command?: string }>;
        }>;
      };
    };
    const bashGroup = claudeDoc.hooks.PostToolUse.find(
      (group) => group.matcher === "Bash",
    );
    assert.ok(bashGroup?.hooks?.[0], "expected Claude Bash Gruff row");
    bashGroup.hooks[0].timeout = 99;
    writeFileSync(claudePath, `${JSON.stringify(claudeDoc, null, 2)}\n`);
    syncHookStates(projectPath);
    const claudeMultiRowFile = (
      tailEvidenceEvents(projectPath, 50, "hook.registration").at(-1)?.payload
        ?.files as Array<Record<string, unknown>>
    ).find((entry) => entry.path === ".claude/settings.json");
    assert.deepEqual(claudeMultiRowFile?.changes, [
      {
        hook_id: "gruff-code-quality",
        change: "updated",
        fields: ["timeout"],
        moved: false,
      },
    ]);

    // 2. Secondary-row edit on Antigravity's 2-row Gruff registration (PreInvocation) must be reported.
    mkdirSync(join(projectPath, ".agents"), { recursive: true });
    const agyPath = join(projectPath, ".agents/hooks.json");
    writeFileSync(agyPath, "{}\n");
    syncHookStates(projectPath);
    const agyDoc = JSON.parse(readFileSync(agyPath, "utf-8")) as {
      "gruff-code-quality"?: { PreInvocation?: Array<{ command?: string }> };
    };
    const agyPreInvGruff = agyDoc["gruff-code-quality"]?.PreInvocation?.find(
      (row) => row.command?.includes("gruff-code-quality.mjs"),
    );
    assert.ok(agyPreInvGruff, "expected Antigravity PreInvocation Gruff row");
    agyPreInvGruff.command = "node .goat-flow/hooks/gruff-code-quality.mjs";
    writeFileSync(agyPath, `${JSON.stringify(agyDoc, null, 2)}\n`);
    syncHookStates(projectPath);
    const agyMultiRowFile = (
      tailEvidenceEvents(projectPath, 50, "hook.registration").at(-1)?.payload
        ?.files as Array<Record<string, unknown>>
    ).find((entry) => entry.path === ".agents/hooks.json");
    assert.deepEqual(agyMultiRowFile?.changes, [
      {
        hook_id: "gruff-code-quality",
        change: "updated",
        fields: ["command"],
        moved: false,
      },
    ]);

    // 3. Pruning retired `plan-checkbox-guard` tombstone records its removal cleanly.
    const withTombstone = JSON.parse(readFileSync(claudePath, "utf-8")) as {
      hooks: {
        Stop: Array<{ hooks: Array<{ type: string; command: string }> }>;
      };
    };
    withTombstone.hooks.Stop.push({
      hooks: [
        {
          type: "command",
          command: "bash .goat-flow/hooks/plan-checkbox-guard.sh",
        },
      ],
    });
    writeFileSync(claudePath, `${JSON.stringify(withTombstone, null, 2)}\n`);
    syncHookStates(projectPath);
    const tombstoneFile = (
      tailEvidenceEvents(projectPath, 50, "hook.registration").at(-1)?.payload
        ?.files as Array<Record<string, unknown>>
    ).find((entry) => entry.path === ".claude/settings.json");
    assert.deepEqual(tombstoneFile?.changes, [
      {
        hook_id: "plan-checkbox-guard",
        change: "removed",
        fields: [],
        moved: false,
      },
    ]);

    // 4. Uncaptured markWritten and missing-bytes recordCompletedWrite both degrade to unknown, never added or same-byte-rewrite.
    const uncapturedTracker = new HookRegistrationTracker();
    uncapturedTracker.markWritten(
      projectPath,
      ".claude/settings.json",
      readFileSync(claudePath),
    );
    uncapturedTracker.freezeAfter(projectPath);
    uncapturedTracker.finalizeAndRecord(projectPath, {
      actor: "cli",
      entryPoint: "hooks-cli",
      action: "sync",
      failed: false,
    });
    const uncapturedEvent = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).at(-1);
    assert.equal(uncapturedEvent?.payload?.outcome, "failed");
    const uncapturedFile = (
      uncapturedEvent?.payload?.files as Array<Record<string, unknown>>
    )[0];
    assert.equal(uncapturedFile?.before_state, "unknown");
    assert.equal(uncapturedFile?.write_status, "unknown");
    assert.deepEqual(uncapturedFile?.changes, []);

    const nullBytesTracker = new HookRegistrationTracker();
    nullBytesTracker.captureBefore(projectPath, ".claude/settings.json");
    nullBytesTracker.recordCompletedWrite(
      projectPath,
      ".claude/settings.json",
      null,
    );
    nullBytesTracker.freezeAfter(projectPath);
    nullBytesTracker.finalizeAndRecord(projectPath, {
      actor: "cli",
      entryPoint: "install-cli",
      action: "install",
      failed: false,
    });
    const nullBytesEvent = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).at(-1);
    assert.equal(nullBytesEvent?.payload?.outcome, "failed");
    assert.equal(
      (nullBytesEvent?.payload?.files as Array<Record<string, unknown>>)[0]
        ?.write_status,
      "unknown",
    );

    // 5. Direct applyInstaller migrating stale Claude permissions captures before-state and exact written bytes.
    const stalePermDoc = JSON.parse(readFileSync(claudePath, "utf-8")) as {
      permissions?: { deny?: string[] };
    };
    stalePermDoc.permissions = { deny: ["MultiEdit(/secrets/)"] };
    writeFileSync(claudePath, `${JSON.stringify(stalePermDoc, null, 2)}\n`);
    const permBeforeSha = sha256File(claudePath);
    const installerTracker = new HookRegistrationTracker();
    applyInstaller({
      projectPath,
      agent: "claude",
      hasManagedAdmission: true,
      registrationTracker: installerTracker,
      output: () => {},
      diagnostic: () => {},
    });
    installerTracker.freezeAfter(projectPath);
    installerTracker.finalizeAndRecord(projectPath, {
      actor: "cli",
      entryPoint: "install-cli",
      action: "install",
      failed: false,
    });
    const permEvent = tailEvidenceEvents(
      projectPath,
      50,
      "hook.registration",
    ).at(-1);
    assert.equal(permEvent?.payload?.outcome, "changed");
    const permFile = (
      permEvent?.payload?.files as Array<Record<string, unknown>>
    ).find((entry) => entry.path === ".claude/settings.json");
    assert.equal(permFile?.write_status, "written");
    assert.equal(permFile?.before_sha256, permBeforeSha);
    assert.notEqual(permFile?.after_sha256, permBeforeSha);
  } finally {
    rmSync(projectPath, { recursive: true, force: true });
  }
}
